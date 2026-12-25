/**
 * Every sound in the game is synthesised at runtime with the Web Audio API.
 * There are no audio files, no network requests and no external dependencies.
 */

export type PhaseTone = 'solidify' | 'dissolve';

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;

  private humGain: GainNode | null = null;
  private humFilter: BiquadFilterNode | null = null;
  private humOsc: OscillatorNode[] = [];
  private humActive = false;

  private _muted = false;
  private lastStep = 0;

  constructor(muted = false) {
    this._muted = muted;
  }

  get muted(): boolean {
    return this._muted;
  }

  /** Must be called from a user gesture before any sound can play. */
  unlock(): void {
    this.ensure();
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
    if (muted) this.stopHum();
  }

  private ensure(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this._muted ? 0 : 0.85;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  private noiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noise) return this.noise;
    const length = Math.floor(ctx.sampleRate * 0.35);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 0x9e3779b9;
    for (let i = 0; i < length; i += 1) {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x85ebca6b) + 0x165667b1) >>> 0;
      data[i] = ((seed & 0xffff) / 0x8000 - 1) * 0.7;
    }
    this.noise = buffer;
    return buffer;
  }

  private tone(
    ctx: AudioContext,
    frequency: number,
    start: number,
    duration: number,
    peak: number,
    type: OscillatorType = 'sine',
  ): void {
    if (!this.master) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(gain).connect(this.master);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  private burst(
    ctx: AudioContext,
    frequency: number,
    q: number,
    start: number,
    duration: number,
    peak: number,
  ): void {
    if (!this.master) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer(ctx);
    src.playbackRate.value = 1;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(start);
    src.stop(start + duration + 0.02);
  }

  /** Resonant harmonic bed whose pitch tracks the W slice. */
  startHum(): void {
    if (this._muted) return;
    const ctx = this.ensure();
    if (!ctx || !this.master || this.humActive) return;

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 820;
    filter.Q.value = 1.1;
    gain.connect(filter).connect(this.master);

    const root = ctx.createOscillator();
    root.type = 'sine';
    root.frequency.value = 104;
    const fifth = ctx.createOscillator();
    fifth.type = 'triangle';
    fifth.frequency.value = 156;
    const fifthGain = ctx.createGain();
    fifthGain.gain.value = 0.32;
    root.connect(gain);
    fifth.connect(fifthGain).connect(gain);

    const shimmer = ctx.createOscillator();
    shimmer.type = 'sine';
    shimmer.frequency.value = 0.16;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 4.5;
    shimmer.connect(shimmerGain).connect(root.frequency);

    const t = ctx.currentTime;
    gain.gain.exponentialRampToValueAtTime(0.055, t + 0.5);
    root.start(t);
    fifth.start(t);
    shimmer.start(t);

    this.humGain = gain;
    this.humFilter = filter;
    this.humOsc = [root, fifth, shimmer];
    this.humActive = true;
  }

  setHumSlice(w: number): void {
    if (!this.ctx || !this.humActive || !this.humOsc.length) return;
    const t = this.ctx.currentTime;
    const root = 86 + w * 196;
    const bend = 1 + Math.sin(w * Math.PI) * 0.02;
    this.humOsc[0].frequency.setTargetAtTime(root * bend, t, 0.09);
    this.humOsc[1].frequency.setTargetAtTime(root * 1.5, t, 0.09);
    this.humFilter?.frequency.setTargetAtTime(560 + w * 1200, t, 0.12);
  }

  stopHum(): void {
    if (!this.ctx || !this.humActive) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.humGain?.gain.setTargetAtTime(0.0001, t, 0.08);
    const oscs = this.humOsc;
    this.humOsc = [];
    this.humGain = null;
    this.humFilter = null;
    this.humActive = false;
    window.setTimeout(() => {
      oscs.forEach((osc) => {
        try {
          osc.stop();
          osc.disconnect();
        } catch {
          /* already stopped */
        }
      });
    }, 320);
  }

  /** Tactile click when a slab snaps into (or out of) the slice. */
  phase(tone: PhaseTone): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    const solidify = tone === 'solidify';
    this.burst(ctx, solidify ? 2600 : 1150, 1.6, t, 0.09, solidify ? 0.13 : 0.075);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = solidify ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(solidify ? 190 : 300, t);
    osc.frequency.exponentialRampToValueAtTime(solidify ? 72 : 150, t + 0.2);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(solidify ? 0.16 : 0.08, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    osc.connect(gain).connect(this.master as GainNode);
    osc.start(t);
    osc.stop(t + 0.24);
  }

  /** Ascending sparkle; each shard sits a step higher. */
  shard(index: number): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    const scale = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66];
    const root = scale[Math.min(index, scale.length - 1)];
    [1, 1.5, 2.25].forEach((mult, i) => {
      this.tone(ctx, root * mult, t + i * 0.055, 0.34 - i * 0.05, 0.075 - i * 0.015, 'sine');
    });
    this.burst(ctx, 5200, 2.2, t, 0.12, 0.05);
  }

  gate(): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    this.tone(ctx, 392, t, 0.22, 0.09, 'triangle');
    this.tone(ctx, 587.33, t + 0.07, 0.26, 0.07, 'sine');
    this.burst(ctx, 1800, 1.2, t, 0.18, 0.06);
  }

  step(): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    if (t - this.lastStep < 0.24) return;
    this.lastStep = t;
    this.burst(ctx, 420, 0.9, t, 0.07, 0.035);
    this.tone(ctx, 96, t, 0.09, 0.035, 'sine');
  }

  bump(): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    this.burst(ctx, 320, 0.7, t, 0.11, 0.06);
    this.tone(ctx, 62, t, 0.16, 0.09, 'sine');
  }

  rescue(): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(120, t + 0.3);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.09, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    osc.connect(gain).connect(this.master as GainNode);
    osc.start(t);
    osc.stop(t + 0.34);
  }

  /** Celebratory chord progression on level clear. */
  victory(): void {
    const ctx = this.ensure();
    if (!ctx || this._muted) return;
    const t = ctx.currentTime;
    const chords = [
      [261.63, 329.63, 392.0],
      [349.23, 440.0, 523.25],
      [392.0, 493.88, 587.33],
      [523.25, 659.25, 783.99],
    ];
    chords.forEach((chord, step) => {
      const at = t + step * 0.16;
      chord.forEach((freq) => {
        this.tone(ctx, freq, at, 0.7 - step * 0.06, 0.055, 'sine');
        this.tone(ctx, freq * 2, at, 0.4, 0.018, 'triangle');
      });
    });
    this.burst(ctx, 4200, 1.4, t + 0.1, 0.9, 0.05);
  }

  dispose(): void {
    this.stopHum();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
      this.master = null;
      this.noise = null;
    }
  }
}

