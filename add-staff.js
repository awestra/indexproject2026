const { createDatabase, hashPassword } = require('./index');

async function addStaff() {
  const email = process.argv[2]?.trim().toLowerCase();
  const role = process.argv[3];
  const password = process.env.STAFF_PASSWORD;
  if (!['admin', 'member'].includes(role)) throw new Error('Choose the admin or member role.');
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !password || password.length < 12 || password.length > 256) {
    throw new Error('Provide a staff email and set STAFF_PASSWORD to a password of 12–256 characters.');
  }

  const passwordHash = await hashPassword(password);
  const db = createDatabase();
  try {
    await db.transaction(async trx => {
      await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
      await trx.raw(`
        CREATE TABLE IF NOT EXISTS staff_accounts (
          email varchar(254) PRIMARY KEY,
          password_hash text NOT NULL
        )
      `);
      await trx.raw(`
        ALTER TABLE staff_accounts ADD COLUMN IF NOT EXISTS role text
          NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'member'))
      `);
    });
    await db('staff_accounts').insert({ email, password_hash: passwordHash, role });
    console.log(`Account created with the ${role} role.`);
  } catch (err) {
    if (err.code === '23505') throw new Error('A staff account already exists for that email.');
    throw new Error('Could not create the staff account. Check the database connection and permissions.');
  } finally {
    await db.destroy();
  }
}

addStaff().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
