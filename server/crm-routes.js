const { csv, CrmError, types, statuses, interests, regions, pageSize } = require('./crm');
const { businessDate, monthBounds, timeZone } = require('./crm-dates');

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const option = (value, label, picked) => `<option value="${escape(value)}"${value === picked ? ' selected' : ''}>${escape(label)}</option>`;
const select = (name, label, options) => `<label>${label}<select name="${name}">${options}</select></label>`;
const options = (values, picked) => values.map(value => option(value, value, picked)).join('');
const input = (name, label, value, max, attrs = '') =>
  `<label>${label}<input name="${name}" value="${escape(value)}" maxlength="${max}" ${attrs}></label>`;
const textarea = (name, label, value) =>
  `<label>${label}<textarea name="${name}" rows="4" maxlength="4000" required>${escape(value)}</textarea></label>`;
const submit = label => `<button class="dashboard-button" type="submit">${label}</button>`;
const urlWith = (path, params) => path + '?' + new URLSearchParams(params);
const dateFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone });
const timestampFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone });
const monthFormat = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone });
const date = value => value ? dateFormat.format(new Date(value)) : '';

function id(raw) {
  if (!/^[1-9][0-9]{0,9}$/.test(raw) || Number(raw) > 2147483647) throw new CrmError('Record not found.', 404);
  return Number(raw);
}

function queryString(value, max = 254) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function filters(query) {
  return {
    type: types.includes(query.type) ? query.type : '',
    status: statuses.includes(query.status) ? query.status : '',
    pillar: interests.includes(query.pillar) ? query.pillar : '',
    owner: queryString(query.owner).toLowerCase(),
    overdue: query.overdue === '1' ? '1' : '',
    open: query.open === '1' ? '1' : '',
  };
}

function pageOf(query) {
  return typeof query.page === 'string' && /^[1-9][0-9]{0,5}$/.test(query.page) ? Number(query.page) : 1;
}

function pager(path, params, page, more, anchor = '') {
  return `<nav class="crm-links" aria-label="Pages">
    ${page > 1 ? `<a href="${escape(urlWith(path, { ...params, page: page - 1 }) + anchor)}">Previous page</a>` : ''}
    ${more ? `<a href="${escape(urlWith(path, { ...params, page: page + 1 }) + anchor)}">Next page</a>` : ''}
  </nav>`;
}

function ownerOptions(owners, selected) {
  return owners.map(owner => option(owner.email, owner.email, selected)).join('');
}

function recordList(rows) {
  if (!rows.length) return '<p>No records found.</p>';
  return `<div class="crm-table"><table><thead><tr><th>Contact</th><th>Status</th><th>Type</th><th>Owner</th></tr></thead>
    <tbody>${rows.map(row => `<tr>
      <td><a href="/crm/records/${row.id}">${escape(row.first_name)} ${escape(row.last_name)}</a>
        <small>${escape(row.email)} · ${escape(date(row.created_at))}</small>
        ${row.overdue ? '<strong class="crm-overdue">Response overdue</strong>' : ''}
        ${row.follow_up_date ? `<small class="${row.follow_up_due ? 'crm-overdue' : ''}">${row.follow_up_due ? 'Follow-up due' : 'Follow-up'} ${escape(date(row.follow_up_date))}</small>` : ''}</td>
      <td><span class="workspace-status">${escape(row.status)}</span></td>
      <td>${escape(row.support_type)}<small>${escape(row.interests.join(', '))}</small></td>
      <td>${escape(row.owner_email || 'Unassigned')}</td>
    </tr>`).join('')}</tbody></table></div>`;
}

function contactTimeline(entries) {
  const labels = {
    inquiry: 'Inquiry submitted', record: 'Record added', note: 'Note added', reply: 'Reply logged',
    owner: 'Owner changed', relationship: 'Moved to Partner/Donor',
  };
  if (!entries.length) return '<p>No activity yet.</p>';
  return `<ol class="crm-timeline">${entries.map(entry => {
    const body = entry.kind === 'owner'
      ? `${entry.previous_owner || 'Unassigned'} → ${entry.new_owner || 'Unassigned'}` : entry.body;
    return `<li>
      <strong>${labels[entry.kind]}</strong>
      <small>${escape(timestampFormat.format(new Date(entry.created_at)))}
        ${entry.actor_email ? ' · ' + escape(entry.actor_email) : ''}</small>
      ${body ? `<p>${escape(body)}</p>` : ''}
      <a href="/crm/records/${entry.inquiry_id}">Open record</a>
    </li>`;
  }).join('')}</ol>`;
}

function registerCrmRoutes(router, { crm, workspacePage, requireStaff, requireAdmin, requireFormToken }) {
  function requireCrm(req, res, next) {
    if (!['admin', 'editor'].includes(req.session.staff.role)) return res.status(403).send('CRM access required.');
    next();
  }

  function render(req, res, title, content, status = 200) {
    const selected = req.path.startsWith('/crm/contacts') ? '/crm/contacts' :
      req.path === '/crm/follow-ups' ? '/crm/follow-ups' : '/crm';
    const tabs = [['Records', '/crm'], ['My follow-ups', '/crm/follow-ups'], ['Contacts', '/crm/contacts']];
    if (req.session.staff.role === 'admin') tabs.push(['Unassigned', '/crm/unassigned']);
    res.status(status).send(workspacePage(req, 'crm', title, `
      <nav class="workspace-tabs" aria-label="CRM navigation">${tabs.map(([label, href]) =>
        `<a href="${href}"${(req.path === '/crm/unassigned' ? req.path : selected) === href ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
      ${content}`));
  }

  function form(req, action, content, button, className = '') {
    return `<form class="crm-form ${className}" method="post" action="${action}">
      <input type="hidden" name="token" value="${escape(req.session.formToken)}">${content}${submit(button)}</form>`;
  }

  function deletion(req, action, label, warning) {
    return `<details><summary>${label}</summary>
      <p>${warning}</p>${form(req, action, '', label)}</details>`;
  }

  function run(handler) {
    return async (req, res, next) => {
      try {
        await handler(req, res);
      } catch (error) {
        if (!(error instanceof CrmError)) return next(error);
        render(req, res, 'CRM request could not be completed',
          `<p role="alert">${escape(error.message)}</p><p><a href="/crm">Return to CRM</a></p>`, error.status);
      }
    };
  }

  router.use('/crm', requireStaff, requireCrm);
  // GET route: Lists only the signed-in staff member's open follow-ups. Scoping the repository query to the session identity keeps this personal queue separate from other employees' assignments.
  router.get('/crm/follow-ups', run(async (req, res) => {
    const page = pageOf(req.query);
    const rows = await crm.records({ owner: req.session.staff.email, work: true }, page);
    render(req, res, 'My follow-ups', `
      <p>Your overdue replies and follow-ups due today or earlier, in Solomon Islands time.</p>
      ${rows.length ? recordList(rows.slice(0, pageSize)) : '<p>You’re caught up.</p>'}
      ${pager('/crm/follow-ups', {}, page, rows.length > pageSize)}`);
  }));
  // GET route: Shows the admin-only queue of open records without an owner. Authorization runs before the database query because hiding a link does not protect the underlying contact data.
  router.get('/crm/unassigned', requireAdmin, run(async (req, res) => {
    const page = pageOf(req.query);
    const rows = await crm.records({ owner: 'unassigned', open: true }, page);
    render(req, res, 'Unassigned inquiries', `
      ${recordList(rows.slice(0, pageSize))}${pager('/crm/unassigned', {}, page, rows.length > pageSize)}`);
  }));
  function monthlySummary(month, summary, values) {
    const response = summary.responseHours === null ? 'No replies logged' :
      new Intl.NumberFormat('en', { maximumFractionDigits: 1 }).format(summary.responseHours) + ' hours';
    const bar = (label, count) => `<div class="crm-summary-bar"><span>${escape(label)}</span>
      <strong>${count} of ${summary.total}</strong>
      <progress max="${Math.max(1, summary.total)}" value="${count}" aria-label="${escape(label)}" aria-valuetext="${count} of ${summary.total} inquiries"></progress></div>`;
    return `<section class="crm-monthly" id="monthly-summary" aria-labelledby="monthly-title">
      <header class="crm-monthly-heading">
        <h2 id="monthly-title">Monthly summary</h2><p>${escape(monthFormat.format(new Date(month + '-01T00:00:00Z')))}</p>
      </header>
      ${bar('Inquiries with a staff reply', summary.replied)}
      <details class="crm-monthly-details"><summary>Monthly details</summary>
        <form class="crm-form" method="get" action="/crm#monthly-summary">
          ${Object.entries(values).filter(([, value]) => value).map(([name, value]) =>
            `<input type="hidden" name="${name}" value="${escape(value)}">`).join('')}
          ${input('month', 'Month', month, 7, 'type="month" required')}${submit('View month')}
        </form>
        <dl class="crm-stats">
        <div><dt>Inquiries received</dt><dd>${summary.total}</dd></div>
        <div><dt>New partner or donor relationships</dt><dd>${summary.relationships}</dd></div>
        <div><dt>Average time to first reply</dt><dd>${response}</dd></div>
        </dl>
        <h3>Inquiries by pillar</h3>
        ${interests.map(pillar => bar(pillar, summary.pillars[pillar] || 0)).join('')}
        <p>Each inquiry can count toward more than one pillar.</p>
      </details>
    </section>`;
  }
  // GET route: Acts as a navigation shortcut into the monthly summary. It redirects to the normal CRM page so the shared filter, authorization, and rendering logic remains the source of the report.
  router.get('/crm/monthly', (req, res) => {
    const params = typeof req.query.month === 'string' ? { month: req.query.month } : null;
    res.redirect(302, (params ? urlWith('/crm', params) : '/crm') + '#monthly-summary');
  });
  // GET route: Builds the CRM list from validated query-string filters and bounded pagination, then renders it inside the staff workspace. GET changes only the displayed selection, not stored data.
  router.get('/crm', run(async (req, res) => {
    const values = filters(req.query);
    const page = pageOf(req.query);
    const month = req.query.month ?? businessDate().slice(0, 7);
    if (!monthBounds(month)) throw new CrmError('Choose a valid month.');
    const [rows, owners, summary] = await Promise.all([crm.records(values, page), crm.owners(), crm.monthly(month)]);
    const activeFilters = Object.values(values).filter(Boolean).length;
    render(req, res, 'Contacts & inquiries', `${monthlySummary(month, summary, values)}
    <section class="workspace-panel"><header class="crm-records-heading"><h2>Inquiry records</h2>
      ${req.session.staff.role === 'admin' ? `<a class="dashboard-button dashboard-button-secondary" href="${escape(urlWith('/crm/export', values))}">Export CSV</a>` : ''}
    </header>
    <details class="crm-filter-panel"><summary>Filters${activeFilters ? ` (${activeFilters} active)` : ''}</summary>
    <form class="crm-form crm-filters" method="get" action="/crm">
      <input type="hidden" name="month" value="${escape(month)}">
      ${select('type', 'Type', option('', 'All types', values.type) + options(types, values.type))}
      ${select('status', 'Status', option('', 'All statuses', values.status) + options(statuses, values.status))}
      ${select('pillar', 'Pillar', option('', 'All pillars', values.pillar) + options(interests, values.pillar))}
      ${select('owner', 'Owner', option('', 'All owners', values.owner) + option('unassigned', 'Unassigned', values.owner) + ownerOptions(owners, values.owner))}
      <label class="inquiry-check"><input type="checkbox" name="overdue" value="1"${values.overdue ? ' checked' : ''}> Response overdue</label>
      <label class="inquiry-check"><input type="checkbox" name="open" value="1"${values.open ? ' checked' : ''}> Open only</label>
      <div class="crm-links">${submit('Apply filters')}${activeFilters ? `<a href="${escape(urlWith('/crm', { month }))}">Clear filters</a>` : ''}</div>
    </form></details>
      ${recordList(rows.slice(0, pageSize))}${pager('/crm', { ...values, month }, page, rows.length > pageSize)}</section>`);
  }));
  // GET route: Exports matching CRM rows as CSV and is restricted to admins because the download can contain many personal and business contact records. The CSV helper also protects spreadsheet users from formula-like cells.
  router.get('/crm/export', requireAdmin, run(async (req, res) => {
    const rows = await crm.records(filters(req.query));
    res.attachment('src-c-crm.csv').type('text/csv').send(csv(rows));
  }));

  // GET route: Searches and paginates the contact directory using bounded query values. The handler reads through the CRM service instead of assembling SQL from request strings.
  router.get('/crm/contacts', run(async (req, res) => {
    const email = queryString(req.query.email).toLowerCase();
    const page = pageOf(req.query);
    const rows = await crm.contacts(email, page);
    render(req, res, 'Contacts', `<p><a href="/crm/contacts/new">Add contact</a></p>
      <form class="crm-form" method="get" action="/crm/contacts">
        ${input('email', 'Search by email', email, 254, 'type="search"')}${submit('Search')}
      </form>${rows.length ? `<ul>${rows.slice(0, pageSize).map(row =>
        `<li><a href="/crm/contacts/${row.id}">${escape(row.first_name)} ${escape(row.last_name)}</a> · ${escape(row.email)}</li>`).join('')}</ul>` : '<p>No contacts found.</p>'}
      ${pager('/crm/contacts', { email }, page, rows.length > pageSize)}`);
  }));

  function contactForm(req, contact) {
    return form(req, '/crm/contacts' + (contact.id ? '/' + contact.id : ''), `
      ${input('first_name', 'First name', contact.first_name, 100, 'required')}
      ${input('last_name', 'Last name', contact.last_name, 100, 'required')}
      ${input('email', 'Email', contact.email, 254, 'type="email" required')}
      ${input('phone', 'Phone', contact.phone, 40, 'type="tel"')}
      ${select('region', 'Region', options(regions, contact.region))}`, contact.id ? 'Save contact' : 'Add contact');
  }

  // GET route: Renders a blank contact form without writing data; separating this GET from its POST means refreshing the form cannot create duplicate contacts.
  router.get('/crm/contacts/new', (req, res) => render(req, res, 'Add contact', contactForm(req, {})));
  // POST route: Creates a contact from the parsed form body. The form token blocks cross-site submissions, service validation checks values again, and a 303 redirect implements Post/Redirect/Get.
  router.post('/crm/contacts', requireFormToken, run(async (req, res) => {
    res.redirect(303, '/crm/contacts/' + await crm.saveContact(null, req.body));
  }));
  // GET route: Loads one contact and related timeline for display. Parsing the identifier before repository access turns malformed paths into controlled not-found errors.
  router.get('/crm/contacts/:id', run(async (req, res) => {
    const contactId = id(req.params.id);
    const page = pageOf(req.query);
    const [contact, records, timeline] = await Promise.all([
      crm.contact(contactId), crm.records({ contactId }), crm.timeline(contactId, page),
    ]);
    if (!contact) throw new CrmError('Contact not found.', 404);
    render(req, res, 'Contact', `${contactForm(req, contact)}
      <h2 id="timeline">Activity timeline</h2>${contactTimeline(timeline.slice(0, pageSize))}
      ${pager('/crm/contacts/' + contactId, {}, page, timeline.length > pageSize, '#timeline')}
      <h2>Records</h2><p><a href="/crm/contacts/${contactId}/records/new">Add record</a></p>
      ${recordList(records)}
      ${req.session.staff.role === 'admin' ? deletion(req, `/crm/contacts/${contactId}/delete`, 'Delete contact',
        'This also deletes all of the contact’s records, notes, and additional contacts.') : ''}`);
  }));
  // POST route: Updates an existing contact. Server-side ID parsing and CRM validation remain necessary even when HTML form attributes constrain normal browser input.
  router.post('/crm/contacts/:id', requireFormToken, run(async (req, res) => {
    res.redirect(303, '/crm/contacts/' + await crm.saveContact(id(req.params.id), req.body));
  }));
  // POST route: Deletes a contact only through an admin-only, CSRF-checked POST. The repository handles related-record cleanup so the route does not scatter database rules.
  router.post('/crm/contacts/:id/delete', requireAdmin, requireFormToken, run(async (req, res) => {
    if (!await crm.deleteContact(id(req.params.id))) throw new CrmError('Contact not found.', 404);
    res.redirect(303, '/crm/contacts');
  }));

  function recordForm(req, record, owners, action) {
    const available = owners.filter(owner => owner.role !== 'viewer' || owner.email === record.owner_email);
    return form(req, action, `
      ${select('support_type', 'Type', options(types, record.support_type || 'Other'))}
      ${select('status', 'Status', options(statuses, record.status))}
      ${select('owner_email', 'Owner', option('', 'Unassigned', record.owner_email) + ownerOptions(available, record.owner_email))}
      <fieldset><legend>Pillars</legend>${interests.map(value => `<label class="inquiry-check">
        <input type="checkbox" name="interests" value="${escape(value)}"${record.interests?.includes(value) ? ' checked' : ''}> ${escape(value)}</label>`).join('')}</fieldset>
      ${textarea('message', 'Message', record.message)}
      ${input('donor_interest', 'Donor interest', record.donor_interest, 300)}
      ${input('university', 'University or institution', record.university, 200)}
      ${input('university_role', 'University role', record.university_role, 200)}`, record.id ? 'Save record' : 'Add record');
  }

  // GET route: Loads the parent contact and valid owner choices before rendering a related-record form; the contact ID in the URL makes the relationship explicit.
  router.get('/crm/contacts/:id/records/new', run(async (req, res) => {
    const contactId = id(req.params.id);
    const [contact, owners] = await Promise.all([crm.contact(contactId), crm.owners()]);
    if (!contact) throw new CrmError('Contact not found.', 404);
    render(req, res, 'Add record', `<p>For ${escape(contact.email)}</p>
      ${recordForm(req, {}, owners, `/crm/contacts/${contactId}/records`)}`);
  }));
  // POST route: Creates a CRM record associated with the contact in the path. The signed-in staff email is passed as the actor for audit history and assignment defaults.
  router.post('/crm/contacts/:id/records', requireFormToken, run(async (req, res) => {
    res.redirect(303, '/crm/records/' + await crm.saveRecord(id(req.params.id), null, req.body, req.session.staff.email));
  }));

  function noteFields(row) {
    return textarea('body', 'Note', row.body);
  }
  function additionalFields(row) {
    return input('name', 'Name', row.name, 200, 'required') +
      input('email', 'Email', row.email, 254, 'type="email" required') +
      input('phone', 'Phone', row.phone, 40, 'type="tel"');
  }

  function children(req, base, heading, rows, fields, singular) {
    return `<section><h2>${heading}</h2>
      ${rows.map(row => `<div class="card crm-entry">
        ${row.author_email ? `<p>${escape(row.author_email)} · ${escape(date(row.created_at))}</p>` : ''}
        ${form(req, base + '/' + row.id, fields(row), 'Save ' + singular)}
        ${deletion(req, base + '/' + row.id + '/delete', 'Delete ' + singular, 'This permanently removes the entry.')}
      </div>`).join('')}
      ${form(req, base, fields({}), 'Add ' + singular)}
    </section>`;
  }

  // GET route: Reads a record together with its notes and additional contacts for display. Related reads run concurrently while all data access stays in the CRM service.
  router.get('/crm/records/:id', run(async (req, res) => {
    const recordId = id(req.params.id);
    const [record, owners, notes, additional] = await Promise.all([
      crm.record(recordId), crm.owners(), crm.notes(recordId), crm.additional(recordId),
    ]);
    if (!record) throw new CrmError('Record not found.', 404);
    const base = '/crm/records/' + recordId;
    const today = businessDate();
    const scheduled = record.follow_up_date && record.follow_up_date >= today ? record.follow_up_date : '';
    const followUpField = value => input('follow_up_on', 'Follow-up date (optional)', value, 10, `type="date" min="${today}"`);
    render(req, res, 'CRM record', `<p><a href="/crm/contacts/${record.contact_id}">${escape(record.first_name)} ${escape(record.last_name)}</a>
      · ${escape(record.email)} · ${escape(date(record.created_at))}</p>
      ${record.overdue ? '<p><strong class="crm-overdue">Response overdue</strong></p>' : ''}
      <section class="card crm-entry" id="follow-up">
        <h2>Reply and follow-up</h2>
        ${record.responded_at ? `<p>First staff reply ${escape(timestampFormat.format(new Date(record.responded_at)))}</p>` : ''}
        <p>${record.follow_up_date ? 'Follow-up scheduled for ' + escape(date(record.follow_up_date)) : 'No follow-up scheduled.'}</p>
        ${form(req, base + '/reply', `<p>Log a reply you’ve already sent.</p>
          <label>Reply summary (optional)<textarea name="summary" rows="3" maxlength="4000"></textarea></label>
          ${record.status === 'Closed' ? '' : followUpField(scheduled)}`, 'Log reply and save follow-up')}
        ${record.status === 'Closed' ? '' : `<details><summary>Change follow-up date only</summary>
          ${form(req, base + '/follow-up', followUpField(scheduled) + '<p>Leave the date blank to clear it.</p>', 'Save follow-up')}</details>`}
        <a href="/crm/contacts/${record.contact_id}#timeline">View contact timeline</a>
      </section>
      <p><a class="dashboard-button dashboard-button-secondary" href="/admin/ai">Review triage and first reply drafts</a></p>
      ${recordForm(req, record, owners, base)}
      ${children(req, base + '/notes', 'Notes', notes, noteFields, 'note')}
      ${children(req, base + '/contacts', 'Additional contacts', additional, additionalFields, 'additional contact')}
      ${req.session.staff.role === 'admin' ? deletion(req, base + '/delete', 'Delete record',
        'This also deletes its notes and additional contacts.') : ''}`);
  }));
  // POST route: Saves edits through the CRM service, which validates fields and writes audit information. The 303 redirect prevents a page refresh from replaying the update.
  router.post('/crm/records/:id', requireFormToken, run(async (req, res) => {
    res.redirect(303, '/crm/records/' + await crm.saveRecord(null, id(req.params.id), req.body, req.session.staff.email));
  }));
  for (const action of ['reply', 'follow-up']) {
    // POST route: Shares the reply and follow-up POST flow. The URL suffix selects the state change while validation, actor attribution, and redirect behavior remain consistent.
    router.post('/crm/records/:id/' + action, requireFormToken, run(async (req, res) => {
      const recordId = id(req.params.id);
      await crm.updateFollowUp(recordId, req.body, req.session.staff.email, action === 'reply');
      res.redirect(303, '/crm/records/' + recordId + '#follow-up');
    }));
  }
  // POST route: Allows only admins to delete a record and requires a form token because the request changes saved data. Centralized deletion keeps related-item cleanup consistent.
  router.post('/crm/records/:id/delete', requireAdmin, requireFormToken, run(async (req, res) => {
    if (!await crm.deleteRecord(id(req.params.id))) throw new CrmError('Record not found.', 404);
    res.redirect(303, '/crm');
  }));
  for (const kind of ['notes', 'contacts']) {
    const base = '/crm/records/:id/' + kind;
    const save = run(async (req, res) => {
      const recordId = id(req.params.id);
      await crm.saveChild(kind, recordId, req.params.child ? id(req.params.child) : null, req.body, req.session.staff.email);
      res.redirect(303, '/crm/records/' + recordId);
    });
    // POST route: Creates a note or additional contact under the selected CRM record. This route factory shares CSRF validation and passes the signed-in staff member as the audit actor.
    router.post(base, requireFormToken, save);
    // POST route: Updates a note or additional contact. The service checks the parent-child relationship so a child ID cannot be used under a different record.
    router.post(base + '/:child', requireFormToken, save);
    // POST route: Deletes one child item only after the service verifies it belongs to the parent record in the path; the form token guards this mutation from cross-site requests.
    router.post(base + '/:child/delete', requireFormToken, run(async (req, res) => {
      const recordId = id(req.params.id);
      if (!await crm.deleteChild(kind, recordId, id(req.params.child))) throw new CrmError('Entry not found.', 404);
      res.redirect(303, '/crm/records/' + recordId);
    }));
  }
}

module.exports = { registerCrmRoutes };
