// Migration purpose: Create normalized inquiry contacts and consented inquiry submissions.
exports.up = async knex => {
  await knex.schema.createTable('inquiry_contacts', t => {
    t.increments('id').primary();
    t.string('email', 254).notNullable().unique();
    t.string('first_name', 100).notNullable();
    t.string('last_name', 100).notNullable();
    t.string('phone', 40);
    t.string('region', 100).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await knex.schema.createTable('contact_inquiries', t => {
    t.increments('id').primary();
    t.integer('contact_id').unsigned().notNullable().references('id').inTable('inquiry_contacts').index();
    t.string('support_type', 50).notNullable();
    t.jsonb('interests').notNullable();
    t.text('message').notNullable();
    t.string('donor_interest', 300);
    t.string('university', 200);
    t.string('university_role', 200);
    t.string('source_page', 50).notNullable();
    t.boolean('consent').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
};
exports.down = async knex => {
  await knex.schema.dropTable('contact_inquiries');
  await knex.schema.dropTable('inquiry_contacts');
};
