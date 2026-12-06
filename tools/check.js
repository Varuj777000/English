// =====================================================================
// tools/check.js — единая проверка сайта. Запуск:  node tools/check.js [--quick]
// Без зависимостей (Node 18+). Сайт НЕ меняется: файлы только читаются.
// Код выходит с кодом 1, если хоть одна проверка провалилась.
// =====================================================================
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.resolve(__dirname, "..");
const QUICK = process.argv.includes("--quick");
const RUNS = QUICK ? 10 : 100; // сколько раз строить урок на каждую пару уровень/минуты
const t0 = Date.now();

// ---------- Вывод результатов ----------
let failed = 0, warned = 0;
function report(name, problems, okInfo) {
  if (problems.length === 0) {
    console.log("PASS  " + name + (okInfo ? " — " + okInfo : ""));
  } else {
    failed++;
    console.log("FAIL  " + name + " — проблем: " + problems.length);
    problems.slice(0, 40).forEach(function (p) { console.log("        " + p); });
    if (problems.length > 40) console.log("        ... и ещё " + (problems.length - 40));
  }
}
function warn(msg) { warned++; console.log("WARN  " + msg); }

// ---------- Списки файлов ----------
function walk(dir) {
  let out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (e) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out = out.concat(walk(p));
    else out.push(p);
  });
  return out;
}
const rel = function (p) { return path.relative(ROOT, p).split(path.sep).join("/"); };

// <script src="..."> страницы, по порядку
function scriptsOf(htmlFile) {
  const html = fs.readFileSync(path.join(ROOT, htmlFile), "utf8");
  const res = [];
  // ?v=<хеш> (кэш-бастинг, ставит tools/sync-scripts.js) отбрасываем
  html.replace(/<script[^>]*\ssrc=["']([^"']+)["']/g, function (m, src) { res.push(src.replace(/\?.*$/, "")); });
  return res;
}
const htmlFiles = fs.readdirSync(ROOT).filter(function (f) { return f.endsWith(".html"); });
const pageScripts = {};
htmlFiles.forEach(function (f) { pageScripts[f] = scriptsOf(f); });

// Порядок загрузки: объединение lesson.html и settings.html
let order = [];
["lesson.html", "settings.html"].forEach(function (f) {
  pageScripts[f].forEach(function (s) { if (order.indexOf(s) === -1) order.push(s); });
});
order = order.filter(function (s) { return !s.startsWith("js/pages/"); }); // контроллеры страниц не нужны
// Файлы, которые есть на диске, но не на этих двух страницах: догружаем после списка
const onAnyPage = new Set();
htmlFiles.forEach(function (f) { pageScripts[f].forEach(function (s) { onAnyPage.add(s); }); });
const onDisk = walk(path.join(ROOT, "data")).map(rel).concat(
  fs.readdirSync(path.join(ROOT, "js")).filter(function (f) { return f.endsWith(".js"); }).map(function (f) { return "js/" + f; }));
onDisk.filter(function (f) { return f.endsWith(".js") && order.indexOf(f) === -1; }).forEach(function (f) {
  if (!onAnyPage.has(f)) warn("файл не подключён ни на одной странице: " + f);
  order.push(f); // вставляем перед логикой не нужно: data/* только пушит в DATA
});
// data/* должны идти до js/*, поэтому переставляем докачанные data-файлы вперёд логики
const firstLogic = order.findIndex(function (s) { return s.startsWith("js/") && s !== "js/data.js"; });
const extraData = order.filter(function (s, i) { return i > firstLogic && s.startsWith("data/"); });
order = order.filter(function (s) { return extraData.indexOf(s) === -1; });
order.splice(firstLogic, 0, ...extraData);

// ---------- Фейковое окружение ----------
function fakeEl() {
  const el = new Proxy(function () {}, {
    get: function (t, k) {
      if (k === Symbol.toPrimitive) return function () { return ""; };
      if (k === "style" || k === "classList" || k === "dataset") return fakeEl();
      if (k === "length") return 0;
      if (k === "innerHTML" || k === "textContent" || k === "value") return "";
      return fakeEl();
    },
    set: function () { return true; },
    apply: function () { return fakeEl(); }
  });
  return el;
}
function makeContext() {
const store = {};
const fakeDoc = {
  addEventListener: function () {}, getElementById: function () { return null; },
  querySelector: function () { return null; }, querySelectorAll: function () { return []; },
  createElement: function () { return fakeEl(); }, body: fakeEl(), documentElement: fakeEl(),
  title: "", readyState: "complete"
};
const sandbox = {
  console: console, setTimeout: function () {}, clearTimeout: function () {}, setInterval: function () {},
  document: fakeDoc, navigator: { userAgent: "node", language: "ru" },
  localStorage: {
    getItem: function (k) { return k in store ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; }
  },
  speechSynthesis: { getVoices: function () { return []; }, speak: function () {}, cancel: function () {}, onvoiceschanged: null },
  addEventListener: function () {}, location: { hash: "", href: "" }, URL: { createObjectURL: function () { return ""; } },
  Blob: function () {}
};
sandbox.window = sandbox;
return vm.createContext(sandbox);
}
const ctx = makeContext();
function ev(code) { return vm.runInContext(code, ctx); }

const loadErrors = [];
order.forEach(function (f) {
  const full = path.join(ROOT, f);
  if (!fs.existsSync(full)) return; // отсутствие файла ловит проверка 7
  try { new vm.Script(fs.readFileSync(full, "utf8"), { filename: f }).runInContext(ctx); }
  catch (e) { loadErrors.push(f + ": " + e.message); }
});
report("0. Загрузка " + order.length + " файлов в песочницу", loadErrors);
if (loadErrors.length) { console.log("Дальше проверять нельзя."); process.exit(1); }

const DATA = ev("DATA");
const exercises = DATA.exercises;
const graded = exercises.filter(function (e) { return e.type !== "listen"; });

// 1. validateData(): баннер ошибок рисует showDataErrors, список возвращается из функции
(function () {
  let errs = [];
  try { errs = ev("validateData()") || []; } catch (e) { errs = ["validateData упала: " + e.message]; }
  report("1. validateData()", errs.slice(), "структура данных в порядке");
})();

// 2. explain у каждого проверяемого упражнения
report("2. explain у упражнений",
  graded.filter(function (e) { return !e.explain || !String(e.explain).trim(); }).map(function (e) { return e.id; }),
  graded.length + " упражнений с объяснением");

// 3. Ответы упражнений
(function () {
  const p = [];
  let n = 0;
  exercises.forEach(function (e) {
    if (e.type === "choice") {
      n++;
      if (!Array.isArray(e.options) || e.options.indexOf(e.answer) === -1) p.push(e.id + ": answer нет среди options");
      return;
    }
    if (!Array.isArray(e.answers)) { p.push(e.id + ": нет answers"); return; }
    e.answers.forEach(function (a, i) {
      n++;
      const ok = e.type === "listen"
        ? ev("isAnswerCorrect")(a, e.answers)
        : ev("checkExerciseAnswer")(e, a);
      if (!ok) p.push(e.id + ": answers[" + i + "] «" + a + "» не принимается проверкой");
    });
    if (e.type === "listen") {
      // продиктованную фразу (q) тоже нужно принять как ответ
      if (!ev("isAnswerCorrect")(e.q, e.answers)) p.push(e.id + ": фраза q «" + e.q + "» не принимается как ответ");
    }
    if (e.type === "fix") {
      if (ev("isAnswerCorrect")(e.q, e.answers)) p.push(e.id + ": исходное неверное предложение принимается: «" + e.q + "»");
    }
  });
  report("3. Ответы упражнений", p, n + " ответов проверено");
})();

// 4. Рассказы
(function () {
  const p = [];
  let n = 0;
  DATA.stories.forEach(function (s) {
    s.gaps.forEach(function (g) {
      g.answers.forEach(function (a, i) {
        n++;
        if (!ev("storyAnswerOk")(s, g, a)) p.push(s.id + " #" + g.n + ": ответ «" + a + "» не принимается");
      });
      const v = ev("storyVerbOf")(s, g.answers[0]);
      if (v !== g.verb) p.push(s.id + " #" + g.n + ": storyVerbOf(«" + g.answers[0] + "») = " + v + ", а глагол пропуска " + g.verb);
    });
  });
  report("4. Рассказы", p, DATA.stories.length + " рассказов, " + n + " ответов");
})();

// 5. Регулярные выражения в заданиях письма
(function () {
  const p = [];
  let n = 0;
  DATA.writing.forEach(function (t) {
    (t.checks || []).forEach(function (c, i) {
      [["pattern", c.pattern], ["forbid", c.forbid]].forEach(function (pair) {
        if (pair[1] == null) return;
        n++;
        try { if (pair[1] instanceof RegExp) return; new RegExp(pair[1], "i"); }
        catch (e) { p.push(t.id + " checks[" + i + "]." + pair[0] + ": " + e.message); }
      });
    });
  });
  (DATA.writingPitfalls || []).forEach(function (w, i) {
    if (w.pattern != null && !(w.pattern instanceof RegExp)) {
      n++;
      try { new RegExp(w.pattern, "i"); } catch (e) { p.push("writingPitfalls[" + i + "]: " + e.message); }
    }
  });
  report("5. Регулярные выражения письма", p, n + " выражений");
})();

// 6. Дымовой тест планировщика
(function () {
  const p = [];
  const levels = ev("LEVELS");
  let lessons = 0;
  const hasWarm = ev("typeof buildWarmup") === "function";
  ctx.__lv = null;
  levels.forEach(function (lv) {
    [10, 20, 30].forEach(function (min) {
      for (let r = 0; r < RUNS; r++) {
        try {
          ctx.__lv = lv; ctx.__min = min;
          const res = ev("(function(){ const pr = defaultProgress(); pr.level = __lv; pr.vocabLevel = __lv;" +
            " const l = buildLesson(pr, __min); if (!l || !Array.isArray(l.items)) throw new Error('урок без items');" +
            (hasWarm ? " buildWarmup(pr);" : "") + " return l.items.length; })()");
          lessons++;
          if (res === 0) p.push(lv + "/" + min + " мин: пустой урок");
        } catch (e) { p.push(lv + "/" + min + " мин: " + e.message); break; }
      }
    });
  });
  try {
    ev("(function(){ const pr = defaultProgress(); pickStory(pr, 4); pickReviewItems(pr, 10); })()");
  } catch (e) { p.push("pickStory/pickReviewItems: " + e.message); }
  report("6. Планировщик (дымовой тест)", p, lessons + " уроков построено" + (hasWarm ? " + разминки" : ""));
})();

// 7. Согласованность подключений на страницах
(function () {
  const p = [];
  htmlFiles.forEach(function (f) {
    pageScripts[f].forEach(function (s) {
      if (/^https?:/.test(s)) return;
      if (!fs.existsSync(path.join(ROOT, s))) p.push(f + ": подключён " + s + ", но файла нет");
    });
  });
  report("7. Подключения на страницах", p, htmlFiles.length + " страниц");
  // Таблица data-файлов по страницам (только информация)
  const dataFiles = Array.from(onAnyPage).filter(function (s) { return s.startsWith("data/"); });
  console.log("\n  Таблица: какие data-файлы подключены на каких страницах (+ есть, . нет)");
  const w = Math.max.apply(null, dataFiles.map(function (s) { return s.length; }));
  console.log("  " + " ".repeat(w) + "  " + htmlFiles.map(function (f) { return f.slice(0, 3); }).join(" "));
  dataFiles.sort().forEach(function (s) {
    console.log("  " + s.padEnd(w) + "  " + htmlFiles.map(function (f) { return (pageScripts[f].indexOf(s) !== -1 ? "+" : ".").padEnd(3); }).join(" "));
  });
  console.log("  Страницы: " + htmlFiles.map(function (f) { return f.slice(0, 3) + "=" + f; }).join(", ") + "\n");
})();

// 8. Дубликаты id
(function () {
  const p = [];
  function dup(name, list) {
    const seen = new Set();
    list.forEach(function (id) {
      if (seen.has(id)) p.push(name + ": повторяется «" + id + "»");
      seen.add(id);
    });
  }
  dup("упражнения", exercises.map(function (e) { return e.id; }));
  dup("слова", DATA.words.map(function (w) { return w.en; }));
  dup("тексты", DATA.texts.map(function (t) { return t.id; }));
  dup("рассказы", DATA.stories.map(function (s) { return s.id; }));
  dup("темы", DATA.topics.map(function (t) { return t.id; }));
  dup("вопросы теста", DATA.placement.map(function (q) { return q.id; }));
  dup("вопросы контрольных", DATA.checkpoints.map(function (q) { return q.id; }));
  dup("письмо", DATA.writing.map(function (t) { return t.id; }));
  report("8. Дубликаты id", p, "упражнений " + exercises.length + ", слов " + DATA.words.length + ", текстов " + DATA.texts.length +
    ", рассказов " + DATA.stories.length + ", тем " + DATA.topics.length);
})();

// 9. Сохранение: «Уже знаю» доживает до перезагрузки; мусорный прогресс не ломает планировщик
(function () {
  const p = [];
  try {
    ctx.__r = null;
    const r = ev("(function(){ const pr = defaultProgress(); const w = DATA.words[0];" +
      " addWordToReview(pr, w.en); saveProgress(pr);" +
      " const fresh = loadProgress(); gradeReviewItem(fresh, { kind: 'word', ref: wordKey(w.en) }, 5, { known: true }); saveProgress(fresh);" +
      " const c = loadProgress().words[wordKey(w.en)]; return { interval: c.interval, known: c.knownByUser, want: RULES.words.knownInterval }; })()");
    if (r.interval !== r.want || r.known !== true) p.push("«Уже знаю» не сохранилось: interval=" + r.interval + ", knownByUser=" + r.known);
  } catch (e) { p.push("«Уже знаю»: " + e.message); }
  try {
    ev("(function(){ const g = normalizeProgress({ words: null, lessons: {}, otherMistakes: [{}], topics: { x: {} }, settings: 'a' });" +
      " if (!Array.isArray(g.lessons) || g.otherMistakes.length) throw new Error('типы не починены');" +
      " if (typeof g.topics.x.priority !== 'number') throw new Error('статистика темы не дополнена');" +
      " g.level = 'B1'; buildLesson(g, 20); buildWarmup(g); pickReviewItems(g, 10); })()");
  } catch (e) { p.push("normalizeProgress(мусор) + buildLesson: " + e.message); }
  report("9. Сохранение и нормализация прогресса", p, "«Уже знаю» сохраняется, мусор не ломает урок");
})();

// 10. Страницы грузят только нужные данные (tools/scripts-manifest.js)
(function () {
  const syncTool = require("./sync-scripts.js");
  const manifest = require("./scripts-manifest.js");

  // (a) страницы совпадают с манифестом
  report("10a. Страницы синхронизированы с манифестом", syncTool.sync(false).map(function (b) { return b + " — запустите: node tools/sync-scripts.js"; }),
    htmlFiles.length + " страниц");

  // Определения функций и констант верхнего уровня во всех js/*.js:
  // имя -> { file, body } (тело — до строки, где скобка закрывается в первой колонке)
  const defs = {};
  fs.readdirSync(path.join(ROOT, "js")).filter(function (f) { return f.endsWith(".js"); }).forEach(function (f) {
    indexDefs("js/" + f, fs.readFileSync(path.join(ROOT, "js", f), "utf8"));
  });
  function indexDefs(file, text) {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/);
      if (!m) continue;
      const name = m[1] || m[2];
      // конец определения: сама строка, если оператор в ней закончен; иначе первая строка с закрывающей скобкой в 1-й колонке
      let j = i;
      const one = lines[i].replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`/g, "");
      const bal = function (o, c) { return one.split(o).length - one.split(c).length; };
      const complete = /;\s*$/.test(lines[i]) && bal("{", "}") <= 0 && bal("(", ")") <= 0 && bal("[", "]") <= 0;
      if (!complete) while (j + 1 < lines.length && !(j > i && /^[}\]\)][;,)]*\s*$/.test(lines[j]))) j++;
      (defs[name] = defs[name] || []).push({ file: file, isFn: !!m[1] || /=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>)/.test(lines[i]), body: lines.slice(i, j + 1).join("\n") });
    }
  }
  function strip(code) { // комментарии и строки не считаем
    return code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
  }

  const dataLists = ["topics", "exercises", "texts", "words", "placement", "checkpoints", "testPassages", "stories", "verbs", "writing", "writingPitfalls", "verbExamples", "catalogStats"];
  const rows = [];
  const pAll = [];
  Object.keys(manifest.pages).forEach(function (page) {
    const problems = [];
    const files = syncTool.pageFiles(manifest, page);
    const logic = files.filter(function (f) { return !f.startsWith("js/pages/"); });
    const controllers = files.filter(function (f) { return f.startsWith("js/pages/"); });

    // (b) свежий контекст только со скриптами страницы + validateData()
    const pctx = makeContext();
    logic.forEach(function (f) {
      try { new vm.Script(fs.readFileSync(path.join(ROOT, f), "utf8"), { filename: f }).runInContext(pctx); }
      catch (e) { problems.push("загрузка " + f + ": " + e.message); }
    });
    const sizes = {};
    dataLists.forEach(function (n) {
      const v = vm.runInContext("DATA." + n, pctx);
      sizes[n] = Array.isArray(v) ? v.length : Object.keys(v).length;
    });
    if (vm.runInContext("typeof validateData", pctx) === "function") {
      try {
        (vm.runInContext("validateData()", pctx) || []).slice(0, 5).forEach(function (e) { problems.push("validateData (частичные данные): " + e); });
      } catch (e) { problems.push("validateData упала: " + e.message); }
    }

    // Корни анализа: контроллер страницы (или inline-скрипт index.html)
    let rootText = controllers.map(function (f) { return fs.readFileSync(path.join(ROOT, f), "utf8"); }).join("\n");
    if (page === "index.html") {
      const m = fs.readFileSync(path.join(ROOT, page), "utf8").match(/<script>([\s\S]*?)<\/script>/);
      rootText += "\n" + (m ? m[1] : "");
    }
    rootText = strip(rootText);
    // имена, определённые в самом контроллере, ищем в нём же
    const own = {};
    controllers.forEach(function (f) { indexDefs(f, fs.readFileSync(path.join(ROOT, f), "utf8")); });
    // (c) идём по графу вызовов: корень -> функции из загруженных файлов -> их тела
    const loaded = new Set(logic.concat(controllers));
    const seen = new Set();
    const needData = {}; // DATA.x -> откуда
    const missing = {};  // имя функции -> где вызвана
    function visit(text, from, fn) {
      const tolerant = (manifest.emptyOk && manifest.emptyOk[fn]) || [];
      ((manifest.implies && manifest.implies[fn]) || []).forEach(function (n) { if (!needData[n]) needData[n] = from; });
      (text.match(/DATA\.([A-Za-z]+)/g) || []).forEach(function (m) {
        const n = m.slice(5);
        if (tolerant.indexOf(n) === -1 && !needData[n]) needData[n] = from;
      });
      const re = /([A-Za-z_$][\w$]*)(\s*\()?/g;
      let m;
      while ((m = re.exec(text))) {
        const name = m[1], d = defs[name];
        if (!d || seen.has(name)) continue;
        const here = d.filter(function (x) { return loaded.has(x.file); });
        if (here.length) {
          seen.add(name);
          here.forEach(function (x) { visit(strip(x.body), name + " (" + x.file + ")", name); });
        } else if (m[2] && d.some(function (x) { return x.isFn; }) && text.slice(Math.max(0, m.index - 7), m.index) !== "typeof ") {
          if (!missing[name]) missing[name] = from + " -> " + d[0].file;
        }
      }
    }
    visit(rootText, page, null);
    Object.keys(needData).forEach(function (n) {
      if (dataLists.indexOf(n) !== -1 && !sizes[n]) problems.push("DATA." + n + " пуст на странице, а нужен: " + needData[n]);
    });
    Object.keys(missing).forEach(function (n) {
      problems.push("функция " + n + "() вызывается (" + missing[n] + "), но её файл не загружен на странице");
    });
    // «лишние» данные: загружены, но ни разу не нужны (только информация)
    const extra = dataLists.filter(function (n) { return sizes[n] && !needData[n] && n !== "verbExamples" && n !== "writingPitfalls" && n !== "testPassages"; });
    if (extra.length) warn(page + ": загружены, но не используются: DATA." + extra.join(", DATA."));
    problems.forEach(function (p) { pAll.push(page + ": " + p); });
    const bytes = files.reduce(function (a, f) { return a + fs.statSync(path.join(ROOT, f)).size; }, 0);
    rows.push(page.padEnd(15) + String(Math.round(bytes / 1024)).padStart(6) + " КБ   нужны: " + Object.keys(needData).filter(function (n) { return dataLists.indexOf(n) !== -1; }).join(", "));
  });
  report("10b/c. Каждая страница на своих данных: validateData, DATA.*, вызываемые функции", pAll, Object.keys(manifest.pages).length + " страниц");
  console.log("  " + rows.join("\n  ") + "\n");
})();

// 11. Регрессия нормализатора ответов: что обязано приниматься и что обязано отвергаться
(function () {
  const isOk = ev("isAnswerCorrect");
  // [ответ пользователя, эталон]: должно приниматься
  const accept = [
    ["He's working", "He is working"], ["He is working", "He's working"],
    ["She's been there", "She has been there"], ["She has been there", "She's been there"],
    ["It's late", "It is late"], ["What's that", "What is that"], ["There's a cat", "There is a cat"],
    ["Let's go", "Let's go"], ["Tom's working", "Tom is working"], ["Tom is working", "Tom's working"],
    ["Tom's been here", "Tom has been here"], ["Tom's book", "Tom's book"],
    ["7.30", "7:30"], ["7:30", "7.30"], ["at 7.30.", "at 7:30"],
    ["well-known", "well known"], ["well known", "well-known"], ["twenty-one", "twenty one"], ["e-mail", "e mail"],
    ["HELLO, World!", "hello world"], ["I’m here", "I'm here"], ["I'm here", "I am here"], ["I am here", "I'm here"],
    ["don't go", "do not go"], ["do not go", "don't go"], ["I have 5 cats", "I have five cats"],
    ["I have five cats", "I have 5 cats"]
  ];
  // [ответ пользователя, эталон]: должно отвергаться
  const reject = [
    ["Tom is book", "Tom's book"], ["Tom has book", "Tom's book"], ["the dog is bowl", "the dog's bowl"],
    ["", "Tom's book"], ["   ", "hello"], ["Let us go", "Let's go"], ["7:31", "7:30"], ["email", "e-mail"]
  ];
  const p = [];
  accept.forEach(function (c) { if (!isOk(c[0], [c[1]])) p.push("должно приниматься: «" + c[0] + "» при ответе «" + c[1] + "»"); });
  reject.forEach(function (c) { if (isOk(c[0], [c[1]])) p.push("должно отвергаться: «" + c[0] + "» при ответе «" + c[1] + "»"); });
  report("11. Нормализатор ответов (регрессия)", p, accept.length + " принимаются, " + reject.length + " отвергаются");
})();

const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log("\nИТОГО: " + (failed ? failed + " проверок провалено" : "все проверки пройдены") +
  ", предупреждений: " + warned + ", время " + secs + " с" + (QUICK ? " (--quick)" : ""));
process.exit(failed ? 1 : 0);
