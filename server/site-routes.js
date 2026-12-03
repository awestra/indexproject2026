const { RecordError } = require('./admin-records');
const path = require('node:path');
const multer = require('multer');
const { imageVariant } = require('./image-variants');
const { businessDate } = require('./crm-dates');
const { pages, legacyPhotos } = require('./site-defaults');
const { SiteError, kinds, addable, needsConsent, maxPhotoBytes, versionOf, eligible, hasDraft } = require('./site-management');

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const stamp = value => new Intl.DateTimeFormat('en', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Pacific/Guadalcanal',
}).format(new Date(value));
const label = (item, v = versionOf(item.state, item.state.draft)) => item.kind === 'page' ? pages[item.id].title : v.data.title;
// Multer is the Express multipart parser; urlencoded and JSON parsers cannot read file parts. Memory storage lets Sharp inspect bytes before persistence, so the configured file, field, and part caps limit RAM per request.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxPhotoBytes, files: 1, fields: 35, fieldSize: 64 * 1024, fieldNameSize: 100, parts: 36 },
}).single('photo');

function mediaHeaders(res) {
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
}

// Centralize photo lookup and encoding so public images and staff previews use the same cache, MIME, and legacy-file rules. Database assets are fetched by opaque ID only after the calling route has decided that this version may be viewed.
async function sendPhoto(res, management, assetId, lowData = false) {
  mediaHeaders(res);
  if (!assetId) return res.sendStatus(404);
  const legacy = legacyPhotos.get(assetId);
  if (legacy) {
    try {
      const bytes = await require('node:fs/promises').readFile(path.join(__dirname, '..', 'images', legacy));
      return res.type('image/webp').send(await imageVariant(bytes, lowData));
    } catch { return res.sendFile(path.join(__dirname, '..', 'images', legacy), { cacheControl: false, lastModified: false }); }
  }
  const asset = await management.photoAsset(assetId);
  if (!asset) return res.sendStatus(404);
  try {
    const bytes = lowData && asset.low_data_bytes ? asset.low_data_bytes : await imageVariant(asset.bytes, lowData);
    res.type('image/webp').send(bytes);
  } catch { res.type(asset.mime_type).send(asset.bytes); }
}

function registerPublicMedia(app, management) {
// GET /site-media/:id is public only when the content service says the photo is in a current published projection. An asset ID by itself is not publication permission; withdrawal removes this route's lookup result.
  app.get('/site-media/:id', async (req, res) => {
    const asset = await management?.publicPhoto(req.params.id);
    await sendPhoto(res, management, asset, req.query.low === '1');
  });
}

function registerSiteRoutes(router, { management, records, workspacePage, requireStaff, requireAdmin, requireFormToken, hasPortal }) {
  function requirePublisher(req, res, next) {
    if (!['admin', 'editor'].includes(req.session.staff.role)) return res.status(403).send('Editor or administrator access required.');
    next();
  }
// Convert expected Multer limit/parser failures into SiteError so they render as a useful form error. Unexpected failures still go to Express's central error handler.
  function parseUpload(req, res, next) {
    upload(req, res, error => {
      if (!error) return next();
      if (!(error instanceof multer.MulterError)) return next(error);
      next(new SiteError(error.code === 'LIMIT_FILE_SIZE' ? 'Photos must be 5 MB or smaller.' : 'Invalid upload.', 400));
    });
  }
  function render(res, title, body, status = 200) {
    const req = res.req;
    const consent = req.originalUrl.startsWith('/site-management/consent');
    const drafts = !consent && req.query.view === 'drafts' && req.session.staff.role !== 'viewer';
    const atIndex = req.path === (consent ? '/site-management/consent' : '/site-management');
    const toolbar = !atIndex ? `<p class="workspace-back"><a href="${consent ? '/site-management/consent' : '/site-management'}">${consent ? 'Back to consent records' : 'Back to content'}</a></p>` :
      req.session.staff.role !== 'viewer' ? `<div class="site-management-filter"><nav class="workspace-tabs" aria-label="Site management content filter">
        <a href="/site-management"${!consent && !drafts ? ' aria-current="page"' : ''}>All content</a>
        <a href="/site-management?view=drafts"${drafts ? ' aria-current="page"' : ''}>Drafts</a>
        <a href="/site-management/consent"${consent ? ' aria-current="page"' : ''}>Consent</a>
        ${req.session.staff.role === 'admin' && records ? '<a href="/site-management/archived">Archived</a>' : ''}
      </nav></div>` : '';
    res.status(status).send(workspacePage(req, 'site-management', title, `
      ${toolbar}${body}`));
  }
  const hidden = (name, value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
  const button = title => `<button class="dashboard-button" type="submit">${title}</button>`;
  const post = (req, url, label, fields, enctype = '') => `<form class="crm-form" method="post" action="${url}" ${enctype}>
    ${hidden('token', req.session.formToken)}${fields}${button(label)}</form>`;
  const input = (name, label, value, attrs = '') =>
    `<label>${label}<input name="${name}" value="${escape(value)}" ${attrs}></label>`;
  const textarea = (name, label, value, max) =>
    `<label>${label}<textarea name="${name}" rows="4" maxlength="${max}" required>${escape(value)}</textarea></label>`;
  const option = (value, label, picked) =>
    `<option value="${escape(value)}"${picked === value ? ' selected' : ''}>${escape(label)}</option>`;
  const check = (name, label, checked = false) =>
    `<label class="inquiry-check"><input type="checkbox" name="${name}" value="yes"${checked ? ' checked' : ''}> ${label}</label>`;
  const href = id => '/site-management/items/' + id;
  function stateLabel(item) {
    const { state } = item;
    if (state.withdrawn) return 'Withdrawn';
    if (!item.public_data) return 'Draft';
    return state.draft === state.published ? 'Published' : 'Published · draft changes';
  }

// Require a staff session for the whole content workspace, then admit only recognized roles. Editors/admins may write; viewers pass the shared gate but are restricted to published data in the read routes.
  router.use('/site-management', requireStaff, (req, res, next) => {
    if (!['admin', 'editor', 'viewer'].includes(req.session.staff.role)) {
      return res.status(403).send('Staff dashboard access required.');
    }
    next();
  });
// GET /site-management is a read-only library view. The role-aware filter keeps private drafts and unconsented items out of viewer results while editors can select the draft queue.
  router.get('/site-management', async (req, res) => {
    const canEdit = req.session.staff.role !== 'viewer';
    const draftsOnly = canEdit && req.query.view === 'drafts';
    const rows = (await management.list()).filter(item => draftsOnly ? hasDraft(item) :
      canEdit || !needsConsent(item.kind) || item.public_data);
    const groups = Object.keys(kinds).map(kind => {
        const title = kinds[kind];
        const items = rows.filter(row => row.kind === kind);
        if (draftsOnly && !items.length) return '';
        return `<details class="content-group"${draftsOnly || kind === 'page' ? ' open' : ''}><summary>
          <span>${title === 'Business profile' ? 'Business profiles' : title === 'Story' ? 'Stories' : title + 's'}</span> <span class="content-count">(${items.length})</span></summary>
          ${items.length ? `<ul class="site-items">${items.map(item =>
            `<li><a href="${href(item.id)}">${escape(label(item, !canEdit && needsConsent(item.kind)
              ? versionOf(item.state, item.state.published) : undefined))}</a><span class="workspace-status">${!canEdit && needsConsent(item.kind) ? 'Published' : stateLabel(item)}</span></li>`).join('')}</ul>` :
            '<p>No items yet.</p>'}</details>`;
    }).join('');
    render(res, draftsOnly ? 'Drafts awaiting review' : 'Site management', `
      ${canEdit && !draftsOnly ? '<p>Manage website pages and profiles, or add and publish photos below. Published photos marked for the homepage gallery appear in its slideshow.</p>' : ''}
      ${canEdit ? `<details class="workspace-panel content-add"><summary>Add content</summary>
        <nav class="workspace-actions" aria-label="Add content">${addable.map(kind =>
        `<a class="dashboard-button dashboard-button-secondary" href="/site-management/new/${kind}">Add ${kinds[kind].toLowerCase()}</a>`).join('')}</nav></details>` : ''}
      <div class="workspace-panel content-library">${groups || '<p>No drafts awaiting review.</p>'}</div>
      ${canEdit && !draftsOnly && hasPortal ? '<details class="workspace-panel"><summary>More website content</summary><div id="admin-app"></div><script src="/admin.js" defer></script></details>' : ''}`);
  });

  function editor(req, item, kind, photos) {
    const value = item ? versionOf(item.state, item.state.draft).data : { children: 'unknown' };
    let fields = item ? hidden('version', item.state.draft) : '';
    if (kind === 'page') {
      fields += pages[item.id].fields.map(field => field.max > 250 ?
        textarea(field.key, field.label, value[field.key], field.max) :
        input(field.key, field.label, value[field.key], `maxlength="${field.max}"${field.optional ? '' : ' required'}${field.type ? ' type="' + field.type + '"' : ''}`)).join('');
    } else {
      fields += input('title', kind === 'photo' ? 'Caption' : 'Title', value.title, 'maxlength="160" required') +
        input('order', 'Display order', value.order ?? 100, 'type="number" min="0" max="99999"');
      if (kind === 'photo') {
        fields += input('photo', item ? 'Replace photo (optional)' : 'Photo file', '', 'type="file" accept="image/jpeg,image/png,image/webp"' + (item ? '' : ' required')) +
          input('alt', 'Alt text', value.alt, 'maxlength="250" required') +
          `<label>Does the photo show children?<select name="children">${[
            ['unknown', 'Unconfirmed'], ['yes', 'Yes'], ['no', 'No'],
          ].map(([id, title]) => option(id, title, value.children)).join('')}</select></label>` +
          check('gallery', 'Show in the homepage gallery', value.gallery);
      } else {
        fields += textarea('body', 'Text', value.body, 12000);
        if (kind === 'story' || kind === 'business') {
          const selected = photos.find(photo => photo.id === value.photoId);
          if (selected) {
            const version = versionOf(selected.state, selected.state.draft);
            fields += `<div class="site-linked-photo"><p>Current photo</p><img class="site-preview-photo" src="${href(selected.id)}/media/${version.number}" alt="${escape(version.data.alt)}"><p><a href="${href(selected.id)}">Edit or replace this photo</a></p></div>`;
          }
          fields += `<label>Photo (optional)<select name="photoId">${option('', 'No photo', value.photoId)}
            ${photos.map(photo => option(photo.id, label(photo) + (photo.public_data ? '' : ' (private)'), value.photoId)).join('')}</select></label>`;
          fields += '<p>Choose “No photo” and save the draft to remove it from this content.</p><p><a href="/site-management/new/photo">Add a new photo</a></p>';
        }
      }
    }
    return post(req, item ? href(item.id) + '/draft' : '/site-management/new/' + kind, 'Save draft', fields, 'enctype="multipart/form-data"');
  }

// GET /site-management/new/:kind renders a blank editor only for kinds in the server-side addable allow-list. The URL cannot select arbitrary database row types.
  router.get('/site-management/new/:kind', requirePublisher, async (req, res) => {
    const { kind } = req.params;
    if (!addable.includes(kind)) throw new SiteError('Content type not found.', 404);
    const rows = await management.list();
    render(res, 'Add ' + kinds[kind].toLowerCase(), editor(req, null, kind, rows.filter(item => item.kind === 'photo')));
  });
// POST /site-management/new/:kind creates the first draft after role, multipart, and CSRF checks. The service validates fields and image bytes, stores a new version, and redirects to its review page.
  router.post('/site-management/new/:kind', requirePublisher, parseUpload, requireFormToken, async (req, res) => {
    const id = await management.save(null, req.params.kind, req.body, req.file, req.session.staff.email);
    res.redirect(303, href(id));
  });

  function preview(item, version) {
    const { data } = version;
    if (item.kind === 'photo') return `<figure><img class="site-preview-photo" src="${href(item.id)}/media/${version.number}"
        alt="${escape(data.alt)}"><figcaption>${escape(data.title)}</figcaption></figure>`;
    if (item.kind !== 'page') {
      return `<h3>${escape(data.title)}</h3><p class="site-copy">${escape(data.body)}</p>`;
    }
    return `<dl class="site-copy">${pages[item.id].fields.map(field =>
      `<dt>${field.label}</dt><dd>${escape(data[field.key])}</dd>`).join('')}</dl>`;
  }
  const archiveFields = (req, row, restoring) => {
    const action = restoring ? 'restore' : 'archive';
    return post(req, '/site-management/archive/' + encodeURIComponent(row.id) + '/' + action,
      restoring ? 'Restore item' : 'Archive item', hidden('revision', records.revision(row)) +
      textarea('reason', 'Reason', '', 1000) +
      '<label class="inquiry-check"><input type="checkbox" name="confirmed" value="yes" required> I confirm this action.</label>');
  };
  const archiveHistory = events => `<details class="workspace-panel"><summary>Archive history</summary>${events.length ? `<ul>${events.map(event => `<li>${escape(event.action)} ? ${escape(event.actor)} ? ${escape(stamp(event.created_at))}<p>${escape(event.reason)}</p></li>`).join('')}</ul>` : '<p>No archive history yet.</p>'}</details>`;
  router.get('/site-management/archived', requireAdmin, async (req, res) => {
    if (!records) return render(res, 'Archived content', '<p>Archived content is unavailable in demo mode.</p>');
    const page = /^[1-9]\d{0,4}$/.test(req.query.page || '') ? Number(req.query.page) : 1;
    const rows = await records.archivedContent(page);
    const archived = rows.slice(0, 50);
    render(res, 'Archived content', `<p>Restored content remains unpublished and may require new consent before publishing.</p><ul class="site-items">${archived.map(row => `<li><a href="/site-management/archived/${encodeURIComponent(row.id)}">${escape(label(row))}</a><span>Archived</span></li>`).join('') || '<li>No archived items on this page.</li>'}</ul><nav aria-label="Content pages">${page > 1 ? `<a href="?page=${page - 1}">Previous</a>` : ''} ${rows.length > 50 ? `<a href="?page=${page + 1}">Next</a>` : ''}</nav>`);
  });
  router.get('/site-management/archived/:id', requireAdmin, async (req, res) => {
    if (!records) throw new SiteError('Archived content is unavailable.', 503);
    const row = await records.get('content', req.params.id);
    if (!row.archived_at) return res.redirect(303, href(row.id));
    const history = await records.history('content', row.id);
    render(res, label(row), `<p>This item is archived. Restoring it leaves it unpublished and requires any necessary consent again.</p>${archiveFields(req, row, true)}${archiveHistory(history)}`);
  });
  for (const action of ['archive', 'restore']) router.post('/site-management/archive/:id/' + action, requireAdmin, requireFormToken, async (req, res) => {
    if (!records) throw new SiteError('Archive management is unavailable.', 503);
    if (req.body.confirmed !== 'yes') throw new SiteError('Confirm this action.', 400);
    const row = await records.get('content', req.params.id);
    if (Boolean(row.archived_at) !== (action === 'restore')) throw new SiteError('This item has already changed. Reload it before continuing.', 409);
    await records.archive('content', row.id, req.body, req.session.staff, action === 'restore');
    res.redirect(303, action === 'restore' ? href(row.id) : '/site-management/archived/' + encodeURIComponent(row.id));
  });
// GET /site-management/items/:id shows a published-only view to viewers for consent-sensitive content, while editors/admins receive the draft editor and version history. This is why authorization affects the selected version as well as page access.
  router.get('/site-management/items/:id', async (req, res) => {
    const item = await management.get(req.params.id);
    const { kind, state, id } = item;
    const canEdit = req.session.staff.role !== 'viewer';
    if (!canEdit && needsConsent(kind)) {
      if (!item.public_data) throw new SiteError('Item not found.', 404);
      const published = versionOf(state, state.published);
      return render(res, label(item, published), '<p>Published version ' + state.published + '</p>' + preview(item, published));
    }
    const current = versionOf(state, state.draft);
    const photos = (['story', 'business'].includes(kind) || (kind === 'page' && id === 'home')) && canEdit ?
      (await management.list()).filter(row => row.kind === 'photo') : [];
    const homePhotos = kind === 'page' && id === 'home' && canEdit ? `<section class="workspace-panel"><h2>Homepage photos</h2><p>Edit or replace a photo, or remove it from the website. New and replacement photos require consent before publishing.</p><div class="home-photo-grid">${photos.filter(photo => {
      const version = versionOf(photo.state, photo.state.draft);
      return version?.data.gallery || photo.public_data?.gallery || photo.state.versions[0]?.data?.asset?.startsWith('legacy:');
    }).map(photo => {
      const version = versionOf(photo.state, photo.state.draft);
      return `<article class="home-photo-card"><img class="site-preview-photo" src="${href(photo.id)}/media/${version.number}" alt="${escape(version.data.alt)}"><h3>${escape(version.data.title)}</h3><p>${escape(stateLabel(photo))}</p><a class="dashboard-button dashboard-button-secondary" href="${href(photo.id)}">Edit or replace</a>${photo.state.withdrawn ? '' : `<details><summary>Remove from website</summary><p>This withdraws the photo from the website wherever it is used.</p>${post(req, '/site-management/consent/' + photo.id + '/withdraw', 'Remove photo', '')}</details>`}</article>`;
    }).join('') || '<p>No homepage photos yet.</p>'}</div><p><a class="dashboard-button dashboard-button-secondary" href="/site-management/new/photo">Add photo</a></p></section>` : '';
    const consentRequired = needsConsent(kind) && !eligible(kind, state, current);
    const record = req.session.staff.role === 'admin' && records ? await records.get('content', id) : null;
    const history = record ? await records.history('content', id) : [];
    render(res, label(item), `<p>${kinds[kind]} · ${stateLabel(item)} · Draft version ${state.draft}
      ${state.published ? ' · Last published version ' + state.published : ''}</p>
      <details class="workspace-panel"${canEdit ? '' : ' open'}><summary>Preview draft</summary>${preview(item, current)}</details>
      ${canEdit ? `<div class="workspace-split">
        <section class="workspace-panel"><h2>Edit draft</h2>${editor(req, item, kind, photos)}</section>
        <section class="workspace-panel"><h2>Publish</h2>
        ${consentRequired ? '<p>Consent requirements must be met before this draft can go public.</p>' :
          post(req, href(id) + '/publish', 'Publish draft', hidden('version', state.draft))}
        ${needsConsent(kind) ? `<p><a href="/site-management/consent/${id}">Manage consent and withdrawal</a></p>` : ''}
        </section></div>` : ''}
      ${homePhotos}${record ? `<details class="workspace-panel"><summary>Archive item</summary><p>Archiving removes this item from the public website. Restoring it requires fresh publishing and any necessary consent.</p>${archiveFields(req, record, false)}</details>${archiveHistory(history)}` : ''}<details class="workspace-panel">
      <summary>Version history (${state.versions.length})</summary>
      <ul class="site-items">${state.versions.slice().reverse().map(version => `<li><details>
        <summary>Version ${version.number} · ${escape(stamp(version.at))} · ${escape(version.actor || 'Initial content')}
          ${state.published === version.number ? ' · Last published' : ''}</summary>
        ${preview(item, version)}
        ${canEdit && version.number !== state.draft ? post(req, href(id) + '/restore', 'Restore as a new draft',
          hidden('version', state.draft) + hidden('restore', version.number)) : ''}
      </details></li>`).join('')}</ul>
      <h2>Publication activity</h2>
      ${state.actions.length ? `<ul>${state.actions.slice().reverse().map(event => `<li>${escape(event.kind)}${event.version ? ' version ' + event.version : ''}
        · ${escape(stamp(event.at))} · ${escape(event.actor)}</li>`).join('')}</ul>` : '<p>No staff publication activity yet.</p>'}</details>`);
  });
// POST /site-management/items/:id/draft saves edits as a new version instead of overwriting the currently published snapshot. Multer supplies an optional file in req.file; the staff email is recorded as the version actor.
  router.post('/site-management/items/:id/draft', requirePublisher, parseUpload, requireFormToken, async (req, res) => {
    const id = await management.save(req.params.id, null, req.body, req.file, req.session.staff.email);
    res.redirect(303, href(id));
  });
// POST /site-management/items/:id/publish changes the public version pointer, not the content body. The service compares the submitted draft version and verifies consent before building the public projection.
  router.post('/site-management/items/:id/publish', requirePublisher, requireFormToken, async (req, res) => {
    await management.publish(req.params.id, req.body.version, req.session.staff.email);
    res.redirect(303, href(req.params.id));
  });
// POST /site-management/items/:id/restore copies an older snapshot forward into a new draft. Keeping history append-only preserves who changed what and makes a restored photo/story pass today's consent rules again.
  router.post('/site-management/items/:id/restore', requirePublisher, requireFormToken, async (req, res) => {
    await management.restore(req.params.id, req.body.version, Number(req.body.restore), req.session.staff.email);
    res.redirect(303, href(req.params.id));
  });
// GET /site-management/items/:id/media/:version serves a particular preview version. Viewers can request only the published version; historical and draft image bytes remain private.
  router.get('/site-management/items/:id/media/:version', async (req, res) => {
    const item = await management.get(req.params.id);
    const version = versionOf(item.state, Number(req.params.version));
    if (req.session.staff.role === 'viewer' && (!item.public_data || version?.number !== item.state.published)) {
      return res.sendStatus(404);
    }
    await sendPhoto(res, management, item.kind === 'photo' ? version?.data.asset : undefined);
  });

  const consentUrl = id => '/site-management/consent/' + id;
// GET /site-management/consent lists story/photo records requiring consent work. Consent is a separate workflow so staff can document permission before a publish action can succeed.
  router.get('/site-management/consent', requirePublisher, async (req, res) => {
    const items = (await management.list()).filter(item => needsConsent(item.kind));
    render(res, 'Story and photo consent', `<section class="workspace-panel" aria-label="Stories and photos">
      ${items.length ? `<ul class="site-items">${items.map(item =>
        `<li><a href="${consentUrl(item.id)}">${escape(label(item))}</a><span class="workspace-status">${kinds[item.kind]} · ${stateLabel(item)}</span></li>`).join('')}</ul>` :
        '<p>Add a draft story or photo to record consent.</p>'}</section>`);
  });
// GET /site-management/consent/:id ties the grant form and history to the current draft version and consent generation. The child/guardian prompts make the required decision explicit instead of inferring it from an image.
  router.get('/site-management/consent/:id', requirePublisher, async (req, res) => {
    const item = await management.get(req.params.id);
    const { state, kind, id } = item;
    if (!needsConsent(kind)) throw new SiteError('Consent is available for stories and photos.', 404);
    const current = versionOf(state, state.draft);
    const childPhoto = kind === 'photo' && current.data.children === 'yes';
    render(res, 'Consent for ' + label(item), `
      <p><a href="${href(id)}">Open content item</a> · ${stateLabel(item)} · Draft version ${state.draft}</p>
      ${kind === 'photo' && current.data.children === 'unknown' ? '<p>Confirm whether children are pictured in the draft before publishing.</p>' : ''}
      <section class="workspace-panel"><h2>Record consent</h2>
      ${post(req, consentUrl(id), 'Save consent record', hidden('version', state.draft) + hidden('generation', state.generation ?? 0) +
        input('grantor', 'Who gave consent', '', 'maxlength="160" required') +
        input('on', 'Date consent was given', '', `type="date" max="${businessDate()}" required`) +
        (kind === 'photo' ? check('guardian', 'Consent was given by a parent or legal guardian') : '') +
        check('covered', childPhoto ? 'I verified and documented guardian consent for every child pictured and permission to publish this photo' :
          kind === 'photo' ? 'I verified permission to publish this photo and consent for everyone pictured' :
            'I verified permission to publish this version of the story'))}</section>
      <details class="workspace-panel"><summary>Consent history (${state.consents.length})</summary>
      ${state.consents.length ? `<ul class="site-items">${state.consents.slice().reverse().map(grant => `<li>
        <strong>${escape(grant.grantor)}</strong> · ${escape(grant.on)} · Version ${grant.version}
        ${grant.guardian ? ' · Guardian' : ''} · ${grant.covered ? 'Coverage verified' : 'Coverage incomplete'}
        ${grant.generation !== (state.generation ?? 0) ? ' · Withdrawn' : ''}
        <small>Recorded by ${escape(grant.actor)} · ${escape(stamp(grant.at))}</small></li>`).join('')}</ul>` : '<p>No consent records yet.</p>'}</details>
      <details class="workspace-panel"><summary>Withdraw item from the public site</summary>
        <p>Withdrawal takes effect immediately. Publishing again requires newly recorded consent.</p>
        ${post(req, consentUrl(id) + '/withdraw', 'Withdraw item', '')}</details>`);
  });
// POST /site-management/consent/:id stores grantor, date, coverage, and the exact version/generation. CSRF plus version checks reject a stale form if the content changed or was withdrawn while the form was open.
  router.post('/site-management/consent/:id', requirePublisher, requireFormToken, async (req, res) => {
    await management.consent(req.params.id, req.body, req.session.staff.email);
    res.redirect(303, consentUrl(req.params.id));
  });
// POST /site-management/consent/:id/withdraw changes publication eligibility, so it is a state-changing form action rather than a GET. The service increments consent generation so old grants cannot reauthorize later content.
  router.post('/site-management/consent/:id/withdraw', requirePublisher, requireFormToken, async (req, res) => {
    await management.withdraw(req.params.id, req.session.staff.email);
    res.redirect(303, consentUrl(req.params.id));
  });
  router.use('/site-management', (error, req, res, next) => {
    if (!(error instanceof SiteError) && !(error instanceof RecordError)) return next(error);
    render(res, 'Site management request could not be completed', `<p role="alert">${escape(error.message)}</p>`, error.status);
  });
}

module.exports = { registerPublicMedia, registerSiteRoutes };
