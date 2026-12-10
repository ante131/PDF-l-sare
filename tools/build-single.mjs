import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const html = read('index.html');
const appJs = read('app.js');
const css = read('styles.css');
const pdfJs = read('vendor/pdf.js');
const pdfLib = read('vendor/pdf-lib.min.js');
const jszip = read('vendor/jszip.min.js');
const pdfWorker = read('vendor/pdf.worker.js');

const version = (appJs.match(/APP_VERSION = '([^']+)'/) || [])[1] || '1.0.0';

const escJs = (s) => s.replace(/<\/script/gi, '<\\/script');
const escCss = (s) => s.replace(/<\/style/gi, '<\\/style');

const out = html
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>\n${escCss(css)}\n</style>`)
  .replace(/<script src="vendor\/pdf\.js[^"]*"><\/script>/, () => `<script>\n${escJs(pdfJs)}\n</script>`)
  .replace(/<script src="vendor\/pdf-lib\.min\.js[^"]*"><\/script>/, () => `<script>\n${escJs(pdfLib)}\n</script>`)
  .replace(/<script src="vendor\/jszip\.min\.js[^"]*"><\/script>/, () => `<script>\n${escJs(jszip)}\n</script>`)
  .replace(/<script src="app\.js[^"]*"><\/script>/, () => `<script>\n${escJs(pdfWorker)}\n</script>\n<script>\n${escJs(appJs)}\n</script>`)
  .replace(/<title>[^<]*<\/title>/, () => `<title>PDF-läsare v${version} (enkel fil)</title>`);

if (out.includes('vendor/pdf.js?') || out.includes('app.js?') || out.includes('styles.css?') || out.includes('pdf-lib.min.js?') || out.includes('jszip.min.js?')) {
  throw new Error('Inlining misslyckades — kontrollera index.html');
}

writeFileSync(join(root, 'pdf-lasare.html'), out);
writeFileSync(join(root, `pdf-lasare-v${version}.html`), out);
console.log(`Skapade pdf-lasare.html + pdf-lasare-v${version}.html, ${(out.length / 1024 / 1024).toFixed(2)} MB`);
