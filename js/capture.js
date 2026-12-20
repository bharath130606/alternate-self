import { clock, dateLabel, recording, size, today } from './model.js';
import { captureSession, downloadFile, extension, fileType, probeMedia, stopTracks } from './media.js';
import { $, all, button, escape as e, fileAccept, icon } from './ui.js';

function captureError(error) {
  if (error?.name === 'NotAllowedError') return 'Camera or microphone access was declined. Check browser permissions or import a recording.';
  if (error?.name === 'NotFoundError') return 'The requested camera or microphone was not found. Select a different device or import a recording.';
  if (error?.name === 'NotReadableError') return 'The device is busy or unavailable. Close other apps using it and try again.';
  if (error?.name === 'OverconstrainedError') return 'This camera setting is unavailable. Choose the default device or a different camera.';
  return 'Native recording could not start. Try a different device or import a recording.';
}

export async function showCapture(app, options, scope) {
  const { main, state } = app;
  const reference = state.recordings.find(item => item.id === options.referenceId);
  const referenceBlob = reference ? await app.blob(reference.id) : null;
  if (!scope.live) return;
  const groups = state.collections.slice().sort((a, b) => a.name.localeCompare(b.name));
  const selectedGroup = options.groupId || reference?.collectionId || app.lastGroup || '';
  let kind = reference?.kind || 'video';
  let source = options.import ? 'import' : kind;
  let stream = null;
  let session = null;
  let pending = [];
  let timer = null;
  let countdownTimer = null;
  let runtime = 0;
  let running = false;
  let saving = false;
  let importing = false;
  let requestVersion = 0;
  let results = [];
  let reviewUrl = '';
  let deviceChoices = { camera: '', mic: '', facing: 'user' };
  const native = Boolean(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);

  main.innerHTML = `<section class="page-head">
    <div><div class="eyebrow">${icon(reference ? 'photo' : 'camera')} ${reference ? 'RECREATE A RECORDING' : 'CAPTURE STUDIO'}</div>
      <h1>${reference ? 'Recreate this moment.' : 'Capture a moment.'}</h1>
      <p>${reference ? 'Use the earlier take as a reference for your next recording.' : 'Record yourself today or bring in a recording you already have.'}</p></div>
  </section>
  <section class="capture-layout">
    <div class="capture-main panel">
      <div class="capture-tabs segments" aria-label="Capture source">
        ${button('Video', 'data-source="video"', 'camera', 'segment')}
        ${button('Audio', 'data-source="audio"', 'mic', 'segment')}
        ${button('Import', 'data-source="import"', 'upload', 'segment')}
      </div>
      <div id="capture-body"></div>
    </div>
    <aside class="panel capture-details">
      <div class="panel-heading"><h2>Recording details</h2></div>
      <form id="take-details">
        <label>Collection<select id="capture-group"><option value="">New collection</option>
          ${groups.map(group => `<option value="${e(group.id)}" ${group.id === selectedGroup ? 'selected' : ''}>${e(group.name)}</option>`).join('')}</select></label>
        <label id="new-group-label">Collection name <input id="capture-group-name" maxlength="500" placeholder="My first recordings"></label>
        <label id="take-title-label">Recording name <input id="take-title" maxlength="500" placeholder="Use automatic name"></label>
        <div class="two-fields"><label>Date <input type="date" id="take-date" value="${today()}"></label>
          <label>Age <input id="take-age" type="number" min="0" max="150" placeholder="Optional"></label></div>
        <details ${reference?.context || reference?.repeat ? 'open' : ''}><summary>Context and repeat instructions</summary>
          <label>Context <textarea id="take-context" maxlength="16384" rows="2" placeholder="Optional"></textarea></label>
          <label>Repeat instructions <textarea id="take-repeat" maxlength="16384" rows="3" placeholder="Optional">${e(reference?.repeat)}</textarea></label>
          ${reference?.context ? `<p class="small-muted">Original context · ${e(reference.context)}</p>` : ''}
        </details>
      </form>
      ${reference ? `<div class="reference-details"><span class="section-label">Original recording</span>
        <strong>${e(reference.name)}</strong><span>${dateLabel(reference.date)}</span>
        <div id="reference-review"></div></div>` : ''}
      <div class="privacy-line">${icon('lock')} Saved on this device</div>
    </aside>
  </section>`;

  const body = $('#capture-body', main);
  const details = $('#take-details', main);
  details.addEventListener('submit', event => event.preventDefault());
  const collectionSelect = $('#capture-group', details);
  const groupName = $('#capture-group-name', details);
  const title = $('#take-title', details);
  const date = $('#take-date', details);
  const titleLabel = $('#take-title-label', details);
  const original = $('#reference-review', main);
  let referenceUrl = '';
  const referenceSettings = { time: 0, opacity: 42, x: 0, y: 0, scale: 100, mirror: false, visible: true };
  if (referenceBlob) {
    referenceUrl = scope.urls.create(referenceBlob);
    original.innerHTML = `<${reference.kind} controls playsinline preload="auto" aria-label="Original recording"></${reference.kind}>`;
    $(reference.kind, original).src = referenceUrl;
    scope.cleanup(() => $(reference.kind, original)?.pause());
  } else if (original) original.textContent = 'Relink the original file in its collection to preview it.';
  const refreshGroup = () => { $('#new-group-label', details).hidden = Boolean(collectionSelect.value); };
  collectionSelect.addEventListener('change', refreshGroup);
  refreshGroup();
  scope.cleanup(() => {
    requestVersion++;
    clearInterval(timer);
    clearInterval(countdownTimer);
    session?.cancel();
    stopTracks(stream);
  });

  all('[data-source]', main).forEach(tab => tab.addEventListener('click', () => {
    if (tab.dataset.source === source && !results.length) return;
    releaseDevices();
    pending = [];
    results = [];
    source = tab.dataset.source;
    if (source !== 'import') kind = source;
    title.value = '';
    date.value = today();
    render();
  }));

  function releaseDevices() {
    requestVersion++;
    clearInterval(timer);
    clearInterval(countdownTimer);
    session?.cancel();
    session = null;
    stopTracks(stream);
    stream = null;
    running = false;
  }

  function render() {
    for (const media of all('video,audio', body)) {
      media.pause();
      media.srcObject = null;
      media.removeAttribute('src');
      media.load();
    }
    scope.urls.release(reviewUrl);
    reviewUrl = '';
    all('[data-source]', main).forEach(tab => {
      tab.setAttribute('aria-pressed', String(tab.dataset.source === source));
      tab.disabled = running || saving || importing || pending.length > 0;
    });
    titleLabel.hidden = pending.length > 1;
    if (results.length) return renderSuccess();
    if (pending.length) return renderReview();
    if (source === 'import') return renderImport();
    return renderNative();
  }

  function renderImport() {
    body.innerHTML = `<div class="import-zone" id="drop-zone">
      <span class="view-symbol">${icon('upload')}</span><h2>Import recordings</h2><p>Choose or drop local video and audio files.</p>
      <label class="button primary file-button">${icon('upload')}Choose files<input id="media-files" type="file" accept="${fileAccept}" multiple></label>
    </div><p class="capture-note">MP4, WebM, MP3, M4A, WAV and Ogg are common options. Playback depends on your browser’s codecs.</p>`;
    const drop = $('#drop-zone', body);
    const choose = $('#media-files', body);
    choose.addEventListener('change', () => loadFiles([...choose.files]));
    for (const name of ['dragenter', 'dragover']) drop.addEventListener(name, event => {
      event.preventDefault();
      drop.classList.add('dragging');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
    drop.addEventListener('drop', event => {
      event.preventDefault();
      drop.classList.remove('dragging');
      loadFiles([...event.dataTransfer.files]);
    });
  }

  async function loadFiles(files) {
    if (!files.length || importing) return;
    importing = true;
    all('[data-source]', main).forEach(tab => { tab.disabled = true; });
    const status = $('.capture-note', body);
    status.textContent = 'Reading recordings…';
    const rejected = [];
    for (const file of files) {
      if (!scope.live) return;
      try {
        const mime = fileType(file);
        if (!mime || !file.size) throw new Error('Unsupported file');
        const info = await probeMedia(file, mime);
        if (!info.duration) throw new Error('Media duration is unavailable');
        pending.push({ ...info, blob: file, filename: file.name, imported: true,
          date: file.lastModified ? new Date(file.lastModified - new Date(file.lastModified).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : today() });
      } catch { rejected.push(file.name); }
    }
    if (!scope.live) return;
    importing = false;
    if (pending.length === 1) date.value = pending[0].date;
    render();
    if (rejected.length) app.notice(`Could not play ${rejected.join(', ')}. Try a supported file or a different browser.`);
  }

  function renderNative() {
    body.innerHTML = `<div class="capture-monitor ${kind === 'audio' ? 'audio-monitor' : ''}">
      ${kind === 'video' ? '<video id="live" autoplay muted playsinline></video>' : ''}
      <canvas id="reference-overlay" hidden aria-hidden="true"></canvas>
      <div class="view-placeholder"><span class="view-symbol">${icon(kind === 'video' ? 'camera' : 'mic')}</span>
        <strong>${stream ? 'Microphone ready' : kind === 'video' ? 'Camera is off' : 'Microphone is off'}</strong>
        <span>${stream ? 'Start recording when you’re ready.' : 'Enable your device when you’re ready.'}</span>
      </div>
      <div id="countdown-display" class="countdown-display" role="status" hidden></div>
      <div id="recording-badge" class="recording-badge" hidden><i></i><span>Recording</span><output>0:00</output></div>
    </div>
    <div class="capture-controls">
      ${stream ? button('Start recording', 'id="start-recording"', 'camera', 'primary') : button(kind === 'video' ? 'Enable camera and mic' : 'Enable microphone', `id="enable-device" ${native ? '' : 'disabled'}`, kind === 'video' ? 'camera' : 'mic', 'primary')}
      ${stream ? button('Turn off devices', 'id="stop-devices"', '', 'ghost') : ''}
      <label class="inline-label">Countdown <select id="countdown" aria-label="Recording countdown">
        ${[0, 3, 5].map(n => `<option value="${n}" ${state.preferences.countdown === n ? 'selected' : ''}>${n ? n + ' seconds' : 'Off'}</option>`).join('')}
      </select></label>
    </div>
    ${native ? `<details id="device-settings" class="capture-disclosure"><summary>Devices</summary><div class="device-fields">
      ${kind === 'video' ? `<label>Camera position<select id="facing"><option value="user">Front</option><option value="environment">Rear</option></select></label>
        <label>Camera<select id="camera-device"><option value="">Default camera</option></select></label>` : ''}
      <label>Microphone<select id="mic-device"><option value="">Default microphone</option></select></label>
      ${stream ? button('Apply devices', 'id="apply-devices"', '', 'subtle') : ''}
    </div></details>` : '<p class="capture-note">This browser or connection does not support native recording. You can still import and compare local files.</p>'}
    <div id="frame-settings"></div>`;

    const live = $('#live', body);
    if (live && stream) {
      live.muted = true;
      live.srcObject = stream;
      live.play().catch(() => {});
      $('.capture-monitor', body).classList.add('is-live');
    }
    if (referenceUrl && reference.kind === 'video' && kind === 'video') setupReference();
    $('#enable-device', body)?.addEventListener('click', enableDevices);
    $('#stop-devices', body)?.addEventListener('click', () => { releaseDevices(); render(); });
    $('#start-recording', body)?.addEventListener('click', startCountdown);
    $('#countdown', body).addEventListener('change', event => app.savePreferences({ countdown: Number(event.target.value) }));
    $('#apply-devices', body)?.addEventListener('click', enableDevices);
    $('#facing', body)?.addEventListener('change', event => {
      deviceChoices.facing = event.target.value;
      deviceChoices.camera = '';
      $('#camera-device', body).value = '';
    });
    const facing = $('#facing', body);
    if (facing) facing.value = deviceChoices.facing;
    fillDevices();
  }

  async function fillDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    const selects = [$('#camera-device', body), $('#mic-device', body)];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!scope.live) return;
      ['videoinput', 'audioinput'].forEach((type, i) => {
        const select = selects[i];
        if (!select?.isConnected) return;
        const relevant = devices.filter(device => device.kind === type && device.deviceId && device.deviceId !== 'default');
        for (const [index, device] of relevant.entries()) {
          const key = i ? 'Microphone' : 'Camera';
          select.add(new Option(device.label || `${key} ${index + 1}`, device.deviceId));
        }
        select.value = i ? deviceChoices.mic : deviceChoices.camera;
        if (select.selectedIndex < 0) select.selectedIndex = 0;
      });
    } catch { /* Default device can still be used. */ }
  }

  async function enableDevices(event) {
    if (!native) return;
    const control = event.currentTarget;
    const version = ++requestVersion;
    control.disabled = true;
    control.textContent = 'Requesting access…';
    const camera = $('#camera-device', body)?.value || '';
    const mic = $('#mic-device', body)?.value || '';
    deviceChoices = { ...deviceChoices, camera, mic };
    stopTracks(stream);
    stream = null;
    try {
      const requested = await navigator.mediaDevices.getUserMedia({
        video: kind === 'video' ? {
          width: { ideal: 1280 }, height: { ideal: 720 },
          ...(camera ? { deviceId: { exact: camera } } : { facingMode: { ideal: deviceChoices.facing } }),
        } : false,
        audio: { ...(mic ? { deviceId: { exact: mic } } : {}), echoCancellation: true },
      });
      if (!scope.live || requestVersion !== version) {
        stopTracks(requested);
        return;
      }
      stream = requested;
      for (const track of stream.getTracks()) track.addEventListener('ended', () => {
        if (stream !== requested || !scope.live) return;
        if (session) session.stop();
        else { releaseDevices(); render(); }
        app.notice('A capture device disconnected.');
      }, { once: true });
    } catch (error) {
      if (scope.live && requestVersion === version) app.notice(captureError(error));
    }
    if (scope.live && requestVersion === version) render();
  }

  function startCountdown() {
    if (!stream || running) return;
    running = true;
    all('[data-source]', main).forEach(tab => { tab.disabled = true; });
    const controls = $('.capture-controls', body);
    controls.innerHTML = button('Cancel', 'id="cancel-recording"', 'close', 'subtle');
    $('#cancel-recording', body).addEventListener('click', () => { releaseDevices(); render(); });
    let left = state.preferences.countdown;
    if (!left) return startRecording();
    const display = $('#countdown-display', body);
    display.hidden = false;
    display.textContent = left;
    countdownTimer = setInterval(() => {
      if (--left > 0) display.textContent = left;
      else {
        clearInterval(countdownTimer);
        display.hidden = true;
        startRecording();
      }
    }, 1000);
  }

  async function startRecording() {
    const controls = $('.capture-controls', body);
    const badge = $('#recording-badge', body);
    const estimate = navigator.storage?.estimate;
    if (estimate) {
      navigator.storage.estimate().then(({ usage, quota }) => {
        if (scope.live && quota && quota - usage < 128 * 1024 * 1024) {
          app.notice('Browser storage is low. You can download your take before saving.');
        }
      }).catch(() => {});
    }
    try {
      session = captureSession(stream, kind);
      const take = session;
      const started = performance.now();
      badge.hidden = false;
      controls.insertAdjacentHTML('afterbegin', button('Stop recording', 'id="stop-recording"', 'stop', 'record-stop'));
      $('#stop-recording', body).addEventListener('click', event => { event.currentTarget.disabled = true; take.stop(); });
      timer = setInterval(() => {
        runtime = (performance.now() - started) / 1000;
        $('output', badge).textContent = clock(runtime);
      }, 200);
      const result = await take.result;
      if (!scope.live || session !== take) return;
      const hint = Math.max(runtime, result?.duration || 0);
      session = null;
      releaseDevices();
      if (result) {
        const actual = await probeMedia(result.blob, result.mime, hint).catch(() => ({ duration: hint }));
        if (!scope.live) return;
        const filename = `alternate-self-${today()}-${Date.now()}.${extension(result.mime, result.kind)}`;
        pending = [{ ...result, duration: actual.duration || hint, filename, date: today() }];
        if (result.interruption) app.notice('Recording was interrupted. The captured portion is available to review and download.');
      }
      render();
    } catch (error) {
      if (!scope.live) return;
      releaseDevices();
      render();
      app.notice(error?.message || captureError(error));
    }
  }

  function setupReference() {
    const wrapper = $('#frame-settings', body);
    const preview = $('#reference-overlay', body);
    wrapper.innerHTML = `<details open class="capture-disclosure reference-controls"><summary>Reference frame</summary>
    <div class="reference-editor">
      <video id="frame-original" muted playsinline preload="auto" aria-label="Reference frame source"></video>
      <div class="reference-fields">
        <label>Original position <input id="reference-time" type="range" min="0" max="${reference.duration || 1}" step="0.01" value="${referenceSettings.time}"></label>
        <label>Opacity <input data-reference="opacity" type="range" min="0" max="100" value="${referenceSettings.opacity}"></label>
        <label>Scale <input data-reference="scale" type="range" min="50" max="200" value="${referenceSettings.scale}"></label>
        <label>Horizontal <input data-reference="x" type="range" min="-50" max="50" value="${referenceSettings.x}"></label>
        <label>Vertical <input data-reference="y" type="range" min="-50" max="50" value="${referenceSettings.y}"></label>
        <label class="check"><input id="reference-mirror" type="checkbox" ${referenceSettings.mirror ? 'checked' : ''}> Mirror</label>
        <label class="check"><input id="reference-visible" type="checkbox" ${referenceSettings.visible ? 'checked' : ''}> Show overlay</label>
      </div>
    </div></details>`;
    const earlier = $('#frame-original', wrapper);
    const referenceTime = $('#reference-time', wrapper);
    const redraw = () => {
      if (!earlier.videoWidth || earlier.readyState < 2) return;
      const factor = Math.min(1, 1280 / Math.max(earlier.videoWidth, earlier.videoHeight));
      preview.width = Math.round(earlier.videoWidth * factor);
      preview.height = Math.round(earlier.videoHeight * factor);
      preview.getContext('2d').drawImage(earlier, 0, 0, preview.width, preview.height);
      transform();
    };
    function transform() {
      preview.hidden = !stream || !referenceSettings.visible;
      preview.style.opacity = referenceSettings.opacity / 100;
      preview.style.transform = `translate(${referenceSettings.x}%, ${referenceSettings.y}%) scale(${referenceSettings.scale / 100}) scaleX(${referenceSettings.mirror ? -1 : 1})`;
    }
    earlier.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(earlier.duration)) referenceTime.max = earlier.duration;
      if (referenceSettings.time > 0) earlier.currentTime = referenceSettings.time;
    });
    earlier.addEventListener('loadeddata', redraw);
    earlier.addEventListener('seeked', redraw);
    earlier.src = referenceUrl;
    referenceTime.addEventListener('input', () => { earlier.currentTime = referenceSettings.time = Number(referenceTime.value); });
    all('[data-reference]', wrapper).forEach(input => input.addEventListener('input', () => {
      referenceSettings[input.dataset.reference] = Number(input.value);
      transform();
    }));
    for (const id of ['mirror', 'visible']) $(`#reference-${id}`, wrapper).addEventListener('change', event => {
      referenceSettings[id] = event.target.checked;
      transform();
    });
  }

  function renderReview() {
    const item = pending[0];
    body.innerHTML = `<div class="review-preview ${item.kind === 'audio' ? 'audio-review' : ''}">
      ${item.kind === 'audio' ? `<span class="view-symbol">${icon('wave')}</span>` : ''}
      <${item.kind} id="review-media" controls playsinline preload="metadata" aria-label="Review recording"></${item.kind}>
    </div>
    <div class="review-list">${pending.map((take, i) => `<div class="review-item">
      <div><strong>${e(take.imported ? take.filename : 'New recording')}</strong><span>${clock(take.duration, take.duration < 1 ? 1 : 0)} · ${size(take.blob.size)}</span></div>
      ${pending.length > 1 ? `<button data-preview="${i}" class="button ghost">Preview</button>
        <label class="row-date"><span class="sr-only">Date for ${e(take.filename)}</span><input type="date" data-file-date="${i}" value="${take.date}"></label>` : ''}
    </div>`).join('')}</div>
    <div class="capture-controls">
      ${button(pending.length > 1 ? 'Save recordings' : 'Save recording', `id="save-takes" ${app.db && !saving ? '' : 'disabled'}`, 'check', 'primary')}
      ${button(pending.length > 1 ? 'Download originals' : 'Download original', 'id="download-takes"', 'download', 'subtle')}
      ${button(source === 'import' ? 'Choose again' : 'Retake', 'id="retake"', 'replay', 'ghost')}
    </div><div id="save-error" role="status" class="capture-note" ${app.db ? 'hidden' : ''}>Browser storage is unavailable. Download the original to keep it.</div>`;
    reviewUrl = scope.urls.create(item.blob);
    $('#review-media', body).src = reviewUrl;
    all('[data-file-date]', body).forEach(input => input.addEventListener('change', () => {
      pending[Number(input.dataset.fileDate)].date = input.value || today();
    }));
    all('[data-preview]', body).forEach(control => control.addEventListener('click', () => {
      const selected = pending[Number(control.dataset.preview)];
      const previous = $('#review-media', body);
      previous.pause();
      const media = document.createElement(selected.kind);
      media.id = 'review-media';
      media.controls = true;
      media.setAttribute('playsinline', '');
      media.setAttribute('aria-label', 'Review recording');
      previous.replaceWith(media);
      const symbol = $('.view-symbol', $('.review-preview', body));
      if (selected.kind === 'video') symbol?.remove();
      else if (!symbol) media.insertAdjacentHTML('beforebegin', `<span class="view-symbol">${icon('wave')}</span>`);
      $('.review-preview', body).classList.toggle('audio-review', selected.kind === 'audio');
      scope.urls.release(reviewUrl);
      reviewUrl = scope.urls.create(selected.blob);
      media.src = reviewUrl;
    }));
    $('#download-takes', body).addEventListener('click', () => pending.forEach(take => downloadFile(take.blob, take.filename)));
    $('#retake', body).addEventListener('click', () => {
      if (saving) return;
      pending = [];
      title.value = '';
      date.value = today();
      render();
    });
    $('#save-takes', body).addEventListener('click', save);
  }

  async function save() {
    if (saving) return;
    saving = true;
    const saveButton = $('#save-takes', body);
    saveButton.disabled = true;
    const previousGroup = state.collections.find(group => group.id === collectionSelect.value);
    const group = previousGroup || app.newGroup(groupName.value || 'My first recordings');
    const saved = [];
    try {
      const items = pending.map(item => {
        const sameCollection = state.recordings.filter(take => take.collectionId === group.id).length;
        const automatic = item.imported ? item.filename.replace(/\.[^.]+$/, '') : `Take ${sameCollection + 1}`;
        return recording({
          collectionId: group.id, name: (pending.length === 1 && title.value) || automatic,
          date: pending.length === 1 ? date.value : item.date, age: $('#take-age', details).value,
          context: $('#take-context', details).value, repeat: $('#take-repeat', details).value,
          sourceId: reference?.id, mime: item.mime, kind: item.kind, filename: item.filename,
          bytes: item.blob.size, duration: item.duration,
        });
      });
      await app.saveBatch(group, items, pending.map(item => item.blob));
      saved.push(...items);
    } catch (error) {
      if (scope.live) {
        const message = app.storageError(error);
        const status = $('#save-error', body);
        status.textContent = message;
        status.hidden = false;
        saveButton.disabled = false;
        app.notice(message);
      }
    } finally { saving = false; }
    if (!saved.length || !scope.live) return;
    app.lastGroup = group.id;
    results = saved;
    pending = [];
    render();
  }

  function renderSuccess() {
    const groupId = results[0].collectionId;
    const pair = reference
      ? [reference.id, results.at(-1).id]
      : app.groupPair(groupId, results.length === 1);
    body.innerHTML = `<div class="success-state">
      <span class="view-symbol success-symbol">${icon('check')}</span>
      <h2>${results.length === 1 ? 'Recording saved' : `${results.length} recordings saved`}</h2>
      <p>${e(state.collections.find(group => group.id === groupId)?.name || '')}</p>
      <div class="action-row">
        ${pair.length === 2 ? button('Compare now', 'id="compare-saved"', 'compare', 'primary') : button('Record again', 'id="record-again"', 'camera', 'primary')}
        ${button('Open collection', 'id="view-collection"', 'folder', 'subtle')}
      </div>
    </div>`;
    $('#compare-saved', body)?.addEventListener('click', () => app.show('compare', { ids: pair }));
    $('#record-again', body)?.addEventListener('click', () => app.show('capture', { groupId }));
    $('#view-collection', body).addEventListener('click', () => app.show('library', { groupId }));
  }

  render();
}
