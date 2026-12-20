import { cleanPreferences, newId, validDate } from './model.js';
import { transact } from './storage.js';

const signature = 'ALTERNATE-SELF/1\n';
const headerSize = signature.length + 4;
const maxManifest = 32 * 1024 * 1024;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const fail = reason => { throw new Error(reason); };
const safeText = (value, limit = 16_384) => typeof value === 'string' && value.length <= limit;
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const position = value => Number.isFinite(value) && value >= 0;

export function backupManifest(data, media = null) {
  const available = media ? media.filter(item => item.blob?.size).map(({ id, blob }) => ({ id, bytes: blob.size })) : [];
  return {
    app: 'alternate-self', version: 1, type: media ? 'complete' : 'metadata',
    exportedAt: new Date().toISOString(),
    collections: data.collections, recordings: data.recordings, alignments: data.alignments,
    preferences: cleanPreferences(data.preferences),
    media: available,
  };
}

export function makeArchive(data, blobs) {
  const manifest = backupManifest(data, blobs);
  const json = encoder.encode(JSON.stringify(manifest));
  if (json.length > maxManifest) fail('This manifest is too large. Export one collection at a time.');
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, json.length);
  const byId = new Map(blobs.map(item => [item.id, item.blob]));
  return new Blob([signature, length, json, ...manifest.media.map(item => byId.get(item.id))],
    { type: 'application/octet-stream' });
}

function uniqueRows(value, valid, label) {
  if (!Array.isArray(value)) fail(`Invalid ${label} list.`);
  const entries = new Map();
  for (const item of value) {
    if (!item || !valid(item) || entries.has(item.id)) fail(`Invalid or duplicate entry in ${label}.`);
    entries.set(item.id, item);
  }
  return entries;
}

export function validateManifest(raw) {
  if (!raw || raw.app !== 'alternate-self' || raw.version !== 1 || !['metadata', 'complete'].includes(raw.type)) {
    fail('Choose an Alternate Self version 1 backup.');
  }
  const groups = uniqueRows(raw.collections, item => identifier(item.id) && safeText(item.name, 500)
    && (item.baselineId === null || identifier(item.baselineId))
    && (item.originalBaselineId == null || identifier(item.originalBaselineId)), 'collections');
  const takes = uniqueRows(raw.recordings, item => identifier(item.id) && groups.has(item.collectionId)
    && safeText(item.name, 500) && safeText(item.filename, 1000) && validDate(item.date)
    && safeText(item.created, 50) && Number.isFinite(Date.parse(item.created))
    && ['audio', 'video'].includes(item.kind)
    && safeText(item.mime, 200) && /^[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[^\r\n]*)?$/i.test(item.mime)
    && Number.isSafeInteger(item.bytes) && item.bytes >= 0 && position(item.duration)
    && safeText(item.context) && safeText(item.repeat) && typeof item.favorite === 'boolean'
    && (item.age === null || (Number.isInteger(item.age) && item.age >= 0 && item.age <= 150))
    && (item.sourceId === null || identifier(item.sourceId)), 'recordings');
  for (const item of groups.values()) {
    if ([item.baselineId, item.originalBaselineId].some(id => id && takes.get(id)?.collectionId !== item.id)) {
      fail('A collection has an invalid baseline.');
    }
  }
  for (const item of takes.values()) {
    if (item.sourceId && (!takes.has(item.sourceId) || item.sourceId === item.id)) fail('A recording has an invalid reference.');
  }
  const twoPositions = value => Array.isArray(value) && value.length === 2 && value.every(position);
  const links = uniqueRows(raw.alignments, item => Array.isArray(item.ids) && item.ids.length === 2
    && item.ids[0] !== item.ids[1] && item.ids.every(id => takes.has(id))
    && item.id === item.ids.join(':') && twoPositions(item.starts)
    && (item.ends === null || twoPositions(item.ends)), 'alignments');
  const media = uniqueRows(raw.media, item => raw.type === 'complete' && takes.has(item.id)
    && Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes === takes.get(item.id).bytes, 'media');
  return {
    type: raw.type,
    collections: [...groups.values()].map(({ id, name, baselineId, originalBaselineId }) =>
      ({ id, name, baselineId, originalBaselineId: originalBaselineId ?? baselineId })),
    recordings: [...takes.values()].map(({ id, collectionId, name, date, created, age, context, repeat,
      sourceId, favorite, kind, mime, filename, bytes, duration }) =>
      ({ id, collectionId, name, date, created, age, context, repeat, sourceId, favorite, kind, mime, filename, bytes, duration })),
    alignments: [...links.values()].map(({ id, ids, starts, ends }) => ({ id, ids, starts, ends })),
    media: [...media.values()].map(({ id, bytes }) => ({ id, bytes })),
    preferences: cleanPreferences(raw.preferences),
  };
}

export async function unpack(file) {
  const head = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
  const isArchive = head.length === headerSize && encoder.encode(signature).every((byte, i) => byte === head[i]);
  if (!isArchive && file.size > maxManifest) fail('Choose an Alternate Self backup file.');
  const length = isArchive ? new DataView(head.buffer).getUint32(signature.length) : file.size;
  if (length > maxManifest || (isArchive && headerSize + length > file.size)) fail('The backup manifest is incomplete or too large.');
  const start = isArchive ? headerSize : 0;
  let raw;
  try { raw = JSON.parse(decoder.decode(await file.slice(start, start + length).arrayBuffer())); }
  catch { fail('The backup manifest could not be read.'); }
  const manifest = validateManifest(raw);
  if (isArchive !== (manifest.type === 'complete')) fail('This backup does not match its declared format.');
  let offset = start + length;
  const takes = new Map(manifest.recordings.map(item => [item.id, item]));
  const blobs = manifest.media.map(item => {
    const blob = file.slice(offset, offset + item.bytes, takes.get(item.id).mime);
    offset += item.bytes;
    if (blob.size !== item.bytes) fail('A media file in this backup is incomplete.');
    return { id: item.id, blob };
  });
  if (offset !== file.size) fail('The backup contains unexpected extra data.');
  return { ...manifest, blobs };
}

export function remapRestore(data, occupied, generate = newId) {
  const mapIds = (incoming, existing) => {
    const used = new Set([...incoming, ...existing].map(item => item.id));
    const prior = new Set(existing.map(item => item.id));
    return new Map(incoming.map(item => {
      if (!prior.has(item.id)) return [item.id, item.id];
      let id;
      do { id = generate(); } while (used.has(id));
      used.add(id);
      return [item.id, id];
    }));
  };
  const groups = mapIds(data.collections, occupied.collections);
  const takes = mapIds(data.recordings, occupied.recordings);
  const remapped = [...groups, ...takes].filter(([from, to]) => from !== to).length;
  return {
    remapped,
    collections: data.collections.map(item => ({ ...item, id: groups.get(item.id),
      baselineId: takes.get(item.baselineId) || null, originalBaselineId: takes.get(item.originalBaselineId) || null })),
    recordings: data.recordings.map(item => ({ ...item, id: takes.get(item.id), collectionId: groups.get(item.collectionId),
      sourceId: takes.get(item.sourceId) || null })),
    media: data.blobs.map(item => ({ ...item, id: takes.get(item.id) })),
    alignments: data.alignments.map(item => {
      const ids = item.ids.map(id => takes.get(id));
      return { ...item, id: ids.join(':'), ids };
    }),
  };
}

export function restore(db, data) {
  const names = ['collections', 'recordings', 'media', 'alignments'];
  return transact(db, names, tx => {
    for (const name of names) {
      const target = tx.objectStore(name);
      for (const item of data[name]) target.add(item);
    }
  });
}
