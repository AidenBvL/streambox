/* Toetsen van de Samsung-afstandsbediening */
var K = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13,
  BACK: 10009, ESC: 27, BACKSPACE: 8,
  PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413, FF: 417, RW: 412,
  CHUP: 427, CHDOWN: 428, GUIDE: 458,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406, INFO: 457,
  IME_DONE: 65376, IME_CANCEL: 65385,
  // toetsenbord-alternatieven om in de browser te testen
  KB_F: 70, KB_SPACE: 32, KB_PGUP: 33, KB_PGDN: 34
};

(function registerKeys() {
  if (typeof tizen === 'undefined' || !tizen.tvinputdevice) return;
  var names = ['MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
    'MediaFastForward', 'MediaRewind', 'ChannelUp', 'ChannelDown',
    'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue', 'Info'];
  for (var i = 0; i < names.length; i++) {
    try { tizen.tvinputdevice.registerKey(names[i]); } catch (e) {}
  }
})();
