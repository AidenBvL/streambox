// node tests/mkv.test.js  (ondertitels.mkv: vier sporen, tweede ingepakt met zlib, alleen het derde met een taalcode)
const assert = require('assert'), fs = require('fs'), zlib = require('zlib');
global.Subs = require('../tizen/js/subs.js');
const Mkv = require('../tizen/js/mkv.js');

for (const level of [0, 1, 9]) for (const s of ['Hoi', 'ab'.repeat(3000), fs.readFileSync(__filename)])
  assert.ok(Buffer.from(Mkv.inflate(zlib.deflateSync(Buffer.from(s), { level }))).equals(Buffer.from(s)));

const file = fs.readFileSync(__dirname + '/ondertitels.mkv');
const reader = b => (from, n) => Promise.resolve(new Uint8Array(b.subarray(from, from + n)));
const langs = b => Mkv.subtitles(reader(b), []).then(l => l.map(t => t.lang));
(async () => {
  assert.deepEqual(await langs(file), ['en', 'nl', 'de', 'fr']);
  assert.deepEqual(await langs(Buffer.from('dit is geen mkv')), []);
  for (let n = 0; n < file.length; n += 97) await langs(file.subarray(0, n));   // afgekapt bestand: niet vastlopen of crashen
  console.log('mkv: alles goed');
})().catch(e => { console.error(e); process.exit(1); });
