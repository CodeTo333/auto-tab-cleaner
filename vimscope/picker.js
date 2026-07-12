window.VimscopePicker = (function () {
  const GG_TIMEOUT_MS = 600;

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
            return `
              <div class="row${index === cursor ? " active" : ""}" data-index="${index}">
                ${favicon}
                <span class="title">${escapeHtml(tab.title || tab.url)}</span>
                <span class="url">${escapeHtml(tab.url)}</span>
              </div>
            `;
          })
          .join("");
      }
      statusEl.textContent = `Vimscope — ${mode} — ${tabs.length} tab${tabs.length === 1 ? "" : "s"}`;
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

    function activateCursor() {
      const tab = tabs[cursor];
      if (!tab) return;
      chrome.runtime.sendMessage(
        { type: "vimscope:activate_tab", tabId: tab.id, windowId: tab.windowId },
        () => onRequestClose()
      );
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
          }, GG_TIMEOUT_MS);
          break;
        case "G":
          event.preventDefault();
          jumpBottom();
          break;
        case "Enter":
        case "l":
          event.preventDefault();
          activateCursor();
          break;
        case "Escape":
          event.preventDefault();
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
      chrome.runtime.sendMessage({ type: "vimscope:get_tabs", windowId }, (response) => {
        tabs = response?.tabs || [];
        cursor = 0;
        renderList();
      });
    }

    container.addEventListener("keydown", handleKey);
    load();

    return {
      focus() {
        container.focus();
      },
      destroy() {
        clearTimeout(pendingGTimer);
        container.removeEventListener("keydown", handleKey);
      }
    };
  }

  return { createPicker };
})();
