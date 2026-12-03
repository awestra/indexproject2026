// Client-side staff workspace for editing published-site drafts and reviewing
// student applications. API calls stay same-origin and attach the session form token.
(() => {
  const host = document.getElementById('admin-app');
  if (!host || !(/^(?:\/admin\/(?:site-content|applications)|\/site-management)\/?$/.test(location.pathname))) return;
  const applicationsPage = /\/applications\/?$/.test(location.pathname);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const labels = { page: 'Page copy', pillar: 'Pillar', result: 'Result', story: 'Success story', business: 'Business', project: 'Project', leadership: 'Leadership', partner: 'Partner', report: 'Report / document', contact: 'PR contact', university_problem: 'University problem' };
  const kinds = Object.keys(labels);
  let auth;
  let contents = [];
  let applications = [];
  let selectedApplication = null;
  let photos = [];

  // Centralize same-origin requests and attach the anti-CSRF token to every
  // state-changing method; callers handle only successful response payloads.
  async function request(url, options = {}) {
    const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
    if (options.method && options.method !== 'GET') headers['x-form-token'] = auth?.formToken || '';
    const response = await fetch(url, { credentials: 'same-origin', ...options, headers });
    const body = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new Error(body?.message || Object.values(body?.errors || {}).join(' ') || `Request failed (${response.status})`);
    return body;
  }
  const say = (message, error = false) => {
    const box = document.getElementById('admin-status');
    if (box) { box.textContent = message; box.classList.toggle('error', error); }
  };
  const shell = () => {
    const contentPanel = `<section class="admin-panel"><h2>Public site content</h2><p>Edit pages, profiles, and open problems shown to visitors. Drafts are staff-only; published entries appear on the public site.</p><div class="admin-toolbar"><label>Filter by type<select id="content-filter"><option value="">All types</option>${kinds.map(kind => `<option value="${kind}">${labels[kind]}</option>`).join('')}</select></label><button class="button" id="new-content">Add content</button></div><div id="content-list"></div><form id="content-form" hidden><h3 id="content-form-title">New content</h3><input type="hidden" name="id"><div class="form-grid"><label>Content type<select name="kind" required>${kinds.map(kind => `<option value="${kind}">${labels[kind]}</option>`).join('')}</select></label><label>URL name<input name="slug" required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxlength="160"></label><label class="span-all">Title<input name="title" required maxlength="240"></label><label class="span-all">Details (JSON)<textarea name="body" rows="10" required spellcheck="false">{}</textarea><small>Business profiles can include peopleEmployed, startDate, and sustainabilityPercent. Project profiles use startDate and description; add photo when needed.</small></label><label class="span-all">Project milestones (JSON)<textarea name="milestones" rows="8" spellcheck="false">[]</textarea><small>For project profiles, enter dated milestones with title, date (YYYY-MM-DD), status (planned or completed), and optional description.</small></label><label>Latitude<input type="number" name="latitude" min="-90" max="90" step="any"></label><label>Longitude<input type="number" name="longitude" min="-180" max="180" step="any"></label><label>Sort order<input type="number" name="sort_order" value="0"></label><label class="check-label"><input type="checkbox" name="published"> Publish this content</label></div><div class="admin-actions"><button class="button" type="submit">Save content</button><button class="button button-outline" type="button" id="cancel-content">Cancel</button><button class="button button-danger" type="button" id="delete-content" hidden>Delete</button></div></form></section>`;
    const applicationsPanel = `<section class="admin-panel"><h2>Student applications</h2><label>Filter by application status<select id="application-filter"><option value="">All applications</option>${['submitted','under_review','approved','declined','active','completed'].map(status => `<option value="${status}">${status.replaceAll('_',' ')}</option>`).join('')}</select></label><div id="application-list"></div><div id="application-detail"></div></section>`;
    host.innerHTML = `<div class="admin-portal"><div class="admin-heading"><div><p class="eyebrow">SR&C operations</p><h1>${applicationsPage ? 'Student applications' : 'Public site content'}</h1></div>${applicationsPage ? '' : `<div class="admin-actions"><a class="button button-outline" href="/admin/applications">Review applications</a><a class="button button-outline" href="/">View public site</a>${auth.admin ? '<a class="button button-outline" href="/admin/field-reports">Review field reports</a>' : ''}</div>`}</div><p id="admin-status" class="inquiry-status" role="status" aria-live="polite"></p><div>${applicationsPage ? applicationsPanel : contentPanel}</div></div>`;
    if (!applicationsPage) {
      host.classList.add('site-content-app');
      host.querySelector('.admin-heading').remove();
      host.querySelector('.admin-panel > h2').remove();
      host.querySelector('.admin-panel > p').remove();
      host.querySelector('#content-form .form-grid').insertAdjacentHTML('beforeend', '<div class="span-all" id="content-photo-field"><div id="content-current-photo"></div><label>Website photo<select name="selectedPhoto"><option value="">Keep current photo</option><option value="__remove__">Remove photo</option></select></label><small>Choose a published replacement, or <a href="/site-management/new/photo">add a photo</a>. Save this content to apply your choice.</small></div>');
    }
  };

  // Load content and photo choices together so the editor uses a consistent
  // snapshot and can preserve or replace a profile image explicitly.
  async function loadContent() {
    [contents, photos] = await Promise.all([request('/api/admin/content'), request('/api/admin/site-photos')]);
    const select = document.querySelector('#content-form [name="selectedPhoto"]');
    select.innerHTML = '<option value="">Keep current photo</option><option value="__remove__">Remove photo</option>' + photos.map(photo => `<option value="${esc(photo.url)}">${esc(photo.title || photo.alt || 'Photo')}</option>`).join('');
    renderContentList();
  }
  // Keep list filtering local after the authorized content collection is loaded.
  function renderContentList() {
    const filter = document.getElementById('content-filter').value;
    const list = contents.filter(item => !filter || item.kind === filter);
    document.getElementById('content-list').innerHTML = list.length ? `<div class="admin-record-list">${list.map(item => `<article class="admin-record"><div><span class="status-pill">${labels[item.kind] || item.kind}</span><h3>${esc(item.title)}</h3><small>/${esc(item.kind === 'business' ? 'businesses' : item.kind === 'project' ? 'projects' : item.kind === 'university_problem' ? 'board' : item.kind === 'pillar' ? 'our-work' : item.kind)}/${esc(item.slug)} · ${item.published ? 'Published' : 'Draft'}</small></div><button class="button button-outline" type="button" data-edit-content="${esc(item.id)}">Edit</button></article>`).join('')}</div>` : '<p>No content entries yet. Use Add content to create the first one.</p>';
  }
  // Populate one editor form for either a new draft or a selected record.
  function editContent(item) {
    const form = document.getElementById('content-form');
    form.hidden = false;
    form.elements.id.value = item?.id || '';
    form.elements.kind.value = item?.kind || 'page';
    form.elements.slug.value = item?.slug || '';
    form.elements.title.value = item?.title || '';
    form.elements.body.value = JSON.stringify(item?.body || {}, null, 2);
    form.elements.selectedPhoto.value = '';
    document.getElementById('content-photo-field').hidden = !['pillar', 'story', 'business', 'project'].includes(form.elements.kind.value);
    const currentPhoto = document.getElementById('content-current-photo');
    currentPhoto.replaceChildren();
    const photoUrl = item?.body?.photo;
    if (typeof photoUrl === 'string' && /^(https:\/\/|\/(?!\/))/i.test(photoUrl)) {
      const image = document.createElement('img');
      image.className = 'site-preview-photo'; image.src = photoUrl; image.alt = item.body.photoAlt || '';
      currentPhoto.append(image);
      const match = photoUrl.match(/^\/site-media\/([a-z0-9-]+)$/i);
      if (match) {
        const link = document.createElement('a'); link.href = `/site-management/items/${encodeURIComponent(match[1])}`;
        link.textContent = 'Edit or replace this photo'; currentPhoto.append(link);
      }
    }
    form.elements.milestones.value = JSON.stringify(item?.milestones || [], null, 2);
    form.elements.latitude.value = item?.latitude ?? '';
    form.elements.longitude.value = item?.longitude ?? '';
    form.elements.sort_order.value = item?.sort_order ?? 0;
    form.elements.published.checked = Boolean(item?.published);
    document.getElementById('content-form-title').textContent = item ? `Edit ${item.title}` : 'New content';
    document.getElementById('delete-content').hidden = !item;
    form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  async function saveContent(event) {
    event.preventDefault();
    const form = event.currentTarget;
    let body;
    try { body = JSON.parse(form.elements.body.value); }
    catch { say('Details must be valid JSON.', true); return; }
    if (!body || Array.isArray(body) || typeof body !== 'object') { say('Details must be a JSON object.', true); return; }
    if (['pillar', 'story', 'business', 'project'].includes(form.elements.kind.value)) {
      const selection = form.elements.selectedPhoto.value;
      if (selection === '__remove__') { delete body.photo; delete body.photoAlt; }
      else if (selection) {
        const photo = photos.find(item => item.url === selection);
        if (!photo) { say('Choose a published photo.', true); return; }
        body.photo = photo.url; body.photoAlt = photo.alt || '';
      }
    }
    let milestones;
    try { milestones = JSON.parse(form.elements.milestones.value || '[]'); }
    catch { say('Project milestones must be valid JSON.', true); return; }
    if (!Array.isArray(milestones)) { say('Project milestones must be a JSON array.', true); return; }
    const record = {
      kind: form.elements.kind.value, slug: form.elements.slug.value, title: form.elements.title.value,
      body, latitude: form.elements.latitude.value, longitude: form.elements.longitude.value,
      sort_order: form.elements.sort_order.value, published: form.elements.published.checked, milestones,
    };
    try {
      const id = form.elements.id.value;
      await request(id ? `/api/admin/content/${encodeURIComponent(id)}` : '/api/admin/content', { method: id ? 'PUT' : 'POST', body: JSON.stringify(record) });
      form.hidden = true; await loadContent(); say('Content saved.');
    } catch (err) { say(err.message, true); }
  }

  async function loadApplications() {
    applications = await request('/api/admin/applications');
    renderApplications();
  }
  function renderApplications() {
    const filter = document.getElementById('application-filter').value;
    const list = applications.filter(item => !filter || item.status === filter);
    document.getElementById('application-list').innerHTML = list.length ? `<div class="admin-record-list">${list.map(app => `<article class="admin-record"><div><span class="status-pill">${esc(app.status.replaceAll('_',' '))}</span><h3>${esc(app.project_title)}</h3><p>${esc(app.problem_title)} · ${esc(app.team_name)}</p><small>${esc(app.institution)} · ${new Date(app.submitted_at).toLocaleDateString()}${app.applicant_email ? ` · ${esc(app.applicant_email)}` : ''}</small></div><button class="button button-outline" type="button" data-open-application="${esc(app.id)}">Review</button></article>`).join('')}</div>` : '<p>No applications found.</p>';
  }
  async function openApplication(id) {
    try {
      selectedApplication = await request(`/api/admin/applications/${encodeURIComponent(id)}`);
      renderApplicationDetail();
    } catch (err) { say(err.message, true); }
  }
  function renderApplicationDetail() {
    const app = selectedApplication;
    const root = document.getElementById('application-detail');
    const rubric = Array.isArray(app.problem_body?.rubric) ? app.problem_body.rubric : [];
    const latestReview = app.reviews?.find(review => review.reviewer_user_id === auth.userId);
    root.innerHTML = `<article class="application-detail card"><h3>${esc(app.project_title)}</h3>${auth.role === 'admin' ? `<p><a href="/admin/records/applications/${encodeURIComponent(app.id)}">Edit or archive application</a></p>` : ''}<p><strong>Problem:</strong> ${esc(app.problem_title)} · <strong>Team:</strong> ${esc(app.team_name)} · ${esc(app.institution)}</p><p><strong>Applicant:</strong> ${esc(app.applicant_name || 'Contact unavailable')}${app.applicant_email ? ` · <a href="mailto:${esc(app.applicant_email)}">${esc(app.applicant_email)}</a>` : ''}</p><p>${esc(app.summary)}</p><h4>Team members</h4><ul>${(Array.isArray(app.team_members) ? app.team_members : []).map(member => `<li>${esc(member.name)}${member.role ? ` — ${esc(member.role)}` : ''}</li>`).join('')}</ul>
      <div class="form-grid"><label>Application status<select id="application-status">${['submitted','under_review','approved','declined','active','completed'].map(status => `<option value="${status}" ${status === app.status ? 'selected' : ''} ${auth.role !== 'admin' && ['approved','declined','active','completed'].includes(status) ? 'disabled' : ''}>${status.replaceAll('_',' ')}</option>`).join('')}</select></label><label class="span-all">Staff notes<textarea id="staff-notes" rows="3" ${auth.role === 'admin' ? '' : 'disabled'}>${esc(app.staff_notes || '')}</textarea></label></div>${auth.role === 'admin' ? '<button class="button" id="save-application-status">Save status</button>' : '<p>Editors can score applications and review progress reports. Administrators decide outcomes and manage funding.</p>'}
      <h4>Rubric review</h4>${auth.role === 'admin' && app.reviews?.length ? `<p>${app.reviews.map(review => `<a href="/admin/records/reviews/${encodeURIComponent(review.id)}">Manage review #${esc(review.id)}</a>`).join(' ? ')}</p>` : ''}${rubric.length ? `<form id="review-form">${rubric.map(item => `<label>${esc(item.label || item.name || item.id)} (0–${esc(item.maxScore || 5)})<input type="number" name="${esc(item.id)}" min="0" max="${esc(item.maxScore || 5)}" step="1" value="${esc(latestReview?.scores?.[item.id] ?? '')}" required></label>${item.description ? `<small>${esc(item.description)}</small>` : ''}`).join('')}<label>Reviewer comments<textarea name="comments" maxlength="12000">${esc(latestReview?.comments || '')}</textarea></label><button class="button" type="submit">Save rubric review</button></form>` : '<p>Add a rubric array to this problem before scoring applications.</p>'}
      <h4>Milestones and funding</h4><div class="milestone-admin-list">${(app.milestones || []).map(milestone => `<article class="milestone-card"><strong>${esc(milestone.sequence)}. ${esc(milestone.title)}</strong>${auth.role === 'admin' ? `<p><a href="/admin/records/milestones/${encodeURIComponent(milestone.id)}">Edit or archive</a></p>` : ''}<span>${esc(milestone.status.replaceAll('_',' '))} · ${esc(milestone.currency)} ${esc(milestone.funding_amount)}</span><p>${esc(milestone.description)}</p><p>Due ${esc(milestone.due_date || 'date not set')}${milestone.released_at ? ` · Released ${new Date(milestone.released_at).toLocaleDateString()}` : ''}</p>${auth.role === 'admin' && milestone.status === 'approved' ? `<form class="release-form" data-id="${esc(milestone.id)}"><label>Release reference<input name="reference" maxlength="500" placeholder="Internal reference (optional)"></label><button class="button" type="submit">Record funding release</button></form>` : ''}</article>`).join('') || '<p>No milestones have been scheduled.</p>'}</div>${auth.role === 'admin' ? '<form id="milestone-form" class="milestone-form"><h5>Add milestone</h5><div class="form-grid"><label>Sequence<input type="number" name="sequence" min="1" required></label><label>Title<input name="title" maxlength="240" required></label><label>Description<input name="description"></label><label>Funding amount<input type="number" name="fundingAmount" min="0" step="0.01" required></label><label>Currency code<input name="currency" value="SBD" pattern="[A-Za-z]{3}" maxlength="3" required></label><label>Due date<input type="date" name="dueDate"></label></div><button class="button" type="submit">Add milestone</button></form>' : ''}
      <h4>Progress reports</h4>${(app.reports || []).map(report => `<article class="report-review">${auth.role === 'admin' ? `<p><a href="/admin/records/reports/${encodeURIComponent(report.id)}">Edit or archive</a></p>` : ''}<p><strong>${esc(report.milestone_title)}</strong> · ${esc(report.status)}</p><p>${esc(report.report)}</p>${report.attachment_url ? `<p><a href="${esc(report.attachment_url)}" target="_blank" rel="noopener">Open attachment</a></p>` : ''}<form class="report-review-form" data-id="${esc(report.id)}"><label>Review notes<textarea name="notes">${esc(report.reviewer_notes || '')}</textarea></label><label>Decision<select name="status"><option value="approved">Approve</option><option value="needs_changes">Request changes</option></select></label><button class="button" type="submit">Save report review</button></form></article>`).join('') || '<p>No progress reports submitted.</p>'}</article>`;
    root.querySelector('#save-application-status')?.addEventListener('click', async () => {
      try { await request(`/api/admin/applications/${app.id}/status`, { method: 'PUT', body: JSON.stringify({ status: root.querySelector('#application-status').value, staffNotes: root.querySelector('#staff-notes').value }) }); await loadApplications(); await openApplication(app.id); say('Application updated.'); }
      catch (err) { say(err.message, true); }
    });
    root.querySelector('#review-form')?.addEventListener('submit', async event => {
      event.preventDefault(); const data = new FormData(event.currentTarget); const scores = Object.fromEntries([...data.entries()].filter(([key]) => key !== 'comments'));
      try { await request(`/api/admin/applications/${app.id}/reviews`, { method: 'POST', body: JSON.stringify({ scores, comments: data.get('comments') }) }); await openApplication(app.id); say('Rubric review saved.'); }
      catch (err) { say(err.message, true); }
    });
    root.querySelector('#milestone-form')?.addEventListener('submit', async event => {
      event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
      try { await request(`/api/admin/applications/${app.id}/milestones`, { method: 'POST', body: JSON.stringify(data) }); await openApplication(app.id); say('Milestone added.'); }
      catch (err) { say(err.message, true); }
    });
    root.querySelectorAll('.release-form').forEach(form => form.addEventListener('submit', async event => {
      event.preventDefault(); const reference = new FormData(form).get('reference');
      try { await request(`/api/admin/milestones/${form.dataset.id}/release`, { method: 'POST', body: JSON.stringify({ reference }) }); await openApplication(app.id); say('Funding release recorded.'); }
      catch (err) { say(err.message, true); }
    }));
    root.querySelectorAll('.report-review-form').forEach(form => form.addEventListener('submit', async event => {
      event.preventDefault(); const data = Object.fromEntries(new FormData(form));
      try { await request(`/api/admin/reports/${form.dataset.id}`, { method: 'PUT', body: JSON.stringify(data) }); await openApplication(app.id); say('Progress report review saved.'); }
      catch (err) { say(err.message, true); }
    }));
  }

  async function start() {
    try { auth = await (await fetch('/session')).json(); }
    catch { auth = { signedIn: false }; }
    if (!auth.signedIn || !auth.sections?.length) { host.innerHTML = '<p>Sign in with an authorized staff account to open the admin dashboard.</p>'; return; }
    shell();
    try { if (applicationsPage) await loadApplications(); else await loadContent(); }
    catch (err) { say(err.message, true); }
    host.addEventListener('click', async event => {
      if (event.target.closest('#new-content')) editContent(null);
      const edit = event.target.closest('[data-edit-content]');
      if (edit) editContent(contents.find(item => String(item.id) === edit.dataset.editContent));
      const open = event.target.closest('[data-open-application]');
      if (open) openApplication(open.dataset.openApplication);
      if (event.target.closest('#cancel-content')) document.getElementById('content-form').hidden = true;
      if (event.target.closest('#delete-content')) {
        const id = document.querySelector('#content-form [name="id"]').value;
        try { await request(`/api/admin/content/${encodeURIComponent(id)}`, { method: 'DELETE' }); document.getElementById('content-form').hidden = true; await loadContent(); say('Content deleted.'); }
        catch (err) { say(err.message, true); }
      }
    });
    host.addEventListener('change', event => {
      if (event.target.id === 'content-filter') renderContentList();
      if (event.target.id === 'application-filter') renderApplications();
      if (event.target.name === 'kind') document.getElementById('content-photo-field').hidden = !['pillar', 'story', 'business', 'project'].includes(event.target.value);
    });
    host.addEventListener('submit', event => { if (event.target.id === 'content-form') saveContent(event); });
  }
  start();
})();
