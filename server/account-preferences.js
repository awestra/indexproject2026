function createAccountPreferences(db) {
  const table = () => db.withSchema('srca').table('account_preferences');

  return {
    async defaultLiteMode(email) {
      const normalizedEmail = String(email || '').trim().toLowerCase();
      if (!normalizedEmail) return false;
      const row = await table().whereRaw('lower(email) = ?', [normalizedEmail]).first('default_lite_mode');
      return row?.default_lite_mode === true;
    },

    async setDefaultLiteMode(email, enabled) {
      const normalizedEmail = String(email || '').trim().toLowerCase();
      if (!normalizedEmail || typeof enabled !== 'boolean') throw new TypeError('A valid account email and lite mode setting are required.');
      await table().insert({
        email: normalizedEmail,
        default_lite_mode: enabled,
        updated_at: db.fn.now(),
      }).onConflict('email').merge({
        default_lite_mode: enabled,
        updated_at: db.fn.now(),
      });
      return enabled;
    },
  };
}

module.exports = { createAccountPreferences };
