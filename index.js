const express = require('express');
const compression = require('compression');
const session = require('express-session');
const path = require('node:path');
const fs = require('node:fs/promises');
const { imageVariant } = require('./server/image-variants');
const { createHmac, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const createKnex = require('knex');
const databaseConfig = require('./knexfile');
const QRCode = require('qrcode');
const { renderDashboard, renderWorkspace } = require('./server/admin-dashboard');
const { validate, saveInquiry } = require('./server/inquiries');
const { sendInquiryReceipt } = require('./server/mailgun');
const { createPortalRepository } = require('./server/portal');
const mountPortalRoutes = require('./server/portal-routes');
const { roles, provisioningKey, generateSecret, authenticatorUri, decryptSecret, matchStep } = require('./server/staff-mfa');
const { createStaffEnrollment } = require('./server/staff-enrollment');
const { createAiAssistance } = require('./server/ai-assistance');
const { registerAiRoutes } = require('./server/ai-routes');
const { createAdminRecords } = require('./server/admin-records');
const { registerAdminRecordRoutes } = require('./server/admin-record-routes');
const { createStaffDirectory, directoryRoles, directoryUrl, pageSize, renderDirectory } = require('./server/staff-directory');
const { createCrm } = require('./server/crm');
const { registerCrmRoutes } = require('./server/crm-routes');
const { startCrmMail } = require('./server/crm-mail');
const { createDemoCrm } = require('./server/demo-crm');
const { composePublicContent, seedDocuments } = require('./server/site-defaults');
const { databaseManagement, demoManagement } = require('./server/site-management');
const { registerPublicMedia, registerSiteRoutes } = require('./server/site-routes');
const { listImpactLocations, demoLocations } = require('./server/impact-map');
const { fieldReports, normalizeReport, uuid, text: reportText } = require('./server/field-reports');
const rebrand = require('./server/branding');
const { normalizeOutcomes } = require('./server/donor-impact');
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const publicImageNames = new Set([
  ...(require('./content').homeSlides || []).map(photo => path.basename(String(photo.photo || ''))),
  'corey-janis-lindley-1.jpg',
  'corey-janis-lindley-2.jpg',
  'corey-water-tank-team.jpg',
  'devin-lindley.png',
  'profile-avatar.svg',
]);

// These Node core modules handle platform-level work around Express: path
// builds filesystem locations, fs/promises reads assets without blocking, and
// crypto supplies password/session/MFA primitives. Awaiting I/O lets Node's
// event loop serve other requests while the filesystem or database responds.
const deriveKey = promisify(scrypt);
const fallbackHash = '0'.repeat(32) + ':' + '0'.repeat(128);
const cookieName = 'srca.sid';
const rememberedBrowserCookie = 'srca.mfa';
const rememberBrowserMs = 30 * 24 * 60 * 60 * 1000;
const demoEmail = 'admin@example.test';

function createDatabase(publicSchema = false) {
  // Knex is the boundary between request handlers and PostgreSQL: callers use
  // query builders instead of interpolating SQL, and configuration owns SSL,
  // pool timeouts, migrations, and the active schema. A few legacy tables live
  // in public while the application tables use the configured project schema,
  // so this switch keeps those two access paths explicit.
  return createKnex(publicSchema ? { ...databaseConfig, searchPath: ['public'], migrations: { schemaName: 'public' } } : databaseConfig);
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await deriveKey(password, salt, 64);
  return salt + ':' + key.toString('hex');
}

async function verifyPassword(password, hash) {
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(hash)) return false;
  const [salt, key] = hash.split(':');
  return timingSafeEqual(await deriveKey(password, salt, 64), Buffer.from(key, 'hex'));
}

function databaseErrorLabel(error) {
  const code = error.code || error.cause?.code;
  if (code) return code;
  if (/timeout/i.test(error.message || '')) return 'DB_TIMEOUT';
  return error.name || 'unknown';
}

function staffPage(title, content) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} | Solomon Rise &amp; Care Association</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="site-header"><div class="container header-inner">
    <a class="brand" href="/"><span class="brand-logo-crop"><img src="/images/srca-logo.png" alt=""></span><span>Solomon Rise &amp; Care Association</span></a>
  </div></header>
  <main class="section login-notice"><div class="container narrow">
    <h1>${title}</h1>
    <div class="contact-box">${content}</div>
  </div></main>
</body>
</html>`;
}

function limitAttempts(maxAttempts, identify = req => req.ip) {
  const attempts = new Map();
  let resetAt = 0;
  return (req, res, next) => {
    const now = Date.now();
    if (now >= resetAt) {
      attempts.clear();
      resetAt = now + 5 * 60 * 1000;
    }
    const key = identify(req);
    const count = attempts.get(key) || 0;
    if (count >= maxAttempts || (!count && attempts.size >= 10000)) {
      res.set('Retry-After', String(Math.ceil((resetAt - now) / 1000)));
      return res.status(429).send('Too many sign-in attempts. Try again in a few minutes.');
    }
    attempts.set(key, count + 1);
    next();
  };
}

function directoryFilters(input) {
  const email = typeof input.staffEmail === 'string' ? input.staffEmail.trim().toLowerCase().slice(0, 254) : '';
  const page = typeof input.staffPage === 'string' && /^[1-9][0-9]{0,5}$/.test(input.staffPage)
    ? Number(input.staffPage) : 1;
  return { email, page };
}

function createApp({ findStaff, consumeStaffCode, enrollStaff, staffDirectory, ai, records, crm, management, portal, donorGifts, accountPreferences, createApplicant, loadStaff, loadStaffByEmail, countAccounts, checkDatabase, createAccount, recordSuccessfulLogin, updateTemporaryPassword, sessionStore, savePublicInquiry, loadImpactLocations, reports, secret, secureCookies = false, demoRoles = false, demoAuthenticator, enableAccountCreation = false }) {
  const app = express();
  // Middleware order is significant in Express: each request passes through
  // these cross-cutting layers before it reaches a route. Compression reduces
  // transferred HTML/JSON size; the following middleware derives a default
  // data tier from browser network hints but honors the visitor's explicit
  // tier cookie, so route handlers and templates share one decision.
  app.use(compression());
  app.use((req, res, next) => {
    res.set({
      'Accept-CH': 'ECT, Downlink, RTT, Save-Data',
      Vary: 'Save-Data, ECT, Cookie',
    });
    const tierCookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith('tier='));
    const manualTier = tierCookie?.slice(5);
    res.locals.tier = manualTier === 'lite' || manualTier === 'full'
      ? manualTier
      : req.get('Save-Data')?.toLowerCase() !== 'on' && req.get('ECT')?.toLowerCase() === '4g' ? 'full' : 'lite';
    next();
  });
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  if (process.env.TRUST_PROXY_HOPS) {
    const proxyHops = Number(process.env.TRUST_PROXY_HOPS);
    if (!Number.isInteger(proxyHops) || proxyHops < 1) throw new Error('TRUST_PROXY_HOPS must be a positive integer.');
    app.set('trust proxy', proxyHops);
  }

  const showHome = async (req, res, next) => {
    try {
      const html = await fs.readFile(path.join(__dirname, 'index.html'), 'utf8');
      res.set('Cache-Control', 'no-cache').type('html').send(
        html.replace(
          '</head>',
          `<script>window.__TIER__=${JSON.stringify(res.locals.tier)};window.__PRODUCTION__=${process.env.NODE_ENV === 'production'};</script></head>`
        )
      );
    } catch (error) {
      next(error);
    }
  };

// GET / and the public page routes return one shared HTML shell. Bookmarks and refreshes work on every deep link, while app.js chooses the page and fetches its public data separately.
// The request's data tier is embedded in this shell so first-render image choices match the visitor's bandwidth preference.
  app.get([
    '/', '/index.html', '/about', '/our-work',
    '/businesses', '/businesses/:slug',
    '/projects', '/projects/:slug',
    '/accountability', '/board', '/board/applications', '/board/:slug',
    '/apply', '/contact',
  ], showHome);

// GET /founders serves a standalone static page because it has separate markup and does not need the client-side page renderer.
// Express sendFile streams the named repository asset instead of loading the entire document into a JavaScript string.
  app.get('/founders', (req, res) => res.sendFile(path.join(__dirname, 'founders', 'index.html')));

// GET /ping.txt is a lightweight reachability probe for load balancers and operators.
// no-store prevents a proxy from returning a cached success after the application has stopped responding.
  app.get('/ping.txt', (req, res) =>
    res.set('Cache-Control', 'no-store').type('text').send('ping\n'.repeat(200))
  );

// GET /sw.js serves the service-worker script with caching disabled so browsers can learn about each deployment.
// A stale worker can keep serving an older site shell, so it needs a stricter cache policy than ordinary static images.
  app.get('/sw.js', (req, res) =>
    res.sendFile(path.join(__dirname, 'sw.js'), {
      headers: { 'Cache-Control': 'no-cache' },
    })
  );

// GET /offline.html returns the page that explains how to continue when a navigation has no network connection.
// Keeping it as a file means the service worker and direct navigation can use the same offline document.
  app.get('/offline.html', (req, res) =>
    res.sendFile(path.join(__dirname, 'offline.html'), {
      headers: { 'Cache-Control': 'no-cache' },
    })
  );

  const showImpactMap = async (req, res, next) => {
    try {
      const html = await fs.readFile(path.join(__dirname, 'impact-map', 'index.html'), 'utf8');
      res.set('Cache-Control', 'no-cache').type('html').send(
        html.replace(
          '</head>',
          `<script>window.__TIER__=${JSON.stringify(res.locals.tier)};window.__PRODUCTION__=${process.env.NODE_ENV === 'production'};</script></head>`
        )
      );
    } catch (error) {
      next(error);
    }
  };

// GET /impact-map accepts either slash form so old links and browser refreshes resolve to the same map shell.
// showImpactMap embeds the request's data tier; location records are loaded separately through the API below.
  app.get(['/impact-map', '/impact-map/'], showImpactMap);

  for (const asset of [
    'styles.css', 'admin-dashboard.css', 'app.js', 'tier.js', 'admin.js', 'site-workspace.js', 'inquiry-form.js',
  ]) {
// GET /<asset> is limited to the explicit browser-file allow-list above.
// This avoids mounting the whole repository as public static content, which could accidentally expose server-side files.
    app.get('/' + asset, (req, res) => res.sendFile(path.join(__dirname, asset)));
  }
  app.use('/impact-map', express.static(path.join(__dirname, 'impact-map')));
  app.get('/api/impact-results', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!reports) return res.sendStatus(503);
    try {
      return res.json(await reports.impactTotals());
    } catch (error) {
      console.error('Impact results failed:', databaseErrorLabel(error));
      return res.sendStatus(503);
    }
  });

// GET /api/impact-locations supplies the map's public location projection separately from its HTML.
// no-store makes approvals and withdrawals take effect promptly; the repository decides which records are eligible for public display.
  app.get('/api/impact-locations', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (demoRoles) return res.json({ demo: true, locations: rebrand(demoLocations) });
      if (!loadImpactLocations) return res.status(503).json({ message: 'Impact locations are temporarily unavailable.' });
      res.json({ locations: rebrand(await loadImpactLocations()) });
    } catch (error) {
      console.error('Impact location lookup failed:', error.code || error.name);
      res.status(503).json({ message: 'Impact locations are temporarily unavailable.' });
    }
  });
// GET /images/:filename serves either a known public asset or a photo attached to an approved location.
// The filename pattern blocks path traversal, while the database association and consent state provide the actual publication check.
  app.get('/images/:filename', async (req, res, next) => {
    const { filename } = req.params;
    if (filename === 'srca-logo.png') return next();
    if (!/^[a-z\d_-]+\.(webp|jpe?g|png|svg)$/i.test(filename)) return res.sendStatus(404);
    if (publicImageNames.has(filename)) {
      return res.sendFile(path.join(__dirname, 'images', filename), { cacheControl: false, lastModified: false });
    }
    if (!loadImpactLocations) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store');
    const locations = await loadImpactLocations();
    if (!locations.some(item => item.photo?.src === '/images/' + filename)) return res.sendStatus(404);
    const legacyAsset = 'legacy:' + filename;
    const legacy = seedDocuments().find(item => item.kind === 'photo' && item.state.versions[0].data.asset === legacyAsset);
    if (legacy && await management?.publicPhoto(legacy.id) !== legacyAsset) return res.sendStatus(404);
    if (req.query.low === '1' && legacy) {
      const asset = await management?.photoAsset(legacyAsset);
      if (asset?.low_data_bytes) return res.type('image/webp').send(asset.low_data_bytes);
    }
    try {
      const bytes = await fs.readFile(path.join(__dirname, 'images', filename));
      res.type('image/webp').send(await imageVariant(bytes, req.query.low === '1'));
    } catch {
      return res.sendFile(path.join(__dirname, 'images', filename), { cacheControl: false, lastModified: false });
    }
  });

// GET /field redirects to the canonical /field/ scope while retaining GET semantics.
// The trailing slash makes relative manifest and application asset URLs resolve under the installable field app.
  app.get(/^\/field$/, (req, res) => res.redirect(307, '/field/'));
  app.use('/field', express.static(path.join(__dirname, 'field')));

// GET /images/srca-logo.png gives the logo the same low-data image treatment as other public photography.
// Sharp creates a WebP variant when possible, while the original PNG remains a fallback if decoding fails.
  app.get('/images/srca-logo.png', async (req, res, next) => {
    try {
      const bytes = await fs.readFile(path.join(__dirname, 'images', 'srca-logo.png'));
      res.type('image/webp').send(await imageVariant(bytes, req.query.low === '1'));
    } catch { return res.sendFile(path.join(__dirname, 'images', 'srca-logo.png')); }
  });
  const initialContent = composePublicContent(seedDocuments());
// GET /content.js serializes the currently published content projection into the global object app.js consumes.
// This keeps editable copy in storage rather than source templates; no-store ensures a consent withdrawal is not hidden by a stale content response.
  app.get('/content.js', async (req, res) => {
    let content = initialContent;
    if (management) {
      try {
        content = await management.publicContent();
      } catch (error) {
        console.error('Published content unavailable:', error.code || error.name);
      }
    }
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
      .type('application/javascript').send('window.SRCA_CONTENT = ' + JSON.stringify(rebrand(content)) + ';');
  });
  registerPublicMedia(app, management);
  const limitInquiries = limitAttempts(20);
// POST /api/inquiries accepts the public inquiry form as bounded JSON. The IP
// rate limiter runs before express.json so repeated requests are rejected before
// spending CPU/memory decoding bodies. express.json must precede the handler to
// populate req.body; its 32 KB cap keeps parsing bounded for this text form.
// The record is validated and saved before sending an email, so an email provider outage cannot discard a legitimate request that staff need to answer.
  app.post('/api/inquiries', limitInquiries, express.json({ limit: '32kb' }), async (req, res) => {
    const response = { message: 'Thank you! Your inquiry has been received.' };
    if (req.body?.website) return res.status(201).json(response);
    const { errors, data } = validate(req.body || {});
    if (Object.keys(errors).length) return res.status(400).json({ errors });
    if (!savePublicInquiry) return res.status(503).json({ message: 'Inquiry submission is unavailable in demo mode.' });
    try {
      const saved = await savePublicInquiry(data);
      if (saved === false) {
        res.set('Retry-After', '3600');
        return res.status(429).json({ message: 'Too many inquiries were submitted. Please try again later.' });
      }
      let emailStatus = 'not_sent';
      try {
        emailStatus = await sendInquiryReceipt({ ...data, inquiryNumber: saved?.inquiryNumber });
      } catch (mailError) {
        console.error('Inquiry receipt email failed:', mailError.code || mailError.name);
      }
      return res.status(201).json({ ...response, inquiryNumber: saved?.inquiryNumber, emailStatus });
    } catch (err) {
      console.error('Inquiry database error:', err.code || 'unknown');
      return res.status(503).json({ message: 'We could not save your inquiry right now. Please try again.' });
    }
  });

// The staff router creates a separate Express middleware stack for private pages and APIs.
// Shared cache, session, and body-parsing rules are attached once here so each later route receives the same baseline protections.
  const staff = express.Router();
  staff.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
// express-session turns the signed cookie into req.session state; the browser cookie contains only an opaque session ID.
// Production passes a PostgreSQL store so sessions survive restarts and are shared across instances; the cookie flags restrict script access and cross-site sending.
// resave:false avoids rewriting an unchanged session on every request, and saveUninitialized:false avoids storing anonymous sessions before login or form-token use.
  staff.use(session({
    name: cookieName,
    secret,
    ...(sessionStore ? { store: sessionStore } : {}),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: 8 * 60 * 60 * 1000 },
  }));
// Express's built-in urlencoded parser turns ordinary HTML form fields into req.body. extended:false keeps the form shape flat, and the byte limit bounds memory use.
// JSON APIs add express.json explicitly; multipart photo forms are not urlencoded and are handled by Multer in site-routes.js.
  staff.use(express.urlencoded({ extended: false, limit: '32kb' }));

// Treat the database as the authority for staff status on every request instead of trusting role data until the cookie expires.
// A disabled account, changed password/MFA secret, or changed role therefore invalidates an older session promptly.
  staff.use(async (req, res, next) => {
    const current = req.session.staff;
    if (current && !demoRoles) {
      if (current.userId) {
        const profile = await loadStaff?.(current.userId);
        if (!accountIsActive(profile) || profile.mfa_enabled || accountRole(profile) !== current.role) {
          delete req.session.staff;
          return next();
        }
      }
      const account = await findStaff(current.email);
      const validApplicant = current.role === 'applicant' && account?.role === 'user';
      const validStaff = current.role !== 'applicant' && account?.role === current.role && account?.mfa_secret &&
        account.mfa_secret === current.enrollment;
      if (!account || account.account_active === false || account.password_hash !== current.passwordHash ||
          (!validApplicant && !validStaff)) {
        delete req.session.staff;
      }
    }
    next();
  });

  function requireStaff(req, res, next) {
    if (!req.session.staff) {
      if (req.method === 'GET' && req.originalUrl === '/donor-impact') req.session.staffReturnTo = '/donor-impact';
      if (req.method === 'GET' && /^\/crm\/records\/[1-9][0-9]{0,9}$/.test(req.originalUrl)) {
        req.session.staffReturnTo = req.originalUrl;
      }
      return res.redirect(303, '/login');
    }
    next();
  }

  staff.get('/donor-impact', requireStaff, showHome);
  staff.get('/api/donor-impact', async (req, res) => {
    if (!req.session.staff) return res.status(401).json({ message: 'Sign in to view approved impact outcomes.' });
    res.set('Cache-Control', 'no-store');
    try {
      let results;
      if (portal) {
        results = (await portal.publicContent()).result || [];
      } else {
        const slugs = ['children-in-school', 'wash-stations', 'local-employees', 'microloans'];
        results = (initialContent.impact || []).map((item, index) => ({ slug: slugs[index], title: item.area, detail: item.result }));
      }
      let gifts = [];
      let giftsUnavailable = false;
      if (donorGifts && req.session.staff.email) {
        try { gifts = await donorGifts.forEmail(req.session.staff.email); }
        catch (giftError) {
          giftsUnavailable = true;
          console.error('Donor gift lookup failed:', giftError.code || giftError.name);
        }
      }
      res.json({ outcomes: normalizeOutcomes(results), gifts, giftsUnavailable });
    } catch (error) {
      console.error('Donor impact lookup failed:', error.code || error.name);
      res.status(503).json({ message: 'Approved impact outcomes are temporarily unavailable.' });
    }
  });

  function requireAdmin(req, res, next) {
    if (!req.session.staff) return res.redirect(303, '/login');
    if (req.session.staff.role !== 'admin') return res.status(403).send('Administrator access required.');
    next();
  }

  staff.get('/admin/donations', requireStaff, requireAdmin, async (req, res) => {
    const body = !donorGifts
      ? '<p>Gift entry is available when the site is connected to its database. Demo mode does not save donation records.</p>'
      : `<p>Enter gifts using the donor’s account email. Donors will see only records matching their signed-in email.</p>
        <form class="crm-form" method="post" action="/admin/donations">
          <input type="hidden" name="token" value="${escapeHtml(req.session.formToken)}">
          <label>Donor email<input name="email" type="email" maxlength="254" autocomplete="off" required></label>
          <label>Gift date<input name="date" type="date" required></label>
          <label>Amount<input name="amount" type="number" min="0.01" max="999999999999.99" step="0.01" required></label>
          <label>Currency<input name="currency" value="USD" pattern="[A-Za-z]{3}" maxlength="3" required></label>
          <label>Designated focus area<select name="pillar"><option value="">Not designated</option><option>Clean water, safe homes &amp; food</option><option>Education</option><option>Jobs &amp; livelihoods</option></select></label>
          <label>Project designation (optional)<input name="project" maxlength="240"></label>
          <p>Designations describe donor intent. They do not link a gift to a specific reported result.</p>
          <button class="dashboard-button" type="submit">Record gift</button>
        </form>`;
    let history = '';
    if (donorGifts) {
      try {
        const rows = await donorGifts.recent();
        history = `<h2>Recently recorded gifts</h2><ul class="site-items">${rows.map(row => `<li><span>${escapeHtml(row.donor_email)} · ${escapeHtml(row.gift_date)} · ${escapeHtml(row.amount)} ${escapeHtml(row.currency)}${row.pillar ? ` · ${escapeHtml(row.pillar)}` : ''}${row.project ? ` · ${escapeHtml(row.project)}` : ''}</span></li>`).join('') || '<li>No gifts recorded yet.</li>'}</ul>`;
      } catch (error) {
        console.error('Donor gift list failed:', error.code || error.name);
        history = '<p role="alert">Donation records are temporarily unavailable.</p>';
      }
    }
    res.set('Cache-Control', 'no-store').type('html').send(workspacePage(req, 'crm', 'Record donor gifts', body + history));
  });

  staff.post('/admin/donations', requireStaff, requireAdmin, requireFormToken, async (req, res) => {
    if (!donorGifts) return res.status(503).send('Gift entry is unavailable in demo mode.');
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const date = typeof req.body.date === 'string' ? req.body.date : '';
    const amount = typeof req.body.amount === 'string' ? Number(req.body.amount) : NaN;
    const currency = typeof req.body.currency === 'string' ? req.body.currency.trim().toUpperCase() : '';
    const pillar = typeof req.body.pillar === 'string' ? req.body.pillar.trim() : '';
    const project = typeof req.body.project === 'string' ? req.body.project.trim() : '';
    const validPillars = new Set(['', 'Clean water, safe homes & food', 'Education', 'Jobs & livelihoods']);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date ||
        !Number.isFinite(amount) || amount <= 0 || amount > 999999999999.99 ||
        !/^[A-Z]{3}$/.test(currency) || !validPillars.has(pillar) || project.length > 240) {
      return res.status(400).send('Enter a valid donor email, date, positive amount, three-letter currency, focus area, and project designation of at most 240 characters.');
    }
    try {
      await donorGifts.record({ email, date, amount: amount.toFixed(2), currency, pillar, project, recordedBy: req.session.staff.email });
      return res.redirect(303, '/admin/donations');
    } catch (error) {
      console.error('Donor gift write failed:', error.code || error.name);
      return res.status(503).send('The gift could not be recorded. Please check the database connection and try again.');
    }
  });

  function signedInDestination(account) {
    return dashboardSections(account.role).length ? '/admin' : '/';
  }

  function accountRole(account) {
    const role = account?.access_role ?? account?.role;
    const roles = {
      Admin: 'admin', Editor: 'editor', Viewer: 'viewer', Applicant: 'applicant', User: 'applicant',
      admin: 'admin', editor: 'editor', viewer: 'viewer', member: 'applicant', user: 'applicant',
    };
    return Object.hasOwn(roles, role) ? roles[role] : null;
  }

  function accountIsActive(account) {
    return account?.account_active === true;
  }

  function dashboardSections(role) {
    if (role === 'admin') return ['staff-access', 'crm', 'site-management', 'consent'];
    if (role === 'editor') return ['crm', 'site-management', 'consent'];
    if (role === 'viewer') return ['site-management'];
    return [];
  }

  function requireDashboard(req, res, next) {
    if (!dashboardSections(req.session.staff.role).length) return res.status(403).send('Staff dashboard access required.');
    next();
  }

  function requireFormToken(req, res, next) {
    if (!req.session.formToken || req.body?.token !== req.session.formToken) {
      return res.status(403).send('This form has expired. Reload the page and try again.');
    }
    next();
  }

  function requireApiFormToken(req, res, next) {
    if (!req.session.formToken || req.get('x-form-token') !== req.session.formToken) {
      return res.status(403).json({ message: 'This form has expired. Reload the page and try again.' });
    }
    next();
  }

  function canUseDemoLogin(req) {
    return demoRoles && process.env.NODE_ENV !== 'production' &&
      req.socket.remoteAddress === '127.0.0.1' &&
      /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.get('host') || '');
  }

  function browserSignature(account, expires) {
    return createHmac('sha256', secret)
      .update(JSON.stringify(['staff-mfa-browser-v1', expires, account.email, account.role, account.passwordHash, account.enrollment, account.browserProof]))
      .digest('base64url');
  }

  function isRememberedBrowser(req, account) {
    const prefix = rememberedBrowserCookie + '=';
    const cookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
    const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(cookie?.slice(prefix.length));
    if (!match || Number(match[1]) <= Date.now()) return false;
    return timingSafeEqual(Buffer.from(match[2]), Buffer.from(browserSignature(account, match[1])));
  }

  async function signIn(req, res, next, account, remember = false) {
    if (account.userId && recordSuccessfulLogin) {
      try {
        await recordSuccessfulLogin(account.userId);
      } catch (error) {
        console.error('Login audit write failed:', databaseErrorLabel(error));
        return renderLogin(req, res, 503, 'Sign in is temporarily unavailable. Please try again.');
      }
    }
    const destination = req.session.staffReturnTo === '/donor-impact'
      ? '/donor-impact'
      : (['admin', 'editor'].includes(account.role) && req.session.staffReturnTo) || signedInDestination(account);
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.staff = account;
      req.session.formToken = randomBytes(32).toString('hex');
      req.session.save(err => {
        if (err) return next(err);
        if (remember) {
          const expires = String(Date.now() + rememberBrowserMs);
          res.cookie(rememberedBrowserCookie, expires + '.' + browserSignature(account, expires), {
            httpOnly: true, sameSite: 'lax', secure: secureCookies, path: '/login', maxAge: rememberBrowserMs,
          });
        }
        res.redirect(303, destination);
      });
    });
  }
  function isLocalRequest(req) {
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  }

  function accountCreationAvailable(req) {
    return enableAccountCreation && !demoRoles && (process.env.NODE_ENV === 'production' || isLocalRequest(req));
  }

  function renderAccountCreation(req, res, status = 200, message = '') {
    req.session.formToken ??= randomBytes(32).toString('hex');
    res.status(status).send(staffPage('Create account', `
      <p>Create an Applicant account.</p>
      ${message ? '<p role="status">' + message + '</p>' : ''}
      <form class="staff-form" action="/create-account" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>First name <input type="text" name="first_name" autocomplete="given-name" maxlength="200" required></label>
        <label>Last name <input type="text" name="last_name" autocomplete="family-name" maxlength="200" required></label>
        <label>Email <input type="email" name="email" autocomplete="email" maxlength="254" required></label>
        <label>Password <input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>
        <div class="auth-actions"><button class="button" type="submit">Create account</button><a class="button button-outline" href="/login">Log in</a></div>
      </form>
      `));
  }

  const limitAccountCreation = limitAttempts(5);

  function renderLogin(req, res, status = 200, message = '') {
    req.session.formToken ??= randomBytes(32).toString('hex');
    res.status(status).send(staffPage('Log in', `
      ${message ? '<p role="alert">' + message + '</p>' : ''}
      <form class="staff-form" action="/login" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>Email <input type="email" name="email" autocomplete="username" maxlength="254" required></label>
        <label>Password <input type="password" name="password" autocomplete="current-password" maxlength="256" required></label>
        <div class="auth-actions"><button class="button" type="submit">Log in</button>${accountCreationAvailable(req) ? '<a class="button button-outline" href="/create-account">Create account</a>' : ''}</div>
      </form>
      ${canUseDemoLogin(req) ? `<form class="demo-login" method="post" action="/staff/demo-login">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <button class="button button-outline" type="submit">Demo admin</button>
      </form>` : ''}
`));
  }

  function renderTemporaryPassword(req, res, status = 200, message = '') {
    req.session.formToken ??= randomBytes(32).toString('hex');
    res.status(status).send(staffPage('Choose a new password', `
      <p>Your temporary password has been accepted. Choose a new password to continue.</p>
      ${message ? '<p role="alert">' + message + '</p>' : ''}
      <form class="staff-form" action="/login/temporary-password" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>New password <input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>
        <button class="button" type="submit">Save new password</button>
      </form>
    `));
  }

  function requirePasswordReset(req, res, next) {
    if (!req.session.pendingPasswordReset || req.session.pendingPasswordReset.expiresAt <= Date.now()) {
      delete req.session.pendingPasswordReset;
      return res.redirect(303, '/login');
    }
    next();
  }

  function beginTemporaryPasswordReset(req, res, next, account) {
    const returnTo = req.session.staffReturnTo;
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.pendingPasswordReset = {
        email: account.email,
        passwordHash: account.passwordHash,
        role: account.role,
        userId: account.userId,
        legacyUser: account.legacyUser,
        enrollment: account.enrollment,
        expiresAt: Date.now() + 5 * 60 * 1000,
      };
      if (returnTo) req.session.staffReturnTo = returnTo;
      req.session.formToken = randomBytes(32).toString('hex');
      req.session.save(err => err ? next(err) : res.redirect(303, '/login/temporary-password'));
    });
  }

  function continueSignIn(req, res, next, account) {
    if (account.role === 'applicant') return signIn(req, res, next, account);
    const needsSetup = !account.enrollment;
    if (needsSetup && !enrollStaff) {
      return renderLogin(req, res, 503, 'Authenticator setup is temporarily unavailable. Please try again later.');
    }
    if (!needsSetup && isRememberedBrowser(req, account)) return signIn(req, res, next, account);
    const returnTo = req.session.staffReturnTo;
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.pendingStaff = {
        ...account,
        ...(needsSetup ? { setupSecret: generateSecret() } : {}),
        expiresAt: Date.now() + 5 * 60 * 1000,
      };
      if (returnTo) req.session.staffReturnTo = returnTo;
      req.session.formToken = randomBytes(32).toString('hex');
      req.session.save(err => err ? next(err) : res.redirect(303, needsSetup ? '/login/mfa/setup' : '/login/mfa'));
    });
  }

// GET /login renders the form and ensures there is a session-bound CSRF token for its POST.
// It clears an unfinished MFA challenge and redirects already signed-in users to the page their role can access.
  staff.get('/login', (req, res) => {
    const fromField = req.query.from === 'field';
    if (req.session.staff) {
      const destination = fromField && ['admin', 'editor'].includes(req.session.staff.role)
        ? '/field/'
        : signedInDestination(req.session.staff);
      return res.redirect(303, destination);
    }
    if (fromField) req.session.staffReturnTo = '/field/';
    else if (req.session.staffReturnTo === '/field/') delete req.session.staffReturnTo;
    delete req.session.pendingStaff;
    delete req.session.pendingPasswordReset;
    const message = req.session.accountCreatedMessage || '';
    delete req.session.accountCreatedMessage;
    renderLogin(req, res, 200, message);
  });

// GET /create-account shows registration only when environment and request policy allow it.
// POST checks that policy again; hiding the link is only presentation, while the repeated server check is the security boundary.
  staff.get('/create-account', (req, res) => {
    if (!accountCreationAvailable(req)) return res.sendStatus(404);
    renderAccountCreation(req, res);
  });

// POST /create-account rate-limits registrations, validates the CSRF token, and repeats all important field checks on the server.
// Account creation writes the profile and password hash in one database transaction.
  staff.post('/create-account', limitAccountCreation, requireFormToken, async (req, res) => {
    if (!accountCreationAvailable(req) || !createAccount) return res.sendStatus(404);
    const firstName = typeof req.body.first_name === 'string' ? req.body.first_name.trim() : '';
    const lastName = typeof req.body.last_name === 'string' ? req.body.last_name.trim() : '';
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body.password;
    if (!firstName || firstName.length > 200 || !lastName || lastName.length > 200 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
        typeof password !== 'string' || password.length < 12 || password.length > 256) {
      return renderAccountCreation(req, res, 400, 'Enter first and last names, a valid email, and a password of 12–256 characters.');
    }
    try {
      await createAccount({ firstName, lastName, email, password });
      req.session.accountCreatedMessage = 'Your account is ready. Please log in.';
      return req.session.save(err => err ? next(err) : res.redirect(303, '/login'));
    } catch (err) {
      const code = databaseErrorLabel(err);
      console.error('Account creation failed:', {
        code,
        schema: err.schema,
        table: err.table,
        constraint: err.constraint,
      });
      if (err.code === '23505' || err.code === 'USER_ALREADY_REGISTERED') {
        req.session.accountCreatedMessage = 'If this email can be registered, you can log in now.';
        return req.session.save(saveError => saveError ? next(saveError) : res.redirect(303, '/login'));
      }
      const message =
        code === 'DB_TIMEOUT' || code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || code === 'ENOTFOUND' ? 'The database could not be reached. Check the database connection and try again.'
          : code === '42501' ? 'The database account is missing permission to create accounts.'
            : code === '42P01' || code === '3F000' ? 'The required database table or schema is missing. Ask an administrator to run the database setup.'
              : 'Could not create the account. Check the database setup.';
      return renderAccountCreation(req, res, 503, message);
    }
  });

// POST /login checks the form token and limits password attempts before querying the RDS account and profile tables.
// A valid password creates only a short-lived pending session; the user must enroll or verify MFA before receiving the full staff session.
  staff.post('/login', requireFormToken, limitAttempts(20), async (req, res, next) => {
    const { email, password } = req.body;
    const invalid = 'The email or password is incorrect.';
    if (typeof email !== 'string' || typeof password !== 'string' ||
        !email.trim() || email.length > 254 || !password || password.length > 256) {
      return renderLogin(req, res, 401, invalid);
    }

    const address = email.trim().toLowerCase();
    let profile;
    try {
      profile = await loadStaffByEmail?.(address);
    } catch (error) {
      console.error('Profile lookup failed:', databaseErrorLabel(error));
      return renderLogin(req, res, 503, 'Staff login is temporarily unavailable.');
    }
    let account;
    try {
      account = await findStaff(address);
    } catch (err) {
      console.error('Staff account lookup failed:', databaseErrorLabel(err));
      return renderLogin(req, res, 503, 'Staff login is temporarily unavailable.');
    }
    const passwordMatches = await verifyPassword(password, account?.password_hash ?? fallbackHash);
    if (!account || !passwordMatches || account.account_active === false) {
      return renderLogin(req, res, 401, invalid);
    }
    const role = profile ? accountRole(profile) : account.role === 'user' ? 'applicant' : account.role;
    const profileRoleMatches = role === 'applicant' ? account.role === 'user' : role === account.role;
    if ((profile && (!accountIsActive(profile) || profile.mfa_enabled)) || !role || !profileRoleMatches ||
        (role !== 'applicant' && !roles.includes(role))) {
      return renderLogin(req, res, 401, invalid);
    }
    const signedInAccount = {
      email: address,
      role,
      passwordHash: account.password_hash,
      enrollment: account.mfa_secret,
      ...(profile ? { userId: String(profile.user_id) } : {}),
      ...(!profile && role === 'applicant' ? { legacyUser: true } : {}),
    };
    if (account.password_reset_required) {
      if (!updateTemporaryPassword || !hashPassword) {
        return renderLogin(req, res, 503, 'Password setup is temporarily unavailable. Please try again later.');
      }
      return beginTemporaryPasswordReset(req, res, next, signedInAccount);
    }
    return continueSignIn(req, res, next, signedInAccount);
  });

  staff.get('/login/temporary-password', requirePasswordReset, (req, res) => renderTemporaryPassword(req, res));

  staff.post('/login/temporary-password', requirePasswordReset, requireFormToken, limitAttempts(8), async (req, res, next) => {
    const pending = req.session.pendingPasswordReset;
    const password = req.body.password;
    if (typeof password !== 'string' || password.length < 12 || password.length > 256) {
      return renderTemporaryPassword(req, res, 400, 'Choose a password of 12–256 characters.');
    }
    if (await verifyPassword(password, pending.passwordHash)) {
      return renderTemporaryPassword(req, res, 400, 'Choose a password different from the temporary password.');
    }
    try {
      const passwordHash = await hashPassword(password);
      const updated = await updateTemporaryPassword({
        email: pending.email,
        currentPasswordHash: pending.passwordHash,
        passwordHash,
      });
      if (!updated) {
        delete req.session.pendingPasswordReset;
        return renderLogin(req, res, 401, 'This account is no longer available. Please contact an administrator.');
      }
      delete req.session.pendingPasswordReset;
      return continueSignIn(req, res, next, { ...pending, passwordHash, expiresAt: undefined });
    } catch (error) {
      console.error('Temporary password update failed:', databaseErrorLabel(error));
      return renderTemporaryPassword(req, res, 503, 'The password could not be updated. Please try again.');
    }
  });

  function requirePendingStaff(req, res, next) {
    if (!req.session.pendingStaff || req.session.pendingStaff.expiresAt <= Date.now()) {
      delete req.session.pendingStaff;
      return res.redirect(303, '/login');
    }
    next();
  }

  function renderMfa(req, res, status = 200, message = '') {
    const demoSetup = demoRoles && demoAuthenticator ? `
      <details>
        <summary>Set up the demo authenticator</summary>
        <p>Scan this QR code or add a time-based entry with the setup key. The demo generates a fresh key each time it starts.</p>
        <img src="${demoAuthenticator.qr}" alt="QR code for the demo authenticator">
        <p>Setup key <code>${demoAuthenticator.seed}</code></p>
        <p><a href="${demoAuthenticator.uri.replaceAll('&', '&amp;')}">Open in authenticator app</a></p>
      </details>` : '';
    res.status(status).send(staffPage('Verify your sign-in', `
      ${message ? '<p role="alert">' + message + '</p>' : ''}
      <form class="staff-form" action="/login/mfa" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>Authenticator code <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="16" required></label>
        <label class="inquiry-check"><input type="checkbox" name="rememberBrowser" value="yes"> Remember this browser for 30 days</label>
        <button class="button" type="submit">Verify code</button>
        <a href="/login">Back to log in</a>
      </form>
      ${demoSetup}`));
  }

  async function renderMfaSetup(req, res, status = 200, message = '') {
    const { email, setupSecret } = req.session.pendingStaff;
    const qr = await QRCode.toDataURL(authenticatorUri(email, setupSecret), { width: 220, margin: 2 });
    res.status(status).send(staffPage('Set up your authenticator', `
      <p>Add this account to Google Authenticator, Microsoft Authenticator, or another authenticator app.</p>
      ${message ? '<p role="alert">' + message + '</p>' : ''}
      <ol>
        <li>Open your authenticator app and choose to add an account.</li>
        <li>Scan this QR code.</li>
        <li>Enter the six-digit code from the app below.</li>
      </ol>
      <img src="${qr}" width="220" height="220" style="max-width:100%;height:auto" alt="Scan with your authenticator app to add this account">
      <details><summary>Cannot scan the QR code?</summary>
        <p>Add a time-based account with this setup key:</p><p><code>${setupSecret}</code></p>
      </details>
      <form class="staff-form" action="/login/mfa/setup" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>Authenticator code <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="16" required></label>
        <label class="inquiry-check"><input type="checkbox" name="rememberBrowser" value="yes"> Remember this browser for 30 days</label>
        <button class="button" type="submit">Finish setup and sign in</button>
        <a href="/login">Back to log in</a>
      </form>`));
  }

  function requirePendingSetup(req, res, next) {
    if (!req.session.pendingStaff.setupSecret) return res.redirect(303, '/login/mfa');
    next();
  }

// GET /login/mfa renders the second-factor challenge only for a recent password-authenticated session.
// Accounts without an enrolled authenticator are redirected to setup instead of being shown a challenge that cannot succeed.
  staff.get('/login/mfa', requirePendingStaff, (req, res) =>
    req.session.pendingStaff.setupSecret ? res.redirect(303, '/login/mfa/setup') : renderMfa(req, res));
  const limitMfaAccount = limitAttempts(10, req => req.session.pendingStaff.email);
// GET /login/mfa/setup displays a QR code derived from the temporary setup secret in the pending session.
// Enrollment is not committed yet: the next POST proves that the authenticator actually scanned or entered the key correctly.
  staff.get('/login/mfa/setup', requirePendingStaff, requirePendingSetup, (req, res) => renderMfaSetup(req, res));
// POST /login/mfa/setup validates the first authenticator code, with both IP-level and per-account attempt limits.
// The enrollment service persists the encrypted secret and replay state; only after it succeeds does signIn create an authenticated session.
  staff.post('/login/mfa/setup', requirePendingStaff, requirePendingSetup, requireFormToken, limitAttempts(20), limitMfaAccount, async (req, res, next) => {
    const { expiresAt, setupSecret, ...account } = req.session.pendingStaff;
    let enrolled;
    try {
      enrolled = await enrollStaff(account, setupSecret, req.body.code);
    } catch (err) {
      console.error('Staff enrollment failed:', err.code || err.name);
      return renderMfaSetup(req, res, 503, 'Authenticator setup is temporarily unavailable. Please try again.');
    }
    if (!enrolled) return renderMfaSetup(req, res, 401, 'Check the code and try again. If your account changed, log in again.');
    return signIn(req, res, next, enrolled, req.body.rememberBrowser === 'yes');
  });
// POST /login/mfa checks the submitted time-based code against the current enrollment and last accepted time step.
// Rejecting a previously used step prevents replaying the same six-digit value; signIn regenerates the session ID after successful verification.
  staff.post('/login/mfa', requirePendingStaff, requireFormToken, limitAttempts(20), limitMfaAccount, async (req, res, next) => {
    if (req.session.pendingStaff.setupSecret) return res.redirect(303, '/login/mfa/setup');
    const { expiresAt, ...account } = req.session.pendingStaff;
    const { email, enrollment, passwordHash } = account;
    let role;
    try {
      role = await consumeStaffCode(email, enrollment, req.body.code, passwordHash);
    } catch (err) {
      console.error('Staff verification failed:', err.code || err.name);
      return renderMfa(req, res, 503, 'Staff verification is temporarily unavailable.');
    }
    if (!roles.includes(role) || role !== account.role) {
      return renderMfa(req, res, 401, 'Check that you selected the entry for this account, then wait for a fresh code and try again.');
    }
    return signIn(req, res, next, account, req.body.rememberBrowser === 'yes');
  });

// GET /session is the small JSON contract used by browser code to decide which staff controls to render.
// It returns role, allowed sections, and CSRF tokens only; credentials and MFA material stay in server-side session/database storage.
  staff.get('/session', async (req, res) => {
    req.session.formToken ??= randomBytes(32).toString('hex');
    if (!req.session.staff && canUseDemoLogin(req)) {
      return res.json({ signedIn: false, formToken: req.session.formToken, demoLoginToken: req.session.formToken });
    }
    let defaultLiteMode = false;
    if (req.session.staff?.email && accountPreferences) {
      try { defaultLiteMode = await accountPreferences.defaultLiteMode(req.session.staff.email); }
      catch (error) { console.error('Account preference lookup failed:', error.code || error.name); }
    }
    res.json(req.session.staff ? {
      signedIn: true,
      admin: req.session.staff.role === 'admin',
      role: req.session.staff.role,
      sections: dashboardSections(req.session.staff.role),
      formToken: req.session.formToken,
      defaultLiteMode,
      ...(demoRoles ? { demoRoles: ['admin', 'editor', 'viewer'] } : {}),
      logoutToken: req.session.formToken,
    } : { signedIn: false, formToken: req.session.formToken });
  });

  staff.post('/api/account/preferences', express.json({ limit: '8kb' }), requireApiFormToken, async (req, res) => {
    const account = req.session.staff;
    if (!account?.userId) return res.status(401).json({ message: 'Sign in to change account preferences.' });
    if (!accountPreferences) return res.status(503).json({ message: 'Account preferences are temporarily unavailable.' });
    if (typeof req.body?.defaultLiteMode !== 'boolean') {
      return res.status(400).json({ message: 'Choose whether Lite mode should be the default.' });
    }
    try {
      const defaultLiteMode = await accountPreferences.setDefaultLiteMode(account.email, req.body.defaultLiteMode);
      return res.json({ defaultLiteMode });
    } catch (error) {
      console.error('Account preference update failed:', error.code || error.name);
      return res.status(503).json({ message: 'Your account preference could not be saved.' });
    }
  });

  if (demoRoles) {
// POST /staff/demo-login is registered only in demo mode and then restricted to loopback traffic.
// The CSRF token protects the browser action, while the localhost check prevents this convenience account from becoming a remote production login.
    staff.post('/staff/demo-login', (req, res, next) => {
      if (!canUseDemoLogin(req)) return res.sendStatus(404);
      next();
    }, requireFormToken, (req, res, next) => {
      signIn(req, res, next, { email: demoEmail, role: 'admin' });
    });

// POST /staff/demo-role changes only the in-memory demo session so students can preview role-specific screens.
// The fixed role allow-list and conditional route registration ensure this cannot modify production accounts.
    staff.post('/staff/demo-role', requireStaff, requireFormToken, (req, res, next) => {
      const { role } = req.body;
      if (!['admin', 'editor', 'viewer'].includes(role)) return res.status(400).send('Choose a demo role.');
      req.session.staff.role = role;
      req.session.save(err => err ? next(err) : res.redirect(303, '/admin'));
    });
  }

// GET /staff is a compatibility alias for older links to the dashboard.
// Authentication and dashboard-role checks run before redirecting so an applicant or ordinary user cannot use the alias to reach staff tools.
  staff.get('/staff', requireStaff, requireDashboard, (req, res) => res.redirect(303, '/admin'));
// GET /admin assembles the dashboard from role-allowed sections and optional CRM, draft, and staff-directory summaries.
// Each summary is isolated in its own try/catch so a failed count does not prevent other dashboard areas from rendering.
  staff.get('/admin', requireStaff, requireDashboard, async (req, res) => {
    const allowedSections = dashboardSections(req.session.staff.role);
    let crmAttention;
    if (crm && allowedSections.includes('crm')) {
      try {
        crmAttention = await crm.attention(req.session.staff.email);
      } catch (error) {
        console.error('CRM attention counts unavailable:', error.code || error.name);
      }
    }
    let drafts;
    if (management && req.session.staff.role !== 'viewer') {
      try {
        drafts = await management.draftCount();
      } catch (error) {
        console.error('Draft count unavailable:', error.code || error.name);
      }
    }
    let directory = '';
    if (req.session.staff.role === 'admin') {
      const { email, page } = directoryFilters(req.query);
      const notice = req.session.staffNotice;
      delete req.session.staffNotice;
      let accounts = [];
      let unavailable = false;
      try {
        accounts = await staffDirectory.search(email, page);
      } catch (err) {
        console.error('Staff directory lookup failed:', err.code || err.name);
        unavailable = true;
      }
      directory = renderDirectory({ accounts, email, page, token: req.session.formToken, notice, unavailable });
    }
    res.send(renderDashboard({
      sections: allowedSections, account: req.session.staff, token: req.session.formToken,
      demo: demoRoles, crm: crmAttention, drafts, directory, reports: Boolean(reports),
    }));
  });
// POST /admin/staff/roles accepts a bounded batch of role assignments from the admin form.
// It validates aligned email/role arrays and duplicates before the directory service performs the database changes and protects the last administrator.
  staff.post('/admin/staff/roles', requireAdmin, requireFormToken, async (req, res) => {
    const emails = Array.isArray(req.body.email) ? req.body.email : [req.body.email];
    const roles = Array.isArray(req.body.role) ? req.body.role : [req.body.role];
    if (!emails.length || emails.length > pageSize || emails.length !== roles.length ||
        emails.some(email => typeof email !== 'string' || !email.trim() || email.length > 254) ||
        roles.some(role => !directoryRoles.includes(role)) ||
        new Set(emails.map(email => email.trim().toLowerCase())).size !== emails.length) {
      return res.status(400).send('Choose valid user accounts and roles.');
    }
    const changes = emails.map((email, index) => ({ email: email.trim().toLowerCase(), role: roles[index] }));
    const actor = req.session.staff;
    let notice;
    try {
      notice = await staffDirectory.changeRoles(actor, changes);
    } catch (err) {
      console.error('Staff role update failed:', err.code || err.name);
      return res.status(503).send('Staff roles are temporarily unavailable.');
    }
    if (notice === 'Roles updated.' && changes.some(change => change.email === actor.email && change.role !== 'admin')) {
      delete req.session.staff;
      return res.redirect(303, '/login');
    }
    req.session.staffNotice = notice;
    const filters = directoryFilters(req.body);
    res.redirect(303, directoryUrl(filters.email, filters.page));
  });
// POST /admin/staff/role handles the single-account role form using the same directory rules as bulk changes.
// If an administrator downgrades themselves, the current staff session is removed so stale permissions cannot remain active in that browser.
  staff.post('/admin/staff/role', requireAdmin, requireFormToken, async (req, res) => {
    const { email, role } = req.body;
    if (typeof email !== 'string' || !email.trim() || email.length > 254 || !directoryRoles.includes(role)) {
      return res.status(400).send('Choose a valid user account and role.');
    }
    const targetEmail = email.trim().toLowerCase();
    const actor = req.session.staff;
    let notice;
    try {
      notice = await staffDirectory.changeRole(actor, targetEmail, role);
    } catch (err) {
      console.error('Staff role update failed:', err.code || err.name);
      return res.status(503).send('Staff roles are temporarily unavailable.');
    }
    if (notice === 'Role updated.' && actor.email === targetEmail && role !== 'admin') {
      // Reauthenticate after changing one's own permissions; no stale staff session survives.
      delete req.session.staff;
      return res.redirect(303, '/login');
    }
    req.session.staffNotice = notice;
    const filters = directoryFilters(req.body);
    res.redirect(303, directoryUrl(filters.email, filters.page));
  });
// POST /api/field-reports is the field PWA's explicit sync endpoint; its JSON limit allows a compressed photo but caps memory per request.
// normalizeReport repeats device-side validation, and the client UUID lets the database treat retries as the same report instead of duplicates.
  staff.post('/api/field-reports', express.json({ limit: '2112kb' }), requireFormToken, async (req, res) => {
    const account = req.session.staff;
    if (!account?.userId || !['admin', 'editor'].includes(account.role)) {
      return res.status(403).json({ message: 'An active staff account is required.' });
    }
    const report = normalizeReport(req.body?.report);
    if (!report) return res.status(400).json({ message: 'Invalid field report.' });
    if (!reports) return res.sendStatus(503);
    try {
      if (!await reports.submit(account.userId, report)) return res.sendStatus(409);
      return res.json({ photoSaved: Boolean(report.payload.photo) });
    } catch (error) {
      console.error('Field report sync failed:', error.code || error.name);
      return res.sendStatus(503);
    }
  });

// GET /admin/field-reports/:id/photo returns a private attachment for the review interface, never a public image URL.
// Admin authorization, UUID validation, no-store, nosniff, and base64 decoding prevent accidental cache exposure or unsafe content interpretation.
  staff.get('/admin/field-reports/:id/photo', requireAdmin, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (!uuid.test(req.params.id)) return res.sendStatus(404);
    if (!reports) return res.sendStatus(503);
    try {
      const photo = await reports.photo(req.params.id);
      if (!photo) return res.sendStatus(404);
      return res.set('X-Content-Type-Options', 'nosniff').type('jpeg').send(Buffer.from(photo, 'base64'));
    } catch (error) {
      console.error('Field report photo failed:', error.code || error.name);
      return res.sendStatus(503);
    }
  });

// GET /admin/field-reports builds the review queue from pending records and offers only published business/project profiles as destinations.
// Stored text is HTML-escaped; viewing a record does not publish it, because approval is a separate state-changing POST.
  staff.get('/admin/field-reports', requireAdmin, async (req, res) => {
    if (!reports) return res.status(503).send('Field review requires a database connection.');
    try {
      const escape = value => String(value).replace(/[&<>"']/g, character =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
      const pending = await reports.pending();
      const profileOptions = portal ? (await portal.contentRows()).filter(row => row.published && ['business','project'].includes(row.kind)) : [];
      const cards = pending.map(({ id, payload }) => {
        const { project, date, notes, metrics, coordinates, entryType, consent } = payload;
        const metricLabels = { people: 'People served', employees: 'Employees', hours: 'Hours worked', revenue: 'Monthly revenue (SBD)' };
        const stats = Object.entries(metrics).map(([key, value]) =>
          `<div><dt>${escape(metricLabels[key] ?? key)}</dt><dd>${escape(value)}</dd></div>`).join('');
        return `<article class="review-card">
          <div class="review-record">
            <div class="review-card-heading"><h2>${escape(project)}</h2>
              <span class="review-badge${coordinates ? '' : ' review-badge-missing'}">${coordinates ? 'Pending review' : 'GPS missing'}</span></div>
            <p class="review-meta">${entryType === 'business' ? 'Business metrics' : 'Project visit'} · <time datetime="${escape(date)}">${escape(date)}</time></p>
            <dl class="review-metrics">${stats}</dl>
            <div class="review-notes"><h3>Private field notes</h3><p>${escape(notes || 'No notes recorded.')}</p></div>
            ${consent ? `<div class="review-notes"><h3>Private field photo</h3>
              <img class="review-photo" src="/admin/field-reports/${escape(id)}/photo" alt="Photo attached to field report" loading="lazy">
              <p>Consent recorded for ${escape(consent.names)} on <time datetime="${escape(consent.recordedAt)}">${escape(consent.recordedAt.slice(0, 10))}</time>.</p>
            </div>` : ''}
            ${coordinates ? `<p class="review-meta">GPS: ${escape(coordinates.lat)}, ${escape(coordinates.lng)}</p>` : ''}
          </div>
          <div class="review-public">
          ${coordinates ? `<h3>Publish to the impact map</h3>
          <form class="review-form" action="/admin/field-reports/${escape(id)}/approve" method="post">
            <input type="hidden" name="token" value="${escape(req.session.formToken)}">
            <label>Linked project or business <select name="contentId" required><option value="">Choose a published profile</option>${profileOptions.map(row=>`<option value="${escape(row.id)}">${escape(row.title)}</option>`).join('')}</select></label>
            <label>Public location name <input name="name" maxlength="160" required></label>
            <label>Public summary <textarea name="summary" maxlength="500" rows="3" required></textarea></label>
            <label class="review-clearance"><input type="checkbox" name="publicLocation" value="yes" required> This GPS location is cleared for public display.</label>
            <button type="submit" class="button">Approve and publish location</button>
          </form>` : '<h3>Location required</h3><p>This report has no GPS reading and cannot be published to the map.</p>'}
          </div>
        </article>`;
      }).join('');
      res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Review field reports | Solomon Rise &amp; Care Association</title><link rel="stylesheet" href="/styles.css"></head>
        <body class="review-page"><header class="review-header"><div class="container">
          <a href="/admin">← Back to dashboard</a><h1>Review field reports</h1>
        </div></header>
        <main class="container review-queue">
          ${cards || '<p class="review-empty">No reports are pending review.</p>'}
        </main></body></html>`);
    } catch (error) {
      console.error('Field report review failed:', error.code || error.name);
      res.status(503).send('Field review is temporarily unavailable.');
    }
  });

// POST /admin/field-reports/:id/approve requires an admin, CSRF token, valid profile and public details, plus explicit location clearance.
// The report service updates review status and creates its impact-map location atomically so neither side can be left half-published.
  staff.post('/admin/field-reports/:id/approve', requireAdmin, requireFormToken, async (req, res) => {
    const name = reportText(req.body.name, 160);
    const summary = reportText(req.body.summary, 500);
    if (!uuid.test(req.params.id) || !name || !summary || !/^[1-9]\d{0,18}$/.test(req.body.contentId || '') || req.body.publicLocation !== 'yes') {
      return res.status(400).send('Public details and location clearance are required.');
    }
    if (!reports) return res.sendStatus(503);
    try {
      if (!await reports.approve(req.params.id, { name, summary, contentId:req.body.contentId })) return res.sendStatus(409);
      return res.redirect(303, '/admin/field-reports');
    } catch (error) {
      console.error('Field report approval failed:', error.code || error.name);
      return res.sendStatus(503);
    }
  });
// GET /admin/metrics exposes the required account-count metric only to administrators.
// Errors are reduced to a generic response instead of returning driver messages or database details to the browser.
  staff.get('/admin/metrics', requireStaff, requireAdmin, async (req, res) => {
    try {
      res.json({ accountCount: await countAccounts() });
    } catch {
      res.status(503).json({ error: 'Account count is temporarily unavailable.' });
    }
  });
// POST /staff/logout changes authentication state, so it is intentionally not a GET link.
// Destroying the server-side session and clearing its cookie removes the RDS-backed app session.
  staff.post('/staff/logout', requireStaff, requireFormToken, (req, res, next) => {
    req.session.destroy(err => {
      if (err) return next(err);
      res.clearCookie(cookieName, { httpOnly: true, sameSite: 'lax', secure: secureCookies });
      res.redirect(303, '/');
    });
  });

  staff.use('/db-test', requireStaff, requireAdmin);
// GET /db-test is an administrator-only diagnostic for the active Knex connection.
// It returns a timestamp on success and a generic unavailable message on failure; raw connection data is never sent to the page.
  staff.get('/db-test', async (req, res) => {
    try {
      const result = await checkDatabase();
      res.send('Database connected! Time: ' + result.rows[0].now);
    } catch {
      res.status(503).send('Database connection unavailable.');
    }
  });

  function workspacePage(req, active, title, body) {
    return renderWorkspace({
      active, title, body, demo: demoRoles, account: req.session.staff,
      sections: dashboardSections(req.session.staff.role), token: req.session.formToken,
    });
  }
  if (crm) registerCrmRoutes(staff, { crm, workspacePage, requireStaff, requireAdmin, requireFormToken });
  registerAiRoutes(staff, { ai, workspacePage, requireStaff, requireFormToken });
  registerAdminRecordRoutes(staff, { records, workspacePage, requireStaff, requireAdmin, requireFormToken });
  if (management) registerSiteRoutes(staff, { management, workspacePage, requireStaff, requireFormToken });
  if (portal) {
// Install a separate, size-limited JSON parser for the staff API subtree. Ordinary forms were parsed earlier by urlencoded middleware; photo forms use Multer.
// Keeping JSON parsing scoped here avoids treating arbitrary page requests as API payloads and bounds request memory.
    staff.use(express.json({ limit: '64kb' }));
// GET /admin/project-board and its legacy aliases return the staff application's empty HTML mount point.
// admin.js fetches actual JSON only after this role check, keeping page navigation separate from the content/application API.
    staff.get(['/admin/project-board', '/admin/site-content', '/admin/applications'], requireStaff, (req, res) => {
      if (!['admin', 'editor'].includes(req.session.staff.role)) return res.status(403).send('Staff reviewer access is required.');
      req.session.formToken ??= randomBytes(32).toString('hex');
      const applicationsPage = req.path === '/admin/applications';
      const title = applicationsPage ? 'Student applications' : 'Public site content';
      const navigation = applicationsPage ? '' : require('./server/site-navigation').siteNavigation('content');
      res.type('html').send(workspacePage(req, applicationsPage ? 'applications' : 'site-management', title, navigation + '<div id="admin-app"></div><script src="/admin.js" defer></script>'));
    });
    mountPortalRoutes(staff, { portal, management, createApplicant, csrf: requireApiFormToken });
  }
  app.use(staff);
  app.use((err, req, res, next) => {
    console.error('Request failed:', err.code || err.name);
    if (res.headersSent) return next(err);
    res.status(503).send('This service is temporarily unavailable. Please try again.');
  });
  return app;
}

async function startServer() {
  const port = process.env.PORT || 3000;
  if (process.argv.includes('--demo')) {
    if (process.env.NODE_ENV === 'production') throw new Error('Demo login is available only for local development.');
    const email = demoEmail;
    const password = randomBytes(12).toString('hex');
    const seed = generateSecret();
    const uri = authenticatorUri(email, seed, 'SR&C Demo');
    const qr = await QRCode.toDataURL(uri, { scale: 5 });
    const account = { role: 'admin', password_hash: await hashPassword(password), mfa_secret: seed };
    let lastStep = -1;
    const demoAccounts = new Map([
      [email, account],
      ['editor@example.test', { role: 'editor' }],
      ['viewer@example.test', { role: 'viewer' }],
      ['user@example.test', { role: 'user' }],
    ]);
    const app = createApp({
      crm: createDemoCrm(demoAccounts),
      management: demoManagement(),
      findStaff: async address => address === email ? account : undefined,
      consumeStaffCode: async (address, enrollment, code) => {
        const step = matchStep(seed, code);
        if (address !== email || enrollment !== seed || step === null || step <= lastStep) return;
        lastStep = step;
        return account.role;
      },
      staffDirectory: {
        search: async (query, page) => Array.from(demoAccounts, ([address, staffAccount]) => ({
          email: address, role: staffAccount.role, enrolled: Boolean(staffAccount.mfa_secret),
        })).filter(row => row.email.includes(query)).slice((page - 1) * pageSize, page * pageSize + 1),
        changeRoles: async (actor, changes) => {
          if (changes.some(change => !demoAccounts.has(change.email))) return 'User account not found.';
          if (changes.some(change => change.email === email && change.role !== 'admin')) {
            return 'Keep the demo login as admin and use Profile to preview other roles.';
          }
          let updated = false;
          for (const change of changes) {
            const target = demoAccounts.get(change.email);
            if (target.role !== change.role) updated = true;
            target.role = change.role;
          }
          return updated ? 'Roles updated.' : 'No role changes to save.';
        },
        changeRole: async (actor, address, role) => {
          const target = demoAccounts.get(address);
          if (!target) return 'User account not found.';
          if (address === email && role !== 'admin') return 'Keep the demo login as admin and use Profile to preview other roles.';
          if (target.role === role) return 'That role is already assigned.';
          target.role = role;
          return 'Role updated.';
        },
      },
      countAccounts: async () => demoAccounts.size,
      checkDatabase: async () => { throw new Error('Demo mode has no database connection.'); },
      secret: randomBytes(32).toString('hex'),
      demoRoles: true,
      demoAuthenticator: { seed, uri, qr },
    });
    app.listen(port, '127.0.0.1', () => {
      console.log(`Demo login: http://127.0.0.1:${port}/login\nEmail: ${email}\nPassword: ${password}\nAuthenticator setup key: ${seed}`);
    });
    return;
  }

  const knex = createDatabase();
  // The long-lived Knex instance is shared by application repositories and
  // transaction helpers. Each domain module still owns its own query rules,
  // which keeps routes focused on HTTP input/output and centralizes data
  // integrity decisions instead of duplicating SQL in handlers.
  const production = process.env.NODE_ENV === 'production';
  const sessionSecret = process.env.SESSION_SECRET;
  if (production && (!sessionSecret || Buffer.byteLength(sessionSecret) < 32)) {
    await knex.destroy();
    throw new Error('Production requires SESSION_SECRET with at least 32 bytes of random data.');
  }
  const upstreamDatabase = createDatabase(true);
  const profileAccounts = await knex.schema.withSchema('srca').hasTable('users');
  const profiles = (db = knex) => db.withSchema('srca').table('users');
  const crm = createCrm(knex);
  const donorGifts = require('./server/donor-gifts').createDonorGifts(knex);
  const accountPreferences = require('./server/account-preferences').createAccountPreferences(knex);
  startCrmMail(knex);
  const createApplicant = async ({ firstName, lastName, email, password }) => {
    if (!profileAccounts) throw new Error('The srca.users profile table is missing.');
    const passwordHash = await hashPassword(password);
    try {
      return await knex.transaction(async trx => {
        // Serialize account creation and staff provisioning so normalized email
        // checks cannot race and claim an existing SR&C profile.
        await trx.raw('SELECT pg_advisory_xact_lock(684203127)');
        const existingProfile = await trx.withSchema('srca').table('users')
          .whereRaw('lower(email) = ?', [email]).forUpdate().first('user_id');
        const existingAccount = await trx('staff_accounts')
          .whereRaw('lower(email) = ?', [email]).forUpdate().first('email');
        if (existingProfile || existingAccount) {
          const duplicate = new Error('An account already exists for this email.');
          duplicate.code = 'USER_ALREADY_REGISTERED';
          throw duplicate;
        }
        const { rows } = await trx.raw("SELECT set_config('srca.actor_user_id', user_id::text, true) AS actor FROM srca.users WHERE email = 'system@srca.invalid' AND user_type = 'SRCA Staff' AND account_active = false ORDER BY user_id LIMIT 1");
        if (!rows.length) throw new Error('SR&C system audit user is missing.');
        const [profile] = await trx.withSchema('srca').table('users').insert({
          first_name: firstName, last_name: lastName, email,
          access_role: 'Applicant', account_active: true, user_type: 'Student',
        }).returning('user_id');
        await trx('staff_accounts').insert({
          email, role: 'user', password_hash: passwordHash, account_active: true, password_reset_required: false,
        });
        return { user_id: String(profile.user_id), email, passwordHash };
      });
    } catch (err) {
      if (err.code === '23505') err.code = 'USER_ALREADY_REGISTERED';
      throw err;
    }
  };
  const ai = createAiAssistance({ db: knex, fieldDb: upstreamDatabase, management: databaseManagement(knex), profileAccounts });
  const app = createApp({
    crm,
    donorGifts,
    accountPreferences,
    ai,
    records: createAdminRecords({db:knex,fieldDb:upstreamDatabase,profileAccounts,createAccount:createApplicant,hashPassword}),
    reports: fieldReports(upstreamDatabase),
    loadImpactLocations: () => listImpactLocations(upstreamDatabase),
    ...(profileAccounts ? { loadStaffByEmail: email => profiles().whereRaw('lower(email) = ?', [email]).first() } : {}),
    management: databaseManagement(knex),
    portal: createPortalRepository(knex),
    createApplicant,
    staffDirectory: createStaffDirectory(knex, profileAccounts),
    enrollStaff: createStaffEnrollment(knex, profileAccounts),
    savePublicInquiry: data => saveInquiry(knex, data, id => ai.capture(id)),
    findStaff: email => knex('staff_accounts').where({ email }).first('role', 'password_hash', 'mfa_secret', 'mfa_last_step', 'account_active', 'password_reset_required'),
    consumeStaffCode: async (email, enrollment, code, passwordHash) => {
      const step = matchStep(decryptSecret(enrollment, provisioningKey(), email), code);
      if (step === null) return;
      const [account] = await knex('staff_accounts')
        .where({ email, mfa_secret: enrollment, password_hash: passwordHash, account_active:true })
        .where(query => query.whereNull('mfa_last_step').orWhere('mfa_last_step', '<', step))
        .update({ mfa_last_step: step }, ['role']);
      return account?.role;
    },
    countAccounts: async () => {
      if (profileAccounts) {
        const { rows: [{ total }] } = await knex.raw(`
          SELECT count(*) AS total FROM (
            SELECT lower(email) AS email FROM staff_accounts
            UNION
            SELECT lower(email) AS email FROM srca.users
            WHERE lower(email) <> 'system@srca.invalid'
          ) AS website_accounts
        `);
        return Number(total);
      }
      const { total } = await knex('staff_accounts').count({ total: '*' }).first();
      return Number(total);
    },
    loadStaff: userId => knex.withSchema('srca').table('users').where({ user_id: userId }).first(),
    checkDatabase: () => knex.raw('select now()'),
    recordSuccessfulLogin: async userId => {
      await knex.transaction(async trx => {
        await trx.raw("SELECT set_config('srca.actor_user_id', ?, true)", [String(userId)]);
        const updated = await trx.withSchema('srca').table('users').where({ user_id: userId, account_active: true })
          .update({ last_login_at: trx.fn.now() }).returning('user_id');
        if (!updated.length) throw new Error('Account is no longer active.');
      });
    },
    updateTemporaryPassword: async ({ email, currentPasswordHash, passwordHash }) => knex.transaction(async trx => {
      const account = await trx('staff_accounts').where({
        email, password_hash: currentPasswordHash, password_reset_required: true, account_active: true,
      }).forUpdate().first('role');
      if (!account) return false;
      const profile = profileAccounts && await profiles(trx)
        .whereRaw('lower(email) = ?', [email]).forUpdate()
        .first('user_id', 'access_role', 'account_active', 'mfa_enabled');
      if (profile) {
        const role = {
          Admin: 'admin', Editor: 'editor', Viewer: 'viewer', Applicant: 'applicant', User: 'applicant',
          admin: 'admin', editor: 'editor', viewer: 'viewer', member: 'applicant', user: 'applicant',
        }[profile.access_role] || null;
        if (profile.account_active !== true || profile.mfa_enabled ||
            (role === 'applicant' ? account.role !== 'user' : role !== account.role)) return false;
      }
      const updated = await trx('staff_accounts').where({
        email, password_hash: currentPasswordHash, password_reset_required: true, account_active: true,
      }).update({ password_hash: passwordHash, password_reset_required: false }).returning('email');
      return updated.length > 0;
    }),
    sessionStore: production ? new (require('./server/postgres-session-store'))(knex) : undefined,
    createAccount: createApplicant,
    hashPassword,
    enableAccountCreation: profileAccounts,
    secret: sessionSecret || randomBytes(32).toString('hex'),
    secureCookies: production,
  });
  app.listen(port, () => console.log(`Server running on port ${port}`));
}

if (require.main === module) {
  startServer().catch(err => {
    console.error(err.message);
    process.exitCode = 1;
  });
}

module.exports = { createApp, createDatabase, hashPassword };
