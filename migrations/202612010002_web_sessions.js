exports.up = async knex => {
  await knex.schema.withSchema('public').createTable('web_sessions', table => {
    table.string('sid', 256).primary();
    table.jsonb('sess').notNullable();
    table.timestamp('expire', { useTz: true }).notNullable().index();
  });
};

exports.down = async knex => {
  await knex.schema.withSchema('public').dropTableIfExists('web_sessions');
};
