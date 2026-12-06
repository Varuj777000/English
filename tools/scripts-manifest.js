// =====================================================================
// tools/scripts-manifest.js — ИСТОЧНИК ПРАВДЫ о том, какие <script src>
// подключены на каждой странице и в каком порядке.
//
// Меняете список (новый data-файл, новая логика, новая страница) — правьте
// ТОЛЬКО этот файл и запустите:   node tools/sync-scripts.js
// Скрипт перепишет блок между <!-- scripts:begin --> и <!-- scripts:end -->
// в каждом .html и добавит к адресам ?v=<хеш файла> (сброс кэша браузера).
// node tools/check.js проверит, что страницы совпадают с манифестом.
//
// Порядок загрузки всегда такой: core → data-группы → логика (js/*.js) →
// контроллер страницы (js/pages/<имя>.js). У index.html логика встроена
// в сам .html (inline <script> после блока) — её скрипт не трогает.
// =====================================================================
"use strict";

// Именованные группы файлов (порядок внутри группы сохраняется)
const groups = {
  core: ["js/data.js"], // создаёт пустые DATA.* — всегда первым

  topics: ["data/topics.js"],
  exercises: [
    "data/exercises/a1.js", "data/exercises/a2.js", "data/exercises/b1.js",
    "data/exercises/b2.js", "data/exercises/c1.js",
    "data/exercises/listen-a1.js", "data/exercises/listen-a2.js", "data/exercises/listen-b1.js",
    "data/exercises/listen-b2.js", "data/exercises/listen-c1.js"
  ],
  // только диктанты (type: "listen") — этого хватает разделу «Говорение»
  listen: [
    "data/exercises/listen-a1.js", "data/exercises/listen-a2.js", "data/exercises/listen-b1.js",
    "data/exercises/listen-b2.js", "data/exercises/listen-c1.js"
  ],
  texts: ["data/reading/texts.js"],
  // счётчики каталога для главной; ГЕНЕРИРУЕТСЯ tools/sync-scripts.js из topics + exercises + texts
  catalogStats: ["data/catalog-stats.js"],
  words: [
    "data/words/a1.js", "data/words/a2.js", "data/words/b1.js", "data/words/b2.js", "data/words/c1.js"
  ],
  // вопросы стартового теста и контрольных + DATA.testPassages
  tests: ["data/placement-test.js", "data/checkpoints.js"],
  checkpoints: ["data/checkpoints.js"], // только контрольные (со своими текстами cp-tp-*)
  stories: [
    "data/stories/past.js", "data/stories/present.js", "data/stories/perfect.js",
    "data/stories/future.js", "data/stories/wordformation.js", "data/stories/passive.js",
    "data/stories/b2.js", "data/stories/mixed.js"
  ],
  verbs: ["data/verbs.js", "data/verb-examples.js"],
  verbsList: ["data/verbs.js"], // без предложений для тренировки — хватает счётчиков на главной
  writing: ["data/writing.js"],

  // Общая основа логики (одинакова почти везде)
  base: ["js/storage.js", "js/rules.js", "js/common.js"]
};

// Страницы: упорядоченный список групп и/или отдельных файлов.
// Элемент без «/» — имя группы, с «/» — путь к файлу.
// Комментарий у страницы: зачем нужны её данные.
const pages = {
  // темы (findTopic), вопросы тестов (DATA.checkpoints, DATA.testPassages), level.js перебирает DATA.topics
  // (placement-test.js не нужен: контрольные берут только свои тексты cp-tp-*, validateData это проверяет)
  "checkpoint.html": ["core", "topics", "checkpoints", "base", "js/validate.js", "js/level.js", "js/quiz-run.js", "js/pages/checkpoint.js"],

  // счётчики: темы, готовые числа упражнений/текстов (catalogStats вместо самих exercises и texts), слова (enrollNewWords, слово дня), глаголы (verbStats)
  "index.html": ["core", "topics", "catalogStats", "words", "verbsList",
    "base", "js/validate.js", "js/level.js", "js/words-store.js", "js/srs.js", "js/verbs.js"],

  // урок: planner берёт темы, упражнения, тексты и рассказы; srs — слова; итог урока ищет упражнение по id
  "lesson.html": ["core", "topics", "exercises", "texts", "stories", "words",
    "base", "js/speech.js", "js/validate.js", "js/level.js", "js/exercises.js", "js/story.js",
    "js/words-store.js", "js/srs.js", "js/planner.js", "js/pages/lesson.js"],

  // только темы (findTopic для названий)
  "mistakes.html": ["core", "topics", "base", "js/speech.js", "js/chat-import.js", "js/pages/mistakes.js"],

  // practiceTopics() считает упражнения по темам; findTopic — названия тем
  "progress.html": ["core", "topics", "exercises",
    "base", "js/validate.js", "js/level.js", "js/planner.js", "js/chart.js", "js/pages/progress.js"],

  // оспоренные ответы: упражнения, рассказы (storyGapQuestion), тексты; chat-import: темы и слова (addCustomWord → DATA.words)
  "settings.html": ["core", "topics", "exercises", "texts", "stories", "words",
    "base", "js/story.js", "js/speech.js", "js/validate.js", "js/level.js", "js/words-store.js",
    "js/chat-import.js", "js/pages/settings.js"],

  // пул фраз = диктанты (type: "listen") + темы (уровень темы фразы)
  "speaking.html": ["core", "topics", "listen",
    "base", "js/speech.js", "js/validate.js", "js/level.js", "js/exercises.js", "js/words-store.js",
    "js/srs.js", "js/speaking.js", "js/pages/speaking.js"],

  // рассказы + темы (названия тем пропусков)
  "stories.html": ["core", "topics", "stories",
    "base", "js/speech.js", "js/validate.js", "js/level.js", "js/exercises.js", "js/story.js",
    "js/pages/stories.js"],

  // стартовый тест: DATA.placement, DATA.checkpoints (повторный тест), DATA.testPassages, темы
  "test.html": ["core", "topics", "tests", "base", "js/validate.js", "js/level.js", "js/quiz-run.js", "js/pages/test.js"],

  // счётчики упражнений и вопросов к текстам по темам; buildClaudeText — темы
  "topics.html": ["core", "topics", "exercises", "texts",
    "base", "js/speech.js", "js/validate.js", "js/chat-import.js", "js/pages/topics.js"],

  // глаголы + предложения для тренировки; тем не нужно (applyAnswerToTopic работает только с прогрессом)
  "verbs.html": ["core", "verbs",
    "base", "js/speech.js", "js/validate.js", "js/exercises.js", "js/srs.js", "js/verbs.js",
    "js/pages/verbs.js", "js/pages/verbs-train.js"],

  // слова (DATA.words: enrollNewWords, wordByKey); темы не нужны — карточки «Мои ошибки» их не показывают
  "words.html": ["core", "words",
    "base", "js/speech.js", "js/validate.js", "js/level.js", "js/exercises.js", "js/words-store.js",
    "js/srs.js", "js/pages/words.js"],

  // задания письма + темы
  "writing.html": ["core", "topics", "writing",
    "base", "js/speech.js", "js/validate.js", "js/chat-import.js", "js/writing.js", "js/pages/writing.js"]
};

// Функции, которые обращаются к DATA.x только «переберу, что есть» и спокойно работают с пустой коллекцией:
// tools/check.js не считает это зависимостью страницы от данных.
const emptyOk = {
  ensureIndexes: ["exercises", "topics"] // js/common.js: строит индекс тем/упражнений, пустые списки допустимы
};

// Функции, чья зависимость от данных скрыта за индексом (в теле нет слова DATA.x):
// tools/check.js добавляет эти данные странице, которая такую функцию вызывает.
const implies = {
  findTopic: ["topics"],             // js/common.js
  exercisesOfTopic: ["exercises"]    // js/common.js
};

module.exports = { groups: groups, pages: pages, emptyOk: emptyOk, implies: implies };
