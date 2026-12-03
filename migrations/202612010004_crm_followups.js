// Migration purpose: Add CRM follow-up scheduling and reply tracking.
exports.up = async knex => {
  await knex.schema.alterTable('contact_inquiries', table => {
    table.date('follow_up_on');
    table.index(['owner_email', 'follow_up_on']);
  });
  await knex.schema.createTable('crm_activity', table => {
    table.increments('id').primary();
    table.integer('inquiry_id').notNullable().references('id').inTable('contact_inquiries').onDelete('CASCADE');
    table.text('kind').notNullable();
    table.string('actor_email', 254);
    table.string('previous_owner', 254);
    table.string('new_owner', 254);
    table.text('body');
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.index(['inquiry_id', 'created_at']);
    table.index(['kind', 'created_at']);
  });
  await knex.raw("ALTER TABLE crm_activity ADD CONSTRAINT crm_activity_kind_check CHECK (kind IN ('reply', 'owner', 'relationship'))");
  await knex.raw(`INSERT INTO crm_activity (inquiry_id, kind, created_at)
    SELECT id, 'reply', responded_at FROM contact_inquiries WHERE responded_at IS NOT NULL`);
};

exports.down = async knex => {
  await knex.schema.dropTable('crm_activity');
  await knex.schema.alterTable('contact_inquiries', table => table.dropColumn('follow_up_on'));
};
