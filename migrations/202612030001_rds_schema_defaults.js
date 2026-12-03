const applicationTables = [
  'staff_accounts',
  'inquiry_contacts',
  'contact_inquiries',
  'crm_notes',
  'crm_additional_contacts',
  'crm_mail',
  'crm_activity',
  'site_documents',
  'site_photo_assets',
  'ai_drafts',
  'ai_review_events',
  'ai_usage',
  'admin_record_events',
  'donor_gifts',
];

const legacyPublicTables = ['impact_locations', 'field_reports', 'web_sessions'];

async function disableRls(knex, schema, table) {
  if (await knex.schema.withSchema(schema).hasTable(table)) {
    await knex.raw('ALTER TABLE ?? DISABLE ROW LEVEL SECURITY', [`${schema}.${table}`]);
  }
}

exports.up = async (knex) => {
  await knex.raw('CREATE SCHEMA IF NOT EXISTS srca');

  for (const table of applicationTables) {
    const inPublic = await knex.schema.withSchema('public').hasTable(table);
    const inSrca = await knex.schema.withSchema('srca').hasTable(table);
    if (inPublic && inSrca) {
      throw new Error(`Both public.${table} and srca.${table} exist; resolve the duplicate before changing schemas.`);
    }
    if (inPublic) {
      await knex.raw('ALTER TABLE public.?? SET SCHEMA srca', [table]);
    }
    await disableRls(knex, 'srca', table);
  }

  for (const table of legacyPublicTables) {
    await disableRls(knex, 'public', table);
  }

  // Keep any existing identity-reference values untouched, but make the
  // legacy provider column optional so new RDS-managed accounts can be created.
  if (await knex.schema.withSchema('srca').hasColumn('users', 'authentication_provider_account_reference')) {
    await knex.raw('ALTER TABLE srca.users ALTER COLUMN authentication_provider_account_reference DROP NOT NULL');
  }
};

exports.down = async () => {
  throw new Error('RDS schema relocation and authentication setup require a deliberate manual rollback.');
};
