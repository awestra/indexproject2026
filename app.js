/* Page sections are assembled from the editable content.js file. */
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
  if (!onAdminPage) document.getElementById('site').innerHTML = `
    <section class="hero" id="home"><div class="carousel" aria-roledescription="carousel" aria-label="Scenes from SRCA's work"><div class="carousel-stage">${photo(c.homeSlides[0],'feature-photo')}<div class="carousel-controls"><div class="carousel-dots" role="group" aria-label="Choose a photo">${c.homeSlides.map((_,i)=>`<button type="button" class="carousel-dot${i===0?' active':''}" data-slide="${i}" aria-label="Show photo ${i+1}" aria-current="${i===0?'true':'false'}"></button>`).join('')}</div></div></div></div><div class="hero-copy"><p class="lead">${esc(c.intro)}</p><p class="place">${esc(c.location)}</p></div><div class="home-actions"><a class="button" href="#donate">Donate</a><a class="button button-green" href="#contact">Contact</a><a class="button button-outline" href="#about">About us</a></div></section>
    <section class="section section-accent" id="donate"><div class="container narrow"><p class="eyebrow">Donate</p><h2>Support community priorities.</h2><p>${esc(c.donationNote)}</p><a class="inline-link" href="#contact">Ask about giving →</a></div></section>
    <section class="section" id="about"><div class="container narrow"><p class="eyebrow">About ${esc(c.shortName)}</p><h2>Rooted in care. Focused on possibility.</h2><p class="quote">“${esc(c.mission)}”</p><h3>Who we serve</h3><p>${esc(c.audience)}</p><h3>How needs are identified</h3><p>${esc(c.approach)}</p></div></section>
    <section class="section section-soft" id="work"><div class="container"><p class="eyebrow">Our work</p><h2>Three connected areas of support</h2><div class="cards">${cards(c.work)}</div></div></section>
    <section class="section section-dark" id="impact"><div class="container"><p class="eyebrow">Impact</p><h2>Practical support, community by community.</h2><p class="section-intro">SRCA program results reported for ${esc(c.reportingPeriod)}.</p><div class="cards">${cards(c.impact)}</div><p class="small">Source: SR&amp;C program data, ${esc(c.reportingPeriod)}. Figures describe reported program reach; they do not by themselves measure long-term outcomes.</p></div></section>
    <section class="section section-accent" id="involved"><div class="container"><p class="eyebrow">Get involved</p><h2>Bring what you do well.</h2><div class="cards">${c.audiences.map(x=>`<article class="card"><h3>${esc(x.title)}</h3><p>${esc(x.detail)}</p><a class="inline-link" href="#contact">${esc(x.link)} →</a></article>`).join('')}</div></div></section>
    <section class="section" id="next"><div class="container narrow"><p class="eyebrow">Looking ahead</p><h2>A job first, then a business.</h2><p>After learning that many microloan-supported businesses struggled, SRCA is exploring a job-first approach: build work experience through local employment, then create pathways to business ownership.</p><p>Ideas under consideration include a women-led café or shave ice shop and farming projects. These are pilots in development, not confirmed services. A possible reusable-pad and menstrual-health initiative is also being explored with World Vision.</p></div></section>
    <section class="section" id="accountability"><div class="container narrow"><p class="eyebrow">Accountability</p><h2>Trust is built through openness.</h2><p>${esc(c.accountability)}</p><p class="small">Reports, financial information, and policies: [to be published when approved].</p></div></section>
    <section class="section section-soft" id="contact"><div class="container contact"><div><p class="eyebrow">Contact</p><h2>Start a conversation.</h2><p>For inquiries about support or collaboration, ${c.contactEmail ? `email <a href="mailto:${esc(c.contactEmail)}">${esc(c.contactEmail)}</a>.` : 'SRCA contact details will be added here when available.'}</p></div><div class="contact-box"><h3>Inquiry form</h3><p>Online inquiries are not connected yet. Please check back when contact details are published.</p></div></div></section>
    `;
  fetch('/session').then(response => response.ok ? response.json() : null).then(session => {
    if (!session?.signedIn) return;
    const loginLink = nav.querySelector('a[href="/login"]');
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
  toggle.addEventListener('click', () => { const open = toggle.getAttribute('aria-expanded') === 'true'; toggle.setAttribute('aria-expanded', String(!open)); document.getElementById('nav').classList.toggle('open', !open); });
  document.getElementById('nav').addEventListener('click', e => { if(e.target.closest('a')) { toggle.setAttribute('aria-expanded','false'); document.getElementById('nav').classList.remove('open'); } });
  if (onAdminPage) return;
  const slides = c.homeSlides;
  const dots = [...document.querySelectorAll('.carousel-dot')];
  let current = 0;
  const showSlide = index => { current = (index + slides.length) % slides.length; const active=slides[current]; document.querySelector('.carousel-stage').innerHTML=`${photo(active,'feature-photo')}<div class="carousel-controls"><div class="carousel-dots" role="group" aria-label="Choose a photo">${slides.map((_,i)=>`<button type="button" class="carousel-dot${i===current?' active':''}" data-slide="${i}" aria-label="Show photo ${i+1}" aria-current="${i===current?'true':'false'}"></button>`).join('')}</div></div>`; };
  const carousel = document.querySelector('.carousel');
  let timer;
  carousel.addEventListener('click', e => { const dot=e.target.closest('[data-slide]'); if(dot) showSlide(Number(dot.dataset.slide)); });
  carousel.addEventListener('mouseenter',()=>clearInterval(timer));
  carousel.addEventListener('mouseleave',()=>{if(!window.matchMedia('(prefers-reduced-motion: reduce)').matches) timer=setInterval(()=>showSlide(current+1),5000)});
  carousel.addEventListener('focusin',()=>clearInterval(timer));
  carousel.addEventListener('focusout',e=>{if(!carousel.contains(e.relatedTarget)&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches) timer=setInterval(()=>showSlide(current+1),5000)});
  if(slides.length>1&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches) timer=setInterval(()=>showSlide(current+1),5000);
})();
