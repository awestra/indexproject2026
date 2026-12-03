const { createHash, randomUUID } = require('node:crypto');
const { localTriage, localReply, validTriage, validProse, fieldFacts, signals } = require('./ai-policy');
const { createGemini } = require('./ai-gemini');
const { eligible, versionOf } = require('./site-management');
const { validDate } = require('./crm-dates');

// Typed service errors let routes distinguish expected validation conflicts
// from infrastructure failures without exposing sensitive details.
class AiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const inquiryHash = record => hash([record.message, record.support_type, record.interests, record.owner_email]);
const json = value => JSON.stringify(value);
const fields = ['type', 'pillar', 'value', 'spam', 'owner'];
const donorTemplate = (start, end) => ({ start, end,
  opening: 'Thank you for supporting SRCA. Below are approved field records and stories for this update.',
  closing: 'These records describe individual visits and businesses. They should not be added together as unique beneficiaries or new jobs created.' });
const overrides = (suggested, edited) => fields.filter(key => suggested.triage?.[key] !== edited.triage?.[key]);
// Bound report generation to valid dates and at most one year of source data.
function period(start, end) {
  if (!validDate(start) || !validDate(end) || start > end ||
      (new Date(end) - new Date(start)) / 86400000 > 366) throw new AiError('Choose a period of up to a year.');
}

// Coordinate AI drafts, source snapshots, review history, and safe exports.
// Human approval remains the gate before any generated content can leave staff review.
function createAiAssistance({ db, fieldDb = db, management, profileAccounts = false, geminiOptions = {} }) {
  const gemini = createGemini({ ...geminiOptions, reserve: async () => db.transaction(async trx => {
    await trx.raw('SELECT pg_advisory_xact_lock(684203128)');
    const count = await trx('ai_usage').where('created_at', '>=', trx.raw("date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'"))
      .count().first();
    if (Number(count.count) >= 100) return false;
    await trx('ai_usage').insert({});
    return true;
  }) });

  // Build eligible assignments and open-record workload from the same database
  // connection, allowing callers to keep a transaction snapshot consistent.
  async function owners(connection = db) {
    const query = connection('staff_accounts as s').select('s.email', 's.role')
      .select(connection.raw("(SELECT count(*) FROM contact_inquiries i WHERE i.owner_email = s.email AND i.status <> 'Closed') AS workload"))
      .whereIn('s.role', ['admin', 'editor']).whereRaw("to_jsonb(s)->>'account_active' IS DISTINCT FROM 'false'").orderBy('s.email');
    if (profileAccounts) query.whereRaw(`(NOT EXISTS (SELECT 1 FROM srca.users u WHERE lower(u.email) = lower(s.email))
      OR EXISTS (SELECT 1 FROM srca.users u WHERE lower(u.email) = lower(s.email)
        AND u.account_active = true AND lower(u.access_role) = s.role AND u.mfa_enabled = false))`);
    return query;
  }

  async function capture(inquiryId) {
    const record = await db('contact_inquiries').where({ id: inquiryId }).first();
    if (!record) throw new AiError('Inquiry not found.', 404);
    const triage = localTriage(record, await owners());
    const content = { triage, reply: localReply(triage) };
    await db('ai_drafts').insert({ id: randomUUID(), kind: 'inquiry', inquiry_id: inquiryId,
      suggested: json(content), edited: json(content), source_hash: inquiryHash(record), engine: 'Local rules and template',
      notice: 'Internal suggestion. Staff review is required. Nothing has been sent.' }).onConflict('inquiry_id').ignore();
  }

  // Create missing local drafts for new inquiries while preserving any human
  // edits already attached to an existing draft.
  async function sync() {
    const missing = await db('contact_inquiries as i').leftJoin('ai_drafts as a', 'a.inquiry_id', 'i.id')
      .whereNull('a.id').select('i.id').orderBy('i.id', 'desc').limit(50);
    for (const record of missing) await capture(record.id);
  }

  async function sources(start, end) {
    period(start, end);
    const rows = await fieldDb('field_reports').select('id', 'payload', 'status')
      .where({ status: 'approved' }).whereRaw("payload->>'date' >= ? AND payload->>'date' <= ?", [start, end])
      .orderBy('id').limit(501);
    if (rows.length > 500) throw new AiError('Choose a shorter period: there are too many source entries.');
    const facts = fieldFacts(rows);
    if (management) {
      for (const row of await management.list()) {
        if (row.kind !== 'story' || !row.public_data || row.state?.withdrawn) continue;
        const version = versionOf(row.state, row.state.published);
        if (!version || !eligible('story', row.state, version)) continue;
        const date = version.at?.slice(0, 10);
        if (!date || date < start || date > end) continue;
        const project = signals({ message: version.data.body }).pillarCues[0] || 'General support';
        const body = String(version.data.body || '').replace(/<[^>]*>/g, '').trim();
        const excerpt = body.length > 900 ? body.slice(0, 900).replace(/\s+\S*$/, '') + '…' : body;
        facts.push({ kind: 'story', sourceId: row.id, date, project, version: version.number,
          consentGeneration: row.state.generation || 0, contentHash: hash(version.data),
          text: excerpt || `A consent-approved ${project.toLowerCase()} story is available for this update.` });
      }
    }
    return facts;
  }

  async function checkSources(draft, connection = db) {
    if (draft.kind === 'inquiry') {
      const record = await connection('contact_inquiries').where({ id: draft.inquiry_id }).forUpdate().first();
      if (!record || inquiryHash(record) !== draft.source_hash) throw new AiError('The inquiry changed. Generate a fresh suggestion before approving or downloading.', 409);
      return record;
    }
    const current = await sources(draft.edited.start, draft.edited.end);
    if (hash(current) !== draft.source_hash) throw new AiError('Source entries or consent changed. Create a fresh donor draft before approving or downloading.', 409);
  }

  async function get(id, connection = db, lock = false) {
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new AiError('Draft not found.', 404);
    const query = connection('ai_drafts').where({ id });
    if (lock) query.forUpdate();
    const draft = await query.first();
    if (!draft || draft.archived_at) throw new AiError('Draft not found.', 404);
    return draft;
  }
  function expect(draft, version) {
    if (String(draft.version) !== String(version)) throw new AiError('This draft changed. Reload before saving.', 409);
  }
  async function event(connection, draft, action, actor, edited, reason = '') {
    await connection('ai_review_events').insert({ draft_id: draft.id, action, actor,
      suggested: json(draft.suggested), decision: json(edited), overrides: json(overrides(draft.suggested, edited)), reason });
  }

  return {
    capture, sync, get, owners, sources, configured: gemini.configured,
    async source(kind, id) {
      if (kind === 'field' && /^[a-f0-9-]{36}$/i.test(id)) {
        const row = await fieldDb('field_reports').where({ id, status: 'approved' }).first('id', 'payload', 'status');
        if (!row) throw new AiError('Approved source entry not found.', 404);
        return { label: 'Approved field entry ' + id, facts: fieldFacts([row]) };
      }
      if (kind === 'story' && management) {
        const row = (await management.list()).find(row => row.id === id && row.kind === 'story');
        const version = row?.state && versionOf(row.state, row.state.published);
        if (!row?.public_data || row.state.withdrawn || !version || !eligible('story', row.state, version)) {
          throw new AiError('Story is no longer approved for use.', 404);
        }
        return { label: 'Consent-approved story', facts: [], href: '/site-management/items/' + encodeURIComponent(id) };
      }
      throw new AiError('Source entry not found.', 404);
    },
    list: () => db('ai_drafts').whereRaw("to_jsonb(ai_drafts)->>'archived_at' IS NULL").select('id', 'kind', 'inquiry_id', 'status', 'engine', 'created_at').orderBy('created_at', 'desc').limit(100),
    async history(id) { await get(id); return db('ai_review_events').where({ draft_id: id }).orderBy('id', 'desc').limit(50); },
    async statistics() {
      const reviews = await db('ai_review_events').where({ action: 'approved' })
        .distinctOn('draft_id').orderBy('draft_id').orderBy('id', 'desc');
      const inquiries = reviews.filter(row => row.suggested.triage);
      const usage = await db('ai_usage').where('created_at', '>=', db.raw("date_trunc('month', now())")).count().first();
      return { reviewed: inquiries.length, overridden: inquiries.filter(row => row.overrides.length).length,
        fieldOverrides: Object.fromEntries(fields.map(key => [key, inquiries.filter(row => row.overrides.includes(key)).length])),
        requests: Number(usage.count) };
    },
    async refresh(id, version, actor, useGemini = true) {
      const draft = await get(id);
      expect(draft, version);
      if (draft.status === 'approved') throw new AiError('Save an edit before regenerating an approved draft.', 409);
      let content, result = {};
      let sourceHash = draft.source_hash;
      if (draft.kind === 'inquiry') {
        const record = await db('contact_inquiries').where({ id: draft.inquiry_id }).first();
        if (!record) throw new AiError('Inquiry not found.', 404);
        const available = await owners();
        const triage = localTriage(record, available);
        content = { triage, reply: localReply(triage) };
        if (useGemini) result = await gemini.inquiry(record, available);
        if (result.output) {
          const { reply, ...triage } = result.output;
          content = { triage, reply };
        }
        sourceHash = inquiryHash(record);
      } else {
        await checkSources(draft);
        content = donorTemplate(draft.edited.start, draft.edited.end);
        if (useGemini) result = await gemini.donor(draft.sources);
        if (result.output) content = { ...content, ...result.output };
      }
      await db.transaction(async trx => {
        const current = await get(id, trx, true);
        expect(current, version);
        await trx('ai_drafts').where({ id }).update({ suggested: json(content), edited: json(content),
          source_hash: sourceHash, engine: result.engine || 'Local rules and template',
          notice: result.reason || 'Draft only. Staff review is required.', version: current.version + 1,
          status: 'draft', approved_at: null, approved_by: null });
        await event(trx, { ...current, suggested: content }, 'generated', actor, content);
      });
    },
    async createDonor(start, end, actor) {
      const facts = await sources(start, end);
      if (!facts.length) throw new AiError('No approved field entries or consent-approved stories were found for this period.');
      const content = donorTemplate(start, end);
      const draft = { id: randomUUID(), kind: 'donor', suggested: content };
      await db.transaction(async trx => {
        await trx('ai_drafts').insert({ id: draft.id, kind: 'donor', suggested: json(content), edited: json(content),
          sources: json(facts), source_hash: hash(facts), engine: 'Local source-based template', notice: 'Review every source and the wording before approval.' });
        await event(trx, draft, 'generated', actor, content);
      });
      return draft.id;
    },
    async review(id, version, body, actor, approve) {
      return db.transaction(async trx => {
        const draft = await get(id, trx, true);
        expect(draft, version);
        let edited;
        if (draft.kind === 'inquiry') {
          const triage = { type: body.type, pillar: body.pillar, value: body.value, spam: body.spam === 'yes', owner: body.owner || '' };
          if (!validTriage(triage, await owners(trx)) || typeof body.reply !== 'string' ||
              !body.reply.trim() || body.reply.length > 4000) throw new AiError('Check the triage fields and reply.');
          edited = { triage, reply: body.reply.trim() };
        } else {
          if (!validProse(body.opening) || !validProse(body.closing)) throw new AiError('Keep figures in the linked source facts below; introduction and closing must contain no numbers or quantities.');
          edited = { ...draft.edited, opening: body.opening.trim(), closing: body.closing.trim() };
        }
        const changed = overrides(draft.suggested, edited);
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (reason.length > 1000 || (approve && changed.length && !reason)) throw new AiError('Explain why you changed the triage suggestion.');
        if (approve && body.reviewed !== 'yes') throw new AiError('Confirm you reviewed the content and source records.');
        let sourceHash = draft.source_hash;
        if (approve) {
          const record = await checkSources(draft, trx);
          if (record) {
            const changes = { support_type: edited.triage.type, interests: json([edited.triage.pillar]), owner_email: edited.triage.owner || null };
            await trx('contact_inquiries').where({ id: draft.inquiry_id }).update(changes);
            if ((record.owner_email || '') !== edited.triage.owner) {
              await trx('crm_activity').insert({ inquiry_id: draft.inquiry_id, kind: 'owner', actor_email: actor,
                previous_owner: record.owner_email || null, new_owner: edited.triage.owner || null });
              await trx('crm_mail').where({ inquiry_id: draft.inquiry_id, kind: 'assignment' }).del();
              if (edited.triage.owner) await trx('crm_mail').insert({
                inquiry_id: draft.inquiry_id, kind: 'assignment', recipient: edited.triage.owner,
              });
            }
            sourceHash = inquiryHash({ ...record, ...changes, interests: [edited.triage.pillar] });
          }
        }
        await trx('ai_drafts').where({ id }).update({ edited: json(edited), source_hash: sourceHash,
          status: approve ? 'approved' : 'draft', version: draft.version + 1,
          approved_by: approve ? actor : null, approved_at: approve ? trx.fn.now() : null });
        await event(trx, draft, approve ? 'approved' : 'edited', actor, edited, reason);
      });
    },
    async export(id, actor) {
      return db.transaction(async trx => {
        const draft = await get(id, trx, true);
        if (draft.status !== 'approved' || !draft.approved_by) throw new AiError('A staff member must approve this draft before download.', 403);
        await checkSources(draft, trx);
        await event(trx, draft, 'downloaded', actor, draft.edited);
        return draft;
      });
    },
  };
}

module.exports = { createAiAssistance, AiError, period, hash };
