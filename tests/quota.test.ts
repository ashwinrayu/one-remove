import { describe, it, expect, beforeEach } from 'vitest';
import {
  MAX_DAILY_GENERATIONS,
  getLocalDateString,
  getDailyQuota,
  checkQuotaAllowance,
  recordGenerationUsage,
  resetDailyQuota,
  isUserAdmin,
} from '../src/utils/quotaService';

// Mock localStorage for Node vitest environment
const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storageMap.get(key) || null,
  setItem: (key: string, value: string) => storageMap.set(key, value),
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => storageMap.clear(),
};

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

describe('quotaService daily generation limits', () => {
  const testUserId = 'test_user_quota_123';

  beforeEach(() => {
    localStorage.clear();
  });

  it('enforces MAX_DAILY_GENERATIONS of 3', () => {
    expect(MAX_DAILY_GENERATIONS).toBe(3);
  });

  it('formats local date correctly', () => {
    const date = getLocalDateString();
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('initializes new user with 0 used and 3 remaining', () => {
    const q = getDailyQuota(testUserId);
    expect(q.used).toBe(0);
    expect(q.max).toBe(3);
    expect(q.remaining).toBe(3);
  });

  it('records image generation usage accurately', () => {
    recordGenerationUsage(testUserId, 1);
    let q = getDailyQuota(testUserId);
    expect(q.used).toBe(1);
    expect(q.remaining).toBe(2);

    recordGenerationUsage(testUserId, 2);
    q = getDailyQuota(testUserId);
    expect(q.used).toBe(3);
    expect(q.remaining).toBe(0);
  });

  it('caps usage at max 3 generations per day', () => {
    recordGenerationUsage(testUserId, 5);
    const q = getDailyQuota(testUserId);
    expect(q.used).toBe(3);
    expect(q.remaining).toBe(0);
  });

  it('correctly validates quota allowance', () => {
    expect(checkQuotaAllowance(testUserId, 1).allowed).toBe(true);
    expect(checkQuotaAllowance(testUserId, 3).allowed).toBe(true);
    expect(checkQuotaAllowance(testUserId, 4).allowed).toBe(false);

    recordGenerationUsage(testUserId, 2);
    expect(checkQuotaAllowance(testUserId, 1).allowed).toBe(true);
    expect(checkQuotaAllowance(testUserId, 2).allowed).toBe(false);

    recordGenerationUsage(testUserId, 1);
    expect(checkQuotaAllowance(testUserId, 1).allowed).toBe(false);
  });

  it('allows resetting daily quota', () => {
    recordGenerationUsage(testUserId, 3);
    expect(getDailyQuota(testUserId).remaining).toBe(0);

    resetDailyQuota(testUserId);
    expect(getDailyQuota(testUserId).remaining).toBe(3);
    expect(getDailyQuota(testUserId).used).toBe(0);
  });

  describe('admin account full access & unlimited quota', () => {
    const adminUserId = 'usr_admin_aronestudios';

    it('identifies admin user id and auth profile accurately', () => {
      expect(isUserAdmin(adminUserId)).toBe(true);
      expect(isUserAdmin('usr_admin_custom')).toBe(true);
      expect(isUserAdmin(testUserId)).toBe(false);

      // Verify localStorage admin role recognition
      localStorage.setItem(
        'oneremove_auth_user',
        JSON.stringify({
          id: 'custom_id_123',
          email: 'admin@aronestudios.com',
          role: 'admin',
          isAdmin: true,
        })
      );
      expect(isUserAdmin('custom_id_123')).toBe(true);
    });

    it('grants admin unlimited daily quota without any cap', () => {
      const q = getDailyQuota(adminUserId);
      expect(q.remaining).toBeGreaterThanOrEqual(999999);
      expect(q.max).toBe(Infinity);
    });

    it('allows admin to process large batches with no limits', () => {
      expect(checkQuotaAllowance(adminUserId, 1).allowed).toBe(true);
      expect(checkQuotaAllowance(adminUserId, 10).allowed).toBe(true);
      expect(checkQuotaAllowance(adminUserId, 100).allowed).toBe(true);
      expect(checkQuotaAllowance(adminUserId, 500).allowed).toBe(true);
    });

    it('records admin usage without capping or restricting', () => {
      const result = recordGenerationUsage(adminUserId, 50);
      expect(result.success).toBe(true);
      expect(result.remaining).toBeGreaterThanOrEqual(999999);
      expect(checkQuotaAllowance(adminUserId, 200).allowed).toBe(true);
    });
  });
});
