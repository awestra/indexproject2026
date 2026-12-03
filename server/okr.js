// Database-backed operational key results for the staff dashboard.
function createOkr(db) {
  return {
    async summary() {
      // Count consented inquiries only after their full five-day response window.
      const response = await db('contact_inquiries').where({ consent: true })
        .whereRaw("created_at <= now() - interval '5 days'")
        .first(db.raw(`count(*) AS total,
          count(*) FILTER (WHERE responded_at >= created_at AND responded_at <= created_at + interval '5 days') AS on_time`));
      const usability = await db('okr_usability_results').first(db.raw('coalesce(sum(participants), 0) AS total, coalesce(sum(successful), 0) AS successful'));
      const studies = await db('okr_usability_results').select('id', db.raw('tested_on::text AS tested_on'), 'participants', 'successful').orderBy('tested_on', 'desc').orderBy('id', 'desc').limit(20);
      return { responses: { total: Number(response.total), successful: Number(response.on_time) }, usability: { total: Number(usability.total), successful: Number(usability.successful) }, studies };
    },
    async recordStudy(study, actor) {
      await db('okr_usability_results').insert({ tested_on: study.date, participants: study.participants, successful: study.successful, recorded_by: actor });
    },
  };
}
// In-memory equivalent for demos; writes remain isolated from production data.
function createDemoOkr() {
  const studies = [];
  return {
    async summary() {
      return { responses: { total: 0, successful: 0 }, usability: { total: studies.reduce((sum, row) => sum + row.participants, 0), successful: studies.reduce((sum, row) => sum + row.successful, 0) }, studies: [...studies].reverse().slice(0, 20) };
    },
    async recordStudy(study) { studies.push({ tested_on: study.date, participants: study.participants, successful: study.successful }); },
  };
}
module.exports = { createOkr, createDemoOkr };
