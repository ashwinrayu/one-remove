import React from 'react';
import { Moon, Sun, Lock, User, LogOut, Zap, Crown, ExternalLink } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

interface NavbarProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({ darkMode, onToggleDarkMode }) => {
  const { user, isAdmin, quota, openAuthModal, logout } = useAuth();

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-950/80 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 flex items-center justify-between">
        {/* Brand */}
        <div className="flex items-center space-x-2.5 select-none">
          <img
            src="/logo-icon.png"
            alt="One Remove"
            className="w-8 h-8 object-contain"
          />
          <div className="flex items-baseline space-x-1.5">
            <span className="font-semibold text-base tracking-tight text-slate-900 dark:text-white">
              One Remove
            </span>
            <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
              v1.0
            </span>
          </div>
        </div>

        {/* Badges & Actions */}
        <div className="flex items-center space-x-2">
          {/* Cross-link to One Clear */}
          <a
            href="https://clearmetadata.vercel.app/"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden md:inline-flex items-center space-x-1 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 transition-colors"
            title="Need metadata cleaning? Open One Clear"
          >
            <span>One Clear</span>
            <ExternalLink className="w-3 h-3 text-slate-400" />
          </a>

          {/* Daily Quota / Admin Unlimited Badge */}
          {user ? (
            isAdmin ? (
              <div
                className="flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-amber-50 dark:bg-slate-900 border border-amber-200 dark:border-slate-800 text-amber-800 dark:text-amber-300"
                title="Admin account: unlimited generations allowed"
              >
                <Crown className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                <span>Admin</span>
              </div>
            ) : (
              <div
                className={`flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-medium border tabular-nums ${
                  quota.remaining === 0
                    ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-700 dark:text-rose-300'
                    : 'bg-slate-100 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
                title={`Daily limit: ${quota.used} of ${quota.max} used today (${quota.remaining} remaining)`}
              >
                <Zap className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  <strong className="text-slate-900 dark:text-white font-semibold">{quota.used}</strong>/{quota.max} used
                </span>
              </div>
            )
          ) : (
            <div className="hidden sm:flex items-center space-x-1.5 px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 tabular-nums">
              <Zap className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span>3 removes/day</span>
            </div>
          )}

          <div className="hidden lg:flex items-center space-x-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 text-xs font-medium">
            <Lock className="w-3.5 h-3.5 text-slate-400" />
            <span>Zero uploads</span>
          </div>

          {/* User Account Controls */}
          {user ? (
            <div className="flex items-center space-x-1.5 pl-1">
              <div
                className={`flex items-center space-x-2 px-2.5 py-1 rounded-lg text-xs ${
                  isAdmin
                    ? 'bg-amber-50 dark:bg-slate-900 border border-amber-200 dark:border-amber-500/30 text-amber-800 dark:text-amber-200'
                    : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                {isAdmin ? (
                  <Crown className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                ) : user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.name}
                    className="w-4 h-4 rounded-full object-cover"
                  />
                ) : (
                  <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span className="font-medium max-w-[90px] truncate hidden sm:inline">
                  {user.name.split(' ')[0]}
                </span>
              </div>

              <button
                onClick={logout}
                title="Log out"
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors cursor-pointer"
                aria-label="Log out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={() => openAuthModal()}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-950 font-medium text-xs transition-colors shadow-xs cursor-pointer"
            >
              <User className="w-3.5 h-3.5" />
              <span>Sign in</span>
            </button>
          )}

          {/* Dark Mode Toggle */}
          <button
            onClick={onToggleDarkMode}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
            title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle dark mode"
          >
            {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </header>
  );
};
