import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const serverBundle = path.join(rootDir, 'dist-server', 'server.cjs');
const binariesDir = path.join(rootDir, 'src-tauri', 'binaries');

function detectRustTargetTriple() {
  try {
    const info = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    const match = info.match(/^host:\s*(\S+)/m);
    if (match) return match[1].trim();
  } catch {
    // rustc yüklü değilse Node platform/arch değerlerinden türet
  }

  const { platform, arch } = process;
  if (platform === 'win32') {
    return arch === 'arm64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  }
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  }
  return arch === 'arm64' ? 'aarch64-unknown-linux-gnu' : 'x86_64-unknown-linux-gnu';
}

function tripleToPkgTarget(triple) {
  if (triple.includes('windows') && triple.includes('x86_64')) return 'node22-win-x64';
  if (triple.includes('windows') && triple.includes('aarch64')) return 'node22-win-arm64';
  if (triple.includes('linux') && triple.includes('x86_64')) return 'node22-linux-x64';
  if (triple.includes('linux') && triple.includes('aarch64')) return 'node22-linux-arm64';
  if (triple.includes('darwin') && triple.includes('aarch64')) return 'node22-macos-arm64';
  if (triple.includes('darwin') && triple.includes('x86_64')) return 'node22-macos-x64';
  throw new Error(`Desteklenmeyen hedef mimari: ${triple}`);
}

const targetTriple = process.env.TAURI_ENV_TARGET_TRIPLE || process.argv[2] || detectRustTargetTriple();
if (!/^[a-z0-9_-]+$/i.test(targetTriple)) {
  throw new Error(`Geçersiz hedef mimari adı: ${targetTriple}`);
}
const isWindows = targetTriple.includes('windows');
const pkgTarget = tripleToPkgTarget(targetTriple);
const outName = `fremote-server-${targetTriple}${isWindows ? '.exe' : ''}`;
const outPath = path.join(binariesDir, outName);

fs.mkdirSync(binariesDir, { recursive: true });

if (!fs.existsSync(serverBundle)) {
  console.log('dist-server/server.cjs bulunamadı, önce sunucu paketi oluşturuluyor...');
  execFileSync(process.execPath, [path.join(__dirname, 'build-server.mjs')], {
    stdio: 'inherit',
    cwd: rootDir,
  });
}

function findNpxCliJs() {
  const candidates = [];
  if (process.env.npm_execpath) {
    const npmBinDir = path.dirname(process.env.npm_execpath);
    candidates.push(path.join(npmBinDir, 'npx-cli.js'));
  }
  const nodeDir = path.dirname(process.execPath);
  candidates.push(path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npx-cli.js'));
  candidates.push(path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js'));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function runNpx(args) {
  const npxCli = findNpxCliJs();
  if (npxCli) {
    execFileSync(process.execPath, [npxCli, ...args], {
      stdio: 'inherit',
      cwd: rootDir,
    });
    return;
  }

  if (process.platform === 'win32') {
    const comspec = process.env.COMSPEC || 'cmd.exe';
    execFileSync(comspec, ['/d', '/s', '/c', 'npx.cmd', ...args], {
      stdio: 'inherit',
      cwd: rootDir,
    });
    return;
  }

  execFileSync('npx', args, {
    stdio: 'inherit',
    cwd: rootDir,
  });
}

console.log(`Tauri sidecar üretiliyor: ${outName} (${pkgTarget})`);
runNpx([
  '--yes',
  '@yao-pkg/pkg',
  serverBundle,
  '--target',
  pkgTarget,
  '--output',
  outPath,
  '--compress',
  'GZip',
]);

if (!isWindows && fs.existsSync(outPath)) {
  fs.chmodSync(outPath, 0o755);
}

console.log(`Sidecar hazır: src-tauri/binaries/${outName}`);
