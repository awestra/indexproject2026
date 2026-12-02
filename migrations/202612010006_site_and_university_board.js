exports.up = async knex => {
  // Some installations created these objects before Knex migration history was
  // initialized. Treat a complete, matching schema as already installed so
  // later seed migrations can run without attempting duplicate CREATE TABLEs.
  const boardTables = ['site_content', 'board_applications', 'application_reviews', 'application_milestones', 'milestone_reports'];
  const existingTables = await Promise.all(boardTables.map(name => knex.schema.withSchema('srca').hasTable(name)));
  const hasImpactContentId = await knex.schema.withSchema('public').hasColumn('impact_locations', 'content_id');
  if (existingTables.every(Boolean) && hasImpactContentId) return;
  if (existingTables.some(Boolean) || hasImpactContentId) {
    throw new Error('University board schema is partially present; inspect srca board tables and public.impact_locations.content_id before migrating.');
  }

  await knex.raw('CREATE SCHEMA IF NOT EXISTS srca');
  await knex.schema.withSchema('srca').createTable('site_content', table => {
    table.bigIncrements('id').primary();
    table.string('kind', 40).notNullable();
    table.string('slug', 160).notNullable();
    table.string('title', 240).notNullable();
    table.jsonb('body').notNullable().defaultTo('{}');
    table.boolean('published').notNullable().defaultTo(false);
    table.integer('sort_order').notNullable().defaultTo(0);
    table.decimal('latitude', 10, 7);
    table.decimal('longitude', 10, 7);
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.unique(['kind', 'slug']);
    table.index(['kind', 'published', 'sort_order']);
  });

  await knex.withSchema('srca').table('site_content').insert([
    {
      kind: 'page', slug: 'global', title: 'Home page copy', published: true, sort_order: 0,
      body: {
        homeHeadline: 'Uplifting families by bridging need and opportunity.',
        mission: 'Uplift families in the Solomon Islands by bridging the gap between need and opportunity, with dignity, faith and self-reliance.',
        homeSlides: [
          { photo: '/images/team-workshop.webp', alt: 'SRCA team and community members gathered together in a workshop', caption: 'Working together with the local SRCA team' },
          { photo: '/images/village-children.webp', alt: 'Children standing on a village path among homes and tropical plants', caption: 'Families and communities in the Solomon Islands' },
          { photo: '/images/water-tank-construction.webp', alt: 'Large blue water tank beside a timber building under construction', caption: 'A water tank and community construction project' },
          { photo: '/images/community-build.webp', alt: 'Community members working together to build a concrete structure', caption: 'Local crews at work on community projects' },
          { photo: '/images/community-gathering.webp', alt: 'Community members sharing a meal around a long table', caption: 'Community connections and care' },
        ],
      },
    },
    { kind: 'page', slug: 'about', title: 'About page copy', published: true, sort_order: 0, body: { headline: 'Rooted in care. Focused on possibility.', history: '', legalStatus: '' } },
    { kind: 'page', slug: 'accountability', title: 'Accountability page copy', published: true, sort_order: 0, body: { headline: 'Trust is built through openness.', intro: 'SRCA is a local team based in Honiara. Program results shown on this site are from SR&C program data for November 2026. SRCA has been funded mainly by Orchard Charities to date and plans to expand its donor base and generate revenue. Contact SRCA with questions about programs, funding, or reporting.', fundingSummary: '' } },
    { kind: 'pillar', slug: 'education', title: 'Education', published: true, sort_order: 1, body: { detail: 'School fees from Nursery through Form 7, authorized Church P-13 education funds, and uniforms, books, supplies, and mentoring for families who need support.', goals: [], projects: [], stories: [], results: [] } },
    { kind: 'pillar', slug: 'clean-water-safe-homes-food', title: 'Clean water, safe homes & food', published: true, sort_order: 2, body: { detail: 'Building household water, sanitation and hygiene (WASH) stations; repairing homes for widows, older people and single parents; and providing food support where families have no income or family support.', goals: [], projects: [], stories: [], results: [] } },
    { kind: 'pillar', slug: 'jobs-livelihoods', title: 'Jobs & livelihoods', published: true, sort_order: 3, body: { detail: 'Local SRCA crews create paid work while delivering projects. SRCA is exploring a job-first model to help people gain work experience before starting businesses.', goals: [], projects: [], stories: [], results: [] } },
    { kind: 'result', slug: 'children-in-school', title: '977', published: true, sort_order: 1, body: { detail: 'children kept in school through school fee support' } },
    { kind: 'result', slug: 'wash-stations', title: '105 WASH stations', published: true, sort_order: 2, body: { detail: 'built at members’ homes, serving 450+ people with water and sanitation' } },
    { kind: 'result', slug: 'local-employees', title: '110 local employees', published: true, sort_order: 3, body: { detail: 'all members of the Church; 65 widows and single mothers also receive food support' } },
    { kind: 'result', slug: 'microloans', title: '600+ microloans', published: true, sort_order: 4, body: { detail: 'provided to help people start small businesses; SRCA is applying lessons learned to a job-first model' } },
  ]).onConflict(['kind', 'slug']).ignore();

  await knex.schema.alterTable('impact_locations', table => {
    table.bigInteger('content_id').nullable().references('id').inTable('srca.site_content').onDelete('SET NULL');
    table.index(['content_id']);
  });

  await knex.schema.withSchema('srca').createTable('board_applications', table => {
    table.bigIncrements('id').primary();
    table.bigInteger('problem_id').notNullable().references('id').inTable('srca.site_content');
    table.text('applicant_user_id').notNullable();
    table.string('team_name', 200).notNullable();
    table.string('institution', 240).notNullable();
    table.string('project_title', 240).notNullable();
    table.text('summary').notNullable();
    table.jsonb('team_members').notNullable().defaultTo('[]');
    table.string('status', 40).notNullable().defaultTo('submitted');
    table.text('staff_notes');
    table.timestamp('submitted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.index(['problem_id', 'status']);
    table.index(['applicant_user_id', 'submitted_at']);
  });

  await knex.schema.withSchema('srca').createTable('application_reviews', table => {
    table.bigIncrements('id').primary();
    table.bigInteger('application_id').notNullable().references('id').inTable('srca.board_applications').onDelete('CASCADE');
    table.text('reviewer_user_id').notNullable();
    table.jsonb('scores').notNullable().defaultTo('{}');
    table.text('comments').notNullable().defaultTo('');
    table.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.unique(['application_id', 'reviewer_user_id']);
  });

  await knex.schema.withSchema('srca').createTable('application_milestones', table => {
    table.bigIncrements('id').primary();
    table.bigInteger('application_id').notNullable().references('id').inTable('srca.board_applications').onDelete('CASCADE');
    table.integer('sequence').notNullable();
    table.string('title', 240).notNullable();
    table.text('description').notNullable().defaultTo('');
    table.decimal('funding_amount', 12, 2).notNullable().defaultTo(0);
    table.string('currency', 3).notNullable().defaultTo('SBD');
    table.date('due_date');
    table.string('status', 40).notNullable().defaultTo('pending');
    table.timestamp('released_at', { useTz: true });
    table.text('release_reference');
    table.text('reviewer_user_id');
    table.text('reviewer_notes');
    table.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.unique(['application_id', 'sequence']);
  });

  await knex.schema.withSchema('srca').createTable('milestone_reports', table => {
    table.bigIncrements('id').primary();
    table.bigInteger('milestone_id').notNullable().references('id').inTable('srca.application_milestones').onDelete('CASCADE');
    table.text('submitted_by_user_id').notNullable();
    table.text('report').notNullable();
    table.text('attachment_url');
    table.string('status', 40).notNullable().defaultTo('submitted');
    table.text('reviewer_user_id');
    table.text('reviewer_notes');
    table.timestamp('submitted_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    table.timestamp('reviewed_at', { useTz: true });
    table.index(['milestone_id', 'submitted_at']);
  });
};

exports.down = async knex => {
  await knex.schema.alterTable('impact_locations', table => {
    table.dropIndex(['content_id']);
    table.dropColumn('content_id');
  });
  await knex.schema.withSchema('srca').dropTableIfExists('milestone_reports');
  await knex.schema.withSchema('srca').dropTableIfExists('application_milestones');
  await knex.schema.withSchema('srca').dropTableIfExists('application_reviews');
  await knex.schema.withSchema('srca').dropTableIfExists('board_applications');
  await knex.schema.withSchema('srca').dropTableIfExists('site_content');
};
