const params = new URLSearchParams(location.search);
const mode = params.get("mode") || "tabs";
const windowIdParam = params.get("windowId");
const windowId = windowIdParam ? Number(windowIdParam) : undefined;

const container = document.getElementById("root");

const picker = window.VimscopePicker.createPicker({
  container,
  mode,
  windowId,
  onRequestClose: () => window.close(),
  displayType: "popup"
});

picker.focus();
