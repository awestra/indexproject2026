const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const { pages, seedDocuments, composePublicContent } = require('./site-defaults');
const { validDate, businessDate } = require('./crm-dates');

const kinds = { page: 'Page', result: 'Result', business: 'Business profile', story: 'Story', photo: 'Photo' };
const addable = ['result', 'business', 'story', 'photo'];
const needsConsent = kind => kind === 'story' || kind === 'photo';
const hasDraft = ({ state }) => !state.withdrawn && state.draft !== state.published;
const maxPhotoBytes = 5 * 1024 * 1024;

class SiteError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function text(body, name, max, required = true) {
  const value = typeof body[name] === 'string' ? body[name].trim() : '';
  if ((required && !value) || value.includes('\0') || value.length > max) {
    throw new SiteError('Check the required fields and their length limits.');
  }
  return value;
}

function mimeType(buffer) {
  if (!buffer || buffer.length < 12 || buffer.length > maxPhotoBytes) throw new SiteError('Choose a photo up to 5 MB.');
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  throw new SiteError('Choose a JPEG, PNG, or WebP image.');
}

function versionOf(state, number) {
  return state.versions.find(version => version.number === number);
}

function eligible(kind, state, version) {
  if (!needsConsent(kind)) return true;
  const grants = state.consents.filter(grant => grant.version === version.number && grant.generation === (state.generation ?? 0));
  if (kind === 'story') return grants.some(grant => grant.covered);
  const { children } = version.data;
  return children === 'no' ? grants.some(grant => grant.covered) :
    children === 'yes' && grants.some(grant => grant.guardian && grant.covered);
}

function projection(kind, state) {
  const current = versionOf(state, state.published);
  return current && !state.withdrawn && eligible(kind, state, current) ? current.data : null;
}

function expectVersion(state, value) {
  if (String(state.draft) !== value) throw new SiteError('This draft changed. Reload the page and try again.', 409);
}

function requireItem(row) {
  if (!row || row.archived_at) throw new SiteError('Item not found.', 404);
  return row;
}

function nextVersion(state, data, actor) {
  state.draft = state.versions.length + 1;
  state.versions.push({ number: state.draft, data, actor, at: new Date().toISOString() });
}

function action(state, kind, actor, data = {}) {
  state.actions.push({ kind, actor, at: new Date().toISOString(), ...data });
}

function createManagement(repo) {
  // Content is stored as append-only versions rather than overwritten rows.
  // Public pages project only the published snapshot, while staff can inspect
  // drafts, history, and consent without exposing those records to visitors.
  return {
    list: repo.list,
    draftCount: repo.draftCount,
    get: async id => requireItem(await repo.get(id)),
    publicContent: async () => composePublicContent(await repo.publicRows()),
    publicPhoto: async id => {
      const row = await repo.publicRow(id);
      return row?.kind === 'photo' ? row.public_data?.asset : undefined;
    },
    photoAsset: repo.asset,
    async save(id, kind, body, file, actor) {
      // Each edit becomes a new draft version. The version token is checked
      // inside repo.change so a stale editor cannot replace newer work. Photo
      // bytes are type-checked, resized with Sharp, and saved as an asset that
      // the version references; the JSON and asset update share one transaction.
      if (!id && !addable.includes(kind)) throw new SiteError('Choose a content type.');
      const key = id || randomUUID();
      await repo.change(key, async (row, context) => {
        if (id) requireItem(row);
        const state = row?.state || { versions: [], draft: 0, published: null, consents: [], actions: [], withdrawn: false };
        const type = row?.kind || kind;
        if (row) expectVersion(state, body.version);
        const previous = versionOf(state, state.draft)?.data;
        let data;
        if (type === 'page') {
          data = Object.fromEntries(pages[key].fields.map(field => {
            const value = text(body, field.key, field.max, !field.optional);
            if (field.type === 'email' && value && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) throw new SiteError('Enter a valid contact email.');
            return [field.key, value];
          }));
        } else {
          const order = text(body, 'order', 5, false);
          if (order && !/^\d{1,5}$/.test(order)) throw new SiteError('Display order must be a number from 0 to 99999.');
          data = { title: text(body, 'title', 160), order: order ? Number(order) : (previous?.order ?? 100) };
          if (type === 'photo') {
            data.alt = text(body, 'alt', 250);
            data.children = text(body, 'children', 7);
            if (!['unknown', 'yes', 'no'].includes(data.children)) throw new SiteError('Specify whether the photo includes children.');
            data.gallery = body.gallery === 'yes';
            if (file) {
              const originalType = mimeType(file.buffer);
              const pipeline = sharp(file.buffer, { limitInputPixels: 40000000 }).rotate().resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true });
              let regular = { data: file.buffer, info: { format: originalType === 'image/png' ? 'png' : 'webp' } };
              let regularMime = originalType;
              let lowData;
              try {
                [regular, lowData] = await Promise.all([
                  pipeline.clone().toFormat(originalType === 'image/png' ? 'png' : 'webp', originalType === 'image/png' ? { compressionLevel: 9, palette: true } : { quality: 78, effort: 4 }).toBuffer({ resolveWithObject: true }),
                  pipeline.clone().resize({ width: 640, height: 640, fit: 'inside', withoutEnlargement: true }).toFormat('webp', { quality: 52, effort: 4 }).toBuffer(),
                ]);
                regularMime = regular.info.format === 'png' ? 'image/png' : 'image/webp';
              } catch (error) {
                console.warn('Image optimization failed; storing the original upload:', error.message);
              }
              data.asset = await context.addAsset(regularMime, regular.data, lowData);
            }
            else data.asset = previous?.asset;
            if (!data.asset) throw new SiteError('Choose a photo file.');
            if (data.children !== 'yes' && state.versions.some(version =>
              version.data.asset === data.asset && version.data.children === 'yes')) {
              throw new SiteError('This photo is already recorded as showing children.');
            }
            const published = versionOf(state, state.published);
            if (data.children === 'yes' && published?.data.asset === data.asset &&
                published.data.children !== 'yes' && !state.withdrawn) {
              state.withdrawn = true;
              state.generation = (state.generation ?? 0) + 1;
              action(state, 'withdrawn', actor, { version: state.published });
            }
          } else {
            data.body = text(body, 'body', 12000);
            if (type === 'business' || type === 'story') {
              const photoId = text(body, 'photoId', 80, false);
              if (photoId && (await context.get(photoId))?.kind !== 'photo') throw new SiteError('Choose a valid photo.');
              data.photoId = photoId;
            }
          }
        }
        nextVersion(state, data, actor);
        return { kind: type, state };
      });
      return key;
    },
    async publish(id, draft, actor) {
      // Publishing advances a pointer to an existing draft; it does not rewrite
      // that version. Consent is checked again at this boundary so permission
      // must cover the exact snapshot that becomes publicly visible.
      await repo.change(id, row => {
        const { kind, state } = requireItem(row);
        expectVersion(state, draft);
        const version = versionOf(state, state.draft);
        if (!eligible(kind, state, version)) {
          throw new SiteError(kind === 'photo'
            ? 'Record consent for this draft and confirm whether children are pictured. Photos of children require guardian consent covering every child.'
            : 'Record consent for this story draft before publishing.', 409);
        }
        state.published = state.draft;
        state.withdrawn = false;
        action(state, 'published', actor, { version: state.published });
        return { kind, state };
      });
    },
    async restore(id, draft, number, actor) {
      // Restore copies historical data into a fresh draft instead of moving the
      // history backward. Staff can review it, and current consent rules still
      // apply before the restored copy may be published.
      await repo.change(id, row => {
        const { kind, state } = requireItem(row);
        expectVersion(state, draft);
        const version = versionOf(state, number);
        if (!version) throw new SiteError('Version not found.', 404);
        const data = { ...version.data };
        if (kind === 'photo' && state.versions.some(candidate =>
          candidate.data.asset === data.asset && candidate.data.children === 'yes')) data.children = 'yes';
        nextVersion(state, data, actor);
        action(state, 'restored', actor, { version: state.draft, from: number });
        return { kind, state };
      });
    },
    async consent(id, body, actor) {
      await repo.change(id, row => {
        const { kind, state } = requireItem(row);
        if (!needsConsent(kind)) throw new SiteError('Consent is available for stories and photos.', 404);
        expectVersion(state, body.version);
        if (String(state.generation ?? 0) !== body.generation) {
          throw new SiteError('The consent status changed. Reload before recording permission.', 409);
        }
        const on = text(body, 'on', 10);
        if (!validDate(on) || on > businessDate()) throw new SiteError('Choose a valid consent date no later than today.');
        const withdrawal = state.actions.findLast(event => event.kind === 'withdrawn');
        if (withdrawal && on < businessDate(new Date(withdrawal.at))) {
          throw new SiteError('Record consent given on or after the latest withdrawal date.');
        }
        state.consents.push({
          version: state.draft, generation: state.generation ?? 0, grantor: text(body, 'grantor', 160),
          on, guardian: body.guardian === 'yes', covered: body.covered === 'yes',
          actor, at: new Date().toISOString(),
        });
        return { kind, state };
      });
    },
    async withdraw(id, actor) {
      await repo.change(id, row => {
        const { kind, state } = requireItem(row);
        if (!needsConsent(kind)) throw new SiteError('Withdrawal is available for stories and photos.', 404);
        state.withdrawn = true;
        state.generation = (state.generation ?? 0) + 1;
        action(state, 'withdrawn', actor, { version: state.published });
        return { kind, state };
      });
    },
  };
}

function databaseManagement(db) {
  return createManagement({
    list: () => db('site_documents').whereRaw("to_jsonb(site_documents)->>'archived_at' IS NULL").select('id', 'kind', 'state', 'public_data').orderBy('id'),
    draftCount: async () => {
      const row = await db('site_documents')
        .whereRaw("to_jsonb(site_documents)->>'archived_at' IS NULL")
        .whereRaw("state->>'withdrawn' = 'false' AND (state->>'draft') IS DISTINCT FROM (state->>'published')")
        .count().first();
      return Number(row.count);
    },
    get: id => db('site_documents').where({ id }).first(),
    publicRows: () => db('site_documents').select('id', 'kind', 'state', 'public_data').select(db.raw("to_jsonb(site_documents)->>'archived_at' AS archived_at")),
    publicRow: id => db('site_documents').where({ id }).first('kind', 'public_data'),
    asset: id => db('site_photo_assets').where({ id }).first('bytes', 'mime_type', 'low_data_bytes'),
    // Lock the document row and store state plus any uploaded asset in one
    // transaction. This avoids a version that points to an image asset whose
    // insert failed, or an asset saved without the corresponding document.
    change: (id, update) => db.transaction(async trx => {
      const row = await trx('site_documents').where({ id }).forUpdate().first();
      if(row?.archived_at) throw new SiteError('Restore this archived item before editing.',409);
      const { kind, state } = await update(row, {
        get: key => trx('site_documents').where({ id: key }).first('kind'),
        async addAsset(mime_type, bytes, low_data_bytes) {
          const assetId = randomUUID();
          await trx('site_photo_assets').insert({ id: assetId, mime_type, bytes, low_data_bytes });
          return assetId;
        },
      });
      const changes = { kind, state, public_data: projection(kind, state) };
      if (row) await trx('site_documents').where({ id }).update(changes);
      else await trx('site_documents').insert({ id, ...changes });
    }),
  });
}

function demoManagement() {
  const documents = new Map(seedDocuments().map(row => [row.id, row]));
  const assets = new Map();
  return createManagement({
    list: async () => Array.from(documents.values()),
    draftCount: async () => Array.from(documents.values()).filter(hasDraft).length,
    get: async id => documents.get(id),
    publicRows: async () => Array.from(documents.values()),
    publicRow: async id => documents.get(id),
    asset: async id => assets.get(id),
    async change(id, update) {
      const original = documents.get(id);
      let asset;
      const { kind, state } = await update(original && structuredClone(original), {
        get: async key => documents.get(key),
        addAsset: async (mime_type, bytes, low_data_bytes) => {
          const assetId = randomUUID();
          asset = [assetId, { mime_type, bytes, low_data_bytes }];
          return assetId;
        },
      });
      if (documents.get(id) !== original) throw new SiteError('This item changed. Reload the page and try again.', 409);
      if (asset) assets.set(...asset);
      documents.set(id, { id, kind, state, public_data: projection(kind, state) });
    },
  });
}

module.exports = { databaseManagement, demoManagement, SiteError, kinds, addable, needsConsent, maxPhotoBytes, versionOf, eligible, hasDraft };
