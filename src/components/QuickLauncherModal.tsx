import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FolderSync, Monitor, Search, Terminal, Plus, CornerDownLeft } from 'lucide-react';
import type { ConnectionProfile } from '../types/connection';
import { compareTurkish, matchesTurkishSearch } from '../utils/turkish';

interface QuickLauncherModalProps {
  connections: ConnectionProfile[];
  onSelect: (connection: ConnectionProfile) => void;
  onCreateNew: () => void;
  onClose: () => void;
}

export function QuickLauncherModal({
  connections,
  onSelect,
  onCreateNew,
  onClose,
}: QuickLauncherModalProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    return connections
      .filter((c) => {
        if (!query.trim()) return true;
        return (
          matchesTurkishSearch(c.name, query) ||
          matchesTurkishSearch(c.host, query) ||
          matchesTurkishSearch(c.group, query) ||
          matchesTurkishSearch(c.username, query) ||
          matchesTurkishSearch(c.protocol, query) ||
          c.tags.some((t) => matchesTurkishSearch(t, query))
        );
      })
      .sort((a, b) => compareTurkish(a.name, b.name));
  }, [connections, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => Math.min(prev + 1, Math.max(filtered.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter' && filtered[activeIndex]) {
      e.preventDefault();
      onSelect(filtered[activeIndex]);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[14vh] bg-slate-950/45 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-4 border-b border-slate-200 dark:border-slate-800">
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Hızlı bağlan... (sunucu adı, IP, klasör, ssh, rdp, ftp)"
            className="w-full h-13 text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden sm:inline-block px-1.5 py-0.5 text-[11px] font-mono text-slate-500 border border-slate-200 dark:border-slate-700 rounded">
            Esc
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto thin-scroll p-2">
          {filtered.length === 0 ? (
            <div className="py-10 px-4 text-center">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                “{query}” ile eşleşen bir bağlantı bulunamadı.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onCreateNew();
                }}
                className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Yeni Bağlantı Oluştur</span>
              </button>
            </div>
          ) : (
            <ul className="space-y-0.5">
              {filtered.map((item, idx) => {
                const active = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onSelect(item);
                        onClose();
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-slate-50'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                          {item.protocol === 'ssh' ? (
                            <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : item.protocol === 'ftp' ? (
                            <FolderSync className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                          ) : (
                            <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium truncate">{item.name}</div>
                          <div className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono tabular-nums">
                            {item.protocol.toUpperCase()} · {item.host}:{item.port} · {item.group}
                          </div>
                        </div>
                      </div>
                      {active && (
                        <span className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 shrink-0">
                          <CornerDownLeft className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-500 dark:text-slate-400">
          <span>↑ ↓ ile seç · Enter ile sekmede aç</span>
          <span>Kısayol: Alt+M / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
