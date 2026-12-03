const { randomBytes } = require('node:crypto');

const directoryRoles = ['admin', 'editor', 'viewer', 'user'];
const profileRole = (role) => (role === 'user' ? 'Applicant' : role[0].toUpperCase() + role.slice(1));
const displayRole = (role) =>
  ['admin', 'editor', 'viewer'].includes(String(role).toLowerCase()) ? String(role).toLowerCase() : 'user';

const pageSize = 25;
const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char],
  );

function directoryUrl(email, page) {
  const query = new URLSearchParams();
  if (email) query.set('staffEmail', email);
  if (page > 1) query.set('staffPage', page);
  return '/admin/records/users' + (query.size ? '?' + query : '');
}

function renderDirectory({ accounts, email, page, token, notice, unavailable }) {
  const visible = accounts.slice(0, pageSize);
  return `<section class="dashboard-panel dashboard-directory" id="staff-access" aria-labelledby="staff-access-title">
    <header class="dashboard-panel-header dashboard-directory-header">
      <h2 id="staff-access-title">Accounts and roles</h2>
      <form class="staff-search" role="search" aria-label="All user accounts" method="get" action="/admin/records/users">
      <div class="staff-search-controls">
        <input type="search" id="staff-email" name="staffEmail" aria-label="Search by email" placeholder="Search by email" maxlength="254" value="${escapeHtml(email)}">
        <button class="dashboard-button dashboard-button-secondary" type="submit">Search</button>
        ${email ? '<a href="/admin/records/users">Clear</a>' : ''}
      </div>
      </form>
    </header>
    <p class="dashboard-directory-message">All user accounts. Users cannot access the admin dashboard.</p>
    ${notice ? `<p class="dashboard-directory-message" role="status">${escapeHtml(notice)}</p>` : ''}
    ${
      unavailable
        ? '<p class="dashboard-directory-message">User accounts are temporarily unavailable.</p>'
        : visible.length
          ? `<form class="staff-role-form" method="post" action="/admin/staff/roles">
        <input type="hidden" name="token" value="${escapeHtml(token)}">
        <input type="hidden" name="staffEmail" value="${escapeHtml(email)}">
        <input type="hidden" name="staffPage" value="${page}">
        <div class="dashboard-directory-labels" aria-hidden="true"><span>Email</span><span>Role</span></div>
        <ul class="staff-directory">${visible
          .map(
            (account) => `
        <li class="staff-directory-row">
          <span><a href="/admin/records/users/${encodeURIComponent(account.email)}">${escapeHtml(account.email)}</a>${account.account_active === false ? '<small> · Inactive</small>' : ''}${account.role !== 'user' && account.enrolled === false ? '<small> · Authenticator setup required</small>' : ''}</span>
          <div class="staff-role-control">
            <input type="hidden" name="email" value="${escapeHtml(account.email)}">
            <select name="role" aria-label="Role for ${escapeHtml(account.email)}">
              ${directoryRoles.map((role) => `<option value="${role}"${displayRole(account.role) === role ? ' selected' : ''}>${role[0].toUpperCase() + role.slice(1)}</option>`).join('')}
            </select>
          </div>
        </li>`,
          )
          .join('')}</ul>
        <div class="staff-directory-actions"><button class="dashboard-button" type="submit">Save changes</button></div>
        </form>`
          : '<p class="dashboard-directory-message">No user accounts found.</p>'
    }
    ${
      page > 1 || accounts.length > pageSize
        ? `<nav class="dashboard-pagination" aria-label="User accounts pages">
      ${page > 1 ? `<a href="${escapeHtml(directoryUrl(email, page - 1))}">Previous page</a>` : ''}
      ${accounts.length > pageSize ? `<a href="${escapeHtml(directoryUrl(email, page + 1))}">Next page</a>` : ''}
    </nav>`
        : ''
    }
</section>`;
}

function createStaffDirectory(db, profileAccounts = false) {
  const profiles = (trx) => trx.withSchema('srca').table('users');
  const directory = {
    async search(email = '', page = 1) {
      email = email.trim().toLowerCase();
      if (profileAccounts) {
        const { rows } = await db.raw(
          `
          SELECT email, role, account_active, enrolled FROM (
            SELECT lower(u.email) AS email,
              CASE WHEN lower(u.access_role) IN ('admin', 'editor', 'viewer')
                THEN lower(u.access_role) ELSE 'user' END AS role,
              u.account_active, coalesce(s.mfa_secret <> '', false) AS enrolled
            FROM srca.users u LEFT JOIN staff_accounts s ON lower(s.email) = lower(u.email)
            WHERE lower(u.email) <> 'system@srca.invalid'
            UNION ALL
            SELECT lower(s.email), s.role, true, coalesce(s.mfa_secret <> '', false)
            FROM staff_accounts s
            WHERE lower(s.email) <> 'system@srca.invalid'
              AND NOT EXISTS (SELECT 1 FROM srca.users u WHERE lower(u.email) = lower(s.email))
          ) accounts
          WHERE strpos(email, ?) > 0
          ORDER BY email LIMIT ? OFFSET ?
        `,
          [email, pageSize + 1, (page - 1) * pageSize],
        );
        return rows;
      }
      return db('staff_accounts')
        .select('email', 'role')
        .select(db.raw("coalesce(mfa_secret <> '', false) AS enrolled"))
        .whereRaw('lower(email) <> ?', ['system@srca.invalid'])
        .whereRaw('strpos(lower(email), ?) > 0', [email])
        .orderBy('email')
        .limit(pageSize + 1)
        .offset((page - 1) * pageSize);
    },
    async changeRoles(actor, changes) {
      if (!Array.isArray(changes) || !changes.length || changes.length > pageSize ||
          changes.some(change => typeof change?.email !== 'string' || !change.email.trim() ||
            change.email.length > 254 || !directoryRoles.includes(change.role)) ||
          new Set(changes.map(change => change.email.trim().toLowerCase())).size !== changes.length) {
        return 'Choose valid user accounts and roles.';
      }
      // Promote first and change the acting admin last so an enrolled successor can take over.
      const ordered = changes.map(change => ({ ...change, email: change.email.trim().toLowerCase() }))
        .sort((a, b) => Number(a.email === actor.email) - Number(b.email === actor.email) ||
          Number(b.role === 'admin') - Number(a.role === 'admin'));
      const rejected = new Error('Role changes were not saved.');
      let notice;
      try {
        return await db.transaction(async trx => {
          await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
          let updated = false;
          for (const change of ordered) {
            notice = await directory.changeRole(actor, change.email, change.role, trx);
            if (notice === 'Role updated.') updated = true;
            else if (notice !== 'That role is already assigned.') throw rejected;
          }
          return updated ? 'Roles updated.' : 'No role changes to save.';
        });
      } catch (error) {
        if (error === rejected) return notice;
        throw error;
      }
    },
    changeRole(actor, email, role, connection = db) {
      if (typeof email !== 'string' || !directoryRoles.includes(role))
        return Promise.resolve('Choose a valid user account and role.');
      email = email.trim().toLowerCase();
      if (!email || email === 'system@srca.invalid') return Promise.resolve('User account not found.');
      return connection.transaction(async (trx) => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        const admin = await trx('staff_accounts')
          .where({
            email: actor.email,
            role: 'admin',
            mfa_secret: actor.enrollment,
            password_hash: actor.passwordHash,
          })
          .whereRaw("to_jsonb(staff_accounts)->>'account_active' IS DISTINCT FROM 'false'")
          .forUpdate()
          .first('email');
        if (!admin) return 'Your administrator access has changed.';
        const actorProfile =
          profileAccounts &&
          (await profiles(trx)
            .whereRaw('lower(email) = ?', [actor.email])
            .forUpdate()
            .first('user_id', 'access_role', 'account_active', 'mfa_enabled'));
        if (
          profileAccounts &&
          ((actorProfile &&
            (!actorProfile.account_active ||
              actorProfile.mfa_enabled ||
              displayRole(actorProfile.access_role) !== 'admin')) ||
            (actor.userId && String(actorProfile?.user_id) !== String(actor.userId)))
        ) {
          return 'Your administrator access has changed.';
        }
        const profile =
          profileAccounts &&
          (await profiles(trx)
            .whereRaw('lower(email) = ?', [email])
            .forUpdate()
            .first('user_id', 'access_role', 'account_active'));
        const account = await trx('staff_accounts')
          .whereRaw('lower(email) = ?', [email])
          .forUpdate()
          .first('email', 'role', 'mfa_secret');
        if (!profile && !account) return 'User account not found.';
        const currentRole = displayRole(profile ? profile.access_role : account.role);
        if (currentRole === role && (account?.role === role || (!account && role === 'user')))
          return 'That role is already assigned.';
        if (currentRole === 'admin' && account?.mfa_secret && role !== 'admin') {
          const otherAdmins = trx('staff_accounts as s')
            .where({ 's.role': 'admin' })
            .whereRaw("to_jsonb(s)->>'account_active' IS DISTINCT FROM 'false'")
            .whereRaw('lower(s.email) <> ?', [email])
            .whereNotNull('s.mfa_secret')
            .whereNot('s.mfa_secret', '');
          if (profileAccounts) {
            otherAdmins.whereRaw(`(
              NOT EXISTS (SELECT 1 FROM srca.users u WHERE lower(u.email) = lower(s.email))
              OR EXISTS (SELECT 1 FROM srca.users u WHERE lower(u.email) = lower(s.email)
                AND u.account_active = true AND u.access_role = 'Admin'
                AND u.mfa_enabled = false)
            )`);
          }
          const otherAdmin = await otherAdmins.first('s.email');
          if (!otherAdmin) return 'At least one admin with MFA must remain.';
        }
        if (profile) {
          const { rows } = await trx.raw(
            "SELECT set_config('srca.actor_user_id', user_id::text, true) FROM srca.users WHERE email = 'system@srca.invalid' AND account_active = false LIMIT 1",
          );
          if (!rows.length) throw new Error('SR&C system audit user is missing.');
          await profiles(trx)
            .where({ user_id: profile.user_id })
            .update({ access_role: profileRole(role) });
        }
        if (account) {
          await trx('staff_accounts').where({ email: account.email }).update({ role });
        } else if (role !== 'user') {
          // A new staff profile also needs an administrator-provisioned RDS password before sign-in.
          const passwordHash = randomBytes(16).toString('hex') + ':' + randomBytes(64).toString('hex');
          await trx('staff_accounts').insert({
            email, role, password_hash: passwordHash, password_reset_required: true,
          });
        }
        return 'Role updated.';
      });
    },
  };
  return directory;
}

module.exports = { createStaffDirectory, directoryRoles, directoryUrl, pageSize, renderDirectory };
