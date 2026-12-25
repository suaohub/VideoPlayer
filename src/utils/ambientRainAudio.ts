/**
 * 纯 Web Audio API 实时合成的「青雨听檐」轻柔雨声白噪音（0 外部音频文件）。
 * 使用 2 秒循环粉红噪声缓冲区 + 双级低通/带通滤波模拟窗外细雨滴落，
 * 并通过平滑增益斜坡淡入淡出，避免开关爆音。
 */
class AmbientRainAudioEngine {
  private ctx: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private lowpass: BiquadFilterNode | null = null;
  private masterGain: GainNode | null = null;
  private running = false;
  private intensity: 'gentle' | 'heavy' = 'gentle';
  private stopTimer: number | null = null;

  private createPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const durationSec = 3;
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * durationSec;
    const buffer = ctx.createBuffer(2, length, sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
        b6 = white * 0.115926;
        // 偶发轻柔雨滴微颤，让雨声更有层次而不单调
        const drop = Math.random() < 0.00055 ? (Math.random() - 0.5) * 0.16 : 0;
        data[i] = Math.max(-1, Math.min(1, pink + drop));
      }
    }
    return buffer;
  }

  private targetGain(): number {
    return this.intensity === 'heavy' ? 0.2 : 0.12;
  }

  start(intensity: 'gentle' | 'heavy' = 'gentle'): boolean {
    this.intensity = intensity;
    if (this.stopTimer != null) {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx || this.ctx.state === 'closed') {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.running && this.masterGain) {
        this.setIntensity(intensity);
        return true;
      }

      const source = this.ctx.createBufferSource();
      source.buffer = this.createPinkNoiseBuffer(this.ctx);
      source.loop = true;

      // 屋檐隔窗质感：低通滤除刺耳高频，轻带通突出绵密雨丝
      const lowpass = this.ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = intensity === 'heavy' ? 1750 : 1220;
      lowpass.Q.value = 0.65;

      const highpass = this.ctx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 180;

      const gain = this.ctx.createGain();
      const now = this.ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(this.targetGain(), now + 0.8);

      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(gain);
      gain.connect(this.ctx.destination);
      source.start();

      this.source = source;
      this.lowpass = lowpass;
      this.masterGain = gain;
      this.running = true;
      return true;
    } catch {
      this.dispose();
      return false;
    }
  }

  setIntensity(intensity: 'gentle' | 'heavy'): void {
    this.intensity = intensity;
    if (!this.running || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(this.targetGain(), now + 0.5);
    if (this.lowpass) {
      this.lowpass.frequency.cancelScheduledValues(now);
      this.lowpass.frequency.setValueAtTime(this.lowpass.frequency.value, now);
      this.lowpass.frequency.linearRampToValueAtTime(intensity === 'heavy' ? 1750 : 1220, now + 0.5);
    }
  }

  stop(): void {
    if (!this.running || !this.ctx || !this.masterGain) {
      this.dispose();
      return;
    }
    this.running = false;
    try {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
      this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.45);
    } catch {
      // ignore ramp error
    }
    if (this.stopTimer != null) window.clearTimeout(this.stopTimer);
    this.stopTimer = window.setTimeout(() => {
      this.stopTimer = null;
      if (!this.running) this.dispose();
    }, 520);
  }

  dispose(): void {
    this.running = false;
    if (this.stopTimer != null) {
      window.clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    try {
      this.source?.stop();
    } catch {
      // already stopped
    }
    try {
      this.source?.disconnect();
      this.lowpass?.disconnect();
      this.masterGain?.disconnect();
    } catch {
      // ignore disconnect error
    }
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.source = null;
    this.lowpass = null;
    this.masterGain = null;
    this.ctx = null;
  }
}

export const ambientRainAudio = new AmbientRainAudioEngine();
