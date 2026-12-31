/**
 * Сетевые помощники: определяем адрес, по которому к этому компьютеру
 * реально можно подключиться с телефона/телевизора в той же Wi-Fi сети.
 *
 * Частая причина «не открывается на телефоне» — программа показывает IP
 * виртуального адаптера (WSL, VirtualBox, Hyper-V, Docker) вместо Wi-Fi.
 */
import { networkInterfaces } from "os";
import dgram from "node:dgram";

export type IfaceKind = "wifi" | "ethernet" | "other" | "virtual" | "linklocal" | "loopback";

export interface LanIface {
  address: string;
  name: string;
  kind: IfaceKind;
}

export interface LanInfo {
  /** Адрес, который показываем пользователю и кладём в QR. */
  primary: string | null;
  /** Все найденные адреса по убыванию полезности. */
  list: LanIface[];
  warnings: string[];
  /** Как определили адрес. */
  source: "route" | "interface" | "none";
}

const VIRTUAL_RE =
  /(vethernet|virtualbox|vbox|vmware|hyper-v|hyperv|loopback|teredo|isatap|wsl|docker|tailscale|zerotier|tun\d*|tap\d*|utun|bluetooth|бtooth|pseudo|npcap|wireguard|vpn)/i;
const WIFI_RE = /(wi-?fi|wireless|wlan|беспровод|безпровод)/i;
const ETH_RE = /(ethernet|以太|локальная сеть|сетевая|gigabit|realtek|intel)/i;

export function classify(name: string, address: string): IfaceKind {
  if (address.startsWith("127.")) return "loopback";
  if (address.startsWith("169.254.")) return "linklocal";
  if (VIRTUAL_RE.test(name)) return "virtual";
  if (WIFI_RE.test(name)) return "wifi";
  if (ETH_RE.test(name)) return "ethernet";
  return "other";
}

const KIND_RANK: Record<IfaceKind, number> = {
  wifi: 0,
  ethernet: 1,
  other: 2,
  virtual: 7,
  linklocal: 8,
  loopback: 9,
};

function rank(a: LanIface): number {
  let r = KIND_RANK[a.kind];
  if (a.kind !== "virtual" && a.kind !== "linklocal" && a.kind !== "loopback") {
    if (a.address.startsWith("192.168.")) r += 0;
    else if (a.address.startsWith("10.")) r += 0.1;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(a.address)) r += 0.2;
    else r += 0.5;
  }
  return r;
}

/** Адрес интерфейса, через который идёт маршрут по умолчанию (без отправки пакетов). */
export function defaultRouteAddress(timeoutMs = 1200): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v: string | null) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    try {
      const sock = dgram.createSocket("udp4");
      const timer = setTimeout(() => {
        try {
          sock.close();
        } catch {}
        finish(null);
      }, timeoutMs);
      sock.on("error", () => {
        clearTimeout(timer);
        try {
          sock.close();
        } catch {}
        finish(null);
      });
      sock.connect(80, "8.8.8.8", () => {
        clearTimeout(timer);
        let addr: string | null = null;
        try {
          addr = sock.address().address;
        } catch {}
        try {
          sock.close();
        } catch {}
        finish(addr);
      });
    } catch {
      finish(null);
    }
  });
}

function osInterfaces(): { name: string; address: string }[] {
  const out: { name: string; address: string }[] = [];
  try {
    const ifs = networkInterfaces();
    for (const [name, list] of Object.entries(ifs)) {
      for (const a of list ?? []) {
        if (a.family !== "IPv4" || a.internal) continue;
        out.push({ name, address: a.address });
      }
    }
  } catch {}
  return out;
}

/** На Windows получаем человеческие имена адаптеров (Wi-Fi, Ethernet...) через PowerShell. */
async function windowsInterfaceAliases(): Promise<{ alias: string; address: string }[]> {
  if (process.platform !== "win32") return [];
  try {
    const proc = Bun.spawn(
      [
        "powershell",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "Get-NetIPAddress -AddressFamily IPv4 | ForEach-Object { $_.IPAddress + '|' + $_.InterfaceAlias }",
      ],
      { stdout: "pipe", stderr: "ignore", stdin: "ignore" },
    );
    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
    }, 4000);
    const text = await new Response(proc.stdout).text();
    clearTimeout(timer);
    const out: { alias: string; address: string }[] = [];
    for (const line of text.split(/\r?\n/)) {
      const [address, alias] = line.split("|");
      if (address && alias && /^\d+\.\d+\.\d+\.\d+$/.test(address.trim())) {
        out.push({ address: address.trim(), alias: alias.trim() });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/** Определяет лучший адрес для подключения с других устройств. */
export async function detectLan(): Promise<LanInfo> {
  const warnings: string[] = [];
  const raw = osInterfaces();

  // Человеческие имена интерфейсов (на Windows — из PowerShell, иначе — системные).
  let aliases: { address: string; alias: string }[] = await windowsInterfaceAliases();
  const aliasOf = new Map<string, string>();
  for (const a of aliases) aliasOf.set(a.address, a.alias);

  const list: LanIface[] = raw.map((i) => {
    const name = aliasOf.get(i.address) ?? i.name;
    return { address: i.address, name, kind: classify(name, i.address) };
  });
  // Адреса, которые знает PowerShell, но которых нет в osInterfaces (редко) — добавим.
  for (const a of aliases) {
    if (!list.some((x) => x.address === a.address) && !a.address.startsWith("127.")) {
      list.push({ address: a.address, name: a.alias, kind: classify(a.alias, a.address) });
    }
  }
  list.sort((a, b) => rank(a) - rank(b));

  const routeAddr = await defaultRouteAddress();
  let primary: string | null = null;
  let source: LanInfo["source"] = "none";

  if (routeAddr && !routeAddr.startsWith("127.")) {
    const hit = list.find((x) => x.address === routeAddr);
    if (hit && hit.kind !== "virtual") {
      primary = hit.address;
      source = "route";
    } else if (!hit) {
      // Маршрутный адрес есть, но в списке интерфейсов его нет — всё равно он рабочий.
      primary = routeAddr;
      source = "route";
      list.unshift({ address: routeAddr, name: "Основной интерфейс", kind: classify("", routeAddr) });
    }
  }

  if (!primary) {
    const usable = list.find((x) => x.kind !== "virtual" && x.kind !== "linklocal" && x.kind !== "loopback");
    if (usable) {
      primary = usable.address;
      source = "interface";
    }
  }
  if (!primary) {
    const anyReal = list.find((x) => x.kind !== "loopback");
    if (anyReal) {
      primary = anyReal.address;
      source = "interface";
    }
  }

  const real = list.filter((x) => x.kind !== "loopback" && x.kind !== "virtual");
  if (!primary) {
    warnings.push("Не удалось определить адрес в локальной сети. Проверьте, подключён ли компьютер к Wi-Fi или кабелю.");
  } else if (primary.startsWith("169.254.")) {
    warnings.push(
      "Найден только служебный адрес 169.254.x.x — значит, компьютер не получил адрес от роутера. Телефон по такому адресу не подключится: проверьте Wi-Fi.",
    );
  } else if (!real.length) {
    warnings.push("Сетевые адреса не найдены — телефон не сможет подключиться.");
  }
  const virtualOnly = list.filter((x) => x.kind === "virtual").map((x) => x.address);
  if (virtualOnly.length && primary && virtualOnly.includes(primary)) {
    warnings.push(`Выбран адрес виртуального адаптера (${primary}). Если телефон не открывает страницу — попробуйте другой адрес из списка.`);
  }

  return { primary, list, warnings, source };
}

/** Адреса для показа пользователю (без loopback и служебных, если есть нормальные). */
export function displayAddresses(info: LanInfo): LanIface[] {
  const good = info.list.filter((x) => x.kind !== "loopback" && x.kind !== "linklocal");
  const rest = info.list.filter((x) => x.kind === "linklocal");
  const virtual = good.filter((x) => x.kind === "virtual");
  const real = good.filter((x) => x.kind !== "virtual");
  const out = [...real, ...virtual, ...rest];
  return out.slice(0, 6);
}

/** Проверяем, что сервер реально доступен по внешнему (LAN) адресу. */
export async function selfCheck(port: number, address: string | null): Promise<{ ok: boolean; detail: string }> {
  if (!address) return { ok: false, detail: "нет сетевого адреса" };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(`http://${address}:${port}/api/ping`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) return { ok: true, detail: `${address}:${port} отвечает` };
    return { ok: false, detail: `ответ ${res.status}` };
  } catch (e: any) {
    return { ok: false, detail: e?.message ?? "нет ответа" };
  }
}

/** Разрешаем входящие подключения в брандмауэре Windows (показывает запрос UAC). */
export async function ensureWindowsFirewallRule(port: number): Promise<{ ok: boolean; already: boolean; detail: string }> {
  if (process.platform !== "win32") return { ok: true, already: true, detail: "не Windows" };
  try {
    // Уже есть правило?
    const check = Bun.spawn(["netsh", "advfirewall", "firewall", "show", "rule", "name=Svoyak"], {
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    });
    const out = await new Response(check.stdout).text();
    await check.exited;
    if (out && /Svoyak/i.test(out)) {
      const match = out.match(/LocalPort:\s*(.+)/i);
      const ports = (match?.[1] ?? "").trim();
      if (!ports || ports.includes(String(port))) {
        return { ok: true, already: true, detail: "правило уже есть" };
      }
    }
  } catch {}

  try {
    // Добавляем правило с повышением прав (появится окно UAC — нажмите «Да»).
    const ps = `Start-Process -FilePath netsh -ArgumentList 'advfirewall','firewall','add','rule','name=Svoyak','dir=in','action=allow','protocol=TCP','localport=${port}','profile=any' -Verb RunAs -WindowStyle Hidden -Wait`;
    const proc = Bun.spawn(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps], {
      stdout: "ignore",
      stderr: "pipe",
      stdin: "ignore",
    });
    const errText = await new Response(proc.stderr).text();
    const code = await proc.exited;
    if (code === 0) return { ok: true, already: false, detail: `порт ${port} открыт в брандмауэре` };
    return { ok: false, already: false, detail: (errText || "").trim().slice(0, 200) || "отменено" };
  } catch (e: any) {
    return { ok: false, already: false, detail: e?.message ?? "ошибка" };
  }
}
