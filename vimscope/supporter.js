(function () {
  // The Ko-fi donate buttons, and the supporter keys that hide them.
  //
  //   Settings pages (options, keybindings, recently deleted): a big
  //   "Support vimscope on Ko-fi" button at the very bottom.
  //   Tabs mode and bookmarks mode: a small one in the bottom right corner
  //   (picker.js's setUpDonate()), clickable, plus the "donate" key —
  //   unbound by default — that opens the page in a new tab.
  //
  // A supporter key (made with tools/supporter-key.mjs, pasted on the
  // options page) hides them:
  //   "picker" ($10)  tabs mode and bookmarks mode
  //   "all"    ($50)  those and the settings pages
  // A key is "VS1.<payload>.<signature>": base64url JSON
  // { v, tier, to, d } signed with ECDSA P-256; PUBLIC_KEY below checks it,
  // offline. The options page checks it before saving, and background.js
  // checks the saved one again at startup and whenever it changes, so the
  // pages only read the stored tier (content scripts on http pages have no
  // crypto.subtle to check it themselves).
  //
  // Hiding them any other way needs the $1000 fork license — see LICENSE.
  //
  // Loaded as a content script, on the extension pages that host the
  // picker or are settings pages (with data-settings: mounts the big
  // button there), and by background.js.
  if (globalThis.VimscopeSupport) return;

  const KOFI_URL = "https://ko-fi.com/kotu";
  // { key, tier, to } — only ever written after verifyKey() passed.
  const STORAGE_KEY = "vimscopeSupporter";
  const PUBLIC_KEY = { kty: "EC", crv: "P-256", x: "xV0zeoD5nLa4JOJ8eeP53t4NqFPXd5AZhJB7Q9oKFFg", y: "13z-U1Zn3PGsXjgqXYlgrO4zUvma_VXpBXi1oo6ZCIc" };
  const TIERS = {
    picker: "the button in tabs mode and bookmarks mode",
    all: "every donate button (tabs mode, bookmarks mode and the settings pages)"
  };

  function fromB64u(text) {
    const b64 = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
    const bin = atob(b64);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  }

  // → { v, tier, to, d } if the key is genuine, else null.
  async function verifyKey(text) {
    try {
      const m = /^VS1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(text || "").trim());
      const subtle = globalThis.crypto && globalThis.crypto.subtle;
      if (!m || !subtle) return null;
      const key = await subtle.importKey("jwk", PUBLIC_KEY, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromB64u(m[2]), new TextEncoder().encode(m[1]));
      if (!ok) return null;
      const payload = JSON.parse(new TextDecoder().decode(fromB64u(m[1])));
      return payload && payload.v === 1 && TIERS[payload.tier] ? payload : null;
    } catch {
      return null;
    }
  }

  // Does the saved supporter tier hide the button here? where: "picker" |
  // "settings".
  function hides(saved, where) {
    const tier = saved && saved.tier;
    if (tier === "all") return true;
    return tier === "picker" && where === "picker";
  }

  async function loadSaved() {
    try {
      const r = await chrome.storage.local.get(STORAGE_KEY);
      return r[STORAGE_KEY] || null;
    } catch {
      return null;
    }
  }

  // Calls fn(saved) now and whenever it changes. → stop()
  function watch(fn) {
    loadSaved().then(fn);
    const onChanged = (changes, area) => {
      if (area === "local" && changes[STORAGE_KEY]) fn(changes[STORAGE_KEY].newValue || null);
    };
    try {
      chrome.storage.onChanged.addListener(onChanged);
    } catch {}
    return () => {
      try {
        chrome.storage.onChanged.removeListener(onChanged);
      } catch {}
    };
  }

  // The Ko-fi page, in a new tab next to this one.
  function openDonatePage() {
    try {
      if (chrome.tabs && chrome.tabs.create) return chrome.tabs.create({ url: KOFI_URL, active: true });
      return chrome.runtime.sendMessage({ type: "vimscope:open_donate" });
    } catch {
      window.open(KOFI_URL, "_blank", "noopener");
    }
  }

  // Ko-fi's cup with a heart, drawn here: no remote image (content scripts
  // run under each page's own CSP) and no innerHTML (Trusted Types pages,
  // e.g. YouTube, refuse it).
  function cupSvg(size) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    for (const [k, v] of [["width", size], ["height", size], ["viewBox", "0 0 24 24"], ["aria-hidden", "true"]]) svg.setAttribute(k, String(v));
    svg.style.cssText = "flex:none;display:block";
    for (const attrs of [
      { fill: "#ffffff", d: "M3 6h14v7a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5z" },
      { fill: "none", stroke: "#ffffff", "stroke-width": "2", d: "M17 8h1.5a2.5 2.5 0 0 1 0 5H17" },
      { fill: "#ff5e5b", d: "M10 15.2l-2.6-2.4a1.6 1.6 0 0 1 2.3-2.2l.3.3.3-.3a1.6 1.6 0 0 1 2.3 2.2z" }
    ]) {
      const path = document.createElementNS(NS, "path");
      for (const [k, v] of Object.entries(attrs)) path.setAttribute(k, v);
      svg.append(path);
    }
    return svg;
  }

  // The profile picture, bundled (manifest web_accessible_resources, so
  // content scripts can show it): Ko-fi has no public link to it, so it's
  // a copy — replace images/kofi-pfp.png when it changes. The buttons and
  // the settings pages' card all use this one file.
  function imageUrl(file) {
    try {
      return chrome.runtime.getURL(file);
    } catch {
      return file;
    }
  }

  function pfpImg(size) {
    const img = document.createElement("img");
    img.src = imageUrl("images/kofi-pfp.png");
    img.alt = "";
    img.width = img.height = size;
    // object-fit + the radius: any image dropped in as kofi-pfp.png (square
    // or not, cut round or not) shows as a circle.
    img.setAttribute("style", `flex:none;display:block;width:${size}px;height:${size}px;border-radius:50%;object-fit:cover`);
    return img;
  }

  // A donate button element: profile picture, cup, text. big: the
  // settings pages' one.
  function makeButton({ big = false } = {}) {
    const a = document.createElement("a");
    a.href = KOFI_URL;
    a.target = "_blank";
    a.rel = "noopener";
    a.className = "vimscope-kofi";
    a.title = "Support vimscope on Ko-fi (ko-fi.com/kotu)";
    a.setAttribute("style", [
      "display:inline-flex", "align-items:center", "gap:" + (big ? "12px" : "6px"),
      "background:#72a4f2", "color:#ffffff", "text-decoration:none", "font-weight:bold",
      "font-family:ui-monospace,'SF Mono',Menlo,Consolas,monospace",
      "border-radius:" + (big ? "8px" : "4px"),
      "padding:" + (big ? "14px 26px 14px 14px" : "3px 11px 3px 3px"),
      "font-size:" + (big ? "20px" : "11px"),
      "box-shadow:0 2px 8px rgba(0,0,0,0.3)", "cursor:pointer", "line-height:1.2", "white-space:nowrap", "flex:none"
    ].join(";"));
    a.append(pfpImg(big ? 48 : 30), cupSvg(big ? 30 : 15));
    const text = document.createElement("span");
    if (big) {
      text.textContent = "Support Kotu on Ko-fi";
    } else {
      // Two short lines, "Kotu's" over "Ko-fi".
      text.style.cssText = "display:flex;flex-direction:column;line-height:1.15";
      for (const line of ["Kotu's", "Ko-fi"]) {
        const row = document.createElement("span");
        row.textContent = line;
        text.append(row);
      }
    }
    a.append(text);
    a.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openDonatePage();
    });
    return a;
  }

  // The settings pages: the Ko-fi card and the big button at the very bottom, and on the
  // options page the supporter key box (#supporter-key-box).
  function mountSettings() {
    const block = document.createElement("div");
    block.id = "vimscope-donate";
    block.setAttribute("style", "text-align:center;margin:56px 0 24px;padding-top:32px;border-top:1px solid #313244");
    const note = document.createElement("p");
    note.setAttribute("style", "opacity:0.75;margin:14px auto 0;max-width:520px;line-height:1.5");
    note.textContent =
      "Vimscope is free. If you use it, a donation keeps it going. " +
      "$10 hides the donate button in tabs mode and bookmarks mode; $50 hides it everywhere (see Supporter key on the settings page).";
    const card = makeCard();
    card.addEventListener("click", (event) => {
      event.preventDefault();
      openDonatePage();
    });
    block.append(card, makeButton({ big: true }), note);
    document.body.append(block);
    watch((saved) => {
      block.hidden = hides(saved, "settings");
    });
    mountKeyBox();
  }

  // Ko-fi's shareable card (Support Kotu, the picture, ko-fi.com/Kotu),
  // drawn here rather than a saved image of it, so it shows the current
  // kofi-pfp.png. A link too.
  function makeCard() {
    const card = document.createElement("a");
    card.href = KOFI_URL;
    card.target = "_blank";
    card.rel = "noopener";
    card.title = "Support Kotu on Ko-fi (ko-fi.com/kotu)";
    card.setAttribute("style", [
      "position:relative", "display:block", "box-sizing:border-box", "max-width:480px", "aspect-ratio:2/1",
      "margin:0 auto 22px", "border-radius:10px", "overflow:hidden", "text-align:left", "text-decoration:none",
      "background:radial-gradient(circle at 0% 100%, rgba(150,150,160,0.75), rgba(150,150,160,0) 38%)," +
        "radial-gradient(circle at 79% 40%, rgba(120,140,190,0.55), rgba(120,140,190,0) 30%),#3d64c4",
      "box-shadow:0 6px 24px rgba(0,0,0,0.45)", "color:#f4efe9",
      "font-family:Inter,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif"
    ].join(";"));
    const title = document.createElement("div");
    title.textContent = "Support Kotu";
    title.setAttribute("style", "position:absolute;left:9%;top:15%;font-size:clamp(22px,8.5vw,40px);font-weight:700;letter-spacing:0.2px");
    const pic = pfpImg(110);
    pic.style.position = "absolute";
    pic.style.right = "9.5%";
    pic.style.top = "17%";
    // 23% of the 2:1 card's width = 46% of its height: a circle.
    pic.style.width = "23%";
    pic.style.height = "auto";
    pic.style.aspectRatio = "1";
    pic.style.boxShadow = "0 0 40px rgba(170,190,240,0.45)";
    const link = document.createElement("div");
    link.setAttribute("style", "position:absolute;left:9%;bottom:18%;display:flex;align-items:center;gap:14px;font-size:clamp(14px,5vw,24px)");
    const cup = cupSvg(38);
    // The card's cup: outlined, like Ko-fi's own logo.
    for (const path of cup.querySelectorAll("path")) {
      if (path.getAttribute("fill") === "#ffffff") path.setAttribute("stroke", "#1e1e2e");
    }
    cup.querySelector("path[fill='#ff5e5b']").setAttribute("fill", "#ff5f3b");
    const linkText = document.createElement("span");
    linkText.textContent = "ko-fi.com/Kotu";
    link.append(cup, linkText);
    card.append(title, pic, link);
    return card;
  }

  function mountKeyBox() {
    const box = document.getElementById("supporter-key-box");
    if (!box) return;
    const input = box.querySelector("#supporter-key");
    const status = box.querySelector("#supporter-key-status");
    const remove = box.querySelector("#supporter-key-remove");
    const show = (saved) => {
      remove.hidden = !saved;
      status.textContent = saved ? `Thanks, ${saved.to}! This key hides ${TIERS[saved.tier]}.` : "No key — the donate buttons show.";
    };
    watch(show);
    box.querySelector("#supporter-key-save").addEventListener("click", async () => {
      const key = input.value.trim();
      const p = await verifyKey(key);
      if (!p) {
        status.textContent = "That isn't a valid supporter key (check it was pasted whole).";
        return;
      }
      await chrome.storage.local.set({ [STORAGE_KEY]: { key, tier: p.tier, to: p.to } });
      input.value = "";
    });
    remove.addEventListener("click", () => chrome.storage.local.remove(STORAGE_KEY));
  }

  globalThis.VimscopeSupport = { KOFI_URL, STORAGE_KEY, TIERS, verifyKey, hides, loadSaved, watch, openDonatePage, makeButton };

  if (typeof document !== "undefined" && document.currentScript && "settings" in document.currentScript.dataset) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountSettings);
    else mountSettings();
  }
})();
