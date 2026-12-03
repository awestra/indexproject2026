const { validDate } = require('./crm-dates');
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Register staff-only OKR pages. Reading requires admin access, and recording
// study results additionally uses the shared anti-CSRF form-token check.
function registerOkrRoutes(router, { okr, requireStaff, requireAdmin, requireFormToken, workspacePage, demo }) {
  const render = (req, res, body, status = 200) => res.status(status).send(workspacePage(req, 'okr', 'Goals & metrics', body));
  const metric = (value) => value.total ? `${(100 * value.successful / value.total).toFixed(1)}% <small>(${value.successful} of ${value.total})</small>` : 'Not enough data yet';
  router.get('/admin/okr', requireStaff, requireAdmin, async (req, res) => {
    if (!okr) return render(req, res, '<p>Metrics are unavailable in this environment.</p>');
    try {
      const data = await okr.summary();
      render(req, res, `${demo ? '<p>Demo results are temporary and do not include real inquiries.</p>' : ''}<p>Objective: Make it easy for potential donors and partners to contact SRCA and receive responses quickly.</p>
        <section class="workspace-panel"><h2>Staff response within 5 days</h2><p>Target: 90%</p><h3>${metric(data.responses)}</h3>
        <p>Public inquiries at least five calendar days old, including unanswered inquiries. A response counts when staff log the first reply in CRM within 120 hours of submission.</p><p><a href="/crm">Open CRM to log replies</a></p></section>
        <section class="workspace-panel"><h2>Find and submit the contact form in under 2 minutes</h2><p>Target: 90%</p><h3>${metric(data.usability)}</h3>
        <p>Based on recorded usability tests. Count participants who found and successfully submitted the form in under two minutes. Do not include names or contact details.</p>
        <form class="crm-form" method="post" action="/admin/okr/studies"><input type="hidden" name="token" value="${escape(req.session.formToken)}">
        <label>Test date<input type="date" name="date" required></label><label>Participants<input type="number" name="participants" min="1" max="10000" required></label><label>Successful under 2 minutes<input type="number" name="successful" min="0" max="10000" required></label><button class="dashboard-button" type="submit">Record test results</button></form>
        <h3>Recent tests</h3>${data.studies.length ? `<ul>${data.studies.map(row => `<li>${escape(String(row.tested_on).slice(0, 10))}: ${Number(row.successful)} of ${Number(row.participants)} successful</li>`).join('')}</ul>` : '<p>No test results recorded yet.</p>'}</section>`);
    } catch (error) { console.error('OKR metrics unavailable:', error.code || error.name); render(req, res, '<p role="alert">Metrics are temporarily unavailable. Check that the database migrations have been applied.</p>', 503); }
  });
  router.post('/admin/okr/studies', requireStaff, requireAdmin, requireFormToken, async (req, res) => {
    const { date, participants, successful } = req.body;
    if (!okr || !validDate(date) || !/^\d{1,5}$/.test(participants || '') || !/^\d{1,5}$/.test(successful || '') || Number(participants) < 1 || Number(participants) > 10000 || Number(successful) > Number(participants))
      return render(req, res, '<p role="alert">Enter a valid date and participant counts, with successes no greater than participants.</p><p><a href="/admin/okr">Back to metrics</a></p>', 400);
    try { await okr.recordStudy({ date, participants: Number(participants), successful: Number(successful) }, req.session.staff.email); res.redirect(303, '/admin/okr'); }
    catch (error) { console.error('OKR test recording failed:', error.code || error.name); render(req, res, '<p role="alert">Could not save test results.</p>', 503); }
  });
}
module.exports = { registerOkrRoutes };
