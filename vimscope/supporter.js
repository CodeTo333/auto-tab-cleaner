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
  //   "picker"  ($5)   the Ko-fi button in tabs mode and bookmarks mode
  //   "socials" ($50)   that, and the social icons around it
  //   "all"     ($100)  all of that, and the settings pages' Ko-fi card
  //                     and buttons
  //   "brand"   ($500)  all of that, and your own branding in their place:
  //                     Options → Your branding (BRAND_KEY below) — your
  //                     button text and link and your social links in
  //                     tabs mode and bookmarks mode, your picture and
  //                     name on the settings pages' card. Vimscope's own
  //                     name stays.
  // ("all" was the $50 tier until 2026-11-27, when it hid the icons and
  // the settings pages; keys made then keep doing that.)
  // A key is "VS1.<payload>.<signature>": base64url JSON signed with ECDSA
  // P-256. The payload is either the Ko-fi Worker's (~/vimscope-keys, which
  // emails a key to each Ko-fi supporter): { h: a keyed hash of the email
  // (no email in it; keys from before 2026-12-11 have e: the email
  // itself), t: Ko-fi transaction, l: 1–4 (LEVELS below), i: ms }, or
  // tools/supporter-key.mjs's
  // { v: 1, tier, to, d }; PUBLIC_KEYS below check
  // it, offline. Run :supporter <key> on a page, or paste it on the
  // options page. The options page checks it before saving, and background.js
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
  // The supporter key pair (made 2026-12-08; its private half is Kotu's,
  // never in this repo). A list, so a pair can be added later without
  // breaking keys already given out.
  const PUBLIC_KEYS = [
    { kty: "EC", crv: "P-256", x: "-z5wVv0BDO1FppMhOgmu0juDB3d8BSdEbq2IelvJFG4", y: "W_lFr9nQ8e7FJ3l684YhuIyqaKvrGHVtXwnbvf4e3PQ" }
  ];
  const TIERS = {
    picker: "the Ko-fi button in tabs mode and bookmarks mode",
    socials: "the Ko-fi button and the social icons in tabs mode and bookmarks mode",
    all: "the Ko-fi button and social icons in tabs mode and bookmarks mode, and the Ko-fi card and buttons on the settings pages",
    brand: "the Ko-fi button and social icons in tabs mode and bookmarks mode, and the Ko-fi card and buttons on the settings pages, and lets you put your own branding in their place (Your branding, below)"
  };
  // The Worker's tier numbers ("l"): $5, $50, $100, $500.
  const LEVELS = { 1: "picker", 2: "socials", 3: "all", 4: "brand" };
  // Hides everything "all" does.
  const hidesAll = (tier) => tier === "all" || tier === "brand";
  // Lowest to highest, and what each costs (for the 🔒 notes).
  const TIER_ORDER = ["picker", "socials", "all", "brand"];
  const PRICES = { picker: "$5", socials: "$50", all: "$100", brand: "$500" };
  // Does the saved key reach tier (a TIER_ORDER name; true = any key)?
  function tierAtLeast(saved, tier) {
    if (!saved || !TIERS[saved.tier]) return false;
    if (tier === true || !tier) return true;
    return TIER_ORDER.indexOf(saved.tier) >= TIER_ORDER.indexOf(tier);
  }

  // A $500 key holder's own branding, used in place of Kotu's:
  // { text, url, name, image, socials: [{ label, url }], tree: { text,
  // url }, fx } — the button's text and link, the card's name and picture
  // (a data: URL, made square and small on the options page), up to
  // MAX_BRAND_SOCIALS links, a Linktree-style link (the small text line
  // over the button, as Kotu's linktr.ee/KotuQQ), and the picture's
  // effects (FX_DEFAULTS). Only used while the saved key's tier is
  // "brand" (brandOf()).
  const BRAND_KEY = "vimscopeBranding";
  const MAX_BRAND_SOCIALS = 4;
  const webUrl = (u) => {
    try {
      const url = new URL(String(u || "").trim());
      return /^https?:$/.test(url.protocol) ? url.href : "";
    } catch {
      return "";
    }
  };
  const linkUrl = (u) => {
    const t = String(u || "").trim();
    if (/^mailto:[^\s]+@[^\s]+$/i.test(t)) return t;
    if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(t)) return "mailto:" + t;
    return webUrl(t);
  };
  const clip = (t, n) => String(t || "").replace(/\s+/g, " ").trim().slice(0, n);
  // The picture's effects, in %: vibrance (saturation), brightness and
  // contrast, on top of each place's own look (100 = as it is); wash, the
  // dimming layer over it in tabs mode and bookmarks mode; glow, the light
  // round it on the settings pages' card.
  const FX_DEFAULTS = { vibrance: 100, brightness: 100, contrast: 100, wash: 23, glow: 45 };
  const FX_RANGES = { vibrance: [0, 200], brightness: [20, 200], contrast: [20, 200], wash: [0, 90], glow: [0, 100] };
  function cleanFx(fx) {
    const out = {};
    for (const [k, def] of Object.entries(FX_DEFAULTS)) {
      const n = Number(fx && fx[k]);
      const [lo, hi] = FX_RANGES[k];
      out[k] = Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : def;
    }
    return out;
  }
  // The CSS filter for a picture with these effects; base: the place's own
  // saturation (the picker's is 0.8).
  function fxFilter(fx, base = 1) {
    const f = cleanFx(fx);
    return `saturate(${((base * f.vibrance) / 100).toFixed(3)}) brightness(${f.brightness / 100}) contrast(${f.contrast / 100})`;
  }
  function cleanBranding(b) {
    b = b && typeof b === "object" ? b : {};
    const image = typeof b.image === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(b.image) && b.image.length < 400000 ? b.image : "";
    const socials = (Array.isArray(b.socials) ? b.socials : [])
      .map((x) => ({ label: clip(x && x.label, 40), url: linkUrl(x && x.url) }))
      .filter((x) => x.url)
      .slice(0, MAX_BRAND_SOCIALS);
    const tree = { text: clip(b.tree && b.tree.text, 40), url: webUrl(b.tree && b.tree.url) };
    return { text: clip(b.text, 30), url: webUrl(b.url), name: clip(b.name, 40), image, socials, tree, fx: cleanFx(b.fx) };
  }
  // The branding to show, or null (no $500 key, or nothing filled in).
  function brandOf(saved, branding) {
    if (!saved || saved.tier !== "brand") return null;
    const b = cleanBranding(branding);
    return b.url || b.name || b.image || b.socials.length || b.tree.url ? b : null;
  }
  // Is url one of the branding's own links? (Only those open, from
  // a content script through background.js.)
  function isBrandLink(b, url) {
    return !!b && !!url && (b.url === url || b.tree.url === url || b.socials.some((x) => x.url === url));
  }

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
    // A plain "opens a link" arrow out of a box, for links with no icon here.
    link: "M14 3h7v7h-2V6.41l-8.29 8.3-1.42-1.42L17.59 5H14V3zM5 5h6v2H5v12h12v-6h2v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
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

  // → { v, tier, to, d } if the key is genuine (a Worker key's e / l / i
  // read as to / tier / d; to is "" for a key with a hash, h, in place of
  // the email), else null.
  async function verifyKey(text) {
    try {
      const m = /^VS1\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(text || "").trim());
      const subtle = globalThis.crypto && globalThis.crypto.subtle;
      if (!m || !subtle) return null;
      const sig = fromB64u(m[2]);
      // P-256 signatures in WebCrypto's form: r and s, 32 bytes each.
      if (sig.length !== 64) return null;
      // Signed over the payload as written (base64url text, as
      // tools/supporter-key.mjs does), or over the JSON bytes it decodes to.
      const messages = [new TextEncoder().encode(m[1]), fromB64u(m[1])];
      let ok = false;
      for (const jwk of PUBLIC_KEYS) {
        const key = await subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
        for (const msg of messages) if (!ok) ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, msg);
        if (ok) break;
      }
      if (!ok) return null;
      const payload = JSON.parse(new TextDecoder().decode(fromB64u(m[1])));
      if (payload && payload.v === 1 && TIERS[payload.tier]) return payload;
      if (payload && LEVELS[payload.l] && (typeof payload.e === "string" || typeof payload.h === "string")) {
        const d = Number.isFinite(payload.i) ? new Date(payload.i).toISOString().slice(0, 10) : "";
        return { v: 1, tier: LEVELS[payload.l], to: typeof payload.e === "string" ? payload.e : "", d, txn: payload.t };
      }
      return null;
    } catch {
      return null;
    }
  }

  // Does the saved supporter tier hide the button here? where: "picker" |
  // "settings".
  function hides(saved, where) {
    const tier = saved && saved.tier;
    if (hidesAll(tier)) return true;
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

  // Any genuine key ($5, $50, $100 or $500) unlocks the hide key and the
  // "Always hide" setting.
  function unlocked(saved) {
    return !!(saved && TIERS[saved.tier]);
  }

  // In tabs mode and bookmarks mode, what's hidden. override: the
  // picker's hide keys, this picker only — { kofi, socials }, each true /
  // false beating the setting, null following it (a bare true / false /
  // null: both).
  //   kofi     the Ko-fi button and the "Want to hide/remove this?" under
  //            it (any key)
  //   socials  the social icons around it and the Linktree text above it
  //            ($50 and up: canSocials; below that they always show)
  //   brand: brandOf()'s — your own button and icons show in their place,
  //   hidden only by the hide keys.
  function pickerHides(saved, prefs, override = null, brand = null) {
    if (!unlocked(saved)) return { kofi: false, socials: false, unlocked: false, canSocials: false };
    const o = override && typeof override === "object" ? override : { kofi: override, socials: override };
    const canSocials = !!brand || tierAtLeast(saved, "socials");
    const base = brand ? false : !(prefs && prefs.alwaysHide === false);
    const kofi = o.kofi ?? base;
    const socials = canSocials ? o.socials ?? base : false;
    return { kofi, socials, unlocked: true, canSocials };
  }

  // The settings pages' card, for a $100 key and up: hidden unless its
  // holder brought it back (Options → Supporter key, or the picker's
  // toggleSupporterCard key). A $500 key's own card always shows.
  const cardShown = (prefs) => !!(prefs && prefs.showCard);
  function setShowCard(showCard) {
    return setPref("showCard", showCard);
  }
  function setPref(name, value) {
    return chrome.storage.local.get(PREFS_KEY).then((r) => chrome.storage.local.set({ [PREFS_KEY]: { ...(r[PREFS_KEY] || {}), [name]: value } }));
  }
  // A $500 key's choice for the settings pages' card (Options → Your
  // branding): "own" (default) — your branding's card in place of
  // Kotu's; "kotu" — Kotu's original card, button and note anyway, with
  // its arrows unless cardArrows is false.
  const usesKotuCard = (saved, prefs) => !!saved && saved.tier === "brand" && !!prefs && prefs.brandCard === "kotu";
  const arrowsOn = (saved, prefs) => !(saved && saved.tier === "brand" && prefs && prefs.cardArrows === false);
  // Is the settings pages' card showing? Below $100 always. From $100 the
  // card a key would hide (Kotu's, nothing chosen instead) starts hidden
  // and showCard brings it back; a $500 key's chosen card (its own, or
  // Kotu's original) starts shown and showCard: false hides it. brand:
  // brandOf()'s. The options box and the toggle keys all flip this.
  function cardVisible(saved, prefs, brand) {
    if (!tierAtLeast(saved, "all")) return true;
    const chosen = usesKotuCard(saved, prefs) || !!brand;
    return chosen ? !(prefs && prefs.showCard === false) : !!(prefs && prefs.showCard);
  }
  // cardVisible() from storage, for pages with only the stored values.
  async function loadCardVisible() {
    const [saved, prefs, r] = await Promise.all([loadSaved(), loadPrefs(), chrome.storage.local.get(BRAND_KEY).catch(() => ({}))]);
    return cardVisible(saved, prefs, brandOf(saved, r[BRAND_KEY]));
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

  // Like watch(), with the prefs and the branding too: fn(saved, prefs,
  // brand), brand being brandOf()'s (null unless it's in use).
  function watchAll(fn) {
    let saved = null;
    let prefs = {};
    let branding = null;
    let stopped = false;
    const loadBranding = () =>
      chrome.storage.local.get(BRAND_KEY).then((r) => r[BRAND_KEY] || null).catch(() => null);
    Promise.all([loadSaved(), loadPrefs(), loadBranding()]).then(([s, p, b]) => {
      saved = s;
      prefs = p;
      branding = b;
      if (!stopped) fn(saved, prefs, brandOf(saved, branding));
    });
    const onChanged = (changes, area) => {
      if (area !== "local" || (!changes[STORAGE_KEY] && !changes[PREFS_KEY] && !changes[BRAND_KEY])) return;
      if (changes[STORAGE_KEY]) saved = changes[STORAGE_KEY].newValue || null;
      if (changes[PREFS_KEY]) prefs = changes[PREFS_KEY].newValue || {};
      if (changes[BRAND_KEY]) branding = changes[BRAND_KEY].newValue || null;
      fn(saved, prefs, brandOf(saved, branding));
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

  // One of a $500 key holder's links, in a new tab next to this one —
  // background.js checks it's really one of theirs.
  function openBrandLink(url) {
    try {
      if (chrome.tabs && chrome.tabs.create) return chrome.tabs.create({ url, active: true });
      return chrome.runtime.sendMessage({ type: "vimscope:open_brand_link", url });
    } catch {
      window.open(url, "_blank", "noopener");
    }
  }

  // The icon for a link of yours: the site's own where there's one here,
  // otherwise a plain "link" arrow.
  function iconForUrl(url) {
    if (/^mailto:/i.test(url)) return { icon: "gmail", color: "#ea4335" };
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {}
    if (/(^|\.)(youtube\.com|youtu\.be)$/.test(host)) return { icon: "youtube", color: "#ff0033" };
    if (/(^|\.)(discord\.gg|discord\.com)$/.test(host)) return { icon: "discord", color: "#5865f2" };
    if (/(^|\.)(x\.com|twitter\.com)$/.test(host)) return { icon: "x", color: "#e7e9ea" };
    return { icon: "link", color: "#cdd6f4" };
  }

  // A small icon for one of your links, like makeSocialIcon()'s.
  function makeBrandIcon(link, { size = 13, color = "#7f849c" } = {}) {
    const { icon, color: hover } = iconForUrl(link.url);
    const a = document.createElement("a");
    a.href = link.url;
    a.target = "_blank";
    a.rel = "noopener";
    a.className = "vimscope-social";
    a.dataset.social = "brand";
    a.title = link.label ? `${link.label}: ${link.url.replace(/^mailto:/, "")}` : link.url.replace(/^mailto:/, "");
    a.setAttribute("aria-label", a.title);
    a.style.cssText = `display:block;flex:none;width:${size}px;height:${size}px;color:${color};cursor:pointer;line-height:0`;
    a.append(socialSvg(icon, size));
    a.addEventListener("mouseenter", () => (a.style.color = hover));
    a.addEventListener("mouseleave", () => (a.style.color = color));
    a.addEventListener("mousedown", (event) => event.preventDefault());
    a.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openBrandLink(link.url);
    });
    return a;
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

  // The options page's Supporter key section (how a $5 / $50 / $100 donation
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

  // Your picture (a data: URL), drawn on a canvas rather than as an <img>:
  // pages' Content-Security-Policy can refuse data: images, but not
  // drawing on a canvas. Round, like pfpImg().
  function brandPic(image, size) {
    const canvas = document.createElement("canvas");
    const scale = Math.min(3, Math.max(1, globalThis.devicePixelRatio || 1));
    canvas.width = canvas.height = Math.round(size * scale);
    canvas.setAttribute("style", `flex:none;display:block;width:${size}px;height:${size}px;border-radius:50%;background:#45475a`);
    try {
      const m = /^data:([^;]+);base64,(.*)$/.exec(image);
      const bin = atob(m[2]);
      const blob = new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))], { type: m[1] });
      createImageBitmap(blob).then((bmp) => {
        const ctx = canvas.getContext("2d");
        // Cover: the middle square of the picture.
        const side = Math.min(bmp.width, bmp.height);
        ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
      }, () => {});
    } catch {}
    return canvas;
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
  // brand: brandOf()'s — your text, link and picture instead (no Ko-fi
  // cup).
  function makeButton({ big = false, brand = null } = {}) {
    const a = document.createElement("a");
    a.href = brand ? brand.url || "#" : KOFI_URL;
    a.target = "_blank";
    a.rel = "noopener";
    a.className = "vimscope-kofi";
    a.title = brand ? brand.url : "Support vimscope on Ko-fi (ko-fi.com/kotu)";
    a.setAttribute("style", [
      "display:inline-flex", "align-items:center", "gap:" + (big ? "12px" : "6px"),
      "background:#72a4f2", "color:#ffffff", "text-decoration:none", "font-weight:bold",
      "font-family:ui-monospace,'SF Mono',Menlo,Consolas,monospace",
      "border-radius:" + (big ? "8px" : "4px"),
      "padding:" + (big ? "14px 26px 14px 14px" : "3px 11px 3px 3px"),
      "font-size:" + (big ? "20px" : "11px"),
      "box-shadow:0 2px 8px rgba(0,0,0,0.3)", "cursor:pointer", "line-height:1.2", "white-space:nowrap", "flex:none"
    ].join(";"));
    const text = document.createElement("span");
    if (brand) {
      if (brand.image) {
        const pic = brandPic(brand.image, big ? 48 : 30);
        pic.style.filter = fxFilter(brand.fx);
        a.append(pic);
      }
      else a.style.padding = big ? "14px 26px" : "6px 11px";
      text.textContent = brand.text || brand.name || "My links";
      a.append(text);
      a.open = () => brand.url && openBrandLink(brand.url);
      a.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        a.open();
      });
      return a;
    }
    a.append(pfpImg(big ? 48 : 30), cupSvg(big ? 30 : 15));
    a.open = openDonatePage;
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
    document.body.append(block);
    // The big button: in the options page's Supporter key section, just
    // under the key box (above what the key does); on the other settings
    // pages, under the card.
    const slot = document.getElementById("supporter-kofi-button");
    // Drawn again whenever the key or the branding changes: Kotu's card,
    // button and note; a $500 key's own card and button (no note); or,
    // for a $100 key (or a $500 one with nothing filled in), nothing.
    let drawn = "";
    watchAll((saved, prefs, ownBrand) => {
      // A $500 key can have Kotu's original card back instead of its own.
      const kotu = usesKotuCard(saved, prefs);
      const brand = kotu ? null : ownBrand;
      const hidden = !cardVisible(saved, prefs, ownBrand);
      const arrows = !brand && arrowsOn(saved, prefs);
      const state = JSON.stringify([hidden, brand, arrows]);
      if (state === drawn) return;
      drawn = state;
      block.replaceChildren();
      if (slot) slot.replaceChildren();
      block.hidden = hidden;
      if (hidden) return;
      const card = makeCard(brand);
      // Kotu's card gets its ring of arrows (a $500 key's own card doesn't).
      const cardBox = arrows ? surroundWithArrows(card) : card;
      card.addEventListener("click", (event) => {
        event.preventDefault();
        if (brand) brand.url && openBrandLink(brand.url);
        else openDonatePage();
      });
      const button = makeButton({ big: true, brand });
      if (brand && !brand.url) button.style.display = "none";
      const note = document.createElement("p");
      note.setAttribute("style", "opacity:0.75;margin:14px auto 0;max-width:520px;line-height:1.5");
      note.textContent =
        "Vimscope is free. If you use it, a donation keeps it going. " +
        "$5 hides the Ko-fi button in tabs mode and bookmarks mode; $50 hides that and the social icons there; $100 hides all of that and this too (see Supporter key on the settings page).";
      if (slot) {
        note.textContent = "Vimscope is free. If you use it, a donation keeps it going.";
        slot.append(button);
        block.append(cardBox);
      } else {
        block.append(cardBox, button);
      }
      if (!brand) block.append(note);
    });
    mountKeyBox();
    mountBrandBox();
  }

  // Ko-fi's shareable card (Support Kotu, the picture, ko-fi.com/Kotu),
  // drawn here rather than a saved image of it, so it shows the current
  // kofi-pfp.png. A link too.
  // The card in a messy cloud of ARROW_COUNT flashing arrows, all aimed
  // at it: four loose rings round it (sides and round the corners), each
  // arrow nudged in or out and along and aimed at its own spot on the card
  // (anywhere up to just inside its edge, so never off it), sizes big to
  // huge with a few tiny ones, overlapping as they fall — the same mess every time (a
  // fixed seed). Each glows in its own colour. They don't move: all fade
  // out and back in together, once a second (well under the 3-a-second
  // limit for flashing); steady, for "reduce motion". The rings reach
  // ARROW_REACH px out above and below (room is kept for them) and as far
  // as the window allows at the sides. Laid out again on a resize.
  const ARROW_COUNT = 130;
  const ARROW_REACH = 220;
  const ARROW_LAYERS = 4;
  // Every ARROW_TINY_EVERY-th arrow is tiny (10–30px): 10 of the 130.
  const ARROW_TINY_EVERY = 13;
  const ARROW_COLORS = ["#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#fab387", "#cba6f7", "#eba0ac", "#94e2d5"];
  function surroundWithArrows(card) {
    const wrap = document.createElement("div");
    wrap.className = "vimscope-card-arrows";
    wrap.setAttribute("style", `position:relative;max-width:480px;margin:0 auto 22px;padding:${ARROW_REACH}px 0;box-sizing:content-box`);
    card.style.margin = "0 auto";
    const style = document.createElement("style");
    style.textContent = `
      @keyframes vimscope-arrow-flash {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.1; }
      }
      .vimscope-card-arrows .arrow { animation: vimscope-arrow-flash 1s ease-in-out infinite; }
      @media (prefers-reduced-motion: reduce) {
        .vimscope-card-arrows .arrow { animation: none; }
      }`;
    // Seeded random numbers (mulberry32), so the mess is the same each time.
    let seed = 20261208;
    const rand = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const NS = "http://www.w3.org/2000/svg";
    const arrows = [];
    for (let i = 0; i < ARROW_COUNT; i++) {
      const layer = i % ARROW_LAYERS;
      const tiny = i % ARROW_TINY_EVERY === 0;
      const spec = {
        layer,
        // Where round the ring (0–1): its ring's arrows evenly spaced, each
        // jittered within its own share, the rings turned against each
        // other — so it's as thick all the way round. How far out within
        // its ring (−1–1),
        // how far off its aim (degrees), its size.
        along: (layer * 0.37 + (Math.floor(i / ARROW_LAYERS) + 0.5 + (rand() - 0.5) * 0.9) / (Math.floor((ARROW_COUNT - layer - 1) / ARROW_LAYERS) + 1)) % 1,
        out: rand() * 2 - 1,
        // Its spot on the card, from the centre: −1 to 1 of the way to each
        // edge (0.92 at most: just inside it).
        aimX: (rand() * 2 - 1) * 0.92,
        aimY: (rand() * 2 - 1) * 0.92,
        size: tiny ? Math.round(10 + rand() * 20) : Math.round(50 + rand() * 60 + rand() * rand() * 20 + layer * 5),
        color: ARROW_COLORS[Math.floor(rand() * ARROW_COLORS.length)]
      };
      const holder = document.createElement("div");
      holder.className = "arrow";
      holder.setAttribute("aria-hidden", "true");
      holder.style.cssText =
        `position:absolute;left:0;top:0;width:${spec.size}px;height:${spec.size}px;pointer-events:none;` +
        `z-index:${Math.floor(rand() * 3)};color:${spec.color};` +
        `filter:drop-shadow(0 0 5px ${spec.color}) drop-shadow(0 0 12px ${spec.color}88)`;
      const svg = document.createElementNS(NS, "svg");
      for (const [k, v] of [["width", spec.size], ["height", spec.size], ["viewBox", "0 0 24 24"]]) svg.setAttribute(k, String(v));
      // Pointing right; turned to face the card below.
      svg.style.cssText = "display:block";
      const path = document.createElementNS(NS, "path");
      path.setAttribute("d", "M2 9h11V3.5L22 12l-9 8.5V15H2z");
      path.setAttribute("fill", "currentColor");
      svg.append(path);
      holder.append(svg);
      arrows.push({ el: holder, spec });
    }
    // A point d px out from the card (its sides, and quarter circles at its
    // corners), t of the way round clockwise from the top-left, with the
    // angle that faces the card from there.
    const deg = Math.PI / 180;
    const ringPoint = (x0, y0, w, h, d, t) => {
      const arc = (Math.PI / 2) * d;
      const corner = (cx, cy, from) => (u) => {
        const a = from + (u / arc) * 90;
        return [cx + d * Math.cos(a * deg), cy + d * Math.sin(a * deg), a + 180];
      };
      const segs = [
        [w, (u) => [x0 + u, y0 - d, 90]],
        [arc, corner(x0 + w, y0, -90)],
        [h, (u) => [x0 + w + d, y0 + u, 180]],
        [arc, corner(x0 + w, y0 + h, 0)],
        [w, (u) => [x0 + w - u, y0 + h + d, 270]],
        [arc, corner(x0, y0 + h, 90)],
        [h, (u) => [x0 - d, y0 + h - u, 0]],
        [arc, corner(x0, y0, 180)]
      ];
      let left = t * (2 * w + 2 * h + 4 * arc);
      for (const [len, f] of segs) {
        if (left <= len) return f(left);
        left -= len;
      }
      return segs[0][1](0);
    };
    const layout = () => {
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      if (!w || !h) return;
      // At the sides, only as far as the window has room (no sideways
      // scrollbar); above and below, the padding kept for them.
      const box = card.getBoundingClientRect();
      const side = Math.min(box.left, document.documentElement.clientWidth - box.right) - 8;
      const reach = Math.max(40, Math.min(ARROW_REACH, side));
      for (const { el, spec } of arrows) {
        // Rings at about a fifth, two fifths, three fifths and four fifths
        // of the reach; never so close that an arrow covers the card.
        const ring = reach * (0.18 + spec.layer * 0.22) + spec.out * reach * 0.11;
        const d = Math.min(reach - spec.size / 2, Math.max(spec.size / 2 + 4, ring));
        const [x, y] = ringPoint(card.offsetLeft, card.offsetTop, w, h, d, spec.along);
        // Aimed at its own spot on the card.
        const cx = card.offsetLeft + (w / 2) * (1 + spec.aimX);
        const cy = card.offsetTop + (h / 2) * (1 + spec.aimY);
        const angle = Math.atan2(cy - y, cx - x) / deg;
        el.style.transform = `translate(${x - spec.size / 2}px, ${y - spec.size / 2}px) rotate(${angle}deg)`;
      }
    };
    wrap.append(style, card, ...arrows.map((a) => a.el));
    try {
      new ResizeObserver(layout).observe(card);
    } catch {}
    window.addEventListener("resize", layout);
    requestAnimationFrame(layout);
    return wrap;
  }

  // brand: brandOf()'s — your name, picture and link on it instead.
  function makeCard(brand = null) {
    const card = document.createElement("a");
    card.href = brand ? brand.url || "#" : KOFI_URL;
    card.target = "_blank";
    card.rel = "noopener";
    card.title = brand ? brand.url || brand.name : "Support Kotu on Ko-fi (ko-fi.com/kotu)";
    card.setAttribute("style", [
      "position:relative", "display:block", "box-sizing:border-box", "max-width:480px", "aspect-ratio:2/1",
      "margin:0 auto 22px", "border-radius:10px", "overflow:hidden", "text-align:left", "text-decoration:none",
      "background:radial-gradient(circle at 0% 100%, rgba(150,150,160,0.75), rgba(150,150,160,0) 38%)," +
        "radial-gradient(circle at 79% 40%, rgba(120,140,190,0.55), rgba(120,140,190,0) 30%),#3d64c4",
      "box-shadow:0 6px 24px rgba(0,0,0,0.45)", "color:#f4efe9",
      "font-family:Inter,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif"
    ].join(";"));
    const title = document.createElement("div");
    title.textContent = brand ? brand.name || "" : "Support Kotu";
    title.setAttribute("style", "position:absolute;left:9%;top:15%;font-size:clamp(22px,8.5vw,40px);font-weight:700;letter-spacing:0.2px");
    const pic = brand ? (brand.image ? brandPic(brand.image, 110) : document.createElement("span")) : pfpImg(110);
    pic.style.position = "absolute";
    pic.style.right = "9.5%";
    pic.style.top = "17%";
    // 23% of the 2:1 card's width = 46% of its height: a circle.
    pic.style.width = "23%";
    pic.style.height = "auto";
    pic.style.aspectRatio = "1";
    const fx = brand ? brand.fx : null;
    pic.style.boxShadow = `0 0 40px rgba(170,190,240,${fx ? fx.glow / 100 : 0.45})`;
    if (fx) pic.style.filter = fxFilter(fx);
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
    if (brand) {
      // Your link, as it reads: the site and path, no https://.
      linkText.textContent = (brand.url || "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
      link.append(linkText);
    } else link.append(cup, linkText);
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
      status.textContent = saved ? `Thanks${saved.to ? `, ${saved.to}` : " for supporting Vimscope"}! This key hides ${TIERS[saved.tier]}.` : "No key — the donate buttons show.";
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
        row.title = open ? "" : "Donate $5 on Ko-fi or add your supporter key to unlock this";
        if (hint) {
          hint.textContent = open
            ? "Off shows the button again. The picker's hide key (if you've bound one) still hides or shows it for as long as the picker's open."
            : "Locked: donate $5 on Ko-fi or add your supporter key above to unlock it.";
        }
      });
      check.addEventListener("change", () => setAlwaysHide(check.checked));
    }
    // "Show the card anyway": $100 and up (below that it shows anyway).
    const cardRow = box.querySelector("#supporter-show-card-row");
    const cardCheck = box.querySelector("#supporter-show-card");
    const cardHint = box.querySelector("#supporter-show-card-hint");
    if (cardRow && cardCheck) {
      watchAll((saved, prefs, brand) => {
        const open = tierAtLeast(saved, "all");
        const chosen = usesKotuCard(saved, prefs) || !!brand;
        cardRow.classList.toggle("locked", !open);
        cardCheck.disabled = !open;
        cardCheck.checked = open && cardVisible(saved, prefs, brand);
        if (cardHint) {
          cardHint.textContent = !open
            ? "Locked: a $100 supporter key hides the card; this brings it back if you'd like it."
            : chosen
              ? "On (default): the card you chose under Your branding shows at the bottom of these pages; off hides it. The card key (unbound; key bindings page, in tabs mode, bookmarks mode or on any page) flips this too."
              : "Your key hides the Ko-fi card at the bottom of these pages; on brings it back. The card key (unbound; key bindings page, in tabs mode, bookmarks mode or on any page) flips this too.";
        }
      });
      cardCheck.addEventListener("change", () => setShowCard(cardCheck.checked));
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

  // Options → Your branding (#brand-box): locked (greyed, 🔒) until a
  // $500 key is in; then each field saves as you type.
  function mountBrandBox() {
    const box = document.getElementById("brand-box");
    if (!box) return;
    const $ = (id) => box.querySelector("#" + id);
    const fields = { text: $("brand-text"), url: $("brand-url"), name: $("brand-name") };
    const treeFields = { text: $("brand-tree-text"), url: $("brand-tree-url") };
    const FX_LABELS = { vibrance: "Vibrance", brightness: "Brightness", contrast: "Contrast", wash: "Wash (tabs / bookmarks mode)", glow: "Glow (card)" };
    const fxInputs = {};
    for (const [k, label] of Object.entries(FX_LABELS)) {
      const row = document.createElement("label");
      row.className = "row";
      const caption = document.createElement("span");
      caption.textContent = label + ":";
      const range = document.createElement("input");
      range.type = "range";
      range.min = FX_RANGES[k][0];
      range.max = FX_RANGES[k][1];
      range.value = FX_DEFAULTS[k];
      const out = document.createElement("output");
      out.textContent = FX_DEFAULTS[k] + "%";
      range.addEventListener("input", () => (out.textContent = range.value + "%"));
      // ↺: just this one back to its default.
      const reset = document.createElement("button");
      reset.type = "button";
      reset.textContent = "↺";
      reset.title = `Reset ${label.toLowerCase()} to ${FX_DEFAULTS[k]}%`;
      reset.addEventListener("click", (event) => {
        event.preventDefault();
        range.value = FX_DEFAULTS[k];
        range.dispatchEvent(new Event("input"));
      });
      row.append(caption, range, out, reset);
      $("brand-fx").append(row);
      fxInputs[k] = { range, out, reset };
    }
    const socialsEl = $("brand-socials");
    const rows = [];
    for (let i = 0; i < MAX_BRAND_SOCIALS; i++) {
      const row = document.createElement("label");
      row.className = "row";
      const label = document.createElement("input");
      label.type = "text";
      label.maxLength = 40;
      label.placeholder = "label (e.g. YouTube)";
      label.style.width = "11em";
      const url = document.createElement("input");
      url.type = "text";
      url.placeholder = "https://… or an email address";
      url.style.flex = "1";
      const caption = document.createElement("span");
      caption.textContent = `Link ${i + 1}:`;
      row.append(caption, label, url);
      socialsEl.append(row);
      rows.push({ label, url });
    }
    const status = $("brand-status");
    const preview = $("brand-pic-preview");
    let current = cleanBranding(null);
    let open = false;
    // Which card the settings pages show, and the arrows round Kotu's.
    const cardSelect = $("brand-card");
    const arrowsBox = $("brand-card-arrows");
    watchAll((saved, prefs) => {
      cardSelect.value = prefs.brandCard === "kotu" ? "kotu" : "own";
      arrowsBox.checked = prefs.cardArrows !== false;
      arrowsBox.disabled = !open || cardSelect.value !== "kotu";
    });
    cardSelect.addEventListener("change", () => {
      setPref("brandCard", cardSelect.value);
      arrowsBox.disabled = cardSelect.value !== "kotu";
    });
    arrowsBox.addEventListener("change", () => setPref("cardArrows", arrowsBox.checked));
    const inputs = () => [
      cardSelect,
      arrowsBox,
      ...Object.values(fields),
      ...Object.values(treeFields),
      ...Object.values(fxInputs).flatMap((x) => [x.range, x.reset]),
      ...rows.flatMap((r) => [r.label, r.url]),
      $("brand-pic"),
      $("brand-pic-clear"),
      $("brand-fx-reset")
    ];
    const fill = (b) => {
      current = cleanBranding(b);
      for (const [k, el] of Object.entries(fields)) if (document.activeElement !== el) el.value = current[k];
      for (const [k, el] of Object.entries(treeFields)) if (document.activeElement !== el) el.value = current.tree[k];
      for (const [k, { range, out }] of Object.entries(fxInputs)) {
        range.value = current.fx[k];
        out.textContent = current.fx[k] + "%";
      }
      rows.forEach((r, i) => {
        const x = current.socials[i];
        if (document.activeElement !== r.label) r.label.value = x ? x.label : "";
        if (document.activeElement !== r.url) r.url.value = x ? x.url.replace(/^mailto:/, "") : "";
      });
      preview.replaceChildren(current.image ? brandPic(current.image, 40) : document.createTextNode("none"));
      if (preview.firstChild && preview.firstChild.style) preview.firstChild.style.filter = fxFilter(current.fx);
    };
    let timer = 0;
    // What this page last saved: its own change coming back isn't filled
    // in again, so half-typed links in the other rows stay as typed.
    let wrote = "";
    const save = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = {
          ...current,
          text: fields.text.value,
          url: fields.url.value,
          name: fields.name.value,
          tree: { text: treeFields.text.value, url: treeFields.url.value },
          fx: Object.fromEntries(Object.entries(fxInputs).map(([k, x]) => [k, Number(x.range.value)])),
          socials: rows.map((r) => ({ label: r.label.value, url: r.url.value }))
        };
        const clean = cleanBranding(next);
        const badUrl = (fields.url.value.trim() && !clean.url) || (treeFields.url.value.trim() && !clean.tree.url);
        const badLinks = rows.filter((r) => r.url.value.trim() && !linkUrl(r.url.value)).length;
        status.textContent = badUrl
          ? "The button and Linktree links need to start with https:// (or http://)."
          : badLinks
            ? "A link needs to start with https:// or be an email address."
            : "Saved.";
        current = clean;
        wrote = JSON.stringify(clean);
        chrome.storage.local.set({ [BRAND_KEY]: clean });
      }, 300);
    };
    for (const el of Object.values(fields)) el.addEventListener("input", save);
    for (const el of Object.values(treeFields)) el.addEventListener("input", save);
    for (const { range } of Object.values(fxInputs))
      range.addEventListener("input", () => {
        const pic = preview.firstChild;
        if (pic && pic.style) pic.style.filter = fxFilter(Object.fromEntries(Object.entries(fxInputs).map(([k, x]) => [k, Number(x.range.value)])));
        save();
      });
    $("brand-fx-reset").addEventListener("click", () => {
      for (const [k, { range }] of Object.entries(fxInputs)) {
        range.value = FX_DEFAULTS[k];
        range.dispatchEvent(new Event("input"));
      }
    });
    for (const r of rows) {
      r.label.addEventListener("input", save);
      r.url.addEventListener("input", save);
    }
    // The picture: the middle square, 256px, as a webp data: URL.
    $("brand-pic").addEventListener("change", async (event) => {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      try {
        const bmp = await createImageBitmap(file);
        const side = Math.min(bmp.width, bmp.height);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = Math.min(256, side);
        canvas.getContext("2d").drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
        current = { ...current, image: canvas.toDataURL("image/webp", 0.9) };
        await chrome.storage.local.set({ [BRAND_KEY]: current });
        status.textContent = "Picture saved.";
      } catch {
        status.textContent = "Couldn't read that picture.";
      }
      event.target.value = "";
    });
    $("brand-pic-clear").addEventListener("click", () => {
      current = { ...current, image: "" };
      chrome.storage.local.set({ [BRAND_KEY]: current });
    });
    const lock = (saved) => {
      open = !!(saved && saved.tier === "brand");
      box.classList.toggle("locked", !open);
      for (const el of inputs()) el.disabled = !open;
      if (open && cardSelect.value !== "kotu") arrowsBox.disabled = true;
      $("brand-hint").textContent = open
        ? "Your own button, links, picture and name show where Kotu's are: the button and social icons in tabs mode and bookmarks mode, and the card on these settings pages. Vimscope's own name stays. Changes save as you type."
        : "Locked: a $500 supporter key unlocks it. Then your own button, links, picture and name show where Kotu's are: the button and social icons in tabs mode and bookmarks mode, and the card on these settings pages. Vimscope's own name stays.";
    };
    watch(lock);
    chrome.storage.local.get(BRAND_KEY).then((r) => fill(r[BRAND_KEY]));
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[BRAND_KEY] && JSON.stringify(changes[BRAND_KEY].newValue) !== wrote) fill(changes[BRAND_KEY].newValue);
    });
  }

  globalThis.VimscopeSupport = {
    BRAND_KEY,
    cleanBranding,
    brandOf,
    isBrandLink,
    openBrandLink,
    makeBrandIcon,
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
    tierAtLeast,
    TIER_ORDER,
    PRICES,
    FX_DEFAULTS,
    FX_RANGES,
    cleanFx,
    fxFilter,
    cardShown,
    cardVisible,
    loadCardVisible,
    setShowCard,
    setPref,
    usesKotuCard,
    arrowsOn,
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
