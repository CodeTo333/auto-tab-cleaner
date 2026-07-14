const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";
const windowIdParam = params.get("windowId");
const windowId = windowIdParam ? Number(windowIdParam) : undefined;
const startInSearch = params.get("startInSearch") === "1";
const startInInsert = params.get("startInInsert") === "1";

const container = document.getElementById("root");

const picker = window.VimscopePicker.createPicker({
  container,
  mode,
  windowId,
  onRequestClose: () => window.close(),
  displayType: "popup",
  startInSearch,
  startInInsert
});

picker.focus();
