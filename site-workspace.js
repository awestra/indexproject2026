(() => {
  const sectionPaths = new Set(['/site-management', '/admin/site-content']);
  let requestNumber = 0;

  async function showSection(url, addHistory) {
    const main = document.getElementById('main');
    if (!main) return;
    const currentRequest = ++requestNumber;
    main.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok || !sectionPaths.has(new URL(response.url).pathname)) throw new Error('Page unavailable');
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      const incoming = page.getElementById('main');
      if (!incoming) throw new Error('Page unavailable');
      if (currentRequest !== requestNumber) return;
      const needsEditor = Boolean(incoming.querySelector('#admin-app'));
      incoming.querySelectorAll('script').forEach(script => script.remove());
      if (addHistory) history.pushState(null, '', url);
      main.replaceChildren(...incoming.childNodes);
      document.title = page.title;
      if (needsEditor) {
        const script = document.createElement('script');
        script.src = '/admin.js';
        main.append(script);
      }
      main.querySelector('[data-site-section][aria-current="page"]')?.focus({ preventScroll: true });
    } catch {
      if (currentRequest === requestNumber) location.assign(url);
    } finally {
      if (currentRequest === requestNumber) main.removeAttribute('aria-busy');
    }
  }

  document.addEventListener('click', event => {
    const link = event.target.closest('a[data-site-section]');
    if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (link.getAttribute('aria-current') === 'page') { event.preventDefault(); return; }
    event.preventDefault();
    showSection(link.href, true);
  });
  window.addEventListener('popstate', () => {
    if (sectionPaths.has(location.pathname) && document.querySelector('.site-section-tabs')) showSection(location.href, false);
  });
})();
