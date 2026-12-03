// Migration purpose: Create versioned draft, publication, consent, and media management records.
const { seedDocuments } = require('../server/site-defaults');

exports.up = async knex => {
  await knex.schema.createTable('site_documents', table => {
    table.string('id', 80).primary();
    table.string('kind', 20).notNullable();
    table.jsonb('state').notNullable();
    table.jsonb('public_data');
  });
  await knex.schema.createTable('site_photo_assets', table => {
    table.uuid('id').primary();
    table.string('mime_type', 30).notNullable();
    table.binary('bytes').notNullable();
  });
  await knex('site_documents').insert(seedDocuments());
};

exports.down = async knex => {
  await knex.schema.dropTable('site_photo_assets');
  await knex.schema.dropTable('site_documents');
};
