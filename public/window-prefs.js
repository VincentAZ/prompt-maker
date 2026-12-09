// After 🗑 Delete everything, the browser storage of Prompt Maker's window is deleted whole (a browser keeps old
// values in its files, so removing the idea you typed isn't enough). The page handed its own settings (what's
// folded, sorted, picked) to Prompt Maker first; this takes them back when the page opens with an empty storage.
// Before everything else, so the rest of the page finds its settings where it left them.
(() => {
  try {
    if (localStorage.length) return; // a storage in use: nothing to put back
    const ask = new XMLHttpRequest();
    ask.open('GET', '/api/window-prefs', false);
    ask.send();
    if (ask.status !== 200) return;
    const { prefs } = JSON.parse(ask.responseText);
    if (!prefs) return;
    for (const [key, value] of Object.entries(prefs)) if (typeof value === 'string') localStorage.setItem(key, value);
    fetch('/api/window-prefs', { method: 'DELETE', keepalive: true }).catch(() => {});
  } catch { /* no storage, or an older Prompt Maker: the page starts with its defaults */ }
})();
