// Migration purpose: Create dated project milestone records with planned/completed status.
exports.up = async knex => {
  await knex.schema.withSchema('srca').createTable('project_milestones', table => {
    table.bigIncrements('id').primary();
    table.bigInteger('project_id').notNullable().references('id').inTable('srca.site_content').onDelete('CASCADE');
    table.string('title', 200).notNullable();
    table.date('milestone_date').notNullable();
    table.string('status', 16).notNullable();
    table.text('description').notNullable().defaultTo('');
    table.integer('sort_order').notNullable().defaultTo(0);
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.check("status IN ('planned', 'completed')", [], 'project_milestones_status_check');
    table.index(['project_id', 'milestone_date', 'sort_order'], 'project_milestones_timeline_idx');
  });
};

exports.down = async knex => {
  await knex.schema.withSchema('srca').dropTableIfExists('project_milestones');
};
