# FRemote — Tauri 2.0 Taşınabilir Masaüstü Derleme Rehberi

Bu proje, **Tauri 2.0 (Rust)** ile sarılarak Windows (`.exe`), Linux (`.AppImage`) ve macOS (`.dmg`) için kurulumsuz taşınabilir masaüstü uygulaması olarak derlenecek şekilde hazırlandı. Gömülü yerel SSH/SFTP/RDP köprü servisi (`fremote-server`) yalnızca `127.0.0.1` (yerel döngü) arayüzünde, rastgele boş bir portta açılır ve uygulama kapatıldığında otomatik olarak sonlandırılır.

## Gereksinimler

Tüm platformlarda:
- **Node.js 22+** (`node -v`)
- **Rust stable** (`https://rustup.rs` üzerinden)

Platforma özel ek gereksinimler:
- **Windows:** Visual Studio Build Tools ("C++ ile masaüstü geliştirme") ve WebView2 (Windows 10/11'de genellikle kurulu gelir).
- **Linux (Ubuntu/Debian):**
  ```bash
  sudo apt-get update
  sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
  ```
- **macOS:** Xcode Command Line Tools (`xcode-select --install`).

## Tek Komutla Taşınabilir Derleme

```bash
npm install --legacy-peer-deps
npm run tauri:portable
```

Bu komut sırasıyla:
1. `vite build` ile arayüzü ve IronRDP WebAssembly dosyasını `dist/` klasörüne derler.
2. `scripts/build-server.mjs` ile SSH, gömülü SFTP ve RDP köprüsünü tek dosyada (`dist-server/server.cjs`) paketler.
3. `scripts/build-sidecar.mjs` ile platformunuza özel bağımsız `src-tauri/binaries/fremote-server-<target>[.exe]` dosyasını üretir.
4. `tauri build` ile masaüstü yürütülebilir dosyasını ve taşınabilir paketleri oluşturur.

## Çıktı Konumları

- **Windows (kurulumsuz .exe):** `src-tauri/target/release/fremote.exe` (yanında `portable.mode` boş dosyası oluşturursanız yedekler doğrudan `FRemote-Backups/` klasörüne kaydedilir.)
- **Windows (kurulum dosyası):** `src-tauri/target/release/bundle/nsis/`
- **Linux (kurulumsuz .AppImage):** `src-tauri/target/release/bundle/appimage/`
- **macOS (.dmg):** `src-tauri/target/release/bundle/dmg/`

## Otomatik Çok Platformlu Derleme (GitHub Actions)

Depo kökünde `.github/workflows/build-desktop.yml` hazırdır. `v*` etiketi (ör. `git tag v1.0.0 && git push --tags`) gönderdiğinizde veya GitHub Actions sekmesinden manuel tetiklediğinizde Windows `.exe`, Linux `.AppImage` ve macOS `.dmg` çıktıları otomatik olarak üretilir.

## Geliştirme Modu

İki ayrı terminal kullanmak yerine:
```bash
npm run tauri:dev
```
komutu yerel geliştirme sunucusunu ve Tauri penceresini birlikte başlatır.

## Güvenlik Notları

- Masaüstü köprüsü yalnızca `127.0.0.1` üzerinde rastgele boş bir portta dinler; yerel ağa açık değildir.
- WebView sıkı içerik güvenlik politikası (CSP) ve `127.0.0.1` gezinme kısıtlaması ile çalışır.
- Tauri yetki dosyası (`src-tauri/capabilities/default.json`) yalnızca paketlenmiş `fremote-server` yan sürecine en az yetkiyle izin verir.
- Şifre kasası parolaları ve sunucu bilgileri yalnızca cihazınızda `AES-256-GCM` ile şifrelenir; `.AppImage` gibi salt okunur paketlerde yedekler kullanıcı uygulama veri klasörüne yazılır.
