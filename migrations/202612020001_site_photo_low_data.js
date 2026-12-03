// Migration purpose: Add low-data image variants to site-managed photo assets.
exports.up = async knex => {
  await knex.schema.alterTable('site_photo_assets', table => {
    table.binary('low_data_bytes');
  });
};

exports.down = async knex => {
  await knex.schema.alterTable('site_photo_assets', table => {
    table.dropColumn('low_data_bytes');
  });
};
