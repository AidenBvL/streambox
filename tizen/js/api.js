/*
 * Bronnen: Xtream Codes API en M3U-playlist.
 * Beide leveren dezelfde interface:
 *   login()                     -> Promise<info>
 *   categories(type)            -> Promise<[{id, name}]>     type = live | movie | series
 *   items(type, catId)          -> Promise<[{id, name, icon, num, url?}]>
 *   seriesInfo(item)            -> Promise<{name, cover, plot, meta, seasons:[{num, episodes:[...]}]}>
 *   streamUrl(type, item)       -> string
 *   shortEpg(item)              -> Promise<[{title, start, end}]>
 */

function http(url, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var x = new XMLHttpRequest();
    x.open('GET', url, true);
    x.timeout = timeoutMs || 45000;
    x.onload = function () {
      if (x.status >= 200 && x.status < 300) resolve(x.responseText);
      else reject(new Error('Server gaf HTTP ' + x.status));
    };
    x.onerror = function () { reject(new Error('Netwerkfout: server niet bereikbaar')); };
    x.ontimeout = function () { reject(new Error('Time-out: server reageert niet')); };
    x.send();
  });
}

function httpJson(url, timeoutMs) {
  return http(url, timeoutMs).then(function (t) {
    try { return JSON.parse(t); } catch (e) { throw new Error('Ongeldig antwoord van server'); }
  });
}

// een stukje van een bestand ophalen; x geeft de aanvraag terug zodat hij afgebroken kan worden
function httpRange(url, from, size, started) {
  return new Promise(function (resolve, reject) {
    var x = new XMLHttpRequest();
    started(x);
    x.open('GET', url, true);
    x.responseType = 'arraybuffer';
    x.setRequestHeader('Range', 'bytes=' + from + '-' + (from + size - 1));
    // server negeert de vraag om een stukje? niet de hele film binnenhalen
    x.onreadystatechange = function () { if (x.readyState === 2 && x.status !== 206) x.abort(); };
    x.onload = function () { if (x.status === 206) resolve(new Uint8Array(x.response)); else reject(new Error('Server gaf HTTP ' + x.status)); };
    x.onerror = x.onabort = function () { reject(new Error('Ophalen mislukt')); };
    x.send();
  });
}

function b64(s) {
  if (!s) return '';
  try { return decodeURIComponent(escape(atob(s))); } catch (e) { return s; }
}

// "NL | The Rookie - S08E04 - Cut and Run"  ->  "Cut and Run"
function cleanEpisodeTitle(title, seriesName) {
  var t = String(title || '');
  var sep = '[\\s|:\\-–—._]*';
  t = t.replace(/^\s*[A-Z]{2,4}\s*[|:]\s*/, '');                      // landcode-voorvoegsel
  var sn = String(seriesName || '').replace(/^\s*[A-Z]{2,4}\s*[|:]\s*/, '').trim();
  if (sn) {
    var esc = sn.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp('^' + sep + esc + sep, 'i'), '');
  }
  t = t.replace(new RegExp('^' + sep + 'S\\d{1,3}' + sep + 'E\\d{1,4}' + sep, 'i'), '');
  t = t.replace(/^[\s|:\-–—._]+|[\s|:\-–—._]+$/g, '');
  return t;
}

function normalizeServer(s) {
  s = (s || '').trim().replace(/\/+$/, '');
  if (s && !/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s;
}

/* ===================== Xtream Codes ===================== */
function XtreamSource(cfg) {
  this.server = normalizeServer(cfg.server);
  this.user = cfg.user;
  this.pass = cfg.pass;
  this.liveExt = cfg.liveExt || 'ts';
  this.cache = {};
}

XtreamSource.prototype.api = function (action, extra) {
  var url = this.server + '/player_api.php?username=' + encodeURIComponent(this.user) +
    '&password=' + encodeURIComponent(this.pass);
  if (action) url += '&action=' + action;
  if (extra) url += extra;
  return httpJson(url);
};

XtreamSource.prototype.cached = function (key, fn) {
  var self = this;
  if (self.cache[key]) return Promise.resolve(self.cache[key]);
  return fn().then(function (r) { self.cache[key] = r; return r; });
};

XtreamSource.prototype.login = function () {
  return this.api('').then(function (r) {
    if (!r || !r.user_info || r.user_info.auth === 0 || r.user_info.auth === '0') {
      throw new Error('Inloggen mislukt: controleer gebruikersnaam en wachtwoord');
    }
    var u = r.user_info;
    var exp = u.exp_date ? new Date(parseInt(u.exp_date, 10) * 1000) : null;
    return {
      status: u.status,
      expires: exp ? exp.toLocaleDateString('nl-NL') : 'onbeperkt',
      maxConnections: u.max_connections,
      activeConnections: u.active_cons
    };
  });
};

var XT_ACTIONS = {
  live: { cats: 'get_live_categories', items: 'get_live_streams' },
  movie: { cats: 'get_vod_categories', items: 'get_vod_streams' },
  series: { cats: 'get_series_categories', items: 'get_series' }
};

XtreamSource.prototype.categories = function (type) {
  var self = this;
  return self.cached('cats_' + type, function () {
    return self.api(XT_ACTIONS[type].cats).then(function (r) {
      return (r || []).map(function (c) { return { id: String(c.category_id), name: c.category_name }; });
    });
  });
};

XtreamSource.prototype.items = function (type, catId) {
  var self = this;
  return self.cached('items_' + type + '_' + catId, function () {
    return self.api(XT_ACTIONS[type].items, '&category_id=' + encodeURIComponent(catId)).then(function (r) {
      return (r || []).map(function (s, i) {
        if (type === 'series') {
          return { id: String(s.series_id), name: s.name, icon: s.cover, num: i + 1,
            rating: s.rating, year: s.releaseDate || s.release_date || '' };
        }
        return { id: String(s.stream_id), name: s.name, icon: s.stream_icon, num: s.num || i + 1,
          ext: s.container_extension, rating: s.rating, year: s.year || '' };
      });
    });
  });
};

// alle items van een type (voor zoeken), met categorienaam erbij
XtreamSource.prototype.allItems = function (type) {
  var self = this;
  return self.cached('all_' + type, function () {
    return Promise.all([self.categories(type), self.api(XT_ACTIONS[type].items)]).then(function (r) {
      var names = {};
      r[0].forEach(function (c) { names[c.id] = c.name; });
      return (r[1] || []).map(function (s, i) {
        var catName = names[String(s.category_id)] || '';
        if (type === 'series') {
          return { id: String(s.series_id), name: s.name, icon: s.cover, num: i + 1, catName: catName,
            rating: s.rating, year: s.releaseDate || s.release_date || '' };
        }
        return { id: String(s.stream_id), name: s.name, icon: s.stream_icon, num: s.num || i + 1, catName: catName,
          ext: s.container_extension, rating: s.rating, year: s.year || '' };
      });
    });
  });
};

XtreamSource.prototype.seriesInfo = function (item) {
  var self = this;
  return self.cached('series_' + item.id, function () {
    return self.api('get_series_info', '&series_id=' + encodeURIComponent(item.id)).then(function (r) {
      var info = r.info || {};
      var eps = r.episodes || {};
      var seasons = [];
      if (Array.isArray(eps)) {
        // sommige panels geven een array van arrays
        var obj = {};
        eps.forEach(function (list, i) { if (list && list.length) obj[String(list[0].season || i + 1)] = list; });
        eps = obj;
      }
      Object.keys(eps).sort(function (a, b) { return parseInt(a, 10) - parseInt(b, 10); }).forEach(function (k) {
        seasons.push({
          num: k,
          episodes: eps[k].map(function (e) {
            var inf = e.info || {};
            return {
              id: String(e.id), title: cleanEpisodeTitle(e.title, info.name || item.name), rawTitle: e.title,
              num: e.episode_num, ext: e.container_extension || 'mp4',
              plot: inf.plot || '', duration: inf.duration || '', icon: inf.movie_image || ''
            };
          })
        });
      });
      return {
        name: info.name || item.name, cover: info.cover || item.icon, plot: info.plot || '',
        meta: [info.releaseDate || info.release_date, info.genre, info.rating ? '★ ' + info.rating : '']
          .filter(Boolean).join('  ·  '),
        seasons: seasons
      };
    });
  });
};

// details van een film (beschrijving, genre, duur, cast, achtergrond)
XtreamSource.prototype.vodInfo = function (item) {
  var self = this;
  return self.cached('vod_' + item.id, function () {
    return self.api('get_vod_info', '&vod_id=' + encodeURIComponent(item.id)).then(function (r) {
      var inf = (r && r.info) || {};
      var bd = inf.backdrop_path;
      if (Array.isArray(bd)) bd = bd[0];
      return {
        plot: inf.plot || inf.description || '',
        genre: inf.genre || '',
        duration: inf.duration || (inf.duration_secs ? Math.round(inf.duration_secs / 60) + ' min' : ''),
        year: (inf.releasedate || inf.release_date || item.year || '').toString().slice(0, 4),
        rating: inf.rating || item.rating || '',
        cast: inf.cast || inf.actors || '',
        director: inf.director || '',
        poster: inf.movie_image || inf.cover_big || item.icon || '',
        backdrop: bd || ''
      };
    });
  });
};

XtreamSource.prototype.streamUrl = function (type, item) {
  var base = this.server + '/';
  var cred = encodeURIComponent(this.user) + '/' + encodeURIComponent(this.pass) + '/';
  if (type === 'live') return base + 'live/' + cred + item.id + '.' + this.liveExt;
  if (type === 'movie') return base + 'movie/' + cred + item.id + '.' + (item.ext || 'mp4');
  return base + 'series/' + cred + item.id + '.' + (item.ext || 'mp4'); // episode
};

XtreamSource.prototype.shortEpg = function (item) {
  return this.api('get_short_epg', '&stream_id=' + encodeURIComponent(item.id) + '&limit=2').then(function (r) {
    return ((r && r.epg_listings) || []).map(function (e) {
      return {
        title: b64(e.title),
        start: new Date(parseInt(e.start_timestamp, 10) * 1000),
        end: new Date(parseInt(e.stop_timestamp, 10) * 1000)
      };
    });
  });
};

// uitgebreide gids voor één zender (komende programma's met beschrijving)
XtreamSource.prototype.guide = function (item) {
  return this.api('get_short_epg', '&stream_id=' + encodeURIComponent(item.id) + '&limit=30').then(function (r) {
    return ((r && r.epg_listings) || []).map(function (e) {
      return {
        title: b64(e.title), desc: b64(e.description),
        start: new Date(parseInt(e.start_timestamp, 10) * 1000),
        end: new Date(parseInt(e.stop_timestamp, 10) * 1000)
      };
    }).filter(function (p) { return p.end > p.start; }).sort(function (a, b) { return a.start - b.start; });
  });
};

/* ===================== M3U ===================== */
function M3USource(cfg) {
  this.url = cfg.m3u;
  this.data = null;
}

M3USource.prototype.login = function () {
  var self = this;
  return http(self.url, 120000).then(function (text) {
    if (text.indexOf('#EXTM3U') === -1 && text.indexOf('#EXTINF') === -1) {
      var peek = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().substr(0, 120);
      throw new Error('Dit lijkt geen geldige M3U-playlist. De server stuurde: ' +
        (peek ? '"' + peek + '"' : '(een leeg antwoord)'));
    }
    self.data = parseM3U(text);
    return {
      status: 'M3U',
      expires: '-',
      counts: self.data.live.items.length + ' zenders, ' + self.data.movie.items.length +
        ' films, ' + self.data.series.items.length + ' series'
    };
  });
};

function attr(line, name) {
  var m = line.match(new RegExp(name + '="([^"]*)"', 'i'));
  return m ? m[1] : '';
}

function classify(url) {
  if (/\/series\//i.test(url)) return 'series';
  if (/\/movie\//i.test(url)) return 'movie';
  if (/\.(mp4|mkv|avi|mov|wmv|m4v)(\?|$)/i.test(url)) return 'movie';
  return 'live';
}

function parseM3U(text) {
  var lines = text.split(/\r?\n/);
  var out = {
    live: { cats: [], catMap: {}, items: [] },
    movie: { cats: [], catMap: {}, items: [] },
    series: { cats: [], catMap: {}, items: [], showMap: {} }
  };
  var cur = null, n = 0;
  var head = lines[0] || '';
  out.epgUrl = attr(head, 'x-tvg-url') || attr(head, 'url-tvg') || attr(head, 'tvg-url');
  if (out.epgUrl.indexOf(',') > -1) out.epgUrl = out.epgUrl.split(',')[0];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i].trim();
    if (!l) continue;
    if (l.indexOf('#EXTINF') === 0) {
      var comma = l.lastIndexOf('",');
      var name = comma > -1 ? l.substr(comma + 2) : l.substr(l.indexOf(',') + 1);
      cur = { name: name.trim() || attr(l, 'tvg-name'), icon: attr(l, 'tvg-logo'), group: attr(l, 'group-title') || 'Overig',
        tvgId: attr(l, 'tvg-id') };
    } else if (l.charAt(0) !== '#' && cur) {
      var type = classify(l);
      var bucket = out[type];
      if (!bucket.catMap[cur.group]) {
        bucket.catMap[cur.group] = true;
        bucket.cats.push({ id: cur.group, name: cur.group });
      }
      n++;
      if (type === 'series') {
        // "Showtitel S01 E02" groeperen per serie
        var m = cur.name.match(/^(.*?)[\s._-]*S(\d{1,2})[\s._-]*E(\d{1,3})/i);
        var show = m ? m[1].trim() : cur.name;
        var key = cur.group + '|' + show;
        var s = bucket.showMap[key];
        if (!s) {
          s = { id: key, name: show, icon: cur.icon, cat: cur.group, num: bucket.items.length + 1, _eps: [] };
          bucket.showMap[key] = s;
          bucket.items.push(s);
        }
        s._eps.push({ id: 'e' + n, title: cur.name, season: m ? parseInt(m[2], 10) : 1,
          num: m ? parseInt(m[3], 10) : s._eps.length + 1, url: l, icon: cur.icon });
      } else {
        bucket.items.push({ id: 'i' + n, name: cur.name, icon: cur.icon, cat: cur.group, tvgId: cur.tvgId,
          num: bucket.items.length + 1, url: l });
      }
      cur = null;
    }
  }
  return out;
}

M3USource.prototype.categories = function (type) {
  return Promise.resolve(this.data[type].cats);
};

M3USource.prototype.items = function (type, catId) {
  return Promise.resolve(this.data[type].items.filter(function (it) { return it.cat === catId; }));
};

M3USource.prototype.allItems = function (type) {
  return Promise.resolve(this.data[type].items.map(function (it) { it.catName = it.cat; return it; }));
};

M3USource.prototype.vodInfo = function (item) {
  return Promise.resolve({ plot: '', genre: item.cat || '', duration: '', year: item.year || '', rating: '', cast: '', director: '',
    poster: item.icon || '', backdrop: '' });
};

M3USource.prototype.seriesInfo = function (item) {
  var bySeason = {};
  item._eps.forEach(function (e) { (bySeason[e.season] = bySeason[e.season] || []).push(e); });
  var seasons = Object.keys(bySeason).sort(function (a, b) { return a - b; }).map(function (k) {
    return { num: k, episodes: bySeason[k].sort(function (a, b) { return a.num - b.num; }).map(function (e) {
      var c = {}; for (var x in e) c[x] = e[x];
      c.title = cleanEpisodeTitle(e.title, item.name);
      return c;
    }) };
  });
  return Promise.resolve({ name: item.name, cover: item.icon, plot: '', meta: item.cat, seasons: seasons });
};

M3USource.prototype.streamUrl = function (type, item) { return item.url; };
/* XMLTV-gids (alleen als de playlist een url-tvg / x-tvg-url heeft) */
function xmlText(s) {
  return String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').trim();
}
function xmltvDate(s) {
  var m = String(s || '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/);
  if (!m) return null;
  var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  if (m[7]) { var sg = m[7].charAt(0) === '-' ? -1 : 1; t -= sg * (parseInt(m[7].substr(1, 2), 10) * 60 + parseInt(m[7].substr(3, 2), 10)) * 60000; }
  return new Date(t);
}
function parseXMLTV(text) {
  var map = {}, now = Date.now(), until = now + 36 * 3600000;
  var re = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/g, m;
  while ((m = re.exec(text))) {
    var a = m[1];
    var st = xmltvDate(attr(a, 'start')), en = xmltvDate(attr(a, 'stop'));
    if (!st || !en || en.getTime() < now || st.getTime() > until) continue;
    var ch = attr(a, 'channel').toLowerCase();
    var tm = m[2].match(/<title[^>]*>([\s\S]*?)<\/title>/), dm = m[2].match(/<desc[^>]*>([\s\S]*?)<\/desc>/);
    (map[ch] = map[ch] || []).push({ title: tm ? xmlText(tm[1]) : '', desc: dm ? xmlText(dm[1]) : '', start: st, end: en });
  }
  for (var k in map) map[k].sort(function (x, y) { return x.start - y.start; });
  return map;
}
M3USource.prototype.loadXmltv = function () {
  var self = this;
  if (self.xmltvP) return self.xmltvP;
  if (!self.data.epgUrl) return Promise.resolve(null);
  self.xmltvP = http(self.data.epgUrl, 180000).then(parseXMLTV).catch(function () { return null; });
  return self.xmltvP;
};
M3USource.prototype.guide = function (item) {
  return this.loadXmltv().then(function (map) {
    if (!map) return [];
    return map[(item.tvgId || '').toLowerCase()] || map[(item.name || '').toLowerCase()] || [];
  });
};
M3USource.prototype.shortEpg = function (item) {
  return this.guide(item).then(function (l) {
    var now = Date.now();
    return l.filter(function (p) { return p.end.getTime() > now; }).slice(0, 2);
  });
};

/* Een Xtream M3U-link (get.php?username=..&password=..) omzetten naar Xtream-gegevens */
function xtreamFromM3U(url) {
  var m = (url || '').trim().match(/^(https?:\/\/[^\/?#]+)(?:\/[^?#]*)?\/get\.php\?(.*)$/i);
  if (!m) return null;
  var q = {};
  m[2].split('&').forEach(function (p) {
    var kv = p.split('=');
    try { q[decodeURIComponent(kv[0])] = decodeURIComponent((kv[1] || '').replace(/\+/g, ' ')); } catch (e) {}
  });
  if (!q.username || !q.password) return null;
  return { server: m[1], user: q.username, pass: q.password };
}

function createSource(cfg) {
  return cfg.mode === 'm3u' ? new M3USource(cfg) : new XtreamSource(cfg);
}
