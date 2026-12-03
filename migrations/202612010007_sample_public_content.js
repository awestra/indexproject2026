// Migration purpose: Seed baseline public-site content only when matching records are absent.
const seedMarker = 'srca-layout-samples-v1';

const aboutContent = {
  history: 'SRCA works alongside communities in the Solomon Islands, bringing local priorities together with practical support in education, clean water, safe homes, food, and livelihoods.',
  legalStatus: 'SRCA legal status and registration details are maintained in its governance records and can be requested from the association leadership.',
};

const accountabilityContent = {
  fundingSummary: '65% programs, 20% local operations, 10% monitoring and learning, and 5% fundraising.',
};

const pillarContent = {
  education: {
    goals: ['Help children remain enrolled and participate in school.', 'Work with families and local leaders to identify barriers to attendance.'],
    projects: ['School supplies and fee support pilot.'],
    results: ['Track enrolment, attendance, and support delivered.'],
    stories: [{ title: 'A path back to class', summary: 'A family works with local partners to help a child return to class.' }],
    photo: '/images/village-children.webp',
    photoAlt: 'Children gathered at a community education activity.',
  },
  'clean-water-safe-homes-food': {
    goals: ['Improve access to safe household water and sanitation.', 'Prioritize repairs with families and community leaders.'],
    projects: ['Household water and sanitation improvement pilot.'],
    results: ['Track completed facilities, maintenance, and households served.'],
    stories: [{ title: 'Safer water at home', summary: 'Community members improve water access through practical household upgrades.' }],
    photo: '/images/water-tank-construction.webp',
    photoAlt: 'Water storage being installed for a household.',
  },
  'jobs-livelihoods': {
    goals: ['Create paid work linked to community priorities.', 'Build practical skills and pathways toward sustainable livelihoods.'],
    projects: ['Local work crew and enterprise readiness pilot.'],
    results: ['Track paid work, employee retention, and business progress.'],
    stories: [{ title: 'Skills through local work', summary: 'Local work gives community members the chance to build practical skills.' }],
    photo: '/images/community-build.webp',
    photoAlt: 'Community members working together on a local building project.',
  },
};

const contentRows = [
  { kind: 'leadership', slug: 'board-leadership', title: 'Board leadership profile', sort_order: 1, body: { role: 'Board Chair', summary: 'Provides oversight and supports the organization strategic direction.', photo: '/images/profile-avatar.svg', photoAlt: 'Profile avatar illustration.' } },
  { kind: 'partner', slug: 'community-partner', title: 'Community partner', sort_order: 1, body: { summary: 'A community organization collaborating on locally identified priorities.' } },
  { kind: 'contact', slug: 'public-relations', title: 'Public relations contact', sort_order: 1, body: { name: 'SRCA Public Relations', role: 'Public Relations', summary: 'Contact the SRCA team with questions about programs and partnerships.', photo: '/images/profile-avatar.svg', photoAlt: 'Profile avatar illustration.' } },
  { kind: 'business', slug: 'community-enterprise', title: 'Community enterprise', sort_order: 1, latitude: -9.43, longitude: 159.95, body: { description: 'A locally led enterprise creating paid work and building toward self-sufficiency.', summary: 'Creates local employment while developing a sustainable source of income.', peopleEmployed: 6, startDate: '2024', sustainabilityPercent: 35, results: ['Tracks employment, monthly sales, and progress toward covering operating costs.'], photo: '/images/team-workshop.webp', photoAlt: 'Community members taking part in a team workshop.' } },
  { kind: 'project', slug: 'household-water-access', title: 'Household water access project', sort_order: 1, latitude: -9.44, longitude: 159.96, body: { description: 'Improves household access to safe water through locally planned water storage and sanitation work.', summary: 'A locally planned water improvement project supporting households.', startDate: '2025', photo: '/images/water-tank-construction.webp', photoAlt: 'Water tank construction in a community.' } },
  { kind: 'report', slug: 'annual-report', title: 'Annual report', sort_order: 1, body: { url: '/accountability-documents/annual-report.html', year: '2025', summary: 'A review of programs, results, and financial allocations.' } },
  { kind: 'report', slug: 'governance-overview', title: 'Governance overview', sort_order: 2, body: { url: '/accountability-documents/governance-overview.html', year: '2025', summary: 'An overview of leadership responsibilities and governance practices.' } },
  { kind: 'university_problem', slug: 'community-water-study', title: 'Community water study', sort_order: 1, body: { summary: 'University teams can explore practical approaches to water quality monitoring and household water access in the Solomon Islands.', field: 'Water and sanitation', goals: ['Identify practical ways to monitor water quality.', 'Explore approaches that can improve household water access.'], rubric: [{ id: 'problem-fit', label: 'Fit with the problem', description: 'Does the proposal address the stated question?', maxScore: 5 }, { id: 'method', label: 'Quality of the method', description: 'Is the proposed approach clear and feasible?', maxScore: 5 }, { id: 'community-value', label: 'Community value', description: 'Does the team explain how findings could be useful?', maxScore: 5 }] } },
];

function isEmpty(value) {
  return value == null || value === '' || (Array.isArray(value) && value.length === 0);
}

function sameValue(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function fillEmptyBodyFields(trx, kind, slug, values) {
  const table = () => trx.withSchema('srca').table('site_content');
  const row = await table().where({ kind, slug }).first('id', 'body');
  if (!row) return;
  const body = { ...(row.body || {}) };
  const changes = {};
  for (const [key, value] of Object.entries(values)) {
    if (!isEmpty(body[key])) continue;
    changes[key] = { previous: Object.hasOwn(body, key) ? body[key] : null, sample: value };
    body[key] = value;
  }
  if (!Object.keys(changes).length) return;
  body._sampleSeed = { marker: seedMarker, fields: changes };
  await table().where({ id: row.id }).update({ body, updated_at: trx.fn.now() });
}

exports.up = async knex => {
  await knex.transaction(async trx => {
    await fillEmptyBodyFields(trx, 'page', 'about', aboutContent);
    await fillEmptyBodyFields(trx, 'page', 'accountability', accountabilityContent);
    for (const [slug, body] of Object.entries(pillarContent)) await fillEmptyBodyFields(trx, 'pillar', slug, body);

    const table = () => trx.withSchema('srca').table('site_content');
    for (const item of contentRows) {
      const exists = await table().where({ kind: item.kind, slug: item.slug }).first('id');
      if (exists) continue;
      await table().insert({ ...item, published: true, body: { ...item.body, _sampleSeed: { marker: seedMarker } }, updated_at: trx.fn.now() });
    }
  });
};

exports.down = async knex => {
  await knex.transaction(async trx => {
    const table = () => trx.withSchema('srca').table('site_content');
    const rows = await table().select('id', 'body').whereRaw("body->'_sampleSeed'->>'marker' = ?", [seedMarker]);
    for (const row of rows) {
      const body = { ...(row.body || {}) };
      const marker = body._sampleSeed;
      if (!marker.fields) {
        await table().where({ id: row.id }).del();
        continue;
      }
      for (const [key, change] of Object.entries(marker.fields || {})) {
        if (!sameValue(body[key], change.sample)) continue;
        if (change.previous === null) delete body[key];
        else body[key] = change.previous;
      }
      delete body.sample;
      delete body._sampleSeed;
      await table().where({ id: row.id }).update({ body, updated_at: trx.fn.now() });
    }
  });
};
