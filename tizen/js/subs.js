/*
 * Ondertitels, gedeeld door alle versies (tv, iPhone, Windows, Mac):
 * - taal herkennen aan de tekst of aan de naam van een spoor
 * - tijdelijke ondertitels online zoeken en inlezen (nergens bewaard)
 */
var Subs = (function () {
  var NAMES = { nl: 'Nederlands', en: 'Engels', de: 'Duits', fr: 'Frans', es: 'Spaans', it: 'Italiaans', pt: 'Portugees',
    tr: 'Turks', pl: 'Pools', sv: 'Zweeds', da: 'Deens', no: 'Noors', fi: 'Fins', ro: 'Roemeens', ar: 'Arabisch', he: 'Hebreeuws',
    ru: 'Russisch', el: 'Grieks' };

  /* ---------------- taal herkennen ---------------- */
  // veelgebruikte woordjes per taal; het gaat om de woorden die de andere talen níet hebben
  var WORDS = {
    nl: 'de het een ik je niet dat is en van wat zijn we ze hij voor met maar die er heb ben naar mijn jij u om ook nog wel hebben moet weet deze kan goed hier waar geen dit iets waarom misschien jullie',
    en: 'the you to and it of that is in what this for my have your not be on are with do know was can like we just here there they she him about think would want right come get out his',
    de: 'ich sie das ist du nicht die und es der wir zu ein er in mir mit was wie den auf mich dass so haben hier eine wenn bin ja von dir war noch habe sind aber nur auch kann uns sein warum',
    fr: 'je de est pas le vous la tu que un il et les on ne ce une des en pour moi qui nous dans mais bien elle plus avec suis avez faire tout votre être cette oui sais ici où',
    es: 'que no de la el es en lo un por qué me una te los se con para mi está si bien pero yo eso las su tu del al como le esto todo muy aquí más ser hay estoy usted',
    it: 'che non di è la il un per sono ho mi una ti si lo ma con cosa se hai no questo come bene qui tu del le mio sei più perché anche gli della io era tutto ci abbiamo quando',
    pt: 'que não de um para eu uma se com está do isso me por você os bem em ele foi mas tem da no aqui meu como sim vai muito nós ela seu mais ser são estou tudo fazer agora então',
    tr: 'bir bu ne ve için ben sen çok o değil evet hayır var mı mi ama da de beni seni şey daha gibi kadar bana sana iyi yok nasıl neden burada olarak biz onu benim senin şimdi tamam',
    pl: 'nie to się w na że co jest z do tak jak mnie za ale o ty ja go czy jestem mam tu ci dla wiem są był już dobrze tego może tylko masz przez pan jego kiedy gdzie',
    sv: 'jag det är du inte att en och har vi på i för han vad med som ett om dig mig kan men var här den så ska vill nu till hon från måste bara vet varför honom någon',
    da: 'jeg det er du ikke at en og har vi på i til han hvad med den for der mig dig kan så som var de skal vil være af hun nu nej fra hvor hvorfor også noget bare ved godt',
    no: 'jeg det er du ikke at en og har vi på i til han hva med den for som meg deg kan så var de skal vil være av hun nå nei fra hvor hvorfor også noe bare vet bra',
    fi: 'on ei se ja hän en minä sinä mitä että olen ole oli mutta niin tämä kun hyvä minun sinun kuin olet voi nyt hei kyllä miksi täällä sitä mikä missä vain jos he me',
    ro: 'nu să de o și că la ce este un în pe te mă am mai cu asta pentru eu ai fi din dar sunt bine e se ne aici ca vă tu lui cum acum doar știu sa vreau'
  };
  var SCRIPTS = [['ar', /[\u0600-\u06ff]/g], ['he', /[\u0590-\u05ff]/g], ['ru', /[\u0400-\u04ff]/g], ['el', /[\u0370-\u03ff]/g]];
  var sets = null;

  // geeft een taalcode ('nl') of '' zolang er te weinig tekst is om zeker te zijn
  function detect(text) {
    text = String(text || '').toLowerCase().replace(/<[^>]*>|\{[^}]*\}/g, ' ').replace(/[’`]/g, "'");
    for (var i = 0; i < SCRIPTS.length; i++) {
      // shortcut: elk Cyrillisch schrift heet hier Russisch, uitbreiden als Oekraïens/Bulgaars nodig is
      if ((text.match(SCRIPTS[i][1]) || []).length > 25) return SCRIPTS[i][0];
    }
    if (!sets) {
      sets = {};
      for (var l in WORDS) { sets[l] = {}; WORDS[l].split(' ').forEach(function (w) { sets[l][w] = 1; }); }
    }
    var words = text.split(/[^a-z\u00df-\u00f6\u00f8-\u017f\u0219\u021b]+/).filter(Boolean);
    if (words.length < 25) return '';
    var best = '', b = 0, second = 0;
    for (var k in sets) {
      var n = 0;
      for (var j = 0; j < words.length; j++) if (sets[k].hasOwnProperty(words[j])) n++;
      if (n > b) { second = b; b = n; best = k; } else if (n > second) second = n;
    }
    return b >= 8 && b >= words.length * 0.2 && b >= second * 1.2 ? best : '';
  }

  // "Dutch (SDH)", "Track 1 - [Dutch]", "Nederlands" -> 'nl'
  var BYNAME = [['nl', /dutch|nederlands|vlaams|flemish|\b(nl|dut|nld)\b/i], ['en', /english|engels|\b(en|eng)\b/i], ['de', /german|deutsch|duits/i],
    ['fr', /french|fran[cç]ais|frans\b/i], ['es', /spanish|espa[nñ]ol|spaans/i], ['it', /italian/i], ['pt', /portug/i], ['tr', /turkish|t[uü]rk[cç]e|turks/i],
    ['pl', /polish|polski|pools/i], ['sv', /swedish|svenska|zweeds/i], ['da', /danish|dansk|deens/i], ['no', /norwegian|norsk|noors/i],
    ['fi', /finnish|suomi|fins\b/i], ['ro', /romanian|rom[aâ]n|roemeens/i], ['ar', /arabic|arabisch/i], ['he', /hebrew/i], ['ru', /russian|russisch/i], ['el', /greek|grieks/i]];
  function fromName(s) {
    for (var i = 0; i < BYNAME.length; i++) if (BYNAME[i][1].test(s || '')) return BYNAME[i][0];
    return '';
  }

  /* ---------------- inlezen (.srt / .vtt) ---------------- */
  function time(h, m, s, ms) { return ((+(h || 0) * 60 + +m) * 60 + +s) * 1000 + +(ms + '00').slice(0, 3); }
  function parse(text) {
    var out = [];
    String(text || '').replace(/\r/g, '').split(/\n\s*\n/).forEach(function (block) {
      var m = block.match(/(?:(\d+):)?(\d+):(\d+)[,.](\d+)\s*-->\s*(?:(\d+):)?(\d+):(\d+)[,.](\d+)[^\n]*\n([\s\S]+)/);
      if (!m) return;
      var t = m[9].replace(/<[^>]*>|\{\\[^}]*\}/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
      if (t) out.push({ s: time(m[1], m[2], m[3], m[4]), e: time(m[5], m[6], m[7], m[8]), t: t });
    });
    return out.sort(function (a, b) { return a.s - b.s; });
  }
  // de tekst die op dit moment (ms) in beeld hoort
  function at(cues, ms) {
    var r = [];
    for (var i = 0; i < cues.length && cues[i].s <= ms; i++) if (cues[i].e > ms) r.push(cues[i].t);
    return r.join('\n');
  }

  /* ---------------- online zoeken ---------------- */
  // Openbare Stremio-diensten: Cinemeta (titel -> IMDb-nummer) en OpenSubtitles v3. Geen account of sleutel nodig.
  var META = 'https://v3-cinemeta.strem.io/catalog/', SUBS = 'https://opensubtitles-v3.strem.io/subtitles/';
  var CODES = { dut: 'nl', nld: 'nl', eng: 'en' };

  function simple(s) {
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return s.replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // "NL | Inception (2010) [4K]" -> {name: 'Inception', year: 2010}
  function title(name, year) {
    var s = String(name || '').replace(/^\s*(?:[\[(|┃]?\s*(?:(?:4K-)?[A-Z]{2,4}|4K)\s*[\])|┃:]+\s*|(?:[A-Z]{2,3}|4K)\s+-\s+)+/, '');
    var m = s.match(/[(\[]((?:19|20)\d\d)[)\]]/) || s.match(/\S\s+-?\s*((?:19|20)\d\d)\s*$/);
    if (m && +m[1] > new Date().getFullYear() + 1) m = null;   // "Blade Runner 2049": hoort bij de titel
    if (m) s = s.slice(0, s.lastIndexOf(m[1])).replace(/[(\[\-\s]+$/, '');
    s = s.replace(/[(\[][^)\]]*[)\]]/g, ' ').replace(/(\s+(4k|uhd|hdr|fhd|hd|1080p|2160p|720p|hevc|x265|multi|multisub|nl subs?|nl gesproken|dubbed|subbed))+\s*$/i, '');
    return { name: s.replace(/\s+/g, ' ').trim(), year: m ? +m[1] : parseInt(String(year || '').slice(0, 4), 10) || 0 };
  }
  // beste treffer: zelfde jaar telt het zwaarst, dan dezelfde naam, dan de volgorde van de zoekmachine
  function pick(metas, q) {
    var best = null, top = -99;
    metas.slice(0, 15).forEach(function (m, i) {
      var d = q.year ? Math.abs(parseInt(m.releaseInfo, 10) - q.year) : 9;
      var score = (d === 0 ? 3 : d === 1 ? 2 : 0) + (simple(m.name) === simple(q.name) ? 2 : 0) - i * 0.1;
      if (/^tt\d+$/.test(m.id) && score > top) { top = score; best = m; }
    });
    return best;
  }
  function lookup(type, q) {
    return httpJson(META + type + '/top/search=' + encodeURIComponent(q.name) + '.json', 20000).then(function (r) { return pick((r && r.metas) || [], q); });
  }
  function yearOff(m, q) { return q.year && !(Math.abs(parseInt(m.releaseInfo, 10) - q.year) <= 1); }
  // f = {type: 'movie'|'series', name, year, season, episode} -> {found: 'Titel (jaar)', list: [{lang, label, detail, url, vtt}]}
  function search(f) {
    var q = title(f.name, f.year);
    return lookup(f.type, q).then(function (m) {
      // andere versie van dezelfde film ("De Leeuwenkoning" 1994/2019)? nog eens zoeken met de oorspronkelijke titel
      if (!m || !yearOff(m, q)) return m;
      return lookup(f.type, { name: m.name, year: q.year }).then(function (m2) { return m2 && !yearOff(m2, q) ? m2 : m; });
    }).then(function (m) {
      if (!m) throw new Error('"' + q.name + '" is niet gevonden in de online filmlijst.');
      var id = m.id + (f.type === 'series' ? ':' + parseInt(f.season, 10) + ':' + parseInt(f.episode, 10) : '');
      return httpJson(SUBS + f.type + '/' + id + '.json', 20000).then(function (s) {
        var n = { nl: 0, en: 0 }, list = { nl: [], en: [] };
        ((s && s.subtitles) || []).forEach(function (x) {
          var c = CODES[x.lang];
          if (!c || n[c] >= (c === 'nl' ? 12 : 6) || !/^https:\/\//.test(x.url)) return;
          list[c].push({ lang: c, label: NAMES[c] + ' ' + (++n[c]), detail: x.movieReleaseName || x.subtitleFileName || '', url: x.url,
            vtt: x.url.replace('/download/', '/download/subformat-vtt/') });   // vtt: voor de Chromecast
        });
        return { found: m.name + (m.releaseInfo ? ' (' + m.releaseInfo + ')' : ''), list: list.nl.concat(list.en) };
      });
    });
  }
  function load(item) {
    return http(item.url, 30000).then(function (t) {
      var c = parse(t);
      if (!c.length) throw new Error('Deze ondertitel is leeg of onleesbaar. Kies een andere.');
      return c;
    });
  }

  return { NAMES: NAMES, detect: detect, fromName: fromName, parse: parse, at: at, title: title, search: search, load: load };
})();
if (typeof module !== 'undefined') module.exports = Subs;   // voor tests/subs.test.js
