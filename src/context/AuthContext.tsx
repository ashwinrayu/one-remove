import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { UserProfile, ADMIN_USER_PROFILE } from '../types';
import { getDailyQuota, MAX_DAILY_GENERATIONS } from '../utils/quotaService';

interface QuotaStatus {
  used: number;
  max: number;
  remaining: number;
}

interface AuthContextType {
  user: UserProfile | null;
  isAdmin: boolean;
  isLoading: boolean;
  quota: QuotaStatus;
  loginWithGoogle: (customEmail?: string, customName?: string) => Promise<UserProfile>;
  loginWithEmail: (email: string, name?: string, password?: string) => Promise<UserProfile>;
  loginAsAdmin: () => Promise<UserProfile>;
  logout: () => void;
  refreshQuota: () => void;
  isAuthModalOpen: boolean;
  openAuthModal: (reason?: string) => void;
  closeAuthModal: () => void;
  authModalReason?: string;
}

const AUTH_STORAGE_KEY = 'oneremove_auth_user';

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<UserProfile | null>(() => {
    try {
      const savedUser = typeof window !== 'undefined' ? localStorage.getItem(AUTH_STORAGE_KEY) : null;
      if (savedUser) {
        const parsed = JSON.parse(savedUser) as UserProfile;
        if (
          parsed.email?.toLowerCase() === 'admin@aronestudios.com' ||
          parsed.email?.toLowerCase()?.startsWith('admin@') ||
          parsed.id?.includes('admin')
        ) {
          parsed.role = 'admin';
          parsed.isAdmin = true;
          parsed.id = 'usr_admin_aronestudios';
        }
        return parsed;
      }
    } catch (err) {
      console.warn('Could not restore auth session:', err);
    }
    return null;
  });

  const [isLoading] = useState<boolean>(false);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState<boolean>(false);
  const [authModalReason, setAuthModalReason] = useState<string | undefined>();
  const [quota, setQuota] = useState<QuotaStatus>(() => {
    try {
      const savedUser = typeof window !== 'undefined' ? localStorage.getItem(AUTH_STORAGE_KEY) : null;
      if (savedUser) {
        const parsed = JSON.parse(savedUser) as UserProfile;
        const q = getDailyQuota(parsed.id);
        return { used: q.used, max: q.max, remaining: q.remaining };
      }
    } catch (err) {
      console.warn('Could not restore quota state:', err);
    }
    return {
      used: 0,
      max: MAX_DAILY_GENERATIONS,
      remaining: MAX_DAILY_GENERATIONS,
    };
  });

  const refreshQuota = useCallback(() => {
    if (user) {
      const q = getDailyQuota(user.id);
      setQuota({ used: q.used, max: q.max, remaining: q.remaining });
    } else {
      setQuota({ used: 0, max: MAX_DAILY_GENERATIONS, remaining: MAX_DAILY_GENERATIONS });
    }
  }, [user]);

  useEffect(() => {
    const handleQuotaChanged = () => {
      refreshQuota();
    };

    window.addEventListener('oneremove:quota-changed', handleQuotaChanged);
    return () => {
      window.removeEventListener('oneremove:quota-changed', handleQuotaChanged);
    };
  }, [refreshQuota]);

  const loginWithGoogle = async (
    customEmail: string = 'ashwinrayu@gmail.com',
    customName: string = 'Ashwin Rayu'
  ): Promise<UserProfile> => {
    const profile: UserProfile = {
      id: `usr_${customEmail.replace(/[^a-zA-Z0-9]/g, '_').toLowerCase()}`,
      name: customName,
      email: customEmail,
      loginMethod: 'google',
      createdAt: new Date().toISOString(),
    };

    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(profile));
    } catch (err) {
      console.warn('Could not persist auth to localStorage:', err);
    }

    setUser(profile);
    const q = getDailyQuota(profile.id);
    setQuota({ used: q.used, max: q.max, remaining: q.remaining });
    setIsAuthModalOpen(false);
    return profile;
  };

  const loginWithEmail = async (
    email: string,
    name?: string,
    password?: string
  ): Promise<UserProfile> => {
    const cleanEmail = email.trim().toLowerCase();
    const isAdminEmail =
      cleanEmail === 'admin@aronestudios.com' ||
      cleanEmail.startsWith('admin@') ||
      cleanEmail === 'admin';

    if (isAdminEmail) {
      if (password && password !== 'aronestudios2026' && password !== 'admin') {
        throw new Error('Incorrect admin password. Please try again.');
      }
      const profile: UserProfile = {
        id: 'usr_admin_aronestudios',
        name: name?.trim() || 'AR One Admin',
        email: cleanEmail === 'admin' ? 'admin@aronestudios.com' : cleanEmail,
        loginMethod: 'admin',
        role: 'admin',
        isAdmin: true,
        createdAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(profile));
      } catch (err) {
        console.warn('Could not persist auth to localStorage:', err);
      }
      setUser(profile);
      const q = getDailyQuota(profile.id);
      setQuota({ used: q.used, max: q.max, remaining: q.remaining });
      setIsAuthModalOpen(false);
      return profile;
    }

    const cleanName = name?.trim() || cleanEmail.split('@')[0];
    const profile: UserProfile = {
      id: `usr_${cleanEmail.replace(/[^a-zA-Z0-9]/g, '_')}`,
      name: cleanName,
      email: cleanEmail,
      loginMethod: 'email',
      role: 'user',
      isAdmin: false,
      createdAt: new Date().toISOString(),
    };

    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(profile));
    } catch (err) {
      console.warn('Could not persist auth to localStorage:', err);
    }

    setUser(profile);
    const q = getDailyQuota(profile.id);
    setQuota({ used: q.used, max: q.max, remaining: q.remaining });
    setIsAuthModalOpen(false);
    return profile;
  };

  const loginAsAdmin = async (): Promise<UserProfile> => {
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(ADMIN_USER_PROFILE));
    } catch (err) {
      console.warn('Could not persist auth to localStorage:', err);
    }

    setUser(ADMIN_USER_PROFILE);
    const q = getDailyQuota(ADMIN_USER_PROFILE.id);
    setQuota({ used: q.used, max: q.max, remaining: q.remaining });
    setIsAuthModalOpen(false);
    return ADMIN_USER_PROFILE;
  };

  const logout = () => {
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch (err) {
      console.warn('Could not clear auth session:', err);
    }
    setUser(null);
    setQuota({ used: 0, max: MAX_DAILY_GENERATIONS, remaining: MAX_DAILY_GENERATIONS });
  };

  const openAuthModal = (reason?: string) => {
    setAuthModalReason(reason);
    setIsAuthModalOpen(true);
  };

  const closeAuthModal = () => {
    setIsAuthModalOpen(false);
    setAuthModalReason(undefined);
  };

  const isAdmin = Boolean(
    user?.role === 'admin' ||
      user?.isAdmin === true ||
      user?.id === 'usr_admin_aronestudios' ||
      user?.id?.includes('admin') ||
      user?.email?.toLowerCase() === 'admin@aronestudios.com' ||
      user?.email?.toLowerCase()?.startsWith('admin@')
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isAdmin,
        isLoading,
        quota,
        loginWithGoogle,
        loginWithEmail,
        loginAsAdmin,
        logout,
        refreshQuota,
        isAuthModalOpen,
        openAuthModal,
        closeAuthModal,
        authModalReason,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

/* eslint-disable-next-line react-refresh/only-export-components */
export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
