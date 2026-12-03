// Migration purpose: Allow applicant profiles in the staff directory role mapping.
exports.up = async (knex) => {
  await knex.raw('SELECT pg_advisory_xact_lock(684203127)');
  await knex.raw(`
    ALTER TABLE staff_accounts
      DROP CONSTRAINT IF EXISTS staff_accounts_role_check,
      ADD CONSTRAINT staff_accounts_role_check CHECK (role IN ('admin', 'editor', 'viewer', 'user'))
  `);
};

exports.down = async () => {
  throw new Error('Reverting the User role could restore staff permissions; change those accounts explicitly first.');
};
