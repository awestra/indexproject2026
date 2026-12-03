'use strict';

// Public map controller: fetches approved locations, renders list/map modes, and
// keeps selection controls usable when the mapping provider is unavailable.
const byId = id => document.getElementById(id);
const listButton = byId('list-button');
const mapButton = byId('map-button');
let locations = [];
let map;
let loading = false;

const menu = document.querySelector('.menu-toggle');
const nav = byId('nav');
function showMenu(open) { menu.setAttribute('aria-expanded', String(open)); nav.classList.toggle('open', open); }
menu.onclick = () => showMenu(menu.getAttribute('aria-expanded') !== 'true');
document.querySelector('.site-header').addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.getAttribute('aria-expanded') === 'true') { showMenu(false); menu.focus(); }
});

function makeDetails(location, includePhoto = false) {
  const card = document.createElement('article');
  for (const [tag, value] of [['p', location.kind], ['h2', location.name], ['p', location.summary]]) {
    const element = document.createElement(tag);
    element.textContent = value;
    if (tag === 'p' && value === location.kind) element.className = 'impact-kind' + (location.kind === 'Business' ? ' business' : '');
    card.append(element);
  }
  if (location.href) {
    const profile = document.createElement('a');
    profile.href = location.href;
    profile.textContent = `View ${location.kind.toLowerCase()} profile`;
    profile.className = 'inline-link';
    card.append(profile);
  }
  if (includePhoto && location.photo) {
    const photo = document.createElement('img');
    photo.src = lowDataImage(location.photo.src); photo.dataset.regularSrc = location.photo.src;
    photo.alt = location.photo.alt; photo.loading = 'lazy'; photo.addEventListener('error', () => { photo.src = photo.dataset.regularSrc; }, { once: true }); card.append(photo);
  }
  return card;
}

function lowDataImage(src) { return window.SRCA_TIER.imageUrl(src); }
const heroImage = document.querySelector('[data-image-src]');
if (heroImage) {
  const src = heroImage.dataset.imageSrc;
  heroImage.dataset.regularSrc = src;
  heroImage.src = lowDataImage(src);
}

function switchView(showMap) {
  byId('list-panel').hidden = showMap; byId('map-panel').hidden = !showMap;
  listButton.setAttribute('aria-pressed', String(!showMap)); mapButton.setAttribute('aria-pressed', String(showMap));
}
function loadLeaflet() {
  const version = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
  return Promise.all([
    ['link', 'href', '.css', 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='],
    ['script', 'src', '.js', 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='],
  ].map(([tag, attribute, extension, integrity]) => new Promise((resolve, reject) => {
    const node = document.createElement(tag); node[attribute] = version + extension; node.integrity = integrity; node.crossOrigin = 'anonymous';
    if (tag === 'link') node.rel = 'stylesheet'; node.onload = resolve; node.onerror = () => { node.remove(); reject(new Error('Map dependency unavailable')); }; document.head.append(node);
  })));
}
listButton.onclick = () => switchView(false);
mapButton.onclick = async () => {
  if (loading) return;
  switchView(true);
  if (map) return map.invalidateSize();
  loading = true; byId('map-status').textContent = 'Loading map…';
  try {
    if (!window.L) await loadLeaflet();
    map = L.map('map', { scrollWheelZoom:false }).setView([-9.2,160],6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>' })
      .on('tileerror', () => { byId('map-status').textContent = 'Some map tiles are unavailable. You can still use List view.'; }).addTo(map);
    const points = locations.map(location => {
      const coords = [location.latitude, location.longitude];
      L.marker(coords, { title:location.name, icon:L.divIcon({ className:'map-pin' + (location.kind === 'Business' ? ' business' : ''), html:location.kind === 'Business' ? 'B' : 'P', iconSize:[30,30] }) })
        .addTo(map).on('click', () => byId('details').replaceChildren(makeDetails(location,true)));
      return coords;
    });
    if (points.length) map.fitBounds(points, { padding:[28,28], maxZoom:12 });
    byId('map-status').textContent = locations.length ? '' : 'No approved locations are available yet.';
  } catch {
    if (map) { map.remove(); map = undefined; }
    switchView(false); byId('status').textContent = 'The map could not load. Approved locations are available below.';
  } finally { loading = false; }
};

(async () => {
  try {
    const response = await fetch('/api/impact-locations');
    if (!response.ok) throw new Error('Impact feed unavailable');
    const data = await response.json(); locations = data.locations;
    byId('demo').hidden = !data.demo;
    for (const location of locations) { const item = document.createElement('li'); item.append(makeDetails(location)); byId('locations').append(item); }
    byId('status').textContent = locations.length ? `${locations.length} locations available.` : 'There are no approved locations to display yet.';
    mapButton.disabled = false;
    mapButton.click();
  } catch {
    byId('status').textContent = 'Impact locations are temporarily unavailable. Please try again later.';
    mapButton.disabled = false;
    mapButton.click();
  }
})();
  document.querySelectorAll('[data-image-src]').forEach(image => {
    const src = image.dataset.imageSrc;
    image.src = document.documentElement.dataset.lowData === 'on' ? src + '?low=1' : src;
  });
