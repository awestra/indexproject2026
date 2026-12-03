const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createApp } = require('../index');

test('field review uses the dashboard layout and retains report actions', async t => {
  const reports = { pending: async () => [{ id: 'report-1', payload: { project: 'Clean Water', date: '2026-12-01', notes: 'Field notes', metrics: { people: 10 }, coordinates: { lat: -9, lng: 159 }, entryType: 'visit' } }] };
  const app = createApp({ reports, demoRoles: true, secret: 'field-dashboard-test' });
  const server = app.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let response = await fetch(origin + '/session'); let cookie = response.headers.getSetCookie()[0].split(';')[0];
  const { demoLoginToken } = await response.json();
  response = await fetch(origin + '/staff/demo-login', { method: 'POST', redirect: 'manual', headers: { cookie }, body: new URLSearchParams({ token: demoLoginToken }) });
  cookie = response.headers.getSetCookie()[0].split(';')[0];
  response = await fetch(origin + '/admin/field-reports', { headers: { cookie } });
  const page = await response.text();
  assert.equal(response.status, 200);
  assert.match(page, /class="dashboard-layout"/);
  assert.match(page, /href="\/admin\/field-reports" aria-current="page"/);
  assert.match(page, /Field notes/);
  assert.match(page, /action="\/admin\/field-reports\/report-1\/approve"/);
  assert.match(page, /href="\/admin\/records\/field\/report-1"/);
  assert.match(page, /name="publicLocation"/);
});
