// Экран для телевизора: только показывает игру, ничего не нажимает.
import { $, esc, fmtScore, fmtTime, toast } from "./shared.js";
import { renderBoard, renderPlayers, renderQuestion, renderFinal, renderResults, renderTiebreak } from "./render.js";
import { Net } from "./net.js";
import { makeQR } from "./qr.js";

const params = new URLSearchParams(location.search);
const ROOM = (params.get("room") || "MAIN").toUpperCase();
const ROLE = "tv";

let state = null;
let lastSoundSeq = -1;
let lastPhase = "";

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
  return makeQR(text);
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
    case "modifier": beep(740, 0.12, "square"); setTimeout(() => beep(988, 0.14, "square"), 110); setTimeout(() => beep(1319, 0.22, "square"), 220); break;
    case "dummy": beep(300, 0.18, "triangle", 0.12); break;
    case "final-question": beep(392, 0.2); setTimeout(() => beep(523, 0.35), 180); break;
    default: break;
  }
}

// ---- конфетти-пушка (победа и правильные ответы) ----
let confettiCanvas = null;
let confettiCtx = null;
let confettiParts = [];
let confettiRaf = 0;

function ensureConfetti() {
  if (confettiCanvas) return;
  confettiCanvas = document.createElement("canvas");
  confettiCanvas.id = "confetti";
  confettiCanvas.style.cssText =
    "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:1200";
  document.body.appendChild(confettiCanvas);
  confettiCtx = confettiCanvas.getContext("2d");
  const resize = () => {
    confettiCanvas.width = window.innerWidth;
    confettiCanvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener("resize", resize);
}

const CONFETTI_COLORS = ["#ffd35c", "#ff5c5c", "#5cd6ff", "#7dff9c", "#ff9cff", "#ffffff"];

/** Пушка: залп конфетти из нижних углов. */
function confettiBurst(count = 160) {
  try {
    ensureConfetti();
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = 0; i < count; i++) {
      const fromLeft = i % 2 === 0;
      const angle = (fromLeft ? -60 : -120) + (Math.random() * 30 - 15);
      const speed = 12 + Math.random() * 14;
      confettiParts.push({
        x: fromLeft ? 0 : w,
        y: h + 10,
        vx: Math.cos((angle * Math.PI) / 180) * speed,
        vy: Math.sin((angle * Math.PI) / 180) * speed,
        size: 6 + Math.random() * 8,
        color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0],
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        life: 0,
      });
    }
    if (!confettiRaf) confettiRaf = requestAnimationFrame(confettiTick);
  } catch {}
}

function confettiTick() {
  confettiRaf = 0;
  const ctx = confettiCtx;
  const cv = confettiCanvas;
  if (!ctx || !cv) return;
  ctx.clearRect(0, 0, cv.width, cv.height);
  const alive = [];
  for (const p of confettiParts) {
    p.life += 1;
    p.vy += 0.32; // гравитация
    p.vx *= 0.992;
    p.x += p.vx;
    p.y += p.vy;
    p.rot += p.vr;
    if (p.y < cv.height + 40 && p.life < 400) {
      alive.push(p);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.globalAlpha = p.life > 300 ? Math.max(0, 1 - (p.life - 300) / 100) : 1;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
  }
  confettiParts = alive;
  if (alive.length) confettiRaf = requestAnimationFrame(confettiTick);
  else ctx.clearRect(0, 0, cv.width, cv.height);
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
    if (state.sound.kind === "win") confettiBurst(220);
    else if (state.sound.kind === "correct") confettiBurst(60);
  }
  if (state.phase === "results" && lastPhase !== "results") confettiBurst(260);
  lastPhase = state.phase;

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
    h.className = "tv-lobby tv-win";
    h.style.gap = "1vh";
    const win = (st.players || []).find((p) => p.id === st.winnerId);
    h.innerHTML = `<h1>🏆 Победитель</h1>${win ? `<div class="win-name">${esc(win.name)} — ${fmtScore(win.score)}</div>` : ""}`;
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
