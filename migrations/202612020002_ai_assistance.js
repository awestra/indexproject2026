exports.up = async db => {
  await db.schema.createTable('ai_drafts', t => {
    t.uuid('id').primary();
    t.string('kind', 20).notNullable();
    t.integer('inquiry_id').unique().references('id').inTable('contact_inquiries').onDelete('CASCADE');
    t.jsonb('suggested').notNullable();
    t.jsonb('edited').notNullable();
    t.jsonb('sources').notNullable().defaultTo('[]');
    t.string('source_hash', 64).notNullable();
    t.string('engine', 100).notNullable();
    t.text('notice');
    t.string('status', 20).notNullable().defaultTo('draft');
    t.integer('version').notNullable().defaultTo(1);
    t.string('approved_by', 254);
    t.timestamp('approved_at', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now());
    t.index(['kind', 'created_at']);
  });
  await db.raw("ALTER TABLE ai_drafts ADD CHECK(kind IN ('inquiry','donor')), ADD CHECK(status IN ('draft','approved'))");
  await db.schema.createTable('ai_review_events', t => {
    t.bigIncrements('id').primary();
    t.uuid('draft_id').notNullable().references('id').inTable('ai_drafts').onDelete('CASCADE').index();
    t.string('action', 30).notNullable();
    t.string('actor', 254).notNullable();
    t.jsonb('suggested').notNullable();
    t.jsonb('decision').notNullable();
    t.jsonb('overrides').notNullable();
    t.text('reason');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now());
  });
  await db.schema.createTable('ai_usage', t => {
    t.bigIncrements('id').primary();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now()).index();
  });
  // These tables are server-only even if installed outside the private srca schema.
  for (const name of ['ai_drafts', 'ai_review_events', 'ai_usage']) {
    await db.raw('ALTER TABLE ?? ENABLE ROW LEVEL SECURITY', [name]);
    await db.raw('REVOKE ALL ON TABLE ?? FROM PUBLIC', [name]);
    for (const role of ['anon', 'authenticated']) {
      if ((await db.raw('SELECT 1 FROM pg_roles WHERE rolname = ?', [role])).rows.length) {
        await db.raw('REVOKE ALL ON TABLE ?? FROM ??', [name, role]);
      }
    }
  }
};

exports.down = async db => {
  await db.schema.dropTable('ai_review_events');
  await db.schema.dropTable('ai_drafts');
  await db.schema.dropTable('ai_usage');
};
