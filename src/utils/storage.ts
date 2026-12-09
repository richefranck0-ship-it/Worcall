import { AudioPreferences, Contact } from '../types/worldcall.ts';

const CONTACTS_KEY = 'worldcall_contacts_v1';
const AUDIO_PREFS_KEY = 'worldcall_audio_prefs_v1';

export const WORLD_NUMBER_PATTERN = /^\d{6,10}[A-Z]$/;
export const MOBILE_NUMBER_PATTERN = /^\+?\d{7,15}$/;

export function isValidWorldNumber(value: string): boolean {
  return WORLD_NUMBER_PATTERN.test(value.trim().toUpperCase());
}

export function normalizeWorldNumber(value: string): string {
  return value.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
}

export function normalizeMobileNumber(value: string): string {
  let candidate = value.trim();
  if (!candidate) return '';
  if (candidate.startsWith('00')) {
    candidate = `+${candidate.slice(2)}`;
  }
  if (candidate.startsWith('+')) {
    candidate = candidate.replace(/^(\+\d{1,3})[\s.-]*\(0\)[\s.-]*/, '$1');
  }
  const stripped = candidate.replace(/[\s().-]+/g, '');
  if (!stripped) return '';
  if (stripped.startsWith('+')) {
    return `+${stripped.slice(1).replace(/\D/g, '')}`;
  }
  return stripped.replace(/\D/g, '');
}

export function isValidMobileNumber(value: string): boolean {
  return MOBILE_NUMBER_PATTERN.test(normalizeMobileNumber(value));
}

export function normalizeDialTarget(value: string): string {
  const trimmed = value.trim().toUpperCase();
  if (!trimmed) return '';
  if (trimmed.startsWith('+') || !/[A-Z]/.test(trimmed)) {
    return normalizeMobileNumber(trimmed);
  }
  return normalizeWorldNumber(trimmed);
}

export function isValidDialTarget(value: string): boolean {
  const norm = normalizeDialTarget(value);
  return isValidWorldNumber(norm) || isValidMobileNumber(norm);
}

export function numbersMatch(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (!a || !b) return false;
  const na = normalizeDialTarget(a);
  const nb = normalizeDialTarget(b);
  if (!na || !nb) return false;
  if (na === nb) return true;

  // Match local (with or without leading 0) against international +CCXXXXXXXX
  const checkLocalToIntl = (local: string, intl: string): boolean => {
    if (!intl.startsWith('+') || local.startsWith('+')) return false;
    const intlDigits = intl.slice(1);
    const national = local.startsWith('0') ? local.slice(1) : local;
    if (national.length < 7 || !intlDigits.endsWith(national)) return false;
    const prefixLen = intlDigits.length - national.length;
    return prefixLen >= 1 && prefixLen <= 4;
  };

  return checkLocalToIntl(na, nb) || checkLocalToIntl(nb, na);
}

export function parseVcfContacts(
  vcfText: string
): Array<{ name: string; number: string }> {
  const unfolded = vcfText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const cards = unfolded.split(/BEGIN:VCARD/i);
  const results: Array<{ name: string; number: string }> = [];
  const seen = new Set<string>();

  for (const card of cards) {
    if (!/END:VCARD/i.test(card)) continue;
    const lines = card.split(/\r?\n/);
    let displayName = '';
    const tels: string[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).toUpperCase();
      const rawVal = line.slice(colonIdx + 1).trim();
      if (!rawVal) continue;

      if (key === 'FN' || key.startsWith('FN;')) {
        displayName = rawVal;
      } else if (!displayName && (key === 'N' || key.startsWith('N;'))) {
        const parts = rawVal
          .split(';')
          .map((p) => p.trim())
          .filter(Boolean);
        if (parts.length > 0) {
          displayName = parts.reverse().join(' ');
        }
      } else if (key === 'TEL' || key.startsWith('TEL;')) {
        const cleanTel = normalizeMobileNumber(rawVal);
        if (isValidMobileNumber(cleanTel)) {
          tels.push(cleanTel);
        }
      }
    }

    const name = displayName.trim() || tels[0] || '';
    for (const tel of tels) {
      if (!seen.has(tel)) {
        seen.add(tel);
        results.push({ name: name.slice(0, 60), number: tel });
      }
    }
  }

  return results;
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
  const validStyles = ['classic', 'melody', 'crystal', 'gentle'];
  try {
    const raw = localStorage.getItem(AUDIO_PREFS_KEY);
    if (!raw) {
      return {
        ringtoneEnabled: true,
        ringtoneStyle: 'classic',
        speakerDefault: false,
        lowDataMode: true,
      };
    }
    const parsed = JSON.parse(raw);
    const style = validStyles.includes(parsed.ringtoneStyle)
      ? parsed.ringtoneStyle
      : 'classic';
    return {
      ringtoneEnabled: parsed.ringtoneEnabled !== false,
      ringtoneStyle: style,
      speakerDefault: Boolean(parsed.speakerDefault),
      lowDataMode: parsed.lowDataMode !== false,
    };
  } catch {
    return {
      ringtoneEnabled: true,
      ringtoneStyle: 'classic',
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
