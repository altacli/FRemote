import { useEffect, useState } from 'react';
import { Check, Lock, ShieldCheck } from 'lucide-react';
import type { TurkishKeyboardLayout, VaultSettings } from '../types/connection';
import { TURKISH_KEYBOARD_LAYOUTS } from '../utils/turkish';

interface SecuritySettingsViewProps {
  settings: VaultSettings;
  onUpdateSettings: (next: VaultSettings) => void;
  onLockVault: () => void;
}

export function SecuritySettingsView({
  settings,
  onUpdateSettings,
  onLockVault,
}: SecuritySettingsViewProps) {
  const [autoLockMinutes, setAutoLockMinutes] = useState<number>(settings.autoLockMinutes);
  const [guacInput, setGuacInput] = useState<string>(settings.defaultGuacamoleUrl);
  const [keyboardLayout, setKeyboardLayout] = useState<TurkishKeyboardLayout>(
    settings.defaultKeyboardLayout
  );
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setAutoLockMinutes(settings.autoLockMinutes);
    setGuacInput(settings.defaultGuacamoleUrl);
    setKeyboardLayout(settings.defaultKeyboardLayout);
  }, [settings.autoLockMinutes, settings.defaultGuacamoleUrl, settings.defaultKeyboardLayout]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      ...settings,
      autoLockMinutes,
      defaultGuacamoleUrl: guacInput.trim(),
      defaultKeyboardLayout: keyboardLayout,
    });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <div className="h-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Güvenlik Ayarları
            </h1>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Otomatik kilit süresi, varsayılan uzak masaüstü ağ geçidi ve klavye tercihleri.
            </p>
          </div>
          <button
            type="button"
            onClick={onLockVault}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Oturumu Şimdi Kilitle</span>
          </button>
        </div>

        <form
          onSubmit={handleSave}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Oturum ve Bağlantı Güvenliği
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Otomatik Kilit Süresi
              </label>
              <select
                value={autoLockMinutes}
                onChange={(e) => setAutoLockMinutes(Number(e.target.value))}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value={5}>5 dakika hareketsizlikte kilitle</option>
                <option value={15}>15 dakika hareketsizlikte kilitle</option>
                <option value={30}>30 dakika hareketsizlikte kilitle</option>
                <option value={60}>1 saat hareketsizlikte kilitle</option>
                <option value={0}>Devre dışı</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Varsayılan RDP Klavye Düzeni
              </label>
              <select
                value={keyboardLayout}
                onChange={(e) => setKeyboardLayout(e.target.value as TurkishKeyboardLayout)}
                className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {TURKISH_KEYBOARD_LAYOUTS.map((layout) => (
                  <option key={layout.id} value={layout.id}>
                    {layout.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Varsayılan RDP Ağ Geçidi (Guacamole Adresi)
            </label>
            <input
              type="url"
              value={guacInput}
              onChange={(e) => setGuacInput(e.target.value)}
              placeholder="https://rdp.sirket.com"
              className="w-full h-10 px-3 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              İsteğe bağlıdır. Belirttiğinizde harici ağ geçidi kullanan RDP profilleri için varsayılan adres olarak önerilir.
            </p>
          </div>

          <div className="pt-2 flex items-center justify-end gap-3">
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                <Check className="w-3.5 h-3.5" />
                Ayarlar kaydedildi
              </span>
            )}
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
            >
              Ayarları Kaydet
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
