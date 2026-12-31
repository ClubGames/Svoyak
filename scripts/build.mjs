#!/usr/bin/env node
// Сборка «Свояка» в один исполняемый файл.
//   node scripts/build.mjs            — под текущую систему (Windows -> .exe)
//   node scripts/build.mjs win        — Windows x64 (.exe)
//   node scripts/build.mjs linux      — Linux x64
//   node scripts/build.mjs all        — Windows + Linux
//
// Используется Bun (bun build --compile --asset). Если Bun не установлен,
// скрипт пытается запустить npx bun.
import { spawnSync } from "child_process";
import { existsSync, mkdirSync, rmSync, statSync, readdirSync, readFileSync } from "fs";
import path from "path";
import os from "os";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "release");
const entry = path.join(root, "src", "server.ts");

function findBun() {
  const candidates = [];
  if (process.env.BUN) candidates.push(process.env.BUN);
  candidates.push("bun");
  candidates.push(path.join(os.homedir(), ".bun", "bin", process.platform === "win32" ? "bun.exe" : "bun"));
  for (const c of candidates) {
    try {
      const r = spawnSync(c, ["--version"], { stdio: "ignore" });
      if (r.status === 0) return { bin: c, args: [] };
    } catch {}
  }
  // fallback: npx bun
  try {
    const r = spawnSync("npx", ["--yes", "bun@1.5.0", "--version"], { stdio: "ignore" });
    if (r.status === 0) return { bin: "npx", args: ["--yes", "bun@1.5.0"] };
  } catch {}
  return null;
}

const targetArg = (process.argv[2] || "").toLowerCase();
const targetMap = {
  win: [{ name: "svoyak.exe", target: "bun-windows-x64" }],
  windows: [{ name: "svoyak.exe", target: "bun-windows-x64" }],
  linux: [{ name: "svoyak", target: "bun-linux-x64" }],
  all: [
    { name: "svoyak.exe", target: "bun-windows-x64" },
    { name: "svoyak", target: "bun-linux-x64" },
  ],
};

function defaultTarget() {
  if (process.platform === "win32") return "win";
  if (process.platform === "linux") return "linux";
  return "linux";
}

const which = targetArg || defaultTarget();
const targets = targetMap[which];
if (!targets) {
  console.error(`Неизвестная цель: ${which}. Используйте: win | linux | all`);
  process.exit(1);
}

if (!existsSync(entry)) {
  console.error(`Не найден вход: ${entry}`);
  process.exit(1);
}

const bun = findBun();
if (!bun) {
  console.error(
    "Bun не найден. Установите Bun: https://bun.sh/docs/installation (или npm i -g bun), затем повторите сборку.",
  );
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

// Проверяем, что пак вопросов валиден (простой JSON-parse + обязательные поля).
try {
  const packsDir = path.join(root, "packs");
  for (const f of readdirSync(packsDir).filter((x) => x.endsWith(".json"))) {
    const raw = JSON.parse(readFileSync(path.join(packsDir, f), "utf8"));
    if (!Array.isArray(raw.rounds) || !raw.rounds.length) throw new Error(`${f}: нет раундов`);
  }
} catch (e) {
  console.error("Ошибка в паках вопросов:", e.message);
  process.exit(1);
}

for (const t of targets) {
  const outfile = path.join(outDir, t.name);
  try {
    rmSync(outfile, { force: true });
  } catch {}

  console.log(`\n▶ Сборка ${t.name} (${t.target})…`);
  const args = [
    ...bun.args,
    "build",
    "--compile",
    "--trim",
    "--minify",
    `--target=${t.target}`,
    entry,
    "--outfile",
    outfile,
    "--asset",
    path.join(root, "web"),
    "--asset",
    path.join(root, "packs"),
  ];

  const r = spawnSync(bun.bin, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, BUN_INSTALL_CACHE_DIR: process.env.BUN_INSTALL_CACHE_DIR || "" },
  });
  if (r.status !== 0) {
    console.error(`✖ Ошибка сборки ${t.name}`);
    process.exit(r.status ?? 1);
  }

  try {
    const size = statSync(outfile).size;
    console.log(`✔ Готово: ${outfile} (${(size / 1024 / 1024).toFixed(1)} МБ)`);
  } catch {}

  if (process.platform !== "win32" && t.name.endsWith(".exe")) {
    console.log("  Это Windows-сборка: запускать на Windows.");
  }
}

console.log("\nГотово! Запустите файл из папки release — он поднимет игру в браузере.");
