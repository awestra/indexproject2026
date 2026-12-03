// Migration purpose: Track accounts that must change their temporary password at sign-in.
exports.up = async (knex) => {
  const exists = await knex.schema.withSchema('srca').hasColumn('staff_accounts', 'password_reset_required');
  if (!exists) {
    await knex.schema.withSchema('srca').alterTable('staff_accounts', (table) => {
      table.boolean('password_reset_required').notNullable().defaultTo(false);
    });
  }
};

exports.down = async () => {
  throw new Error('Password reset state must not be discarded automatically.');
};
