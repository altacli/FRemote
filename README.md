# FRemote

**FRemote**, açık kaynak bileşenlerle geliştirilmiş; tek pencerede **RDP**, **SSH / SFTP** ve **FTP / FTPS** bağlantılarını yöneten, Türkçe karakter ve klavye tam destekli, sekmeli bir uzak bağlantı ve parola yöneticisidir.

Tüm bağlantı profilleri ve parolalar cihazınızda şifrelenerek saklanır; dış sunuculara telemetri veya kullanım verisi gönderilmez.

## Öne Çıkan Özellikler

### Protokoller & Oturum Yönetimi
- **RDP (Uzak Masaüstü):** `ironrdp-wasm` (Rust/WebAssembly) ve yerel `/ws/rdp` RDCleanPath köprüsü üzerinden sekme içi canlı ekran, dinamik çözünürlük/ölçekleme (`Sığdır`, `Tam Kapla`, `1:1`), tam ekran modu, pano ve dosya aktarımı, `Ctrl+Alt+Del` gönderimi ve Türkçe klavye desteği (`Türkçe Q`, `Türkçe F`, `İngilizce US`).
- **SSH & Gömülü SFTP:** `ssh2` ve `xterm.js` tabanlı UTF-8 Türkçe terminal, şifre veya özel anahtar (private key) ile kimlik doğrulama, hızlı komutlar, sürükle-bırak dosya yükleme ve aynı sekme içinde açılabilen SFTP dosya yöneticisi.
- **FTP / FTPS:** `basic-ftp` tabanlı ayrı sekmede çalışan dosya gezgini (Düz FTP, Explicit FTPS ve Implicit FTPS desteği; listeleme, yükleme, indirme, klasör oluşturma, yeniden adlandırma ve silme).

### Masaüstü Menü Çubuğu & Araçlar
- **Dosya:** Yeni bağlantı/klasör, bağlantı dosyası açma (`.vault.json` veya `mRemoteNG XML`), kaydetme, farklı kaydetme, aktif bağlantıyı yeniden adlandırma/çoğaltma/silme, tüm açık bağlantıları yeniden bağlama, içe/dışa aktarma ve güvenli kilitleme.
- **Görünüm:** Hızlı Bağlan Paneli, Bağlantılar Paneli aç/kapat, **Password Manager**, **Güvenlik Ayarları**, **Yedekleme ve Geri Yükleme**, Bildirimler geçmişi, aktif RDP oturumundan PNG ekran görüntüsü alma, Şuraya Git menüsü, düzen sıfırlama, araç çubuklarını kilitleme, Hızlı Bağlan Çubuğu, Çoklu SSH Komut Çubuğu ve tam ekran (`F11`).
- **Araçlar:**
  - SSH Dosya Aktarımı (SFTP seçici)
  - FTP / FTPS Bağlantısı
  - **Port Tarayıcı** (tek seferde en fazla 64 TCP portu, yaygın servis preset'leri ve açık porttan tek tıkla bağlantı ekleme)
  - **Güçlü Parola Üretici** (12–40 karakter arası rastgele parola üretimi ve kopyalama)
  - **Sistem Sağlık Kontrolü** (köprü servisleri, WASM motoru, Web Crypto, yerel kasa ve yedek klasörü durumu)
  - **Bileşen Kontrolü**
- **Yardım:** Klavye kısayolları (`F1`), Mimari & Açık Kaynak Lisans özeti, sürüm bilgisi ve Hakkında.

### Ayrılmış Yönetim Ekranları
- **Password Manager:** Kayıtlı kimlik bilgilerini görüntüleme/gizleme, 20 sn otomatik pano temizlemeli kopyalama, düzenleme ve ana parola değiştirme.
- **Güvenlik Ayarları:** Otomatik kilit süresi, varsayılan RDP klavye düzeni ve isteğe bağlı varsayılan RDP ağ geçidi (Guacamole) ayarları.
- **Yedekleme ve Geri Yükleme Merkezi:** Sunucu diski ve tarayıcı anlık görüntüleri, zamanlanmış otomatik şifreli yedekleme, `.vault.json` konum seçerek yedekleme/geri yükleme ve **mRemoteNG XML** içe aktarma.

### Bağlantı Ağacı & Kullanılabilirlik
- İç içe klasör desteği, Türkçe alfabetik (`tr-TR`) sıralama ve arama.
- Klasör ve bağlantılar için sürükle-bırak taşıma ve sağ tık bağlam menüsü.
- Açık / koyu tema desteği.
- Aynı anda birden fazla açık SSH sekmesine komut gönderen **Çoklu SSH Çubuğu**.

## Klavye Kısayolları

| Kısayol | İşlev |
| --- | --- |
| `Ctrl+N` | Yeni bağlantı oluştur |
| `Ctrl+Shift+N` | Yeni klasör oluştur |
| `Ctrl+O` | Bağlantı dosyası aç (`.vault.json` / mRemoteNG `.xml`) |
| `Ctrl+S` | Şifreli bağlantıları kaydet ve yedekle |
| `Ctrl+Shift+S` | Bağlantı dosyasını farklı konuma kaydet |
| `Alt+M` / `Ctrl+K` | Hızlı bağlantı arama penceresi |
| `F11` | Tam ekran aç / kapat |
| `F1` | Yardım ve klavye kısayolları |
| `Esc` | Açık pencere veya menüyü kapat |

> Kısayollar aktif bir SSH terminali içindeyken terminal kullanımını etkilememek için devre dışı bırakılır.

## Kurulum ve Çalıştırma (Web / Geliştirme)

**Gereksinimler:** Node.js 22+

```bash
npm install --legacy-peer-deps
npm run dev
```

Varsayılan olarak geliştirme sunucusu `http://localhost:3000` adresinde başlar.

### Üretim Derlemesi ve Kontroller

```bash
npm run lint          # TypeScript doğrulaması
npm run build         # Vite istemci derlemesi (dist/)
npm run build:server  # Node.js köprü paketi (dist-server/server.cjs)
```

## Masaüstü Uygulaması Derleme (Tauri 2.0)

Windows (`.exe`), Linux (`.AppImage`) ve macOS (`.dmg`) paketleri için ayrıntılı adımlar **[DESKTOP_BUILD.md](./DESKTOP_BUILD.md)** dosyasında yer almaktadır.

```bash
npm install --legacy-peer-deps
npm run tauri:portable
```

## Güvenlik ve Gizlilik Mimarisi

- **Şifreli Saklama:** Tüm bağlantı profilleri ve parolalar Web Crypto API ile **PBKDF2-SHA256** ve **AES-256-GCM** kullanılarak yalnızca kullanıcının cihazında şifrelenir.
- **Yerel Köprü Güvenliği:** `/api/port-scan` ve diğer yerel uçlar aynı kaynak doğrulaması (`Origin`) uygular; geçersiz ve meta-veri adresleri (`169.254.169.254` vb.) engellenir ve taramalar en fazla 64 TCP portu ile sınırlandırılır.
- **Kabuk Komutu Yok:** Port kontrolü ve bağlantı testleri kabuk komutu çalıştırmadan doğrudan zaman aşımlı soketlerle gerçekleştirilir.
- **Sıfır Telemetri:** Uygulama dış sunuculara otomatik güncelleme sorgusu veya kullanım verisi göndermez.
- **Masaüstü İzolasyonu:** Tauri 2.0 masaüstü sürümünde gömülü köprü yalnızca `127.0.0.1` yerel arayüzünde çalışır ve uygulama kapatıldığında otomatik sonlandırılır.

## Proje Yapısı

```text
├── server.ts                    # Express + WebSocket köprüsü (/ws/rdp, /ws/ssh, /ws/ftp, /api/*)
├── rdcleanpath.ts               # RDP RDCleanPath v1 protokol yardımcısı
├── src/
│   ├── App.tsx                  # Ana sekmeli çalışma alanı, menü ve kısayol yönetimi
│   ├── components/
│   │   ├── AppMenuBar.tsx       # Dosya / Görünüm / Araçlar / Yardım menü çubuğu
│   │   ├── ConnectionTreeSidebar.tsx # Sürükle-bırak klasör ağacı ve protokol filtreleme
│   │   ├── RdpSessionView.tsx   # IronRDP WASM canlı RDP oturumu
│   │   ├── SshTerminalView.tsx  # xterm.js + gömülü SFTP SSH oturumu
│   │   ├── FtpSessionView.tsx   # FTP / FTPS dosya gezgini
│   │   ├── VaultManagerView.tsx # Password Manager (kayıtlı kimlik bilgileri & ana parola)
│   │   ├── SecuritySettingsView.tsx # Güvenlik Ayarları
│   │   ├── BackupCenterView.tsx # Yedekleme ve Geri Yükleme Merkezi
│   │   ├── ToolModals.tsx       # Port Tarayıcı, Parola Üretici, Sağlık/Bileşen Kontrolü vb.
│   │   └── ArchitectureView.tsx # Mimari ve açık kaynak lisans özeti
│   ├── types/                   # TypeScript veri tipleri
│   └── utils/                   # Şifreleme, yedekleme, mRemoteNG XML içe aktarma, Türkçe yardımcılar
├── src-tauri/                   # Tauri 2.0 Rust masaüstü kabuğu ve yapılandırması
├── scripts/                     # Sunucu ve sidecar derleme betikleri
└── DESKTOP_BUILD.md             # Ayrıntılı masaüstü derleme rehberi
```

## Kullanılan Açık Kaynak Bileşenler ve Lisanslar

| Katman | Bileşen | Lisans |
| --- | --- | --- |
| Arayüz | React 19, TypeScript, Tailwind CSS, Lucide Icons | MIT |
| RDP Motoru | IronRDP WASM (Rust) | MIT / Apache 2.0 |
| SSH & SFTP | xterm.js, ssh2, ws | MIT |
| FTP / FTPS | basic-ftp, ws | MIT |
| Şifreleme | Web Crypto API (AES-256-GCM + PBKDF2-SHA256) | W3C Standart |
| Masaüstü Paketleme | Tauri 2.0 (Rust) | MIT / Apache 2.0 |
