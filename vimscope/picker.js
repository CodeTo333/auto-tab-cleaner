window.VimscopePicker = (function () {
  const CHORD_TIMEOUT_MS = 600;

  function escapeHtml(value) {
    const div = document.createElement("div");
    div.textContent = value == null ? "" : String(value);
    return div.innerHTML.replace(/"/g, "&quot;");
  }

  function createPicker({ container, mode, windowId, onRequestClose }) {
    let tabs = [];
    let cursor = 0;
    let pendingG = false;
    let pendingGTimer = null;
    let pendingD = false;
    let pendingDTimer = null;
    let buffer = null; // { kind: "yank" | "cut", tabId?, url, title }
    let pendingCloseTabId = null;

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
            const marker =
              pendingCloseTabId === tab.id
                ? `<span class="marker">pending close — pick a replacement</span>`
                : buffer?.kind === "cut" && buffer.tabId === tab.id
                ? `<span class="marker">cut</span>`
                : "";
            return `
              <div class="${classes.join(" ")}" data-index="${index}">
                ${favicon}
                <span class="title">${escapeHtml(tab.title || tab.url)}</span>
                <span class="url">${escapeHtml(tab.url)}</span>
                ${marker}
              </div>
            `;
          })
          .join("");
      }
      const bufferLabel = buffer ? ` — buffer: ${buffer.kind}` : "";
      const pendingLabel = pendingCloseTabId != null ? " — pending close (pick a replacement)" : "";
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

    function refresh(opts = {}) {
      const preferTabId = "preferTabId" in opts ? opts.preferTabId : tabs[cursor]?.id ?? null;
      chrome.runtime.sendMessage({ type: "vimscope:get_tabs", windowId }, (response) => {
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

    function activateCursor() {
      const target = tabs[cursor];
      if (!target) return;

      if (pendingCloseTabId != null) {
        if (target.id === pendingCloseTabId) {
          if (tabs.length === 1) {
            // Empty-list fallback: nothing else to switch to. Create a stand-in tab, then
            // finalize the close. Interim: opens the browser's default new tab; step 12
            // (blank.html + picker auto-reopen) replaces this with the real design.
            chrome.runtime.sendMessage(
              { type: "vimscope:create_tab", windowId, index: target.index + 1 },
              () => {
                chrome.runtime.sendMessage({ type: "vimscope:close_tab", tabId: pendingCloseTabId }, () => {
                  pendingCloseTabId = null;
                  onRequestClose();
                });
              }
            );
            return;
          }
          // Re-picked the tab that's already pending-close as its own "replacement" — cancel.
          pendingCloseTabId = null;
          onRequestClose();
          return;
        }

        chrome.runtime.sendMessage(
          { type: "vimscope:activate_tab", tabId: target.id, windowId: target.windowId },
          () => {
            chrome.runtime.sendMessage({ type: "vimscope:close_tab", tabId: pendingCloseTabId }, () => {
              pendingCloseTabId = null;
              onRequestClose();
            });
          }
        );
        return;
      }

      chrome.runtime.sendMessage(
        { type: "vimscope:activate_tab", tabId: target.id, windowId: target.windowId },
        () => onRequestClose()
      );
    }

    function handleYank() {
      const tab = tabs[cursor];
      if (!tab) return;
      buffer = { kind: "yank", url: tab.url, title: tab.title };
      navigator.clipboard?.writeText(tab.url).catch(() => {});
      renderList();
    }

    function handleDD() {
      const tab = tabs[cursor];
      if (!tab) return;
      if (tab.active) {
        pendingCloseTabId = tab.id;
        renderList();
        return;
      }
      buffer = { kind: "cut", tabId: tab.id, url: tab.url, title: tab.title };
      renderList();
    }

    function handleX() {
      const tab = tabs[cursor];
      if (!tab) return;
      if (tab.active) {
        pendingCloseTabId = tab.id;
        renderList();
        return;
      }
      chrome.runtime.sendMessage({ type: "vimscope:close_tab", tabId: tab.id }, () => {
        if (buffer?.kind === "cut" && buffer.tabId === tab.id) buffer = null;
        refresh({ preferTabId: null });
      });
    }

    function handlePaste() {
      if (!buffer) return;
      const target = tabs[cursor];

      if (buffer.kind === "yank") {
        const index = target ? target.index + 1 : tabs.length;
        chrome.runtime.sendMessage(
          { type: "vimscope:create_tab", url: buffer.url, index, windowId },
          (response) => refresh({ preferTabId: response?.tab?.id ?? null })
        );
      } else if (buffer.kind === "cut") {
        const index = target ? target.index : tabs.length;
        chrome.runtime.sendMessage(
          { type: "vimscope:move_tab", tabId: buffer.tabId, toIndex: index },
          () => refresh({ preferTabId: buffer.tabId })
        );
      }
    }

    function undo() {
      chrome.runtime.sendMessage({ type: "vimscope:undo" }, () => refresh());
    }

    function redo() {
      chrome.runtime.sendMessage({ type: "vimscope:redo" }, () => refresh());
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
          moveCursor(1);
          break;
        case "k":
          event.preventDefault();
          moveCursor(-1);
          break;
        case "g":
          event.preventDefault();
          pendingG = true;
          pendingGTimer = setTimeout(() => {
            pendingG = false;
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
          handlePaste();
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
          if (pendingCloseTabId != null) {
            pendingCloseTabId = null;
            renderList();
            return;
          }
          onRequestClose();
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
        clearTimeout(pendingGTimer);
        clearTimeout(pendingDTimer);
        container.removeEventListener("keydown", handleKey);
      }
    };
  }

  return { createPicker };
})();
