const emailKey = value => String(value || '').trim().toLowerCase();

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
      const [row] = await gifts().insert({
        donor_email: emailKey(email), gift_date: date, amount, currency,
        pillar: pillar || null, project: project || null, recorded_by: emailKey(recordedBy),
      }).returning(['id']);
      return row;
    },
  };
}

module.exports = { createDonorGifts };
