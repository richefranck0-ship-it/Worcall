export type NavTab = 'phone' | 'contacts' | 'favorites' | 'history' | 'settings';

export type CallState = 'idle' | 'calling' | 'ringing' | 'incoming' | 'connected';

export interface Contact {
  id: string;
  name: string;
  number: string;
  isFavorite: boolean;
  createdAt: string;
}

export interface CallLogItem {
  id: number;
  callerNumber: string;
  calleeNumber: string;
  status: string;
  startedAt: string;
  answeredAt: string | null;
  endedAt: string | null;
  durationSeconds: number;
}

export interface BlockedNumberItem {
  id: number;
  ownerNumber: string;
  blockedNumber: string;
  reason: string | null;
  createdAt: string;
}

export interface AudioPreferences {
  ringtoneEnabled: boolean;
  speakerDefault: boolean;
  lowDataMode: boolean;
}
