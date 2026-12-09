// The "cached" bulk-open strategy's lazy placeholder (§8 of DESIGN.md).
// This page is purely cosmetic — it never fetches or navigates to the real
// target URL itself, which is exactly what gives this strategy its "zero
// load cost for anything you don't click" property. The redirect-on-click
// happens entirely in background.js, via a chrome.tabs.onActivated listener
// that checks whether the newly-activated tab's URL starts with this page's
// own URL and, if so, navigates it to the "target" param for real. Doing
// the redirect there instead of here (e.g. via a visibilitychange listener)
// avoids any risk of this page's own script racing/duplicating that logic.
(function () {
  const params = new URLSearchParams(location.search);
  const title = params.get("title");
  if (title) document.title = title;

  const target = params.get("target");
  if (target) {
    // The Vimscope Tutor's course pages on this computer: their own icon,
    // from its icons/ folder (the browser has none saved for a page that
    // never loaded). Same rule as picker.js's tutorIconFor().
    let tutor = "";
    try {
      const u = new URL(target);
      if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) {
        const dir = u.origin + u.pathname.replace(/[^/]*$/, "") + "icons/";
        const p = u.searchParams.get("p") || "";
        const name = /^junk\d$/.test(p) ? "junk" : /^lock[AB]$/.test(p) ? "lock" : p;
        if (u.pathname.endsWith("/vimscope-watch.html")) tutor = dir + "watch.svg";
        else if (u.pathname.endsWith("/t.html") && /^(start|one|two|three|four|filler|nine|ten|t1[1-8]|needle|w[1-6]|door|key|rust|hall|junk|lock)$/.test(name)) tutor = dir + name + ".svg";
      }
    } catch {}
    document.getElementById("favicon").href = tutor || chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + encodeURIComponent(target) + "&size=32";
  }
})();
