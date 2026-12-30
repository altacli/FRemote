import React, { useState } from 'react';
import { Folder, FolderPlus, X } from 'lucide-react';
import { normalizeFolderPath } from '../utils/folderTree';

interface FolderModalProps {
  mode: 'create' | 'rename';
  initialParent?: string;
  initialPath?: string;
  existingFolders: string[];
  onSubmit: (nextPath: string, oldPath?: string) => void;
  onClose: () => void;
}

export function FolderModal({
  mode,
  initialParent = '',
  initialPath = '',
  existingFolders,
  onSubmit,
  onClose,
}: FolderModalProps) {
  const isRename = mode === 'rename';
  const normalizedInitial = normalizeFolderPath(initialPath);
  const initialSegments = normalizedInitial ? normalizedInitial.split('/') : [];
  const defaultName = isRename ? initialSegments[initialSegments.length - 1] ?? '' : '';
  const defaultParent = isRename
    ? initialSegments.slice(0, -1).join('/')
    : normalizeFolderPath(initialParent);

  const [name, setName] = useState(defaultName);
  const [parent, setParent] = useState(defaultParent);
  const [error, setError] = useState<string | null>(null);

  const selectableParents = existingFolders.filter((f) => {
    if (!isRename || !normalizedInitial) return true;
    // Prevent moving a folder inside itself
    return f !== normalizedInitial && !f.startsWith(`${normalizedInitial}/`);
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanedName = normalizeFolderPath(name);
    if (!cleanedName) {
      setError('Lütfen geçerli bir klasör adı girin.');
      return;
    }

    const fullPath = parent
      ? normalizeFolderPath(`${parent}/${cleanedName}`)
      : cleanedName;

    if (!fullPath) {
      setError('Klasör yolu oluşturulamadı.');
      return;
    }

    onSubmit(fullPath, isRename ? normalizedInitial : undefined);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            {isRename ? (
              <Folder className="w-4 h-4 text-slate-500" />
            ) : (
              <FolderPlus className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            )}
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {isRename ? 'Klasörü Yeniden Adlandır' : 'Yeni Klasör / Grup'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label
              htmlFor="folder-parent"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Üst Klasör (İsteğe bağlı)
            </label>
            <select
              id="folder-parent"
              value={parent}
              onChange={(e) => setParent(e.target.value)}
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="">Ana Dizin (Kök)</option>
              {selectableParents.map((f) => (
                <option key={f} value={f}>
                  {f.replace(/\//g, ' / ')}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="folder-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Klasör Adı
            </label>
            <input
              id="folder-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Örn: Üretim Sunucuları"
              className="w-full h-10 px-3 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              Alt klasör için <span className="font-mono">/</span> kullanabilirsiniz (örn:{' '}
              <span className="font-mono">İstanbul/Web</span>).
            </p>
          </div>

          {name.trim() && (
            <div className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 font-mono truncate">
              Yol:{' '}
              {(parent ? `${parent}/${normalizeFolderPath(name)}` : normalizeFolderPath(name)).replace(
                /\//g,
                ' / '
              )}
            </div>
          )}

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 rounded-lg">
              {error}
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            Vazgeç
          </button>
          <button
            type="submit"
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
          >
            {isRename ? 'Kaydet' : 'Klasör Oluştur'}
          </button>
        </div>
      </form>
    </div>
  );
}
