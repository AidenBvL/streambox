/* Kleine wrapper rond localStorage */
var Store = {
  get: function (k, d) {
    try {
      var v = localStorage.getItem('sb_' + k);
      return v === null ? d : JSON.parse(v);
    } catch (e) { return d; }
  },
  set: function (k, v) {
    try { localStorage.setItem('sb_' + k, JSON.stringify(v)); } catch (e) {}
  },
  del: function (k) {
    try { localStorage.removeItem('sb_' + k); } catch (e) {}
  }
};
