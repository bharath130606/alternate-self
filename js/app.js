import { backupManifest, makeArchive, remapRestore, restore, unpack } from './archive.js';
import { showCapture } from './capture.js';
import { showCompare } from './compare.js';
import { ObjectURLs, downloadFile, fileType, probeMedia, waitForMedia } from './media.js';
import { choices, clamp, clock, collection, dateLabel, pair, preferences, recording, size, today, writePreferences } from './model.js';
import { addMedia, mediaKeys, openLibrary, put, read, removeTakes, saveBatch, storageMessage } from './storage.js';
import { $, all, button, click, escape as e, fileAccept, icon, iconButton, populateIcons } from './ui.js';

const main = $('#main');
const dialog = $('#dialog');
const toast = $('#toast');
const state = { collections: [], recordings: [], alignments: [], media: new Set(), preferences: preferences() };
let route = 'compare';
let options = {};
let activeScope;
let noticeTimer;
let pendingNavigation = false;

const app = {
  main, state, db: null, lastPair: [], lastGroup: '',
  notice(message) {
    clearTimeout(noticeTimer);
    toast.textContent = message;
    toast.hidden = false;
    noticeTimer = setTimeout(() => { toast.hidden = true; }, 5500);
  },
  show,
  async blob(id) {
    if (!app.db) return null;
    try { return (await read(app.db, 'media', id))?.blob || null; }
    catch { return null; }
  },
  newGroup: collection,
  groupPair(id, previous) {
    const group = state.collections.find(item => item.id === id);
    return group ? pair(group, state.recordings, previous) : [];
  },
  async saveBatch(group, takes, blobs) {
    await saveBatch(app.db, group, takes, blobs);
    await refresh();
    updateNavigation();
  },
  async saveAlignment(value) {
    if (!app.db) throw new Error('Library unavailable');
    await put(app.db, 'alignments', value);
    state.alignments = [...state.alignments.filter(item => item.id !== value.id), value];
  },
  savePreferences(change) {
    state.preferences = { ...state.preferences, ...change };
    writePreferences(state.preferences);
  },
  storageError: storageMessage,
};

async function refresh() {
  if (!app.db) return;
  const [collections, recordings, alignments, media] = await Promise.all([
    read(app.db, 'collections'), read(app.db, 'recordings'), read(app.db, 'alignments'), mediaKeys(app.db),
  ]);
  state.collections = collections;
  state.recordings = recordings;
  state.alignments = alignments;
  state.media = new Set(media);
}

function makeScope() {
  const controller = new AbortController();
  const urls = new ObjectURLs();
  const cleanup = [];
  return {
    urls, signal: controller.signal,
    get live() { return !controller.signal.aborted; },
    cleanup(action) { cleanup.push(action); },
    close() {
      if (controller.signal.aborted) return;
      controller.abort();
      for (const action of cleanup.reverse()) action();
      urls.clear();
    },
  };
}

function updateNavigation() {
  const title = ({ compare: 'Compare', library: 'Collections', capture: 'Capture', storage: 'Storage & backup', progression: 'Progression' })[route];
  $('#breadcrumb').innerHTML = `<span>Workspace</span>${icon('chevron')}<strong>${title}</strong>`;
  all('[data-go]').forEach(control => {
    if (control.classList.contains('brand')) return;
    const current = control.dataset.go === route || (route === 'progression' && control.dataset.go === 'library');
    if (current) control.setAttribute('aria-current', 'page');
    else control.removeAttribute('aria-current');
  });
  const holder = $('#side-collections');
  holder.innerHTML = state.collections.length ? [...state.collections].sort((a, b) => a.name.localeCompare(b.name)).map(group =>
    `<button data-group-link="${e(group.id)}" ${options.groupId === group.id && route !== 'compare' ? 'aria-current="page"' : ''}>${icon('folder')}<span>${e(group.name)}</span></button>`).join('')
    : '<span class="sidebar-empty">No collections yet</span>';
  $('#new-collection').disabled = !app.db;
}

async function show(page, next = {}, focus = true) {
  if (!['compare', 'library', 'capture', 'storage', 'progression'].includes(page)) page = 'compare';
  activeScope?.close();
  const scope = makeScope();
  activeScope = scope;
  route = page;
  options = next;
  if (next.groupId) app.lastGroup = next.groupId;
  main.setAttribute('aria-busy', 'true');
  main.replaceChildren();
  updateNavigation();
  if (focus) {
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }
  try {
    if (page === 'compare') await showCompare(app, next, scope);
    if (page === 'capture') await showCapture(app, next, scope);
    if (page === 'library') renderLibrary(next.groupId, scope);
    if (page === 'storage') await renderStorage(scope);
    if (page === 'progression') renderProgression(next.groupId, scope);
  } catch (error) {
    if (scope.live) {
      console.error(error);
      main.innerHTML = '<div class="empty panel"><h1>Workspace could not load</h1><p>Reload to try again. If browser storage is unavailable, imported media can still be reviewed and downloaded.</p></div>';
    }
  } finally {
    if (scope.live) main.setAttribute('aria-busy', 'false');
  }
}

function modal(title, content, confirm, onConfirm, danger = false) {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<form id="modal-form"><div class="dialog-heading"><h2>${e(title)}</h2>
    ${iconButton('close', 'Close', 'type="button" data-close')}</div>
    <div class="dialog-body">${content}</div>
    <div class="dialog-actions">${button('Cancel', 'type="button" data-close', '', 'ghost')}
    ${button(e(confirm), 'type="submit" id="modal-confirm"', '', danger ? 'record-stop' : 'primary')}</div>
    <p id="modal-error" class="inline-note" role="status" hidden></p>
  </form>`;
  const form = $('form', dialog);
  all('[data-close]', form).forEach(item => item.addEventListener('click', () => dialog.close()));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const confirm = $('#modal-confirm', form);
    const output = $('#modal-error', form);
    confirm.disabled = true;
    output.hidden = true;
    try {
      const after = await onConfirm(new FormData(form), form);
      if (form.isConnected && dialog.open) dialog.close();
      if (typeof after === 'function') after();
    } catch (error) {
      if (!form.isConnected) return;
      output.textContent = error?.name === 'QuotaExceededError' ? storageMessage(error) : (error.message || 'The change could not be saved.');
      output.hidden = false;
      confirm.disabled = false;
    }
  });
  dialog.showModal();
}

function groupEditor(existing) {
  if (!app.db) return;
  modal(existing ? 'Rename collection' : 'New collection',
    `<label>Collection name<input name="name" maxlength="500" value="${e(existing?.name)}" placeholder="For example, English communication" autofocus required></label>`,
    existing ? 'Save name' : 'Create collection', async data => {
      const name = String(data.get('name')).trim();
      if (!name) throw new Error('Enter a collection name.');
      const group = existing ? { ...existing, name } : collection(name);
      await put(app.db, 'collections', group);
      await refresh();
      return () => show('library', { groupId: group.id });
    });
}

function editTake(take) {
  modal('Edit recording', `<label>Recording name<input name="name" value="${e(take.name)}" maxlength="500" required autofocus></label>
    <div class="two-fields"><label>Date<input type="date" name="date" value="${e(take.date)}" required></label>
    <label>Age<input type="number" name="age" value="${e(take.age)}" min="0" max="150"></label></div>
    <label>Context<textarea name="context" maxlength="16384" rows="2">${e(take.context)}</textarea></label>
    <label>Repeat instructions<textarea name="repeat" maxlength="16384" rows="3">${e(take.repeat)}</textarea></label>`,
    'Save details', async data => {
      if (!String(data.get('name')).trim()) throw new Error('Enter a recording name.');
      await put(app.db, 'recordings', recording({ ...take, ...Object.fromEntries(data) }));
      await refresh();
      return () => show('library', { groupId: take.collectionId });
    });
}

function confirmDelete(group, take) {
  const label = take ? take.name : group.name;
  modal(take ? 'Delete recording?' : 'Delete collection?',
    `<p><strong>${e(label)}</strong> ${take ? 'and its saved media will' : 'and all of its saved recordings will'} be removed from this browser.</p>`,
    'Delete permanently', async () => {
      await removeTakes(app.db, group, take ? [take.id] : [], !take);
      await refresh();
      return () => {
        if (!take && app.lastGroup === group.id) app.lastGroup = '';
        app.notice(take ? 'Recording deleted' : 'Collection deleted');
        show('library', { groupId: take ? group.id : undefined });
      };
    }, true);
}

function relink(take) {
  modal('Relink original media', `<p>Choose the original file for <strong>${e(take.name)}</strong>.</p>
    <p class="small-muted">${e(take.filename)} · ${size(take.bytes)}</p>
    <label>Original file<input type="file" name="file" accept="${fileAccept}" required></label>`,
    'Relink file', async data => {
      const file = data.get('file');
      if (!file?.size) throw new Error('Choose a media file.');
      if (file.size !== take.bytes) throw new Error('The file size differs from the original. Choose the original media file.');
      const info = await probeMedia(file, fileType(file));
      if (info.kind !== take.kind || (take.duration && Math.abs(info.duration - take.duration) > 1.5)) {
        throw new Error('The media type or duration differs from the original.');
      }
      await addMedia(app.db, { id: take.id, blob: file });
      await refresh();
      return () => {
        app.notice('Original media relinked');
        show('library', { groupId: take.collectionId });
      };
    });
}

function renderLibrary(id, scope) {
  const group = state.collections.find(item => item.id === id);
  if (!group) {
    main.innerHTML = `<section class="page-head">
      <div><div class="eyebrow">${icon('library')} PERSONAL ARCHIVE</div><h1>Collections</h1>
      <p>Keep attempts at the same activity together as you make them over time.</p></div>
      ${button('New collection', `id="library-new" ${app.db ? '' : 'disabled'}`, 'plus', 'primary')}
    </section>${state.collections.length ? `<div class="library-list panel">${state.collections.map(item => {
      const { ordered, baseline, latest } = choices(item, state.recordings);
      const interval = baseline && latest?.id !== baseline.id ? `${dateLabel(ordered[0].date)} – ${dateLabel(latest.date)}` : latest ? dateLabel(latest.date) : '';
      return `<button class="collection-row" data-open-group="${e(item.id)}"><span class="collection-symbol">${icon('folder')}</span>
        <span><strong>${e(item.name)}</strong><small>${ordered.length} ${ordered.length === 1 ? 'recording' : 'recordings'}${interval ? ` · ${interval}` : ''}</small></span>${icon('chevron')}</button>`;
    }).join('')}</div>` : `<div class="empty panel"><span class="view-symbol">${icon('folder')}</span><h2>No collections yet</h2>
      <p>Save or import your first recording to start a collection.</p><div class="action-row">${button('Capture a recording', 'id="first-capture"', 'camera', 'primary')}
      ${button('Import media', 'id="first-import"', 'upload', 'subtle')}</div></div>`}`;
    $('#library-new', main).addEventListener('click', () => groupEditor());
    $('#first-capture', main)?.addEventListener('click', () => show('capture'));
    $('#first-import', main)?.addEventListener('click', () => show('capture', { import: true }));
    all('[data-open-group]', main).forEach(control => control.addEventListener('click', () => show('library', { groupId: control.dataset.openGroup })));
    return;
  }
  const { ordered, original, baseline, latest } = choices(group, state.recordings);
  const ready = ordered.filter(take => state.media.has(take.id));
  const hasPair = ordered.length >= 2;
  main.innerHTML = `<section class="page-head">
    <div><button class="text-button back-link" id="all-groups">${icon('back')} All collections</button>
      <h1>${e(group.name)}</h1><p>${ordered.length} ${ordered.length === 1 ? 'recording' : 'recordings'}${ordered.length ? ` · Since ${dateLabel(ordered[0].date)}` : ''}</p></div>
    <details class="more-menu"><summary class="button subtle">${icon('dots')} Manage</summary><div>
      <button data-group-action="rename">Rename collection</button>
      <button data-group-action="backup">Complete collection backup</button>
      <button data-group-action="metadata">Metadata-only backup</button>
      <button data-group-action="delete" class="danger-text">Delete collection</button>
    </div></details>
  </section>
  <div class="action-row collection-actions">
    ${button('Record again', 'id="collection-record"', 'camera', 'primary')}
    ${button('Compare with baseline', `id="baseline-compare" ${hasPair ? '' : 'disabled'}`, 'compare', 'subtle')}
    ${button('Compare with previous', `id="previous-compare" ${hasPair ? '' : 'disabled'}`, 'compare', 'subtle')}
    ${button('Play progression', `id="progression" ${ready.length >= 2 ? '' : 'disabled'}`, 'play', 'ghost')}
  </div>
  <section class="panel collection-panel">
    <div class="panel-heading"><div><h2>Recordings</h2><p>Oldest to newest</p></div>
      ${button('Import', 'id="collection-import"', 'upload', 'ghost')} </div>
    ${ordered.length ? `<div id="recordings-list">
      ${ordered.map(take => `<article class="recording-row" data-recording="${e(take.id)}">
        <label class="compare-check" title="Select for comparison"><input type="checkbox" aria-label="Select ${e(take.name)} for comparison"></label>
        <button class="media-symbol" data-action="preview" aria-label="Preview ${e(take.name)}">${icon(take.kind === 'video' ? 'camera' : 'wave')}</button>
        <div class="recording-meta">
          <button class="text-button recording-name" data-action="preview">${e(take.name)}</button>
          <div class="recording-data">${dateLabel(take.date)}${take.age === null ? '' : ` · Age ${take.age}`} · ${clock(take.duration, take.duration < 1 ? 1 : 0)} · ${size(take.bytes)}</div>
          <div class="recording-tags">${take.id === baseline?.id ? '<span>Baseline</span>' : ''}${take.id === original?.id && take.id !== baseline?.id ? '<span>Original baseline</span>' : ''}
          ${take.id === latest?.id ? '<span>Latest</span>' : ''}
          ${state.media.has(take.id) ? '' : '<button class="text-button missing-label" data-action="relink">Relink original file</button>'}</div>
        </div>
        <div class="recording-actions">
          ${iconButton('star', take.favorite ? 'Remove favorite' : 'Favorite', `data-action="favorite" aria-pressed="${take.favorite}"`)}
          ${button('Recreate', 'data-action="recreate"', 'camera', 'ghost')}
          <details class="more-menu row-menu"><summary class="icon-button" aria-label="Recording options" title="Recording options">${icon('dots')}</summary><div>
            <button data-action="edit">Edit details</button><button data-action="baseline" ${take.id === baseline?.id ? 'disabled' : ''}>Set as baseline</button>
            <button data-action="download">${state.media.has(take.id) ? 'Download original' : 'Relink original'}</button>
            <button data-action="delete" class="danger-text">Delete recording</button>
          </div></details>
        </div>
      </article>`).join('')}
      <div class="selection-bar"><span id="selection-count">Select two recordings to compare.</span>
        ${button('Compare selected', 'id="compare-selected" disabled', 'compare', 'subtle')}</div>
    </div>` : '<div class="empty compact"><span class="view-symbol">' + icon('camera') + '</span><h2>No recordings yet</h2><p>Record or import a first attempt to establish your baseline.</p></div>'}
  </section>`;
  $('#all-groups', main).addEventListener('click', () => show('library'));
  $('#collection-record', main).addEventListener('click', () => show('capture', { groupId: group.id }));
  $('#collection-import', main).addEventListener('click', () => show('capture', { groupId: group.id, import: true }));
  $('#progression', main).addEventListener('click', () => show('progression', { groupId: group.id }));
  $('#baseline-compare', main).addEventListener('click', () => show('compare', { ids: pair(group, ordered) }));
  $('#previous-compare', main).addEventListener('click', () => show('compare', { ids: pair(group, ordered, true) }));
  all('[data-group-action]', main).forEach(control => control.addEventListener('click', () => {
    control.closest('details').open = false;
    const action = control.dataset.groupAction;
    if (action === 'rename') groupEditor(group);
    if (action === 'delete') confirmDelete(group);
    if (action === 'backup' || action === 'metadata') exportBackup(action === 'metadata', group);
  }));
  const list = $('#recordings-list', main);
  if (!list) return;
  const checks = all('input[type=checkbox]', list);
  const selected = () => checks.filter(input => input.checked).map(input => input.closest('article').dataset.recording);
  checks.forEach(check => check.addEventListener('change', () => {
    if (selected().length > 2) check.checked = false;
    const count = selected().length;
    $('#compare-selected', list).disabled = count !== 2;
    $('#selection-count', list).textContent = count ? `${count} of 2 selected` : 'Select two recordings to compare.';
  }));
  $('#compare-selected', list).addEventListener('click', () => show('compare', { ids: selected() }));

  click(list, '[data-action]', async control => {
    const item = ordered.find(take => take.id === control.closest('article').dataset.recording);
    const menu = control.closest('details');
    if (menu) menu.open = false;
    try {
      switch (control.dataset.action) {
        case 'preview': await previewTake(group, item, scope); break;
        case 'relink': relink(item); break;
        case 'edit': editTake(item); break;
        case 'delete': confirmDelete(group, item); break;
        case 'recreate': show('capture', { groupId: group.id, referenceId: item.id }); break;
        case 'baseline':
          await put(app.db, 'collections', { ...group, baselineId: item.id });
          await refresh();
          if (scope.live) show('library', { groupId: group.id });
          break;
        case 'favorite': {
          const next = { ...item, favorite: !item.favorite };
          await put(app.db, 'recordings', next);
          item.favorite = next.favorite;
          const label = next.favorite ? 'Remove favorite' : 'Favorite';
          control.setAttribute('aria-pressed', String(next.favorite));
          control.setAttribute('aria-label', label);
          control.title = label;
          break;
        }
        case 'download': {
          const blob = await app.blob(item.id);
          if (!scope.live) return;
          if (blob) downloadFile(blob, item.filename);
          else relink(item);
          break;
        }
      }
    } catch (error) { app.notice(storageMessage(error)); }
  });
}

async function previewTake(group, take, scope) {
  const blob = await app.blob(take.id);
  if (!scope.live) return;
  if (!blob) return relink(take);
  const urls = new ObjectURLs();
  modal(take.name, `<${take.kind} controls playsinline aria-label="${e(take.name)}" class="dialog-media" preload="metadata"></${take.kind}>
    ${take.context ? `<p>${e(take.context)}</p>` : ''}${take.repeat ? `<p>${e(take.repeat)}</p>` : ''}`,
  'Recreate this moment', () => () => show('capture', { groupId: group.id, referenceId: take.id }));
  const media = $(take.kind, dialog);
  media.src = urls.create(blob);
  dialog.addEventListener('close', () => {
    media.pause();
    media.removeAttribute('src');
    media.load();
    urls.clear();
  }, { once: true });
}

function renderProgression(groupId, scope) {
  const group = state.collections.find(item => item.id === groupId);
  if (!group) return renderLibrary(undefined, scope);
  const { ordered, baseline } = choices(group, state.recordings);
  const takes = ordered.filter(item => state.media.has(item.id));
  main.innerHTML = `<section class="page-head"><div>
    <button class="text-button back-link" id="back-collection">${icon('back')} ${e(group.name)}</button>
    <h1>Through the years.</h1><p>Watch short excerpts from your recordings in chronological order.</p></div>
    ${button('Compare first and latest', `id="first-latest" ${takes.length < 2 ? 'disabled' : ''}`, 'compare', 'subtle')}
  </section>
  <section class="panel progression-layout">
    <div class="progression-player">
      <div class="progression-preview" id="progression-preview"></div>
      <div class="capture-controls">
        ${iconButton('left', 'Previous recording', 'id="progression-prev"')}
        ${button('Play excerpts', 'id="play-progression"', 'play', 'primary')}
        ${iconButton('right', 'Next recording', 'id="progression-next"')}
        <label>Start at <input id="excerpt-start" type="number" min="0" step="0.1" value="0" aria-label="Excerpt start in seconds"> s</label>
        <label>Length <select id="excerpt-length" aria-label="Excerpt length"><option value="5">5 s</option><option value="10" selected>10 s</option><option value="20">20 s</option></select></label>
      </div><output id="excerpt-info" class="capture-note"></output>
    </div>
    <div class="progression-list">${takes.map((take, i) => `<button data-progression="${i}"><i></i><span><strong>${e(take.name)}</strong><small>${dateLabel(take.date)}</small></span></button>`).join('')}</div>
  </section>`;
  $('#back-collection', main).addEventListener('click', () => show('library', { groupId }));
  $('#first-latest', main).addEventListener('click', () => show('compare', { ids: [takes[0].id, takes.at(-1).id] }));
  const target = $('#progression-preview', main);
  const play = $('#play-progression', main);
  const info = $('#excerpt-info', main);
  const list = all('[data-progression]', main);
  let index = 0, version = 0;
  let media, currentUrl;
  let playing = false;
  scope.cleanup(() => media?.pause());

  function alignedStart(take) {
    const offset = Number($('#excerpt-start', main).value) || 0;
    const link = state.alignments.find(item => item.ids.includes(take.id) && item.ids.includes(baseline?.id));
    const start = link ? link.starts[link.ids.indexOf(take.id)] : 0;
    return clamp(start + offset, 0, Math.max(0, take.duration - 0.05));
  }

  async function load(next = index, autoplay = false) {
    const turn = ++version;
    index = clamp(next, 0, takes.length - 1);
    const take = takes[index];
    if (!take) return;
    playing = autoplay;
    play.disabled = true;
    play.innerHTML = icon('play') + (playing ? 'Playing excerpts' : 'Play excerpts');
    media?.pause();
    if (currentUrl) scope.urls.release(currentUrl);
    list.forEach((control, i) => control.setAttribute('aria-current', String(i === index)));
    $('#progression-prev', main).disabled = index === 0;
    $('#progression-next', main).disabled = index === takes.length - 1;
    const blob = await app.blob(take.id);
    if (turn !== version || !scope.live) return;
    if (!blob) { play.disabled = false; return; }
    target.innerHTML = `<${take.kind} playsinline preload="auto" ${state.preferences.discreet && take.kind === 'video' ? 'class="discreet-media"' : ''} aria-label="${e(take.name)}"></${take.kind}>
      <div class="progression-caption"><strong>${e(take.name)}</strong><span>${dateLabel(take.date)}</span></div>`;
    media = $(take.kind, target);
    const el = media;
    currentUrl = scope.urls.create(blob);
    const ready = waitForMedia(el);
    el.src = currentUrl;
    try {
      await ready;
      if (turn !== version || !scope.live) return;
      const start = alignedStart(take);
      const length = Number($('#excerpt-length', main).value);
      const end = start + length;
      el.currentTime = start;
      const advance = () => {
        if (!playing || turn !== version) return;
        el.pause();
        if (index < takes.length - 1) load(index + 1, true);
        else {
          playing = false;
          play.innerHTML = icon('replay') + 'Replay excerpts';
          info.textContent = 'Reached the latest recording.';
        }
      };
      el.addEventListener('timeupdate', () => { if (el.currentTime >= end) advance(); });
      el.addEventListener('ended', advance);
      play.disabled = false;
      if (autoplay) {
        await el.play();
        if (turn === version && scope.live) play.innerHTML = icon('pause') + 'Pause excerpts';
      }
      if (turn === version && scope.live) info.textContent = `${index + 1} of ${takes.length} · Starts at ${clock(start, 1)}`;
    } catch {
      if (turn !== version || !scope.live) return;
      playing = false;
      play.disabled = false;
      play.innerHTML = icon('play') + 'Play excerpts';
      info.textContent = 'Playback was interrupted. Select a recording or press Play excerpts again.';
    }
  }

  play.addEventListener('click', () => {
    if (playing) {
      playing = false;
      media.pause();
      play.innerHTML = icon('play') + 'Play excerpts';
    } else load(media?.ended || info.textContent.includes('Reached the latest') ? 0 : index, true);
  });
  $('#progression-prev', main).addEventListener('click', () => load(index - 1, playing));
  $('#progression-next', main).addEventListener('click', () => load(index + 1, playing));
  $('#excerpt-start', main).addEventListener('change', () => load(index, playing));
  $('#excerpt-length', main).addEventListener('change', () => load(index, playing));
  list.forEach(control => control.addEventListener('click', () => load(Number(control.dataset.progression), playing)));
  if (takes.length) load(0);
}

async function exportBackup(metadata, group) {
  if (pendingNavigation) return;
  pendingNavigation = true;
  try {
    const collections = group ? [group] : state.collections;
    const originals = group ? state.recordings.filter(item => item.collectionId === group.id) : state.recordings;
    const ids = new Set(originals.map(item => item.id));
    const recordings = originals.map(take => ids.has(take.sourceId) ? take : { ...take, sourceId: null });
    const data = { collections, recordings, alignments: state.alignments.filter(item => item.ids.every(id => ids.has(id))),
      preferences: state.preferences };
    let blob;
    let missing = 0;
    if (metadata) {
      blob = new Blob([JSON.stringify(backupManifest(data), null, 2)], { type: 'application/json' });
    } else {
      const blobs = [];
      for (const take of recordings) {
        const blob = await app.blob(take.id);
        if (blob) blobs.push({ id: take.id, blob });
      }
      missing = recordings.length - blobs.length;
      blob = makeArchive(data, blobs);
    }
    const prefix = group ? group.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'collection' : 'library';
    downloadFile(blob, `alternate-self-${prefix}-${today()}${metadata ? '.json' : '.asbackup'}`);
    if (!metadata && !missing) app.savePreferences({ lastBackup: new Date().toISOString() });
    if (route === 'storage') show('storage', {}, false);
    app.notice(metadata ? 'Metadata backup downloaded. Keep separate copies of your media.'
      : missing ? `Backup downloaded with ${missing} missing original ${missing === 1 ? 'file' : 'files'}.` : 'Backup download started.');
  } catch (error) {
    app.notice(error.message || 'Backup could not be created.');
  } finally {
    pendingNavigation = false;
  }
}

async function importBackup(file, scope) {
  if (!file || !app.db) return;
  try {
    const data = await unpack(file);
    if (!scope.live) return;
    const missing = data.recordings.length - data.blobs.length;
    modal('Restore backup', `<p>Import ${data.collections.length} collections, ${data.recordings.length} recordings and ${data.blobs.length} original media files.</p>
      ${missing ? `<p class="inline-note">${missing} recordings need their original files. Relink them from the restored collections.</p>` : ''}
      <p class="small-muted">Conflicting identifiers are imported as separate copies. Existing recordings stay in your library.</p>
      <label class="check"><input type="checkbox" name="preferences"> Restore backup preferences</label>`,
    'Restore backup', async form => {
      await refresh();
      const mapped = remapRestore(data, state);
      await restore(app.db, mapped);
      if (form.has('preferences')) app.savePreferences(data.preferences);
      await refresh();
      return () => {
        app.notice(`Backup restored${mapped.remapped ? ` · ${mapped.remapped} conflicting identifiers remapped` : ''}`);
        show('library', { groupId: mapped.collections.length === 1 ? mapped.collections[0].id : undefined });
      };
    });
  } catch (error) { if (scope.live) app.notice(error.message); }
}

async function renderStorage(scope) {
  let estimate = {};
  let persisted = false;
  try {
    estimate = await navigator.storage?.estimate?.() || {};
    persisted = await navigator.storage?.persisted?.() || false;
  } catch { /* Estimates are optional and vary by browser. */ }
  if (!scope.live) return;
  const owned = state.recordings.reduce((total, item) => total + (state.media.has(item.id) ? item.bytes : 0), 0);
  const remaining = estimate.quota ? Math.max(0, estimate.quota - (estimate.usage || 0)) : null;
  const backup = state.preferences.lastBackup;
  main.innerHTML = `<section class="page-head"><div><div class="eyebrow">${icon('archive')} PERSONAL ARCHIVE</div>
    <h1>Storage &amp; backup</h1><p>Keep independent copies of the recordings you want to revisit years from now.</p></div></section>
  <div class="storage-layout">
    <section class="panel storage-panel"><div class="panel-heading"><h2>Library on this device</h2></div>
      <dl class="storage-stats">
        <div><dt>Saved media</dt><dd>${size(owned)}</dd></div>
        <div><dt>Estimated origin usage</dt><dd>${estimate.usage === undefined ? 'Unavailable' : size(estimate.usage)}</dd></div>
        <div><dt>Estimated space available</dt><dd>${remaining === null ? 'Unavailable' : size(remaining)}</dd></div>
        <div><dt>Last complete backup download</dt><dd>${backup ? e(new Date(backup).toLocaleString()) : 'None yet'}</dd></div>
      </dl>
      <div class="storage-body"><p>${persisted ? 'Persistent browser storage is active.' : 'Browser cleanup can remove recordings. Persistence can reduce automatic eviction when supported.'}</p>
      ${remaining !== null && remaining < 128 * 1024 * 1024 ? '<p class="inline-note">Browser storage is low. Back up your recordings before adding large files.</p>' : ''}
      ${button('Request persistent storage', `id="persistent" ${persisted || !navigator.storage?.persist ? 'disabled' : ''}`, 'lock', 'subtle')}</div>
    </section>
    <section class="panel storage-panel"><div class="panel-heading"><h2>Portable backups</h2></div>
      <div class="backup-row"><div><strong>Complete library</strong><p>Collections, settings and all available original recordings.</p></div>
        ${button('Download', `id="backup-complete" ${app.db ? '' : 'disabled'}`, 'download', 'primary')}</div>
      <div class="backup-row"><div><strong>Metadata only</strong><p>Organization and alignment settings. Original media files are required to recover playback.</p></div>
        ${button('Download JSON', `id="backup-metadata" ${app.db ? '' : 'disabled'}`, 'download', 'subtle')}</div>
      <div class="backup-row"><div><strong>Restore a backup</strong><p>Import a library or collection from this app.</p></div>
        ${app.db ? `<label class="button subtle file-button">${icon('upload')}Choose backup<input id="restore-file" type="file" accept=".asbackup,.json"></label>` : ''}
      </div>
    </section>
    <section class="panel storage-panel"><div class="panel-heading"><h2>Privacy</h2></div>
      <div class="storage-body"><label class="check"><input id="discreet" type="checkbox" ${state.preferences.discreet ? 'checked' : ''}> Hide video previews in comparison and progression</label>
      <p>Anyone with access to this browser profile can access these recordings. Preview hiding is a visual preference. Recordings in this browser are scoped to this web origin and can be removed by clearing its site data. Other apps served on the same origin may have access.</p></div>
    </section>
  </div>`;
  $('#persistent', main).addEventListener('click', async () => {
    let granted = false;
    try { granted = await navigator.storage.persist(); } catch { /* Browser may decline. */ }
    if (scope.live) show('storage', {}, false);
    app.notice(granted ? 'Persistent storage granted' : 'Persistent storage was not granted by this browser.');
  });
  $('#discreet', main).addEventListener('change', event => app.savePreferences({ discreet: event.target.checked }));
  $('#backup-complete', main).addEventListener('click', () => exportBackup(false));
  $('#backup-metadata', main).addEventListener('click', () => exportBackup(true));
  $('#restore-file', main)?.addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    importBackup(file, scope);
  });
}

populateIcons();
click(document.body, '[data-go]', control => show(control.dataset.go));
click($('#side-collections'), '[data-group-link]', control => show('library', { groupId: control.dataset.groupLink }));
$('#new-collection').addEventListener('click', () => groupEditor());
$('#import-button').addEventListener('click', () => show('capture', { import: true, groupId: options.groupId }));
$('#capture-button').addEventListener('click', () => show('capture', { groupId: options.groupId }));
window.addEventListener('pagehide', () => {
  activeScope?.close();
  if (dialog.open) dialog.close();
});
window.addEventListener('pageshow', event => { if (event.persisted) show(route, options, false); });
try {
  app.db = await openLibrary();
  await refresh();
} catch {
  app.notice('Browser storage is unavailable. You can still review and download a recording.');
}
const populated = state.collections.find(group => choices(group, state.recordings).ordered.length >= 2);
show('compare', populated ? { ids: pair(populated, state.recordings) } : {}, false);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
