const { interests, regions, supportTypes } = require('./inquiries');
const { timeZone, validDate, businessDate, monthBounds } = require('./crm-dates');

const statuses = ['New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'];
const types = ['Partner', ...supportTypes];
const pageSize = 50;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class CrmError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function field(body, name, max, required = true) {
  const value = typeof body[name] === 'string' ? body[name].trim() : '';
  if (value.includes('\0') || value.length > max || (required && !value)) {
    throw new CrmError(`Enter a valid ${name.replaceAll('_', ' ')}.`);
  }
  return value;
}

function emailField(body, name = 'email') {
  const value = field(body, name, 254).toLowerCase();
  if (!emailPattern.test(value)) throw new CrmError('Enter a valid email address.');
  return value;
}

function contactData(body) {
  const region = field(body, 'region', 100);
  if (!regions.includes(region)) throw new CrmError('Choose a region.');
  return {
    email: emailField(body),
    first_name: field(body, 'first_name', 100),
    last_name: field(body, 'last_name', 100),
    phone: field(body, 'phone', 40, false) || null,
    region,
  };
}

function inquiryData(body) {
  const support_type = field(body, 'support_type', 50);
  const status = field(body, 'status', 50);
  const selected = [].concat(body.interests ?? []);
  if (!types.includes(support_type) || !statuses.includes(status) ||
      !selected.length || selected.some(value => !interests.includes(value))) {
    throw new CrmError('Choose a type, status, and at least one pillar.');
  }
  return {
    support_type,
    status,
    interests: JSON.stringify([...new Set(selected)]),
    owner_email: body.owner_email ? emailField(body, 'owner_email') : null,
    message: field(body, 'message', 4000),
    donor_interest: field(body, 'donor_interest', 300, false) || null,
    university: field(body, 'university', 200, false) || null,
    university_role: field(body, 'university_role', 200, false) || null,
  };
}

function childData(kind, body) {
  return kind === 'notes' ? { body: field(body, 'body', 4000) } :
    { name: field(body, 'name', 200), email: emailField(body), phone: field(body, 'phone', 40, false) || null };
}

function followUpDate(body) {
  const value = field(body, 'follow_up_on', 10, false);
  if (value && !validDate(value)) throw new CrmError('Enter a valid follow-up date.');
  if (value && value < businessDate()) throw new CrmError('Choose today or a future follow-up date.');
  return value || null;
}

const todaySql = `(now() AT TIME ZONE '${timeZone}')::date`;
const overdueSql = `i.responded_at IS NULL AND i.status <> 'Closed' AND (
  SELECT count(*) FROM generate_series(
    greatest((i.created_at AT TIME ZONE '${timeZone}')::date + 1, ${todaySql} - 7)::timestamp,
    (${todaySql} - 1)::timestamp,
    interval '1 day'
  ) AS days(day) WHERE extract(isodow FROM days.day) <= 5
) >= 5`;
const dueSql = `i.status <> 'Closed' AND i.follow_up_on <= ${todaySql}`;
const workSql = `((${overdueSql}) OR (${dueSql}))`;

function createCrm(db) {
  // This service owns CRM query and relationship rules. Route handlers deal with
  // HTTP concerns; the Knex builders here bind values safely and keep record,
  // contact, activity, notes, and ownership changes consistent across pages.
  const contactColumns = ['c.email', 'c.first_name', 'c.last_name', 'c.phone', 'c.region'];
  const editableOwners = query => query.whereIn('role', ['admin', 'editor']).whereRaw("to_jsonb(staff_accounts)->>'account_active' IS DISTINCT FROM 'false'");

  function records(filters) {
    const query = db('contact_inquiries as i').join('inquiry_contacts as c', 'c.id', 'i.contact_id')
      .select('i.*', ...contactColumns, db.raw(`(${overdueSql}) AS overdue`),
        db.raw('i.follow_up_on::text AS follow_up_date'), db.raw(`(${dueSql}) AS follow_up_due`));
    if (filters.work) query.whereRaw(workSql).orderByRaw(`CASE WHEN ${overdueSql} THEN 0 ELSE 1 END`)
      .orderByRaw('i.follow_up_on ASC NULLS LAST').orderBy('i.created_at', 'asc');
    else query.orderBy('i.created_at', 'desc');
    query.orderBy('i.id', 'desc');
    if (filters.type) query.where('i.support_type', filters.type);
    if (filters.contactId) query.where('i.contact_id', filters.contactId);
    if (filters.status) query.where('i.status', filters.status);
    if (filters.pillar) query.whereRaw('i.interests @> ?::jsonb', [JSON.stringify([filters.pillar])]);
    if (filters.owner === 'unassigned') query.whereNull('i.owner_email');
    else if (filters.owner) query.where('i.owner_email', filters.owner);
    if (filters.overdue) query.whereRaw(overdueSql);
    if (filters.open) query.whereNot('i.status', 'Closed');
    return query;
  }

  async function saveRecord(contactId, id, body, actor) {
    const changes = inquiryData(body);
    // An inquiry edit can change status, owner, reply time, and activity history.
    // The transaction makes those writes atomic. Locking the existing inquiry
    // before deriving differences prevents two staff edits from both acting on
    // an outdated owner or response state.
    return db.transaction(async trx => {
      const existing = id ? await trx('contact_inquiries').where({ id }).forUpdate().first() : null;
      if (id && !existing) throw new CrmError('Record not found.', 404);
      if (changes.owner_email && changes.owner_email !== existing?.owner_email) {
        const owner = await editableOwners(trx('staff_accounts')).where({ email: changes.owner_email }).first('email');
        if (!owner) throw new CrmError('Choose an eligible staff owner.');
      }
      const firstReply = body.responded === 'yes' && !existing?.responded_at;
      if (firstReply) changes.responded_at = trx.fn.now();
      if (changes.status === 'Closed') changes.follow_up_on = null;
      let recordId = id;
      if (id) await trx('contact_inquiries').where({ id }).update(changes);
      else {
        if (!await trx('inquiry_contacts').where({ id: contactId }).first('id')) throw new CrmError('Contact not found.', 404);
        const [created] = await trx('contact_inquiries').insert({
          ...changes, contact_id: contactId, source_page: 'staff', consent: false,
        }).returning('id');
        recordId = created.id;
      }
      if (changes.owner_email !== (existing?.owner_email ?? null)) {
        await trx('crm_activity').insert({
          inquiry_id: recordId, kind: 'owner', actor_email: actor,
          previous_owner: existing?.owner_email ?? null, new_owner: changes.owner_email,
        });
        await trx('crm_mail').where({ inquiry_id: recordId, kind: 'assignment' }).del();
        if (changes.owner_email) await trx('crm_mail').insert({
          inquiry_id: recordId, kind: 'assignment', recipient: changes.owner_email,
        });
      }
      if (changes.status === 'Partner/Donor' && existing?.status !== changes.status) {
        await trx('crm_activity').insert({ inquiry_id: recordId, kind: 'relationship', actor_email: actor });
      }
      if (firstReply) await trx('crm_activity').insert({ inquiry_id: recordId, kind: 'reply', actor_email: actor });
      return recordId;
    });
  }

  async function updateFollowUp(id, body, actor, logReply) {
    const nextDate = followUpDate(body);
    const summary = logReply ? field(body, 'summary', 4000, false) : '';
    // Scheduling and logging a reply can affect several columns and an activity
    // row. Locking the inquiry inside the transaction keeps the derived status,
    // response timestamp, follow-up date, and audit timeline in agreement.
    await db.transaction(async trx => {
      const record = await trx('contact_inquiries').where({ id }).forUpdate().first();
      if (!record) throw new CrmError('Record not found.', 404);
      if (nextDate && record.status === 'Closed') throw new CrmError('Reopen this record before scheduling a follow-up.');
      const changes = { follow_up_on: nextDate };
      if (logReply) {
        if (!record.responded_at) changes.responded_at = trx.fn.now();
        if (record.status === 'New') changes.status = 'Contacted';
        await trx('crm_activity').insert({ inquiry_id: id, kind: 'reply', actor_email: actor, body: summary || null });
      }
      await trx('contact_inquiries').where({ id }).update(changes);
    });
  }

  async function timeline(contactId, page) {
    const result = await db.raw(`
      SELECT * FROM (
        SELECT i.id AS entry_id, i.id AS inquiry_id, i.created_at,
          CASE WHEN i.consent THEN 'inquiry' ELSE 'record' END AS kind, NULL::text AS actor_email,
          i.message AS body, NULL::text AS previous_owner, NULL::text AS new_owner
        FROM contact_inquiries i WHERE i.contact_id = ?
        UNION ALL
        SELECT n.id, n.inquiry_id, n.created_at, 'note', n.author_email, n.body, NULL, NULL
        FROM crm_notes n JOIN contact_inquiries i ON i.id = n.inquiry_id WHERE i.contact_id = ?
        UNION ALL
        SELECT a.id, a.inquiry_id, a.created_at, a.kind, a.actor_email, a.body, a.previous_owner, a.new_owner
        FROM crm_activity a JOIN contact_inquiries i ON i.id = a.inquiry_id WHERE i.contact_id = ?
      ) entries ORDER BY created_at DESC, kind, entry_id DESC LIMIT ? OFFSET ?
    `, [contactId, contactId, contactId, pageSize + 1, (page - 1) * pageSize]);
    return result.rows;
  }

  async function monthly(month) {
    const bounds = monthBounds(month);
    const inMonth = column => `${column} >= (?::date::timestamp AT TIME ZONE '${timeZone}')
      AND ${column} < (?::date::timestamp AT TIME ZONE '${timeZone}')`;
    const [inquiries, pillars, relationships] = await Promise.all([
      db('contact_inquiries').where({ consent: true }).whereRaw(inMonth('created_at'), bounds)
        .first(db.raw(`count(*) AS total, count(responded_at) AS replied,
          avg(extract(epoch FROM (responded_at - created_at)) / 3600) AS response_hours`)),
      db.raw(`SELECT selected.pillar, count(*) AS total FROM contact_inquiries i
        CROSS JOIN LATERAL jsonb_array_elements_text(i.interests) AS selected(pillar)
        WHERE i.consent AND ${inMonth('i.created_at')} GROUP BY selected.pillar`, bounds),
      db.raw(`SELECT count(*) AS total FROM (
        SELECT i.contact_id, min(a.created_at) AS converted_at FROM crm_activity a
        JOIN contact_inquiries i ON i.id = a.inquiry_id WHERE a.kind = 'relationship' GROUP BY i.contact_id
      ) first_relationship WHERE ${inMonth('converted_at')}`, bounds),
    ]);
    return {
      total: Number(inquiries.total),
      replied: Number(inquiries.replied),
      responseHours: inquiries.response_hours === null ? null : Number(inquiries.response_hours),
      relationships: Number(relationships.rows[0].total),
      pillars: Object.fromEntries(pillars.rows.map(row => [row.pillar, Number(row.total)])),
    };
  }

  async function saveContact(id, body) {
    const changes = contactData(body);
    try {
      if (id) {
        if (!await db('inquiry_contacts').where({ id }).update(changes)) throw new CrmError('Contact not found.', 404);
        return id;
      }
      const [contact] = await db('inquiry_contacts').insert(changes).returning('id');
      return contact.id;
    } catch (error) {
      if (error.code === '23505') throw new CrmError('A contact with this email already exists. Find it in Contacts.', 409);
      throw error;
    }
  }

  async function saveChild(kind, inquiryId, childId, body, author) {
    // Child updates include both child ID and parent inquiry ID in the WHERE
    // clause. That compound ownership check prevents a crafted URL from editing
    // a note/contact attached to a different CRM record.
    const table = kind === 'notes' ? 'crm_notes' : 'crm_additional_contacts';
    const changes = childData(kind, body);
    try {
      if (childId) {
        if (!await db(table).where({ id: childId, inquiry_id: inquiryId }).update(changes)) throw new CrmError('Entry not found.', 404);
      } else {
        await db(table).insert({ ...changes, inquiry_id: inquiryId, ...(kind === 'notes' ? { author_email: author } : {}) });
      }
    } catch (error) {
      if (error.code === '23505') throw new CrmError('This email is already listed on the record.', 409);
      if (error.code === '23503') throw new CrmError('Record or author not found.', 404);
      throw error;
    }
  }

  return {
    records: (filters, page) => page ? records(filters).limit(pageSize + 1).offset((page - 1) * pageSize) : records(filters),
    attention: async email => {
      const row = await db('contact_inquiries as i').first(
        db.raw("count(*) FILTER (WHERE i.owner_email IS NULL AND i.status <> 'Closed') AS unassigned"),
        db.raw(`count(*) FILTER (WHERE ${overdueSql}) AS overdue`),
        db.raw(`count(*) FILTER (WHERE i.owner_email = ? AND ${workSql}) AS mine`, [email])
      );
      return { unassigned: Number(row.unassigned), overdue: Number(row.overdue), mine: Number(row.mine) };
    },
    owners: () => db('staff_accounts').select('email', 'role').whereRaw("to_jsonb(staff_accounts)->>'account_active' IS DISTINCT FROM 'false'").orderBy('email'),
    record: id => records({}).where('i.id', id).first(),
    contact: id => db('inquiry_contacts').where({ id }).first(),
    contacts: (email, page) => db('inquiry_contacts').whereRaw('strpos(lower(email), ?) > 0', [email])
      .orderBy('email').limit(pageSize + 1).offset((page - 1) * pageSize),
    notes: id => db('crm_notes').where({ inquiry_id: id }).orderBy('created_at', 'desc'),
    additional: id => db('crm_additional_contacts').where({ inquiry_id: id }).orderBy('name'),
    saveContact,
    saveRecord,
    updateFollowUp,
    timeline,
    monthly,
    saveChild,
    deleteRecord: id => db('contact_inquiries').where({ id }).del(),
    deleteContact: id => db.transaction(async trx => {
      await trx('inquiry_contacts').where({ id }).forUpdate().first('id');
      await trx('contact_inquiries').where({ contact_id: id }).del();
      return trx('inquiry_contacts').where({ id }).del();
    }),
    deleteChild: (kind, inquiryId, id) =>
      db(kind === 'notes' ? 'crm_notes' : 'crm_additional_contacts').where({ id, inquiry_id: inquiryId }).del(),
  };
}

function csv(rows) {
  const columns = ['id', 'email', 'first_name', 'last_name', 'phone', 'region', 'support_type',
    'status', 'interests', 'owner_email', 'created_at', 'responded_at', 'follow_up_date', 'overdue', 'message'];
  const cell = value => {
    let text = value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.join('; ') : String(value ?? '');
    if (/^\s*[=+@-]|^[\t\r\n]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return [columns.join(','), ...rows.map(row => columns.map(key => cell(row[key])).join(','))].join('\r\n') + '\r\n';
}

module.exports = { createCrm, csv, CrmError, types, statuses, interests, regions, pageSize, contactData, inquiryData, childData, followUpDate, field };
