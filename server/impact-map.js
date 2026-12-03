const columns = ['i.id', 'i.name', 'i.kind', 'i.summary', 'i.latitude', 'i.longitude', 'i.photo_path',
  'i.photo_alt', 'i.photo_consent_at', 'i.photo_withdrawn_at', 'c.slug', 'c.kind as content_kind'];

// Construct public detail links from the known content type and slug.
function publicPath(kind, slug) {
  return `/${kind === 'business' ? 'businesses' : 'projects'}/${slug}`;
}

async function listImpactLocations(db) {
  // Include only geocoded published profiles within the Solomon Islands bounds.
  const profiles = await db.withSchema('srca').table('site_content').select('id', 'kind', 'slug', 'title', 'body', 'latitude', 'longitude')
    .where({ published: true }).whereIn('kind', ['business', 'project'])
    .whereNotNull('latitude').whereNotNull('longitude')
    .whereBetween('latitude', [-12.5, -4]).whereBetween('longitude', [154.5, 170.5])
    .orderBy('sort_order').limit(100);
  // Field locations must be approved, unwithdrawn, and attached to published
  // content. Photo consent is checked again while building the response.
  const approved = await db('impact_locations as i').join('srca.site_content as c', 'i.content_id', 'c.id')
    .select(columns).whereNotNull('i.approved_at').where('i.approved_at', '<=', db.fn.now()).whereNull('i.withdrawn_at')
    .whereNull('i.photo_withdrawn_at').whereBetween('i.latitude', [-90, 90]).whereBetween('i.longitude', [-180, 180])
    .where({ 'c.published': true }).orderBy('i.id').limit(100);
  const profileLocations = profiles.map(row => ({
    id: `profile:${row.id}`, name: row.title, kind: row.kind === 'business' ? 'Business' : 'Project',
    summary: row.body.summary || row.body.description || row.body.detail || '',
    latitude: Number(row.latitude), longitude: Number(row.longitude), href: publicPath(row.kind, row.slug),
    photo: row.body.photo && row.body.photoAlt ? { src: row.body.photo, alt: row.body.photoAlt } : null,
  }));
  const fieldLocations = approved.map(row => ({
    id: row.id, name: row.name, kind: row.kind, summary: row.summary,
    latitude: Number(row.latitude), longitude: Number(row.longitude),
    href: publicPath(row.content_kind, row.slug),
    photo: row.photo_consent_at && Date.parse(row.photo_consent_at) <= Date.now()
      && !row.photo_withdrawn_at && row.photo_alt?.trim()
      && /^\/images\/[a-z\d_-]+\.(webp|jpe?g|png)$/i.test(row.photo_path || '')
      ? { src: row.photo_path, alt: row.photo_alt } : null,
  }));
  return [...profileLocations, ...fieldLocations];
}

// Stable local examples let the map render without live database records.
const demoLocations = [
  { id: 1, kind: 'Project', name: 'Water tank visit', summary: 'Household water access project near Honiara.', latitude: -9.43, longitude: 159.95, href: '/projects/water-tank-visit' },
  { id: 2, kind: 'Business', name: 'Community workshop', summary: 'Community workshop near Gizo.', latitude: -8.10, longitude: 156.84, href: '/businesses/community-workshop' },
];

module.exports = { listImpactLocations, demoLocations };
