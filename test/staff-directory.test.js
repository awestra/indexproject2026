const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const knex = require('knex');
const { createStaffDirectory, renderDirectory, pageSize } = require('../server/staff-directory');
const { fieldReports, normalizeReport } = require('../server/field-reports');
const fieldReportsMigration = require('../migrations/202612010003_field_reports');
const userRoleMigration = require('../migrations/202612020001_directory_user_role');
const { createApp, hashPassword } = require('../index');
const { createDemoCrm } = require('../server/demo-crm');
const { demoManagement } = require('../server/site-management');
const { createStaffEnrollment } = require('../server/staff-enrollment');
const { generateSecret, authenticatorCode, decryptSecret } = require('../server/staff-mfa');

// Exercise the actual Knex queries against PostgreSQL, without a hosted database.
async function database(t) {
  const postgres = new PGlite();
  await postgres.waitReady;
  await postgres.exec(`
    CREATE SCHEMA srca;
    SET search_path TO srca, public;
    CREATE TABLE srca.users (
      user_id bigint PRIMARY KEY, email text UNIQUE NOT NULL,
      access_role text CHECK(access_role IN ('Admin','Editor','Viewer','Applicant')),
      account_active boolean NOT NULL, authentication_provider_account_reference text,
      mfa_enabled boolean NOT NULL DEFAULT false
    );
    CREATE TABLE staff_accounts (
      email text PRIMARY KEY, role text NOT NULL,
      password_hash text NOT NULL, mfa_secret text, mfa_last_step bigint,
      CONSTRAINT staff_accounts_role_check CHECK(role IN ('admin','editor','viewer'))
    );
    INSERT INTO srca.users VALUES
      (0,'system@srca.invalid','Admin',false,null),
      (1,'admin@example.test','Admin',true,'admin@example.test'),
      (2,'backup@example.test','Admin',true,'backup@example.test'),
      (3,'user@example.test','Applicant',true,'user@example.test'),
      (4,'viewer@example.test','Viewer',true,'viewer@example.test'),
      (5,'inactive@example.test','Applicant',false,'inactive@example.test');
    INSERT INTO staff_accounts(email,role,password_hash,mfa_secret) VALUES
      ('admin@example.test','admin','fixture-hash','admin-enrollment'),
      ('backup@example.test','admin','fixture-hash','backup-enrollment'),
      ('viewer@example.test','viewer','fixture-hash','viewer-enrollment'),
      ('legacy@example.test','editor','fixture-hash','legacy-enrollment');
  `);
  const db = knex({ client: 'pg', pool: { min: 0, max: 1 } });
  const connection = {
    query(config, callback) {
      postgres.query(config.text, config.values).then(
        (result) =>
          callback(null, {
            rows: result.rows,
            rowCount: result.affectedRows,
            command: config.text.trim().split(/\s+/)[0].toUpperCase(),
          }),
        callback,
      );
    },
  };
  db.client.acquireConnection = async () => connection;
  db.client.releaseConnection = async () => {};
  t.after(async () => {
    await db.destroy();
    await postgres.close();
  });
  await userRoleMigration.up(db);
  return db;
}

test('ten field photos survive report retries without duplicate records or replacement', async (t) => {
  const db = await database(t);
  await fieldReportsMigration.up(db);
  const reports = fieldReports(db);
  const inputs = Array.from({ length: 10 }, (_, index) => ({
    id: randomUUID(), project: 'Education', date: '2026-12-02',
    entryType: 'visit', people: '1', notes: 'Offline entry ' + index,
    photo: Buffer.from([255, 216, 255, index, 255, 217]).toString('base64'),
    consent: { names: 'Test participant', recordedAt: '2026-12-02T15:00:00.000Z' },
  }));
  assert.equal(normalizeReport({ ...inputs[0], consent: null }), null);

  // Simulate a draft whose report was synced by the old client without its photo.
  const { photo, consent, ...legacyReport } = inputs[0];
  assert.equal(await reports.submit('1', normalizeReport(legacyReport)), true);
  assert.equal(await reports.submit('2', normalizeReport(inputs[0])), false);

  for (const input of inputs) {
    const report = normalizeReport(input);
    assert.equal(await reports.submit('1', report), true);
    assert.equal(await reports.submit('1', report), true);
    assert.equal(await reports.photo(input.id), input.photo);
  }
  const pending = await reports.pending();
  assert.equal(pending.length, 10);
  assert.deepEqual(new Set(pending.map(row => row.id)), new Set(inputs.map(input => input.id)));
  assert.ok(pending.every(row => row.payload.consent.names === consent.names && !('photo' in row.payload)));
  assert.equal(await reports.submit('1', normalizeReport({ ...inputs[0], photo: inputs[1].photo })), false);
  assert.equal(await reports.photo(inputs[0].id), photo);
});

const actor = {
  email: 'admin@example.test',
  role: 'admin',
  userId: '1',
  enrollment: 'admin-enrollment',
  passwordHash: 'fixture-hash',
};

test('first-time MFA enrollment confirms the code and never replaces an existing authenticator', async (t) => {
  const db = await database(t);
  const key = Buffer.alloc(32, 7);
  const enroll = createStaffEnrollment(db, true, () => key);
  const seed = generateSecret();
  const step = Math.floor(Date.now() / 30000);
  const code = authenticatorCode(seed, step);
  const account = { email: 'user@example.test', userId: '3', role: 'editor', passwordHash: 'pending-hash' };
  await db.withSchema('srca').table('users').where({ user_id: 3 }).update({ access_role: 'Editor' });
  assert.equal(await enroll(account, seed, 'invalid'), undefined);
  assert.equal(await db('staff_accounts').where({ email: account.email }).first(), undefined);
  const enrolled = await enroll(account, seed, code);
  assert.equal(decryptSecret(enrolled.enrollment, key, account.email), seed);
  const saved = await db('staff_accounts').where({ email: account.email }).first();
  assert.equal(saved.password_hash, 'pending-hash');
  assert.equal(Number(saved.mfa_last_step), step);
  assert.equal(await enroll(account, generateSecret(), code), undefined);
  assert.equal(await enroll(account, seed, code), undefined);
  assert.equal((await db('staff_accounts').where({ email: account.email }).first()).mfa_secret, saved.mfa_secret);

  await db('staff_accounts').where({ email: 'legacy@example.test' }).update({ mfa_secret: null });
  const legacy = { email: 'legacy@example.test', role: 'editor', passwordHash: 'fixture-hash' };
  assert.equal(await enroll({ ...legacy, passwordHash: 'stale-hash' }, seed, code), undefined);
  assert.ok(await enroll(legacy, seed, code));
  assert.equal(await enroll({ email: 'missing@example.test', role: 'admin', passwordHash: 'hash' }, seed, code), undefined);
  await db.withSchema('srca').table('users').where({ user_id: 5 }).update({ access_role: 'Admin' });
  assert.equal(await enroll({ email: 'inactive@example.test', userId: '5', role: 'admin', passwordHash: 'hash' }, seed, code), undefined);
  assert.equal(await enroll({ email: 'viewer@example.test', userId: '4', role: 'admin', passwordHash: 'fixture-hash' }, seed, code), undefined);
});

test('password-authenticated staff can set up MFA before gaining dashboard access', async (t) => {
  const db = await database(t);
  await db.withSchema('srca').table('users').where({ user_id: 3 }).update({ access_role: 'Editor' });
  const profile = email => db.withSchema('srca').table('users').where({ email }).first();
  const app = createApp({
    secret: 'self-service-enrollment-test',
    findStaff: email => db('staff_accounts').where({ email }).first(),
    loadStaffByEmail: profile,
    loadStaffByAuthId: profile,
    loadStaff: id => db.withSchema('srca').table('users').where({ user_id: id }).first(),
    authenticateWithSupabase: async (email, password) => password === 'correct-password'
      ? { data: { user: { id: email }, session: { access_token: 'test', refresh_token: 'test', expires_in: 3600 } } }
      : { error: { status: 400 } },
    enrollStaff: createStaffEnrollment(db, true, () => Buffer.alloc(32, 7)),
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie;
  const request = async (url, fields) => {
    const response = await fetch(base + url, {
      redirect: 'manual', method: fields ? 'POST' : 'GET',
      headers: cookie ? { cookie } : {},
      ...(fields ? { body: new URLSearchParams(fields) } : {}),
    });
    const session = response.headers.getSetCookie().find(value => value.startsWith('srca.sid='));
    if (session) cookie = session.split(';')[0];
    return response;
  };
  const tokenFrom = html => html.match(/name="token" value="([^"]+)"/)[1];
  assert.equal((await request('/login/mfa/setup')).headers.get('location'), '/login');
  const token = tokenFrom(await (await request('/login')).text());
  const wrong = await request('/login', { token, email: 'user@example.test', password: 'wrong-password' });
  assert.equal(wrong.status, 401);
  assert.doesNotMatch(await wrong.text(), /data:image|<code>/);
  const login = await request('/login', { token, email: 'user@example.test', password: 'correct-password' });
  assert.equal(login.headers.get('location'), '/login/mfa/setup');
  assert.equal((await request('/admin')).headers.get('location'), '/login');
  const setup = await request('/login/mfa/setup');
  assert.equal(setup.headers.get('cache-control'), 'no-store');
  const html = await setup.text();
  assert.match(html, /data:image\/png;base64,/);
  const seed = html.match(/<code>([A-Z2-7]+)<\/code>/)[1];
  assert.equal(await db('staff_accounts').where({ email: 'user@example.test' }).first(), undefined);
  const setupToken = tokenFrom(html);
  assert.equal((await request('/login/mfa/setup', { code: '123456' })).status, 403);
  assert.equal((await request('/login/mfa/setup', { token: setupToken, code: 'invalid' })).status, 401);
  const code = authenticatorCode(seed, Math.floor(Date.now() / 30000));
  const completed = await request('/login/mfa/setup', { token: setupToken, code, rememberBrowser: 'yes' });
  assert.equal(completed.headers.get('location'), '/admin');
  assert.ok(completed.headers.getSetCookie().some(value => value.startsWith('srca.mfa=')));
  assert.equal((await (await request('/session')).json()).role, 'editor');
  assert.equal((await request('/admin')).status, 200);
  assert.equal((await request('/login/mfa/setup')).headers.get('location'), '/login');
});

test('all-user directory combines profiles and legacy users, deduplicates, searches and paginates', async (t) => {
  const db = await database(t);
  const directory = createStaffDirectory(db, true);
  const all = await directory.search('', 1);
  assert.equal(all.length, 6);
  assert.equal(all.filter((row) => row.email === 'admin@example.test').length, 1);
  assert.equal(all.find((row) => row.email === 'user@example.test').role, 'user');
  assert.equal(all.find((row) => row.email === 'inactive@example.test').account_active, false);
  assert.equal(
    all.some((row) => row.email === 'system@srca.invalid'),
    false,
  );
  assert.equal(
    all.some((row) => 'password_hash' in row || 'mfa_secret' in row),
    false,
  );
  assert.deepEqual(
    (await directory.search('USER@', 1)).map((row) => row.email),
    ['user@example.test'],
  );
  const html = renderDirectory({ accounts: all, email: '', page: 1, token: 'csrf' });
  for (const role of ['admin', 'editor', 'viewer', 'user']) assert.ok(html.includes(`value="${role}"`));
  assert.match(html, /value="user" selected/);
  assert.equal((html.match(/>Save changes<\/button>/g) || []).length, 1);
  assert.equal((html.match(/action="\/admin\/staff\/roles"/g) || []).length, 1);
  assert.ok(html.indexOf('>Save changes</button>') > html.indexOf('</ul>'));
  for (let i = 10; i < 40; i++) {
    await db
      .withSchema('srca')
      .table('users')
      .insert({
        user_id: i,
        email: `paged-${i}@example.test`,
        access_role: 'Applicant',
        account_active: true,
      });
  }
  const first = await directory.search('', 1);
  const second = await directory.search('', 2);
  assert.equal(first.length, pageSize + 1);
  assert.equal(new Set([...first.slice(0, pageSize), ...second].map((row) => row.email)).size, 36);
  assert.match(renderDirectory({ accounts: first, email: '', page: 1, token: 'csrf' }), /Next page/);
  const escaped = renderDirectory({
    accounts: [{ email: '<img onerror=alert(1)>', role: 'user' }],
    email: '',
    page: 1,
    token: 'csrf',
  });
  assert.doesNotMatch(escaped, /<img/);
});

test('one save applies multiple roles atomically and protects the last admin', async (t) => {
  const db = await database(t);
  const directory = createStaffDirectory(db, true);
  assert.equal(await directory.changeRoles(actor, [
    { email: 'user@example.test', role: 'editor' },
    { email: 'viewer@example.test', role: 'user' },
  ]), 'Roles updated.');
  assert.equal((await db.withSchema('srca').table('users').where({ email: 'user@example.test' }).first()).access_role, 'Editor');
  assert.equal((await db('staff_accounts').where({ email: 'viewer@example.test' }).first()).role, 'user');
  assert.equal(await directory.changeRoles(actor, [
    { email: 'user@example.test', role: 'viewer' },
    { email: 'missing@example.test', role: 'user' },
  ]), 'User account not found.');
  assert.equal((await db('staff_accounts').where({ email: 'user@example.test' }).first()).role, 'editor');
  assert.equal(await directory.changeRoles(actor, [
    { email: actor.email, role: 'user' },
    { email: 'backup@example.test', role: 'user' },
  ]), 'At least one admin with MFA must remain.');
  assert.equal((await db('staff_accounts').where({ email: 'backup@example.test' }).first()).role, 'admin');
  assert.equal(await directory.changeRoles(actor, [
    { email: actor.email, role: 'admin' },
    { email: actor.email.toUpperCase(), role: 'user' },
  ]), 'Choose valid user accounts and roles.');
  // The acting admin can be demoted along with other changes in a successful save.
  assert.equal(await directory.changeRoles(actor, [
    { email: actor.email, role: 'user' },
    { email: 'viewer@example.test', role: 'admin' },
  ]), 'Roles updated.');
});

test('roles synchronize profiles and enrollments without changing passwords or MFA secrets', async (t) => {
  const db = await database(t);
  const directory = createStaffDirectory(db, true);
  assert.equal(await directory.changeRole(actor, 'USER@example.test', 'editor'), 'Role updated.');
  assert.equal((await db.withSchema('srca').table('users').where({ user_id: 3 }).first()).access_role, 'Editor');
  const pending = await db('staff_accounts').where({ email: 'user@example.test' }).first();
  assert.equal(pending.role, 'editor');
  assert.equal(pending.mfa_secret, null, 'new staff must complete MFA enrollment');
  assert.match(
    renderDirectory({ accounts: await directory.search('user@', 1), email: '', page: 1, token: 'csrf' }),
    /Authenticator setup required/,
  );
  const before = await db('staff_accounts').where({ email: 'viewer@example.test' }).first();
  assert.equal(await directory.changeRole(actor, 'viewer@example.test', 'user'), 'Role updated.');
  assert.equal((await db.withSchema('srca').table('users').where({ user_id: 4 }).first()).access_role, 'Applicant');
  const downgraded = await db('staff_accounts').where({ email: before.email }).first();
  assert.equal(downgraded.role, 'user');
  assert.equal(downgraded.mfa_secret, before.mfa_secret);
  assert.equal(downgraded.password_hash, before.password_hash);
  assert.equal(await directory.changeRole(actor, 'viewer@example.test', 'admin'), 'Role updated.');
  assert.equal((await db('staff_accounts').where({ email: before.email }).first()).mfa_secret, before.mfa_secret);
  assert.equal(await directory.changeRole(actor, 'missing@example.test', 'user'), 'User account not found.');
  assert.equal(await directory.changeRole(actor, 'system@srca.invalid', 'viewer'), 'User account not found.');
  assert.equal(
    await directory.changeRole(actor, 'user@example.test', 'owner'),
    'Choose a valid user account and role.',
  );
});

test('stale administrators and removal of the last usable admin are rejected', async (t) => {
  const db = await database(t);
  const directory = createStaffDirectory(db, true);
  await db.withSchema('srca').table('users').where({ user_id: 2 }).update({ account_active: false });
  assert.equal(await directory.changeRole(actor, actor.email, 'user'), 'At least one admin with MFA must remain.');
  await db
    .withSchema('srca')
    .table('users')
    .where({ user_id: 2 })
    .update({ account_active: true, authentication_provider_account_reference: null });
  assert.equal(await directory.changeRole(actor, actor.email, 'user'), 'At least one admin with MFA must remain.');
  assert.equal((await db('staff_accounts').where({ email: actor.email }).first()).role, 'admin');
  await db.withSchema('srca').table('users').where({ user_id: 1 }).update({ access_role: 'Viewer' });
  assert.equal(
    await directory.changeRole(actor, 'user@example.test', 'admin'),
    'Your administrator access has changed.',
  );
  assert.equal((await db.withSchema('srca').table('users').where({ user_id: 3 }).first()).access_role, 'Applicant');
});

test('a failed staff-record update rolls back the matching profile change', async (t) => {
  const db = await database(t);
  await db.raw(`CREATE FUNCTION reject_role_update() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Test failure'; END $$`);
  await db.raw(
    'CREATE TRIGGER test_failure BEFORE UPDATE ON staff_accounts FOR EACH ROW EXECUTE FUNCTION reject_role_update()',
  );
  await assert.rejects(createStaffDirectory(db, true).changeRole(actor, 'viewer@example.test', 'user'), /Test failure/);
  assert.equal((await db.withSchema('srca').table('users').where({ user_id: 4 }).first()).access_role, 'Viewer');
  assert.equal((await db('staff_accounts').where({ email: 'viewer@example.test' }).first()).role, 'viewer');
});

test('legacy accounts support User without changing existing staff permissions', async (t) => {
  const db = await database(t);
  const directory = createStaffDirectory(db, false);
  assert.equal(await directory.changeRole(actor, 'legacy@example.test', 'user'), 'Role updated.');
  assert.equal((await directory.search('legacy', 1))[0].role, 'user');
  assert.equal(await directory.changeRole(actor, 'legacy@example.test', 'viewer'), 'Role updated.');
});

test('HTTP role changes are admin-only and users lose existing dashboard sessions', async (t) => {
  const db = await database(t);
  await db.withSchema('srca').table('users').insert({
    user_id: 6,
    email: 'editor@example.test',
    access_role: 'Editor',
    account_active: true,
    authentication_provider_account_reference: 'editor@example.test',
  });
  await db('staff_accounts').insert({
    email: 'editor@example.test',
    role: 'editor',
    password_hash: 'fixture-hash',
    mfa_secret: 'editor-enrollment',
  });
  const profile = (email) => db.withSchema('srca').table('users').where({ email }).first();
  const app = createApp({
    secret: 'role-permissions-test-secret',
    staffDirectory: createStaffDirectory(db, true),
    management: demoManagement(),
    crm: createDemoCrm(
      new Map([
        ['admin@example.test', { role: 'admin' }],
        ['editor@example.test', { role: 'editor' }],
      ]),
    ),
    loadStaffByEmail: profile,
    loadStaffByAuthId: profile,
    loadStaff: (id) => db.withSchema('srca').table('users').where({ user_id: id }).first(),
    authenticateWithSupabase: async (email) => ({
      data: { user: { id: email }, session: { access_token: 'test', refresh_token: 'test', expires_in: 3600 } },
    }),
    findStaff: (email) => db('staff_accounts').where({ email }).first(),
    consumeStaffCode: async (email, enrollment, code) =>
      code === '123456'
        ? (await db('staff_accounts').where({ email, mfa_secret: enrollment }).first())?.role
        : undefined,
    countAccounts: async () => 6,
    checkDatabase: async () => ({ rows: [{ now: 'test' }] }),
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const cookie = (response) =>
    response.headers
      .getSetCookie()
      .find((value) => value.startsWith('srca.sid='))
      .split(';')[0];
  const request = (url, session, fields) =>
    fetch(base + url, {
      redirect: 'manual',
      method: fields ? 'POST' : 'GET',
      headers: session ? { cookie: session } : {},
      ...(fields ? { body: new URLSearchParams(fields) } : {}),
    });
  async function login(email, staff = true) {
    const form = await request('/login');
    const token = (await form.text()).match(/name="token" value="([^"]+)"/)[1];
    let response = await request('/login', cookie(form), { email, password: 'test-password', token });
    if (staff) {
      assert.equal(response.headers.get('location'), '/login/mfa');
      const challenge = await request('/login/mfa', cookie(response));
      const token = (await challenge.text()).match(/name="token" value="([^"]+)"/)[1];
      response = await request('/login/mfa', cookie(response), { token, code: '123456' });
    }
    assert.equal(response.headers.get('location'), staff ? '/admin' : '/');
    const session = cookie(response);
    return { session, state: await (await request('/session', session)).json() };
  }
  const admin = await login(actor.email);
  const user = await login('user@example.test', false);
  assert.equal((await request('/admin', user.session)).status, 403);
  assert.equal((await request('/admin/metrics', user.session)).status, 403);
  assert.equal((await request('/db-test', user.session)).status, 403);
  assert.equal((await request('/crm', user.session)).status, 403);
  assert.equal((await request('/site-management', user.session)).status, 403);
  assert.equal((await request('/site-management/new/story', user.session)).status, 403);
  assert.equal(
    (
      await request('/admin/staff/role', user.session, {
        token: user.state.formToken,
        email: actor.email,
        role: 'user',
      })
    ).status,
    403,
  );
  for (const email of ['viewer@example.test', 'editor@example.test']) {
    const staff = await login(email);
    assert.equal((await request('/admin', staff.session)).status, 200);
    const content = await request('/site-management', staff.session);
    assert.equal(content.status, 200);
    const contentHtml = await content.text();
    if (email.startsWith('viewer')) assert.doesNotMatch(contentHtml, /Add content/);
    else assert.match(contentHtml, /Add content/);
    assert.equal((await request('/crm', staff.session)).status, email.startsWith('viewer') ? 403 : 200);
    assert.equal((await request('/admin/metrics', staff.session)).status, 403);
    assert.equal(
      (
        await request('/admin/staff/role', staff.session, {
          token: staff.state.formToken,
          email: actor.email,
          role: 'user',
        })
      ).status,
      403,
    );
  }
  const html = await (await request('/admin', admin.session)).text();
  assert.match(html, /Role for user@example.test/);
  assert.match(html, /value="user" selected/);
  assert.equal((await request('/admin/staff/roles', admin.session, {
    email: 'user@example.test', role: 'editor',
  })).status, 403);
  assert.equal((await request('/admin/staff/roles', user.session, {
    token: user.state.formToken, email: actor.email, role: 'user',
  })).status, 403);
  const bulk = new URLSearchParams();
  bulk.set('token', admin.state.formToken);
  bulk.set('staffEmail', 'example');
  bulk.set('staffPage', '2');
  for (const [email, role] of [['user@example.test', 'viewer'], ['legacy@example.test', 'viewer']]) {
    bulk.append('email', email);
    bulk.append('role', role);
  }
  assert.equal((await request('/admin/staff/roles', admin.session, bulk)).headers.get('location'),
    '/admin?staffEmail=example&staffPage=2#staff-access');
  assert.equal((await db('staff_accounts').where({ email: 'legacy@example.test' }).first()).role, 'viewer');
  assert.equal((await db('staff_accounts').where({ email: 'user@example.test' }).first()).role, 'viewer');
  assert.equal(
    (await request('/admin/staff/role', admin.session, { email: 'user@example.test', role: 'admin' })).status,
    403,
  );
  assert.equal(
    (
      await request('/admin/staff/role', admin.session, {
        token: admin.state.formToken,
        email: 'user@example.test',
        role: 'owner',
      })
    ).status,
    400,
  );
  const viewer = await login('viewer@example.test');
  const saved = await request('/admin/staff/role', admin.session, {
    token: admin.state.formToken,
    email: 'VIEWER@example.test',
    role: 'user',
  });
  assert.equal(saved.status, 303);
  assert.equal((await request('/admin', viewer.session)).headers.get('location'), '/login');
  const downgraded = await login('viewer@example.test', false);
  assert.equal((await request('/admin', downgraded.session)).status, 403);
  const promoted = await request('/admin/staff/role', admin.session, {
    token: admin.state.formToken,
    email: 'user@example.test',
    role: 'editor',
  });
  assert.equal(promoted.status, 303);
  assert.equal((await request('/admin', user.session)).headers.get('location'), '/login');
  // Demoting oneself clears the session immediately, even before the next request.
  const self = await request('/admin/staff/role', admin.session, {
    token: admin.state.formToken,
    email: actor.email,
    role: 'user',
  });
  assert.equal(self.headers.get('location'), '/login');
  assert.equal((await request('/admin', admin.session)).headers.get('location'), '/login');
});

test('a legacy User can sign in without MFA and cannot retain access after its role changes', async (t) => {
  const password = 'ordinary-user-password';
  const account = { role: 'user', password_hash: await hashPassword(password) };
  const app = createApp({ secret: 'legacy-user-test-secret', findStaff: async () => account });
  const server = app.listen(0, '127.0.0.1');
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const form = await fetch(base + '/login');
  const cookie = (response) =>
    response.headers
      .getSetCookie()
      .find((value) => value.startsWith('srca.sid='))
      .split(';')[0];
  const token = (await form.text()).match(/name="token" value="([^"]+)"/)[1];
  const signedIn = await fetch(base + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: cookie(form) },
    body: new URLSearchParams({ token, email: 'user@example.test', password }),
  });
  assert.equal(signedIn.headers.get('location'), '/');
  const session = cookie(signedIn);
  assert.equal((await fetch(base + '/admin', { redirect: 'manual', headers: { cookie: session } })).status, 403);
  account.role = 'viewer';
  assert.equal(
    (await fetch(base + '/admin', { redirect: 'manual', headers: { cookie: session } })).headers.get('location'),
    '/login',
  );
});
