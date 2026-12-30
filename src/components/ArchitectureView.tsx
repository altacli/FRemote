import { FolderSync, Monitor, Shield, Terminal } from 'lucide-react';

const TECH_STACK_ROWS = [
  {
    layer: 'Arayüz & Sekmeli Çalışma Alanı',
    choice: 'React 19 + TypeScript + Tailwind CSS',
    license: 'MIT',
    role: 'Açık/koyu temalı, sekmeli, sürükle-bırak klasör ağaçlı ve Türkçe (tr-TR) sıralama/arama destekli arayüz.',
  },
  {
    layer: 'RDP Uzak Masaüstü',
    choice: 'IronRDP WASM (Rust) + RDCleanPath Proxy',
    license: 'MIT / Apache 2.0',
    role: 'Tarayıcı/masaüstü sekmesi içinde canlı HTML5 canvas RDP oturumu, ölçekleme ve Türkçe klavye desteği.',
  },
  {
    layer: 'SSH & SFTP Motoru',
    choice: 'xterm.js + ssh2 + ws (Node.js)',
    license: 'MIT',
    role: 'WebSocket üzerinden canlı UTF-8 Türkçe terminal ve oturum içi SFTP dosya yöneticisi.',
  },
  {
    layer: 'FTP / FTPS İstemcisi',
    choice: 'basic-ftp + ws (Node.js)',
    license: 'MIT',
    role: 'Ayrı sekmede çalışan FTP ve Explicit/Implicit FTPS dosya gezgini (listeleme, yükleme, indirme, klasör, adlandırma, silme).',
  },
  {
    layer: 'Password Manager',
    choice: 'Web Crypto API (AES-256-GCM + PBKDF2)',
    license: 'W3C Standart',
    role: 'Parolaların cihazda şifrelenmesi, diskte kalıcı şifreli zarf kaydı ve .vault.json yedekleme/geri yükleme.',
  },
  {
    layer: 'Masaüstü Paketleme',
    choice: 'Tauri 2.0 (Rust) + Yerel Sidecar',
    license: 'MIT / Apache 2.0',
    role: 'Windows (.exe), macOS (.dmg) ve Linux (.AppImage) için taşınabilir masaüstü uygulaması derlemesi.',
  },
];

export function ArchitectureView() {
  return (
    <div className="h-full overflow-y-auto thin-scroll bg-slate-50 dark:bg-slate-950 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Mimari & Açık Kaynak Lisans Özeti
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600 dark:text-slate-400 max-w-3xl">
            FRemote; ticari lisans ücreti gerektirmeyen açık kaynak bileşenlerle derlenmiş, tek pencerede <strong>RDP</strong>, <strong>SSH / SFTP</strong> ve <strong>FTP / FTPS</strong> bağlantılarını yöneten sekmeli bir uzak erişim ve parola yöneticisidir.
          </p>
        </div>

        {/* Uygulama Bileşen Özeti */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <Monitor className="w-5 h-5 text-blue-600 dark:text-blue-400 mb-2.5" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              RDP Oturumları
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              <code className="font-mono">ironrdp-wasm</code> ve <code className="font-mono">/ws/rdp</code> köprüsü ile sekme içi canlı masaüstü ve Türkçe klavye.
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <Terminal className="w-5 h-5 text-emerald-600 dark:text-emerald-400 mb-2.5" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              SSH & SFTP
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              <code className="font-mono">ssh2</code> ve <code className="font-mono">xterm.js</code> ile UTF-8 terminal ve aynı sekmede SFTP dosya paneli.
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <FolderSync className="w-5 h-5 text-amber-600 dark:text-amber-400 mb-2.5" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              FTP / FTPS
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              <code className="font-mono">basic-ftp</code> ve <code className="font-mono">/ws/ftp</code> köprüsü ile doğrudan yükleme, indirme ve klasör yönetimi.
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
            <Shield className="w-5 h-5 text-slate-700 dark:text-slate-300 mb-2.5" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Password Manager
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Yerel şifreli depolama, otomatik/manuel yedekleme, mRemoteNG XML ve MobaXterm içe aktarma.
            </p>
          </div>
        </div>

        {/* Açık Kaynak Teknoloji Yığını ve Lisanslar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Kullanılan Açık Kaynak Bileşenler ve Lisanslar
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-6 font-medium">Katman</th>
                  <th className="py-2.5 px-4 font-medium">Bileşen</th>
                  <th className="py-2.5 px-4 font-medium">Lisans</th>
                  <th className="py-2.5 px-6 font-medium">Görev</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {TECH_STACK_ROWS.map((row) => (
                  <tr key={row.layer}>
                    <td className="py-3 px-6 text-xs font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.layer}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-slate-700 dark:text-slate-300">
                      {row.choice}
                    </td>
                    <td className="py-3 px-4 text-xs text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap">
                      {row.license}
                    </td>
                    <td className="py-3 px-6 text-xs text-slate-600 dark:text-slate-400">
                      {row.role}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
