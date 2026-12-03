// Migration purpose: Remove sample-only language from seeded public records.
const marker = 'srca-business-project-samples-v1';

exports.up = async knex => {
  const table = () => knex.withSchema('srca').table('site_content');
  const rows = await table().select('id', 'kind', 'title', 'body').whereIn('kind', ['business', 'project'])
    .whereRaw("body->'_sampleSeed'->>'marker' = ?", [marker]);
  for (const row of rows) {
    const body = { ...(row.body || {}) };
    if (typeof body.description === 'string') {
      body.description = body.description
        .replace(/^Sample profile of /, 'A ')
        .replace(/^Sample project /, '');
    }
    await table().where({ id: row.id }).update({
      title: row.title.replace(/^Sample:\s*/, ''), body, updated_at: knex.fn.now(),
    });
  }
};

exports.down = async () => {};
