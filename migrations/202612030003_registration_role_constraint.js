exports.up = async (knex) => {
  const exists = await knex.schema.withSchema('srca').hasTable('staff_accounts');
  if (!exists) return;

  // Public registration creates ordinary user accounts. Reassert this check
  // after the schema relocation so existing databases also accept that role.
  await knex.raw(`
    ALTER TABLE srca.staff_accounts
      DROP CONSTRAINT IF EXISTS staff_accounts_role_check,
      ADD CONSTRAINT staff_accounts_role_check
        CHECK (role IN ('admin', 'editor', 'viewer', 'user'))
  `);
};

exports.down = async () => {
  throw new Error('Rolling back user account roles could invalidate existing accounts.');
};
