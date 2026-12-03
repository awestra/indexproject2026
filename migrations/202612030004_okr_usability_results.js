// Migration purpose: Store staff-entered usability study outcomes for operational reporting.
exports.up = async db => {
  await db.schema.createTable('okr_usability_results', t => {
    t.increments('id').primary();
    t.date('tested_on').notNullable();
    t.integer('participants').notNullable();
    t.integer('successful').notNullable();
    t.string('recorded_by', 254).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(db.fn.now());
    t.check('participants > 0 AND successful >= 0 AND successful <= participants');
  });
};
exports.down = async db => { await db.schema.dropTable('okr_usability_results'); };
