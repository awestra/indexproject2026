const { roles } = require('./staff-mfa');

const pageSize = 25;
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function directoryUrl(email, page) {
  const query = new URLSearchParams();
  if (email) query.set('staffEmail', email);
  if (page > 1) query.set('staffPage', page);
  return '/admin' + (query.size ? '?' + query : '') + '#staff-access';
}

function renderDirectory({ accounts, email, page, token, notice, unavailable }) {
  const visible = accounts.slice(0, pageSize);
  return `<section class="dashboard-panel dashboard-directory" id="staff-access" aria-labelledby="staff-access-title">
    <header class="dashboard-panel-header dashboard-directory-header">
      <h2 id="staff-access-title">Staff access</h2>
      <form class="staff-search" role="search" aria-label="Staff accounts" method="get" action="/admin#staff-access">
      <div class="staff-search-controls">
        <input type="search" id="staff-email" name="staffEmail" aria-label="Search by email" placeholder="Search by email" maxlength="254" value="${escapeHtml(email)}">
        <button class="dashboard-button dashboard-button-secondary" type="submit">Search</button>
        ${email ? '<a href="/admin#staff-access">Clear</a>' : ''}
      </div>
      </form>
    </header>
    ${notice ? `<p class="dashboard-directory-message" role="status">${escapeHtml(notice)}</p>` : ''}
    ${unavailable ? '<p class="dashboard-directory-message">Staff accounts are temporarily unavailable.</p>' :
      visible.length ? `<div class="dashboard-directory-labels" aria-hidden="true"><span>Email</span><span>Role</span></div>
        <ul class="staff-directory">${visible.map(account => `
        <li class="staff-directory-row">
          <span>${escapeHtml(account.email)}</span>
          <form method="post" action="/admin/staff/role">
            <input type="hidden" name="token" value="${escapeHtml(token)}">
            <input type="hidden" name="email" value="${escapeHtml(account.email)}">
            <input type="hidden" name="staffEmail" value="${escapeHtml(email)}">
            <input type="hidden" name="staffPage" value="${page}">
            <select name="role" aria-label="Role for ${escapeHtml(account.email)}">
              ${roles.map(role => `<option value="${role}"${account.role === role ? ' selected' : ''}>${role[0].toUpperCase() + role.slice(1)}</option>`).join('')}
            </select>
            <button class="dashboard-button dashboard-button-secondary" type="submit">Save</button>
          </form>
        </li>`).join('')}</ul>` : '<p class="dashboard-directory-message">No staff accounts found.</p>'}
    ${page > 1 || accounts.length > pageSize ? `<nav class="dashboard-pagination" aria-label="Staff accounts pages">
      ${page > 1 ? `<a href="${escapeHtml(directoryUrl(email, page - 1))}">Previous page</a>` : ''}
      ${accounts.length > pageSize ? `<a href="${escapeHtml(directoryUrl(email, page + 1))}">Next page</a>` : ''}
    </nav>` : ''}
</section>`;
}

function createStaffDirectory(db, authProfiles = false) {
  return {
    search(email, page) {
      return db('staff_accounts').select('email', 'role')
        .whereRaw('strpos(lower(email), ?) > 0', [email])
        .orderBy('email').limit(pageSize + 1).offset((page - 1) * pageSize);
    },
    changeRole(actor, email, role) {
      return db.transaction(async trx => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        const admin = await trx('staff_accounts').where({
          email: actor.email, role: 'admin', mfa_secret: actor.enrollment, password_hash: actor.passwordHash,
        }).forUpdate().first('email');
        if (!admin) return 'Your administrator access has changed.';
        const account = await trx('staff_accounts').where({ email }).forUpdate().first('role', 'mfa_secret');
        if (!account) return 'Staff account not found.';
        if (account.role === role) return 'That role is already assigned.';
        if (account.role === 'admin' && account.mfa_secret && role !== 'admin') {
          const otherAdmin = await trx('staff_accounts').where({ role: 'admin' })
            .whereNot('email', email).whereNotNull('mfa_secret').first('email');
          if (!otherAdmin) return 'At least one admin with MFA must remain.';
        }
        if (authProfiles) {
          const profiles = () => trx.withSchema('srca').table('users');
          const profile = await profiles().whereRaw('lower(email) = ?', [email])
            .whereIn('access_role', ['Admin', 'Editor', 'Viewer']).first('user_id');
          if (profile) {
            const { rows } = await trx.raw("SELECT set_config('srca.actor_user_id', user_id::text, true) FROM srca.users WHERE email = 'system@srca.invalid' AND account_active = false LIMIT 1");
            if (!rows.length) throw new Error('SR&C system audit user is missing.');
            await profiles().where({ user_id: profile.user_id }).update({ access_role: role[0].toUpperCase() + role.slice(1) });
          }
        }
        await trx('staff_accounts').where({ email }).update({ role });
        return 'Role updated.';
      });
    },
  };
}

module.exports = { createStaffDirectory, directoryUrl, pageSize, renderDirectory };
