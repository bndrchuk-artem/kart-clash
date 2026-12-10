const MUTE_STORAGE_KEY = 'kart_clash_muted_v1';

/**
 * Procedural Web Audio API sound synthesizer — requires zero external audio files.
 */
export class SfxSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private lastShotSoundMs = 0;
  private lastExplosionSoundMs = 0;
  private muted = false;

  constructor() {
    try {
      this.muted = window.localStorage.getItem(MUTE_STORAGE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    try {
      window.localStorage.setItem(MUTE_STORAGE_KEY, muted ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.35, this.ctx.currentTime, 0.02);
    }
    if (muted) {
      this.updateEngine(0, false);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Lazily initialize and unlock AudioContext on user gesture. */
  public unlock(): void {
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;

        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.35;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      this.ensureNoiseBuffer();
    } catch {
      // Ignore audio initialization failures on restricted environments.
    }
  }

  private ensureNoiseBuffer(): void {
    if (!this.ctx || this.noiseBuffer) return;
    const sampleRate = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, sampleRate, sampleRate);
    const channel = buf.getChannelData(0);
    for (let i = 0; i < sampleRate; i++) {
      channel[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private ensureEngineNodes(): void {
    if (!this.ctx || !this.masterGain || this.engineOsc) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.value = 58;

    filter.type = 'lowpass';
    filter.frequency.value = 220;

    gain.gain.value = 0;

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start();

    this.engineOsc = osc;
    this.engineGain = gain;
  }

  public updateEngine(speedNorm: number, active: boolean): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.ensureEngineNodes();
    if (!this.engineOsc || !this.engineGain) return;

    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const clamped = Math.max(0, Math.min(1, speedNorm));
    const targetFreq = 58 + clamped * 92;
    const targetGain = 0.02 + clamped * 0.075;
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.04);
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.05);
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    peakGain: number,
    startOffsetSec = 0,
  ): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;

    const now = this.ctx.currentTime + startOffsetSec;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  private playNoise(durationSec: number, filterHz: number, peakGain: number): void {
    if (this.muted) return;
    this.unlock();
    if (!this.ctx || !this.masterGain) return;
    this.ensureNoiseBuffer();
    if (!this.noiseBuffer) return;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterHz;

    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peakGain, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    const maxOffset = Math.max(0, this.noiseBuffer.duration - durationSec - 0.01);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
    src.start(now, offset, durationSec);
  }

  public playRocketLaunch(): void {
    this.playTone(220, 620, 0.24, 'sawtooth', 0.22);
    this.playNoise(0.24, 900, 0.18);
  }

  public playExplosion(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastExplosionSoundMs < 35) return;
    this.lastExplosionSoundMs = nowMs;

    this.playTone(130, 34, 0.42, 'triangle', 0.45);
    this.playNoise(0.45, 580, 0.4);
  }

  public playShot(): void {
    const nowMs = performance.now();
    if (nowMs - this.lastShotSoundMs < 35) return;
    this.lastShotSoundMs = nowMs;

    this.playTone(760, 210, 0.1, 'square', 0.18);
  }

  public playSpikes(): void {
    this.playTone(520, 980, 0.14, 'triangle', 0.22, 0);
    this.playTone(780, 1240, 0.18, 'sawtooth', 0.16, 0.05);
  }

  public playCratePickup(): void {
    this.playTone(523.25, 659.25, 0.08, 'sine', 0.22, 0);
    this.playTone(659.25, 783.99, 0.08, 'sine', 0.22, 0.07);
    this.playTone(783.99, 1046.5, 0.12, 'triangle', 0.24, 0.14);
  }

  public playHit(): void {
    this.playTone(260, 95, 0.11, 'square', 0.2);
  }

  public playCountdown(isFinal = false): void {
    if (isFinal) {
      this.playTone(880, 1174, 0.25, 'triangle', 0.24);
    } else {
      this.playTone(587, 520, 0.11, 'sine', 0.18);
    }
  }

  public playMatchFinish(wonCoins: boolean): void {
    if (wonCoins) {
      this.playTone(523.25, 523.25, 0.12, 'triangle', 0.22, 0);
      this.playTone(659.25, 659.25, 0.12, 'triangle', 0.22, 0.11);
      this.playTone(783.99, 783.99, 0.12, 'triangle', 0.22, 0.22);
      this.playTone(1046.5, 1046.5, 0.34, 'triangle', 0.28, 0.33);
    } else {
      this.playTone(440, 392, 0.16, 'sine', 0.2, 0);
      this.playTone(349, 293, 0.28, 'sine', 0.2, 0.17);
    }
  }

  public playUiClick(): void {
    this.playTone(640, 480, 0.045, 'sine', 0.1);
  }
}
