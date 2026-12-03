const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const knex = require('knex');
const { createOkr } = require('../server/okr');
const { createApp } = require('../index');

test('OKR counts only mature public inquiries and combines recorded test results', async t => {
  const pg = new PGlite(); await pg.waitReady;
  await pg.exec(`CREATE TABLE contact_inquiries(consent boolean, created_at timestamptz, responded_at timestamptz);
    INSERT INTO contact_inquiries VALUES
    (true, now() - interval '10 days', now() - interval '6 days'),
    (true, now() - interval '12 days', now() - interval '6 days'),
    (true, now() - interval '8 days', null),
    (true, now() - interval '1 day', now()),
    (false, now() - interval '10 days', now() - interval '9 days');`);
  const db = knex({ client: 'pg', pool: { min: 0, max: 1 } });
  const connection = { query(config, cb) { pg.query(config.text, config.values).then(r => cb(null, { rows: r.rows, rowCount: r.affectedRows, command: config.text.trim().split(/\s+/)[0].toUpperCase() }), cb); } };
  db.client.acquireConnection = async () => connection; db.client.releaseConnection = async () => {};
  t.after(async () => { await db.destroy(); await pg.close(); });
  await require('../migrations/202612030004_okr_usability_results').up(db);
  const okr = createOkr(db);
  await okr.recordStudy({ date: '2026-12-01', participants: 10, successful: 9 }, 'admin@example.test');
  await okr.recordStudy({ date: '2026-12-02', participants: 5, successful: 3 }, 'admin@example.test');
  const data = await okr.summary();
  assert.deepEqual(data.responses, { total: 3, successful: 1 });
  assert.deepEqual(data.usability, { total: 15, successful: 12 });
  assert.equal(data.studies[0].tested_on, '2026-12-02');
});

test('OKR page is admin-only and test results require CSRF and valid counts', async t => {
  const calls = [];
  const okr = { summary: async () => ({ responses: { total: 0, successful: 0 }, usability: { total: 0, successful: 0 }, studies: [] }), recordStudy: async (...args) => calls.push(args) };
  const app = createApp({ secret: 'okr-test-secret', demoRoles: true, okr });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`; let cookie;
  async function request(path, fields) {
    const response = await fetch(base + path, { redirect: 'manual', method: fields ? 'POST' : 'GET', headers: cookie ? { cookie } : {}, ...(fields ? { body: new URLSearchParams(fields) } : {}) });
    const next = response.headers.getSetCookie().find(v => v.startsWith('srca.sid=')); if (next) cookie = next.split(';')[0]; return response;
  }
  assert.equal((await request('/admin/okr')).status, 303);
  const { demoLoginToken } = await (await request('/session')).json(); await request('/staff/demo-login', { token: demoLoginToken });
  const { formToken: token } = await (await request('/session')).json();
  assert.match(await (await request('/admin/okr')).text(), /Not enough data yet/);
  assert.equal((await request('/admin/okr/studies', { date: '2026-12-01', participants: '2', successful: '1' })).status, 403);
  assert.equal((await request('/admin/okr/studies', { token, date: '2026-12-01', participants: '2', successful: '3' })).status, 400);
  assert.equal((await request('/admin/okr/studies', { token, date: '2026-12-01', participants: '2', successful: '1' })).status, 303);
  assert.equal(calls.length, 1);
  await request('/staff/demo-role', { token, role: 'editor' });
  assert.equal((await request('/admin/okr')).status, 403);
});
