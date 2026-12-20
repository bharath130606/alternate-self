import { audioSource } from './model.js';
import { captureSession, drawContained, extension, ObjectURLs, stopTracks, waitForMedia } from './media.js';

const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;

export function clipSupported() {
  return Boolean(Audio && globalThis.MediaRecorder && globalThis.HTMLCanvasElement?.prototype.captureStream);
}

export async function renderClip({ blobs, dates, map, start, end, voice, volumes, signal }) {
  if (!clipSupported()) throw new Error('This browser cannot render comparison clips.');
  signal.throwIfAborted();
  const urls = new ObjectURLs();
  const canvas = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 432;
  const context = canvas.getContext('2d', { alpha: false });
  const videos = blobs.map(() => {
    const el = document.createElement('video');
    el.playsInline = true;
    el.preload = 'auto';
    el.muted = true;
    return el;
  });
  let stream, session, audio;
  function dispose() {
    for (const el of videos) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
    urls.clear();
    stopTracks(stream);
    if (audio) audio.close().catch(() => {});
  }

  try {
    if (voice !== 'mute') {
      audio = new Audio();
      await audio.resume();
    }
    signal.throwIfAborted();

    await Promise.all(videos.map(async (el, i) => {
      const ready = waitForMedia(el, 'loadeddata', 8000);
      el.src = urls.create(blobs[i]);
      await ready;
      const target = map.at(start, i);
      if (target !== el.currentTime) {
        const seeked = waitForMedia(el, 'seeked', 6000);
        el.currentTime = target;
        await seeked;
      }
      el.playbackRate = map.rates[i];
    }));
    signal.throwIfAborted();

    const paint = () => {
      context.fillStyle = '#111414';
      context.fillRect(0, 0, canvas.width, canvas.height);
      videos.forEach((el, i) => {
        const x = 640 * i;
        drawContained(context, el, x, 0, 640, 382);
        context.fillStyle = '#abedc2';
        context.font = '19px system-ui';
        context.fillText(`${i ? 'Present' : 'Past'} · ${dates[i]}`, x + 16, 414);
      });
    };
    paint();
    stream = canvas.captureStream(30);
    let updateAudio = () => {};
    if (audio) {
      const output = audio.createMediaStreamDestination();
      const gains = videos.map((el, i) => {
        const input = audio.createMediaElementSource(el);
        const level = audio.createGain();
        input.connect(level).connect(output);
        el.muted = false;
        level.gain.value = 0;
        return level;
      });
      const [track] = output.stream.getAudioTracks();
      if (track) stream.addTrack(track);
      updateAudio = time => {
        const source = audioSource(voice, time - map.min);
        gains.forEach((gain, i) => { gain.gain.value = i === source ? volumes[i] : 0; });
      };
      updateAudio(start);
    }

    session = captureSession(stream, 'video');
    // Attach a rejection handler immediately, even if starting one of the inputs fails.
    const recording = session.result.catch(error => ({ error }));
    await Promise.all(videos.map(el => el.play()));
    await renderFrames({ videos, signal, map, end, updateAudio, paint });
    videos.forEach(el => el.pause());
    session.stop();
    const result = await recording;
    if (result.error) throw result.error;
    if (result.interruption) throw result.interruption;
    return { blob: result.blob, extension: extension(result.mime, 'video') };
  } catch (error) {
    session?.cancel();
    throw error;
  } finally {
    dispose();
  }
}

function renderFrames({ videos, signal, map, end, updateAudio, paint }) {
  const [primary, follower] = videos;
  return new Promise((resolve, reject) => {
    let frame;
    let lastProgress = performance.now();
    let previous = primary.currentTime;

    function finish(error) {
      cancelAnimationFrame(frame);
      clearInterval(watchdog);
      signal.removeEventListener('abort', cancel);
      if (error) reject(error);
      else resolve();
    }

    const cancel = () => finish(signal.reason);
    const watchdog = setInterval(() => {
      if (performance.now() - lastProgress > 6000) finish(new Error('Rendering stalled. Keep the comparison tab visible and try again.'));
    }, 1000);

    function tick() {
      const current = primary.currentTime;
      const time = map.from(current, 0);
      if (current > previous) lastProgress = performance.now();
      previous = current;
      if (time >= end - 0.012 || primary.ended) {
        finish();
        return;
      }
      if (!follower.seeking && Math.abs(follower.currentTime - map.at(time, 1)) > 0.11) {
        follower.currentTime = map.at(time, 1);
      }
      updateAudio(time);
      paint();
      frame = requestAnimationFrame(tick);
    }

    if (signal.aborted) { cancel(); return; }
    signal.addEventListener('abort', cancel, { once: true });
    frame = requestAnimationFrame(tick);
  });
}
