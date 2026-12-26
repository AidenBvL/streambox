/* StreamBox voor iPhone – aanraak-interface. Gebruikt api.js (Xtream/M3U) van de tv-versie. */
(function () {
  'use strict';
  var VERSION = '1.5.0';
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function icon(id, cls) {
    var s = document.createElementNS(SVGNS, 'svg');
    if (cls) s.setAttribute('class', cls);
    var u = document.createElementNS(SVGNS, 'use');
    u.setAttribute('href', '#i-' + id);
    s.appendChild(u);
    return s;
  }
  function setIcon(svg, id) { svg.firstChild.setAttribute('href', '#i-' + id); }
  function hhmm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function fmt(ms) {
    var s = Math.floor((ms || 0) / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    s %= 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function minutesLeft(ms) { var m = Math.max(1, Math.round(ms / 60000)); return m >= 60 ? Math.floor(m / 60) + ' u ' + (m % 60) + ' min' : m + ' min'; }
  function cleanName(n) { return String(n || '').replace(/^\s*[A-Z]{2,4}\s*[|:\-]\s*/, ''); }
  function imgInto(box, src, cls) {
    if (!src) return null;
    var im = new Image();
    im.decoding = 'async';
    if (cls) im.className = cls;
    im.onload = function () { im.classList.add('ok'); };
    im.onerror = function () { im.remove(); };
    im.src = src;
    box.appendChild(im);
    return im;
  }

  /* ---------------- native brug (iPhone) ---------------- */
  var MH = window.webkit && window.webkit.messageHandlers;
  var NATIVE = !!(MH && MH.play);
  function haptic(type) { try { if (MH && MH.haptic) MH.haptic.postMessage({ type: type || 'light' }); } catch (e) {} }

  // Netwerk via iOS zelf: geen CORS-blokkades en http is toegestaan
  if (MH && MH.http) {
    var pend = {}, seq = 0;
    window.__httpDone = function (id, status, text, err) {
      var p = pend[id];
      if (!p) return;
      delete pend[id];
      if (err) p.rej(new Error('Netwerkfout: ' + err));
      else if (status >= 200 && status < 300) p.res(text);
      else p.rej(new Error('Server gaf HTTP ' + status));
    };
    /* global http:true */
    http = function (url, timeoutMs) {
      return new Promise(function (res, rej) {
        var id = ++seq;
        pend[id] = { res: res, rej: rej };
        MH.http.postMessage({ id: id, url: url, timeout: timeoutMs || 45000 });
      });
    };
  }

  /* ---------------- hulpfuncties ---------------- */
  var toastT;
  function toast(m, ic, color) {
    var t = $('toast'), i = $('toast-ic');
    i.innerHTML = ''; i.className = color || '';
    if (ic) i.appendChild(icon(ic));
    $('toast-txt').textContent = m;
    t.classList.remove('show'); void t.offsetWidth; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }
  function loading(on, txt) { $('loader').className = on ? '' : 'hidden'; $('loader-text').textContent = txt || ''; }

  // pagina's met schuifanimatie
  var PAGES = ['setup', 'main', 'series', 'movie'], curPage = null, pageT;
  function showPage(id, anim) {
    var prev = curPage;
    curPage = id;
    clearTimeout(pageT);
    PAGES.forEach(function (p) {
      $(p).classList.remove('slide-in', 'slide-out', 'under');
      if (p !== id && !(anim && p === prev)) $(p).classList.add('hidden');
    });
    var pg = $(id);
    pg.classList.remove('hidden');
    if (anim === 'push') {
      pg.classList.add('slide-in');
      pg.style.zIndex = 20;
      pageT = setTimeout(function () { pg.style.zIndex = ''; if (prev && prev !== curPage) $(prev).classList.add('hidden'); }, 430);
    } else if (anim === 'back' && prev) {
      $(prev).classList.add('slide-out');
      pg.classList.add('under');
      pageT = setTimeout(function () { $(prev).classList.add('hidden'); $(prev).classList.remove('slide-out'); }, 310);
    }
  }

  // onderpaneel
  function sheet(title, sub, items) {
    $('sheet-title').textContent = title || '';
    $('sheet-sub').textContent = sub || '';
    var box = $('sheet-items');
    box.innerHTML = '';
    items.forEach(function (it, n) {
      var b = el('button', 'sitem' + (it.sel ? ' sel' : '') + (it.danger ? ' danger' : ''));
      b.style.animationDelay = Math.min(n, 10) * 22 + 'ms';
      if (it.icon) { var si = el('span', 'si'); si.appendChild(icon(it.icon)); b.appendChild(si); }
      b.appendChild(el('span', 'sl', it.label));
      b.appendChild(icon('check', 'sc'));
      b.onclick = function () { haptic('select'); closeSheet(); if (it.action) setTimeout(it.action, 60); };
      box.appendChild(b);
    });
    $('sheet-bg').className = '';
    $('sheet').className = '';
    haptic('light');
    var s = box.querySelector('.sel');
    if (s) s.scrollIntoView({ block: 'center' });
  }
  function closeSheet() {
    if ($('sheet').classList.contains('hidden')) return;
    $('sheet-bg').className = 'closing';
    $('sheet').className = 'closing';
    setTimeout(function () {
      if ($('sheet').className !== 'closing') return;   // intussen al een nieuw paneel geopend
      $('sheet-bg').className = 'hidden'; $('sheet').className = 'hidden';
    }, 230);
  }
  $('sheet-bg').onclick = closeSheet;

  // paneel naar beneden vegen om te sluiten
  (function () {
    var sh = $('sheet'), y0 = null, dy = 0;
    sh.addEventListener('touchstart', function (e) {
      if ($('sheet-items').scrollTop > 0 && e.target.closest('#sheet-items')) { y0 = null; return; }
      y0 = e.touches[0].clientY; dy = 0;
    }, { passive: true });
    sh.addEventListener('touchmove', function (e) {
      if (y0 === null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      sh.style.transition = 'none';
      sh.style.transform = 'translateY(' + dy + 'px)';
    }, { passive: true });
    sh.addEventListener('touchend', function () {
      if (y0 === null) return;
      sh.style.transition = ''; sh.style.transform = '';
      if (dy > 90) closeSheet();
      y0 = null;
    });
  })();

  /* ---------------- opslag: favorieten, geschiedenis, posities ---------------- */
  function favs(t) { return Store.get('fav_' + t, []); }
  function isFav(t, item) { return favs(t).some(function (f) { return f.id === item.id; }); }
  function toggleFav(t, item) {
    var f = favs(t), i = -1;
    f.forEach(function (x, k) { if (x.id === item.id) i = k; });
    if (i > -1) { f.splice(i, 1); toast('Verwijderd uit favorieten', 'star-o'); haptic('light'); }
    else { f.unshift(strip(item)); toast('Toegevoegd aan favorieten', 'star', 'gold'); haptic('success'); }
    Store.set('fav_' + t, f);
    return i === -1;
  }
  function strip(item) { var c = {}; for (var k in item) c[k] = item[k]; return c; }
  function addRecent(t, item) {
    var l = Store.get('recent_' + t, []).filter(function (x) { return x.id !== item.id; });
    l.unshift(strip(item));
    Store.set('recent_' + t, l.slice(0, 40));
  }
  function getPos(key) { var v = Store.get('pos_' + key, null); return v ? (typeof v === 'number' ? { p: v, d: 0 } : v) : null; }
  function isDone(key) { return !!Store.get('done_' + key, 0); }
  function progress(key) { if (isDone(key)) return 1; var p = getPos(key); return p && p.d ? p.p / p.d : 0; }
  function savePos(key, ms, dur) {
    if (!key || !dur) return;
    if (ms / dur > 0.92) { Store.set('done_' + key, 1); Store.del('pos_' + key); }
    else if (ms > 30000) { Store.set('pos_' + key, { p: Math.floor(ms), d: Math.floor(dur) }); Store.del('done_' + key); }
  }
  function barEl(frac) { var b = el('div', 'bar'), f = el('i'); f.style.width = Math.max(3, Math.round(frac * 100)) + '%'; b.appendChild(f); return b; }

  // ondertitelweergave (gedeeld met de speler)
  function subStyle() { return Store.get('subStyle', { size: 1, style: 0 }); }
  function setSubStyle(s) {
    Store.set('subStyle', s);
    try { if (MH && MH.prefs) MH.prefs.postMessage({ subSize: s.size, subStyle: s.style }); } catch (e) {}
  }

  /* ---------------- bron ---------------- */
  var src = null, cfg = null, account = null;
  var tab = 'live';
  var cat = {};          // gekozen categorie per tab
  var cats = {};         // categorieën per tab

  function connect(c, fromSetup) {
    c.liveExt = 'm3u8';  // iPhone en AirPlay spelen live het best als HLS
    var s = createSource(c);
    loading(true, c.mode === 'm3u' ? 'Playlist laden…' : 'Verbinden…');
    s.login().then(function (info) {
      loading(false);
      src = s; cfg = c; account = info;
      Store.set('cfg', c);
      cats = {}; cat = Store.get('m_cat', {}) || {};
      if (fromSetup) haptic('success');
      showPage('main', fromSetup ? 'push' : null);
      switchTab(Store.get('m_tab', 'live'));
    }).catch(function (e) {
      loading(false);
      showPage('setup');
      $('setup-error').textContent = e.message;
      haptic('warning');
      if (!fromSetup) fillSetup();
    });
  }

  /* ---------------- inloggen ---------------- */
  var mode = 'xtream';
  function setMode(m) {
    mode = m;
    $('mode-seg').classList.toggle('right', m === 'm3u');
    Array.prototype.forEach.call(document.querySelectorAll('#mode-seg button'), function (b) { b.classList.toggle('on', b.dataset.mode === m); });
    $('f-xtream').classList.toggle('hidden', m !== 'xtream');
    $('f-m3u').classList.toggle('hidden', m !== 'm3u');
    $(m === 'm3u' ? 'f-m3u' : 'f-xtream').classList.add('fade-up');
  }
  Array.prototype.forEach.call(document.querySelectorAll('#mode-seg button'), function (b) {
    b.onclick = function () { haptic('select'); setMode(b.dataset.mode); };
  });
  function fillSetup() {
    var c = Store.get('cfg', null) || {};
    setMode(c.mode || 'xtream');
    $('in-server').value = c.server || ''; $('in-user').value = c.user || '';
    $('in-pass').value = c.pass || ''; $('in-m3u').value = c.m3u || '';
  }
  $('setup-form').onsubmit = function (e) {
    e.preventDefault();
    document.activeElement && document.activeElement.blur();
    var c = { mode: mode, server: $('in-server').value.trim(), user: $('in-user').value.trim(), pass: $('in-pass').value, m3u: $('in-m3u').value.trim() };
    if (c.mode === 'm3u') {
      var x = xtreamFromM3U(c.m3u);
      if (x) { c.mode = 'xtream'; c.server = x.server; c.user = x.user; c.pass = x.pass; toast('Xtream-link herkend', 'check', 'green'); }
      else if (!c.m3u) { $('setup-error').textContent = 'Vul de M3U-link in.'; return; }
    }
    if (c.mode === 'xtream' && (!c.server || !c.user || !c.pass)) { $('setup-error').textContent = 'Vul server, gebruikersnaam en wachtwoord in.'; haptic('warning'); return; }
    $('setup-error').textContent = '';
    connect(c, true);
  };

  /* ---------------- tabbladen ---------------- */
  var TITLES = { live: 'Live TV', movie: 'Films', series: 'Series', search: 'Zoeken', more: 'Meer' };
  var TABS = ['live', 'movie', 'series', 'search', 'more'];
  Array.prototype.forEach.call(document.querySelectorAll('#tabbar button'), function (b) {
    b.onclick = function () {
      if (b.dataset.tab === tab) { $('list').scrollTo({ top: 0, behavior: 'smooth' }); return; }
      haptic('select');
      b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump');
      switchTab(b.dataset.tab);
    };
  });

  function greeting() {
    var h = new Date().getHours();
    return h < 6 ? 'Goedenacht' : h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond';
  }

  function switchTab(t) {
    if (TABS.indexOf(t) < 0) t = 'live';
    tab = t;
    Store.set('m_tab', t);
    Array.prototype.forEach.call(document.querySelectorAll('#tabbar button'), function (b) { b.classList.toggle('on', b.dataset.tab === t); });
    $('tab-pill').style.transform = 'translateX(' + (TABS.indexOf(t) * 100) + '%)';
    var ti = $('title');
    ti.textContent = TITLES[t];
    ti.classList.remove('swap'); void ti.offsetWidth; ti.classList.add('swap');
    $('greet').textContent = t === 'live' ? greeting() : '';
    $('cat-btn').classList.toggle('hidden', t === 'search' || t === 'more');
    $('search-bar').classList.toggle('hidden', t === 'more');
    if (t === 'search') $('in-search').placeholder = 'Alle zenders, films en series…';
    else setCatQuery('');
    $('list').scrollTop = 0;
    $('topbar').classList.remove('scrolled');
    if (t === 'search') { renderSearch(); return; }
    if (t === 'more') { renderMore(); return; }
    loadCats(t);
  }

  $('list').addEventListener('scroll', function () {
    $('topbar').classList.toggle('scrolled', $('list').scrollTop > 6);
  }, { passive: true });

  function specialCats(t) {
    var l = [{ id: '__fav', name: 'Favorieten', icon: 'star' }];
    l.push(t === 'live' ? { id: '__recent', name: 'Laatst gekeken', icon: 'clock' } : { id: '__resume', name: 'Verder kijken', icon: 'play' });
    return l;
  }

  function skeleton(t) {
    var box = $('list');
    box.innerHTML = '';
    if (t === 'live') {
      for (var i = 0; i < 9; i++) { var r = el('div', 'sk sk-row'); r.style.opacity = 1 - i * 0.08; box.appendChild(r); }
    } else {
      var g = el('div', 'grid');
      for (var j = 0; j < 12; j++) {
        var c = el('div');
        c.appendChild(el('div', 'sk sk-poster'));
        c.appendChild(el('div', 'sk sk-line'));
        g.appendChild(c);
      }
      box.appendChild(g);
    }
  }

  function emptyState(ic, title, text) {
    var e = el('div', 'empty fade-up');
    e.appendChild(el('div', 'empty-ic', ic));
    e.appendChild(el('b', '', title));
    if (text) e.appendChild(el('span', '', text));
    return e;
  }

  function loadCats(t) {
    if (cats[t]) { pickDefault(t); return; }
    skeleton(t);
    src.categories(t).then(function (list) {
      cats[t] = specialCats(t).concat(list);
      if (tab === t) pickDefault(t);
    }).catch(function (e) { $('list').innerHTML = ''; $('list').appendChild(emptyState('⚠️', 'Laden mislukt', e.message)); });
  }
  function pickDefault(t) {
    var id = cat[t], c = null;
    cats[t].forEach(function (x) { if (x.id === id) c = x; });
    if (!c) c = cats[t][2] || cats[t][0];
    selectCat(t, c);
  }
  function selectCat(t, c) {
    cat[t] = c.id;
    Store.set('m_cat', cat);
    setCatQuery('');
    $('in-search').placeholder = 'Zoek in ' + c.name + '…';
    $('cat-name').textContent = c.name;
    loadItems(t, c);
  }
  $('cat-btn').onclick = function () {
    if (!cats[tab]) return;
    sheet('Categorie', TITLES[tab] + ' · ' + (cats[tab].length - 2) + ' categorieën', cats[tab].map(function (c) {
      return { label: c.name, icon: c.icon, sel: c.id === cat[tab], action: function () { selectCat(tab, c); $('list').scrollTop = 0; } };
    }));
  };

  function loadItems(t, c) {
    var box = $('list');
    skeleton(t);
    var p;
    if (c.id === '__fav') p = Promise.resolve(favs(t));
    else if (c.id === '__recent') p = Promise.resolve(Store.get('recent_live', []));
    else if (c.id === '__resume') p = Promise.resolve(Store.get('recent_' + t, []).filter(function (it) { return t !== 'movie' || !isDone('movie_' + it.id); }));
    else p = src.items(t, c.id);
    p.then(function (list) {
      if (tab !== t || cat[t] !== c.id) return;
      renderItems(t, list, box, c.id);
    }).catch(function (e) { box.innerHTML = ''; box.appendChild(emptyState('⚠️', 'Laden mislukt', e.message)); });
  }

  /* ---------------- lijsten ---------------- */
  var CHUNK = 60;

  // "Verder kijken"-plank boven een gewone categorie
  function resumeShelf(t) {
    var list = Store.get('recent_' + t, []).filter(function (it) {
      return t === 'movie' ? progress('movie_' + it.id) > 0 && !isDone('movie_' + it.id) : !!Store.get('last_ep_' + it.id, null);
    }).slice(0, 12);
    if (!list.length) return null;
    var wrap = el('div', 'fade-up');
    var h = el('div', 'section-h', 'Verder kijken');
    wrap.appendChild(h);
    var shelf = el('div', 'shelf');
    list.forEach(function (it, i) { var c = posterCard(t, it); c.style.animationDelay = i * 40 + 'ms'; shelf.appendChild(c); });
    wrap.appendChild(shelf);
    return wrap;
  }

  // zoeken binnen de geopende categorie ("Zoeken" onderin zoekt overal)
  var catQ = '';
  function setCatQuery(q) {
    clearTimeout(searchT);
    catQ = q;
    $('in-search').value = q;
    $('search-clear').classList.toggle('hidden', !q);
  }
  function searchEverywhere(q) { Store.set('m_q', q); switchTab('search'); }

  function renderItems(t, list, box, catId) {
    box.innerHTML = '';
    var words = norm(catQ).split(' ').filter(Boolean), total = list.length;
    if (words.length) list = list.filter(function (it) {
      var k = norm(it.name);
      return words.every(function (w) { return k.indexOf(w) > -1; });
    });
    if (words.length && total && !list.length) box.appendChild(emptyState('🤷', 'Niets gevonden', '"' + catQ + '" staat niet in ' + $('cat-name').textContent + '.'));
    if (words.length && total) {
      var all = el('button', 'more-link', 'Overal zoeken naar "' + catQ + '"'), q = catQ;
      all.onclick = function () { haptic('select'); searchEverywhere(q); };
      if (!list.length) { all.style.display = 'block'; all.style.margin = '0 auto'; box.appendChild(all); return; }
      var ch = el('div', 'section-h', list.length + ' van ' + total);
      ch.appendChild(all);
      box.appendChild(ch);
    }
    if (!list.length) {
      box.appendChild(catId === '__fav' ? emptyState('⭐', 'Nog geen favorieten', t === 'live' ? 'Tik op de ster naast een zender.' : 'Open een titel en tik op de ster.') :
        catId === '__resume' || catId === '__recent' ? emptyState('🍿', 'Nog niets bekeken', 'Wat je kijkt verschijnt hier vanzelf.') :
        emptyState('📭', 'Deze categorie is leeg'));
      return;
    }
    if (words.length) { /* kop staat er al */ }
    else if (t !== 'live' && catId.indexOf('__') !== 0) {
      var sh = resumeShelf(t);
      if (sh) box.appendChild(sh);
      var hh = el('div', 'section-h', $('cat-name').textContent);
      hh.appendChild(el('small', '', list.length + ' titels'));
      box.appendChild(hh);
    } else {
      box.appendChild(el('div', 'count', list.length + (t === 'live' ? ' zenders' : ' titels')));
    }
    var holder = t === 'live' ? el('div', 'livelist') : el('div', 'grid');
    box.appendChild(holder);
    var n = 0;
    function more() {
      var start = n, end = Math.min(list.length, n + CHUNK);
      for (; n < end; n++) {
        var node = t === 'live' ? liveRow(list[n], list) : posterCard(t, list[n]);
        if (start === 0 && n < 18) node.style.animationDelay = n * 25 + 'ms';
        if (t === 'live' && start === 0 && n < 14) node.classList.add('fade-up');
        holder.appendChild(node);
      }
      if (n < list.length) {
        var s = el('div', 'empty', '…');
        holder.appendChild(s);
        var io = new IntersectionObserver(function (en) {
          if (en[0].isIntersecting) { io.disconnect(); s.remove(); more(); }
        }, { root: box, rootMargin: '600px' });
        io.observe(s);
      }
    }
    more();
  }

  // nu-programma ophalen zodra een zender in beeld komt
  var epgIO = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      var row = en.target; epgIO.unobserve(row);
      src.shortEpg(row._item).then(function (l) {
        if (!l[0]) return;
        var now = l[0], t2 = row.querySelector('.t2');
        t2.innerHTML = '';
        t2.className = 't2 fresh';
        t2.appendChild(el('span', 'now', now.title));
        var left = now.end - Date.now();
        if (left > 0) t2.appendChild(document.createTextNode('  ·  nog ' + minutesLeft(left)));
        if (l[1]) t2.appendChild(document.createTextNode('  ·  ' + hhmm(l[1].start) + ' ' + l[1].title));
        var span = now.end - now.start;
        if (span > 0) {
          var frac = Math.min(1, Math.max(0, (Date.now() - now.start) / span));
          var b = el('div', 'epg-bar'), f = el('i');
          f.style.width = Math.round(frac * 100) + '%';
          b.appendChild(f);
          row.querySelector('.txt').appendChild(b);
        }
      }).catch(function () {});
    });
  }, { rootMargin: '200px' });

  function logoBox(item) {
    var lg = el('div', 'logo', (cleanName(item.name) || '?').charAt(0));
    if (item.icon) {
      var im = new Image();
      im.onload = function () { lg.textContent = ''; lg.appendChild(im); lg.appendChild(el('i', 'live-dot')); };
      im.src = item.icon;
    }
    lg.appendChild(el('i', 'live-dot'));
    return lg;
  }

  function starBtn(t, item) {
    var on = isFav(t, item);
    var st = el('button', 'star' + (on ? ' on' : ''));
    st.appendChild(icon(on ? 'star' : 'star-o'));
    st.onclick = function (e) {
      e.stopPropagation();
      var now = toggleFav(t, item);
      st.classList.toggle('on', now);
      setIcon(st.firstChild, now ? 'star' : 'star-o');
      st.classList.remove('pop'); void st.offsetWidth; st.classList.add('pop');
    };
    return st;
  }

  function liveRow(item, list) {
    var r = el('div', 'row');
    r.appendChild(logoBox(item));
    var tx = el('div', 'txt');
    tx.appendChild(el('div', 't1', item.name));
    tx.appendChild(el('div', 't2', item.catName || 'Live'));
    r.appendChild(tx);
    r.appendChild(starBtn('live', item));
    r.onclick = function () { playLive(item, list); };
    r._item = item;
    epgIO.observe(r);
    return r;
  }

  function posterCard(t, item) {
    var c = el('div', 'card');
    var p = el('div', 'poster');
    p.appendChild(el('div', 'ph', cleanName(item.name)));
    imgInto(p, item.icon);
    var rating = parseFloat(item.rating);
    if (rating > 0) {
      var rt = el('div', 'rate');
      rt.appendChild(icon('star'));
      rt.appendChild(document.createTextNode(rating.toFixed(1).replace('.', ',')));
      p.appendChild(rt);
    }
    var subTxt = item.year ? String(item.year).slice(0, 4) : '';
    if (t === 'movie') {
      var pr = progress('movie_' + item.id);
      if (pr >= 1) { var d = el('div', 'done'); d.appendChild(icon('check')); d.appendChild(document.createTextNode('Gezien')); p.appendChild(d); }
      else if (pr > 0) { p.appendChild(barEl(pr)); var gp = getPos('movie_' + item.id); if (gp && gp.d) subTxt = 'Nog ' + minutesLeft(gp.d - gp.p); }
    } else {
      var le = Store.get('last_ep_' + item.id, null);
      if (le && le.label) p.appendChild(el('div', 'badge', le.label));
    }
    if (isFav(t, item)) { var fd = el('div', 'favdot'); fd.appendChild(icon('star')); p.appendChild(fd); }
    c.appendChild(p);
    c.appendChild(el('div', 'name', cleanName(item.name)));
    if (subTxt) c.appendChild(el('div', 'sub', subTxt));
    c.onclick = function () { if (c._held) return; if (t === 'series') openSeries(item); else openMovie(item); };
    // lang indrukken: favoriet
    var hold;
    c.addEventListener('touchstart', function () {
      c._held = false;
      hold = setTimeout(function () { hold = null; c._held = true; toggleFav(t, item); refresh(); }, 550);
    }, { passive: true });
    c.addEventListener('touchend', function () { if (hold) clearTimeout(hold); });
    c.addEventListener('touchmove', function () { clearTimeout(hold); }, { passive: true });
    return c;
  }

  function refresh() {
    if (tab === 'search') { runSearch(); return; }
    if (tab === 'more') { renderMore(); return; }
    var c = null;
    (cats[tab] || []).forEach(function (x) { if (x.id === cat[tab]) c = x; });
    if (c) {
      var top = $('list').scrollTop;
      var p = c.id === '__fav' ? Promise.resolve(favs(tab)) : c.id === '__recent' ? Promise.resolve(Store.get('recent_live', [])) :
        c.id === '__resume' ? Promise.resolve(Store.get('recent_' + tab, []).filter(function (it) { return tab !== 'movie' || !isDone('movie_' + it.id); })) :
        src.items(tab, c.id);
      var t = tab;
      p.then(function (list) {
        if (tab !== t) return;
        renderItems(t, list, $('list'), c.id);
        $('list').scrollTop = top;
      });
    }
  }

  /* ---------------- detailpagina's: gedeeld ---------------- */
  function detailScroll(body, header, heroImg) {
    body.onscroll = function () {
      var y = body.scrollTop;
      header.classList.toggle('solid', y > 210);
      if (heroImg) heroImg.style.transform = 'translateY(' + (y * 0.4) + 'px)' + (heroImg.classList.contains('blur') ? ' scale(1.25)' : '');
    };
  }
  function makeHero(backdrop, poster) {
    var hero = el('div', 'hero');
    var hi = el('div', 'hero-img');
    var srcImg = backdrop || poster;
    if (srcImg) {
      if (!backdrop) hi.classList.add('blur');
      var pre = new Image();
      pre.onload = function () { hi.style.backgroundImage = 'url("' + srcImg + '")'; hi.classList.add('ok'); };
      pre.src = srcImg;
    }
    hero.appendChild(hi);
    return { hero: hero, img: hi };
  }
  function pillsFrom(list) {
    var ps = el('div', 'pills');
    list.forEach(function (x) {
      if (!x) return;
      if (typeof x === 'object') {
        var g = el('span', 'pill gold'); g.appendChild(icon('star')); g.appendChild(document.createTextNode(x.rating)); ps.appendChild(g);
      } else ps.appendChild(el('span', 'pill', x));
    });
    return ps;
  }
  function plotBlock(text) {
    var wrap = el('div');
    var p = el('p', 'd-plot', text);
    wrap.appendChild(p);
    if (text.length > 220) {
      var m = el('button', 'more-link', 'Meer lezen');
      m.onclick = function () { p.classList.toggle('open'); m.textContent = p.classList.contains('open') ? 'Minder' : 'Meer lezen'; };
      wrap.appendChild(m);
    }
    return wrap;
  }
  function favHeader(btn, t, item) {
    var on = isFav(t, item);
    btn.classList.toggle('on', on);
    setIcon(btn.firstElementChild, on ? 'star' : 'star-o');
    btn.onclick = function () {
      var now = toggleFav(t, item);
      btn.classList.toggle('on', now);
      setIcon(btn.firstElementChild, now ? 'star' : 'star-o');
      btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
    };
  }
  Array.prototype.forEach.call(document.querySelectorAll('[data-back]'), function (b) {
    b.onclick = function () { haptic('light'); showPage('main', 'back'); refresh(); };
  });
  // terugvegen vanaf de linkerrand
  ['series', 'movie'].forEach(function (id) {
    var pg = $(id), x0 = null, y0 = 0;
    pg.addEventListener('touchstart', function (e) { var t = e.touches[0]; x0 = t.clientX < 24 ? t.clientX : null; y0 = t.clientY; }, { passive: true });
    pg.addEventListener('touchend', function (e) {
      if (x0 === null) return;
      var t = e.changedTouches[0];
      if (t.clientX - x0 > 80 && Math.abs(t.clientY - y0) < 60) { haptic('light'); showPage('main', 'back'); refresh(); }
      x0 = null;
    });
  });

  /* ---------------- films ---------------- */
  var mov = null;
  function openMovie(item) {
    mov = { item: item, info: null };
    renderMovie();
    showPage('movie', 'push');
    $('movie-body').scrollTop = 0;
    src.vodInfo(item).then(function (info) {
      if (!mov || mov.item !== item) return;
      mov.info = info;
      renderMovie(true);
    }).catch(function () {});
  }

  function renderMovie(update) {
    var item = mov.item, info = mov.info || {}, body = $('movie-body');
    var top = body.scrollTop;
    body.innerHTML = '';
    var key = 'movie_' + item.id, pos = getPos(key), done = isDone(key);
    var h = makeHero(info.backdrop, info.poster || item.icon);
    body.appendChild(h.hero);

    var head = el('div', 'd-head');
    var pst = el('div', 'd-poster');
    if (update) pst.style.animation = 'none';
    imgInto(pst, info.poster || item.icon);
    head.appendChild(pst);
    var tt = el('div', 'd-titles');
    tt.appendChild(el('h2', '', cleanName(item.name)));
    var r = parseFloat(info.rating || item.rating);
    tt.appendChild(pillsFrom([info.year || (item.year ? String(item.year).slice(0, 4) : ''), r > 0 ? { rating: r.toFixed(1).replace('.', ',') } : null,
      prettyDuration(info.duration), (item.ext || '').toUpperCase() === 'MKV' ? 'MKV' : '']));
    head.appendChild(tt);
    body.appendChild(head);

    var sec = el('div', 'd-section');
    var acts = el('div', 'd-actions');
    var play = el('button', 'primary');
    play.appendChild(icon('play'));
    play.appendChild(document.createTextNode(pos ? 'Verder kijken' : 'Afspelen'));
    play.onclick = function () { haptic('medium'); playMovie(item, pos ? pos.p : 0); };
    acts.appendChild(play);
    if (pos) {
      var rs = el('button', 'ghost');
      rs.appendChild(icon('restart'));
      rs.onclick = function () { haptic('medium'); playMovie(item, 0); };
      acts.appendChild(rs);
    }
    var dn = el('button', 'ghost' + (done ? ' ok' : ''));
    dn.appendChild(icon('check'));
    dn.onclick = function () {
      if (isDone(key)) { Store.del('done_' + key); toast('Gemarkeerd als niet gezien'); }
      else { Store.set('done_' + key, 1); Store.del('pos_' + key); toast('Gemarkeerd als gezien', 'check', 'green'); haptic('success'); }
      renderMovie(true);
    };
    acts.appendChild(dn);
    sec.appendChild(acts);
    if (pos && pos.d) {
      var ri = el('div', 'resume-info');
      ri.appendChild(barEl(pos.p / pos.d));
      ri.appendChild(el('small', '', 'Gestopt op ' + fmt(pos.p) + ' · nog ' + minutesLeft(pos.d - pos.p)));
      sec.appendChild(ri);
    }
    if (!mov.info) {
      for (var i = 0; i < 3; i++) { var l = el('div', 'sk sk-line'); l.style.width = (90 - i * 18) + '%'; l.style.marginTop = i ? '8px' : '20px'; sec.appendChild(l); }
    } else {
      if (info.plot) sec.appendChild(plotBlock(info.plot));
      var facts = el('div', 'facts');
      [['Genre', info.genre], ['Regie', info.director], ['Met', info.cast]].forEach(function (f) {
        if (!f[1]) return;
        var d = el('div'); d.appendChild(el('b', '', f[0])); d.appendChild(document.createTextNode(f[1])); facts.appendChild(d);
      });
      if (facts.childNodes.length) sec.appendChild(facts);
      if (update) sec.classList.add('fade-up');
    }
    body.appendChild(sec);
    $('movie-ft').textContent = cleanName(item.name);
    favHeader($('movie-fav'), 'movie', item);
    detailScroll(body, $('movie').querySelector('.float-top'), h.img);
    body.scrollTop = top;
  }

  function prettyDuration(d) {
    if (!d) return '';
    var m = /^(\d+):(\d+)(?::(\d+))?$/.exec(d);
    if (m) { var mins = m[3] !== undefined ? +m[1] * 60 + +m[2] : +m[1]; return mins >= 60 ? Math.floor(mins / 60) + ' u ' + (mins % 60) + ' min' : mins + ' min'; }
    return String(d);
  }

  /* ---------------- series ---------------- */
  var ser = null;   // {item, info, s}
  function epLabel(season, ep) { return 'S' + season.num + ' · A' + ep.num; }

  function openSeries(item) {
    loading(true, 'Serie laden…');
    src.seriesInfo(item).then(function (info) {
      loading(false);
      if (!info.seasons.length) { toast('Geen afleveringen gevonden'); return; }
      var last = Store.get('last_ep_' + item.id, null);
      ser = { item: item, info: info, s: last ? Math.min(last.s, info.seasons.length - 1) : 0 };
      favHeader($('series-fav'), 'series', item);
      renderSeries();
      showPage('series', 'push');
      $('series-body').scrollTop = 0;
    }).catch(function (e) { loading(false); toast(e.message); });
  }

  function nextOf(s, e, d) {
    var seasons = ser.info.seasons;
    e += d;
    while (s >= 0 && s < seasons.length) {
      if (e >= 0 && e < seasons[s].episodes.length) return { s: s, e: e };
      s += d;
      if (s < 0 || s >= seasons.length) break;
      e = d > 0 ? 0 : seasons[s].episodes.length - 1;
    }
    return null;
  }

  function resumeTarget() {
    var last = Store.get('last_ep_' + ser.item.id, null);
    if (!last) return { s: 0, e: 0 };
    var s = Math.min(last.s, ser.info.seasons.length - 1);
    var e = Math.min(last.e, ser.info.seasons[s].episodes.length - 1);
    if (isDone('ep_' + ser.info.seasons[s].episodes[e].id)) { var n = nextOf(s, e, 1); if (n) return n; }
    return { s: s, e: e };
  }

  function renderSeries(keepScroll) {
    var info = ser.info, body = $('series-body');
    var top = body.scrollTop;
    body.innerHTML = '';
    var h = makeHero(null, info.cover);
    body.appendChild(h.hero);

    var head = el('div', 'd-head');
    var pst = el('div', 'd-poster');
    if (keepScroll) pst.style.animation = 'none';
    imgInto(pst, info.cover);
    head.appendChild(pst);
    var tt = el('div', 'd-titles');
    tt.appendChild(el('h2', '', cleanName(info.name)));
    var metaParts = (info.meta || '').split('  ·  ').filter(Boolean).map(function (m) {
      return /^★/.test(m) ? { rating: m.replace(/^★\s*/, '').replace('.', ',') } : m;
    });
    var epCount = info.seasons.reduce(function (a, s) { return a + s.episodes.length; }, 0);
    metaParts.push(info.seasons.length + (info.seasons.length === 1 ? ' seizoen' : ' seizoenen'));
    metaParts.push(epCount + ' afl.');
    tt.appendChild(pillsFrom(metaParts));
    head.appendChild(tt);
    body.appendChild(head);

    var sec = el('div', 'd-section');
    var rt = resumeTarget(), rs = info.seasons[rt.s], re = rs.episodes[rt.e];
    var rp = getPos('ep_' + re.id), started = !!Store.get('last_ep_' + ser.item.id, null);
    var acts = el('div', 'd-actions');
    var btn = el('button', 'primary');
    btn.appendChild(icon('play'));
    btn.appendChild(document.createTextNode((started ? 'Verder: ' : 'Kijk: ') + epLabel(rs, re)));
    btn.onclick = function () { haptic('medium'); playEpisode(rt.s, rt.e, rp ? rp.p : 0); };
    acts.appendChild(btn);
    sec.appendChild(acts);
    if (rp && rp.d) {
      var ri = el('div', 'resume-info');
      ri.appendChild(barEl(rp.p / rp.d));
      ri.appendChild(el('small', '', (re.title || 'Aflevering ' + re.num) + ' · nog ' + minutesLeft(rp.d - rp.p)));
      sec.appendChild(ri);
    }
    if (info.plot) sec.appendChild(plotBlock(info.plot));
    body.appendChild(sec);

    var sb = el('div', 'seasons');
    info.seasons.forEach(function (s, i) {
      var b = el('button', i === ser.s ? 'on' : '', 'Seizoen ' + s.num);
      b.onclick = function () {
        if (ser.s === i) return;
        haptic('select');
        ser.s = i;
        Array.prototype.forEach.call(sb.children, function (x, k) { x.classList.toggle('on', k === i); });
        b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
        fillEpisodes(eps, true);
      };
      sb.appendChild(b);
    });
    body.appendChild(sb);
    var cur = sb.querySelector('.on');
    if (cur) setTimeout(function () { cur.scrollIntoView({ inline: 'center', block: 'nearest' }); }, 0);

    var eps = el('div', 'eps');
    fillEpisodes(eps, false);
    body.appendChild(eps);

    $('series-ft').textContent = cleanName(info.name);
    detailScroll(body, $('series').querySelector('.float-top'), h.img);
    if (keepScroll) body.scrollTop = top;
  }

  function fillEpisodes(box, animate) {
    var info = ser.info, s = ser.s, season = info.seasons[s];
    var last = Store.get('last_ep_' + ser.item.id, null);
    box.innerHTML = '';
    if (animate) { box.classList.remove('switch'); void box.offsetWidth; box.classList.add('switch'); }
    season.episodes.forEach(function (ep, i) {
      var key = 'ep_' + ep.id, p = getPos(key), done = isDone(key);
      var r = el('div', 'ep' + (last && last.s === s && last.e === i ? ' current' : ''));
      var th = el('div', 'ep-thumb');
      th.appendChild(el('span', 'n', String(ep.num)));
      imgInto(th, ep.icon);
      var pl = el('div', 'play'); pl.appendChild(icon('play')); th.appendChild(pl);
      if (done) { var d = el('div', 'done'); d.appendChild(icon('check')); d.appendChild(document.createTextNode('Gezien')); th.appendChild(d); }
      else if (p && p.d) th.appendChild(barEl(p.p / p.d));
      r.appendChild(th);
      var tx = el('div', 'ep-txt');
      tx.appendChild(el('div', 't1', ep.num + '. ' + (ep.title || ('Aflevering ' + ep.num))));
      var dur = prettyDuration(ep.duration);
      tx.appendChild(el('div', 't2', done ? 'Gezien' + (dur ? ' · ' + dur : '') : p ? 'Nog ' + (p.d ? minutesLeft(p.d - p.p) : fmt(p.p)) : dur));
      if (ep.plot) tx.appendChild(el('div', 't3', ep.plot));
      r.appendChild(tx);

      // tikken = afspelen (verder waar je was), lang indrukken = meer opties
      var hold = null, held = false;
      r.addEventListener('touchstart', function () {
        held = false;
        hold = setTimeout(function () { hold = null; held = true; episodeSheet(s, i); }, 500);
      }, { passive: true });
      r.addEventListener('touchmove', function () { clearTimeout(hold); }, { passive: true });
      r.addEventListener('touchend', function () { clearTimeout(hold); });
      r.oncontextmenu = function (e) { e.preventDefault(); };
      r.onclick = function () { if (held) return; haptic('medium'); playEpisode(s, i, p && !done ? p.p : 0); };
      box.appendChild(r);
    });
  }

  function episodeSheet(s, i) {
    var ep = ser.info.seasons[s].episodes[i], key = 'ep_' + ep.id, p = getPos(key);
    var opts = [];
    if (p) opts.push({ label: 'Verder kijken vanaf ' + fmt(p.p), icon: 'play', action: function () { playEpisode(s, i, p.p); } });
    opts.push({ label: p ? 'Vanaf het begin' : 'Afspelen', icon: p ? 'restart' : 'play', action: function () { playEpisode(s, i, 0); } });
    opts.push(isDone(key)
      ? { label: 'Markeren als niet gezien', icon: 'x', action: function () { Store.del('done_' + key); renderSeries(true); } }
      : { label: 'Markeren als gezien', icon: 'check', action: function () { Store.set('done_' + key, 1); Store.del('pos_' + key); renderSeries(true); toast('Gemarkeerd als gezien', 'check', 'green'); } });
    opts.push({ label: 'Hele seizoen als gezien markeren', icon: 'check', action: function () {
      ser.info.seasons[s].episodes.forEach(function (x) { Store.set('done_ep_' + x.id, 1); Store.del('pos_ep_' + x.id); });
      renderSeries(true); toast('Seizoen ' + ser.info.seasons[s].num + ' gemarkeerd als gezien', 'check', 'green');
    } });
    sheet('Aflevering ' + ep.num, ep.title || '', opts);
  }

  /* ---------------- zoeken ---------------- */
  var index = {}, searchT;
  function norm(s) {
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    return s.replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function ensureIndex() {
    var types = ['live', 'movie', 'series'];
    return Promise.all(types.map(function (t) {
      if (index[t]) return index[t];
      return src.allItems(t).then(function (all) {
        index[t] = all.map(function (it) { return { item: it, key: norm(it.name) }; });
        return index[t];
      }).catch(function () { index[t] = []; return []; });
    }));
  }
  function renderSearch() {
    $('in-search').value = Store.get('m_q', '');
    runSearch();
  }
  function rememberQuery(q) {
    q = q.trim();
    if (q.length < 2) return;
    var l = Store.get('m_qs', []).filter(function (x) { return x.toLowerCase() !== q.toLowerCase(); });
    l.unshift(q);
    Store.set('m_qs', l.slice(0, 8));
  }
  $('in-search').addEventListener('input', function () {
    $('search-clear').classList.toggle('hidden', !$('in-search').value);
    clearTimeout(searchT);
    searchT = setTimeout(searchNow, 300);
  });
  $('in-search').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('in-search').blur(); });
  $('in-search').addEventListener('blur', function () { if (tab === 'search') rememberQuery($('in-search').value); });
  $('search-clear').onclick = function () { $('in-search').value = ''; $('search-clear').classList.add('hidden'); searchNow(); $('in-search').focus(); };
  function searchNow() {
    if (tab === 'search') { runSearch(); return; }
    catQ = $('in-search').value;
    $('list').scrollTop = 0;
    refresh();
  }

  function runSearch() {
    var q = $('in-search').value;
    Store.set('m_q', q);
    $('search-clear').classList.toggle('hidden', !q);
    var words = norm(q).split(' ').filter(Boolean), box = $('list');
    if (!words.length) {
      box.innerHTML = '';
      var rec = Store.get('m_qs', []);
      if (rec.length) {
        var h = el('div', 'section-h', 'Recent gezocht');
        var clr = el('button', 'more-link', 'Wissen');
        clr.onclick = function () { Store.del('m_qs'); runSearch(); };
        h.appendChild(clr);
        box.appendChild(h);
        var rw = el('div', 'recents');
        rec.forEach(function (r, i) {
          var b = el('button');
          b.style.animationDelay = i * 30 + 'ms';
          b.appendChild(icon('clock'));
          b.appendChild(document.createTextNode(r));
          b.onclick = function () { haptic('select'); $('in-search').value = r; runSearch(); };
          rw.appendChild(b);
        });
        box.appendChild(rw);
      }
      box.appendChild(emptyState('🔎', 'Zoek alles tegelijk', 'Zenders, films en series in één keer.'));
      return;
    }
    var hadIndex = index.live && index.movie && index.series;
    if (!hadIndex) { skeleton('movie'); }
    ensureIndex().then(function () {
      if (tab !== 'search' || $('in-search').value !== q) return;
      box.innerHTML = '';
      var total = 0;
      [['live', 'Zenders'], ['movie', 'Films'], ['series', 'Series']].forEach(function (p) {
        var t = p[0], hits = [];
        index[t].forEach(function (x) {
          for (var w = 0; w < words.length; w++) if (x.key.indexOf(words[w]) === -1) return;
          hits.push({ s: x.key.indexOf(words[0]) === 0 ? 0 : 1, l: x.key.length, item: x.item });
        });
        if (!hits.length) return;
        hits.sort(function (a, b) { return a.s - b.s || a.l - b.l; });
        total += hits.length;
        var hh = el('div', 'section-h', p[1]);
        hh.appendChild(el('small', '', hits.length + ' gevonden'));
        box.appendChild(hh);
        var list = hits.slice(0, t === 'live' ? 30 : 60).map(function (h) { return h.item; });
        var holder = t === 'live' ? el('div', 'livelist') : el('div', 'grid');
        list.forEach(function (it, i) {
          var n = t === 'live' ? liveRow(it, list) : posterCard(t, it);
          if (i < 12) n.style.animationDelay = i * 25 + 'ms';
          holder.appendChild(n);
        });
        box.appendChild(holder);
      });
      if (!total) box.appendChild(emptyState('🤷', 'Niets gevonden', 'Geen resultaten voor "' + q + '".'));
    });
  }

  /* ---------------- meer / instellingen ---------------- */
  function renderMore() {
    var box = $('list');
    box.innerHTML = '';

    // account
    var a = el('div', 'acct fade-up');
    if (cfg.mode === 'xtream') {
      var host = cfg.server.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      a.appendChild(el('div', 'a1', cfg.user));
      a.appendChild(el('div', 'a2', host));
      var ps = el('div', 'a3');
      if (account) {
        var active = /active/i.test(account.status || '');
        ps.appendChild(el('span', 'pill' + (active ? ' okp' : ''), active ? '● Actief' : (account.status || 'Onbekend')));
        ps.appendChild(el('span', 'pill', 'Geldig t/m ' + (account.expires || '-')));
        if (account.maxConnections) ps.appendChild(el('span', 'pill', (account.activeConnections || 0) + '/' + account.maxConnections + ' verbindingen'));
      }
      a.appendChild(ps);
    } else {
      a.appendChild(el('div', 'a1', 'Bron'));
      a.appendChild(el('div', 'a2', 'M3U-playlist'));
      if (account && account.counts) { var p3 = el('div', 'a3'); p3.appendChild(el('span', 'pill', account.counts)); a.appendChild(p3); }
    }
    box.appendChild(a);

    // ondertitels
    var st = subStyle();
    box.appendChild(el('div', 'section-h', 'Ondertitels'));
    var g1 = el('div', 'group fade-up');
    var prev = el('div', 'sub-preview');
    var ps2 = el('span', '', 'Zo zien je ondertitels eruit');
    prev.appendChild(ps2);
    var spacer = el('div'); spacer.style.height = '12px';
    g1.appendChild(spacer);
    g1.appendChild(prev);
    function paint() {
      var s = subStyle();
      ps2.style.fontSize = [12, 15, 19, 23][s.size] + 'px';
      ps2.className = (s.style === 1 ? 'yellow' : '') + (s.style === 2 ? ' boxed' : '');
    }
    function segBlock(title, names, key) {
      var b = el('div', 'opt-block');
      b.appendChild(el('div', 't1', title));
      var sg = el('div', 'segs');
      names.forEach(function (n, i) {
        var bt = el('button', st[key] === i ? 'on' : '', n);
        bt.onclick = function () {
          haptic('select');
          st = subStyle(); st[key] = i; setSubStyle(st);
          Array.prototype.forEach.call(sg.children, function (x, k) { x.classList.toggle('on', k === i); });
          paint();
        };
        sg.appendChild(bt);
      });
      b.appendChild(sg);
      return b;
    }
    g1.appendChild(segBlock('Grootte', ['Klein', 'Normaal', 'Groot', 'Extra groot'], 'size'));
    g1.appendChild(segBlock('Stijl', ['Wit', 'Geel', 'Zwart vlak'], 'style'));
    box.appendChild(g1);
    paint();
    box.appendChild(el('div', 'count', 'Geldt voor alle video\'s. Tijdens het kijken kun je het ook aanpassen via Ondertitels.'));

    // speler
    function row(group, emoji, bg, label, sub, fn, danger) {
      var r = el('div', 'row');
      var ic = el('div', 'ico', emoji); ic.style.background = bg;
      r.appendChild(ic);
      var tx = el('div', 'txt');
      var t1 = el('div', 't1', label);
      if (danger) t1.style.color = '#ff6b6b';
      tx.appendChild(t1);
      if (sub) tx.appendChild(el('div', 't2', sub));
      r.appendChild(tx);
      if (fn) { r.appendChild(icon('chev', 'chev')); r.onclick = function () { haptic('light'); fn(); }; }
      group.appendChild(r);
    }
    box.appendChild(el('div', 'section-h', 'Kijken'));
    var g2 = el('div', 'group fade-up');
    if (window.DesktopPlayer) {
      row(g2, '⌨️', 'rgba(61,155,255,.18)', 'Sneltoetsen', 'Spatie pauze · ← → 10 sec · ↑ ↓ volume · F volledig scherm · N volgende · Esc terug');
      row(g2, '🖱', 'rgba(123,92,255,.18)', 'Muis', 'Klik = pauze · dubbelklik = volledig scherm · scrollen = volume');
      row(g2, '🔺', 'rgba(255,140,0,.18)', 'Speelt een video niet af?', 'Gebruik de VLC-knop in de speler' + (window.SBDesktop && window.SBDesktop.platform === 'mac' ? '' : ' (werkt ook met VLC Portable naast de app)'));
    } else {
      row(g2, '📡', 'rgba(61,155,255,.18)', 'AirPlay naar je tv', 'Tik tijdens het afspelen op het AirPlay-icoon');
      row(g2, '📺', 'rgba(255,90,95,.16)', 'Chromecast', 'Tik om je tv te kiezen; daarna is je telefoon de afstandsbediening', function () { castCmd('pick'); });
      row(g2, '👆', 'rgba(123,92,255,.18)', 'Spoelen', 'Twee keer tikken links of rechts in de speler = 10 sec');
      row(g2, '🤏', 'rgba(47,191,113,.18)', 'Beeld vullen', 'Knijp met twee vingers op het beeld (.mkv-speler)');
    }
    box.appendChild(g2);

    // beheer
    box.appendChild(el('div', 'section-h', 'Beheer'));
    var g3 = el('div', 'group fade-up');
    row(g3, '🔄', 'rgba(61,155,255,.18)', 'Gegevens vernieuwen', 'Zenders, films en series opnieuw laden', function () { index = {}; connect(cfg, false); });
    row(g3, '🕘', 'rgba(255,200,61,.16)', 'Kijkgeschiedenis wissen', 'Verder kijken en posities', function () {
      sheet('Kijkgeschiedenis wissen?', 'Laatst gekeken, verder kijken en posities worden verwijderd.', [
        { label: 'Wissen', icon: 'x', danger: true, action: function () { clearHistory(false); } }, { label: 'Annuleren', icon: 'back' }]);
    });
    row(g3, '🗑', 'rgba(255,90,95,.16)', 'Alles wissen', 'Favorieten én geschiedenis', function () {
      sheet('Alles wissen?', 'Favorieten en kijkgeschiedenis worden verwijderd.', [
        { label: 'Wissen', icon: 'x', danger: true, action: function () { clearHistory(true); } }, { label: 'Annuleren', icon: 'back' }]);
    }, true);
    row(g3, '🚪', 'rgba(255,255,255,.08)', 'Uitloggen / andere bron', '', function () { fillSetup(); showPage('setup'); });
    box.appendChild(g3);

    var stats = ['movie', 'series', 'live'].map(function (t) { return favs(t).length; }).reduce(function (x, y) { return x + y; }, 0);
    var foot = el('div', 'foot');
    foot.appendChild(el('b', '', window.DesktopPlayer ? (window.SBDesktop && window.SBDesktop.platform === 'mac' ? 'StreamBox voor Mac' : 'StreamBox voor Windows') : 'StreamBox voor iPhone'));
    foot.appendChild(document.createElement('br'));
    foot.appendChild(document.createTextNode('Versie ' + VERSION + ' · ' + stats + ' favorieten'));
    box.appendChild(foot);
  }
  function clearHistory(all) {
    ['live', 'movie', 'series'].forEach(function (t) { Store.del('recent_' + t); if (all) Store.del('fav_' + t); });
    for (var i = localStorage.length - 1; i >= 0; i--) {
      var k = localStorage.key(i);
      if (k && /^sb_(pos|done|last_ep)_/.test(k)) localStorage.removeItem(k);
    }
    haptic('success');
    toast('Gewist', 'check', 'green');
    renderMore();
  }

  /* ---------------- afspelen ---------------- */
  var playing = null;   // {key, kind, onEnd}

  function play(o) {
    playing = o;
    if (NATIVE) {
      var s = subStyle();
      MH.play.postMessage({ url: o.url, title: o.title, subtitle: o.sub || '', startMs: o.startMs || 0, key: o.key || '',
        live: !!o.live, canFind: !!o.find, hasPrev: !!o.onPrev, hasNext: !!o.onNext, subSize: s.size, subStyle: s.style });
      return;
    }
    // Windows-app: eigen speler met muis en toetsenbord
    if (window.DesktopPlayer) { window.DesktopPlayer.open(o); return; }
    // browser (testen)
    var v = $('webvideo');
    $('webplayer').classList.remove('hidden');
    v.src = o.url;
    v.onloadedmetadata = function () { if (o.startMs) v.currentTime = o.startMs / 1000; };
    v.ontimeupdate = function () { if (o.key && isFinite(v.duration)) window.__native.pos(o.key, v.currentTime * 1000, v.duration * 1000); };
    v.onended = function () { window.__native.ended(o.key); };
    v.onerror = function () { window.__native.error(o.key, 'Deze stream kan niet worden afgespeeld.'); };
    var pr = v.play(); if (pr && pr.catch) pr.catch(function () {});
  }
  $('webplayer-close').onclick = function () {
    var v = $('webvideo');
    var k = playing && playing.key;
    v.pause(); v.removeAttribute('src'); v.load();
    $('webplayer').classList.add('hidden');
    window.__native.closed(k);
  };

  // terugmeldingen van de iPhone-speler
  window.__native = {
    pos: function (key, ms, dur) { if (key) savePos(key, ms, dur); },
    ended: function (key) {
      if (key) { Store.set('done_' + key, 1); Store.del('pos_' + key); }
      if (playing && playing.key === key && playing.onEnd) playing.onEnd();
    },
    prev: function () { if (playing && playing.onPrev) playing.onPrev(); },
    next: function () { if (playing && playing.onNext) playing.onNext(); },
    subStyle: function (size, style) { Store.set('subStyle', { size: size, style: style }); },
    closed: function () {
      playing = null;
      if (curPage === 'series' && ser) renderSeries(true);
      else if (curPage === 'movie' && mov) renderMovie(true);
      else refresh();
    },
    error: function (key, msg) {
      var hint = !NATIVE && /\.mkv(\?|$)/i.test(playing && playing.url || '') ? ' (.mkv speelt alleen in de app, niet in de browser.)' : '';
      haptic('warning');
      toast((msg || 'Afspelen mislukt.') + hint, 'x');
    }
  };

  /* ---------------- tijdelijke online ondertitels ---------------- */
  // de iPhone-speler vraagt erom; zoeken gebeurt hier (subs.js), downloaden en weer weggooien doet de speler zelf
  window.__native.findSubs = function () {
    var f = playing && playing.find;
    (f ? Subs.search(f) : Promise.reject(new Error('Alleen bij films en series.'))).then(function (r) {
      MH.subs.postMessage({ items: r.list, note: r.list.length ? 'Gevonden: ' + r.found + '. Loopt de tekst niet gelijk? Kies een andere versie of pas de vertraging aan.'
        : 'Geen Nederlandse of Engelse ondertitels gevonden voor ' + r.found + '.' });
    }).catch(function (e) { MH.subs.postMessage({ items: [], note: e.message }); });
  };

  /* ---------------- Chromecast: eigen afstandsbediening ---------------- */
  var cast = null, castAt = 0, castDrag = false, castVolAt = 0, castVolT = null, castSubLabel = '';
  function castCmd(cmd, value) { try { MH.cast.postMessage({ cmd: cmd, value: value === undefined ? null : value }); } catch (e) {} }
  function castNow() {   // positie in sec; tussen de meldingen van de tv tellen we zelf door
    var p = cast.pos + (cast.state === 'playing' ? (Date.now() - castAt) / 1000 : 0);
    return Math.max(0, cast.dur ? Math.min(cast.dur, p) : p);
  }
  function castShow(on) {
    var c = $('cast');
    if (on) { c.className = ''; paintCast(); castCmd('status'); return; }
    if (c.className) return;
    c.className = 'closing';
    setTimeout(function () { if (c.className === 'closing') c.className = 'hidden'; }, 240);
  }
  // s = null: niet meer verbonden. open = meteen het bedieningsscherm tonen
  window.__native.cast = function (s, open) {
    if (s && (!cast || cast.key !== s.key || cast.title !== s.title)) castSubLabel = '';
    cast = s; castAt = Date.now();
    var busy = !!s && s.state !== 'idle';
    document.body.classList.toggle('casting', busy);
    $('cast-mini').classList.toggle('hidden', !busy);
    if (!s) { castShow(false); return; }
    paintCast();
    if (open) castShow(true);
  };
  function setSlider(id, frac) {
    var i = $(id);
    i.value = frac * i.max;
    i.style.setProperty('--p', frac * 100 + '%');
  }
  function paintCast() {
    if (!cast) return;
    var img = playing && playing.img || '', live = cast.live, busy = cast.state === 'loading' || cast.state === 'buffering';
    $('cast-device').textContent = cast.device;
    $('cast-title').textContent = $('cm-title').textContent = cast.title || 'Klaar om af te spelen';
    $('cast-sub').textContent = cast.sub || (cast.title ? '' : 'Kies een zender, film of serie');
    $('cm-sub').textContent = 'Speelt op ' + cast.device;
    var css = img ? 'url("' + img.replace(/["\\\n]/g, '') + '")' : '';
    $('cast-bg').style.backgroundImage = $('cast-poster').style.backgroundImage = css;
    $('cast-poster').className = live ? 'wide' : '';
    $('cast-seek').style.visibility = live || !cast.dur ? 'hidden' : '';
    setIcon($('cast-play').firstElementChild, cast.state === 'paused' || cast.state === 'idle' ? 'play' : 'pause');
    $('cast-play').classList.toggle('busy', busy);
    $('cast-prev').disabled = !(playing && playing.onPrev);
    $('cast-next').disabled = !(playing && playing.onNext);
    $('cast-b30').disabled = $('cast-f30').disabled = live;
    if (Date.now() - castVolAt > 1200) setSlider('cast-volume', cast.volume);   // niet terugspringen tijdens het schuiven
    setIcon($('cast-mute').firstElementChild, cast.muted ? 'mute' : 'vol');
    $('cast-volnote').textContent = cast.muted ? 'Geluid staat uit' : 'Volume van de ' + (cast.tvVolume ? 'tv' : 'Chromecast');
    paintCastTime();
  }
  function paintCastTime() {
    if (!cast || castDrag || !cast.dur) return;
    var p = castNow();
    setSlider('cast-pos', p / cast.dur);
    $('cast-cur').textContent = fmt(p * 1000);
    $('cast-left').textContent = '−' + fmt((cast.dur - p) * 1000);
  }
  setInterval(function () { if (cast && !$('cast').className) paintCastTime(); }, 500);
  document.addEventListener('visibilitychange', function () { if (cast && !document.hidden) castCmd('status'); });

  function castSeek(sec) {
    cast.pos = Math.max(0, Math.min(cast.dur ? cast.dur - 2 : sec, sec)); castAt = Date.now();
    castCmd('seek', cast.pos); paintCastTime();
  }
  function castVolume(v) {
    v = Math.max(0, Math.min(1, v));
    cast.volume = v; castVolAt = Date.now();
    setSlider('cast-volume', v);
    // hooguit 8 keer per seconde naar de tv sturen, de laatste stand altijd
    if (!castVolT) castVolT = setTimeout(function () { castVolT = null; if (cast) castCmd('volume', cast.volume); }, 120);
  }
  function onCast(id, fn) { $(id).onclick = function () { if (!cast) return; haptic('light'); fn(); }; }
  onCast('cast-mini', function () { castShow(true); });
  onCast('cast-play', function () { castCmd(cast.state === 'paused' ? 'play' : 'pause'); cast.pos = castNow(); castAt = Date.now(); cast.state = cast.state === 'paused' ? 'playing' : 'paused'; paintCast(); });
  onCast('cast-b30', function () { castSeek(castNow() - 30); });
  onCast('cast-f30', function () { castSeek(castNow() + 30); });
  onCast('cast-prev', function () { window.__native.prev(); });
  onCast('cast-next', function () { window.__native.next(); });
  onCast('cast-mute', function () { cast.muted = !cast.muted; castCmd('mute', cast.muted); paintCast(); });
  onCast('cast-vdown', function () { castVolume(cast.volume - 0.05); });
  onCast('cast-vup', function () { castVolume(cast.volume + 0.05); });
  $('cast-close').onclick = function () { haptic('light'); castShow(false); };
  $('cast-volume').oninput = function () { if (cast) castVolume(this.value / 100); };
  $('cast-pos').oninput = function () {
    if (!cast) return;
    castDrag = true;
    var f = this.value / this.max;
    this.style.setProperty('--p', f * 100 + '%');
    $('cast-cur').textContent = fmt(f * cast.dur * 1000);
    $('cast-left').textContent = '−' + fmt((1 - f) * cast.dur * 1000);
  };
  $('cast-pos').onchange = function () { castDrag = false; if (cast) castSeek(this.value / this.max * cast.dur); };
  onCast('cast-end', function () {
    sheet(cast.device, 'Verbinding met de tv', [
      { label: 'Stoppen op de tv', icon: 'x', danger: true, action: function () { castCmd('stop'); } },
      { label: 'Loskoppelen, tv speelt door', icon: 'back', action: function () { castCmd('leave'); } },
      { label: 'Andere tv kiezen', icon: 'live', action: function () { castCmd('pick'); } }]);
  });
  function castTracks(type) { return (cast.tracks || []).filter(function (t) { return t.type === type; }); }
  function castPick(type, id) {   // van deze soort alleen dit spoor aan, de andere soort laten staan
    castCmd('tracks', castTracks(type === 'text' ? 'audio' : 'text').filter(function (t) { return t.on; }).map(function (t) { return t.id; }).concat(id === null ? [] : [id]));
  }
  function trackName(t, i) { var c = Subs.fromName(t.name) || Subs.fromName(t.lang); return Subs.NAMES[c] || t.name || t.lang || 'Spoor ' + (i + 1); }
  onCast('cast-audio', function () {
    var l = castTracks('audio');
    if (l.length < 2) { toast('Deze video heeft één audiospoor'); return; }
    sheet('Audio', '', l.map(function (t, i) { return { label: trackName(t, i), sel: t.on, action: function () { castPick('audio', t.id); } }; }));
  });
  onCast('cast-subs', function () {
    var l = castTracks('text'), any = l.some(function (t) { return t.on; });
    var items = [{ label: 'Uit', sel: !any, action: function () { castPick('text', null); } }].concat(l.map(function (t, i) {
      return { label: t.online ? (castSubLabel || 'Online ondertitel') : trackName(t, i), sel: t.on, action: function () { castPick('text', t.id); } };
    }));
    if (playing && playing.find) items.push({ label: 'Online zoeken…', icon: 'search', action: castFind });
    sheet('Ondertitels', items.length === 1 ? 'Deze video geeft geen ondertitels door aan de tv.' : '', items);
  });
  function castFind() {
    var job = playing;
    loading(true, 'Ondertitels zoeken…');
    Subs.search(job.find).then(function (r) {
      loading(false);
      if (!cast || playing !== job) return;
      if (!r.list.length) { toast('Geen ondertitels gevonden voor ' + r.found, 'x'); return; }
      sheet('Online ondertitels', 'Gevonden: ' + r.found + '. De video start kort opnieuw op dezelfde plek.', r.list.map(function (it) {
        return { label: it.label + (it.detail ? ' · ' + it.detail : ''), action: function () { castSubLabel = it.label + ' (online)'; castCmd('sub', it); } };
      }));
    }).catch(function (e) { loading(false); toast(e.message, 'x'); });
  }

  function playLive(item, list) {
    haptic('light');
    var r = Store.get('recent_live', []).filter(function (x) { return x.id !== item.id; });
    r.unshift(strip(item)); Store.set('recent_live', r.slice(0, 40));
    var i = list ? list.indexOf(item) : -1;
    var zap = function (d) { return i >= 0 && list[i + d] ? function () { playLive(list[i + d], list); } : null; };
    play({ url: src.streamUrl('live', item), title: cleanName(item.name), sub: 'Live', live: true, key: '', img: item.icon,
      onPrev: zap(-1), onNext: zap(1) });   // vorige/volgende zender in de speler
  }
  function playMovie(item, startMs) {
    addRecent('movie', item);
    play({ url: src.streamUrl('movie', item), title: cleanName(item.name), sub: item.year ? String(item.year).slice(0, 4) : '', startMs: startMs, key: 'movie_' + item.id,
      img: item.icon, find: { type: 'movie', name: item.name, year: item.year || (mov && mov.item === item && mov.info && mov.info.year) } });
  }
  function playEpisode(s, e, startMs) {
    var season = ser.info.seasons[s], ep = season.episodes[e];
    var key = 'ep_' + ep.id;
    if (startMs === undefined) { var p = getPos(key); startMs = p && !isDone(key) ? p.p : 0; }
    Store.set('last_ep_' + ser.item.id, { s: s, e: e, label: epLabel(season, ep) });
    addRecent('series', ser.item);
    var next = nextOf(s, e, 1), prev = nextOf(s, e, -1);
    play({
      url: src.streamUrl('series', ep), title: cleanName(ser.info.name),
      sub: epLabel(season, ep) + (ep.title ? ' – ' + ep.title : ''), startMs: startMs, key: key, img: ser.info.cover,
      find: { type: 'series', name: ser.info.name, year: ser.item.year, season: season.num, episode: ep.num },
      // na afloop automatisch de volgende aflevering
      onEnd: next ? function () { playEpisode(next.s, next.e); } : null,
      onNext: next ? function () { playEpisode(next.s, next.e); } : null,
      onPrev: prev ? function () { playEpisode(prev.s, prev.e); } : null
    });
  }

  /* ---------------- start ---------------- */
  setSubStyle(subStyle());   // iPhone-speler gelijk zetten
  var c0 = Store.get('cfg', null);
  if (c0 && (c0.server || c0.m3u)) connect(c0, false);
  else { fillSetup(); showPage('setup'); }
})();
