import { gameKey } from "./app/sources.js";

const api = globalThis.browser ?? globalThis.chrome;
const open = (key = "") => {
  api.tabs.create({ url: api.runtime.getURL(`app/index.html#${key}`) });
  window.close();
};

document.getElementById("open").addEventListener("click", () => open());

const [tab] = await api.tabs.query({ active: true, currentWindow: true });
const key = tab?.url && gameKey(tab.url);
if (key) {
  const button = document.getElementById("this");
  button.hidden = false;
  button.addEventListener("click", () => open(key));
}

const { accounts = {} } = await api.storage.local.get("accounts");
const names = Object.values(accounts).filter(Boolean);
if (names.length) {
  const line = document.getElementById("account");
  line.hidden = false;
  line.textContent = `Connected: ${names.join(", ")}`;
}

const auto = document.getElementById("auto");
auto.checked = (await api.storage.local.get("auto")).auto ?? true;
auto.addEventListener("change", () => api.storage.local.set({ auto: auto.checked }));
