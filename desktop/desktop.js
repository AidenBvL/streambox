/* StreamBox voor Windows – eigen videospeler (muis + toetsenbord). */
(function () {
  'use strict';

  // Brug naar Windows (alleen in de .exe; in een gewone browser blijft dit leeg)
  var T = window.__TAURI__ && window.__TAURI__.core;
  if (T && !window.SBDesktop) {
    window.SBDesktop = {
      platform: /Mac/.test(navigator.userAgent) ? 'mac' : 'windows',
      vlcAvailable: function () { return T.invoke('vlc_available'); },
      openVLC: function (url, title, start) { return T.invoke('open_vlc', { url: url, title: title || '', start: start || 0 }); },
      copy: function (text) { return T.invoke('copy_text', { text: String(text || '') }); },
      external: function (url) { return T.invoke('open_external', { url: url }); },
      setFullscreen: function (on) { return T.invoke('set_fullscreen', { on: !!on }); }
    };
    // gegevens van de IPTV-server via Windows zelf ophalen (geen CORS-blokkades)
    window.http = function (url, timeoutMs) {
      return T.invoke('http_get', { url: url, timeoutMs: timeoutMs || 45000 }).catch(function (e) {
        throw new Error(String(e && e.message || e));
      });
    };
  }
  var D = window.SBDesktop || null;
  // Mac: ingebouwde VLC-speler aanwezig? (bundel in de app of geïnstalleerde VLC)
  var vlcEmbed = false;
  if (T) T.invoke('vlc_embed_available').then(function (ok) { vlcEmbed = ok; }, function () {});
  var winFull = false;
  function setWinFull(on) {
    winFull = on;
    if (D && D.setFullscreen) D.setFullscreen(on);
    if (P.full) P.full.innerHTML = on ? I.exitfull : I.full;
  }
  // F11 = volledig scherm, ook buiten de speler
  document.addEventListener('keydown', function (e) {
    if (e.key === 'F11' && D && D.setFullscreen) { e.preventDefault(); setWinFull(!winFull); }
  });

  function el(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    return e;
  }
  function fmt(s) {
    s = Math.max(0, Math.floor(s || 0));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
  }
  var I = {
    play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" fill="currentColor"/></svg>',
    pause: '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="4.2" height="16" rx="1.2" fill="currentColor"/><rect x="13.8" y="4" width="4.2" height="16" rx="1.2" fill="currentColor"/></svg>',
    back10: '<svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><text x="12" y="15.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="currentColor" font-family="Arial">10</text></svg>',
    fwd10: '<svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.4-5.7M20 4v4.5h-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><text x="12" y="15.5" font-size="7.5" font-weight="700" text-anchor="middle" fill="currentColor" font-family="Arial">10</text></svg>',
    prev: '<svg viewBox="0 0 24 24"><path d="M6 5v14M19 5.5v13a.8.8 0 0 1-1.2.7L8.5 12.7a.8.8 0 0 1 0-1.4l9.3-6.5a.8.8 0 0 1 1.2.7z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M18 5v14M5 5.5v13a.8.8 0 0 0 1.2.7l9.3-6.5a.8.8 0 0 0 0-1.4L6.2 4.8A.8.8 0 0 0 5 5.5z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    vol: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    mute: '<svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    exitfull: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M15 4l-8 8 8 8" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    cc: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10.5 10.2a2.3 2.3 0 1 0 0 3.6M17 10.2a2.3 2.3 0 1 0 0 3.6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
    pip: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><rect x="12" y="11" width="7" height="6" rx="1.2" fill="currentColor"/></svg>',
    vlc: '<svg viewBox="0 0 24 24"><path d="M12 3l6.5 16h-13z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.2 13h7.6" stroke="currentColor" stroke-width="2"/></svg>'
  };

  var P = {}, o = null, hls = null, hideT = null, lastReport = 0, fill = false, upNextShown = false, upNextOff = false;
  var built = false;

  function build() {
    if (built) return;
    built = true;
    var root = el('div', 'dp hidden');
    root.id = 'dplayer';
    root.innerHTML =
      '<video class="dp-video" playsinline></video>' +
      '<div class="dp-subs"></div>' +
      '<div class="dp-flash"></div>' +
      '<div class="dp-spin"><div class="spinner"></div></div>' +
      '<div class="dp-top"><button class="dp-ic dp-close" title="Terug (Esc)">' + I.close + '</button>' +
      '<div class="dp-titles"><div class="dp-title"></div><div class="dp-sub"></div></div><div class="dp-clock"></div></div>' +
      '<div class="dp-bottom">' +
      '  <div class="dp-bar"><div class="dp-buf"></div><div class="dp-fill"></div><div class="dp-knob"></div><div class="dp-tip"></div></div>' +
      '  <div class="dp-row">' +
      '    <button class="dp-ic dp-prev" title="Vorige aflevering (P)">' + I.prev + '</button>' +
      '    <button class="dp-ic dp-b10" title="10 sec terug (←)">' + I.back10 + '</button>' +
      '    <button class="dp-ic dp-play big" title="Afspelen/pauze (spatie)">' + I.pause + '</button>' +
      '    <button class="dp-ic dp-f10" title="10 sec vooruit (→)">' + I.fwd10 + '</button>' +
      '    <button class="dp-ic dp-next" title="Volgende aflevering (N)">' + I.next + '</button>' +
      '    <div class="dp-volwrap"><button class="dp-ic dp-mute" title="Geluid uit (M)">' + I.vol + '</button><input class="dp-vol" type="range" min="0" max="1" step="0.02"></div>' +
      '    <div class="dp-time"></div>' +
      '    <div class="dp-live">● LIVE</div>' +
      '    <div class="dp-sp"></div>' +
      '    <button class="dp-ic dp-cc" title="Ondertitels">' + I.cc + '</button>' +
      '    <button class="dp-ic dp-set" title="Instellingen">' + I.gear + '</button>' +
      '    <button class="dp-ic dp-vlc" title="Openen in VLC">' + I.vlc + '</button>' +
      '    <button class="dp-ic dp-pip" title="Beeld-in-beeld">' + I.pip + '</button>' +
      '    <button class="dp-ic dp-full" title="Volledig scherm (F)">' + I.full + '</button>' +
      '  </div>' +
      '</div>' +
      '<div class="dp-menu hidden"></div>' +
      '<div class="dp-upnext hidden"><div class="dp-upfill"></div><span>Volgende aflevering</span><b>▶</b><button class="dp-upx" title="Sluiten">✕</button></div>' +
      '<div class="dp-err hidden"><div class="dp-err-box"><div class="dp-err-t">Deze video speelt hier niet af</div>' +
      '<div class="dp-err-x"></div><div class="dp-err-btns"></div></div></div>' +
      '<div class="dp-toast"></div>';
    document.body.appendChild(root);
    var q = function (c) { return root.querySelector(c); };
    P = { root: root, v: q('.dp-video'), top: q('.dp-top'), bottom: q('.dp-bottom'), title: q('.dp-title'), sub: q('.dp-sub'),
      clock: q('.dp-clock'), bar: q('.dp-bar'), buf: q('.dp-buf'), fill: q('.dp-fill'), knob: q('.dp-knob'), tip: q('.dp-tip'),
      play: q('.dp-play'), time: q('.dp-time'), live: q('.dp-live'), prev: q('.dp-prev'), next: q('.dp-next'), mute: q('.dp-mute'),
      vol: q('.dp-vol'), full: q('.dp-full'), menu: q('.dp-menu'), spin: q('.dp-spin'), flash: q('.dp-flash'), up: q('.dp-upnext'),
      err: q('.dp-err'), toast: q('.dp-toast'), subs: q('.dp-subs'), vlc: q('.dp-vlc'), cc: q('.dp-cc'), pip: q('.dp-pip') };
    var v = P.v;
    v.volume = +(localStorage.getItem('sb_dvol') || 1);
    P.vol.value = v.volume;
    v.muted = localStorage.getItem('sb_dmute') === '1';

    q('.dp-close').onclick = close;
    P.play.onclick = toggle;
    q('.dp-b10').onclick = function () { seek(-10); };
    q('.dp-f10').onclick = function () { seek(10); };
    P.prev.onclick = function () { report(); window.__native.prev(); };
    P.next.onclick = goNext;
    P.mute.onclick = function () { v.muted = !v.muted; };
    P.vol.oninput = function () { v.volume = +P.vol.value; v.muted = v.volume === 0; };
    P.full.onclick = toggleFull;
    P.cc.onclick = function (e) { e.stopPropagation(); menuSubs(); };
    q('.dp-set').onclick = function (e) { e.stopPropagation(); menuSettings(); };
    P.vlc.onclick = openVLC;
    P.pip.onclick = function () {
      if (document.pictureInPictureElement) document.exitPictureInPicture().catch(function () {});
      else if (v.requestPictureInPicture) v.requestPictureInPicture().catch(function () { toast('Beeld-in-beeld lukt niet bij deze video'); });
    };
    P.up.onclick = goNext;
    q('.dp-upx').onclick = function (e) { e.stopPropagation(); upNextOff = true; P.up.classList.add('hidden'); };

    // klikken op beeld = pauze, dubbelklikken = volledig scherm
    var clickT = null;
    v.addEventListener('click', function () {
      if (!P.menu.classList.contains('hidden')) { closeMenu(); return; }
      clearTimeout(clickT);
      clickT = setTimeout(toggle, 220);
    });
    v.addEventListener('dblclick', function () { clearTimeout(clickT); toggleFull(); });

    v.addEventListener('play', function () { P.play.innerHTML = I.pause; poke(); });
    v.addEventListener('pause', function () { P.play.innerHTML = I.play; showUI(true); });
    v.addEventListener('waiting', function () { P.spin.classList.add('on'); });
    v.addEventListener('playing', function () { P.spin.classList.remove('on'); });
    v.addEventListener('canplay', function () { P.spin.classList.remove('on'); });
    v.addEventListener('volumechange', function () {
      P.mute.innerHTML = v.muted || v.volume === 0 ? I.mute : I.vol;
      P.vol.value = v.muted ? 0 : v.volume;
      P.vol.style.setProperty('--p', (v.muted ? 0 : v.volume) * 100 + '%');
      localStorage.setItem('sb_dvol', v.volume);
      localStorage.setItem('sb_dmute', v.muted ? '1' : '0');
    });
    v.addEventListener('timeupdate', tick);
    setInterval(paintSub, 150);
    v.addEventListener('progress', paintBuf);
    v.addEventListener('ended', function () {
      if (o && o.live) { reconnect(); return; }   // live hoort niet te eindigen: verbinding was verbroken
      if (o) window.__native.ended(o.key);
    });
    v.addEventListener('error', function () {
      // Mac: lukte de ingebouwde Apple-speler niet? dan nog via hls.js proberen
      if (o && o._native && window.Hls && window.Hls.isSupported()) { o._native = false; o._noNative = true; open(o); return; }
      failed('Het formaat of de codec wordt niet ondersteund.');
    });
    v.addEventListener('loadedmetadata', function () {
      if (o && o.startMs && isFinite(v.duration)) v.currentTime = o.startMs / 1000;
      applySubStyle();
    });

    // tijdbalk: klikken, slepen en tijd tonen bij aanwijzen
    var dragging = false;
    function frac(e) { var r = P.bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); }
    P.bar.addEventListener('mousemove', function (e) {
      if (!isFinite(v.duration)) return;
      var f = frac(e);
      P.tip.textContent = fmt(f * v.duration);
      P.tip.style.left = f * 100 + '%';
    });
    P.bar.addEventListener('mousedown', function (e) {
      if (!isFinite(v.duration)) return;
      dragging = true; P.bar.classList.add('drag');
      paintAt(frac(e));
    });
    window.addEventListener('mousemove', function (e) { if (dragging) paintAt(frac(e)); });
    window.addEventListener('mouseup', function (e) {
      if (!dragging) return;
      dragging = false; P.bar.classList.remove('drag');
      v.currentTime = frac(e) * v.duration;
    });
    function paintAt(f) { P.fill.style.width = P.knob.style.left = f * 100 + '%'; P.time.textContent = fmt(f * v.duration) + ' / ' + fmt(v.duration); }

    root.addEventListener('mousemove', poke);
    root.addEventListener('wheel', function (e) {
      if (!P.menu.classList.contains('hidden')) return;
      v.volume = Math.min(1, Math.max(0, v.volume + (e.deltaY < 0 ? 0.05 : -0.05)));
      v.muted = false;
      toast('Volume ' + Math.round(v.volume * 100) + '%');
    }, { passive: true });
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('fullscreenchange', function () { P.full.innerHTML = document.fullscreenElement ? I.exitfull : I.full; });
    // live loopt soms vast (server verbreekt na ~10 min): staat de tijd 8 sec stil terwijl hij speelt, dan opnieuw verbinden
    var lastT = -1, movedAt = Date.now();
    setInterval(function () {
      if (!o || !o.live || !P.err.classList.contains('hidden')) { movedAt = Date.now(); return; }
      if (v.paused || v.currentTime !== lastT) { lastT = v.currentTime; movedAt = Date.now(); return; }
      if (Date.now() - movedAt > 8000) reconnect();
    }, 3000);
    setInterval(function () { var d = new Date(); P.clock.textContent = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }, 5000);
    if (D) D.vlcAvailable().then(function (ok) { P.vlcOk = ok; });
  }

  /* ---------- tussenschakel voor live-streams (Windows-app) ---------- */
  // Windows serveert eigen protocollen als http://naam.localhost, de Mac als naam://localhost
  var PROXY = /Mac/.test(navigator.userAgent) ? 'sbproxy://localhost/?u=' : 'http://sbproxy.localhost/?u=';
  var ProxyLoader = null;
  function proxyLoader() {
    if (ProxyLoader) return ProxyLoader;
    var Base = window.Hls.DefaultConfig.loader;
    ProxyLoader = class extends Base {
      load(context, config, callbacks) {
        var orig = context.url;
        if (/^https?:\/\//i.test(orig) && orig.indexOf(PROXY) !== 0) context.url = PROXY + encodeURIComponent(orig);
        var ok = callbacks.onSuccess;
        var cb = Object.assign({}, callbacks, {
          onSuccess: function (resp, stats, ctx, nd) {
            // echte adres terugzetten, zodat losse videostukjes goed worden gevonden
            var fin = null;
            try { fin = nd && nd.getResponseHeader ? nd.getResponseHeader('X-Final-Url') : null; } catch (e) {}
            resp.url = fin || orig;
            ctx.url = orig;
            ok(resp, stats, ctx, nd);
          }
        });
        super.load(context, config, cb);
      }
    };
    return ProxyLoader;
  }

  /* ---------- ingebouwde VLC (Mac): speelt .mkv, .avi en alle codecs ---------- */
  // Het beeld staat in een NSView onder de doorzichtige webweergave. Het <video>-element blijft voor de klikken,
  // en krijgt tijdelijk eigen eigenschappen die naar VLC doorsturen: zo werkt de rest van de speler ongewijzigd.
  var VS = null, vlcPoll = null;
  var VPROPS = ['currentTime', 'duration', 'paused', 'volume', 'muted', 'playbackRate', 'buffered', 'textTracks', 'play', 'pause'];
  function vcmd(action, value, text) { return T.invoke('vlc_cmd', { action: action, value: +value || 0, text: text || null }); }
  function fire(type) { P.v.dispatchEvent(new Event(type)); }
  function cropText() { return fill ? innerWidth + ':' + innerHeight : ''; }

  function vlcStart(url) {
    var v = P.v;
    var s = VS = { t: 0, len: NaN, paused: false, vol: v.volume, muted: v.muted, rate: 1, st: -1, meta: false, subs: [], spu: -1, audio: [], audioCur: -1 };
    function acc(get, set) { Object.defineProperty(v, get.name, { configurable: true, get: get, set: set }); }
    acc(function currentTime() { return s.t; }, function (x) { s.t = x; vcmd('seek', x * 1000); });
    acc(function duration() { return s.len; });
    acc(function paused() { return s.paused; });
    acc(function volume() { return s.vol; }, function (x) { s.vol = x; vcmd('volume', x); fire('volumechange'); });
    acc(function muted() { return s.muted; }, function (x) { s.muted = !!x; vcmd('mute', x ? 1 : 0); fire('volumechange'); });
    acc(function playbackRate() { return s.rate; }, function (x) { s.rate = x; vcmd('rate', x); });
    acc(function buffered() { return { length: 0 }; });
    acc(function textTracks() { return s.subs; });
    Object.defineProperty(v, 'play', { configurable: true, value: function () { s.paused = false; vcmd('play'); fire('play'); return Promise.resolve(); } });
    Object.defineProperty(v, 'pause', { configurable: true, value: function () { s.paused = true; vcmd('pause'); fire('pause'); } });
    document.documentElement.classList.add('vlc');
    T.invoke('vlc_open', { url: url }).then(function () {
      if (VS !== s) return;
      vcmd('volume', s.vol); vcmd('mute', s.muted ? 1 : 0);
      if (fill) vcmd('crop', 0, cropText());
      vlcPoll = setInterval(function () { vlcTick(s); }, 250);
    }, function (e) {
      if (VS !== s) return;
      vlcStop();
      failed('VLC: ' + String(e && e.message || e));
    });
  }

  // toestand van VLC: 1 openen, 2 bufferen, 3 speelt, 4 pauze, 5 gestopt, 6 einde, 7 fout
  function vlcTick(s) {
    T.invoke('vlc_status').then(function (r) {
      if (VS !== s) return;
      var st = r[2];
      if (r[1] > 0) s.len = r[1] / 1000;
      if (st === 3 || st === 4) { s.t = r[0] / 1000; fire('timeupdate'); }
      if (st === s.st) return;
      s.st = st;
      if (st === 1 || st === 2) fire('waiting');
      else if (st === 3) {
        if (!s.meta) { s.meta = true; fire('loadedmetadata'); vlcTracks(s); }
        s.paused = false; fire('playing');
      } else if (st === 6) { s.paused = true; fire('ended'); }
      else if (st === 7) fire('error');
    });
  }

  function vlcTracks(s) {
    T.invoke('vlc_tracks').then(function (r) {
      if (VS !== s) return;
      s.audio = r[0]; s.audioCur = r[1]; s.spu = r[3];
      // zelfde vorm als video.textTracks, zodat het ondertitelmenu gewoon werkt
      s.subs = r[2].map(function (t) {
        var tr = { label: t[1], language: '' };
        Object.defineProperty(tr, 'mode', {
          get: function () { return s.spu === t[0] ? 'showing' : 'disabled'; },
          set: function (m) {
            if (m === 'showing') { s.spu = t[0]; vcmd('spu', t[0]); }
            else if (s.spu === t[0]) { s.spu = -1; vcmd('spu', -1); }
          }
        });
        return tr;
      });
    });
  }

  function vlcStop() {
    if (!VS) return;
    VS = null;
    clearInterval(vlcPoll);
    vcmd('stop');
    VPROPS.forEach(function (k) { delete P.v[k]; });   // gewone <video> terug
    document.documentElement.classList.remove('vlc');
  }

  /* ---------- openen / sluiten ---------- */
  function open(opts) {
    build();
    if (hls) { hls.destroy(); hls = null; }
    vlcStop();
    o = opts;
    upNextShown = false; upNextOff = false;
    var v = P.v;
    P.root.classList.remove('hidden', 'closing');
    P.root.classList.toggle('is-live', !!o.live);
    P.title.textContent = o.title || '';
    P.sub.textContent = o.sub || '';
    P.prev.style.display = o.onPrev ? '' : 'none';
    P.next.style.display = o.onNext ? '' : 'none';
    P.up.classList.add('hidden');
    P.err.classList.add('hidden');
    P.spin.classList.add('on');
    P.fill.style.width = P.knob.style.left = '0%';
    P.buf.style.width = '0%';
    P.time.textContent = '';
    closeMenu();
    applySubStyle();
    paintSub();
    v.playbackRate = 1;
    setFill(fill);
    // oude ondertitels weghalen
    Array.prototype.slice.call(v.querySelectorAll('track')).forEach(function (t) { t.remove(); });

    var url = o.url;
    var m3u8 = /\.m3u8(\?|$)/i.test(url);
    // Mac: HLS via Apple's eigen speler (AVFoundation, net als op de iPhone): kent meer codecs dan hls.js
    o._native = m3u8 && !o._noNative && D && D.platform === 'mac' && !!v.canPlayType('application/vnd.apple.mpegurl');
    if (vlcEmbed && (o._vlc || !m3u8)) {
      // Mac: films/series (.mkv enz.) via de ingebouwde VLC; live (HLS) alleen als de rest faalt
      o._vlc = true; o._native = false;
      stopMedia();
      vlcStart(url);
    } else if (o._native) {
      v.src = url;
      v.play().catch(function () {});
    } else if (m3u8 && window.Hls && window.Hls.isSupported()) {
      var hcfg = { enableWorker: true, lowLatencyMode: false, maxBufferLength: 30 };
      if (T) hcfg.loader = proxyLoader();   // in de Windows-app via de eigen tussenschakel
      hls = new window.Hls(hcfg);
      hls.loadSource(url);
      hls.attachMedia(v);
      hls.on(window.Hls.Events.MANIFEST_PARSED, function () { v.play().catch(function () {}); });
      hls.on(window.Hls.Events.ERROR, function (ev, data) {
        if (!data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && !hls._retried) { hls._retried = true; hls.startLoad(); return; }
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && !hls._recovered) { hls._recovered = true; hls.recoverMediaError(); return; }
        failed(data.type === window.Hls.ErrorTypes.NETWORK_ERROR ? 'De stream is niet bereikbaar.' : 'De stream kon niet worden gelezen.');
      });
    } else {
      v.src = url;
      v.play().catch(function () {});
    }
    showUI(true);
    poke();
  }

  function report() {
    if (!o || o.live || !o.key) return;
    var v = P.v;
    if (isFinite(v.duration) && v.duration > 0) window.__native.pos(o.key, v.currentTime * 1000, v.duration * 1000);
  }

  function stopMedia() {
    vlcStop();
    var v = P.v;
    if (hls) { hls.destroy(); hls = null; }
    v.pause();
    v.removeAttribute('src');
    v.load();
  }

  function close() {
    if (!o) return;
    report();
    var k = o.key;
    o = null;
    if (D && D.setFullscreen) { if (winFull) setWinFull(false); }
    else if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(function () {});
    P.root.classList.add('closing');
    setTimeout(function () {
      stopMedia();
      P.root.classList.add('hidden');
      P.root.classList.remove('closing');
    }, 220);
    window.__native.closed(k);
  }

  function reconnect() {
    if (!o) return;
    o._retries = (o._retries || 0) + 1;
    toast('Opnieuw verbinden… (' + o._retries + ')');
    stopMedia();   // eerst helemaal leegmaken, net als sluiten en opnieuw openen (anders houdt de speler de verlopen sessie vast)
    o._vlc = o._native = o._noNative = false;   // en weer bij de eerste speler beginnen, zoals bij handmatig openen
    open(o);
  }

  function goNext() { report(); P.up.classList.add('hidden'); window.__native.next(); }

  function failed(why) {
    if (!o) return;
    if (vlcEmbed && !o._vlc) { o._vlc = true; open(o); return; }   // Mac: nog met de ingebouwde VLC proberen
    P.spin.classList.remove('on');
    var x = P.err.querySelector('.dp-err-x'), btns = P.err.querySelector('.dp-err-btns');
    var mkv = /\.(mkv|avi|wmv|flv|divx|xvid|ts)(\?|$)/i.test(o.url);
    x.textContent = why + (mkv ? ' Bestanden als .mkv/.avi bevatten vaak geluid of beeld dat de ingebouwde speler niet aankan. Open hem in VLC, dan speelt alles.' : '');
    btns.innerHTML = '';
    var vb = el('button', 'dp-btn main', 'Openen in VLC');
    vb.onclick = openVLC;
    btns.appendChild(vb);
    var cb = el('button', 'dp-btn', 'Link kopiëren');
    var u0 = o.url;
    cb.onclick = function () { if (D) D.copy(u0); else if (navigator.clipboard) navigator.clipboard.writeText(u0); toast('Link gekopieerd'); };
    btns.appendChild(cb);
    var bb = el('button', 'dp-btn', 'Terug');
    bb.onclick = close;
    btns.appendChild(bb);
    P.err.classList.remove('hidden');
  }

  function openVLC() {
    if (!o) return;
    var v = P.v, start = o.live ? 0 : (isFinite(v.currentTime) && v.currentTime > 1 ? v.currentTime : (o.startMs || 0) / 1000);
    if (!D) { toast('Alleen in de computer-app'); return; }
    D.openVLC(o.url, (o.title || '') + (o.sub ? ' – ' + o.sub : ''), start).then(function (ok) {
      if (ok) { toast('Geopend in VLC'); v.pause(); return; }
      var x = P.err.querySelector('.dp-err-x'), btns = P.err.querySelector('.dp-err-btns');
      P.err.querySelector('.dp-err-t').textContent = 'VLC niet gevonden';
      x.innerHTML = D.platform === 'mac'
        ? 'Download <b>VLC</b> en sleep het naar Programma\'s (of naar de map Programma\'s in je eigen thuismap). Daarna werkt deze knop.'
        : 'Download <b>VLC Portable</b> (geen administratorrechten nodig) en zet de map <b>VLCPortable</b> naast StreamBox.exe. ' +
          'Of installeer VLC gewoon als je dat mag. Daarna werkt deze knop.';
      btns.innerHTML = '';
      var dl = el('button', 'dp-btn main', D.platform === 'mac' ? 'VLC downloaden' : 'VLC Portable downloaden');
      dl.onclick = function () { D.external(D.platform === 'mac' ? 'https://www.videolan.org/vlc/download-macosx.html' : 'https://portableapps.com/apps/music_video/vlc_portable'); };
      var cb = el('button', 'dp-btn', 'Link kopiëren');
      var u1 = o.url;
      cb.onclick = function () { D.copy(u1); toast('Link gekopieerd'); };
      var bb = el('button', 'dp-btn', 'Sluiten');
      bb.onclick = function () { P.err.classList.add('hidden'); P.err.querySelector('.dp-err-t').textContent = 'Deze video speelt hier niet af'; };
      btns.appendChild(dl); btns.appendChild(cb); btns.appendChild(bb);
      P.err.classList.remove('hidden');
    });
  }

  /* ---------- afspelen ---------- */
  function toggle() {
    var v = P.v;
    if (v.paused) v.play().catch(function () {}); else v.pause();
    flash(v.paused ? I.pause : I.play);
  }
  function seek(d) {
    var v = P.v;
    if (o && o.live) return;
    if (!isFinite(v.duration)) return;
    v.currentTime = Math.min(v.duration - 1, Math.max(0, v.currentTime + d));
    flash(d < 0 ? I.back10 : I.fwd10, d < 0 ? 'left' : 'right');
    poke();
  }
  function flash(icon, side) {
    var f = P.flash;
    f.innerHTML = icon;
    f.className = 'dp-flash' + (side ? ' ' + side : '');
    void f.offsetWidth;
    f.classList.add('go');
  }

  function tick() {
    var v = P.v;
    if (!o) return;
    if (o.live || !isFinite(v.duration)) { P.time.textContent = o.live ? '' : fmt(v.currentTime); return; }
    if (!P.bar.classList.contains('drag')) {
      var f = v.currentTime / v.duration;
      P.fill.style.width = P.knob.style.left = f * 100 + '%';
      P.time.textContent = fmt(v.currentTime) + ' / ' + fmt(v.duration);
    }
    var now = Date.now();
    if (now - lastReport > 5000) { lastReport = now; report(); }
    var left = v.duration - v.currentTime;
    if (o.onNext && !upNextOff && !upNextShown && v.duration > 120 && left < 25 && left > 1) {
      upNextShown = true;
      var fillEl = P.up.querySelector('.dp-upfill');
      fillEl.style.transition = 'none'; fillEl.style.width = '0%';
      P.up.classList.remove('hidden');
      void fillEl.offsetWidth;
      fillEl.style.transition = 'width ' + left + 's linear';
      fillEl.style.width = '100%';
    }
  }
  function paintBuf() {
    var v = P.v;
    if (!isFinite(v.duration) || !v.buffered.length) return;
    P.buf.style.width = (v.buffered.end(v.buffered.length - 1) / v.duration) * 100 + '%';
  }

  /* ---------- bediening tonen/verbergen ---------- */
  function showUI(stay) {
    P.root.classList.add('ui');
    clearTimeout(hideT);
    if (!stay) hideT = setTimeout(function () {
      if (!P.v.paused && P.menu.classList.contains('hidden')) P.root.classList.remove('ui');
    }, 2800);
  }
  function poke() { showUI(false); }

  function toggleFull() {
    if (D && D.setFullscreen) { setWinFull(!winFull); return; }
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    else P.root.requestFullscreen().catch(function () {});
  }

  function setFill(on) {
    fill = on;
    P.v.style.objectFit = on ? 'cover' : 'contain';
    if (VS) vcmd('crop', 0, cropText());
  }

  function toast(t) {
    var e = P.toast;
    e.textContent = t;
    e.classList.remove('on'); void e.offsetWidth; e.classList.add('on');
    clearTimeout(e._t);
    e._t = setTimeout(function () { e.classList.remove('on'); }, 1600);
  }

  /* ---------- menu's ---------- */
  function closeMenu() { if (P.menu) { P.menu.classList.add('hidden'); P.menu.innerHTML = ''; } }
  function menu(title, sections) {
    var m = P.menu;
    m.innerHTML = '';
    m.appendChild(el('div', 'dp-mh', title));
    sections.forEach(function (s) {
      if (s.label) m.appendChild(el('div', 'dp-ms', s.label));
      if (s.note) { m.appendChild(el('div', 'dp-mn', s.note)); return; }
      if (s.chips) {
        var row = el('div', 'dp-chips');
        s.chips.forEach(function (c, i) {
          var b = el('button', i === s.sel ? 'on' : '', c);
          b.onclick = function (e) { e.stopPropagation(); s.pick(i); };
          row.appendChild(b);
        });
        m.appendChild(row);
        return;
      }
      (s.items || []).forEach(function (it) {
        var b = el('button', 'dp-mi' + (it.sel ? ' on' : ''), '<span>' + it.label + '</span><i>✓</i>');
        b.onclick = function (e) { e.stopPropagation(); it.pick(); };
        m.appendChild(b);
      });
    });
    m.classList.remove('hidden');
    showUI(true);
  }

  function subStyle() { return Store.get('subStyle', { size: 1, style: 0 }); }
  function applySubStyle() {
    var s = subStyle();
    P.root.setAttribute('data-subsize', s.size);
    P.root.setAttribute('data-substyle', s.style);
  }

  // tijdelijke online ondertitel: hangt aan de geopende video (o.online) en verdwijnt dus samen met die video
  function paintSub() {
    var s = o && o.online, t = s && s.on ? Subs.at(s.cues, P.v.currentTime * 1000 - s.delay) : '';
    if (t !== P.subs.textContent) P.subs.textContent = t;
  }
  function menuFind() {
    var job = o;
    function back(note) { if (o === job && !P.menu.classList.contains('hidden')) menu('Online ondertitels', [{ note: note }, { items: [{ label: 'Terug', pick: menuSubs }] }]); }
    menu('Online ondertitels', [{ note: 'Zoeken…' }]);
    Subs.search(job.find).then(function (r) {
      if (o !== job || P.menu.classList.contains('hidden')) return;
      if (!r.list.length) { back('Geen Nederlandse of Engelse ondertitels gevonden voor ' + esc(r.found) + '.'); return; }
      menu('Online ondertitels', [{ note: 'Gevonden: ' + esc(r.found) }, { items: r.list.map(function (it) {
        return { label: esc(it.label) + '<small>' + esc(it.detail) + '</small>', pick: function () {
          menu('Online ondertitels', [{ note: 'Downloaden…' }]);
          Subs.load(it).then(function (cues) {
            if (o !== job) return;
            for (var k = 0; k < P.v.textTracks.length; k++) P.v.textTracks[k].mode = 'disabled';
            o.online = { cues: cues, label: it.label + ' (online)', on: true, delay: 0 };
            menuSubs();
          }).catch(function (e) { back(esc(e.message)); });
        } };
      }) }]);
    }).catch(function (e) { back(esc(e.message)); });
  }
  function esc(s) { return String(s || '').replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }

  function menuSubs() {
    var v = P.v, tracks = v.textTracks, items = [], any = -1, on = o.online;
    function online(x) { if (on) on.on = x; paintSub(); }
    for (var i = 0; i < tracks.length; i++) if (tracks[i].mode === 'showing') any = i;
    items.push({ label: 'Uit', sel: any < 0 && !(on && on.on), pick: function () { online(false); for (var k = 0; k < tracks.length; k++) tracks[k].mode = 'disabled'; menuSubs(); } });
    for (var j = 0; j < tracks.length; j++) (function (j) {
      var t = tracks[j];
      items.push({ label: Subs.NAMES[Subs.fromName(t.label)] || esc(t.label || t.language) || ('Spoor ' + (j + 1)), sel: j === any, pick: function () {
        online(false);
        for (var k = 0; k < tracks.length; k++) tracks[k].mode = k === j ? 'showing' : 'disabled';
        menuSubs();
      } });
    })(j);
    if (on) items.push({ label: on.label, sel: on.on, pick: function () { for (var k = 0; k < tracks.length; k++) tracks[k].mode = 'disabled'; online(true); menuSubs(); } });
    if (o.find) items.push({ label: 'Online zoeken…', pick: menuFind });
    var s = subStyle();
    var secs = [{ label: 'Taal', items: items }];
    if (on && on.on) secs.push({ label: 'Vertraging: ' + (on.delay / 1000).toFixed(1).replace('.', ',') + ' sec', chips: ['−2 s', '−0,5 s', '0', '+0,5 s', '+2 s'], sel: -1,
      pick: function (i) { on.delay = i === 2 ? 0 : on.delay + [-2000, -500, 0, 500, 2000][i]; menuSubs(); } });
    if (!tracks.length && !on) secs.push({ note: 'Deze video heeft geen ondertitels die de ingebouwde speler kan tonen. Ingebouwde ondertitels van .mkv-bestanden werken wel in VLC (knop rechtsonder).' });
    secs.push({ label: 'Grootte', chips: ['Klein', 'Normaal', 'Groot', 'XL'], sel: s.size, pick: function (i) { s.size = i; Store.set('subStyle', s); applySubStyle(); menuSubs(); } });
    secs.push({ label: 'Stijl', chips: ['Wit', 'Geel', 'Zwart vlak'], sel: s.style, pick: function (i) { s.style = i; Store.set('subStyle', s); applySubStyle(); menuSubs(); } });
    menu('Ondertitels', secs);
  }

  function menuSettings() {
    var v = P.v;
    var audio = VS && VS.audio.length > 1 ? [{ label: 'Audio', items: VS.audio.map(function (a) {
      return { label: a[1], sel: a[0] === VS.audioCur, pick: function () { VS.audioCur = a[0]; vcmd('audio', a[0]); menuSettings(); } };
    }) }] : [];
    menu('Instellingen', audio.concat([
      { label: 'Snelheid', chips: ['0,5x', '0,75x', '1x', '1,25x', '1,5x', '2x'], sel: [0.5, 0.75, 1, 1.25, 1.5, 2].indexOf(v.playbackRate),
        pick: function (i) { v.playbackRate = [0.5, 0.75, 1, 1.25, 1.5, 2][i]; toast('Snelheid ' + v.playbackRate + 'x'); menuSettings(); } },
      { label: 'Beeld', chips: ['Passend', 'Vullen'], sel: fill ? 1 : 0, pick: function (i) { setFill(i === 1); menuSettings(); } },
      { label: 'Sneltoetsen', note: 'Spatie pauze  ·  ← → 10 sec  ·  ↑ ↓ volume  ·  F volledig scherm  ·  M geluid  ·  N volgende  ·  P vorige  ·  Esc terug' }
    ]));
  }

  /* ---------- toetsenbord ---------- */
  function onKey(e) {
    if (!o || P.root.classList.contains('hidden')) return;
    var v = P.v, k = e.key;
    var handled = true;
    if (k === ' ' || k === 'k' || k === 'K' || k === 'MediaPlayPause') toggle();
    else if (k === 'ArrowLeft' || k === 'j' || k === 'J') seek(-10);
    else if (k === 'ArrowRight' || k === 'l' || k === 'L') seek(10);
    else if (k === 'ArrowUp') { v.volume = Math.min(1, v.volume + 0.05); v.muted = false; toast('Volume ' + Math.round(v.volume * 100) + '%'); }
    else if (k === 'ArrowDown') { v.volume = Math.max(0, v.volume - 0.05); toast('Volume ' + Math.round(v.volume * 100) + '%'); }
    else if (k === 'f' || k === 'F') toggleFull();
    else if (k === 'm' || k === 'M') { v.muted = !v.muted; toast(v.muted ? 'Geluid uit' : 'Geluid aan'); }
    else if ((k === 'n' || k === 'N' || k === 'MediaTrackNext') && o.onNext) goNext();
    else if ((k === 'p' || k === 'P' || k === 'MediaTrackPrevious') && o.onPrev) { report(); window.__native.prev(); }
    else if (k === 'Escape' || k === 'Backspace') {
      if (!P.menu.classList.contains('hidden')) closeMenu();
      else if (!P.err.classList.contains('hidden') && P.err.querySelector('.dp-err-t').textContent === 'VLC niet gevonden') P.err.classList.add('hidden');
      else if (D && D.setFullscreen && winFull) setWinFull(false);
      else if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
      else close();
    } else handled = false;
    if (handled) { e.preventDefault(); e.stopPropagation(); poke(); }
  }

  window.DesktopPlayer = { open: open, close: close, isWindows: !!D };
})();
