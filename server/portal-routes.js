const { APPLICATION_STATUSES, REPORT_STATUSES, validateApplication, validateContent, validateProjectMilestones } = require('./portal');
const rebrand = require('./branding');

const clean = value => typeof value === 'string' ? value.trim() : '';

function mountPortalRoutes(app, { portal, management, createApplicant, csrf }) {
  const accountAttempts = new Map();
  function allowAccountCreation(req, res) {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let entry = accountAttempts.get(key);
    if (!entry || entry.until <= now) { entry = { count: 0, until: now + 60 * 60 * 1000 }; accountAttempts.set(key, entry); }
    if (entry.count >= 5) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((entry.until - now) / 1000))));
      res.status(429).json({ message: 'Too many account creation attempts. Please wait and try again.' });
      return false;
    }
    entry.count += 1;
    if (accountAttempts.size > 5000) for (const [savedKey, saved] of accountAttempts) if (saved.until <= now) accountAttempts.delete(savedKey);
    return true;
  }
  const unavailable = (req, res) => res.status(503).json({ message: 'The project board is unavailable until the database is connected.' });
  const signedIn = (req, res) => req.session?.staff?.userId
    ? req.session.staff
    : (res.status(401).json({ message: 'Sign in to continue.' }), null);
  const manager = (req, res) => {
    const staff = signedIn(req, res);
    if (!staff) return null;
    if (!['admin', 'editor'].includes(staff.role)) {
      res.status(403).json({ message: 'Staff reviewer access is required.' });
      return null;
    }
    return staff;
  };
  const administrator = (req, res) => {
    const staff = signedIn(req, res);
    if (!staff) return null;
    if (staff.role !== 'admin') {
      res.status(403).json({ message: 'Administrator access is required.' });
      return null;
    }
    return staff;
  };

// GET /api/public/content is the read side of the public website: it returns only published content and removes internal seed/cleanup metadata.
// The compatibility merge combines the newer content repository with legacy site fields so existing pages continue to render during the transition.
  app.get('/api/public/content', async (req, res) => {
    if (!portal) return res.json({});
    try {
      const content = await portal.publicContent();
      if (management) {
        try {
          const legacy = await management.publicContent();
          const page = content.page || (content.page = []);
          const global = page.find(item => item.slug === 'global')?.body || {};
          Object.assign(global, {
            ...(legacy.intro && legacy.intro.trim().length <= 80 ? { homeHeadline: legacy.intro.trim() } : {}),
            ...(legacy.location ? { location: legacy.location } : {}),
            ...(legacy.mission ? { mission: legacy.mission } : {}),
          });
          const globalPage = page.find(item => item.slug === 'global');
          if (globalPage) globalPage.body = global;
          const about = page.find(item => item.slug === 'about');
          if (about && legacy.aboutTitle) about.body = { ...about.body, headline: legacy.aboutTitle };
          const accountability = page.find(item => item.slug === 'accountability');
          if (accountability) accountability.body = {
            ...accountability.body,
            ...(legacy.accountabilityTitle ? { headline: legacy.accountabilityTitle } : {}),
            ...(legacy.accountability ? { intro: legacy.accountability } : {}),
          };
          if (legacy.galleryManaged) {
            global.homeSlides = legacy.homeSlides;
          } else if (Array.isArray(legacy.homeSlides) && legacy.homeSlides.length) {
            const slides = new Map();
            for (const slide of [...legacy.homeSlides, ...(Array.isArray(global.homeSlides) ? global.homeSlides : [])]) {
              const key = String(slide.photo || '').split(/[?#]/, 1)[0];
              if (!key) continue;
              const previous = slides.get(key);
              slides.set(key, previous ? { ...previous, ...slide, position: slide.position || previous.position } : slide);
            }
            global.homeSlides = [...slides.values()];
          }
          if (!globalPage) page.push({ slug: 'global', body: global });
          if (Array.isArray(legacy.work)) {
            content.pillar = (content.pillar || []).map((item, index) => ({
              ...item,
              title: legacy.work[index]?.title || item.title,
              detail: legacy.work[index]?.detail || item.detail,
            }));
          }
          if (Array.isArray(legacy.impact)) content.result = [
            ...(content.result || []),
            ...legacy.impact.map(item => ({ title: item.area, detail: item.result })),
          ];
          if (Array.isArray(legacy.businesses)) content.business = [
            ...(content.business || []),
            ...legacy.businesses.map(item => ({
              slug: item.slug || item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
              title: item.title, description: item.body || '', photo: item.image?.photo,
              photoAlt: item.image?.alt || item.title,
            })),
          ];
          if (Array.isArray(legacy.stories)) content.story = [
            ...(content.story || []),
            ...legacy.stories.map(item => ({
              slug: item.slug || item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
              title: item.title, description: item.body || '', photo: item.image?.photo,
              photoAlt: item.image?.alt || item.title,
            })),
          ];
        } catch (legacyError) {
          console.error('Legacy published content read failed:', legacyError.code || legacyError.name);
        }
      }
      res.json(rebrand(content));
    }
    catch (err) { console.error('Public content read failed:', err.code || err.name); res.status(503).json({ message: 'Content is temporarily unavailable.' }); }
  });
// GET /api/board/problems exposes only currently published, open student problems.
// The response is a small browser-facing projection rather than a database row, so private review fields and unpublished drafts stay server-side.
  app.get('/api/board/problems', async (req, res) => {
    if (!portal) return res.json([]);
    try { res.json(rebrand((await portal.problems()).map(problem => ({ id: String(problem.id), slug: problem.slug, title: problem.title, ...problem.body })))); }
    catch (err) { console.error('Problem listing failed:', err.code || err.name); res.status(503).json({ message: 'Open problems are temporarily unavailable.' }); }
  });

// POST /api/board/applications accepts a team submission and may create an applicant account for a first-time visitor.
// The CSRF guard, repeated server validation, open-problem check, per-IP registration limit, and session regeneration protect the write flow from forged, stale, or duplicate submissions.
  app.post('/api/board/applications', csrf, async (req, res) => {
    if (!portal || !createApplicant) return unavailable(req, res);
    const application = validateApplication(req.body || {});
    const account = req.body?.account || {};
    const firstName = clean(account.firstName);
    const lastName = clean(account.lastName);
    const email = clean(account.email).toLowerCase();
    const password = account.password;
    const errors = { ...application.errors };
    if (!req.session.staff?.userId) {
      if (!firstName || firstName.length > 200) errors.firstName = 'Enter your first name.';
      if (!lastName || lastName.length > 200) errors.lastName = 'Enter your last name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) errors.email = 'Enter a valid email address.';
      if (typeof password !== 'string' || password.length < 12 || password.length > 256) errors.password = 'Use a password of 12–256 characters.';
    } else if (req.session.staff.role !== 'applicant') {
      return res.status(403).json({ message: 'Only Applicant accounts can submit a team application.' });
    }
    if (Object.keys(errors).length) return res.status(400).json({ errors });
    try {
      if (!await portal.isOpenProblem(application.data.problemId)) return res.status(404).json({ message: 'That problem is no longer open for applications.' });
      let userId = req.session.staff?.userId;
      let createdAccount = null;
      if (!userId) {
        if (!allowAccountCreation(req, res)) return;
        createdAccount = await createApplicant({ firstName, lastName, email, password });
        userId = createdAccount.user_id;
      }
      const result = await portal.createApplication(userId, application.data);
      if (result.missingProblem) return res.status(404).json({ message: 'That problem is no longer open for applications.' });
      if (createdAccount) {
        req.session.regenerate(err => {
          if (err) return res.status(500).json({ message: 'Account was created, but sign-in failed. Please log in.' });
          req.session.staff = { role: 'applicant', userId: String(userId), ...(createdAccount.supabaseAuth ? { supabaseAuth: createdAccount.supabaseAuth } : {}) };
          req.session.formToken = require('node:crypto').randomBytes(32).toString('hex');
          req.session.save(saveErr => saveErr
            ? res.status(500).json({ message: 'Application was saved, but sign-in failed. Please log in.' })
            : res.status(201).json({ message: 'Your application has been received.', applicationId: String(result.row.id) }));
        });
        return;
      }
      return res.status(201).json({ message: 'Your application has been received.', applicationId: String(result.row.id) });
    } catch (err) {
      console.error('Application submit failed:', err.code || err.name);
      const alreadyRegistered = err.code === '23505' || err.code === 'USER_ALREADY_REGISTERED' || err.code === 'user_already_exists' || err.code === 'email_exists';
      const status = alreadyRegistered ? 409 : 503;
      return res.status(status).json({ message: status === 409 ? 'An account already exists for this email. Sign in to apply.' : 'We could not save your application. Please try again.' });
    }
  });
// GET /api/board/applications/mine returns records selected by the signed-in applicant's own user ID.
// Checking role and ownership before querying prevents one applicant from enumerating another team's application or reports.
  app.get('/api/board/applications/mine', async (req, res) => {
    const user = signedIn(req, res);
    if (!user) return;
    if (user.role !== 'applicant') return res.status(403).json({ message: 'Applicant access is required.' });
    if (!portal) return unavailable(req, res);
    try { res.json(rebrand(await portal.myApplications(user.userId))); }
    catch (err) { console.error('Applicant list failed:', err.code || err.name); res.status(503).json({ message: 'Applications are temporarily unavailable.' }); }
  });
// POST /api/board/milestones/:id/reports lets only the applicant who owns the parent application submit milestone progress.
// The route validates length and HTTPS attachment links, then checks the milestone/application state before the repository changes either record.
  app.post('/api/board/milestones/:id/reports', csrf, async (req, res) => {
    const user = signedIn(req, res);
    if (!user) return;
    if (user.role !== 'applicant') return res.status(403).json({ message: 'Applicant access is required.' });
    if (!portal) return unavailable(req, res);
    const report = clean(req.body?.report);
    const attachmentUrl = clean(req.body?.attachmentUrl);
    if (report.length < 20 || report.length > 12000 || attachmentUrl.length > 1000 || (attachmentUrl && !/^https:\/\//i.test(attachmentUrl))) {
      return res.status(400).json({ message: 'Enter a report of 20–12,000 characters and, if needed, an HTTPS attachment link.' });
    }
    try {
      const milestone = await portal.findMilestoneForApplicant(req.params.id, user.userId);
      if (!milestone || !['active', 'approved'].includes(milestone.application_status)) return res.sendStatus(404);
      if (!['pending', 'needs_changes', 'report_submitted'].includes(milestone.status)) return res.status(409).json({ message: 'A report cannot be submitted for this milestone in its current state.' });
      const saved = await portal.submitReport(milestone.id, user.userId, report, attachmentUrl);
      return res.status(201).json({ message: 'Progress report submitted.', id: String(saved.id) });
    } catch (err) { console.error('Milestone report submit failed:', err.code || err.name); res.status(503).json({ message: 'We could not save the progress report.' }); }
  });

  app.get('/api/admin/site-photos', async (req, res) => {
    if (!manager(req, res)) return;
    if (!management) return res.json([]);
    try {
      const photos = (await management.list()).filter(item => item.kind === 'photo' && item.public_data)
        .map(item => ({ url: '/site-media/' + item.id, title: item.public_data.title, alt: item.public_data.alt }));
      res.json(photos);
    } catch (err) { console.error('Photo list failed:', err.code || err.name); res.status(503).json({ message: 'Photos are temporarily unavailable.' }); }
  });

// GET /api/admin/content returns the editable content list only to admin/editor staff.
// Keeping the staff authorization in the API route matters because hiding the admin screen in JavaScript would not protect the underlying records.
  app.get('/api/admin/content', async (req, res) => {
    if (!manager(req, res)) return;
    if (!portal) return unavailable(req, res);
    try { res.json(rebrand(await portal.contentRows())); }
    catch (err) { console.error('Admin content read failed:', err.code || err.name); res.status(503).json({ message: 'Content is temporarily unavailable.' }); }
  });
// POST /api/admin/content creates a content row; saveContent is shared with PUT so creation and editing use the same schema validation.
// CSRF validation protects the cookie-authenticated write, and the service returns 201 to distinguish a newly inserted row.
  app.post('/api/admin/content', csrf, async (req, res) => saveContent(req, res, null));
// PUT /api/admin/content/:id replaces the editable fields for an existing content row through the same validation path as creation.
// Keeping the ID in the URL selects the row; uniqueness errors become 409 rather than silently overwriting a different slug.
  app.put('/api/admin/content/:id', csrf, async (req, res) => saveContent(req, res, req.params.id));
  async function saveContent(req, res, id) {
    if (!manager(req, res)) return;
    if (!portal) return unavailable(req, res);
    const input = req.body || {};
    const { errors, data } = validateContent(input);
    const milestones = data.kind === 'project' && input.milestones !== undefined ? validateProjectMilestones(input.milestones) : { errors: {}, data: null };
    if (Object.keys(errors).length || Object.keys(milestones.errors).length) return res.status(400).json({ errors: { ...errors, ...milestones.errors } });
    try { res.status(id ? 200 : 201).json(await portal.saveContent(id, data, milestones.data)); }
    catch (err) { console.error('Content save failed:', err.code || err.name); res.status(err.code === '23505' ? 409 : 503).json({ message: err.code === '23505' ? 'That URL name is already in use.' : 'Could not save this content.' }); }
  }
// DELETE /api/admin/content/:id removes a content row only after staff and CSRF checks.
// Foreign-key conflicts return 409 when applications depend on a problem, preserving the relationship history instead of cascading away student records.
  app.delete('/api/admin/content/:id', csrf, async (req, res) => {
    if (!manager(req, res)) return;
    if (!portal) return unavailable(req, res);
    try { await portal.deleteContent(req.params.id); res.sendStatus(204); }
    catch (err) { console.error('Content delete failed:', err.code || err.name); res.status(err.code === '23503' ? 409 : 503).json({ message: err.code === '23503' ? 'This problem has applications and cannot be deleted. Unpublish it instead.' : 'Could not delete this content.' }); }
  });
// GET /api/admin/applications is the staff inbox for submitted applications.
// The repository joins each application to its problem title/body, while role checks prevent ordinary users and applicants from seeing the queue.
  app.get('/api/admin/applications', async (req, res) => {
    if (!manager(req, res)) return;
    if (!portal) return unavailable(req, res);
    try { res.json(rebrand(await portal.applications())); }
    catch (err) { console.error('Application inbox failed:', err.code || err.name); res.status(503).json({ message: 'Applications are temporarily unavailable.' }); }
  });
// GET /api/admin/applications/:id gathers one application with its rubric reviews, milestones, and progress reports.
// The parallel reads shorten page load, and the one parent lookup/authorization boundary keeps each related collection attached to the requested application.
  app.get('/api/admin/applications/:id', async (req, res) => {
    if (!manager(req, res)) return;
    if (!portal) return unavailable(req, res);
    try {
      const application = await portal.application(req.params.id);
      if (!application) return res.sendStatus(404);
      const [reviews, milestones, reports] = await Promise.all([
        portal.reviews(application.id), portal.milestones(application.id), portal.reports(application.id),
      ]);
      res.json(rebrand({ ...application, reviews, milestones, reports }));
    } catch (err) { console.error('Application detail failed:', err.code || err.name); res.status(503).json({ message: 'Application details are temporarily unavailable.' }); }
  });
// PUT /api/admin/applications/:id/status applies a validated workflow transition, not an arbitrary database status.
// Editors can manage review stages, but final outcomes require an admin; prerequisite checks enforce review-before-approval and approval-before-activation/completion.
  app.put('/api/admin/applications/:id/status', csrf, async (req, res) => {
    const staff = manager(req, res);
    if (!staff) return;
    if (!portal) return unavailable(req, res);
    const status = clean(req.body?.status);
    if (!APPLICATION_STATUSES.has(status)) return res.status(400).json({ message: 'Choose a valid application status.' });
    if (['approved', 'declined', 'active', 'completed'].includes(status) && staff.role !== 'admin') return res.status(403).json({ message: 'An administrator must decide application outcomes.' });
    try {
      const application = await portal.application(req.params.id);
      if (!application) return res.sendStatus(404);
      if (status === 'approved' && !(await portal.reviews(application.id)).length) return res.status(409).json({ message: 'Save at least one rubric review before approving an application.' });
      if (status === 'active' && application.status !== 'approved' && application.status !== 'active') return res.status(409).json({ message: 'Approve the application before marking it active.' });
      if (status === 'completed' && application.status !== 'active' && application.status !== 'completed') return res.status(409).json({ message: 'Mark the application active before completing it.' });
      const row = await portal.updateApplication(req.params.id, { status, staff_notes: clean(req.body?.staffNotes).slice(0, 12000) || null });
      res.json(row);
    } catch (err) { console.error('Application status update failed:', err.code || err.name); res.status(503).json({ message: 'Could not update application status.' }); }
  });
// POST /api/admin/applications/:id/reviews records a staff member's rubric scores and comments.
// The criteria are read from the published problem itself, and every score is checked against that criterion's maximum before the review is upserted.
  app.post('/api/admin/applications/:id/reviews', csrf, async (req, res) => {
    const staff = manager(req, res);
    if (!staff) return;
    if (!portal) return unavailable(req, res);
    const comments = clean(req.body?.comments);
    try {
      const application = await portal.application(req.params.id);
      if (!application) return res.sendStatus(404);
      const rubric = Array.isArray(application.problem_body?.rubric) ? application.problem_body.rubric : [];
      const scores = req.body?.scores;
      if (!rubric.length || !scores || typeof scores !== 'object' || Array.isArray(scores) || comments.length > 12000) {
        return res.status(400).json({ message: 'This problem needs a rubric and the review needs valid scores.' });
      }
      const errors = rubric.filter(item => !Number.isFinite(Number(scores[item.id])) || Number(scores[item.id]) < 0 || Number(scores[item.id]) > Number(item.maxScore || 5));
      if (errors.length) return res.status(400).json({ message: 'Score every rubric criterion within its allowed range.' });
      const cleanScores = Object.fromEntries(rubric.map(item => [item.id, Number(scores[item.id])]));
      res.status(201).json(await portal.saveReview(application.id, staff.userId, cleanScores, comments));
    } catch (err) { console.error('Application review save failed:', err.code || err.name); res.status(503).json({ message: 'Could not save the review.' }); }
  });
// POST /api/admin/applications/:id/milestones creates a funding milestone only for an approved/active application and only for admins.
// Sequence, currency, amount, and date validation protects the structured funding record; a unique-sequence conflict is reported as 409.
  app.post('/api/admin/applications/:id/milestones', csrf, async (req, res) => {
    if (!administrator(req, res)) return;
    if (!portal) return unavailable(req, res);
    const title = clean(req.body?.title);
    const sequence = Number(req.body?.sequence);
    const fundingAmount = Number(req.body?.fundingAmount);
    const currency = clean(req.body?.currency || 'SBD').toUpperCase();
    if (!title || title.length > 240 || !Number.isInteger(sequence) || sequence < 1 || !Number.isFinite(fundingAmount) || fundingAmount < 0 || fundingAmount > 100000000 || !/^[A-Z]{3}$/.test(currency) || (req.body?.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(req.body.dueDate))) {
      return res.status(400).json({ message: 'Enter a milestone title, sequence, valid funding amount, and optional due date.' });
    }
    try {
      const application = await portal.application(req.params.id);
      if (!application) return res.sendStatus(404);
      if (!['approved', 'active'].includes(application.status)) return res.status(409).json({ message: 'Approve the application before adding milestones.' });
      res.status(201).json(await portal.saveMilestone(req.params.id, req.body));
    } catch (err) { console.error('Milestone save failed:', err.code || err.name); res.status(err.code === '23505' ? 409 : 503).json({ message: err.code === '23505' ? 'That milestone sequence already exists.' : 'Could not save the milestone.' }); }
  });
// GET /api/admin/applications/:id/reports lists progress reports for a selected application after manager authorization.
// The repository joins through milestones and filters archived rows so staff see the active review history for that application.
  app.get('/api/admin/applications/:id/reports', async (req, res) => {
    if (!manager(req, res)) return;
    if (!portal) return unavailable(req, res);
    try { res.json(await portal.reports(req.params.id)); }
    catch (err) { console.error('Milestone report listing failed:', err.code || err.name); res.status(503).json({ message: 'Reports are temporarily unavailable.' }); }
  });
// PUT /api/admin/reports/:id records the review decision and notes for a submitted progress report.
// The repository locks the report and milestone in one transaction, updates both states together, and refuses a report whose funding history has already been released.
  app.put('/api/admin/reports/:id', csrf, async (req, res) => {
    const staff = manager(req, res);
    if (!staff) return;
    if (!portal) return unavailable(req, res);
    const status = clean(req.body?.status);
    if (!REPORT_STATUSES.has(status)) return res.status(400).json({ message: 'Choose a valid report status.' });
    try {
      const row = await portal.reviewReport(req.params.id, staff.userId, status, clean(req.body?.notes).slice(0, 12000));
      if (!row) return res.sendStatus(404);
      res.json(row);
    } catch (err) { console.error('Progress report review failed:', err.code || err.name); res.status(503).json({ message: 'Could not update the report.' }); }
  });
// POST /api/admin/milestones/:id/release records that an approved milestone's funds were released; it does not initiate a bank transfer.
// Admin/CSRF checks and the repository's conditional update make the record single-use and ensure the application is eligible before changing it to released.
  app.post('/api/admin/milestones/:id/release', csrf, async (req, res) => {
    if (!administrator(req, res)) return;
    if (!portal) return unavailable(req, res);
    const reference = clean(req.body?.reference);
    if (reference.length > 500) return res.status(400).json({ message: 'Release reference must be 500 characters or fewer.' });
    try {
      const row = await portal.releaseMilestone(req.params.id, reference || null);
      if (!row) return res.status(409).json({ message: 'Approve a progress report for this milestone before recording release.' });
      res.json(row);
    } catch (err) { console.error('Funding release record failed:', err.code || err.name); res.status(503).json({ message: 'Could not record the funding release.' }); }
  });
}

module.exports = mountPortalRoutes;
