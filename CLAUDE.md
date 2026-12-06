# CLAUDE.md

Guidance for Claude Code when working in this repository. Content history and per-batch totals: `docs/HISTORY.md` (don't append batch logs here; add a short entry there instead).

## What this is

A self-contained English-learning website (Russian-language UI) for a single learner. Grammar/vocabulary exercises, a vocabulary bank, reading/listening texts, stories, irregular verbs, speaking, writing, placement test and biweekly checkpoints, all spanning CEFR A1–C1 (exercise depth varies by level — see HISTORY).

Hard constraints (never break them):
- Plain HTML/CSS/JS. **No build step, no backend, no external libraries/fonts, no AI/API calls at runtime.**
- Must keep working forever from a static host (GitHub Pages) **and directly from `file://`**.
- All progress lives in the browser's `localStorage`.
- Personal files (`journal.md`, `tutor-journal.md`, `chat-import-*.json`, `english-trainer-backup-*.json`) are gitignored and must never be committed or published.

## Load order and data files

Data files are JavaScript (`window.DATA.xxx.push(...)`), not JSON, because `fetch`/XHR of local JSON is blocked under `file://` while `<script src>` always works. Each page loads, in exactly this order via `<script>` tags: `js/data.js` (pre-creates empty `DATA` arrays) → only the `data/**/*.js` groups that page needs → `js/*.js` logic → that page's `js/pages/<name>.js`. **`tools/scripts-manifest.js` is the source of truth** (named groups + per-page ordered list, with a comment why each page needs its data). The block between `<!-- scripts:begin -->` and `<!-- scripts:end -->` in every `.html` is generated: after adding/removing/renaming a script (or editing any JS/data file — the tags carry `?v=<sha1 of file>` for cache-busting) run `node tools/sync-scripts.js`; never edit that block by hand. `node tools/check.js` fails if pages are out of sync, if `validateData()` reports errors on a page's partial data, or if a page's controller (transitively, via the call graph) needs a `DATA.*` collection or a function from a file the page does not load. `validateData()` skips cross-reference checks when the referenced collection is empty, so partial pages don't show false errors; the full validation runs in check.js. A new data file: add it to a group in the manifest (and to every page that needs it). Follow the format comment at the top of each `data/**/*.js`.

## File map

### data/
- `data/topics.js` — topic catalog: `id` (kebab-case), `level`, `category` (grammar|vocabulary|reading|other), Russian `explanation`, `examples`. Referenced by exercises, tests, chat-import.
- `data/exercises/{a1,a2,b1,b2,c1}.js` — graded exercises (`choice|fill|fix|translate`) per level; format in header of `a1.js`. `data/exercises/listen-{a1,a2,b1,b2,c1}.js` — dictations (`type:"listen"`), format in header of `listen-a2.js`.
- `data/stories/*.js` — mini-stories with a verb box (past, present, perfect, future, wordformation, passive, b2, mixed).
- `data/verbs.js` + `data/verb-examples.js` — irregular verbs (`{inf, past[], pp[], ru, group, tier, note, say?}`; examples map `inf` → [V2 sentence with `___`, V3 sentence with `___`, optional `{past:[...]}`]). `VERB_GROUPS` is in `js/data.js`.
- `data/reading/texts.js` — reading passages and listening dialogues (`listen: true`, `dlg-<level>-NNN`, lines `"Speaker: sentence"`, exactly two speakers, one colon per line), each with `choice` questions.
- `data/words/{a1..c1}.js` — vocabulary (`en`, `ru`, `example`, `level`, `tags`); `en` is the id.
- `data/placement-test.js` — adaptive placement test + `DATA.testPassages`. `data/checkpoints.js` — oversized checkpoint bank (same shape, shares `testPassages`, ids `cp-tp-…`).
- `data/writing.js` — `DATA.writing` tasks and `DATA.writingPitfalls`.

### js core
- `js/data.js` — `window.DATA`, `window.LEVELS = ["A1","A2","B1","B2","C1"]`, `VERB_GROUPS`. Loaded first.
- `js/storage.js` — ALL `localStorage` access. `loadProgress()`/`saveProgress()` are the only way to touch persisted state; `defaultProgress()` defines the shape; `normalizeProgress()` upgrades old backups; streak/activity (`recordActivity`, `updateStreak`) and date helpers (`todayStr`, `daysBetween`, `addDays`); `maybeAutoBackup`/`downloadProgressFile`; `saveTopicSnapshot`.
- `js/rules.js` — every tunable number (priority, status, lesson, nextLevel, checkpoint, placement, words, verbs, speaking, writing, warmup, goals, backup). Also `applyAnswerToTopic()` and `topicStatus()` (`new|weak|normal|mastered`).
- `js/level.js` — `evaluateTest`, `determineLevel`, `applyPlacementResult`, `applyCheckpointResult`, checkpoint-due calculation, `effectiveVocabLevel(progress)` (`settings.vocabLevelManual` → `progress.vocabLevel` → `progress.level`).
- `js/planner.js` — `buildLesson`, `buildWarmup`, `arrangeItems`, `isNextLevelUnlocked`, `pickRetryExercise`, `pickMistakeItems`, `pickListenItems`, `pickText`, `pickStory`/`isStoryDue`.
- `js/srs.js` — SM-2 (`applySm2`), review queue (`pickReviewItems`), card rendering (`renderReviewCard`), `enrollNewWords`, cloze direction; `applyReviewResult(progress, item, result)` — the one place that records a review answer (grade + activity + dispute), used by lesson and words pages.
- `js/exercises.js` — renders one exercise and grades answers (`isAnswerCorrect`/`checkExerciseAnswer`: case, punctuation, apostrophes, contractions, spelled numbers 0–20, edit-distance near-miss). The most test-worthy file.
- `js/validate.js` — `validateData()` (incl. `validateStories`, `validateVerbs`, `validateWritingData`) runs on every page load and shows a red banner on structural errors.
- `js/common.js` — shared chrome: `NAV_ITEMS`, `renderHeader`, `escapeHtml`/`richText` (`**bold**`), `shuffle`, `pluralRu(n, one, few, many)` (the ONLY Russian plural helper), lookup helpers with lazy indexes (`findTopic`, `exercisesOfTopic` — returns a shared array, never mutate it), `showPageBanner`; runs header and `validateData()` on DOMContentLoaded.
- `js/speech.js` — pronunciation via `window.speechSynthesis`; `speakButtonHtml()`; one delegated click listener for `.speak-btn`.
- `js/story.js` — `renderStory`, `storyVerbOf`, `storyAnswerOk`, `applyStoryResults` (the one place that records a finished story).
- `js/verbs.js` — irregular-verb training logic (`pickVerbSession`, `buildVerbQuestion`, `gradeVerbQuestion`, `wrongForms`, `recordVerbAnswer`).
- `js/speaking.js` — shadowing practice, `compareSpoken`, `speakingPool`, `gradeSpeaking`.
- `js/writing.js` — word counting, `checks`, pitfalls, writing progress.
- `js/chat-import.js` — parses the `chat-import` JSON pasted from a Claude chat (format in README.md and `topics.html`); `addMyMistake`; `buildClaudeText` (shared with writing and `topics.html`).
- `js/words-store.js` — manual vocabulary: `parseWordList`, `addCustomWord`.
- `js/quiz-run.js` — `createQuizRun(cfg)`: shared engine of the placement test and checkpoint (screens, answering, adaptive block stop, resume, active time, `appliedAt` double-apply guard); `test.js`/`checkpoint.js` keep only their flow building, result application and rendering.
- `js/chart.js` — hand-built inline SVG level chart (CSS classes use theme custom properties).
- `css/style.css` — single stylesheet; theme colors are custom properties on `:root` with a `prefers-color-scheme: dark` block; system fonts only.

### js/pages/
One controller per page: `topics, test, lesson, words, checkpoint, progress, settings, stories, verbs, verbs-train, speaking, writing, mistakes` (`index.html` has its logic inline). In-progress tests/lessons are persisted under their own `localStorage` keys (`RUN_KEY`/`LESSON_KEY`) so a session can be resumed, separately from `progress`. `progress.js` is read-only. `settings.js` owns minutes/vocab-level pickers, JSON backup/restore (`normalizeProgress()` + `looksLikeProgressBackup()`), chat-import picker, disputed-answers and `otherMistakes` lists.

## Invariants (breaking these causes bugs)

IDs and data
- **Never rename or reuse an existing topic id or exercise/word/story/text id** — progress is keyed by them. Exercise ids: short prefix + number (`pres-s-001`); grep a topic's prefix before adding more. Every new record needs a unique id and a valid `topic`.
- `en` of a word must be unique across ALL words files (`validate.js` checks globally). Each word's `example` should contain the word verbatim so it works as a cloze card.
- Use `levelIndex()`/`LEVELS.indexOf` to order levels, never string comparison.
- Keep `validateData()` passing when editing `data/**`.

Exercises
- **Every graded exercise (`choice|fill|fix|translate`) needs an `explain`** (1–2 Russian sentences: which rule decides, typical trap; `**bold**` is rendered). `validateData()` does not enforce it — check that `exercises.filter(e => e.type !== "listen" && !e.explain)` is empty. Dictations show `ru` instead.
- **Dictations (`listen`):** `q` is spoken and never shown before answering; `ru` is required; `answers` graded like `fix`/`translate`. Avoid classic homophones (their/there/they're, to/too/two, its/it's, your/you're, whose/who's, know/no, hear/here) unless grammatically forced; a phrase with a spoken number lists both digit and word spelling in `answers`. They are excluded from the normal weighted pool (`freeExercises()`) and picked by `pickListenItems()` only when `ttsSupported() && hasEnglishVoice()`. The renderer speaks `q` once automatically (the only auto-fire of speech) and its replay buttons sit in `.btn-row.listen-controls` so `finish()` hides only the other button row; feedback always reveals `answers[0]` and `ru`.
- **Key-word transformations** reuse `translate`: `q` = «Перепиши, сохранив смысл. Используй слово **WORD** (не меняй его): <sentence>», `hint` = start of the new sentence, `answers` = every acceptable WHOLE sentence. The key word must be in every answer, the original sentence must not be accepted; item belongs to the grammar topic it drills (id continues that prefix) and sits in the «Трансформации» block at the end of `b1.js`/`b2.js`.
- Theory (`explanation`) and exercises of B2/C1 topics must stay consistent with the rules taught (no `would` after `if`; `wish + would` only for other people's behaviour; `can't have`, not `mustn't have`, for past impossibility; participle's subject = main clause subject). Non-defining relative exercises must not depend on commas (the checker ignores punctuation).

Stories (`data/stories/*.js`, `{id,title,level,box:[{verb,forms[]}],text,gaps:[{n,verb,topic,answers[],explain}]}`)
- `box` and `gaps` are 1:1 (each verb exactly once); `(n)` markers sequential; no form shared between two box verbs; `forms` lists every inflected form and never be/am/is/are/was/were/have/had/will/would.
- The LAST word of every `answers` entry must be a form of the gap's verb (answers may be whole groups: «should have tested», «had them painted» — then `forms` must include e.g. `repaint/repainted`). A contraction glued to the word before the gap is accepted (`storyAnswerOk()`).
- `passive.js`: answer = `be + V3`; `forms` are plain verb forms; topic `passive-simple`. `wordformation.js`: box holds BASE words, answers are derivatives, `forms` lists all related forms without overlap; topic `word-formation`.
- Plot rule: one main character and one line of events, each following from the previous («so», «because of that», «then it turned out»), a set-up and an ending; place gaps where the plot calls for the tense/construction. `explain` names the deciding signal word. `validateStories()` enforces the structure.
- `pickStory()` order: unseen → more gaps in weak topics → closest to learner's level → least recently seen. A lesson story is ONE item whose gaps become ordinary `kind:"exercise"` results with id `story-…#n`.

Writing (`DATA.writing` task: `{id wr-<level>-<name>, level, title, prompt, minWords/maxWords, topics, steps, phrases, checks[{text, pattern, min?, forbid?}]}`)
- `validateWritingData()` compiles every regex. **Checks and `writingPitfalls` must not produce false positives** — pitfalls are tips, never errors; test them on correct sentences (no bare `while`/`overall`/`may`).
- Formal tasks use a `forbid` check for contractions: list contractions explicitly with `['’]` (a bare `\w+'s` flags possessives) and keep the task's own phrases contraction-free. Non-defining clauses are detected by `, which|who`.
- Real grammar checking is done by Claude in chat: «Скопировать для проверки в чате» → `buildWritingClaudeText()` → `buildClaudeText()`; results return via chat-import as WHOLE-sentence `wrong`/`correct` pairs.

Reading/dialogue content
- Reading and dialogue questions are `choice` with `explain`; keep the correct option from being systematically the longest (and don't over-correct into «always second longest»; spread across ranks). Dialogues have ≥2 inference/attitude questions of 5.
- Normal reading excludes `listen` texts (`pickText(progress, maxLevelIdx, wantListen)`); a dialogue's text is hidden until «Показать текст» when a voice exists.

Tests and level logic
- **`applyPlacementResult()` (first test) OVERWRITES topic priority** with `RULES.placement` constants. **`applyCheckpointResult()` (and repeated placement tests) must stay incremental:** each answered question goes through `applyAnswerToTopic()` via `evaluateTest()`'s `result.testedTopics`; untested topics are untouched.
- Vocabulary content is chosen by `vocabLevel` (`effectiveVocabLevel()`), not the overall level. Skipped test questions count as wrong.
- Checkpoint question counts live in `RULES.checkpoint`; `pickPreferUnseen()` prefers ids not in past `askedIds`; reading is shown one whole passage at a time.

Vocabulary and SRS
- Use `addCustomWord()` (records text in `progress.customWords` AND queues it); calling `addWordToReview()` alone creates an orphan card with no text.
- Review queue holds `{kind:"word", ref}` and `{kind:"other", ref}` (corrections). Callers use `gradeReviewItem()` and `renderReviewCard()` (aliased `renderWordCard`), which dispatch on kind — never branch at call sites. The «Уже знаю» button does not mutate anything: it reports `{quality:5, correct:true, known:true}` and `gradeReviewItem(progress, item, quality, {known:true})` calls `markWordKnown()` on the callers' FRESH progress (a missing text reports `skippedMissing:true` — callers then neither grade nor count activity).
- **`pickReviewItems()` is the ONE queue builder** (daily lesson and `words.html`); extend it, don't rebuild selection. `enrollNewWords()` adds up to `RULES.words.newWordsPerDay` words (closest to `effectiveVocabLevel()` first) and is called from index/lesson/words pages; it returns 0 when `settings.pauseNewWords` or when the overdue backlog ≥ `RULES.words.autoPauseDue`. The daily cap counts all cards added today (`card.added === today`).
- Disputes («Мой ответ тоже верный») still ask for a real quality grade and are pushed to `progress.disputed` as `{kind:"word"|"exercise"|"verb", …}`; disputed answers don't move topic stats. `settings.js` branches on `d.kind`.
- `js/srs.js` needs `js/exercises.js` loaded (ru-en cards and mistake cards use `isAnswerCorrect`); same for `story.js`.
- EVERY chat-import mistake goes through `addMyMistake()` into `progress.otherMistakes` with its own SM-2 card (same wrong+correct pair never twice); a real non-`other` topic also gets `RULES.priority.onChatMistake`.
- Exercise mistakes: wrong answer sets `progress.exercises[id].again`/`.step` (intervals `RULES.lesson.mistakeIntervals`); `pickMistakeItems()` puts due ones first. Warm-up lessons are saved with `warmup:true` and skipped by `fullLessons()`.
- Verbs: a correct answer on the same day as the previous review does not advance the interval; a wrong one always resets; `recordVerbAnswer()` calls `applyAnswerToTopic()` on `irregular-verbs` (not for disputes).

Speech and privacy
- **Speech never fires automatically** — only from a `.speak-btn` click, except the dictation's first playback. Blank markers `___` are replaced with `...` before speaking (no answer leak). Buttons self-hide (`tts-unavailable`) when no English voice exists.
- **Speech recognition is opt-in (OFF by default, `settings.speechRecognition`)**: in Chrome it sends audio to Google's server — the only place sound leaves the browser; never enable by default. Recordings stay in memory only. Recognition only SUGGESTS a grade; the learner decides.

Tunables and UI
- **All tunable numbers live in `js/rules.js`** (never hardcode counts in page controllers).
- Phone header (≤ 600 px): `.nav` is one horizontally scrollable row; `.header-inner` MUST be `flex-wrap: nowrap` there, otherwise the 13-item menu's content width makes the whole page wider than the screen. Check at 375 px for horizontal overflow when changing nav.
- Backups: `progress` JSON; `normalizeProgress()` must give old backups defaults for any new field (`verbs`, `speaking`, `writing`, `topicSnapshots` …).

## Verification

There is no browser-test tooling. Run `node tools/check.js` (loads the site's own JS into a Node `vm` context): it runs `validateData()`, checks that every `answers` entry is accepted and every `fix` original rejected, explain coverage, and `buildLesson()` smoke tests. **It must pass before committing**, and is required for any content (`data/**`) or logic (`js/rules.js`, `planner.js`, `exercises.js`, `level.js`, …) change. For new logic also open a page in a browser: `validateData()`'s red banner flags structural mistakes.

## Terminology / naming
- Topic ids: kebab-case (`past-simple-vs-present-perfect`). Exercise ids: prefix + number (`cond1-003`).
- CEFR levels always from `LEVELS`; use `levelIndex()` for ordering.

## Working with the user
The user is a Russian-speaking programming beginner: all chat replies in Russian, code comments in Russian; work in stages and show results.

## Team workflow
The lead session plans and reviews; implementation is delegated to worker agents on Sonnet. Workers must run `node tools/check.js` and report what they changed.
