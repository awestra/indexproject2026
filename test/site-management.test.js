const { once } = require('node:events');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createApp } = require('../index');
const { demoManagement } = require('../server/site-management');
const { businessDate } = require('../server/crm-dates');

test('drafts, revisions, and consent govern public site content and media', async t => {
  const app = createApp({ management: demoManagement(), secret: 'content-test-session-secret', demoRoles: true });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie;
  const request = (url, options) => fetch(origin + url, {
    redirect: 'manual', ...options, headers: cookie ? { Cookie: cookie } : {},
  });
  const readCookie = response => response.headers.get('set-cookie').split(';')[0];
  const content = async () => {
    const response = await request('/content.js');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return JSON.parse((await response.text()).slice('window.SRCA_CONTENT = '.length, -1));
  };
  const anon = await request('/session');
  cookie = readCookie(anon);
  const { demoLoginToken } = await anon.json();
  const login = await request('/staff/demo-login', {
    method: 'POST', body: new URLSearchParams({ token: demoLoginToken }),
  });
  cookie = readCookie(login);
  const { logoutToken: token } = await (await request('/session')).json();
  const post = (url, fields = {}) => request(url, { method: 'POST', body: new URLSearchParams({ token, ...fields }) });
  const publish = (item, version) => post(item + '/publish', { version });
  const grant = (id, version, generation, extra) => post('/site-management/consent/' + id, {
    version, generation, grantor: 'Private signatory', on: businessDate(), covered: 'yes', ...extra,
  });

  assert.equal((await post('/staff/demo-role', { role: 'editor' })).status, 303);
  assert.match(await (await request('/admin')).text(), /Drafts awaiting review \(5\)/);
  assert.equal((await request('/images/village-children.webp')).status, 404);
  assert.equal((await request('/site-media/photo-2')).status, 404);
  assert.equal((await publish('/site-management/items/photo-2', 1)).status, 409);
  assert.equal((await grant('photo-2', 1, 0)).status, 303);
  assert.equal((await publish('/site-management/items/photo-2', 1)).status, 409);
  assert.equal((await grant('photo-2', 1, 0, { guardian: 'yes' })).status, 303);
  assert.equal((await publish('/site-management/items/photo-2', 1)).status, 303);
  const childPhoto = await request('/site-media/photo-2');
  assert.equal(childPhoto.status, 200);
  await childPhoto.arrayBuffer();

  const home = '/site-management/items/home';
  assert.equal((await post(home + '/draft', { version: 1, intro: 'New public intro', location: 'Solomon Islands' })).status, 303);
  const drafts = await (await request('/site-management?view=drafts')).text();
  assert.match(drafts, /href="\/site-management\/items\/home"/);
  assert.doesNotMatch(drafts, /href="\/site-management\/items\/work"/);
  assert.notEqual((await content()).intro, 'New public intro');
  assert.equal((await publish(home, 2)).status, 303);
  assert.equal((await content()).intro, 'New public intro');
  assert.equal((await post(home + '/restore', { version: 2, restore: 1 })).status, 303);
  assert.equal((await publish(home, 2)).status, 409);
  assert.equal((await content()).intro, 'New public intro');
  assert.equal((await publish(home, 3)).status, 303);
  assert.notEqual((await content()).intro, 'New public intro');

  const photoForm = new FormData();
  for (const [key, value] of Object.entries({ token, title: 'Uploaded photo', alt: 'One pixel', children: 'no' })) {
    photoForm.set(key, value);
  }
  const pixels = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l2QAAAAASUVORK5CYII=', 'base64');
  photoForm.set('photo', new Blob([pixels], { type: 'image/png' }), 'photo.png');
  const createdPhoto = await request('/site-management/new/photo', { method: 'POST', body: photoForm });
  assert.equal(createdPhoto.status, 303);
  const photo = createdPhoto.headers.get('location');
  const photoId = photo.split('/').at(-1);
  assert.equal((await grant(photoId, 1, 0)).status, 303);
  assert.equal((await publish(photo, 1)).status, 303);
  const media = await request('/site-media/' + photoId);
  assert.equal(media.headers.get('cache-control'), 'no-store');
  assert.equal(media.headers.get('content-type'), 'image/webp');
  const regularBytes = Buffer.from(await media.arrayBuffer());
  assert.notDeepEqual(regularBytes, pixels);
  const lowData = await request('/site-media/' + photoId + '?low=1');
  assert.equal(lowData.headers.get('content-type'), 'image/webp');
  assert.ok((await lowData.arrayBuffer()).byteLength > 0);

  const created = await post('/site-management/new/story', { title: 'Community story', body: 'The story text.', photoId });
  assert.equal(created.status, 303);
  const story = created.headers.get('location');
  const storyId = story.split('/').at(-1);
  assert.equal((await publish(story, 1)).status, 409);
  assert.equal((await grant(storyId, 1, 0)).status, 303);
  assert.equal((await publish(story, 1)).status, 303);
  const published = await content();
  assert.equal(published.stories[0].image.photo, '/site-media/' + photoId);
  assert.doesNotMatch(JSON.stringify(published), /Private signatory/);
  assert.equal((await post('/site-management/consent/' + photoId + '/withdraw')).status, 303);
  assert.equal((await request('/site-media/' + photoId)).status, 404);
  assert.equal((await content()).stories[0].image, undefined);
  assert.equal((await post('/site-management/consent/' + storyId + '/withdraw')).status, 303);
  assert.equal((await content()).stories.length, 0);
  assert.equal((await publish(story, 1)).status, 409);
  assert.equal((await grant(storyId, 1, 0)).status, 409);
  assert.equal((await grant(storyId, 1, 1)).status, 303);
  assert.equal((await content()).stories.length, 0);
  assert.equal((await publish(story, 1)).status, 303);
  assert.equal((await content()).stories.length, 1);

  await post('/staff/demo-role', { role: 'viewer' });
  assert.equal((await request('/site-management')).status, 200);
  assert.equal((await request('/site-management/consent/' + storyId)).status, 403);
  assert.equal((await publish(story, 1)).status, 403);
  assert.equal((await request(photo + '/media/1')).status, 404);
});
