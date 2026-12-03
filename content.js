/* Public fallback content; approved updates can be published through the admin site. */
const SRCA_CONTENT = {
  name: 'Solomon Rise & Care Association',
  shortName: 'SR&C',
  location: 'Solomon Islands',
  intro: 'Uplifting families in the Solomon Islands by bridging the gap between need and opportunity, with dignity, faith, and self-reliance.',
  mission: 'Uplift families in the Solomon Islands by bridging the gap between need and opportunity, with dignity, faith and self-reliance.',
  audience: 'SR&C primarily serves members of The Church of Jesus Christ of Latter-day Saints in the Solomon Islands, and others in the community when Church leaders direct.',
  approach: 'Local Church leaders, Relief Society sisters, and ministering visits help identify families most in need. A local team based in Honiara carries out the work.',
  reportingPeriod: 'November 2026',
  history: '',
  legalStatus: '',
  leadership: [],
  partners: [],
  homeSlides: [
    { photo: '/images/team-workshop.webp', position: 'center 45%', alt: 'SR&C team and community members gathered together in a workshop', caption: 'Working together with the local SR&C team' },
    { photo: '/images/village-children.webp', alt: 'Children standing on a village path among homes and tropical plants', caption: 'Families and communities in the Solomon Islands' },
    { photo: '/images/water-tank-construction.webp', alt: 'Large blue water tank beside a timber building under construction', caption: 'A water tank and community construction project' },
    { photo: '/images/community-build.webp', alt: 'Community members working together to build a concrete structure', caption: 'Local crews at work on community projects' },
    { photo: '/images/community-gathering.webp', position: 'center 66%', alt: 'Community members sharing a meal around a long table', caption: 'Community connections and care' }
  ],
  work: [
    { slug: 'education', title: 'Education', detail: 'School fees from Nursery through Form 7, authorized Church P-13 education funds, and uniforms, books, supplies, and mentoring for families who need support.', goals: [], projects: [], stories: [], results: [] },
    { slug: 'clean-water-safe-homes-food', title: 'Clean water, safe homes & food', detail: 'Building household water, sanitation and hygiene (WASH) stations; repairing homes for widows, older people and single parents; and providing food support where families have no income or family support.', goals: [], projects: [], stories: [], results: [] },
    { slug: 'jobs-livelihoods', title: 'Jobs & livelihoods', detail: 'Local SR&C crews create paid work while delivering projects. SR&C is exploring a job-first model to help people gain work experience before starting businesses.', goals: [], projects: [], stories: [], results: [] }
  ],
  audiences: [],
  impact: [
    { title: '977', detail: 'children kept in school through school fee support' },
    { title: '105 WASH stations', detail: 'built at members’ homes, serving 450+ people with water and sanitation' },
    { title: '110 local employees', detail: 'all members of the Church; 65 widows and single mothers also receive food support' },
    { title: '600+ microloans', detail: 'provided to help people start small businesses; SR&C is applying lessons learned to a job-first model' }
  ],
  donationNote: 'SR&C has been funded mainly by Orchard Charities to date and plans to broaden its donor base over time. Contact SR&C to discuss support and current giving channels.',
  accountability: 'SR&C is a local team based in Honiara. Program results shown on this site are from SR&C program data for November 2026. SR&C has been funded mainly by Orchard Charities to date and plans to expand its donor base and generate revenue. Contact SR&C with questions about programs, funding, or reporting.',
  businesses: [],
  projects: [],
  reports: [],
  stories: [],
  contacts: [],
  contactEmail: ''
};

if (typeof window !== 'undefined') {
  window.SRCA_CONTENT = SRCA_CONTENT;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = SRCA_CONTENT;
}
