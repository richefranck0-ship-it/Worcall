import { AudioPreferences, Contact } from '../types/worldcall.ts';

const CONTACTS_KEY = 'worldcall_contacts_v1';
const AUDIO_PREFS_KEY = 'worldcall_audio_prefs_v1';

export const WORLD_NUMBER_PATTERN = /^\d{6,10}[A-Z]$/;

export function isValidWorldNumber(value: string): boolean {
  return WORLD_NUMBER_PATTERN.test(value.trim().toUpperCase());
}

export function normalizeWorldNumber(value: string): string {
  return value.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatFrenchDateTime(isoDate: string): string {
  try {
    const d = new Date(isoDate);
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return isoDate;
  }
}

export function loadLocalContacts(): Contact[] {
  try {
    const raw = localStorage.getItem(CONTACTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is Contact =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.number === 'string'
    );
  } catch {
    return [];
  }
}

export function saveLocalContacts(contacts: Contact[]) {
  try {
    localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadAudioPreferences(): AudioPreferences {
  try {
    const raw = localStorage.getItem(AUDIO_PREFS_KEY);
    if (!raw) {
      return {
        ringtoneEnabled: true,
        speakerDefault: false,
        lowDataMode: true,
      };
    }
    const parsed = JSON.parse(raw);
    return {
      ringtoneEnabled: parsed.ringtoneEnabled !== false,
      speakerDefault: Boolean(parsed.speakerDefault),
      lowDataMode: parsed.lowDataMode !== false,
    };
  } catch {
    return {
      ringtoneEnabled: true,
      speakerDefault: false,
      lowDataMode: true,
    };
  }
}

export function saveAudioPreferences(prefs: AudioPreferences) {
  try {
    localStorage.setItem(AUDIO_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage issues
  }
}
