// Migration purpose: Update seeded business and project descriptions for public display.
const marker = 'srca-business-project-samples-v1';

exports.up = async knex => {
  const table = () => knex.withSchema('srca').table('site_content');
  const rows = await table().select('id', 'body').whereIn('kind', ['business', 'project']);
  for (const row of rows) {
    if (row.body?._sampleSeed?.marker !== marker || typeof row.body.description !== 'string') continue;
    const body = { ...row.body };
    body.description = body.description.replace(/^A a /, 'A ');
    body.description = body.description.replace(/^[a-z]/, first => first.toUpperCase());
    await table().where({ id: row.id }).update({ body, updated_at: knex.fn.now() });
  }
};

exports.down = async () => {};
