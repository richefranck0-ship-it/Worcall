export type NavTab = 'phone' | 'contacts' | 'favorites' | 'history' | 'settings';

export type CallState = 'idle' | 'calling' | 'ringing' | 'incoming' | 'connected' | 'ended';

export interface CallEndInfo {
  reason: 'not_found' | 'offline' | 'busy' | 'rejected' | 'blocked' | 'suspended' | 'error';
  title: string;
  message: string;
  hasVoiceNotice?: boolean;
}

export interface Contact {
  id: string;
  name: string;
  number: string;
  isFavorite: boolean;
  createdAt: string;
  isOnWorldCall?: boolean;
  isVerified?: boolean;
  isFriend?: boolean;
  matchedWorldNumber?: string | null;
  isOnline?: boolean;
}

export interface FriendItem {
  requestId: number;
  worldNumber: string;
  mobileNumber: string | null;
  displayName: string | null;
  isVerified: boolean;
  shareStatus: boolean;
  isOnline: boolean;
}

export interface PendingIncomingFriend {
  requestId: number;
  worldNumber: string;
  mobileNumber: string | null;
  displayName: string | null;
  isVerified: boolean;
  createdAt: string;
}

export interface PendingOutgoingFriend {
  requestId: number;
  worldNumber: string;
  displayName: string | null;
  createdAt: string;
}

export interface VerifiedUserSearchResult {
  found: boolean;
  user?: {
    self: boolean;
    worldNumber?: string;
    displayName?: string | null;
    isVerified?: boolean;
    relationStatus?: 'none' | 'accepted' | 'pending_sent' | 'pending_received';
    requestId?: number | null;
  };
}

export interface CallStatsSnapshot {
  bytesSent: number;
  bytesReceived: number;
  networkType: string;
  bitrateKbps: number;
}

export interface DialTargetStatus {
  exists: boolean;
  worldNumber?: string;
  mobileNumber?: string | null;
  isVerified?: boolean;
  isFriend?: boolean;
  isOnline: boolean;
  isBusy: boolean;
  isSuspended: boolean;
}

export interface CallLogItem {
  id: number;
  callerNumber: string;
  calleeNumber: string;
  callerMobile?: string | null;
  calleeMobile?: string | null;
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
  blockedMobile?: string | null;
  reason: string | null;
  createdAt: string;
}

export type RingtoneStyle = 'classic' | 'melody' | 'crystal' | 'gentle';

export interface AudioPreferences {
  ringtoneEnabled: boolean;
  ringtoneStyle: RingtoneStyle;
  speakerDefault: boolean;
  lowDataMode: boolean;
}

export interface ReferralPerson {
  worldNumber: string;
  mobileNumber: string | null;
  displayName: string | null;
  createdAt?: string;
}

export interface ReferralInfo {
  parrain: ReferralPerson | null;
  referralsCount: number;
  referrals: ReferralPerson[];
}

export interface NetCallAndroidBridge {
  onIncomingCall?: (fromNumber: string, callerLabel: string) => void;
  onOutgoingCall?: (toNumber: string, calleeLabel: string) => void;
  onCallConnected?: (peerNumber: string, peerLabel: string) => void;
  onCallEnded?: (reason: string) => void;
  onMissedCall?: (peerNumber: string, peerLabel: string) => void;
  requestNativePermissions?: () => void;
  requestBatteryOptimizationExemption?: () => void;
  getFcmToken?: () => string;
  syncSession?: (worldNumber: string, wakeToken: string) => void;
  consumePendingAction?: () => string;
  speak?: (text: string) => void;
  stopSpeaking?: () => void;
}

declare global {
  interface Window {
    NetCallAndroid?: NetCallAndroidBridge;
    __netcallHandleAndroidAction?: (action: 'accept' | 'reject' | 'hangup') => void;
  }
}
