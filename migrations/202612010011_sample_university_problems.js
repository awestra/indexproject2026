// Migration purpose: Seed university-board problem records for initial setup.
const marker = 'srca-university-problem-samples-v1';

const problems = [
  {
    slug: 'household-water-quality-monitoring',
    title: 'Household water quality monitoring',
    sort_order: 2,
    body: {
      summary: 'Explore practical ways communities can monitor household water quality and share useful results.',
      field: 'Water and sanitation',
      goals: ['Identify accessible water testing approaches.', 'Recommend a simple process for recording and communicating results.', 'Consider local training, supply, and maintenance needs.'],
      rubric: [
        { id: 'problem-fit', label: 'Fit with the problem', description: 'Does the proposal answer the monitoring question?', maxScore: 5 },
        { id: 'method', label: 'Method and feasibility', description: 'Are the methods practical, safe, and clearly explained?', maxScore: 5 },
        { id: 'community-value', label: 'Community value', description: 'Could local teams use the results and recommendations?', maxScore: 5 },
      ],
    },
  },
  {
    slug: 'school-garden-and-local-food',
    title: 'School gardens and local food',
    sort_order: 3,
    body: {
      summary: 'Study how a school garden could support practical learning and access to locally grown food.',
      field: 'Education and livelihoods',
      goals: ['Identify locally suitable crops and growing practices.', 'Explore how students and community members could maintain a garden.', 'Suggest simple ways to track participation and harvests.'],
      rubric: [
        { id: 'problem-fit', label: 'Fit with the problem', description: 'Does the proposal connect gardening with learning and local food?', maxScore: 5 },
        { id: 'method', label: 'Method and feasibility', description: 'Can the activities be carried out with locally available resources?', maxScore: 5 },
        { id: 'community-value', label: 'Community value', description: 'Does the plan support lasting local participation?', maxScore: 5 },
      ],
    },
  },
  {
    slug: 'community-enterprise-readiness',
    title: 'Community enterprise readiness',
    sort_order: 4,
    body: {
      summary: 'Develop a practical way to understand what support helps a small community enterprise become sustainable.',
      field: 'Jobs and livelihoods',
      goals: ['Identify common needs in record keeping, production, or market access.', 'Propose a simple enterprise readiness assessment.', 'Recommend useful indicators that local teams can maintain.'],
      rubric: [
        { id: 'problem-fit', label: 'Fit with the problem', description: 'Does the proposal address the needs of small local enterprises?', maxScore: 5 },
        { id: 'method', label: 'Method and feasibility', description: 'Is the assessment clear, respectful, and practical?', maxScore: 5 },
        { id: 'community-value', label: 'Community value', description: 'Could the findings guide useful support or training?', maxScore: 5 },
      ],
    },
  },
  {
    slug: 'household-repair-prioritization',
    title: 'Household repair prioritization',
    sort_order: 5,
    body: {
      summary: 'Explore a transparent and community-informed approach for prioritizing household safety repairs.',
      field: 'Safe homes and community development',
      goals: ['Identify practical household safety and weather-protection needs.', 'Propose fair criteria for prioritizing repairs.', 'Consider how residents can participate in planning and follow-up.'],
      rubric: [
        { id: 'problem-fit', label: 'Fit with the problem', description: 'Does the proposal help prioritize meaningful household repairs?', maxScore: 5 },
        { id: 'method', label: 'Method and feasibility', description: 'Are assessment steps realistic and clearly defined?', maxScore: 5 },
        { id: 'community-value', label: 'Community value', description: 'Does the approach include resident input and fair treatment?', maxScore: 5 },
      ],
    },
  },
];

exports.up = async knex => {
  const table = () => knex.withSchema('srca').table('site_content');
  for (const item of problems) {
    await table().insert({
      kind: 'university_problem', ...item, published: true,
      body: { ...item.body, _sampleSeed: { marker } },
    }).onConflict(['kind', 'slug']).ignore();
  }
};

exports.down = async knex => {
  await knex.withSchema('srca').table('site_content')
    .where({ kind: 'university_problem' })
    .whereRaw("body->'_sampleSeed'->>'marker' = ?", [marker]).del();
};
