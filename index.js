require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('node:path');
const { readFile } = require('node:fs/promises');
const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const createKnex = require('knex');
const adminDrafts = require('./admin-drafts');
const renderAttention = require('./admin-attention');
const { validate, saveInquiry } = require('./server/inquiries');
const { listImpactLocations, demoLocations } = require('./server/impact-map');
const { fieldReports, normalizeReport, uuid, text: reportText } = require('./server/field-reports');
const databaseSsl = require('./server/database-ssl');
const supabaseAuth = require('./server/supabase-auth');

const deriveKey = promisify(scrypt);
const fallbackHash = '0'.repeat(32) + ':' + '0'.repeat(128);
const cookieName = 'srca.sid';

function createDatabase() {
  const connectionString = process.env.SUPABASE_DB_URL;
  if (!connectionString) throw new Error('Set SUPABASE_DB_URL to your Supabase PostgreSQL connection string.');
  return createKnex({
    client: 'pg',
    connection: {
      connectionString,
      ssl: databaseSsl(),
      connectionTimeoutMillis: 3000,
    },
    acquireConnectionTimeout: 5000,
  });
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
  <title>${title} | SRCA</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="site-header"><div class="container header-inner">
    <a class="brand" href="/"><img src="/images/srca-logo.png" alt=""><span>Solomon Rise &amp; Care Association</span></a>
  </div></header>
  <main class="section login-notice"><div class="container narrow">
    <h1>${title}</h1>
    <div class="contact-box">${content}</div>
  </div></main>
</body>
</html>`;
}

function createApp({ findStaff, authenticateWithSupabase, refreshSupabaseSession, signOutSupabase, loadStaff, loadStaffByAuthId, countAccounts, checkDatabase, createAccount, recordSuccessfulLogin, sessionStore, savePublicInquiry, loadImpactLocations, reports, secret, secureCookies = false, demoRoles = false, enableAccountCreation = false }) {
  const app = express();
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

  const showHome = (req, res) => res.sendFile(path.join(__dirname, 'index.html'));
  app.get(['/', '/index.html'], showHome);
  for (const asset of ['styles.css', 'content.js', 'app.js', 'inquiry-form.js']) {
    app.get('/' + asset, (req, res) => res.sendFile(path.join(__dirname, asset)));
  }
  app.use('/images', express.static(path.join(__dirname, 'images')));
  app.use('/impact-map', express.static(path.join(__dirname, 'impact-map')));
  app.get('/api/impact-locations', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (demoRoles) return res.json({ demo: true, locations: demoLocations });
      if (!loadImpactLocations) return res.status(503).json({ message: 'Impact locations are temporarily unavailable.' });
      res.json({ locations: await loadImpactLocations() });
    } catch (error) {
      console.error('Impact location lookup failed:', error.code || error.name);
      res.status(503).json({ message: 'Impact locations are temporarily unavailable.' });
    }
  });

  app.get(/^\/field$/, (req, res) => res.redirect(307, '/field/'));
  app.use('/field', express.static(path.join(__dirname, 'field')));

  app.post('/api/inquiries', express.json({ limit: '32kb' }), async (req, res) => {
    const { errors, data } = validate(req.body || {});
    if (Object.keys(errors).length) return res.status(400).json({ errors });
    if (!savePublicInquiry) return res.status(503).json({ message: 'Inquiry submission is unavailable in demo mode.' });
    try {
      await savePublicInquiry(data);
      return res.status(201).json({ message: 'Thank you! Your inquiry has been received.' });
    } catch (err) {
      console.error('Inquiry database error:', err.code || 'unknown');
      return res.status(503).json({ message: 'We could not save your inquiry right now. Please try again.' });
    }
  });

  const staff = express.Router();
  staff.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  staff.use(session({
    name: cookieName,
    secret,
    ...(sessionStore ? { store: sessionStore } : {}),
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: 8 * 60 * 60 * 1000 },
  }));
  staff.use(express.urlencoded({ extended: false, limit: '4kb' }));

  function requireStaff(req, res, next) {
    if (!req.session.staff) return res.redirect(303, '/login');
    const continueWithAccount = () => {
      if (!loadStaff || !req.session.staff.userId) return next();
      loadStaff(req.session.staff.userId).then(account => {
      const role = accountRole(account);
      if (!account || account.account_active !== true || account.mfa_enabled || !role) {
        return req.session.destroy(err => err ? next(err) : res.redirect(303, '/login'));
      }
      req.session.staff.role = role;
      next();
      }).catch(next);
    };
    const authSession = req.session.staff.supabaseAuth;
    if (!authSession || !refreshSupabaseSession || authSession.expiresAt * 1000 > Date.now() + 60_000) {
      return continueWithAccount();
    }
    refreshSupabaseSession(authSession.refreshToken).then(result => {
      const refreshed = result.data?.session;
      if (result.error || !refreshed) {
        return req.session.destroy(err => err ? next(err) : res.redirect(303, '/login'));
      }
      req.session.staff.supabaseAuth = {
        accessToken: refreshed.access_token,
        refreshToken: refreshed.refresh_token,
        expiresAt: refreshed.expires_at || Math.floor(Date.now() / 1000) + refreshed.expires_in,
      };
      req.session.save(err => err ? next(err) : continueWithAccount());
    }).catch(next);
  }

  function requireAdmin(req, res, next) {
    if (!req.session.staff) return res.redirect(303, '/login');
    if (req.session.staff.role !== 'admin') return res.status(403).send('Administrator access required.');
    next();
  }

  function signedInDestination(account) {
    return dashboardSections(account.role).length ? '/admin' : '/';
  }

  function accountRole(account) {
    const role = account?.access_role ?? account?.role;
    const roles = {
      Admin: 'admin', Editor: 'editor', Viewer: 'viewer', Applicant: 'applicant',
      admin: 'admin', editor: 'editor', viewer: 'viewer', member: 'applicant',
    };
    return Object.hasOwn(roles, role) ? roles[role] : null;
  }

  function accountIsActive(account) {
    return account?.account_active === true || (!isProduction() && account?.account_active === undefined);
  }

  function dashboardSections(role) {
    if (role === 'admin') return ['staff-access', 'crm', 'site-management', 'consent'];
    if (demoRoles && role === 'editor') return ['crm', 'site-management', 'consent'];
    if (demoRoles && role === 'viewer') return ['site-management'];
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

  function isLocalRequest(req) {
    return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  }

  function accountCreationAvailable(req) {
    return enableAccountCreation && !demoRoles && (process.env.NODE_ENV === 'production' || isLocalRequest(req));
  }

  function renderAccountCreation(req, res, status = 200, message = '') {
    req.session.formToken ??= randomBytes(32).toString('hex');
    const isProduction = process.env.NODE_ENV === 'production';
    res.status(status).send(staffPage('Create account', `
      <p>Create an Applicant account. Confirm your email to log in.</p>
      ${message ? '<p role="status">' + message + '</p>' : ''}
      <form class="staff-form" action="/create-account" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>First name <input type="text" name="first_name" autocomplete="given-name" maxlength="200" required></label>
        <label>Last name <input type="text" name="last_name" autocomplete="family-name" maxlength="200" required></label>
        <label>Email <input type="email" name="email" autocomplete="email" maxlength="254" required></label>
        <label>Password <input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="256" required></label>
        <button class="button" type="submit">Create account</button>
      </form>
      <p><a href="/login">Back to log in</a></p>`));
  }

  function createRateLimiter({ limit, windowMs }) {
    const attempts = new Map();
    return (req, res, next) => {
      const key = req.ip || req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      let entry = attempts.get(key);
      if (!entry || entry.until <= now) {
        entry = { count: 0, until: now + windowMs };
        attempts.set(key, entry);
      }
      if (entry.count >= limit) {
        res.set('Retry-After', String(Math.max(1, Math.ceil((entry.until - now) / 1000))));
        return res.status(429).send('Too many attempts. Please wait and try again.');
      }
      entry.count += 1;
      if (attempts.size > 5000) {
        for (const [savedKey, savedEntry] of attempts) if (savedEntry.until <= now) attempts.delete(savedKey);
      }
      next();
    };
  }
  const limitLogins = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });
  const limitAccountCreation = createRateLimiter({ limit: 5, windowMs: 60 * 60 * 1000 });

  function renderLogin(req, res, status = 200, message = '') {
    req.session.formToken ??= randomBytes(32).toString('hex');
    res.status(status).send(staffPage('Log in', `
      ${message ? '<p role="alert">' + message + '</p>' : ''}
      <form class="staff-form" action="/login" method="post">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <label>Email <input type="email" name="email" autocomplete="username" maxlength="254" required></label>
        <label>Password <input type="password" name="password" autocomplete="current-password" maxlength="256" required></label>
        <button class="button" type="submit">Log in</button>
      </form>
      ${accountCreationAvailable(req) ? '<p><a class="button" href="/create-account">Create account</a></p>' : ''}`));
  }

  staff.get('/login', (req, res) => {
    if (req.session.staff) return res.redirect(303, signedInDestination(req.session.staff));
    renderLogin(req, res);
  });

  staff.get('/create-account', (req, res) => {
    if (!accountCreationAvailable(req)) return res.sendStatus(404);
    renderAccountCreation(req, res);
  });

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
      const message = 'If this email can be registered, the account is ready. You can log in now.';
      return renderAccountCreation(req, res, 201, message);
    } catch (err) {
      const code = databaseErrorLabel(err);
      console.error('Account creation failed:', code);
      if (err.code === '23505' || err.code === 'USER_ALREADY_REGISTERED') {
        return renderAccountCreation(req, res, 201, 'If this email can be registered, the account is ready. You can log in now.');
      }
      const message =
        code === 'DB_TIMEOUT' || code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || code === 'ENOTFOUND' ? 'The database could not be reached. Check the Supabase database connection and try again.'
          : code === '42501' ? 'The database account is missing permission to create accounts.'
            : code === '42P01' || code === '3F000' ? 'The required database table or schema is missing. Ask an administrator to run the database setup.'
              : 'Could not create the account. Check Supabase Auth and database setup.';
      return renderAccountCreation(req, res, 503, message);
    }
  });

  function isProduction() {
    return process.env.NODE_ENV === 'production';
  }

  staff.post('/login', limitLogins, requireFormToken, async (req, res, next) => {
    const { email, password } = req.body;
    const invalid = 'The email or password is incorrect.';
    if (typeof email !== 'string' || typeof password !== 'string' ||
        !email.trim() || email.length > 254 || !password || password.length > 256) {
      return renderLogin(req, res, 401, invalid);
    }

    let account;
    let authSession = null;
    if (authenticateWithSupabase) {
      try {
        const result = await authenticateWithSupabase(email.trim().toLowerCase(), password);
        if (result.error || !result.data?.user || !result.data?.session) {
          if (result.error && (result.error.status >= 500 || result.error.name === 'AuthRetryableFetchError')) {
            console.error('Supabase sign-in failed:', databaseErrorLabel(result.error));
            return renderLogin(req, res, 503, 'Sign in is temporarily unavailable. Please try again.');
          }
          return renderLogin(req, res, 401, invalid);
        }
        account = await loadStaffByAuthId(result.data.user.id);
        authSession = {
          accessToken: result.data.session.access_token,
          refreshToken: result.data.session.refresh_token,
          expiresAt: result.data.session.expires_at || Math.floor(Date.now() / 1000) + result.data.session.expires_in,
        };
      } catch (err) {
        console.error('Supabase sign-in failed:', databaseErrorLabel(err));
        return renderLogin(req, res, 503, 'Sign in is temporarily unavailable. Please try again.');
      }
    } else {
      try {
        account = await findStaff(email.trim().toLowerCase());
      } catch (err) {
        console.error('Staff account lookup failed:', databaseErrorLabel(err));
        return renderLogin(req, res, 503, 'Staff login is temporarily unavailable.');
      }
    }
    const validPassword = authenticateWithSupabase
      ? Boolean(account)
      : await verifyPassword(password, account?.password_hash ?? fallbackHash);
    const role = accountRole(account);
    if (!account || !accountIsActive(account) || account.mfa_enabled || !role || !validPassword) {
      return renderLogin(req, res, 401, invalid);
    }

    if (recordSuccessfulLogin && account.user_id != null) {
      try {
        await recordSuccessfulLogin(account.user_id);
      } catch (err) {
        console.error('Login audit write failed:', databaseErrorLabel(err));
        return renderLogin(req, res, 503, 'Sign in is temporarily unavailable. Please try again.');
      }
    }

    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.staff = {
        userId: account.user_id == null ? null : String(account.user_id),
        role,
        ...(authSession ? { supabaseAuth: authSession } : {}),
      };
      req.session.formToken = randomBytes(32).toString('hex');
      req.session.save(err => err ? next(err) : res.redirect(303, signedInDestination(req.session.staff)));
    });
  });

  staff.get('/session', async (req, res, next) => {
    if (req.session.staff && loadStaff && req.session.staff.userId) {
      try {
        const account = await loadStaff(req.session.staff.userId);
        const role = accountRole(account);
        if (!account || account.account_active !== true || account.mfa_enabled || !role) {
          return req.session.destroy(err => err ? next(err) : res.json({ signedIn: false }));
        }
        req.session.staff.role = role;
      } catch (err) {
        return next(err);
      }
    }
    res.json(req.session.staff ? {
      signedIn: true,
      admin: req.session.staff.role === 'admin',
      role: req.session.staff.role,
      sections: dashboardSections(req.session.staff.role),
      ...(demoRoles ? { demoRoles: ['admin', 'editor', 'viewer'] } : {}),
      logoutToken: req.session.formToken,
    } : { signedIn: false });
  });

  if (demoRoles) {
    staff.post('/staff/demo-role', requireStaff, requireFormToken, (req, res, next) => {
      const { role } = req.body;
      if (!['admin', 'editor', 'viewer'].includes(role)) return res.status(400).send('Choose a demo role.');
      req.session.staff.role = role;
      req.session.save(err => err ? next(err) : res.redirect(303, '/admin'));
    });
  }

  staff.get('/staff', requireStaff, requireDashboard, (req, res) => res.redirect(303, '/admin'));
  staff.get('/admin', requireStaff, requireDashboard, async (req, res) => {
    const template = await readFile(path.join(__dirname, 'index.html'), 'utf8');
    const allowedSections = dashboardSections(req.session.staff.role);
    const attention = renderAttention(allowedSections, demoRoles);
    const sections = allowedSections.map(id => adminDrafts[id]).join('\n');
    res.send(template
      .replace('<title>SRCA | Solomon Rise &amp; Care Association</title>', '<title>Admin dashboard | SRCA</title>')
      .replace('<div id="site"></div>', () => `<div id="site">${attention}${req.session.staff.role === 'admin' && reports ? '<div class="container"><a class="button" href="/admin/field-reports">Review field reports</a></div>' : ''}${sections}</div>`));
  });
  staff.post('/api/field-reports', express.json({ limit: '8kb' }), requireFormToken, async (req, res) => {
    const account = req.session.staff;
    if (!account?.userId || !['admin', 'editor'].includes(account.role)) {
      return res.status(403).json({ message: 'An active staff account is required.' });
    }
    const report = normalizeReport(req.body?.report);
    if (!report) return res.status(400).json({ message: 'Invalid field report.' });
    if (!reports) return res.sendStatus(503);
    try {
      return res.sendStatus(await reports.submit(account.userId, report) ? 200 : 409);
    } catch (error) {
      console.error('Field report sync failed:', error.code || error.name);
      return res.sendStatus(503);
    }
  });

  staff.get('/admin/field-reports', requireAdmin, async (req, res) => {
    if (!reports) return res.status(503).send('Field review requires a database connection.');
    try {
      const escape = value => String(value).replace(/[&<>"']/g, character =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
      const pending = await reports.pending();
      const cards = pending.map(({ id, payload }) => {
        const { project, date, notes, metrics, coordinates } = payload;
        const stats = Object.entries(metrics).map(([key, value]) => escape(key) + ': ' + escape(value)).join(' · ');
        return `<article class="card">
          <h2>${escape(project)}</h2><p>${escape(date)} · ${stats}</p>
          <p>Private notes: ${escape(notes || 'None')}</p>
          ${coordinates ? `<p>GPS: ${escape(coordinates.lat)}, ${escape(coordinates.lng)}</p>
          <form action="/admin/field-reports/${escape(id)}/approve" method="post">
            <input type="hidden" name="token" value="${escape(req.session.formToken)}">
            <p><label>Public location name <input name="name" maxlength="160" required></label></p>
            <p><label>Public summary <textarea name="summary" maxlength="500" required></textarea></label></p>
            <p><label><input type="checkbox" name="publicLocation" value="yes" required> This GPS location is cleared for public display.</label></p>
            <button class="button">Approve and publish location</button>
          </form>` : '<p>This report has no GPS reading and cannot be published to the map.</p>'}
        </article>`;
      }).join('');
      res.send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Review field reports | SRCA</title><link rel="stylesheet" href="/styles.css">
        <main class="container section"><p><a href="/admin">Back to dashboard</a></p><h1>Review field reports</h1>
        ${cards || '<p>No reports are pending review.</p>'}</main></html>`);
    } catch (error) {
      console.error('Field report review failed:', error.code || error.name);
      res.status(503).send('Field review is temporarily unavailable.');
    }
  });

  staff.post('/admin/field-reports/:id/approve', requireAdmin, requireFormToken, async (req, res) => {
    const name = reportText(req.body.name, 160);
    const summary = reportText(req.body.summary, 500);
    if (!uuid.test(req.params.id) || !name || !summary || req.body.publicLocation !== 'yes') {
      return res.status(400).send('Public details and location clearance are required.');
    }
    if (!reports) return res.sendStatus(503);
    try {
      if (!await reports.approve(req.params.id, { name, summary })) return res.sendStatus(409);
      return res.redirect(303, '/admin/field-reports');
    } catch (error) {
      console.error('Field report approval failed:', error.code || error.name);
      return res.sendStatus(503);
    }
  });
  staff.get('/admin/metrics', requireStaff, requireAdmin, async (req, res) => {
    try {
      res.json({ accountCount: await countAccounts() });
    } catch {
      res.status(503).json({ error: 'Account count is temporarily unavailable.' });
    }
  });
  staff.post('/staff/logout', requireStaff, requireFormToken, async (req, res, next) => {
    const authSession = req.session.staff?.supabaseAuth;
    if (authSession && signOutSupabase) {
      try {
        await signOutSupabase(authSession.accessToken, authSession.refreshToken);
      } catch (err) {
        console.error('Supabase sign-out failed:', databaseErrorLabel(err));
      }
    }
    req.session.destroy(err => {
      if (err) return next(err);
      res.clearCookie(cookieName, { httpOnly: true, sameSite: 'lax', secure: secureCookies });
      res.redirect(303, '/');
    });
  });

  staff.use('/db-test', requireStaff, requireAdmin);
  staff.get('/db-test', async (req, res) => {
    try {
      const result = await checkDatabase();
      res.send('Database connected! Time: ' + result.rows[0].now);
    } catch {
      res.status(503).send('Database connection unavailable.');
    }
  });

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
    const email = 'admin@example.test';
    const password = randomBytes(12).toString('hex');
    const account = { role: 'admin', password_hash: await hashPassword(password) };
    const app = createApp({
      findStaff: async address => address === email ? account : undefined,
      countAccounts: async () => 1,
      checkDatabase: async () => { throw new Error('Demo mode has no database connection.'); },
      secret: randomBytes(32).toString('hex'),
      demoRoles: true,
    });
    app.listen(port, '127.0.0.1', () => {
      console.log(`Demo login: http://127.0.0.1:${port}/login\nEmail: ${email}\nPassword: ${password}`);
    });
    return;
  }

  const knex = createDatabase();
  const inquiryDatabase = createKnex(require('./knexfile'));
  const production = process.env.NODE_ENV === 'production';
  const sessionSecret = process.env.SESSION_SECRET;
  if (production && (!sessionSecret || Buffer.byteLength(sessionSecret) < 32)) {
    await Promise.allSettled([knex.destroy(), inquiryDatabase.destroy()]);
    throw new Error('Production requires SESSION_SECRET with at least 32 bytes of random data.');
  }

  const app = createApp({
    reports: fieldReports(inquiryDatabase),
    loadImpactLocations: () => listImpactLocations(inquiryDatabase),
    savePublicInquiry: data => saveInquiry(inquiryDatabase, data),
    authenticateWithSupabase: supabaseAuth.signIn,
    refreshSupabaseSession: supabaseAuth.refreshSession,
    signOutSupabase: supabaseAuth.signOut,
    countAccounts: async () => {
      const { total } = await knex.withSchema('srca').table('users')
        .whereNotNull('authentication_provider_account_reference')
        .count({ total: '*' }).first();
      return Number(total);
    },
    loadStaff: userId => knex.withSchema('srca').table('users').where({ user_id: userId }).first(),
    loadStaffByAuthId: authId => knex.withSchema('srca').table('users')
      .where({ authentication_provider_account_reference: authId }).first(),
    checkDatabase: () => knex.raw('select now()'),
    recordSuccessfulLogin: async userId => {
      await knex.transaction(async trx => {
        await trx.raw("SELECT set_config('srca.actor_user_id', ?, true)", [String(userId)]);
        const updated = await trx.withSchema('srca').table('users').where({ user_id: userId, account_active: true })
          .update({ last_login_at: trx.fn.now() }).returning('user_id');
        if (!updated.length) throw new Error('Account is no longer active.');
      });
    },
    sessionStore: production ? new (require('./server/postgres-session-store'))(knex) : undefined,
    createAccount: async ({ firstName, lastName, email, password }) => {
      const { data, error } = await supabaseAuth.createApplicantUser({ email, password, firstName, lastName });
      if (error) {
        if (error.code === 'user_already_exists' || error.code === 'email_exists') return { alreadyExists: true };
        throw error;
      }
      const authUser = data?.user;
      if (!authUser?.id) throw new Error('Supabase Auth did not return a user.');
      if (Array.isArray(authUser.identities) && authUser.identities.length === 0) return { alreadyExists: true };
      try {
        await knex.transaction(async trx => {
          const { rows } = await trx.raw("SELECT set_config('srca.actor_user_id', user_id::text, true) AS actor FROM srca.users WHERE email = 'system@srca.invalid' AND user_type = 'SRCA Staff' AND account_active = false ORDER BY user_id LIMIT 1");
          if (!rows.length) throw new Error('SRCA system audit user is missing.');
          await trx.withSchema('srca').table('users').insert({
            first_name: firstName,
            last_name: lastName,
            email,
            authentication_provider_account_reference: authUser.id,
            access_role: 'Applicant',
            account_active: true,
            user_type: 'Student',
          });
        });
      } catch (err) {
        try {
          await supabaseAuth.deleteUser(authUser.id);
        } catch (cleanupError) {
          console.error('Auth profile cleanup failed:', databaseErrorLabel(cleanupError));
        }
        throw err;
      }
    },
    enableAccountCreation: true,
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
