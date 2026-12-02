const { randomBytes } = require('node:crypto');
const { createDatabase, hashPassword } = require('../index');
const QRCode = require('qrcode');
const { provisioningKey, generateSecret, authenticatorUri, encryptSecret } = require('./staff-mfa');
const { createStaffUser, deleteUser } = require('./supabase-auth');

async function addStaff() {
  const [firstName, lastName, rawEmail, role] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  const password = process.env.STAFF_PASSWORD;
  const roles = ['Admin', 'Editor', 'Viewer', 'Applicant'];
  if (!roles.includes(role)) throw new Error('Choose the Admin, Editor, Viewer, or Applicant role.');
  if (!firstName?.trim() || firstName.trim().length > 200 || !lastName?.trim() || lastName.trim().length > 200 ||
      !email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !password || password.length < 12 || password.length > 256) {
    throw new Error('Provide first and last names, a valid email, and set STAFF_PASSWORD to a password of 12–256 characters.');
  }

  const seed = role === 'Applicant' ? null : generateSecret();
  const enrollment = seed && {
    email, role: role.toLowerCase(),
    password_hash: await hashPassword(randomBytes(32).toString('hex')),
    mfa_secret: encryptSecret(seed, provisioningKey(), email),
  };
  const qr = seed && await QRCode.toString(authenticatorUri(email, seed), { type: 'terminal', small: true });
  const { data, error } = await createStaffUser({ email, password, firstName: firstName.trim(), lastName: lastName.trim() });
  if (error) {
    if (error.code === 'email_exists' || error.code === 'user_already_exists') throw new Error('A Supabase Auth account already exists for that email.');
    throw new Error('Could not create the Supabase Auth account. Check Supabase Auth settings and permissions.');
  }
  const authUserId = data?.user?.id;
  if (!authUserId) throw new Error('Supabase Auth did not return a user ID.');

  let db;
  let accountId;
  try {
    db = createDatabase();
    await db.transaction(async trx => {
      const { rows } = await trx.raw("SELECT set_config('srca.actor_user_id', user_id::text, true) AS actor FROM srca.users WHERE email = 'system@srca.invalid' AND user_type = 'SRCA Staff' AND account_active = false ORDER BY user_id LIMIT 1");
      if (!rows.length) throw new Error('SR&C system audit user is missing.');
      const [account] = await trx.withSchema('srca').table('users').insert({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email,
        authentication_provider_account_reference: authUserId,
        access_role: role,
        account_active: true,
        user_type: role === 'Applicant' ? 'Student' : 'SRCA Staff',
      }).returning(['user_id']);
      accountId = account.user_id;
      if (enrollment) await trx('staff_accounts').insert(enrollment);
    });
    console.log(`Account created in srca.users with the ${role} role. User ID: ${accountId}.`);
    if (seed) console.log(`Authenticator setup key: ${seed}\n${qr}`);
  } catch (err) {
    try {
      await deleteUser(authUserId);
    } catch (cleanupError) {
      console.error('Auth account cleanup failed:', cleanupError.code || cleanupError.name);
    }
    if (err.code === '23505') throw new Error('A login account already exists for that email.');
    if (err.message === 'SR&C system audit user is missing.') throw err;
    throw new Error('Could not create the account. Check the database connection, table grants, and schema setup.');
  } finally {
    if (db) await db.destroy();
  }
}

addStaff().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
