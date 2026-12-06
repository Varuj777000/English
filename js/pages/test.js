// =====================================================================
// pages/test.js — стартовый тест уровня и страница результата.
//
// Ход теста («прохождение») хранится отдельно от прогресса, под ключом
// RUN_KEY, чтобы можно было закрыть страницу и продолжить потом.
// Общая механика (вопрос, ответ, сохранение, время) — в js/quiz-run.js;
// формат хода описан там же.
// =====================================================================

const RUN_KEY = "english-trainer-test-run";

// Быстрый поиск вопроса по ID
const QUESTION_BY_ID = {};
// Знает вопросы обоих банков: при повторе теста часть вопросов берётся
// из банка контрольных (data/checkpoints.js).
DATA.placement.forEach(function (q) { QUESTION_BY_ID[q.id] = q; });
DATA.checkpoints.forEach(function (q) { QUESTION_BY_ID[q.id] = q; });

const quiz = createQuizRun({
  runKey: RUN_KEY,
  questionById: QUESTION_BY_ID,
  bank: function () { return DATA.placement.concat(DATA.checkpoints); },
  applyResult: function (progress, result) { applyPlacementResult(progress, result); },
  showResult: showResult,
  showIntro: showIntro,
  quitConfirm: "Прервать тест? Ответы этого прохождения будут удалены.",
  afterQuit: function () {
    const progress = loadProgress();
    if (progress.placement) showResult(progress.placement);
    else showIntro();
  }
});

document.addEventListener("DOMContentLoaded", function () {
  quiz.bindControls();

  quiz.run = quiz.load();
  const progress = loadProgress();

  if (quiz.run) showIntro();                          // есть незаконченный тест
  else if (progress.placement) showResult(progress.placement); // тест уже пройден
  else showIntro();                              // первый раз
});

// ---------------------------------------------------------------------
// Экраны
// ---------------------------------------------------------------------

function showIntro() {
  const progress = loadProgress();

  // Прошлый результат, если есть
  const prev = document.getElementById("intro-previous");
  if (progress.placement) {
    prev.innerHTML =
      '<div class="notice">Ваш последний результат: <span class="badge ' + progress.placement.level + '">' +
      progress.placement.level + "</span> от " + formatDate(progress.placement.date) +
      '. <a href="#" id="show-last">Посмотреть</a></div>';
    document.getElementById("show-last").addEventListener("click", function (e) {
      e.preventDefault();
      showResult(loadProgress().placement);
    });
  } else {
    prev.innerHTML = "";
  }

  // Кнопки
  const box = document.getElementById("intro-buttons");
  if (quiz.run) {
    const done = quiz.answeredCount();
    box.innerHTML =
      '<button class="btn btn-primary" id="continue-btn">Продолжить (отвечено ' + done + " из " + quiz.plannedCount() + ")</button>" +
      '<button class="btn" id="restart-btn">Начать заново</button>';
    document.getElementById("continue-btn").addEventListener("click", quiz.showQuestion);
    document.getElementById("restart-btn").addEventListener("click", function () {
      if (confirm("Начать тест заново? Текущие ответы будут удалены.")) startNewRun();
    });
  } else {
    box.innerHTML = '<button class="btn btn-primary" id="start-btn">Начать тест</button>';
    document.getElementById("start-btn").addEventListener("click", startNewRun);
  }

  quiz.showScreen("intro");
}

// ---------------------------------------------------------------------
// Прохождение теста
// ---------------------------------------------------------------------

// Порядок вопросов: раздел за разделом (грамматика → лексика → чтение),
// внутри раздела — от A1 к C1. Внутри одного уровня вопросы перемешиваются
// (кроме чтения: там вопросы к одному тексту идут подряд).
function buildFlow() {
  const progress = loadProgress();
  // Повтор: те же 58 вопросов запоминаются и завышают уровень,
  // поэтому берём свежие из объединённого банка.
  if (progress.placement) return buildRepeatFlow(progress);

  const flow = [];
  Object.keys(TEST_SECTIONS).forEach(function (section) {
    LEVELS.forEach(function (level) {
      let block = DATA.placement.filter(function (q) {
        return q.section === section && q.level === level;
      });
      if (section !== "reading") block = shuffle(block);
      block.forEach(function (q) { flow.push(q.id); });
    });
  });
  return flow;
}

// Повторный тест: столько же вопросов на раздел и уровень, сколько в обычном
// стартовом тесте, но из DATA.placement + DATA.checkpoints, и в первую очередь
// те, которых вы ещё не видели ни в прошлых тестах, ни в контрольных.
// Чтение выбирается целыми текстами.
function buildRepeatFlow(progress) {
  const seenIds = new Set();
  // У старых результатов нет askedIds: тогда считаем, что был задан весь исходный банк.
  const prevAsked = progress.placement.askedIds || DATA.placement.map(function (q) { return q.id; });
  prevAsked.forEach(function (id) { seenIds.add(id); });
  (progress.checkpoints || []).forEach(function (c) { (c.askedIds || []).forEach(function (id) { seenIds.add(id); }); });

  const pool = DATA.placement.concat(DATA.checkpoints);
  const flow = [];
  Object.keys(TEST_SECTIONS).forEach(function (section) {
    LEVELS.forEach(function (level) {
      const inBlock = function (q) { return q.section === section && q.level === level; };
      if (section === "reading") {
        const wanted = new Set(DATA.placement.filter(inBlock).map(function (q) { return q.passage; })).size;
        const byPassage = {};
        pool.filter(inBlock).forEach(function (q) { (byPassage[q.passage] = byPassage[q.passage] || []).push(q); });
        const isUnseen = function (pid) { return byPassage[pid].every(function (q) { return !seenIds.has(q.id); }); };
        pickPreferUnseen(Object.keys(byPassage), wanted, isUnseen)
          .forEach(function (pid) { byPassage[pid].forEach(function (q) { flow.push(q.id); }); });
      } else {
        const wanted = DATA.placement.filter(inBlock).length;
        const ids = pool.filter(inBlock).map(function (q) { return q.id; });
        pickPreferUnseen(ids, wanted, function (id) { return !seenIds.has(id); })
          .forEach(function (id) { flow.push(id); });
      }
    });
  });
  return flow;
}

function startNewRun() {
  quiz.start(buildFlow());
}

// ---------------------------------------------------------------------
// Страница результата
// ---------------------------------------------------------------------

function showResult(result) {
  const info = LEVEL_INFO[result.level];
  let html = "<h1>Результат теста</h1>";

  // Уровень
  html +=
    '<div class="card level-hero">' +
      '<div class="level-big badge ' + result.level + '">' + result.level + "</div>" +
      "<div>" +
        "<h2>" + info.name + "</h2>" +
        "<p>" + info.text + "</p>" +
        '<p class="muted small">' + formatDate(result.date) +
          " · правильных ответов: " + result.correct + " из " + result.answered +
          (result.minutes ? " · время: " + result.minutes + " мин" : "") + "</p>" +
      "</div>" +
    "</div>";

  if (result.nearNext) {
    html += '<div class="notice good">Вы близки к уровню <b>' + result.nearNext +
      "</b>: на его вопросах у вас уже хороший результат.</div>";
  }

  // По уровням
  html += "<h2>По уровням</h2><div class=\"card\">";
  LEVELS.forEach(function (lvl) {
    const s = result.byLevel[lvl];
    if (!s || s.total === 0) return;
    const notReached = s.skipped === s.total;
    const p = percent(s);
    html +=
      '<div class="bar-row">' +
        '<span class="badge ' + lvl + '">' + lvl + "</span>" +
        '<div class="bar"><div class="bar-fill ' + barClass(p) + '" style="width:' + (notReached ? 0 : p) + '%"></div></div>' +
        '<span class="bar-value">' + (notReached ? "не дошли" : p + "%") + "</span>" +
      "</div>";
  });
  html += '<p class="muted small">Уровень засчитывается, если на нём не меньше ' +
    Math.round(RULES.placement.levelPass * 100) + "% правильных ответов.</p></div>";

  // По разделам
  html += '<h2>По разделам</h2><div class="grid">';
  Object.keys(TEST_SECTIONS).forEach(function (section) {
    const s = result.bySection[section];
    if (!s) return;
    html += '<div class="stat"><div class="value">' + percent(s) + '%</div><div class="label">' +
      TEST_SECTIONS[section] + " (" + s.correct + " из " + s.total + ")</div></div>";
  });
  html += "</div>";

  // Слабые и сильные темы
  html += "<h2>Слабые темы</h2>";
  if (result.weakTopics.length) {
    html += '<p class="muted">Этим темам сайт будет уделять больше всего внимания в занятиях.</p>' + topicListHtml(result.weakTopics);
  } else {
    html += '<p class="muted">Ошибок на вашем уровне не найдено — отлично!</p>';
  }

  html += "<h2>Сильные темы</h2>";
  html += result.strongTopics.length
    ? '<p class="muted">Эти темы будут появляться реже — для повторения.</p>' + topicListHtml(result.strongTopics)
    : '<p class="muted">Пока нет тем, где все ответы правильные.</p>';

  // Разбор ошибок
  const mistakes = result.mistakes.filter(function (m) { return QUESTION_BY_ID[m.id]; });
  if (mistakes.length) {
    html += '<h2>Разбор ошибок</h2><details class="topic"><summary><span class="topic-title">Показать ошибки (' +
      mistakes.length + ")</span></summary><div class=\"topic-body\">" +
      mistakes.map(function (m) { return quizMistakeHtml(m, QUESTION_BY_ID); }).join("") + "</div></details>";
  }

  // Кнопки
  html +=
    '<div class="notice" style="margin-top:24px">Следующий шаг — ежедневные занятия. Они появятся на этапе 3 и будут опираться на этот результат.</div>' +
    '<div class="btn-row">' +
      '<button class="btn" id="retake-btn">Пройти тест заново</button>' +
      '<a class="btn" href="topics.html">Посмотреть правила</a>' +
    "</div>";

  const view = document.getElementById("view-result");
  view.innerHTML = html;
  document.getElementById("retake-btn").addEventListener("click", function () {
    if (confirm("Пройти тест заново? Уровень и приоритеты тем будут пересчитаны по новому результату.")) {
      startNewRun();
    }
  });
  quiz.showScreen("result");
}
