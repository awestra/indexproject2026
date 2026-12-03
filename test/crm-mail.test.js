const test = require('node:test');
const assert = require('node:assert/strict');
const { sendStaffNotification } = require('../server/mailgun');

test('staff notifications use Mailgun and surface delivery failures for retry', async t => {
  const keys = ['MAILGUN_API_KEY', 'MAILGUN_DOMAIN', 'MAILGUN_BASE_URL', 'MAILGUN_FROM_EMAIL'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const originalFetch = global.fetch;
  t.after(() => {
    global.fetch = originalFetch;
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  process.env.MAILGUN_API_KEY = 'test-key';
  process.env.MAILGUN_DOMAIN = 'example.test';
  delete process.env.MAILGUN_BASE_URL;
  delete process.env.MAILGUN_FROM_EMAIL;
  let request;
  global.fetch = async (url, options) => { request = { url, options }; return { ok: true }; };
  await sendStaffNotification({ to: { address: 'staff@example.test' }, subject: 'Assigned', text: 'Record 42' });
  assert.equal(request.options.body.get('to'), 'staff@example.test');
  assert.equal(request.options.body.get('text'), 'Record 42');
  assert.match(request.url, /^https:\/\/api\.mailgun\.net\//);
  global.fetch = async () => ({ ok: false, status: 500 });
  await assert.rejects(sendStaffNotification({ to: 'staff@example.test', subject: 'Assigned', text: 'Record 42' }), { code: 'MAILGUN_HTTP_500' });
});
