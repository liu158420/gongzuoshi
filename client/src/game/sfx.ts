// 《神社庭院守点》音效模块 —— 按梓轩 #9 音效块交付的 sfx.js 接口实现。
// 原文件在梓轩自己的 workspace（games/shrine-shooter/sfx.js），台上附件为空，
// 集成时照他留言定的接口名与听感说明落地：零素材纯 WebAudio 合成，
// 主链带压缩器，连射叠音不爆。梓轩把原文件传上台后可整文件替换，接口不变。
//
// 接口：
//   SFX.unlock()                 首次点击/按键时调（自动播放策略）
//   SFX.shoot() / dryFire()      开枪（噪声爆+低频 thump，随机微变）/ 空枪
//   SFX.reload()                 换弹三段咔哒，约 0.9s，与换弹时长对齐
//   SFX.hit() / kill()           命中纸糊闷响+叮 / 击破下坠音+铃
//   SFX.hurt()                   受伤（核心被撞 / 玩家被撞）
//   SFX.wave()                   新一波神社铃两声
//   SFX.win() / lose()           结算
//   SFX.ambientStart()/Stop()    夜风 + 随机风铃
//   SFX.setMuted(bool) / setVolume(0..1)

type AudioContextCtor = typeof AudioContext;

class SfxEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private muted = false;
  private volume = 0.9;
  private ambientNodes: { stop: () => void } | null = null;
  private ambientTimer: ReturnType<typeof setInterval> | null = null;

  unlock(): void {
    try {
      if (!this.ctx) {
        const g = globalThis as unknown as {
          AudioContext?: AudioContextCtor;
          webkitAudioContext?: AudioContextCtor;
        };
        const AC = g.AudioContext ?? g.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -18;
        comp.knee.value = 24;
        comp.ratio.value = 8;
        comp.attack.value = 0.003;
        comp.release.value = 0.18;
        comp.connect(this.ctx.destination);
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume * 0.5;
        this.master.connect(comp);
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === "suspended") void this.ctx.resume();
    } catch {
      /* 音频不可用就静默玩 */
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyGain();
  }

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    this.applyGain();
  }

  private applyGain(): void {
    if (this.master && this.ctx)
      this.master.gain.setTargetAtTime(
        this.muted ? 0 : this.volume * 0.5,
        this.ctx.currentTime,
        0.02,
      );
  }

  private tone(
    freqFrom: number,
    freqTo: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    delay = 0,
  ): void {
    if (!this.ctx || !this.master) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqFrom), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  private noise(
    dur: number,
    vol: number,
    filterFreq: number,
    delay = 0,
    type: BiquadFilterType = "bandpass",
    q = 0.8,
  ): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = 0.9 + Math.random() * 0.2;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  /** 开枪：噪声爆 + 低频 thump，音高随机微变防复读。 */
  shoot(): void {
    const jitter = 0.94 + Math.random() * 0.12;
    this.noise(0.09, 0.5, 2600 * jitter, 0, "highpass");
    this.tone(210 * jitter, 58, 0.13, "sine", 0.55);
    this.noise(0.05, 0.22, 4200 * jitter);
  }

  /** 空枪：干脆的咔哒。 */
  dryFire(): void {
    this.noise(0.035, 0.3, 3400, 0, "bandpass", 6);
    this.tone(1500, 900, 0.04, "square", 0.06);
  }

  /** 换弹三段咔哒，约 0.9 秒，与统一换弹时长对齐。 */
  reload(): void {
    // 退匣
    this.noise(0.05, 0.32, 2100, 0.02, "bandpass", 4);
    this.tone(720, 420, 0.06, "triangle", 0.12, 0.02);
    // 插匣
    this.noise(0.06, 0.36, 1600, 0.42, "bandpass", 4);
    this.tone(520, 300, 0.07, "triangle", 0.14, 0.42);
    // 拉栓上膛
    this.noise(0.045, 0.3, 2800, 0.74, "bandpass", 5);
    this.noise(0.06, 0.4, 1900, 0.84, "bandpass", 4);
    this.tone(880, 560, 0.06, "triangle", 0.12, 0.84);
  }

  /** 命中：纸糊闷响 + 一声叮。 */
  hit(): void {
    this.noise(0.07, 0.26, 950, 0, "lowpass");
    this.tone(1760, 1560, 0.06, "triangle", 0.1);
  }

  /** 击破：下坠音 + 风铃。 */
  kill(): void {
    this.tone(340, 52, 0.24, "sine", 0.5);
    this.noise(0.18, 0.22, 850, 0, "lowpass");
    const notes = [523.25, 587.33, 659.25, 783.99, 880, 1046.5];
    const note = notes[Math.floor(Math.random() * notes.length)] ?? 659.25;
    this.tone(note, note, 0.4, "sine", 0.16, 0.03);
    this.tone(note * 2, note * 2, 0.24, "sine", 0.06, 0.03);
    this.tone(note * 1.5, note * 1.5, 0.3, "sine", 0.07, 0.1);
  }

  /** 受伤：低沉撞击。 */
  hurt(): void {
    this.tone(120, 46, 0.3, "sine", 0.55);
    this.noise(0.2, 0.18, 320, 0, "lowpass");
  }

  /** 新一波：神社铃两声。 */
  wave(): void {
    for (const delay of [0, 0.34]) {
      this.tone(1567.98, 1567.98, 0.55, "sine", 0.16, delay);
      this.tone(3135.96, 3135.96, 0.3, "sine", 0.05, delay);
      this.noise(0.08, 0.1, 5200, delay, "bandpass", 3);
    }
  }

  win(): void {
    const seq = [523.25, 659.25, 783.99, 1046.5];
    seq.forEach((f, i) => {
      this.tone(f, f, 0.42, "triangle", 0.2, i * 0.16);
      this.tone(f * 2, f * 2, 0.26, "sine", 0.06, i * 0.16);
    });
    this.tone(1318.5, 1318.5, 0.7, "sine", 0.12, 0.68);
  }

  lose(): void {
    this.tone(220, 196, 0.5, "triangle", 0.22);
    this.tone(174.61, 155.56, 0.6, "triangle", 0.22, 0.42);
    this.tone(130.81, 82.41, 1.0, "sine", 0.34, 0.9);
    this.noise(0.8, 0.12, 240, 0.1, "lowpass");
  }

  /** 夜风（滤波噪声缓呼吸）+ 随机风铃。重复调用不叠加。 */
  ambientStart(): void {
    this.unlock();
    if (!this.ctx || !this.master || !this.noiseBuf || this.ambientNodes)
      return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = 0.32;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 420;
    const gain = ctx.createGain();
    gain.gain.value = 0.045;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.02;
    lfo.connect(lfoGain).connect(gain.gain);
    src.connect(filter).connect(gain).connect(this.master);
    src.start();
    lfo.start();
    this.ambientNodes = {
      stop: () => {
        try {
          src.stop();
          lfo.stop();
        } catch {
          /* 已停 */
        }
        src.disconnect();
        lfo.disconnect();
        gain.disconnect();
      },
    };
    const chime = () => {
      if (!this.ambientNodes) return;
      if (Math.random() < 0.72) {
        const notes = [1318.5, 1567.98, 1760, 2093, 2637];
        const f = notes[Math.floor(Math.random() * notes.length)] ?? 1760;
        this.tone(f, f, 0.7, "sine", 0.035);
        this.tone(f * 2.76, f * 2.76, 0.3, "sine", 0.012);
      }
    };
    this.ambientTimer = setInterval(chime, 2600);
  }

  ambientStop(): void {
    if (this.ambientTimer) {
      clearInterval(this.ambientTimer);
      this.ambientTimer = null;
    }
    this.ambientNodes?.stop();
    this.ambientNodes = null;
  }
}

export const SFX = new SfxEngine();
