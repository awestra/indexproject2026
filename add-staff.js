const { createDatabase, hashPassword } = require('./index');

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

  const db = createDatabase();
  try {
    await db.transaction(async trx => {
      const { rows } = await trx.raw("SELECT set_config('srca.actor_user_id', user_id::text, true) AS actor FROM srca.users WHERE email = 'system@srca.invalid' AND user_type = 'SRCA Staff' AND account_active = false ORDER BY user_id LIMIT 1");
      if (!rows.length) throw new Error('SRCA system audit user is missing.');
      await trx.withSchema('srca').table('users').insert({
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email,
        password_hash: await hashPassword(password),
        access_role: role,
        account_active: true,
        user_type: role === 'Applicant' ? 'Student' : 'SRCA Staff',
      });
    });
    console.log(`Account created in srca.users with the ${role} role.`);
  } catch (err) {
    if (err.code === '23505') throw new Error('A login account already exists for that email.');
    if (err.message === 'SRCA system audit user is missing.') throw err;
    throw new Error('Could not create the account. Check the database connection, table grants, and schema setup.');
  } finally {
    await db.destroy();
  }
}

addStaff().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
