export class ObjectURLs {
  #values = new Set();
  create(blob) {
    const url = URL.createObjectURL(blob);
    this.#values.add(url);
    return url;
  }
  release(url) {
    if (this.#values.delete(url)) URL.revokeObjectURL(url);
  }
  clear() {
    for (const url of this.#values) URL.revokeObjectURL(url);
    this.#values.clear();
  }
}

const types = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mkv: 'video/x-matroska', ogv: 'video/ogg', oga: 'audio/ogg', ogg: 'audio/ogg',
  opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg',
  wav: 'audio/wav', flac: 'audio/flac',
};

export const fileType = file => /^(audio|video)\//i.test(file.type)
  ? file.type : types[file.name?.split('.').pop().toLowerCase()] || '';

export function extension(mime, kind) {
  const subtype = mime.split(';')[0].toLowerCase().split('/')[1];
  return ({ mp4: kind === 'audio' ? 'm4a' : 'mp4', webm: 'webm', ogg: kind === 'audio' ? 'ogg' : 'ogv',
    'x-matroska': 'mkv', mpeg: kind === 'audio' ? 'mp3' : 'mpeg', quicktime: 'mov',
    aac: 'aac', wav: 'wav', 'x-wav': 'wav', flac: 'flac' })[subtype] || 'bin';
}

export function recorderOptions(kind, Recorder = globalThis.MediaRecorder) {
  const types = kind === 'video'
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/mp4', 'video/webm']
    : ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'];
  const mimeType = types.find(type => Recorder?.isTypeSupported?.(type));
  return {
    ...(mimeType ? { mimeType } : {}),
    audioBitsPerSecond: 96_000,
    ...(kind === 'video' ? { videoBitsPerSecond: 2_000_000 } : {}),
  };
}

export function stopTracks(stream) {
  stream?.getTracks().forEach(track => track.stop());
}

export function captureSession(stream, kind, Recorder = globalThis.MediaRecorder) {
  const recorder = new Recorder(stream, recorderOptions(kind, Recorder));
  const chunks = [];
  let cancelled = false;
  let interruption = null;
  let started;
  const result = new Promise((resolve, reject) => {
    recorder.addEventListener('start', () => { started ||= performance.now(); });
    recorder.addEventListener('dataavailable', event => {
      if (!cancelled && event.data.size) chunks.push(event.data);
    });
    recorder.addEventListener('error', event => {
      interruption = event.error || new Error('The recorder was interrupted.');
    });
    recorder.addEventListener('stop', () => {
      if (cancelled) return resolve(null);
      if (!chunks.length) return reject(interruption || new Error('No media was recorded. Try another recording.'));
      const mime = chunks[0].type || recorder.mimeType || 'application/octet-stream';
      resolve({
        blob: new Blob(chunks, { type: mime }), mime, kind,
        duration: Math.max(0, (performance.now() - started) / 1000), interruption,
      });
    }, { once: true });
  });
  started = performance.now();
  recorder.start(1000);
  return {
    result,
    stop() { if (recorder.state !== 'inactive') recorder.stop(); },
    cancel() {
      cancelled = true;
      chunks.length = 0;
      if (recorder.state !== 'inactive') recorder.stop();
      stopTracks(stream);
    },
  };
}

export function waitForMedia(element, event = 'loadedmetadata', timeout = 10_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('The browser took too long to read this media.')), timeout);
    const loaded = () => finish();
    const failed = () => finish(new Error('This media could not be played. Try a browser-compatible MP4, WebM, MP3, M4A, WAV or Ogg file.'));
    function finish(error) {
      clearTimeout(timer);
      element.removeEventListener(event, loaded);
      element.removeEventListener('error', failed);
      if (error) reject(error);
      else resolve();
    }
    element.addEventListener(event, loaded, { once: true });
    element.addEventListener('error', failed, { once: true });
  });
}

export async function probeMedia(blob, mime, durationHint = 0) {
  const url = URL.createObjectURL(blob);
  const el = document.createElement('video');
  el.preload = 'metadata';
  el.muted = true;
  try {
    const ready = waitForMedia(el);
    el.src = url;
    await ready;
    let duration = el.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      const seek = waitForMedia(el, 'seeked', 3500);
      el.currentTime = 1e10;
      try { await seek; } catch { /* Some WebM recorders cannot expose a seekable duration. */ }
      duration = Number.isFinite(el.duration) ? el.duration : el.currentTime;
      if (duration > 1e8) duration = durationHint;
    }
    if (!Number.isFinite(duration) || duration <= 0) duration = durationHint;
    return { kind: el.videoWidth ? 'video' : 'audio', duration, mime };
  } finally {
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}

export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function waveform(blob, bins = 360) {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio || blob.size > 80 * 1024 * 1024) return null;
  let context;
  try {
    context = new Audio({ sampleRate: 8000 });
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const step = Math.max(1, Math.ceil(audio.length / bins));
    const peaks = new Array(bins).fill(0);
    for (let channel = 0; channel < audio.numberOfChannels; channel++) {
      const data = audio.getChannelData(channel);
      for (let i = 0; i < data.length; i++) {
        const bin = Math.floor(i / step);
        peaks[bin] = Math.max(peaks[bin], Math.abs(data[i]));
      }
    }
    return { peaks, duration: step * bins / audio.sampleRate };
  } catch { return null; }
  finally { await context?.close().catch(() => {}); }
}

export function drawContained(context, media, x, y, width, height) {
  if (!media.videoWidth || !media.videoHeight) return;
  const factor = Math.min(width / media.videoWidth, height / media.videoHeight);
  const w = media.videoWidth * factor;
  const h = media.videoHeight * factor;
  context.drawImage(media, x + (width - w) / 2, y + (height - h) / 2, w, h);
}
