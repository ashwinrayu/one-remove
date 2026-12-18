import { UserDailyQuota } from '../types';

export const MAX_DAILY_GENERATIONS = 3;

export interface DailyQuotaStatus extends UserDailyQuota {
  remaining: number;
}

export function getLocalDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getStorageKey(userId: string, dateStr: string): string {
  return `oneremove_quota_${userId}_${dateStr}`;
}

export const ADMIN_USER_ID = 'usr_admin_aronestudios';
export const ADMIN_EMAIL = 'admin@aronestudios.com';

export function isUserAdmin(userId?: string): boolean {
  if (!userId) return false;
  if (
    userId === ADMIN_USER_ID ||
    userId.startsWith('usr_admin') ||
    userId.includes('admin')
  ) {
    return true;
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const saved = localStorage.getItem('oneremove_auth_user');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (
          parsed.role === 'admin' ||
          parsed.isAdmin === true ||
          parsed.email?.toLowerCase() === ADMIN_EMAIL ||
          parsed.email?.toLowerCase()?.startsWith('admin@') ||
          parsed.id?.startsWith('usr_admin')
        ) {
          return true;
        }
      }
    }
  } catch {
    // ignore
  }

  return false;
}

export function getDailyQuota(userId: string): DailyQuotaStatus {
  const date = getLocalDateString();
  const key = getStorageKey(userId, date);

  if (isUserAdmin(userId)) {
    return {
      userId,
      used: 0,
      max: Infinity,
      remaining: 999999,
      date,
    };
  }

  try {
    if (typeof window !== 'undefined' && localStorage.getItem('oneremove_test_unlimited') === 'true') {
      return {
        userId,
        used: 0,
        max: 9999,
        remaining: 9999,
        date,
      };
    }

    const raw = localStorage.getItem(key);
    const used = raw ? parseInt(raw, 10) || 0 : 0;
    const remaining = Math.max(0, MAX_DAILY_GENERATIONS - used);
    return {
      userId,
      used,
      max: MAX_DAILY_GENERATIONS,
      remaining,
      date,
    };
  } catch {
    return {
      userId,
      used: 0,
      max: MAX_DAILY_GENERATIONS,
      remaining: MAX_DAILY_GENERATIONS,
      date,
    };
  }
}

export function checkQuotaAllowance(
  userId: string,
  requestedCount: number = 1
): {
  allowed: boolean;
  remaining: number;
  usableCount: number;
} {
  if (isUserAdmin(userId)) {
    return {
      allowed: true,
      remaining: 999999,
      usableCount: requestedCount,
    };
  }

  const quota = getDailyQuota(userId);
  const remaining = quota.remaining;
  const allowed = remaining >= requestedCount;
  const usableCount = Math.min(requestedCount, remaining);

  return {
    allowed,
    remaining,
    usableCount,
  };
}

export function recordGenerationUsage(
  userId: string,
  count: number = 1
): {
  success: boolean;
  used: number;
  remaining: number;
} {
  if (isUserAdmin(userId)) {
    const date = getLocalDateString();
    const key = getStorageKey(userId, date);
    let currentUsed = 0;
    try {
      const raw = localStorage.getItem(key);
      currentUsed = raw ? parseInt(raw, 10) || 0 : 0;
      localStorage.setItem(key, (currentUsed + count).toString());
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('oneremove:quota-changed', {
          detail: { userId, date, used: currentUsed + count, remaining: 999999 },
        })
      );
    }

    return {
      success: true,
      used: currentUsed + count,
      remaining: 999999,
    };
  }

  const date = getLocalDateString();
  const key = getStorageKey(userId, date);
  const current = getDailyQuota(userId);
  const newUsed = Math.min(MAX_DAILY_GENERATIONS, current.used + count);

  try {
    localStorage.setItem(key, newUsed.toString());
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('oneremove:quota-changed', {
          detail: { userId, date, used: newUsed, remaining: Math.max(0, MAX_DAILY_GENERATIONS - newUsed) },
        })
      );
    }
  } catch (err) {
    console.error('Failed to save quota:', err);
  }

  return {
    success: true,
    used: newUsed,
    remaining: Math.max(0, MAX_DAILY_GENERATIONS - newUsed),
  };
}

export function resetDailyQuota(userId: string): void {
  const date = getLocalDateString();
  const key = getStorageKey(userId, date);
  try {
    localStorage.removeItem(key);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('oneremove:quota-changed', {
          detail: { userId, date, used: 0, remaining: MAX_DAILY_GENERATIONS },
        })
      );
    }
  } catch (err) {
    console.warn('Could not reset daily quota:', err);
  }
}
