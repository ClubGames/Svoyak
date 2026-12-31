// Страница игрока: большая кнопка «Отвечаю!», свой счёт и мини-табло.
import { $, esc, fmtScore, fmtTime, toast, mountXmasDeco } from "./shared.js";
import { Net } from "./net.js";

const params = new URLSearchParams(location.search);
const ROOM = (params.get("room") || "").toUpperCase();
let NAME = (params.get("name") || "").trim();

if (!ROOM) {
  location.href = "/";
}
if (!NAME) {
  NAME = localStorage.getItem("svoyak_name") || "";
}
if (!NAME) {
  const n = prompt("Как вас зовут за игровым столом?");
  NAME = (n || "Игрок").trim().slice(0, 24);
}
localStorage.setItem("svoyak_name", NAME);

const els = {
  roomCode: $("#roomCode"),
  conn: $("#conn"),
  hello: $("#hello"),
  score: $("#score"),
  stateText: $("#stateText"),
  buzzBtn: $("#buzzBtn"),
  buzzSub: $("#buzzSub"),
  buzzLabel: $("#buzzBtn .buzz-label"),
  miniBoard: $("#miniBoard"),
  log: $("#log"),
};

els.roomCode.textContent = ROOM;
els.hello.textContent = `Привет, ${NAME}!`;

let state = null;
let lastSoundSeq = -1;
let buzzLockedUntil = 0;

mountXmasDeco();

const net = new Net({
  onOpen() {
    els.conn.className = "pl-conn ok";
    els.conn.textContent = "на связи";
    net.send({ type: "join", role: "player", room: ROOM, name: NAME });
  },
  onClose() {
    els.conn.className = "pl-conn bad";
    els.conn.textContent = "нет связи";
  },
  onError(m) {
    els.conn.className = "pl-conn bad";
    els.conn.textContent = "нет связи";
    els.log.textContent = m;
    toast(m);
  },
  onHello(msg) {
    els.conn.className = "pl-conn ok";
    els.conn.textContent = "на связи";
  },
  onState(s) {
    state = s;
    render();
  },
});
net.send({ type: "join", role: "player", room: ROOM, name: NAME });

// ---- звук на телефоне (короткий) ----
let audioCtx = null;
function beep(freq, dur, type = "sine", vol = 0.15) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = vol;
    o.connect(g).connect(audioCtx.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.stop(audioCtx.currentTime + dur);
  } catch {}
}

function render() {
  const st = state;
  if (!st) return;

  const me = st.you?.pid || null;
  const myPlayer = (st.players || []).find((p) => p.id === me);
  if (myPlayer) {
    els.hello.textContent = `Привет, ${myPlayer.name}!`;
    els.score.textContent = fmtScore(myPlayer.score);
    els.score.classList.toggle("neg", myPlayer.score < 0);
  }

  const cur = st.current;
  const btn = els.buzzBtn;
  btn.classList.remove("ready", "won", "lost");
  btn.disabled = true;

  if (st.phase === "lobby") {
    els.stateText.textContent = "Ждём начала игры…";
    els.buzzSub.textContent = "Кнопка появится, когда ведущий откроет вопрос";
    els.miniBoard.style.display = "none";
  } else if (st.phase === "board") {
    els.miniBoard.style.display = "block";
    renderMiniBoard(st);
    if (!cur) {
      els.stateText.textContent = "Ведущий выбирает вопрос…";
      els.buzzSub.textContent = "Кнопка появится, когда вопрос откроют";
    } else if (cur.stage === "modifier_buzz") {
      // Клетка-модификатор: кто первый нажал — того и сюрприз.
      if (cur.modifier && cur.modifier.pending) {
        els.stateText.textContent = "✨ МОДИФИКАТОР! Жми кнопку первым!";
        btn.disabled = false;
        btn.classList.add("ready");
        els.buzzSub.textContent = "Кто нажмёт первым — того и сюрприз";
      } else {
        els.stateText.textContent = cur.modifier && cur.modifier.holder === me ? "Сюрприз ваш!" : "Модификатор разыгран";
        els.buzzSub.textContent = cur.modifier && cur.modifier.text ? cur.modifier.text : "";
      }
    } else if (cur.stage === "modifier_choice" || cur.stage === "modifier_done") {
      els.stateText.textContent = cur.modifier && cur.modifier.holder === me ? "Сюрприз ваш!" : "Модификатор разыгран";
      els.buzzSub.textContent = (cur.modifier && cur.modifier.text) || "Ведущий решает на пульте";
    } else if (cur.stage === "hidden" || cur.stage === "cat_give" || cur.stage === "cat_value" || cur.stage === "auction_bid") {
      els.stateText.textContent = "Приготовьтесь!";
      els.buzzSub.textContent = "Вопрос ещё не открыт";
    } else if (cur.stage === "open") {
      if ((cur.excluded || []).includes(me)) {
        els.stateText.textContent = "Вы уже отвечали на этот вопрос";
        els.buzzSub.textContent = "Ждём ответа соперников";
      } else if (st.you && st.you.canBuzz) {
        els.stateText.textContent = "Вопрос открыт! Жмите кнопку!";
        btn.disabled = false;
        btn.classList.add("ready");
        els.buzzSub.textContent = "Нажмите первым — и вы отвечаете";
      } else {
        els.stateText.textContent = "Ждём, кто нажмёт первым…";
        els.buzzSub.textContent = "Нажмите, когда будете готовы";
      }
    } else if (cur.stage === "answering") {
      if (cur.answering === me) {
        els.stateText.textContent = "Вы отвечаете! Говорите громко и уверенно";
        btn.classList.add("won");
        els.buzzSub.textContent = "Ваш ответ";
      } else {
        els.stateText.textContent = `Отвечает ${nameOf(st, cur.answering)}…`;
        els.buzzSub.textContent = "Ждём решения ведущего";
      }
    } else if (cur.stage === "cat_open" || cur.stage === "auction_open") {
      if (cur.answering === me) {
        els.stateText.textContent = "Вы отвечаете!";
        btn.classList.add("won");
        els.buzzSub.textContent = "Ваш ответ";
      } else {
        els.stateText.textContent = `Отвечает ${nameOf(st, cur.answering)}…`;
      }
    } else if (cur.stage === "done") {
      els.stateText.textContent = cur.answer ? `Ответ: ${cur.answer}` : "Вопрос завершён";
      els.buzzSub.textContent = "Ждём следующий вопрос";
    }
  } else if (st.phase === "final") {
    els.miniBoard.style.display = "none";
    const fin = st.final;
    if (fin.stage === "topics") els.stateText.textContent = "Финал: игроки убирают темы";
    else if (fin.stage === "stakes") els.stateText.textContent = "Финал: делайте ставку на пульте ведущего";
    else if (fin.stage === "question") els.stateText.textContent = "Финал: обдумайте ответ (30 секунд)";
    else if (fin.stage === "reveal") els.stateText.textContent = "Финал: ответы раскрыты";
    els.buzzSub.textContent = "Кнопка в финале не нужна";
  } else if (st.phase === "tiebreak") {
    els.miniBoard.style.display = "none";
    els.stateText.textContent = "Перестрелка!";
    els.buzzSub.textContent = "Кнопка не нужна";
  } else if (st.phase === "results") {
    els.miniBoard.style.display = "none";
    const win = (st.players || []).find((p) => p.id === st.winnerId);
    els.stateText.textContent = win ? `Победитель: ${win.name}!` : "Игра завершена";
    els.buzzSub.textContent = "Спасибо за игру!";
  }
}

function nameOf(st, pid) {
  const p = (st.players || []).find((x) => x.id === pid);
  return p ? p.name : "—";
}

function renderMiniBoard(st) {
  // Показываем полный набор ячеек по номиналам
  const rows = [];
  const cats = st.categories || [];
  const depth = Math.max(0, ...cats.map((c) => c.cells.length));
  let html = `<div class="b-title">${esc(st.roundTitle || "Раунд " + (st.round + 1))}</div><div class="b-rows">`;
  for (let qi = 0; qi < depth; qi++) {
    html += `<div class="b-row">`;
    for (let ci = 0; ci < cats.length; ci++) {
      const cell = cats[ci].cells[qi];
      if (!cell) {
        html += `<div class="b-cell" style="visibility:hidden"></div>`;
      } else {
        html += `<div class="b-cell ${cell.used ? "used" : ""}">${cell.used ? "❄" : fmtScore(cell.value)}</div>`;
      }
    }
    html += `</div>`;
  }
  html += `</div>`;
  els.miniBoard.innerHTML = html;
}

// ---- кнопка ----
async function buzz() {
  if (!state || !state.you || !state.you.canBuzz) return;
  if (Date.now() < buzzLockedUntil) return;
  buzzLockedUntil = Date.now() + 600;
  if (navigator.vibrate) navigator.vibrate(60);
  beep(880, 0.12, "square", 0.18);
  net.send({ type: "buzz" });
  els.buzzBtn.disabled = true;
}
els.buzzBtn.addEventListener("click", buzz);
els.buzzBtn.addEventListener("touchstart", (e) => {
  e.preventDefault();
  buzz();
}, { passive: false });

// Разблокировка звука на iOS: первый тап включает AudioContext
document.addEventListener("pointerdown", () => {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
  } catch {}
}, { once: true });

// Тикающий таймер (если ведущий запустил)
setInterval(() => {
  if (!state) return;
  const t = state.timer;
  if (t && t.endsAt) {
    const left = Math.max(0, (t.endsAt - Date.now()) / 1000);
    if (state.current && state.current.stage !== "done" && state.current.stage !== "answering") {
      els.log.textContent = `Осталось ${fmtTime(left)} с`;
    }
  } else if (els.log.textContent.startsWith("Осталось")) {
    els.log.textContent = "";
  }
}, 250);
