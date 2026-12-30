import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist-server');
const outFile = path.join(outDir, 'server.cjs');

fs.mkdirSync(outDir, { recursive: true });

// Üretim masaüstü sidecar paketinde Vite geliştirme sunucusunu tamamen dışla
// (böylece pkg gereksiz yere node_modules/vite taramaz ve derleme uyarıları temizlenir).
const stubVitePlugin = {
  name: 'stub-vite-for-desktop',
  setup(build) {
    build.onResolve({ filter: /^vite$/ }, () => ({
      path: 'vite',
      namespace: 'vite-stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'vite-stub' }, () => ({
      contents:
        'export async function createServer() { throw new Error("Vite yalnızca geliştirme modunda kullanılır."); }',
      loader: 'js',
    }));
  },
};

await esbuild.build({
  entryPoints: [path.join(rootDir, 'server.ts')],
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  outfile: outFile,
  sourcemap: false,
  minify: true,
  plugins: [stubVitePlugin],
  define: {
    'import.meta.url': '__fremoteMetaUrl',
  },
  banner: {
    js: 'const __fremoteMetaUrl = require("url").pathToFileURL(__filename).href;',
  },
  external: [
    'lightningcss',
    'cpu-features',
    './crypto/build/Release/sshcrypto.node',
    'sshcrypto.node',
    'bufferutil',
    'utf-8-validate',
  ],
  logLevel: 'info',
});

const stat = fs.statSync(outFile);
console.log(`Sunucu paketi hazır: dist-server/server.cjs (${(stat.size / 1024).toFixed(1)} KB)`);
