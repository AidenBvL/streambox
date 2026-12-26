/* StreamBox – hoofdlogica en navigatie met de afstandsbediening */
(function () {
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function esc(s) { return String(s == null ? '' : s); }

  var TYPES = ['live', 'guide', 'movie', 'series', 'settings'];
  var PAGE = 60;        // aantal items per keer renderen
  var COLS = 6;         // posters per rij

  var src = null, cfg = null, account = null;
  var screen = 'setup';
  var dialogState = null;
  var booted = false;   // alleen bij de eerste start automatisch de laatste zender

  /* ============ Helpers ============ */
  function show(name) {
    var prevScreen = screen;
    screen = name;
    ['setup', 'browse', 'series', 'movie', 'player'].forEach(function (s) {
      $('screen-' + s).style.display = s === name ? '' : 'none';
    });
    // zachte overgang tussen schermen (niet bij de speler: die moet doorzichtig blijven)
    if (name !== 'player' && prevScreen !== name) {
      var e = $('screen-' + name);
      e.classList.remove('enter'); void e.offsetWidth; e.classList.add('enter');
    }
  }
  function cleanName(n) { return String(n || '').replace(/^\s*[A-Z]{2,4}\s*[|:\-]\s*/, ''); }
  function imgInto(box, url, onok) {
    if (!url) return null;
    var im = new Image();
    im.onload = function () { im.className = 'ok'; if (onok) onok(); };
    im.onerror = function () { if (im.parentNode) im.parentNode.removeChild(im); };
    im.src = url;
    box.appendChild(im);
    return im;
  }
  function prettyDuration(d) {
    if (!d) return '';
    var m = /^(\d+):(\d+)(?::(\d+))?$/.exec(d);
    if (m) { var mins = m[3] !== undefined ? +m[1] * 60 + +m[2] : +m[1]; return mins >= 60 ? Math.floor(mins / 60) + ' u ' + (mins % 60) + ' min' : mins + ' min'; }
    return String(d);
  }
  function minutesLeft(ms) { var m = Math.max(1, Math.round(ms / 60000)); return m >= 60 ? Math.floor(m / 60) + ' u ' + (m % 60) + ' min' : m + ' min'; }

  // nu-programma per zender ophalen zodra de rij in beeld komt
  var nowCache = {};
  var nowIO = window.IntersectionObserver ? new IntersectionObserver(function (entries) {
    entries.forEach(function (en) {
      if (!en.isIntersecting) return;
      var row = en.target;
      nowIO.unobserve(row);
      fillNow(row);
    });
  }, { rootMargin: '300px' }) : null;
  function fillNow(row) {
    var item = row._item;
    if (!item || !src || cfg.mode !== 'xtream') return;
    var c = nowCache[item.id];
    if (c && Date.now() - c.at < 5 * 60000) { paintNow(row, c.l); return; }
    src.shortEpg(item).then(function (l) { nowCache[item.id] = { at: Date.now(), l: l }; paintNow(row, l); }).catch(function () {});
  }
  function paintNow(row, l) {
    var now = l && l[0], box = row.querySelector('.now');
    if (!now || !box) return;
    var left = now.end - Date.now();
    box.innerHTML = '<b>' + escHtml(now.title) + '</b>' + (left > 0 ? '  ·  nog ' + minutesLeft(left) : '') +
      (l[1] ? '  ·  ' + hhmm(l[1].start) + ' ' + escHtml(l[1].title) : '');
    box.className = 'now fresh';
    var span = now.end - now.start;
    if (span > 0 && !row.querySelector('.nowbar')) {
      var b = el('div', 'nowbar'), f = el('i');
      f.style.width = Math.round(Math.min(1, Math.max(0, (Date.now() - now.start) / span)) * 100) + '%';
      b.appendChild(f);
      box.parentNode.appendChild(b);
    }
  }

  function loading(on, text) {
    $('loader').className = on ? '' : 'hidden';
    $('loader-text').textContent = text || '';
  }

  var toastTimer;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.className = ''; }, 2800);
  }

  function ensureVisible(item, box, margin) {
    if (!item) return;
    margin = margin || 24;
    var top = item.offsetTop, bottom = top + item.offsetHeight;
    if (top - margin < box.scrollTop) box.scrollTop = Math.max(0, top - margin);
    else if (bottom + margin > box.scrollTop + box.clientHeight) box.scrollTop = bottom + margin - box.clientHeight;
  }

  function hhmm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  function exitApp() {
    try { tizen.application.getCurrentApplication().exit(); } catch (e) { toast('Afsluiten werkt alleen op de tv'); }
  }

  /* ============ Dialoog ============ */
  function dialog(title, text, buttons) {
    dialogState = { buttons: buttons, i: 0 };
    $('dialog-title').textContent = title;
    $('dialog-text').textContent = text || '';
    var box = $('dialog-btns');
    box.innerHTML = '';
    buttons.forEach(function (b) { box.appendChild(el('div', 'btn', b.label)); });
    $('dialog').className = buttons.length > 2 ? 'vertical' : '';
    renderDialog();
  }
  function renderDialog() {
    var bs = $('dialog-btns').children;
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('focus', i === dialogState.i);
  }
  function closeDialog() { $('dialog').className = 'hidden'; dialogState = null; }
  function dialogKey(code) {
    var n = dialogState.buttons.length;
    if (code === K.LEFT || code === K.UP) dialogState.i = (dialogState.i + n - 1) % n;
    else if (code === K.RIGHT || code === K.DOWN) dialogState.i = (dialogState.i + 1) % n;
    else if (code === K.ENTER) {
      var b = dialogState.buttons[dialogState.i];
      closeDialog();
      if (b.action) b.action();
      return;
    } else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { closeDialog(); return; }
    renderDialog();
  }

  /* ============ Eigen schermtoetsenbord (Android TV) ============ */
  // Op Android TV is het systeemtoetsenbord onbetrouwbaar met deze app; daarom een eigen toetsenbord.
  var useOSK = document.documentElement.className.indexOf('android') > -1;
  var osk = null;
  var OSK_ROWS = [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '@'],
    ['z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '-', '_'],
    [':', '/', '?', '=', '&', 'http://', '.com', ':8080'],
    ['⇧ Hoofdletters', 'Spatie', '⌫ Wissen', 'Alles wissen', '✓ Klaar']
  ];

  function openInput(input, label, onDone) {
    if (!useOSK) { input.focus(); return; }
    var rows = OSK_ROWS.map(function (r) { return r.slice(); });
    if (input.type === 'password') rows[5].splice(4, 0, '👁 Toon');
    osk = { input: input, label: label || '', rows: rows, r: 1, c: 0, shift: false, show: false, onDone: onDone };
    $('osk').className = '';
    renderOsk();
  }

  function openSearchInput() {
    openInput($('in-search'), 'Zoeken', function () {
      runSearch();
      if (browse.items.length) browse.zone = 'grid';
      renderBrowse();
    });
  }

  function oskText(k) {
    if (k.length === 1 && osk.shift) return k.toUpperCase();
    return k;
  }

  function renderOsk() {
    var v = osk.input.value || '';
    var shown = osk.input.type === 'password' && !osk.show ? v.replace(/./g, '•') : v;
    $('osk-label').textContent = osk.label;
    $('osk-value').textContent = shown;
    var html = '';
    for (var r = 0; r < osk.rows.length; r++) {
      html += '<div class="osk-row">';
      for (var c = 0; c < osk.rows[r].length; c++) {
        var k = osk.rows[r][c];
        var cls = 'osk-key' + (k.length > 2 ? ' wide' : '') + (k === 'Spatie' ? ' space' : '') +
          (r === osk.r && c === osk.c ? ' focus' : '') +
          ((k === '⇧ Hoofdletters' && osk.shift) || (k === '👁 Toon' && osk.show) ? ' on' : '') +
          (k === '✓ Klaar' ? ' done' : '');
        html += '<div class="' + cls + '">' + escHtml(oskText(k)) + '</div>';
      }
      html += '</div>';
    }
    $('osk-keys').innerHTML = html;
  }

  function oskSet(v) {
    osk.input.value = v;
    try { osk.input.dispatchEvent(new Event('input')); } catch (e) {
      var ev = document.createEvent('Event'); ev.initEvent('input', true, true); osk.input.dispatchEvent(ev);
    }
  }

  function oskClose() {
    var cb = osk.onDone;
    osk = null;
    $('osk').className = 'hidden';
    if (cb) cb();
  }

  function oskKey(code) {
    var rows = osk.rows;
    if (code === K.LEFT) osk.c = (osk.c + rows[osk.r].length - 1) % rows[osk.r].length;
    else if (code === K.RIGHT) osk.c = (osk.c + 1) % rows[osk.r].length;
    else if (code === K.UP || code === K.DOWN) {
      var from = rows[osk.r].length;
      osk.r = (osk.r + (code === K.UP ? rows.length - 1 : 1)) % rows.length;
      var to = rows[osk.r].length;
      osk.c = Math.min(to - 1, Math.round(osk.c * (to - 1) / Math.max(1, from - 1)));
    } else if (code === K.ENTER) {
      var k = rows[osk.r][osk.c], v = osk.input.value || '';
      if (k === '✓ Klaar') { oskClose(); return; }
      else if (k === '⇧ Hoofdletters') osk.shift = !osk.shift;
      else if (k === '👁 Toon') osk.show = !osk.show;
      else if (k === '⌫ Wissen') oskSet(v.slice(0, -1));
      else if (k === 'Alles wissen') oskSet('');
      else if (k === 'Spatie') oskSet(v + ' ');
      else oskSet(v + oskText(k));
    } else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { oskClose(); return; }
    else if (code === K.PLAYPAUSE) { oskClose(); return; }
    renderOsk();
  }

  /* ============ Instellen ============ */
  var setup = { mode: 'xtream', i: 0 };

  function setupFocusables() {
    var all = document.querySelectorAll('#screen-setup .f');
    var out = [];
    for (var i = 0; i < all.length; i++) if (all[i].offsetParent !== null) out.push(all[i]);
    return out;
  }
  function renderSetup() {
    $('fields-xtream').style.display = setup.mode === 'xtream' ? '' : 'none';
    $('fields-m3u').style.display = setup.mode === 'm3u' ? '' : 'none';
    var modes = document.querySelectorAll('#screen-setup .mode');
    for (var m = 0; m < modes.length; m++) modes[m].classList.toggle('active', modes[m].getAttribute('data-mode') === setup.mode);
    var f = setupFocusables();
    if (setup.i >= f.length) setup.i = f.length - 1;
    for (var i = 0; i < f.length; i++) f[i].classList.toggle('focus', i === setup.i);
  }
  function openSetup(err) {
    var c = Store.get('cfg', null);
    if (c) {
      setup.mode = c.mode || 'xtream';
      $('in-server').value = c.server || '';
      $('in-user').value = c.user || '';
      $('in-pass').value = c.pass || '';
      $('in-m3u').value = c.m3u || '';
    }
    $('setup-error').textContent = err || '';
    setup.i = 0;
    show('setup');
    renderSetup();
  }
  function setupKey(code) {
    var f = setupFocusables();
    var cur = f[setup.i];
    var editing = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (editing) {
      if (code === K.ENTER || code === K.IME_DONE || code === K.IME_CANCEL || code === K.BACK || code === K.DOWN) {
        document.activeElement.blur();
        if (code !== K.BACK && code !== K.IME_CANCEL) { setup.i = Math.min(f.length - 1, setup.i + 1); renderSetup(); }
      }
      return;
    }
    if (code === K.UP) setup.i = Math.max(0, setup.i - 1);
    else if (code === K.DOWN) setup.i = Math.min(f.length - 1, setup.i + 1);
    else if ((code === K.LEFT || code === K.RIGHT) && cur.classList.contains('mode')) {
      setup.mode = setup.mode === 'xtream' ? 'm3u' : 'xtream';
      setup.i = code === K.LEFT ? 0 : 1;
    } else if (code === K.ENTER) {
      if (cur.tagName === 'INPUT') {
        openInput(cur, cur.previousElementSibling ? cur.previousElementSibling.textContent : '', function () {
          setup.i = Math.min(setupFocusables().length - 1, setup.i + 1); renderSetup();
        });
        return;
      }
      if (cur.classList.contains('mode')) setup.mode = cur.getAttribute('data-mode');
      if (cur.id === 'btn-connect') { connect(); return; }
    } else if (code === K.BACK || code === K.ESC) {
      if (src) { openBrowse(); return; }
      dialog('StreamBox afsluiten?', '', [{ label: 'Afsluiten', action: exitApp }, { label: 'Annuleren' }]);
      return;
    }
    renderSetup();
  }

  function connect() {
    var c = {
      mode: setup.mode,
      server: $('in-server').value.trim(),
      user: $('in-user').value.trim(),
      pass: $('in-pass').value,
      m3u: $('in-m3u').value.trim(),
      liveExt: (Store.get('cfg', {}) || {}).liveExt || 'ts'
    };
    if (c.mode === 'xtream' && (!c.server || !c.user || !c.pass)) {
      $('setup-error').textContent = 'Vul server, gebruikersnaam en wachtwoord in.'; return;
    }
    if (c.mode === 'm3u' && !c.m3u) { $('setup-error').textContent = 'Vul de M3U-link in.'; return; }
    // M3U-link van een Xtream-provider? Dan Xtream gebruiken: sneller, met tv-gids en posters
    if (c.mode === 'm3u') {
      var x = xtreamFromM3U(c.m3u);
      if (x) {
        c.mode = 'xtream'; c.server = x.server; c.user = x.user; c.pass = x.pass;
        $('in-server').value = x.server; $('in-user').value = x.user; $('in-pass').value = x.pass;
        setup.mode = 'xtream';
        toast('Xtream-link herkend, ik verbind via Xtream Codes');
      }
    }
    start(c, true);
  }

  function start(c, fromSetup) {
    var s = createSource(c);
    loading(true, c.mode === 'm3u' ? 'Playlist laden…' : 'Verbinden met server…');
    s.login().then(function (info) {
      loading(false);
      src = s; cfg = c; account = info;
      Store.set('cfg', c);
      browse.tab = 0; browse.cats = []; browse.catIdx = 0;
      browse.autoplay = null;
      var last = Store.get('last_live', null);
      if (!fromSetup && !booted && Store.get('autolive', false) && last && last.catId) browse.autoplay = last;
      booted = true;
      openBrowse(true);
    }).catch(function (e) {
      loading(false);
      if (fromSetup) $('setup-error').textContent = e.message;
      else openSetup(e.message);
    });
  }

  /* ============ Bladeren ============ */
  var browse = {
    tab: 0, zone: 'cats', cats: [], catIdx: 0, loadedCat: -1,
    items: [], idx: 0, rendered: 0, setIdx: 0, token: 0
  };
  var catTimer = null, epgTimer = null;

  function type() { return TYPES[browse.tab]; }
  function cols() { return type() === 'live' ? 1 : COLS; }
  function favKey(t) { t = t || type(); if (t === 'guide') t = 'live'; return 'fav_' + t; }
  function favs(t) { return Store.get(favKey(t), []); }
  function isFav(item) {
    var f = favs();
    for (var i = 0; i < f.length; i++) if (f[i].id === item.id) return true;
    return false;
  }

  function openBrowse(reload) {
    show('browse');
    if (reload || !browse.cats.length) loadTab();
    else renderBrowse();
  }

  function loadTab() {
    var t = type();
    browse.cats = []; browse.items = []; browse.catIdx = 0; browse.loadedCat = -1; browse.idx = 0;
    $('grid').innerHTML = ''; $('cats').innerHTML = ''; $('empty').textContent = '';
    $('epg').textContent = '';
    setSearchMode(false);
    if (t === 'settings') { browse.zone = browse.zone === 'tabs' ? 'tabs' : 'settings'; renderSettings(); renderBrowse(); return; }
    var tok = ++browse.token;
    loading(true, 'Categorieën laden…');
    src.categories(t === 'guide' ? 'live' : t).then(function (cats) {
      if (tok !== browse.token) return;
      loading(false);
      var list = t === 'guide' ? [{ id: '__fav', name: '★  Favorieten' }] :
        [{ id: '__search', name: '🔍  Zoeken' }, { id: '__fav', name: '★  Favorieten' }];
      if (t === 'live') list.push({ id: '__recent', name: '🕘  Laatst gekeken' });
      else if (t !== 'guide') list.push({ id: '__resume', name: '▶  Verder kijken' });
      browse.cats = list.concat(cats);
      // start in de eerste echte categorie
      browse.catIdx = Math.min(list.length, browse.cats.length - 1);
      if (browse.autoplay) {
        for (var ci = 0; ci < browse.cats.length; ci++) if (browse.cats[ci].id === browse.autoplay.catId) browse.catIdx = ci;
      }
      renderCats();
      loadCat(browse.catIdx);
      renderBrowse();
    }).catch(function (e) {
      loading(false);
      $('empty').textContent = 'Kon categorieën niet laden: ' + e.message;
      renderBrowse();
    });
  }

  function renderCats() {
    var box = $('cats');
    box.innerHTML = '';
    browse.cats.forEach(function (c) { box.appendChild(el('div', 'cat', c.name)); });
  }

  function loadCat(i) {
    var t = type(), c = browse.cats[i];
    if (!c) return;
    var tok = ++browse.token;
    browse.loadedCat = i;
    browse.idx = 0;
    browse.items = [];
    browse.all = null;
    browse.rendered = 0;
    $('grid').innerHTML = '';
    $('grid').scrollTop = 0;
    $('empty').textContent = '';
    clearTimeout(searchTimer);
    setSearchMode(t !== 'guide', c);
    if (c.id === '__search') { startSearch(tok); return; }
    var p;
    if (t === 'guide') {
      $('empty').textContent = 'Laden…';
      p = c.id === '__fav' ? Promise.resolve(favs('live')) : src.items('live', c.id);
      p.then(function (items) {
        if (tok !== browse.token) return;
        browse.items = items;
        $('empty').textContent = items.length ? '' : (c.id === '__fav' ? 'Nog geen favoriete zenders.' : 'Deze categorie is leeg.');
        if (!items.length && browse.zone === 'grid') browse.zone = 'cats';
        guideReset();
        renderBrowse();
      }).catch(function (e) { if (tok === browse.token) $('empty').textContent = 'Laden mislukt: ' + e.message; });
      return;
    }
    if (c.id === '__fav') p = Promise.resolve(favs(t));
    else if (c.id === '__recent') p = Promise.resolve(Store.get('recent_live', []));
    else if (c.id === '__resume') p = Promise.resolve(Store.get('recent_' + t, []).filter(function (it) {
      return t !== 'movie' || !Player.isDone('movie_' + it.id);
    }));
    else { $('empty').textContent = 'Laden…'; p = src.items(t, c.id); }
    p.then(function (items) {
      if (tok !== browse.token) return;
      browse.items = browse.all = items;
      browse.rendered = 0;
      $('empty').textContent = items.length ? '' :
        (c.id === '__fav' ? 'Nog geen favorieten. Houd OK ingedrukt bij een item en kies "Toevoegen aan favorieten".' :
          c.id === '__resume' ? 'Nog niets om verder te kijken.' :
          c.id === '__recent' ? 'Je hebt nog geen zenders bekeken.' : 'Deze categorie is leeg.');
      if (!items.length && browse.zone === 'grid') browse.zone = 'cats';
      renderMore();
      renderBrowse();
      if (browse.autoplay && t === 'live') {
        var ap = browse.autoplay;
        browse.autoplay = null;
        for (var k = 0; k < items.length; k++) if (items[k].id === ap.item.id) {
          browse.zone = 'grid';
          while (browse.rendered <= k) renderMore();
          playLive(k);
          return;
        }
      }
    }).catch(function (e) {
      if (tok !== browse.token) return;
      $('empty').textContent = 'Laden mislukt: ' + e.message;
      if (browse.zone === 'grid') browse.zone = 'cats';
      renderBrowse();
    });
  }

  function makeCard(item, t) {
    var d;
    if (t === 'live') {
      d = el('div', 'row');
      var logo = el('div', 'logo');
      if (item.icon) {
        var im = new Image();
        im.onerror = function () { logo.textContent = (item.name || '?').charAt(0); im.remove(); };
        im.src = item.icon;
        logo.appendChild(im);
      } else logo.textContent = (item.name || '?').charAt(0);
      d.appendChild(el('span', 'num', esc(item.num)));
      logo.appendChild(el('i', 'live'));
      d.appendChild(logo);
      var mid = el('div', 'mid');
      mid.appendChild(el('span', 'name', esc(item.name)));
      if (cfg && cfg.mode === 'xtream') mid.appendChild(el('span', 'now', ''));
      d.appendChild(mid);
      d._item = item;
      if (nowIO && cfg && cfg.mode === 'xtream') nowIO.observe(d);
      if (item.catName && browse.cats[browse.loadedCat] && browse.cats[browse.loadedCat].id === '__search') d.appendChild(el('span', 'last', item.catName));
      var lastLive = Store.get('last_live', null);
      if (lastLive && lastLive.item.id === item.id) d.appendChild(el('span', 'last', 'laatst gekeken'));
    } else {
      d = el('div', 'card');
      var poster = el('div', 'poster');
      var ph = el('div', 'ph', esc(cleanName(item.name)));
      poster.appendChild(ph);
      imgInto(poster, item.icon, function () { ph.style.display = 'none'; });
      var rating = parseFloat(item.rating);
      if (rating > 0) {
        var rt = el('div', 'rate');
        rt.innerHTML = '<b>★</b>' + rating.toFixed(1).replace('.', ',');
        poster.appendChild(rt);
      }
      d.appendChild(poster);
      d.appendChild(el('div', 'title', esc(cleanName(item.name))));
      var yr = item.year ? String(item.year).slice(0, 4) : '';
      if (t === 'movie') {
        var gp = Player.pos('movie_' + item.id);
        if (gp && gp.d && !Player.isDone('movie_' + item.id)) yr = 'Nog ' + minutesLeft(gp.d - gp.p);
      }
      d.appendChild(el('div', 'yr', yr));
      if (t === 'movie') {
        var pr = Player.progress('movie_' + item.id);
        if (pr >= 1) poster.appendChild(el('div', 'done-mark', '✓ Gezien'));
        else if (pr > 0) { var bar = el('div', 'prog'); var fill = el('i'); fill.style.width = Math.round(pr * 100) + '%'; bar.appendChild(fill); poster.appendChild(bar); }
      } else if (t === 'series') {
        var le = Store.get('last_ep_' + item.id, null);
        if (le && le.label) poster.appendChild(el('div', 'badge', le.label));
      }
    }
    if (isFav(item)) d.classList.add('fav');
    return d;
  }

  function renderMore() {
    if (type() === 'guide') return;
    var t = type(), frag = document.createDocumentFragment();
    var end = Math.min(browse.items.length, browse.rendered + PAGE);
    for (var i = browse.rendered; i < end; i++) frag.appendChild(makeCard(browse.items[i], t));
    $('grid').appendChild(frag);
    browse.rendered = end;
    $('grid').className = t === 'live' ? 'list' : 'posters';
  }

  function renderBrowse() {
    var t = type();
    var tabs = $('tabs').children;
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].classList.toggle('active', i === browse.tab);
      tabs[i].classList.toggle('focus', browse.zone === 'tabs' && i === browse.tab);
    }
    var isSet = t === 'settings', isGuide = t === 'guide';
    $('cats').style.display = isSet ? 'none' : '';
    $('grid').style.display = isSet || isGuide ? 'none' : '';
    $('guide').style.display = isGuide ? '' : 'none';
    if (isGuide) renderGuide();
    $('settings').style.display = isSet ? '' : 'none';

    var cs = $('cats').children;
    for (var c = 0; c < cs.length; c++) {
      cs[c].classList.toggle('active', c === browse.loadedCat);
      cs[c].classList.toggle('focus', browse.zone === 'cats' && c === browse.catIdx);
    }
    ensureVisible(cs[browse.catIdx], $('cats'));

    var gs = $('grid').children;
    var prev = $('grid').querySelector('.focus');
    if (prev) prev.classList.remove('focus');
    if (browse.zone === 'grid' && gs[browse.idx]) {
      gs[browse.idx].classList.add('focus');
      ensureVisible(gs[browse.idx], $('grid'));
    }

    if (isSet) {
      var ss = $('settings').querySelectorAll('.btn');
      for (var s = 0; s < ss.length; s++) ss[s].classList.toggle('focus', browse.zone === 'settings' && s === browse.setIdx);
      if (browse.zone === 'settings') ensureVisible(ss[browse.setIdx], $('settings'), 30);
    }

    $('searchbar').classList.toggle('focus', browse.zone === 'search');
    var hint = '';
    if (isGuide && browse.zone === 'grid') hint = '◀ ▶  programma     ▲▼  zender     OK  kijken / info     TERUG  categorieën';
    else if (browse.zone === 'search') hint = 'OK  typen     ▼  resultaten     ◀  categorieën';
    else if (browse.zone === 'grid') hint = 'OK  ' + (t === 'series' ? 'openen' : 'afspelen') + '     OK ingedrukt houden  opties     TERUG  categorieën';
    else if (browse.zone === 'cats') hint = '▲▼  categorie     ▶  naar items     TERUG  menu';
    else if (browse.zone === 'tabs') hint = '◀ ▶  Live TV · Films · Series     ▼  openen';
    $('hint').textContent = hint;

    if (t === 'live' && browse.zone === 'grid') scheduleEpg();
    else if (!(isGuide && browse.zone === 'grid')) $('epg').textContent = '';
  }

  function scheduleEpg() {
    clearTimeout(epgTimer);
    $('epg').textContent = '';
    var item = browse.items[browse.idx];
    if (!item || cfg.mode !== 'xtream') return;
    epgTimer = setTimeout(function () {
      src.shortEpg(item).then(function (list) {
        if (browse.items[browse.idx] !== item || !list.length) return;
        var now = list[0], next = list[1];
        $('epg').textContent = 'Nu: ' + now.title + '  (' + hhmm(now.start) + '–' + hhmm(now.end) + ')' +
          (next ? '     Straks: ' + next.title + '  (' + hhmm(next.start) + ')' : '');
      }).catch(function () {});
    }, 450);
  }

  function moveGrid(delta) {
    var n = browse.items.length;
    if (!n) return;
    var ni = browse.idx + delta;
    if (ni < 0 || ni >= n) return false;
    browse.idx = ni;
    if (browse.idx >= browse.rendered - cols() * 3 && browse.rendered < n) renderMore();
    return true;
  }

  function browseKey(code) {
    var t = type(), c = cols();
    var inSearch = $('content').classList.contains('searching');   // zoekbalk zichtbaar
    // tijdens typen in het zoekveld: alleen afronden/annuleren afvangen
    if (document.activeElement === $('in-search')) {
      if (code === K.ENTER || code === K.IME_DONE || code === K.IME_CANCEL || code === K.BACK || code === K.DOWN || code === K.ESC) {
        $('in-search').blur();
        runSearch();
        if ((code === K.ENTER || code === K.IME_DONE || code === K.DOWN) && browse.items.length) browse.zone = 'grid';
        renderBrowse();
      }
      return;
    }
    if (t === 'guide' && browse.zone === 'grid' && browse.items.length) { guideKey(code); return; }
    if (browse.zone === 'search') {
      if (code === K.ENTER) { openSearchInput(); return; }
      else if (code === K.DOWN) { if (browse.items.length) browse.zone = 'grid'; }
      else if (code === K.UP) browse.zone = 'tabs';
      else if (code === K.LEFT || code === K.BACK || code === K.ESC || code === K.BACKSPACE) browse.zone = 'cats';
      renderBrowse();
      return;
    }
    if (browse.zone === 'tabs') {
      if (code === K.LEFT && browse.tab > 0) { browse.tab--; loadTab(); return; }
      if (code === K.RIGHT && browse.tab < TYPES.length - 1) { browse.tab++; loadTab(); return; }
      if (code === K.DOWN || code === K.ENTER) browse.zone = t === 'settings' ? 'settings' : 'cats';
      else if (code === K.BACK || code === K.ESC) {
        dialog('StreamBox afsluiten?', '', [{ label: 'Afsluiten', action: exitApp }, { label: 'Annuleren' }]);
        return;
      }
    } else if (browse.zone === 'cats') {
      if (code === K.UP) {
        if (browse.catIdx > 0) { browse.catIdx--; queueCat(); } else browse.zone = 'tabs';
      } else if (code === K.DOWN) {
        if (browse.catIdx < browse.cats.length - 1) { browse.catIdx++; queueCat(); }
      } else if (code === K.RIGHT || code === K.ENTER) {
        if (browse.loadedCat !== browse.catIdx) { clearTimeout(catTimer); loadCat(browse.catIdx); }
        if (browse.cats[browse.catIdx] && browse.cats[browse.catIdx].id === '__search') {
          browse.zone = 'search';
          if (code === K.ENTER || !$('in-search').value) { renderBrowse(); openSearchInput(); return; }
        } else browse.zone = 'grid'; // valt terug naar 'cats' als de categorie leeg blijkt
      } else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) browse.zone = 'tabs';
    } else if (browse.zone === 'grid' && !browse.items.length) {
      if (code === K.LEFT || code === K.BACK || code === K.ESC || code === K.BACKSPACE) browse.zone = 'cats';
      else if (code === K.UP) browse.zone = inSearch ? 'search' : 'tabs';
    } else if (browse.zone === 'grid') {
      if (code === K.LEFT) { if (browse.idx % c === 0) browse.zone = 'cats'; else moveGrid(-1); }
      else if (code === K.RIGHT) { if ((browse.idx + 1) % c !== 0) moveGrid(1); }
      else if (code === K.UP) { if (!moveGrid(-c)) browse.zone = inSearch ? 'search' : 'tabs'; }
      else if (code === K.DOWN) { if (!moveGrid(c) && browse.idx < browse.items.length - 1 && c > 1) moveGrid(browse.items.length - 1 - browse.idx); }
      else if (code === K.CHUP || code === K.KB_PGUP) { moveGrid(Math.max(-browse.idx, -c * 4)); }
      else if (code === K.CHDOWN || code === K.KB_PGDN) {
        var jump = Math.min(c * 4, browse.items.length - 1 - browse.idx);
        while (browse.rendered < Math.min(browse.items.length, browse.idx + jump + 1)) renderMore();
        moveGrid(jump);
      }
      else if (code === K.ENTER) { openItem(browse.items[browse.idx]); return; }
      else if (code === K.YELLOW || code === K.KB_F) { toggleFav(browse.items[browse.idx]); }
      else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) browse.zone = 'cats';
    } else if (browse.zone === 'settings') {
      var btns = $('settings').querySelectorAll('.btn');
      if (code === K.UP) { if (browse.setIdx > 0) browse.setIdx--; else browse.zone = 'tabs'; }
      else if (code === K.DOWN) browse.setIdx = Math.min(btns.length - 1, browse.setIdx + 1);
      else if (code === K.ENTER) { settingsAction(btns[browse.setIdx].getAttribute('data-a')); return; }
      else if (code === K.BACK || code === K.ESC) browse.zone = 'tabs';
    }
    renderBrowse();
  }

  /* ============ TV-gids ============ */
  var G = { ROWS: 8, ROWH: 96, CHW: 330, MIN: 180 };   // 3 uur zichtbaar
  var gd = { start: 0, row: 0, top: 0, t: 0, cache: {}, loading: {}, queue: 0 };
  function half(ms) { return Math.floor(ms / 1800000) * 1800000; }
  function guideReset() {
    var now = Date.now();
    gd.start = half(now); gd.t = now; gd.row = 0; gd.top = 0;
  }
  function guideWidth() { return ($('guide').clientWidth || 1340) - G.CHW - 10; }
  function pxPerMs() { return guideWidth() / (G.MIN * 60000); }

  function progsOf(item) {
    var c = gd.cache[item.id];
    return c ? c.list : null;
  }
  function focusedProg(item) {
    var l = progsOf(item);
    if (!l || !l.length) return null;
    for (var i = 0; i < l.length; i++) if (l[i].start.getTime() <= gd.t && l[i].end.getTime() > gd.t) return { p: l[i], i: i };
    // dichtstbijzijnde
    var best = null, bd = 1e15;
    for (var j = 0; j < l.length; j++) {
      var d = Math.min(Math.abs(l[j].start.getTime() - gd.t), Math.abs(l[j].end.getTime() - gd.t));
      if (d < bd) { bd = d; best = { p: l[j], i: j }; }
    }
    return best;
  }

  function fetchGuide() {
    var from = gd.top, to = Math.min(browse.items.length, gd.top + G.ROWS + 4);
    for (var i = from; i < to; i++) {
      var it = browse.items[i];
      if (!it) continue;
      var c = gd.cache[it.id];
      if (gd.loading[it.id] || (c && Date.now() - c.at < 20 * 60000)) continue;
      if (gd.queue >= 4) return;   // max 4 tegelijk
      gd.loading[it.id] = true; gd.queue++;
      (function (item) {
        src.guide(item).then(function (list) {
          gd.cache[item.id] = { at: Date.now(), list: list };
        }).catch(function () {
          gd.cache[item.id] = { at: Date.now(), list: [] };
        }).then(function () {
          gd.loading[item.id] = false; gd.queue--;
          if (type() === 'guide' && screen === 'browse') renderGuide();
          fetchGuide();
        });
      })(it);
    }
  }

  function renderGuide() {
    var box = $('guide');
    if (!browse.items.length) { box.innerHTML = ''; return; }
    var ppm = pxPerMs(), W = guideWidth(), wEnd = gd.start + G.MIN * 60000, now = Date.now();
    var html = '<div class="g-head"><div class="g-day">' + dayLabel(new Date(gd.start)) + '</div><div class="g-times">';
    for (var t = gd.start; t < wEnd; t += 1800000) {
      html += '<span style="left:' + Math.round((t - gd.start) * ppm) + 'px">' + hhmm(new Date(t)) + '</span>';
    }
    html += '</div></div><div class="g-rows">';
    var focusInfo = null;
    for (var r = gd.top; r < Math.min(browse.items.length, gd.top + G.ROWS); r++) {
      var item = browse.items[r], isRow = r === gd.row && browse.zone === 'grid';
      html += '<div class="g-row' + (isRow ? ' cur' : '') + '"><div class="g-ch">' +
        '<span class="g-num">' + escHtml(item.num) + '</span>' +
        (item.icon ? '<img src="' + escHtml(item.icon) + '" onerror="this.style.display=\'none\'">' : '') +
        '<span class="g-name">' + escHtml(item.name) + '</span></div><div class="g-line" style="width:' + W + 'px">';
      var l = progsOf(item), fp = isRow ? focusedProg(item) : null;
      if (l === null) html += '<div class="g-prog g-wait" style="left:0;width:' + W + 'px">Laden…</div>';
      else if (!l.length) html += '<div class="g-prog g-none' + (isRow ? ' focus' : '') + '" style="left:0;width:' + W + 'px">Geen gids-informatie</div>';
      else {
        for (var k = 0; k < l.length; k++) {
          var p = l[k], ps = p.start.getTime(), pe = p.end.getTime();
          if (pe <= gd.start || ps >= wEnd) continue;
          var x = Math.max(0, (ps - gd.start) * ppm), x2 = Math.min(W, (pe - gd.start) * ppm);
          var cls = 'g-prog' + (ps <= now && pe > now ? ' now' : '') + (fp && fp.p === p ? ' focus' : '');
          html += '<div class="' + cls + '" style="left:' + Math.round(x) + 'px;width:' + Math.max(4, Math.round(x2 - x) - 4) + 'px">' +
            '<b>' + escHtml(p.title) + '</b><i>' + hhmm(p.start) + ' – ' + hhmm(p.end) + '</i></div>';
        }
      }
      html += '</div></div>';
      if (isRow) focusInfo = { item: item, fp: fp, l: l };
    }
    html += '</div>';
    if (now >= gd.start && now < wEnd) html += '<div class="g-nowline" style="left:' + (G.CHW + 10 + Math.round((now - gd.start) * ppm)) + 'px"></div>';
    box.innerHTML = html;
    // details van het gekozen programma onderin
    if (browse.zone === 'grid' && focusInfo) {
      var f = focusInfo.fp;
      $('epg').textContent = f ? (f.p.title + '   ' + hhmm(f.p.start) + '–' + hhmm(f.p.end) + (f.p.desc ? '   ·   ' + f.p.desc : ''))
        : focusInfo.item.name;
    }
    fetchGuide();
  }

  function dayLabel(d) {
    var days = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var dd = new Date(d.getTime()); dd.setHours(0, 0, 0, 0);
    var diff = Math.round((dd - today) / 86400000);
    return diff === 0 ? 'Vandaag' : diff === 1 ? 'Morgen' : days[d.getDay()] + ' ' + d.getDate() + '-' + (d.getMonth() + 1);
  }

  function ensureGuideWindow() {
    var wEnd = gd.start + G.MIN * 60000;
    var minStart = half(Date.now());
    while (gd.t >= wEnd - 20 * 60000) { gd.start += 3600000; wEnd += 3600000; }
    while (gd.t < gd.start + 10 * 60000 && gd.start > minStart) { gd.start -= 3600000; }
    if (gd.start < minStart) gd.start = minStart;
  }

  function guideKey(code) {
    var n = browse.items.length, item = browse.items[gd.row];
    var fp = focusedProg(item), l = progsOf(item) || [];
    var now = Date.now();
    if (code === K.UP) { if (gd.row > 0) gd.row--; else { browse.zone = 'tabs'; renderBrowse(); return; } }
    else if (code === K.DOWN) { if (gd.row < n - 1) gd.row++; }
    else if (code === K.CHUP || code === K.KB_PGUP) gd.row = Math.max(0, gd.row - G.ROWS);
    else if (code === K.CHDOWN || code === K.KB_PGDN) gd.row = Math.min(n - 1, gd.row + G.ROWS);
    else if (code === K.RIGHT) {
      if (fp && fp.i < l.length - 1) gd.t = Math.max(l[fp.i + 1].start.getTime(), now) + 60000;
      else gd.t += 30 * 60000;
    } else if (code === K.LEFT) {
      if (fp && fp.i > 0 && l[fp.i - 1].end.getTime() > now) gd.t = Math.max(l[fp.i - 1].start.getTime(), now) + 60000;
      else if (gd.t - 30 * 60000 > now) gd.t -= 30 * 60000;
      else { browse.zone = 'cats'; gd.t = now; ensureGuideWindow(); renderBrowse(); return; }
    } else if (code === K.ENTER) { guideSelect(); return; }
    else if (code === K.YELLOW || code === K.KB_F) { browse.idx = gd.row; toggleFav(item); }
    else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { browse.zone = 'cats'; renderBrowse(); return; }
    if (gd.row < gd.top) gd.top = gd.row;
    if (gd.row >= gd.top + G.ROWS) gd.top = gd.row - G.ROWS + 1;
    ensureGuideWindow();
    renderBrowse();
  }

  function guideSelect() {
    var item = browse.items[gd.row], f = focusedProg(item), now = Date.now();
    browse.idx = gd.row;
    if (!f || (f.p.start.getTime() <= now && f.p.end.getTime() > now)) { playLive(gd.row); return; }
    dialog(f.p.title, hhmm(f.p.start) + ' – ' + hhmm(f.p.end) + '  ·  ' + item.name + (f.p.desc ? '\n\n' + f.p.desc : ''), [
      { label: '▶  Nu kijken op ' + item.name, action: function () { playLive(gd.row); } },
      { label: 'Sluiten' }
    ]);
  }

  // elke minuut de nu-lijn bijwerken
  setInterval(function () { if (screen === 'browse' && type() === 'guide') renderGuide(); }, 60000);

  /* ============ Zoeken ============ */
  var searchIndex = {};      // per type: [{item, key}]
  var searchTimer = null;

  function norm(s) {
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
    return s.replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // zoekbalk: in "Zoeken" over alles, in een gewone categorie alleen daarbinnen
  function setSearchMode(on, c) {
    $('searchbar').style.display = on ? '' : 'none';
    $('content').classList.toggle('searching', on);
    if (!on) return;
    var all = c.id === '__search';
    $('in-search').value = all ? Store.get('q_' + type(), '') : '';
    $('in-search').placeholder = all ? 'Zoek in alle categorieën…' : 'Zoek in ' + (c.id.indexOf('__') === 0 ? c.name.replace(/^\S+\s+/, '') : c.name) + '…';
    $('search-count').textContent = '';
  }

  function startSearch(tok) {
    var t = type();
    if (searchIndex[t]) { runSearch(); return; }
    $('empty').textContent = 'Zoekindex laden… (eenmalig, kan even duren bij grote lijsten)';
    src.allItems(t).then(function (all) {
      searchIndex[t] = all.map(function (it) { return { item: it, key: norm(it.name) }; });
      if (tok === browse.token || type() === t) runSearch();
    }).catch(function (e) {
      $('empty').textContent = 'Zoeken niet beschikbaar: ' + e.message;
    });
  }

  function runSearch() {
    clearTimeout(searchTimer);
    var t = type(), cat = browse.cats[browse.loadedCat];
    if (!cat) return;
    var q = $('in-search').value;
    if (cat.id !== '__search') { filterCat(q); return; }
    Store.set('q_' + t, q);
    var words = norm(q).split(' ').filter(Boolean);
    var idx = searchIndex[t];
    if (!idx) return;
    browse.idx = 0; browse.rendered = 0;
    $('grid').innerHTML = ''; $('grid').scrollTop = 0;
    if (!words.length) {
      browse.items = [];
      $('search-count').textContent = '';
      $('empty').textContent = 'Druk op OK en typ een naam. Er wordt in alle categorieën gezocht (' + idx.length + ' items).';
      renderBrowse();
      return;
    }
    var first = words[0], hits = [];
    for (var i = 0; i < idx.length; i++) {
      var k = idx[i].key, ok = true;
      for (var w = 0; w < words.length; w++) if (k.indexOf(words[w]) === -1) { ok = false; break; }
      if (!ok) continue;
      // score: begint met zoekterm > woord begint met zoekterm > ergens in de naam
      var score = k.indexOf(first) === 0 ? 0 : (' ' + k).indexOf(' ' + first) > -1 ? 1 : 2;
      hits.push({ s: score, l: k.length, item: idx[i].item });
    }
    hits.sort(function (a, b) { return a.s - b.s || a.l - b.l; });
    browse.items = hits.slice(0, 500).map(function (h) { return h.item; });
    $('search-count').textContent = hits.length ? hits.length + (hits.length > 500 ? ' (eerste 500)' : '') + ' resultaten' : '';
    $('empty').textContent = hits.length ? '' : 'Niets gevonden voor "' + q + '".';
    renderMore();
    renderBrowse();
  }

  // alleen binnen de geopende categorie; volgorde van de lijst blijft staan
  function filterCat(q) {
    if (!browse.all) return;
    var words = norm(q).split(' ').filter(Boolean);
    browse.items = !words.length ? browse.all : browse.all.filter(function (it) {
      var k = norm(it.name);
      return words.every(function (w) { return k.indexOf(w) > -1; });
    });
    browse.idx = 0; browse.rendered = 0;
    $('grid').innerHTML = ''; $('grid').scrollTop = 0;
    $('search-count').textContent = words.length ? browse.items.length + ' van ' + browse.all.length : '';
    $('empty').textContent = browse.items.length || !words.length ? '' : 'Niets gevonden voor "' + q + '" in deze categorie. Kies links "Zoeken" om overal te zoeken.';
    renderMore();
    renderBrowse();
  }

  function queueCat() {
    clearTimeout(catTimer);
    catTimer = setTimeout(function () { if (browse.catIdx !== browse.loadedCat) loadCat(browse.catIdx); }, 350);
  }

  function toggleFav(item) {
    if (!item) return;
    var f = favs(), found = -1;
    item = stripItem(item);
    for (var i = 0; i < f.length; i++) if (f[i].id === item.id) found = i;
    if (found > -1) { f.splice(found, 1); toast('Verwijderd uit favorieten'); }
    else { f.unshift(item); toast('★ Toegevoegd aan favorieten'); }
    Store.set(favKey(), f);
    var card = $('grid').children[browse.idx];
    if (card) card.classList.toggle('fav', found === -1);
    if (browse.cats[browse.loadedCat] && browse.cats[browse.loadedCat].id === '__fav') loadCat(browse.loadedCat);
  }

  // alleen bewaren wat nodig is (geen afleveringslijsten van M3U)
  function stripItem(item) {
    var c = {};
    for (var k in item) if (k !== '_eps') c[k] = item[k];
    if (item._eps) c._eps = item._eps; // M3U-series hebben de afleveringen nodig
    return c;
  }
  function addRecent(t, item) {
    var list = Store.get('recent_' + t, []).filter(function (x) { return x.id !== item.id; });
    list.unshift(stripItem(item));
    Store.set('recent_' + t, list.slice(0, 40));
  }
  function removeRecent(t, item) {
    Store.set('recent_' + t, Store.get('recent_' + t, []).filter(function (x) { return x.id !== item.id; }));
  }

  /* ============ Optiemenu (OK lang indrukken) ============ */
  function itemMenu() {
    var t = type(), item = browse.items[browse.idx];
    if (!item) return;
    var cat = browse.cats[browse.loadedCat] || {};
    var fav = isFav(item);
    var btns = [];
    if (t === 'live') {
      btns.push({ label: '▶  Kijken', action: function () { playLive(browse.idx); } });
    } else if (t === 'movie') {
      var key = 'movie_' + item.id, pos = Player.savedPos(key);
      if (pos) btns.push({ label: '▶  Verder kijken vanaf ' + Player.fmt(pos), action: function () { playMovie(item, pos); } });
      btns.push({ label: pos ? '↺  Vanaf het begin' : '▶  Afspelen', action: function () { playMovie(item, 0); } });
      btns.push(Player.isDone(key)
        ? { label: '○  Markeren als niet gezien', action: function () { Player.setDone(key, false); refreshGrid(); } }
        : { label: '✓  Markeren als gezien', action: function () { Player.setDone(key, true); refreshGrid(); } });
    } else {
      btns.push({ label: '▶  Openen', action: function () { openSeries(item); } });
    }
    btns.push({ label: fav ? '☆  Verwijderen uit favorieten' : '★  Toevoegen aan favorieten', action: function () { toggleFav(item); } });
    if (cat.id === '__recent' || cat.id === '__resume') {
      btns.push({ label: '✕  Verwijderen uit deze lijst', action: function () {
        removeRecent(t, item);
        if (t === 'movie') Player.clearPos('movie_' + item.id);
        loadCat(browse.loadedCat);
      } });
    }
    btns.push({ label: 'Annuleren' });
    dialog(item.name, '', btns);
  }

  function refreshGrid() {
    if (type() === 'guide') { renderBrowse(); return; }
    var keep = browse.idx, n = browse.rendered;
    $('grid').innerHTML = '';
    browse.rendered = 0;
    while (browse.rendered < n) renderMore();
    browse.idx = keep;
    renderBrowse();
  }

  function episodeMenu() {
    var season = ser.info.seasons[ser.s], ep = season.episodes[ser.e];
    var key = 'ep_' + ep.id, pos = Player.savedPos(key);
    var btns = [];
    if (pos) btns.push({ label: '▶  Verder kijken vanaf ' + Player.fmt(pos), action: function () { playEpisode(ser.s, ser.e, pos); } });
    btns.push({ label: pos ? '↺  Vanaf het begin' : '▶  Afspelen', action: function () { playEpisode(ser.s, ser.e, 0); } });
    btns.push(Player.isDone(key)
      ? { label: '○  Markeren als niet gezien', action: function () { Player.setDone(key, false); renderEpisodes(); renderSeries(); } }
      : { label: '✓  Markeren als gezien', action: function () { Player.setDone(key, true); renderEpisodes(); renderSeries(); } });
    btns.push({ label: '✓  Seizoen ' + season.num + ' helemaal als gezien markeren', action: function () {
      season.episodes.forEach(function (e) { Player.setDone('ep_' + e.id, true); }); renderEpisodes(); renderSeries();
    } });
    btns.push({ label: 'Annuleren' });
    dialog('Aflevering ' + ep.num + (ep.title ? ' – ' + ep.title : ''), '', btns);
  }

  /* ============ Instellingen ============ */
  function renderSettings() {
    var box = $('settings');
    var rows = [];
    if (cfg.mode === 'xtream') {
      rows.push(['Bron', 'Xtream Codes – ' + cfg.server]);
      rows.push(['Gebruiker', cfg.user]);
      if (account) {
        rows.push(['Status', account.status || '-']);
        rows.push(['Geldig tot', account.expires]);
        rows.push(['Verbindingen', (account.activeConnections || 0) + ' / ' + (account.maxConnections || '-')]);
      }
    } else {
      rows.push(['Bron', 'M3U-playlist']);
      if (account && account.counts) rows.push(['Inhoud', account.counts]);
    }
    rows.push(['App-versie', 'StreamBox 1.3.0']);
    var info = '<div class="info">';
    rows.forEach(function (r) {
      info += '<div class="kv"><span>' + escHtml(r[0]) + '</span><b>' + escHtml(r[1]) + '</b></div>';
    });
    info += '</div>';
    var html = '<div class="set-btns">';
    html += '<div class="btn" data-a="reload">Gegevens vernieuwen</div>';
    if (cfg.mode === 'xtream') html += '<div class="btn" data-a="fmt">Live-formaat: ' + (cfg.liveExt === 'm3u8' ? 'HLS (.m3u8)' : 'MPEG-TS (.ts)') + '</div>';
    html += '<div class="btn" data-a="autolive">Laatste zender bij opstarten: ' + (Store.get('autolive', false) ? 'aan' : 'uit') + '</div>';
    html += '<div class="btn" data-a="history">Kijkgeschiedenis wissen</div>';
    html += '<div class="btn" data-a="clear">Favorieten en geschiedenis wissen</div>';
    html += '<div class="btn" data-a="avmode">Videolaag: ' + Store.get('avmode', 'onzichtbaar') + '</div>';
    html += '<div class="btn" data-a="diag">Diagnosemodus (speler): ' + (Store.get('diag', false) ? 'aan' : 'uit') + '</div>';
    html += '<div class="btn" data-a="source">Andere bron / uitloggen</div>';
    html += '<div class="btn" data-a="exit">App afsluiten</div>';
    html += '</div>' + info;
    box.innerHTML = html;
    browse.setIdx = Math.min(browse.setIdx, box.querySelectorAll('.btn').length - 1);
  }
  function escHtml(s) { return esc(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function settingsAction(a) {
    if (a === 'reload') { start(cfg, false); }
    else if (a === 'fmt') {
      cfg.liveExt = cfg.liveExt === 'm3u8' ? 'ts' : 'm3u8';
      Store.set('cfg', cfg);
      src.liveExt = cfg.liveExt;
      renderSettings(); renderBrowse();
      toast('Live-formaat aangepast');
    } else if (a === 'avmode') {
      var ms = ['onzichtbaar', 'klein', 'normaal'];
      Store.set('avmode', ms[(ms.indexOf(Store.get('avmode', 'onzichtbaar')) + 1) % ms.length]);
      renderSettings(); renderBrowse();
    } else if (a === 'diag') {
      Store.set('diag', !Store.get('diag', false));
      renderSettings(); renderBrowse();
    } else if (a === 'autolive') {
      Store.set('autolive', !Store.get('autolive', false));
      renderSettings(); renderBrowse();
    } else if (a === 'history' || a === 'clear') {
      var all = a === 'clear';
      dialog(all ? 'Alles wissen?' : 'Kijkgeschiedenis wissen?',
        (all ? 'Favorieten, ' : '') + 'laatst gekeken zenders, verder kijken, gezien-markeringen en posities worden verwijderd.', [
        { label: 'Wissen', action: function () {
          ['live', 'movie', 'series'].forEach(function (t) { Store.del('recent_' + t); if (all) Store.del('fav_' + t); });
          Store.del('last_live');
          for (var i = localStorage.length - 1; i >= 0; i--) {
            var k = localStorage.key(i);
            if (k && /^sb_(pos|done|last_ep)_/.test(k)) localStorage.removeItem(k);
          }
          toast('Gewist');
        } }, { label: 'Annuleren' }]);
    } else if (a === 'source') { openSetup(); }
    else if (a === 'exit') { exitApp(); }
  }

  /* ============ Afspelen ============ */
  function openItem(item) {
    var t = type();
    if (!item) return;
    if (t === 'series') { openSeries(item); return; }
    if (t === 'live') { playLive(browse.idx); return; }
    openMovie(item);
  }

  /* ============ Film-detail ============ */
  var mv = { item: null, info: null, i: 0, btns: [] };

  function openMovie(item) {
    mv.item = item; mv.info = null; mv.i = 0;
    var bg = $('movie-bg');
    bg.className = ''; bg.style.backgroundImage = 'none';
    renderMovie();
    show('movie');
    src.vodInfo(item).then(function (info) {
      if (mv.item !== item) return;
      mv.info = info;
      renderMovie();
    }).catch(function () { if (mv.item === item) { mv.info = {}; renderMovie(); } });
  }

  function setMovieBg(url, blur) {
    var bg = $('movie-bg');
    if (!url || bg._url === url) return;
    bg._url = url;
    var pre = new Image();
    pre.onload = function () { bg.style.backgroundImage = 'url("' + url + '")'; bg.className = 'ok' + (blur ? ' blur' : ''); };
    pre.src = url;
  }

  function renderMovie() {
    var item = mv.item, info = mv.info || {};
    var key = 'movie_' + item.id, pos = Player.savedPos(key), p = Player.pos(key), done = Player.isDone(key);
    $('movie-title').textContent = cleanName(item.name);
    var poster = info.poster || item.icon;
    var pb = $('movie-poster');
    if (pb._url !== poster) { pb._url = poster; pb.innerHTML = ''; imgInto(pb, poster); }
    if (info.backdrop) setMovieBg(info.backdrop, false); else if (mv.info) setMovieBg(poster, true);

    var r = parseFloat(info.rating || item.rating), pills = '';
    var year = info.year || (item.year ? String(item.year).slice(0, 4) : '');
    if (year) pills += '<span class="pill">' + escHtml(year) + '</span>';
    if (r > 0) pills += '<span class="pill gold">★ ' + r.toFixed(1).replace('.', ',') + '</span>';
    if (info.duration) pills += '<span class="pill">' + escHtml(prettyDuration(info.duration)) + '</span>';
    if (item.ext) pills += '<span class="pill">' + escHtml(String(item.ext).toUpperCase()) + '</span>';
    $('movie-pills').innerHTML = pills;

    mv.btns = [];
    mv.btns.push({ label: pos ? '▶  Verder kijken' : '▶  Afspelen', cls: 'main', action: function () { playMovie(item, pos || 0); } });
    if (pos) mv.btns.push({ label: '↺  Vanaf begin', action: function () { playMovie(item, 0); } });
    mv.btns.push({ label: done ? '✓  Gezien' : '○  Gezien', cls: done ? 'ok' : '', action: function () {
      Player.setDone(key, !Player.isDone(key));
      toast(Player.isDone(key) ? '✓ Gemarkeerd als gezien' : 'Gemarkeerd als niet gezien');
      renderMovie();
    } });
    var fav = isFavIn('movie', item);
    mv.btns.push({ label: fav ? '★  Favoriet' : '☆  Favoriet', cls: fav ? 'on' : '', action: function () {
      var f = favs('movie'), found = -1;
      for (var i = 0; i < f.length; i++) if (f[i].id === item.id) found = i;
      if (found > -1) { f.splice(found, 1); toast('Verwijderd uit favorieten'); }
      else { f.unshift(stripItem(item)); toast('★ Toegevoegd aan favorieten'); }
      Store.set('fav_movie', f);
      renderMovie();
    } });
    if (mv.i >= mv.btns.length) mv.i = mv.btns.length - 1;
    var bb = $('movie-btns');
    bb.innerHTML = '';
    mv.btns.forEach(function (b, k) { bb.appendChild(el('div', 'mbtn ' + (b.cls || '') + (k === mv.i ? ' focus' : ''), b.label)); });

    var res = $('movie-resume');
    res.innerHTML = '';
    if (p && p.d && !done) {
      var bar = el('div', 'bar'), f2 = el('i');
      f2.style.width = Math.round(p.p / p.d * 100) + '%';
      bar.appendChild(f2);
      res.appendChild(bar);
      res.appendChild(document.createTextNode('Gestopt op ' + Player.fmt(p.p) + '  ·  nog ' + minutesLeft(p.d - p.p)));
    }

    var plot = $('movie-plot'), facts = $('movie-facts');
    if (!mv.info) {
      plot.innerHTML = '<div class="skl" style="width:90%"></div><div class="skl" style="width:75%"></div><div class="skl" style="width:55%"></div>';
      facts.innerHTML = '';
    } else {
      plot.textContent = info.plot || '';
      var fh = '';
      [['Genre', info.genre], ['Regie', info.director], ['Met', info.cast]].forEach(function (x) {
        if (x[1]) fh += '<div><b>' + x[0] + '</b>' + escHtml(x[1]) + '</div>';
      });
      facts.innerHTML = fh;
    }
  }

  function isFavIn(t, item) {
    var f = favs(t);
    for (var i = 0; i < f.length; i++) if (f[i].id === item.id) return true;
    return false;
  }

  function movieKey(code) {
    if (code === K.LEFT) mv.i = Math.max(0, mv.i - 1);
    else if (code === K.RIGHT) mv.i = Math.min(mv.btns.length - 1, mv.i + 1);
    else if (code === K.ENTER) { var b = mv.btns[mv.i]; if (b) b.action(); return; }
    else if (code === K.PLAY || code === K.PLAYPAUSE) { mv.btns[0].action(); return; }
    else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { show('browse'); refreshGrid(); return; }
    var bs = $('movie-btns').children;
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('focus', i === mv.i);
  }

  function playMovie(item, startMs) {
    addRecent('movie', item);
    returnTo = screen === 'movie' ? 'movie' : 'browse';
    Player.open({
      url: src.streamUrl('movie', item), title: item.name, sub: item.year ? String(item.year) : '',
      live: false, startMs: startMs, key: 'movie_' + item.id, onClose: afterPlay,
      find: { type: 'movie', name: item.name, year: item.year || (mv && mv.item === item && mv.info && mv.info.year) }
    });
    show('player');
  }

  function playLive(i) {
    var item = browse.items[i];
    if (!item) return;
    browse.idx = i;
    var cat = browse.cats[browse.loadedCat] || {};
    // kijkgeschiedenis
    var rec = Store.get('recent_live', []).filter(function (x) { return x.id !== item.id; });
    rec.unshift(stripItem(item));
    Store.set('recent_live', rec.slice(0, 40));
    if (cat.id && cat.id.charAt(0) !== '_') Store.set('last_live', { item: stripItem(item), catId: cat.id });
    else Store.set('last_live', { item: stripItem(item), catId: (Store.get('last_live', {}) || {}).catId || '' });

    returnTo = 'browse';
    Player.open({
      url: src.streamUrl('live', item), title: item.num + '   ' + item.name,
      sub: cat.name || '', live: true,
      onClose: afterPlay,
      onZap: function (d) {
        var n = browse.items.length;
        playLive((browse.idx + d + n) % n);
      },
      channels: { items: browse.items, index: i, onSelect: function (k) { playLive(k); } }
    });
    show('player');
    if (cfg.mode === 'xtream') {
      src.shortEpg(item).then(function (l) {
        if (!l[0] || browse.items[browse.idx] !== item) return;
        var txt = 'Nu: ' + l[0].title + '  (' + hhmm(l[0].start) + '–' + hhmm(l[0].end) + ')' +
          (l[1] ? '     Straks: ' + l[1].title : '');
        Player.setInfo(txt, l[0].start, l[0].end);
      }).catch(function () {});
    }
  }

  var returnTo = 'browse';
  function afterPlay(msg, title) {
    if (returnTo === 'series') { show('series'); renderEpisodes(); renderSeries(); }
    else if (returnTo === 'movie' && mv.item) { show('movie'); renderMovie(); }
    else {
      show('browse');
      if (type() === 'movie') refreshGrid();
      else if (type() === 'live' && browse.cats[browse.loadedCat] && browse.cats[browse.loadedCat].id === '__recent') loadCat(browse.loadedCat);
      else { while (browse.rendered <= browse.idx && browse.rendered < browse.items.length) renderMore(); refreshGrid(); }
    }
    returnTo = 'browse';
    if (msg) dialog(title || 'Melding', msg, [{ label: 'OK' }]);
  }

  /* ============ Serie ============ */
  var ser = { item: null, info: null, zone: 'seasons', s: 0, e: 0 };

  function epLabel(season, ep) { return 'S' + season.num + ' · A' + ep.num; }

  // vorige/volgende aflevering over seizoensgrenzen heen
  function neighbour(s, e, d) {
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

  function openSeries(item) {
    loading(true, 'Serie laden…');
    src.seriesInfo(item).then(function (info) {
      loading(false);
      if (!info.seasons.length) { toast('Geen afleveringen gevonden'); return; }
      ser.item = item; ser.info = info; ser.zone = 'episodes'; ser.s = 0; ser.e = 0;
      var last = Store.get('last_ep_' + item.id, null);
      if (last) {
        ser.s = Math.min(last.s, info.seasons.length - 1);
        ser.e = Math.min(last.e, info.seasons[ser.s].episodes.length - 1);
        // laatste aflevering helemaal gezien? Dan meteen naar de volgende
        var lastEp = info.seasons[ser.s].episodes[ser.e];
        if (Player.isDone('ep_' + lastEp.id)) {
          var nx = neighbour(ser.s, ser.e, 1);
          if (nx) { ser.s = nx.s; ser.e = nx.e; }
        }
      }
      $('series-title').textContent = info.name;
      var mh = '';
      (info.meta || '').split('  ·  ').forEach(function (m) {
        if (!m) return;
        mh += /^★/.test(m) ? '<span class="pill gold">' + escHtml(m.replace('.', ',')) + '</span>' : '<span class="pill">' + escHtml(m) + '</span>';
      });
      var epCount = 0;
      info.seasons.forEach(function (x) { epCount += x.episodes.length; });
      mh += '<span class="pill">' + info.seasons.length + (info.seasons.length === 1 ? ' seizoen' : ' seizoenen') + '</span>';
      mh += '<span class="pill">' + epCount + ' afleveringen</span>';
      $('series-meta').innerHTML = mh;
      $('series-title').textContent = cleanName(info.name);
      $('series-plot').textContent = info.plot || '';
      $('series-cover').src = info.cover || '';
      $('series-cover').style.display = info.cover ? '' : 'none';
      $('series-bg').style.backgroundImage = info.cover ? 'url("' + info.cover + '")' : 'none';
      var sb = $('seasons');
      sb.innerHTML = '';
      info.seasons.forEach(function (s) { sb.appendChild(el('div', 'season', 'Seizoen ' + s.num)); });
      renderEpisodes();
      show('series');
      renderSeries();
    }).catch(function (e) { loading(false); dialog('Fout', e.message, [{ label: 'OK' }]); });
  }

  function renderEpisodes(animate) {
    var box = $('episodes');
    var keepScroll = box.scrollTop;
    box.innerHTML = '';
    var season = ser.info.seasons[ser.s];
    if (ser.e >= season.episodes.length) ser.e = 0;
    season.episodes.forEach(function (ep) {
      var d = el('div', 'episode' + (animate ? ' switch' : ''));
      var key = 'ep_' + ep.id;
      d.appendChild(el('span', 'epnum', 'A' + ep.num));
      var th = el('div', 'ep-thumb');
      th.appendChild(el('div', 'n', String(ep.num)));
      imgInto(th, ep.icon);
      var tp = Player.pos(key);
      if (tp && tp.d && !Player.isDone(key)) { var tb = el('div', 'tprog'), ti = el('i'); ti.style.width = Math.round(tp.p / tp.d * 100) + '%'; tb.appendChild(ti); th.appendChild(tb); }
      d.appendChild(th);
      var txt = el('div', 'eptxt');
      txt.appendChild(el('div', 'eptitle', ep.num + '. ' + (ep.title || 'Aflevering ' + ep.num)));
      if (ep.plot) txt.appendChild(el('div', 'epplot', ep.plot));
      d.appendChild(txt);
      var p = Player.pos(key);
      if (Player.isDone(key)) d.appendChild(el('span', 'epdone', '✓ Gezien'));
      else if (p) {
        d.appendChild(el('span', 'epres', '▶ ' + Player.fmt(p.p)));
        if (p.d) { var bar = el('div', 'prog'); var f = el('i'); f.style.width = Math.round(p.p / p.d * 100) + '%'; bar.appendChild(f); d.appendChild(bar); }
      }
      if (ep.duration) d.appendChild(el('span', 'epdur', prettyDuration(ep.duration)));
      box.appendChild(d);
    });
    box.scrollTop = keepScroll;
  }

  function renderSeries() {
    var ss = $('seasons').children;
    for (var i = 0; i < ss.length; i++) {
      ss[i].classList.toggle('active', i === ser.s);
      ss[i].classList.toggle('focus', ser.zone === 'seasons' && i === ser.s);
    }
    var sb = $('seasons'), cur = ss[ser.s];
    if (cur && (cur.offsetLeft < sb.scrollLeft || cur.offsetLeft + cur.offsetWidth > sb.scrollLeft + sb.clientWidth)) sb.scrollLeft = cur.offsetLeft - 40;
    var es = $('episodes').children;
    for (var j = 0; j < es.length; j++) es[j].classList.toggle('focus', ser.zone === 'episodes' && j === ser.e);
    ensureVisible(es[ser.e], $('episodes'));
  }

  function seriesKey(code) {
    var season = ser.info.seasons[ser.s];
    if (ser.zone === 'seasons') {
      if (code === K.LEFT && ser.s > 0) { ser.s--; ser.e = 0; $('episodes').scrollTop = 0; renderEpisodes(true); }
      else if (code === K.RIGHT && ser.s < ser.info.seasons.length - 1) { ser.s++; ser.e = 0; $('episodes').scrollTop = 0; renderEpisodes(true); }
      else if (code === K.DOWN || code === K.ENTER) ser.zone = 'episodes';
      else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { show('browse'); refreshGrid(); return; }
    } else {
      if (code === K.UP) { if (ser.e > 0) ser.e--; else ser.zone = 'seasons'; }
      else if (code === K.DOWN) { if (ser.e < season.episodes.length - 1) ser.e++; }
      else if (code === K.CHUP || code === K.KB_PGUP) ser.e = Math.max(0, ser.e - 5);
      else if (code === K.CHDOWN || code === K.KB_PGDN) ser.e = Math.min(season.episodes.length - 1, ser.e + 5);
      else if (code === K.ENTER) { askEpisode(ser.s, ser.e); return; }
      else if (code === K.YELLOW || code === K.KB_F) { episodeMenu(); return; }
      else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { show('browse'); refreshGrid(); return; }
    }
    renderSeries();
  }

  function askEpisode(s, e) {
    var ep = ser.info.seasons[s].episodes[e];
    var key = 'ep_' + ep.id, pos = Player.savedPos(key);
    if (pos) {
      dialog('Aflevering ' + ep.num, 'Je was gebleven bij ' + Player.fmt(pos) + '.', [
        { label: 'Verder kijken', action: function () { playEpisode(s, e, pos); } },
        { label: 'Vanaf begin', action: function () { playEpisode(s, e, 0); } }]);
    } else playEpisode(s, e, 0);
  }

  function playEpisode(s, e, startMs) {
    var season = ser.info.seasons[s], ep = season.episodes[e];
    var key = 'ep_' + ep.id;
    if (startMs === undefined) startMs = Player.isDone(key) ? 0 : Player.savedPos(key);
    ser.s = s; ser.e = e;
    Store.set('last_ep_' + ser.item.id, { s: s, e: e, label: epLabel(season, ep) });
    addRecent('series', ser.item);
    var prev = neighbour(s, e, -1), next = neighbour(s, e, 1);
    var nextEp = next ? ser.info.seasons[next.s].episodes[next.e] : null;
    returnTo = 'series';
    Player.open({
      url: src.streamUrl('series', ep), title: ser.info.name,
      sub: 'Seizoen ' + season.num + ' · Aflevering ' + ep.num + (ep.title && ep.title.indexOf(ser.info.name) !== 0 ? ' – ' + ep.title : ''),
      live: false, startMs: startMs, key: key,
      find: { type: 'series', name: ser.info.name, year: ser.item.year, season: season.num, episode: ep.num },
      hasPrev: !!prev, hasNext: !!next,
      nextLabel: nextEp ? epLabel(ser.info.seasons[next.s], nextEp) + (nextEp.title ? ' – ' + nextEp.title : '') : '',
      onPrev: function () { if (prev) playEpisode(prev.s, prev.e); },
      onNext: function () { if (next) playEpisode(next.s, next.e); },
      onClose: afterPlay
    });
    show('player');
  }

  /* ============ Toetsen ============ */
  // OK lang indrukken = optiemenu (de 2022-afstandsbediening heeft geen kleurknoppen)
  var enter = { down: false, long: false, timer: 0 };
  function longPressZone() {
    return !dialogState && !osk && ((screen === 'browse' && browse.zone === 'grid' && browse.items.length) ||
      (screen === 'series' && ser.zone === 'episodes'));
  }
  function dispatch(code) {
    if (dialogState) { dialogKey(code); return; }
    if (screen === 'player') { Player.key(code); return; }
    if (screen === 'setup') setupKey(code);
    else if (screen === 'browse') browseKey(code);
    else if (screen === 'series') seriesKey(code);
    else if (screen === 'movie') movieKey(code);
  }

  document.addEventListener('keydown', function (ev) {
    var code = ev.keyCode;
    var editing = document.activeElement && document.activeElement.tagName === 'INPUT';
    if (!editing || code === K.BACK) ev.preventDefault();
    if (!$('loader').classList.contains('hidden') && code !== K.BACK) return;
    if (osk) { oskKey(code); return; }
    // GUIDE-knop (Sony): direct naar de TV-gids
    if (code === K.GUIDE && src && !dialogState && screen !== 'player' && screen !== 'setup') {
      show('browse'); browse.tab = TYPES.indexOf('guide'); browse.zone = 'cats'; loadTab(); return;
    }
    if (code === K.ENTER && !editing && longPressZone()) {
      if (enter.down) return;           // automatische herhaling negeren
      enter.down = true; enter.long = false;
      enter.timer = setTimeout(function () {
        enter.long = true;
        if (screen === 'series') episodeMenu(); else itemMenu();
      }, 650);
      return;
    }
    dispatch(code);
  });

  document.addEventListener('keyup', function (ev) {
    if (ev.keyCode !== K.ENTER || !enter.down) return;
    enter.down = false;
    clearTimeout(enter.timer);
    if (!enter.long) dispatch(K.ENTER);
  });

  // klikken met de muis (handig bij testen in de browser)
  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (screen === 'setup') {
      var f = setupFocusables();
      for (var i = 0; i < f.length; i++) if (f[i] === t || f[i].contains(t)) { setup.i = i; renderSetup(); setupKey(K.ENTER); return; }
    }
  });

  $('in-search').addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 450);
  });

  /* ============ Klok & start ============ */
  function tick() { $('clock').textContent = hhmm(new Date()); }
  setInterval(tick, 10000);
  tick();

  window.addEventListener('load', function () {
    var c = Store.get('cfg', null);
    if (c && (c.server || c.m3u)) { show('setup'); start(c, false); }
    else openSetup();
  });
})();
