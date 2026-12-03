const { RecordError, definitions } = require('./admin-records');
const escape = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
const root = '/admin/records';
const url = (kind, id) => `${root}/${encodeURIComponent(kind)}${id == null ? '' : '/' + encodeURIComponent(id)}`;
const input = (name, label, value = '', attrs = '') =>
  `<label>${label}<input name="${name}" value="${escape(value)}" ${attrs}></label>`;
const area = (name, label, value = '', max = 4000) =>
  `<label>${label}<textarea name="${name}" rows="4" maxlength="${max}" required>${escape(value)}</textarea></label>`;
const select = (name, label, values, picked) =>
  `<label>${label}<select name="${name}">${values.map((value) => `<option value="${escape(value)}"${value === picked ? ' selected' : ''}>${escape(value.replaceAll('_', ' '))}</option>`).join('')}</select></label>`;
const identity = (kind, row) => (kind === 'users' ? row.email : row.id);
const title = (kind, row) =>
  row.email ||
  row.project_title ||
  row.title ||
  row.payload?.project ||
  row.state?.versions?.find((v) => v.number === row.state.draft)?.data?.title ||
  `${definitions[kind].label} #${row.id}`;
const archived = (kind, row) => (kind === 'users' ? row.account_active === false : !!row.archived_at);

function registerAdminRecordRoutes(router, { records, workspacePage, requireStaff, requireAdmin, requireFormToken, staffDirectory, directoryFilters, renderDirectory }) {
  router.use(root, requireStaff, requireAdmin);
  const render = (req, res, title, body, status = 200) =>
    res.status(status).send(
      workspacePage(
        req,
        ['field'].includes(req.params.kind) ? 'field' : ['applications', 'milestones', 'reviews', 'reports'].includes(req.params.kind) ? 'applications' : req.params.kind === 'ai' ? 'ai' : 'records',
        title,
        `${['applications', 'milestones', 'reviews', 'reports'].includes(req.params.kind) ? `<nav class="workspace-tabs" aria-label="Application records"><a href="/admin/applications">Applications</a>${['applications','milestones','reviews','reports'].map(kind => `<a href="${url(kind)}">${definitions[kind].label}</a>`).join('')}</nav>` : req.params.kind === 'field' ? '<nav class="workspace-tabs"><a href="/admin/field-reports">Pending review</a><a href="/admin/records/field">All reports</a></nav>' : req.params.kind === 'ai' ? '<nav class="workspace-tabs"><a href="/admin/ai">Draft review</a><a href="/admin/records/ai">All drafts</a></nav>' : ''}${body}`,

      ),
    );
  const run = (fn) => async (req, res, next) => {
    try {
      if (!records)
        return render(
          req,
          res,
          definitions[req.params.kind]?.label || 'User accounts',
          '<p>Use the database-backed server to manage saved records. Demo mode does not modify accounts or saved data.</p>',
        );
      await fn(req, res);
    } catch (error) {
      if (error instanceof RecordError)
        return render(
          req,
          res,
          'Could not save record',
          `<p role="alert">${escape(error.message)}</p><p><a href="${url(req.params.kind || 'users')}">Return to records</a></p>`,
          error.status,
        );
      if (error.code === '23505' || error.code === 'USER_ALREADY_REGISTERED')
        return render(
          req,
          res,
          'Duplicate record',
          '<p role="alert">An account or record with those unique details already exists.</p>',
          409,
        );
      console.error('Admin record operation failed:', error.code || error.name);
      render(
        req,
        res,
        'Records unavailable',
        '<p role="alert">This operation could not be completed. Your record has not been removed.</p>',
        503,
      );
    }
  };
  const token = (req) => `<input type="hidden" name="token" value="${escape(req.session.formToken)}">`;
  const form = (req, action, body, label) =>
    `<form class="crm-form" method="post" action="${action}">${token(req)}${body}<button class="dashboard-button" type="submit">${label}</button></form>`;
  function fields(kind, row = {}) {
    if (kind === 'users')
      return (
        input('first_name', 'First name', row.first_name, 'maxlength="100" required') +
        input('last_name', 'Last name', row.last_name, 'maxlength="100" required') +
        (row.email
          ? input('phone', 'Phone (optional)', row.phone, 'maxlength="40" type="tel"')
          : input('email', 'Email', '', 'type="email" maxlength="254" autocomplete="off" required') +
            input(
              'password',
              'Initial password',
              '',
              'type="password" minlength="12" maxlength="256" autocomplete="new-password" required',
            ) +
            '<p>New accounts start as User. Assign a staff role in User accounts. Staff must complete authenticator setup before entering the dashboard.</p>')
      );
    if (kind === 'field') {
      const p = row.payload || { metrics: {}, coordinates: {} };
      return (
        select('project', 'Project', ['Clean Water', 'Education', 'Jobs & Livelihoods'], p.project) +
        input('date', 'Date', p.date, 'type="date" required') +
        select('entryType', 'Entry type', ['visit', 'business'], p.entryType) +
        '<p>For a visit, enter people served. For a business, enter employees, hours, and monthly revenue.</p>' +
        ['people', 'employees', 'hours', 'revenue']
          .map((name) =>
            input(
              name,
              {
                people: 'People served',
                employees: 'Employees',
                hours: 'Hours worked',
                revenue: 'Monthly revenue (SBD)',
              }[name],
              p.metrics?.[name] ?? '',
              'type="number" min="0" step="' + (['people', 'employees'].includes(name) ? '1' : '0.01') + '"',
            ),
          )
          .join('') +
        input('latitude', 'Latitude (optional)', p.coordinates?.lat, 'type="number" step="any" min="-90" max="90"') +
        input(
          'longitude',
          'Longitude (optional)',
          p.coordinates?.lng,
          'type="number" step="any" min="-180" max="180"',
        ) +
        `<label>Private notes<textarea name="notes" rows="3" maxlength="280">${escape(p.notes)}</textarea></label>` +
        (row.id
          ? select(
              'review_state',
              'Review decision',
              ['pending', 'needs_changes', 'rejected'],
              row.review_state === 'approved' ? 'pending' : row.review_state,
            ) +
            '<p>Saving corrections withdraws the old map location and requires fresh approval. Use the field review page to approve a report.</p>'
          : '')
      );
    }
    if (kind === 'applications')
      return (
        input('team_name', 'Team name', row.team_name, 'maxlength="200" required') +
        input('institution', 'Institution', row.institution, 'maxlength="240" required') +
        input('project_title', 'Project title', row.project_title, 'maxlength="240" required') +
        area('summary', 'Project summary', row.summary, 10000) +
        area(
          'team_members',
          'Team members: one Name | Role per line',
          (row.team_members || []).map((member) => `${member.name} | ${member.role || ''}`).join('\n'),
        ) +
        '<p>Corrections return the application to Submitted and archive earlier rubric reviews. Applications with active milestones are protected.</p>'
      );
    if (kind === 'milestones')
      return (
        input('title', 'Title', row.title, 'maxlength="240" required') +
        input('description', 'Description', row.description, 'maxlength="4000"') +
        input('sequence', 'Sequence', row.sequence, 'type="number" min="1" required') +
        input('funding_amount', 'Funding amount', row.funding_amount, 'type="number" step="0.01" min="0" required') +
        input('currency', 'Currency', row.currency, 'pattern="[A-Za-z]{3}" maxlength="3" required') +
        input(
          'due_date',
          'Due date (optional)',
          row.due_date ? new Date(row.due_date).toISOString().slice(0, 10) : '',
          'type="date"',
        ) +
        '<p>Milestones with submitted reports or released funding cannot be rewritten.</p>'
      );
    if (kind === 'reports')
      return (
        area('report', 'Report content', row.report, 12000) +
        input('attachment_url', 'Attachment URL (optional)', row.attachment_url, 'type="url" maxlength="1000"') +
        '<p>Correcting a report clears its approval and requires another review. Records supporting released funding are protected.</p>'
      );
    return '';
  }
  // GET /admin/records redirects to the default category. It keeps one stable
  // entry URL while the category screens remain separate read-only requests.
  router.get(root, (req, res) => res.redirect(302, url('users')));
  router.get(root + '/staff-access', (req, res) => res.redirect(302, '/admin/records/users' + (req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '')));
  // GET /:kind reads a bounded page from the selected repository and renders
  // active and archived rows together; restoration/history are part of the
  // admin workflow, so the route does not silently hide archived records.
  router.get(
    root + '/:kind',
    run(async (req, res) => {
      const kind = req.params.kind;
      if (!definitions[kind]) throw new RecordError('Record type not found.', 404);
      if (kind === 'users') {
        const { email, page } = directoryFilters(req.query);
        const notice = req.session.staffNotice;
        delete req.session.staffNotice;
        let accounts = [], unavailable = false;
        try { accounts = await staffDirectory.search(email, page); }
        catch (error) { console.error('Staff directory lookup failed:', error.code || error.name); unavailable = true; }
        return render(req, res, 'User accounts', `<p><a class="dashboard-button" href="${url('users', 'new')}">Create user account</a></p>${renderDirectory({ accounts, email, page, token: req.session.formToken, notice, unavailable })}`);
      }
      const page = /^[1-9]\d{0,4}$/.test(req.query.page || '') ? Number(req.query.page) : 1;
      const rows = await records.list(kind, page);
      render(
        req,
        res,
        definitions[kind].label,
        `<p>Archived records stay available here for history and restoration.</p>
      ${['users', 'field'].includes(kind) ? `<p><a class="dashboard-button" href="${url(kind, 'new')}">Create ${kind === 'users' ? 'user account' : 'field report'}</a></p>` : ''}
      <ul class="site-items">${
        rows
          .slice(0, 50)
          .map(
            (row) =>
              `<li><a href="${url(kind, identity(kind, row))}">${escape(title(kind, row))}</a><span>${archived(kind, row) ? (kind === 'users' ? 'Inactive' : 'Archived') : escape(row.status || row.access_role || row.role || 'Active')}</span></li>`,
          )
          .join('') || '<li>No records found.</li>'
      }</ul>
      <nav aria-label="Record pages">${page > 1 ? `<a href="${url(kind)}?page=${page - 1}">Previous</a>` : ''} ${rows.length > 50 ? `<a href="${url(kind)}?page=${page + 1}">Next</a>` : ''}</nav>`,
      );
    }),
  );
  // GET /:kind/new displays the form only for record types whose creation flow
  // is supported here. Other entities have dedicated workflows with extra
  // business rules, so the route refuses to create them generically.
  router.get(
    root + '/:kind/new',
    run(async (req, res) => {
      const kind = req.params.kind;
      if (!['users', 'field'].includes(kind)) throw new RecordError('Use the existing creation screen.');
      render(
        req,
        res,
        'Create ' + (kind === 'users' ? 'user account' : 'field report'),
        form(req, url(kind), fields(kind), 'Create'),
      );
    }),
  );
  // POST /:kind creates through the domain service after the form-token check.
  // The service maps the allowed kind to known tables, validates the payload,
  // and returns the new ID; the 303 then switches the browser back to a GET.
  router.post(
    root + '/:kind',
    requireFormToken,
    run(async (req, res) => {
      const id = await records.create(req.params.kind, req.body, req.session.staff);
      res.redirect(303, url(req.params.kind, id));
    }),
  );
  // GET /:kind/:id reads the record plus its audit history and renders either
  // editable fields or a read-only summary. The revision token shown in forms
  // is a hash of the current safe record, allowing a later save to reject a
  // stale browser tab instead of overwriting another administrator's changes.
  router.get(
    root + '/:kind/:id',
    run(async (req, res) => {
      const { kind, id } = req.params;
      const row = await records.get(kind, id);
      const history = await records.history(kind, id);
      const archivedRow = archived(kind, row);
      const version = `<input type="hidden" name="revision" value="${records.revision(row)}">`;
      const links = {
        users: '/admin/records/users',
        field: '/admin/field-reports',
        applications: '/admin/applications',
        milestones: '/admin/applications',
        reviews: '/admin/applications',
        reports: '/admin/applications',
        content: '/site-management/items/' + encodeURIComponent(id),
        ai: '/admin/ai/' + encodeURIComponent(id),
      };
      const summary =
        kind === 'reviews'
          ? `<dl>${Object.entries(row.scores || {})
              .map(([name, value]) => `<dt>${escape(name)}</dt><dd>${escape(value)}</dd>`)
              .join('')}</dl><p>${escape(row.comments)}</p>`
          : kind === 'ai'
            ? `<p>${escape(row.edited?.reply || row.edited?.opening || '')}</p>`
            : '';
      render(
        req,
        res,
        title(kind, row),
        `<p><a href="${links[kind]}">Open ${kind === 'users' ? 'user accounts and roles' : 'existing workflow'}</a></p><p>${archivedRow ? (kind === 'users' ? 'Account inactive' : 'Record archived') : 'Active record'}</p>${summary}
      ${!archivedRow && !definitions[kind].readOnly && !(kind === 'users' && row.legacy) ? form(req, url(kind, id) + '/save', version + fields(kind, row) + area('reason', 'Reason for correction', '', '1000'), 'Save changes') : ''}
      ${kind === 'users' ? `<details class="workspace-panel"><summary>Change email</summary><p>The user will sign in with the new email and will need to sign in again.</p>${form(req, url(kind, id) + '/email', version + input('email', 'New email address', '', 'type="email" maxlength="254" required') + area('reason', 'Reason', '', '1000'), 'Change email')}</details>
      <details class="workspace-panel"><summary>Reset password</summary><p>Share the temporary password privately. The user must choose a new password at their next sign-in.</p>${form(req, url(kind, id) + '/password', version + input('password', 'Temporary password', '', 'type="password" minlength="12" maxlength="256" autocomplete="new-password" required') + input('password_confirmation', 'Confirm temporary password', '', 'type="password" minlength="12" maxlength="256" autocomplete="new-password" required') + area('reason', 'Reason', '', '1000'), 'Reset password')}</details>` : ''}
      <details class="workspace-panel"><summary>${kind === 'users' ? (archivedRow ? 'Reactivate account' : 'Deactivate account') : archivedRow ? 'Restore record' : 'Archive record'}</summary>
        <p>${kind === 'users' ? 'Deactivation blocks sign-in and invalidates access on the next request. The account and its history remain saved.' : 'Archiving removes the record from active workflows while preserving history. Restored content requires fresh publishing or approval.'}</p>
        ${form(
          req,
          url(kind, id) + (archivedRow ? '/restore' : '/archive'),
          version +
            area('reason', 'Reason', '', '1000') +
            '<label class="inquiry-check"><input name="confirmed" type="checkbox" value="yes" required> I confirm this action.</label>',
          archivedRow ? (kind === 'users' ? 'Reactivate' : 'Restore') : kind === 'users' ? 'Deactivate' : 'Archive',
        )}
      </details>${kind === 'users' ? `<details class="workspace-panel"><summary>Delete account</summary><p>Deletion is permanent. Accounts with linked records must be deactivated instead.</p>${form(req, url(kind, id) + '/delete', version + area('reason', 'Reason', '', '1000') + '<label>Type the account email to confirm<input name="confirmation_email" type="email" required></label>', 'Delete account')}</details>` : ''}<details><summary>Change history</summary><ul>${history.map((event) => `<li>${escape(event.action)} · ${escape(event.actor)} · ${escape(new Date(event.created_at).toISOString())}<p>${escape(event.reason)}</p></li>`).join('') || '<li>No changes recorded here yet.</li>'}</ul></details>`,
      );
    }),
  );
  router.post(root + '/users/:id/email', requireFormToken, run(async (req, res) => {
    const email = await records.changeEmail(req.params.id, req.body, req.session.staff);
    if (req.params.id === req.session.staff.email) { delete req.session.staff; return res.redirect(303, '/login'); }
    res.redirect(303, url('users', email));
  }));
  router.post(root + '/users/:id/password', requireFormToken, run(async (req, res) => {
    await records.resetPassword(req.params.id, req.body, req.session.staff);
    if (req.params.id === req.session.staff.email) { delete req.session.staff; return res.redirect(303, '/login'); }
    res.redirect(303, url('users', req.params.id));
  }));
  router.post(root + '/users/:id/delete', requireFormToken, run(async (req, res) => {
    if (req.body.confirmation_email !== req.params.id) throw new RecordError('Enter the account email to confirm deletion.');
    await records.deleteAccount(req.params.id, req.body, req.session.staff);
    if (req.params.id === req.session.staff.email) { delete req.session.staff; return res.redirect(303, '/login'); }
    res.redirect(303, url('users'));
  }));
  // POST /save updates a typed record through a transaction in the repository.
  // The form token prevents cross-site writes; record validation, authorization,
  // optimistic revision comparison, and the audit event are handled below HTTP.
  router.post(
    root + '/:kind/:id/save',
    requireFormToken,
    run(async (req, res) => {
      await records.save(req.params.kind, req.params.id, req.body, req.session.staff);
      res.redirect(303, url(req.params.kind, req.params.id));
    }),
  );
  // These POST routes are intentionally one state-transition handler: both
  // require explicit confirmation and a form token, while `action` determines
  // whether the repository marks the row inactive or reactivates it. Keeping
  // them as POST prevents a crawler, preview, or simple link from changing data.
  for (const action of ['archive', 'restore'])
    // POST /:kind/:id/:action records the state transition and reason; the
    // shared handler also clears the current admin session if that admin
    // deactivates their own account, preventing a stale cookie from retaining access.
    router.post(
      root + '/:kind/:id/' + action,
      requireFormToken,
      run(async (req, res) => {
        if (req.body.confirmed !== 'yes') throw new RecordError('Confirm this action.');
        await records.archive(req.params.kind, req.params.id, req.body, req.session.staff, action === 'restore');
        if (req.params.kind === 'users' && req.params.id === req.session.staff.email && action === 'archive') {
          delete req.session.staff;
          return res.redirect(303, '/login');
        }
        res.redirect(303, url(req.params.kind, req.params.id));
      }),
    );
}
module.exports = { registerAdminRecordRoutes };
