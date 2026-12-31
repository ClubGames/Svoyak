// Пульт ведущего: управляет игрой, видит ответы, подсказки, ставки.
import { $, esc, fmtScore, fmtTime, toast, mountXmasDeco, startNewYearCountdown } from "./shared.js";
import { renderBoard, renderPlayers, renderQuestion, renderFinal, renderResults, renderTiebreak } from "./render.js";
import { Net } from "./net.js";
import { makeQR } from "./qr.js";

const params = new URLSearchParams(location.search);
const ROOM = (params.get("room") || "MAIN").toUpperCase();

let state = null;
let connectionError = "";

mountXmasDeco();

const els = {
  main: $("#main"),
  countdown: $("#countdown"),
  side: $("#side"),
  roomCode: $("#roomCode"),
  tvCount: $("#tvCount"),
  tvPill: $("#tvPill"),
  btnOpenTv: $("#btnOpenTv"),
  btnCopyTv: $("#btnCopyTv"),
  modalHost: $("#modalHost"),
};

const net = new Net({
  onOpen() {
    net.send({ type: "join", role: "host", room: ROOM });
  },
  onState(s) {
    state = s;
    connectionError = "";
    render();
  },
  onHello(msg) {
    if (msg.room) els.roomCode.textContent = msg.room;
  },
  onError(m) {
    connectionError = m;
    toast(m);
  },
  onClose() {
    // переподключение внутри Net
  },
});

net.send({ type: "join", role: "host", room: ROOM });

function act(a) {
  net.send({ type: "action", action: a });
}

// ---------- утилиты ----------
function btn(label, cls, onClick, extra) {
  const b = document.createElement("button");
  b.className = cls || "";
  b.textContent = label;
  if (onClick) b.addEventListener("click", onClick);
  if (extra && extra.id) b.id = extra.id;
  if (extra && extra.disabled) b.disabled = true;
  if (extra && extra.title) b.title = extra.title;
  return b;
}

function panel(title) {
  const p = document.createElement("div");
  p.className = "card panel";
  if (title) {
    const h = document.createElement("h3");
    h.textContent = title;
    p.appendChild(h);
  }
  return p;
}

function tvUrl() {
  // Ссылка на экран ТВ для этого же компьютера (localhost / адрес, по которому открыт пульт).
  const base = location.origin;
  return `${base.replace(/\/$/, "")}/tv?room=${ROOM}`;
}

function tvUrlLan() {
  const base = (state && state.publicUrl) || location.origin;
  return `${base.replace(/\/$/, "")}/tv?room=${ROOM}`;
}

els.roomCode.textContent = ROOM;
if (els.countdown) startNewYearCountdown(els.countdown);
els.btnOpenTv.addEventListener("click", () => window.open(tvUrl(), "_blank"));
els.btnCopyTv.addEventListener("click", async () => {
  const lan = state && state.publicUrl ? `${String(state.publicUrl).replace(/\/$/, "")}/tv?room=${ROOM}` : tvUrl();
  try {
    await navigator.clipboard.writeText(lan);
    toast("Ссылка для телевизора скопирована");
  } catch {
    prompt("Скопируйте ссылку для телевизора:", tvUrl());
  }
});

// ---------- рендер ----------
function render() {
  if (!state) return;
  document.title = `Свояк · ${state.roundTitle || "пульт"}`;
  els.roomCode.textContent = state.room || ROOM;

  els.main.innerHTML = "";
  els.side.innerHTML = "";

  if (state.phase === "lobby") {
    document.querySelector(".host-shell")?.classList.add("lobby-mode");
    els.main.appendChild(renderLobbyMain());
    els.side.appendChild(renderLobbySide());
    // Панель уже в DOM — можно наполнять диагностику сети.
    if (!netDiagHtml) refreshNetDiag(false);
    else {
      const d = document.getElementById("netDiag");
      if (d) d.innerHTML = netDiagHtml;
    }
    return;
  }

  if (state.phase === "board") {
    document.querySelector(".host-shell")?.classList.remove("lobby-mode");
    els.main.appendChild(renderBoardMain());
    els.side.appendChild(renderSidePlayers());
    els.side.appendChild(renderBoardSide());
    return;
  }

  if (state.phase === "final") {
    els.main.appendChild(renderFinalMain());
    els.side.appendChild(renderSidePlayers());
    els.side.appendChild(renderFinalSide());
    return;
  }

  if (state.phase === "tiebreak") {
    els.main.appendChild(renderTiebreakMain());
    els.side.appendChild(renderSidePlayers());
    els.side.appendChild(renderTiebreakSide());
    return;
  }

  // results
  els.main.appendChild(renderResultsMain());
  els.side.appendChild(renderSidePlayers());
  els.side.appendChild(renderResultsSide());
}

// ---------- лобби ----------
function renderLobbyMain() {
  const wrap = document.createElement("div");
  wrap.className = "lobby";

  const left = panel("Игроки");
  for (const p of state.players) {
    const row = document.createElement("div");
    row.className = "player-edit";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.value = p.name;
    inp.maxLength = 24;
    inp.addEventListener("change", () => act({ type: "renamePlayer", pid: p.id, name: inp.value }));
    const del = btn("✕", "ghost small", () => act({ type: "removePlayer", pid: p.id }));
    del.title = "Убрать игрока";
    row.appendChild(inp);
    row.appendChild(del);
    left.appendChild(row);
  }
  const addRow = document.createElement("div");
  addRow.className = "row";
  addRow.appendChild(btn("+ Добавить игрока", "ghost", () => act({ type: "addPlayer" })));
  left.appendChild(addRow);

  const note = document.createElement("div");
  note.className = "hint";
  note.style.marginTop = "10px";
  note.textContent = "Имена можно менять в любой момент. Начинает игрок за центральным столом (второй в списке).";
  left.appendChild(note);

  wrap.appendChild(left);

  const right = panel("Пак вопросов");
  const sel = document.createElement("select");
  for (const p of state.packList || []) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.title;
    if (p.id === state.packId) o.selected = true;
    sel.appendChild(o);
  }
  sel.addEventListener("change", () => act({ type: "setPack", packId: sel.value }));
  right.appendChild(sel);

  const info = document.createElement("div");
  info.className = "hint";
  info.style.marginTop = "10px";
  info.textContent = state.description || "";
  right.appendChild(info);

  // Модификаторы: сколько клеток-сюрпризов на раунд.
  const modBox = document.createElement("div");
  modBox.style.marginTop = "14px";
  const modTitle = document.createElement("div");
  modTitle.className = "hint";
  modTitle.style.marginBottom = "6px";
  modTitle.innerHTML = `✨ <b>Модификаторы</b> — клетки-сюрпризы без вопроса (сейчас: <b>${state.modifierCount ?? 0}</b> на раунд)`;
  modBox.appendChild(modTitle);
  const modRow = document.createElement("div");
  modRow.className = "row wrap";
  for (const n of [0, 1, 2, 3, 4]) {
    modRow.appendChild(
      btn(String(n), (state.modifierCount ?? 0) === n ? "gold small" : "ghost small", () =>
        act({ type: "setModifierCount", count: n }),
      ),
    );
  }
  modRow.appendChild(btn("🎲 Перетасовать", "ghost small", () => act({ type: "redealModifiers" })));
  modBox.appendChild(modRow);
  const modList = document.createElement("div");
  modList.className = "hint";
  modList.style.marginTop = "8px";
  modList.textContent = (state.modifierKinds || []).map((k) => `${k.icon} ${k.title}`).join(" · ");
  modBox.appendChild(modList);
  right.appendChild(modBox);

  const startBtn = btn("▶ Начать игру", "gold", () => act({ type: "startGame" }));
  startBtn.style.marginTop = "14px";
  startBtn.style.width = "100%";
  right.appendChild(startBtn);

  wrap.appendChild(right);
  return wrap;
}

function renderLobbySide() {
  const box = document.createElement("div");
  box.className = "action-list";

  const tv = panel("Экран для телевизора / проектора");
  const url = tvUrlLan();
  const p = document.createElement("div");
  p.className = "hint";
  p.innerHTML = `Откройте на телевизоре, приставке или другом компьютере в той же сети:<div class="link-text">${esc(url)}</div>`;
  tv.appendChild(p);

  const qr = document.createElement("div");
  qr.className = "qr-box";
  qr.style.marginTop = "10px";
  const img = document.createElement("img");
  img.alt = "QR-код";
  img.id = "tvQr";
  img.src = makeQR(url);
  const qrText = document.createElement("div");
  qrText.className = "hint";
  qrText.textContent = "Наведите камеру телефона или отсканируйте на ТВ-браузере.";
  qr.appendChild(img);
  qr.appendChild(qrText);
  tv.appendChild(qr);

  const btns = document.createElement("div");
  btns.className = "row wrap";
  btns.style.marginTop = "10px";
  btns.appendChild(btn("Открыть в новой вкладке", "ghost small", () => window.open(url, "_blank")));
  btns.appendChild(
    btn("Скопировать ссылку", "ghost small", async () => {
      try {
        await navigator.clipboard.writeText(url);
        toast("Ссылка скопирована");
      } catch {
        prompt("Скопируйте ссылку:", url);
      }
    }),
  );
  tv.appendChild(btns);
  box.appendChild(tv);

  const phones = panel("Кнопки для игроков (телефоны)");
  const pp = document.createElement("div");
  pp.className = "hint";
  const pub = (state && state.publicUrl) || location.origin;
  pp.innerHTML = `Игроки открывают по QR-коду или адресу:<div class="link-text">${esc(pub)}/?room=${esc(ROOM)}</div>`;
  phones.appendChild(pp);
  const pqr = document.createElement("div");
  pqr.className = "qr-box";
  pqr.style.marginTop = "10px";
  const pimg = document.createElement("img");
  pimg.alt = "QR-код для игроков";
  pimg.src = makeQR(`${pub}/?room=${ROOM}`);
  const pq = document.createElement("div");
  pq.className = "hint";
  pq.textContent = "Кнопка «Отвечаю!» и живой счёт на телефоне.";
  pqr.appendChild(pimg);
  pqr.appendChild(pq);
  phones.appendChild(pqr);
  box.appendChild(phones);

  // Пульт ведущего на телефоне: тот же /host, но по сетевому адресу.
  const phoneHost = panel("Пульт ведущего на телефоне");
  const phInt = document.createElement("div");
  phInt.className = "hint";
  const hostLan = (state && state.publicUrl ? String(state.publicUrl).replace(/\/$/, "") : location.origin.replace(/\/$/, "")) + `/host?room=${ROOM}`;
  phInt.innerHTML = `Откройте на телефоне в той же Wi-Fi сети — управлять игрой можно прямо с него:<div class="link-text">${esc(hostLan)}</div>`;
  phoneHost.appendChild(phInt);
  const phQr = document.createElement("div");
  phQr.className = "qr-box";
  phQr.style.marginTop = "10px";
  const phImg = document.createElement("img");
  phImg.alt = "QR-код для пульта на телефоне";
  phImg.id = "hostPhoneQr";
  phImg.src = makeQR(hostLan);
  const phTxt = document.createElement("div");
  phTxt.className = "hint";
  phTxt.textContent = "Наведите камеру телефона на QR-код.";
  phQr.appendChild(phImg);
  phQr.appendChild(phTxt);
  phoneHost.appendChild(phQr);
  const phBtns = document.createElement("div");
  phBtns.className = "row wrap";
  phBtns.style.marginTop = "10px";
  phBtns.appendChild(
    btn("Скопировать ссылку", "ghost small", async () => {
      try {
        await navigator.clipboard.writeText(hostLan);
        toast("Ссылка на пульт скопирована");
      } catch {
        prompt("Скопируйте ссылку:", hostLan);
      }
    }),
  );
  phoneHost.appendChild(phBtns);
  box.appendChild(phoneHost);

  // Диагностика: показывает сетевые адреса и проверяет, что телефон сможет подключиться.
  const netInfo = panel("Подключение и диагностика");
  const ni = document.createElement("div");
  ni.className = "hint";
  ni.id = "netDiag";
  ni.textContent = "Проверяю сеть…";
  netInfo.appendChild(ni);
  const niBtns = document.createElement("div");
  niBtns.className = "row wrap";
  niBtns.style.marginTop = "10px";
  niBtns.appendChild(btn("Проверить подключение", "ghost small", () => refreshNetDiag(true)));
  netInfo.appendChild(niBtns);
  box.appendChild(netInfo);

  return box;
}

// ---------- диагностика сети ----------
let netDiagCache = null;
let netDiagHtml = "";

async function loadNetDiag(force) {
  if (netDiagCache && !force) return netDiagCache;
  try {
    const res = await fetch("/api/net", { cache: "no-store" });
    netDiagCache = await res.json();
  } catch (e) {
    netDiagCache = { error: String(e?.message || e) };
  }
  netDiagHtml = buildNetDiagHtml(netDiagCache);
  return netDiagCache;
}

function buildNetDiagHtml(info) {
  if (info.error) return `<span style="color:#ff8a8a">Не удалось получить диагностику: ${esc(info.error)}</span>`;
  const port = info.port;
  const rows = [];
  rows.push(`Сервер работает на порту <b>${esc(port)}</b>.`);
  if (info.primary) {
    rows.push(`Основной адрес для телефона: <b style="color:var(--gold)">http://${esc(info.primary)}:${esc(port)}/host</b>`);
  }
  if (info.selfCheck && info.selfCheck.ok) {
    rows.push(`<span style="color:#4ddc83">✔ Сервер отвечает по сетевому адресу — телефон должен открыть.</span>`);
  } else if (info.primary) {
    rows.push(`<span style="color:#ff8a8a">⚠ Сервер не ответил по сетевому адресу (${esc(info.selfCheck?.detail || "нет ответа")}).</span>`);
  }
  for (const w of info.warnings || []) rows.push(`<span style="color:#ffb86b">⚠ ${esc(w)}</span>`);
  const others = (info.addresses || []).filter((a) => a.address !== info.primary);
  if (others.length) {
    rows.push(`Другие адреса (если основной не открывается): ` + others.map((a) => `<span class="link-text" style="display:inline">${esc(a.address)}:${esc(port)}</span> <span class="muted">${esc(a.name || "")}${a.kind === "virtual" ? " (виртуальный)" : ""}</span>`).join("<br>"));
  }
  rows.push(`<span class="muted">Если телефон пишет «не удаётся открыть сайт»: проверьте, что он в той же Wi-Fi сети, а не в мобильном интернете; на компьютере разрешите доступ в брандмауэре Windows (программа спрашивает при первом запуске — нажмите «Да»); в роутере отключите изоляцию клиентов.</span>`);
  return rows.join("<br>");
}

async function refreshNetDiag(forceToast) {
  const elDiag = document.getElementById("netDiag");
  if (!elDiag) return;
  if (!netDiagHtml) elDiag.textContent = "Проверяю сеть…";
  if (netDiagHtml) elDiag.innerHTML = netDiagHtml;
  await loadNetDiag(!!forceToast);
  const el2 = document.getElementById("netDiag");
  if (el2 && netDiagHtml) el2.innerHTML = netDiagHtml;
  if (forceToast) toast("Диагностика обновлена");
}

// ---------- доска ----------
function renderBoardMain() {
  if (state.current) {
    return renderQuestionMain();
  }
  return renderBoard(state, {
    interactive: true,
    onSelect: (ci, qi) => act({ type: "selectCell", ci, qi }),
  });
}

function renderQuestionMain() {
  const wrap = document.createElement("div");
  wrap.className = "card panel";
  wrap.style.padding = "18px";

  const cur = state.current;
  // заголовок
  const head = document.createElement("div");
  head.className = "row wrap";
  head.style.marginBottom = "10px";
  const isModStage = cur.stage === "modifier_buzz" || cur.stage === "modifier_choice" || cur.stage === "modifier_done";
  if (cur.special) {
    head.innerHTML = `<span class="special-badge">${cur.special === "cat" ? "🐈 Кот в мешке" : "⚖ Вопрос-аукцион"}</span>`;
  } else if (isModStage) {
    head.innerHTML = `<span class="muted">✨ Секретная клетка · ${esc(cur.category)}</span>`;
  } else {
    head.innerHTML = `<span class="muted">${esc(cur.category)} · ${fmtScore(cur.value)}</span>`;
  }
  wrap.appendChild(head);

  // ---- Кот в мешке: передача ----
  if (cur.stage === "cat_give") {
    const t = document.createElement("div");
    t.className = "question-text";
    t.style.margin = "10px 0";
    t.textContent = `${nameOf(state.picker)} выбирает «Кота в мешке». Кому передать вопрос?`;
    wrap.appendChild(t);
    const note = document.createElement("div");
    note.className = "hint";
    note.textContent = cur.catTheme ? `Тема кота: ${cur.catTheme} (сам вопрос скрыт).` : "Тема кота откроется выбранному игроку.";
    wrap.appendChild(note);

    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "14px";
    for (const p of state.players) {
      if (p.id === state.picker) continue;
      const b = btn(`${p.name}`, "gold", () => act({ type: "catGive", pid: p.id }));
      b.style.width = "100%";
      list.appendChild(b);
    }
    wrap.appendChild(list);
    return wrap;
  }

  if (cur.stage === "cat_value") {
    const t = document.createElement("div");
    t.className = "question-text";
    t.style.margin = "10px 0";
    t.textContent = `${nameOf(cur.holder)} получил «Кота в мешке».`;
    wrap.appendChild(t);
    const note = document.createElement("div");
    note.className = "hint";
    note.textContent = cur.catTheme ? `Тема вопроса: ${cur.catTheme}.` : "Выберите стоимость вопроса.";
    wrap.appendChild(note);
    const vals = state.values || [];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    // Стоимость кота обычно выбирает получивший, но ведущий может задать её сам.
    const row = document.createElement("div");
    row.className = "row wrap";
    row.style.marginTop = "14px";
    row.appendChild(btn(`Минимальная — ${min}`, "gold", () => act({ type: "catValue", value: "min" })));
    row.appendChild(btn(`Максимальная — ${max}`, "gold", () => act({ type: "catValue", value: "max" })));
    wrap.appendChild(row);
    const custom = document.createElement("div");
    custom.className = "row wrap";
    custom.style.marginTop = "10px";
    const inp = document.createElement("input");
    inp.type = "number";
    inp.placeholder = "своя стоимость";
    inp.style.width = "160px";
    custom.appendChild(inp);
    custom.appendChild(btn("Задать стоимость", "ghost small", () => act({ type: "catValueCustom", amount: Number(inp.value) })));
    wrap.appendChild(custom);
    return wrap;
  }

  // ---- Аукцион ----
  if (cur.stage === "auction_bid") {
    const t = document.createElement("div");
    t.className = "question-text";
    t.style.margin = "10px 0";
    t.textContent = `Вопрос-аукцион, номинал ${fmtScore(cur.value)}. Игроки делают ставки.`;
    wrap.appendChild(t);
    const max = state.players.reduce((m, p) => Math.max(m, p.score), 0);
    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "12px";
    for (const p of state.players) {
      const row = document.createElement("div");
      row.className = "stake-row";
      const nm = document.createElement("div");
      nm.className = "nm";
      nm.textContent = `${p.name} · счёт ${fmtScore(p.score)}`;
      const inp = document.createElement("input");
      inp.type = "number";
      inp.min = "0";
      inp.max = String(Math.max(0, p.score));
      inp.placeholder = "ставка";
      inp.value = cur.bids && cur.bids[p.id] != null ? String(cur.bids[p.id]) : "";
      inp.addEventListener("change", () => act({ type: "auctionBid", pid: p.id, amount: Number(inp.value) }));
      const applyBtn = btn("Ставка", "ghost small", () => act({ type: "auctionBid", pid: p.id, amount: Number(inp.value) }));
      const winBtn = btn("🎯 Играет", "gold small", () => act({ type: "auctionResolve", pid: p.id, bid: Number(inp.value || cur.value) }));
      winBtn.title = "Этот игрок выиграл аукцион и отвечает";
      row.appendChild(nm);
      row.appendChild(inp);
      row.appendChild(applyBtn);
      row.appendChild(winBtn);
      list.appendChild(row);
    }
    wrap.appendChild(list);

    const info = document.createElement("div");
    info.className = "hint";
    info.textContent = `Максимальная ставка — ${fmtScore(max)}. Можно ввести ставку и нажать «🎯 Играет».`;
    wrap.appendChild(info);

    const btns = document.createElement("div");
    btns.className = "row wrap";
    btns.style.marginTop = "12px";
    btns.appendChild(btn("Автоматически: игрок с максимальной ставкой", "ghost small", () => act({ type: "auctionAuto" })));
    wrap.appendChild(btns);
    return wrap;
  }

  // ---- Клетка-модификатор: вопроса нет ----
  if (cur.stage === "modifier_buzz" || cur.stage === "modifier_choice" || cur.stage === "modifier_done") {
    const big = document.createElement("div");
    big.className = "mod-big";
    big.textContent = "✨ МОДИФИКАТОР ✨";
    wrap.appendChild(big);
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent =
      cur.stage === "modifier_buzz"
        ? "Вопроса нет: кто первым нажмёт кнопку, тот получает сюрприз. Или назначьте игрока кнопкой ниже."
        : cur.stage === "modifier_choice"
          ? "Получивший модификатор выбирает цель — нажмите на игрока."
          : cur.modifier?.text || "Модификатор разыгран.";
    wrap.appendChild(hint);
    if (cur.stage !== "modifier_buzz") wrap.appendChild(renderModifierPanel());
    else {
      const list = document.createElement("div");
      list.className = "action-list";
      list.style.marginTop = "12px";
      for (const p of state.players || []) {
        const b = btn(`${p.name} — нажал первым`, "gold", () => act({ type: "modifierBuzz", pid: p.id }));
        b.style.width = "100%";
        list.appendChild(b);
      }
      wrap.appendChild(list);
      const skip = btn("Никто не нажал — пропустить", "ghost small", () => act({ type: "modifierSkip" }));
      skip.style.marginTop = "10px";
      wrap.appendChild(skip);
    }
    return wrap;
  }

  // ---- Вопрос открыт / ждём ответа ----
  const text = document.createElement("div");
  text.className = "question-text";
  text.style.margin = "12px 0";
  text.textContent = cur.text;
  wrap.appendChild(text);

  if (cur.image) {
    const img = document.createElement("img");
    img.src = cur.image;
    img.alt = "";
    img.style.maxWidth = "100%";
    img.style.maxHeight = "36vh";
    img.style.borderRadius = "12px";
    wrap.appendChild(img);
  }

  // ведущему правильный ответ виден всегда (на ТВ он появится только после раскрытия)
  const answerNote = document.createElement("div");
  answerNote.className = "hint";
  answerNote.style.marginTop = "6px";
  answerNote.innerHTML = `Ответ: <b style="color:#b8ffd4">${esc(cur.hostAnswer ?? cur.answer ?? "—")}</b>`;
  wrap.appendChild(answerNote);

  // ---- Кто отвечает ----
  if (cur.stage === "answering" && cur.answering) {
    const box = document.createElement("div");
    box.className = "card panel";
    box.style.marginTop = "14px";
    box.innerHTML = `<div class="question-text" style="font-size:1.2rem">Отвечает: <b>${esc(nameOf(cur.answering))}</b></div>`;
    const row = document.createElement("div");
    row.className = "row wrap";
    row.style.marginTop = "10px";
    row.appendChild(btn("✔ Верно", "green", () => act({ type: "correct" })));
    row.appendChild(btn("✘ Неверно", "red", () => act({ type: "wrong" })));
    box.appendChild(row);
    wrap.appendChild(box);
  }

  // ---- Назначить отвечающего вручную (в любом состоянии вопроса) ----
  if (cur.stage === "open" || cur.stage === "answering" || cur.stage === "cat_open" || cur.stage === "auction_open") {
    const assign = document.createElement("div");
    assign.style.marginTop = "12px";
    const lbl = document.createElement("div");
    lbl.className = "hint";
    lbl.textContent = "Кто отвечает — назначается вручную:";
    assign.appendChild(lbl);
    const row2 = document.createElement("div");
    row2.className = "row wrap";
    row2.style.marginTop = "6px";
    for (const p of state.players || []) {
      row2.appendChild(
        btn(p.name, "ghost small", () => act({ type: "assignAnswer", pid: p.id }), {
          title: "Этот игрок отвечает",
        }),
      );
    }
    assign.appendChild(row2);
    if (cur.stage === "answering" || cur.stage === "open" || cur.stage === "cat_open" || cur.stage === "auction_open") {
      const rb = btn("↺ Сбросить нажатия", "ghost small", () => act({ type: "buzzReset" }));
      rb.style.marginTop = "8px";
      assign.appendChild(rb);
    }
    wrap.appendChild(assign);
  }

  // ---- Ждём нажатия кнопки ----
  if (cur.stage === "open" || cur.stage === "cat_open" || cur.stage === "auction_open") {
    if (cur.solo) {
      const box = document.createElement("div");
      box.className = "card panel";
      box.style.marginTop = "14px";
      box.innerHTML = `<div class="question-text" style="font-size:1.2rem">Отвечает: <b>${esc(nameOf(cur.answering || cur.holder))}</b></div>`;
      const row = document.createElement("div");
      row.className = "row wrap";
      row.style.marginTop = "10px";
      row.appendChild(btn("✔ Верно", "green", () => act({ type: "correct" })));
      row.appendChild(btn("✘ Неверно", "red", () => act({ type: "wrong" })));
      box.appendChild(row);
      wrap.appendChild(box);
    } else {
      const list = document.createElement("div");
      list.className = "buzz-list";
      list.style.marginTop = "14px";
      const buzzes = (cur.buzzes || []).slice().sort((a, b) => a.t - b.t);
      buzzes.forEach((b, i) => {
        const row = document.createElement("div");
        row.className = "buzz-row" + (i === 0 ? " first" : "");
        row.innerHTML = `<span class="order-badge">${i + 1}</span><span class="grow">${esc(nameOf(b.pid))}</span>`;
        const t = buzzes[0] ? ((b.t - buzzes[0].t) / 1000).toFixed(1) : "0.0";
        const tm = document.createElement("span");
        tm.className = "muted";
        tm.textContent = `${t} с`;
        row.appendChild(tm);
        list.appendChild(row);
      });
      // кнопки для каждого игрока: ведущий может назначить отвечающего вручную
      const row = document.createElement("div");
      row.className = "action-list";
      row.style.marginTop = "10px";
      for (const p of state.players) {
        if ((cur.excluded || []).includes(p.id)) continue;
        const b = btn(`${p.name} отвечает`, "ghost", () => act({ type: "buzz", pid: p.id }));
        b.style.width = "100%";
        row.appendChild(b);
      }
      wrap.appendChild(list);
      wrap.appendChild(row);
    }
  }

  // ---- Итог вопроса ----
  if (cur.stage === "done") {
    const box = document.createElement("div");
    box.className = "card panel";
    box.style.marginTop = "14px";
    let inner = "";
    if (cur.outcome) {
      const d = cur.outcome.delta;
      inner = `<div class="question-text" style="font-size:1.2rem">${esc(nameOf(cur.outcome.pid))} — ${cur.outcome.correct ? "верно" : "неверно"} (${d >= 0 ? "+" : "−"}${fmtScore(Math.abs(d))})</div>`;
    } else {
      inner = `<div class="question-text" style="font-size:1.2rem">Никто не ответил. Ответ: <b>${esc(cur.answer ?? "—")}</b></div>`;
    }
    box.innerHTML = inner;
    const row = document.createElement("div");
    row.className = "row wrap";
    row.style.marginTop = "10px";
    row.appendChild(btn("К табло →", "gold", () => act({ type: "nextQuestion" })));
    box.appendChild(row);
    wrap.appendChild(box);
  }

  // ---- Таймер и никто не ответил ----
  const tools = document.createElement("div");
  tools.className = "question-toolbar";
  tools.style.marginTop = "14px";
  const timerLabel = document.createElement("span");
  timerLabel.className = "timer-big";
  timerLabel.id = "hostTimer";
  tools.appendChild(timerLabel);
  tools.appendChild(btn("⏱ 30 сек", "ghost small", () => act({ type: "startTimer", seconds: 30 })));
  tools.appendChild(btn("⏱ 10 сек", "ghost small", () => act({ type: "startTimer", seconds: 10 })));
  tools.appendChild(btn("⏹ Стоп", "ghost small", () => act({ type: "stopTimer" })));
  if (cur.stage !== "done") {
    tools.appendChild(btn("⏭ Никто не ответил", "ghost small", () => act({ type: "nobody" })));
  }
  wrap.appendChild(tools);

  return wrap;
}

function nameOf(pid) {
  const p = (state.players || []).find((x) => x.id === pid);
  return p ? p.name : "—";
}

// ---------- боковая панель: игроки ----------
function renderSidePlayers() {
  const box = document.createElement("div");
  box.appendChild(renderPlayers(state, { noPicker: true }));

  // Ручное управление: счёт, право хода, жетоны подсказки.
  const edit = panel("Счёт и право хода");
  for (const p of state.players || []) {
    const row = document.createElement("div");
    row.className = "score-edit";
    const nm = document.createElement("div");
    nm.className = "nm";
    nm.innerHTML = `<b>${esc(p.name)}</b> <span class="muted">· ${fmtScore(p.score)}</span>`;
    row.appendChild(nm);

    const inp = document.createElement("input");
    inp.type = "number";
    inp.className = "score-input";
    inp.value = String(p.score);
    inp.title = "Точный счёт игрока — введите число и нажмите «Счёт»";
    const setBtn = btn("Счёт", "ghost small", () => {
      act({ type: "setScore", pid: p.id, score: Number(inp.value) });
      inp.blur();
    });
    row.appendChild(inp);
    row.appendChild(setBtn);
    for (const [d, cls] of [[100, "ghost small"], [-100, "ghost small"], [500, "ghost small"], [-500, "ghost small"]]) {
      row.appendChild(btn((d > 0 ? "+" : "−") + Math.abs(d), cls, () => act({ type: "addPoints", pid: p.id, delta: d })));
    }
    row.appendChild(btn("🎯 ход", "ghost small", () => act({ type: "setPicker", pid: p.id })));
    if (p.hints > 0) {
      row.appendChild(btn(`💡 −1 (${p.hints})`, "ghost small", () => act({ type: "useHint", pid: p.id })));
    }
    edit.appendChild(row);
  }
  const hint = document.createElement("div");
  hint.className = "hint";
  hint.style.marginTop = "6px";
  hint.textContent = "Счёт, право хода и жетоны подсказки можно менять в любой момент — в том числе между раундами и в финале.";
  edit.appendChild(hint);
  box.appendChild(edit);
  return box;
}

// ---------- модификаторы: панель на пульте ----------
function renderModifierPanel() {
  const cur = state.current;
  if (!cur || !cur.modifier) return null;
  const m = cur.modifier;
  const box = panel("✨ Модификатор");
  box.classList.add("mod-panel");
  const info = document.createElement("div");
  info.className = "q-preview";
  const def = (state.modifierKinds || []).find((k) => k.kind === m.kind);
  if (cur.stage === "modifier_buzz") {
    info.textContent = "Клетка-модификатор: кто первым нажмёт кнопку на телефоне — того и сюрприз. Можете назначить сами.";
  } else if (cur.stage === "modifier_choice") {
    info.textContent = `${def ? def.icon + " " + def.title : "Модификатор"}: ${m.holder ? nameOf(m.holder) : "—"} выбирает цель.`;
  } else {
    info.textContent = m.text || "Модификатор разыгран.";
  }
  box.appendChild(info);
  if (def && (cur.stage === "modifier_choice" || cur.stage === "modifier_done")) {
    const d = document.createElement("div");
    d.className = "hint";
    d.style.marginTop = "6px";
    d.textContent = `${def.icon} ${def.title} — ${def.desc}`;
    box.appendChild(d);
  }

  if (cur.stage === "modifier_buzz") {
    const who = document.createElement("div");
    who.className = "hint";
    who.style.marginTop = "8px";
    who.textContent = "Нажали:";
    box.appendChild(who);
    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "8px";
    for (const p of state.players || []) {
      const b = btn(`${p.name} — нажал первым`, "gold", () => act({ type: "modifierBuzz", pid: p.id }));
      b.style.width = "100%";
      list.appendChild(b);
    }
    box.appendChild(list);
  }

  if (cur.stage === "modifier_choice") {
    const holder = m.holder;
    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "8px";
    for (const p of state.players || []) {
      if (p.id === holder) continue;
      const b = btn(`${p.name}`, "gold", () => act({ type: "modifierTarget", pid: p.id }));
      b.style.width = "100%";
      list.appendChild(b);
    }
    box.appendChild(list);
  }

  const row = document.createElement("div");
  row.className = "row wrap";
  row.style.marginTop = "10px";
  if (cur.stage === "modifier_buzz" || cur.stage === "modifier_choice") {
    row.appendChild(btn("Пропустить (никто не нажал)", "ghost small", () => act({ type: "modifierSkip" })));
  }
  if (cur.stage === "modifier_done") {
    row.appendChild(btn("К табло →", "gold", () => act({ type: "nextQuestion" })));
  }
  if (row.children.length) box.appendChild(row);
  return box;
}

// ---------- боковая панель: доска ----------
function renderBoardSide() {
  const box = document.createElement("div");
  box.className = "action-list";

  if (!state.current) {
    const info = panel("Ход");
    const picker = state.picker ? nameOf(state.picker) : "—";
    info.innerHTML = `<div class="q-preview">Вопрос выбирает: <b style="color:var(--gold)">${esc(picker)}</b></div>
      <div class="hint" style="margin-top:8px">Нажмите номинал на сетке слева, чтобы открыть вопрос.</div>`;
    box.appendChild(info);
  } else {
    const info = panel("Текущий вопрос");
    const st = state.current;
    const status =
      st.stage === "hidden" ? "Вопрос скрыт на экране" :
      st.stage === "cat_give" ? "Передача кота" :
      st.stage === "cat_value" ? "Выбор стоимости" :
      st.stage === "auction_bid" ? "Ставки на аукционе" :
      st.stage === "answering" ? `Отвечает: ${nameOf(st.answering)}` :
      st.stage === "modifier_buzz" ? "✨ Модификатор — ждём, кто нажмёт" :
      st.stage === "modifier_choice" ? "✨ Модификатор — выбор цели" :
      st.stage === "modifier_done" ? "✨ Модификатор разыгран" :
      st.stage === "done" ? "Вопрос завершён" : "Ждём ответа";
    info.innerHTML = `<div class="q-preview">${esc(status)}</div>`;
    if (st.stage === "hidden") {
      const row = document.createElement("div");
      row.className = "row wrap";
      row.style.marginTop = "10px";
      row.appendChild(btn("Показать вопрос на экране", "gold", () => act({ type: "showQuestion" })));
      info.appendChild(row);
    }
    box.appendChild(info);
    const mp = renderModifierPanel();
    if (mp) box.appendChild(mp);

    // Ручное управление ходом вопроса: кто отвечает, сброс нажатий, вердикт.
    const manual = panel("Управление вопросом");
    const cur2 = state.current;
    if (["open", "answering", "cat_open", "auction_open"].includes(cur2.stage)) {
      const r1 = document.createElement("div");
      r1.className = "row wrap";
      r1.appendChild(btn("✔ Верно (+" + fmtScore(cur2.value) + ")", "green", () => act({ type: "correct" })));
      r1.appendChild(btn("✘ Неверно (−" + fmtScore(cur2.value) + ")", "red", () => act({ type: "wrong" })));
      manual.appendChild(r1);
      const lbl = document.createElement("div");
      lbl.className = "hint";
      lbl.style.marginTop = "8px";
      lbl.textContent = "Отвечает:";
      manual.appendChild(lbl);
      const r2 = document.createElement("div");
      r2.className = "row wrap";
      r2.style.marginTop = "6px";
      for (const p of state.players || []) {
        const active = cur2.answering === p.id;
        r2.appendChild(btn(p.name, active ? "gold small" : "ghost small", () => act({ type: "assignAnswer", pid: p.id })));
      }
      manual.appendChild(r2);
      const r3 = document.createElement("div");
      r3.className = "row wrap";
      r3.style.marginTop = "8px";
      r3.appendChild(btn("↺ Сбросить нажатия", "ghost small", () => act({ type: "buzzReset" })));
      r3.appendChild(btn("⏭ Никто не ответил", "ghost small", () => act({ type: "nobody" })));
      manual.appendChild(r3);
    } else if (cur2.stage === "done") {
      manual.appendChild(btn("К табло →", "gold", () => act({ type: "nextQuestion" })));
    } else {
      const dn = document.createElement("div");
      dn.className = "hint";
      dn.textContent = "Кнопки появятся, когда откроется вопрос.";
      manual.appendChild(dn);
    }
    box.appendChild(manual);
  }

  // Кнопки перехода между раундами и к финалу — всегда под рукой.
  const navBox = panel("Переходы");
  const navRow = document.createElement("div");
  navRow.className = "row wrap";
  if (state.round + 1 < state.roundsTotal) {
    const canNext = !state.current;
    const b = btn("Следующий раунд →", "gold", () => act({ type: "nextRound" }), { disabled: !canNext, title: canNext ? "" : "Сначала завершите текущий вопрос" });
    navRow.appendChild(b);
  } else {
    const canFinal = !state.current;
    const b = btn("Перейти к финалу →", "gold", () => act({ type: "startFinal" }), { disabled: !canFinal, title: canFinal ? "" : "Сначала завершите текущий вопрос" });
    navRow.appendChild(b);
  }
  if (state.phase === "board" && state.round > 0 && !state.message) {
    navRow.appendChild(btn("В лобби", "ghost small", () => act({ type: "backToLobby" })));
  }
  navBox.appendChild(navRow);
  box.appendChild(navBox);

  // подсказки по кнопкам
  const help = panel("Как играть");
  help.innerHTML = `<div class="hint">
    • Игрок нажимает кнопку на телефоне — вы видите, кто первым.<br>
    • «Верно»/«Неверно» — очки начисляются или списываются.<br>
    • После неверного ответа право отвечать переходит к другим.<br>
    • Можно нажать «Никто не ответил» — ведущий объявит ответ.
  </div>`;
  box.appendChild(help);

  return box;
}

// ---------- финал ----------
function renderFinalMain() {
  const wrap = document.createElement("div");
  wrap.className = "card panel";
  wrap.style.padding = "18px";
  const fin = state.final;

  const h = document.createElement("div");
  h.className = "round-title";
  h.textContent = "Финал";
  wrap.appendChild(h);

  if (fin.stage === "topics") {
    const topics = state.finalTopics || [];
    const who = fin.removingPid ? nameOf(fin.removingPid) : null;
    const p = document.createElement("div");
    p.className = "question-text";
    p.textContent = fin.remaining.length <= 1
      ? "Осталась одна тема — можно переходить к ставкам."
      : (who ? `${who} убирает одну тему` : "Игроки убирают темы по очереди.");
    wrap.appendChild(p);

    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "14px";
    for (const t of topics) {
      if (!fin.remaining.includes(t.index)) continue;
      const b = btn(t.name, "ghost", () => act({ type: "removeTopic", index: t.index }));
      b.style.textAlign = "left";
      b.style.width = "100%";
      list.appendChild(b);
    }
    wrap.appendChild(list);

    const note = document.createElement("div");
    note.className = "hint";
    note.style.marginTop = "10px";
    note.textContent = `Участники финала: ${(fin.eligible || []).map(nameOf).join(", ") || "нет игроков с положительным счётом"}.`;
    wrap.appendChild(note);
    return wrap;
  }

  const topic = fin.topic && fin.topic.name ? { name: fin.topic.name, text: fin.text || fin.topic.text || "", answer: fin.answer || fin.topic.answer || "" } : null;

  if (fin.stage === "stakes") {
    const t = document.createElement("div");
    t.className = "question-text";
    t.textContent = topic ? `Тема финала: ${topic.name}` : "Тема финала выбрана";
    wrap.appendChild(t);

    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "14px";
    for (const pid of fin.eligible) {
      const pl = (state.players || []).find((x) => x.id === pid);
      if (!pl) continue;
      const row = document.createElement("div");
      row.className = "stake-row";
      const nm = document.createElement("div");
      nm.className = "nm";
      nm.textContent = `${pl.name} · счёт ${fmtScore(pl.score)}`;
      const inp = document.createElement("input");
      inp.type = "number";
      inp.min = "0";
      inp.max = String(Math.max(0, pl.score));
      inp.placeholder = "ставка";
      inp.value = fin.stakes && fin.stakes[pid] != null ? String(fin.stakes[pid]) : "";
      inp.addEventListener("change", () => act({ type: "finalStake", pid, amount: Number(inp.value) }));
      row.appendChild(nm);
      row.appendChild(inp);
      row.appendChild(btn("Ставка", "ghost small", () => act({ type: "finalStake", pid, amount: Number(inp.value) })));
      row.appendChild(btn("Ва-банк", "gold small", () => act({ type: "finalAllIn", pid })));
      list.appendChild(row);
    }
    wrap.appendChild(list);

    if (fin.eligible.length === 0) {
      const msg = document.createElement("div");
      msg.className = "hint";
      msg.style.marginTop = "12px";
      msg.textContent = "В финал никто не вышел (у всех игроков не больше нуля очков). Можно подвести итоги.";
      wrap.appendChild(msg);
      const endBtn = btn("Подвести итоги →", "gold", () => act({ type: "finishFinal" }));
      endBtn.style.marginTop = "12px";
      wrap.appendChild(endBtn);
      return wrap;
    }
    const ready = fin.eligible.every((pid) => fin.stakes[pid] != null);
    const go = btn("Показать вопрос финала →", "gold", () => act({ type: "finalQuestion" }));
    go.style.marginTop = "14px";
    if (!ready) go.title = "Не все игроки сделали ставку";
    wrap.appendChild(go);
    const note = document.createElement("div");
    note.className = "hint";
    note.style.marginTop = "8px";
    note.textContent = ready ? "Все ставки введены." : "Ставки можно вводить по одной; кнопка всё равно доступна.";
    wrap.appendChild(note);
    return wrap;
  }

  if (fin.stage === "question" || fin.stage === "reveal") {
    if (topic) {
      if (fin.topic && fin.topic.name) {
        const tt = document.createElement("div");
        tt.className = "hint";
        tt.textContent = `Тема: ${fin.topic.name}`;
        tt.style.marginBottom = "6px";
        wrap.appendChild(tt);
      }
      const q = document.createElement("div");
      q.className = "question-text";
      q.textContent = fin.text || "Вопрос финала";
      wrap.appendChild(q);
      if (fin.answer) {
        const a = document.createElement("div");
        a.className = "answer-box";
        a.style.marginTop = "12px";
        a.textContent = `Ответ: ${fin.answer}`;
        wrap.appendChild(a);
      }
    }
    if (fin.stage === "question") {
      const row = document.createElement("div");
      row.className = "row wrap";
      row.style.marginTop = "14px";
      row.appendChild(btn("Показать ответ и оценки", "gold", () => act({ type: "finalReveal" })));
      wrap.appendChild(row);
      return wrap;
    }
    // reveal: оценки каждого
    const list = document.createElement("div");
    list.className = "action-list";
    list.style.marginTop = "14px";
    for (const pid of fin.eligible) {
      const pl = (state.players || []).find((x) => x.id === pid);
      if (!pl) continue;
      const row = document.createElement("div");
      row.className = "stake-row";
      const nm = document.createElement("div");
      nm.className = "nm";
      nm.textContent = `${pl.name} · ставка ${fmtScore(fin.stakes[pid] ?? 0)} · счёт ${fmtScore(pl.score)}`;
      row.appendChild(nm);
      if (fin.judgments && fin.judgments[pid] === true) {
        const ok = document.createElement("span");
        ok.textContent = "✔ верно";
        ok.style.color = "#4ddc83";
        row.appendChild(ok);
      } else if (fin.judgments && fin.judgments[pid] === false) {
        const no = document.createElement("span");
        no.textContent = "✘ неверно";
        no.style.color = "#ff8a8a";
        row.appendChild(no);
      } else {
        row.appendChild(btn("✔", "green small", () => act({ type: "finalJudge", pid, correct: true })));
        row.appendChild(btn("✘", "red small", () => act({ type: "finalJudge", pid, correct: false })));
      }
      list.appendChild(row);
    }
    wrap.appendChild(list);

    const row = document.createElement("div");
    row.className = "row wrap";
    row.style.marginTop = "14px";
    row.appendChild(btn("Подвести итоги →", "gold", () => act({ type: "finishFinal" })));
    wrap.appendChild(row);
    return wrap;
  }
  return wrap;
}

function renderFinalSide() {
  const box = document.createElement("div");
  box.className = "action-list";
  const info = panel("Финал");
  info.innerHTML = `<div class="hint">В финале участвуют игроки с положительным счётом. Остальные выбывают.</div>`;
  box.appendChild(info);
  return box;
}

// ---------- перестрелка ----------
function renderTiebreakMain() {
  const wrap = document.createElement("div");
  wrap.className = "card panel";
  wrap.style.padding = "18px";

  const h = document.createElement("div");
  h.className = "round-title";
  h.textContent = "Перестрелка";
  wrap.appendChild(h);

  const tb = state.tiebreak;
  const q = (tb.questions || [])[tb.index];

  if (!q) {
    const msg = document.createElement("div");
    msg.className = "question-text";
    msg.textContent = "Вопросы перестрелки закончились.";
    wrap.appendChild(msg);
    const finBtn = btn("Подвести итоги", "gold", () => act({ type: "finishTiebreak" }));
    finBtn.style.marginTop = "14px";
    wrap.appendChild(finBtn);
    return wrap;
  }

  const tbStage = tb.stage || "hidden";
  const qText = document.createElement("div");
  qText.className = "question-text";
  qText.textContent = tbStage !== "hidden" ? q.text : `Вопрос ${tb.index + 1} · ${fmtScore(q.value)}`;
  wrap.appendChild(qText);

  if (tbStage === "hidden") {
    const row = document.createElement("div");
    row.className = "row wrap";
    row.style.marginTop = "14px";
    row.appendChild(btn("Открыть вопрос", "gold", () => act({ type: "tiebreakReveal" })));
    wrap.appendChild(row);
    return wrap;
  }

  if (tbStage === "question") {
    const row = document.createElement("div");
    row.className = "row wrap";
    row.style.marginTop = "14px";
    row.appendChild(btn("Показать правильный ответ", "gold", () => act({ type: "tiebreakAnswer" })));
    wrap.appendChild(row);
    const note = document.createElement("div");
    note.className = "hint";
    note.style.marginTop = "8px";
    note.textContent = "Игроки отвечают вслух. Оценки появятся после показа ответа.";
    wrap.appendChild(note);
    return wrap;
  }

  if (q.answer) {
    const a = document.createElement("div");
    a.className = "answer-box";
    a.style.marginTop = "12px";
    a.textContent = `Ответ: ${q.answer}`;
    wrap.appendChild(a);
  }

  const contenders = tb.players && tb.players.length ? tb.players : state.players.map((p) => p.id);
  const list = document.createElement("div");
  list.className = "action-list";
  list.style.marginTop = "14px";
  for (const pid of contenders) {
    const pl = (state.players || []).find((x) => x.id === pid);
    if (!pl) continue;
    const row = document.createElement("div");
    row.className = "stake-row";
    const nm = document.createElement("div");
    nm.className = "nm";
    nm.textContent = `${pl.name} · ${fmtScore(pl.score)}`;
    row.appendChild(nm);
    const judged = tb.judgments && (tb.judgments[pid] === true || tb.judgments[pid] === false);
    if (judged) {
      const s = document.createElement("span");
      s.textContent = tb.judgments[pid] ? "✔ верно" : "✘ неверно";
      s.style.color = tb.judgments[pid] ? "#4ddc83" : "#ff8a8a";
      row.appendChild(s);
    } else {
      row.appendChild(btn("✔", "green small", () => act({ type: "tiebreakJudge", pid, correct: true })));
      row.appendChild(btn("✘", "red small", () => act({ type: "tiebreakJudge", pid, correct: false })));
    }
    list.appendChild(row);
  }
  wrap.appendChild(list);

  const row = document.createElement("div");
  row.className = "row wrap";
  row.style.marginTop = "14px";
  row.appendChild(btn("Следующий вопрос →", "gold", () => act({ type: "tiebreakNext" })));
  row.appendChild(btn("Подвести итоги", "ghost", () => act({ type: "finishTiebreak" })));
  wrap.appendChild(row);

  return wrap;
}

function renderTiebreakSide() {
  const box = document.createElement("div");
  box.className = "action-list";
  const info = panel("Перестрелка");
  info.innerHTML = `<div class="hint">Отвечают только кандидаты на победу. Верный ответ: +стоимость вопроса, неверный: −стоимость.</div>`;
  box.appendChild(info);
  return box;
}

// ---------- итоги ----------
function renderResultsMain() {
  const wrap = document.createElement("div");
  wrap.className = "card panel";
  wrap.style.padding = "18px";
  const h = document.createElement("div");
  h.className = "round-title";
  h.textContent = "Итоги игры";
  wrap.appendChild(h);
  wrap.appendChild(renderResults(state));
  return wrap;
}

function renderResultsSide() {
  const box = document.createElement("div");
  box.className = "action-list";
  const p = panel("Новая игра");
  const row = document.createElement("div");
  row.className = "row wrap";
  row.appendChild(btn("Вернуться в лобби", "gold", () => act({ type: "backToLobby" })));
  p.appendChild(row);
  const hint = document.createElement("div");
  hint.className = "hint";
  hint.style.marginTop = "8px";
  hint.textContent = "Счёт обнулится, игроки и пак сохранятся.";
  p.appendChild(hint);
  box.appendChild(p);
  return box;
}

// ---------- таймер на пульте ----------
setInterval(() => {
  const t = state && state.timer;
  const elT = document.getElementById("hostTimer");
  if (!elT) return;
  if (!t || !t.endsAt) {
    elT.textContent = "";
    return;
  }
  const left = Math.max(0, (t.endsAt - Date.now()) / 1000);
  elT.textContent = fmtTime(left);
}, 200);
