import { RingtoneStyle } from '../types/worldcall.ts';

export const RINGTONE_OPTIONS: Array<{
  id: RingtoneStyle;
  label: string;
  description: string;
}> = [
  { id: 'classic', label: 'Classique', description: 'Double sonnerie téléphonique nette' },
  { id: 'melody', label: 'Mélodie NETCALL', description: 'Accords modernes chaleureux' },
  { id: 'crystal', label: 'Cristal', description: 'Notes claires et rythmées' },
  { id: 'gentle', label: 'Douce', description: 'Carillon progressif apaisant' },
];

function buildWavDataUrl(
  durationSec: number,
  renderSample: (t: number) => number,
  sampleRate = 22050
): string {
  const numSamples = Math.floor(durationSec * sampleRate);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i++) {
    const t = i / sampleRate;
    const raw = Math.max(-1, Math.min(1, renderSample(t)));
    view.setInt16(44 + i * 2, Math.round(raw * 32767), true);
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:audio/wav;base64,${btoa(binary)}`;
}

function generateRingtoneUrl(style: RingtoneStyle): string {
  if (style === 'classic') {
    // Classic European dual-burst telephone ring (2.2s loop)
    return buildWavDataUrl(2.2, (t) => {
      const inBurst1 = t >= 0.02 && t <= 0.42;
      const inBurst2 = t >= 0.56 && t <= 0.96;
      if (!inBurst1 && !inBurst2) return 0;
      const localT = inBurst1 ? t - 0.02 : t - 0.56;
      const env = Math.min(1, localT * 45) * Math.min(1, (0.4 - localT) * 45);
      const warble = Math.sin(2 * Math.PI * 24 * t) > 0 ? 1 : 0.72;
      const tone =
        0.5 * Math.sin(2 * Math.PI * 440 * t) +
        0.5 * Math.sin(2 * Math.PI * 480 * t);
      return tone * warble * env * 0.52;
    });
  }

  if (style === 'melody') {
    // Upbeat 4-note NETCALL melody (2.0s loop)
    const notes = [
      { start: 0.02, len: 0.22, freq: 523.25 },
      { start: 0.24, len: 0.22, freq: 659.25 },
      { start: 0.46, len: 0.22, freq: 783.99 },
      { start: 0.7, len: 0.42, freq: 1046.5 },
    ];
    return buildWavDataUrl(2.0, (t) => {
      let sum = 0;
      for (const n of notes) {
        if (t >= n.start && t <= n.start + n.len) {
          const lt = t - n.start;
          const env = Math.min(1, lt * 60) * Math.exp(-lt * 4.5);
          sum +=
            (0.75 * Math.sin(2 * Math.PI * n.freq * lt) +
              0.25 * Math.sin(2 * Math.PI * n.freq * 2 * lt)) *
            env;
        }
      }
      return sum * 0.45;
    });
  }

  if (style === 'crystal') {
    const notes = [
      { start: 0.02, len: 0.28, freq: 880 },
      { start: 0.22, len: 0.28, freq: 1174.66 },
      { start: 0.42, len: 0.35, freq: 1318.51 },
      { start: 0.85, len: 0.32, freq: 987.77 },
    ];
    return buildWavDataUrl(2.1, (t) => {
      let sum = 0;
      for (const n of notes) {
        if (t >= n.start && t <= n.start + n.len) {
          const lt = t - n.start;
          const env = Math.min(1, lt * 80) * Math.exp(-lt * 6.5);
          sum += Math.sin(2 * Math.PI * n.freq * lt) * env;
        }
      }
      return sum * 0.48;
    });
  }

  // 'gentle'
  const notes = [
    { start: 0.04, len: 0.45, freq: 440 },
    { start: 0.42, len: 0.55, freq: 554.37 },
    { start: 0.88, len: 0.65, freq: 659.25 },
  ];
  return buildWavDataUrl(2.3, (t) => {
    let sum = 0;
    for (const n of notes) {
      if (t >= n.start && t <= n.start + n.len) {
        const lt = t - n.start;
        const env = Math.sin((Math.PI * lt) / n.len);
        sum += Math.sin(2 * Math.PI * n.freq * lt) * env;
      }
    }
    return sum * 0.42;
  });
}

class SoundEngine {
  private ctx: AudioContext | null = null;
  private ringtoneTimer: number | null = null;
  private ringbackTimer: number | null = null;
  private previewTimer: number | null = null;
  private voiceDelayTimer: number | null = null;
  private ringtoneAudio: HTMLAudioElement | null = null;
  private ringtoneUrlCache = new Map<RingtoneStyle, string>();
  private unlocked = false;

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

  public unlock() {
    if (this.unlocked) return;
    const ctx = this.ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => undefined);
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // Ignore speechSynthesis pre-warm errors
      }
    }
    this.unlocked = true;
  }

  private getRingtoneUrl(style: RingtoneStyle): string {
    const cached = this.ringtoneUrlCache.get(style);
    if (cached) return cached;
    const url = generateRingtoneUrl(style);
    this.ringtoneUrlCache.set(style, url);
    return url;
  }

  public playDtmf(key: string) {
    this.unlock();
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
      gain.gain.linearRampToValueAtTime(0.12, now + 0.04);
      gain.gain.setValueAtTime(0.12, now + 0.95);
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

  private playWebAudioRingFallback(style: RingtoneStyle) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const pattern: Record<RingtoneStyle, number[]> = {
      classic: [440, 480, 440, 480],
      melody: [523.25, 659.25, 783.99, 1046.5],
      crystal: [880, 1174.66, 1318.51, 987.77],
      gentle: [440, 554.37, 659.25],
    };
    const notes = pattern[style] || pattern.classic;
    notes.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.16;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.3);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = style === 'classic' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      osc.connect(gain);
      osc.start(start);
      osc.stop(start + 0.32);
    });
  }

  public startRingtone(style: RingtoneStyle = 'classic') {
    this.stopAllCallTones();

    // Primary playback via looping WAV HTMLAudioElement (most reliable across mobile & desktop)
    let htmlAudioStarted = false;
    if (typeof Audio !== 'undefined') {
      try {
        const audio = new Audio(this.getRingtoneUrl(style));
        audio.loop = true;
        audio.volume = 0.9;
        this.ringtoneAudio = audio;
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise
            .then(() => {
              htmlAudioStarted = true;
            })
            .catch(() => {
              if (!htmlAudioStarted) {
                this.playWebAudioRingFallback(style);
              }
            });
        }
      } catch {
        // Fallback to WebAudio below
      }
    }

    const triggerVibrationAndFallback = () => {
      if (
        !this.ringtoneAudio ||
        this.ringtoneAudio.paused ||
        this.ringtoneAudio.readyState === 0
      ) {
        this.playWebAudioRingFallback(style);
      }
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([320, 160, 320]);
        } catch {
          // Ignore vibration restrictions
        }
      }
    };

    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate([320, 160, 320]);
      } catch {
        // Ignore
      }
    }
    this.ringtoneTimer = window.setInterval(triggerVibrationAndFallback, 2200);
  }

  public previewRingtone(style: RingtoneStyle) {
    this.unlock();
    this.startRingtone(style);
    this.previewTimer = window.setTimeout(() => {
      this.stopAllCallTones();
    }, 2400);
  }

  public playHangupTone() {
    this.stopAllCallTones();
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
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

  private playUnavailableCarrierSignal() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const tones = [950, 1400, 1800];
    tones.forEach((freq, idx) => {
      const start = ctx.currentTime + idx * 0.11;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.09);
      gain.connect(ctx.destination);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      osc.connect(gain);
      osc.start(start);
      osc.stop(start + 0.095);
    });
  }

  public speakUnavailableNotice(text: string) {
    this.stopVoiceAnnouncement();
    this.unlock();
    this.playUnavailableCarrierSignal();

    const speakNow = () => {
      if (
        typeof window !== 'undefined' &&
        typeof window.NetCallAndroid?.speak === 'function'
      ) {
        window.NetCallAndroid.speak(text);
        return;
      }

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = 'fr-FR';
          utterance.rate = 0.96;
          utterance.pitch = 1.0;
          utterance.volume = 1.0;
          const voices = window.speechSynthesis.getVoices();
          const frVoice =
            voices.find((v) => v.lang.toLowerCase().startsWith('fr-fr')) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('fr'));
          if (frVoice) {
            utterance.voice = frVoice;
          }
          window.speechSynthesis.speak(utterance);
        } catch {
          // Ignore browser speechSynthesis errors
        }
      }
    };

    this.voiceDelayTimer = window.setTimeout(() => {
      this.voiceDelayTimer = null;
      speakNow();
    }, 340);
  }

  public stopVoiceAnnouncement() {
    if (this.voiceDelayTimer !== null) {
      clearTimeout(this.voiceDelayTimer);
      this.voiceDelayTimer = null;
    }
    if (typeof window !== 'undefined') {
      try {
        window.NetCallAndroid?.stopSpeaking?.();
      } catch {
        // Ignore bridge error
      }
      if ('speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore speech cancel error
        }
      }
    }
  }

  public stopAllCallTones() {
    this.stopVoiceAnnouncement();
    if (this.previewTimer !== null) {
      clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    if (this.ringtoneAudio) {
      try {
        this.ringtoneAudio.pause();
        this.ringtoneAudio.currentTime = 0;
      } catch {
        // Ignore pause errors
      }
      this.ringtoneAudio = null;
    }
    if (this.ringtoneTimer !== null) {
      clearInterval(this.ringtoneTimer);
      this.ringtoneTimer = null;
    }
    if (this.ringbackTimer !== null) {
      clearInterval(this.ringbackTimer);
      this.ringbackTimer = null;
    }
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(0);
      } catch {
        // Ignore
      }
    }
  }
}

export const soundEngine = new SoundEngine();
