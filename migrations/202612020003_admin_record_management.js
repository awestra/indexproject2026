exports.up = async (db) => {
  for (const name of ['ai_drafts', 'site_documents']) {
    await db.schema.alterTable(name, (t) => t.timestamp('archived_at', { useTz: true }).index());
  }
  for (const name of ['board_applications', 'application_reviews', 'application_milestones', 'milestone_reports']) {
    await db.schema.withSchema('srca').alterTable(name, (t) => t.timestamp('archived_at', { useTz: true }).index());
  }
  await db.schema.alterTable('staff_accounts', (t) => t.boolean('account_active').notNullable().defaultTo(true));
  await db.schema.createTable('admin_record_events', (t) => {
    t.bigIncrements('id').primary();
    t.string('kind', 40).notNullable();
    t.text('record_id').notNullable();
    t.string('action', 30).notNullable();
    t.string('actor', 254).notNullable();
    t.text('reason').notNullable();
    t.jsonb('before').notNullable();
    t.jsonb('after').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now());
    t.index(['kind', 'record_id', 'created_at']);
  });
  await db.raw('ALTER TABLE admin_record_events ENABLE ROW LEVEL SECURITY');
  await db.raw('REVOKE ALL ON admin_record_events FROM PUBLIC');
  for (const role of ['anon', 'authenticated']) {
    if ((await db.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [role])).rows.length) {
      await db.raw('REVOKE ALL ON admin_record_events FROM ??', [role]);
    }
  }
};
exports.down = async () => {
  throw new Error('Record archives and audit history must be retained.');
};
