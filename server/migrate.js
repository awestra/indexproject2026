const { createDatabase } = require('../index');
const { readdirSync } = require('node:fs');
const path = require('node:path');

const folder = path.join(__dirname, '..', 'migrations');
const upstream = new Set([
  '202612010002_impact_locations.js',
  '202612010003_field_reports.js',
  '202612010004_web_sessions.js',
  '202612010005_auto_activate_applicants.js',
  '202612020004_field_record_management.js',
]);

// Separate migrations between schemas while preserving Knex's applied-file
// history when a migration's group filter changes between deployments.
function migrationSource(include, db, schemaName) {
  return {
    getMigrations: async () => {
      const files = readdirSync(folder).filter(name => name.endsWith('.js'));
      if (!db) return files.filter(include).sort();

      const executed = await db.migrate.list({ schemaName });
      const completed = new Set(executed[0].map(migration => migration.name));

      return files
        .filter(name => include(name) || completed.has(name))
        .sort();
    },
    getMigrationName: name => name,
    getMigration: name => require(path.join(folder, name)),
  };
}

async function migrate() {
  const db = createDatabase();
  const publicDb = createDatabase(true);

  try {
    // Profiles live in the private schema; their activation migration is
    // deferred on installations that do not yet have that table.
    await db.raw('CREATE SCHEMA IF NOT EXISTS srca');

    const hasProfiles = await db.schema.withSchema('srca').hasTable('users');
    const canRun = name =>
      hasProfiles || name !== '202612010005_auto_activate_applicants.js';

    const [, privateApplied] = await db.migrate.latest({
      schemaName: 'srca',
      migrationSource: migrationSource(
        name => canRun(name) && !upstream.has(name),
        db,
        'srca'
      ),
    });

    const [, publicApplied] = await publicDb.migrate.latest({
      schemaName: 'public',
      migrationSource: migrationSource(
        name => canRun(name) && upstream.has(name),
        publicDb,
        'public'
      ),
    });

    const applied = [...privateApplied, ...publicApplied];
    console.log(
      applied.length
        ? `Applied ${applied.length} database migrations.`
        : 'Database migrations are up to date.'
    );
  } finally {
    await Promise.all([db.destroy(), publicDb?.destroy()]);
  }
}

migrate().catch(error => {
  console.error(
    'Database migration failed:',
    error.code || error.name,
    error.message
  );
  process.exitCode = 1;
});