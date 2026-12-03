const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp, hashPassword } = require('../index');

test('only the named test accounts bypass MFA and sessions retain role and account checks', async t => {
  const password = 'test-only-password';
  const hash = await hashPassword(password);
  const accounts = new Map([
    ['test.admin@test.com', { role: 'admin', password_hash: hash, mfa_secret: null, account_active: true }],
    ['test.editor@test.com', { role: 'editor', password_hash: hash, mfa_secret: 'existing-secret', account_active: true }],
    ['test.viewer@test.com', { role: 'viewer', password_hash: hash, mfa_secret: null, account_active: true }],
    ['other@test.com', { role: 'viewer', password_hash: hash, mfa_secret: null, account_active: true }],
  ]);
  const app = createApp({ secret: 'test-account-mfa-secret', findStaff: async email => accounts.get(email), enrollStaff: async () => null });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  async function login(email, suppliedPassword = password) {
    const page = await fetch(origin + '/login');
    let cookie = page.headers.getSetCookie()[0].split(';')[0];
    const token = (await page.text()).match(/name="token" value="([^"]+)"/)[1];
    const response = await fetch(origin + '/login', { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams({ token, email, password: suppliedPassword }) });
    const updated = response.headers.getSetCookie().find(value => value.startsWith('srca.sid='));
    if (updated) cookie = updated.split(';')[0];
    return { response, cookie };
  }
  for (const [email, role] of [['test.admin@test.com', 'admin'], ['test.editor@test.com', 'editor'], ['test.viewer@test.com', 'viewer']]) {
    const { response, cookie } = await login(email);
    assert.equal(response.headers.get('location'), '/admin');
    const state = await (await fetch(origin + '/session', { headers: { cookie } })).json();
    assert.equal(state.role, role);
  }
  assert.equal((await login('other@test.com')).response.headers.get('location'), '/login/mfa/setup');
  assert.equal((await login('test.admin@test.com', 'wrong-password')).response.status, 401);
  const { cookie } = await login('test.viewer@test.com');
  accounts.get('test.viewer@test.com').account_active = false;
  assert.equal((await (await fetch(origin + '/session', { headers: { cookie } })).json()).signedIn, false);
  accounts.get('test.viewer@test.com').account_active = true;
  accounts.get('test.viewer@test.com').role = 'editor';
  assert.equal((await login('test.viewer@test.com')).response.headers.get('location'), '/login/mfa/setup');
});
