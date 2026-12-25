# План рефакторинга GameAtlas под мультидоменную архитектуру (фаза 1)

Статус: **черновик на ревью**. Переносы не начинать до подтверждения.
Цель — один общий движок и независимые домены; текущий сайт (games) визуально и
функционально не меняется, URL и данные не двигаются.

---

## 1. Целевая структура

Адаптация под текущий репозиторий (Pages отдаёт корень `main`, сборщика нет,
ES-модули работают напрямую из браузера). Публичные URL сохраняются:
`index.html`, `assets/`, `data/games.json`, `data/projection.json`,
`data/games/<id>.json`, `api/*` остаются на тех же местах.

```
core/                      # общий движок, без доменных слов
  math/                    # metrics.js, pca.js, sobol.js, projection.js, clustering.js, density.js
  mechanics/               # overlap.js, mechanicsSpace.js (generic-алгоритмы слоя тегов)
  state/                   # buildModel/createState ядро (без доменных полей — через adapters домена)
  ui/                      # map, canvasInput, inspector-shell, sidebar-shell, lab-shell,
                           # promptSettings-shell, search, dom, format, mobile, session, seedWorker, help-shell
  plugins/                 # контракт слотов card и promptBridge, реестр плагинов
  manifest.js              # загрузка и валидация манифеста домена
domains/
  games/
    manifest.json          # манифест домена games (см. §2)
    rubric.json            # 22 оси (см. §3) — единый источник правды
    lexicon.json           # трактовки/связки (перенос data/lexicon.json)
    mechanics.json         # словарь механик (перенос src/core/mechanics.js → данные)
    platformRules.json     # настольные ограничения/тексты (или в texts.json)
    texts.json             # подписи, справка, легенда, бренд, noscript, help
    theme.json             # GROUP_HUES, палитра/акценты (если нужно домену)
    card.js                # плагин слота card (карточка игры)
    promptBridge.js        # плагин слота promptBridge (лаборатория + настройка промпта)
    searchFields.js / filters.js  # поля поиска/фильтров/группировок (или в manifest)
    tools/                 # make_idea.mjs, contribute.mjs, validate_games.mjs,
                           # validate_lexicon.mjs, validate_mechanics.mjs,
                           # build_projection.mjs, build_data-games.mjs
    docs/                  # agents.md, mechanics.md, architecture.md, llms.txt (или в Docs/)
    index.template.html    # шаблон страницы домена (или генерируется из texts.json)
data/
  games/                   # данные домена games (остаются на месте)
  games.json               # агрегат (generated)
  meta.json                # метаданные датасета games
  projection.json          # зафиксированная проекция games
api/                       # сгенерированные артефакты games (URL не меняем)
build/                     # общие сборщики/проверки (без доменных слов)
  build_data.mjs           # generic-раннер по манифестам
  validate.mjs             # generic-валидатор по рубрике/манифесту
  checks/                  # imports_check.mjs, grep_invariant.mjs, golden/
tools/                     # тонкие обёртки для обратной совместимости путей
                           # (make_idea.mjs, contribute.mjs, build_data.mjs → делегируют в domains/games/tools)
Docs/                      # остаётся Docs/ (существующая папка; lowercase docs/ из ТЗ — это она)
  refactor/                # audit.md, plan.md, contract.md (фаза 2)
index.html                 # корневая точка входа (остаётся на месте)
assets/styles.css          # общие стили (остаётся на месте)
```

Почему так:
- корневые `index.html`/`assets/`/`data/`/`api/` не переезжают → деплой и внешние
  ссылки не ломаются;
- `src/core/*` переносится в `core/*` (чистый движок), `src/ui/*` — в `core/ui/*`;
- всё доменное уходит в `domains/games/`;
- `tools/*` сохраняются как совместимые обёртки (агенты и workflow продолжают
  работать), реальная реализация — в `build/` и `domains/games/tools/`;
- `Docs/` остаётся с заглавной буквы (GitHub Pages/ссылки уже на `Docs/...`).

---

## 2. Схема манифеста домена

Файл `domains/<id>/manifest.json`. Поля:

```jsonc
{
  "id": "games",                         // стабильный id домена (slug)
  "title": "Game Atlas",                 // бренд/заголовок
  "subtitle": "карта игровых систем по сходству правил",
  "description": "…",                    // meta description
  "verbs": { "played": "играл", "want": "хочу" }, // действия пользователя (для UI/будущего)
  "axes": {
    "file": "domains/games/rubric.json", // рубрика (см. §3)
    "count": 22                          // сверяется с rubric.axes.length
  },
  "data": {
    "items": "data/games.json",          // агрегат для сайта
    "itemFile": "data/games/{id}.json",  // исходник объекта (догрузка деталей)
    "projection": "data/projection.json",
    "lexicon": "domains/games/lexicon.json",
    "meta": "data/meta.json",
    "apiDir": "api/",                    // куда генерировать api/*
    "order": "data/meta.json#order"      // стабильный порядок (или null)
  },
  "item": {
    // какие поля объекта показывать/индексировать (core не хардкодит)
    "id": "id",
    "title": "title",
    "year": "year",
    "by": "developer",                   // подпись «автор» (игра — разработчик)
    "searchFields": ["title", "developer", "genres"],
    "detailFields": ["description", "rationale", "sources"],
    "tags": ["genres"],                  // чипы-фильтры/подписи
    "facets": ["platforms"],             // дополнительные фасеты фильтра
    "metric": "activity.hours"           // размер точки (colorBy/sizeBy)
  },
  "links": {
    "repo": "https://github.com/Trofimm/GameAtlas",
    "site": "https://trofimm.github.io/GameAtlas/",
    "docs": ["Docs/agents.md", "Docs/mechanics.md", "Docs/architecture.md"]
  },
  "colorBy": {
    "field": "activity.hours",           // метрика размера/цвета
    "emptyColor": "…",                   // если нет данных
    "scale": "sqrt"                      // площадь ∝ значению
  },
  "plugins": {
    "card": "domains/games/card.js",     // слот карточки объекта
    "promptBridge": "domains/games/promptBridge.js" // слот генератора промптов/лаборатории
  },
  "texts": "domains/games/texts.json",
  "theme": "domains/games/theme.json",
  "filters": {
    "year": { "field": "year", "eras": [/* … */] },
    "chips": ["genres", "platforms"],
    "groups": "genres"                   // жанровые ориентиры на карте
  }
}
```

Правила:
- core читает только манифест и рубрику; никаких `if (domain === "games")`;
- пути в манифесте относительны корню сайта (чтобы работать в подпапке Pages);
- отсутствие плагина/секции — валидный случай (движок использует generic-поведение);
- `manifest.js` валидирует обязательные поля (`id`, `axes.file`, `data.items`) и
  возвращает нормализованный объект.

---

## 3. Формат рубрики

`domains/<id>/rubric.json` — единый источник правды для UI, фильтров, промптов,
валидации и будущей разметки:

```jsonc
{
  "version": "rubric-games-1",
  "modelVersion": "profile-1.1.0",
  "range": [0, 1],
  "groups": [
    { "id": "thinking", "name": "Мышление", "hue": "#35e0ff" }
    // … 9 групп games
  ],
  "axes": [
    {
      "id": "tact",                       // ключ в векторе/профиле
      "name": "Тактическое планирование", // полное название (label)
      "short": "Тактика",                 // короткое (UI)
      "group": "thinking",                // ссылка на groups[].id
      "type": "number",                   // number | ordinal | categorical (на будущее)
      "range": [0, 1],                    // допустимый диапазон
      "anchors": [                        // калибровочные якоря (id объектов)
        { "low": ["just-dance"], "high": ["into-the-breach"] }
      ],
      "weight": 1,                        // вес оси в метриках (сейчас все 1)
      "description": "Расчёт ближайших последствий действий…"
    }
    // … 22 оси
  ],
  "pairs": "domains/games/lexicon.json#pairs" // связки — в лексиконе (или здесь)
}
```

- `axes[].id` — стабильный ключ; порядок `axes` = порядок компонент вектора.
- `range`/`type`/`weight` сейчас не используются алгоритмами (все number [0,1],
  вес 1), но фиксируются контрактом, чтобы будущая разметка/фильтры не меняли
  формат.
- `toVector(features, rubric)` в core читает `axes[].id` и `range`.
- `validate` проверяет: ровно `axes.length` ключей, значения в `range`, нет
  дублей `id`, `group` существует в `groups`.
- Лексикон трактовок (`lexicon.json`) остаётся отдельным файлом и ссылается на
  `axes[].id`; `bands`, `features{key:{low,high}}`, `pairs` — без изменения формата.

---

## 4. Контракт данных `items`

Текущий формат **подходит** — фиксируем как есть, не переделываем.

### 4.1. Исходный объект (`data/<domain>/<id>.json`)
Стабильный `id` (slug; для будущих доменов допускается Wikidata QID, например
`Q12345`, если он проходит regex домена). Поля games:
`id, title, year, developer, platforms, genres, modes?, mode?, parent?,
description, features{axisId: number}, rationale, sources[], confidence,
activity?{hours, period, source, coverage}, mechanics?{version, tags[], unique[],
reasons{}, sources[], confidence}`.

### 4.2. Агрегат (`data/games.json`)
```
{ schema, methodology, modelVersion, featureOrder, mechanicsVersion,
  mechanicOrder, note, games: [ compactItem… ] }
```
`compactItem`: `id, title, year, developer, platforms, genres, modes?, mode?,
parent?, confidence, activity?, features: number[] (в порядке featureOrder),
mechanics: number[]|null`.
Тяжёлые тексты (`description`, `rationale`, `sources`) в агрегат не входят и
догружаются из `data/<domain>/<id>.json` по требованию.

### 4.3. Проекция (`data/projection.json`)
`{ schema, version, modelVersion, algorithm{method, perplexity, nIter, seed,
anchors, anchorSeed, placeK}, generatedAt, ids[], coords[[x,y]…],
seeds{vectors[][], coords[][]} }`.
- координаты зафиксированы; порядок `ids` = порядок агрегата;
- новые объекты размещаются интерполяцией по якорям (`placeAmongAnchors`);
- соседи **не хранятся** в файле: считаются на клиенте в исходном N-мерном
  пространстве (`metrics.js`, `knnIndices`) и по слою тегов (`overlap.js`);
- удаление id из проекции → полный пересчёт (текущее поведение сохраняется).

### 4.4. Соседи
- режим осей: kNN по исходным векторам (евклидово расстояние);
- режим тегов (механики): взвешенный Жаккар (`overlap.js`);
- формат результата: `{ index, game, distance }` — без изменений.

### 4.5. API домена
`api/<name>.json|txt` — производные от данных: `schema`, `ideas`, `prompt`,
`<domain>-index`. Для games имена и URL сохраняются.

---

## 5. Маппинг: место из аудита → куда переезжает

| Было | Станет | Категория |
|---|---|---|
| `src/core/features.js` (рубрика) | `domains/games/rubric.json` (+ `groups`/`theme.json`) | config домена |
| `src/core/features.js` (`toVector`, generic) | `core/state/vector.js` (читает рубрику) | core |
| `src/core/lexicon.js` (декодер) | `core/lexicon.js` | core |
| `data/lexicon.json` | `domains/games/lexicon.json` (URL `data/lexicon.json` — алиас/копия или сохранить путь) | данные/конфиг домена |
| `src/core/platformRules.js` | `domains/games/platformRules.js` + тексты в `texts.json` | config + шаблон |
| `src/core/hypotheses.js` (алгоритмы) | `core/hypotheses.js` | core |
| `src/core/hypotheses.js` (тексты промпта, `STRENGTH_NAMES`) | `domains/games/promptBridge.js` + `texts.json` | плагин/шаблон |
| `src/core/mechanics.js` | `domains/games/mechanics.json` (+ загрузчик в core) | config/данные домена |
| `src/core/mechanicsSpace.js`, `overlap.js` | `core/mechanics/` | core |
| `src/core/metrics.js`, `pca.js`, `sobol.js`, `projection.js`, `clustering.js`, `density.js` | `core/math/` (нейтрализовать комментарии) | core |
| `src/ui/state.js` (каркас) | `core/state/model.js`, `core/state/state.js` | core |
| `src/ui/state.js` (поля/фильтры/жанры/activity) | `domains/games/manifest.json` + `domains/games/adapters.js` | config домена |
| `src/ui/main.js` (загрузка/цикл) | `core/ui/main.js` | core |
| `src/ui/main.js` (бренд/тексты/ссылки) | `domains/games/texts.json` + `index.html` | шаблон |
| `src/ui/sidebar.js` | `core/ui/sidebar.js` + `domains/games/texts.json`/manifest | core + шаблон |
| `src/ui/inspector.js` (каркас/профиль/кластер) | `core/ui/inspector.js` | core |
| `src/ui/inspector.js` (`renderGameCard` и игровые тексты) | `domains/games/card.js` (слот `card`) | плагин |
| `src/ui/promptActions.js`, `promptSettings.js`, `lab.js`, `labController.js` | `domains/games/promptBridge.js` + `core/ui/promptSettings-shell.js`, `core/ui/lab-shell.js` | плагин `promptBridge` + core |
| `src/ui/help.js` (тексты) | `domains/games/texts.json` (help/legend) + `core/ui/help.js` | шаблон |
| `src/ui/map.js` (жанровые подписи, activity) | `core/ui/map.js` + `colorBy`/`groups` из manifest | core + config |
| `src/ui/search.js` | `core/ui/search.js` (поля из manifest) | core + config |
| `src/ui/format.js` | `core/ui/format.js` | core |
| `src/ui/canvasInput.js`, `mobile.js`, `dom.js`, `session.js`, `seedWorker.js` | `core/ui/…` | core |
| `index.html` | остаётся в корне; доменные тексты — из `domains/games/texts.json`/`index.template.html` | шаблон |
| `assets/styles.css` | остаётся | общий ассет |
| `llms.txt`, `README.md`, `Docs/agents.md`, `Docs/mechanics.md`, `Docs/architecture.md`, `Docs/AGENTS.md` | `domains/games/docs/` + обновление `Docs/`/README (совместимые пути сохранить) | документация домена |
| `data/games/*.json`, `data/games.json`, `data/meta.json`, `data/projection.json` | остаются на месте | данные домена |
| `api/*` | остаются на месте; генерация параметризована манифестом | данные/контракт домена |
| `tools/build_data.mjs` (generic) | `build/build_data.mjs` | core/build |
| `tools/build_data.mjs` (ANCHORS, тексты, profileFile) | `domains/games/tools/build_data.mjs` + `domains/games/config` | домен |
| `tools/validate_games.mjs`, `validate_lexicon.mjs`, `validate_mechanics.mjs` | `domains/games/tools/validate*.mjs` (по рубрике/манифесту) | домен |
| `tools/make_idea.mjs`, `contribute.mjs` | `domains/games/tools/` + тонкие обёртки в `tools/` | домен |
| `tools/build_projection.mjs` | `domains/games/tools/build_projection.mjs` (параметры/контрольные id — в конфиг домена) | домен |
| `tools/core_check.mjs`, `ui_check.mjs` | `build/checks/` (generic-часть) + `domains/games/tests/` (golden с id игр) | core/домен |
| `tools/imports_check.mjs`, `lib.mjs` | `build/checks/imports_check.mjs`, `build/lib.mjs` | core |
| `.github/workflows/*.yml` | обновить пути триггеров и regex (см. §10) | инфраструктура |

---

## 6. Черновик манифеста `movies` (только проверка контракта)

Не реализовывать. Папка `domains/movies/` в фазе 2 не создаётся (либо создаётся
только `manifest.draft.json` в `Docs/refactor/` для проверки схемы).

```jsonc
{
  "id": "movies",
  "title": "Movie Atlas",
  "subtitle": "карта фильмов по сходству устройства",
  "description": "Интерактивный атлас фильмов…",
  "verbs": { "played": "смотрел", "want": "хочу" },
  "axes": { "file": "domains/movies/rubric.json", "count": 12 },
  "data": {
    "items": "data/movies.json",
    "itemFile": "data/movies/{id}.json",
    "projection": "data/projection.movies.json",
    "lexicon": "domains/movies/lexicon.json",
    "meta": "data/movies-meta.json",
    "apiDir": "api/movies/",
    "order": "data/movies-meta.json#order"
  },
  "item": {
    "id": "id",                     // для фильмов — Wikidata QID (напр. Q47703)
    "title": "title",
    "year": "year",
    "by": "director",
    "searchFields": ["title", "director", "genres"],
    "detailFields": ["description", "rationale", "sources"],
    "tags": ["genres"],
    "facets": ["countries"],
    "metric": "activity.hours"
  },
  "links": {
    "repo": "https://github.com/Trofimm/GameAtlas",
    "site": "https://trofimm.github.io/GameAtlas/movies/",
    "itemLinks": {
      "kinopoisk": "https://www.kinopoisk.ru/film/{kinopoiskId}/",
      "wikipedia": "https://ru.wikipedia.org/wiki/{wikiTitle}"
    }
  },
  "colorBy": { "field": "activity.hours", "scale": "sqrt" },
  "plugins": {
    "card": "domains/movies/card.js",
    "promptBridge": "domains/movies/promptBridge.js"
  },
  "texts": "domains/movies/texts.json",
  "theme": "domains/movies/theme.json",
  "filters": {
    "year": { "field": "year", "eras": [] },
    "chips": ["genres", "countries"],
    "groups": "genres"
  }
}
```

Рубрика movies (черновик, 2–3 оси для примера):
```jsonc
{
  "version": "rubric-movies-1",
  "modelVersion": "profile-movies-1.0.0",
  "range": [0, 1],
  "groups": [{ "id": "narrative", "name": "Нарратив", "hue": "#35e0ff" }],
  "axes": [
    { "id": "plot", "name": "Сюжетная сложность", "short": "Сюжет", "group": "narrative",
      "type": "number", "range": [0, 1], "anchors": [{ "low": ["Q…"], "high": ["Q…"] }],
      "weight": 1, "description": "…" }
  ]
}
```
Проверка контракта: манифест movies описывается теми же полями, что games;
ни одно поле не требует правок core; ссылки на Кинопоиск/вики задаются через
`links.itemLinks` (шаблоны URL) и рендерятся плагином `card`.

---

## 7. Миграция localStorage в namespace `atlas:<domain>:*`

Текущих ключей нет (см. аудит §2.6), поэтому вводим контракт заранее:

- Namespace: `atlas:<domainId>:<key>`, для games — `atlas:games:*`.
- Ключи games (когда появятся): `atlas:games:promptSettings`,
  `atlas:games:lab`, `atlas:games:view`, `atlas:games:filters`.
- Generic-хелпер в core: `storage.js`
  - `nsKey(domainId, key)`;
  - `read(domainId, key, fallback)`;
  - `write(domainId, key, value)`;
  - `migrateLegacy(domainId, legacyMap)` — для каждого `oldKey → newKey`:
    если старый ключ есть, а новый пуст — переносит значение, затем удаляет
    старый (идемпотентно, с try/catch на приватный режим/квоту).
- Для games `legacyMap` пуст сейчас, но механизм и тест готовы: в тесте создаётся
  синтетический «старый профиль» с ключами (например, `promptSettings`, `lab`,
  `view`) → после загрузки значения оказываются в `atlas:games:*`, старые ключи
  удалены, повторный запуск ничего не ломает.
- При ошибках хранилища (disabled/quota) — тихий fallback в память, без падения
  сайта.

---

## 8. Доменные слова и исключения для grep-инварианта

Проверка: в `core/**` и `build/**` (кроме тестов/фикстур домена) не должно быть
доменных слов. Регистронезависимо, с учётом кириллицы.

Список слов/основ (games + будущие домены):
- RU: `игр` (игра, игры, игр, игрок, игровой, игровая, игровые, поиграть),
  `фильм`, `кино`, `сериал`, `книг`, `роман`, `настольн`, `жанр`, `механик`,
  `платформ`, `разработчик`, `геймдизайн`, `партия`, `матч`.
- EN: `game`, `games`, `gamer`, `gameplay`, `movie`, `movies`, `film`, `films`,
  `book`, `books`, `board`, `genre`, `genres`, `mechanic`, `mechanics`,
  `platform`, `platforms`, `developer`, `designer`.

Исключения (разрешённые вхождения):
- `core/math/metrics.js`, `projection.js` и др. — только если слово встречается
  в идентификаторе/контракте, который нельзя переименовать без ломки API
  (список ведётся в `build/checks/domain_words.json` → `allow` с указанием
  файла и строки/причины);
- `data`, `api`, `Docs`, `domains` — не проверяются;
- тесты/golden домена (`domains/games/tests/**`) — не проверяются;
- слова, совпадающие с общими терминами (например, `platform` в смысле
  «программная платформа»), в core запрещены — переименовывать в `adapter`,
  `runtime`, `target` и т.п.

Инвариант запускается в CI (`node build/checks/grep_invariant.mjs`).

---

## 9. Разбивка на шаги (фаза 2) с критериями проверки

Каждый шаг — отдельный коммит; после каждого шага сайт собирается и работает,
поведение не меняется. Перед началом — `docs/refactor/contract.md` (заготовка)
и фиксация baseline golden-снимков.

**Шаг 0. Baseline golden.**
Снять эталоны текущего состояния: `data/games.json`, `data/projection.json`,
`api/prompt.txt`, `api/schema.json`, `api/ideas.json` (seed 42), контрольные
соседи (например, `factorio`, `chess`, `dota-2`, `doom`, `dark-souls`), снимок
проекции при фиксированном seed. Положить в `domains/games/tests/golden/`.
Критерий: `node tools/core_check.mjs && node tools/ui_check.mjs` зелёные; снимки
совпадают с текущими файлами байт-в-байт.

**Шаг 1. Core-каркас + манифест/рубрика (без переноса поведения).**
Создать `core/`, `domains/games/manifest.json`, `domains/games/rubric.json`
(данные из `features.js`), `core/manifest.js`, `core/state/vector.js`.
`features.js` остаётся как совместимый реэкспорт/адаптер к рубрике.
Критерий: сайт открывается без визуальных отличий; `imports_check` зелёный;
`toVector` даёт те же векторы; grep-инвариант по новым файлам core проходит
(старые файлы ещё в allow-листе).

**Шаг 2. Перенос generic-математики.**
`src/core/{metrics,pca,sobol,projection,clustering,density,overlap,mechanicsSpace}.js`
→ `core/math/`, `core/mechanics/`; комментарии с доменными словами
нейтрализованы; импорты обновлены. Критерий: golden-проекция и `core_check`
совпадают; grep по `core/math`/`core/mechanics` чистый.

**Шаг 3. Конфиг/данные games.**
`platformRules.js`, `mechanics.js` → `domains/games/` (`platformRules.js`,
`mechanics.json`); `data/lexicon.json` → `domains/games/lexicon.json`
(совместимый путь `data/lexicon.json` сохранить или настроить загрузчик по
манифесту). `build_data`/`validate_*` читают рубрику и словарь из домена.
Критерий: `validate_games`, `validate_lexicon`, `validate_mechanics`,
`build_data` дают побайтово те же `data/games.json`, `api/*` (кроме seed-зависимых
— сверка с baseline).

**Шаг 4. UI-ядро и шаблоны.**
Перенести `src/ui/*` в `core/ui/*`; каркас отделён от доменных текстов/полей:
`domains/games/texts.json` (бренд, справка, легенда, подписи, noscript),
`domains/games/manifest.json` (поля/фильтры/группы), `index.html` остаётся
рабочим (тексты можно оставить в разметке до шага 5). Критерий: визуально и
функционально идентично (ручная проверка + `ui_check` зелёный).

**Шаг 5. Слот `card`.**
`renderGameCard` и игровые тексты карточки → `domains/games/card.js`; core
вызывает плагин через реестр. Критерий: карточка игры/кластера/гипотезы
идентична; `fetch("data/games/<id>.json")` работает; `ui_check` зелёный.

**Шаг 6. Слот `promptBridge`.**
`promptActions.js`, `promptSettings.js`, `lab.js`, `labController.js`, тексты
промпта и `STRENGTH_NAMES` → `domains/games/promptBridge.js`; core оставляет
оболочки и вызывает плагин. Критерий: `api/prompt.txt` байт-в-байт совпадает с
baseline; промпт из карточки/гипотезы совпадает с baseline; лаборатория
работает (мутация/комбинация/необычные/посев); `ui_check` зелёный.

**Шаг 7. localStorage namespace.**
`core/storage.js` + `migrateLegacy`; тест на синтетическом старом профиле.
Критерий: тест миграции зелёный; сайт работает при отключённом хранилище.

**Шаг 8. Сборка/инструменты/CI.**
`build/build_data.mjs` (generic-раннер), `domains/games/tools/*`, совместимые
обёртки в `tools/*`, обновление `.github/workflows/*` (пути триггеров, regex
game-only PR), `build/checks/grep_invariant.mjs`, golden-тесты.
Критерий: `node tools/build_data.mjs` (обёртка) даёт те же артефакты; все
workflow-условия на месте; grep-инвариант и golden зелёные.

**Шаг 9. Документация и контракт.**
`Docs/refactor/contract.md`, чеклист «как добавить новый домен» в `README.md` и
`Docs/AGENTS.md`; `llms.txt`/`Docs/*` обновлены с сохранением публичных путей.
Критерий: чеклист проверяется на черновике `movies` (валидация манифеста без
реализации); все проверки зелёные.

**Шаг 10. Финальная приёмка.**
Прогон: `validate_*`, `build_data`, `imports_check`, `core_check`, `ui_check`,
grep-инвариант, golden; ручная сверка сайта «глазами»; проверка работы в
подпапке (`/GameAtlas/`). Критерий: критерии приёмки из ТЗ выполнены.

---

## 10. Что проверить на ревью

1. Согласна ли структура (`core/`, `domains/games/`, `build/`, `Docs/`) и
   сохранение корневых URL (`data/`, `api/`, `index.html`).
2. Достаточен ли набор полей манифеста (§2) и рубрики (§3) для games и movies.
3. Устраивает ли контракт `items` (§4) без изменения текущего формата.
4. Список доменных слов и политика исключений (§8).
5. Порядок шагов (§9) и объём каждого шага.

После подтверждения — начать с шага 0 (baseline) и шага 1.
