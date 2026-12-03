const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { PGlite } = require('@electric-sql/pglite');
const knex = require('knex');
const { createAdminRecords } = require('../server/admin-records');
const { createPortalRepository } = require('../server/portal');
const { fieldReports } = require('../server/field-reports');
const { databaseManagement } = require('../server/site-management');
const { createAiAssistance } = require('../server/ai-assistance');
const { createApp } = require('../index');
const privateMigration = require('../migrations/202612020003_admin_record_management');
const fieldMigration = require('../migrations/202612020004_field_record_management');
const actor = { email: 'admin@example.test', role: 'admin', userId: '1', passwordHash: 'hash', enrollment: 'seed' };
async function fixture(t) {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(`CREATE SCHEMA srca;SET search_path TO srca,public;
    CREATE TABLE staff_accounts(email text PRIMARY KEY,role text,password_hash text,mfa_secret text);
    INSERT INTO staff_accounts VALUES ('admin@example.test','admin','hash','seed'),('backup@example.test','admin','hash','seed'),('legacy@example.test','user','hash',null);
    CREATE TABLE users(user_id bigint PRIMARY KEY,email text UNIQUE,first_name text,last_name text,phone text,account_active boolean,access_role text,mfa_enabled boolean DEFAULT false);
    INSERT INTO users VALUES (1,'admin@example.test','Admin','Example',null,true,'Admin',false),(2,'backup@example.test','Backup','Example',null,true,'Admin',false),(3,'user@example.test','User','Example',null,true,'Applicant',false);
    CREATE TABLE contact_inquiries(id integer PRIMARY KEY,status text,owner_email text);
    CREATE TABLE ai_drafts(id uuid PRIMARY KEY,kind text,inquiry_id integer,suggested jsonb,edited jsonb,sources jsonb,source_hash text,engine text,notice text,status text,version integer,approved_by text,approved_at timestamptz,created_at timestamptz DEFAULT now());
    CREATE TABLE site_documents(id text PRIMARY KEY,kind text,state jsonb,public_data jsonb);
    CREATE TABLE board_applications(id bigint PRIMARY KEY,problem_id bigint,applicant_user_id text,team_name text,institution text,project_title text,summary text,team_members jsonb,status text,staff_notes text,submitted_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
    CREATE TABLE application_reviews(id bigint PRIMARY KEY,application_id bigint,reviewer_user_id text,scores jsonb,comments text,updated_at timestamptz DEFAULT now());
    CREATE TABLE application_milestones(id bigint PRIMARY KEY,application_id bigint,sequence integer,title text,description text,funding_amount numeric,currency text,due_date date,status text,released_at timestamptz,release_reference text,reviewer_user_id text,reviewer_notes text,created_at timestamptz DEFAULT now());
    CREATE TABLE milestone_reports(id bigint PRIMARY KEY,milestone_id bigint,submitted_by_user_id text,report text,attachment_url text,status text,reviewer_user_id text,reviewer_notes text,reviewed_at timestamptz,submitted_at timestamptz DEFAULT now());
    CREATE TABLE site_content(id bigint PRIMARY KEY,kind text,title text,slug text,body jsonb,published boolean);
    INSERT INTO site_content VALUES(1,'project','Water project','water','{}',true),(2,'university_problem','School study','study','{}',true);
    INSERT INTO board_applications(id,problem_id,applicant_user_id,team_name,institution,project_title,summary,team_members,status) VALUES
      (1,2,'3','Team','University','Study','This proposal investigates education in collaboration with local staff.','[{"name":"Student","role":"Lead"}]','submitted'),
      (2,2,'3','Team','University','Funded study','This proposal investigates education in collaboration with local staff.','[{"name":"Student","role":"Lead"}]','approved');
    INSERT INTO application_reviews VALUES(1,1,'1','{"fit":4}','Initial review',now());
    INSERT INTO application_milestones(id,application_id,sequence,title,funding_amount,currency,status,released_at) VALUES
      (1,2,1,'Draft milestone',100,'SBD','approved',null),(2,2,2,'Released milestone',100,'SBD','released',now()),(3,2,3,'Editable milestone',100,'SBD','pending',null);
    INSERT INTO milestone_reports(id,milestone_id,submitted_by_user_id,report,status) VALUES(1,1,'3','A sufficiently detailed progress report for review.','approved'),(2,2,'3','A progress report supporting released funding.','approved');
    CREATE TABLE public.field_reports(id uuid PRIMARY KEY,submitted_by text,payload jsonb,status text DEFAULT 'pending',submitted_at timestamptz DEFAULT now());
    CREATE TABLE public.impact_locations(id serial PRIMARY KEY,source_reference text UNIQUE,name text,summary text,kind text,content_id bigint,latitude numeric,longitude numeric,approved_at timestamptz,withdrawn_at timestamptz);`);
  function client(schema) {
    const db = knex({ client: 'pg', searchPath: [schema], pool: { min: 0, max: 1 } });
    const connection = {
      query(config, callback) {
        pg.query(config.text, config.values).then(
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
    db.client.acquireConnection = async () => {
      await pg.exec(`SET search_path TO ${schema},public`);
      return connection;
    };
    db.client.releaseConnection = async () => {};
    return db;
  }
  const db = client('srca'),
    fieldDb = client('public');
  t.after(async () => {
    await db.destroy();
    await fieldDb.destroy();
    await pg.close();
  });
  await privateMigration.up(db);
  await fieldMigration.up(fieldDb);
  const records = createAdminRecords({ db, fieldDb, profileAccounts: true });
  return { db, fieldDb, records };
}
const change = (records, row, body = {}) => ({
  revision: records.revision(row),
  reason: 'Staff correction after checking the source.',
  ...body,
});

test('user profiles, deactivation, reactivation and the last enrolled admin are protected', async (t) => {
  const { db, records } = await fixture(t);
  let user = await records.get('users', 'user@example.test');
  await records.save(
    'users',
    user.email,
    change(records, user, { first_name: 'Updated', last_name: 'User', phone: '555' }),
    actor,
  );
  user = await records.get('users', user.email);
  assert.equal(user.first_name, 'Updated');
  await assert.rejects(
    records.save('users', user.email, { revision: 'stale', reason: 'Correction' }, actor),
    /changed/,
  );
  await records.archive('users', user.email, change(records, user), actor);
  user = await records.get('users', user.email);
  assert.equal(user.account_active, false);
  await records.archive('users', user.email, change(records, user), actor, true);
  assert.equal((await records.get('users', user.email)).account_active, true);
  const backup = await records.get('users', 'backup@example.test');
  await records.archive('users', backup.email, change(records, backup), actor);
  const admin = await records.get('users', actor.email);
  await assert.rejects(records.archive('users', actor.email, change(records, admin), actor), /at least one active/);
  const events = await records.history('users', user.email);
  assert.equal(events.length, 3);
  assert.doesNotMatch(JSON.stringify(events), /password_hash|mfa_secret/);
  assert.equal((await db('staff_accounts').where({ email: actor.email }).first()).account_active, true);
});

test('account deletion removes credentials, preserves audit history and protects linked records and the last admin', async (t) => {
  const { db, records } = await fixture(t);
  const legacy = await records.get('users', 'legacy@example.test');
  await assert.rejects(records.deleteAccount(legacy.email, { revision: 'stale', reason: 'Cleanup' }, actor), /changed/);
  await records.deleteAccount(legacy.email, change(records, legacy), actor);
  assert.equal(await db('staff_accounts').where({ email: legacy.email }).first(), undefined);
  assert.equal((await records.history('users', legacy.email))[0].action, 'deleted');
  await db('users').insert({ user_id: 4, email: 'unused@example.test', account_active: true, access_role: 'Applicant' });
  await db('staff_accounts').insert({ email: 'unused@example.test', role: 'user', password_hash: 'hash' });
  const unused = await records.get('users', 'unused@example.test');
  await records.deleteAccount(unused.email, change(records, unused), actor);
  assert.equal(await db('users').where({ user_id: 4 }).first(), undefined);
  assert.equal(await db('staff_accounts').where({ email: unused.email }).first(), undefined);
  const linked = await records.get('users', 'user@example.test');
  await assert.rejects(records.deleteAccount(linked.email, change(records, linked), actor), /linked records/);
  const backup = await records.get('users', 'backup@example.test');
  await records.archive('users', backup.email, change(records, backup), actor);
  const admin = await records.get('users', actor.email);
  await assert.rejects(records.deleteAccount(admin.email, change(records, admin), actor), /at least one active/);
});

test('admins can change an email and reset a password without losing linked account data', async (t) => {
  const { db, fieldDb } = await fixture(t);
  const { encryptSecret, decryptSecret } = require('../server/staff-mfa');
  const oldKey = process.env.STAFF_MFA_KEY;
  process.env.STAFF_MFA_KEY = 'ab'.repeat(32);
  t.after(() => { if (oldKey === undefined) delete process.env.STAFF_MFA_KEY; else process.env.STAFF_MFA_KEY = oldKey; });
  await db.schema.alterTable('staff_accounts', table => table.boolean('password_reset_required').notNullable().defaultTo(false));
  await db.schema.createTable('crm_notes', table => { table.increments('id'); table.text('author_email').references('email').inTable('staff_accounts').onDelete('SET NULL'); });
  await db.schema.createTable('crm_mail', table => { table.increments('id'); table.text('recipient'); table.text('kind'); });
  await db.schema.createTable('account_preferences', table => { table.text('email').primary(); });
  await db.schema.createTable('donor_gifts', table => { table.increments('id'); table.text('donor_email'); });
  const secret = encryptSecret('AUTHENTICATORSECRET', Buffer.from(process.env.STAFF_MFA_KEY, 'hex'), 'backup@example.test');
  await db('staff_accounts').where({ email: 'backup@example.test' }).update({ mfa_secret: secret });
  await db('contact_inquiries').insert({ id: 1, owner_email: 'backup@example.test' });
  await db('crm_notes').insert({ author_email: 'backup@example.test' });
  await db('crm_mail').insert({ recipient: 'backup@example.test', kind: 'assignment' });
  await db('account_preferences').insert({ email: 'backup@example.test' });
  await db('donor_gifts').insert({ donor_email: 'backup@example.test' });
  const records = createAdminRecords({ db, fieldDb, profileAccounts: true, hashPassword: async value => 'hashed:' + value });
  let row = await records.get('users', 'backup@example.test');
  await assert.rejects(records.changeEmail(row.email, change(records, row, { email: actor.email }), actor), /already uses/);
  await assert.rejects(records.changeEmail(row.email, { revision: 'stale', email: 'new@example.test', reason: 'Correction' }, actor), /changed/);
  await records.changeEmail(row.email, change(records, row, { email: 'NEW@example.test' }), actor);
  const saved = await db('staff_accounts').where({ email: 'new@example.test' }).first();
  assert.equal(decryptSecret(saved.mfa_secret, Buffer.from(process.env.STAFF_MFA_KEY, 'hex'), 'new@example.test'), 'AUTHENTICATORSECRET');
  assert.equal((await db('users').where({ user_id: 2 }).first()).email, 'new@example.test');
  assert.equal((await db('contact_inquiries').first()).owner_email, 'new@example.test');
  assert.equal((await db('crm_notes').first()).author_email, 'new@example.test');
  assert.equal((await db('crm_mail').first()).recipient, 'new@example.test');
  assert.equal((await db('account_preferences').first()).email, 'new@example.test');
  assert.equal((await db('donor_gifts').first()).donor_email, 'new@example.test');
  row = await records.get('users', 'new@example.test');
  await assert.rejects(records.resetPassword(row.email, change(records, row, { password: 'new-temporary-password', password_confirmation: 'wrong' }), actor), /do not match/);
  await records.resetPassword(row.email, change(records, row, { password: 'new-temporary-password', password_confirmation: 'new-temporary-password' }), actor);
  const updated = await db('staff_accounts').where({ email: row.email }).first();
  assert.equal(updated.password_hash, 'hashed:new-temporary-password');
  assert.equal(updated.password_reset_required, true);
  assert.doesNotMatch(JSON.stringify(await records.history('users', row.email)), /new-temporary-password|mfa_secret|password_hash/);
});

test('admin account creation starts as User and does not log the initial password', async (t) => {
  const { db, fieldDb } = await fixture(t);
  let created;
  const records = createAdminRecords({
    db,
    fieldDb,
    profileAccounts: true,
    createAccount: async (input) => {
      created = input;
      await db('users').insert({
        user_id: 4,
        email: input.email,
        first_name: input.firstName,
        last_name: input.lastName,
        account_active: true,
        access_role: 'Applicant',
      });
      await db('staff_accounts').insert({ email: input.email, role: 'user', password_hash: 'test-hash' });
    },
  });
  const password = 'initial-fixture-password';
  const id = await records.create(
    'users',
    { email: 'NEW@example.test', first_name: 'New', last_name: 'User', password, role: 'admin' },
    actor,
  );
  assert.equal(id, 'new@example.test');
  assert.equal(created.email, id);
  assert.equal((await records.get('users', id)).access_role, 'Applicant');
  assert.equal((await db('staff_accounts').where({ email: id }).first()).role, 'user');
  assert.doesNotMatch(JSON.stringify(await records.history('users', id)), new RegExp(password));
});

test('account deactivation invalidates existing legacy sessions on the next request', async (t) => {
  const { db, records } = await fixture(t);
  const { hashPassword } = require('../index');
  const password = 'legacy-fixture-password';
  await db('staff_accounts')
    .where({ email: 'legacy@example.test' })
    .update({ password_hash: await hashPassword(password) });
  const app = createApp({
    secret: 'deactivated-session-test',
    findStaff: (email) => db('staff_accounts').where({ email }).first(),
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
  const login = await fetch(base + '/login');
  const cookie = login.headers
    .getSetCookie()
    .find((value) => value.startsWith('srca.sid='))
    .split(';')[0];
  const token = (await login.text()).match(/name="token" value="([^"]+)"/)[1];
  const response = await fetch(base + '/login', {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie },
    body: new URLSearchParams({ token, email: 'legacy@example.test', password }),
  });
  assert.equal(response.headers.get('location'), '/');
  const session = response.headers
    .getSetCookie()
    .find((value) => value.startsWith('srca.sid='))
    .split(';')[0];
  assert.equal((await (await fetch(base + '/session', { headers: { cookie: session } })).json()).signedIn, true);
  const row = await records.get('users', 'legacy@example.test');
  await records.archive('users', row.email, change(records, row), actor);
  assert.equal((await (await fetch(base + '/session', { headers: { cookie: session } })).json()).signedIn, false);
});

test('field reports can be created, approved, corrected, rejected, archived and restored without stale map data', async (t) => {
  const { fieldDb, records } = await fixture(t);
  const reports = fieldReports(fieldDb);
  const server = createApp({ reports, secret: 'impact-results-test' }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  async function readTotals() {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/impact-results`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return response.json();
  }
  const fields = {
    project: 'Clean Water',
    date: '2026-12-01',
    entryType: 'visit',
    people: '12',
    latitude: '-9.4',
    longitude: '159.9',
    notes: 'A report.',
  };
  const id = await records.create('field', fields, actor);
  const initial = await records.get('field', id);
  const photo = '/9j/AA==';
  const consent = { names: 'Synthetic test photo', recordedAt: '2026-12-02T15:00:00.000Z' };
  await fieldDb('field_reports').where({ id }).update({
    payload: JSON.stringify({ ...initial.payload, photo, consent }),
  });
  assert.equal((await reports.pending()).length, 1);
  assert.equal((await readTotals()).startDate, null);
  assert.equal(await reports.approve(id, { name: 'Project visit', summary: 'Approved visit.', contentId: 1 }), true);
  let row = await records.get('field', id);
  assert.equal(row.status, 'approved');
  const businessId = await records.create('field', {
    ...fields, date: '2026-12-02', entryType: 'business', employees: '3', hours: '8.5', revenue: '50',
  }, actor);
  assert.equal(await reports.approve(businessId, { name: 'Business visit', summary: 'Approved.', contentId: 1 }), true);
  const rejectedId = await records.create('field', { ...fields, date: '2026-12-03', people: '100' }, actor);
  const rejected = await records.get('field', rejectedId);
  await records.save('field', rejectedId, change(records, rejected, { ...fields, date: '2026-12-03', people: '100', review_state: 'rejected' }), actor);
  const totals = await readTotals();
  assert.deepEqual([totals.startDate, totals.endDate], ['2026-12-01', '2026-12-02']);
  assert.deepEqual([totals.projectVisits, totals.peopleServed, totals.businessReports, totals.businessHours].map(Number), [1, 12, 1, 8.5]);
  await records.save(
    'field',
    id,
    change(records, row, { ...fields, people: '14', review_state: 'needs_changes' }),
    actor,
  );
  assert.equal((await reports.pending()).length, 0);
  assert.equal(Number((await readTotals()).peopleServed), 0);
  assert.equal(await reports.photo(id), photo);
  assert.deepEqual((await records.get('field', id)).payload.consent, consent);
  assert.ok((await fieldDb('impact_locations').where({ source_reference: 'field:' + id }).first()).withdrawn_at);
  row = await records.get('field', id);
  await records.archive('field', id, change(records, row), actor);
  assert.equal(await reports.approve(id, { name: 'No', summary: 'No', contentId: 1 }), false);
  row = await records.get('field', id);
  await records.archive('field', id, change(records, row), actor, true);
  assert.equal((await reports.pending()).length, 1);
  assert.equal(await reports.approve(id, { name: 'Corrected visit', summary: 'New approval.', contentId: 1 }), true);
  assert.equal(Number((await readTotals()).peopleServed), 14);
  assert.equal(Number((await fieldDb('impact_locations').count().first()).count), 2);
  assert.equal((await fieldDb('impact_locations').where({ source_reference: 'field:' + id }).first()).withdrawn_at, null);
  const business = await records.get('field', businessId);
  await records.archive('field', businessId, change(records, business), actor);
  const afterArchive = await readTotals();
  assert.equal(Number(afterArchive.businessHours), 0);
  assert.equal(afterArchive.endDate, '2026-12-01');
});

test('application corrections invalidate old reviews, and archives are hidden from normal workflows', async (t) => {
  const { db, records } = await fixture(t),
    portal = createPortalRepository(db);
  let row = await records.get('applications', '1');
  await records.save(
    'applications',
    '1',
    change(records, row, {
      team_name: 'Updated team',
      institution: 'University',
      project_title: 'Revised study',
      summary: row.summary,
      team_members: 'Student | Lead',
    }),
    actor,
  );
  assert.equal((await portal.reviews(1)).length, 0);
  row = await records.get('applications', '1');
  assert.equal(row.status, 'submitted');
  await records.archive('applications', '1', change(records, row), actor);
  assert.equal(await portal.application(1), null);
  row = await records.get('applications', '1');
  await records.archive('applications', '1', change(records, row), actor, true);
  assert.ok(await portal.application(1));
  const protectedApp = await records.get('applications', '2');
  await assert.rejects(records.archive('applications', '2', change(records, protectedApp), actor), /milestones/);
});

test('milestone and report corrections preserve releases and clear affected approvals', async (t) => {
  const { db, records } = await fixture(t),
    portal = createPortalRepository(db);
  let row = await records.get('milestones', '3');
  await records.save(
    'milestones',
    '3',
    change(records, row, {
      title: 'Corrected milestone',
      sequence: '3',
      funding_amount: '120.50',
      currency: 'SBD',
      due_date: '2026-12-31',
      description: 'Updated',
    }),
    actor,
  );
  row = await records.get('milestones', '3');
  assert.equal(Number(row.funding_amount), 120.5);
  await records.archive('milestones', '3', change(records, row), actor);
  assert.equal(
    (await portal.milestones(2)).some((m) => String(m.id) === '3'),
    false,
  );
  let report = await records.get('reports', '1');
  await records.save(
    'reports',
    '1',
    change(records, report, { report: 'A corrected and sufficiently detailed progress report.', attachment_url: '' }),
    actor,
  );
  assert.equal((await records.get('reports', '1')).status, 'submitted');
  assert.equal((await records.get('milestones', '1')).status, 'report_submitted');
  const released = await records.get('milestones', '2');
  await assert.rejects(records.archive('milestones', '2', change(records, released), actor), /Released funding/);
  report = await records.get('reports', '2');
  await assert.rejects(
    records.save(
      'reports',
      '2',
      change(records, report, { report: 'A corrected and sufficiently detailed progress report.' }),
      actor,
    ),
    /Released funding/,
  );
  assert.equal(await portal.reviewReport(2, '1', 'needs_changes', 'Changed review'), undefined);
  assert.equal((await records.get('milestones', '2')).status, 'released');
});

test('site archives unpublish content and AI archives invalidate approval while preserving history', async (t) => {
  const { db, records } = await fixture(t);
  const management = databaseManagement(db);
  const state = {
    draft: 1,
    published: 1,
    generation: 0,
    withdrawn: false,
    versions: [{ number: 1, data: { title: 'Story', body: 'Approved story' } }],
    consents: [{ version: 1, generation: 0, covered: true }],
    actions: [],
  };
  await db('site_documents').insert({
    id: 'story',
    kind: 'story',
    state: JSON.stringify(state),
    public_data: JSON.stringify(state.versions[0].data),
  });
  let row = await records.get('content', 'story');
  await records.archive('content', 'story', change(records, row), actor);
  assert.equal((await management.list()).length, 0);
  assert.equal((await management.publicContent()).stories.length, 0);
  row = await records.get('content', 'story');
  await records.archive('content', 'story', change(records, row), actor, true);
  row = await records.get('content', 'story');
  assert.equal(row.public_data, null);
  assert.equal(row.state.published, null);
  const id = '11111111-1111-4111-8111-111111111111';
  await db('ai_drafts').insert({
    id,
    kind: 'donor',
    suggested: '{}',
    edited: '{}',
    status: 'approved',
    version: 1,
    approved_by: actor.email,
  });
  row = await records.get('ai', id);
  await records.archive('ai', id, change(records, row), actor);
  const ai = createAiAssistance({ db, fieldDb: db, geminiOptions: { apiKey: '' } });
  assert.equal((await ai.list()).length, 0);
  await assert.rejects(ai.get(id), /not found/);
  row = await records.get('ai', id);
  await records.archive('ai', id, change(records, row), actor, true);
  assert.equal((await ai.get(id)).status, 'draft');
  assert.equal((await ai.get(id)).approved_by, null);
});

test('Manage records is admin-only and mutations require CSRF, confirmation, and a current revision', async (t) => {
  const { records } = await fixture(t);
  const calls = [];
  const app = createApp({
    secret: 'admin-crud-http-secret',
    demoRoles: true,
    records: { ...records, archive: async (...args) => calls.push(args) },
    staffDirectory: { search: async () => [{ email: 'user@example.test', role: 'user', account_active: true }] },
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
  const origin = `http://127.0.0.1:${server.address().port}`;
  let cookie;
  async function request(path, fields) {
    const response = await fetch(origin + path, {
      redirect: 'manual',
      method: fields ? 'POST' : 'GET',
      headers: cookie ? { cookie } : {},
      ...(fields ? { body: new URLSearchParams(fields) } : {}),
    });
    const value = response.headers.getSetCookie().find((value) => value.startsWith('srca.sid='));
    if (value) cookie = value.split(';')[0];
    return response;
  }
  assert.equal((await request('/admin/records/users')).headers.get('location'), '/login');
  const { demoLoginToken } = await (await request('/session')).json();
  await request('/staff/demo-login', { token: demoLoginToken });
  const { formToken: token } = await (await request('/session')).json();
  assert.equal((await request('/admin/records/users')).status, 200);
  assert.equal((await request('/admin/records/users/new')).status, 200);
  const accountDetail = await (await request('/admin/records/users/user%40example.test')).text();
  assert.match(accountDetail, /Change email/);
  assert.match(accountDetail, /Reset password/);
  assert.equal((await request('/admin/records/users/user%40example.test/password', { password: 'temporary-password', password_confirmation: 'temporary-password', reason: 'Reset', revision: 'x' })).status, 403);
  const accountsPage = await (await request('/admin/records/users')).text();
  assert.match(accountsPage, /Accounts and roles/);
  assert.match(accountsPage, /href="\/admin\/records\/users\/user%40example.test"/);
  assert.match(accountsPage, /name="role"/);
  assert.equal((await request('/admin/records/staff-access')).headers.get('location'), '/admin/records/users');
  assert.equal((await request('/admin/records/users/user%40example.test/delete', { token, revision: 'x', reason: 'Test' })).status, 400);

  assert.equal(
    (
      await request('/admin/records/users/user%40example.test/archive', {
        confirmed: 'yes',
        revision: 'x',
        reason: 'Test',
      })
    ).status,
    403,
  );
  assert.equal(
    (await request('/admin/records/users/user%40example.test/archive', { token, revision: 'x', reason: 'Test' }))
      .status,
    400,
  );
  for (const role of ['editor', 'viewer']) {
    await request('/staff/demo-role', { token, role });
    assert.equal((await request('/admin/records/users')).status, 403);
    assert.equal((await request('/admin/records/users/user%40example.test/email', { token, email: 'new@example.test', reason: 'Correction', revision: 'x' })).status, 403);
    assert.equal((await request('/admin/records/users/user%40example.test/password', { token, password: 'temporary-password', password_confirmation: 'temporary-password', reason: 'Reset', revision: 'x' })).status, 403);
    assert.equal(
      (
        await request('/admin/records/users/user%40example.test/archive', {
          token,
          confirmed: 'yes',
          revision: 'x',
          reason: 'Test',
        })
      ).status,
      403,
    );
  }
  assert.equal(calls.length, 0);
});
