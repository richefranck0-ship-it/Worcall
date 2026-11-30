class SoundEngine {
  private ctx: AudioContext | null = null;
  private ringtoneTimer: number | null = null;
  private ringbackTimer: number | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => undefined);
    }
    return this.ctx;
  }

  public playDtmf(key: string) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const dtmfMap: Record<string, [number, number]> = {
      '1': [697, 1209],
      '2': [697, 1336],
      '3': [697, 1477],
      '4': [770, 1209],
      '5': [770, 1336],
      '6': [770, 1477],
      '7': [852, 1209],
      '8': [852, 1336],
      '9': [852, 1477],
      '*': [941, 1209],
      '0': [941, 1336],
      '#': [941, 1477],
    };

    const freqs = dtmfMap[key] || [523.25, 659.25];
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    gain.connect(ctx.destination);

    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + 0.12);
    }
  }

  public startRingback() {
    this.stopAllCallTones();
    const playPulse = () => {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.04);
      gain.gain.setValueAtTime(0.06, now + 0.95);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.05);
      gain.connect(ctx.destination);

      for (const freq of [440, 480]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        osc.connect(gain);
        osc.start(now);
        osc.stop(now + 1.06);
      }
    };

    playPulse();
    this.ringbackTimer = window.setInterval(playPulse, 3200);
  }

  public startRingtone() {
    this.stopAllCallTones();
    const playChime = () => {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const notes = [587.33, 783.99, 987.77, 783.99];
      notes.forEach((freq, idx) => {
        const start = ctx.currentTime + idx * 0.14;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.linearRampToValueAtTime(0.11, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);
        gain.connect(ctx.destination);

        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, start);
        osc.connect(gain);
        osc.start(start);
        osc.stop(start + 0.3);
      });

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([260, 120, 260]);
        } catch {
          // Ignore vibration restrictions
        }
      }
    };

    playChime();
    this.ringtoneTimer = window.setInterval(playChime, 2200);
  }

  public playHangupTone() {
    this.stopAllCallTones();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    gain.connect(ctx.destination);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.linearRampToValueAtTime(300, now + 0.24);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + 0.26);
  }

  public stopAllCallTones() {
    if (this.ringtoneTimer !== null) {
      clearInterval(this.ringtoneTimer);
      this.ringtoneTimer = null;
    }
    if (this.ringbackTimer !== null) {
      clearInterval(this.ringbackTimer);
      this.ringbackTimer = null;
    }
  }
}

export const soundEngine = new SoundEngine();
