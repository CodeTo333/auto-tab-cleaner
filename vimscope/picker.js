window.VimscopePicker = (function () {
  const CHORD_TIMEOUT_MS = 600;
  const FLASH_MS = 350;
  const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";
  const RELATIVE_NUMBERS_KEY = "vimscopeRelativeNumbers";
  const RELATIVE_NUMBER_COLOR_KEY = "vimscopeRelativeNumberColor";
  const DEFAULT_RELATIVE_NUMBER_COLOR = "#f38ba8";
  const CURSOR_START_KEY = "vimscopeCursorStartOnActiveTab";

  // Some sites (LeetCode, ChatGPT, etc.) enforce a Trusted Types CSP
  // (`require-trusted-types-for 'script'`), which blocks *any* script's
  // `.innerHTML =` assignment on that page's DOM — including a content
  // script's, even when writing into its own Shadow DOM, since the shadow
  // root is still structurally part of that document. Without this, the
  // overlay's build() throws partway through on such pages, before it ever
  // reaches chrome.runtime.onMessage.addListener — leaving no listener for
  // the follow-up toggle message to reach, which is what silently forced
  // the popup-window fallback there. Registering our own named policy (an
  // extension is free to create one under the default Trusted Types CSP)
  // and always writing HTML through it fixes this on any Trusted-Types
  // page, and is a harmless no-op everywhere else.
  let trustedTypesPolicy = null;
  try {
    if (window.trustedTypes && window.trustedTypes.createPolicy) {
      trustedTypesPolicy = window.trustedTypes.createPolicy("vimscope-picker", {
        createHTML: (s) => s
      });
    }
  } catch (err) {
    trustedTypesPolicy = null;
  }

  function setHTML(el, html) {
    el.innerHTML = trustedTypesPolicy ? trustedTypesPolicy.createHTML(html) : html;
  }

  function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = value == null ? "" : String(value);
    return div.innerHTML.replace(/"/g, "&quot;");
  }

  // Lightweight fzf-style fuzzy subsequence scorer: query chars must appear
  // in order in the haystack (case-insensitive), contiguous runs score
  // increasingly higher, a gap resets the run. Returns null (no match) if
  // the query isn't a subsequence of the haystack at all.
  function fuzzyScore(query, haystack) {
    const q = query.toLowerCase();
    const h = haystack.toLowerCase();
    let qi = 0;
    let run = 0;
    let score = 0;
    let firstMatch = -1;
    for (let hi = 0; hi < h.length && qi < q.length; hi++) {
      if (h[hi] === q[qi]) {
        if (firstMatch === -1) firstMatch = hi;
        run += 1;
        score += 1 + run;
        qi += 1;
      } else {
        run = 0;
      }
    }
    if (qi < q.length) return null;
    return score - firstMatch * 0.1;
  }

  function compileRegex(pattern, flags) {
    try {
      return new RegExp(pattern, flags);
    } catch (err) {
      return null;
    }
  }

  // Finds every non-overlapping match of a global regex within text,
  // returning [start, end) character ranges — used to highlight just the
  // matched substrings rather than the whole field.
  function findMatchRanges(re, text) {
    const ranges = [];
    re.lastIndex = 0;
    let match;
    while ((match = re.exec(text)) !== null) {
      if (match[0].length === 0) {
        re.lastIndex += 1;
        continue;
      }
      ranges.push([match.index, match.index + match[0].length]);
    }
    return ranges;
  }

  // Renders text with each matched range wrapped in a highlight span,
  // properly HTML-escaped throughout (including the untouched portions).
  function highlightRanges(text, ranges) {
    if (!ranges || !ranges.length) return escapeHtml(text);
    let html = "";
    let last = 0;
    for (const [start, end] of ranges) {
      html += escapeHtml(text.slice(last, start));
      html += `<span class="match-chars">${escapeHtml(text.slice(start, end))}</span>`;
      last = end;
    }
    html += escapeHtml(text.slice(last));
    return html;
  }

  function createPicker({ container, mode, windowId, onRequestClose, displayType, startInSearch }) {
    let allTabs = [];
    let visibleTabs = [];
    let cursor = 0;
    let pendingG = false;
    let pendingGTimer = null;
    let pendingD = false;
    let pendingDTimer = null;
    let pendingCount = "";
    let buffer = null; // { kind: "yank" | "cut", tabId?, url, title, pasted? }
    let pendingCloseTabId = null;
    let flashingTabId = null;
    let keepOpenAfterActivate = false;
    let relativeNumbersEnabled = false;
    let destroyed = false;
    let searchMode = false;
    let searchKind = "fuzzy"; // "fuzzy" | "regex" — kind of the search bar currently being typed into
    let committedQuery = "";
    let committedKind = "fuzzy"; // kind of the currently-active committed filter
    let matchIds = null; // Set<tabId> of current matches, or null when no filter is active
    let matchRanges = null; // Map<tabId, {title: [[s,e],...], url: [[s,e],...]}> — regex mode only
    let regexError = false;
    let selectedIds = new Set();

    chrome.storage.local.get(KEEP_OPEN_KEY).then((result) => {
      keepOpenAfterActivate = !!result[KEEP_OPEN_KEY];
    });
    chrome.storage.local.get(RELATIVE_NUMBERS_KEY).then((result) => {
      relativeNumbersEnabled = !!result[RELATIVE_NUMBERS_KEY];
      renderList();
    });
    chrome.storage.local.get(RELATIVE_NUMBER_COLOR_KEY).then((result) => {
      const color = result[RELATIVE_NUMBER_COLOR_KEY] || DEFAULT_RELATIVE_NUMBER_COLOR;
      container.style.setProperty("--vimscope-relative-number-color", color);
    });

    setHTML(
      container,
      `
      <div class="status">Vimscope — ${escapeHtml(mode)} — loading…</div>
      <div class="search-bar" style="display:none">
        <span class="search-prefix">/</span>
        <input class="search-input" type="text" autocomplete="off" spellcheck="false" />
      </div>
      <div class="list"></div>
    `
    );
    const statusEl = container.querySelector(".status");
    const searchBarEl = container.querySelector(".search-bar");
    const searchPrefixEl = container.querySelector(".search-prefix");
    const searchInputEl = container.querySelector(".search-input");
    const listEl = container.querySelector(".list");

    // Fuzzy (/) narrows the visible list to matches, fzf-style — re-sorted
    // by score, cursor jumps to the best match. Regex (?) is the vim-style
    // complement: it does NOT narrow anything — the full list stays as-is,
    // matches are just marked (matchIds) so n/N can jump between them and
    // rows can be highlighted, mirroring real vim /pattern search instead
    // of a fuzzy-finder filter.
    function applySearch(query, kind) {
      regexError = false;
      matchRanges = null;
      if (!query) {
        visibleTabs = allTabs;
        matchIds = null;
        return;
      }

      if (kind === "regex") {
        visibleTabs = allTabs;
        const testRe = compileRegex(query, "i");
        if (!testRe) {
          regexError = true;
          matchIds = new Set();
          return;
        }
        matchIds = new Set();
        matchRanges = new Map();
        for (const t of allTabs) {
          const title = t.title || "";
          const url = t.url || "";
          if (!testRe.test(`${title} ${url}`)) continue;
          matchIds.add(t.id);
          matchRanges.set(t.id, {
            title: findMatchRanges(compileRegex(query, "gi"), title),
            url: findMatchRanges(compileRegex(query, "gi"), url)
          });
        }
        return;
      }

      const scored = [];
      for (const tab of allTabs) {
        const score = fuzzyScore(query, `${tab.title || ""} ${tab.url || ""}`);
        if (score !== null) scored.push({ tab, score });
      }
      scored.sort((a, b) => b.score - a.score);
      visibleTabs = scored.map((s) => s.tab);
      matchIds = new Set(visibleTabs.map((t) => t.id));
    }

    function renderList() {
      if (!visibleTabs.length) {
        setHTML(listEl, `<div class="empty">No tabs</div>`);
      } else {
        setHTML(
          listEl,
          visibleTabs
            .map((tab, index) => {
              const favicon = tab.favIconUrl
                ? `<img class="favicon" src="${escapeHtml(tab.favIconUrl)}" />`
                : `<span class="favicon favicon-placeholder"></span>`;
              // Reflects whichever kind is CURRENTLY active — the kind being typed
              // (searchMode) if a search bar is open, otherwise the committed one.
              // Using committedKind alone here was the bug: it doesn't update until
              // Enter is pressed, so live typing never got highlighted the first time
              // you searched (only once a regex search had already been committed
              // before, from an earlier session in the picker).
              const regexActive = (searchMode ? searchKind : committedKind) === "regex";
              const isMatch = regexActive && matchIds && matchIds.has(tab.id);

              const classes = ["row"];
              if (index === cursor) classes.push("active");
              if (pendingCloseTabId === tab.id) classes.push("pending");
              if (buffer?.kind === "cut" && buffer.tabId === tab.id) classes.push("cut");
              if (flashingTabId === tab.id) classes.push("flash");
              if (tab.active) classes.push("current-tab");
              if (selectedIds.has(tab.id)) classes.push("selected");
              if (isMatch) classes.push("match");

              const relativeHtml = relativeNumbersEnabled
                ? `<span class="rownum relative">${Math.abs(index - cursor)}</span>`
                : "";

              const markers = [];
              if (pendingCloseTabId === tab.id) markers.push("pending close — pick a replacement, or p/P to move");
              if (buffer?.kind === "cut" && buffer.tabId === tab.id) markers.push("cut");
              const markerHtml = markers.length
                ? `<span class="marker">${escapeHtml(markers.join(" · "))}</span>`
                : "";

              const ranges = isMatch && matchRanges ? matchRanges.get(tab.id) : null;
              const titleText = tab.title || tab.url;
              const titleHtml = ranges
                ? highlightRanges(titleText, tab.title ? ranges.title : ranges.url)
                : escapeHtml(titleText);
              const urlHtml = ranges ? highlightRanges(tab.url, ranges.url) : escapeHtml(tab.url);

              return `
              <div class="${classes.join(" ")}" data-index="${index}">
                ${relativeHtml}
                <span class="rownum">${index + 1}</span>
                <span class="current-indicator">${tab.active ? "●" : ""}</span>
                ${favicon}
                <span class="title">${titleHtml}</span>
                <span class="url">${urlHtml}</span>
                ${markerHtml}
              </div>
            `;
            })
            .join("")
        );
      }

      let filterLabel = "";
      if (searchMode) {
        if (searchKind === "regex" && regexError) {
          filterLabel = " — invalid regex";
        } else {
          const n = matchIds ? matchIds.size : visibleTabs.length;
          filterLabel = ` — ${n} match${n === 1 ? "" : "es"}`;
        }
      } else if (committedQuery) {
        const prefix = committedKind === "regex" ? "?" : "/";
        const n = matchIds ? matchIds.size : visibleTabs.length;
        filterLabel = ` — filter ${prefix}${committedQuery} (${n} match${n === 1 ? "" : "es"})`;
      }
      const selectionLabel = selectedIds.size > 0 ? ` — ${selectedIds.size} selected` : "";
      const bufferLabel = buffer ? ` — buffer: ${buffer.kind}` : "";
      const pendingLabel = pendingCloseTabId != null ? " — pending close (pick a replacement, or p/P to move)" : "";
      statusEl.textContent = `Vimscope — ${mode} — ${allTabs.length} tab${
        allTabs.length === 1 ? "" : "s"
      }${filterLabel}${selectionLabel}${bufferLabel}${pendingLabel}`;
      listEl.querySelector('[data-index="' + cursor + '"]')?.scrollIntoView({ block: "nearest" });
    }

    function moveCursor(delta) {
      if (!visibleTabs.length) return;
      cursor = Math.max(0, Math.min(visibleTabs.length - 1, cursor + delta));
      renderList();
    }

    function jumpTop() {
      if (!visibleTabs.length) return;
      cursor = 0;
      renderList();
    }

    function jumpBottom() {
      if (!visibleTabs.length) return;
      cursor = visibleTabs.length - 1;
      renderList();
    }

    function jumpToRowNumber(n) {
      if (!visibleTabs.length) return;
      cursor = Math.max(0, Math.min(visibleTabs.length - 1, n - 1));
      renderList();
    }

    function jumpToActiveTab() {
      const idx = visibleTabs.findIndex((t) => t.active);
      if (idx < 0) return;
      cursor = idx;
      renderList();
    }

    // Cycles the cursor among matchIds specifically (skipping non-matching
    // rows), with wraparound — this is what makes n/N meaningfully distinct
    // from j/k, and is essential for regex mode, where the list isn't
    // narrowed at all so most rows aren't matches. Falls back to plain
    // wraparound-cycle-everything when no filter is active.
    function cycleMatch(direction) {
      if (!visibleTabs.length) return;
      const n = visibleTabs.length;
      if (matchIds && matchIds.size > 0) {
        for (let i = 1; i <= n; i++) {
          const idx = (((cursor + direction * i) % n) + n) % n;
          if (matchIds.has(visibleTabs[idx].id)) {
            cursor = idx;
            renderList();
            return;
          }
        }
        return;
      }
      cursor = ((cursor + direction) % n + n) % n;
      renderList();
    }

    // Used right after committing a regex (?) search: jump to the nearest
    // match starting from (and including) the current cursor position,
    // mirroring vim's own /pattern<Enter> behavior. Unlike n/N (which always
    // move to the NEXT one), this stays put if the cursor is already sitting
    // on a match.
    function jumpToNearestMatch() {
      if (!visibleTabs.length || !matchIds || matchIds.size === 0) return;
      if (visibleTabs[cursor] && matchIds.has(visibleTabs[cursor].id)) {
        renderList();
        return;
      }
      for (let i = 1; i <= visibleTabs.length; i++) {
        const idx = (cursor + i) % visibleTabs.length;
        if (matchIds.has(visibleTabs[idx].id)) {
          cursor = idx;
          break;
        }
      }
      renderList();
    }

    function refresh(opts = {}) {
      const preferTabId = "preferTabId" in opts ? opts.preferTabId : visibleTabs[cursor]?.id ?? null;
      chrome.runtime.sendMessage({ type: "vimscope:get_tabs", windowId }, (response) => {
        if (destroyed) return;
        allTabs = response?.tabs || [];
        const liveIds = new Set(allTabs.map((t) => t.id));
        for (const id of selectedIds) {
          if (!liveIds.has(id)) selectedIds.delete(id);
        }
        applySearch(committedQuery, committedKind);
        if (preferTabId != null) {
          const idx = visibleTabs.findIndex((t) => t.id === preferTabId);
          cursor = idx >= 0 ? idx : Math.min(cursor, Math.max(0, visibleTabs.length - 1));
        } else {
          cursor = Math.min(cursor, Math.max(0, visibleTabs.length - 1));
        }
        renderList();
      });
    }

    function flashRow(tabId) {
      flashingTabId = tabId;
      renderList();
      setTimeout(() => {
        if (destroyed) return;
        if (flashingTabId === tabId) {
          flashingTabId = null;
          renderList();
        }
      }, FLASH_MS);
    }

    // Closes an unpasted cut tab (a plain dd/x on a non-active row that was
    // never resolved by p/P) before actually invoking onRequestClose. A cut
    // that WAS pasted at least once (buffer.pasted) is left alone — it was
    // successfully relocated, not abandoned. The active-tab-of-launch-window
    // exception resolves its own buffer explicitly before ever reaching this
    // (see activateCursor/closeOrClearState), so this never double-handles it.
    function finalizeAndClose() {
      if (buffer?.kind === "cut" && !buffer.pasted) {
        const tabId = buffer.tabId;
        buffer = null;
        chrome.runtime.sendMessage({ type: "vimscope:close_tab", tabId }, () => onRequestClose());
        return;
      }
      onRequestClose();
    }

    function clearCommittedFilter() {
      const preferTabId = visibleTabs[cursor]?.id ?? null;
      committedQuery = "";
      committedKind = "fuzzy";
      applySearch("", committedKind);
      const idx = preferTabId != null ? visibleTabs.findIndex((t) => t.id === preferTabId) : -1;
      cursor = idx >= 0 ? idx : 0;
      renderList();
    }

    function closeOrClearState() {
      if (pendingCloseTabId != null) {
        if (buffer?.tabId === pendingCloseTabId) buffer = null;
        pendingCloseTabId = null;
        renderList();
        return;
      }
      if (selectedIds.size > 0 || committedQuery !== "") {
        selectedIds.clear();
        clearCommittedFilter();
        return;
      }
      finalizeAndClose();
    }

    function activateCursor() {
      const target = visibleTabs[cursor];
      if (!target) return;

      if (pendingCloseTabId != null) {
        const closingId = pendingCloseTabId;

        if (target.id === closingId) {
          if (visibleTabs.length === 1) {
            chrome.runtime.sendMessage(
              {
                type: "vimscope:finalize_pending_close",
                closeTabId: closingId,
                windowId,
                replacementTabId: null,
                reopen: keepOpenAfterActivate,
                mode,
                displayType
              },
              () => {
                pendingCloseTabId = null;
                if (buffer?.tabId === closingId) buffer = null;
                finalizeAndClose();
              }
            );
            return;
          }
          // Re-picked the tab that's already pending-close as its own "replacement" — cancel.
          pendingCloseTabId = null;
          if (buffer?.tabId === closingId) buffer = null;
          finalizeAndClose();
          return;
        }

        chrome.runtime.sendMessage(
          {
            type: "vimscope:finalize_pending_close",
            closeTabId: closingId,
            windowId,
            replacementTabId: target.id,
            reopen: keepOpenAfterActivate,
            mode,
            displayType
          },
          () => {
            pendingCloseTabId = null;
            if (buffer?.tabId === closingId) buffer = null;
            finalizeAndClose();
          }
        );
        return;
      }

      chrome.runtime.sendMessage(
        {
          type: "vimscope:activate_tab",
          tabId: target.id,
          windowId: target.windowId,
          reopen: keepOpenAfterActivate,
          mode,
          displayType
        },
        () => {
          // Navigated TO a tab that was sitting in the cut buffer — keep it, don't delete it.
          if (buffer?.kind === "cut" && buffer.tabId === target.id) buffer = null;
          finalizeAndClose();
        }
      );
    }

    function handleYank() {
      const tab = visibleTabs[cursor];
      if (!tab) return;
      buffer = { kind: "yank", url: tab.url, title: tab.title };
      navigator.clipboard?.writeText(tab.url).catch(() => {});
      flashRow(tab.id);
    }

    function handleDD() {
      const tab = visibleTabs[cursor];
      if (!tab) return;
      buffer = { kind: "cut", tabId: tab.id, url: tab.url, title: tab.title, pasted: false };
      if (tab.active) pendingCloseTabId = tab.id;
      renderList();
    }

    function handleX() {
      const tab = visibleTabs[cursor];
      if (!tab) return;
      if (tab.active) {
        buffer = { kind: "cut", tabId: tab.id, url: tab.url, title: tab.title, pasted: false };
        pendingCloseTabId = tab.id;
        renderList();
        return;
      }
      chrome.runtime.sendMessage({ type: "vimscope:close_tab", tabId: tab.id }, () => {
        if (buffer?.kind === "cut" && buffer.tabId === tab.id) buffer = null;
        refresh({ preferTabId: null });
      });
    }

    function handlePaste(placement) {
      if (!buffer) return;
      const target = visibleTabs[cursor];

      if (buffer.kind === "yank") {
        const index = target ? (placement === "before" ? target.index : target.index + 1) : allTabs.length;
        chrome.runtime.sendMessage(
          { type: "vimscope:create_tab", url: buffer.url, index, windowId },
          (response) => refresh({ preferTabId: response?.tab?.id ?? null })
        );
        return;
      }

      if (buffer.kind === "cut") {
        if (target && target.id === buffer.tabId) return; // can't paste a tab onto its own row
        const cutTabId = buffer.tabId;
        chrome.runtime.sendMessage(
          { type: "vimscope:move_tab", tabId: cutTabId, targetTabId: target?.id ?? null, placement },
          () => {
            if (pendingCloseTabId === cutTabId) pendingCloseTabId = null; // resolved as "moved", not "closed"
            if (buffer && buffer.tabId === cutTabId) buffer.pasted = true;
            refresh({ preferTabId: cutTabId });
          }
        );
      }
    }

    function undo() {
      chrome.runtime.sendMessage({ type: "vimscope:undo" }, () => {
        refresh();
        // A just-recreated tab's title/favicon aren't populated until its page
        // finishes loading; a short follow-up refresh picks them up without
        // requiring a second manual undo press to "see" it.
        setTimeout(() => {
          if (!destroyed) refresh();
        }, 400);
      });
    }

    function redo() {
      chrome.runtime.sendMessage({ type: "vimscope:redo" }, () => {
        refresh();
        setTimeout(() => {
          if (!destroyed) refresh();
        }, 400);
      });
    }

    function enterSearch(kind) {
      searchMode = true;
      searchKind = kind;
      searchPrefixEl.textContent = kind === "regex" ? "?" : "/";
      searchInputEl.value = committedKind === kind ? committedQuery : "";
      searchBarEl.style.display = "flex";
      applySearch(searchInputEl.value, searchKind);
      if (searchKind === "fuzzy") cursor = 0;
      renderList();
      searchInputEl.focus();
    }

    function exitSearch() {
      searchMode = false;
      searchBarEl.style.display = "none";
      container.focus();
    }

    function onSearchInput() {
      applySearch(searchInputEl.value, searchKind);
      if (searchKind === "fuzzy") cursor = 0;
      renderList();
    }

    function commitSearch() {
      committedQuery = searchInputEl.value;
      committedKind = searchKind;
      exitSearch();
      applySearch(committedQuery, committedKind);
      if (committedKind === "regex") {
        jumpToNearestMatch();
      } else {
        cursor = 0;
        renderList();
      }
    }

    function cancelSearch() {
      exitSearch();
      applySearch(committedQuery, committedKind);
      renderList();
    }

    function selectAllVisible() {
      if (!committedQuery) return; // per spec: only meaningful with an active filter
      const ids = matchIds || new Set(visibleTabs.map((t) => t.id));
      for (const id of ids) selectedIds.add(id);
      renderList();
    }

    function handleSearchInputKey(event) {
      event.stopPropagation();
      if (event.key === "Enter") {
        event.preventDefault();
        commitSearch();
      } else if (event.key === "Escape") {
        event.preventDefault();
        cancelSearch();
      }
    }

    function handleKey(event) {
      event.stopPropagation();

      if (pendingG) {
        pendingG = false;
        clearTimeout(pendingGTimer);
        if (event.key === "g") {
          event.preventDefault();
          jumpTop();
        }
        return;
      }

      if (pendingD) {
        pendingD = false;
        clearTimeout(pendingDTimer);
        if (event.key === "d") {
          event.preventDefault();
          handleDD();
        }
        return;
      }

      if (/^[1-9]$/.test(event.key) || (pendingCount !== "" && event.key === "0")) {
        event.preventDefault();
        pendingCount += event.key;
        return;
      }
      const hadExplicitCount = pendingCount !== "";
      const count = hadExplicitCount ? Math.max(1, parseInt(pendingCount, 10)) : 1;
      pendingCount = "";

      if (event.ctrlKey && event.key === "d") {
        event.preventDefault();
        moveCursor(10);
        return;
      }
      if (event.ctrlKey && event.key === "u") {
        event.preventDefault();
        moveCursor(-10);
        return;
      }
      if (event.ctrlKey && event.key === "r") {
        event.preventDefault();
        redo();
        return;
      }
      if (event.ctrlKey && event.key === "a") {
        event.preventDefault();
        selectAllVisible();
        return;
      }

      switch (event.key) {
        case "j":
          event.preventDefault();
          moveCursor(count);
          break;
        case "k":
          event.preventDefault();
          moveCursor(-count);
          break;
        case "g":
          event.preventDefault();
          if (hadExplicitCount) {
            jumpToRowNumber(count);
          } else {
            pendingG = true;
            pendingGTimer = setTimeout(() => {
              pendingG = false;
            }, CHORD_TIMEOUT_MS);
          }
          break;
        case "G":
          event.preventDefault();
          if (hadExplicitCount) {
            jumpToRowNumber(count);
          } else {
            jumpBottom();
          }
          break;
        case "d":
          event.preventDefault();
          pendingD = true;
          pendingDTimer = setTimeout(() => {
            pendingD = false;
          }, CHORD_TIMEOUT_MS);
          break;
        case "x":
          event.preventDefault();
          handleX();
          break;
        case "y":
          event.preventDefault();
          handleYank();
          break;
        case "p":
          event.preventDefault();
          handlePaste("after");
          break;
        case "P":
          event.preventDefault();
          handlePaste("before");
          break;
        case "-":
          event.preventDefault();
          jumpToActiveTab();
          break;
        case "/":
          event.preventDefault();
          enterSearch("fuzzy");
          break;
        case "?":
          event.preventDefault();
          enterSearch("regex");
          break;
        case "n":
          event.preventDefault();
          cycleMatch(1);
          break;
        case "N":
          event.preventDefault();
          cycleMatch(-1);
          break;
        case "u":
          event.preventDefault();
          undo();
          break;
        case "Enter":
        case "l":
          event.preventDefault();
          activateCursor();
          break;
        case "Escape":
          event.preventDefault();
          closeOrClearState();
          break;
        case "q":
          event.preventDefault();
          closeOrClearState();
          break;
      }
    }

    function initialLoad(startOnActive) {
      chrome.runtime.sendMessage({ type: "vimscope:get_tabs", windowId }, (response) => {
        if (destroyed) return;
        allTabs = response?.tabs || [];
        applySearch(committedQuery, committedKind);
        if (startOnActive) {
          const idx = visibleTabs.findIndex((t) => t.active);
          cursor = idx >= 0 ? idx : 0;
        } else {
          cursor = 0;
        }
        renderList();
        if (startInSearch) enterSearch("fuzzy");
      });
    }

    function load() {
      if (mode !== "tabs") {
        statusEl.textContent = `Vimscope — ${mode} — not implemented yet`;
        setHTML(listEl, `<div class="empty">Bookmarks mode is coming in a later build step.</div>`);
        return;
      }
      chrome.storage.local.get(CURSOR_START_KEY).then((result) => {
        if (destroyed) return;
        const startOnActive = CURSOR_START_KEY in result ? !!result[CURSOR_START_KEY] : true;
        initialLoad(startOnActive);
      });
    }

    container.addEventListener("keydown", handleKey);
    searchInputEl.addEventListener("keydown", handleSearchInputKey);
    searchInputEl.addEventListener("input", onSearchInput);
    load();

    return {
      focus() {
        container.focus();
      },
      destroy() {
        destroyed = true;
        clearTimeout(pendingGTimer);
        clearTimeout(pendingDTimer);
        container.removeEventListener("keydown", handleKey);
        searchInputEl.removeEventListener("keydown", handleSearchInputKey);
        searchInputEl.removeEventListener("input", onSearchInput);
      }
    };
  }

  return { createPicker, setHTML };
})();
