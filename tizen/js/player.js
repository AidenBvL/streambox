/*
 * StreamBox speler
 * - Samsung AVPlay op de tv, <video> in de browser (testen)
 * - Bedieningsbalk, voortgangsbalk, vorige/volgende aflevering of zender
 * - Ondertiteling, audiosporen, beeldverhouding, slaaptimer, zenderlijst
 * - Onthoudt positie en "gezien"-status
 *
 * Player.open(o) met o = {
 *   url, title, sub, live, startMs, key,
 *   onClose(msg, title),              // terug naar app (msg = foutmelding of info)
 *   hasPrev, hasNext, prevLabel, nextLabel, onPrev(), onNext(),   // series
 *   onZap(delta), channels: {items, index, onSelect(i)},         // live
 *   find: {type, name, year, season, episode}                    // online ondertitels zoeken (zie subs.js)
 * }
 */
var Player = (function () {
  var hasAV = typeof webapis !== 'undefined' && !!webapis.avplay;
  var video = document.getElementById('html-player');
  // op de tv is het <video>-element niet nodig: helemaal weghalen
  if (hasAV && video && video.parentNode) { video.parentNode.removeChild(video); video = document.createElement('video'); }
  var avObj = document.getElementById('av-player');
  function $(id) { return document.getElementById(id); }

  var o = null;
  var playing = false, curMs = 0, durMs = 0;
  var mode = 'hidden';            // hidden | osd | panel | chlist | next
  var row = 'controls';           // controls | bar
  var ci = 0;                     // focus in bedieningsbalk
  var controls = [];
  var panel = null;               // {title, items:[{label, sel, action, keep}], i}
  var chIdx = 0;
  var tracks = { audio: [], text: [] };
  var curText = -1, curAudio = -1;
  var pendingSeek = 0, seekStreak = 0, lastSeekAt = 0;
  var liveProg = null;            // {start, end} van huidig programma
  var timers = { osd: 0, seek: 0, save: 0, sub: 0, next: 0, sleep: 0, clock: 0, subTick: 0 };
  var curAt = 0;                  // wanneer curMs voor het laatst veranderde
  var probe = null;               // {k, left}: spoor waarvan de taal ongemerkt wordt bepaald
  var retry = null;               // {k, at}: tekstspoor dat nog gekozen moet worden zodra de video loopt
  var nextLeft = 0, nextBtn = 0;
  var sleepEnd = 0;
  var settings = Store.get('player', {});
  var DEF = { aspect: 'auto', subSize: 'normaal', subLang: '', audioLang: '', subColor: 'wit', subBg: 'schaduw', subPos: 'laag' };
  for (var dk in DEF) if (settings[dk] === undefined) settings[dk] = DEF[dk];
  var SUBCOLORS = ['wit', 'geel'];
  var SUBBGS = ['schaduw', 'half doorzichtig', 'zwart'];
  var SUBPOS = ['laag', 'midden', 'hoog'];
  var subDelay = 0;            // ms, per video onthouden
  var ownDelay = false;        // true als de tv geen setSubtitlePosition ondersteunt
  var subQueue = [];

  var LANG = {
    dut: 'Nederlands', nld: 'Nederlands', nl: 'Nederlands', eng: 'Engels', en: 'Engels',
    ger: 'Duits', deu: 'Duits', de: 'Duits', fre: 'Frans', fra: 'Frans', fr: 'Frans',
    spa: 'Spaans', es: 'Spaans', ita: 'Italiaans', it: 'Italiaans', por: 'Portugees', pt: 'Portugees',
    tur: 'Turks', tr: 'Turks', ara: 'Arabisch', ar: 'Arabisch', pol: 'Pools', pl: 'Pools',
    rus: 'Russisch', ru: 'Russisch', swe: 'Zweeds', dan: 'Deens', nor: 'Noors', fin: 'Fins',
    gre: 'Grieks', ell: 'Grieks', sv: 'Zweeds', da: 'Deens', no: 'Noors', nob: 'Noors', fi: 'Fins',
    ron: 'Roemeens', rum: 'Roemeens', ro: 'Roemeens', hun: 'Hongaars', hu: 'Hongaars', cze: 'Tsjechisch', ces: 'Tsjechisch',
    bul: 'Bulgaars', hrv: 'Kroatisch', srp: 'Servisch', ukr: 'Oekraïens', heb: 'Hebreeuws', per: 'Perzisch', fas: 'Perzisch',
    hindi: 'Hindi', ind: 'Indonesisch', tha: 'Thais', vie: 'Vietnamees', fil: 'Filipijns', kur: 'Koerdisch', alb: 'Albanees', sqi: 'Albanees',
    bos: 'Bosnisch', slv: 'Sloveens', slo: 'Slowaaks', slk: 'Slowaaks', est: 'Ests', lav: 'Lets', lit: 'Litouws', ice: 'IJslands', isl: 'IJslands', hin: 'Hindi', jpn: 'Japans', kor: 'Koreaans', chi: 'Chinees', zho: 'Chinees'
  };
  var ASPECTS = [
    { id: 'auto', label: 'Automatisch' },
    { id: 'fit', label: 'Passend (zwarte balken)' },
    { id: 'stretch', label: 'Uitrekken (volledig scherm)' },
    { id: 'zoom', label: 'Zoom (bijsnijden)' }
  ];
  var SUBSIZES = ['klein', 'normaal', 'groot', 'extra groot'];
  var SLEEP = [0, 15, 30, 45, 60, 90, 120];

  function saveSettings() { Store.set('player', settings); }

  function fmt(ms) {
    if (!ms || ms < 0) ms = 0;
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    s = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function hhmm(d) { return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function unknownLang(code) { return !code || /^(und|unk|unknown|mis|mul|zxx)$/.test(code); }
  function sameLang(a, b) { return !!a && !!b && (a === b || (!!LANG[a] && LANG[a] === LANG[b])); }
  function langCode(code) { return String(code || '').toLowerCase().split(/[-_]/)[0]; }
  function langLabel(code, n, kind) {
    code = langCode(code);
    if (LANG[code]) return LANG[code];
    if (!unknownLang(code)) return code.toUpperCase();
    return 'Onbekende taal (' + kind.toLowerCase() + ' ' + n + ')';
  }
  // korte code voor op de CC-knop, bijv. NL / EN
  var SHORT = { Nederlands: 'NL', Engels: 'EN', Duits: 'DE', Frans: 'FR', Spaans: 'ES', Italiaans: 'IT',
    Portugees: 'PT', Turks: 'TR', Arabisch: 'AR', Pools: 'PL', Russisch: 'RU' };

  /* ---------------- opslag positie / gezien ---------------- */
  function getPos(key) {
    var v = Store.get('pos_' + key, null);
    if (!v) return null;
    if (typeof v === 'number') return { p: v, d: 0 };
    return v;
  }
  function savePos(final) {
    if (!o || o.live || !o.key) return;
    if (!durMs || curMs < 1000) return;
    if (curMs / durMs > 0.92) {
      Store.set('done_' + o.key, 1);
      Store.del('pos_' + o.key);
    } else if (curMs > 30000) {
      Store.set('pos_' + o.key, { p: Math.floor(curMs), d: Math.floor(durMs) });
      Store.del('done_' + o.key);
    }
  }

  /* ---------------- UI ---------------- */
  // laad-indicator: pas na 600 ms tonen, en altijd weghalen zodra de video echt loopt
  var bufTimer = 0, lastTick = -1;
  function buffering(on) {
    clearTimeout(bufTimer);
    if (on) bufTimer = setTimeout(function () { $('buffering').className = ''; }, 600);
    else $('buffering').className = 'hidden';
  }
  function playTick(ms) {
    if (ms !== lastTick) { lastTick = ms; if ($('buffering').className !== 'hidden' || bufTimer) buffering(false); }
  }

  function buildControls() {
    controls = [];
    if (o.live) {
      controls.push({ id: 'prevch', icon: '⏮', label: 'Vorige zender' });
      controls.push({ id: 'list', icon: '☰', label: 'Zenderlijst' });
      controls.push({ id: 'nextch', icon: '⏭', label: 'Volgende zender' });
    } else {
      if (o.hasPrev) controls.push({ id: 'prev', icon: '⏮', label: 'Vorige afl.' });
      controls.push({ id: 'rw', icon: '↺', label: '−30 sec' });
      controls.push({ id: 'pp', icon: '❚❚', label: 'Pauze' });
      controls.push({ id: 'ff', icon: '↻', label: '+30 sec' });
      if (o.hasNext) controls.push({ id: 'next', icon: '⏭', label: 'Volgende afl.' });
    }
    controls.push({ id: 'sub', icon: 'CC', label: 'Ondertiteling' });
    controls.push({ id: 'audio', icon: '♪', label: 'Audio' });
    controls.push({ id: 'aspect', icon: '▭', label: 'Beeld' });
    controls.push({ id: 'sleep', icon: '☾', label: 'Slaaptimer' });
    var box = $('osd-controls');
    box.innerHTML = '';
    controls.forEach(function (c) {
      var d = document.createElement('div');
      d.className = 'ctl';
      d.innerHTML = '<div class="ic"></div><div class="lb"></div>';
      box.appendChild(d);
    });
    ci = 0;
    for (var i = 0; i < controls.length; i++) if (controls[i].id === (o.live ? 'list' : 'pp')) ci = i;
  }

  function renderControls() {
    var els = $('osd-controls').children;
    for (var i = 0; i < controls.length; i++) {
      var c = controls[i];
      if (c.id === 'pp') { c.icon = playing ? '❚❚' : '▶'; c.label = playing ? 'Pauze' : 'Afspelen'; }
      if (c.id === 'sub') c.badge = curText > -1 ? (SHORT[LANG[tracks.text[curText].lang]] || 'aan') : '';
      if (c.id === 'sleep') c.badge = sleepEnd ? Math.max(1, Math.ceil((sleepEnd - Date.now()) / 60000)) + ' min' : '';
      els[i].children[0].textContent = c.icon;
      els[i].children[1].textContent = c.label + (c.badge ? ' · ' + c.badge : '');
      els[i].classList.toggle('focus', mode === 'osd' && row === 'controls' && i === ci);
    }
  }

  function renderOsd() {
    if (!o) return;
    $('osd-title').textContent = o.title || '';
    $('osd-sub').textContent = o.sub || '';
    $('osd-clock').textContent = hhmm(new Date()) + (sleepEnd ? '   ☾ ' + Math.max(1, Math.ceil((sleepEnd - Date.now()) / 60000)) + ' min' : '');
    var bar = $('osd-bar');
    bar.classList.toggle('focus', mode === 'osd' && row === 'bar');
    if (o.live) {
      if (liveProg) {
        var now = Date.now(), s = liveProg.start.getTime(), e = liveProg.end.getTime();
        bar.style.visibility = '';
        $('osd-fill').style.width = Math.max(0, Math.min(100, (now - s) / (e - s) * 100)) + '%';
        $('osd-cur').textContent = hhmm(liveProg.start);
        $('osd-dur').textContent = hhmm(liveProg.end);
      } else {
        bar.style.visibility = 'hidden';
        $('osd-cur').textContent = '';
        $('osd-dur').textContent = '';
      }
      $('osd-state').textContent = '● LIVE';
    } else {
      bar.style.visibility = '';
      var shown = Math.max(0, curMs + pendingSeek);
      $('osd-fill').style.width = durMs ? Math.min(100, shown / durMs * 100) + '%' : '0';
      $('osd-cur').textContent = fmt(shown);
      $('osd-dur').textContent = durMs ? '−' + fmt(durMs - shown) + '  /  ' + fmt(durMs) : '';
      $('osd-state').textContent = pendingSeek ? (pendingSeek > 0 ? '⏩ +' : '⏪ −') + fmt(Math.abs(pendingSeek))
        : (playing ? '' : '❚❚ Gepauzeerd');
    }
    var hint;
    if (row === 'bar' && mode === 'osd') hint = '◀ ▶  spoelen (vasthouden = sneller)     ▼  knoppen     TERUG  verbergen';
    else if (o.live) hint = '◀ ▶  kiezen     OK  selecteren     TERUG  verbergen';
    else hint = '◀ ▶  kiezen     OK  selecteren     ▲  spoelbalk     TERUG  verbergen';
    $('osd-hint').textContent = hint;
    renderControls();
  }

  function setMode(m) {
    mode = m;
    $('osd').className = (m === 'osd' || m === 'panel') ? 'show' : '';
    $('panel').className = m === 'panel' ? '' : 'hidden';
    $('chlist').className = m === 'chlist' ? '' : 'hidden';
    $('next-ep').className = m === 'next' ? '' : 'hidden';
    applySubStyle();
    renderOsd();
    armHide();
  }

  function armHide() {
    clearTimeout(timers.osd);
    if (mode === 'osd' && playing && !pendingSeek) {
      timers.osd = setTimeout(function () { if (mode === 'osd') setMode('hidden'); }, 6000);
    }
  }

  function showOsd(focusRow) {
    if (focusRow) row = focusRow;
    if (mode !== 'osd') setMode('osd'); else { renderOsd(); armHide(); }
  }

  /* ---------------- panelen ---------------- */
  function openPanel(title, items, note) {
    var i = 0;
    for (var k = 0; k < items.length; k++) if (items[k].sel) i = k;
    panel = { title: title, items: items, i: i, note: note || '' };
    setMode('panel');
    renderPanel();
  }
  function renderPanel() {
    $('panel-title').textContent = panel.title;
    var box = $('panel-items');
    box.innerHTML = '';
    panel.items.forEach(function (it, k) {
      var d = document.createElement('div');
      d.className = 'pitem' + (k === panel.i ? ' focus' : '') + (it.sel ? ' sel' : '') + (it.setting ? ' setting' : '') + (it.online ? ' online' : '');
      d.textContent = it.label;
      box.appendChild(d);
    });
    $('panel-note').textContent = panel.note;
    var f = box.children[panel.i];
    if (f) {
      if (f.offsetTop < box.scrollTop) box.scrollTop = f.offsetTop;
      else if (f.offsetTop + f.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = f.offsetTop + f.offsetHeight - box.clientHeight;
    }
  }
  function panelKey(code) {
    if (code === K.UP) panel.i = Math.max(0, panel.i - 1);
    else if (code === K.DOWN) panel.i = Math.min(panel.items.length - 1, panel.i + 1);
    else if (code === K.ENTER) {
      var it = panel.items[panel.i];
      if (it.action) it.action();
      if (it.keep) { renderPanel(); return; }
      setMode('osd');
      return;
    } else if ((code === K.LEFT || code === K.RIGHT) && panel.items[panel.i].adjust) {
      panel.items[panel.i].adjust(code === K.RIGHT ? 1 : -1);
    } else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE || code === K.LEFT) { setMode('osd'); return; }
    renderPanel();
  }

  function cycleSetting(name, list, dir) {
    var i = list.indexOf(settings[name]);
    settings[name] = list[(i + dir + list.length) % list.length];
    saveSettings(); applySubStyle();
  }
  function fmtDelay(ms) { return (ms > 0 ? '+' : ms < 0 ? '−' : '') + (Math.abs(ms) / 1000).toFixed(1).replace('.', ',') + ' sec'; }

  function subtitlePanel() {
    var items = [{ label: 'Uit', sel: curText === -1, keep: true, action: function () { selectText(-1, true); markSel(); } }];
    tracks.text.forEach(function (t, k) {
      items.push({ label: t.label + (canLearn(t) && hasAV ? '  ·  ' + learnState(t) : t.extra ? '  ·  ' + t.extra : ''), sel: curText === k, keep: true,
        action: function () { selectText(k, true); markSel(); } });
    });
    var nTracks = items.length;
    if (o.find) items.push({ label: '🌐  Online zoeken…', keep: true, action: onlinePanel });
    function markSel() { for (var i = 0; i < nTracks; i++) panel.items[i].sel = (i === curText + 1); renderControls(); }
    function setting(textFn, adjust) {
      var it = { keep: true, setting: true, adjust: function (d) { adjust(d); it.label = textFn(); } };
      it.action = function () { it.adjust(1); };
      it.label = textFn();
      return it;
    }
    items.push(setting(function () { return 'Vertraging:  ◀  ' + fmtDelay(subDelay) + '  ▶'; }, function (d) {
      subDelay = Math.max(-30000, Math.min(30000, subDelay + d * 500));
      applySubDelay();
    }));
    items[items.length - 1].action = function () { subDelay = 0; applySubDelay(); this.label = 'Vertraging:  ◀  ' + fmtDelay(0) + '  ▶'; };
    items.push(setting(function () { return 'Tekstgrootte:  ◀  ' + settings.subSize + '  ▶'; }, function (d) { cycleSetting('subSize', SUBSIZES, d); }));
    items.push(setting(function () { return 'Kleur:  ◀  ' + settings.subColor + '  ▶'; }, function (d) { cycleSetting('subColor', SUBCOLORS, d); }));
    items.push(setting(function () { return 'Achtergrond:  ◀  ' + settings.subBg + '  ▶'; }, function (d) { cycleSetting('subBg', SUBBGS, d); }));
    items.push(setting(function () { return 'Positie:  ◀  ' + settings.subPos + '  ▶'; }, function (d) { cycleSetting('subPos', SUBPOS, d); }));
    var note = tracks.text.length
      ? 'Kies een taal met OK. Pas instellingen aan met ◀ ▶. OK op Vertraging zet hem terug op 0. Positief = ondertitels later, negatief = eerder.'
      : 'Deze stream bevat geen ondertitels.' + (o.find ? ' Zoek ze online: ze worden alleen tijdens het kijken gebruikt en niet bewaard.' : '');
    if (tracks.text.some(canLearn)) note = 'De taal van onbekende sporen wordt tijdens het kijken herkend aan de tekst. ' + note;
    openPanel('Ondertiteling', items, note);
    if (curText > -1) panel.i = curText + 1;
    renderPanel();
  }
  // tijdelijke ondertitels: staan alleen in het geheugen en zijn weg zodra de video stopt (stopMedia)
  function onlinePanel() {
    var job = o, mine;
    function step(title, items, note) { openPanel(title, items, note); mine = panel; }
    function here() { return o === job && mode === 'panel' && panel === mine; }   // nog hetzelfde paneel open?
    function failed(e) {
      if (here()) step('Online ondertitels', [{ label: 'Opnieuw proberen', keep: true, action: onlinePanel }, { label: 'Terug', keep: true, action: subtitlePanel }], e.message);
    }
    step('Online ondertitels', [{ label: 'Zoeken…', keep: true }]);
    Subs.search(job.find).then(function (r) {
      if (!here()) return;
      if (!r.list.length) throw new Error('Geen Nederlandse of Engelse ondertitels gevonden voor ' + r.found + '.');
      step('Online ondertitels', r.list.map(function (it) {
        return { label: it.label + (it.detail ? '  ·  ' + it.detail : ''), online: true, keep: true, action: function () {
          step('Online ondertitels', [{ label: 'Downloaden…', keep: true }]);
          Subs.load(it).then(function (cues) {
            if (o !== job) return;
            tracks.text.push({ index: -1, lang: it.lang, label: it.label + ' (online)', cues: cues });
            selectText(tracks.text.length - 1, true);
            if (here()) subtitlePanel();
          }).catch(failed);
        } };
      }), 'Gevonden: ' + r.found + '. Loopt de tekst niet gelijk? Kies een andere versie of pas de vertraging aan.');
    }).catch(failed);
  }
  function audioPanel() {
    var items = tracks.audio.map(function (t, k) {
      return { label: t.label, sel: curAudio === k, action: function () { selectAudio(k, true); } };
    });
    if (!items.length) items.push({ label: 'Standaard', sel: true });
    openPanel('Audio', items, tracks.audio.length > 1 ? '' : 'Deze stream heeft maar één audiospoor.');
  }
  function aspectPanel() {
    openPanel('Beeldverhouding', ASPECTS.map(function (a) {
      return { label: a.label, sel: settings.aspect === a.id, action: function () { settings.aspect = a.id; saveSettings(); applyAspect(); } };
    }));
  }
  function sleepPanel() {
    openPanel('Slaaptimer', SLEEP.map(function (m) {
      var left = sleepEnd ? Math.ceil((sleepEnd - Date.now()) / 60000) : 0;
      return {
        label: m ? m + ' minuten' : 'Uit', sel: m ? false : !sleepEnd,
        action: function () { setSleep(m); }
      };
    }), sleepEnd ? 'Nog ' + Math.ceil((sleepEnd - Date.now()) / 60000) + ' minuten.' : 'Stopt het afspelen na de gekozen tijd.');
  }

  function setSleep(min) {
    clearInterval(timers.sleep);
    sleepEnd = min ? Date.now() + min * 60000 : 0;
    if (min) {
      timers.sleep = setInterval(function () {
        if (sleepEnd && Date.now() >= sleepEnd) {
          sleepEnd = 0; clearInterval(timers.sleep);
          if (o) closeWith('De slaaptimer is afgelopen, het afspelen is gestopt.', 'Slaaptimer');
        }
      }, 15000);
    }
  }

  /* ---------------- zenderlijst ---------------- */
  function openChList() {
    if (!o.channels) return;
    chIdx = o.channels.index;
    setMode('chlist');
    renderChList();
  }
  function renderChList() {
    var box = $('chlist-items'), items = o.channels.items;
    // maximaal 40 regels rond de focus renderen
    var from = Math.max(0, chIdx - 20), to = Math.min(items.length, from + 40);
    box.innerHTML = '';
    for (var i = from; i < to; i++) {
      var d = document.createElement('div');
      d.className = 'chrow' + (i === chIdx ? ' focus' : '') + (i === o.channels.index ? ' cur' : '');
      d.textContent = items[i].num + '   ' + items[i].name;
      box.appendChild(d);
    }
    var f = box.querySelector('.focus');
    if (f) box.scrollTop = f.offsetTop - box.clientHeight / 2 + f.offsetHeight / 2;
  }
  function chListKey(code) {
    var n = o.channels.items.length;
    if (code === K.UP) chIdx = (chIdx + n - 1) % n;
    else if (code === K.DOWN) chIdx = (chIdx + 1) % n;
    else if (code === K.CHUP || code === K.KB_PGUP) chIdx = Math.max(0, chIdx - 10);
    else if (code === K.CHDOWN || code === K.KB_PGDN) chIdx = Math.min(n - 1, chIdx + 10);
    else if (code === K.ENTER) { setMode('hidden'); o.channels.onSelect(chIdx); return; }
    else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE || code === K.LEFT) { setMode('hidden'); return; }
    renderChList();
  }

  /* ---------------- volgende aflevering ---------------- */
  function startNextCountdown() {
    nextLeft = 10; nextBtn = 0;
    $('next-label').textContent = o.nextLabel || 'Volgende aflevering';
    setMode('next');
    renderNext();
    clearInterval(timers.next);
    timers.next = setInterval(function () {
      nextLeft--;
      if (nextLeft <= 0) { clearInterval(timers.next); goNext(); } else renderNext();
    }, 1000);
  }
  function renderNext() {
    $('next-count').textContent = 'Start over ' + nextLeft + ' sec';
    var bs = $('next-btns').children;
    for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('focus', i === nextBtn);
  }
  function nextKey(code) {
    if (code === K.LEFT || code === K.RIGHT) { nextBtn = 1 - nextBtn; renderNext(); }
    else if (code === K.ENTER) {
      clearInterval(timers.next);
      if (nextBtn === 0) goNext(); else Player.close();
    } else if (code === K.BACK || code === K.ESC || code === K.BACKSPACE) { clearInterval(timers.next); Player.close(); }
  }
  function goNext() { if (o && o.onNext) { savePos(); o.onNext(); } }
  function goPrev() { if (o && o.onPrev) { savePos(); o.onPrev(); } }

  /* ---------------- sporen ---------------- */
  function loadTracks() {
    tracks = { audio: [], text: [] };
    curText = -1; curAudio = -1;
    if (hasAV) {
      var info = [];
      try { info = webapis.avplay.getTotalTrackInfo() || []; } catch (e) {}
      for (var i = 0; i < info.length; i++) {
        var t = info[i], ex = {};
        try { ex = JSON.parse(t.extra_info); } catch (e) {}
        var lang = ex.track_lang || ex.language || ex.lang || '';
        if (t.type === 'AUDIO') tracks.audio.push({ index: t.index, lang: langCode(lang), label: langLabel(lang, tracks.audio.length + 1, 'Spoor') });
        else if (t.type === 'TEXT') {
          var name = ex.label || ex.track_name || ex.title || '', code = langCode(lang);
          // geen taal opgegeven? dan de naam van het spoor, of wat vorige keer uit de tekst is herkend
          if (unknownLang(code)) code = Subs.fromName(name) || known()[t.index] || '';
          tracks.text.push({ index: t.index, lang: code,
          label: unknownLang(code) && name ? name : langLabel(code, tracks.text.length + 1, 'Spoor'), extra: ex.fourCC && ex.fourCC !== 'UNKNOWN' ? String(ex.fourCC) : '' });
        }
      }
      // welk audiospoor speelt nu?
      try {
        var cur = webapis.avplay.getCurrentStreamInfo() || [];
        for (var c = 0; c < cur.length; c++) if (cur[c].type === 'AUDIO') {
          for (var a = 0; a < tracks.audio.length; a++) if (tracks.audio[a].index === cur[c].index) curAudio = a;
        }
      } catch (e) {}
      if (curAudio === -1 && tracks.audio.length) curAudio = 0;
    } else {
      var tt = video.textTracks || [];
      for (var j = 0; j < tt.length; j++) {
        tracks.text.push({ index: j, lang: tt[j].language, label: tt[j].label || langLabel(tt[j].language, j + 1, 'Ondertitel') });
        tt[j].mode = 'hidden';
      }
      var at = video.audioTracks || [];
      for (var k = 0; k < at.length; k++) {
        tracks.audio.push({ index: k, lang: at[k].language, label: at[k].label || langLabel(at[k].language, k + 1, 'Spoor') });
        if (at[k].enabled) curAudio = k;
      }
    }
    if (hasAV) fromFile();
    // voorkeuren toepassen
    if (settings.audioLang) {
      for (var x = 0; x < tracks.audio.length; x++) if (tracks.audio[x].lang === settings.audioLang && x !== curAudio) { selectAudio(x, false); break; }
    }
    var pick = -1;
    if (settings.subLang) for (var y = 0; y < tracks.text.length; y++) if (sameLang(tracks.text[y].lang, settings.subLang)) { pick = y; break; }
    selectText(pick, false);
  }

  // talen die vooraf uit het bestand zelf zijn gelezen (scanFile) bij de sporen van de tv zetten
  function fromFile() {
    var list = o.fileSubs || (o.key && Store.get('tf_' + o.key, null)) || [], tv = tracks.text, found;
    // de tv slaat soms sporen over: dan alleen op nummer, en alleen als alle nummers kloppen
    if (list.length === tv.length) found = list;
    else found = tv.map(function (t) { return list.filter(function (f) { return f.i === t.index; })[0]; });
    var fits = found.every(function (f, j) { return f && (unknownLang(tv[j].lang) || unknownLang(f.lang) || sameLang(tv[j].lang, f.lang)); });
    if (!fits) return;
    tv.forEach(function (t, j) {
      if (found[j].pic && !t.extra) t.extra = 'plaatjes';
      t.pic = found[j].pic;
      if (!unknownLang(t.lang) || unknownLang(found[j].lang)) return;
      t.lang = found[j].lang; t.label = langLabel(t.lang, j + 1, 'Spoor');
      if (found[j].seen) t.extra = 'herkend';
    });
  }
  // Eenmalig per film, vóór het afspelen: zo is er nooit een tweede verbinding naast de video (veel abonnementen staan er één toe).
  // Geeft null als er niets te doen is; duurt hooguit 8 sec en gaat bij elke fout gewoon door naar de film.
  function scanFile(job) {
    if (!hasAV || job.live || !job.key || !/\.mkv(\?|$)/i.test(job.url) || Store.get('tf_' + job.key, null)) return null;
    return new Promise(function (done) {
      var out = [], x = null, over = false;
      function end() {
        if (over) return;
        over = true;
        clearTimeout(limit);
        if (x) x.abort();
        job.fileSubs = out;
        done();
      }
      var limit = setTimeout(end, 8000);
      job.stopScan = end;
      Mkv.subtitles(function (from, size) {
        if (over) return Promise.reject(new Error('gestopt'));
        return httpRange(job.url, from, size, function (r) { x = r; });
      }, out).then(function () { if (!over) Store.set('tf_' + job.key, out); x = null; end(); }, end);
    });
  }

  function selectText(k, remember) {
    curText = k;
    probe = retry = null;
    clearSubs();
    var own = k > -1 && !!tracks.text[k].cues;   // online ondertitel: tekenen we zelf (subTick)
    if (hasAV) {
      try {
        if (k === -1 || own) webapis.avplay.setSilentSubtitle(true);
        else avText(k);
      } catch (e) {}
    } else {
      var tt = video.textTracks || [];
      for (var i = 0; i < tt.length; i++) tt[i].mode = i === k ? 'showing' : 'disabled';
    }
    if (remember) { settings.subLang = k === -1 ? '' : (tracks.text[k].lang || ''); saveSettings(); }
    if (k === -1) nextProbe();
  }

  // Samsung weigert een spoor zolang de video nog niet echt loopt: dan straks opnieuw (subTick)
  function avText(k) {
    retry = null;
    try { webapis.avplay.setSelectTrack('TEXT', tracks.text[k].index); } catch (e) { retry = { k: k, at: curMs }; }
    try { webapis.avplay.setSilentSubtitle(false); } catch (e2) {}
  }

  /* ---------------- taal herkennen aan de tekst ---------------- */
  // De tv geeft alleen tekst van het gekozen spoor. Staan de ondertitels uit, dan luisteren we ongemerkt
  // om de beurt naar de sporen zonder taal; showSub tekent dan niets.
  function known() { return (o && o.key && Store.get('tl_' + o.key, null)) || {}; }
  function canLearn(t) { return !t.cues && !t.pic && unknownLang(t.lang) && !/PGS|DVB|VOB/i.test(t.extra); }   // plaatjes hebben geen tekst
  function nextProbe() {
    var from = probe ? probe.k + 1 : 0, n = tracks.text.length, was = probe;
    probe = null;
    if (!hasAV || curText !== -1) return;
    for (var i = 0; i < n; i++) {
      var k = (from + i) % n, t = tracks.text[k];
      if (!canLearn(t)) continue;
      t.tries = (t.tries || 0) + 1;
      probe = { k: k, left: 60 * t.tries };   // geen uitslag: volgende spoor, en elke ronde langer luisteren (film kan stil beginnen)
      if (!was || was.k !== k) retry = { k: k, at: curMs };
      return;
    }
    retry = null;
    if (was) { try { webapis.avplay.setSilentSubtitle(true); } catch (e2) {} }
  }
  function learnState(t) {
    var n = (t.sample || '').split(/\s+/).filter(Boolean).length;
    return n ? n + ' woorden gelezen' : 'nog geen tekst gelezen';
  }
  function learn(k, text) {
    var t = tracks.text[k];
    if (!t || !text || !canLearn(t) || text === t.lastLine) return;
    t.lastLine = text;
    t.sample = ((t.sample || '') + '\n' + text).slice(-3000);
    var code = Subs.detect(t.sample);
    if (!code) return;
    t.lang = code; t.label = LANG[code]; t.extra = 'herkend';
    if (o.key) { var m = known(); m[t.index] = code; Store.set('tl_' + o.key, m); }
    if (k === curText) { settings.subLang = code; saveSettings(); }                       // zelf gekozen spoor
    else if (sameLang(code, settings.subLang)) selectText(k, false);                      // dit is de voorkeurstaal: meteen aan
    else nextProbe();
    if (mode === 'panel' && panel.title === 'Ondertiteling') { var i = panel.i; subtitlePanel(); panel.i = i; renderPanel(); }
    renderControls();
  }
  // elke 200 ms: online ondertitel tekenen (de tv meldt de tijd maar af en toe, dus ertussen zelf doortellen)
  function subTick() {
    if (retry && playing && curMs !== retry.at) avText(retry.k);
    if (probe && playing && (probe.left -= 0.2) <= 0) nextProbe();
    var t = tracks.text[curText];
    if (!t || !t.cues) return;
    var text = Subs.at(t.cues, curMs + (playing ? Math.min(1000, Date.now() - curAt) : 0) - subDelay);
    if (text === t.shown) return;
    t.shown = text;
    paintSub(3600000, text);
  }
  function selectAudio(k, remember) {
    if (!tracks.audio[k]) return;
    if (hasAV) { try { webapis.avplay.setSelectTrack('AUDIO', tracks.audio[k].index); } catch (e) {} }
    else { var at = video.audioTracks || []; for (var i = 0; i < at.length; i++) at[i].enabled = i === k; }
    curAudio = k;
    if (remember) { settings.audioLang = tracks.audio[k].lang || ''; saveSettings(); }
  }

  function clearSubs() {
    clearTimeout(timers.sub);
    subQueue.forEach(clearTimeout); subQueue = [];
    $('subs').innerHTML = '';
    if (tracks.text[curText]) tracks.text[curText].shown = '';
  }
  function paintSub(duration, text) {
    var box = $('subs');
    box.innerHTML = '';
    if (text) { var span = document.createElement('span'); span.textContent = text; box.appendChild(span); }
    clearTimeout(timers.sub);
    var d = parseInt(duration, 10);
    timers.sub = setTimeout(function () { box.innerHTML = ''; }, d > 0 ? d : 4000);
  }
  function showSub(duration, text) {
    text = String(text || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    learn(curText > -1 ? curText : probe ? probe.k : -1, text);
    if (curText === -1 || tracks.text[curText].cues) return;
    if (ownDelay && subDelay > 0) {
      var t = setTimeout(function () { paintSub(duration, text); }, subDelay);
      subQueue.push(t);
      if (subQueue.length > 50) subQueue.shift();
    } else paintSub(duration, text);
  }
  function applySubDelay() {
    if (o && o.key) Store.set('sd_' + o.key, subDelay);
    if (!hasAV) return;
    try { webapis.avplay.setSubtitlePosition(subDelay); ownDelay = false; }
    catch (e) { ownDelay = true; }
    clearSubs();
  }
  function applySubStyle() {
    $('subs').className = 'size-' + SUBSIZES.indexOf(settings.subSize) +
      ' color-' + SUBCOLORS.indexOf(settings.subColor) + ' bg-' + SUBBGS.indexOf(settings.subBg) +
      ' pos-' + SUBPOS.indexOf(settings.subPos) + (mode === 'osd' || mode === 'panel' ? ' raised' : '') + (mode === 'panel' ? ' withpanel' : '');
  }
  var applySubSize = applySubStyle;

  function applyAspect() {
    var a = settings.aspect;
    if (hasAV) {
      try {
        webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
        if (a === 'stretch') webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN');
        else if (a === 'fit') webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
        else if (a === 'zoom') {
          try { webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_CROPPED_FULL'); }
          catch (e1) {
            // niet elke tv kent CROPPED_FULL: groter beeldvlak dan het scherm als alternatief
            try { webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX'); webapis.avplay.setDisplayRect(-240, -135, 2400, 1350); }
            catch (e2) { webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_FULL_SCREEN'); }
          }
        } else webapis.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO');
      } catch (e) {}
    } else {
      video.style.objectFit = { auto: 'contain', fit: 'contain', stretch: 'fill', zoom: 'cover' }[a] || 'contain';
    }
  }

  /* ---------------- media ---------------- */
  function onReady() {
    buffering(false);
    loadTracks();
    subDelay = o && o.key ? Store.get('sd_' + o.key, 0) : 0;
    ownDelay = false;
    if (subDelay) applySubDelay();
    applyAspect();
    applySubSize();
    playing = true;
    showOsd(o.live ? 'controls' : 'bar');
  }

  function onEnded() {
    if (!o) return;
    if (!o.live && o.key) { Store.set('done_' + o.key, 1); Store.del('pos_' + o.key); }
    if (o.hasNext && o.onNext) startNextCountdown();
    else Player.close();
  }

  // hoe het speler-element getoond wordt (sommige tv's tekenen er een icoontje in het midden)
  var AVMODES = ['onzichtbaar', 'klein', 'normaal'];
  function applyAvMode() {
    var m = Store.get('avmode', 'onzichtbaar');
    avObj.style.opacity = ''; avObj.style.visibility = '';
    avObj.style.left = '0px'; avObj.style.top = '0px';
    avObj.style.width = '1920px'; avObj.style.height = '1080px';
    if (m === 'onzichtbaar') avObj.style.opacity = '0';
    else if (m === 'klein') { avObj.style.width = '1px'; avObj.style.height = '1px'; }
  }

  function avOpen(url, startMs) {
    try { webapis.avplay.stop(); webapis.avplay.close(); } catch (e) {}
    avObj.style.display = 'block';
    applyAvMode();
    webapis.avplay.open(url);
    webapis.avplay.setDisplayRect(0, 0, 1920, 1080);
    webapis.avplay.setListener({
      onbufferingstart: function () { buffering(true); },
      onbufferingcomplete: function () { buffering(false); },
      oncurrentplaytime: function (ms) { if (ms !== curMs) curAt = Date.now(); curMs = ms; playTick(ms); if (mode === 'osd') renderOsd(); },
      onstreamcompleted: onEnded,
      onsubtitlechange: function (duration, text) { showSub(duration, text); },
      onerror: function (err) { fail('Afspeelfout: ' + err); }
    });
    try { webapis.avplay.setTimeoutForBuffering(15); } catch (e) {}
    buffering(true);
    webapis.avplay.prepareAsync(function () {
      try { durMs = webapis.avplay.getDuration() || 0; } catch (e) { durMs = 0; }
      if (startMs && !o.live) {
        try { webapis.avplay.seekTo(startMs, function () {}, function () {}); curMs = startMs; } catch (e) {}
      }
      webapis.avplay.play();
      onReady();
    }, function (err) { fail('Stream kon niet geladen worden (' + err + ').'); });
  }

  function htmlOpen(url, startMs) {
    video.style.display = 'block';
    video.src = url;
    var started = false;
    video.onwaiting = function () { buffering(true); };
    video.onplaying = function () { buffering(false); playing = true; if (!started) { started = true; onReady(); } renderOsd(); };
    video.ontimeupdate = function () {
      curMs = video.currentTime * 1000;
      curAt = Date.now();
      playTick(curMs);
      durMs = isFinite(video.duration) ? video.duration * 1000 : 0;
      if (mode === 'osd') renderOsd();
    };
    video.onended = onEnded;
    video.onerror = function () { fail('Stream kon niet geladen worden in de browser. Op de tv speelt AVPlay ook .ts, .mkv en .m3u8.'); };
    video.onloadedmetadata = function () { if (startMs && !o.live) video.currentTime = startMs / 1000; };
    buffering(true);
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
  }

  function stopMedia() {
    if (o && o.stopScan) o.stopScan();
    clearInterval(timers.save); clearTimeout(timers.seek); clearInterval(timers.next); clearTimeout(timers.osd);
    pendingSeek = 0;
    clearInterval(timers.subTick);
    clearSubs();
    tracks = { audio: [], text: [] }; curText = -1; probe = retry = null;   // ook de online ondertitels weg
    if (hasAV) {
      try { webapis.avplay.stop(); webapis.avplay.close(); } catch (e) {}
      avObj.style.display = 'none';
    } else {
      video.pause();
      video.removeAttribute('src');
      try { video.load(); } catch (e) {}
      video.style.display = 'none';
    }
    playing = false;
    buffering(false);
  }

  function closeWith(msg, title) {
    if (!o) return;
    savePos(true);
    var cb = o.onClose;
    stopMedia();
    o = null;
    setMode('hidden');
    setSleep(0);
    diagStop();
    document.body.classList.remove('playing');
    document.documentElement.classList.remove('playing');
    if (cb) cb(msg, title);
  }
  function fail(msg) { closeWith(msg, 'Afspelen mislukt'); }

  function togglePause() {
    if (!o || o.live) return;
    try {
      if (hasAV) { if (playing) webapis.avplay.pause(); else webapis.avplay.play(); }
      else { if (playing) video.pause(); else video.play(); }
    } catch (e) {}
    playing = !playing;
    if (!playing) savePos();
    showOsd();
  }

  function queueSeek(dir) {
    if (!o || o.live) return;
    var now = Date.now();
    // vasthouden geeft snel herhaalde toetsaanslagen: dan versnellen, losse tikjes blijven 10 sec
    seekStreak = now - lastSeekAt < 250 ? seekStreak + 1 : 0;
    lastSeekAt = now;
    var step = seekStreak > 30 ? 120000 : seekStreak > 15 ? 60000 : seekStreak > 5 ? 30000 : 10000;
    seek(dir * step);
  }
  function seek(delta) {
    if (!o || o.live) return;
    pendingSeek += delta;
    if (curMs + pendingSeek < 0) pendingSeek = -curMs;
    if (durMs && curMs + pendingSeek > durMs - 3000) pendingSeek = durMs - 3000 - curMs;
    showOsd();
    clearTimeout(timers.seek);
    timers.seek = setTimeout(function () {
      var d = pendingSeek;
      pendingSeek = 0;
      if (d) {
        try {
          if (hasAV) {
            var ok = function () {}, err = function () {};
            if (d > 0) webapis.avplay.jumpForward(d, ok, err); else webapis.avplay.jumpBackward(-d, ok, err);
          } else video.currentTime = Math.max(0, video.currentTime + d / 1000);
        } catch (e) {}
        curMs += d; curAt = Date.now();
      }
      renderOsd(); armHide();
    }, 800);
  }

  function activate(id) {
    switch (id) {
      case 'pp': togglePause(); break;
      case 'rw': seek(-30000); break;
      case 'ff': seek(30000); break;
      case 'prev': goPrev(); break;
      case 'next': goNext(); break;
      case 'prevch': if (o.onZap) o.onZap(-1); break;
      case 'nextch': if (o.onZap) o.onZap(1); break;
      case 'list': openChList(); break;
      case 'sub': subtitlePanel(); break;
      case 'audio': audioPanel(); break;
      case 'aspect': aspectPanel(); break;
      case 'sleep': sleepPanel(); break;
    }
  }

  /* ---------------- diagnose ---------------- */
  var diagTimer = 0;
  function describe(e) {
    if (!e || !e.tagName) return String(e);
    var cs = getComputedStyle(e), r = e.getBoundingClientRect();
    return e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '') +
      '  [' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ']' +
      ' disp=' + cs.display + ' vis=' + cs.visibility + ' op=' + cs.opacity + ' bg=' + cs.backgroundColor;
  }
  function diagUpdate() {
    if (!document.documentElement.classList.contains('diag')) return;
    var lines = [];
    lines.push('DIAGNOSE  (▲ = app-lagen aan/uit, rood vierkantje = midden scherm)');
    lines.push('App-lagen: ' + (document.documentElement.classList.contains('applayers-off') ? 'VERBORGEN' : 'zichtbaar') +
      '   modus=' + mode + '   AVPlay=' + hasAV + '   videolaag=' + Store.get('avmode', 'onzichtbaar'));
    lines.push('Actief element: ' + describe(document.activeElement));
    var hits = [];
    var all = document.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.id === 'diag' || e.id === 'diag-cross') continue;
      var r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left > 960 || r.right < 960 || r.top > 540 || r.bottom < 540) continue;
      var cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
      hits.push(describe(e));
    }
    lines.push('Zichtbaar op het midden (' + hits.length + '):');
    hits.slice(0, 14).forEach(function (h) { lines.push('  ' + h); });
    $('diag').textContent = lines.join('\n');
  }
  function diagStart() {
    var on = !!Store.get('diag', false);
    document.documentElement.classList.toggle('diag', on);
    document.documentElement.classList.remove('applayers-off');
    clearInterval(diagTimer);
    if (on) { diagUpdate(); diagTimer = setInterval(diagUpdate, 1500); }
  }
  function diagStop() {
    clearInterval(diagTimer);
    document.documentElement.classList.remove('diag');
    document.documentElement.classList.remove('applayers-off');
  }

  /* ---------------- toetsen ---------------- */
  function key(code) {
    if (!o) return;
    if (document.documentElement.classList.contains('diag') && code === K.UP && mode === 'hidden') {
      document.documentElement.classList.toggle('applayers-off');
      diagUpdate();
      return;
    }
    // toetsen die altijd werken
    if (code === K.PLAYPAUSE || code === K.KB_SPACE) { togglePause(); return; }
    if (code === K.PLAY) { if (!playing) togglePause(); return; }
    if (code === K.PAUSE) { if (playing) togglePause(); return; }
    if (code === K.STOP) { Player.close(); return; }
    if (code === K.FF) { seek(60000); return; }
    if (code === K.RW) { seek(-60000); return; }
    if (o.live && (code === K.CHUP || code === K.KB_PGUP) && mode !== 'chlist') { if (o.onZap) o.onZap(-1); return; }
    if (o.live && (code === K.CHDOWN || code === K.KB_PGDN) && mode !== 'chlist') { if (o.onZap) o.onZap(1); return; }

    if (mode === 'next') return nextKey(code);
    if (mode === 'panel') return panelKey(code);
    if (mode === 'chlist') return chListKey(code);

    if (mode === 'hidden') {
      switch (code) {
        case K.ENTER: showOsd('controls'); break;
        case K.LEFT: if (o.live) openChList(); else { queueSeek(-1); row = 'bar'; } break;
        case K.RIGHT: if (o.live) showOsd('controls'); else { queueSeek(1); row = 'bar'; } break;
        case K.UP: if (o.live && o.onZap) o.onZap(-1); else showOsd('bar'); break;
        case K.DOWN: if (o.live && o.onZap) o.onZap(1); else showOsd('controls'); break;
        case K.INFO: showOsd(); break;
        case K.BACK: case K.ESC: case K.BACKSPACE: Player.close(); break;
      }
      return;
    }

    // mode === 'osd'
    if (row === 'bar') {
      switch (code) {
        case K.LEFT: queueSeek(-1); break;
        case K.RIGHT: queueSeek(1); break;
        case K.ENTER: togglePause(); break;
        case K.DOWN: row = 'controls'; renderOsd(); armHide(); break;
        case K.UP: case K.BACK: case K.ESC: case K.BACKSPACE: setMode('hidden'); break;
      }
      return;
    }
    switch (code) {
      case K.LEFT: ci = Math.max(0, ci - 1); break;
      case K.RIGHT: ci = Math.min(controls.length - 1, ci + 1); break;
      case K.UP: if (o.live) { if (o.onZap) o.onZap(-1); return; } row = 'bar'; break;
      case K.DOWN: if (o.live && o.onZap) { o.onZap(1); return; } break;
      case K.ENTER: activate(controls[ci].id); return;
      case K.BACK: case K.ESC: case K.BACKSPACE: setMode('hidden'); return;
    }
    renderOsd(); armHide();
  }

  /* ---------------- publiek ---------------- */
  return {
    isOpen: function () { return !!o; },

    open: function (opts) {
      if (o) { savePos(); stopMedia(); }
      o = opts;
      curMs = opts.startMs || 0; durMs = 0; pendingSeek = 0; liveProg = null; row = 'controls';
      document.body.classList.add('playing');
      document.documentElement.classList.add('playing');
      buildControls();
      setMode('hidden');
      var scan = scanFile(opts);
      function start() {
        if (o !== opts) return true;   // intussen gestopt of andere video
        try {
          if (hasAV) avOpen(opts.url, opts.startMs); else htmlOpen(opts.url, opts.startMs);
        } catch (e) { fail('Speler-fout: ' + e.message); return false; }
        return true;
      }
      if (scan) { buffering(true); scan.then(start); }
      else if (!start()) return;
      timers.subTick = setInterval(subTick, 200);
      timers.save = setInterval(function () { if (playing) savePos(); }, 5000);
      diagStart();
      clearInterval(timers.clock);
      timers.clock = setInterval(function () { if (mode === 'osd') renderOsd(); }, 15000);
      // korte info bij start
      $('osd').className = 'show';
      renderOsd();
    },

    // info bijwerken tijdens het kijken (bijv. EPG bij live)
    setInfo: function (sub, start, end) {
      if (!o) return;
      if (sub) o.sub = sub;
      liveProg = start && end ? { start: start, end: end } : liveProg;
      renderOsd();
    },

    close: function () { closeWith(); },
    key: key,
    fmt: fmt,
    pos: getPos,
    savedPos: function (key) { var p = getPos(key); return p ? p.p : 0; },
    progress: function (key) {
      if (Store.get('done_' + key, 0)) return 1;
      var p = getPos(key);
      return p && p.d ? p.p / p.d : 0;
    },
    isDone: function (key) { return !!Store.get('done_' + key, 0); },
    setDone: function (key, done) {
      if (done) { Store.set('done_' + key, 1); Store.del('pos_' + key); } else Store.del('done_' + key);
    },
    clearPos: function (key) { Store.del('pos_' + key); }
  };
})();
