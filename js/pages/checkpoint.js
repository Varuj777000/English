// =====================================================================
// pages/checkpoint.js — контрольная проверка раз в 2 недели.
//
// Устроена почти так же, как стартовый тест (js/pages/test.js), только:
//   - вопросов меньше (около 30, ~10 минут) — банк в data/checkpoints.js;
//   - после неё пересчитывается уровень и приоритет ТОЛЬКО у тех тем,
//     что встретились в этой контрольной (см. applyCheckpointResult
//     в js/level.js) — остальные темы живут своей жизнью по занятиям;
//   - результат добавляется в progress.checkpoints — это история для
//     графика на странице прогресса.
//
// Ход контрольной хранится под ключом RUN_KEY, чтобы её можно было
// продолжить после закрытия страницы. Общая механика (вопрос, ответ,
// сохранение, время) — в js/quiz-run.js, как и у теста.
// =====================================================================

const RUN_KEY = "english-trainer-checkpoint-run";

const QUESTION_BY_ID = {};
DATA.checkpoints.forEach(function (q) { QUESTION_BY_ID[q.id] = q; });

const quiz = createQuizRun({
  runKey: RUN_KEY,
  questionById: QUESTION_BY_ID,
  bank: function () { return DATA.checkpoints; },
  // возвращает прежний уровень — его покажет страница результата
  applyResult: function (progress, result) { return applyCheckpointResult(progress, result); },
  showResult: showResult,
  showIntro: showIntro,
  quitConfirm: "Прервать контрольную? Ответы этого прохождения будут удалены.",
  afterQuit: showIntro
});

document.addEventListener("DOMContentLoaded", function () {
  quiz.bindControls();

  quiz.run = quiz.load();
  showIntro();
});

// ---------------------------------------------------------------------
// Вступление
// ---------------------------------------------------------------------

function showIntro() {
  const progress = loadProgress();
  const box = document.getElementById("intro-box");

  // Без стартового теста контрольная не имеет смысла — не с чем сравнивать
  if (!progress.placement) {
    box.innerHTML = '<div class="notice warn">Сначала пройдите <a href="test.html">стартовый тест</a> — ' +
      "без него не с чем будет сравнивать результат контрольной.</div>";
    quiz.showScreen("intro");
    return;
  }

  let html = "";

  // Когда следующая (или что контрольная просрочена)
  const due = isCheckpointDue(progress);
  const next = nextCheckpointDate(progress);
  if (!quiz.run) {
    if (due) {
      const overdue = daysBetween(next, todayStr());
      html += '<div class="notice warn">Пора пройти контрольную' +
        (overdue > 0 ? " — прошло уже " + (RULES.checkpoint.everyDays + overdue) + " дней с прошлой проверки" : "") +
        ".</div>";
    } else {
      html += '<p class="muted">Следующая контрольная — ' + formatDate(next) +
        " (через " + daysBetween(todayStr(), next) + " " + pluralRu(daysBetween(todayStr(), next), "день", "дня", "дней") +
        "). Пройти можно и раньше, если хотите.</p>";
    }
  }

  html +=
    "<div class=\"card\"><p>Контрольная короче стартового теста — примерно 20–30 вопросов (сколько именно, зависит от ваших ответов), 10–15 минут." +
    "После неё сайт пересчитает ваш уровень и обновит план занятий по темам, которые в ней встретились.</p>";

  if (quiz.run) {
    const done = quiz.answeredCount();
    html +=
      '<div class="btn-row"><button class="btn btn-primary" id="continue-btn">Продолжить (отвечено ' + done + " из " + quiz.plannedCount() + ")</button>" +
      '<button class="btn" id="restart-btn">Начать заново</button></div>';
  } else {
    html += '<div class="btn-row"><button class="btn btn-primary" id="start-btn">' +
      (due ? "Пройти контрольную" : "Пройти сейчас") + "</button></div>";
  }
  html += "</div>";

  // Последние результаты
  if (progress.checkpoints.length) {
    html += "<h2>Прошлые контрольные</h2><div class=\"card\">";
    progress.checkpoints.slice(-5).reverse().forEach(function (c) {
      const pct = c.answered ? Math.round(c.correct / c.answered * 100) : 0;
      html += '<div class="checkpoint-row"><span class="muted small">' + formatDate(c.date) + "</span>" +
        '<span class="badge ' + c.level + '">' + c.level + "</span>" +
        '<span class="muted small">' + c.correct + "/" + c.answered + " (" + pct + "%)</span></div>";
    });
    html += "</div>";
  }

  box.innerHTML = html;

  if (quiz.run) {
    document.getElementById("continue-btn").addEventListener("click", quiz.showQuestion);
    document.getElementById("restart-btn").addEventListener("click", function () {
      if (confirm("Начать контрольную заново? Текущие ответы будут удалены.")) startNewRun();
    });
  } else {
    document.getElementById("start-btn").addEventListener("click", startNewRun);
  }

  quiz.showScreen("intro");
}

// ---------------------------------------------------------------------
// Прохождение (логика такая же, как в стартовом тесте)
// ---------------------------------------------------------------------

// Банк вопросов (data/checkpoints.js) намного больше, чем нужно для одной
// контрольной — на каждый раз выбираем случайную часть, предпочитая
// вопросы, которых не было ни в одной из ваших прошлых контрольных
// (askedIds в progress.checkpoints). Раздел «Чтение» выбирается ЦЕЛЫМИ
// текстами (иначе можно было бы увидеть один вопрос текста, а другой —
// от другого текста, что бессмысленно).
function buildFlow() {
  const R = RULES.checkpoint;
  const progress = loadProgress();
  const seenIds = new Set();
  progress.checkpoints.forEach(function (c) { (c.askedIds || []).forEach(function (id) { seenIds.add(id); }); });

  const flow = [];
  Object.keys(TEST_SECTIONS).forEach(function (section) {
    LEVELS.forEach(function (level) {
      if (section === "reading") {
        // Группируем вопросы по тексту и берём текст(ы) целиком
        const byPassage = {};
        DATA.checkpoints.filter(function (q) { return q.section === "reading" && q.level === level; })
          .forEach(function (q) { (byPassage[q.passage] = byPassage[q.passage] || []).push(q); });
        const passageIds = Object.keys(byPassage);
        if (passageIds.length === 0) return;
        // Текст считается «невиденным», если ни один его вопрос вам раньше не задавали
        const isUnseen = function (pid) { return byPassage[pid].every(function (q) { return !seenIds.has(q.id); }); };
        pickPreferUnseen(passageIds, R.readingPassagesPerLevel, isUnseen)
          .forEach(function (pid) { byPassage[pid].forEach(function (q) { flow.push(q.id); }); });
      } else {
        const pool = DATA.checkpoints.filter(function (q) { return q.section === section && q.level === level; });
        if (pool.length === 0) return;
        const ids = pool.map(function (q) { return q.id; });
        pickPreferUnseen(ids, R.questionsPerLevel[section], function (id) { return !seenIds.has(id); })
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
// Результат
// ---------------------------------------------------------------------

function showResult(result, previousLevel) {
  const info = LEVEL_INFO[result.level];
  let html = "<h1>Результат контрольной</h1>";

  // Изменение уровня
  let levelChange = "";
  if (previousLevel && previousLevel !== result.level) {
    const up = levelIndex(result.level) > levelIndex(previousLevel);
    levelChange = '<p class="' + (up ? "trend up" : "trend down") + '">' +
      (up ? "▲ Уровень вырос: " : "▼ Уровень понизился: ") +
      '<span class="badge ' + previousLevel + '">' + previousLevel + "</span> → " +
      '<span class="badge ' + result.level + '">' + result.level + "</span></p>";
  } else if (previousLevel) {
    levelChange = '<p class="muted">Уровень подтверждён: остаётся <span class="badge ' + result.level + '">' + result.level + "</span></p>";
  }

  html +=
    '<div class="card level-hero">' +
      '<div class="level-big badge ' + result.level + '">' + result.level + "</div>" +
      "<div>" +
        "<h2>" + info.name + "</h2>" +
        levelChange +
        '<p class="muted small">' + formatDate(result.date) + " · правильных: " + result.correct + " из " + result.answered +
          (result.minutes ? " · время: " + result.minutes + " мин" : "") + "</p>" +
      "</div>" +
    "</div>";

  if (result.nearNext) {
    html += '<div class="notice good">Вы близки к уровню <b>' + result.nearNext + "</b>.</div>";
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
  html += "</div>";

  // Темы, встретившиеся в этой контрольной
  if (result.weakTopics.length) {
    html += "<h2>Стоит повторить</h2><p class=\"muted\">Эти темы встретились в контрольной с ошибками — " +
      "их приоритет в занятиях повышен.</p>" + topicListHtml(result.weakTopics);
  }
  if (result.strongTopics.length) {
    html += "<h2>Подтвердили знание</h2>" + topicListHtml(result.strongTopics);
  }
  html += '<p class="muted small">Полный список слабых и сильных тем (включая те, что не попали в эту ' +
    'короткую контрольную) — на <a href="progress.html">странице прогресса</a>.</p>';

  // Разбор ошибок
  const mistakes = result.mistakes.filter(function (m) { return QUESTION_BY_ID[m.id]; });
  if (mistakes.length) {
    html += '<h2>Разбор ошибок</h2><details class="topic"><summary><span class="topic-title">Показать ошибки (' +
      mistakes.length + ")</span></summary><div class=\"topic-body\">" + mistakes.map(function (m) { return quizMistakeHtml(m, QUESTION_BY_ID); }).join("") + "</div></details>";
  }

  html +=
    '<div class="btn-row" style="margin-top:24px">' +
      '<a class="btn btn-primary" href="progress.html">Страница прогресса</a>' +
      '<a class="btn" href="lesson.html">К занятию</a>' +
      '<button class="btn" id="retake-btn">Пройти ещё раз</button>' +
    "</div>";

  const view = document.getElementById("view-result");
  view.innerHTML = html;
  document.getElementById("retake-btn").addEventListener("click", function () {
    if (confirm("Пройти контрольную ещё раз? Уровень и приоритет затронутых тем пересчитаются заново.")) startNewRun();
  });
  quiz.showScreen("result");
}
