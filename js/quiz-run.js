// =====================================================================
// quiz-run.js — общий «движок» прохождения для стартового теста
// (pages/test.js) и контрольной (pages/checkpoint.js).
//
// Здесь всё, что у этих двух страниц одинаково: экраны, показ вопроса,
// выбор варианта, ответ, адаптивный пропуск сложных блоков, клавиатура,
// сохранение хода под localStorage-ключом (чтобы продолжить позже),
// «живое» время и защита от двойного применения результата.
// В файлах страниц остаётся только своё: сборка списка вопросов,
// вступление, что применить к прогрессу, и страница результата.
//
// Ход (run) хранится так:
//   run = {
//     startedAt: "2026-10-01T10:00:00.000Z",
//     activeMs: 0, lastTick: 1700000000000, // «живое» время, см. tick
//     flow: ["g-a1-3", ...],  // порядок вопросов
//     index: 5,                // номер текущего вопроса в flow
//     answers: { "g-a1-3": { chosen: "Where", correct: true }, ... }
//   }
//
// Использование:
//   const quiz = createQuizRun({
//     runKey: "…",                  // ключ localStorage для хода
//     questionById: { id: вопрос }, // быстрый поиск вопроса
//     bank: function () { return [...]; },  // вопросы для evaluateTest
//     applyResult: function (progress, result) { ...; return extra; },
//     showResult: function (result, extra) { ... },
//     showIntro: function () { ... },
//     quitConfirm: "Прервать …?",
//     afterQuit: function () { ... }  // что показать после отказа от прохождения
//   });
//   Дальше: quiz.bindControls(), quiz.load(), quiz.start(flow), quiz.run …
// Нужны: storage.js (safeSetItem, loadProgress, saveProgress), common.js,
// level.js (evaluateTest, levelIndex), rules.js.
// =====================================================================

// Выбрать count элементов из списка: сначала случайный порядок «невиденных»
// (isUnseen(item) === true), затем, если не хватило, случайный порядок
// «виденных» — так тест в первую очередь показывает новое.
function pickPreferUnseen(items, count, isUnseen) {
  const unseen = shuffle(items.filter(isUnseen));
  const seen = shuffle(items.filter(function (i) { return !isUnseen(i); }));
  return unseen.concat(seen).slice(0, count);
}

// Одна ошибка в разборе (одинаковый вид на странице теста и контрольной)
function quizMistakeHtml(m, questionById) {
  const q = questionById[m.id];
  const topic = findTopic(q.topic);
  return (
    '<div class="mistake">' +
      '<p class="question">' + (q.passage ? '<span class="muted small">(вопрос к тексту) </span>' : "") + questionHtml(q.q) + "</p>" +
      '<p class="small">Ваш ответ: <span class="wrong">' + (m.chosen === null ? "не знаю" : escapeHtml(m.chosen)) + "</span>" +
      ' · Правильно: <span class="right">' + escapeHtml(q.answer) + "</span></p>" +
      (q.explain ? '<p class="small muted">' + escapeHtml(q.explain) + "</p>" : "") +
      (topic && topic.category !== "reading" ? '<p class="small"><a href="topics.html#' + topic.id + '">Правило: ' + escapeHtml(topic.title) + "</a></p>" : "") +
    "</div>"
  );
}

function createQuizRun(cfg) {
  const byId = cfg.questionById;
  const quiz = {
    run: null,          // текущее прохождение (или null)
    selected: null,     // выбранный вариант в текущем вопросе
    optionOrder: {}     // перемешанные варианты: порядок не меняется при перерисовке
  };

  // ---------- Экраны ----------

  quiz.showScreen = function (name) {
    ["intro", "question", "result"].forEach(function (v) {
      document.getElementById("view-" + v).classList.toggle("hidden", v !== name);
    });
    window.scrollTo(0, 0);
  };

  // Кнопки вопроса и клавиатура (вызывается один раз на DOMContentLoaded)
  quiz.bindControls = function () {
    document.getElementById("next-btn").addEventListener("click", function () {
      if (quiz.selected !== null) quiz.answerCurrent(quiz.selected);
    });
    document.getElementById("dont-know-btn").addEventListener("click", function () {
      quiz.answerCurrent(null);
    });
    document.getElementById("quit-btn").addEventListener("click", quiz.quit);
    document.addEventListener("keydown", quiz.onKeyDown);
  };

  // Клавиатура: 1–9 — выбор, Enter — далее
  quiz.onKeyDown = function (e) {
    if (document.getElementById("view-question").classList.contains("hidden")) return;
    if (e.key >= "1" && e.key <= "9") {
      quiz.selectOption(Number(e.key) - 1);
    } else if (e.key === "Enter" && quiz.selected !== null) {
      e.preventDefault();
      quiz.answerCurrent(quiz.selected);
    }
  };

  // ---------- Счётчики ----------

  // Сколько вопросов уже отвечено (без пропущенных)
  quiz.answeredCount = function () {
    return Object.keys(quiz.run.answers).filter(function (id) { return !quiz.run.answers[id].skipped; }).length;
  };

  // Сколько вопросов будет всего (без пропущенных)
  quiz.plannedCount = function () {
    return quiz.run.flow.filter(function (id) {
      return !(quiz.run.answers[id] && quiz.run.answers[id].skipped);
    }).length;
  };

  // ---------- Прохождение ----------

  quiz.start = function (flow) {
    quiz.run = {
      startedAt: new Date().toISOString(),
      activeMs: 0, lastTick: Date.now(), // «живое» время, см. tick
      flow: flow,
      index: 0,
      answers: {}
    };
    quiz.save();
    quiz.showQuestion();
  };

  // Текущий вопрос (пропуская уже отвеченные и пропущенные) или null, если вопросы кончились.
  quiz.currentQuestion = function () {
    const run = quiz.run;
    while (run.index < run.flow.length && run.answers[run.flow[run.index]]) {
      run.index += 1;
    }
    return run.index < run.flow.length ? byId[run.flow[run.index]] : null;
  };

  quiz.showQuestion = function () {
    const q = quiz.currentQuestion();
    if (!q) {
      quiz.finish();
      return;
    }
    quiz.selected = null;

    // Шапка: раздел, счётчик, полоска прогресса
    document.getElementById("q-section").textContent = TEST_SECTIONS[q.section];
    const done = quiz.answeredCount();
    const planned = quiz.plannedCount();
    document.getElementById("q-counter").textContent = "Вопрос " + (done + 1) + " из " + planned;
    document.getElementById("q-progress").style.width = Math.round(done / planned * 100) + "%";

    // Текст для чтения
    const passageBox = document.getElementById("q-passage");
    const passage = q.passage ? DATA.testPassages.find(function (p) { return p.id === q.passage; }) : null;
    passageBox.innerHTML = passage
      ? '<div class="card passage"><p class="muted small">Прочитайте текст и ответьте на вопрос.</p>' +
        passage.text.map(function (p) { return "<p>" + escapeHtml(p) + "</p>"; }).join("") + "</div>"
      : "";

    // Вопрос и варианты
    document.getElementById("q-text").innerHTML = questionHtml(q.q);
    if (!quiz.optionOrder[q.id]) quiz.optionOrder[q.id] = shuffle(q.options);
    const options = quiz.optionOrder[q.id];

    const box = document.getElementById("q-options");
    box.innerHTML = options.map(function (opt, i) {
      return '<button class="option" data-i="' + i + '"><span class="option-key">' + (i + 1) + "</span>" + escapeHtml(opt) + "</button>";
    }).join("");
    box.querySelectorAll(".option").forEach(function (btn) {
      btn.addEventListener("click", function () { quiz.selectOption(Number(btn.dataset.i)); });
    });

    document.getElementById("next-btn").disabled = true;
    quiz.showScreen("question");
  };

  quiz.selectOption = function (i) {
    const q = quiz.currentQuestion();
    const options = quiz.optionOrder[q.id];
    if (i < 0 || i >= options.length) return;
    quiz.selected = options[i];
    document.querySelectorAll("#q-options .option").forEach(function (btn) {
      btn.classList.toggle("selected", Number(btn.dataset.i) === i);
    });
    document.getElementById("next-btn").disabled = false;
  };

  // Записать ответ (chosen = null — «Не знаю») и перейти к следующему вопросу.
  quiz.answerCurrent = function (chosen) {
    const q = quiz.currentQuestion();
    if (!q) return;
    quiz.run.answers[q.id] = { chosen: chosen, correct: chosen === q.answer };
    quiz.tick();
    quiz.checkBlockStop(q);
    quiz.run.index += 1;
    quiz.save();
    quiz.showQuestion();
  };

  // Адаптивность: если блок (раздел + уровень) закончен и правильных ответов
  // в нём слишком мало, более сложные вопросы этого раздела пропускаются
  // (пропущенный вопрос считается неправильным).
  quiz.checkBlockStop = function (q) {
    const run = quiz.run;
    const block = run.flow.map(function (id) { return byId[id]; }).filter(function (x) {
      return x.section === q.section && x.level === q.level;
    });
    const finished = block.every(function (x) { return run.answers[x.id]; });
    if (!finished) return;

    const correct = block.filter(function (x) { return run.answers[x.id].correct; }).length;
    if (correct / block.length >= RULES.placement.stopBlockBelow) return;

    run.flow.forEach(function (id) {
      const x = byId[id];
      if (x.section === q.section && levelIndex(x.level) > levelIndex(q.level) && !run.answers[id]) {
        run.answers[id] = { chosen: null, correct: false, skipped: true };
      }
    });
  };

  // Завершение: оценить ответы, применить к прогрессу (cfg.applyResult), показать результат.
  quiz.finish = function () {
    const run = quiz.run;
    // Уже применено, но вкладку закрыли/обновили до clear — второй раз НЕ применяем,
    // просто показываем сохранённый результат.
    if (run.appliedAt && run.appliedResult) {
      const r = run.appliedResult, extra = run.appliedPreviousLevel;
      quiz.clear();
      cfg.showResult(r, extra);
      return;
    }
    const result = evaluateTest(cfg.bank(), run.answers);
    result.minutes = Math.max(1, Math.round((run.activeMs || 0) / 60000));
    // Вопросы, на которые вы реально ответили (без пропущенных по адаптивности) —
    // чтобы в следующий раз в первую очередь показать то, чего вы ещё не видели.
    result.askedIds = Object.keys(run.answers).filter(function (id) { return !run.answers[id].skipped; });

    const progress = loadProgress();
    const extra = cfg.applyResult(progress, result);
    // Сначала помечаем прохождение как применённое (с результатом), и только потом
    // сохраняем прогресс: при перезагрузке между записями результат не задвоится.
    run.appliedAt = Date.now();
    run.appliedResult = result;
    run.appliedPreviousLevel = extra;
    quiz.save();
    saveProgress(progress);

    quiz.clear();
    cfg.showResult(result, extra);
  };

  quiz.quit = function () {
    if (!confirm(cfg.quitConfirm)) return;
    quiz.clear();
    cfg.afterQuit();
  };

  // ---------- Сохранение прохождения ----------

  quiz.load = function () {
    try {
      const saved = JSON.parse(localStorage.getItem(cfg.runKey));
      if (!saved || !Array.isArray(saved.flow)) return null;
      // Если после обновления сайта какие-то вопросы исчезли — убираем их
      saved.flow = saved.flow.filter(function (id) { return byId[id]; });
      saved.lastTick = Date.now(); // возобновили: время простоя не считаем
      return saved;
    } catch (e) {
      return null;
    }
  };

  quiz.save = function () {
    safeSetItem(cfg.runKey, JSON.stringify(quiz.run));
  };

  quiz.clear = function () {
    localStorage.removeItem(cfg.runKey);
    quiz.run = null;
  };

  // Длительность = сумма «живых» промежутков между ответами, каждый не больше 5 минут
  // (иначе прохождение, продолженное на следующий день, показало бы ~1440 минут).
  quiz.tick = function () {
    const run = quiz.run;
    const now = Date.now();
    run.activeMs = (run.activeMs || 0) + Math.min(Math.max(now - (run.lastTick || now), 0), 5 * 60000);
    run.lastTick = now;
  };

  return quiz;
}
