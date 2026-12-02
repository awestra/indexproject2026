exports.up = async knex => {
  const exists = await knex.schema.withSchema('public').hasTable('web_sessions');
  if (exists) return;
  await knex.schema.withSchema('public').createTable('web_sessions', table => {
    table.string('sid', 256).primary();
    table.jsonb('sess').notNullable();
    table.timestamp('expire', { useTz: true }).notNullable().index();
  });
  await knex.raw('ALTER TABLE public.web_sessions ENABLE ROW LEVEL SECURITY');
};

exports.down = async knex => {
  await knex.schema.withSchema('public').dropTableIfExists('web_sessions');
};
