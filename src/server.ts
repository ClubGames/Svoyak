#!/usr/bin/env bun
/**
 * Свояк — новогодняя игра.
 * Один исполняемый файл: поднимает веб-сервер, раздаёт интерфейс ведущего,
 * экран для телевизора и страницу игрока, синхронизирует всё по WebSocket.
 */
import { validatePack, type Pack } from "./pack.ts";
import { Game } from "./game.ts";
import { detectLan, displayAddresses, selfCheck, ensureWindowsFirewallRule, type LanInfo } from "./net.ts";

const VERSION = "1.4.0";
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

let lanInfo: LanInfo = { primary: null, list: [], warnings: [], source: "none" };

function localAddresses(): string[] {
  return displayAddresses(lanInfo).map((x) => x.address);
}

let serverPort = DEFAULT_PORT;

function publicUrlFor(room: Room): string {
  // Адрес, по которому к этому компьютеру могут подключиться телефоны и ТВ в сети.
  // Если ведущий уже открыл пульт по сетевому адресу (например, на телефоне), берём именно его:
  // так адреса совпадают с тем, что реально работает в этой сети (Wi-Fi, нужный интерфейс).
  const viaHost = originForHost(room).replace(/\/+$/, "");
  const hostIsRemote = !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/i.test(viaHost);
  if (hostIsRemote) return viaHost;
  return `http://${lanInfo.primary ?? "localhost"}:${serverPort}`;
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
  // Короткие ссылки для телефона: /h — пульт ведущего, /t — экран для ТВ
  "/h": "host.html",
  "/t": "tv.html",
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

function isPhoneUA(req: Request): boolean {
  const ua = req.headers.get("user-agent") || "";
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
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
    // На телефоне корень без параметров — сразу пульт ведущего (управлять игрой с телефона удобнее всего).
    // ?stay=1 отключает редирект, если на телефоне всё же нужно меню выбора роли.
    if (url.pathname === "/" && !url.search && isPhoneUA(req)) {
      return new Response(null, { status: 302, headers: { Location: "/host" } });
    }
    // Если открыть корень с ?room=... на телефоне (например, по QR) — это пульт ведущего.
    if (url.pathname === "/" && url.searchParams.get("room") && !url.searchParams.get("role")) {
      const qs = new URLSearchParams(url.search);
      qs.set("room", (qs.get("room") || "").toUpperCase());
      return Response.redirect(`/host?${qs.toString()}`, 302);
    }
    if (url.pathname === "/api/ping") {
      return new Response("pong", { headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    if (url.pathname === "/api/info") {
      return Response.json({
        version: VERSION,
        pack: packsCache[0]?.id ?? null,
        packs: packsCache.map((p) => ({ id: p.id, title: p.title })),
        addresses: localAddresses(),
        primary: lanInfo.primary,
        port: srv.port,
        rooms: [...rooms.keys()],
      });
    }
    if (url.pathname === "/api/net") {
      // Диагностика сети для пульта ведущего.
      const check = await selfCheck(serverPort, lanInfo.primary);
      return Response.json({
        version: VERSION,
        port: serverPort,
        primary: lanInfo.primary,
        source: lanInfo.source,
        addresses: displayAddresses(lanInfo).map((x) => ({ address: x.address, name: x.name, kind: x.kind })),
        warnings: lanInfo.warnings,
        selfCheck: check,
        platform: process.platform,
        room: [...rooms.keys()],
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

  // Определяем адрес в локальной сети (Wi-Fi/кабель), а не виртуальный адаптер.
  lanInfo = await detectLan();

  const port = serverPort;
  const primary = lanInfo.primary;
  const noOpen = process.argv.includes("--no-open") || process.env.SVOYAK_NO_OPEN === "1";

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

  if (primary) {
    console.log("  С телефона или телевизора в той же Wi-Fi сети (сканируйте QR на пульте):");
    console.log(`    Пульт ведущего:   http://${primary}:${port}/host`);
    console.log(`    Экран для ТВ:     http://${primary}:${port}/tv`);
    console.log(`    Вход для игроков: http://${primary}:${port}/`);
  } else {
    console.log("  ⚠ Не удалось определить адрес в локальной сети — телефон не подключится.");
    console.log("    Проверьте, что компьютер подключён к Wi-Fi или кабелю, и перезапустите программу.");
  }
  for (const w of lanInfo.warnings) console.log(`  ⚠ ${w}`);

  const others = displayAddresses(lanInfo).filter((x) => x.address !== primary);
  if (primary && others.length) {
    console.log("");
    console.log("  Другие адреса этого компьютера (если основной не открывается):");
    for (const a of others) {
      console.log(`    http://${a.address}:${port}/host   ${a.name}${a.kind === "virtual" ? " (виртуальный)" : ""}`);
    }
  }

  // Проверяем, что сервер доступен по сетевому адресу.
  const check = await selfCheck(port, primary);
  console.log("");
  if (check.ok) {
    console.log(`  ✔ Проверка: сервер отвечает по адресу ${primary}:${port}`);
  } else if (primary) {
    console.log(`  ⚠ Проверка не прошла (${check.detail}). Если телефон не открывает страницу:`);
    console.log("    1) разрешите программе доступ через брандмауэр Windows (появится запрос — нажмите «Да»);");
    console.log("    2) проверьте, что телефон подключён к той же Wi-Fi сети, а не к мобильному интернету;");
    console.log("    3) в роутере отключите «изоляцию клиентов» (AP isolation / гостевая сеть).");
  }

  // На Windows при первом запуске Windows сама покажет запрос брандмауэра,
  // но если его отклонили — предлагаем открыть порт явно (нужен ответ «Да» в UAC).
  if (process.platform === "win32" && !process.argv.includes("--no-firewall")) {
    const fw = await ensureWindowsFirewallRule(port);
    if (fw.ok && !fw.already) console.log(`  ✔ Брандмауэр: ${fw.detail}`);
    else if (!fw.ok) {
      console.log(`  ⚠ Не удалось открыть порт в брандмауэре (${fw.detail}).`);
      console.log("    Разрешите доступ вручную: «Брандмауэр Защитника Windows» → «Разрешить работу с приложением» → отметьте Svoyak/частные сети.");
    }
  }

  console.log("");
  console.log("  Как играть:");
  console.log("    1) Пульт ведущего — на этом компьютере (или откройте его на телефоне по адресу выше).");
  console.log("    2) Экран для ТВ — откройте /tv на телевизоре, приставке или втором экране.");
  console.log("    3) Игроки открывают / на телефонах — вводят код комнаты и жмут «Отвечаю!».");
  console.log("");
  console.log("  Остановить сервер: Ctrl+C");
  console.log("");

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
