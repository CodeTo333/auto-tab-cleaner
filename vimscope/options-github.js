// options.html's GitHub backup section and the deleted-bookmarks restore
// period (github-sync.js does the work; background.js runs the backups).
(() => {
  const GS = globalThis.VimscopeGithubSync;
  if (!GS) return;
  const $ = (id) => document.getElementById(id);
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const KINDS = ["config", "bookmarks"];
  const opts = { config: GS.syncOptions("config"), bookmarks: GS.syncOptions("bookmarks") };
  let retentionDays = GS.DEFAULT_RETENTION_DAYS;
  let linkedAs = "";
  let linkedBy = ""; // "app" | "token"

  const status = (id, text, error = false) => {
    const el = $(id);
    el.textContent = text;
    el.classList.toggle("error", error);
  };
  const when = (ms) => new Date(ms).toLocaleString();
  const today = () => new Date().toISOString().slice(0, 10);

  function download(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function readFile(input) {
    return new Promise((resolve) => {
      input.value = "";
      input.onchange = () => {
        const file = input.files && input.files[0];
        if (!file) return resolve(null);
        file.text().then(resolve, () => resolve(null));
      };
      input.click();
    });
  }

  // ---- Restore period ↔ bookmark backup period ----
  function periodWarning() {
    const days = GS.scheduleDays(opts.bookmarks.schedule);
    const warn = $("gh-bookmarks-period-warn");
    if (!days || days === retentionDays) {
      warn.hidden = true;
      return;
    }
    warn.hidden = false;
    warn.replaceChildren(
      `Bookmarks are backed up every ${days === 1 ? "day" : "7 days"}, but deleted ones stay restorable for ${retentionDays} day${retentionDays === 1 ? "" : "s"}. Keeping the two the same is strongly recommended. `
    );
    const fix = document.createElement("button");
    fix.type = "button";
    fix.textContent = `Keep deleted bookmarks ${days} day${days === 1 ? "" : "s"}`;
    fix.addEventListener("click", () => setRetention(days));
    warn.append(fix);
  }

  function mismatchOk(days, retention) {
    if (!days || days === retention) return true;
    return confirm(
      `The bookmark backup would run every ${days === 1 ? "day" : "7 days"}, but deleted bookmarks would stay restorable for ${retention} day${retention === 1 ? "" : "s"}.\n\n` +
        "vimscope strongly recommends keeping these the same, so a deleted bookmark is always either still restorable or in your backup.\n\n" +
        "Make them different anyway?"
    );
  }

  function setRetention(days) {
    retentionDays = days;
    $("retention-days").value = days;
    chrome.storage.local.set({ [GS.RETENTION_DAYS_KEY]: days });
    $("recently-deleted-link").textContent = `View recently deleted bookmarks (kept ${days} day${days === 1 ? "" : "s"}) →`;
    periodWarning();
  }

  $("retention-days").addEventListener("change", () => {
    const n = Math.max(1, Math.min(365, parseInt($("retention-days").value, 10) || GS.DEFAULT_RETENTION_DAYS));
    if (!mismatchOk(GS.scheduleDays(opts.bookmarks.schedule), n)) {
      $("retention-days").value = retentionDays;
      return;
    }
    setRetention(n);
  });

  // ---- Per-repo fields ----
  function save(kind) {
    chrome.storage.local.set({ [GS.SYNC_KEYS[kind]]: opts[kind] });
  }

  function paintFields(kind) {
    const o = opts[kind];
    $(`gh-${kind}-repo`).value = o.repo;
    $(`gh-${kind}-private`).value = o.private ? "private" : "public";
    if (kind === "config") {
      $("gh-config-persite").checked = o.perSite !== false;
      $("gh-config-branding").checked = o.branding === true;
    }
    $(`gh-${kind}-schedule`).value = o.schedule;
    const wd = $(`gh-${kind}-weekday`);
    wd.value = String(o.weekday);
    wd.hidden = o.schedule !== "weekly";
    wd.style.display = o.schedule === "weekly" ? "" : "none";
    // The wait (stored in minutes) in the largest unit it's a whole number of.
    const secs = Math.round(o.wait * 60);
    const unit = secs % 3600 === 0 ? 3600 : secs % 60 === 0 ? 60 : 1;
    $(`gh-${kind}-wait`).value = String(secs / unit);
    $(`gh-${kind}-wait-unit`).value = String(unit);
    $(`gh-${kind}-wait-row`).hidden = o.schedule !== "change";
    const hint = $(`gh-${kind}-wait-hint`);
    if (hint) hint.hidden = o.schedule !== "change";
  }

  // A public repo: three steps — two warnings, then the repo's name typed.
  const PUBLIC_WARNINGS = {
    bookmarks: [
      "Make your bookmarks repo PUBLIC?\n\nAnyone on the internet will be able to see every bookmark you have — every title and every URL, in every folder.",
      "Are you sure?\n\nBookmark URLs often hold private things: links to documents shared with you, account pages, search terms, tokens in links. " +
        "Once public, copies can be made and kept even if you make it private again later. Its history (every earlier backup) becomes public too."
    ],
    config: [
      "Make your settings repo PUBLIC?\n\nAnyone on the internet will be able to see every setting and keybinding you have — " +
        "including the sites you've set things up for (your site list, site modes, the media menu's order on each site), unless " +
        "\"Put the settings that name sites in the backup\" is off, and your custom commands, which can hold addresses.",
      "Are you sure?\n\nOnce public, copies can be made and kept even if you make it private again later. Its history (every earlier " +
        "backup) becomes public too — including settings you've since changed or left out."
    ]
  };
  const BRANDING_PUBLIC =
    "Your $500 branding is in this backup too (\"Put my $500 branding in the backup\" is on): your button's link, your links and " +
    "email addresses, your name and picture — public as well, in every earlier backup too.";
  function confirmPublic(kind) {
    const warnings = [...PUBLIC_WARNINGS[kind]];
    if (kind === "config" && opts.config.branding) warnings.splice(1, 0, BRANDING_PUBLIC);
    for (const text of warnings) if (!confirm(text)) return false;
    const typed = prompt(`Last step: type the repo's name (${opts[kind].repo}) to make it public.`);
    if (typed === null) return false;
    if (typed.trim() !== opts[kind].repo) {
      alert("That's not the repo's name — it stays private.");
      return false;
    }
    return true;
  }

  for (const kind of KINDS) {
    const wd = $(`gh-${kind}-weekday`);
    WEEKDAYS.forEach((name, i) => {
      const o = document.createElement("option");
      o.value = String(i);
      o.textContent = `the night into ${name}`;
      wd.append(o);
    });
    wd.addEventListener("change", () => {
      opts[kind].weekday = parseInt(wd.value, 10);
      save(kind);
    });
    // The wait after the last change: 30 seconds to a day.
    const setWait = () => {
      const n = Number($(`gh-${kind}-wait`).value);
      const secs = n * Number($(`gh-${kind}-wait-unit`).value);
      if (!Number.isFinite(secs) || secs <= 0) return paintFields(kind);
      const wait = GS.changeWait(secs / 60);
      if (wait * 60 !== secs) status(`gh-${kind}-status`, wait === GS.MIN_WAIT ? "The shortest wait is 30 seconds." : "The longest wait is a day (24 hours).", true);
      else status(`gh-${kind}-status`, "");
      opts[kind].wait = wait;
      save(kind);
      paintFields(kind);
    };
    $(`gh-${kind}-wait`).addEventListener("change", setWait);
    $(`gh-${kind}-wait-unit`).addEventListener("change", setWait);
    $(`gh-${kind}-repo`).addEventListener("change", () => {
      const v = $(`gh-${kind}-repo`).value.trim();
      if (!/^[A-Za-z0-9._-]{1,100}$/.test(v)) {
        status(`gh-${kind}-status`, "A repo name is letters, digits, . - and _", true);
        $(`gh-${kind}-repo`).value = opts[kind].repo;
        return;
      }
      opts[kind].repo = v;
      save(kind);
      status(`gh-${kind}-status`, `The next backup goes to ${linkedAs ? linkedAs + "/" : ""}${v}${linkedBy === "app" ? " (make it on GitHub and give Vimscope access to it first — the buttons below)" : " (make it on GitHub first if it isn't there — the button below — and give the token access to it)"}.`);
    });
    $(`gh-${kind}-private`).addEventListener("change", () => {
      const wantPrivate = $(`gh-${kind}-private`).value === "private";
      if (!wantPrivate && !confirmPublic(kind)) {
        $(`gh-${kind}-private`).value = "private";
        return;
      }
      opts[kind].private = wantPrivate;
      save(kind);
      status(`gh-${kind}-status`, `The repo is made ${wantPrivate ? "private" : "public"} on the next backup (Back up now does it at once).`);
    });
    $(`gh-${kind}-schedule`).addEventListener("change", () => {
      const schedule = $(`gh-${kind}-schedule`).value;
      if (kind === "bookmarks" && !mismatchOk(GS.scheduleDays(schedule), retentionDays)) {
        $(`gh-${kind}-schedule`).value = opts[kind].schedule;
        return;
      }
      opts[kind].schedule = schedule;
      save(kind);
      paintFields(kind);
      if (kind === "bookmarks") periodWarning();
      if (schedule !== "off" && !linkedAs) status(`gh-${kind}-status`, "Link a GitHub account above for this to run.", true);
    });
    $(`gh-${kind}-now`).addEventListener("click", async () => {
      status(`gh-${kind}-status`, "Backing up…");
      const r = await chrome.runtime.sendMessage({ type: "vimscope:github_sync", kind });
      if (!r || !r.ok) return status(`gh-${kind}-status`, (r && r.error) || "Backup failed", true);
      status(`gh-${kind}-status`, r.result === "unchanged" ? `Nothing changed since the last backup — ${r.url}` : `Backed up — ${r.url}`);
    });
  }

  // A notification when a backup fails: on unless turned off.
  chrome.storage.local.get(GS.FAIL_NOTIFY_KEY).then((r) => ($("gh-fail-notify").checked = r[GS.FAIL_NOTIFY_KEY] !== false));
  $("gh-fail-notify").addEventListener("change", () => {
    chrome.storage.local.set({ [GS.FAIL_NOTIFY_KEY]: $("gh-fail-notify").checked });
  });
  $("gh-test-note").addEventListener("click", async () => {
    const r = await chrome.runtime.sendMessage({ type: "vimscope:github_test_note" });
    $("gh-test-note").textContent = r && r.ok ? "Sent — check your notifications" : "Couldn't show one (are notifications blocked for the browser?)";
    setTimeout(() => ($("gh-test-note").textContent = "Send a test notification"), 4000);
  });
  $("gh-config-persite").addEventListener("change", () => {
    opts.config.perSite = $("gh-config-persite").checked;
    save("config");
    status("gh-config-status", opts.config.perSite ? "The settings that name sites go in the next backup." : "The next backup leaves out the settings that name sites (earlier backups in the repo's history still have them).");
  });

  $("gh-config-branding").addEventListener("change", () => {
    const on = $("gh-config-branding").checked;
    if (on) {
      const ok = confirm(
        "Put your $500 branding in the settings backup?\n\nIt has your button's link, your links and email addresses, your name and picture. " +
          (opts.config.private
            ? "The repo is private, so only you can see it — but if you ever make it public, all of that (in every backup since) becomes public too."
            : "WARNING: this repo is set to PUBLIC — anyone on the internet would see all of that, and it stays in the repo's history.") +
          "\n\nYour supporter key itself never goes in."
      );
      if (!ok || (!opts.config.private && !confirm("Are you sure? The repo is PUBLIC, and your branding would be public with it."))) {
        $("gh-config-branding").checked = false;
        return;
      }
    }
    opts.config.branding = on;
    save("config");
    status("gh-config-status", on ? "Your branding goes in the next backup." : "The next backup leaves your branding out (earlier backups in the repo's history still have it).");
  });

  // The GitHub App can only reach repos made first and installed on: a
  // button for each step.
  for (const btn of document.querySelectorAll(".gh-make-repo")) {
    btn.addEventListener("click", () => {
      const kind = btn.dataset.kind;
      chrome.tabs.create({ url: GS.newRepoUrl(opts[kind], GS.REPO_DESCRIPTION[kind]) });
    });
  }
  for (const btn of document.querySelectorAll(".gh-install")) {
    btn.addEventListener("click", async () => {
      const url = GS.installUrl(await GS.appSlug());
      if (!url) return status(`gh-${btn.dataset.kind}-status`, "Vimscope's GitHub app isn't set up in this copy yet — press Sign in with GitHub for the setup.", true);
      status(`gh-${btn.dataset.kind}-status`, `On GitHub: Only select repositories → pick ${opts[btn.dataset.kind].repo} (and the other backup repo) → Install / Save.`);
      chrome.tabs.create({ url });
    });
  }

  // ---- Settings file ----
  const OVERWRITE =
    "Import these settings?\n\nAll your current vimscope settings and keybindings will be overwritten by the ones in the file. " +
    "(Anything the file doesn't have stays as it is; anything this version doesn't know is skipped.)\n\n" +
    "Only import a file you trust: it can't run code, but it can rebind keys you use all the time — say, j to close every tab.\n\n" +
    "Tip: Save the file… first keeps a copy of what you have now.";

  async function importConfig(text, statusId = "gh-config-status") {
    let plan;
    try {
      plan = GS.planImport(text, {}); // a settings file at all?
    } catch (e) {
      return status(statusId, e.message, true);
    }
    if (!confirm(OVERWRITE)) return;
    // A backup with $500 branding in it: used only if you say so.
    const branding =
      !!plan.branding &&
      confirm(
        "This file also has $500 branding (a button, links, a name and picture). Use it in place of yours?\n\n" +
          "Only say yes if it's your own backup — the links would show as yours. (It only shows with a $500 supporter key.)"
      );
    try {
      const report = await GS.applyImport(text, { branding, clean: globalThis.VimscopeSupport && globalThis.VimscopeSupport.cleanBranding });
      const lines = [`Imported ${report.bindings} keybindings and ${report.settings} settings.`];
      if (report.brandingUsed) lines.push("Your branding was brought back from the file.");
      if (report.newer) lines.push("The file is from a newer vimscope — what this version knows was imported.");
      if (report.skipped.length) lines.push(`Skipped: ${report.skipped.slice(0, 12).join(", ")}${report.skipped.length > 12 ? ", …" : ""}`);
      sessionStorage.setItem("vimscopeImportReport", JSON.stringify({ text: lines.join("\n"), at: statusId }));
      location.reload(); // every field on this page shows the new values
    } catch (e) {
      status(statusId, "Import failed — " + (e.message || e), true);
    }
  }

  const exportConfig = async () => download(GS.CONFIG_FILE, GS.configText(await chrome.storage.local.get(null)), "application/json");
  $("gh-config-export").addEventListener("click", exportConfig);
  // The same, from the top of the page.
  $("top-export").addEventListener("click", exportConfig);
  $("top-import").addEventListener("click", async () => {
    const text = await readFile($("gh-config-file"));
    if (text !== null) importConfig(text, "top-status");
  });
  $("gh-config-import").addEventListener("click", async () => {
    const text = await readFile($("gh-config-file"));
    if (text !== null) importConfig(text);
  });
  $("gh-config-pull").addEventListener("click", async () => {
    status("gh-config-status", "Fetching…");
    const r = await chrome.runtime.sendMessage({ type: "vimscope:github_fetch", kind: "config" });
    if (!r || !r.ok) return status("gh-config-status", (r && r.error) || "Couldn't fetch it", true);
    status("gh-config-status", "");
    importConfig(r.text);
  });

  // ---- Bookmarks file ----
  async function importBookmarksText(text, from) {
    let nodes;
    try {
      nodes = GS.parseBookmarksHtml(text);
    } catch (e) {
      return status("gh-bookmarks-status", e.message, true);
    }
    let count = 0;
    const tally = (list) => list.forEach((n) => (n.url ? count++ : tally(n.children || [])));
    tally(nodes);
    const folderTitle = `Imported from ${from} ${today()}`;
    if (!confirm(`Add ${count} bookmarks in a new folder, "${folderTitle}", in Other bookmarks?\n\nNothing you have now is changed.`)) return;
    status("gh-bookmarks-status", "Importing…");
    try {
      const r = await GS.importBookmarks(nodes, folderTitle);
      status("gh-bookmarks-status", `Imported ${r.count} bookmarks into "${folderTitle}".`);
    } catch (e) {
      status("gh-bookmarks-status", "Import failed — " + (e.message || e), true);
    }
  }

  $("gh-bookmarks-export").addEventListener("click", async () => {
    download("bookmarks.html", GS.bookmarksHtml(await chrome.bookmarks.getTree()), "text/html");
  });
  $("gh-bookmarks-import").addEventListener("click", async () => {
    const text = await readFile($("gh-bookmarks-file"));
    if (text !== null) importBookmarksText(text, "a file");
  });
  $("gh-bookmarks-pull").addEventListener("click", async () => {
    status("gh-bookmarks-status", "Fetching…");
    const r = await chrome.runtime.sendMessage({ type: "vimscope:github_fetch", kind: "bookmarks" });
    if (!r || !r.ok) return status("gh-bookmarks-status", (r && r.error) || "Couldn't fetch it", true);
    status("gh-bookmarks-status", "");
    importBookmarksText(r.text, "GitHub");
  });

  // ---- Account ----
  function paintAccount() {
    $("gh-unlink").hidden = !linkedAs;
    // Making the repos on GitHub: either way. Giving the app access: only
    // for the app (a token's repos are picked when it's made).
    for (const el of document.querySelectorAll(".gh-install")) el.style.display = linkedBy === "token" ? "none" : "";
    $("gh-signin-area").hidden = !!linkedAs;
    $("gh-token").placeholder = linkedAs ? "linked — paste a new token to replace it" : "github_pat_… (fine-grained only)";
    status("gh-account-status", linkedAs ? `Signed in as ${linkedAs}${linkedBy === "token" ? " (with a token)" : linkedBy === "app" ? " (Vimscope's GitHub app)" : ""}` : "Not linked");
  }

  // ---- Sign in with GitHub: a code to type on github.com, then polling ----
  let signIn = null; // { deviceCode, uri, interval, until, timer }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function endSignIn() {
    if (signIn) signIn.cancelled = true;
    signIn = null;
    $("gh-device").hidden = true;
  }

  async function startSignIn() {
    endSignIn();
    $("gh-client-setup").hidden = true;
    status("gh-account-status", "Asking GitHub for a sign-in code…");
    const r = await chrome.runtime.sendMessage({ type: "vimscope:github_device_start" });
    if (!r || !r.ok) {
      if (r && r.code === "no-client-id") {
        status("gh-account-status", "");
        $("gh-client-setup").hidden = false;
        $("gh-client-id").focus();
        return;
      }
      return status("gh-account-status", (r && r.error) || "Couldn't start signing in", true);
    }
    const me = { deviceCode: r.device_code, uri: r.verification_uri, interval: (r.interval || 5) * 1000, until: Date.now() + (r.expires_in || 900) * 1000, cancelled: false };
    signIn = me;
    $("gh-device-code").textContent = r.user_code;
    $("gh-device-status").textContent = "Waiting for you to approve vimscope on GitHub…";
    $("gh-device").hidden = false;
    status("gh-account-status", "");
    // Copied before GitHub's tab takes the focus (a copy needs it) — but
    // never held up for long by it.
    const copied = await Promise.race([navigator.clipboard.writeText(r.user_code).then(() => true, () => false), sleep(400).then(() => false)]);
    if (!copied) $("gh-device").firstElementChild.textContent = "Enter this code on the GitHub page that just opened:";
    chrome.tabs.create({ url: me.uri });
    while (!me.cancelled && Date.now() < me.until) {
      await sleep(me.interval);
      if (me.cancelled) return;
      const p = await chrome.runtime.sendMessage({ type: "vimscope:github_device_poll", deviceCode: me.deviceCode });
      if (me.cancelled) return;
      if (p && p.pending) {
        if (p.interval) me.interval = p.interval * 1000;
        continue;
      }
      endSignIn();
      if (p && p.ok) {
        linkedAs = p.login;
        linkedBy = "app";
        paintAccount();
        status("gh-account-status", `Signed in as ${p.login}. Next, under each repo below: make it on GitHub (if it isn't there), then give Vimscope access to it.`);
      } else {
        status("gh-account-status", (p && p.error) || "Sign-in failed", true);
      }
      return;
    }
    if (!me.cancelled) {
      endSignIn();
      status("gh-account-status", "The code expired — press Sign in with GitHub again", true);
    }
  }

  $("gh-signin").addEventListener("click", startSignIn);
  $("gh-device-cancel").addEventListener("click", () => {
    endSignIn();
    status("gh-account-status", "Not linked");
  });
  $("gh-device-reopen").addEventListener("click", () => signIn && chrome.tabs.create({ url: signIn.uri }));
  $("gh-client-save").addEventListener("click", async () => {
    const id = $("gh-client-id").value.trim();
    const slug = $("gh-app-slug").value.trim().toLowerCase();
    if (!GS.isAppClientId(id)) {
      return status(
        "gh-account-status",
        /^Ov/.test(id) ? "That's an OAuth app's Client ID — it would reach every repo you have. Make a GitHub App instead (steps above)." : "That doesn't look like a GitHub App's Client ID (Iv1.… or Iv23li…)",
        true
      );
    }
    if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(slug)) return status("gh-account-status", "The app's name as in its address: github.com/apps/<this part>", true);
    await chrome.storage.local.set({ [GS.CLIENT_ID_KEY]: id, [GS.APP_SLUG_KEY]: slug });
    startSignIn();
  });
  $("gh-link").addEventListener("click", async () => {
    status("gh-account-status", "Checking the token…");
    const r = await chrome.runtime.sendMessage({ type: "vimscope:github_link", token: $("gh-token").value });
    if (!r || !r.ok) return status("gh-account-status", (r && r.error) || "Couldn't link", true);
    $("gh-token").value = "";
    linkedAs = r.login;
    linkedBy = "token";
    paintAccount();
  });
  $("gh-unlink").addEventListener("click", async () => {
    if (
      !confirm(
        "Unlink GitHub? The token is removed from this browser and scheduled backups stop. (Your repos stay as they are.)\n\n" +
          "If you signed in with GitHub, you can also revoke vimscope's access in GitHub's Settings → Applications → Authorized GitHub Apps; a token, in Settings → Developer settings."
      )
    )
      return;
    await chrome.runtime.sendMessage({ type: "vimscope:github_unlink" });
    linkedAs = "";
    linkedBy = "";
    paintAccount();
  });

  // ---- Last backups ----
  function paintState(state) {
    for (const kind of KINDS) {
      const s = state && state[kind];
      if (!s) continue;
      const id = `gh-${kind}-status`;
      if (s.error && (!s.at || (s.errorAt || 0) > s.at)) status(id, `Last backup failed (${when(s.errorAt)}): ${s.error}`, true);
      else if (s.at) status(id, `Last backup ${when(s.at)}${s.result === "unchanged" ? " (nothing had changed)" : ""} — ${s.url}`);
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[GS.STATE_KEY]) paintState(changes[GS.STATE_KEY].newValue);
    // Signed out by GitHub (the sign-in ran out or was revoked).
    if (changes[GS.LOGIN_KEY] && !changes[GS.LOGIN_KEY].newValue && linkedAs) {
      linkedAs = "";
      linkedBy = "";
      paintAccount();
    }
  });

  chrome.storage.local
    .get([GS.LOGIN_KEY, GS.LINKED_BY_KEY, GS.STATE_KEY, GS.SYNC_KEYS.config, GS.SYNC_KEYS.bookmarks, GS.RETENTION_DAYS_KEY])
    .then((r) => {
      linkedAs = r[GS.LOGIN_KEY] || "";
      linkedBy = linkedAs ? r[GS.LINKED_BY_KEY] || "" : "";
      for (const kind of KINDS) {
        opts[kind] = GS.syncOptions(kind, r[GS.SYNC_KEYS[kind]]);
        paintFields(kind);
      }
      const d = r[GS.RETENTION_DAYS_KEY];
      setRetentionView(Number.isInteger(d) && d >= 1 && d <= 365 ? d : GS.DEFAULT_RETENTION_DAYS);
      paintAccount();
      paintState(r[GS.STATE_KEY]);
      periodWarning();
      const saved = sessionStorage.getItem("vimscopeImportReport");
      if (saved) {
        sessionStorage.removeItem("vimscopeImportReport");
        let report = { text: saved, at: "gh-config-status" };
        try {
          report = JSON.parse(saved);
        } catch {}
        const id = report.at === "top-status" ? "top-status" : "gh-config-status";
        status(id, report.text);
        $(id).scrollIntoView({ block: "center" });
      }
    });

  // Shows it without saving (the stored value, or the default).
  function setRetentionView(days) {
    retentionDays = days;
    $("retention-days").value = days;
    $("recently-deleted-link").textContent = `View recently deleted bookmarks (kept ${days} day${days === 1 ? "" : "s"}) →`;
  }
})();
