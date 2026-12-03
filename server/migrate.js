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
const shared = '202612010001_contact_inquiries.js';
const privateTables = [
  'staff_accounts', 'inquiry_contacts', 'contact_inquiries', 'crm_notes', 'crm_additional_contacts',
  'crm_mail', 'crm_activity', 'site_documents', 'site_photo_assets', 'knex_migrations', 'knex_migrations_lock',
  'ai_drafts', 'ai_review_events', 'ai_usage',
  'admin_record_events', 'donor_gifts', 'account_preferences', 'project_milestones',
];

function migrationSource(include, db) {
  return {
    getMigrations: async () => {
      const files = readdirSync(folder).filter(name => name.endsWith('.js'));
      if (!db) return files.filter(include).sort();
      const executed = await db.migrate.list();
      const completed = new Set(executed[0].map(migration => migration.name));
      return files.filter(name => include(name) || completed.has(name)).sort();
    },
    getMigrationName: name => name,
    getMigration: name => require(path.join(folder, name)),
  };
}

async function migrate() {
  const db = createDatabase();
  let publicDb;
  try {
    const supabase = Boolean(process.env.SUPABASE_DB_URL?.trim());
    if (supabase) {
      await db.raw('CREATE SCHEMA IF NOT EXISTS srca');
    }
    const hasProfiles = await db.schema.withSchema('srca').hasTable('users');
    const canRun = name => hasProfiles || name !== '202612010005_auto_activate_applicants.js';
    const [, applied] = await db.migrate.latest({
      migrationSource: migrationSource(name => canRun(name) && (!supabase || !upstream.has(name)), db),
    });
    if (supabase) {
      await db.transaction(async trx => {
        for (const table of privateTables) {
          await trx.raw('REVOKE ALL ON TABLE ?? FROM PUBLIC, anon, authenticated', ['srca.' + table]);
          await trx.raw('ALTER TABLE ?? ENABLE ROW LEVEL SECURITY', ['srca.' + table]);
        }
      });
      publicDb = createDatabase(true);
      const [, existingApp] = await publicDb.migrate.latest({
        migrationSource: migrationSource(name => canRun(name) && (upstream.has(name) || name === shared), publicDb),
      });
      applied.push(...existingApp);
      await publicDb.raw('ALTER TABLE public.web_sessions ENABLE ROW LEVEL SECURITY');
    }
    console.log(applied.length ? `Applied ${applied.length} database migrations.` : 'Database migrations are up to date.');
  } finally {
    await Promise.all([db.destroy(), publicDb?.destroy()]);
  }
}

migrate().catch(error => {
  console.error('Database migration failed:', error.code || error.name, error.message);
  process.exitCode = 1;
});
