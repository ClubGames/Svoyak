#!/usr/bin/env bun
/**
 * Свояк — новогодняя игра.
 * Один исполняемый файл: поднимает веб-сервер, раздаёт интерфейс ведущего,
 * экран для телевизора и страницу игрока, синхронизирует всё по WebSocket.
 */
import { networkInterfaces } from "os";
import { validatePack, type Pack } from "./pack.ts";
import { Game } from "./game.ts";

const VERSION = "1.0.0";
const DEFAULT_PORT = 8080;
let listenPort = DEFAULT_PORT;
const ROOM_CODE_LEN = 4;

// ---------------------------------------------------------------------------
// Встроенные ассеты (web/ и packs/ попадают в exe через --asset)
// ---------------------------------------------------------------------------

function embeddedBytes(name: string): Uint8Array | null {
  const list = (Bun as any).embeddedFiles as any[] | undefined;
  if (!list) return null;
  const f = list.find((x: any) => x.name === name);
  return f ?? null;
}

async function readAsset(name: string): Promise<Uint8Array | null> {
  const emb = embeddedBytes(name);
  if (emb) return new Uint8Array(await emb.arrayBuffer());
  // Режим разработки: читаем с диска рядом с исходником.
  try {
    const f = Bun.file(name);
    if (await f.exists()) return new Uint8Array(await f.arrayBuffer());
  } catch {}
  // Рядом с исходником (запуск из другой рабочей папки) или рядом с exe.
  for (const base of [import.meta.dir, `${import.meta.dir}/..`, process.cwd()]) {
    try {
      const f = Bun.file(`${base}/${name}`);
      if (await f.exists()) return new Uint8Array(await f.arrayBuffer());
    } catch {}
  }
  return null;
}

function listEmbedded(prefix: string): string[] {
  const list = ((Bun as any).embeddedFiles ?? []) as any[];
  return list.map((f) => String(f.name)).filter((n) => n.startsWith(prefix));
}

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  ico: "image/x-icon",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
};

function contentType(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return MIME[ext] ?? "application/octet-stream";
}

// ---------------------------------------------------------------------------
// Паки
// ---------------------------------------------------------------------------

async function loadPacks(): Promise<{ id: string; title: string; pack: Pack }[]> {
  const names = new Set<string>();
  for (const n of listEmbedded("packs/")) if (n.endsWith(".json")) names.add(n);

  // В dev-режиме и при запуске из папки — подхватываем паки с диска.
  for (const dir of ["packs", `${import.meta.dir}/packs`, `${import.meta.dir}/../packs`]) {
    try {
      const glob = new Bun.Glob("*.json");
      for await (const f of glob.scan({ cwd: dir, onlyFiles: true })) names.add(`packs/${f}`);
    } catch {}
  }

  const packs: { id: string; title: string; pack: Pack }[] = [];
  for (const name of names) {
    const bytes = await readAsset(name);
    if (!bytes) continue;
    try {
      const raw = JSON.parse(new TextDecoder().decode(bytes));
      const pack = validatePack(raw);
      const id = pack.id || name.replace(/^.*\//, "").replace(/\.json$/, "");
      packs.push({ id, title: pack.title || id, pack });
    } catch (e: any) {
      console.warn(`Пак ${name} пропущен: ${e?.message ?? e}`);
    }
  }
  if (!packs.length) {
    // Аварийный минимальный пак, чтобы программа всегда запускалась.
    packs.push({
      id: "minimal",
      title: "Мини-пак (аварийный)",
      pack: validatePack({
        rounds: [
          {
            title: "Раунд 1",
            categories: [
              {
                name: "Новый год",
                questions: [
                  { value: 100, text: "Главное дерево Нового года.", answer: "Ёлка" },
                  { value: 200, text: "Сколько ударов бьют куранты?", answer: "12" },
                ],
              },
            ],
          },
        ],
        final: { topics: [{ name: "Снег", text: "Белые осадки.", answer: "Снег" }] },
      }),
    });
  }
  packs.sort((a, b) => a.title.localeCompare(b.title, "ru"));
  return packs;
}

// ---------------------------------------------------------------------------
// Комнаты и WebSocket
// ---------------------------------------------------------------------------

interface Client {
  id: string;
  ws: any;
  role: "host" | "tv" | "player" | "none";
  room: string | null;
  pid: string | null;
  name: string;
}

interface Room {
  code: string;
  game: Game;
  clients: Map<string, Client>;
  locked?: boolean;
}

const rooms = new Map<string, Room>();
let packsCache: { id: string; title: string; pack: Pack }[] = [];

function makeRoomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LEN; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    if (!rooms.has(code)) return code;
  }
  return "MAIN";
}

function ensureRoom(code: string): Room {
  let room = rooms.get(code);
  if (!room) {
    room = { code, game: new Game(packsCache, code), clients: new Map() };
    rooms.set(code, room);
  }
  return room;
}

function localAddresses(): string[] {
  const out: string[] = [];
  const ifs = networkInterfaces();
  for (const list of Object.values(ifs)) {
    for (const a of list ?? []) {
      if (a.family !== "IPv4" || a.internal) continue;
      if (!out.includes(a.address)) out.push(a.address);
    }
  }
  const rank = (ip: string) => {
    if (ip.startsWith("192.168.")) return 0;
    if (ip.startsWith("10.")) return 1;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
    if (ip.startsWith("169.254.")) return 9; // link-local: почти всегда бесполезен
    return 5;
  };
  out.sort((a, b) => rank(a) - rank(b));
  return out;
}

let serverPort = DEFAULT_PORT;

function publicUrlFor(_room: Room): string {
  // Адрес, по которому к этому компьютеру могут подключиться телефоны и ТВ в сети.
  return `http://${localAddresses()[0] ?? "localhost"}:${serverPort}`;
}

/** Адрес, по которому сам ведущий открыл пульт (может быть localhost). */
function originForHost(room: Room): string {
  for (const c of room.clients.values()) {
    if (c.role === "host" && (c as any).origin) return (c as any).origin;
  }
  return `http://localhost:${serverPort}`;
}

function broadcast(room: Room) {
  for (const c of room.clients.values()) {
    if (c.role === "none") continue;
    let snap: any;
    try {
      if (c.role === "player") {
        // Игроку не показываем чужие секреты: ответы скрыты в snapshot.
        snap = room.game.snapshot("player", c.pid ?? undefined);
        snap.publicUrl = publicUrlFor(room);
        snap.you = { pid: c.pid, name: c.name, canBuzz: c.pid ? room.game.canBuzz(c.pid) : false };
      } else if (c.role === "tv") {
        snap = room.game.snapshot("tv");
        snap.publicUrl = publicUrlFor(room);
      } else {
        // Ведущему — максимально подробная картина.
        snap = room.game.snapshot("host");
        snap.publicUrl = publicUrlFor(room);
        snap.hostOrigin = originForHost(room);
        snap.connected = {
          host: [...room.clients.values()].filter((x) => x.role === "host").length,
          tv: [...room.clients.values()].filter((x) => x.role === "tv").length,
          players: [...room.clients.values()].filter((x) => x.role === "player").length,
        };
      }
    } catch (e) {
      console.error("snapshot error", e);
      continue;
    }
    try {
      c.ws.send(JSON.stringify({ type: "state", state: snap }));
    } catch {}
  }
}

function send(c: Client, msg: any) {
  try {
    c.ws.send(JSON.stringify(msg));
  } catch {}
}

// ---------------------------------------------------------------------------
// Синтез звука? Нет — звук на клиенте. QR-код генерируем на клиенте.
// ---------------------------------------------------------------------------



// ---------------------------------------------------------------------------
// HTTP + WebSocket сервер
// ---------------------------------------------------------------------------

const ROUTES: Record<string, string> = {
  "/": "index.html",
  "/host": "host.html",
  "/tv": "tv.html",
  "/player": "player.html",
};

async function serveStatic(pathname: string): Promise<Response | null> {
  let p = pathname.endsWith("/") && pathname !== "/" ? pathname.slice(0, -1) : pathname;
  if (ROUTES[p]) p = ROUTES[p];
  const file = p.replace(/^\/+/, "");
  if (!file || file.includes("..")) return new Response("bad path", { status: 400 });

  const data = await readAsset(`web/${file}`);
  if (!data) return null;
  const headers: Record<string, string> = {
    "content-type": contentType(file),
    "cache-control": "no-store",
  };
  return new Response(data, { headers });
}

function serve(port: number) {
function make(port: number) {
return Bun.serve({
  port,
  hostname: "0.0.0.0",
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/ws") {
      const ok = srv.upgrade(req, { data: { httpOrigin: url.origin } } as any);
      if (ok) return undefined as any;
      return new Response("upgrade failed", { status: 400 });
    }
    if (url.pathname === "/api/info") {
      return Response.json({
        version: VERSION,
        pack: packsCache[0]?.id ?? null,
        packs: packsCache.map((p) => ({ id: p.id, title: p.title })),
        addresses: localAddresses(),
        port: srv.port,
        rooms: [...rooms.keys()],
      });
    }
    // Редирект на вход, если пользователь попал на корень без параметров
    if (url.pathname === "/enter") {
      return Response.redirect("/", 302);
    }
    if (url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204 });
    }
    const res = await serveStatic(url.pathname);
    if (res) return res;
    return new Response("Не найдено", { status: 404 });
  },
  websocket: {
    open(ws) {
      const prev = (ws as any).data || {};
      (ws as any).data = {
        id: Math.random().toString(36).slice(2),
        role: "none",
        room: null,
        pid: null,
        name: "",
        origin: prev.httpOrigin || "",
      };
    },
    message(ws, raw) {
      const c = (ws as any).data as Client & { ws?: any };
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      const client: Client = { ...c, ws: ws as any } as any;
      (ws as any).data = client;

      if (msg.type === "join") {
        const role = msg.role === "host" || msg.role === "tv" || msg.role === "player" ? msg.role : "none";
        let roomCode = String(msg.room || "").toUpperCase().slice(0, 8);
        // Если комнаты ещё нет, а заходит ведущий/ТВ — создаём/используем код.
        if (!roomCode) roomCode = rooms.size === 1 ? [...rooms.keys()][0] : makeRoomCode();
        if (!rooms.has(roomCode) && role === "player") {
          // Игрок пришёл раньше ведущего: создаём комнату с этим кодом.
        }
        const room = ensureRoom(roomCode);
        client.role = role;
        client.room = roomCode;
        if (role === "host" && (ws as any).data?.origin) (client as any).origin = (ws as any).data.origin;
        room.clients.set(client.id, client);

        if (role === "player") {
          const name = String(msg.name || "").trim().slice(0, 24) || "Игрок";
          client.name = name;
          const g = room.game;
          // Ищем игрока с таким именем; иначе занимаем свободное место «Игрок N»
          // или добавляем нового.
          let p = g.players.find((x) => x.name.toLowerCase() === name.toLowerCase());
          if (!p) {
            const freeIdx = g.players.findIndex(
              (x) => /^Игрок \d+$/.test(x.name) && ![...room.clients.values()].some((c) => c.role === "player" && c.pid === x.id),
            );
            if (freeIdx >= 0) {
              p = g.players[freeIdx];
              p.name = name;
            } else if (g.players.length < 6) {
              p = { id: Math.random().toString(36).slice(2, 10), name, score: 0 };
              g.players.push(p);
            } else {
              p = g.players.find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? g.players[0];
            }
          }
          client.pid = p.id;
        }
        send(client, { type: "hello", room: roomCode, role, id: client.id, pid: client.pid });
        broadcast(room);
        return;
      }

      if (msg.type === "action") {
        if (client.role !== "host" || !client.room) return;
        const room = rooms.get(client.room);
        if (!room) return;
        const err = room.game.apply(msg.action ?? msg);
        if (err) send(client, { type: "error", message: err });
        broadcast(room);
        return;
      }

      if (msg.type === "buzz") {
        if (client.role !== "player" || !client.room || !client.pid) return;
        const room = rooms.get(client.room);
        if (!room) return;
        const err = room.game.buzz(client.pid);
        if (err) send(client, { type: "error", message: err });
        broadcast(room);
        return;
      }

      if (msg.type === "ping") {
        send(client, { type: "pong" });
      }
    },
    close(ws) {
      const c = (ws as any).data as Client | undefined;
      if (!c || !c.room) return;
      const room = rooms.get(c.room);
      if (!room) return;
      room.clients.delete(c.id);
      broadcast(room);
    },
  },
});

}

  // Пытаемся открыть порт: при занятости пробуем следующий.
  for (let p = port, i = 0; i < 20; i++, p++) {
    try {
      return make(p);
    } catch (e) {
      lastServeError = e;
    }
  }
  throw lastServeError ?? new Error("Не удалось открыть порт");
}
let lastServeError: any = null;

// ---------------------------------------------------------------------------
// Старт
// ---------------------------------------------------------------------------

async function main() {
  packsCache = await loadPacks();
  for (const r of rooms.values()) r.game.packs = packsCache;

  // Порт из аргументов/переменной окружения, иначе 8080, при занятости — следующий.
  const argPort = process.argv.find((a) => /^--port=\d+$/.test(a));
  const wanted = Number(argPort?.split("=")[1] || process.env.SVOYAK_PORT || DEFAULT_PORT);
  const srv = serve(wanted);
  serverPort = srv.port ?? wanted;
  currentServer = srv;

  const addrs = localAddresses();
  const port = serverPort;
  console.log("");
  console.log("  ❄  СВОЯК — новогодняя игра  ❄");
  console.log("  --------------------------------------------");
  console.log(`  Версия: ${VERSION}`);
  console.log(`  Пакетов вопросов: ${packsCache.length}`);
  for (const p of packsCache) console.log(`    • ${p.title}`);
  console.log("");
  console.log("  Откройте на этом компьютере:");
  console.log(`    Пульт ведущего:   http://localhost:${port}/host`);
  console.log(`    Экран для ТВ:     http://localhost:${port}/tv`);
  console.log("");
  if (addrs.length) {
    console.log("  Адреса для других устройств в той же сети (телевизор, телефон):");
    for (const a of addrs) {
      console.log(`    http://${a}:${port}/tv`);
      console.log(`    http://${a}:${port}/  (вход для игроков)`);
    }
    console.log("");
  }
  console.log("  Как транслировать на телевизор:");
  console.log("    1) Нажмите «Открыть экран для ТВ» в пульте ведущего или откройте /tv");
  console.log("       на телевизоре/приставке в той же сети.");
  console.log("    2) Или используйте кнопку «Транслировать» в браузере (Chromecast / AirPlay).");
  console.log("");
  console.log("  Остановить сервер: Ctrl+C");
  console.log("");

  // Автоматически открываем пульт ведущего в браузере (если не отключено).
  const noOpen = process.argv.includes("--no-open") || process.env.SVOYAK_NO_OPEN === "1";
  if (!noOpen) {
    const url = `http://localhost:${port}/host`;
    try {
      if (process.platform === "win32") {
        Bun.spawn({ cmd: ["cmd", "/c", "start", "", url], stdout: "ignore", stderr: "ignore" });
      } else if (process.platform === "darwin") {
        Bun.spawn({ cmd: ["open", url], stdout: "ignore", stderr: "ignore" });
      } else {
        Bun.spawn({ cmd: ["xdg-open", url], stdout: "ignore", stderr: "ignore" });
      }
    } catch {}
  }
}

main().catch((e) => {
  console.error("Ошибка запуска:", e);
  process.exit(1);
});

// Аккуратное завершение
let currentServer: ReturnType<typeof serve> | null = null;
process.on("SIGINT", () => {
  console.log("\nДо встречи в Новом году!");
  try { currentServer?.stop(true); } catch {}
  process.exit(0);
});
