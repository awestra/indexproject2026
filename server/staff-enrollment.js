const { roles, provisioningKey, encryptSecret, matchStep } = require('./staff-mfa');

// Complete first-time MFA enrollment only against the authenticated account
// state provided by the login flow.
function createStaffEnrollment(db, profileAccounts = false, key = provisioningKey) {
  return async (account, seed, code) => {
    const step = matchStep(seed, code);
    if (step === null || !roles.includes(account.role)) return;
    const enrollment = encryptSecret(seed, key(), account.email);
    return db.transaction(async trx => {
      // Serialize with role changes and other first-time enrollments.
      await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
      if (account.userId) {
        if (!profileAccounts) return;
        const profile = await trx.withSchema('srca').table('users')
          .where({ user_id: account.userId }).forUpdate().first();
        if (!profile?.account_active || profile.mfa_enabled ||
            profile.email.toLowerCase() !== account.email ||
            profile.access_role?.toLowerCase() !== account.role) return;
      }
      const current = await trx('staff_accounts').where({ email: account.email }).forUpdate().first();
      if (current) {
        // Refuse stale login state, deactivated accounts, and already-enrolled accounts.
        if (current.account_active === false) return;
        if (current.mfa_secret || current.role !== account.role || current.password_hash !== account.passwordHash) return;
        await trx('staff_accounts').where({ email: account.email })
          .update({ mfa_secret: enrollment, mfa_last_step: step });
      } else {
        // Only a staff profile with a verified RDS password can create a missing staff record.
        if (!account.userId) return;
        await trx('staff_accounts').insert({
          email: account.email, role: account.role, password_hash: account.passwordHash,
          mfa_secret: enrollment, mfa_last_step: step,
        });
      }
      return { ...account, enrollment };
    });
  };
}

module.exports = { createStaffEnrollment };
