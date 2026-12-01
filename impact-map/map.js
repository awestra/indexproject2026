'use strict';

const byId = id => document.getElementById(id);
const listButton = byId('list-button');
const mapButton = byId('map-button');
let locations = [];
let map;
let loading = false;

function makeDetails(location, includePhoto = false) {
  const card = document.createElement('article');
  for (const [tag, value] of [['p', location.kind], ['h2', location.name], ['p', location.summary]]) {
    const element = document.createElement(tag);
    element.textContent = value;
    card.append(element);
  }
  if (includePhoto && location.photo) {
    const photo = document.createElement('img');
    photo.src = location.photo.src;
    photo.alt = location.photo.alt;
    photo.loading = 'lazy';
    card.append(photo);
  }
  return card;
}

function switchView(showMap) {
  byId('list-panel').hidden = showMap;
  byId('map-panel').hidden = !showMap;
  listButton.setAttribute('aria-pressed', String(!showMap));
  mapButton.setAttribute('aria-pressed', String(showMap));
}

function loadLeaflet() {
  const version = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
  return Promise.all([
    ['link', 'href', '.css', 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY='],
    ['script', 'src', '.js', 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo='],
  ].map(([tag, attribute, extension, integrity]) => new Promise((resolve, reject) => {
    const node = document.createElement(tag);
    node[attribute] = version + extension;
    node.integrity = integrity;
    node.crossOrigin = 'anonymous';
    if (tag === 'link') node.rel = 'stylesheet';
    node.onload = resolve;
    node.onerror = () => { node.remove(); reject(new Error('Map dependency unavailable')); };
    document.head.append(node);
  })));
}

listButton.onclick = () => switchView(false);
mapButton.onclick = async () => {
  if (loading) return;
  switchView(true);
  if (map) return map.invalidateSize();
  loading = true;
  byId('map-status').textContent = 'Loading map…';
  try {
    if (!window.L) await loadLeaflet();
    map = L.map('map', { scrollWheelZoom: false }).setView([-9.2, 160], 6);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).on('tileerror', () => {
      byId('map-status').textContent = 'Some map tiles are unavailable. You can still use List view.';
    }).addTo(map);
    const points = locations.map(location => {
      const coords = [location.latitude, location.longitude];
      L.marker(coords, {
        title: location.name,
        icon: L.divIcon({ className: 'map-pin' + (location.kind === 'Business' ? ' business' : ''),
          html: location.kind === 'Business' ? 'B' : 'P', iconSize: [30, 30] }),
      }).addTo(map).on('click', () => byId('details').replaceChildren(makeDetails(location, true)));
      return coords;
    });
    map.fitBounds(points, { padding: [28, 28], maxZoom: 12 });
    byId('map-status').textContent = 'Select a marker to see its details. P = Project, B = Business.';
  } catch {
    if (map) { map.remove(); map = undefined; }
    switchView(false);
    byId('status').textContent = 'The map could not load. Approved locations are available below.';
  } finally {
    loading = false;
  }
};

(async () => {
  try {
    const response = await fetch('/api/impact-locations');
    if (!response.ok) throw new Error('Impact feed unavailable');
    const data = await response.json();
    locations = data.locations;
    byId('demo').hidden = !data.demo;
    for (const location of locations) {
      const item = document.createElement('li');
      item.append(makeDetails(location));
      byId('locations').append(item);
    }
    mapButton.disabled = locations.length === 0;
    byId('status').textContent = locations.length
      ? locations.length + ' locations available.'
      : 'There are no approved locations to display yet.';
  } catch {
    byId('status').textContent = 'Impact locations are temporarily unavailable. Please try again later.';
  }
})();
