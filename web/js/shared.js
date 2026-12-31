// Общие есть ли $ и маленькие утилиты.
export function $(sel, root = document) {
  return root.querySelector(sel);
}

export function $$(sel, root = document) {
  return Array.from(root.querySelectorAll(sel));
}

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function fmtScore(n) {
  const v = Math.round(Number(n) || 0);
  return (v < 0 ? "−" : "") + Math.abs(v).toLocaleString("ru-RU");
}

export function playerName(state, pid) {
  const p = (state.players || []).find((x) => x.id === pid);
  return p ? p.name : "—";
}

export function playerScore(state, pid) {
  const p = (state.players || []).find((x) => x.id === pid);
  return p ? p.score : 0;
}

export function el(tag, cls, html) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (html != null) node.innerHTML = html;
  return node;
}

export function fmtTime(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${String(r).padStart(2, "0")}` : String(r);
}

export const els = {};

export function qs(id) {
  return document.getElementById(id);
}

/** Простой тост для ошибок. */
export function toast(msg) {
  if (!msg) return;
  let t = qs("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.remove("show"), 2600);
}
