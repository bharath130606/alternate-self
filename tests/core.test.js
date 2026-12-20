import test from 'node:test';
import assert from 'node:assert/strict';
import { alignment, audioSource, choices, chronological, collection, elapsedDates, firstSound,
  pair, preferences, recording, validDate, writePreferences } from '../js/model.js';
import { backupManifest, makeArchive, remapRestore, unpack, validateManifest } from '../js/archive.js';
import { captureSession, extension, fileType, recorderOptions, stopTracks } from '../js/media.js';
import { Playback } from '../js/playback.js';
import { saveBatch, storageMessage, transact } from '../js/storage.js';

const take = (id, date, fields = {}) => recording({
  id, date, collectionId: 'group', created: '2025-01-01T00:00:00Z',
  kind: 'video', mime: 'video/webm', filename: 'take.webm', duration: 10, bytes: 3, ...fields,
});
const original = take('original', '2025-01-10', { age: '20', context: ' Room ', repeat: ' Same introduction ' });
const newTake = take('new', '2025-07-10', { sourceId: original.id, favorite: true });
const group = { ...collection(' Speaking ', 'group'), baselineId: original.id, originalBaselineId: original.id };
const library = { collections: [group], recordings: [original, newTake], alignments: [{
  id: 'original:new', ids: ['original', 'new'], starts: [4, 1], ends: null,
}], preferences: { countdown: 3, discreet: true } };
const blob = new Blob([new Uint8Array([15, 51, 105])], { type: 'video/webm' });

test('recording and collection metadata preserve age, notes, lineage and type', () => {
  assert.deepEqual([group.name, original.age, original.context, original.repeat, newTake.sourceId, newTake.favorite],
    ['Speaking', 20, 'Room', 'Same introduction', 'original', true]);
  assert.equal(take('invalid', '2025-01-01', { age: 151 }).age, null);
  assert.equal(take('audio', '2025-01-01', { kind: 'audio', mime: 'audio/webm' }).kind, 'audio');
  assert.equal(take('default', '2025-01-01', { name: ' ' }).name, 'Untitled recording');
});

test('chronological sorting keeps a chosen original baseline after backdated import', () => {
  const oldImport = take('old', '2020-01-01');
  const items = [newTake, original, oldImport];
  assert.deepEqual(chronological(items).map(item => item.id), ['old', 'original', 'new']);
  assert.equal(choices(group, items).baseline.id, original.id);
  assert.deepEqual(pair(group, items), ['original', 'new']);
  assert.deepEqual(pair(group, items, true), ['original', 'new']);
  assert.deepEqual(pair({ ...group, baselineId: newTake.id }, items), ['original', 'new']);
  assert.equal(choices({ ...group, baselineId: newTake.id }, items).original.id, original.id);
  assert.deepEqual(pair(group, [original]), []);
});

test('dates validate calendar days and report completed calendar months across leap years', () => {
  assert.equal(validDate('2024-02-29'), true);
  assert.equal(validDate('2025-02-29'), false);
  assert.equal(elapsedDates('2025-01-10', '2025-07-10'), '6 months apart');
  assert.equal(elapsedDates('2025-07-10', '2025-07-10'), 'Same day');
  assert.equal(elapsedDates('2025-01-01', '2025-02-12'), '42 days apart');
  assert.equal(elapsedDates('2025-02-05', '2025-02-04'), '1 day apart');
  assert.equal(elapsedDates('2020-11-30', '2023-02-28'), '2 years and 3 months apart');
});

test('matching moments preserve signed offsets, bounds and shared seeks', () => {
  const map = alignment([11, 5], [4, 1]);
  assert.deepEqual([map.min, map.max], [-1, 4]);
  assert.deepEqual([map.at(2, 0), map.at(2, 1)], [6, 3]);
  assert.deepEqual([map.at(100, 0), map.at(100, 1)], [8, 5]);
  assert.deepEqual([map.at(-100, 0), map.at(-100, 1)], [3, 0]);
  const reversed = alignment([9, 11], [1, 4]);
  assert.deepEqual([reversed.at(2, 0), reversed.at(2, 1), reversed.from(6, 1)], [3, 6, 2]);
  const stretched = alignment([14, 14], [4, 1], [8, 9]);
  assert.deepEqual([stretched.at(4, 0), stretched.at(4, 1), ...stretched.rates], [8, 9, 1, 2]);
});

test('silent and missing audio are handled without inventing audio cues', () => {
  assert.equal(firstSound([0, 0, 0, 0], 4), null);
  assert.equal(firstSound([0, 0.0004, 0.0005, 0], 4), null);
  assert.equal(firstSound([0, 0.4, 0.35, 0.1], 4), 1);
  assert.equal(audioSource('past', 0, [false, true]), -1);
  assert.equal(audioSource('present', 0), 1);
  assert.equal(audioSource('alternate', 3.1), 1);
  assert.equal(audioSource('alternate', 6.1), 0);
  assert.equal(audioSource('mute', 0), -1);
});

class FakeMedia extends EventTarget {
  currentTime = 0;
  playbackRate = 1;
  volume = 1;
  muted = false;
  paused = true;
  ended = false;
  seeking = false;
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

test('player isolates audio, follows real media time, seeks and stops at overlap', async () => {
  const a = new FakeMedia(), b = new FakeMedia();
  const playback = new Playback([a, b], [10, 6], () => {}, assert.fail);
  playback.align([4, 1]);
  assert.deepEqual([a.currentTime, b.currentTime], [4, 1]);
  playback.setSpeed(0.5);
  assert.deepEqual([a.playbackRate, b.playbackRate], [0.5, 0.5]);
  await playback.play();
  a.currentTime = 6;
  b.currentTime = 2.5;
  playback.tick();
  assert.deepEqual([a.currentTime, b.currentTime], [6, 3]);
  playback.voice = 'past';
  playback.routeAudio();
  assert.deepEqual([a.muted, b.muted], [false, true]);
  playback.audible = [false, true];
  playback.routeAudio();
  assert.deepEqual([a.muted, b.muted], [true, true]);
  playback.seek(1.25);
  assert.deepEqual([a.currentTime, b.currentTime], [5.25, 2.25]);
  a.currentTime = 9;
  playback.tick();
  assert.deepEqual([a.currentTime, b.currentTime, a.paused, b.paused], [9, 6, true, true]);
  playback.dispose();
});

test('player switches excerpts sequentially, pauses independently and steps within range', async () => {
  const a = new FakeMedia(), b = new FakeMedia();
  const playback = new Playback([a, b], [9, 9], () => {}, assert.fail);
  playback.align([4, 1], [6, 5]);
  assert.deepEqual([a.playbackRate, b.playbackRate], [1, 2]);
  playback.setMode('sequence');
  playback.setRange([0, 2]);
  await playback.play();
  assert.deepEqual([a.paused, b.paused, a.muted, b.muted], [false, true, false, true]);
  a.currentTime = 6;
  playback.tick();
  assert.deepEqual([a.paused, b.paused, a.muted, b.muted], [true, false, true, false]);
  b.currentTime = 5;
  playback.tick();
  assert.equal(playback.playing, false);
  playback.step(-1);
  assert.ok(b.currentTime < 5 && a.currentTime < 6);
  playback.dispose();
});

test('backup validates versions, metadata, references and duplicate identifiers', () => {
  const manifest = backupManifest(library);
  assert.equal(validateManifest(manifest).recordings[1].sourceId, original.id);
  assert.throws(() => validateManifest({ ...manifest, version: 99 }), /version/);
  assert.throws(() => validateManifest({ ...manifest, recordings: [original, original] }), /duplicate/);
  assert.throws(() => validateManifest({ ...manifest, collections: [{ ...group, baselineId: 'other' }] }), /baseline/);
  assert.throws(() => validateManifest({ ...manifest, recordings: [{ ...original, date: '2025-02-29' }] }), /recordings/);
  assert.throws(() => validateManifest({ ...manifest, media: [{ id: original.id, bytes: 3 }] }), /media/);
});

test('archive preserves media byte for byte and rejects truncation and trailing data', async () => {
  const packed = makeArchive(library, [{ id: original.id, blob }, { id: newTake.id, blob }]);
  const result = await unpack(packed);
  assert.equal(result.type, 'complete');
  assert.equal(result.blobs[0].blob.type, 'video/webm');
  assert.deepEqual(new Uint8Array(await result.blobs[0].blob.arrayBuffer()), new Uint8Array([15, 51, 105]));
  assert.deepEqual(result.alignments[0].starts, [4, 1]);
  assert.equal(result.preferences.countdown, 3);
  await assert.rejects(unpack(packed.slice(0, packed.size - 1)), /incomplete/);
  await assert.rejects(unpack(new Blob([packed, 'extra'])), /extra/);
});

test('metadata and missing-media archives restore placeholders with intact metadata', async () => {
  const metadata = await unpack(new Blob([JSON.stringify(backupManifest(library))]));
  assert.equal(metadata.blobs.length, 0);
  assert.equal(metadata.recordings.length, 2);
  const partial = await unpack(makeArchive(library, [{ id: original.id, blob }]));
  assert.equal(partial.blobs.length, 1);
  assert.equal(partial.recordings.length, 2);
});

test('restore remaps collisions and preserves baseline, source references and pair alignment', async () => {
  const incoming = await unpack(makeArchive(library, [{ id: original.id, blob }]));
  const mappedIds = ['group-copy', 'take-copy'];
  const mapped = remapRestore(incoming, { collections: [group], recordings: [original] }, () => mappedIds.shift());
  assert.equal(mapped.remapped, 2);
  assert.equal(mapped.collections[0].baselineId, 'take-copy');
  assert.equal(mapped.collections[0].originalBaselineId, 'take-copy');
  assert.deepEqual(mapped.alignments[0].ids, ['take-copy', 'new']);
  assert.equal(mapped.recordings[1].sourceId, 'take-copy');
  assert.equal(mapped.media[0].id, 'take-copy');
  assert.equal(library.collections[0].baselineId, original.id);
});

test('namespaced preferences leave unrelated storage intact', () => {
  const values = new Map([['other-app-key', 'valuable']]);
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  writePreferences({ countdown: 5, volumes: [1, 0.5], lastBackup: 'bad' }, storage);
  assert.deepEqual(preferences(storage).volumes, [1, 0.5]);
  assert.equal(preferences(storage).lastBackup, '');
  assert.equal(values.get('other-app-key'), 'valuable');
  const unavailable = {
    getItem() { throw new DOMException('Blocked', 'SecurityError'); },
    setItem() { throw new DOMException('Blocked', 'SecurityError'); },
  };
  assert.equal(preferences(unavailable).countdown, 0);
  assert.doesNotThrow(() => writePreferences({ countdown: 3 }, unavailable));
});

class FakeRecorder extends EventTarget {
  static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
  state = 'inactive';
  mimeType = 'audio/webm;codecs=opus';
  start() { this.state = 'recording'; }
  stop() {
    this.state = 'inactive';
    const frame = new Event('dataavailable');
    frame.data = blob;
    this.dispatchEvent(frame);
    this.dispatchEvent(new Event('stop'));
  }
}

test('recording cancellation drops chunks and stops camera and microphone tracks', async () => {
  const stopped = [];
  const stream = { getTracks: () => ['camera', 'mic'].map(name => ({ stop: () => stopped.push(name) })) };
  const session = captureSession(stream, 'audio', FakeRecorder);
  session.cancel();
  assert.equal(await session.result, null);
  assert.deepEqual(stopped, ['camera', 'mic']);
  stopTracks(null);
});

test('recording uses supported MIME and retains actual chunks with original media type', async () => {
  assert.equal(recorderOptions('audio', FakeRecorder).mimeType, 'audio/webm;codecs=opus');
  assert.equal(recorderOptions('video', FakeRecorder).mimeType, undefined);
  assert.equal(extension('audio/mp4;codecs=mp4a.40.2', 'audio'), 'm4a');
  assert.equal(fileType({ name: 'Clip.MOV', type: '' }), 'video/quicktime');
  const session = captureSession({}, 'video', FakeRecorder);
  session.stop();
  const result = await session.result;
  assert.deepEqual([result.blob.size, result.mime, result.kind], [3, 'video/webm', 'video']);
});

test('quota transaction failure propagates while the review blob remains downloadable', async () => {
  const writes = [];
  const error = new DOMException('Disk full', 'QuotaExceededError');
  const tx = {
    error,
    abort() { this.onabort(); },
    objectStore: name => ({
      get: () => {
        const query = { result: group };
        queueMicrotask(() => query.onsuccess());
        return query;
      },
      add: item => writes.push({ name, item }),
    }),
  };
  const db = {
    transaction() {
      queueMicrotask(() => tx.onabort());
      return tx;
    }
  };
  await assert.rejects(saveBatch(db, group, [newTake], [blob]), { name: 'QuotaExceededError' });
  assert.equal(writes[1].item.blob, blob);
  assert.equal(await blob.arrayBuffer().then(data => data.byteLength), 3);
  assert.match(storageMessage(error), /Download/);
  await assert.rejects(transact(db, ['media'], () => { throw error; }), /Disk full/);
});
