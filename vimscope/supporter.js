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
  // options page) hides them. Each tier includes everything below it:
  //   "picker"  ($10)   the Ko-fi button in tabs mode and bookmarks mode
  //   "socials" ($50)   that, and the social icons around it
  //   "all"     ($100)  all of that, and the settings pages' Ko-fi card
  //                     and buttons
  // ("all" was the $50 tier until 2026-11-27, when it hid the icons and
  // the settings pages; keys made then keep doing that.)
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
    picker: "the Ko-fi button in tabs mode and bookmarks mode",
    socials: "the Ko-fi button and the social icons in tabs mode and bookmarks mode",
    all: "the Ko-fi button and social icons in tabs mode and bookmarks mode, and the Ko-fi card and buttons on the settings pages"
  };

  // Kotu's socials, in the options page's order: the links openSocial()
  // will open. The ones with an icon get one in the picker's corner
  // (makeSocialIcon(): CodeTo's YouTube, Discord, X — per Kotu); Linktree
  // is the grey text above the button there. Icons are Simple Icons'
  // (CC0) one-path logos on a 24×24 box; color is the brand's, on hover.
  const ICON_PATHS = {
    youtube: "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z",
    discord: "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z",
    // Gmail's "M" envelope.
    gmail: "M1 6.5V18a1 1 0 0 0 1 1h3.5V10.2L12 15l6.5-4.8V19H22a1 1 0 0 0 1-1V6.5a1.5 1.5 0 0 0-2.4-1.2L12 11.6 3.4 5.3A1.5 1.5 0 0 0 1 6.5z",
    x: "M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z",
  };
  // The prefilled referral / job email, used by the picker's Gmail icon and
  // the options page's email link and Gmail / Proton Mail buttons (each
  // opens a new message with this subject and body). Kotu's wording.
  const EMAIL_TO = "CodeTo333@gmail.com";
  const EMAIL_SUBJECT = "Referral/Job opportunity for Kotu";
  const EMAIL_BODY = [
    "For Referrals:",
    "Hey Kotu, I have given / can give you a referral to X company, let me know if you're interested(the answer is yes if it pays 6 figures or more btw).",
    "",
    "For job opportunities:",
    "Hey Kotu, I have a job opportunity with X company and [give hiring process and other necessary details here]. Let me know if you're interested(I am if it pays a lot($111k+ USD)).",
    "",
    "",
    "Note to person typing email I'm mainly interested in jobs that are in New York City or are remote so I can also live in NYC (short for New York City btw(by the way)), so if your company has multiple locations prioritize NYC(New York City) please, thank you.",
    "",
    "Best, Your Name"
  ].join("\n");
  // Gmail's compose page.
  function gmailComposeUrl() {
    const q = new URLSearchParams({ view: "cm", fs: "1", to: EMAIL_TO, su: EMAIL_SUBJECT, body: EMAIL_BODY });
    // URLSearchParams writes spaces as "+", which Gmail keeps literally in
    // the body; %20 it reads as spaces.
    return "https://mail.google.com/mail/?" + q.toString().replace(/\+/g, "%20");
  }
  // A mailto: link (whatever mail app the computer uses). Line breaks as
  // CRLF, as mailto: asks.
  function mailtoUrl() {
    const enc = (t) => encodeURIComponent(t.replace(/\n/g, "\r\n"));
    return `mailto:${EMAIL_TO}?subject=${enc(EMAIL_SUBJECT)}&body=${enc(EMAIL_BODY)}`;
  }
  // Proton Mail's web app, given the mailto: link the way it takes one as
  // the browser's mail handler (proton.me/support/set-default-email-handler).
  function protonComposeUrl() {
    return "https://mail.proton.me/inbox/#mailto=" + encodeURIComponent(mailtoUrl());
  }
  // The rest take to / subject / body in the query (spaces as %20: Outlook
  // was reported turning "+" into literal pluses). None of these is
  // documented by its provider; they're the forms reported to work.
  const q20 = (params) => new URLSearchParams(params).toString().replace(/\+/g, "%20");
  const mailParams = () => ({ to: EMAIL_TO, subject: EMAIL_SUBJECT, body: EMAIL_BODY });
  // Personal Microsoft accounts (Outlook.com, Hotmail, Live).
  const outlookComposeUrl = () => "https://outlook.live.com/mail/0/deeplink/compose?" + q20(mailParams());
  // Work or school (Microsoft 365): straight to outlook.cloud.microsoft,
  // where Microsoft 365's Outlook now lives. outlook.office.com redirects
  // there and the redirect dropped the message (reported live: it opened
  // the app with nothing filled in).
  const outlookWorkComposeUrl = () => "https://outlook.cloud.microsoft/mail/deeplink/compose?" + q20(mailParams());
  const yahooComposeUrl = () => "https://compose.mail.yahoo.com/?" + q20(mailParams());
  // AOL (Yahoo's system underneath): its mail-handler link, given the
  // mailto: (the newest reported form).
  const aolComposeUrl = () => "https://mail.aol.com/mrd/mail/any/compose?src=mailto&url=" + encodeURIComponent(mailtoUrl());
  // iCloud Mail has no link that fills in a message. On a Mac the mailto:
  // opens Apple Mail (the usual mail app there), filled in; elsewhere,
  // iCloud Mail's site, empty.
  const isMac = () => {
    try {
      const p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
      return /mac/i.test(p);
    } catch {
      return false;
    }
  };
  const appleMailUrl = () => (isMac() ? mailtoUrl() : "https://www.icloud.com/mail/");
  const EMAIL_LINKS = {
    mailto: mailtoUrl,
    gmail: gmailComposeUrl,
    proton: protonComposeUrl,
    outlook: outlookComposeUrl,
    outlookWork: outlookWorkComposeUrl,
    yahoo: yahooComposeUrl,
    aol: aolComposeUrl,
    apple: appleMailUrl
  };
  const SOCIALS = [
    // Opens a new Gmail message to Kotu (the address shows on hover), with
    // the subject and a two-option body filled in (EMAIL_SUBJECT/BODY).
    { id: "email", name: "Gmail", handle: "CodeTo333@gmail.com", url: gmailComposeUrl(), icon: "gmail", color: "#ea4335" },
    { id: "linktree", name: "Linktree", handle: "linktr.ee/KotuQQ", url: "https://linktr.ee/KotuQQ", color: "#43e660" },
    { id: "youtube-codeto", name: "YouTube · CodeTo", handle: "@CodeTo333", url: "https://www.youtube.com/@CodeTo333", icon: "youtube", color: "#ff0033" },
    { id: "discord", name: "Discord", handle: "Kotu's server", url: "https://discord.gg/YqFcgXRVB3", icon: "discord", color: "#5865f2" },
    { id: "instagram", name: "Instagram", handle: "@kotuqq", url: "https://www.instagram.com/kotuqq", color: "#e4405f" },
    { id: "tiktok", name: "TikTok", handle: "@kotuqq", url: "https://www.tiktok.com/@kotuqq", color: "#ff0050" },
    { id: "x", name: "X / Twitter", handle: "@KotuQQ", url: "https://x.com/KotuQQ", icon: "x", color: "#e7e9ea" },
    { id: "twitch", name: "Twitch", handle: "kotuqq", url: "https://www.twitch.tv/kotuqq", color: "#9146ff" },
    { id: "youtube", name: "YouTube · main", handle: "@KotuQQ", url: "https://www.youtube.com/@KotuQQ", icon: "youtube", color: "#ff0033" }
  ];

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

  // What a key holder chose (options page, Supporter key section):
  // { alwaysHide } — false shows the button again even with a key. Unset
  // means true, so pasting a key hides the button straight away.
  const PREFS_KEY = "vimscopeSupporterPrefs";

  // Any genuine key ($10, $50 or $100) unlocks the hide key and the
  // "Always hide" setting.
  function unlocked(saved) {
    return !!(saved && TIERS[saved.tier]);
  }

  // In tabs mode and bookmarks mode, what's hidden. hidden: the picker's
  // hide key, this picker only — true / false beats the setting, null
  // follows it.
  //   kofi     the Ko-fi button, the Linktree text above it and the
  //            "Want to hide/remove this?" under it (any key)
  //   socials  the social icons around it ($50 and $100)
  function pickerHides(saved, prefs, hidden = null) {
    if (!unlocked(saved)) return { kofi: false, socials: false, unlocked: false };
    const hide = hidden === null ? !(prefs && prefs.alwaysHide === false) : hidden;
    return { kofi: hide, socials: hide && (saved.tier === "socials" || saved.tier === "all"), unlocked: true };
  }

  async function loadPrefs() {
    try {
      const r = await chrome.storage.local.get(PREFS_KEY);
      return r[PREFS_KEY] || {};
    } catch {
      return {};
    }
  }

  function setAlwaysHide(alwaysHide) {
    return chrome.storage.local.get(PREFS_KEY).then((r) => chrome.storage.local.set({ [PREFS_KEY]: { ...(r[PREFS_KEY] || {}), alwaysHide } }));
  }

  // Like watch(), with the prefs too: fn(saved, prefs).
  function watchAll(fn) {
    let saved = null;
    let prefs = {};
    let stopped = false;
    Promise.all([loadSaved(), loadPrefs()]).then(([s, p]) => {
      saved = s;
      prefs = p;
      if (!stopped) fn(saved, prefs);
    });
    const onChanged = (changes, area) => {
      if (area !== "local" || (!changes[STORAGE_KEY] && !changes[PREFS_KEY])) return;
      if (changes[STORAGE_KEY]) saved = changes[STORAGE_KEY].newValue || null;
      if (changes[PREFS_KEY]) prefs = changes[PREFS_KEY].newValue || {};
      fn(saved, prefs);
    };
    try {
      chrome.storage.onChanged.addListener(onChanged);
    } catch {}
    return () => {
      stopped = true;
      try {
        chrome.storage.onChanged.removeListener(onChanged);
      } catch {}
    };
  }

  // A social link in a new tab next to this one (only the SOCIALS' URLs).
  function openSocial(url) {
    if (!SOCIALS.some((s) => s.url === url)) return;
    try {
      if (chrome.tabs && chrome.tabs.create) return chrome.tabs.create({ url, active: true });
      return chrome.runtime.sendMessage({ type: "vimscope:open_social", url });
    } catch {
      window.open(url, "_blank", "noopener");
    }
  }

  function socialSvg(icon, size) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    for (const [k, v] of [["width", size], ["height", size], ["viewBox", "0 0 24 24"], ["aria-hidden", "true"]]) svg.setAttribute(k, String(v));
    svg.style.cssText = "display:block;flex:none";
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", ICON_PATHS[icon]);
    path.setAttribute("fill", "currentColor");
    svg.append(path);
    return svg;
  }

  // One small icon (SOCIALS id), grey (color) until hovered, then the
  // brand's color; a link to that account, opened in a new tab.
  function makeSocialIcon(id, { size = 13, color = "#7f849c" } = {}) {
    const s = SOCIALS.find((x) => x.id === id);
    const a = document.createElement("a");
    a.href = s.url;
    a.target = "_blank";
    a.rel = "noopener";
    a.className = "vimscope-social";
    a.dataset.social = s.id;
    a.title = s.id === "email" ? `Email Kotu: ${s.handle}` : `Kotu on ${s.name}: ${s.handle}`;
    a.setAttribute("aria-label", a.title);
    a.style.cssText = `display:block;flex:none;width:${size}px;height:${size}px;color:${color};cursor:pointer;line-height:0`;
    a.append(socialSvg(s.icon, size));
    a.addEventListener("mouseenter", () => (a.style.color = s.color));
    a.addEventListener("mouseleave", () => (a.style.color = color));
    a.addEventListener("mousedown", (event) => event.preventDefault());
    a.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openSocial(s.url);
    });
    return a;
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

  // The options page's Supporter key section (how a $10 / $50 / $100 donation
  // and a key hide the buttons), in a new tab: picker.js's "Want to
  // hide/remove this?" under the corner button.
  const SUPPORTER_SETTINGS = "options.html#supporter-key-box";
  function openSupporterSettings() {
    try {
      if (chrome.tabs && chrome.tabs.create) return chrome.tabs.create({ url: chrome.runtime.getURL(SUPPORTER_SETTINGS), active: true });
      return chrome.runtime.sendMessage({ type: "vimscope:open_supporter_settings" });
    } catch {}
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
    // The options page's referral email link and buttons
    // ([data-email-link]): the prefilled message, for each.
    for (const a of document.querySelectorAll("[data-email-link]")) {
      const make = EMAIL_LINKS[a.dataset.emailLink];
      if (make) a.href = make();
      // Off a Mac it's iCloud Mail's site, with nothing filled in.
      if (a.dataset.emailLink === "apple" && !isMac()) a.title = "Open iCloud Mail (it can't be filled in from a link; copy the address)";
    }
    // "copy template for emailing(paste into body)": the message, copied.
    for (const b of document.querySelectorAll("[data-email-copy]")) {
      const label = b.textContent;
      let timer = 0;
      b.addEventListener("click", async () => {
        let ok = true;
        try {
          await navigator.clipboard.writeText(EMAIL_BODY);
        } catch {
          ok = false;
        }
        b.textContent = ok ? "Copied! Paste it into the email's body" : "Couldn't copy, try again";
        b.classList.toggle("copied", ok);
        clearTimeout(timer);
        timer = setTimeout(() => {
          b.textContent = label;
          b.classList.remove("copied");
        }, 2500);
      });
    }
    const block = document.createElement("div");
    block.id = "vimscope-donate";
    block.setAttribute("style", "text-align:center;margin:56px 0 24px;padding-top:32px;border-top:1px solid #313244");
    const note = document.createElement("p");
    note.setAttribute("style", "opacity:0.75;margin:14px auto 0;max-width:520px;line-height:1.5");
    note.textContent =
      "Vimscope is free. If you use it, a donation keeps it going. " +
      "$10 hides the Ko-fi button in tabs mode and bookmarks mode; $50 hides that and the social icons there; $100 hides all of that and this too (see Supporter key on the settings page).";
    const card = makeCard();
    card.addEventListener("click", (event) => {
      event.preventDefault();
      openDonatePage();
    });
    // The big button: at the bottom of the options page's Supporter key
    // section; on the other settings pages, under the card.
    const button = makeButton({ big: true });
    const slot = document.getElementById("supporter-kofi-button");
    if (slot) {
      note.textContent = "Vimscope is free. If you use it, a donation keeps it going.";
      slot.append(button);
      block.append(card, note);
    } else {
      block.append(card, button, note);
    }
    document.body.append(block);
    watch((saved) => {
      block.hidden = hides(saved, "settings");
      // style.display: the button's inline display beats [hidden].
      button.style.display = hides(saved, "settings") ? "none" : "inline-flex";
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
    // "Always hide": locked (greyed, 🔒) until there's a key.
    const row = box.querySelector("#supporter-always-hide-row");
    const check = box.querySelector("#supporter-always-hide");
    const hint = box.querySelector("#supporter-always-hide-hint");
    if (row && check) {
      watchAll((saved, prefs) => {
        const open = unlocked(saved);
        row.classList.toggle("locked", !open);
        check.disabled = !open;
        check.checked = open && prefs.alwaysHide !== false;
        row.title = open ? "" : "Donate $10 on Ko-fi or add your supporter key to unlock this";
        if (hint) {
          hint.textContent = open
            ? "Off shows the button again. The picker's hide key (if you've bound one) still hides or shows it for as long as the picker's open."
            : "Locked: donate $10 on Ko-fi or add your supporter key above to unlock it.";
        }
      });
      check.addEventListener("change", () => setAlwaysHide(check.checked));
    }
    // Arriving from "Want to hide/remove this?" (#supporter-key-box): the
    // section in the middle of the screen, not jammed against the top.
    const centre = () => {
      if (location.hash === "#" + box.id) box.scrollIntoView({ block: "center" });
    };
    centre();
    // Again once the page has laid out (fonts, images), which moves it.
    window.addEventListener("load", centre, { once: true });
    window.addEventListener("hashchange", centre);
  }

  globalThis.VimscopeSupport = {
    KOFI_URL,
    STORAGE_KEY,
    TIERS,
    SUPPORTER_SETTINGS,
    PREFS_KEY,
    SOCIALS,
    EMAIL_TO,
    EMAIL_SUBJECT,
    EMAIL_BODY,
    EMAIL_LINKS,
    verifyKey,
    hides,
    unlocked,
    pickerHides,
    loadSaved,
    loadPrefs,
    setAlwaysHide,
    watch,
    watchAll,
    openDonatePage,
    openSupporterSettings,
    openSocial,
    makeButton,
    makeSocialIcon
  };

  if (typeof document !== "undefined" && document.currentScript && "settings" in document.currentScript.dataset) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountSettings);
    else mountSettings();
  }
})();
