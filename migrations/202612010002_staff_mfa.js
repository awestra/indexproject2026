// Migration purpose: Add staff MFA enrollment and replay-protection fields.
exports.up = async knex => {
  await knex.raw('SELECT pg_advisory_xact_lock(684203127)');
  await knex.raw(`
    CREATE TABLE IF NOT EXISTS staff_accounts (
      email varchar(254) PRIMARY KEY,
      password_hash text NOT NULL
    )
  `);
  await knex.raw(`
    ALTER TABLE staff_accounts
      ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'admin',
      ADD COLUMN IF NOT EXISTS mfa_secret text,
      ADD COLUMN IF NOT EXISTS mfa_last_step bigint,
      DROP CONSTRAINT IF EXISTS staff_accounts_role_check
  `);
  await knex('staff_accounts').where({ role: 'member' }).update({ role: 'viewer' });
  await knex.raw('ALTER TABLE staff_accounts ALTER COLUMN role DROP DEFAULT');
  await knex.raw("ALTER TABLE staff_accounts ADD CONSTRAINT staff_accounts_role_check CHECK (role IN ('admin', 'editor', 'viewer'))");
};

exports.down = async () => {
  throw new Error('Rolling back staff MFA would discard enrolled credentials and role assignments.');
};
