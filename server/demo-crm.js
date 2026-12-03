const { CrmError, contactData, inquiryData, childData, pageSize, followUpDate, field } = require('./crm');
const { businessDate } = require('./crm-dates');

// In-memory CRM adapter for local/demo environments. It mirrors the production
// service contract but deliberately persists nothing across process restarts.
function createDemoCrm(staff) {
  const contacts = new Map();
  const records = new Map();
  const notes = new Map();
  const additional = new Map();
  const activity = new Map();
  let nextId = 1;
  const rows = (table, recordId) => Array.from(table.values()).filter(row => row.inquiry_id === recordId);
  const paged = (data, page) => page ? data.slice((page - 1) * pageSize, page * pageSize + 1) : data;
  const get = (table, id, label) => {
    const row = table.get(id);
    if (!row) throw new CrmError(label + ' not found.', 404);
    return row;
  };
  const joined = (row, today = businessDate()) => ({
    ...contacts.get(row.contact_id), ...row,
    overdue: Boolean(row.overdue && !row.responded_at && row.status !== 'Closed'),
    follow_up_due: Boolean(row.follow_up_date && row.follow_up_date <= today && row.status !== 'Closed'),
  });
  function addActivity(inquiryId, kind, actor_email, data = {}) {
    const list = activity.get(inquiryId) || [];
    list.push({ inquiry_id: inquiryId, kind, actor_email, created_at: new Date(), ...data });
    activity.set(inquiryId, list);
  }
  function deleteRecord(id) {
    for (const table of [notes, additional]) {
      for (const row of rows(table, id)) table.delete(row.id);
    }
    activity.delete(id);
    return records.delete(id);
  }

  const store = {
    records(filter, page) {
      const today = businessDate();
      const matches = Array.from(records.values(), row => joined(row, today)).reverse().filter(row =>
      (!filter.contactId || row.contact_id === filter.contactId) &&
      (!filter.type || row.support_type === filter.type) &&
      (!filter.status || row.status === filter.status) &&
      (!filter.pillar || row.interests.includes(filter.pillar)) &&
      (!filter.owner || (filter.owner === 'unassigned' ? !row.owner_email : row.owner_email === filter.owner)) &&
      (!filter.work || row.overdue || row.follow_up_due) &&
      (!filter.overdue || row.overdue) && (!filter.open || row.status !== 'Closed'));
      if (filter.work) matches.sort((a, b) => Number(b.overdue) - Number(a.overdue) ||
        (a.follow_up_date || '9999-99-99').localeCompare(b.follow_up_date || '9999-99-99') || a.created_at - b.created_at);
      return paged(matches, page);
    },
    attention: email => ({
      unassigned: store.records({ owner: 'unassigned', open: true }).length,
      overdue: store.records({ overdue: true }).length,
      mine: store.records({ owner: email, work: true }).length,
    }),
    owners: () => Array.from(staff, ([email, account]) => ({ email, role: account.role })),
    contact: id => contacts.get(id),
    contacts: (email, page) => paged(Array.from(contacts.values()).filter(row => row.email.includes(email)), page),
    record: id => records.has(id) ? joined(records.get(id)) : undefined,
    notes: id => rows(notes, id).reverse(),
    additional: id => rows(additional, id),
    saveContact(id, body) {
      const changes = contactData(body);
      if (Array.from(contacts.values()).some(row => row.email === changes.email && row.id !== id)) {
        throw new CrmError('A contact with this email already exists. Find it in Contacts.', 409);
      }
      if (id) Object.assign(get(contacts, id, 'Contact'), changes);
      else contacts.set(id = nextId++, { ...changes, id });
      return id;
    },
    saveRecord(contactId, id, body, actor) {
      const changes = inquiryData(body);
      const existing = id ? get(records, id, 'Record') : null;
      if (changes.owner_email && changes.owner_email !== existing?.owner_email &&
          !['admin', 'editor'].includes(staff.get(changes.owner_email)?.role)) {
        throw new CrmError('Choose an eligible staff owner.');
      }
      changes.interests = JSON.parse(changes.interests);
      const previousOwner = existing?.owner_email ?? null;
      const previousStatus = existing?.status;
      const firstReply = body.responded === 'yes' && !existing?.responded_at;
      if (firstReply) changes.responded_at = new Date();
      if (changes.status === 'Closed') changes.follow_up_date = null;
      if (existing) Object.assign(existing, changes);
      else {
        get(contacts, contactId, 'Contact');
        records.set(id = nextId++, { ...changes, id, contact_id: contactId, created_at: new Date() });
      }
      if (previousOwner !== changes.owner_email) {
        addActivity(id, 'owner', actor, { previous_owner: previousOwner, new_owner: changes.owner_email });
      }
      if (changes.status === 'Partner/Donor' && previousStatus !== changes.status) addActivity(id, 'relationship', actor);
      if (firstReply) addActivity(id, 'reply', actor);
      return id;
    },
    updateFollowUp(id, body, actor, logReply) {
      const nextDate = followUpDate(body);
      const summary = logReply ? field(body, 'summary', 4000, false) : '';
      const record = get(records, id, 'Record');
      if (nextDate && record.status === 'Closed') throw new CrmError('Reopen this record before scheduling a follow-up.');
      record.follow_up_date = nextDate;
      if (logReply) {
        record.responded_at ??= new Date();
        if (record.status === 'New') record.status = 'Contacted';
        addActivity(id, 'reply', actor, { body: summary });
      }
    },
    timeline(contactId, page) {
      const entries = Array.from(records.values()).filter(row => row.contact_id === contactId).flatMap(row => [
        { inquiry_id: row.id, kind: row.consent ? 'inquiry' : 'record', body: row.message, created_at: row.created_at },
        ...rows(notes, row.id).map(note => ({ ...note, kind: 'note', actor_email: note.author_email })),
        ...(activity.get(row.id) || []),
      ]);
      return paged(entries.sort((a, b) => b.created_at - a.created_at), page);
    },
    monthly(month) {
      const inMonth = value => businessDate(value).startsWith(month);
      const inquiries = Array.from(records.values()).filter(row => row.consent && inMonth(row.created_at));
      const replied = inquiries.filter(row => row.responded_at);
      const pillars = {};
      for (const row of inquiries) for (const pillar of row.interests) pillars[pillar] = (pillars[pillar] || 0) + 1;
      const firstRelationship = new Map();
      for (const [recordId, entries] of activity) {
        const contactId = records.get(recordId).contact_id;
        for (const event of entries) {
          if (event.kind === 'relationship' && (!firstRelationship.has(contactId) || event.created_at < firstRelationship.get(contactId))) {
            firstRelationship.set(contactId, event.created_at);
          }
        }
      }
      return { total: inquiries.length, replied: replied.length, pillars,
        relationships: Array.from(firstRelationship.values()).filter(inMonth).length,
        responseHours: replied.length ? replied.reduce((hours, row) =>
          hours + (row.responded_at - row.created_at) / 3600000, 0) / replied.length : null };
    },
    saveChild(kind, recordId, id, body, author) {
      get(records, recordId, 'Record');
      const table = kind === 'notes' ? notes : additional;
      const changes = childData(kind, body);
      if (kind !== 'notes' && rows(table, recordId).some(row => row.email === changes.email && row.id !== id)) {
        throw new CrmError('This email is already listed on the record.', 409);
      }
      if (id) {
        const row = get(table, id, 'Entry');
        if (row.inquiry_id !== recordId) throw new CrmError('Entry not found.', 404);
        Object.assign(row, changes);
      } else table.set(id = nextId++, { ...changes, id, inquiry_id: recordId, author_email: kind === 'notes' ? author : null, created_at: new Date() });
    },
    deleteRecord,
    deleteContact(id) {
      for (const row of records.values()) if (row.contact_id === id) deleteRecord(row.id);
      return contacts.delete(id);
    },
    deleteChild(kind, recordId, id) {
      const table = kind === 'notes' ? notes : additional;
      return table.get(id)?.inquiry_id === recordId && table.delete(id);
    },
  };

  for (const [first, last, email, type, pillar, message, overdue] of [
    ['Ana', 'Demo', 'ana@example.test', 'Partner', 'Education', 'Interested in a school partnership.', true],
    ['Sam', 'Demo', 'sam@example.test', 'Donor', 'Jobs & livelihoods', 'Would like to learn about giving.', false],
  ]) {
    const contactId = store.saveContact(null, { first_name: first, last_name: last, email, region: 'Solomon Islands' });
    const recordId = store.saveRecord(contactId, null, { support_type: type, status: 'New', interests: [pillar], message });
    const record = records.get(recordId);
    record.consent = true;
    if (overdue) {
      record.owner_email = Array.from(staff).find(([, account]) => account.role === 'admin')?.[0] || null;
      record.overdue = true;
      record.created_at = new Date(Date.now() - 10 * 86400000);
    }
  }
  return store;
}

module.exports = { createDemoCrm };
