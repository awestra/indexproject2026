(() => {
  // Lite mode is the conservative default. A saved user choice overrides
  // connection heuristics so automatic upgrades never undo an explicit choice.
  let tier = window.__TIER__ === 'full' ? 'full' : 'lite';
  let manualTier = false;
  try {
    const saved = localStorage.getItem('tier');
    if (saved === 'lite' || saved === 'full') { tier = saved; manualTier = true; }
  } catch {}

  const imageUrl = src => {
    if (!src) return src;
    const url = new URL(src, location.href);
    const sameOrigin = url.origin === location.origin;
    if (!sameOrigin) return url.href;
    if (tier === 'lite') url.searchParams.set('low', '1');
    else url.searchParams.delete('low');
    return sameOrigin ? url.pathname + url.search : url.href;
  };
  // Keep the document flags, logo, content images, and other widgets in sync
  // whenever the selected data tier changes.
  const sync = () => {
    document.documentElement.dataset.tier = tier;
    document.documentElement.dataset.lowData = tier === 'lite' ? 'on' : 'off';
    const logo = document.querySelector('.brand img');
    if (logo) logo.src = imageUrl('/images/srca-logo.png');
    document.querySelectorAll('[data-regular-src]').forEach(image => { image.src = imageUrl(image.dataset.regularSrc); });
    window.dispatchEvent(new CustomEvent('srca:tierchange', { detail: { tier } }));
  };
  const set = (value, manual = false) => {
    if (manual) {
      manualTier = true;
      try { localStorage.setItem('tier', value); } catch {}
      document.cookie = `tier=${value}; Path=/; Max-Age=31536000; SameSite=Lax`;
    }
    if (value === tier) return;
    if (!manual && (manualTier || (tier === 'full' && value === 'lite'))) return;
    tier = value;
    sync();
    if (manual) location.reload();
  };
  window.SRCA_TIER = { current: () => tier, imageUrl };
  sync();

  // Prefer browser connection hints. When they are unavailable, a few small
  // uncached requests provide a rough signal without downloading page media.
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const goodConnection = () => connection && !connection.saveData && connection.effectiveType === '4g' && connection.downlink > 1.5;
  const upgrade = () => { if (goodConnection()) set('full'); };
  if (!manualTier && connection) {
    upgrade();
    connection.addEventListener?.('change', upgrade);
  } else if (!manualTier && !connection) {
    window.addEventListener('load', async () => {
      const samples = [];
      for (let i = 0; i < 3; i++) {
        const started = performance.now();
        try { await fetch(`/ping.txt?attempt=${i}`, { cache: 'no-store' }); samples.push(performance.now() - started); }
        catch { samples.push(Infinity); }
      }
      if (!manualTier && samples.filter(ms => ms < 300).length >= 2) set('full');
    }, { once: true });
  }
})();
