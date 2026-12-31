// Общий рендер игровых экранов (используется ведущим и телевизором).
import { esc, fmtScore, playerName } from "./shared.js";

export function boardColumns(state) {
  return Math.max(1, (state.categories || []).length);
}

/** Сетка раунда: темы в столбцах, стоимости в строках. */
export function renderBoard(state, opts) {
  const interactive = !!(opts && opts.interactive);
  const onSelect = opts && opts.onSelect;
  const cats = state.categories || [];
  const cols = Math.max(1, cats.length);
  const wrap = document.createElement("div");
  wrap.className = "board-wrap";

  const title = document.createElement("div");
  title.className = "round-title";
  title.textContent = state.roundTitle || `Раунд ${state.round + 1}`;
  wrap.appendChild(title);

  // Внешний контейнер — обычный вертикальный поток строк; каждая строка
  // (заголовки тем и ряды номиналов) сама раскладывается на cols колонок.
  const grid = document.createElement("div");
  grid.className = "board-grid";

  // Заголовки тем
  const headRow = document.createElement("div");
  headRow.className = "board-row";
  headRow.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
  for (const c of cats) {
    const h = document.createElement("div");
    h.className = "cat-head";
    h.textContent = c.name;
    headRow.appendChild(h);
  }
  grid.appendChild(headRow);

  // Строки по номиналам
  const values = (state.values || []).slice().sort((a, b) => a - b);
  const maxRows = Math.max(0, ...cats.map((c) => c.cells.length));
  for (let qi = 0; qi < maxRows; qi++) {
    const row = document.createElement("div");
    row.className = "board-row";
    row.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    for (let ci = 0; ci < cats.length; ci++) {
      const cell = cats[ci].cells[qi];
      if (!cell) {
        row.appendChild(document.createElement("div"));
        continue;
      }
      const b = document.createElement("div");
      b.className = "cell";
      if (cell.used) b.classList.add("used");
      if (cell.special === "cat") b.classList.add("cat");
      if (cell.special === "auction") b.classList.add("auction");
      b.textContent = cell.used ? "" : fmtScore(cell.value);
      b.dataset.key = cell.key;
      if (interactive && !cell.used) {
        b.tabIndex = 0;
        b.setAttribute("role", "button");
        b.addEventListener("click", () => onSelect && onSelect(cell.ci, cell.qi));
        b.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            onSelect && onSelect(cell.ci, cell.qi);
          }
        });
      }
      row.appendChild(b);
    }
    grid.appendChild(row);
  }

  wrap.appendChild(grid);
  return wrap;
}

/** Строка игроков со счётом. */
export function renderPlayers(state, opts) {
  const o = opts || {};
  const box = document.createElement("div");
  box.className = "players";
  const current = state.current;
  for (const p of state.players || []) {
    const card = document.createElement("div");
    card.className = "player-card";
    if (state.picker === p.id && !o.noPicker) card.classList.add("picker");
    if (current && current.answering === p.id) card.classList.add("active");
    if ((state.leaderIds || []).includes(p.id) && (state.phase === "results" || state.phase === "tiebreak")) {
      card.classList.add("leader");
    }
    if (p.score < 0) card.classList.add("neg");
    const name = document.createElement("div");
    name.className = "pname";
    name.textContent = p.name;
    const score = document.createElement("div");
    score.className = "pscore";
    score.textContent = fmtScore(p.score);
    card.appendChild(name);
    card.appendChild(score);
    if (current && current.answering === p.id) {
      const tag = document.createElement("div");
      tag.className = "muted";
      tag.style.fontSize = ".8rem";
      tag.textContent = "отвечает…";
      card.appendChild(tag);
    }
    if (p.hints > 0) {
      const h = document.createElement("div");
      h.className = "hint-token";
      h.textContent = `💡 подсказка${p.hints > 1 ? " ×" + p.hints : ""}`;
      card.appendChild(h);
    }
    box.appendChild(card);
  }
  return box;
}

export function specialLabel(kind) {
  if (kind === "cat") return "🐈 Кот в мешке";
  if (kind === "auction") return "⚖ Вопрос-аукцион";
  return "";
}

/** Карточка вопроса (используется и на ТВ, и в пульте). */
export function renderQuestion(state, opts) {
  const o = opts || {};
  const cur = state.current;
  if (!cur) return document.createElement("div");
  const box = document.createElement("div");
  box.className = "q-card";

  const head = document.createElement("div");
  head.className = "row wrap";
  const cat = document.createElement("span");
  cat.className = "muted";
  const isMod = cur.stage === "modifier_buzz" || cur.stage === "modifier_choice" || cur.stage === "modifier_done";
  cat.textContent = isMod ? "Секретная клетка" : `${cur.category} · ${fmtScore(cur.value)}`;
  head.appendChild(cat);
  box.appendChild(head);

  if (cur.special) {
    const badge = document.createElement("div");
    badge.style.margin = "12px 0";
    badge.innerHTML = `<span class="special-badge">${esc(specialLabel(cur.special))}</span>`;
    box.appendChild(badge);
  }

  // Этап «Кот в мешке»: кто выбрал и кому передают
  if (cur.stage === "cat_give") {
    const p = document.createElement("div");
    p.className = "question-text";
    p.style.margin = "14px 0";
    p.textContent = `${playerName(state, state.picker)} выбрал «Кота в мешке». Кому его передать?`;
    box.appendChild(p);
    const t = document.createElement("div");
    t.className = "hint";
    t.textContent = cur.catTheme ? `Тема кота: ${cur.catTheme}` : "Тема кота откроется после передачи";
    box.appendChild(t);
    return box;
  }

  if (cur.stage === "cat_value") {
    const p = document.createElement("div");
    p.className = "question-text";
    p.style.margin = "14px 0";
    p.textContent = `${playerName(state, cur.holder)} получил «Кота в мешке»!`;
    box.appendChild(p);
    const t = document.createElement("div");
    t.className = "hint";
    t.textContent = cur.catTheme ? `Тема вопроса: ${cur.catTheme}. Выберите стоимость: минимальную или максимальную.` : "Выберите стоимость: минимальную или максимальную.";
    box.appendChild(t);
    return box;
  }

  if (cur.stage === "auction_bid") {
    const p = document.createElement("div");
    p.className = "question-text";
    p.style.margin = "14px 0";
    p.textContent = "Вопрос-аукцион! Игроки делают ставки.";
    box.appendChild(p);
    const t = document.createElement("div");
    t.className = "hint";
    t.textContent = `Номинал вопроса: ${fmtScore(cur.value)}. Максимальная ставка — сумма на счёте игрока.`;
    box.appendChild(t);
    return box;
  }

  // ---- Клетка-модификатор: вопроса нет, сюрприз тому, кто первым нажмёт кнопку ----
  if (cur.stage === "modifier_buzz" || cur.stage === "modifier_choice" || cur.stage === "modifier_done") {
    const m = cur.modifier || {};
    const big = document.createElement("div");
    big.className = "mod-big";
    big.textContent = "✨ МОДИФИКАТОР ✨";
    box.appendChild(big);

    if (cur.stage === "modifier_buzz") {
      const sub = document.createElement("div");
      sub.className = "hint";
      sub.style.fontSize = "clamp(16px, 1.8vw, 32px)";
      sub.textContent = "Кто первый нажмёт кнопку — того и сюрприз!";
      box.appendChild(sub);
      return box;
    }

    const who = document.createElement("div");
    who.className = "answer-box";
    who.style.marginTop = "12px";
    who.textContent = `Забирает: ${playerName(state, m.holder)}`;
    box.appendChild(who);

    if (cur.stage === "modifier_choice") {
      const sub = document.createElement("div");
      sub.className = "hint";
      sub.style.fontSize = "clamp(16px, 1.8vw, 30px)";
      sub.textContent =
        m.kind === "rob" ? "Выбирает, у кого забрать 500 очков…" : "Выбирает, с кем поменяться счётом…";
      box.appendChild(sub);
      return box;
    }

    if (m.text) {
      const t = document.createElement("div");
      t.className = "question-text";
      t.style.margin = "12px 0";
      t.textContent = m.text;
      box.appendChild(t);
    }
    return box;
  }

  // Обычный вопрос / открытый кот / аукцион разыгран
  const text = document.createElement("div");
  text.className = "question-text";
  text.style.margin = "14px 0";
  text.textContent = cur.text;
  box.appendChild(text);

  if (cur.stage === "open" || cur.stage === "cat_open" || cur.stage === "auction_open") {
    if (cur.solo) {
      const who = document.createElement("div");
      who.className = "hint";
      who.style.fontSize = "1.1rem";
      const nm = playerName(state, cur.answering || cur.holder);
      who.textContent = `Отвечает: ${nm}`;
      box.appendChild(who);
    } else if (cur.stage === "open") {
      const who = document.createElement("div");
      who.className = "hint";
      who.style.fontSize = "1.1rem";
      who.textContent = cur.excluded.length
        ? `Уже отвечали: ${cur.excluded.map((id) => playerName(state, id)).join(", ")}`
        : "Ждём, кто первым нажмёт кнопку…";
      box.appendChild(who);
    }
  }

  if (cur.stage === "answering" && cur.answering) {
    const who = document.createElement("div");
    who.className = "answer-box";
    who.style.background = "rgba(88,166,255,.14)";
    who.style.borderColor = "rgba(88,166,255,.6)";
    who.style.color = "#d7e9ff";
    who.textContent = `Отвечает: ${playerName(state, cur.answering)}`;
    box.appendChild(who);
  }

  if (cur.answer && (cur.revealed || cur.stage === "done" || o.showAnswer)) {
    const a = document.createElement("div");
    a.className = "answer-box";
    a.style.marginTop = "14px";
    a.textContent = `Ответ: ${cur.answer}`;
    box.appendChild(a);
  }

  if (cur.outcome) {
    const o2 = document.createElement("div");
    o2.style.marginTop = "12px";
    const nm = playerName(state, cur.outcome.pid);
    const d = cur.outcome.delta;
    o2.innerHTML = `<b style="color:${d >= 0 ? "#4ddc83" : "#ff8a8a"}">${esc(nm)}</b> <span class="muted">${d >= 0 ? "+" : "−"}${fmtScore(Math.abs(d))} ${cur.outcome.correct ? "· верно" : "· неверно"}</span>`;
    box.appendChild(o2);
  }

  return box;
}

/** Экран финала. */
export function renderFinal(state, opts) {
  const o = opts || {};
  const fin = state.final;
  const box = document.createElement("div");
  box.className = "final-box";

  const h = document.createElement("div");
  h.className = "round-title";
  h.textContent = "Финал";
  box.appendChild(h);

  if (fin.stage === "topics") {
    const p = document.createElement("div");
    p.className = "question-text";
    p.style.margin = "10px 0 18px";
    if (fin.remaining.length > 1 && fin.removingPid) {
      p.textContent = `${playerName(state, fin.removingPid)} убирает тему`;
    } else {
      p.textContent = "Игроки по очереди убирают темы, пока не останется одна.";
    }
    box.appendChild(p);

    const list = document.createElement("div");
    list.className = "topics-grid";
    const topics = (opts && opts.topics) || [];
    for (const t of topics) {
      const chip = document.createElement("div");
      chip.className = "topic-chip-static";
      chip.textContent = t.name;
      if (!fin.remaining.includes(t.index)) chip.classList.add("gone");
      list.appendChild(chip);
    }
    box.appendChild(list);
    return box;
  }

  const topic = fin.topic;
  if (fin.stage === "stakes" && topic) {
    const t = document.createElement("div");
    t.className = "question-text";
    t.style.margin = "10px 0";
    t.textContent = `Тема финала: ${topic.name}`;
    box.appendChild(t);
    const p = document.createElement("div");
    p.className = "hint";
    p.style.fontSize = "1.05rem";
    p.textContent = "Игроки делают ставки. Сумма — от 1 до своего счёта.";
    box.appendChild(p);
    return box;
  }

  if (fin.stage === "question" || fin.stage === "reveal") {
    if (topic) {
      const tt = document.createElement("div");
      tt.className = "hint";
      tt.style.fontSize = "1.05rem";
      tt.textContent = `Тема финала: ${topic.name}`;
      box.appendChild(tt);
    }
    const q = document.createElement("div");
    q.className = "question-text";
    q.style.margin = "10px 0";
    q.textContent = fin.text || "Вопрос финала";
    box.appendChild(q);
    if (fin.stage === "reveal" && fin.answer) {
      const a = document.createElement("div");
      a.className = "answer-box";
      a.textContent = `Ответ: ${fin.answer}`;
      box.appendChild(a);
    }
  }

  return box;
}

/** Итоги игры. */
export function renderResults(state) {
  const box = document.createElement("div");
  box.className = "results-list";
  const sorted = [...(state.players || [])].sort((a, b) => b.score - a.score);
  const medals = ["🥇", "🥈", "🥉"];
  sorted.forEach((p, i) => {
    const row = document.createElement("div");
    row.className = "result-row";
    if (p.id === state.winnerId) row.classList.add("win");
    row.innerHTML = `
      <div class="medal">${medals[i] || "•"}</div>
      <div class="nm">${esc(p.name)}</div>
      <div class="sc">${fmtScore(p.score)}</div>`;
    box.appendChild(row);
  });
  return box;
}

/** Перестрелка. */
export function renderTiebreak(state) {
  const tb = state.tiebreak;
  const box = document.createElement("div");
  const h = document.createElement("div");
  h.className = "round-title";
  h.textContent = "Перестрелка";
  box.appendChild(h);

  const list = document.createElement("div");
  list.className = "tb-list";
  (tb.questions || []).forEach((q, i) => {
    const row = document.createElement("div");
    row.className = "tb-step";
    if (i < tb.index) row.classList.add("done");
    if (i === tb.index) row.classList.add("now");
    row.innerHTML = `<span class="tb-val">${fmtScore(q.value)}</span>`;
    list.appendChild(row);
  });
  box.appendChild(list);

  const q = (tb.questions || [])[tb.index];
  const stage = tb.stage || "hidden";
  if (q) {
    const text = document.createElement("div");
    text.className = "question-text";
    text.style.margin = "16px 0";
    text.textContent = stage !== "hidden" ? q.text : `Вопрос ${tb.index + 1} · ${fmtScore(q.value)}`;
    box.appendChild(text);
    if (stage === "reveal" && q.answer) {
      const a = document.createElement("div");
      a.className = "answer-box";
      a.textContent = `Ответ: ${q.answer}`;
      box.appendChild(a);
    }
  } else if ((tb.questions || []).length === 0) {
    const p = document.createElement("div");
    p.className = "hint";
    p.textContent = "В паке нет вопросов для перестрелки.";
    box.appendChild(p);
  }
  return box;
}
