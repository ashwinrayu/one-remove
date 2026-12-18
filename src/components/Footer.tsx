import React from 'react';

export const Footer: React.FC = () => {
  return (
    <footer className="border-t border-slate-200 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/80 py-8 mt-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center space-x-2.5">
          <img
            src="/logo-icon.png"
            alt="One Remove"
            className="w-6 h-6 object-contain"
          />
          <span className="font-medium text-slate-800 dark:text-slate-200 tracking-tight">
            One Remove
          </span>
        </div>

        <div className="text-center sm:text-right text-slate-500 dark:text-slate-500">
          <span>&copy; {new Date().getFullYear()} One Remove. All rights reserved.</span>
          <span className="mx-2 hidden sm:inline">&bull;</span>
          <span className="block sm:inline">
            Crafted by{' '}
            <a
              href="https://aronestudios.vercel.app/"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-800 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white underline underline-offset-4 decoration-slate-300 dark:decoration-slate-700 hover:decoration-slate-500 dark:hover:decoration-slate-400 transition-colors"
            >
              AR One Studios
            </a>
          </span>
        </div>
      </div>
    </footer>
  );
};
