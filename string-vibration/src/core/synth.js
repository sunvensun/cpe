/**
 * 弦音合成器 —— Web Audio API
 * ------------------------------------------------------------
 * 用加法合成模拟弦的音色：基频 + 若干衰减的整数倍泛音。
 * 泛音的相对强度决定音色，与物理部分的「多谐波叠加」一一对应。
 */

export class StringSynth {
  constructor() {
    this.ctx = null;
    this.voices = new Map();
    this.master = null;
    this.enabled = false;
    this.volume = 0.25;
  }

  /** 必须在用户手势中首次调用 */
  async ensureContext() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('当前浏览器不支持 Web Audio API');
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    return this.ctx;
  }

  /**
   * 播放/更新一个持续音（用于「持续发声」模式）
   * @param {string} voiceId 声部标识，如 'main'
   * @param {number} freq 基频 Hz
   * @param {Array<{n:number, gain:number}>} partials 分音列表
   */
  async play(voiceId, freq, partials = [{ n: 1, gain: 1 }]) {
    if (!this.enabled) return;
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;

    this.stop(voiceId, 0.02);

    const out = ctx.createGain();
    out.gain.setValueAtTime(0, now);
    out.gain.linearRampToValueAtTime(1, now + 0.012);

    // 轻微低通，避免高频泛音过于刺耳
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.min(12000, Math.max(2000, freq * 12));
    lp.Q.value = 0.4;

    out.connect(lp).connect(this.master);

    const oscs = [];
    for (const p of partials) {
      const f = freq * p.n;
      if (f > 18000) continue;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = p.gain;
      osc.connect(g).connect(out);
      osc.start(now);
      oscs.push(osc);
    }

    this.voices.set(voiceId, { out, oscs, lp, freq });
  }

  /**
   * 改变已有声部的频率与分音。
   * 若分音数量发生变化（切换音色），则重建声部，避免索引错配。
   */
  async update(voiceId, freq, partials) {
    if (!this.enabled) return;
    const v = this.voices.get(voiceId);
    if (!v || v.oscs.length !== partials.length) {
      return this.play(voiceId, freq, partials);
    }
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;
    v.freq = freq;
    const t = 0.05;
    v.oscs.forEach((osc, i) => {
      const p = partials[i];
      if (!p) return;
      osc.frequency.linearRampToValueAtTime(Math.min(freq * p.n, 18000), now + t);
    });
    v.lp.frequency.linearRampToValueAtTime(
      Math.min(12000, Math.max(2000, freq * 12)), now + t
    );
  }

  /** 拨弦：一次短促的衰减音 */
  async pluck(freq, partials = [{ n: 1, gain: 1 }], duration = 1.4) {
    if (!this.enabled) return;
    const ctx = await this.ensureContext();
    const now = ctx.currentTime;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0, now);
    out.gain.linearRampToValueAtTime(1, now + 0.006);
    out.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(14000, Math.max(2500, freq * 16)), now);
    lp.frequency.exponentialRampToValueAtTime(
      Math.min(14000, Math.max(600, freq * 3)), now + duration
    );

    out.connect(lp).connect(this.master);

    const oscs = [];
    for (const p of partials) {
      const f = freq * p.n;
      if (f > 18000) continue;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = f;
      const g = ctx.createGain();
      // 高频分音衰减更快（与真实弦一致）
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(p.gain, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0006, now + duration / (1 + 0.35 * p.n));
      osc.connect(g).connect(out);
      osc.start(now);
      osc.stop(now + duration + 0.1);
      oscs.push(osc);
    }
    setTimeout(() => {
      try { out.disconnect(); lp.disconnect(); } catch (_) {}
    }, (duration + 0.3) * 1000);
  }

  /** 停止指定声部 */
  stop(voiceId, fade = 0.05) {
    const v = this.voices.get(voiceId);
    if (!v || !this.ctx) return;
    const now = this.ctx.currentTime;
    try {
      v.out.gain.cancelScheduledValues(now);
      v.out.gain.setValueAtTime(v.out.gain.value, now);
      v.out.gain.linearRampToValueAtTime(0, now + fade);
      v.oscs.forEach((o) => o.stop(now + fade + 0.02));
    } catch (_) {}
    this.voices.delete(voiceId);
  }

  stopAll() {
    for (const id of Array.from(this.voices.keys())) this.stop(id);
  }

  setVolume(pct) {
    this.volume = Math.max(0, Math.min(1, pct));
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }
}

/**
 * 默认分音结构（拨弦音色）：1/n^1.6 递减，模拟真实弦泛音强度
 */
export function partialsForHarmonics(list) {
  return list.map((n, i) => ({
    n,
    gain: (i === 0 ? 1 : 1 / Math.pow(n, 1.6)),
  }));
}
