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
  tags/                    # overlap.js, tagSpace.js (generic-алгоритмы слоя тегов)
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
data/
  games/                   # данные домена games (остаются на месте)
  games.json               # агрегат (generated)
  meta.json                # метаданные датасета games
  projection.json          # зафиксированная проекция games
api/                       # сгенерированные артефакты games (URL не меняем)
build/                     # общие сборщики/проверки (без доменных слов)
  build_data.mjs           # generic-раннер по манифестам
  validate.mjs             # generic-валидатор по рубрике/манифесту
  checks/                  # imports_check.mjs, grep_invariant.mjs, domain_words*.json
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
  "verbs": { "done": "играл", "want": "хочу" },   // действия пользователя (для UI/будущего)
  "axes": {
    "file": "domains/games/rubric.json", // рубрика (см. §3)
    "count": 22                          // сверяется с rubric.axes.length
  },
  "data": {
    "items": "data/games.json",          // агрегат для сайта
    "itemsKey": "games",                 // ключ массива в агрегате (default "items"; games — "games")
    "itemFile": "data/games/{id}.json",  // шаблон пути исходника (догрузка деталей)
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
    "idPattern": "^[a-z0-9][a-z0-9-]*$"  // regex стабильного id (для новых доменов допускает QID)
  },
  "links": {
    "repo": "https://github.com/Trofimm/GameAtlas",
    "site": "https://trofimm.github.io/GameAtlas/",
    "docs": ["Docs/agents.md", "Docs/mechanics.md", "Docs/architecture.md"]
  },
  "colorBy": {
    "groups": "genres",                  // группировка/цвет по полю (или null)
    "theme": "domains/games/theme.json"  // палитра/тема (GROUP_HUES и акценты)
  },
  "sizeBy": {
    "field": "activity.hours",           // метрика размера точки (или null — без масштаба)
    "emptyColor": "…",                   // цвет, если данных нет
    "scale": "sqrt"                      // площадь ∝ значению
  },
  "plugins": {
    "card": "domains/games/card.js",     // слот карточки объекта
    "promptBridge": "domains/games/promptBridge.js" // слот генератора промптов/лаборатории
  },
  "texts": "domains/games/texts.json",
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

### Канон путей для новых доменов

Для любого **нового** домена (`movies`, `books`, …) пути фиксированы:

```
data/<domain>/
  items/<id>.json      # исходники (одна запись = один файл)
  items.json           # агрегат (generated): массив items[]
  projection.json      # зафиксированная проекция
  meta.json            # метаданные/порядок
api/<domain>/          # сгенерированное API домена
domains/<domain>/      # манифест, рубрика, лексикон, тексты, плагины, инструменты
```

Агрегат нового домена хранит массив **`items[]`**; core читает имя ключа через
`data.itemsKey` (по умолчанию `"items"`). **`games` — легаси-исключение:** его
данные остаются на текущих URL (`data/games/<id>.json`, `data/games.json` с
массивом `games[]` через `data.itemsKey: "games"`, `data/projection.json`,
`data/meta.json`, `api/*`), чтобы не ломать деплой, внешние ссылки и протокол
для ИИ-агентов. В манифесте `games` пути задаются явно и указывают на легаси-места.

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

### 4.1. Исходный объект (`data/<domain>/items/<id>.json`; для games — `data/games/<id>.json`)
Стабильный `id` (slug; для будущих доменов допускается Wikidata QID, например
`Q12345`). Regex id задаётся в манифесте (`item.idPattern`): для games —
`^[a-z0-9][a-z0-9-]*$`, для movies — `^Q[0-9]+$`. Поля games:
`id, title, year, developer, platforms, genres, modes?, mode?, parent?,
description, features{axisId: number}, rationale, sources[], confidence,
activity?{hours, period, source, coverage}, mechanics?{version, tags[], unique[],
reasons{}, sources[], confidence}`.

### 4.2. Агрегат (`data/<domain>/items.json`; для games — `data/games.json`)
```
{ schema, methodology, modelVersion, featureOrder, mechanicsVersion,
  mechanicOrder, note, <itemsKey>: [ compactItem… ] }
```
Имя массива задаёт `data.itemsKey` из манифеста: по умолчанию `"items"`, для
games — `"games"` (легаси-формат сохраняется).
`compactItem`: `id, title, year, developer, platforms, genres, modes?, mode?,
parent?, confidence, activity?, features: number[] (в порядке featureOrder),
mechanics: number[]|null`.
Тяжёлые тексты (`description`, `rationale`, `sources`) в агрегат не входят и
догружаются по шаблону `data.itemFile` из манифеста (канон для новых доменов —
`data/<domain>/items/<id>.json`; для games — легаси `data/games/<id>.json`) по
требованию.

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
- формат результата: `{ index, item, distance }` (доменно-нейтрально; в games
  `item` — объект игры).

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
| `data/lexicon.json` | источник — `domains/games/lexicon.json`; `data/lexicon.json` — **генерируемая копия** из домена (URL сохраняется) | данные/конфиг домена |
| `src/core/platformRules.js` | `domains/games/platformRules.js` + тексты в `texts.json` | config + шаблон |
| `src/core/hypotheses.js` (алгоритмы) | `core/hypotheses.js` | core |
| `src/core/hypotheses.js` (тексты промпта, `STRENGTH_NAMES`) | `domains/games/promptBridge.js` + `texts.json` | плагин/шаблон |
| `src/core/mechanics.js` | `domains/games/mechanics.json` (+ загрузчик в core) | config/данные домена |
| `src/core/mechanicsSpace.js` → `tagSpace.js`, `overlap.js` | `core/tags/` | core |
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
| `index.html` | остаётся в корне; **единственный источник правды** для разметки/текстов входа (не генерируется из манифеста; зафиксировать в `contract.md`) | шаблон |
| `run.bat` | остаётся в корне; абсолютный путь `cd /d D:\GitRepo\GameAtlas` → `cd /d "%~dp0"` | инфраструктура |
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
  "verbs": { "done": "смотрел", "want": "хочу" },
  "axes": { "file": "domains/movies/rubric.json", "count": 12 },
  "data": {
    "items": "data/movies/items.json",
    "itemsKey": "items",
    "itemFile": "data/movies/items/{id}.json",
    "projection": "data/movies/projection.json",
    "lexicon": "domains/movies/lexicon.json",
    "meta": "data/movies/meta.json",
    "apiDir": "api/movies/",
    "order": "data/movies/meta.json#order"
  },
  "item": {
    "id": "id",                     // для фильмов — Wikidata QID (напр. Q47703)
    "idPattern": "^Q[0-9]+$",
    "title": "title",
    "year": "year",
    "by": "director",
    "searchFields": ["title", "director", "genres"],
    "detailFields": ["description", "rationale", "sources"],
    "tags": ["genres"],
    "facets": ["countries"]
  },
  "links": {
    "repo": "https://github.com/Trofimm/GameAtlas",
    "site": "https://trofimm.github.io/GameAtlas/movies/",
    "itemLinks": {
      "kinopoisk": "https://www.kinopoisk.ru/film/{kinopoiskId}/",
      "wikipedia": "https://ru.wikipedia.org/wiki/{wikiTitle}"
    }
  },
  "colorBy": { "groups": "genres", "theme": "domains/movies/theme.json" },
  "sizeBy": null,
  "plugins": {
    "card": "domains/movies/card.js",
    "promptBridge": "domains/movies/promptBridge.js"
  },
  "texts": "domains/movies/texts.json",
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

## 7. localStorage namespace `atlas:<domain>:*` (миграции нет)

Текущих ключей нет (см. аудит §2.6), поэтому вводим контракт заранее:

- Namespace: `atlas:<domainId>:<key>`, для games — `atlas:games:*`.
- Ключи games (когда появятся): `atlas:games:promptSettings`,
  `atlas:games:lab`, `atlas:games:view`, `atlas:games:filters`.
- Generic-хелпер в core: `storage.js`
  - `nsKey(domainId, key)`;
  - `read(domainId, key, fallback)`;
  - `write(domainId, key, value)`;
  - при ошибках хранилища (disabled/quota) — тихий fallback в память, без падения
    сайта.
- Миграция legacy-ключей не делается: `migrateLegacy` и синтетический тест не
  вводятся (старых ключей в коде нет). Контракт ограничен namespace и
  `storage.js`.

---

## 8. Доменные слова и исключения для grep-инварианта

Проверка: в `core/**` и `build/**` (кроме тестов/фикстур домена) не должно быть
доменных слов. Регистронезависимо, с учётом кириллицы.

Список слов/основ (games + будущие домены) и allow-лист хранятся **отдельными
файлами вне проверки**: `build/checks/domain_words.json` и
`build/checks/domain_words.allow.json` (сами эти файлы не сканируются).

Правила матчинга:
- **RU — по основам** (подстрока): `игр`, `фильм`, `кино`, `сериал`, `книг`,
  `роман`, `настольн`, `жанр`, `механик`, `платформ`, `разработчик`,
  `геймдизайн`, `партия`, `матч`.
- **EN — whole-word после токенизации:** текст сначала делится на токены по
  camelCase (`gameCard` → `game`, `Card`) и snake_case/kebab-case (`movie_id` →
  `movie`, `id`), затем токен сравнивается целиком (не подстрока) со списком:
  `game`, `games`, `gamer`, `gameplay`, `movie`, `movies`, `film`, `films`,
  `book`, `books`, `board`, `genre`, `genres`, `mechanic`, `mechanics`,
  `platform`, `platforms`, `developer`, `designer`.
- Ложные срабатывания вроде `выигрыш` (содержит `игр`), `keyboard` (содержит
  `board`), `navigator.platform` — закрываются allow-листом.

Исключения (allow-лист):
- запись вида `{ "file": "core/…/file.js", "word": "…", "reason": "…" }` —
  **файл + слово + причина, без номеров строк** (номера строк нестабильны);
- `data`, `api`, `Docs`, `domains` — не проверяются;
- тесты/golden домена (`domains/games/tests/**`) — не проверяются;
- слова, совпадающие с общими терминами (например, `platform` в смысле
  «программная платформа»), в core запрещены — переименовывать в `adapter`,
  `runtime`, `target` и т.п.; allow-лист — только для неизбежных вхождений
  (внешние API/идентификаторы).

Инвариант запускается в CI (`node build/checks/grep_invariant.mjs`).

---

## 9. Разбивка на шаги (фаза 2) с критериями проверки

**Ветка:** вся фаза 2 ведётся в ветке `refactor/multidomain`. В `main` ничего не
попадает до шага 10; после шага 10 — **атомарный мерж** ветки в `main` (один
squash/merge-коммит, чтобы `main` не оказывался в промежуточном состоянии).

**Проверка «сайт работает» — локально:** после каждого шага поднимаем локальный
сервер (`run.bat` или `python -m http.server 8000`) и проверяем сайт в браузере
вручную + прогоняем проверки. CI-проверки (grep-инвариант, golden) добавляются в
workflow, но деплой не трогаем до мержа.

Каждый шаг — отдельный коммит в ветке; после каждого шага сайт собирается и
работает локально, поведение не меняется. Перед началом — `Docs/refactor/contract.md`
(заготовка) и фиксация baseline golden-снимков.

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
`src/core/{metrics,pca,sobol,projection,clustering,density}.js` → `core/math/`,
`overlap.js`, `mechanicsSpace.js` → `core/tags/` (`tagSpace.js`); комментарии с
доменными словами нейтрализованы; импорты обновлены. Критерий: golden-проекция и
`core_check` совпадают; grep по `core/math`/`core/tags` чистый.

**Шаг 3. Конфиг/данные games.**
`platformRules.js`, `mechanics.js` → `domains/games/` (`platformRules.js`,
`mechanics.json`); источник лексикона — `domains/games/lexicon.json`, а
`data/lexicon.json` становится **генерируемой копией** из домена (URL
сохраняется). `build_data`/`validate_*` читают рубрику и словарь из домена.
Критерий: `validate_games`, `validate_lexicon`, `validate_mechanics`,
`build_data` дают побайтово те же `data/games.json`, `data/lexicon.json`,
`api/*` (кроме seed-зависимых — сверка с baseline).

**Шаг 4. UI-ядро и шаблоны.**
Перенести `src/ui/*` в `core/ui/*`; каркас отделён от доменных текстов/полей:
`domains/games/texts.json` (бренд, справка, легенда, подписи, noscript),
`domains/games/manifest.json` (поля/фильтры/группы). `index.html` остаётся в
корне **единственным источником правды** для разметки/текстов входа (не
генерируется из манифеста; зафиксировано в `contract.md`). Критерий: визуально и
функционально идентично (локальная ручная проверка + `ui_check` зелёный).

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
`core/storage.js` с `nsKey`/`read`/`write` и fallback в память (без
`migrateLegacy` и без синтетического теста миграции). Критерий: ключи пишутся
как `atlas:<domain>:<key>`; сайт работает при отключённом хранилище.

**Шаг 8. Сборка/инструменты/CI.**
`build/build_data.mjs` (generic-раннер), `domains/games/tools/*`, совместимые
обёртки в `tools/*`, обновление `.github/workflows/*` (пути триггеров, regex
game-only PR), `build/checks/grep_invariant.mjs`, golden-тесты.
Критерий: `node tools/build_data.mjs` (обёртка) даёт те же артефакты; все
workflow-условия на месте; grep-инвариант и golden зелёные.

**Шаг 9. Документация и контракт.**
`Docs/refactor/contract.md` (в т.ч. фиксация: `index.html` — единственный
источник правды для входа, канон путей новых доменов, `games` — легаси-исключение),
чеклист «как добавить новый домен» в `README.md` и `Docs/AGENTS.md`;
`llms.txt`/`Docs/*` обновлены с сохранением публичных путей. Критерий: чеклист
проверяется на черновике `movies` (валидация манифеста без реализации); все
проверки зелёные.

**Шаг 10. Финальная приёмка, синхронизация и атомарный мерж.**
1. **Синхронизация `main` → `refactor/multidomain`** (в `main` продолжают
   работать автомерж игровых PR и `rotate-ideas`, поэтому он мог уйти вперёд):
   влить/перебазировать актуальный `main` в ветку, выполнить `build_data`.
2. Если данные `main` изменились (новые игры, ротация идей) — **обновить
   baseline golden от текущего `main` и перезафиксировать эталоны** (снимки
   проекции/API/контрольных соседей), не подгоняя их под ветку.
3. Повторный прогон всех проверок: `validate_*`, `build_data`, `imports_check`,
   `core_check`, `ui_check`, grep-инвариант, golden; локальная ручная сверка
   сайта «глазами»; проверка работы в подпапке (`/GameAtlas/`).
4. Только после зелёных проверок — **атомарный мерж `refactor/multidomain` →
   `main`** (один merge/squash-коммит).
Критерий: критерии приёмки из ТЗ выполнены; в `main` попадает только финальное
состояние, синхронизированное с актуальным `main`.

---

## 10. Что проверить на ревью

1. Структура (`core/`, `domains/games/`, `build/`, `Docs/`), `core/tags/` и
   `tagSpace.js`; сохранение корневых URL (`data/`, `api/`, `index.html`) и
   канон путей новых доменов (`data/<domain>/…`, `games` — легаси-исключение).
2. Манифест (§2): `verbs` (`done`/`want`), `data.itemsKey` (default `"items"`,
   games — `"games"`), `data.itemFile`, разделение `colorBy` (группы/тема) и
   `sizeBy` (метрика|null), `item.idPattern` (regex id, QID для movies).
3. Контракт `items` (§4): агрегат новых доменов — массив `items[]`; догрузка
   деталей по `data.itemFile`; формат соседей `{ index, item, distance }`,
   проекция; `data/lexicon.json` как генерируемая копия из домена.
4. Черновик `movies` (§6): `sizeBy: null`, `itemsKey: "items"`, пути
   `data/movies/…`, QID.
5. §7: заголовок «localStorage namespace» (миграции нет), только контракт и
   `storage.js` (`nsKey`/`read`/`write`, fallback в память), без `migrateLegacy`
   и синтетического теста.
6. §8: RU-основы + allow-list (`выигрыш`, `keyboard`, `navigator.platform`),
   EN — токенизация camelCase/snake_case/kebab-case → whole-word; словарь и
   allow-лист вне проверки; allow-записи файл+слово+причина без номеров строк.
7. §9: вся фаза 2 в ветке `refactor/multidomain`, проверка «сайт работает» —
   локально; шаг 10: синхронизация `main` → ветка, `build_data`, при изменении
   данных `main` — обновление baseline golden от текущего `main`, повторный
   прогон проверок, затем атомарный мерж; `run.bat` → `%~dp0`; `index.html` —
   единственный источник правды (фиксируется в `contract.md`).

После подтверждения — начать с шага 0 (baseline) и шага 1.

---

## Ход выполнения (для продолжения работы)

Ветка: `refactor/multidomain` (main не трогать). Все шаги — отдельными коммитами.

### Сделано и закоммичено

- **Шаг 0** — baseline golden в `domains/games/tests/golden/` — коммит `3546522`.
- **Шаг 1** — `core/` каркас, `domains/games/manifest.json`, `domains/games/rubric.json`,
  `core/manifest.js`, `core/state/vector.js` — коммит `144ce29`.
- **Шаг 2** — `src/core/{metrics,pca,sobol,projection,clustering,density}.js` → `core/math/`,
  `overlap.js`, `mechanicsSpace.js` → `core/tags/{overlap,tagSpace}.js` — коммит `ce98c31`.
- **Шаг 3** — `domains/games/{mechanics.json,mechanics.js,platformRules.js,lexicon.json}`,
  `data/lexicon.json` — генерируемая копия, импорты обновлены — коммит `58c0a19`.
- **Шаг 4** — `src/ui/*` → `core/ui/*`, `core/ui/domain.js`, `domains/games/texts.json`,
  `domains/games/adapters.js`, generic-поля из манифеста (`model.facets`, `model.groupField`,
  `model.sizeField`, `state.domain`), `index.html` (`data-domain="games"`, `core/ui/main.js`) —
  коммит `8dc32b8`; фиксы после ручной проверки: меточный `continue gameLoop` в
  `visibleIndices` и `model.facets.genres/platforms` в `promptSettings.js` — коммит `08eb71b`.
- **Шаг 5** — `core/plugins.js` (`loadPlugin(manifest, slot)`, путь `../${path}` от `core/`),
  `domains/games/card.js` (`renderGameCard` + тексты), `core/ui/clipboard.js` (`copyText`),
  `core/ui/inspector.js` — только generic-каркас (`renderProfile`, `renderClusterCard`,
  `renderHypothesisCard`, `renderMechanicsSection` по `state.domain.tagLayer`),
  `main.js` грузит плагин `card` — коммит `212d97b`.

Проверки на момент шага 5: `imports_check`, `core_check`, `ui_check` — зелёные;
`validate_games/lexicon/mechanics` — exit 0; `build_data` не меняет `data/`/`api/`.

### Шаг 6 — слот `promptBridge` (завершён, коммит `5f98801`)

- `core/lexicon.js`, `core/hypotheses.js` — перенесены из `src/core/`. В лексиконе
  `opts.platforms` заменён на `opts.excludedPlatforms` (чтения с `notPlatforms` ∩
  excluded отбрасываются); в hypotheses остались только алгоритмы.
- `domains/games/promptTexts.js` — тексты промпта, `STRENGTH_NAMES`, `suggestStrengths`,
  `mutateMechanics`, `combineMechanics`, `buildDesignPrompt`, `buildDesignPromptTemplate`.
- `domains/games/{promptActions,promptSettings,lab,labController}.js` — перенесены из
  `core/ui/`; `domains/games/promptBridge.js` — фабрика `createPromptBridge(state, hooks)`;
  `core/ui/promptBridge.js` — оболочка `loadPromptBridge` через `loadPlugin`.
- `core/ui/main.js` грузит слот динамически; без плагина кнопка и вкладка лаборатории
  не показываются, карточки получают пустые actions. Адаптеры домена подгружаются
  модулем (`loadAdaptersFrom`) и кладутся в `state.domain.adapters`.
- Отклонение от черновика: fallback `buildDesignPrompt` в `core/ui/inspector.js` не
  заменялся импортом домена (core не импортирует домен статически) — удалён как
  недостижимый: кнопка копирования рендерится только при `actions.buildPrompt`,
  который всегда даёт плагин.
- Фильтр настольных чтений в сводке карточек: `domains/games/adapters.js` экспортирует
  `excludedPlatformsFor(platforms)` (inspector вызывает через `state.domain.adapters`);
  card.js использует `isBoardOnly` напрямую.
- `core/math/projection.js`: импорт `buildTensionModel/tensionScore` → `../hypotheses.js`.
- `tools/{build_data,make_idea,ui_check,core_check,validate_lexicon}.mjs` — импорты из
  `core/` и `domains/games/promptTexts.js`; board-спеки через `excludedPlatforms`.

Проверки шага 6: `imports_check`, `core_check`, `ui_check` — зелёные;
`validate_games/lexicon/mechanics` — exit 0; `build_data` не меняет `data/`/`api/`;
`api/prompt.txt` и `api/ideas.json` байт-в-байт совпадают с golden; Node-смоук
`loadPromptBridge` (фабрика, промпты игры/гипотезы, board-блок, null-слот) — OK.
Ручная проверка сайта (карточка, «Настроить промпт», лаборатория) — за пользователем
(`run.bat`).

### Шаг 7 — localStorage namespace (завершён, коммит `532d915`)

- `core/storage.js`: `nsKey(domainId, key)` → `atlas:<domainId>:<key>`, `read`/`write`
  с JSON-сериализацией; кэш сессии (Map) + localStorage; при недоступном хранилище —
  тихий fallback в память. Без `migrateLegacy` (старых ключей в коде нет).
- Подключений к UI пока нет — ключи games появятся позже (§7).
- Проверка в `tools/ui_check.mjs`: формат ключа, изоляция доменов, запись/чтение
  через localStorage (стаб), чтение чужого ключа, fallback при бросаемом хранилище.
- Проверки: `imports_check`, `ui_check` — зелёные.

### Шаг 8a — сборка/инструменты (завершён, коммит `902cb45`)

- `git mv`: `tools/{build_data,validate_games,validate_lexicon,validate_mechanics,
  make_idea,contribute,build_projection}.mjs` → `domains/games/tools/`;
  `tools/{core_check,ui_check}.mjs` → `domains/games/tests/` (это доменные тесты
  с id игр; generic-часть проверок — `build/checks/`);
  `tools/imports_check.mjs` → `build/checks/imports_check.mjs` (сканирует также
  `build/`); `tools/lib.mjs` → `build/lib.mjs`.
- `build/build_data.mjs` — generic-раннер: обходит `domains/<id>/manifest.json`,
  запускает `domains/<id>/tools/build_data.mjs` (конвенция пути сборщика).
- `tools/*` — тонкие совместимые обёртки (все прежние пути запуска работают).
  У `validate_games`/`validate_mechanics` обёртка подменяет `process.argv[1]`,
  чтобы CLI-блок модуля срабатывал при запуске обёртки.
- `build/checks/golden_check.mjs` — побайтовая сверка `data/games.json`,
  `data/projection.json`, `api/{prompt.txt,schema.json,ideas.json}` с
  `domains/games/tests/golden/` + контрольные соседи (kNN тех же метрик).
- `.github/workflows/rebuild.yml` — пути триггеров обновлены (`core/lexicon.js`,
  `core/hypotheses.js`, `domains/games/{rubric,lexicon,mechanics}.json`,
  `platformRules.js`, `promptTexts.js`, сборщики). Regex game-only PR не меняется
  (URL `data/games/**` сохранены). `run.bat` → `cd /d "%~dp0"`.
- Проверки: `imports_check`, `validate_games/lexicon/mechanics`, `core_check`,
  `ui_check`, `build_data` (обёртка) — зелёные; `golden_check` — совпадение;
  `data/`/`api/` без диффа; `make_idea` (обёртка) работает;
  `contribute`/`build_projection` — синтаксис OK (не запускались: побочные эффекты).

### Шаг 8b — grep-инвариант и нейтрализация доменных слов (завершён, коммит `14edd75`)

- `build/checks/grep_invariant.mjs` + словари `domain_words.json` /
  `domain_words.allow.json`: RU-основы — подстрокой, EN — целым словом после
  токенизации camelCase/snake/kebab; сканируются `core/**` и `build/**`
  (.js/.mjs). Allow-лист — файл+слово+причина (без номеров строк); единственная
  запись: `core/lexicon.js` / `platforms` — поле данных чтений `notPlatforms`
  (формат лексикона, публичный URL).
- Нейтрализация core (поведение и данные байт-в-байт прежние):
  - `state.js`: `model.items`, `item.tags`, `state.tagFilter`, `tagCoords`,
    `tagWeights`, `lab.tagMutation`; selection.type `"item"`; mapMode
    `"rules"|"tags"`; дефолты promptSettings — из `adapters.promptSettingsDefaults`.
  - `main.js`/`sidebar.js`/`search.js`/`map.js`/`inspector.js`: item-терминология;
    тексты инспектора — `texts.inspector.*` (шаблоны `{placeholder}`);
    `renderTagsSection` по `state.domain.tagLayer`; без promptBridge лаборатория
    скрыта (generic).
  - `lexicon.js`: `opts.excludedTargets`; `formatSpecBlock` →
    `domains/games/promptTexts.js`.
  - `hypotheses.js`: `describeHypothesis` → `nearestItem`, соседи `{index,item}`.
  - `adapters.js`: `resolveTagLayer`, `excludedTargetsFor`, `promptSettingsDefaults`.
  - Домен: `card/promptActions/promptSettings/lab/labController` — `model.items`,
    `item.tags`, `excludedTargets`, ключ результата `tags`.
- Часть переименований делал пользователь через VS Code F2; свойства, доступные
  через точку (`renderItemCard`, `excludedTargets` и т.п.), F2 не переименовал —
  добрано вручную по grep-инвентаризации. Ключи форматов данных (`games`,
  `mechanics`, `genres`, `platforms`, `notPlatforms`) не переименовываются.
- `golden_check.mjs` перенесён `build/checks/` → `domains/games/tests/`
  (доменный тест с id игр); обёртки и импорты обновлены.
- CI: `validate.yml` — grep-инвариант в блоке Core checks; отдельный шаг
  Golden check (пересборка + побайтовая сверка) для не-game-only PR. Game-only
  PR меняют данные легитимно — для них сверка пропускается (пересборка после мержа).
- `domains/games/tests/golden_snapshot.mjs` — перезафиксация эталонов от текущих
  данных (артефакты + контрольные соседи тем же kNN). Вызывается в automerge
  (`validate.yml`), `rebuild.yml`, `merge-fork-pr.yml`, `rotate-ideas.yml`:
  эталоны следуют за легитимными изменениями main (новые игры, еженедельная
  ротация идей), иначе golden блокировал бы автомерж. Отклонение от черновика:
  план не уточнял механизм синхронизации; при рефакторинге эталоны не
  обновляются — расхождение означает дрейф алгоритмов.
- `ui_check.mjs`: ассерты на item-терминологии (`picked.type === "item"`,
  `frozenModel.items`, `nearestItem`).
- Проверки: `imports_check`, `grep_invariant`, `core_check`, `ui_check`,
  `validate_lexicon`, `build_data`, `golden_check` — зелёные; `data/`/`api/`
  без диффа; `golden_snapshot` идемпотентен на текущих данных; `make_idea`
  (JSON и `--prompt --board`) — OK; YAML всех workflow валиден. Ручная проверка
  сайта — за пользователем (`run.bat`).

### Фикс после шага 8b — карточка игры на агрегате (завершён, коммит `c190c0d`)

- Ручная проверка пользователя: при выборе игры не было профиля (характеристики,
  механики) и кнопок промпта. Причина: generic `buildModel` больше не проставляет
  дефолты доменных полей (`modes ?? []`, `sources ?? []` — это делал старый
  `src/ui/state.js`), а карточка обращалась к ним напрямую: `game.sources.length`
  бросал TypeError на каждой карточке (sources нет в агрегате), рендер обрывался
  до секций профиля/механик/промпта.
- `domains/games/card.js`: защиты `(game.modes ?? []).join` и `game.sources?.length`;
  устаревшие ключи `selection.type === "game"` → `"item"` (перерисовка после
  догрузки деталей не срабатывала) и `mapMode === "mechanics"` → `"tags"`
  (заголовок соседей в режиме тегов).
- Новый регрессионный тест `domains/games/tests/card_check.mjs` (+ обёртка
  `tools/card_check.mjs`): DOM-стаб, рендер всех 400 карточек агрегата, секции
  профиля/механик/кнопок промпта, догрузка деталей и перерисовка, игра без
  modes, заголовок соседей в режиме тегов. Добавлен в Core checks `validate.yml`.
- Проверки: `imports_check`, `grep_invariant`, `validate_games/lexicon/mechanics`,
  `core_check`, `ui_check`, `card_check`, `golden_check` — зелёные; `build_data`
  без диффа `data/`/`api/`. Ручная проверка сайта — за пользователем (`run.bat`).

### Шаг 9 — документация и контракт (завершён, коммит `436bd39`)

- `Docs/refactor/contract.md` — финализирован по фактической реализации: слои и
  инварианты, точка входа (`index.html` — единственный источник правды,
  `data-domain` у `#app`), канон путей новых доменов + легаси-исключение games,
  схема манифеста (правила `validateManifest`) и рубрики (`validateRubric`),
  контракт данных/проекции/соседей, слоты плагинов (`card`, `promptBridge`) и
  actions карточек, адаптеры домена, терминология core и неприкосновенные ключи
  данных, localStorage, grep-инвариант, golden-политика, совместимые пути и
  generic-раннер сборки. Зафиксированы отклонения от черновика: поле
  `manifest.adapters` (шаг 6); `anchors` осей остались в `api/schema.json`,
  `pairs` — в лексиконе; `colorBy` декларативен (цвета групп — из
  `rubric.groups[].hue`, `theme.json` для games не создавался);
  `sizeBy.emptyColor` не реализован.
- Чеклист «как добавить новый домен»: полный — в `Docs/architecture.md`
  (каноническое место, правило «документация не дублируется»), краткий — в
  `README.md` (исключение для README), указатель — в корневом `AGENTS.md`.
  Отклонение: `Docs/AGENTS.md` из черновика не существует (есть корневой
  `AGENTS.md` и `Docs/agents.md`) — чеклист не дублировался в третий файл.
- `Docs/architecture.md`: дерево каталогов приведено к новой структуре
  (`core/`, `domains/games/`, `build/`, обёртки `tools/`, адаптер
  `src/core/features.js`), пути алгоритмов обновлены (`core/math/*`,
  `core/tags/*`), секция «Проверки» дополнена (`card_check`, `grep_invariant`,
  `golden_check`, `validate_lexicon`), добавлены рубрика/лексикон в «Модель»/
  «Данные».
- `Docs/mechanics.md`, `Docs/agents.md`, `llms.txt` — устаревшие пути `src/*`
  заменены на актуальные (рубрика `domains/games/rubric.json`, словарь
  `domains/games/mechanics.json`, `core/tags/*`, `core/math/*`); переименованные
  функции `tagFrequencies`/`buildTagWeights` учтены. Делал сабагент fast-grunt
  по точной инвентаризации; финальный grep — остатков `src/core|src/ui` нет.
- Корневой `AGENTS.md`: абзац о мультидоменной структуре, ссылка на контракт,
  `data/lexicon.json` добавлен в список генерируемых файлов.
- Проверка чеклиста на черновике movies (без реализации):
  `Docs/refactor/movies.manifest.draft.json` + `movies.rubric.draft.json`
  (3 оси для самосогласованности `axes.count` — в черновике плана пример был
  12/1). Временный Node-скрипт прогнал `loadManifest` games end-to-end (fetch
  поверх fs, с рубрикой), `validateRubric`/`validateManifest` черновика, 11
  пунктов канона путей/легаси-исключения и 5 негативных проверок валидатора —
  всё зелёное; скрипт удалён.
- Проверки: `imports_check`, `grep_invariant`, `validate_games/lexicon/mechanics`,
  `core_check`, `ui_check`, `card_check`, `golden_check` — зелёные; `build_data`
  без диффа `data/`/`api/`. Ручная проверка сайта — за пользователем (`run.bat`).

### Шаг 10 — финальная приёмка, синхронизация и атомарный мерж (завершён)

- Ручная проверка сайта пользователем после фикса карточки (`c190c0d`):
  карточка игры работает (профиль, механики, кнопки промпта).
- Синхронизация: `origin/main` ушёл вперёд на 1 коммит (`014586f` —
  еженедельная ротация `api/ideas.json`); влит в ветку merge-коммитом,
  конфликтов нет.
- `build_data` после синхронизации: `data/`/`api/` без диффа (кроме
  `api/ideas.json`, восстановленного из main после пересборки — ротация
  сохраняется). Golden перезафиксирован `golden_snapshot.mjs` от текущих
  данных: изменился только `golden/ideas.json` (легитимная ротация),
  остальные эталоны и контрольные соседи прежние — дрейфа алгоритмов нет.
  Повторный `golden_snapshot` идемпотентен.
- Повторный прогон всех проверок: `imports_check`, `grep_invariant`,
  `validate_games/lexicon/mechanics`, `core_check`, `ui_check`, `card_check`,
  `golden_check` — зелёные.
- Подпапка (`/GameAtlas/`): все пути относительные — в `index.html`,
  `core/**`, `domains/**`, `assets/` нет корне-абсолютных `fetch("/…")`,
  `src="/…"`, `href="/…"`; манифест задаёт пути от корня сайта; Worker
  создаётся через `new URL(..., import.meta.url)`; плагины импортируются
  относительно `core/`. Деплой Pages из подпапки не ломается.
- Атомарный мерж `refactor/multidomain` → `main` выполнен одним
  merge-коммитом (`--no-ff`); дерево `main` после мержа идентично дереву
  ветки (проверено `git diff`). Хеш мержа — в `git log main`.

### Дальше по плану

- Фаза 2 завершена. Новые домены добавляются по чеклисту
  `Docs/architecture.md` (контракт — `Docs/refactor/contract.md`).

### Важные договорённости

- CRLF: файлы репозитория с CRLF; при пакетных заменах нормализовать `\r\n` → `\n` при
  чтении и обратно при записи.
- `create_new_file` не перезаписывает существующие файлы — для замены использовать
  временный `*.new` + `Move-Item -Force` или `edit_file`.
- PowerShell плохо экранирует многострочный `node -e` — сложные замены выносить в
  временные `.mjs`-скрипты и удалять их.
- `core/plugins.js` импортирует плагины как `` `../${path}` `` (от каталога `core/`);
  `manifest.plugins` содержит пути от корня сайта (`domains/games/...`).
