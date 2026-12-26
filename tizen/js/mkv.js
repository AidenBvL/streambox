/*
 * Ondertitelsporen van een .mkv lezen zonder hem af te spelen (de tv-speler geeft alleen tekst van het gekozen spoor).
 * De index (Cues) van het bestand wijst elke ondertitelregel aan; een paar kleine stukjes zijn genoeg voor alle sporen.
 * shortcut: zonder ondertitels in de index (zeldzaam) of bij .mp4 blijft de taal onbekend, dan luistert player.js mee tijdens het kijken.
 */
var Mkv = (function () {
  var HEAD = 262144, CUES = 786432, PART = 262144, MAXLINES = 25;

  /* ---------------- EBML ---------------- */
  function vint(b, p, keep) {   // {v, n}; v = -1: onbekende lengte
    var f = b[p], n = 1, m = 0x80;
    if (!f) return null;
    while (!(f & m)) { m >>= 1; n++; }
    if (p + n > b.length) return null;
    var v = keep ? f : f & (m - 1), ones = (f & (m - 1)) === m - 1;
    for (var i = 1; i < n; i++) { v = v * 256 + b[p + i]; ones = ones && b[p + i] === 255; }
    return { v: ones && !keep ? -1 : v, n: n };
  }
  function each(b, p, end, fn) {   // fn(id, start, einde, compleet); true = stoppen
    while (p < end) {
      var id = vint(b, p, true), size = id && vint(b, p + id.n);
      if (!size) return;
      var s = p + id.n + size.n, e = size.v < 0 ? Infinity : s + size.v;
      if (fn(id.v, s, Math.min(e, b.length), e <= b.length)) return;
      p = e;
    }
  }
  function num(b, s, e) { var v = 0; for (; s < e; s++) v = v * 256 + b[s]; return v; }
  function str(b, s, e) {
    var r = '';
    for (; s < e; s++) if (b[s]) r += String.fromCharCode(b[s]);
    try { return decodeURIComponent(escape(r)); } catch (x) { return r; }
  }

  /* ---------------- zlib (mkvmerge pakt ondertitels soms in) ---------------- */
  var LEN = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var DIST = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
  function inflate(b) {
    var p = 16, out = [], last;   // 2 bytes zlib-kop overslaan
    function bits(n) {
      var v = 0;
      for (var i = 0; i < n; i++, p++) {
        if (p >> 3 >= b.length) throw new Error('zlib');
        v |= (b[p >> 3] >> (p & 7) & 1) << i;
      }
      return v;
    }
    function table(lens) {
      var count = [], next = [], code = 0, t = {}, i;
      for (i = 0; i < 16; i++) count[i] = 0;
      for (i = 0; i < lens.length; i++) if (lens[i]) count[lens[i]]++;
      for (i = 1; i < 16; i++) { code = (code + (i > 1 ? count[i - 1] : 0)) << 1; next[i] = code; }
      for (i = 0; i < lens.length; i++) if (lens[i]) t[lens[i] + ':' + next[lens[i]]++] = i;
      return t;
    }
    function sym(t) {
      for (var c = 0, n = 1; n < 16; n++) { c = c << 1 | bits(1); var s = t[n + ':' + c]; if (s !== undefined) return s; }
      throw new Error('zlib');
    }
    do {
      last = bits(1);
      var type = bits(2), lens = [], dl = [], i;
      if (type === 0) {
        p = (p + 7) >> 3 << 3;
        var n = bits(16); bits(16);
        while (n--) out.push(bits(8));
        continue;
      }
      if (type === 3) throw new Error('zlib');
      if (type === 1) {
        for (i = 0; i < 288; i++) lens.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
        for (i = 0; i < 30; i++) dl.push(5);
      } else {
        var hl = bits(5) + 257, hd = bits(5) + 1, hc = bits(4) + 4, cl = [];
        for (i = 0; i < 19; i++) cl.push(0);
        for (i = 0; i < hc; i++) cl[ORDER[i]] = bits(3);
        var ct = table(cl), all = [];
        while (all.length < hl + hd) {
          var c = sym(ct), rep = 1, v = c;
          if (c === 16) { v = all[all.length - 1]; rep = 3 + bits(2); }
          else if (c > 16) { v = 0; rep = c === 17 ? 3 + bits(3) : 11 + bits(7); }
          while (rep--) all.push(v);
        }
        lens = all.slice(0, hl); dl = all.slice(hl);
      }
      var lt = table(lens), dt = table(dl), s;
      while ((s = sym(lt)) !== 256) {
        if (s < 256) { out.push(s); continue; }
        s -= 257;
        var len = LEN[s] + (s < 8 || s === 28 ? 0 : bits((s >> 2) - 1));
        var d = sym(dt), dist = DIST[d] + (d < 4 ? 0 : bits((d >> 1) - 1));
        if (dist > out.length) throw new Error('zlib');
        while (len--) out.push(out[out.length - dist]);
      }
    } while (!last);
    return out;
  }

  /* ---------------- bestand ---------------- */
  function parseHead(b) {
    var h = { tracks: [], cues: 0, data: 0 };
    if (num(b, 0, 4) !== 0x1A45DFA3) return h;
    each(b, 0, b.length, function (id, s, e) {
      if (id !== 0x18538067) return;                                  // Segment
      h.data = s;
      each(b, s, e, function (id, s, e, whole) {
        if (id === 0x114D9B74) each(b, s, e, function (id, s, e) {    // SeekHead
          var what = 0, at = 0;
          each(b, s, e, function (id, s, e) { if (id === 0x53AB) what = num(b, s, e); else if (id === 0x53AC) at = num(b, s, e); });
          if (what === 0x1C53BB6B) h.cues = h.data + at;
        });
        else if (id === 0x1654AE6B && whole) each(b, s, e, function (id, s, e) { if (id === 0xAE) h.tracks.push(track(b, s, e)); });
        return id === 0x1F43B675;                                     // Cluster: hier begint de video
      });
      return true;
    });
    return h;
  }
  function track(b, s, e) {
    var t = { no: 0, type: 0, codec: '', lang: '', name: '', zip: null, bad: false, cues: [] };
    each(b, s, e, function (id, s, e) {
      if (id === 0xD7) t.no = num(b, s, e);
      else if (id === 0x83) t.type = num(b, s, e);
      else if (id === 0x86) t.codec = str(b, s, e);
      else if (id === 0x22B59C && !t.lang) t.lang = str(b, s, e);
      else if (id === 0x22B59D) t.lang = str(b, s, e);
      else if (id === 0x536E) t.name = str(b, s, e);
      else if (id === 0x6D80) each(b, s, e, function (id, s, e) { if (id === 0x6240) each(b, s, e, function (id, s, e) {
        if (id === 0x5035) t.bad = true;                              // versleuteld
        if (id === 0x5034) {
          t.zip = { algo: 0, head: [] };
          each(b, s, e, function (id, s, e) { if (id === 0x4254) t.zip.algo = num(b, s, e); else if (id === 0x4255) t.zip.head = [].slice.call(b, s, e); });
        }
      }); });
    });
    return t;
  }
  function parseCues(b, h, byNo) {
    each(b, 0, b.length, function (id, s, e) {
      if (id !== 0x1C53BB6B) return true;
      each(b, s, e, function (id, s, e, whole) {
        if (id !== 0xBB || !whole) return;
        each(b, s, e, function (id, s, e) {
          if (id !== 0xB7) return;
          var no = 0, cl = 0, rel = -1;
          each(b, s, e, function (id, s, e) { if (id === 0xF7) no = num(b, s, e); else if (id === 0xF1) cl = num(b, s, e); else if (id === 0xF0) rel = num(b, s, e); });
          if (byNo[no] && rel >= 0) byNo[no].cues.push(h.data + cl + rel);
        });
      });
      return true;
    });
  }
  // tekst van de regel op plek p; de kop van het cluster (5-12 bytes) telt niet mee in de index, dus even zoeken
  function line(b, p, t) {
    for (var k = 5; k <= 12; k++) {
      var id = b[p + k], size = (id === 0xA0 || id === 0xA3) && vint(b, p + k + 1);
      if (!size || size.v < 5) continue;
      var s = p + k + 1 + size.n, e = s + size.v;
      if (id === 0xA0) {
        var bs = -1, be = -1;
        each(b, s, Math.min(e, b.length), function (id, s, e) { if (id === 0xA1) { bs = s; be = e; return true; } });
        if (bs < 0) continue;
        s = bs; e = be;
      }
      var no = vint(b, s);
      if (!no || no.v !== t.no || e > b.length) continue;
      var d = b.subarray(s + no.n + 3, e);
      if (t.zip && t.zip.algo === 0) { try { d = inflate(d); } catch (x) { return ''; } }
      else if (t.zip && t.zip.algo === 3) d = t.zip.head.concat([].slice.call(d));
      else if (t.zip) return '';
      var r = str(d, 0, d.length);
      return /ASS|SSA/.test(t.codec) ? r.split(',').slice(8).join(',').replace(/\\[Nn]/g, '\n') : r;
    }
    return '';
  }

  // read(van, aantal) -> Promise<Uint8Array>. Geeft [{i: plek in het bestand, lang, seen: aan de tekst herkend, pic: plaatjes}].
  // out wordt onderweg al gevuld, zodat ook een afgebroken zoektocht iets oplevert.
  function subtitles(read, out) {
    return read(0, HEAD).then(function (b) {
      var h = parseHead(b), byNo = {}, todo = [];
      h.tracks.forEach(function (t, i) {
        if (t.type !== 17) return;
        var lang = t.lang.toLowerCase().split('-')[0];
        if (/^(|und|unk|mis|mul|zxx)$/.test(lang)) lang = Subs.fromName(t.name);
        t.out = { i: i, lang: lang, pic: !/^S_TEXT/.test(t.codec) };
        out.push(t.out);
        if (!lang && !t.out.pic && !t.bad) { byNo[t.no] = t; todo.push(t); }
      });
      if (!todo.length || !h.cues) return out;
      return read(h.cues, CUES).then(function (c) {
        parseCues(c, h, byNo);
        todo.forEach(function (t) {
          t.cues.sort(function (x, y) { return x - y; });
          t.next = Math.min(20, t.cues.length >> 2);                  // begin overslaan: titels en liedjes
          t.lines = 0; t.text = '';
        });
        return more(read, todo);
      }).then(function () { return out; });
    });
  }
  function more(read, todo) {
    todo = todo.filter(function (t) { return !t.out.lang && t.lines < MAXLINES && t.next < t.cues.length; });
    if (!todo.length) return;
    var from = Math.min.apply(null, todo.map(function (t) { return t.cues[t.next]; }));
    return read(from, PART).then(function (b) {
      todo.forEach(function (t) {
        // laatste 4 kB overslaan: daar kan een regel afgekapt zijn
        while (t.next < t.cues.length && (t.cues[t.next] === from || t.cues[t.next] - from < b.length - 4096)) {
          t.text += '\n' + line(b, t.cues[t.next++] - from, t);
          t.lines++;
        }
        t.out.lang = Subs.detect(t.text);
        if (t.out.lang) t.out.seen = 1;
      });
      return more(read, todo);
    });
  }

  return { subtitles: subtitles, inflate: inflate };
})();
if (typeof module !== 'undefined') module.exports = Mkv;
