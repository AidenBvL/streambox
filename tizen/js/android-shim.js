/*
 * Android TV-brug.
 * Alleen actief in de Android-app (daar bestaat window.AndroidBridge).
 * Bootst de Samsung AVPlay-API na met ExoPlayer, zodat player.js ongewijzigd werkt.
 */
(function () {
  var B = window.AndroidBridge;
  if (!B) return;
  document.documentElement.className += ' android';

  var listener = {}, prepOk = null, prepErr = null;

  // gebeurtenissen vanuit Kotlin: __av('naam', a, b)
  window.__av = function (ev, a, b) {
    if (ev === 'prepared') { var ok = prepOk; prepOk = prepErr = null; if (ok) ok(); return; }
    if (ev === 'prepareError') {
      var er = prepErr; prepOk = prepErr = null;
      if (er) er(a); else if (listener.onerror) listener.onerror(a);
      return;
    }
    var fn = listener[ev];
    if (fn) { try { fn(a, b); } catch (e) {} }
  };

  function later(f) { if (typeof f === 'function') setTimeout(f, 0); }

  window.webapis = {
    avplay: {
      open: function (url) { B.avOpen(String(url)); },
      setDisplayRect: function () {},
      setDisplayMethod: function (m) { B.avDisplay(String(m)); },
      setListener: function (l) { listener = l || {}; },
      setTimeoutForBuffering: function () {},
      prepareAsync: function (ok, err) { prepOk = ok; prepErr = err; B.avPrepare(); },
      play: function () { B.avPlay(); },
      pause: function () { B.avPause(); },
      stop: function () { B.avStop(); },
      close: function () { B.avClose(); },
      seekTo: function (ms, ok) { B.avSeek(Math.round(ms)); later(ok); },
      jumpForward: function (ms, ok) { B.avJump(Math.round(ms)); later(ok); },
      jumpBackward: function (ms, ok) { B.avJump(-Math.round(ms)); later(ok); },
      getDuration: function () { return B.avDuration(); },
      getState: function () { return B.avState(); },
      getTotalTrackInfo: function () { try { return JSON.parse(B.avTracks()); } catch (e) { return []; } },
      getCurrentStreamInfo: function () { try { return JSON.parse(B.avCurrentTracks()); } catch (e) { return []; } },
      setSelectTrack: function (type, index) { B.avSelectTrack(String(type), index); },
      setSilentSubtitle: function (silent) { B.avSubtitles(!silent); },
      // ExoPlayer kan ingebouwde ondertitels niet verschuiven: player.js valt dan terug op eigen vertraging
      setSubtitlePosition: function () { throw new Error('niet ondersteund'); }
    }
  };

  window.tizen = {
    application: { getCurrentApplication: function () { return { exit: function () { B.exitApp(); } }; } }
  };

  // toetsen vanuit Android doorgeven als gewone keydown/keyup met een keyCode
  window.__key = function (code, type) {
    var e = document.createEvent('Event');
    e.initEvent(type || 'keydown', true, true);
    try {
      Object.defineProperty(e, 'keyCode', { get: function () { return code; } });
      Object.defineProperty(e, 'which', { get: function () { return code; } });
    } catch (x) {}
    (document.activeElement || document.body || document).dispatchEvent(e);
  };

  // Het systeemtoetsenbord van Android nooit gebruiken (de app heeft een eigen schermtoetsenbord):
  // invoervelden alleen-lezen maken zodat ze het toetsenbord niet kunnen openen.
  function lockInputs() {
    var ins = document.getElementsByTagName('input');
    for (var i = 0; i < ins.length; i++) {
      ins[i].readOnly = true;
      ins[i].setAttribute('inputmode', 'none');
      ins[i].setAttribute('tabindex', '-1');
    }
  }
  document.addEventListener('DOMContentLoaded', lockInputs);
  document.addEventListener('focusin', function (e) {
    if (e.target && e.target.tagName === 'INPUT') { e.target.blur(); }
  });
})();
