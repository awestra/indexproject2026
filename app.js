/* Public page rendering and shared navigation. */
(() => {
  const fallback = window.SRCA_CONTENT;
  const site = document.getElementById('site');
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const slug = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const array = value => Array.isArray(value) ? value : [];
  const route = location.pathname.replace(/\/$/, '') || '/';
  const isAdmin = /^\/admin$/i.test(route);
  const nav = document.getElementById('nav');
  const menuToggle = document.querySelector('.menu-toggle');
  const safeHref = value => /^(https:\/\/|mailto:|tel:|\/(?!\/))/i.test(String(value || '')) ? value : '#';
  const safeImage = value => /^(https:\/\/|\/(?!\/))/i.test(String(value || '')) ? value : '';
  const link = (href, label, cls = '') => `<a${cls ? ` class="${esc(cls)}"` : ''} href="${esc(safeHref(href))}">${esc(label)}</a>`;
  const lowDataUrl = src => window.SRCA_TIER.imageUrl(src);
  const image = (src, alt, cls = '', loading = 'lazy') => safeImage(src) ? `<img class="${esc(cls)}" src="${esc(lowDataUrl(safeImage(src)))}" data-regular-src="${esc(safeImage(src))}" alt="${esc(alt || '')}" width="800" height="600" loading="${loading}" decoding="async">` : '';
  const card = (item, href, kind = '') => `<article class="card profile-card">${image(item.photo, item.photoAlt || item.title, 'profile-photo')}<div>${kind || item.category ? `<p class="eyebrow">${esc(kind || item.category)}</p>` : ''}<h3>${href ? link(href, item.title) : esc(item.title)}</h3><p>${esc(item.summary || item.detail || item.description || '')}</p>${href ? link(href, 'View details', 'inline-link') : ''}</div></article>`;
  const items = list => array(list).map(item => `<li>${esc(typeof item === 'string' ? item : item.title || item.text || '')}</li>`).join('');
  const section = (title, content, cls = '') => `<section class="section ${cls}"><div class="container"><h2>${esc(title)}</h2>${content}</div></section>`;
  const blank = (subject, action = '') => `<div class="empty-state"><p>${esc(subject)} will appear here when SR&C publishes approved information.</p>${action}</div>`;
  const fundingCards = value => {
    const rows = [...String(value || '').matchAll(/(\d{1,3})%\s*([^,;.]+)/g)]
      .map(match => ({ amount: Math.max(0, Math.min(100, Number(match[1]))), label: match[2].trim().replace(/^and\s+/i, '') }))
      .filter(row => row.label);
    return rows.length ? `<div class="allocation-grid">${rows.map(row => `<article class="allocation-card"><strong>${row.amount}%</strong><span>${esc(row.label)}</span><div class="progress-track" role="img" aria-label="${row.amount}% allocation"><span style="width:${row.amount}%"></span></div></article>`).join('')}</div><p class="small">${esc(value)}</p>` : `<p>${esc(value)}</p>`;
  };

  document.querySelectorAll('[data-org-name]').forEach(el => { el.textContent = 'Solomon Rise & Care Association'; });
  document.querySelectorAll('[data-org-short]').forEach(el => { el.textContent = fallback.shortName; });
  const copyright = document.getElementById('copyright');
  if (copyright) copyright.textContent = `© ${new Date().getFullYear()} ${fallback.name}`;

  // Read the server session for navigation labels. On network error, render the
  // public site as signed out rather than guessing an authenticated state.
  async function session() {
    try { return await (await fetch('/session', { credentials: 'same-origin' })).json(); }
    catch { return { signedIn: false, formToken: '' }; }
  }
  // Install navigation after the server supplies the actual role, keeping
  // public pages and special route shells in sync.
  function installNavigation(auth) {
    nav?.addEventListener('click', event => {
      const summary = event.target.closest('summary');
      if (!summary || !nav.contains(summary)) return;
      const selected = summary.parentElement;
      nav.querySelectorAll('details[open]').forEach(details => {
        if (details !== selected) details.open = false;
      });
    });
    const login = nav?.querySelector('a[href="/login"]');
    if (auth?.signedIn && login) {
      login.insertAdjacentHTML('beforebegin', `<details class="nav-dropdown nav-profile" name="main-nav-dropdown"><summary>${esc(auth.role === 'applicant' ? 'My account' : 'Staff')}</summary><div class="nav-dropdown-menu profile-menu">${auth.role === 'applicant' ? '<a href="/board/applications">My applications</a>' : auth.sections?.length ? '<a href="/admin">Admin dashboard</a>' : ''}<a href="/donor-impact">Donor impact tracker</a>${auth.admin ? '<a href="/admin/donations">Record donor gifts</a>' : ''}<form class="profile-menu-form" action="/staff/logout" method="post"><input type="hidden" name="token" value="${esc(auth.logoutToken)}"><button class="profile-menu-action" type="submit">Log out</button></form></div></details>`);
      login.remove();
    }
    document.querySelector('.site-header')?.addEventListener('keydown', event => {
      if (event.key === 'Escape' && menuToggle?.getAttribute('aria-expanded') === 'true') { menuToggle.click(); menuToggle.focus(); }
    });
    menuToggle?.addEventListener('click', () => {
      const open = menuToggle.getAttribute('aria-expanded') === 'true';
      menuToggle.setAttribute('aria-expanded', String(!open));
      nav?.classList.toggle('open', !open);
    });
    nav?.addEventListener('click', event => {
      if (event.target.closest('a')) { menuToggle?.setAttribute('aria-expanded', 'false'); nav.classList.remove('open'); }
    });
  }

  if (isAdmin) {
    document.title = 'Admin dashboard | Solomon Rise & Care Association';
    session().then(installNavigation);
    return;
  }

  const getContent = async () => {
    try {
      const response = await fetch('/api/public/content');
      return response.ok ? response.json() : {};
    } catch { return {}; }
  };
  const getImpactResults = async () => {
    if (!['/', '/accountability'].includes(route)) return null;
    try {
      const response = await fetch('/api/impact-results', { cache: 'no-store' });
      return response.ok ? await response.json() : null;
    } catch { return null; }
  };

  // Format only the approved aggregate response and show its reporting period.
  function impactResults(totals) {
    if (!totals) return '<p>Approved impact results are temporarily unavailable.</p>';
    if (!totals.startDate) return '<p>No approved field reports yet.</p>';
    const date = value => `<time datetime="${esc(value)}">${esc(new Intl.DateTimeFormat('en', {
      dateStyle: 'medium', timeZone: 'UTC',
    }).format(new Date(value)))}</time>`;
    const period = totals.startDate === totals.endDate ? date(totals.startDate)
      : `${date(totals.startDate)} to ${date(totals.endDate)}`;
    const metrics = [
      [totals.peopleServed, 'People served across reported visits'],
      [totals.projectVisits, 'Project visits'],
      [totals.businessReports, 'Business reports'],
      [totals.businessHours, 'Hours worked reported by businesses'],
    ];
    const format = new Intl.NumberFormat('en');
    return `<p>Reporting dates: ${period}</p><div class="result-grid">${metrics.map(([value, label]) =>
      `<article class="result-card"><strong>${esc(format.format(value))}</strong><p>${label}</p></article>`
    ).join('')}</div><p class="small">Source: Approved SR&amp;C field reports. People served is summed across visits and may include repeat participants.</p>`;
  }

  // Select published API content, fill missing sections from static fallback,
  // and render the route-specific public page.
  const publicApi = (content, auth, totals) => {
    const page = content.page?.find(item => item.slug === 'global')?.body || {};
    const reportingPeriod = page.reportingPeriod || fallback.reportingPeriod;
    const pillarRecords = array(content.pillar);
    const pillars = pillarRecords.length ? pillarRecords : fallback.work;
    const businesses = array(content.business);
    const projects = array(content.project);
    const people = array(content.contact).length ? content.contact : content.leadership || fallback.contacts;
    const partners = array(content.partner).length ? content.partner : fallback.partners;
    const reports = array(content.report);
    const stories = array(content.story).length ? content.story : fallback.stories;
    const photos = Array.isArray(page.homeSlides) ? page.homeSlides : array(fallback.homeSlides);
    const current = (type, collection, base) => {
      const name = route.split('/').filter(Boolean).at(-1);
      return collection.find(item => item.slug === name) || base;
    };
    const workHref = item => `/our-work?pillar=${encodeURIComponent(item.slug || slug(item.title))}`;
    let title = fallback.name;
    let description = '';
    let contentHtml = '';


if (route === '/') {
  title = 'Home | Solomon Rise & Care Association';
  const validPhotos = photos.filter(item => safeImage(item.photo));
  const firstPhoto = validPhotos[0];
  const carousel = firstPhoto ? `<div class="carousel" role="region" aria-roledescription="carousel" aria-label="Scenes from SR&C work"><div class="carousel-stage">${image(firstPhoto.photo, firstPhoto.alt || firstPhoto.caption || '', 'feature-photo', 'eager')}</div></div>` : '';
  contentHtml = `<section class="hero" id="home">${carousel}<div class="hero-copy"><p class="eyebrow">${esc(page.location || fallback.location)}</p><h1>${esc(page.homeHeadline || 'Growing opportunity with dignity and care.')}</h1><p class="lead">${esc(page.mission || fallback.mission)}</p><div class="home-actions">${link('/our-work', 'Explore our work', 'button')}${link('/donate', 'Donate', 'button button-donate')}${link('/impact-map', 'See our impact', 'button button-outline')}</div></div></section>
    <section class="section section-soft"><div class="container"><p class="eyebrow">Our focus</p><h2>Local priorities, practical support.</h2><div class="cards">${pillars.map(item => card(item, workHref(item))).join('')}</div></div></section>
    <section class="section section-dark"><div class="container"><p class="eyebrow">Headline results · ${esc(reportingPeriod)}</p><h2>Progress made together.</h2>${impactResults(totals)}<p class="small">Source: SR&amp;C program data, ${esc(reportingPeriod)}. Figures describe reported program reach, not long-term outcomes.</p>${link('/accountability', 'Read our accountability information', 'inline-link')}</div></section>`;
} else if (route === '/about') {
  title = 'About | Solomon Rise & Care Association';
} else if (route === '/about') {
  title = 'About | Solomon Rise & Care Association';
        
      const about = content.page?.find(item => item.slug === 'about')?.body || {};
      const lead = array(content.leadership).length ? content.leadership : fallback.leadership;
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">About SR&C</p><h1>${esc(about.headline || 'Rooted in care. Focused on possibility.')}</h1><p class="lead">${esc(page.mission || fallback.mission)}</p></div></section>
        <section class="section"><div class="container narrow"><h2>Our history</h2>${about.history ? `<p>${esc(about.history)}</p>` : blank('History')}</div></section>
        <section class="section section-soft"><div class="container"><h2>Board and leadership</h2>${lead.length ? `<div class="cards">${lead.map(item => card(item, null, item.role || 'Leadership')).join('')}</div>` : blank('Leadership profiles')}</div></section>
        <section class="section section-soft"><div class="container"><h2>Our partners</h2>${partners.length ? `<div class="cards">${partners.map(item => card(item, item.url, 'Partner')).join('')}</div>` : blank('Partner profiles')}</div></section>
        <section class="section legal-status-section"><div class="container narrow"><h3>Legal status</h3>${about.legalStatus ? `<p>${esc(about.legalStatus)}</p>` : blank('Legal status')}</div></section>`;
    } else if (route === '/our-work') {
      title = 'Our work | Solomon Rise & Care Association';
      const selectedSlug = new URLSearchParams(location.search).get('pillar') || pillars[0]?.slug || slug(pillars[0]?.title);
      const pillar = pillars.find(item => (item.slug || slug(item.title)) === selectedSlug) || pillars[0];
      const tabs = pillars.map(item => `<a role="tab" data-pillar="${esc(item.slug || slug(item.title))}" aria-selected="${(item.slug || slug(item.title)) === (pillar?.slug || slug(pillar?.title))}" href="${workHref(item)}">${esc(item.title)}</a>`).join('');
      contentHtml = `<section class="page-hero our-work-hero"><div class="container"><h1>Our work</h1><p class="lead">Programs are shaped around needs identified with local communities.</p></div></section>
        <section class="section our-work-section"><div class="container"><div class="tabs" role="tablist" aria-label="Focus areas">${tabs}</div>${pillar ? `<article class="pillar-detail"><h2>${esc(pillar.title)}</h2><p class="lead">${esc(pillar.detail || pillar.summary || '')}</p>${image(pillar.photo, pillar.photoAlt || pillar.title, 'pillar-photo')}<div class="pillar-columns"><div><h3>Goals</h3>${array(pillar.goals).length ? `<ul>${items(pillar.goals)}</ul>` : blank('Goals')}</div><div><h3>Projects</h3>${array(pillar.projects).length ? `<ul>${items(pillar.projects)}</ul>` : blank('Projects')}</div><div><h3>Results</h3>${array(pillar.results).length ? `<ul>${items(pillar.results)}</ul>` : blank('Results')}</div></div><h3>Success stories</h3>${array(pillar.stories).length ? `<div class="cards">${pillar.stories.map(item => card(item, null, 'Story')).join('')}</div>` : blank('Stories')}</article>` : blank('Pillars')}</div></section>`;
    } else if (route === '/impact-map') {
      title = 'Impact map | Solomon Rise & Care Association';
      const markers = [...businesses.map(item => ({ ...item, kind: 'Business', href: `/businesses/${item.slug}` })), ...projects.map(item => ({ ...item, kind: 'Project', href: `/projects/${item.slug}` }))].filter(item => item.latitude != null && item.longitude != null && Number.isFinite(Number(item.latitude)) && Number.isFinite(Number(item.longitude)));
      const pin = item => {
        const x = Math.max(30, Math.min(970, ((Number(item.longitude) - 155) / 15) * 1000));
        const y = Math.max(30, Math.min(650, ((-4 - Number(item.latitude)) / 9) * 680));
        return `<a class="map-marker ${item.kind.toLowerCase()}" href="${esc(item.href)}" style="left:${x / 10}%;top:${y / 6.8}%" aria-label="${esc(item.kind)}: ${esc(item.title)}"><span>${esc(item.title)}</span></a>`;
      };
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Impact map</p><h1>Projects and businesses across the Solomon Islands</h1><p class="lead">Choose a marker to open a project or business profile. Locations appear when coordinates are available.</p></div></section>
        <section class="section"><div class="container"><div class="map-layout"><div class="islands-map" role="img" aria-label="Map of the Solomon Islands with published project and business locations"><svg viewBox="0 0 1000 680" aria-hidden="true"><path class="island" d="M90 215l95-22 64 27-52 30-98-5zM280 250l92-31 75 18-53 38-87 6zM446 292l115-26 68 24-74 39-85-4zM624 344l102-31 84 25-79 35-91-3zM792 390l83-20 65 20-59 31-74-6z"/><path class="island island-small" d="M181 356l48-14 24 15-38 20zM392 402l39-16 27 13-29 21zM560 458l47-17 24 12-36 22zM731 500l42-13 20 12-29 21z"/></svg>${markers.map(pin).join('') || '<p class="map-empty">Published coordinates will appear on the map.</p>'}</div><aside class="map-key"><h2>Locations</h2>${markers.length ? `<ul>${markers.map(item => `<li><span class="legend-dot ${item.kind.toLowerCase()}"></span>${link(item.href, `${item.kind}: ${item.title}`)}</li>`).join('')}</ul>` : blank('Map locations')}</aside></div></div></section>`;
    } else if (route === '/businesses' || route.startsWith('/businesses/')) {
      const record = route === '/businesses' ? null : current('business', businesses);
      title = record ? `${record.title} | Solomon Rise & Care Association businesses` : 'Our businesses | Solomon Rise & Care Association';
      if (record) {
        const progress = Math.max(0, Math.min(100, Number(record.sustainabilityPercent || 0)));
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">SR&C business</p><h1>${esc(record.title)}</h1><p class="lead">${esc(record.description || record.summary || '')}</p></div></section><section class="section"><div class="container profile-layout">${image(record.photo, record.photoAlt || record.title, 'detail-photo')}<div><h2>At a glance</h2><dl class="facts"><dt>People employed</dt><dd>${esc(record.peopleEmployed ?? 'Not published')}</dd><dt>Started</dt><dd>${esc(record.startDate || 'Not published')}</dd></dl><h3>Progress toward self-sustaining</h3><div class="progress-track" role="progressbar" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span style="width:${progress}%"></span></div><p>${record.sustainabilityPercent == null ? 'Progress data not published.' : `${progress}% reported progress`}</p><h3>What it does</h3><p>${esc(record.description || '')}</p>${record.people ? `<p>${esc(record.people)}</p>` : ''}</div></div></section>${array(record.results).length ? section('Results', `<ul>${items(record.results)}</ul>`, 'section-soft') : ''}`;
      } else {
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Our businesses</p><h1>Local enterprise and livelihoods</h1><p class="lead">Meet SR&C businesses and learn how each is progressing toward self-sustainability.</p></div></section><section class="section"><div class="container">${businesses.length ? `<div class="cards">${businesses.map(item => card(item, `/businesses/${item.slug}`, 'Business')).join('')}</div>` : blank('Business profiles')}</div></section>`;
      }
    } else if (route === '/projects' || route.startsWith('/projects/')) {
      const record = route === '/projects' ? null : current('project', projects);
      title = record ? `${record.title} | Solomon Rise & Care Association projects` : 'Our projects | Solomon Rise & Care Association';
      if (record) {
        const milestones = array(record.milestones).slice().sort((a, b) => a.date.localeCompare(b.date));
        const timeline = milestones.length ? `<section class="project-timeline" aria-labelledby="project-timeline-title"><h2 id="project-timeline-title">Project milestones</h2><ol>${milestones.map(item => `<li class="project-milestone project-milestone-${esc(item.status)}"><div class="project-milestone-heading"><time datetime="${esc(item.date)}">${esc(new Date(`${item.date}T00:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }))}</time><span class="project-milestone-status">${item.status === 'completed' ? 'Completed' : 'Planned'}</span></div><h3>${esc(item.title)}</h3>${item.description ? `<p>${esc(item.description)}</p>` : ''}</li>`).join('')}</ol></section>` : '';
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">SR&C project</p><h1>${esc(record.title)}</h1></div></section><section class="section"><div class="container profile-layout">${image(record.photo, record.photoAlt || record.title, 'detail-photo')}<div><h2>Project details</h2><dl class="facts"><dt>Start date</dt><dd>${esc(record.startDate || 'Not published')}</dd></dl><h3>Description</h3><p>${esc(record.description || '')}</p></div></div><div class="container">${timeline}</div></section>`;
      } else {
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Our projects</p><h1>Practical work with lasting impact</h1></div></section><section class="section"><div class="container">${projects.length ? `<div class="cards">${projects.map(item => card(item, `/projects/${item.slug}`, 'Project')).join('')}</div>` : blank('Project profiles')}</div></section>`;
      }
    } else if (route === '/accountability') {
      title = 'Accountability | Solomon Rise & Care Association';
      const body = content.page?.find(item => item.slug === 'accountability')?.body || {};
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Accountability</p><h1>${esc(body.headline || 'Trust is built through openness.')}</h1><p class="lead">${esc(body.intro || fallback.accountability)}</p></div></section>${section('Impact results', impactResults(totals), 'section-dark')}<section class="section"><div class="container"><h2>Where the money goes</h2>${body.fundingSummary ? fundingCards(body.fundingSummary) : blank('Funding breakdown')}<h2>Annual reports and governance</h2>${reports.length ? `<ul class="document-list">${reports.map(item => `<li>${link(item.url || '#', item.title)}${item.year ? ` <span>${esc(item.year)}</span>` : ''}</li>`).join('')}</ul>` : blank('Annual reports and governance documents')}</div></section>`;
    } else if (route === '/board/applications') {
      title = 'My applications | Solomon Rise & Care Association';
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">University project board</p><h1>My applications</h1></div></section><section class="section"><div class="container" id="applicant-dashboard">Loading your applications…</div></section>`;
      setTimeout(() => setupApplicantDashboard(auth), 0);
    } else if (route === '/board' || route === '/apply' || (route.startsWith('/board/') && route !== '/board/applications')) {
      title = 'University project board | Solomon Rise & Care Association';
      const problemSlug = route.startsWith('/board/') && route !== '/board/applications' ? route.split('/').at(-1) : null;
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">University project board</p><h1>Open problems for student teams</h1><p class="lead">Explore practical challenges where student research and collaboration can support SR&C’s work.</p></div></section><section class="section"><div class="container"><div id="board-problems">Loading open problems…</div><div id="application-form-wrap"></div></div></section><section class="section section-soft"><div class="container"><h2>Applications and progress</h2><div id="applicant-dashboard">${auth?.role === 'applicant' ? 'Loading your applications…' : `<p>Teams can create an Applicant account when they submit an application. ${link('/login', 'Already have an account? Log in.')}</p>`}</div></div></section>`;
      setTimeout(() => setupBoard(auth, problemSlug), 0);
    } else if (route === '/donor-impact') {
      title = 'Donor impact tracker | Solomon Rise & Care Association';
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Donor impact</p><h1>Your giving &amp; shared outcomes</h1><p class="lead">Review gifts recorded for your account, alongside approved organization-wide results.</p><a class="button donor-impact-cta" href="/contact">Get involved</a></div></section><section class="section"><div class="container donor-impact-page"><section class="donor-giving-history"><h2>Your giving history</h2><p class="donor-impact-note">Gifts are matched to your account by email. A focus area or project is shown when staff recorded a designation. Gifts support programs and are not tied to a specific reported result.</p><p id="donor-gifts-status" role="status">Loading your gifts…</p><div id="donor-gifts-results" class="donor-gifts-list"></div></section><section class="donor-shared-outcomes"><h2>Shared program outcomes</h2><p class="donor-impact-note">These approved results are aggregate outcomes reported by Solomon Rise &amp; Care Association. They describe program work during the periods shown and are not attributed to any individual donation.</p><form id="donor-impact-filters" class="donor-impact-filters"><label>Focus area<select id="impact-pillar"><option value="">All focus areas</option></select></label><label>From period<input id="impact-from" type="month"></label><label>Through period<input id="impact-through" type="month"></label><button class="button button-outline" type="reset">Clear filters</button></form><p id="donor-impact-status" role="status">Loading approved outcomes…</p><div id="donor-impact-results" class="donor-impact-groups"></div></section></div></section>`;
    } else if (route === '/donate') {
      title = 'Donate | Solomon Rise & Care Association';
      contentHtml = `<section class="page-hero donate-hero"><div class="container"><p class="eyebrow">Give with purpose</p><h1>Support community priorities.</h1><p class="lead">Your generosity helps local communities build opportunity with dignity and care.</p></div></section><section class="section donate-section"><div class="container donate-layout"><div class="donate-main"><p class="donate-prototype-note">Sample donation experience — payments are not processed on this page.</p><form class="donation-form" id="donation-form"><fieldset><legend>Select a one-time gift amount</legend><div class="donation-amounts">${[5,10,15].map(amount => `<label><input type="radio" name="amount" value="${amount}"${amount === 10 ? ' checked' : ''}><span>$${amount}</span></label>`).join('')}<label><input type="radio" name="amount" value="custom"><span>Custom</span></label></div><label class="donation-custom" id="donation-custom-field" hidden>Custom amount <span class="donation-input"><span aria-hidden="true">$</span><input name="customAmount" type="number" min="1" step="1" inputmode="numeric" placeholder="Enter amount" aria-label="Enter custom donation amount"></span></label></fieldset><fieldset><legend>Where would you like your gift to go?</legend><select id="donation-focus" name="focus" aria-label="Choose a focus area"><option>Where it is needed most</option><option>Clean water, safe homes &amp; food</option><option>Education</option><option>Jobs &amp; livelihoods</option></select></fieldset><fieldset class="donation-repeat"><legend>Want to keep giving?</legend><label class="donation-repeat-toggle"><input type="checkbox" name="repeat" id="donation-repeat"><span>Set up a repeating donation</span></label><div class="donation-repeat-frequency" id="donation-repeat-frequency" hidden><p>Choose how often to give</p><div class="donation-frequency"><label><input type="radio" name="frequency" value="monthly" checked><span>Monthly</span></label><label><input type="radio" name="frequency" value="yearly"><span>Yearly</span></label></div></div></fieldset><button class="button button-donate donate-submit" type="submit">Continue to payment</button></form><section class="donation-payment" id="donation-payment" aria-labelledby="donation-payment-title" hidden><p class="eyebrow">Sample checkout</p><h2 id="donation-payment-title">Payment setup placeholder</h2><p>This is where the organization’s payment setup will be connected. No payment information is collected in this sample.</p><button class="button button-donate" id="donation-fake-submit" type="button">Complete sample donation</button></section><section class="donation-success" id="donation-success" aria-live="polite" hidden><p class="eyebrow">Thank you</p><h2>Your sample donation is complete!</h2><p>This demo did not process a payment or record a gift.</p><a class="button button-donate" href="/donor-impact">See your donor impact tracker</a></section><p class="donate-contact">Questions about giving? <a href="/contact">Get in touch with our team.</a></p></div></div></section>`;
    } else if (route === '/contact') {
      title = 'Contact | Solomon Rise & Care Association';
      contentHtml = `<section class="page-hero contact-page-hero"><div class="container"><p class="eyebrow">Contact</p><h1>Connect with the SR&C team</h1><p class="lead">Share your question or interest and the appropriate team member can follow up.</p></div></section><section class="section contact-inquiry-section"><div class="container"><div class="contact contact-page"><div><h2>Send an inquiry</h2><p>We’ll make sure your message reaches the right person.</p></div><div class="contact-box"><div id="inquiry-form-root"></div></div></div></div></section>`;
    } else {
      title = 'Page not found | Solomon Rise & Care Association';
      contentHtml = `<section class="page-hero"><div class="container"><h1>Page not found</h1><p>${link('/', 'Return to the home page')}</p></div></section>`;
    }

    document.title = title;
    site.innerHTML = contentHtml;
    if (route === '/our-work') {
      const tabs = site.querySelector('.tabs[role="tablist"]');
      const renderPillar = selectedSlug => {
        const pillar = pillars.find(item => (item.slug || slug(item.title)) === selectedSlug) || pillars[0];
        if (!pillar) return;
        const activeSlug = pillar.slug || slug(pillar.title);
        tabs?.querySelectorAll('[role="tab"]').forEach(tab => {
          tab.setAttribute('aria-selected', String(tab.dataset.pillar === activeSlug));
        });
        const detail = site.querySelector('.pillar-detail');
        if (detail) detail.innerHTML = `<h2>${esc(pillar.title)}</h2><p class="lead">${esc(pillar.detail || pillar.summary || '')}</p>${image(pillar.photo, pillar.photoAlt || pillar.title, 'pillar-photo')}<div class="pillar-columns"><div><h3>Goals</h3>${array(pillar.goals).length ? `<ul>${items(pillar.goals)}</ul>` : blank('Goals')}</div><div><h3>Projects</h3>${array(pillar.projects).length ? `<ul>${items(pillar.projects)}</ul>` : blank('Projects')}</div><div><h3>Results</h3>${array(pillar.results).length ? `<ul>${items(pillar.results)}</ul>` : blank('Results')}</div></div><h3>Success stories</h3>${array(pillar.stories).length ? `<div class="cards">${pillar.stories.map(item => card(item, null, 'Story')).join('')}</div>` : blank('Stories')}`;
        return activeSlug;
      };
      tabs?.addEventListener('click', event => {
        const tab = event.target.closest('a[role="tab"]');
        if (!tab || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        const activeSlug = renderPillar(tab.dataset.pillar);
        if (activeSlug) history.pushState({ pillar: activeSlug }, '', workHref(pillars.find(item => (item.slug || slug(item.title)) === activeSlug)));
      });
      window.addEventListener('popstate', () => {
        if (location.pathname.replace(/\/$/, '') !== '/our-work') return;
        renderPillar(new URLSearchParams(location.search).get('pillar') || pillars[0]?.slug || slug(pillars[0]?.title));
      });
    }
    if (route === '/') setupHomeCarousel(photos);
    if (route === '/donor-impact') setupDonorImpact();
    if (route === '/donate') {
      const form = document.getElementById('donation-form');
      const repeatToggle = document.getElementById('donation-repeat');
      const repeatFrequency = document.getElementById('donation-repeat-frequency');
      const customAmountChoice = form?.querySelector('input[name="amount"][value="custom"]');
      const customAmountField = document.getElementById('donation-custom-field');
      const paymentStep = document.getElementById('donation-payment');
      const successStep = document.getElementById('donation-success');
      form?.querySelectorAll('input[name="amount"]').forEach(input => input.addEventListener('change', () => {
        const isCustom = customAmountChoice?.checked === true;
        customAmountField.hidden = !isCustom;
        customAmountField.querySelector('input').required = isCustom;
      }));
      repeatToggle?.addEventListener('change', () => { repeatFrequency.hidden = !repeatToggle.checked; });
      form?.addEventListener('submit', event => {
        event.preventDefault();
        form.hidden = true;
        paymentStep.hidden = false;
        paymentStep.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      document.getElementById('donation-fake-submit')?.addEventListener('click', () => {
        paymentStep.hidden = true;
        successStep.hidden = false;
        successStep.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const colors = ['#26734d', '#00539b', '#f4d45e', '#e47b45', '#a24e8a'];
          for (let i = 0; i < 70; i++) {
            const piece = document.createElement('span');
            piece.className = 'donation-confetti';
            piece.style.left = `${Math.random() * 100}vw`;
            piece.style.backgroundColor = colors[i % colors.length];
            piece.style.setProperty('--confetti-rotation', `${Math.random() * 720 - 360}deg`);
            piece.style.setProperty('--confetti-duration', `${1.5 + Math.random() * 1.5}s`);
            document.body.append(piece);
            setTimeout(() => piece.remove(), 3200);
          }
        }
      });
    }

    if (document.getElementById('inquiry-form-root')) {
      const inquiryScript = document.createElement('script');
      inquiryScript.src = '/inquiry-form.js';
      inquiryScript.defer = true;
      document.head.append(inquiryScript);
    }

    window.initInquiryForm?.();
    window.initInquiryForm?.();
  };

  async function setupDonorImpact() {
    const status = document.getElementById('donor-impact-status');
    const root = document.getElementById('donor-impact-results');
    const form = document.getElementById('donor-impact-filters');
    const pillarFilter = document.getElementById('impact-pillar');
    const fromFilter = document.getElementById('impact-from');
    const throughFilter = document.getElementById('impact-through');
    try {
      const response = await fetch('/api/donor-impact', { credentials: 'same-origin' });
      if (response.status === 401) { location.href = '/login'; return; }
      if (!response.ok) throw new Error('Impact data unavailable');
      const payload = await response.json();
      const outcomes = array(payload.outcomes);
      const gifts = array(payload.gifts);
      const giftStatus = document.getElementById('donor-gifts-status');
      const giftsRoot = document.getElementById('donor-gifts-results');
      if (payload.giftsUnavailable) {
        giftStatus.textContent = 'Your giving history is temporarily unavailable.';
      } else if (!gifts.length) {
        giftStatus.textContent = 'No gifts are recorded for this account email yet.';
      } else {
        giftStatus.textContent = `${gifts.length} recorded gift${gifts.length === 1 ? '' : 's'}.`;
        giftsRoot.innerHTML = gifts.map(gift => {
          const designation = [gift.pillar, gift.project].filter(Boolean).map(esc).join(' · ');
          return `<article class="donor-gift-card"><div><strong>${esc(gift.amount)} ${esc(gift.currency)}</strong><time datetime="${esc(gift.gift_date)}">${esc(new Date(`${gift.gift_date}T00:00:00Z`).toLocaleDateString())}</time></div><p>${designation || 'No designation recorded'}</p></article>`;
        }).join('');
      }
      const periods = [...new Set(outcomes.map(item => item.period))].sort();
      const pillars = [...new Set(outcomes.map(item => item.pillar))].sort();
      pillarFilter.insertAdjacentHTML('beforeend', pillars.map(pillar => `<option value="${esc(pillar)}">${esc(pillar)}</option>`).join(''));
      if (periods.length) {
        fromFilter.min = periods[0]; fromFilter.max = periods.at(-1);
        throughFilter.min = periods[0]; throughFilter.max = periods.at(-1);
      }
      const formatPeriod = period => {
        const [year, month] = period.split('-').map(Number);
        return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      };
      const render = () => {
        const filtered = outcomes.filter(item => (!pillarFilter.value || item.pillar === pillarFilter.value) &&
          (!fromFilter.value || item.period >= fromFilter.value) && (!throughFilter.value || item.period <= throughFilter.value));
        if (!filtered.length) {
          root.innerHTML = '<p class="empty-state">No approved outcomes match those filters.</p>';
          status.textContent = outcomes.length ? '' : 'No approved outcomes are available yet.';
          return;
        }
        const groups = new Map();
        for (const item of filtered) {
          const key = `${item.pillar}\u0000${item.period}`;
          if (!groups.has(key)) groups.set(key, { pillar:item.pillar, period:item.period, outcomes:[] });
          groups.get(key).outcomes.push(item);
        }
        root.innerHTML = [...groups.values()].sort((a,b) => a.period.localeCompare(b.period) || a.pillar.localeCompare(b.pillar)).map(group =>
          `<section class="donor-impact-group"><div class="donor-impact-group-heading"><h2>${esc(group.pillar)}</h2><span>${esc(formatPeriod(group.period))}</span></div><div class="donor-impact-cards">${group.outcomes.map(item => `<article class="donor-impact-card"><strong>${esc(item.value)}</strong><h3>${esc(item.label)}</h3><p>${esc(item.definition)}</p></article>`).join('')}</div></section>`
        ).join('');
        status.textContent = `${filtered.length} approved outcome${filtered.length === 1 ? '' : 's'} shown.`;
      };
      form.addEventListener('input', render);
      form.addEventListener('change', render);
      form.addEventListener('reset', () => setTimeout(render, 0));
      render();
    } catch {
      status.textContent = 'Approved impact outcomes are temporarily unavailable. Please try again later.';
    }
  }

  function setupHomeCarousel(photos) {
    const candidates = array(photos).filter(item => safeImage(item.photo));
    const sourcePath = item => new URL(safeImage(item.photo), location.href).pathname.toLowerCase();
    const descriptions = item => [item.alt, item.caption]
      .map(value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
      .filter(Boolean);
    const workshopSlides = candidates.filter(item => {
      const description = descriptions(item).join(' ');
      return sourcePath(item).endsWith('/team-workshop.webp') ||
        (/workshop/.test(description) && /(team|community|group)/.test(description));
    });
    const preferredWorkshop = workshopSlides.find(item => sourcePath(item).endsWith('/team-workshop.webp')) || workshopSlides[0];
    const seenSources = new Set();
    const seenDescriptions = new Set();
    const slides = candidates.filter(item => {
      const src = sourcePath(item);
      const descriptionKeys = descriptions(item);
      const isDuplicateWorkshop = workshopSlides.includes(item) && item !== preferredWorkshop;
      if (isDuplicateWorkshop || seenSources.has(src) || descriptionKeys.some(key => seenDescriptions.has(key))) return false;
      seenSources.add(src);
      descriptionKeys.forEach(key => seenDescriptions.add(key));
      return true;
    });
    const carousel = document.querySelector('.carousel');
    const imageEl = carousel?.querySelector('.feature-photo');
    const stage = carousel?.querySelector('.carousel-stage');
    if (!carousel || !stage || !imageEl || slides.length < 2) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let current = 0;
    let timer;
    const stop = () => { clearInterval(timer); timer = undefined; };
    const start = () => {
      stop();
      if (!reducedMotion.matches) timer = setInterval(() => showSlide(current + 1), 9000);
    };
    const showSlide = index => {
      current = (index + slides.length) % slides.length;
      const slide = slides[current];
      const src = lowDataUrl(safeImage(slide.photo));
      const position = sourcePath(slide).endsWith('/team-workshop.webp') ? 'center 45%' : slide.position || 'center';
      const replaceImage = preload => {
        if (reducedMotion.matches) {
          imageEl.src = src;
          imageEl.alt = slide.alt || slide.caption || '';
          imageEl.style.objectPosition = position;
          return;
        }
        if (typeof imageEl.animate !== 'function') {
          imageEl.src = src;
          imageEl.alt = slide.alt || slide.caption || '';
          imageEl.style.objectPosition = position;
          return;
        }
        const incoming = preload;
        incoming.className = 'feature-photo';
        incoming.alt = slide.alt || slide.caption || '';
        incoming.style.objectPosition = position;
        incoming.style.position = 'absolute';
        incoming.style.inset = '0';
        incoming.style.width = '100%';
        incoming.style.height = '100%';
        incoming.style.zIndex = '2';
        incoming.setAttribute('aria-hidden', 'true');
        imageEl.style.position = 'absolute';
        imageEl.style.inset = '0';
        imageEl.style.zIndex = '1';
        stage.append(incoming);
        let completed = false;
        let outgoingMotion;
        let incomingMotion;
        const finish = () => {
          if (completed) return;
          completed = true;
          outgoingMotion?.cancel();
          incomingMotion?.cancel();
          imageEl.src = src;
          imageEl.alt = slide.alt || slide.caption || '';
          imageEl.style.objectPosition = position;
          imageEl.className = 'feature-photo';
          imageEl.style.position = '';
          imageEl.style.inset = '';
          imageEl.style.zIndex = '';
          incoming.remove();
        };
        const options = { duration: 1200, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'both' };
        outgoingMotion = imageEl.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-100%)' }], options);
        incomingMotion = incoming.animate([{ transform: 'translateX(100%)' }, { transform: 'translateX(0)' }], options);
        Promise.allSettled([outgoingMotion.finished, incomingMotion.finished]).then(finish);
        window.setTimeout(finish, 1300);
      };
      const preload = new Image();
      preload.onload = () => replaceImage(preload);
      preload.onerror = () => replaceImage(preload);
      preload.src = src;
    };

    imageEl.style.objectPosition = sourcePath(slides[0]).endsWith('/team-workshop.webp') ? 'center 45%' : slides[0].position || 'center';
    reducedMotion.addEventListener?.('change', event => { if (event.matches) stop(); else start(); });
    start();
  }

  // Load public problems and build an application form only when the selected
  // problem remains available and the account role may apply.
  async function setupBoard(auth, problemSlug) {
    const list = document.getElementById('board-problems');
    const formWrap = document.getElementById('application-form-wrap');
    try {
      const response = await fetch('/api/board/problems');
      const problems = response.ok ? await response.json() : [];
      const selected = problems.find(problem => problem.slug === problemSlug);
      list.innerHTML = problems.length ? `<div class="cards">${problems.map(problem => `<article class="card"><p class="eyebrow">${esc(problem.field || 'Open problem')}</p><h2>${esc(problem.title)}</h2><p>${esc(problem.summary || problem.description || '')}</p>${problem.goals ? `<p><strong>Goal:</strong> ${esc(problem.goals)}</p>` : ''}<a class="button" href="/board/${esc(problem.slug)}">View problem and apply</a></article>`).join('')}</div>` : blank('Open problems');
      if (selected && auth?.signedIn && auth.role !== 'applicant') {
        formWrap.innerHTML = `<div class="contact-box"><h2>Apply: ${esc(selected.title)}</h2><p>You are signed in with a ${esc(auth.role)} account. Sign out, then create or sign in with an Applicant account to submit a team application.</p></div>`;
      } else if (selected) {
        const accountFields = auth?.role === 'applicant' ? '' : `<fieldset><legend>Applicant account</legend><p>Create an account to submit and track this team application.</p><div class="form-grid"><label>First name<input name="firstName" required maxlength="200" autocomplete="given-name"></label><label>Last name<input name="lastName" required maxlength="200" autocomplete="family-name"></label><label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label><label>Password<input name="password" type="password" required minlength="12" maxlength="256" autocomplete="new-password"></label></div></fieldset>`;
        formWrap.innerHTML = `<form id="application-form" class="contact-box application-form"><input type="hidden" name="problemId" value="${esc(selected.id)}"><input type="hidden" name="token" value="${esc(auth?.formToken || '')}"><h2>Apply: ${esc(selected.title)}</h2><div class="form-grid"><label>Team name<input name="teamName" required maxlength="200"></label><label>University or institution<input name="institution" required maxlength="240"></label><label class="span-all">Project title<input name="projectTitle" required maxlength="240"></label><label class="span-all">Project summary<textarea name="summary" required minlength="50" maxlength="10000" rows="6"></textarea></label><div class="span-all"><label>Team members</label><div id="team-members"><div class="team-member-row"><input aria-label="Member name" placeholder="Name" required maxlength="200"><input aria-label="Member role" placeholder="Role" maxlength="120"></div></div><button class="button button-outline" type="button" id="add-team-member">Add a team member</button></div>${accountFields}</div><button class="button" type="submit">Submit application</button><p class="inquiry-status" role="status" aria-live="polite"></p></form>`;
        const form = document.getElementById('application-form');
        document.getElementById('add-team-member').addEventListener('click', () => {
          if (form.querySelectorAll('.team-member-row').length >= 12) return;
          document.getElementById('team-members').insertAdjacentHTML('beforeend', '<div class="team-member-row"><input aria-label="Member name" placeholder="Name" required maxlength="200"><input aria-label="Member role" placeholder="Role" maxlength="120"><button type="button" class="remove-member" aria-label="Remove member">Remove</button></div>');
        });
        form.addEventListener('click', event => { if (event.target.matches('.remove-member')) event.target.closest('.team-member-row').remove(); });
        form.addEventListener('submit', async event => {
          event.preventDefault();
          const status = form.querySelector('.inquiry-status');
          const fields = new FormData(form);
          const rows = [...form.querySelectorAll('.team-member-row')];
          const payload = {
            problemId: fields.get('problemId'), teamName: fields.get('teamName'), institution: fields.get('institution'),
            projectTitle: fields.get('projectTitle'), summary: fields.get('summary'),
            teamMembers: rows.map(row => ({ name: row.querySelector('[aria-label="Member name"]').value, role: row.querySelector('[aria-label="Member role"]').value })),
            token: fields.get('token'),
          };
          if (!auth?.signedIn) payload.account = { firstName: fields.get('firstName'), lastName: fields.get('lastName'), email: fields.get('email'), password: fields.get('password') };
          const submit = form.querySelector('[type="submit"]'); submit.disabled = true; status.textContent = 'Submitting…';
          try {
            const response = await fetch('/api/board/applications', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-form-token': payload.token }, body: JSON.stringify(payload) });
            const result = await response.json();
            if (!response.ok) { status.textContent = result.message || Object.values(result.errors || {}).join(' '); submit.disabled = false; return; }
            status.textContent = result.message;
            location.href = '/board/applications';
          } catch { status.textContent = 'Unable to connect. Please try again.'; submit.disabled = false; }
        });
        formWrap.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch { list.innerHTML = '<p role="status">Open problems are unavailable right now.</p>'; }
    if (auth?.role === 'applicant') setupApplicantDashboard(auth);
  }

  // Fetch the signed-in applicant's records; report forms are scoped to a
  // milestone and refresh the dashboard after a successful submission.
  async function setupApplicantDashboard(auth) {
    const root = document.getElementById('applicant-dashboard');
    if (!root) return;
    if (auth?.role !== 'applicant') { root.innerHTML = `<p>Sign in with your Applicant account to view applications and progress reports. ${link('/login', 'Log in')}</p>`; return; }
    try {
      const response = await fetch('/api/board/applications/mine');
      const apps = response.ok ? await response.json() : [];
      root.innerHTML = apps.length ? apps.map(application => `<article class="card application-summary"><p class="eyebrow">${esc(application.status.replaceAll('_', ' '))}</p><h3>${esc(application.project_title)}</h3><p>${esc(application.problem_title)} · ${esc(application.team_name)}</p><p>${esc(application.institution)}</p><p>${esc(application.summary)}</p><h4>Milestones and progress reports</h4>${array(application.milestones).length ? array(application.milestones).map(milestone => `<div class="milestone-card"><strong>${esc(milestone.sequence)}. ${esc(milestone.title)}</strong><span>${esc(milestone.status.replaceAll('_', ' '))}</span>${array(application.reports).filter(report => String(report.milestone_id) === String(milestone.id)).map(report => `<p class="report-state">Report submitted ${new Date(report.submitted_at).toLocaleDateString()} · ${esc(report.status.replaceAll('_', ' '))}${report.reviewer_notes ? ` · ${esc(report.reviewer_notes)}` : ''}</p>`).join('')}${milestone.status === 'pending' || milestone.status === 'needs_changes' ? `<form class="report-form" data-milestone="${esc(milestone.id)}"><label>Progress report<textarea name="report" minlength="20" maxlength="12000" required></textarea></label><label>Attachment link (optional)<input name="attachmentUrl" type="url" placeholder="https://"></label><button class="button" type="submit">Submit report</button><p role="status" aria-live="polite"></p></form>` : ''}</div>`).join('') : '<p>Milestones will appear here if the application is approved.</p>'}</article>`).join('') : '<p>You have not submitted any applications yet.</p>';
      root.querySelectorAll('.report-form').forEach(form => form.addEventListener('submit', async event => {
        event.preventDefault();
        const fields = new FormData(form);
        const token = auth.formToken;
        const response = await fetch(`/api/board/milestones/${encodeURIComponent(form.dataset.milestone)}/reports`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-form-token': token }, body: JSON.stringify({ report: fields.get('report'), attachmentUrl: fields.get('attachmentUrl'), token }) });
        const result = await response.json();
        form.querySelector('[role="status"]').textContent = result.message || 'Could not submit report.';
        if (response.ok) setupApplicantDashboard(auth);
      }));
    } catch { root.innerHTML = '<p role="status">Your applications are unavailable right now.</p>'; }
  }

  session().then(async auth => {
    installNavigation(auth);
    const [remote, totals] = await Promise.all([getContent(), getImpactResults()]);
    publicApi(remote || {}, auth, totals);
  });
})();
