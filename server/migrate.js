const { createDatabase } = require('../index');

async function migrate() {
  const db = createDatabase();
  try {
    if (process.env.SUPABASE_DB_URL?.trim()) {
      await db.transaction(async trx => {
        await trx.raw('CREATE SCHEMA IF NOT EXISTS srca');
        await trx.raw('REVOKE ALL ON SCHEMA srca FROM PUBLIC, anon, authenticated');
      });
    }
    const [, applied] = await db.migrate.latest();
    console.log(applied.length ? `Applied ${applied.length} database migrations.` : 'Database migrations are up to date.');
  } finally {
    await db.destroy();
  }
}

migrate().catch(error => {
  console.error('Database migration failed:', error.code || error.name, error.message);
  process.exitCode = 1;
});
