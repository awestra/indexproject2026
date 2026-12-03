exports.up = async knex => {
  await knex.raw('ALTER TABLE srca.project_milestones DROP CONSTRAINT IF EXISTS project_milestones_status_check');
  await knex.raw(`ALTER TABLE srca.project_milestones
    ADD CONSTRAINT project_milestones_status_check CHECK (status IN ('planned', 'in_progress', 'completed'))`);
};

exports.down = async knex => {
  await knex.withSchema('srca').table('project_milestones').where({ status: 'in_progress' }).update({ status: 'planned' });
  await knex.raw('ALTER TABLE srca.project_milestones DROP CONSTRAINT IF EXISTS project_milestones_status_check');
  await knex.raw(`ALTER TABLE srca.project_milestones
    ADD CONSTRAINT project_milestones_status_check CHECK (status IN ('planned', 'completed'))`);
};
