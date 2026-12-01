const columns = ['id', 'name', 'kind', 'summary', 'latitude', 'longitude', 'photo_path',
  'photo_alt', 'photo_consent_at', 'photo_withdrawn_at'];

async function listImpactLocations(db) {
  const rows = await db('impact_locations').select(columns)
    .whereNotNull('approved_at').where('approved_at', '<=', db.fn.now()).whereNull('withdrawn_at')
    .whereBetween('latitude', [-90, 90]).whereBetween('longitude', [-180, 180])
    .orderBy('id').limit(100);
  return rows.map(row => ({
    id: row.id, name: row.name, kind: row.kind, summary: row.summary,
    latitude: Number(row.latitude), longitude: Number(row.longitude),
    photo: row.photo_consent_at && Date.parse(row.photo_consent_at) <= Date.now()
      && !row.photo_withdrawn_at && row.photo_alt?.trim()
      && /^\/images\/[a-z\d_-]+\.(webp|jpe?g|png)$/i.test(row.photo_path || '')
      ? { src: row.photo_path, alt: row.photo_alt } : null,
  }));
}

const demoLocations = [
  { id: 1, kind: 'Project', name: 'Water tank visit', summary: 'Sample clean water project near Honiara.', latitude: -9.43, longitude: 159.95 },
  { id: 2, kind: 'Business', name: 'Community workshop', summary: 'Sample small business near Gizo.', latitude: -8.10, longitude: 156.84 },
];

module.exports = { listImpactLocations, demoLocations };
