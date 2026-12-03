// Migration purpose: Store map locations linked to public project and business content.
exports.up = knex => knex.schema.createTable('impact_locations', table => {
  table.increments('id');
  table.string('source_reference', 160).notNullable().unique();
  table.string('name', 160).notNullable();
  table.enu('kind', ['Project', 'Business']).notNullable();
  table.string('summary', 500).notNullable();
  table.decimal('latitude', 9, 6).notNullable();
  table.decimal('longitude', 9, 6).notNullable();
  table.timestamp('approved_at', { useTz: true });
  table.timestamp('withdrawn_at', { useTz: true });
  table.string('photo_path', 255);
  table.string('photo_alt', 200);
  table.timestamp('photo_consent_at', { useTz: true });
  table.timestamp('photo_withdrawn_at', { useTz: true });
});
exports.down = knex => knex.schema.dropTable('impact_locations');
