const { once } = require('node:events');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp, hashPassword } = require('./index');

test('staff routes require login and logout revokes access', async t => {
  const password = 'test-password-for-staff';
  const passwordHash = await hashPassword(password);
  const accounts = new Map([
    ['staff@example.com', { role: 'admin', password_hash: passwordHash }],
    ['member@example.com', { role: 'member', password_hash: passwordHash }],
  ]);
  let databaseChecks = 0;
  let metricReads = 0;
  const submittedInquiries = [];
  const app = createApp({
    secret: 'test-specific-session-secret',
    secureCookies: true,
    findStaff: async email => accounts.get(email),
    savePublicInquiry: async inquiry => submittedInquiries.push(inquiry),
    countAccounts: async () => {
      metricReads += 1;
      return accounts.size;
    },
    checkDatabase: async () => {
      databaseChecks += 1;
      return { rows: [{ now: 'today' }] };
    },
  });
  app.set('trust proxy', 1);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');

  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path, options) => fetch(base + path, {
    redirect: 'manual',
    ...options,
    headers: { 'x-forwarded-proto': 'https', ...options?.headers },
  });
  const get = (path, cookie) => request(path, { headers: { cookie } });
  const post = (path, cookie, fields) => request(path, {
    method: 'POST',
    headers: { cookie },
    body: new URLSearchParams(fields),
  });
  const readCookie = response => response.headers.get('set-cookie').split(';')[0];
  const readToken = async response => (await response.text()).match(/name="token" value="([^"]+)"/)[1];

  const home = await request('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<a href="\/login">Log in<\/a>/);
  assert.equal((await request('/inquiry-form.js')).status, 200);
  const inquiry = await request('/api/inquiries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      firstName: 'Test', lastName: 'Contact', email: 'contact@example.test',
      region: 'Solomon Islands', supportType: 'Volunteer', interests: ['Education'],
      message: 'I would like to volunteer.', sourcePage: 'contact', consent: true,
    }),
  });
  assert.equal(inquiry.status, 201);
  assert.equal(submittedInquiries[0].email, 'contact@example.test');
  assert.equal((await request('/styles.css')).status, 200);
  assert.equal((await request('/index.js')).status, 404);
  for (const path of ['/admin', '/admin/metrics', '/staff', '/db-test']) {
    const denied = await request(path);
    assert.equal(denied.status, 303);
    assert.equal(denied.headers.get('location'), '/login');
  }
  assert.equal((await post('/staff/logout', '', {})).status, 303);
  assert.equal(databaseChecks, 0);
  assert.equal(metricReads, 0);

  const login = await request('/login');
  assert.equal(login.status, 200);
  const anonymousCookie = readCookie(login);
  const token = await readToken(login);
  assert.equal((await get('/staff', anonymousCookie)).status, 303);
  assert.equal((await post('/login', anonymousCookie, { email: 'staff@example.com', password })).status, 403);
  const invalidPassword = await post('/login', anonymousCookie, { token, email: 'staff@example.com', password: 'wrong' });
  assert.equal(invalidPassword.status, 401);
  const unknownAccount = await post('/login', anonymousCookie, { token, email: 'unknown@example.com', password });
  assert.equal(unknownAccount.status, 401);
  assert.equal(await unknownAccount.text(), await invalidPassword.text());

  const signedIn = await post('/login', anonymousCookie, { token, email: 'STAFF@example.com', password });
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get('location'), '/admin');
  const sessionCookie = signedIn.headers.get('set-cookie');
  assert.match(sessionCookie, /; HttpOnly\b/);
  assert.match(sessionCookie, /; Secure\b/);
  assert.match(sessionCookie, /; SameSite=Lax\b/);
  const staffCookie = readCookie(signedIn);
  assert.notEqual(staffCookie, anonymousCookie);
  assert.equal((await get('/staff', anonymousCookie)).status, 303);
  const staffPage = await get('/admin', staffCookie);
  assert.equal(staffPage.status, 200);
  assert.equal(staffPage.headers.get('cache-control'), 'no-store');
  const dashboard = await staffPage.text();
  assert.match(dashboard, /Needs attention/);
  assert.match(dashboard, /Unassigned inquiries/);
  assert.match(dashboard, /Overdue replies/);
  assert.match(dashboard, /Drafts awaiting review/);
  assert.match(dashboard, /Live queues will appear here/);
  for (const id of ['staff-access', 'crm', 'site-management', 'consent']) {
    assert.ok(dashboard.includes(`id="${id}"`));
  }
  const metrics = await get('/admin/metrics', staffCookie);
  assert.equal(metrics.status, 200);
  assert.deepEqual(await metrics.json(), { accountCount: 2 });
  const { logoutToken, role } = await (await get('/session', staffCookie)).json();
  assert.equal(role, 'admin');
  const check = await get('/db-test', staffCookie);
  assert.equal(check.status, 200);
  assert.match(await check.text(), /Database connected/);
  assert.equal(databaseChecks, 1);

  assert.equal((await post('/staff/logout', staffCookie, { token })).status, 403);
  assert.equal((await post('/staff/logout', staffCookie, { token: logoutToken })).status, 303);
  assert.equal((await get('/staff', staffCookie)).headers.get('location'), '/login');
  assert.equal((await get('/db-test', staffCookie)).headers.get('location'), '/login');
  assert.equal((await get('/admin/metrics', staffCookie)).headers.get('location'), '/login');
  assert.equal(databaseChecks, 1);

  const memberLogin = await request('/login');
  const memberSignIn = await post('/login', readCookie(memberLogin), {
    token: await readToken(memberLogin), email: 'member@example.com', password,
  });
  assert.equal(memberSignIn.status, 303);
  assert.equal(memberSignIn.headers.get('location'), '/');
  const memberCookie = readCookie(memberSignIn);
  assert.equal((await get('/', memberCookie)).status, 200);
  assert.equal((await get('/login', memberCookie)).headers.get('location'), '/');
  const session = await (await get('/session', memberCookie)).json();
  assert.equal(session.signedIn, true);
  assert.equal(session.admin, false);
  assert.equal(session.role, 'applicant');
  assert.equal(session.demoRoles, undefined);
  assert.equal((await post('/staff/demo-role', memberCookie, { token: session.logoutToken, role: 'admin' })).status, 404);
  for (const path of ['/admin', '/admin/metrics', '/staff', '/db-test']) {
    assert.equal((await get(path, memberCookie)).status, 403);
  }
  assert.equal(databaseChecks, 1);
  assert.equal(metricReads, 1);
  const memberLogout = await post('/staff/logout', memberCookie, { token: session.logoutToken });
  assert.equal(memberLogout.headers.get('location'), '/');
  assert.deepEqual(await (await get('/session', memberCookie)).json(), { signedIn: false });
});
