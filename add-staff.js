const { createDatabase, hashPassword } = require('./index');
const QRCode = require('qrcode');
const { roles, provisioningKey, generateSecret, authenticatorUri, encryptSecret } = require('./server/staff-mfa');

async function addStaff() {
  const email = process.argv[2]?.trim().toLowerCase();
  const action = process.argv[3];
  const enroll = action === '--enroll-existing';
  const reset = action === '--reset-mfa';
  const password = process.env.STAFF_PASSWORD;
  if (!enroll && !reset && !roles.includes(action)) {
    throw new Error('Choose admin, editor, viewer, --enroll-existing, or --reset-mfa.');
  }
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Provide a valid staff email.');
  }
  const needsPassword = !enroll && !reset;
  if ((needsPassword || password !== undefined) &&
      (!password || password.length < 12 || password.length > 256)) {
    throw new Error('Set STAFF_PASSWORD to a password of 12–256 characters.');
  }

  const key = provisioningKey();
  const seed = generateSecret();
  const qr = await QRCode.toString(authenticatorUri(email, seed), { type: 'terminal', small: true });
  const mfa_secret = encryptSecret(seed, key, email);
  const passwordFields = password ? { password_hash: await hashPassword(password) } : {};
  const db = createDatabase();
  try {
    if (enroll || reset) {
      const existing = db('staff_accounts').where({ email });
      if (enroll) existing.whereNull('mfa_secret');
      else existing.whereNotNull('mfa_secret');
      const updated = await existing.update({ ...passwordFields, mfa_secret, mfa_last_step: null });
      if (!updated) throw new Error(enroll ? 'No unenrolled account matches this email.' : 'No enrolled account matches this email.');
    } else {
      await db('staff_accounts').insert({ email, ...passwordFields, role: action, mfa_secret });
    }
    console.log(`Authenticator setup for ${email}\nAccount type: time-based\nSetup key: ${seed}`);
    console.log(qr);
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
