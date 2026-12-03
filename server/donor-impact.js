// Reviewed labels for legacy public metrics without structured source fields.
const definitions = {
  'children-in-school': {
    pillar: 'Education', period: '2026-11', value: '977', label: 'children kept in school',
    definition: 'Reported count of children kept in school through school fee support during the November 2026 reporting period.',
  },
  'wash-stations': {
    pillar: 'Clean water, safe homes & food', period: '2026-11', value: '105', label: 'WASH stations built',
    definition: 'Reported count of household water, sanitation, and hygiene stations built. The source also reports that these stations serve 450+ people.',
  },
  'local-employees': {
    pillar: 'Jobs & livelihoods', period: '2026-11', value: '110', label: 'local employees',
    definition: 'Reported number of local employees. The source does not specify how many roles began during this reporting period.',
  },
  microloans: {
    pillar: 'Jobs & livelihoods', period: '2026-11', value: '600+', label: 'microloans provided',
    definition: 'Reported number of microloans provided. The source does not specify whether this is cumulative or limited to this reporting period.',
  },
};

function normalizeOutcome(row) {
  // Prefer structured fields, then reviewed legacy definitions; reject rows
  // without a valid reporting month, pillar, or definition.
  const body = row.body || {};
  const known = definitions[row.slug] || {};
  const period = String(row.reportingPeriod || body.reportingPeriod || row.period || body.period || known.period || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return null;
  const pillar = String(row.pillar || body.pillar || known.pillar || '').trim();
  const definition = String(row.definition || body.definition || known.definition || '').trim();
  if (!pillar || !definition) return null;
  return {
    id: String(row.slug || row.id || `${pillar}-${period}-${row.title}`),
    pillar,
    period,
    value: String(row.value ?? body.value ?? known.value ?? ''),
    label: String(row.metric || body.metric || known.label || row.title || '').trim(),
    definition,
  };
}

function normalizeOutcomes(rows) {
  // Drop malformed rows so a single record cannot break the public view.
  return (Array.isArray(rows) ? rows : []).map(normalizeOutcome).filter(Boolean);
}

module.exports = { normalizeOutcomes };
