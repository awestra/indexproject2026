const express = require('express');
const session = require('express-session');
const path = require('node:path');
const { createHmac, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const createKnex = require('knex');
const databaseConfig = require('./knexfile');
const QRCode = require('qrcode');
const { renderDashboard, renderWorkspace } = require('./server/admin-dashboard');
const { validate, saveInquiry } = require('./server/inquiries');
const { roles, provisioningKey, generateSecret, authenticatorUri, decryptSecret, matchStep } = require('./server/staff-mfa');
const { createStaffDirectory, directoryUrl, pageSize, renderDirectory } = require('./server/staff-directory');
const { createCrm } = require('./server/crm');
const { registerCrmRoutes } = require('./server/crm-routes');
const { startCrmMail } = require('./server/crm-mail');
const { createDemoCrm } = require('./server/demo-crm');
const { composePublicContent, seedDocuments } = require('./server/site-defaults');
const { databaseManagement, demoManagement } = require('./server/site-management');
const { registerPublicMedia, registerSiteRoutes } = require('./server/site-routes');

const deriveKey = promisify(scrypt);
const fallbackHash = '0'.repeat(32) + ':' + '0'.repeat(128);
const cookieName = 'srca.sid';
const rememberedBrowserCookie = 'srca.mfa';
const rememberBrowserMs = 30 * 24 * 60 * 60 * 1000;
const demoEmail = 'admin@example.test';

function createDatabase() {
  return createKnex(databaseConfig);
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

function createApp({ findStaff, consumeStaffCode, staffDirectory, crm, management, countAccounts, checkDatabase, savePublicInquiry, secret, secureCookies = false, demoRoles = false, demoAuthenticator }) {
  const app = express();
  if (process.env.TRUST_PROXY_HOPS) app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS));

  const showHome = (req, res) => res.sendFile(path.join(__dirname, 'index.html'));
  app.get(['/', '/index.html'], showHome);
  for (const asset of ['styles.css', 'admin-dashboard.css', 'app.js', 'inquiry-form.js']) {
    app.get('/' + asset, (req, res) => res.sendFile(path.join(__dirname, asset)));
  }
  app.get('/images/srca-logo.png', (req, res) => res.sendFile(path.join(__dirname, 'images', 'srca-logo.png')));
  const initialContent = composePublicContent(seedDocuments());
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
      .type('application/javascript').send('window.SRCA_CONTENT = ' + JSON.stringify(content) + ';');
  });
  registerPublicMedia(app, management);
  const limitInquiries = limitAttempts(20);
  app.post('/api/inquiries', limitInquiries, express.json({ limit: '32kb' }), async (req, res) => {
    const response = { message: 'Thank you! Your inquiry has been received.' };
    if (req.body?.website) return res.status(201).json(response);
    const { errors, data } = validate(req.body || {});
    if (Object.keys(errors).length) return res.status(400).json({ errors });
    if (!savePublicInquiry) return res.status(503).json({ message: 'Inquiry submission is unavailable in demo mode.' });
    try {
      if (await savePublicInquiry(data) === false) {
        res.set('Retry-After', '3600');
        return res.status(429).json({ message: 'Too many inquiries were submitted. Please try again later.' });
      }
      return res.status(201).json(response);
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
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', secure: secureCookies, maxAge: 8 * 60 * 60 * 1000 },
  }));
  staff.use(express.urlencoded({ extended: false, limit: '32kb' }));

  staff.use(async (req, res, next) => {
    const current = req.session.staff;
    if (current && !demoRoles) {
      const account = await findStaff(current.email);
      if (!account?.mfa_secret || account.mfa_secret !== current.enrollment ||
          account.password_hash !== current.passwordHash || account.role !== current.role) {
        delete req.session.staff;
      }
    }
    next();
  });

  function requireStaff(req, res, next) {
    if (!req.session.staff) {
      if (req.method === 'GET' && /^\/crm\/records\/[1-9][0-9]{0,9}$/.test(req.originalUrl)) {
        req.session.staffReturnTo = req.originalUrl;
      }
      return res.redirect(303, '/login');
    }
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.session.staff) return res.redirect(303, '/login');
    if (req.session.staff.role !== 'admin') return res.status(403).send('Administrator access required.');
    next();
  }

  function signedInDestination(account) {
    return dashboardSections(account.role).length ? '/admin' : '/';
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

  function canUseDemoLogin(req) {
    return demoRoles && process.env.NODE_ENV !== 'production' &&
      req.socket.remoteAddress === '127.0.0.1' &&
      /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(req.get('host') || '');
  }

  function browserSignature(account, expires) {
    return createHmac('sha256', secret)
      .update(JSON.stringify(['staff-mfa-browser-v1', expires, account.email, account.role, account.passwordHash, account.enrollment]))
      .digest('base64url');
  }

  function isRememberedBrowser(req, account) {
    const prefix = rememberedBrowserCookie + '=';
    const cookie = req.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
    const match = /^(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(cookie?.slice(prefix.length));
    if (!match || Number(match[1]) <= Date.now()) return false;
    return timingSafeEqual(Buffer.from(match[2]), Buffer.from(browserSignature(account, match[1])));
  }

  function signIn(req, res, next, account, remember = false) {
    const destination = ['admin', 'editor'].includes(account.role) && req.session.staffReturnTo ||
      signedInDestination(account);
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
      ${canUseDemoLogin(req) ? `<form class="demo-login" method="post" action="/staff/demo-login">
        <input type="hidden" name="token" value="${req.session.formToken}">
        <button class="button button-outline" type="submit">Demo admin</button>
      </form>` : ''}`));
  }

  staff.get('/login', (req, res) => {
    if (req.session.staff) return res.redirect(303, signedInDestination(req.session.staff));
    delete req.session.pendingStaff;
    renderLogin(req, res);
  });

  staff.post('/login', requireFormToken, limitAttempts(20), async (req, res, next) => {
    const { email, password } = req.body;
    const invalid = 'The email or password is incorrect.';
    if (typeof email !== 'string' || typeof password !== 'string' ||
        !email.trim() || email.length > 254 || !password || password.length > 256) {
      return renderLogin(req, res, 401, invalid);
    }

    let account;
    try {
      account = await findStaff(email.trim().toLowerCase());
    } catch (err) {
      console.error('Staff account lookup failed:', err.code || err.name);
      return renderLogin(req, res, 503, 'Staff login is temporarily unavailable.');
    }
    if (!(await verifyPassword(password, account?.password_hash ?? fallbackHash)) || !account) {
      return renderLogin(req, res, 401, invalid);
    }
    if (!account.mfa_secret || !roles.includes(account.role)) {
      return renderLogin(req, res, 403, 'Authenticator setup is required. Contact your staff administrator.');
    }
    const staffAccount = {
      email: email.trim().toLowerCase(), enrollment: account.mfa_secret,
      passwordHash: account.password_hash, role: account.role,
    };
    if (isRememberedBrowser(req, staffAccount)) return signIn(req, res, next, staffAccount);

    const returnTo = req.session.staffReturnTo;
    req.session.regenerate(err => {
      if (err) return next(err);
      req.session.pendingStaff = {
        email: staffAccount.email,
        enrollment: staffAccount.enrollment,
        passwordHash: staffAccount.passwordHash,
        expiresAt: Date.now() + 5 * 60 * 1000,
      };
      if (returnTo) req.session.staffReturnTo = returnTo;
      req.session.formToken = randomBytes(32).toString('hex');
      req.session.save(err => err ? next(err) : res.redirect(303, '/login/mfa'));
    });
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

  staff.get('/login/mfa', requirePendingStaff, (req, res) => renderMfa(req, res));
  const limitMfaAccount = limitAttempts(10, req => req.session.pendingStaff.email);
  staff.post('/login/mfa', requirePendingStaff, requireFormToken, limitAttempts(20), limitMfaAccount, async (req, res, next) => {
    const { email, enrollment, passwordHash } = req.session.pendingStaff;
    let role;
    try {
      role = await consumeStaffCode(email, enrollment, req.body.code, passwordHash);
    } catch (err) {
      console.error('Staff verification failed:', err.code || err.name);
      return renderMfa(req, res, 503, 'Staff verification is temporarily unavailable.');
    }
    if (!roles.includes(role)) {
      return renderMfa(req, res, 401, 'Check that you selected the entry for this account, then wait for a fresh code and try again.');
    }
    signIn(req, res, next, { email, enrollment, passwordHash, role }, req.body.rememberBrowser === 'yes');
  });

  staff.get('/session', (req, res) => {
    if (!req.session.staff && canUseDemoLogin(req)) {
      req.session.formToken ??= randomBytes(32).toString('hex');
      return res.json({ signedIn: false, demoLoginToken: req.session.formToken });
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
    staff.post('/staff/demo-login', (req, res, next) => {
      if (!canUseDemoLogin(req)) return res.sendStatus(404);
      next();
    }, requireFormToken, (req, res, next) => {
      signIn(req, res, next, { email: demoEmail, role: 'admin' });
    });

    staff.post('/staff/demo-role', requireStaff, requireFormToken, (req, res, next) => {
      const { role } = req.body;
      if (!['admin', 'editor', 'viewer'].includes(role)) return res.status(400).send('Choose a demo role.');
      req.session.staff.role = role;
      req.session.save(err => err ? next(err) : res.redirect(303, '/admin'));
    });
  }

  staff.get('/staff', requireStaff, requireDashboard, (req, res) => res.redirect(303, '/admin'));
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
      demo: demoRoles, crm: crmAttention, drafts, directory,
    }));
  });
  staff.post('/admin/staff/role', requireAdmin, requireFormToken, async (req, res) => {
    const { email, role } = req.body;
    if (typeof email !== 'string' || !email || email.length > 254 || !roles.includes(role)) {
      return res.status(400).send('Choose a valid staff account and role.');
    }
    const actor = req.session.staff;
    let notice;
    try {
      notice = await staffDirectory.changeRole(actor, email, role);
    } catch (err) {
      console.error('Staff role update failed:', err.code || err.name);
      return res.status(503).send('Staff roles are temporarily unavailable.');
    }
    if (notice === 'Role updated.' && actor.email === email && role !== 'admin') {
      actor.role = role;
      return res.redirect(303, '/admin');
    }
    req.session.staffNotice = notice;
    const filters = directoryFilters(req.body);
    res.redirect(303, directoryUrl(filters.email, filters.page));
  });
  staff.get('/admin/metrics', requireAdmin, async (req, res) => {
    try {
      res.json({ accountCount: await countAccounts() });
    } catch {
      res.status(503).json({ error: 'Account count is temporarily unavailable.' });
    }
  });
  staff.post('/staff/logout', requireStaff, requireFormToken, (req, res, next) => {
    req.session.destroy(err => {
      if (err) return next(err);
      res.clearCookie(cookieName, { httpOnly: true, sameSite: 'lax', secure: secureCookies });
      res.redirect(303, '/');
    });
  });

  staff.use('/db-test', requireAdmin);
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
  if (management) registerSiteRoutes(staff, { management, workspacePage, requireStaff, requireFormToken });
  app.use(staff);
  return app;
}

async function startServer() {
  const port = process.env.PORT || 3000;
  if (process.argv.includes('--demo')) {
    if (process.env.NODE_ENV === 'production') throw new Error('Demo login is available only for local development.');
    const email = demoEmail;
    const password = randomBytes(12).toString('hex');
    const seed = generateSecret();
    const uri = authenticatorUri(email, seed, 'SRCA Demo');
    const qr = await QRCode.toDataURL(uri, { scale: 5 });
    const account = { role: 'admin', password_hash: await hashPassword(password), mfa_secret: seed };
    let lastStep = -1;
    const demoAccounts = new Map([
      [email, account],
      ['editor@example.test', { role: 'editor' }],
      ['viewer@example.test', { role: 'viewer' }],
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
          email: address, role: staffAccount.role,
        })).filter(row => row.email.includes(query)).slice((page - 1) * pageSize, page * pageSize + 1),
        changeRole: async (actor, address, role) => {
          const target = demoAccounts.get(address);
          if (!target) return 'Staff account not found.';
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

  const mfaKey = provisioningKey();
  const knex = createDatabase();
  const crm = createCrm(knex);
  startCrmMail(knex);
  const app = createApp({
    crm,
    management: databaseManagement(knex),
    staffDirectory: createStaffDirectory(knex),
    savePublicInquiry: data => saveInquiry(knex, data),
    findStaff: email => knex('staff_accounts').where({ email }).first('role', 'password_hash', 'mfa_secret'),
    consumeStaffCode: async (email, enrollment, code, passwordHash) => {
      const step = matchStep(decryptSecret(enrollment, mfaKey, email), code);
      if (step === null) return;
      const [account] = await knex('staff_accounts')
        .where({ email, mfa_secret: enrollment, password_hash: passwordHash })
        .where(query => query.whereNull('mfa_last_step').orWhere('mfa_last_step', '<', step))
        .update({ mfa_last_step: step }, ['role']);
      return account?.role;
    },
    countAccounts: async () => {
      const { total } = await knex('staff_accounts').count({ total: '*' }).first();
      return Number(total);
    },
    checkDatabase: () => knex.raw('select now()'),
    secret: process.env.SESSION_SECRET || randomBytes(32).toString('hex'),
    secureCookies: process.env.NODE_ENV === 'production',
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
