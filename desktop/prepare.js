// Zet de webbestanden voor de Windows-app klaar in desktop/web
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(__dirname, 'web');

function copyDir(a, b) {
  fs.mkdirSync(b, { recursive: true });
  for (const f of fs.readdirSync(a)) {
    const s = path.join(a, f), d = path.join(b, f);
    if (fs.statSync(s).isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}
fs.rmSync(out, { recursive: true, force: true });
copyDir(path.join(root, 'mobile'), out);
fs.copyFileSync(path.join(root, 'tizen', 'js', 'api.js'), path.join(out, 'js', 'api.js'));
fs.copyFileSync(path.join(root, 'tizen', 'js', 'subs.js'), path.join(out, 'js', 'subs.js'));
fs.copyFileSync(path.join(root, 'tizen', 'js', 'storage.js'), path.join(out, 'js', 'storage.js'));
fs.copyFileSync(path.join(__dirname, 'desktop.js'), path.join(out, 'js', 'desktop.js'));
fs.copyFileSync(path.join(__dirname, 'desktop.css'), path.join(out, 'css', 'desktop.css'));
let hls = '';
try { hls = require.resolve('hls.js/dist/hls.min.js'); } catch (e) { /* zonder hls.js: alleen ingebouwde weergave */ }
if (hls) fs.copyFileSync(hls, path.join(out, 'js', 'hls.min.js'));

let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
html = html.replace('<link rel="stylesheet" href="css/mobile.css">',
  '<link rel="stylesheet" href="css/mobile.css">\n<link rel="stylesheet" href="css/desktop.css">');
html = html.replace('<html lang="nl">', '<html lang="nl" class="desktop">');
html = html.replace('<script src="js/mobile.js"></script>',
  (hls ? '<script src="js/hls.min.js"></script>\n' : '') + '<script src="js/desktop.js"></script>\n<script src="js/mobile.js"></script>');
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log('Webbestanden klaar in', out, hls ? '(met hls.js)' : '(zonder hls.js)');
