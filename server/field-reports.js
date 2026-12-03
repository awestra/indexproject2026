const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const projects = ['Clean Water', 'Education', 'Jobs & Livelihoods'];
const text = (value, max) => typeof value === 'string' && value.length <= max ? value.trim() : null;

function normalizeReport(report = {}) {
  if (!report || !uuid.test(report.id || '') || !projects.includes(report.project)) return null;
  const { date, entryType, coordinates } = report;
  if (!['visit', 'business'].includes(entryType) || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const parsed = new Date(date);
  if (!Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date) return null;
  const notes = text(report.notes ?? '', 280);
  if (notes === null) return null;
  const keys = entryType === 'visit' ? ['people'] : ['employees', 'hours', 'revenue'];
  const metrics = {};
  for (const key of keys) {
    const raw = report[key];
    if (typeof raw !== 'string' || !/^\d+(\.\d{1,2})?$/.test(raw) || Number(raw) > 100000000) return null;
    metrics[key] = Number(raw);
    if (['people', 'employees'].includes(key) && !Number.isInteger(metrics[key])) return null;
  }
  if (coordinates != null && (!Number.isFinite(coordinates.lat) || Math.abs(coordinates.lat) > 90 || !Number.isFinite(coordinates.lng) || Math.abs(coordinates.lng) > 180)) return null;
  let attachment;
  if (report.photo != null) {
    const { photo, consent } = report;
    const names = text(consent?.names, 500);
    const recordedAt = consent?.recordedAt;
    if (typeof photo !== 'string' || photo.length > 2 * 1024 * 1024 ||
        !/^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo) || photo.length % 4 !== 0 ||
        !names || typeof recordedAt !== 'string' || recordedAt.length !== 24 ||
        !Number.isFinite(Date.parse(recordedAt))) return null;
    attachment = { photo, consent: { names, recordedAt } };
  }
  return { id: report.id, payload: { date, project: report.project, entryType, notes, metrics, ...attachment, coordinates: coordinates ? { lat: coordinates.lat, lng: coordinates.lng } : null } };
}

function fieldReports(db) {
  return {
    async submit(userId, report) {
      // The field client may retry after a lost response. Its UUID is the
      // idempotency key: insert-ignore prevents duplicates, then a row lock
      // confirms the original submitter before attaching a missing photo. This
      // prevents retries from replacing another user's report or image.
      return db.transaction(async trx => {
        const reports = trx('field_reports');
        await reports.clone().insert({ id: report.id, submitted_by: userId, payload: report.payload }).onConflict('id').ignore();
        const saved = await reports.clone().select('submitted_by', 'payload').where({ id: report.id }).forUpdate().first();
        if (saved?.submitted_by !== String(userId)) return false;
        const { photo, consent } = report.payload;
        if (photo && !saved.payload.photo) {
          await reports.where({ id: report.id }).update({ payload: { ...saved.payload, photo, consent } });
        }
        return !photo || !saved.payload.photo || saved.payload.photo === photo;
      });
    },
    async impactTotals() {
      const row = await db('field_reports')
        .where({ status: 'approved' })
        .whereRaw("to_jsonb(field_reports)->>'archived_at' IS NULL")
        .whereRaw("coalesce(to_jsonb(field_reports)->>'review_state', 'approved') = 'approved'")
        .first(db.raw(`
          min(payload->>'date') AS "startDate",
          max(payload->>'date') AS "endDate",
          count(*) FILTER (WHERE payload->>'entryType' = 'visit') AS "projectVisits",
          coalesce(sum((payload #>> '{metrics,people}')::numeric)
            FILTER (WHERE payload->>'entryType' = 'visit'), 0) AS "peopleServed",
          count(*) FILTER (WHERE payload->>'entryType' = 'business') AS "businessReports",
          coalesce(sum((payload #>> '{metrics,hours}')::numeric)
            FILTER (WHERE payload->>'entryType' = 'business'), 0) AS "businessHours"
        `));
      return row;
    },
    pending() {
      return db('field_reports').select('id', db.raw("payload - 'photo' as payload")).where({ status: 'pending' })
        .whereRaw("to_jsonb(field_reports)->>'archived_at' IS NULL AND coalesce(to_jsonb(field_reports)->>'review_state','pending') = 'pending'")
        .orderBy('submitted_at', 'asc').limit(100);
    },
    async photo(id) {
      const report = await db('field_reports').select(db.raw("payload->>'photo' as photo")).where({ id }).first();
      return report?.photo;
    },
    approve(id, fields) {
      // Approval turns reviewed coordinates into a public map location. The
      // transaction locks the pending report, verifies its public content link,
      // upserts the location, and changes review state together; either all of
      // these changes commit or none do.
      return db.transaction(async trx => {
        const report = await trx('field_reports').where({ id }).forUpdate().first();
        if (!report || report.archived_at || (report.review_state && report.review_state!=='pending') || report.status !== 'pending' || !report.payload.coordinates) return false;
        const profile = await trx.withSchema('srca').table('site_content')
          .where({ id: fields.contentId, published: true }).whereIn('kind', ['business', 'project']).first('id', 'kind');
        if (!profile) return false;
        const { lat, lng } = report.payload.coordinates;
        await trx('impact_locations').insert({
          source_reference: 'field:' + id, name: fields.name, summary: fields.summary,
          kind: profile.kind === 'business' ? 'Business' : 'Project', content_id: profile.id,
          latitude: lat, longitude: lng, approved_at: trx.fn.now(),withdrawn_at:null,
        }).onConflict('source_reference').merge(['name','summary','kind','content_id','latitude','longitude','approved_at','withdrawn_at']);
        await trx('field_reports').where({ id }).update({ status: 'approved',review_state:'approved' });
        return true;
      });
    },
  };
}

module.exports = { fieldReports, normalizeReport, uuid, text };
