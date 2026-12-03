(() => {
  if (window.SRCA_TIER) return;
  const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
  const automaticTier = connection
    ? !connection.saveData && connection.effectiveType === '4g' && connection.downlink > 1.5 ? 'full' : 'lite'
    : window.__TIER__ === 'full' ? 'full' : 'lite';
  let tier = automaticTier;
  let manualTier = false;
  let accountDefaultLite = false;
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
  const sync = () => {
    document.documentElement.dataset.tier = tier;
    document.documentElement.dataset.lowData = tier === 'lite' ? 'on' : 'off';
    const logo = document.querySelector('.brand img');
    if (logo) logo.src = imageUrl('/images/srca-logo.png');
    document.querySelectorAll('img[src], img[data-regular-src]').forEach(image => {
      const source = image.dataset.regularSrc || image.getAttribute('src');
      if (!source) return;
      const url = new URL(source, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/images/')) return;
      image.dataset.regularSrc ||= url.pathname + url.search;
      image.src = imageUrl(image.dataset.regularSrc);
    });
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
  const goodConnection = () => connection && !connection.saveData && connection.effectiveType === '4g' && connection.downlink > 1.5;
  const applyAccountDefault = (value, force = false) => {
    accountDefaultLite = value === true;
    if (force) {
      manualTier = false;
      try { localStorage.removeItem('tier'); } catch {}
      document.cookie = 'tier=; Path=/; Max-Age=0; SameSite=Lax';
    }
    if (manualTier && !force) return;
    const next = accountDefaultLite ? 'lite' : goodConnection() ? 'full' : automaticTier;
    if (next !== tier) { tier = next; sync(); }
  };
  const bindAccountPreference = (container, auth) => {
    const setting = container?.querySelector('#default-lite-mode');
    const status = container?.querySelector('#profile-mode-status');
    if (!setting || setting.dataset.bound === 'true') return;
    setting.dataset.bound = 'true';
    setting.addEventListener('change', async () => {
      const desired = setting.checked;
      setting.disabled = true;
      if (status) status.textContent = 'Saving preference…';
      try {
        const response = await fetch('/api/account/preferences', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-form-token': auth?.formToken || '' },
          body: JSON.stringify({ defaultLiteMode: desired }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || 'Preference could not be saved.');
        setting.checked = result.defaultLiteMode;
        applyAccountDefault(result.defaultLiteMode, true);
        if (status) status.textContent = result.defaultLiteMode
          ? 'Lite mode is now your account default.'
          : 'Your account will use automatic network settings.';
      } catch {
        setting.checked = !desired;
        if (status) status.textContent = 'Could not save this preference. Please try again.';
      } finally {
        setting.disabled = false;
      }
    });
  };
  window.SRCA_TIER = { current: () => tier, imageUrl, applyAccountDefault, bindAccountPreference };
  sync();

  const upgrade = () => { if (!accountDefaultLite && goodConnection()) set('full'); };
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
      if (!manualTier && !accountDefaultLite && samples.filter(ms => ms < 300).length >= 2) set('full');
    }, { once: true });
  }
})();
