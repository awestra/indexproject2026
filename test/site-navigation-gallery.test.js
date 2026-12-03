const test = require('node:test');
const assert = require('node:assert/strict');
const { seedDocuments, composePublicContent } = require('../server/site-defaults');
const { renderDashboard } = require('../server/admin-dashboard');
const { siteNavigation } = require('../server/site-navigation');
const { createApp } = require('../index');
const { demoManagement } = require('../server/site-management');
const { once } = require('node:events');

test('staff navigation has one Site management entry', () => {
  const html = renderDashboard({ sections: ['site-management'], account: { role: 'admin', email: 'admin@example.test' }, token: 'test', directory: '' });
  assert.match(html, /href="\/site-management"[^>]*>Site management<\/a>/);
  assert.doesNotMatch(html, /href="\/admin\/site-content"/);
});

test('homepage editor shows photo controls and removing one preserves the other photos', async t => {
  const management = demoManagement();
  const server = createApp({ management, secret: 'test-site-photo-session-secret', demoRoles: true }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  let response = await fetch(origin + '/session');
  let cookie = response.headers.get('set-cookie').split(';')[0];
  const { demoLoginToken } = await response.json();
  response = await fetch(origin + '/staff/demo-login', { method: 'POST', redirect: 'manual', headers: { Cookie: cookie }, body: new URLSearchParams({ token: demoLoginToken }) });
  cookie = response.headers.get('set-cookie').split(';')[0];
  const { formToken } = await (await fetch(origin + '/session', { headers: { Cookie: cookie } })).json();
  response = await fetch(origin + '/site-management/items/home', { headers: { Cookie: cookie } });
  const html = await response.text();
  assert.match(html, /Homepage photos/);
  assert.match(html, /Edit or replace/);
  assert.match(html, /Remove from website/);
  response = await fetch(origin + '/site-management/consent/photo-1/withdraw', { method: 'POST', redirect: 'manual', headers: { Cookie: cookie }, body: new URLSearchParams({ token: formToken }) });
  assert.equal(response.status, 303);
  const slides = (await management.publicContent()).homeSlides;
  assert.equal(slides.length, 4);
  assert.ok(!slides.some(slide => slide.photo.includes('team-workshop.webp')));
});

test('both site sections show the same top-level navigation with the current section selected', () => {
  for (const [active, current, other] of [
    ['management', '/site-management', '/admin/site-content'],
    ['content', '/admin/site-content', '/site-management'],
  ]) {
    const html = siteNavigation(active);
    assert.match(html, /Site management<\/a>/);
    assert.match(html, /Public site content<\/a>/);
    assert.ok(html.includes(`href="${current}" data-site-section aria-current="page"`));
    assert.ok(html.includes(`href="${other}" data-site-section>`));
  }
});

test('editing one gallery photo preserves other defaults and withdrawal does not restore it', () => {
  const rows = seedDocuments();
  assert.ok(composePublicContent(rows).homeSlides.length > 0);
  const photo = rows.find(row => row.id === 'photo-1');
  photo.public_data = photo.state.versions[0].data;
  photo.state.actions.push({ kind: 'published' });
  let content = composePublicContent(rows);
  assert.equal(content.galleryManaged, true);
  assert.ok(content.homeSlides.some(slide => slide.photo === '/site-media/photo-1'));
  assert.equal(content.homeSlides.length, rows.filter(row => row.kind === 'photo').length);
  photo.public_data = null;
  photo.state.actions.push({ kind: 'withdrawn' });
  content = composePublicContent(rows);
  assert.ok(!content.homeSlides.some(slide => slide.photo === '/site-media/photo-1' || slide.photo.includes('team-workshop.webp')));
  assert.equal(content.homeSlides.length, rows.filter(row => row.kind === 'photo').length - 1);
});
