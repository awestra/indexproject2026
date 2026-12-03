// Migration purpose: Add review and management metadata to field records.
exports.up = async (db) => {
  await db.schema.alterTable('field_reports', (t) => {
    t.timestamp('archived_at', { useTz: true }).index();
    t.string('review_state', 30).notNullable().defaultTo('pending');
    t.text('review_notes');
  });
  await db('field_reports').where({ status: 'approved' }).update({ review_state: 'approved' });
  await db.raw(
    "ALTER TABLE field_reports ADD CHECK(review_state IN ('pending','approved','rejected','needs_changes'))",
  );
};
exports.down = async () => {
  throw new Error('Field report archives must be retained.');
};
