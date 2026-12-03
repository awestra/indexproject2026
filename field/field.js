'use strict';

// Offline-first field reporting client. Drafts and photos stay in IndexedDB
// until the signed-in user can send them for staff review.

const byId = id => document.getElementById(id);
const form = byId('entry');
const feedback = byId('feedback');
let entryType = 'visit';
let coordinates = null;
let photo = null;
let previewUrl;
let photoTask = 0;
let processing = false;

// Open one versioned local store. Field reports must remain saveable when the
// network is unavailable, so the browser is the durable queue until sync succeeds.
const database = new Promise((resolve, reject) => {
  if (!window.indexedDB) return reject(new Error('Local storage unavailable'));
  const request = indexedDB.open('srca-field', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('entries', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Wrap IndexedDB transactions in a promise so the UI waits for transaction
// completion rather than merely for the request to be queued.
async function useStore(mode, action) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('entries', mode);
    const request = action(tx.objectStore('entries'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

// A report may have synced while its large photo did not; keep either case in
// the retry queue so a later sync can finish the missing part.
function isQueued(entry) {
  return !entry.syncedAt || Boolean(entry.photo && !entry.photoSyncedAt);
}

function encodePhoto(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// Render locally saved reports and their delivery state without sending them.
async function refreshQueue() {
  try {
    const entries = await useStore('readonly', store => store.getAll());
    const pending = entries.filter(isQueued).length;
    byId('connection').textContent = (navigator.onLine ? 'Online' : 'Offline') + ' · ' + pending + ' queued';
    byId('entries').replaceChildren(...entries.sort((a,b) => b.savedAt.localeCompare(a.savedAt)).map(entry => {
      const item = document.createElement('li');
      item.textContent = entry.project + ' · ' + entry.date + (isQueued(entry) ? ' · Queued' : ' · Sent for review') + (entry.photo ? ' · Photo attached' : '');
      return item;
    }));
    if (!entries.length) byId('entries').textContent = 'No drafts yet.';
  } catch {
    byId('connection').textContent = 'Local storage unavailable';
  }
}

function togglePanel(button, panel) {
  panel.hidden = !panel.hidden;
  button.setAttribute('aria-expanded', String(!panel.hidden));
}

byId('queue-toggle').onclick = () => togglePanel(byId('queue-toggle'), byId('queue'));
byId('consent-toggle').onclick = () => togglePanel(byId('consent-toggle'), byId('consent'));

function chooseType(value) {
  entryType = value;
  const isVisit = value === 'visit';
  byId('visit').setAttribute('aria-pressed', String(isVisit));
  byId('business').setAttribute('aria-pressed', String(!isVisit));
  byId('visit-fields').hidden = !isVisit;
  byId('people').disabled = !isVisit;
  byId('business-fields').hidden = isVisit;
  byId('business-fields').disabled = isVisit;
}
byId('visit').onclick = () => chooseType('visit');
byId('business').onclick = () => chooseType('business');
byId('plus').onclick = () => byId('people').stepUp();
byId('minus').onclick = () => byId('people').stepDown();
byId('notes').oninput = () => { byId('counter').textContent = byId('notes').value.length + ' / 280'; };

function setToday() {
  const local = new Date();
  local.setMinutes(local.getMinutes() - local.getTimezoneOffset());
  byId('date').value = local.toISOString().slice(0, 10);
}

let requestLocation = 0;
byId('gps').onclick = () => {
  if (!navigator.geolocation) {
    byId('gps-status').textContent = 'GPS requires HTTPS or localhost and a supported device.';
    return;
  }
  const request = ++requestLocation;
  byId('gps-status').textContent = 'Finding your location…';
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (request !== requestLocation) return;
    coordinates = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
    byId('gps').textContent = 'GPS captured ✓';
    byId('gps-status').textContent = 'Accuracy about ' + Math.round(coords.accuracy) + ' m.';
  }, () => {
    if (request !== requestLocation) return;
    byId('gps-status').textContent = coordinates ? 'Could not refresh GPS. Keeping the previous reading.' : 'Could not capture GPS. Check location permissions and try again.';
  }, { enableHighAccuracy: true, timeout: 12000 });
};

// Shrink photos on-device before queueing them, reducing upload size and local
// storage use while preserving enough detail for staff review.
async function compress(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Photo too large');
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', .72));
    if (!blob) throw new Error('Photo conversion failed');
    return blob;
  } finally {
    bitmap.close();
  }
}

function clearPhoto() {
  ++photoTask;
  processing = false;
  photo = null;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  byId('thumbnail').removeAttribute('src');
  byId('photo').value = '';
  byId('photo-preview').hidden = true;
  byId('photo-status').textContent = '';
  byId('names').value = '';
  byId('confirmed').checked = false;
}

byId('pick-photo').onclick = () => byId('photo').click();
byId('remove-photo').onclick = clearPhoto;
byId('photo').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  clearPhoto();
  const task = photoTask;
  processing = true;
  byId('photo-status').textContent = 'Preparing photo…';
  try {
    const result = await compress(file);
    if (task !== photoTask) return;
    photo = result;
    previewUrl = URL.createObjectURL(photo);
    byId('thumbnail').src = previewUrl;
    byId('photo-preview').hidden = false;
    byId('photo-status').textContent = 'Photo ready. Record consent before saving.';
  } catch {
    if (task === photoTask) byId('photo-status').textContent = 'Could not open this photo. Try a JPG or PNG under 20 MB.';
  } finally {
    if (task === photoTask) processing = false;
  }
};

// Save drafts locally first. The separate sync action submits them only after
// consent and required form fields have been recorded.
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (processing) {
    feedback.textContent = 'Wait for the photo to finish processing.';
    return;
  }
  const names = byId('names').value.trim();
  if (photo && (!names || !byId('confirmed').checked)) {
    byId('consent').hidden = false;
    byId('consent-toggle').setAttribute('aria-expanded', 'true');
    (names ? byId('confirmed') : byId('names')).focus();
    feedback.textContent = 'Record and confirm consent before saving a photo.';
    return;
  }
  const controls = [...form.elements].filter(field => !field.disabled);
  const fields = Object.fromEntries(new FormData(form));
  delete fields.names;
  try {
    controls.forEach(field => { field.disabled = true; });
    await useStore('readwrite', store => store.add({
      ...fields, id: crypto.randomUUID(), entryType, coordinates, photo,
      consent: photo ? { names, recordedAt: new Date().toISOString() } : null,
      savedAt: new Date().toISOString(),
    }));
    form.reset();
    setToday();
    clearPhoto();
    coordinates = null;
    ++requestLocation;
    byId('gps').textContent = 'Capture GPS';
    byId('gps-status').textContent = '';
    byId('counter').textContent = '0 / 280';
    feedback.textContent = 'Draft saved on this device.';
    await refreshQueue();
  } catch {
    feedback.textContent = 'Could not save the draft. Your inputs are still here.';
  } finally {
    controls.forEach(field => { field.disabled = false; });
  }
});

// Retry queued records one by one; the API uses each saved UUID as an
// idempotency key so a lost response does not create duplicate reports.
async function syncReports() {
  const button = byId('sync');
  const status = byId('sync-status');
  if (button.disabled || !navigator.onLine) return;
  button.disabled = true;
  let sent = 0;
  try {
    const entries = (await useStore('readonly', store => store.getAll())).filter(isQueued);
    if (!entries.length) {
      status.textContent = 'No reports waiting to sync.';
      return;
    }
    const sessionResponse = await fetch('/session', { cache: 'no-store' });
    if (!sessionResponse.ok) throw new Error('Session unavailable');
    const session = await sessionResponse.json();
    if (!session.signedIn || !['admin', 'editor'].includes(session.role)) {
      status.textContent = 'Sign in with a staff account, then try again.';
      return;
    }
    let rejected = 0;
    for (const entry of entries) {
      const { photo, consent, ...report } = entry;
      if (photo) Object.assign(report, { photo: await encodePhoto(photo), consent });
      const response = await fetch('/api/field-reports', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ report, token: session.logoutToken }),
      });
      if ([400, 409, 413].includes(response.status)) {
        rejected++;
        continue;
      }
      if (!response.ok) throw new Error('Sync unavailable');
      if (photo && !(await response.json()).photoSaved) throw new Error('Photo was not confirmed');
      const syncedAt = new Date().toISOString();
      await useStore('readwrite', store => store.put({ ...entry, syncedAt, photoSyncedAt: photo ? syncedAt : undefined }));
      sent++;
    }
    status.textContent = rejected ? sent + ' sent. ' + rejected + ' could not be submitted and remain queued.'
      : sent ? sent + ' sent for staff review.' : 'No reports waiting to sync.';
  } catch {
    status.textContent = 'Sync stopped after sending ' + sent + '. Remaining reports are on this device. Check your connection and staff sign-in.';
  } finally {
    button.disabled = false;
    await refreshQueue();
  }
}

byId('sync').onclick = syncReports;
window.addEventListener('online', () => {
  refreshQueue();
  syncReports();
});
window.addEventListener('offline', refreshQueue);
setToday();
refreshQueue();
syncReports();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {
    feedback.textContent = 'Could not prepare the app to reopen offline.';
  });
}
