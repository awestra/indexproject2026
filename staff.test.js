const { once } = require('node:events');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp, hashPassword } = require('./index');
const { authenticatorCode, generateSecret, matchStep } = require('./server/staff-mfa');
const { createDemoCrm } = require('./server/demo-crm');
const { businessDate } = require('./server/crm-dates');

test('staff routes require login and logout revokes access', async t => {
  const password = 'test-password-for-staff';
  const passwordHash = await hashPassword(password);
  const seed = generateSecret();
  const usedCodes = new Map();
  const accounts = new Map([
    ['staff@example.com', { role: 'admin', password_hash: passwordHash, mfa_secret: seed }],
    ['viewer@example.com', { role: 'viewer', password_hash: passwordHash, mfa_secret: seed }],
    ['editor@example.com', { role: 'editor', password_hash: passwordHash, mfa_secret: seed }],
    ['unenrolled@example.com', { role: 'admin', password_hash: passwordHash }],
  ]);
  let databaseChecks = 0;
  let metricReads = 0;
  const submittedInquiries = [];
  const app = createApp({
    crm: createDemoCrm(accounts),
    secret: 'test-specific-session-secret',
    secureCookies: true,
    findStaff: async email => accounts.get(email),
    staffDirectory: {
      search: async query => Array.from(accounts, ([email, account]) => ({ email, role: account.role }))
        .filter(account => account.email.includes(query)),
      changeRole: async (actor, email, role) => {
        const account = accounts.get(email);
        if (!account) return 'Staff account not found.';
        account.role = role;
        return 'Role updated.';
      },
    },
    consumeStaffCode: async (email, enrollment, code) => {
      const step = matchStep(enrollment, code);
      if (step === null || step <= (usedCodes.get(email) ?? -1)) return;
      usedCodes.set(email, step);
      return accounts.get(email).role;
    },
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
  const readCookie = response => response.headers.getSetCookie().find(cookie => cookie.startsWith('srca.sid=')).split(';')[0];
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
  assert.equal((await request('/api/inquiries', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ website: 'bot' }),
  })).status, 201);
  assert.equal(submittedInquiries.length, 1);
  assert.equal((await request('/styles.css')).status, 200);
  assert.equal((await request('/index.js')).status, 404);
  for (const path of ['/admin', '/admin/metrics', '/staff', '/db-test']) {
    const denied = await request(path);
    assert.equal(denied.status, 303);
    assert.equal(denied.headers.get('location'), '/login');
  }
  assert.equal((await post('/staff/logout', '', {})).status, 303);
  assert.equal((await post('/staff/demo-login', '', {})).status, 404);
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

  const begin = async email => {
    const form = await request('/login');
    const result = await post('/login', readCookie(form), { token: await readToken(form), email, password });
    assert.equal(result.status, 303);
    assert.equal(result.headers.get('location'), '/login/mfa');
    const pending = readCookie(result);
    const challenge = await get('/login/mfa', pending);
    return { pending, mfaToken: await readToken(challenge) };
  };
  const verify = ({ pending, mfaToken }, code, rememberBrowser) => post('/login/mfa', pending,
    { token: mfaToken, code, ...(rememberBrowser && { rememberBrowser }) });
  const code = authenticatorCode(seed, Math.floor(Date.now() / 30000));
  const unenrolled = await post('/login', anonymousCookie, { token, email: 'unenrolled@example.com', password });
  assert.equal(unenrolled.status, 403);
  const challenge = await begin('STAFF@example.com');
  const replay = await begin('staff@example.com');
  assert.equal((await get('/admin', challenge.pending)).headers.get('location'), '/login');
  assert.equal((await (await get('/session', challenge.pending)).json()).signedIn, false);
  const wrongCode = code === '000000' ? '111111' : '000000';
  const rejected = await verify(challenge, wrongCode, 'yes');
  assert.equal(rejected.status, 401);
  assert.ok(!rejected.headers.getSetCookie().some(cookie => cookie.startsWith('srca.mfa=')));
  const signedIn = await verify(challenge, code.slice(0, 3) + ' ' + code.slice(3), 'yes');
  assert.equal((await verify(replay, code)).status, 401);
  assert.equal(signedIn.status, 303);
  assert.equal(signedIn.headers.get('location'), '/admin');
  const sessionCookie = signedIn.headers.get('set-cookie');
  assert.match(sessionCookie, /; HttpOnly\b/);
  assert.match(sessionCookie, /; Secure\b/);
  assert.match(sessionCookie, /; SameSite=Lax\b/);
  const remembered = signedIn.headers.getSetCookie().find(cookie => cookie.startsWith('srca.mfa='));
  assert.match(remembered, /; Path=\/login;.*; HttpOnly; Secure; SameSite=Lax/);
  assert.match(remembered, /; Max-Age=2592000;/);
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
  assert.match(dashboard, /href="\/crm\?overdue=1"/);
  assert.match(dashboard, /My follow-ups \(1\)/);
  assert.match(dashboard, /href="\/crm\/unassigned"/);
  for (const href of ['/admin#staff-access', '/crm', '/site-management', '/site-management/consent']) {
    assert.ok(dashboard.includes(`href="${href}"`));
  }
  const metrics = await get('/admin/metrics', staffCookie);
  assert.equal(metrics.status, 200);
  assert.deepEqual(await metrics.json(), { accountCount: 4 });
  const { logoutToken, role } = await (await get('/session', staffCookie)).json();
  assert.equal(role, 'admin');
  const crmPage = await get('/crm?type=Partner&overdue=1', staffCookie);
  assert.equal(crmPage.status, 200);
  assert.match(await crmPage.text(), /Response overdue/);
  const exportResponse = await get('/crm/export?type=Partner', staffCookie);
  assert.match(exportResponse.headers.get('content-type'), /text\/csv/);
  assert.match(await exportResponse.text(), /ana@example.test/);
  const note = await post('/crm/records/2/notes', staffCookie, { token: logoutToken, body: 'Follow up next week.' });
  assert.equal(note.headers.get('location'), '/crm/records/2');
  assert.match(await (await get('/crm/records/2', staffCookie)).text(), /Follow up next week/);
  const beforeReply = await get('/crm/follow-ups', staffCookie);
  assert.match(await beforeReply.text(), /Response overdue/);
  const reply = await post('/crm/records/2/reply', staffCookie, {
    token: logoutToken, summary: 'Sent the partnership details.', follow_up_on: businessDate(),
  });
  assert.equal(reply.headers.get('location'), '/crm/records/2#follow-up');
  const followUps = await (await get('/crm/follow-ups', staffCookie)).text();
  assert.match(followUps, /Follow-up due/);
  assert.match(followUps, /Contacted/);
  assert.doesNotMatch(followUps, /Response overdue/);
  const timeline = await (await get('/crm/contacts/1', staffCookie)).text();
  assert.match(timeline, /Sent the partnership details/);
  assert.match(timeline, /Reply logged/);
  assert.match(timeline, /Follow up next week/);
  assert.match(timeline, /Inquiry submitted/);
  assert.equal((await post('/crm/records/2/follow-up', staffCookie, {
    token: logoutToken, follow_up_on: '2026-02-30',
  })).status, 400);
  assert.equal((await post('/crm/records/2/follow-up', staffCookie, { token: logoutToken })).status, 303);
  assert.doesNotMatch(await (await get('/crm/follow-ups', staffCookie)).text(), /Follow-up due/);
  const monthly = await (await get('/crm', staffCookie)).text();
  assert.match(monthly, /Average time to first reply/);
  assert.match(monthly, /<progress[^>]+aria-label="Inquiries with a staff reply"/);
  assert.equal((await get('/crm?month=2026-13', staffCookie)).status, 400);
  assert.equal((await get('/crm/monthly?month=2026-01', staffCookie)).headers.get('location'),
    '/crm?month=2026-01#monthly-summary');
  const search = await get('/admin?staffEmail=VIEWER', staffCookie);
  const matches = await search.text();
  assert.match(matches, /Role for viewer@example.com/);
  assert.doesNotMatch(matches, /Role for editor@example.com/);
  const saved = await post('/admin/staff/role', staffCookie, {
    token: logoutToken, email: 'viewer@example.com', role: 'editor', staffEmail: 'viewer',
  });
  assert.equal(saved.headers.get('location'), '/admin?staffEmail=viewer#staff-access');
  const refreshed = await (await get(saved.headers.get('location'), staffCookie)).text();
  assert.match(refreshed, /Role updated/);
  assert.match(refreshed, /<option value="editor" selected>/);
  assert.equal((await post('/admin/staff/role', staffCookie, {
    token: logoutToken, email: 'viewer@example.com', role: 'owner',
  })).status, 400);
  assert.equal((await post('/admin/staff/role', staffCookie, {
    email: 'viewer@example.com', role: 'viewer',
  })).status, 403);
  await post('/admin/staff/role', staffCookie, { token: logoutToken, email: 'viewer@example.com', role: 'viewer' });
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

  const retryLogin = async (credentials, browser = remembered.split(';')[0]) => {
    const form = await request('/login');
    return post('/login', readCookie(form) + '; ' + browser, {
      token: await readToken(form), email: 'staff@example.com', password: credentials,
    });
  };
  assert.equal((await retryLogin('wrong')).status, 401);
  const rememberedLogin = await retryLogin(password);
  assert.equal(rememberedLogin.headers.get('location'), '/admin');
  assert.equal((await get('/admin', readCookie(rememberedLogin))).status, 200);
  accounts.get('staff@example.com').mfa_secret = generateSecret();
  assert.equal((await retryLogin(password)).headers.get('location'), '/login/mfa');

  for (const role of ['viewer', 'editor']) {
    const signIn = await verify(await begin(role + '@example.com'), code);
    assert.equal(signIn.headers.get('location'), '/admin');
    const cookie = readCookie(signIn);
    const state = await (await get('/session', cookie)).json();
    assert.equal(state.role, role);
    assert.equal(state.admin, false);
    assert.equal(state.demoRoles, undefined);
    assert.deepEqual(state.sections, role === 'editor' ? ['crm', 'site-management', 'consent'] : ['site-management']);
    const page = await get('/admin', cookie);
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.doesNotMatch(html, /id="staff-access"/);
    assert.equal(html.includes('href="/crm"'), role === 'editor');
    assert.equal((await get('/admin/metrics', cookie)).status, 403);
    assert.equal((await get('/db-test', cookie)).status, 403);
    assert.equal((await get('/crm', cookie)).status, role === 'editor' ? 200 : 403);
    assert.equal((await get('/crm/export', cookie)).status, 403);
    assert.equal((await get('/crm/unassigned', cookie)).status, 403);
    assert.equal((await post('/admin/staff/role', cookie, {
      token: state.logoutToken, email: 'staff@example.com', role: 'viewer',
    })).status, 403);
    assert.equal((await post('/staff/demo-role', cookie, { token: state.logoutToken, role: 'admin' })).status, 404);
    accounts.get(role + '@example.com').role = role === 'editor' ? 'viewer' : 'editor';
    assert.equal((await get('/admin', cookie)).headers.get('location'), '/login');
  }
  assert.equal(databaseChecks, 1);
  assert.equal(metricReads, 1);
});

test('authenticator codes match the published SHA-1 TOTP test value', () => {
  const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(authenticatorCode(seed, 1), '287082');
  assert.equal(matchStep(seed, '287082', 59000), 1);
  assert.equal(matchStep(seed, '287-082', 59000), 1);
  assert.equal(matchStep(seed, '287082', 120000), null);
});
test('Supabase Auth applicants and MFA staff share the login without granting applicants staff access', async t => {
  const seed = generateSecret();
  const profiles = new Map([
    ['staff@example.test', { user_id: 7, access_role: 'Editor', account_active: true }],
    ['student@example.test', { user_id: 8, access_role: 'Applicant', account_active: true }],
  ]);
  const audits = [];
  const reports = [];
  const app = createApp({
    secret: 'supabase-integration-test',
    enableAccountCreation: true,
    loadStaffByEmail: async email => profiles.get(email),
    loadStaffByAuthId: async email => profiles.get(email),
    loadStaff: async id => [...profiles.values()].find(profile => String(profile.user_id) === id),
    authenticateWithSupabase: async (email, password) => password === 'provider-password' ?
      { data: { user: { id: email }, session: { access_token: 'fixture', refresh_token: 'fixture', expires_in: 3600 } } } :
      { error: { status: 400 } },
    findStaff: async email => email === 'staff@example.test' ?
      { role: 'editor', mfa_secret: seed, password_hash: 'enrollment-fixture' } : undefined,
    consumeStaffCode: async (email, enrollment, code) => matchStep(enrollment, code) === null ? undefined : 'editor',
    recordSuccessfulLogin: async id => audits.push(id),
    createAccount: async () => {},
    reports: { submit: async (id, report) => (reports.push({ id, report }), true) },
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = (path, cookie) => fetch(origin + path, { redirect: 'manual', headers: cookie ? { cookie } : {} });
  const cookie = response => response.headers.getSetCookie().find(value => value.startsWith('srca.sid=')).split(';')[0];
  const token = async response => (await response.text()).match(/name="token" value="([^"]+)"/)[1];
  const post = (path, session, fields, json = false) => fetch(origin + path, {
    method: 'POST', redirect: 'manual',
    headers: { cookie: session, ...(json && { 'content-type': 'application/json' }) },
    body: json ? JSON.stringify(fields) : new URLSearchParams(fields),
  });
  async function login(email, path = '/login') {
    const form = await get(path);
    return post('/login', cookie(form), { token: await token(form), email, password: 'provider-password' });
  }
  assert.equal((await get('/create-account')).status, 200);
  assert.equal((await get('/field')).headers.get('location'), '/field/');
  const applicant = await login('student@example.test');
  assert.equal(applicant.headers.get('location'), '/');
  assert.equal((await get('/admin', cookie(applicant))).status, 403);
  const challenge = await login('staff@example.test', '/login?from=field');
  assert.equal(challenge.headers.get('location'), '/login/mfa');
  assert.deepEqual(audits, ['8']);
  const mfa = await get('/login/mfa', cookie(challenge));
  const signedIn = await post('/login/mfa', cookie(challenge), {
    token: await token(mfa), code: authenticatorCode(seed, Math.floor(Date.now() / 30000)),
  });
  assert.equal(signedIn.headers.get('location'), '/field/');
  assert.equal((await get('/login?from=field', cookie(signedIn))).headers.get('location'), '/field/');
  const session = await (await get('/session', cookie(signedIn))).json();
  assert.equal(session.role, 'editor');
  assert.deepEqual(audits, ['8', '7']);
  const submitted = await post('/api/field-reports', cookie(signedIn), {
    token: session.logoutToken,
    report: { id: 'daca9843-0a85-40f8-9062-871d36af787f', project: 'Education', date: '2026-12-01',
      entryType: 'visit', people: '10', notes: 'School visit' },
  }, true);
  assert.equal(submitted.status, 200);
  assert.equal(reports[0].id, '7');
});
