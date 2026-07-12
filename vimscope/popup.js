const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";

document.getElementById("root").textContent = `Vimscope skeleton loaded — mode: ${mode}`;
