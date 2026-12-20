import { alignment, audioSource, clamp } from './model.js';

export class Playback {
  constructor(media, durations, update, onError) {
    this.media = media;
    this.durations = durations;
    this.update = update;
    this.onError = onError;
    this.map = alignment(durations);
    this.speed = 1;
    this.voice = 'present';
    this.volumes = [1, 1];
    this.audible = [true, true];
    this.mode = 'matched';
    this.active = 0;
    this.playing = false;
    this.loop = false;
    this.range = null;
    this.generation = 0;
    this.listeners = new AbortController();
    for (const element of media) {
      element.addEventListener('timeupdate', () => this.tick(), { signal: this.listeners.signal });
      element.addEventListener('ended', () => this.tick(), { signal: this.listeners.signal });
      element.addEventListener('waiting', () => this.tick(), { signal: this.listeners.signal });
      element.addEventListener('pause', () => {
        if (this.playing && element.paused && !element.ended
            && (this.mode === 'matched' || element === this.media[this.active])) this.pause();
      }, { signal: this.listeners.signal });
      element.addEventListener('error', () => {
        this.pause();
        this.onError('A recording could not be decoded. You can still download the original.');
      }, { signal: this.listeners.signal });
    }
    this.routeAudio();
  }

  get time() { return this.map.from(this.media[this.active].currentTime, this.active); }
  get limits() { return this.range || [this.map.min, this.map.max]; }

  routeAudio() {
    const mode = this.voice === 'mute' ? 'mute'
      : this.mode === 'sequence' ? (this.active === 0 ? 'past' : 'present') : this.voice;
    const source = audioSource(mode, this.time - this.map.min, this.audible);
    this.media.forEach((element, i) => { element.muted = i !== source; });
    this.media.forEach((element, i) => { element.volume = this.volumes[i]; });
  }

  setSpeed(speed) {
    this.speed = speed;
    this.media.forEach((element, i) => {
      element.playbackRate = clamp(speed * this.map.rates[i], 0.0625, 8);
      element.preservesPitch = true;
    });
  }

  align(starts, ends = null) {
    this.pause();
    this.map = alignment(this.durations, starts, ends);
    this.range = null;
    this.setSpeed(this.speed);
    this.seek(0);
  }

  seek(position) {
    const bounded = clamp(position, ...this.limits);
    this.media.forEach((element, index) => { element.currentTime = this.map.at(bounded, index); });
    this.routeAudio();
    this.update();
  }

  setRange(range) {
    this.range = range;
    if (this.time < this.limits[0] || this.time > this.limits[1]) this.seek(this.limits[0]);
    this.update();
  }

  setMode(mode) {
    if (mode === this.mode) return;
    this.pause();
    this.mode = mode;
    this.active = 0;
    this.seek(this.limits[0]);
  }

  async play() {
    if (this.playing || this.limits[1] - this.limits[0] < 0.015) return;
    if (this.time >= this.limits[1] - 0.015 || this.time < this.limits[0] - 0.015) {
      this.active = 0;
      this.seek(this.limits[0]);
    }
    const turn = ++this.generation;
    this.playing = true;
    this.routeAudio();
    const playing = this.mode === 'sequence' ? [this.media[this.active]] : this.media;
    try {
      await Promise.all(playing.map(element => element.play()));
      if (turn === this.generation) this.animate();
    } catch {
      if (turn !== this.generation) return;
      this.pause();
      this.onError('This browser interrupted playback. Try Play again or use In sequence.');
    }
    this.update();
  }

  pause() {
    ++this.generation;
    this.playing = false;
    globalThis.cancelAnimationFrame?.(this.frame);
    this.media.forEach(element => element.pause());
    this.update();
  }

  animate() {
    if (!this.playing || !globalThis.requestAnimationFrame) return;
    const turn = this.generation;
    this.frame = requestAnimationFrame(() => {
      this.tick();
      if (turn === this.generation) this.animate();
    });
  }

  tick() {
    if (this.playing) {
      const primary = this.media[this.active];
      if (this.time >= this.limits[1] - 0.012 || primary.ended) {
        this.pause();
        if (this.mode === 'sequence' && this.active === 0) {
          this.active = 1;
          this.seek(this.limits[0]);
          this.play();
          return;
        }
        if (this.loop) {
          this.active = 0;
          this.seek(this.limits[0]);
          this.play();
        } else this.seek(this.limits[1]);
        return;
      }
      if (this.mode === 'matched' && !primary.seeking) {
        const follower = this.media[1];
        const target = this.map.at(this.time, 1);
        if (!follower.seeking && Math.abs(follower.currentTime - target) > 0.12) follower.currentTime = target;
      }
      this.routeAudio();
    }
    this.update();
  }

  step(direction) {
    this.pause();
    this.seek(this.time + direction / 30);
  }

  dispose() {
    this.listeners.abort();
    this.pause();
  }
}
