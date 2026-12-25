type SoundKind = "select" | "move" | "bump" | "capture" | "split" | "exchange" | "win";

export class SoundEffects {
  private enabled = true;
  private ctx: AudioContext | null = null;

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
  }

  private getCtx(): AudioContext | null {
    if (!this.enabled) return null;
    if (typeof window === "undefined") return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtor();
    }
    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  play(kind: SoundKind): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    if (kind === "select") {
      this.tone(ctx, 520, 620, 0.045, "triangle", 0.06, now);
    } else if (kind === "move") {
      this.tone(ctx, 260, 340, 0.09, "sine", 0.09, now);
    } else if (kind === "bump") {
      this.tone(ctx, 180, 110, 0.11, "triangle", 0.12, now);
      this.tone(ctx, 240, 160, 0.08, "triangle", 0.08, now + 0.05);
    } else if (kind === "capture") {
      this.tone(ctx, 320, 660, 0.14, "triangle", 0.13, now);
      this.tone(ctx, 540, 820, 0.12, "sine", 0.09, now + 0.06);
    } else if (kind === "split") {
      this.tone(ctx, 440, 660, 0.13, "sine", 0.09, now);
      this.tone(ctx, 660, 990, 0.18, "triangle", 0.08, now + 0.06);
    } else if (kind === "exchange") {
      this.tone(ctx, 480, 390, 0.08, "sine", 0.08, now);
      this.tone(ctx, 390, 520, 0.09, "sine", 0.08, now + 0.05);
    } else if (kind === "win") {
      this.tone(ctx, 392, 392, 0.14, "triangle", 0.1, now);
      this.tone(ctx, 523.25, 523.25, 0.16, "triangle", 0.1, now + 0.11);
      this.tone(ctx, 659.25, 783.99, 0.28, "triangle", 0.11, now + 0.23);
    }
  }

  private tone(
    ctx: AudioContext,
    startFreq: number,
    endFreq: number,
    duration: number,
    type: OscillatorType,
    volume: number,
    startTime: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + duration);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }
}
