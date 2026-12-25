# Аудит репозитория GameAtlas (фаза 0)

Цель аудита — зафиксировать, как устроены сборка/деплой и все места, где код знает
про домен «игры», чтобы затем вынести их без изменения поведения.

Обозначения классификации:
- **core** — общий движок, не должен содержать доменных слов;
- **config домена** — описание домена (рубрика, словарь, правила, тексты, тема);
- **данные домена** — сами профили/агрегаты/проекция;
- **шаблон домена** — HTML/текстовые шаблоны и подписи интерфейса;
- **плагин** — подключаемый модуль домена (слоты `card` и `promptBridge`).

---

## 1. Сборка и деплой

### 1.1. Что отдаёт GitHub Pages
- Сайт **полностью статический**, сборщика (bundler) и `package.json` нет.
- Pages отдаёт **корень ветки `main`**: в корне лежат `index.html`, `assets/styles.css`,
  `src/`, `data/`, `api/`, `Docs/`, `llms.txt`, `robots.txt`, `sitemap.xml`.
- Все пути в `index.html` и JS **относительные** (`assets/styles.css`,
  `src/ui/main.js`, `fetch("data/games.json")`, `fetch("data/projection.json")`,
  `fetch("data/lexicon.json")`, `fetch("data/games/<id>.json")`), поэтому сайт
  работает и из подпапки `/GameAtlas/`. Отдельного workflow деплоя Pages в
  `.github/workflows/` нет — публикация настроена настройками репозитория.
- `run.bat` поднимает локальный `python -m http.server 8000` (нужен из-за `fetch` и
  ES-модулей на `file://`). В нём **жёстко зашит абсолютный путь**
  `cd /d D:\GitRepo\GameAtlas`.

### 1.2. Workflow (`.github/workflows/`)
| Файл | Триггер | Что делает |
|---|---|---|
| `validate.yml` | PR | Классифицирует PR: «только игры» = только добавленные `data/games/<id>.json` (regex `^data/games/[a-z0-9][a-z0-9-]*\.json$`). Запускает `validate_games`, `imports_check`, `core_check`, `ui_check`, `validate_lexicon`. Для game-only PR из этого же репозитория — squash-мерж и пересборка `build_data` + коммит `data/games.json api/` (с сохранением `api/ideas.json`). |
| `rebuild.yml` | push в `main` по путям `data/games/**`, `data/meta.json`, `src/core/features.js`, `src/core/hypotheses.js` | `node tools/build_data.mjs`, коммит `data/games.json api/` (кроме `api/ideas.json`). |
| `rotate-ideas.yml` | cron (вс) / dispatch | `build_data --seed $(date +%s)`, коммит только `api/ideas.json`. |
| `merge-fork-pr.yml` | `workflow_run` после validate | Мержит валидный game-only PR из форка и пересобирает данные. |

**Важно для рефакторинга:** пути триггеров `rebuild.yml` и regex game-only PR
завязаны на `data/games/**` и `src/core/features.js`, `src/core/hypotheses.js`.
При переносе этих файлов workflow надо обновить, иначе автосборка перестанет
срабатывать (данные при этом не сломаются, но `data/games.json` и `api/` не
обновятся).

### 1.3. Генерация артефактов
`tools/build_data.mjs` читает `data/games/*.json`, `data/meta.json`,
`data/lexicon.json` и пишет:
- `data/games.json` — компактный агрегат (одна строка на игру);
- `api/games-index.json` — компактный индекс (`id`, `title`, `year`, `genres`);
- `api/schema.json` — модель, определения осей, якоря, формат профиля;
- `api/ideas.json` — 50 гипотез (детерминированы при seed, по умолчанию 42);
- `api/prompt.txt` — шаблон промпта (генерируется из `buildDesignPromptTemplate`).

`tools/build_projection.mjs` явно пересобирает `data/projection.json`
(совместный t-SNE, фиксированные seed/параметры). В браузере карта не
пересчитывается: `resolveProjection` берёт координаты из файла и размещает новые
точки интерполяцией по якорям.

---

## 2. Места, где код знает про игры

### 2.1. `src/core/`

| Файл | Что доменного | Классификация |
|---|---|---|
| `features.js` | 22 оси (`FEATURES`: key/label/group/short/desc), `FEATURE_GROUPS`, `GROUP_HUES`, `MODEL_VERSION`, `toVector`. Тексты про «игровые системы», «игрока», «партию». | **config домена** (рубрика games) + generic-часть (`toVector` по рубрике) в core |
| `lexicon.js` | Трактовки осей; `data/lexicon.json`; `isBoardOnly` из `platformRules`; `formatSpecBlock` с текстом «проектирование игры», «инварианты свойств правил»; версия `lexicon-1.1.0`. | данные/конфиг домена (лексикон), generic-декодер в core, текстовый шаблон — **шаблон домена** |
| `platformRules.js` | `PLATFORM_RULES["настольная"]`, `isBoardOnly/isBoardMixed`, `clampVectorForPlatform`, большие русские блоки промпта про настольную игру/компоненты/кубики. | **config домена** + **шаблон домена** (games) |
| `hypotheses.js` | `STRENGTH_NAMES` (22 доменных названия), тексты промпта: «Ты — опытный геймдизайнер… НОВОЙ игры», «БЛИЖАЙШИЕ СУЩЕСТВУЮЩИЕ ИГРЫ», «ЖАНРЫ», «НОСИТЕЛИ», «МЕХАНИКИ», «правила игры», «22 характеристики». Алгоритмы `mutate/combine/findUnusualCombinations/tension*` — generic. | алгоритмы — **core**; тексты и `STRENGTH_NAMES` — **шаблон/config домена**; сборка промпта — **плагин promptBridge** |
| `mechanics.js` | Словарь механик (~30 КБ: `id`, `label`, `desc`, `family`, версия) — предметная область игр. | **config/данные домена** (games), не core |
| `mechanicsSpace.js` | Раскладка по тегам механик (Жаккар → MDS). Алгоритм generic, но слой механик — доменный. | **core** (generic) либо плагин домена games |
| `overlap.js` | Взвешенный Жаккар по наборам тегов (механики). Generic по данным. | **core** (generic) |
| `metrics.js`, `pca.js`, `sobol.js` | Только комментарии со словами «игр/игровое». Логика generic. | **core** |
| `projection.js` | `resolveProjection(games, vectors, savedProjection)` ожидает объекты с `id`; комментарии про игры; формат `projection.json` (`ids`, `coords`, `seeds`, `algorithm.placeK`). Логика generic. | **core** (контракт данных — в плане) |
| `clustering.js` | Комментарии «игровых/игровая система». Логика generic (Уорд). | **core** |
| `density.js` | Комментарии «игрового пространства/игр». Логика generic (kNN, новизна). | **core** |

### 2.2. `src/ui/`

| Файл | Что доменного | Классификация |
|---|---|---|
| `state.js` | `buildModel` знает поля профиля: `developer`, `platforms`, `genres`, `modes`, `mode`, `parent`, `description`, `rationale`, `sources`, `confidence`, `activity`, `features`, `mechanics`; догрузка `data/games/<id>.json`; `yearRange`, `hoursExtent/hoursTotal`, `genres`, `platforms`; `createState`: фильтры `genres/platforms/mechanics`, `layers.genreLabels`, настройки промпта `genres/platforms/mechanics`, `lab` (мутация/механики/посев); `genreCenters` (жанровые ориентиры). | каркас состояния — **core**; поля/фильтры/группировки — **config домена**; механики — доменный слой |
| `main.js` | `fetch("data/games.json")`, `fetch("data/projection.json")`, `fetch("data/lexicon.json")`; заголовок `GAME ATLAS`, подзаголовок «карта игровых систем по сходству правил», ссылка на GitHub, кнопка «Лаборатория гипотез», тексты «Загрузка атласа…», «систем», подсказки карты, `renderHelpScreen`, вкладки. | **шаблон домена** (тексты/бренд/ссылки/пути данных); загрузчик — **core** |
| `sidebar.js` | Панели «Платформы», «Жанровые обозначения», «Механики», «Режим карты» («Правила»/«Механики»), «игры», эпохи (до 1990 и т.д.), подсказки про 22-мерный профиль/человеко-часы, жанровые ориентиры. | **шаблон домена** + **config домена** (фильтры/подписи) |
| `inspector.js` | `renderGameCard`: год/разработчик, жанры, `fetch("data/games/<id>.json")`, платформы/режимы/вариант/базовая игра/уверенность, «Игровая активность» (человеко-часы), соседи по правилам/механикам, источники, профиль, механики, обоснование, промпт. `renderClusterCard`: «систем», «22-мерное пространство», активность. `renderHypothesisCard`: «не существует как игра», «22», «игровых систем», редкие характеристики, противоречия правил, сильные стороны. `renderPromptSection`: «Скопировать промпт», «Настроить промпт», тексты про игру. | каркас карточек — **core**; карточка объекта — **плагин `card`**; тексты — **шаблон домена** |
| `promptActions.js` | Жанры/платформы/механики из `promptSettings` и игры, `buildDesignPrompt`, `gameActions`/`hypothesisActions`, `platformAdjustments`. | **плагин `promptBridge`** (games) |
| `promptSettings.js` | Окно «Настроить промпт»: «22 характеристики», «игра взята за основу», подсказки про носители/жанры/механики/игру, `PLATFORM_RULES["настольная"]`, `isBoardOnly`, случайный набор механик/жанров, `decodeSpec`. | каркас окна — **core**; тексты/платформы/жанры/механики — **плагин `promptBridge`** + **шаблон домена** |
| `lab.js` | «Лаборатория гипотез», «Мутация правил/механик», «игра/системы», «22 характеристики», «Родительские системы», «Выберите минимум 2 игры», тексты про противоречия правил/существующие игры. | **плагин** (лаборатория в слоте `promptBridge`) + **шаблон домена** |
| `labController.js` | Генерация гипотез: наследование `genres/platforms/mechanics`, `clampVectorForPlatform`, `gameMechanicIds`, «Гипотеза N», «Точка №N», `gameVectors`/`anchors`. Алгоритмы generic. | **плагин `promptBridge`** (доменная часть) + **core** (алгоритмы) |
| `help.js` | Весь текст справки: «Game Atlas — справка», «геймдизайнеров», «игр», «22 характеристики», «механики», «жанры», «платформы», ссылка на GitHub. | **шаблон домена** (тексты справки/легенды) |
| `map.js` | Рендер generic; доменное: `genreCenters`/`genreLabelRects`/`drawGenreLabels` (жанровые подписи), `hoursOf`/`activity` (размер по человеко-часам), комментарии про игры. | **core** + **config домена** (`colorBy`/группировка/метрика размера) |
| `search.js` | Поиск по `title`, `developer`, `genres`. | **core** + **config домена** (поля поиска) |
| `format.js` | `formatHours` / `formatHoursCompact` — форматирование человеко-часов. | **core** (generic форматтер) либо config домена |
| `canvasInput.js`, `mobile.js`, `dom.js`, `session.js`, `seedWorker.js` | Доменных слов нет (кроме комментариев). | **core** |

### 2.3. Корневые файлы и ассеты
| Файл | Что доменного | Классификация |
|---|---|---|
| `index.html` | `<title>`, `meta description`, комментарий для ИИ-агентов, `<noscript>` с описанием игр, ссылки на `llms.txt`, `Docs/*`, `api/*`, `data/games/*`, GitHub; подключение `assets/styles.css` и `src/ui/main.js`. | **шаблон домена** (или генерируется из манифеста) |
| `assets/styles.css` | Доменных слов/данных не обнаружено (общие стили, CSS-переменные). | **core/общий ассет** |
| `llms.txt` | Полностью про игры: эндпоинты, `data/games`, `api/ideas.json`, `tools/make_idea.mjs`, `tools/contribute.mjs`, `src/core/mechanics.js`. | **шаблон/документация домена** |
| `README.md`, `Docs/AGENTS.md`, `Docs/agents.md`, `Docs/mechanics.md`, `Docs/architecture.md` | Документация игрового домена (пути, формат профиля игры, 22 оси, механики). | **документация домена** (не core) |
| `robots.txt`, `sitemap.xml`, `googlec0be…html` | URL сайта/страниц. | **шаблон домена** (деплой) |

### 2.4. Данные и API
| Путь | Содержимое | Классификация |
|---|---|---|
| `data/games/<id>.json` | Профили игр: `id, title, year, developer, platforms, genres, modes, mode, parent, description, features (22), rationale, sources, confidence, activity, mechanics`. | **данные домена** (games) |
| `data/games.json` | Сгенерированный агрегат: `schema, methodology, modelVersion, featureOrder, mechanicsVersion, mechanicOrder, note, games[]`. | **данные домена** (generated) |
| `data/meta.json` | `schema: game-atlas/dataset-1`, `methodology`, `mechanicsVersion`, `note`, `order[]`. | **данные домена** (games) |
| `data/lexicon.json` | `version`, `modelVersion`, `bands`, `features{key:{low/high:{invariant, readings[]}}}`, `pairs[]` (24 связки). | **config/данные домена** (games) |
| `data/projection.json` | `schema: game-atlas/projection-3`, `version`, `modelVersion`, `algorithm`, `ids[]`, `coords[]`, `seeds{vectors,coords}`. | **данные домена** (games) |
| `api/schema.json` | Модель, `featureOrder`, `mechanicOrder`, определения, якоря, `profileFile`, `endpoints`, `site`, `contribution`. | **сгенерированный контракт домена** (games) |
| `api/ideas.json` | Пул гипотез, `note` про игры/настольную. | **сгенерированные данные домена** (games) |
| `api/prompt.txt` | Шаблон промпта «придумай правила новой игры». | **шаблон домена** (generated) |
| `api/games-index.json` | Индекс игр. | **сгенерированные данные домена** (games) |

### 2.5. `tools/`
| Файл | Что доменного | Классификация |
|---|---|---|
| `build_data.mjs` | Пути `data/games`, `data/meta.json`, `data/lexicon.json`, `api/`; `ANCHORS` с конкретными id игр; русские тексты `schema`/`ideas`/`note` про игры, 22 оси, настольную; `profileFile` (поля игры); генерация `games-index`; `gameMechanicIds`. | **build-скрипт домена** (games) + generic-часть в `build/` |
| `validate_games.mjs` | `PLATFORMS` (закрытый список), поля профиля игры, `FEATURE_KEYS`, `validateMechanics`, `loadAndValidate`. | **валидатор домена** (games) против рубрики |
| `validate_lexicon.mjs` | Проверка `data/lexicon.json` против `FEATURES`. | **валидатор домена** (games) |
| `validate_mechanics.mjs` | Проверка слоя механик. | **валидатор домена** (games) |
| `make_idea.mjs` | `data/games.json`, `data/lexicon.json`, «настольная», `buildDesignPrompt`, `MECHANICS`. | **инструмент домена** (games) |
| `contribute.mjs` | `data/games/<id>.json`, тексты PR/коммитов про игры, `validateGame`. | **инструмент домена** (games) |
| `build_projection.mjs` | `data/games.json`, `data/projection.json`, `MODEL_VERSION`, зашитые id (`duke-nukem-3d`, `wolfenstein-3d`, `mario-kart-8`, `super-mario-bros-3`), параметры t-SNE (`ANCHORS=2000`, `seed=42`, `perplexity=30`). | **инструмент домена** (games) + параметры проекции |
| `core_check.mjs` | Пути `data/games.json`, `data/projection.json`; зашитые id (`factorio`, `dnd`, `dota-2`, `chess`); проверки проекции/кластеров/гипотез. | **golden/проверки домена** (games) |
| `ui_check.mjs` | Пути `data/games.json`, `data/projection.json`, `data/lexicon.json`, `api/prompt.txt`; зашитые id (`factorio`, `dota-2`, `chess`, `doom`, `dark-souls`); тексты ожиданий. | **golden/проверки домена** (games) |
| `imports_check.mjs` | Обходит `src/**/*.js`, проверяет именованные импорты/экспорты. | **core** (generic) |
| `lib.mjs` | `round` (округление векторов). | **core** (generic) |
| `proj_compare.py` | Сравнение проекций с эталонным sklearn. | **инструмент домена** (games) |

### 2.6. localStorage
**В текущем коде `localStorage`/`sessionStorage`/`indexedDB` не используются
вообще** (поиск по всему репозиторию даёт только упоминания в `Docs/refactor/task.md`).
Состояние живёт только в памяти (`state.js`, `session.js`). Значит, миграция
ключей в `atlas:games:*` — это подготовка контракта на будущее: нужно завести
namespace и generic-хелпер миграции, а «старых» ключей пока нет. Проверка на
«старом профиле» будет проверкой на синтетическом профиле с legacy-ключами.

---

## 3. Классификация по категориям (сводно)

- **core (generic):** `metrics.js`, `pca.js`, `sobol.js`, `clustering.js`,
  `density.js`, `projection.js` (алгоритмы), `overlap.js`, `mechanicsSpace.js`,
  `toVector` (по рубрике), `canvasInput.js`, `mobile.js`, `dom.js`, `session.js`,
  `seedWorker.js`, `imports_check.mjs`, `lib.mjs`, `assets/styles.css`.
- **config домена games:** `features.js` (рубрика), `platformRules.js`,
  `mechanics.js`, `data/lexicon.json`, `data/meta.json`, `ANCHORS`, `PLATFORMS`,
  поля/фильтры/группировки/цвета/поиск.
- **данные домена games:** `data/games/*.json`, `data/games.json`,
  `data/projection.json`, `api/games-index.json`, `api/ideas.json`.
- **шаблон домена games:** тексты `hypotheses.js`/`lexicon.js`/`platformRules.js`,
  `index.html`, `help.js`, `main.js`/`sidebar.js`/`inspector.js`/`promptSettings.js`/
  `lab.js`, `llms.txt`, `README.md`, `Docs/*`, `api/prompt.txt`, `api/schema.json`
  (тексты), `robots.txt`/`sitemap.xml`.
- **плагин:** слот `card` (карточка объекта: `renderGameCard`), слот `promptBridge`
  (промпт-генератор: `promptActions.js`, `promptSettings.js`, `lab.js`,
  `labController.js`, тексты промпта, `make_idea.mjs`/`contribute.mjs` как
  доменные CLI).

---

## 4. Риски при выносе

1. **Пути данных и ассетов.** `fetch("data/...")` и `fetch("data/games/<id>.json")`
   относительны корню сайта. При переходе на `domains/<id>/...` нужно либо
   сохранить текущие URL (`data/games.json`, `data/projection.json`,
   `data/lexicon.json`, `data/games/<id>.json`) как публичные, либо обновить все
   места и не сломать задеплоенные ссылки/внешних агентов. **URL не двигать.**
2. **Workflow-триггеры.** `rebuild.yml` слушает `data/games/**`,
   `data/meta.json`, `src/core/features.js`, `src/core/hypotheses.js`;
   `validate.yml`/`merge-fork-pr.yml` — regex `^data/games/...\.json$`. Перенос
   файлов без правки workflow отключит автопересборку/автомерж.
3. **`api/` — публичный контракт для ИИ-агентов.** `llms.txt`, `Docs/agents.md`,
   `AGENTS.md`, `api/schema.json` ссылаются на `data/games/<id>.json`,
   `tools/make_idea.mjs`, `tools/contribute.mjs`, `src/core/mechanics.js`.
   Переезд инструментов/словаря ломает инструкции агентам — нужны редиректы/
   обновление документации или оставление совместимых путей.
4. **Фиксация проекции.** `projection.json` привязан к порядку и `id` игр;
   `resolveProjection` при удалении id пересчитывает карту. Перенос данных не
   должен менять порядок (`meta.order`) и содержимое `coords` — иначе карта
   «поедет» и визуально сайт изменится.
5. **Порядок и seed генерации.** `api/ideas.json` детерминирован при seed=42 и
   порядке игр; `ui_check` сверяет `api/prompt.txt` с эталоном. Любое изменение
   порядка вызовов ГПСЧ или текста промпта ломает golden-проверки и «тот же
   промпт».
6. **Зашитые доменные id в тестах/скриптах.** `core_check`, `ui_check`,
   `build_projection` ссылаются на конкретные игры (`chess`, `factorio`, `dnd`,
   `dota-2`, `doom`, `dark-souls`, `duke-nukem-3d`, …). При параметризации их
   надо вынести в фикстуры домена, иначе core начнёт знать про игры.
7. **Доменные слова в core.** После выноса нужно ввести grep-инвариант; уже
   сейчас в `clustering.js`, `density.js`, `mechanicsSpace.js`, `overlap.js`,
   `projection.js`, `state.js`, `map.js` есть доменные слова **в комментариях** —
   их тоже придётся нейтрализовать или внести в исключения.
8. **`mechanics` — отдельный слой.** Он пронизывает `state.js`, `sidebar.js`,
   `inspector.js`, `labController.js`, `promptSettings.js`, `build_data.mjs`,
   `mechanicsSpace.js`, `overlap.js`. При выносе в плагин/конфиг важно сохранить
   поведение (фильтр, вторая карта, мутация механик, промпт-блок).
9. **`run.bat`** содержит абсолютный путь `D:\GitRepo\GameAtlas` — при смене
   структуры/машины сломается локальный запуск (не деплой).
10. **`index.html` как шаблон.** Если генерировать его из манифеста, нужно
    сохранить побайтово-эквивалентное поведение (title, noscript, комментарий,
    относительные пути) и не сломать статическую отдачу без сборки.
11. **Отсутствие localStorage** означает, что «миграцию» нельзя проверить на
    реальных старых данных — только на синтетическом профиле; зато нет риска
    потерять существующие пользовательские данные.
12. **Внешние ссылки/бренд.** `https://github.com/Trofimm/GameAtlas`,
    `https://trofimm.github.io/GameAtlas/`, `sitemap.xml`, `robots.txt`,
    `googlec0be…html` — не трогать при рефакторинге.
