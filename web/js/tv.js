// Экран для телевизора: только показывает игру, ничего не нажимает.
import { $, esc, fmtScore, fmtTime, toast } from "./shared.js";
import { renderBoard, renderPlayers, renderQuestion, renderFinal, renderResults, renderTiebreak } from "./render.js";
import { Net } from "./net.js";

const params = new URLSearchParams(location.search);
const ROOM = (params.get("room") || "MAIN").toUpperCase();
const ROLE = "tv";

let state = null;
let lastSoundSeq = -1;

const els = {
  top: $("#top"),
  logo: $("#logo"),
  roundTitle: $("#roundTitle"),
  players: $("#players"),
  main: $("#main"),
  timer: $("#timer"),
  footerNote: $("#footerNote"),
  netPill: $("#netPill"),
  qrCorner: $("#qrCorner"),
  qrImg: $("#qrImg"),
  roomCode: $("#roomCode"),
};

function connectBase() {
  return (params.get("connect") || location.origin).replace(/\/$/, "");
}

function qrDataUrl(text) {
  if (window.__makeQR) return window.__makeQR(text);
  return `/qr?text=${encodeURIComponent(text)}`;
}

function showQR() {
  const url = `${connectBase()}/?room=${ROOM}`;
  els.qrCorner.classList.remove("hidden");
  els.roomCode.textContent = ROOM;
  els.qrImg.src = qrDataUrl(url);
}

// ---- звуки (синтез, чтобы не тащить файлы) ----
let audioCtx = null;
function beep(freq, dur, type = "sine", vol = 0.12) {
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
function playSound(sound) {
  if (!sound || !sound.kind) return;
  switch (sound.kind) {
    case "buzz": beep(880, 0.18, "square", 0.15); break;
    case "correct": beep(660, 0.12); setTimeout(() => beep(990, 0.22), 110); break;
    case "wrong": beep(220, 0.3, "sawtooth", 0.12); break;
    case "select": beep(520, 0.1); break;
    case "show": beep(440, 0.12); setTimeout(() => beep(660, 0.16), 90); break;
    case "timeout": beep(180, 0.35, "triangle", 0.14); break;
    case "cat": beep(700, 0.1, "square"); setTimeout(() => beep(500, 0.16, "square"), 90); break;
    case "auction": beep(600, 0.1); setTimeout(() => beep(900, 0.14), 90); break;
    case "start": beep(523, 0.15); setTimeout(() => beep(659, 0.15), 130); setTimeout(() => beep(784, 0.3), 260); break;
    case "round": beep(392, 0.15); setTimeout(() => beep(523, 0.25), 140); break;
    case "final": beep(330, 0.25); setTimeout(() => beep(440, 0.25), 220); setTimeout(() => beep(660, 0.5), 440); break;
    case "reveal": beep(520, 0.15); setTimeout(() => beep(780, 0.3), 140); break;
    case "win": [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.3), i * 160)); break;
    case "timer": beep(300, 0.25, "triangle"); break;
    case "timer-stop": beep(250, 0.15, "triangle"); break;
    case "tiebreak": beep(440, 0.2, "triangle"); setTimeout(() => beep(660, 0.3, "triangle"), 200); break;
    case "final-question": beep(392, 0.2); setTimeout(() => beep(523, 0.35), 180); break;
    default: break;
  }
}

function render() {
  if (!state) return;
  document.title = `Свояк · ${state.roundTitle || "игра"} · ${ROOM}`;

  els.top.classList.toggle("hidden", state.phase === "lobby");
  els.logo.textContent = "СВОЯК · НОВЫЙ ГОД";
  els.roundTitle.textContent = state.roundTitle || "";

  els.players.innerHTML = "";
  if (state.phase === "lobby") {
    els.players.classList.add("hidden");
  } else {
    els.players.classList.remove("hidden");
    els.players.appendChild(renderPlayers(state));
  }

  if (state.sound && state.sound.seq !== lastSoundSeq) {
    lastSoundSeq = state.sound.seq;
    playSound(state.sound);
  }

  const main = els.main;
  main.innerHTML = "";
  main.className = "tv-main";
  main.appendChild(buildMain());
  updateTimer();
  els.footerNote.textContent = state.phase === "results" ? "Игра завершена" : "";
}

function buildMain() {
  const st = state;
  const wrap = document.createElement("div");
  wrap.className = "tv-question";

  if (st.phase === "lobby") {
    wrap.className = "tv-lobby";
    const url = `${connectBase()}/?room=${ROOM}`;
    wrap.innerHTML = `
      <h1>СВОЯК</h1>
      <div class="sub">Новогодняя игра ждёт! Играйте с этого экрана.</div>
      <div class="qr-wrap">
        <img id="lobbyQr" alt="QR">
        <div>
          <div class="sub">Комната</div>
          <div class="code-big">${esc(ROOM)}</div>
        </div>
      </div>
      <div class="sub">Телефоны-кнопки подключаются по QR или по адресу:</div>
      <div class="addr">${esc(url)}</div>`;
    setTimeout(() => {
      const img = wrap.querySelector("#lobbyQr");
      if (img) img.src = qrDataUrl(url);
    }, 0);
    return wrap;
  }

  if (st.phase === "board") {
    if (st.current) {
      wrap.appendChild(renderQuestion(st));
      return wrap;
    }
    return renderBoard(st, { interactive: false });
  }

  if (st.phase === "final") {
    wrap.appendChild(renderFinal(st, { topics: st.finalTopics || [] }));
    return wrap;
  }

  if (st.phase === "tiebreak") {
    wrap.appendChild(renderTiebreak(st));
    return wrap;
  }

  if (st.phase === "results") {
    wrap.className = "";
    const h = document.createElement("div");
    h.className = "tv-lobby";
    h.style.gap = "1vh";
    h.innerHTML = `<h1>Победитель</h1>`;
    wrap.appendChild(h);
    wrap.appendChild(renderResults(st));
    return wrap;
  }

  wrap.className = "tv-wait";
  wrap.textContent = "Ожидание…";
  return wrap;
}

function updateTimer() {
  const t = state && state.timer;
  if (!t || !t.endsAt) {
    els.timer.textContent = "";
    return;
  }
  const left = Math.max(0, (t.endsAt - Date.now()) / 1000);
  els.timer.textContent = fmtTime(left);
}
setInterval(updateTimer, 200);

const net = new Net({
  onState(s) {
    state = s;
    els.netPill.classList.remove("hidden");
    render();
  },
  onHello(msg) {
    if (msg.room && msg.room !== ROOM) {
      // комната ведущего ещё не создана — сообщим
      toast(`Комната ${ROOM} ещё не создана. Запустите игру на ведущем устройстве.`);
    }
  },
  onError(m) {
    if (!state) toast(m);
  },
  onClose() {
    els.netPill.classList.add("hidden");
  },
});

function register() {
  net.send({ type: "join", role: ROLE, room: ROOM });
}
const iv = setInterval(() => {
  if (net.connected) {
    clearInterval(iv);
    register();
  }
}, 150);

showQR();

// Открыть полноэкранный режим по двойному клику (удобно на ТВ-браузере)
document.addEventListener("dblclick", () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
});
