// Migration purpose: Add profile fields used to display business and project details.
const cleanupMarker = 'srca-project-fields-v1';
const removeFields = ['peopleEmployed', 'sustainabilityPercent', 'results'];

exports.up = async knex => {
  await knex.transaction(async trx => {
    const table = () => trx.withSchema('srca').table('site_content');
    const rows = await table().select('id', 'body').where({ kind: 'project' });
    for (const row of rows) {
      const body = { ...(row.body || {}) };
      const previous = Object.fromEntries(removeFields.filter(key => Object.hasOwn(body, key)).map(key => [key, body[key]]));
      if (!Object.keys(previous).length) continue;
      body._projectDetailsCleanup = { marker: cleanupMarker, previous };
      for (const key of removeFields) delete body[key];
      await table().where({ id: row.id }).update({ body, updated_at: trx.fn.now() });
    }
  });
};

exports.down = async knex => {
  await knex.transaction(async trx => {
    const table = () => trx.withSchema('srca').table('site_content');
    const rows = await table().select('id', 'body').whereRaw("body->'_projectDetailsCleanup'->>'marker' = ?", [cleanupMarker]);
    for (const row of rows) {
      const body = { ...(row.body || {}) };
      const previous = body._projectDetailsCleanup?.previous || {};
      for (const [key, value] of Object.entries(previous)) {
        if (!Object.hasOwn(body, key)) body[key] = value;
      }
      delete body._projectDetailsCleanup;
      await table().where({ id: row.id }).update({ body, updated_at: trx.fn.now() });
    }
  });
};
