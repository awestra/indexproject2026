const emailKey = value => String(value || '').trim().toLowerCase();

// Keep donor gift persistence behind a small repository interface. The route
// validates gift fields; this layer centralizes schema and email normalization.
function createDonorGifts(db) {
  const gifts = () => db.withSchema('srca').table('donor_gifts');
  return {
    async forEmail(email) {
      return gifts().whereRaw('lower(donor_email) = ?', [emailKey(email)])
        .select('gift_date', 'amount', 'currency', 'pillar', 'project')
        .orderBy('gift_date', 'desc').orderBy('id', 'desc');
    },
    async recent(limit = 100) {
      return gifts().select('id', 'donor_email', 'gift_date', 'amount', 'currency', 'pillar', 'project', 'recorded_by')
        .orderBy('gift_date', 'desc').orderBy('id', 'desc').limit(limit);
    },
    async record({ email, date, amount, currency, pillar, project, recordedBy }) {
      // Store missing classifications as NULL so reports can distinguish them
      // from user-entered blank strings.
      const [row] = await gifts().insert({
        donor_email: emailKey(email), gift_date: date, amount, currency,
        pillar: pillar || null, project: project || null, recorded_by: emailKey(recordedBy),
      }).returning(['id']);
      return row;
    },
  };
}

module.exports = { createDonorGifts };
