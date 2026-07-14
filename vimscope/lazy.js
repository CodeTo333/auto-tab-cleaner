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
    document.getElementById("favicon").href =
      chrome.runtime.getURL("/_favicon/") + "?pageUrl=" + encodeURIComponent(target) + "&size=32";
  }
})();
