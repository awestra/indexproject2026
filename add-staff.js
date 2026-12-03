const { createDatabase, hashPassword } = require('./index');
const QRCode = require('qrcode');
const { randomBytes } = require('node:crypto');
const { roles, provisioningKey, generateSecret, authenticatorUri, encryptSecret } = require('./server/staff-mfa');

// Provisioning is an operator-only command-line workflow. It keeps password
// validation, account/profile matching, MFA enrollment, and database cleanup in
// one place so each supported action has the same failure and cleanup behavior.
async function addStaff() {
  const batch = process.argv[2] === '--provision-all-profiles';
  const email = batch ? null : process.argv[2]?.trim().toLowerCase();
  const action = batch ? '--provision-all-profiles' : process.argv[3];
  const enroll = action === '--enroll-existing';
  const reset = action === '--reset-mfa';
  const provision = action === '--provision-profile';
  const batchProvision = action === '--provision-all-profiles';
  const password = process.env.STAFF_PASSWORD;
  if (!enroll && !reset && !provision && !batchProvision && !roles.includes(action)) {
    throw new Error('Choose admin, editor, viewer, --provision-profile, --provision-all-profiles, --enroll-existing, or --reset-mfa.');
  }
  if (!batchProvision && (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error('Provide a valid staff email.');
  }
  const needsPassword = !enroll && !reset && !batchProvision;
  if (batchProvision && password !== undefined) throw new Error('Do not set STAFF_PASSWORD for bulk provisioning; unique passwords are generated for each account.');
  if ((needsPassword || password !== undefined) &&
      (!password || password.length < 12 || password.length > 256)) {
    throw new Error('Set STAFF_PASSWORD to a password of 12–256 characters.');
  }

  const key = provision || batchProvision ? null : provisioningKey();
  const seed = provision || batchProvision ? null : generateSecret();
  const mfa_secret = provision || batchProvision ? null : encryptSecret(seed, key, email);
  const passwordFields = password ? { password_hash: await hashPassword(password) } : {};
  const db = createDatabase();
  try {
    if (batchProvision) {
      // Serialize the bulk operation with account role changes. The transaction
      // ensures profiles and sign-in accounts are compared against one snapshot.
      const credentials = await db.transaction(async (trx) => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        const hasResetFlag = await trx.schema.withSchema('srca').hasColumn('staff_accounts', 'password_reset_required');
        if (!hasResetFlag) throw new Error('Run the reviewed RDS migrations before provisioning temporary passwords.');

        const profiles = await trx.withSchema('srca').table('users')
          .select('email', 'access_role', 'account_active', 'mfa_enabled')
          .where({ account_active: true }).whereNot('email', 'system@srca.invalid').orderBy('email');
        const existingAccounts = await trx('staff_accounts').select('email', 'role', 'account_active');
        const accountsByEmail = new Map(existingAccounts.map(account => [account.email.toLowerCase(), account]));
        const targets = new Map();
        for (const profile of profiles) {
          if (!profile.email || profile.mfa_enabled) {
            throw new Error(`Profile ${profile.email || '(missing email)'} cannot use RDS password sign-in until its legacy MFA state is resolved.`);
          }
          const profileRole = String(profile.access_role || '').toLowerCase();
          const role = profileRole === 'applicant' || profileRole === 'student' ? 'user' : profileRole;
          if (!['admin', 'editor', 'viewer', 'user'].includes(role)) {
            throw new Error(`Profile ${profile.email} has an unsupported sign-in role.`);
          }
          const existing = accountsByEmail.get(profile.email.toLowerCase());
          if (existing?.account_active === false) {
            throw new Error(`The profile ${profile.email} has an inactive sign-in account; an administrator must review it first.`);
          }
          targets.set(profile.email.toLowerCase(), { email: profile.email, role, existing });
        }
        for (const account of existingAccounts) {
          const normalizedEmail = account.email.toLowerCase();
          if (targets.has(normalizedEmail) || account.account_active === false) continue;
          if (!['admin', 'editor', 'viewer', 'user'].includes(account.role)) continue;
          targets.set(normalizedEmail, { email: account.email, role: account.role, existing: account });
        }

        const provisioned = [];
        for (const target of targets.values()) {
          // Random one-time passwords are printed for an operator to share
          // privately; the database flag forces a change at first sign-in.
          const temporaryPassword = randomBytes(24).toString('base64url');
          const password_hash = await hashPassword(temporaryPassword);
          if (target.existing) {
            await trx('staff_accounts').where({ email: target.existing.email }).update({
              password_hash,
              role: target.role,
              password_reset_required: true,
            });
          } else {
            await trx('staff_accounts').insert({
              email: target.email,
              password_hash,
              role: target.role,
              password_reset_required: true,
            });
          }
          provisioned.push({ email: target.email, temporaryPassword });
        }
        return provisioned.sort((a, b) => a.email.localeCompare(b.email));
      });
      console.log('Temporary passwords (share each privately; each account must change its password at first sign-in):');
      for (const credential of credentials) console.log(`${credential.email}\t${credential.temporaryPassword}`);
      console.log(`Provisioned ${credentials.length} active accounts.`);
    } else if (provision) {
      // Provisioning from an existing profile mirrors its authorized role and
      // refuses inactive or unsupported profiles instead of creating access.
      const password_hash = await hashPassword(password);
      await db.transaction(async (trx) => {
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        const profile = await trx.withSchema('srca').table('users')
          .whereRaw('lower(email) = ?', [email]).first('email', 'access_role', 'account_active');
        if (!profile || profile.account_active !== true) {
          throw new Error('No active RDS profile matches that email.');
        }
        const role = String(profile.access_role || '').toLowerCase();
        const accountRole = role === 'applicant' || role === 'student' ? 'user' : role;
        if (!roles.includes(accountRole)) throw new Error('The profile has no supported sign-in role.');
        const existing = await trx('staff_accounts').whereRaw('lower(email) = ?', [email]).first('email', 'account_active');
        if (existing && existing.account_active === false) {
          throw new Error('The matching sign-in account is inactive; an administrator must review it first.');
        }
        if (existing) {
          await trx('staff_accounts').where({ email: existing.email }).update({
            password_hash,
            role: accountRole,
            password_reset_required: true,
          });
        } else {
          await trx('staff_accounts').insert({
            email: profile.email,
            password_hash,
            role: accountRole,
            password_reset_required: true,
          });
        }
      });
      console.log(`Temporary password provisioned for ${email}. It must be changed at first sign-in.`);
    } else if (enroll || reset) {
      // Enrollment accepts only accounts without an MFA secret; reset accepts
      // only enrolled accounts and rotates their authenticator seed.
      const existing = db('staff_accounts').where({ email });
      if (enroll) existing.whereNull('mfa_secret');
      else existing.whereNotNull('mfa_secret');
      const updated = await existing.update({ ...passwordFields, mfa_secret, mfa_last_step: null });
      if (!updated) throw new Error(enroll ? 'No unenrolled account matches this email.' : 'No enrolled account matches this email.');
    } else {
      await db('staff_accounts').insert({ email, ...passwordFields, role: action, mfa_secret });
    }
    if (!provision && !batchProvision) {
      const qr = await QRCode.toString(authenticatorUri(email, seed), { type: 'terminal', small: true });
      console.log(`Authenticator setup for ${email}\nAccount type: time-based\nSetup key: ${seed}`);
      console.log(qr);
    }
  } catch (err) {
    if (err.code === '23505') throw new Error('A staff account already exists for that email.');
    if (!err.code) throw err;
    throw new Error(`Could not configure the staff account (${err.code}). Verify the database connection and run the migrations.`);
  } finally {
    // Close the pool on success and failure so this one-shot script can exit.
    await db.destroy();
  }
}

addStaff().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
