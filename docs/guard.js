// Blocks anything that looks like a login, password, account/card number or SSN.
// The app only stores bank names, bonus amounts, requirements and dates.
// This same file is served to the browser so the forms warn before saving.

(function (root) {
  function luhnOk(digits) {
    let sum = 0, dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
      let n = digits.charCodeAt(i) - 48;
      if (dbl) { n *= 2; if (n > 9) n -= 9; }
      sum += n; dbl = !dbl;
    }
    return sum % 10 === 0;
  }

  // Returns a reason string if the text looks sensitive, otherwise null.
  function findSensitive(text) {
    if (text == null) return null;
    const s = String(text);
    if (/\b\d{3}-\d{2}-\d{4}\b/.test(s)) return 'looks like a Social Security number';
    if (/\b(ssn|social security)\b/i.test(s) && /\d{4}/.test(s)) return 'looks like a Social Security number';
    if (/\b(password|passcode|passwd|pwd|pin|user ?name|user ?id|login|cvv|cvc|security code)\b\s*[:=#]/i.test(s))
      return 'looks like a login, password or PIN';
    if (/\b(account|acct|card|routing)\s*(number|num|no\.?|#)\s*[:=#]?\s*\d/i.test(s))
      return 'looks like an account, card or routing number';
    // 8+ digits in a row with no separators: account / routing numbers
    if (/\d{8,}/.test(s.replace(/\d{4}-\d{2}-\d{2}/g, ''))) return 'has a long number that looks like an account number';
    // 13-19 digits split by spaces or dashes that pass the card checksum
    const m = s.match(/\d(?:[ -]?\d){12,18}/g) || [];
    for (const g of m) {
      const d = g.replace(/[ -]/g, '');
      if (d.length >= 13 && d.length <= 19 && luhnOk(d)) return 'looks like a card number';
    }
    return null;
  }

  // Checks every string field of an object (skips the listed keys, e.g. URLs).
  function checkObject(obj, skip = []) {
    for (const [k, v] of Object.entries(obj || {})) {
      if (skip.includes(k) || typeof v !== 'string') continue;
      const why = findSensitive(v);
      if (why) return { field: k, reason: why };
    }
    return null;
  }

  const api = { findSensitive, checkObject };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Guard = api;
})(typeof window !== 'undefined' ? window : globalThis);
