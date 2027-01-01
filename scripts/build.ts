// The page, as plain files in dist/. GAME_SERVER is where it finds its rooms
// (wss://…); left empty, it uses whatever server it was loaded from.
import { cpSync, mkdirSync, rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
const out = await Bun.build({
  entrypoints: ['web/main.tsx'], outdir: 'dist', target: 'browser', minify: true,
  define: { GAME_SERVER: JSON.stringify(process.env.GAME_SERVER ?? '') },
});
if (!out.success) { console.error(out.logs); process.exit(1); }
for (const f of ['index.html', 'style.css', 'icon.svg']) cpSync(`web/${f}`, `dist/${f}`);
cpSync('node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2', 'dist/archivo.woff2');
console.log(`dist/main.js ${(out.outputs[0]!.size / 1024).toFixed(0)} KB`);
