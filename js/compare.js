import { alignment, chronological, clamp, clock, dateLabel, elapsedDates, firstSound } from './model.js';
import { drawContained, downloadFile, waitForMedia, waveform } from './media.js';
import { Playback } from './playback.js';
import { clipSupported, renderClip } from './clip.js';
import { $, all, button, escape as e, icon, iconButton } from './ui.js';

const modes = [['side', 'Side by side', 'compare'], ['overlay', 'Overlay', 'expand'],
  ['split', 'Split', 'align'], ['switch', 'Switch', 'replay'], ['sequence', 'In sequence', 'play']];
const voices = [['past', 'Past voice'], ['present', 'Present voice'], ['alternate', 'Alternate'], ['mute', 'Mute']];

function selector(items, id, title, index) {
  return `<label class="take-picker"><span class="take-label"><i class="${index ? 'present-dot' : 'past-dot'}"></i>${title}</span>
    <select aria-label="${title} recording" data-take="${index}">
      <option value="">Choose a recording</option>
      ${items.map(take => `<option value="${e(take.id)}" ${take.id === id ? 'selected' : ''}>${e(take.name)} · ${dateLabel(take.date)}</option>`).join('')}
    </select></label>`;
}

function frame(take, index, discreet) {
  const name = index ? 'Present self' : 'Past self';
  const dot = index ? 'present-dot' : 'past-dot';
  return `<figure class="take-frame ${discreet ? 'discreet' : ''}" data-frame="${index}">
    <div class="monitor">
      ${take ? `<${take.kind} data-media="${index}" preload="auto" playsinline muted></${take.kind}>` : ''}
      <div class="view-placeholder">
        <span class="view-symbol">${icon(take?.kind === 'audio' ? 'wave' : 'camera')}</span>
        <span data-placeholder>${take ? (take.kind === 'audio' ? 'Audio recording' : 'Loading recording…') : 'No recording selected'}</span>
      </div>
      <div class="frame-tag"><i class="${dot}"></i>${name}</div>
    </div>
    <figcaption><strong>${take ? e(take.name) : name}</strong>
      <span>${take ? dateLabel(take.date) + (take.age != null ? ` · Age ${take.age}` : '') : 'Choose a recording above'}</span></figcaption>
  </figure>`;
}

export async function showCompare(app, options, scope) {
  const { main, state } = app;
  const ordered = chronological(state.recordings);
  const selected = options.ids || app.lastPair || [];
  let ids = [selected[0] || '', selected[1] || ''];
  let takes = ids.map(id => ordered.find(item => item.id === id));
  if (takes.every(Boolean) && takes[0].id !== takes[1].id) {
    takes = chronological(takes);
    ids = takes.map(take => take.id);
  }
  app.lastPair = ids;
  const blobs = await Promise.all(takes.map(take => take ? app.blob(take.id) : null));
  if (!scope.live) return;
  const usable = takes.every(Boolean) && ids[0] !== ids[1] && blobs.every(Boolean);
  const needsMedia = takes.some((take, i) => take && !blobs[i]);
  const duration = takes.every(Boolean) && ids[0] !== ids[1] ? elapsedDates(takes[0].date, takes[1].date) : '';
  const videoPair = takes.every(take => take?.kind === 'video');
  const anyVideo = takes.some(take => take?.kind === 'video');
  const audioOnly = usable && !anyVideo;
  main.innerHTML = `<section class="page-head compare-head">
    <div><div class="eyebrow">${icon('compare')} COMPARISON STUDIO</div>
    <h1>Meet your past self.</h1><p>See and hear how you’ve changed, one recording at a time.</p></div>
    ${duration ? `<div class="time-apart">${icon('clock')}<span>${e(duration)}</span></div>` : ''}
  </section>
  ${!ordered.length ? `<div class="welcome">
    <span class="welcome-symbol">${icon('library')}</span><div><strong>Start with two recordings</strong>
    <p>Import recordings you already have or capture two short attempts.</p></div>
    ${button('Import recordings', 'id="welcome-import"', 'upload', 'subtle')}
  </div>` : ''}
  <section class="studio" aria-label="Comparison player">
    <div class="source-bar">${selector(ordered, ids[0], 'Past self', 0)}
      <span class="source-arrow" aria-hidden="true">${icon('arrow')}</span>
      ${selector(ordered, ids[1], 'Present self', 1)}
    </div>
    <div class="mode-bar">
      <div class="segments" aria-label="Comparison view">
        ${modes.map(([mode, label, glyph]) => button(label, `data-mode="${mode}" aria-pressed="${mode === 'side'}" ${!usable || ((mode === 'overlay' || mode === 'split') && !videoPair) ? 'disabled' : ''}`, glyph, 'segment')).join('')}
      </div>
      <div class="mode-tools">
        ${iconButton('photo', 'Export comparison image', `id="snapshot" ${usable && videoPair ? '' : 'disabled'}`)}
        ${iconButton('full', 'Fullscreen', 'id="fullscreen"')}
      </div>
    </div>
    <div class="stage" data-mode="side" data-active="0">
      ${frame(takes[0], 0, state.preferences.discreet)}${frame(takes[1], 1, state.preferences.discreet)}
      <div class="split-line" aria-hidden="true"></div>
    </div>
    <div id="mode-extra" class="mode-extra" hidden></div>
    ${needsMedia ? '<p class="inline-note">A selected recording needs its original file. Open its collection to relink it.</p>' : ''}
    <div class="transport">
      <div class="seek-row"><output id="position">0:00</output><input id="seek" type="range" min="0" max="1" value="0" step="0.001" aria-label="Shared timeline" disabled><output id="duration">0:00</output></div>
      <div class="transport-actions">
        <div class="transport-group">
          ${iconButton('play', 'Play', 'id="play" disabled')}
          ${iconButton('replay', 'Replay', 'id="replay" disabled')}
          <label class="sr-only" for="speed">Playback speed</label>
          <select id="speed" aria-label="Playback speed" ${usable ? '' : 'disabled'}>${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map(n => `<option value="${n}" ${n === 1 ? 'selected' : ''}>${n}×</option>`).join('')}</select>
        </div>
        <div class="transport-group sound-controls">
          <span class="voice-icon" aria-hidden="true">${icon('sound')}</span>
          <div class="segments" aria-label="Audio source">${voices.map(([key, label]) =>
            button(label, `data-voice="${key}" aria-pressed="${key === 'present'}" ${usable ? '' : 'disabled'}`, '', 'segment voice')).join('')}</div>
          ${iconButton('settings', 'Playback options', `id="play-options" aria-expanded="false" ${usable ? '' : 'disabled'}`)}
        </div>
        ${button('Align moments', `id="align" aria-expanded="false" ${usable ? '' : 'disabled'}`, 'align', 'subtle')}
      </div>
      <div id="player-options" class="player-options" hidden>
        <div class="transport-group">${iconButton('left', 'Step backward approximately one frame', 'id="step-back"')}
          ${iconButton('right', 'Step forward approximately one frame', 'id="step-next"')}</div>
        <label>Past volume <input type="range" data-volume="0" min="0" max="1" step="0.01" value="${state.preferences.volumes[0]}"></label>
        <label>Present volume <input type="range" data-volume="1" min="0" max="1" step="0.01" value="${state.preferences.volumes[1]}"></label>
        <button id="set-in" class="button subtle">Set range start</button><button id="set-out" class="button subtle">Set range end</button>
        <button id="clear-range" class="button ghost">Clear range</button><label class="check"><input id="loop" type="checkbox"> Loop</label>
        <output id="range-display"></output>
        ${usable && videoPair && clipSupported() ? '<button id="export-clip" class="button subtle">Export comparison clip</button><output id="clip-status"></output>' : ''}
      </div>
    </div>
    <div id="alignment" class="alignment" hidden></div>
  </section>
  <div class="studio-footer">
    <span>${icon('lock')} Media stays in this browser.</span>
    ${usable ? button('Recreate the past recording', 'id="recreate-past"', 'camera', 'ghost') : ''}
    ${audioOnly ? '<span>Audio comparison</span>' : ''}
  </div>`;

  $('#welcome-import', main)?.addEventListener('click', () => app.show('capture', { import: true }));
  $('#recreate-past', main)?.addEventListener('click', () => app.show('capture', { groupId: takes[0].collectionId, referenceId: takes[0].id }));
  all('[data-take]', main).forEach(select => select.addEventListener('change', () => {
    const index = Number(select.dataset.take);
    const next = [...ids];
    next[index] = select.value;
    if (next[index] && next[index] === next[1 - index]) next[1 - index] = '';
    app.show('compare', { ids: next });
  }));
  const studio = $('.studio', main);
  $('#fullscreen', main).addEventListener('click', async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (studio.requestFullscreen) await studio.requestFullscreen();
      else app.notice('This browser does not provide comparison fullscreen.');
    } catch { app.notice('Fullscreen is unavailable in this window.'); }
  });

  const elements = [0, 1].map(i => $(`[data-media="${i}"]`, main));
  const pending = elements.map(async (element, i) => {
    if (!element) return false;
    const monitor = element.parentElement;
    if (!blobs[i]) {
      $('[data-placeholder]', monitor).textContent = 'Original file needed';
      return false;
    }
    const loaded = waitForMedia(element);
    const loadedFrame = () => {
      if (takes[i].kind === 'video') monitor.classList.add('has-video');
    };
    element.addEventListener('loadeddata', loadedFrame);
    element.addEventListener('seeked', loadedFrame);
    element.src = scope.urls.create(blobs[i]);
    scope.cleanup(() => { element.pause(); element.removeAttribute('src'); element.load(); });
    try {
      await loaded;
      return true;
    } catch {
      $('[data-placeholder]', monitor).textContent = 'Media could not be played';
      return false;
    }
  });
  const loaded = await Promise.all(pending);
  if (!scope.live || !usable || !loaded.every(Boolean)) return;

  const durations = elements.map((el, i) =>
    Number.isFinite(el.duration) && el.duration > 0 ? el.duration : takes[i].duration);
  if (durations.some(value => value <= 0)) {
    app.notice('One recording has no seekable duration. Try exporting it as MP4 or WAV.');
    return;
  }
  setupPlayer(app, scope, { elements, durations, ids, takes, blobs, studio });
}

function setupPlayer(app, scope, { elements, durations, ids, takes, blobs, studio }) {
  const { main, state } = app;
  const seek = $('#seek', main);
  const play = $('#play', main);
  const stage = $('.stage', main);
  const modeExtra = $('#mode-extra', main);
  const rangeDisplay = $('#range-display', main);
  const id = ids.join(':');
  let view = 'side';
  let visible = 0;
  let lastPlaying;
  let rangeStart = null;
  let rangeEnd = null;
  const player = new Playback(elements, durations, update, text => app.notice(text));
  scope.cleanup(() => player.dispose());
  player.volumes = [...state.preferences.volumes];
  player.routeAudio();
  const saved = state.alignments.find(item => item.id === id);
  let starts = saved?.starts || [0, 0];
  let ends = saved?.ends || null;
  player.align(starts, ends);
  for (const buttonId of ['play', 'replay', 'seek']) $(`#${buttonId}`, main).disabled = false;

  function update() {
    if (!scope.live) return;
    const [min, max] = player.limits;
    $('#position', main).textContent = clock(clamp(player.time, min, max) - min);
    $('#duration', main).textContent = clock(max - min);
    seek.value = max === min ? 0 : (clamp(player.time, min, max) - min) / (max - min);
    seek.style.setProperty('--fill', `${Number(seek.value) * 100}%`);
    if (player.playing !== lastPlaying) {
      lastPlaying = player.playing;
      const label = player.playing ? 'Pause' : 'Play';
      play.innerHTML = icon(player.playing ? 'pause' : 'play');
      play.title = label;
      play.setAttribute('aria-label', label);
    }
    stage.dataset.active = view === 'sequence' ? player.active : visible;
  }

  function replay() {
    player.pause();
    player.active = 0;
    player.seek(player.limits[0]);
    player.play();
  }

  play.addEventListener('click', () => player.playing ? player.pause() : player.play());
  $('#replay', main).addEventListener('click', replay);
  seek.addEventListener('input', () => {
    const [min, max] = player.limits;
    player.seek(min + Number(seek.value) * (max - min));
  });
  $('#speed', main).addEventListener('change', event => player.setSpeed(Number(event.target.value)));
  for (const control of all('[data-voice]', main)) {
    control.addEventListener('click', () => {
      if (view === 'sequence' && !['mute', 'alternate'].includes(control.dataset.voice)) selectMode('side');
      player.voice = control.dataset.voice;
      if (view === 'switch' && ['past', 'present'].includes(player.voice)) {
        visible = player.voice === 'present' ? 1 : 0;
        stage.dataset.active = visible;
        all('[data-visible]', modeExtra).forEach(tab => tab.setAttribute('aria-pressed', tab.dataset.visible === String(visible)));
      }
      player.routeAudio();
      all('[data-voice]', main).forEach(tab => tab.setAttribute('aria-pressed', String(tab === control)));
    });
  }

  function selectMode(mode) {
    view = mode;
    stage.dataset.mode = mode;
    player.setMode(mode === 'sequence' ? 'sequence' : 'matched');
    all('[data-mode]', $('.mode-bar', main)).forEach(tab => tab.setAttribute('aria-pressed', String(tab.dataset.mode === mode)));
    modeExtra.hidden = mode === 'side';
    if (mode === 'overlay' || mode === 'split') {
      const label = mode === 'overlay' ? 'Present opacity' : 'Split position';
      modeExtra.innerHTML = `<label>${label} <input id="blend" type="range" min="0" max="100" value="50"></label>`;
      $('#blend', modeExtra).addEventListener('input', event => {
        const value = Number(event.target.value);
        stage.style.setProperty(mode === 'overlay' ? '--opacity' : '--split', `${value}%`);
      });
      stage.style.setProperty('--opacity', '50%');
      stage.style.setProperty('--split', '50%');
      if (mode === 'split') {
        const splitter = document.createElement('input');
        splitter.type = 'range';
        splitter.className = 'split-drag';
        splitter.setAttribute('aria-label', 'Drag the divider');
        splitter.min = 0;
        splitter.max = 100;
        splitter.value = 50;
        stage.append(splitter);
        splitter.addEventListener('input', () => {
          $('#blend', modeExtra).value = splitter.value;
          stage.style.setProperty('--split', `${splitter.value}%`);
        });
        $('#blend', modeExtra).addEventListener('input', event => { splitter.value = event.target.value; });
      }
    } else if (mode === 'switch') {
      visible = player.voice === 'present' ? 1 : 0;
      modeExtra.innerHTML = `<div class="segments switch-controls">
        ${button('Show past', 'data-visible="0"', '', 'segment')}${button('Show present', 'data-visible="1"', '', 'segment')}</div>`;
      all('[data-visible]', modeExtra).forEach(tab => {
        tab.setAttribute('aria-pressed', tab.dataset.visible === String(visible));
        tab.addEventListener('click', () => {
          visible = Number(tab.dataset.visible);
          if (player.voice !== 'mute') {
            player.voice = visible ? 'present' : 'past';
            all('[data-voice]', main).forEach(choice => choice.setAttribute('aria-pressed', choice.dataset.voice === player.voice));
          }
          player.routeAudio();
          all('[data-visible]', modeExtra).forEach(choice => choice.setAttribute('aria-pressed', String(choice === tab)));
          update();
        });
      });
    } else if (mode === 'sequence') {
      modeExtra.innerHTML = '<span>Past plays first, then present at the same aligned moments. Use playback options to select an excerpt.</span>';
    }
    if (mode !== 'split') $('.split-drag', stage)?.remove();
    update();
  }

  all('[data-mode]', $('.mode-bar', main)).forEach(tab => tab.addEventListener('click', () => {
    if (tab.dataset.mode !== view) selectMode(tab.dataset.mode);
  }));
  const options = $('#player-options', main);
  const exportClip = $('#export-clip', options);
  let clipController;
  scope.cleanup(() => clipController?.abort());
  exportClip?.addEventListener('click', async () => {
    if (clipController) {
      clipController.abort();
      return;
    }
    const [min, max] = player.limits;
    const start = player.range ? min : clamp(player.time, min, max);
    const end = Math.min(max, start + 30);
    if (end - start < 0.35) {
      app.notice('Move the timeline earlier to export a clip.');
      return;
    }
    player.pause();
    clipController = new AbortController();
    const { signal } = clipController;
    const status = $('#clip-status', options);
    exportClip.textContent = 'Cancel clip export';
    status.textContent = `Rendering ${clock(end - start, 1)} locally…`;
    try {
      const result = await renderClip({ blobs, dates: takes.map(take => dateLabel(take.date)),
        map: player.map, start, end, voice: player.voice, volumes: player.volumes, signal });
      if (scope.live && !signal.aborted) downloadFile(result.blob, `alternate-self-comparison.${result.extension}`);
    } catch (error) {
      if (scope.live && !signal.aborted) app.notice(error.message || 'Could not render the comparison clip.');
    } finally {
      clipController = undefined;
      exportClip.textContent = 'Export comparison clip';
      status.textContent = '';
    }
  });
  $('#play-options', main).addEventListener('click', event => {
    options.hidden = !options.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!options.hidden));
  });
  all('[data-volume]', options).forEach(input => input.addEventListener('input', () => {
    player.volumes[Number(input.dataset.volume)] = Number(input.value);
    player.routeAudio();
    app.savePreferences({ volumes: [...player.volumes] });
  }));
  $('#step-back', options).addEventListener('click', () => player.step(-1));
  $('#step-next', options).addEventListener('click', () => player.step(1));
  $('#loop', options).addEventListener('change', event => { player.loop = event.target.checked; });
  $('#set-in', options).addEventListener('click', () => {
    rangeStart = player.time;
    setRange();
  });
  $('#set-out', options).addEventListener('click', () => {
    rangeEnd = player.time;
    setRange();
  });
  $('#clear-range', options).addEventListener('click', clearRange);

  function clearRange() {
    rangeStart = rangeEnd = null;
    player.setRange(null);
    rangeDisplay.textContent = '';
  }
  function setRange() {
    if (rangeStart === null || rangeEnd === null) {
      rangeDisplay.textContent = rangeStart === null ? 'Set a range start' : 'Set a range end';
      return;
    }
    if (rangeEnd - rangeStart < 0.03) {
      player.setRange(null);
      rangeDisplay.textContent = 'The range end must follow the start.';
      return;
    }
    player.setRange([rangeStart, rangeEnd]);
    rangeDisplay.textContent = `${clock(rangeStart - player.map.min, 1)}–${clock(rangeEnd - player.map.min, 1)}`;
  }

  studio.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.target.closest('input,select,button,summary') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Space') {
      event.preventDefault();
      play.click();
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      if (event.shiftKey) player.step(direction);
      else player.seek(player.time + direction * 2);
    }
  });
  studio.tabIndex = 0;

  $('#snapshot', main).addEventListener('click', async event => {
    const control = event.currentTarget;
    control.disabled = true;
    player.pause();
    try {
      await Promise.all(elements.map(async element => {
        if (element.seeking) await waitForMedia(element, 'seeked', 4000);
        if (element.readyState < 2) await waitForMedia(element, 'canplay', 4000);
      }));
    } catch {
      if (scope.live) app.notice('Both frames need to be ready before exporting.');
      return;
    } finally { control.disabled = false; }
    if (!scope.live) return;
    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 540;
    const context = canvas.getContext('2d');
    context.fillStyle = '#111414';
    context.fillRect(0, 0, 1600, 540);
    elements.forEach((element, i) => {
      drawContained(context, element, i * 800, 0, 800, 475);
      context.fillStyle = '#a7ecbe';
      context.font = '24px system-ui';
      context.fillText(`${i ? 'Present' : 'Past'} · ${dateLabel(takes[i].date)}`, i * 800 + 24, 515);
    });
    canvas.toBlob(blob => { if (blob) downloadFile(blob, 'alternate-self-comparison.png'); });
  });

  setupAlignment({ app, scope, player, elements, durations, blobs, id, ids, starts, ends, clearRange });
}

function setupAlignment({ app, scope, player, elements, durations, blobs, id, ids, starts, ends, clearRange }) {
  const { main } = app;
  const panel = $('#alignment', main);
  const toggle = $('#align', main);
  let decoded;
  let panelListeners;
  scope.cleanup(() => panelListeners?.abort());
  let independent = false;
  let endAnchors = ends ? [...ends] : [null, null];

  toggle.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) render();
    else if (independent) {
      independent = false;
      player.pause();
      player.seek(player.time);
    }
  });

  function render() {
    panelListeners?.abort();
    panelListeners = new AbortController();
    player.pause();
    independent = false;
    panel.innerHTML = `<div class="align-heading"><div><h2>Align matching moments</h2>
      <p>Find the same word or movement in each recording, then lock them together.</p></div>
      ${button('Suggest from audio', 'id="suggest"', 'wave', 'subtle')}</div>
    <div class="align-grid">${['Past self', 'Present self'].map((name, i) => `<div class="align-take" data-align-index="${i}">
      <strong>${name}</strong><output data-take-clock>${clock(elements[i].currentTime, 2)}</output>
      <input type="range" class="independent-seek" aria-label="${name} position" min="0" max="${durations[i]}" step="0.01" value="${elements[i].currentTime}">
      <canvas class="waveform" width="360" height="42" hidden aria-hidden="true"></canvas>
      <div class="align-buttons"><button class="button ghost" data-nudge="-0.05" aria-label="${name} back 0.05 seconds">−0.05</button>
        <button class="button ghost" data-audition>Preview</button>
        <button class="button ghost" data-nudge="0.05" aria-label="${name} forward 0.05 seconds">+0.05</button>
        <button class="button subtle" data-mark>Mark moment</button><output data-marked>${clock(starts[i], 2)}</output></div>
    </div>`).join('')}</div>
    <div class="align-actions">${button('Lock alignment', 'id="lock-align"', 'lock', 'primary')}
      ${button('Reset', 'id="reset-align"', '', 'ghost')}
      <details><summary>Match end moments</summary><p>Mark a second moment in each take to compare their pacing. Present playback speed will be adjusted.</p>
      <div class="align-buttons"><button class="button subtle" data-end="0">Mark past end</button><output data-end-value="0"></output>
      <button class="button subtle" data-end="1">Mark present end</button><output data-end-value="1"></output>
      <button class="button ghost" id="clear-ends">Use equal speed</button></div></details>
      <output id="lock-status"></output>
    </div>`;
    all('[data-align-index]', panel).forEach(group => {
      const i = Number(group.dataset.alignIndex);
      const el = elements[i];
      const slider = $('input', group);
      const time = $('[data-take-clock]', group);
      const marked = $('[data-marked]', group);
      const audition = $('[data-audition]', group);
      const move = value => {
        player.pause();
        independent = true;
        el.currentTime = clamp(value, 0, durations[i]);
        time.textContent = clock(el.currentTime, 2);
        slider.value = el.currentTime;
      };
      slider.addEventListener('input', () => move(Number(slider.value)));
      const wave = $('canvas', group);
      wave.addEventListener('click', event => {
        const bounds = wave.getBoundingClientRect();
        move((event.clientX - bounds.left) / bounds.width * durations[i]);
      });
      all('[data-nudge]', group).forEach(control => control.addEventListener('click', () => move(el.currentTime + Number(control.dataset.nudge))));
      $('[data-mark]', group).addEventListener('click', () => {
        player.pause();
        starts[i] = el.currentTime;
        marked.textContent = clock(starts[i], 2);
      });
      audition.addEventListener('click', async () => {
        const wasPlaying = !el.paused && independent && !player.playing;
        player.pause();
        if (wasPlaying) return;
        independent = true;
        elements.forEach(other => { other.muted = other !== el; });
        el.playbackRate = 1;
        try { await el.play(); } catch { app.notice('Preview could not play.'); }
      });
      el.addEventListener('timeupdate', () => {
        if (!group.isConnected) return;
        time.textContent = clock(el.currentTime, 2);
        slider.value = el.currentTime;
      }, { signal: panelListeners.signal });
    });
    $('#lock-align', panel).addEventListener('click', lock);
    $('#reset-align', panel).addEventListener('click', () => {
      starts = [0, 0];
      endAnchors = [null, null];
      lock();
      render();
    });
    all('[data-end]', panel).forEach(control => control.addEventListener('click', () => {
      const i = Number(control.dataset.end);
      endAnchors[i] = elements[i].currentTime;
      showEnds();
    }));
    $('#clear-ends', panel).addEventListener('click', () => {
      endAnchors = [null, null];
      showEnds();
    });
    showEnds();
    $('#suggest', panel).addEventListener('click', async event => {
      const control = event.currentTarget;
      control.disabled = true;
      control.textContent = 'Reading audio…';
      decoded ||= Promise.all(blobs.map(blob => waveform(blob)));
      const result = await decoded;
      if (!scope.live || !control.isConnected) return;
      control.disabled = false;
      control.innerHTML = icon('wave') + 'Suggest from audio';
      const marks = result.map(value => value && firstSound(value.peaks, value.duration));
      all('[data-align-index]', panel).forEach((group, i) => {
        const value = result[i];
        if (marks[i] != null) {
          player.pause();
          independent = true;
          starts[i] = clamp(marks[i], 0, durations[i]);
          elements[i].currentTime = starts[i];
          $('[data-marked]', group).textContent = clock(starts[i], 2);
        }
        if (value) paintWaveform($('canvas', group), value.peaks);
      });
      $('#lock-status', panel).textContent = marks.every(mark => mark != null)
        ? 'First audible moments suggested. Adjust them before locking.'
        : 'No reliable audio onset in one or both recordings. Mark the moments manually.';
    });
  }

  function showEnds() {
    endAnchors.forEach((value, i) => {
      $(`[data-end-value="${i}"]`, panel).textContent = value === null ? '—' : clock(value, 2);
    });
  }

  async function lock() {
    if (endAnchors.some(value => value !== null)) {
      const spans = endAnchors.map((value, i) => value === null ? 0 : value - starts[i]);
      const ratio = spans[1] / spans[0];
      if (spans.some(span => span <= 0.04) || ratio < 0.25 || ratio > 4) {
        $('#lock-status', panel).textContent = 'Mark an end after each start. The pacing ratio must be between ¼× and 4×.';
        return;
      }
    }
    ends = endAnchors.every(value => value !== null) ? [...endAnchors] : null;
    const map = alignment(durations, starts, ends);
    if (map.max - map.min < 0.03) {
      $('#lock-status', panel).textContent = 'Move the matching moments to leave overlapping playback time.';
      return;
    }
    independent = false;
    player.align(starts, ends);
    clearRange();
    const message = ends ? 'Alignment locked · pacing adjusted' : 'Alignment locked · equal speed';
    $('#lock-status', panel).textContent = message;
    try {
      await app.saveAlignment({ id, ids, starts: [...starts], ends });
      if (scope.live) app.notice(message);
    } catch {
      if (scope.live) app.notice('Alignment is active but could not be saved.');
    }
  }
}

function paintWaveform(canvas, peaks) {
  canvas.hidden = false;
  const ctx = canvas.getContext('2d');
  const width = canvas.width / peaks.length;
  const highest = Math.max(0.01, ...peaks);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#83bda2';
  peaks.forEach((peak, i) => {
    const h = Math.max(1, peak / highest * canvas.height);
    ctx.fillRect(i * width, (canvas.height - h) / 2, Math.max(0.7, width * 0.65), h);
  });
}
