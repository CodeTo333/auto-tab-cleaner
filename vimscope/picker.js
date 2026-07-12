window.VimscopePicker = (function () {
  const CHORD_TIMEOUT_MS = 600;
  const FLASH_MS = 350;
  const KEEP_OPEN_KEY = "vimscopeKeepOpenAfterActivate";

  function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = value == null ? "" : String(value);
    return div.innerHTML.replace(/"/g, "&quot;");
  }

  function createPicker({ container, mode, windowId, onRequestClose }) {
    let tabs = [];
    let cursor = 0;
    let pendingG = false;
    let pendingGBuffer = "";
    let pendingGTimer = null;
    let pendingD = false;
    let pendingDTimer = null;
    let pendingCount = "";
    let buffer = null; // { kind: "yank" | "cut", tabId?, url, title }
    let pendingCloseTabId = null;
    let flashingTabId = null;
    let keepOpenAfterActivate = false;
    let destroyed = false;

    chrome.storage.local.get(KEEP_OPEN_KEY).then((result) => {
      keepOpenAfterActivate = !!result[KEEP_OPEN_KEY];
    });

    container.innerHTML = `
      <div class="status">Vimscope — ${escapeHtml(mode)} — loading…</div>
      <div class="list"></div>
    `;
    const statusEl = container.querySelector(".status");
    const listEl = container.querySelector(".list");

    function renderList() {
      if (!tabs.length) {
        listEl.innerHTML = `<div class="empty">No tabs</div>`;
      } else {
        listEl.innerHTML = tabs
          .map((tab, index) => {
            const favicon = tab.favIconUrl
              ? `<img class="favicon" src="${escapeHtml(tab.favIconUrl)}" />`
              : `<span class="favicon favicon-placeholder"></span>`;
            const classes = ["row"];
            if (index === cursor) classes.push("active");
            if (pendingCloseTabId === tab.id) classes.push("pending");
            if (buffer?.kind === "cut" && buffer.tabId === tab.id) classes.push("cut");
            if (flashingTabId === tab.id) classes.push("flash");
            const markers = [];
            if (pendingCloseTabId === tab.id) markers.push("pending close — pick a replacement, or p/P to move");
            if (buffer?.kind === "cut" && buffer.tabId === tab.id) markers.push("cut");
            const markerHtml = markers.length
              ? `<span class="marker">${escapeHtml(markers.join(" · "))}</span>`
              : "";
            return `
              <div class="${classes.join(" ")}" data-index="${index}">
                <span class="rownum">${index + 1}</span>
                ${favicon}
                <span class="title">${escapeHtml(tab.title || tab.url)}</span>
                <span class="url">${escapeHtml(tab.url)}</span>
                ${markerHtml}
              </div>
            `;
          })
          .join("");
      }
      const bufferLabel = buffer ? ` — buffer: ${buffer.kind}` : "";
      const pendingLabel = pendingCloseTabId != null ? " — pending close (pick a replacement, or p/P to move)" : "";
      statusEl.textContent = `Vimscope — ${mode} — ${tabs.length} tab${tabs.length === 1 ? "" : "s"}${bufferLabel}${pendingLabel}`;
      listEl.querySelector('[data-index="' + cursor + '"]')?.scrollIntoView({ block: "nearest" });
    }

    function moveCursor(delta) {
      if (!tabs.length) return;
      cursor = Math.max(0, Math.min(tabs.length - 1, cursor + delta));
      renderList();
    }

    function jumpTop() {
      if (!tabs.length) return;
      cursor = 0;
      renderList();
    }

    function jumpBottom() {
      if (!tabs.length) return;
      cursor = tabs.length - 1;
      renderList();
    }

    function jumpToRowNumber(n) {
      if (!tabs.length) return;
      cursor = Math.max(0, Math.min(tabs.length - 1, n - 1));
      renderList();
    }

    function refresh(opts = {}) {
      const preferTabId = "preferTabId" in opts ? opts.preferTabId : tabs[cursor]?.id ?? null;
      chrome.runtime.sendMessage({ type: "vimscope:get_tabs", windowId }, (response) => {
        if (destroyed) return;
        tabs = response?.tabs || [];
        if (preferTabId != null) {
          const idx = tabs.findIndex((t) => t.id === preferTabId);
          cursor = idx >= 0 ? idx : Math.min(cursor, Math.max(0, tabs.length - 1));
        } else {
          cursor = Math.min(cursor, Math.max(0, tabs.length - 1));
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

    function closeOrClearState() {
      if (pendingCloseTabId != null) {
        pendingCloseTabId = null;
        renderList();
        return;
      }
      onRequestClose();
    }

    function activateCursor() {
      const target = tabs[cursor];
      if (!target) return;

      if (pendingCloseTabId != null) {
        const closingId = pendingCloseTabId;

        if (target.id === closingId) {
          if (tabs.length === 1) {
            chrome.runtime.sendMessage(
              {
                type: "vimscope:finalize_pending_close",
                closeTabId: closingId,
                windowId,
                replacementTabId: null,
                reopen: keepOpenAfterActivate,
                mode
              },
              () => {
                pendingCloseTabId = null;
                if (buffer?.tabId === closingId) buffer = null;
                onRequestClose();
              }
            );
            return;
          }
          // Re-picked the tab that's already pending-close as its own "replacement" — cancel.
          pendingCloseTabId = null;
          if (buffer?.tabId === closingId) buffer = null;
          onRequestClose();
          return;
        }

        chrome.runtime.sendMessage(
          {
            type: "vimscope:finalize_pending_close",
            closeTabId: closingId,
            windowId,
            replacementTabId: target.id,
            reopen: keepOpenAfterActivate,
            mode
          },
          () => {
            pendingCloseTabId = null;
            if (buffer?.tabId === closingId) buffer = null;
            onRequestClose();
          }
        );
        return;
      }

      chrome.runtime.sendMessage(
        { type: "vimscope:activate_tab", tabId: target.id, windowId: target.windowId, reopen: keepOpenAfterActivate, mode },
        () => onRequestClose()
      );
    }

    function handleYank() {
      const tab = tabs[cursor];
      if (!tab) return;
      buffer = { kind: "yank", url: tab.url, title: tab.title };
      navigator.clipboard?.writeText(tab.url).catch(() => {});
      flashRow(tab.id);
    }

    function handleDD() {
      const tab = tabs[cursor];
      if (!tab) return;
      buffer = { kind: "cut", tabId: tab.id, url: tab.url, title: tab.title };
      if (tab.active) pendingCloseTabId = tab.id;
      renderList();
    }

    function handleX() {
      const tab = tabs[cursor];
      if (!tab) return;
      if (tab.active) {
        buffer = { kind: "cut", tabId: tab.id, url: tab.url, title: tab.title };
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
      const target = tabs[cursor];

      if (buffer.kind === "yank") {
        const index = target ? (placement === "before" ? target.index : target.index + 1) : tabs.length;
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

    function handleKey(event) {
      event.stopPropagation();

      if (pendingG) {
        if (event.key === "g" && pendingGBuffer === "") {
          event.preventDefault();
          pendingG = false;
          clearTimeout(pendingGTimer);
          jumpTop();
          return;
        }
        if (/^[0-9]$/.test(event.key)) {
          event.preventDefault();
          pendingGBuffer += event.key;
          clearTimeout(pendingGTimer);
          pendingGTimer = setTimeout(() => {
            pendingG = false;
            if (pendingGBuffer !== "") {
              const n = parseInt(pendingGBuffer, 10);
              pendingGBuffer = "";
              jumpToRowNumber(n);
            }
          }, CHORD_TIMEOUT_MS);
          return;
        }
        pendingG = false;
        clearTimeout(pendingGTimer);
        if (pendingGBuffer !== "") {
          event.preventDefault();
          const n = parseInt(pendingGBuffer, 10);
          pendingGBuffer = "";
          jumpToRowNumber(n);
          return;
        }
        // Plain 'g' cancelled by an unrelated key with no digits typed — let that key fall through.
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
      const count = pendingCount === "" ? 1 : Math.max(1, parseInt(pendingCount, 10));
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
          pendingG = true;
          pendingGBuffer = "";
          pendingGTimer = setTimeout(() => {
            pendingG = false;
            pendingGBuffer = "";
          }, CHORD_TIMEOUT_MS);
          break;
        case "G":
          event.preventDefault();
          jumpBottom();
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

    function load() {
      if (mode !== "tabs") {
        statusEl.textContent = `Vimscope — ${mode} — not implemented yet`;
        listEl.innerHTML = `<div class="empty">Bookmarks mode is coming in a later build step.</div>`;
        return;
      }
      refresh({ preferTabId: null });
    }

    container.addEventListener("keydown", handleKey);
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
      }
    };
  }

  return { createPicker };
})();
