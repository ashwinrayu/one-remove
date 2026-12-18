import React from 'react';
import { AlertCircle, Clock, X, ShieldCheck } from 'lucide-react';
import { MAX_DAILY_GENERATIONS } from '../utils/quotaService';

interface QuotaModalProps {
  isOpen: boolean;
  onClose: () => void;
  used: number;
}

export const QuotaModal: React.FC<QuotaModalProps> = ({ isOpen, onClose, used }) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quota-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 sm:p-7 shadow-2xl text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          aria-label="Close modal"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="text-center mb-5">
          <div className="w-10 h-10 mx-auto rounded-xl bg-slate-800 border border-slate-750 text-slate-300 flex items-center justify-center mb-2.5">
            <AlertCircle className="w-5 h-5 text-slate-400" />
          </div>
          <h2 id="quota-modal-title" className="text-lg font-semibold text-white tracking-tight">
            Daily limit reached
          </h2>
          <p className="text-xs text-slate-400 mt-1 tabular-nums">
            You have used all <strong className="text-slate-200 font-semibold">{used} of {MAX_DAILY_GENERATIONS}</strong> allowed cleanings for today.
          </p>
        </div>

        {/* Status Box */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-4 mb-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Daily clean allowance:</span>
            <span className="font-mono text-slate-200">{MAX_DAILY_GENERATIONS} images / day</span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">Used today:</span>
            <span className="font-mono text-slate-200 tabular-nums">{used} / {MAX_DAILY_GENERATIONS}</span>
          </div>

          <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
            <div className="bg-slate-200 h-1.5 rounded-full w-full"></div>
          </div>

          <div className="flex items-center space-x-2 text-xs text-slate-400 pt-1">
            <Clock className="w-3.5 h-3.5 shrink-0 text-slate-500" />
            <span>Your quota will automatically reset tomorrow at midnight (00:00).</span>
          </div>
        </div>

        <div className="flex items-center space-x-2 text-xs text-slate-400 mb-5 bg-slate-950/40 p-3 rounded-lg border border-slate-800/60">
          <ShieldCheck className="w-4 h-4 text-slate-400 shrink-0" />
          <span>The daily limit ensures high-speed in-browser processing for all users without throttling.</span>
        </div>

        <button
          onClick={onClose}
          className="w-full py-2.5 px-4 rounded-lg text-xs sm:text-sm font-medium text-slate-950 bg-white hover:bg-slate-100 shadow-sm active:scale-[0.98] transition-colors"
        >
          Got it
        </button>
      </div>
    </div>
  );
};
