// Migration purpose: Create offline field-report submission and review records.
exports.up = knex => knex.schema.createTable('field_reports', table => {
  table.uuid('id').primary();
  table.string('submitted_by', 80).notNullable();
  table.jsonb('payload').notNullable();
  table.enu('status', ['pending', 'approved']).notNullable().defaultTo('pending');
  table.timestamp('submitted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  table.index(['status', 'submitted_at']);
});
exports.down = knex => knex.schema.dropTable('field_reports');
