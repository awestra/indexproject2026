const { createDatabase, hashPassword } = require('./index');
const QRCode = require('qrcode');
const { roles, provisioningKey, generateSecret, authenticatorUri, encryptSecret } = require('./server/staff-mfa');

async function addStaff() {
  const email = process.argv[2]?.trim().toLowerCase();
  const action = process.argv[3];
  const enroll = action === '--enroll-existing';
  const reset = action === '--reset-mfa';
  const provision = action === '--provision-profile';
  const password = process.env.STAFF_PASSWORD;
  if (!enroll && !reset && !provision && !roles.includes(action)) {
    throw new Error('Choose admin, editor, viewer, --provision-profile, --enroll-existing, or --reset-mfa.');
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid staff email.');
  }
  const needsPassword = !enroll && !reset;
  if ((needsPassword || password !== undefined) &&
      (!password || password.length < 12 || password.length > 256)) {
    throw new Error('Set STAFF_PASSWORD to a password of 12–256 characters.');
  }

  const key = provision ? null : provisioningKey();
  const seed = provision ? null : generateSecret();
  const mfa_secret = provision ? null : encryptSecret(seed, key, email);
  const passwordFields = password ? { password_hash: await hashPassword(password) } : {};
  const db = createDatabase();
  try {
    if (provision) {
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
      const existing = db('staff_accounts').where({ email });
      if (enroll) existing.whereNull('mfa_secret');
      else existing.whereNotNull('mfa_secret');
      const updated = await existing.update({ ...passwordFields, mfa_secret, mfa_last_step: null });
      if (!updated) throw new Error(enroll ? 'No unenrolled account matches this email.' : 'No enrolled account matches this email.');
    } else {
      await db('staff_accounts').insert({ email, ...passwordFields, role: action, mfa_secret });
    }
    if (!provision) {
      const qr = await QRCode.toString(authenticatorUri(email, seed), { type: 'terminal', small: true });
      console.log(`Authenticator setup for ${email}\nAccount type: time-based\nSetup key: ${seed}`);
      console.log(qr);
    }
  } catch (err) {
    if (err.code === '23505') throw new Error('A staff account already exists for that email.');
    if (!err.code) throw err;
    throw new Error(`Could not configure the staff account (${err.code}). Verify the database connection and run the migrations.`);
  } finally {
    await db.destroy();
  }
}

addStaff().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
