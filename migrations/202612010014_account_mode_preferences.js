// Reconstructed from the already-applied database schema. The original file
// was missing from the repository, while Knex still requires it to exist.
exports.up = async knex => {
  const exists = await knex.schema.withSchema('srca').hasTable('account_preferences');
  if (exists) return;
  await knex.schema.withSchema('srca').createTable('account_preferences', table => {
    table.string('email', 254).primary();
    table.boolean('default_lite_mode').notNullable().defaultTo(false);
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
};

exports.down = async knex => {
  await knex.schema.withSchema('srca').dropTableIfExists('account_preferences');
};
