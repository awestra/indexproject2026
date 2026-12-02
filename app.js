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
  const card = (item, href, kind = '') => `<article class="card profile-card">${image(item.photo, item.photoAlt || item.title, 'profile-photo')}<div><p class="eyebrow">${esc(kind || item.category || '')}</p><h3>${href ? link(href, item.title) : esc(item.title)}</h3><p>${esc(item.summary || item.detail || item.description || '')}</p>${href ? link(href, 'View details', 'inline-link') : ''}</div></article>`;
  const items = list => array(list).map(item => `<li>${esc(typeof item === 'string' ? item : item.title || item.text || '')}</li>`).join('');
  const section = (title, content, cls = '') => `<section class="section ${cls}"><div class="container"><h2>${esc(title)}</h2>${content}</div></section>`;
  const blank = (subject, action = '') => `<div class="empty-state"><p>${esc(subject)} will appear here when SR&C publishes approved information.</p>${action}</div>`;
  const fundingCards = value => {
    const rows = [...String(value || '').matchAll(/(\d{1,3})%\s*([^,;.]+)/g)]
      .map(match => ({ amount: Math.max(0, Math.min(100, Number(match[1]))), label: match[2].trim().replace(/^and\s+/i, '') }))
      .filter(row => row.label);
    return rows.length ? `<div class="allocation-grid">${rows.map(row => `<article class="allocation-card"><strong>${row.amount}%</strong><span>${esc(row.label)}</span><div class="progress-track" role="img" aria-label="${row.amount}% allocation"><span style="width:${row.amount}%"></span></div></article>`).join('')}</div><p class="small">${esc(value)}</p>` : `<p>${esc(value)}</p>`;
  };

  document.querySelectorAll('[data-org-name]').forEach(el => { el.textContent = fallback.name; });
  document.querySelectorAll('[data-org-short]').forEach(el => { el.textContent = fallback.shortName; });
  const copyright = document.getElementById('copyright');
  if (copyright) copyright.textContent = `© ${new Date().getFullYear()} ${fallback.name}`;

  async function session() {
    try { return await (await fetch('/session', { credentials: 'same-origin' })).json(); }
    catch { return { signedIn: false, formToken: '' }; }
  }
  function installNavigation(auth) {
    const login = nav?.querySelector('a[href="/login"]');
    if (auth?.signedIn && login) {
      login.insertAdjacentHTML('beforebegin', `<details class="nav-profile"><summary>${esc(auth.role === 'applicant' ? 'My account' : 'Staff')}</summary><div class="card profile-menu">${auth.role === 'applicant' ? '<p><a href="/board/applications">My applications</a></p>' : auth.sections?.length ? '<p><a href="/admin">Admin dashboard</a></p>' : ''}<form action="/staff/logout" method="post"><input type="hidden" name="token" value="${esc(auth.logoutToken)}"><button class="nav-logout" type="submit">Log out</button></form></div></details>`);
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
    document.title = 'Admin dashboard | SR&C';
    session().then(installNavigation);
    return;
  }

  const getContent = async () => {
    try {
      const response = await fetch('/api/public/content');
      return response.ok ? response.json() : {};
    } catch { return {}; }
  };
  const publicApi = (content, auth) => {
    const page = content.page?.find(item => item.slug === 'global')?.body || {};
    const reportingPeriod = page.reportingPeriod || fallback.reportingPeriod;
    const pillarRecords = array(content.pillar);
    const pillars = pillarRecords.length ? pillarRecords : fallback.work;
    const results = array(content.result).length ? content.result : fallback.impact;
    const businesses = array(content.business);
    const projects = array(content.project);
    const people = array(content.contact).length ? content.contact : content.leadership || fallback.contacts;
    const partners = array(content.partner).length ? content.partner : fallback.partners;
    const reports = array(content.report);
    const stories = array(content.story).length ? content.story : fallback.stories;
    const photos = array(page.homeSlides).length ? page.homeSlides : array(fallback.homeSlides);
    const current = (type, collection, base) => {
      const name = route.split('/').filter(Boolean).at(-1);
      return collection.find(item => item.slug === name) || base;
    };
    const workHref = item => `/our-work?pillar=${encodeURIComponent(item.slug || slug(item.title))}`;
    let title = fallback.name;
    let description = '';
    let contentHtml = '';

    if (route === '/') {
if (route === '/') {
  title = 'Home | SR&C';
  const validPhotos = photos.filter(item => safeImage(item.photo));
  const firstPhoto = validPhotos[0];
  const carouselDots = validPhotos.map((_, index) => `<button type="button" class="carousel-dot${index === 0 ? ' active' : ''}" data-slide="${index}" aria-label="Show photo ${index + 1} of ${validPhotos.length}" aria-current="${index === 0 ? 'true' : 'false'}"></button>`).join('');
  const carousel = firstPhoto ? `<div class="carousel" role="region" aria-roledescription="carousel" aria-label="Scenes from SR&C work"><div class="carousel-stage">${image(firstPhoto.photo, firstPhoto.alt || firstPhoto.caption || '', 'feature-photo', 'eager')}${validPhotos.length > 1 ? `<div class="carousel-controls" role="group" aria-label="Photo controls"><div class="carousel-dots" role="group" aria-label="Choose a photo">${carouselDots}</div><button class="carousel-pause" type="button" aria-pressed="false">Pause</button></div>` : ''}</div></div>` : '';
  contentHtml = `<section class="hero" id="home">${carousel}<div class="hero-copy"><p class="eyebrow">${esc(page.location || fallback.location)}</p><h1>${esc(page.homeHeadline || 'Growing opportunity with dignity and care.')}</h1><p class="lead">${esc(page.mission || fallback.mission)}</p><div class="home-actions">${link('/our-work', 'Explore our work', 'button')}${link('/impact-map', 'See our impact', 'button button-outline')}</div></div></section>
    <section class="section section-soft"><div class="container"><p class="eyebrow">Our focus</p><h2>Local priorities, practical support.</h2><div class="cards">${pillars.map(item => card(item, workHref(item), 'Pillar')).join('')}</div></div></section>
    <section class="section section-dark"><div class="container"><p class="eyebrow">Headline results · ${esc(reportingPeriod)}</p><h2>Progress made together.</h2><div class="result-grid">${results.slice(0, 4).map(item => `<article class="result-card"><strong>${esc(item.title || item.metric || item.area)}</strong><p>${esc(item.detail || item.result || item.description)}</p></article>`).join('')}</div><p class="small">Source: SR&amp;C program data, ${esc(reportingPeriod)}. Figures describe reported program reach, not long-term outcomes.</p>${link('/accountability', 'Read our accountability information', 'inline-link')}</div></section>`;
} else if (route === '/about') {
  title = 'About | SR&C';
        <section class="section section-soft"><div class="container"><p class="eyebrow">Our focus</p><h2>Local priorities, practical support.</h2><div class="cards">${pillars.map(item => card(item, workHref(item), 'Pillar')).join('')}</div></div></section>
        <section class="section section-dark"><div class="container"><p class="eyebrow">Headline results · ${esc(reportingPeriod)}</p><h2>Progress made together.</h2><div class="result-grid">${results.slice(0, 4).map(item => `<article class="result-card"><strong>${esc(item.title || item.metric || item.area)}</strong><p>${esc(item.detail || item.result || item.description)}</p></article>`).join('')}</div><p class="small">Source: SR&amp;C program data, ${esc(reportingPeriod)}. Figures describe reported program reach, not long-term outcomes.</p>${link('/accountability', 'Read our accountability information', 'inline-link')}</div></section>`;
    } else if (route === '/about') {
      title = 'About | SR&C';
      const about = content.page?.find(item => item.slug === 'about')?.body || {};
      const lead = array(content.leadership).length ? content.leadership : fallback.leadership;
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">About SR&C</p><h1>${esc(about.headline || 'Rooted in care. Focused on possibility.')}</h1><p class="lead">${esc(page.mission || fallback.mission)}</p></div></section>
        <section class="section"><div class="container narrow"><h2>Our history</h2>${about.history ? `<p>${esc(about.history)}</p>` : blank('History')}</div></section>
        <section class="section section-soft"><div class="container"><h2>Board and leadership</h2>${lead.length ? `<div class="cards">${lead.map(item => card(item, null, item.role || 'Leadership')).join('')}</div>` : blank('Leadership profiles')}</div></section>
        <section class="section section-soft"><div class="container"><h2>Our partners</h2>${partners.length ? `<div class="cards">${partners.map(item => card(item, item.url, 'Partner')).join('')}</div>` : blank('Partner profiles')}</div></section>
        <section class="section legal-status-section"><div class="container narrow"><h3>Legal status</h3>${about.legalStatus ? `<p>${esc(about.legalStatus)}</p>` : blank('Legal status')}</div></section>`;
    } else if (route === '/our-work') {
      title = 'Our work | SR&C';
      const selectedSlug = new URLSearchParams(location.search).get('pillar') || pillars[0]?.slug || slug(pillars[0]?.title);
      const pillar = pillars.find(item => (item.slug || slug(item.title)) === selectedSlug) || pillars[0];
      const tabs = pillars.map(item => `<a role="tab" aria-selected="${(item.slug || slug(item.title)) === (pillar?.slug || slug(pillar?.title))}" href="${workHref(item)}">${esc(item.title)}</a>`).join('');
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Our work</p><h1>Pillars of focus</h1><p class="lead">Programs are shaped around needs identified with local communities.</p></div></section>
        <section class="section"><div class="container"><div class="tabs" role="tablist" aria-label="Focus areas">${tabs}</div>${pillar ? `<article class="pillar-detail"><h2>${esc(pillar.title)}</h2><p class="lead">${esc(pillar.detail || pillar.summary || '')}</p>${image(pillar.photo, pillar.photoAlt || pillar.title, 'pillar-photo')}<div class="pillar-columns"><div><h3>Goals</h3>${array(pillar.goals).length ? `<ul>${items(pillar.goals)}</ul>` : blank('Goals')}</div><div><h3>Projects</h3>${array(pillar.projects).length ? `<ul>${items(pillar.projects)}</ul>` : blank('Projects')}</div><div><h3>Results</h3>${array(pillar.results).length ? `<ul>${items(pillar.results)}</ul>` : blank('Results')}</div></div><h3>Success stories</h3>${array(pillar.stories).length ? `<div class="cards">${pillar.stories.map(item => card(item, null, 'Story')).join('')}</div>` : blank('Stories')}</article>` : blank('Pillars')}</div></section>`;
    } else if (route === '/impact-map') {
      title = 'Impact map | SR&C';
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
      title = record ? `${record.title} | SR&C businesses` : 'Our businesses | SR&C';
      if (record) {
        const progress = Math.max(0, Math.min(100, Number(record.sustainabilityPercent || 0)));
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">SR&C business</p><h1>${esc(record.title)}</h1><p class="lead">${esc(record.description || record.summary || '')}</p></div></section><section class="section"><div class="container profile-layout">${image(record.photo, record.photoAlt || record.title, 'detail-photo')}<div><h2>At a glance</h2><dl class="facts"><dt>People employed</dt><dd>${esc(record.peopleEmployed ?? 'Not published')}</dd><dt>Started</dt><dd>${esc(record.startDate || 'Not published')}</dd></dl><h3>Progress toward self-sustaining</h3><div class="progress-track" role="progressbar" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span style="width:${progress}%"></span></div><p>${record.sustainabilityPercent == null ? 'Progress data not published.' : `${progress}% reported progress`}</p><h3>What it does</h3><p>${esc(record.description || '')}</p>${record.people ? `<p>${esc(record.people)}</p>` : ''}</div></div></section>${array(record.results).length ? section('Results', `<ul>${items(record.results)}</ul>`, 'section-soft') : ''}`;
      } else {
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Our businesses</p><h1>Local enterprise and livelihoods</h1><p class="lead">Meet SR&C businesses and learn how each is progressing toward self-sustainability.</p></div></section><section class="section"><div class="container">${businesses.length ? `<div class="cards">${businesses.map(item => card(item, `/businesses/${item.slug}`, 'Business')).join('')}</div>` : blank('Business profiles')}</div></section>`;
      }
    } else if (route === '/projects' || route.startsWith('/projects/')) {
      const record = route === '/projects' ? null : current('project', projects);
      title = record ? `${record.title} | SR&C projects` : 'Our projects | SR&C';
      if (record) {
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">SR&C project</p><h1>${esc(record.title)}</h1></div></section><section class="section"><div class="container profile-layout">${image(record.photo, record.photoAlt || record.title, 'detail-photo')}<div><h2>Project details</h2><dl class="facts"><dt>Start date</dt><dd>${esc(record.startDate || 'Not published')}</dd></dl><h3>Description</h3><p>${esc(record.description || '')}</p></div></div></section>`;
      } else {
        contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Our projects</p><h1>Practical work with lasting impact</h1></div></section><section class="section"><div class="container">${projects.length ? `<div class="cards">${projects.map(item => card(item, `/projects/${item.slug}`, 'Project')).join('')}</div>` : blank('Project profiles')}</div></section>`;
      }
    } else if (route === '/accountability') {
      title = 'Accountability | SR&C';
      const body = content.page?.find(item => item.slug === 'accountability')?.body || {};
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Accountability</p><h1>${esc(body.headline || 'Trust is built through openness.')}</h1><p class="lead">${esc(body.intro || fallback.accountability)}</p></div></section><section class="section"><div class="container"><h2>Where the money goes</h2>${body.fundingSummary ? fundingCards(body.fundingSummary) : blank('Funding breakdown')}<h2>Annual reports and governance</h2>${reports.length ? `<ul class="document-list">${reports.map(item => `<li>${link(item.url || '#', item.title)}${item.year ? ` <span>${esc(item.year)}</span>` : ''}</li>`).join('')}</ul>` : blank('Annual reports and governance documents')}</div></section>`;
    } else if (route === '/board/applications') {
      title = 'My applications | SR&C';
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">University project board</p><h1>My applications</h1></div></section><section class="section"><div class="container" id="applicant-dashboard">Loading your applications…</div></section>`;
      setTimeout(() => setupApplicantDashboard(auth), 0);
    } else if (route === '/board' || route === '/apply' || (route.startsWith('/board/') && route !== '/board/applications')) {
      title = 'University project board | SR&C';
      const problemSlug = route.startsWith('/board/') && route !== '/board/applications' ? route.split('/').at(-1) : null;
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">University project board</p><h1>Open problems for student teams</h1><p class="lead">Explore practical challenges where student research and collaboration can support SR&C’s work.</p></div></section><section class="section"><div class="container"><div id="board-problems">Loading open problems…</div><div id="application-form-wrap"></div></div></section><section class="section section-soft"><div class="container"><h2>Applications and progress</h2><div id="applicant-dashboard">${auth?.role === 'applicant' ? 'Loading your applications…' : `<p>Teams can create an Applicant account when they submit an application. ${link('/login', 'Already have an account? Log in.')}</p>`}</div></div></section>`;
      setTimeout(() => setupBoard(auth, problemSlug), 0);
    } else if (route === '/contact') {
      title = 'Contact | SR&C';
      contentHtml = `<section class="page-hero"><div class="container"><p class="eyebrow">Contact</p><h1>Connect with the SR&C team</h1><p class="lead">Reach our public relations team or send an inquiry.</p></div></section><section class="section"><div class="container"><h2>Public relations</h2>${people.length ? `<div class="cards">${people.map(item => `<article class="card person-card">${image(item.photo, item.photoAlt || item.name || item.title, 'person-photo')}<h3>${esc(item.name || item.title)}</h3><p>${esc(item.role || item.title || '')}</p>${item.email ? `<a href="mailto:${esc(item.email)}">${esc(item.email)}</a>` : ''}${item.phone ? `<p>${esc(item.phone)}</p>` : ''}</article>`).join('')}</div>` : blank('PR team profiles')}<div class="contact contact-page"><div><h2>Send an inquiry</h2><p>Share your question or interest and the appropriate SR&C team member can follow up.</p></div><div class="contact-box"><div id="inquiry-form-root"></div></div></div></div></section>`;
    } else {
      title = 'Page not found | SR&C';
      contentHtml = `<section class="page-hero"><div class="container"><h1>Page not found</h1><p>${link('/', 'Return to the home page')}</p></div></section>`;
    }

    document.title = title;
    site.innerHTML = contentHtml;
    if (route === '/') setupHomeCarousel(photos);

    if (document.getElementById('inquiry-form-root')) {
      const inquiryScript = document.createElement('script');
      inquiryScript.src = '/inquiry-form.js';
      inquiryScript.defer = true;
      document.head.append(inquiryScript);
    }

    window.initInquiryForm?.();
    window.initInquiryForm?.();
  };

  function setupHomeCarousel(photos) {
    const slides = array(photos).filter(item => safeImage(item.photo));
    const carousel = document.querySelector('.carousel');
    const imageEl = carousel?.querySelector('.feature-photo');
    const dots = [...(carousel?.querySelectorAll('.carousel-dot') || [])];
    if (!carousel || !imageEl || slides.length < 2 || dots.length < 2) return;

    const pauseButton = carousel.querySelector('.carousel-pause');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let current = 0;
    let timer;
    let paused = reducedMotion.matches;
    let hovered = false;
    let focused = false;
    if (pauseButton && paused) {
      pauseButton.textContent = 'Play';
      pauseButton.setAttribute('aria-pressed', 'true');
    }
    const stop = () => { clearInterval(timer); timer = undefined; };
    const start = () => {
      stop();
      if (!paused && !hovered && !focused && !reducedMotion.matches) timer = setInterval(() => showSlide(current + 1), 6000);
    };
    const showSlide = index => {
      current = (index + slides.length) % slides.length;
      const slide = slides[current];
      imageEl.src = safeImage(slide.photo);
      imageEl.alt = slide.alt || slide.caption || '';
      imageEl.style.objectPosition = slide.position || 'center';
      dots.forEach((dot, dotIndex) => {
        const active = dotIndex === current;
        dot.classList.toggle('active', active);
        dot.setAttribute('aria-current', String(active));
      });
    };

    carousel.addEventListener('click', event => {
      const dot = event.target.closest('[data-slide]');
      if (dot) showSlide(Number(dot.dataset.slide));
      if (event.target === pauseButton) {
        paused = !paused;
        pauseButton.textContent = paused ? 'Play' : 'Pause';
        pauseButton.setAttribute('aria-pressed', String(paused));
        start();
      }
    });
    carousel.addEventListener('mouseenter', () => { hovered = true; stop(); });
    carousel.addEventListener('mouseleave', () => { hovered = false; start(); });
    carousel.addEventListener('focusin', () => { focused = true; stop(); });
    carousel.addEventListener('focusout', event => { if (!carousel.contains(event.relatedTarget)) { focused = false; start(); } });
    reducedMotion.addEventListener?.('change', event => { if (event.matches) stop(); else start(); });
    start();
  }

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
    const remote = await getContent();
    publicApi(remote || {}, auth);
  });
})();
