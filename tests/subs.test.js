// node tests/subs.test.js
const assert = require('assert');
const S = require('../tizen/js/subs.js');

const nl = 'Ik weet niet wat je bedoelt, maar we moeten hier nu weg. Waarom heb je dat niet eerder gezegd? Het is te laat voor jullie. Kom, we gaan naar huis en dan zien we wel wat er gebeurt.';
assert.equal(S.detect(nl), 'nl');
assert.equal(S.detect("I don't know what you mean, but we have to get out of here. Why did you not tell me this before? It is too late for them and there is nothing we can do about it right now."), 'en');
assert.equal(S.detect('Ich weiß nicht, was du meinst, aber wir müssen jetzt weg. Warum hast du mir das nicht gesagt? Es ist zu spät für uns und ich kann nichts mehr für dich tun, das ist alles.'), 'de');
assert.equal(S.detect('Hallo daar.'), '', 'te weinig tekst');
assert.equal(S.detect('Tokyo Osaka Kyoto '.repeat(20)), '', 'geen bekende taal');

assert.equal(S.fromName('Track 1 - [Dutch]'), 'nl');
assert.equal(S.fromName('Forced'), '');

const cues = S.parse('\ufeff1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hallo</i>\r\ndaar\r\n\r\n2\r\n00:00:02,000 --> 00:00:04,000\r\n{\\an8}Boven\r\n\r\nrommel');
assert.deepEqual(cues, [{ s: 1500, e: 3000, t: 'Hallo\ndaar' }, { s: 2000, e: 4000, t: 'Boven' }]);
assert.equal(S.at(cues, 1000), '');
assert.equal(S.at(cues, 2500), 'Hallo\ndaar\nBoven');
assert.equal(S.at(cues, 3000), 'Boven');
assert.equal(S.parse('WEBVTT\n\n01:02.5 --> 01:03.250 line:0\nHoi')[0].s, 62500);

assert.deepEqual(S.title('NL | Inception (2010) [4K]'), { name: 'Inception', year: 2010 });
assert.deepEqual(S.title('4K-NL | The Lion King 2019'), { name: 'The Lion King', year: 2019 });
assert.deepEqual(S.title('Blade Runner 2049'), { name: 'Blade Runner 2049', year: 0 });
assert.deepEqual(S.title('NL| 1917', '2019-12-25'), { name: '1917', year: 2019 });
console.log('subs: alles goed');
