export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string;
  loginMethod: 'google' | 'email' | 'demo' | 'admin';
  role?: 'admin' | 'user';
  isAdmin?: boolean;
  createdAt: string;
}

export const ADMIN_USER_PROFILE: UserProfile = {
  id: 'usr_admin_aronestudios',
  name: 'AR One Admin',
  email: 'admin@aronestudios.com',
  role: 'admin',
  isAdmin: true,
  loginMethod: 'admin',
  createdAt: '2026-01-01T00:00:00.000Z',
};

export interface UserDailyQuota {
  userId: string;
  date: string; // YYYY-MM-DD
  used: number;
  max: number;
}

export type WatermarkPresetKey = 'new' | 'classic' | 'veo3' | 'veo' | 'corner' | 'sparkle' | 'custom';

export type WatermarkRemovalMode = 'alpha' | 'smart' | 'delogo' | 'ai';

export interface WatermarkBox {
  x: number;
  y: number;
  size: number;
  width: number;
  height: number;
}

export interface WatermarkTunerOptions {
  gain: number;
  offsetX: number;
  offsetY: number;
  sizeScale: number;
  mode?: WatermarkRemovalMode;
  widthScale?: number;
  heightScale?: number;
  feather?: number;
  /** Sub-pixel fine alignment offset in [-0.5, +0.5] pixels */
  subX?: number;
  subY?: number;
  /** Automatically dissolve 1-2px dark/bright JPEG edge ringing along the star perimeter (default true) */
  haloCleanup?: boolean;
}

export interface WatermarkCandidateMatch {
  detected: boolean;
  confidence: number;
  score: number;
  message: string;
  presetKey?: WatermarkPresetKey;
  box?: WatermarkBox;
  options?: WatermarkTunerOptions;
}

export interface WatermarkImageResult {
  blob: Blob;
  url: string;
  format: 'png' | 'jpeg' | 'webp';
  width: number;
  height: number;
  cleanedSize: number;
  originalSize: number;
  confidence: number;
  watermarkBox: WatermarkBox;
}

export interface WatermarkVideoResult {
  blob: Blob;
  url: string;
  ext: string;
  mime: string;
  width: number;
  height: number;
  duration: number;
  cleanedSize: number;
  originalSize: number;
  audioPassthrough: boolean;
  watermarkBox: WatermarkBox;
}
