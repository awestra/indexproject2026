/* Page sections are assembled from the editable content.js file. */
(() => {
  const c = window.SRCA_CONTENT;
  const esc = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  document.querySelectorAll('[data-org-name]').forEach(el => el.textContent = c.name);
  document.querySelectorAll('[data-org-short]').forEach(el => el.textContent = c.shortName);
  document.getElementById('copyright').textContent = `© ${new Date().getFullYear()} ${c.name}`;
  document.getElementById('nav').innerHTML = c.navigation.map(([label,id]) => `<a href="#${esc(id)}">${esc(label)}</a>`).join('');
  const cards = list => list.map(item => `<article class="card"><h3>${esc(item.title || item.area)}</h3><p>${esc(item.detail || item.result)}</p></article>`).join('');
  document.getElementById('site').innerHTML = `
    <section class="hero" id="home"><div class="container hero-content"><p class="eyebrow">Community · Care · Opportunity</p><h1>Growing brighter futures, together.</h1><p class="lead">${esc(c.intro)}</p><a class="button" href="#work">Explore our work <span aria-hidden="true">↓</span></a><p class="place">${esc(c.location)}</p></div></section>
    <section class="section" id="about"><div class="container narrow"><p class="eyebrow">About ${esc(c.shortName)}</p><h2>Rooted in care. Focused on possibility.</h2><p class="quote">“${esc(c.mission)}”</p></div></section>
    <section class="section section-soft" id="work"><div class="container"><p class="eyebrow">Our work</p><h2>Three connected areas of support</h2><div class="cards">${cards(c.work)}</div></div></section>
    <section class="section section-dark" id="impact"><div class="container"><p class="eyebrow">Impact, with integrity</p><h2>Results, shared responsibly.</h2><p class="section-intro">Impact results will appear here when real data is reviewed and approved for public reporting.</p><div class="cards">${cards(c.impact)}</div><p class="small">Placeholders only. No outcome figures are currently published.</p></div></section>
    <section class="section section-accent" id="involved"><div class="container"><p class="eyebrow">Get involved</p><h2>Bring what you do well.</h2><div class="cards">${c.audiences.map(x=>`<article class="card"><h3>${esc(x.title)}</h3><p>${esc(x.detail)}</p><a class="inline-link" href="#contact">${esc(x.link)} →</a></article>`).join('')}</div></div></section>
    <section class="section" id="accountability"><div class="container narrow"><p class="eyebrow">Accountability</p><h2>Trust is built through openness.</h2><p>${esc(c.accountability)}</p><p class="small">Reports, financial information, and policies: [to be published when approved].</p></div></section>
    <section class="section section-soft" id="contact"><div class="container contact"><div><p class="eyebrow">Contact</p><h2>Start a conversation.</h2><p>For inquiries about support or collaboration, ${c.contactEmail ? `email <a href="mailto:${esc(c.contactEmail)}">${esc(c.contactEmail)}</a>.` : 'SRCA contact details will be added here when available.'}</p></div><div class="contact-box"><h3>Inquiry form</h3><p>Online inquiries are not connected yet. Please check back when contact details are published.</p></div></div></section>`;
  const toggle = document.querySelector('.menu-toggle');
  toggle.addEventListener('click', () => { const open = toggle.getAttribute('aria-expanded') === 'true'; toggle.setAttribute('aria-expanded', String(!open)); document.getElementById('nav').classList.toggle('open', !open); });
  document.getElementById('nav').addEventListener('click', e => { if(e.target.closest('a')) { toggle.setAttribute('aria-expanded','false'); document.getElementById('nav').classList.remove('open'); } });
})();
