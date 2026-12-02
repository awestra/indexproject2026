const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createApp } = require('../index');

function runTier({ connection, savedTier, sampleMs = 100 } = {}) {
  const handlers = {};
  let tierButtonHandler;
  let elapsed = 0;
  const button = {
    addEventListener: (name, handler) => { if (name === 'click') tierButtonHandler = handler; },
    setAttribute() {},
  };
  const header = { insertAdjacentHTML() {} };
  const window = {
    __TIER__: 'lite',
    addEventListener: (name, handler) => { (handlers[name] ??= []).push(handler); },
    dispatchEvent() {},
  };
  const local = { value: savedTier, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } };
  const document = {
    documentElement: { dataset: {} },
    querySelector: selector => selector.includes('header') ? header : null,
    querySelectorAll: () => [],
    getElementById: () => button,
    set cookie(value) { this.cookieValue = value; },
  };
  const context = {
    window, document, localStorage: local,
    navigator: { connection },
    location: { href: 'http://localhost/', reload() { this.reloaded = true; } },
    performance: { now() { elapsed += sampleMs; return elapsed; } },
    fetch: async () => ({ ok: true }),
    URL, CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init.detail; } },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../tier.js'), 'utf8'), context);
  return {
    context, handlers, local, document,
    get tier() { return window.SRCA_TIER.current(); },
    click() { tierButtonHandler(); },
    async load() { await Promise.all((handlers.load || []).map(handler => handler())); },
  };
}

test('server tier defaults to Lite, upgrades only from 4g hints, and respects the tier cookie', async t => {
  const server = createApp({ secret: 'lite-mode-test-secret' }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;

  const requestTier = async headers => (await fetch(base + '/', { headers })).text();
  assert.match(await requestTier({}), /window\.__TIER__="lite"/);
  assert.match(await requestTier({ ECT: '3g' }), /window\.__TIER__="lite"/);
  assert.match(await requestTier({ ECT: '4g', 'Save-Data': 'on' }), /window\.__TIER__="lite"/);
  assert.match(await requestTier({ ECT: '4g' }), /window\.__TIER__="full"/);
  assert.match(await requestTier({ ECT: '4g', 'Save-Data': 'on', Cookie: 'tier=full' }), /window\.__TIER__="full"/);

  const response = await fetch(base + '/ping.txt');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(new TextEncoder().encode(await response.text()).length, 1000);
  for (const path of ['/impact-map', '/impact-map/']) {
    const map = await fetch(base + path, { headers: { ECT: '3g' } });
    const html = await map.text();
    assert.equal(map.status, 200);
    assert.match(html, /window\.__TIER__="lite"/);
    assert.match(map.headers.get('cache-control'), /no-cache/);
    for (const [asset, type] of [['map.css', /text\/css/], ['map.js', /javascript/]]) {
      const reference = html.match(new RegExp('(?:href|src)="([^"]*' + asset.replace('.', '\\.') + ')"'))?.[1];
      assert.ok(reference, asset);
      const response = await fetch(new URL(reference, map.url));
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), type);
    }
  }
});

test('client tier logic stays Lite on slow and Save-Data connections and upgrades only on good evidence', async () => {
  assert.equal(runTier({ connection: { saveData: false, effectiveType: '3g', downlink: 0.7 } }).tier, 'lite');
  assert.equal(runTier({ connection: { saveData: true, effectiveType: '4g', downlink: 8 } }).tier, 'lite');
  assert.equal(runTier({ connection: { saveData: false, effectiveType: '4g', downlink: 8 } }).tier, 'full');

  const fastFallback = runTier({ sampleMs: 100 });
  await fastFallback.load();
  assert.equal(fastFallback.tier, 'full');
  const slowFallback = runTier({ sampleMs: 350 });
  await slowFallback.load();
  assert.equal(slowFallback.tier, 'lite');

  const manualLite = runTier({ connection: { saveData: false, effectiveType: '4g', downlink: 8 }, savedTier: 'lite' });
  assert.equal(manualLite.tier, 'lite');
  manualLite.click();
  assert.equal(manualLite.local.value, 'full');
  assert.match(manualLite.document.cookieValue, /tier=full/);
  assert.equal(manualLite.context.location.reloaded, true);
  assert.equal(runTier({ connection: { saveData: false, effectiveType: '3g', downlink: 0.7 }, savedTier: 'full' }).tier, 'full');
});
