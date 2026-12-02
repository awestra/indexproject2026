const { AiError } = require('./ai-assistance');
const { types, values, interests } = require('./ai-policy');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const sourceUrl = source => `/admin/ai/sources/${source.kind}/${encodeURIComponent(source.sourceId)}`;
const field = (name, label, value, max = 1600) => `<label>${label}<textarea name="${name}" rows="5" maxlength="${max}" required>${escape(value)}</textarea></label>`;
const select = (name, label, options, value) => `<label>${label}<select name="${name}">${options.map(option =>
  `<option value="${escape(option)}"${option === value ? ' selected' : ''}>${escape(option || 'Unassigned')}</option>`).join('')}</select></label>`;
const factsHtml = sources => `<ul>${sources.map(source => `<li>${escape(source.text)} <a href="${sourceUrl(source)}">Source entry${source.date ? ' · ' + escape(source.date) : ''}</a></li>`).join('')}</ul>`;

function registerAiRoutes(router, { ai, workspacePage, requireStaff, requireFormToken }) {
  router.use('/admin/ai', requireStaff, (req, res, next) => {
    if (!['admin', 'editor'].includes(req.session.staff.role)) return res.status(403).send('Staff reviewer access required.');
    req.session.formToken ??= require('node:crypto').randomBytes(32).toString('hex');
    next();
  });
  const render = (req, res, title, body, status = 200) => res.status(status).send(workspacePage(req, 'ai', title,
    `<p><a href="/admin/ai">AI review</a> · <a href="/crm">CRM records</a></p>${body}`));
  const run = handler => async (req, res, next) => {
    try { await handler(req, res); }
    catch (error) {
      if (error instanceof AiError) return render(req, res, 'Review could not be completed',
        `<p role="alert">${escape(error.message)}</p><p><a href="/admin/ai">Return to AI review</a></p>`, error.status);
      console.error('AI workflow unavailable:', error.code || error.name);
      render(req, res, 'AI review unavailable', '<p role="alert">The review workspace is temporarily unavailable. Your inquiries are saved; you can continue working in the CRM.</p>', 503);
    }
  };
  const token = req => `<input type="hidden" name="token" value="${escape(req.session.formToken)}">`;
  const form = (req, action, body, button) => `<form class="crm-form" method="post" action="${action}">${token(req)}${body}<button class="dashboard-button" type="submit">${button}</button></form>`;

// GET /admin/ai lists internal drafts and review statistics for staff. sync() creates local rule/template drafts for inquiries that lack one; it does not call Gemini or send messages.
  router.get('/admin/ai', run(async (req, res) => {
    if (!ai) return render(req, res, 'AI review', '<p>Use the database-backed server with npm start to review inquiries and approved field records. Demo mode does not connect to Gemini.</p>');
    await ai.sync();
    const [drafts, stats] = await Promise.all([ai.list(), ai.statistics()]);
    render(req, res, 'AI review', `<p>Review, edit, and approve drafts here. Nothing is sent or published automatically.</p>
      <p>${ai.configured ? 'Gemini is configured. It receives category signals only.' : 'Gemini is not configured. Local suggestions and draft templates are available.'}</p>
      <details class="workspace-panel"><summary>Service, privacy and accuracy</summary>
        <p>Service: Google Gemini 3.1 Flash-Lite free tier. Expected API cost: $0/month when the Google project stays on the free tier. The app makes at most 100 requests per UTC day and does not upgrade billing.</p>
        <p>No names, contact details, original messages, field notes, photos, locations, source IDs, or beneficiary counts are sent to Gemini. Free-tier content may be used by Google to improve products. Missing key, quota errors, timeouts, and invalid responses use local drafts instead.</p>
        <p>This month: ${stats.requests} Gemini attempts. Reviewed inquiries: ${stats.reviewed}; triage overrides: ${stats.overridden}.</p>
        <ul>${Object.entries(stats.fieldOverrides).map(([key, count]) => `<li>${escape(key)} overrides: ${count}</li>`).join('')}</ul>
        <p>Override counts measure staff agreement, not independently verified accuracy. See docs/ai-accuracy-report.md for the reproducible sample evaluation.</p>
      </details>
      <section class="workspace-panel"><h2>Inquiries and reply drafts</h2>
        <ul class="site-items">${drafts.filter(draft => draft.kind === 'inquiry').map(draft => `<li><a href="/admin/ai/${draft.id}">Inquiry #${draft.inquiry_id}</a><span>${escape(draft.status)} · ${escape(draft.engine)}</span></li>`).join('') || '<li>No inquiries to review.</li>'}</ul>
      </section>
      <section class="workspace-panel"><h2>Donor update or newsletter</h2>
        <p>Use approved field entries and consent-approved stories for a period. Every figure keeps a source link.</p>
        ${form(req, '/admin/ai/donor', '<label>From<input name="start" type="date" required></label><label>Through<input name="end" type="date" required></label>', 'Create donor draft')}
        <ul class="site-items">${drafts.filter(draft => draft.kind === 'donor').map(draft => `<li><a href="/admin/ai/${draft.id}">Donor draft</a><span>${escape(draft.status)} · ${escape(new Date(draft.created_at).toISOString().slice(0, 10))}</span></li>`).join('')}</ul>
      </section>`);
  }));
// POST /admin/ai/donor creates a source-linked donor-update draft for a selected period. CSRF protects the form, and the service includes only approved field entries and consent-eligible stories.
  router.post('/admin/ai/donor', requireFormToken, run(async (req, res) => {
    if (!ai) throw new AiError('Use the database-backed server.', 503);
    res.redirect(303, '/admin/ai/' + await ai.createDonor(req.body.start, req.body.end, req.session.staff.email));
  }));
// GET /admin/ai/sources/:kind/:id lets a reviewer inspect provenance for one approved source. The service returns a narrow fact projection rather than private notes, photos, identities, or original inquiry text.
  router.get('/admin/ai/sources/:kind/:id', run(async (req, res) => {
    if (!ai) throw new AiError('Use the database-backed server.', 503);
    const source = await ai.source(req.params.kind, req.params.id);
    render(req, res, 'Approved source entry', `<p>${escape(source.label)}</p>${factsHtml(source.facts)}
      ${source.href ? `<p><a href="${escape(source.href)}">Open story and consent history</a></p>` : ''}
      <p>Personal notes and photos are excluded from this view and from the AI service.</p>`);
  }));
// GET /admin/ai/:id loads one draft, its current edit/version and review history. Version values are posted back later to reject stale tabs; display alone never approves or sends the draft.
  router.get('/admin/ai/:id', run(async (req, res) => {
    if (!ai) throw new AiError('Use the database-backed server.', 503);
    const draft = await ai.get(req.params.id);
    const [owners, history] = await Promise.all([ai.owners(), ai.history(draft.id)]);
    const content = draft.edited;
    const base = '/admin/ai/' + draft.id;
    const version = `<input type="hidden" name="version" value="${draft.version}">`;
    const controls = draft.kind === 'inquiry'
      ? `${select('type', 'Type', types, content.triage.type)}${select('pillar', 'Primary pillar', interests, content.triage.pillar)}
        ${select('value', 'Potential collaboration value', values, content.triage.value)}
        ${select('owner', 'Suggested owner', ['', ...owners.map(owner => owner.email)], content.triage.owner)}
        <label class="inquiry-check"><input name="spam" type="checkbox" value="yes"${content.triage.spam ? ' checked' : ''}> Flag for spam review</label>
        <p>Spam flags never delete or close inquiries. Value describes the opportunity, not the person.</p>
        ${field('reply', 'First reply draft', content.reply, 4000)}
        <label>Reason for triage overrides<textarea name="reason" rows="2" maxlength="1000"></textarea></label>`
      : `${field('opening', 'Introduction', content.opening)}${field('closing', 'Closing', content.closing)}
        <p>Put all figures in the linked source facts below. Do not add numbers to the introduction or closing.</p>`;
    render(req, res, draft.kind === 'inquiry' ? 'Review inquiry and first reply' : 'Review donor update', `
      <p><strong>${escape(draft.status)}</strong> · ${escape(draft.engine)} · Version ${draft.version}</p>
      <p role="status">${escape(draft.notice)}</p>
      ${draft.inquiry_id ? `<p><a href="/crm/records/${draft.inquiry_id}">Read original inquiry in CRM</a></p>` : `<p>Period: ${escape(content.start)} through ${escape(content.end)}</p>${factsHtml(draft.sources)}`}
      ${draft.status === 'approved' ? `<p>Approved by ${escape(draft.approved_by)}. <a class="dashboard-button" href="${base}/download">Download approved ${draft.kind === 'inquiry' ? 'reply' : 'update'}</a></p><p>Send it yourself using your usual email or newsletter tool. The website does not send it.</p>` : ''}
      <form class="crm-form" method="post" action="${base}/review">${token(req)}${version}${controls}
        <label class="inquiry-check"><input type="checkbox" name="reviewed" value="yes"> I reviewed the original inquiry or source records and approve this exact wording for sharing.</label>
        <div class="workspace-actions"><button class="dashboard-button dashboard-button-secondary" name="action" value="save" type="submit">Save draft</button>
          <button class="dashboard-button" name="action" value="approve" type="submit">Approve${draft.kind === 'inquiry' ? ' triage and reply' : ' update'}</button></div>
      </form>
      ${draft.status !== 'approved' ? `<details><summary>Generate a fresh suggestion</summary><p>This replaces unsaved draft edits.</p>
        ${form(req, base + '/generate', version + '<label class="inquiry-check"><input type="checkbox" name="gemini" value="yes"> Use Gemini with category signals only</label>', 'Generate suggestion')}</details>` : ''}
      <details><summary>Review history</summary><ul>${history.map(event => `<li>${escape(event.action)} · ${escape(event.actor)} · ${escape(new Date(event.created_at).toISOString())}${event.overrides.length ? ' · Overrides: ' + escape(event.overrides.join(', ')) : ''}${event.reason ? '<p>' + escape(event.reason) + '</p>' : ''}</li>`).join('') || '<li>No staff reviews yet.</li>'}</ul></details>`);
  }));
// POST /admin/ai/:id/generate replaces the suggestion using local rules and, only when selected, category-only model input. The service checks the draft version and falls back if the external model is unavailable.
  router.post('/admin/ai/:id/generate', requireFormToken, run(async (req, res) => {
    if (!ai) throw new AiError('Use the database-backed server.', 503);
    await ai.refresh(req.params.id, req.body.version, req.session.staff.email, req.body.gemini === 'yes');
    res.redirect(303, '/admin/ai/' + req.params.id);
  }));
// POST /admin/ai/:id/review saves edits or records an explicit human approval. The service rechecks source freshness and version, then stores an audit event before export is allowed.
  router.post('/admin/ai/:id/review', requireFormToken, run(async (req, res) => {
    if (!ai) throw new AiError('Use the database-backed server.', 503);
    if (!['save', 'approve'].includes(req.body.action)) throw new AiError('Choose save or approve.');
    await ai.review(req.params.id, req.body.version, req.body, req.session.staff.email, req.body.action === 'approve');
    res.redirect(303, '/admin/ai/' + req.params.id);
  }));
// GET /admin/ai/:id/download exports only a reviewed, approved draft whose source hash is still current. It returns an attachment for a person to send through their usual channel; the app never sends it automatically.
  router.get('/admin/ai/:id/download', run(async (req, res) => {
    if (!ai) throw new AiError('Use the database-backed server.', 503);
    const draft = await ai.export(req.params.id, req.session.staff.email);
    const content = draft.edited;
    if (draft.kind === 'inquiry') return res.attachment('approved-reply.txt').type('text/plain').send(content.reply);
    const origin = `${req.protocol}://${req.get('host')}`;
    const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>SRCA donor update</title>
      <h1>SRCA donor update</h1><p>Period: ${escape(content.start)} through ${escape(content.end)}</p>
      <p>${escape(content.opening)}</p><ul>${draft.sources.map(source => `<li>${escape(source.text)} <a href="${escape(origin + sourceUrl(source))}">Source entry</a></li>`).join('')}</ul>
      <p>${escape(content.closing)}</p></html>`;
    res.attachment('approved-donor-update.html').type('text/html').send(html);
  }));
}

module.exports = { registerAiRoutes, sourceUrl };
