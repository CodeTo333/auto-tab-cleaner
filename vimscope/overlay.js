(function () {
  if (window.__vimscopeOverlay) {
    return;
  }

  function build() {
    const host = document.createElement("div");
    host.id = "vimscope-overlay-host";
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.inset = "0";
    host.style.zIndex = "2147483647";
    host.style.display = "none";

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        .backdrop {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.45);
          display: flex;
          align-items: center;
          justify-content: center;
          font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
          font-size: 14px;
        }
        .card {
          width: 640px;
          max-width: 90vw;
          height: 420px;
          max-height: 80vh;
          background: #1e1e2e;
          color: #cdd6f4;
          border-radius: 8px;
          box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
          padding: 12px;
          box-sizing: border-box;
          outline: none;
        }
      </style>
      <div class="backdrop">
        <div class="card" tabindex="-1"><div class="body">Loading…</div></div>
      </div>
    `;

    document.documentElement.appendChild(host);

    const backdrop = shadow.querySelector(".backdrop");
    const card = shadow.querySelector(".card");
    const body = shadow.querySelector(".body");

    let currentMode = null;

    function isOpen() {
      return host.style.display !== "none";
    }

    function render(mode) {
      currentMode = mode;
      body.textContent = `Vimscope skeleton loaded — mode: ${mode}`;
    }

    function open(mode) {
      render(mode);
      host.style.display = "block";
      card.focus();
    }

    function close() {
      host.style.display = "none";
    }

    function toggle(mode) {
      if (isOpen() && currentMode === mode) {
        close();
      } else {
        open(mode);
      }
    }

    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) close();
    });

    card.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      }
    });

    return { open, close, toggle };
  }

  window.__vimscopeOverlay = build();

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "vimscope:toggle") {
      window.__vimscopeOverlay.toggle(message.mode);
    }
  });
})();
