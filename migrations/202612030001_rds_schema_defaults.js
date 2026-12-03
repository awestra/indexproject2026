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
const legacyBackupNames = {
  contact_inquiries: 'rds_legacy_contact_inquiries',
  inquiry_contacts: 'rds_legacy_inquiry_contacts',
};

// Keep the original public tables under backup names after importing their
// rows. That preserves the original records and their original ID values even
// when an ID collides with a row already in srca.
async function syncSerial(knex, table) {
  await knex.raw(
    `SELECT setval(pg_get_serial_sequence(?, 'id'),
      COALESCE((SELECT max(id) FROM ??), 1),
      EXISTS (SELECT 1 FROM ??))`,
    [`srca.${table}`, `srca.${table}`, `srca.${table}`],
  );
}

async function mergeInquiryContacts(knex) {
  const source = await knex.withSchema('public').table('inquiry_contacts').select('*').orderBy('id');
  const contactIds = new Map();
  await syncSerial(knex, 'inquiry_contacts');

  for (const contact of source) {
    const current = await knex.withSchema('srca').table('inquiry_contacts')
      .whereRaw('lower(email) = ?', [contact.email.toLowerCase()]).forUpdate().first();
    if (current) {
      contactIds.set(contact.id, current.id);
      const changes = {};
      for (const field of ['first_name', 'last_name', 'phone', 'region']) {
        if ((!current[field] || !String(current[field]).trim()) && contact[field]) changes[field] = contact[field];
      }
      if (Object.keys(changes).length) {
        await knex.withSchema('srca').table('inquiry_contacts').where({ id: current.id }).update(changes);
      }
      continue;
    }

    const idTaken = await knex.withSchema('srca').table('inquiry_contacts').where({ id: contact.id }).first('id');
    const row = { ...contact };
    if (idTaken) {
      await syncSerial(knex, 'inquiry_contacts');
      delete row.id;
    }
    const [inserted] = await knex.withSchema('srca').table('inquiry_contacts').insert(row).returning('id');
    contactIds.set(contact.id, inserted.id);
  }

  await syncSerial(knex, 'inquiry_contacts');
  return contactIds;
}

async function mergeContactInquiries(knex, contactIds) {
  const source = await knex.withSchema('public').table('contact_inquiries').select('*').orderBy('id');
  await syncSerial(knex, 'contact_inquiries');

  for (const inquiry of source) {
    const contactId = contactIds.get(inquiry.contact_id);
    if (contactId === undefined) {
      throw new Error(`Cannot map public.contact_inquiries contact ${inquiry.contact_id} into srca.`);
    }
    const idTaken = await knex.withSchema('srca').table('contact_inquiries').where({ id: inquiry.id }).first('id');
    // The pg driver parses jsonb arrays into JavaScript arrays. Stringify this
    // value so PostgreSQL receives JSON text instead of a Postgres array literal.
    const row = { ...inquiry, contact_id: contactId, interests: JSON.stringify(inquiry.interests) };
    if (idTaken) {
      await syncSerial(knex, 'contact_inquiries');
      delete row.id;
    }
    await knex.withSchema('srca').table('contact_inquiries').insert(row);
  }

  await syncSerial(knex, 'contact_inquiries');
}

async function archivePublicDuplicate(knex, table) {
  const backup = legacyBackupNames[table];
  if (await knex.schema.withSchema('public').hasTable(backup)) {
    throw new Error(`Cannot archive public.${table}; public.${backup} already exists.`);
  }
  await knex.raw('ALTER TABLE public.?? RENAME TO ??', [table, backup]);
}

async function disableRls(knex, schema, table) {
  if (await knex.schema.withSchema(schema).hasTable(table)) {
    await knex.raw('ALTER TABLE ?? DISABLE ROW LEVEL SECURITY', [`${schema}.${table}`]);
  }
}

exports.up = async (knex) => {
  await knex.raw('CREATE SCHEMA IF NOT EXISTS srca');
  let publicContactIds = new Map();

  for (const table of applicationTables) {
    const inPublic = await knex.schema.withSchema('public').hasTable(table);
    const inSrca = await knex.schema.withSchema('srca').hasTable(table);
    if (inPublic && inSrca) {
      if (table === 'inquiry_contacts') {
        publicContactIds = await mergeInquiryContacts(knex);
        await archivePublicDuplicate(knex, table);
      } else if (table === 'contact_inquiries') {
        if (!publicContactIds.size) {
          const contacts = await knex.withSchema('public').table('inquiry_contacts').select('id', 'email').orderBy('id');
          for (const contact of contacts) {
            const match = await knex.withSchema('srca').table('inquiry_contacts')
              .whereRaw('lower(email) = ?', [contact.email.toLowerCase()]).first('id');
            if (match) publicContactIds.set(contact.id, match.id);
          }
        }
        await mergeContactInquiries(knex, publicContactIds);
        await archivePublicDuplicate(knex, table);
      } else {
        throw new Error(`Both public.${table} and srca.${table} exist; manual data reconciliation is required.`);
      }
    }
    if (inPublic && !inSrca) {
      await knex.raw('ALTER TABLE public.?? SET SCHEMA srca', [table]);
      if (table === 'inquiry_contacts') {
        const contacts = await knex.withSchema('srca').table('inquiry_contacts').select('id');
        publicContactIds = new Map(contacts.map(contact => [contact.id, contact.id]));
      }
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
