// =====================================================================
// tools/sync-scripts.js — переписывает блок <script src> в каждом .html
// по tools/scripts-manifest.js.
//
//   node tools/sync-scripts.js          # записать изменения
//   node tools/sync-scripts.js --check  # только проверить (код 1, если не совпадает)
//
// Меняется ТОЛЬКО текст между <!-- scripts:begin --> и <!-- scripts:end -->.
// При первом запуске маркеры вставляются вокруг существующего блока
// <script src> (от первого до последнего); inline-скрипты не трогаются.
// Перед этим пересобирается data/catalog-stats.js (счётчики главной; в --check устаревший файл = ошибка).
// К каждому адресу добавляется ?v=<8 hex sha1 содержимого файла>.
// =====================================================================
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const BEGIN = "<!-- scripts:begin -->";
const END = "<!-- scripts:end -->";

// Список файлов страницы по манифесту (группы раскрыты, повторы убраны)
function pageFiles(manifest, page) {
  const out = [];
  manifest.pages[page].forEach(function (item) {
    const files = item.indexOf("/") === -1 ? manifest.groups[item] : [item];
    if (!files) throw new Error(page + ": неизвестная группа «" + item + "»");
    files.forEach(function (f) { if (out.indexOf(f) === -1) out.push(f); });
  });
  return out;
}

// Хеш без учёта перевода строк, чтобы CRLF/LF на разных машинах не меняли его
function fileHash(file) {
  const full = path.join(ROOT, file);
  if (!fs.existsSync(full)) throw new Error("нет файла " + file);
  const text = fs.readFileSync(full, "utf8").replace(/\r\n/g, "\n");
  return crypto.createHash("sha1").update(text).digest("hex").slice(0, 8);
}

// Новый текст страницы (или null, если в ней нет ни маркеров, ни <script src>)
function renderPage(manifest, page, html) {
  const eol = html.indexOf("\r\n") !== -1 ? "\r\n" : "\n";
  const lines = html.split(/\r?\n/);
  let b = lines.findIndex(function (l) { return l.indexOf(BEGIN) !== -1; });
  let e = lines.findIndex(function (l) { return l.indexOf(END) !== -1; });
  if (b === -1 || e === -1) {
    // первый запуск: блок от первого до последнего <script src>
    const isSrc = function (l) { return /<script[^>]*\ssrc=/.test(l); };
    b = lines.findIndex(isSrc);
    for (e = lines.length - 1; e >= 0 && !isSrc(lines[e]); e--) { /* ищем последний */ }
    if (b === -1) return null;
  }
  const indent = (lines[b].match(/^\s*/) || [""])[0];
  const tags = pageFiles(manifest, page).map(function (f) {
    return indent + '<script src="' + f + "?v=" + fileHash(f) + '"></script>';
  });
  const block = [indent + BEGIN].concat(tags, [indent + END]);
  return lines.slice(0, b).concat(block, lines.slice(e + 1)).join(eol);
}

// ---- data/catalog-stats.js: счётчики для главной (чтобы она не грузила упражнения и тексты) ----
const STATS_FILE = "data/catalog-stats.js";

// Текст генерируемого файла; данные читаются в песочнице vm так же, как их грузит страница
function renderCatalogStats() {
  const manifest = require("./scripts-manifest.js");
  const sandbox = {};
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  ["js/data.js"].concat(manifest.groups.topics, manifest.groups.exercises, manifest.groups.texts).forEach(function (f) {
    new vm.Script(fs.readFileSync(path.join(ROOT, f), "utf8"), { filename: f }).runInContext(sandbox);
  });
  const D = sandbox.DATA;
  const withEx = new Set(D.exercises.map(function (e) { return e.topic; }));
  const stats = {
    exercises: D.exercises.length,
    readingTexts: D.texts.filter(function (t) { return !t.listen; }).length,
    dialogues: D.texts.filter(function (t) { return t.listen; }).length,
    topicsWithExercises: D.topics.filter(function (t) { return withEx.has(t.id); }).map(function (t) { return t.id; })
  };
  return [
    "// =====================================================================",
    "// ГЕНЕРИРУЕТСЯ tools/sync-scripts.js — не править вручную.",
    "// Счётчики каталога для главной страницы: сколько упражнений, текстов и",
    "// диалогов, и у каких тем есть упражнения (index.html не грузит сами данные).",
    "// =====================================================================",
    "window.DATA.catalogStats = " + JSON.stringify(stats, null, 2) + ";",
    ""
  ].join("\n");
}

// Перезаписывает файл, если он устарел; возвращает true, если он был устаревшим
function syncCatalogStats(write) {
  const full = path.join(ROOT, STATS_FILE);
  const next = renderCatalogStats();
  const cur = fs.existsSync(full) ? fs.readFileSync(full, "utf8").replace(/\r\n/g, "\n") : null;
  if (cur === next) return false;
  if (write) fs.writeFileSync(full, next);
  return true;
}

// Возвращает список страниц, которые не совпадают с манифестом (при write=true — исправляет их)
function sync(write) {
  const manifest = require("./scripts-manifest.js");
  const bad = [];
  // сначала счётчики: от их содержимого зависит хеш ?v= в html
  if (syncCatalogStats(write)) bad.push(STATS_FILE);
  Object.keys(manifest.pages).forEach(function (page) {
    const file = path.join(ROOT, page);
    const html = fs.readFileSync(file, "utf8");
    const next = renderPage(manifest, page, html);
    if (next === null) { bad.push(page + " (нет блока <script src>)"); return; }
    if (next !== html) {
      bad.push(page);
      if (write) fs.writeFileSync(file, next);
    }
  });
  // страницы на диске, которых нет в манифесте
  fs.readdirSync(ROOT).filter(function (f) { return f.endsWith(".html"); }).forEach(function (f) {
    if (!manifest.pages[f]) bad.push(f + " (нет в tools/scripts-manifest.js)");
  });
  return bad;
}

module.exports = { sync: sync, pageFiles: pageFiles, fileHash: fileHash };

if (require.main === module) {
  const check = process.argv.indexOf("--check") !== -1;
  const bad = sync(!check);
  if (check) {
    if (bad.length) { console.log("Не совпадают с манифестом: " + bad.join(", ") + "\nЗапустите: node tools/sync-scripts.js"); process.exit(1); }
    console.log("Страницы совпадают с tools/scripts-manifest.js");
  } else {
    console.log(bad.length ? "Обновлено: " + bad.join(", ") : "Всё уже синхронизировано");
  }
}
