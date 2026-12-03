// Migration purpose: Remove outdated sample labels from existing public content.
const cleanupMarker = 'srca-presentation-cleanup-v1';

const bodyUpdates = [
  { kind: 'page', slug: 'about', patch: { history: 'SRCA works alongside communities in the Solomon Islands, bringing local priorities together with practical support in education, clean water, safe homes, food, and livelihoods.', legalStatus: 'SRCA legal status and registration details are maintained in its governance records and can be requested from the association leadership.' } },
  { kind: 'page', slug: 'accountability', patch: { fundingSummary: '65% programs, 20% local operations, 10% monitoring and learning, and 5% fundraising.' } },
  { kind: 'pillar', slug: 'education', patch: { goals: ['Help children remain enrolled and participate in school.', 'Work with families and local leaders to identify barriers to attendance.'], projects: ['School supplies and fee support pilot.'], results: ['Track enrolment, attendance, and support delivered.'], stories: [{ title: 'A path back to class', summary: 'A family works with local partners to help a child return to class.' }], photoAlt: 'Children gathered at a community education activity.' } },
  { kind: 'pillar', slug: 'clean-water-safe-homes-food', patch: { goals: ['Improve access to safe household water and sanitation.', 'Prioritize repairs with families and community leaders.'], projects: ['Household water and sanitation improvement pilot.'], results: ['Track completed facilities, maintenance, and households served.'], stories: [{ title: 'Safer water at home', summary: 'Community members improve water access through practical household upgrades.' }], photoAlt: 'Water storage being installed for a household.' } },
  { kind: 'pillar', slug: 'jobs-livelihoods', patch: { goals: ['Create paid work linked to community priorities.', 'Build practical skills and pathways toward sustainable livelihoods.'], projects: ['Local work crew and enterprise readiness pilot.'], results: ['Track paid work, employee retention, and business progress.'], stories: [{ title: 'Skills through local work', summary: 'Local work gives community members the chance to build practical skills.' }], photoAlt: 'Community members working together on a local building project.' } },
];

const rowUpdates = [
  { kind: 'leadership', oldSlug: 'sample-board-chair', slug: 'board-leadership', title: 'Board leadership profile', patch: { role: 'Board Chair', summary: 'Provides oversight and supports the organization strategic direction.', photo: '/images/profile-avatar.svg', photoAlt: 'Profile avatar illustration.' } },
  { kind: 'partner', oldSlug: 'sample-community-partner', slug: 'community-partner', title: 'Community partner', patch: { summary: 'A community organization collaborating on locally identified priorities.' } },
  { kind: 'contact', oldSlug: 'sample-pr-contact', slug: 'public-relations', title: 'Public relations contact', patch: { name: 'SRCA Public Relations', role: 'Public Relations', email: null, phone: null, summary: 'Contact the SRCA team with questions about programs and partnerships.', photo: '/images/profile-avatar.svg', photoAlt: 'Profile avatar illustration.' } },
  { kind: 'business', oldSlug: 'sample-community-enterprise', slug: 'community-enterprise', title: 'Community enterprise', patch: { description: 'A locally led enterprise creating paid work and building toward self-sufficiency.', summary: 'Creates local employment while developing a sustainable source of income.', peopleEmployed: 6, startDate: '2024', sustainabilityPercent: 35, results: ['Tracks employment, monthly sales, and progress toward covering operating costs.'], photoAlt: 'Community members taking part in a team workshop.' } },
  { kind: 'project', oldSlug: 'sample-water-access-project', slug: 'household-water-access', title: 'Household water access project', patch: { description: 'Improves household access to safe water through locally planned water storage and sanitation work.', summary: 'A locally planned water improvement project supporting households.', startDate: '2025', photoAlt: 'Water tank construction in a community.' } },
  { kind: 'report', oldSlug: 'sample-annual-report', slug: 'annual-report', title: 'Annual report', patch: { url: '/accountability-documents/annual-report.html', year: '2025', summary: 'A review of programs, results, and financial allocations.' } },
  { kind: 'report', oldSlug: 'sample-governance-overview', slug: 'governance-overview', title: 'Governance overview', patch: { url: '/accountability-documents/governance-overview.html', year: '2025', summary: 'An overview of leadership responsibilities and governance practices.' } },
  { kind: 'university_problem', oldSlug: 'sample-community-water-study', slug: 'community-water-study', title: 'Community water study', patch: { summary: 'University teams can explore practical approaches to water quality monitoring and household water access in the Solomon Islands.', field: 'Water and sanitation', goals: ['Identify practical ways to monitor water quality.', 'Explore approaches that can improve household water access.'], rubric: [{ id: 'problem-fit', label: 'Fit with the problem', description: 'Does the proposal address the stated question?', maxScore: 5 }, { id: 'method', label: 'Quality of the method', description: 'Is the proposed approach clear and feasible?', maxScore: 5 }, { id: 'community-value', label: 'Community value', description: 'Does the team explain how findings could be useful?', maxScore: 5 }] } },
];

async function findSeedRow(table, kind, slugs) {
  for (const slug of slugs) {
    const row = await table().where({ kind, slug }).first();
    if (row && row.body?._sampleSeed?.marker === 'srca-layout-samples-v1') return row;
  }
  return null;
}

exports.up = async knex => {
  await knex.transaction(async trx => {
    const table = () => trx.withSchema('srca').table('site_content');
    for (const item of [...bodyUpdates, ...rowUpdates]) {
      const row = await findSeedRow(table, item.kind, item.oldSlug ? [item.oldSlug, item.slug] : [item.slug]);
      if (!row) continue;
      const body = { ...(row.body || {}) };
      if (!body._presentationCleanup) body._presentationCleanup = { marker: cleanupMarker, previous: { title: row.title, slug: row.slug, body: row.body || {} } };
      Object.assign(body, item.patch);
      delete body.sample;
      if (Array.isArray(body.stories)) body.stories = body.stories.map(story => {
        const cleanStory = { ...story };
        delete cleanStory.sample;
        return cleanStory;
      });
      await table().where({ id: row.id }).update({ title: item.title || row.title, slug: item.slug || row.slug, body, updated_at: trx.fn.now() });
    }
  });
};

exports.down = async knex => {
  await knex.transaction(async trx => {
    const table = () => trx.withSchema('srca').table('site_content');
    const rows = await table().select('id', 'body').whereRaw("body->'_presentationCleanup'->>'marker' = ?", [cleanupMarker]);
    for (const row of rows) {
      const previous = row.body?._presentationCleanup?.previous;
      if (!previous) continue;
      await table().where({ id: row.id }).update({ title: previous.title, slug: previous.slug, body: previous.body, updated_at: trx.fn.now() });
    }
  });
};
