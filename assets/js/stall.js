// A loading message still on screen after 12 s gets a reload hint (usually a stale cache:
// the browser mixed old and new modules). A classic script, loaded with defer, so it runs
// even when the page's module fails.
setTimeout(function () {
  document.querySelectorAll('[data-loading]').forEach(function (el) {
    if (!el.getClientRects().length || el.querySelector('.stall')) return;
    var s = document.createElement('span');
    s.className = 'muted stall';
    s.textContent = ' Still loading? Reload the page (in Safari: Option-Cmd-R).';
    el.appendChild(s);
  });
}, 12000);
