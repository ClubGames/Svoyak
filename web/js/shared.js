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

/**
 * Новогодние декорации: гирлянда-лампочки, сугробы, мерцающие звёзды.
 * Вставляется один раз в body(). Возвращает элемент, если уже был.
 */
export function mountXmasDeco() {
  if (document.querySelector(".xmas-deco")) return document.querySelector(".xmas-deco");
  const deco = document.createElement("div");
  deco.className = "xmas-deco";
  deco.setAttribute("aria-hidden", "true");

  const garland = document.createElement("div");
  garland.className = "garland";
  // лампочки: SVG-паттерн, повторяется по горизонтали
  const bulbs = ["#ffd35c", "#ff6b6b", "#5cd6ff", "#7dff9c", "#ff9cff", "#ffb300"];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="44" viewBox="0 0 240 44">`;
  svg += `<path d="M0 10 C 40 26, 80 26, 120 10 C 160 26, 200 26, 240 10" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="2"/>`;
  for (let i = 0; i < 6; i++) {
    const x = 20 + i * 40;
    const y = i % 2 === 0 ? 20 : 26;
    const c = bulbs[i % bulbs.length];
    svg += `<circle cx="${x}" cy="${y}" r="5.5" fill="${c}" opacity=".95"/>`;
    svg += `<circle cx="${x}" cy="${y}" r="10" fill="${c}" opacity=".18"/>`;
  }
  svg += `</svg>`;
  const url = 'url("data:image/svg+xml;utf8,' + encodeURIComponent(svg) + '")';
  garland.style.backgroundImage = url;
  deco.appendChild(garland);

  // второй слой — для мерцания вразнобой
  const style = document.createElement("style");
  style.textContent = `.xmas-deco .garland::after { background-image: ${url}; }`;
  deco.appendChild(style);

  const drift = document.createElement("div");
  drift.className = "drift";
  deco.appendChild(drift);

  for (const cls of ["s1", "s2", "s3", "s4"]) {
    const st = document.createElement("div");
    st.className = `star ${cls}`;
    st.textContent = "✦";
    deco.appendChild(st);
  }

  document.body.appendChild(deco);
  return deco;
}

/**
 * Обратный отсчёт до Нового года: обновляет элемент раз в секунду.
 * Возвращает функцию остановки (на случай перерисовки).
 */
export function startNewYearCountdown(el) {
  if (!el) return () => {};
  // Ближайший Новый год: 1 января следующего года (в декабре — через считанные дни).
  const target = () => new Date(new Date().getFullYear() + 1, 0, 1, 0, 0, 0);
  const tick = () => {
    const now = Date.now();
    const t = target();
    let left = Math.max(0, t.getTime() - now);
    const totalSec = Math.floor(left / 1000);
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const sec = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    if (d >= 1) {
      el.textContent = `До Нового года ${d} ${declOfNum(d, ["день", "дня", "дней"])} ${pad(h)}:${pad(m)}:${pad(sec)}`;
    } else {
      el.textContent = `До Нового года ${pad(h)}:${pad(m)}:${pad(sec)}`;
    }
  };
  tick();
  const iv = setInterval(tick, 1000);
  return () => clearInterval(iv);
}

function declOfNum(n, forms) {
  const n100 = Math.abs(n) % 100;
  const n10 = n100 % 10;
  if (n100 > 10 && n100 < 20) return forms[2];
  if (n10 > 1 && n10 < 5) return forms[1];
  if (n10 === 1) return forms[0];
  return forms[2];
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
