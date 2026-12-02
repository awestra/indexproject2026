/* Page sections are assembled from the published content snapshot. */
(() => {
  const c = window.SRCA_CONTENT;
  const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  document.querySelectorAll('[data-org-name]').forEach(el => el.textContent = c.name);
  document.querySelectorAll('[data-org-short]').forEach(el => el.textContent = c.shortName);
  document.getElementById('copyright').textContent = `© ${new Date().getFullYear()} ${c.name}`;
  const nav = document.getElementById('nav');
  const onAdminPage = /^\/admin\/?$/i.test(location.pathname);
  if (onAdminPage) {
    document.title = 'Admin dashboard | SRCA';
    document.querySelector('.site-footer a[href="#home"]').href = '/#home';
  }
  const cards = list => list.map(item => `<article class="card"><h3>${esc(item.title || item.area)}</h3><p>${esc(item.detail || item.result)}</p></article>`).join('');
  const photo = (item, className='') => item.photo ? `<img class="${className}" src="${esc(item.photo)}" alt="${esc(item.alt)}">` : `<div class="photo-placeholder ${className}" role="img" aria-label="${esc(item.alt)}">Photo placeholder</div>`;
  const publicCards = (items, id, heading) => items.length ? `<section class="section section-soft" id="${id}"><div class="container"><h2>${heading}</h2><div class="cards">${items.map(item => `<article class="card">${item.image ? photo(item.image, 'site-card-photo') : ''}<h3>${esc(item.title)}</h3><p class="site-copy">${esc(item.body)}</p></article>`).join('')}</div></div></section>` : '';
  if (!onAdminPage) document.getElementById('site').innerHTML = `
    <section class="hero" id="home">${c.homeSlides.length ? `<div class="carousel" aria-roledescription="carousel" aria-label="Scenes from SRCA's work"><div class="carousel-stage">${photo(c.homeSlides[0],'feature-photo')}<div class="carousel-controls"><div class="carousel-dots" role="group" aria-label="Choose a photo">${c.homeSlides.map((_,i)=>`<button type="button" class="carousel-dot${i===0?' active':''}" data-slide="${i}" aria-label="Show photo ${i+1}" aria-current="${i===0?'true':'false'}"></button>`).join('')}</div></div></div></div>` : ''}<div class="hero-copy"><h1 class="sr-only">Solomon Rise &amp; Care Association</h1><p class="lead">${esc(c.intro)}</p><p class="place">${esc(c.location)}</p></div><div class="home-actions"><a class="button" href="#donate">Donate</a><a class="button button-green" href="#contact">Contact</a><a class="button button-outline" href="#about">About us</a></div></section>
    <section class="section section-accent" id="donate"><div class="container narrow"><p class="eyebrow">Donate</p><h2>${esc(c.donateTitle)}</h2><p>${esc(c.donationNote)}</p><a class="inline-link" href="#contact">Ask about giving →</a></div></section>
    <section class="section" id="about"><div class="container narrow"><p class="eyebrow">About ${esc(c.shortName)}</p><h2>${esc(c.aboutTitle)}</h2><p class="quote">“${esc(c.mission)}”</p><h3>Who we serve</h3><p>${esc(c.audience)}</p><h3>How needs are identified</h3><p>${esc(c.approach)}</p></div></section>
    <section class="section section-soft" id="work"><div class="container"><p class="eyebrow">Our work</p><h2>${esc(c.workTitle)}</h2><div class="cards">${cards(c.work)}</div></div></section>
    <section class="section section-dark" id="impact"><div class="container"><p class="eyebrow">Impact</p><h2>${esc(c.impactTitle)}</h2><a class="inline-link" href="/impact-map/">Explore the impact map &#8594;</a><p class="section-intro">SRCA program results reported for ${esc(c.reportingPeriod)}.</p><div class="cards">${cards(c.impact)}</div><p class="small">${esc(c.impactSource)}</p></div></section>
    <section class="section section-accent" id="involved"><div class="container"><p class="eyebrow">Get involved</p><h2>${esc(c.involvedTitle)}</h2><div class="cards">${c.audiences.map(x=>`<article class="card"><h3>${esc(x.title)}</h3><p>${esc(x.detail)}</p><a class="inline-link" href="#contact">${esc(x.link)} →</a></article>`).join('')}</div></div></section>
    <section class="section" id="next"><div class="container narrow"><p class="eyebrow">Looking ahead</p><h2>${esc(c.nextTitle)}</h2><p>${esc(c.nextIntro)}</p><p>${esc(c.nextPlans)}</p></div></section>
    ${publicCards(c.businesses, 'businesses', 'Business profiles')}
    ${publicCards(c.stories, 'stories', 'Stories')}
    <section class="section" id="accountability"><div class="container narrow"><p class="eyebrow">Accountability</p><h2>${esc(c.accountabilityTitle)}</h2><p>${esc(c.accountability)}</p><p class="small">${esc(c.reportsNote)}</p></div></section>
    <section class="section section-soft" id="contact"><div class="container contact"><div class="contact-story"><p class="eyebrow">Make a difference</p><h2>${esc(c.contactTitle)}</h2><p>${esc(c.contactIntro)}</p><div class="support-cards" aria-label="Ways to get involved">
<button type="button" class="support-card" data-support="Volunteer" aria-pressed="false"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="24" cy="13" r="6"/><circle cx="9" cy="19" r="4"/><circle cx="39" cy="19" r="4"/><path d="M13 37v-5a11 11 0 0 1 22 0v5M3 35v-4a7 7 0 0 1 10-6M45 35v-4a7 7 0 0 0-10-6"/></svg><strong>Volunteer</strong><span>Share your time and skills.</span><span class="support-action">Get started →</span></button>
<button type="button" class="support-card" data-support="Donor" aria-pressed="false"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M24 40 7 23C-5 10 14 0 24 13 34 0 53 10 41 23Z" stroke-linejoin="round"/></svg><strong>Donate</strong><span>Support local community priorities.</span><span class="support-action">Explore giving →</span></button>
<button type="button" class="support-card" data-support="Partner" aria-pressed="false"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 17 9-9 9 5 6-3 18 13-8 12-5-1-4 5-5-2-4 2L5 26Zm9-9 3 15 7-5 14 13M9 30l5-5m1 10 5-6m1 9 5-6M36 15l-5 8"/></svg><strong>Partner</strong><span>Build opportunities together.</span><span class="support-action">Let’s collaborate →</span></button>
</div><div class="contact-next"><h3>Every contribution matters.</h3><p>Tell us how you would like to help using the form. SRCA can connect you with the appropriate team member.</p></div>${c.contactEmail ? `<p>Email us at <a href="mailto:${esc(c.contactEmail)}">${esc(c.contactEmail)}</a>.</p>` : ''}</div><div class="contact-box"><h3>Contact us</h3><div id="inquiry-form-root"></div></div></div></section>
    `;
  fetch('/session').then(response => response.ok ? response.json() : null).then(session => {
    const loginLink = nav.querySelector('a[href="/login"]');
    if (session?.demoLoginToken) {
      loginLink?.insertAdjacentHTML('afterend', `
        <form method="post" action="/staff/demo-login">
          <input type="hidden" name="token" value="${esc(session.demoLoginToken)}">
          <button class="nav-logout" type="submit">Demo admin</button>
        </form>`);
    }
    if (!session?.signedIn) return;
    loginLink?.insertAdjacentHTML('beforebegin', `
      <details class="nav-profile">
        <summary>Profile</summary>
        <div class="card profile-menu">
          <p>Role <strong class="profile-role">${esc(session.role)}</strong></p>
          ${(session.sections?.length || session.admin) ? (onAdminPage
            ? '<p><a href="/">Home site</a></p>'
            : '<p><a href="/admin">Admin dashboard</a></p>') : ''}
          ${session.demoRoles ? `
            <form class="profile-preview" action="/staff/demo-role" method="post">
              <input type="hidden" name="token" value="${esc(session.logoutToken)}">
              <label for="preview-role">Preview role</label>
              <select id="preview-role" name="role">
                ${session.demoRoles.map(role => `<option value="${esc(role)}" ${role === session.role ? 'selected' : ''}>${esc(role[0].toUpperCase() + role.slice(1))}</option>`).join('')}
              </select>
              <button class="nav-logout" type="submit">Switch role</button>
            </form>` : ''}
          <form action="/staff/logout" method="post">
            <input type="hidden" name="token" value="${esc(session.logoutToken)}">
            <button class="nav-logout" type="submit">Log out</button>
          </form>
        </div>
      </details>`);
    loginLink?.remove();
  }).catch(() => {});
  const toggle = document.querySelector('.menu-toggle');
  document.querySelector('.site-header').addEventListener('keydown', e => { if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') { toggle.click(); toggle.focus(); } });
  toggle.addEventListener('click', () => { const open = toggle.getAttribute('aria-expanded') === 'true'; toggle.setAttribute('aria-expanded', String(!open)); document.getElementById('nav').classList.toggle('open', !open); });
  document.getElementById('nav').addEventListener('click', e => { if(e.target.closest('a')) { toggle.setAttribute('aria-expanded','false'); document.getElementById('nav').classList.remove('open'); } });
  if (onAdminPage || !c.homeSlides.length) return;
  const slides = c.homeSlides;
  let current = 0;
  const carousel = document.querySelector('.carousel');
  const controls = carousel.querySelector('.carousel-controls');
  controls.insertAdjacentHTML('beforeend', '<button type="button" class="carousel-pause" aria-label="Pause slideshow">Pause</button>');
  const pause = controls.querySelector('.carousel-pause');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let paused = reducedMotion.matches;
  let timer;
  const showSlide = index => {
    current = (index + slides.length) % slides.length;
    carousel.querySelector('.feature-photo').outerHTML = photo(slides[current], 'feature-photo');
    carousel.querySelectorAll('.carousel-dot').forEach((dot, i) => {
      dot.classList.toggle('active', i === current);
      dot.setAttribute('aria-current', String(i === current));
    });
  };
  const stop = () => clearInterval(timer);
  const start = () => {
    stop();
    if (!paused && !carousel.matches(':hover') && !carousel.contains(document.activeElement) && slides.length > 1) timer = setInterval(() => showSlide(current + 1), 5000);
  };
  const updatePause = () => {
    pause.textContent = paused ? 'Play' : 'Pause';
    pause.setAttribute('aria-label', paused ? 'Play slideshow' : 'Pause slideshow');
  };
  updatePause();
  pause.addEventListener('click', () => { paused = !paused; updatePause(); stop(); if (!paused) timer = setInterval(() => showSlide(current + 1), 5000); });
  carousel.addEventListener('click', e => { const dot = e.target.closest('[data-slide]'); if (dot) { stop(); showSlide(Number(dot.dataset.slide)); } });
  carousel.addEventListener('mouseenter', stop);
  carousel.addEventListener('mouseleave', start);
  carousel.addEventListener('focusin', stop);
  carousel.addEventListener('focusout', e => { if (!carousel.contains(e.relatedTarget)) setTimeout(start, 0); });
  reducedMotion.addEventListener('change', e => { paused = e.matches; updatePause(); start(); });
  start();
})();
