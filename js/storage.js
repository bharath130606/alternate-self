import { choices } from './model.js';

const stores = ['collections', 'recordings', 'media', 'alignments'];

export function request(query) {
  return new Promise((resolve, reject) => {
    query.onsuccess = () => resolve(query.result);
    query.onerror = () => reject(query.error);
  });
}

export function openLibrary(indexedDB = globalThis.indexedDB) {
  const opening = indexedDB.open('alternate-self-library', 1);
  opening.onupgradeneeded = () => {
    for (const name of stores) opening.result.createObjectStore(name, { keyPath: 'id' });
  };
  return request(opening);
}

export function read(db, store, id) {
  const source = db.transaction(store).objectStore(store);
  return request(id === undefined ? source.getAll() : source.get(id));
}

export function mediaKeys(db) {
  return request(db.transaction('media').objectStore('media').getAllKeys());
}

export function transact(db, names, run) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(names, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error('Storage operation was interrupted.'));
    try { run(tx); }
    catch (error) {
      tx.abort();
      reject(error);
    }
  });
}

export const put = (db, name, value) => transact(db, [name], tx => tx.objectStore(name).put(value));

export function addMedia(db, value) {
  return transact(db, ['media'], tx => tx.objectStore('media').add(value));
}

export async function saveBatch(db, group, takes, blobs) {
  if (!takes.length || takes.length !== blobs.length) throw new Error('Recording batch is incomplete.');
  await transact(db, ['collections', 'recordings', 'media'], tx => {
    const groups = tx.objectStore('collections');
    const existing = groups.get(group.id);
    existing.onsuccess = () => {
      const current = existing.result;
      if (!current?.baselineId) groups.put({
        ...(current || group), baselineId: takes[0].id, originalBaselineId: takes[0].id,
      });
    };
    takes.forEach((take, i) => {
      tx.objectStore('recordings').add(take);
      tx.objectStore('media').add({ id: take.id, blob: blobs[i] });
    });
  });
}

export async function removeTakes(db, group, ids, deleteGroup = false) {
  await transact(db, stores, tx => {
    const groups = tx.objectStore('collections');
    const takes = tx.objectStore('recordings');
    const media = tx.objectStore('media');
    const links = tx.objectStore('alignments');
    const removed = new Set(ids);
    if (deleteGroup) {
      const scan = takes.openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) {
          groups.delete(group.id);
          clearLinks();
          return;
        }
        if (cursor.value.collectionId === group.id) {
          removed.add(cursor.key);
          media.delete(cursor.key);
          cursor.delete();
        }
        cursor.continue();
      };
      return;
    }
    for (const id of removed) {
      takes.delete(id);
      media.delete(id);
    }
    takes.getAll().onsuccess = event => {
      const remaining = event.target.result;
      groups.get(group.id).onsuccess = lookup => {
        const current = lookup.target.result;
        if (current && (removed.has(current.baselineId) || removed.has(current.originalBaselineId))) {
          const { baseline, original } = choices(current, remaining);
          groups.put({ ...current, baselineId: baseline?.id || null, originalBaselineId: original?.id || null });
        }
      };
      clearLinks(remaining);
    };

    function clearLinks(remaining) {
      if (remaining) {
        for (const take of remaining) {
          if (removed.has(take.sourceId)) takes.put({ ...take, sourceId: null });
        }
      } else {
        takes.openCursor().onsuccess = event => {
          const cursor = event.target.result;
          if (!cursor) return;
          if (removed.has(cursor.value.sourceId)) cursor.update({ ...cursor.value, sourceId: null });
          cursor.continue();
        };
      }
      links.openCursor().onsuccess = event => {
        const cursor = event.target.result;
        if (!cursor) return;
        if (cursor.value.ids.some(id => removed.has(id))) cursor.delete();
        cursor.continue();
      };
    }
  });
}

export function storageMessage(error) {
  if (error?.name === 'QuotaExceededError') return 'Browser storage is full. Download your recording to keep it.';
  return 'Browser storage could not save the change. Download any recording you want to keep.';
}
