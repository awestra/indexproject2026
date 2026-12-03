// Migration purpose: Seed example business and project profiles for an initial site setup.
const marker = 'srca-business-project-samples-v1';

const samples = [
  {
    kind: 'business', slug: 'sample-guadalcanal-cocoa-cooperative', title: 'Guadalcanal Cocoa Cooperative', sort_order: 2,
    latitude: -9.445, longitude: 159.972,
    body: {
      summary: 'A community cooperative collecting and preparing locally grown cocoa for sale.',
      description: 'A smallholder cocoa cooperative exploring shared fermentation, drying, and market access.',
      peopleEmployed: 8, startDate: '2023', sustainabilityPercent: 40,
      results: ['Tracks cocoa volume, member participation, and operating costs.'],
      photo: '/images/team-workshop.webp', photoAlt: 'Community members taking part in a team workshop.',
    },
  },
  {
    kind: 'business', slug: 'sample-honiara-sewing-enterprise', title: 'Honiara Sewing Enterprise', sort_order: 3,
    latitude: -9.434, longitude: 159.956,
    body: {
      summary: 'A small sewing workshop producing reusable household items and school uniforms.',
      description: 'A locally run sewing enterprise building steady orders and paid skills training.',
      peopleEmployed: 5, startDate: '2024', sustainabilityPercent: 30,
      results: ['Tracks completed orders, paid work days, and monthly operating costs.'],
      photo: '/images/community-gathering.webp', photoAlt: 'Community members gathered around a table.',
    },
  },
  {
    kind: 'business', slug: 'sample-malaita-market-garden', title: 'Malaita Market Garden', sort_order: 4,
    latitude: -8.766, longitude: 160.697,
    body: {
      summary: 'A family and community garden supplying fresh produce to a nearby market.',
      description: 'A small market garden testing reliable local sales and shared growing practices.',
      peopleEmployed: 4, startDate: '2022', sustainabilityPercent: 50,
      results: ['Tracks harvest volume, market sales, and seasonal availability.'],
      photo: '/images/village-children.webp', photoAlt: 'A village path among tropical plants.',
    },
  },
  {
    kind: 'business', slug: 'sample-western-province-carpentry', title: 'Western Province Carpentry Workshop', sort_order: 5,
    latitude: -8.103, longitude: 156.842,
    body: {
      summary: 'A local carpentry workshop making household repairs and basic furniture.',
      description: 'A small workshop combining paid jobs with practical carpentry apprenticeships.',
      peopleEmployed: 6, startDate: '2021', sustainabilityPercent: 45,
      results: ['Tracks completed jobs, apprentice hours, and material costs.'],
      photo: '/images/community-build.webp', photoAlt: 'Community members working together on a building project.',
    },
  },
  {
    kind: 'project', slug: 'sample-gizo-rainwater-harvesting', title: 'Gizo Rainwater Harvesting', sort_order: 2,
    latitude: -8.103, longitude: 156.842,
    body: {
      summary: 'Household rainwater storage improvements for communities in and around Gizo.',
      description: 'Explores roof catchments, storage tanks, and maintenance plans to improve household water access.',
      startDate: '2025', photo: '/images/water-tank-construction.webp', photoAlt: 'A water tank beside a building under construction.',
    },
  },
  {
    kind: 'project', slug: 'sample-honiara-sanitation-upgrades', title: 'Honiara Household Sanitation Upgrades', sort_order: 3,
    latitude: -9.431, longitude: 159.958,
    body: {
      summary: 'Small sanitation improvements planned with households in Honiara.',
      description: 'Coordinates household WASH assessments, locally suitable upgrades, and follow-up maintenance support.',
      startDate: '2025', photo: '/images/community-build.webp', photoAlt: 'Community members working together on a local construction project.',
    },
  },
  {
    kind: 'project', slug: 'sample-malaita-school-garden', title: 'Malaita School Garden', sort_order: 4,
    latitude: -8.766, longitude: 160.697,
    body: {
      summary: 'A school garden connecting practical growing activities with local food.',
      description: 'Supports a school garden, shared tools, and lessons in growing locally available produce.',
      startDate: '2024', photo: '/images/village-children.webp', photoAlt: 'A village setting surrounded by tropical plants.',
    },
  },
  {
    kind: 'project', slug: 'sample-guadalcanal-home-repairs', title: 'Guadalcanal Home Repairs', sort_order: 5,
    latitude: -9.445, longitude: 159.972,
    body: {
      summary: 'Priority repairs to improve safety and weather protection for households.',
      description: 'Coordinates household repair assessments, local work crews, and follow-up checks with residents.',
      startDate: '2023', photo: '/images/community-build.webp', photoAlt: 'Community members working together on a building project.',
    },
  },
];

exports.up = async knex => {
  const table = () => knex.withSchema('srca').table('site_content');
  for (const item of samples) {
    await table().insert({ ...item, published: true, body: { ...item.body, _sampleSeed: { marker } } })
      .onConflict(['kind', 'slug']).ignore();
  }
};

exports.down = async knex => {
  await knex.withSchema('srca').table('site_content')
    .whereRaw("body->'_sampleSeed'->>'marker' = ?", [marker]).del();
};
