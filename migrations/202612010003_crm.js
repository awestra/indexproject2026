// Migration purpose: Create CRM contacts, inquiries, relationships, notes, and activity history.
exports.up = async knex => {
  await knex.schema.alterTable('contact_inquiries', table => {
    table.text('status').notNullable().defaultTo('New').index();
    table.string('owner_email', 254).references('email').inTable('staff_accounts').onDelete('SET NULL').index();
    table.timestamp('responded_at', { useTz: true });
  });
  await knex.raw(`ALTER TABLE contact_inquiries ADD CONSTRAINT contact_inquiries_status_check
    CHECK (status IN ('New', 'Contacted', 'In conversation', 'Partner/Donor', 'Closed'))`);
  await knex.schema.createTable('crm_notes', table => {
    table.increments('id').primary();
    table.integer('inquiry_id').notNullable().references('id').inTable('contact_inquiries').onDelete('CASCADE').index();
    table.string('author_email', 254).references('email').inTable('staff_accounts').onDelete('SET NULL');
    table.text('body').notNullable();
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('crm_additional_contacts', table => {
    table.increments('id').primary();
    table.integer('inquiry_id').notNullable().references('id').inTable('contact_inquiries').onDelete('CASCADE').index();
    table.string('name', 200).notNullable();
    table.string('email', 254).notNullable();
    table.string('phone', 40);
    table.unique(['inquiry_id', 'email']);
  });
  await knex.schema.createTable('crm_mail', table => {
    table.increments('id').primary();
    table.integer('inquiry_id').notNullable().references('id').inTable('contact_inquiries').onDelete('CASCADE').index();
    table.string('kind', 20).notNullable();
    table.string('recipient', 254).notNullable();
    table.integer('attempts').notNullable().defaultTo(0);
    table.timestamp('next_attempt_at', { useTz: true }).notNullable().defaultTo(knex.fn.now()).index();
  });
};

exports.down = async knex => {
  await knex.schema.dropTable('crm_mail');
  await knex.schema.dropTable('crm_additional_contacts');
  await knex.schema.dropTable('crm_notes');
  await knex.schema.alterTable('contact_inquiries', table => {
    table.dropForeign('owner_email');
    table.dropColumns('status', 'owner_email', 'responded_at');
  });
};
