// The page, as plain files in dist/. GAME_SERVER is where it finds its rooms
// (wss://…); left empty, it uses whatever server it was loaded from.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });
const out = await Bun.build({
  entrypoints: ['web/main.tsx'], outdir: 'dist', target: 'browser', minify: true,
  define: { GAME_SERVER: JSON.stringify(process.env.GAME_SERVER ?? '') },
});
if (!out.success) { console.error(out.logs); process.exit(1); }
// The styles and the script go inside the page: one request, then it runs.
const inline = (html: string, tag: string, body: string) => {
  if (!html.includes(tag)) throw new Error(`no ${tag} in index.html`);
  return html.replace(tag, () => body);
};
const js = (await out.outputs[0]!.text()).replaceAll('</script', '<\\/script');
const css = readFileSync('web/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n');
let html = readFileSync('web/index.html', 'utf8');
html = inline(html, '<link rel="stylesheet" href="style.css">', `<style>${css}</style>`);
html = inline(html, '<script type="module" src="main.js"></script>', `<script type="module">${js}</script>`);
const build = new Bun.CryptoHasher('sha256').update(html).digest('hex').slice(0, 16);
html = inline(html, '<meta charset="utf-8">', `<meta charset="utf-8">\n<meta name="build" content="${build}">`);
writeFileSync('dist/index.html', html);
writeFileSync('dist/build.txt', build);
const { start_url, ...here } = JSON.parse(readFileSync('web/manifest.webmanifest', 'utf8'));
writeFileSync('dist/here.webmanifest', JSON.stringify(here));
rmSync('dist/main.js');
for (const f of ['icon.svg', 'icon-192.png', 'icon-512.png', 'badge.png', 'manifest.webmanifest', 'archivo.woff2', 'worker.js']) cpSync(`web/${f}`, `dist/${f}`);
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB, ${(Bun.gzipSync(html).length / 1024).toFixed(0)} KB compressed`);
