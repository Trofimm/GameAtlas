# Контракт мультидоменной архитектуры

Статус: **зафиксирован** по итогам мультидоменного рефакторинга (фаза 2,
2026-12-27, мерж в `main` — `e83ada7`). Отклонения от исходного плана помечены
явно; план и аудит удалены после завершения рефакторинга (история — в git).
Чеклист «как добавить новый домен» — в [`docs/architecture.md`](architecture.md).

## 1. Слои и инварианты

- `core/` — общий движок: математика (`core/math/`), классификация профилей
  по эталонным прототипам (`core/math/prototypes.js`, медиа-агностична),
  слой тегов (`core/tags/`),
  состояние (`core/ui/state.js`), UI-каркас (`core/ui/`), реестр плагинов
  (`core/plugins.js`), манифест/рубрика (`core/manifest.js`), хранилище
  (`core/storage.js`), лексикон-декодер (`core/lexicon.js`), алгоритмы гипотез
  (`core/hypotheses.js`). **Доменных слов нет** — проверяется grep-инвариантом (§11).
- `domains/<id>/` — всё доменное: манифест, рубрика, лексикон, словарь тегов,
  тексты, плагины, адаптеры, инструменты (`tools/`), тесты (`tests/`).
- `build/` — generic-сборка и проверки (`build/build_data.mjs`, `build/checks/`,
  `build/lib.mjs`), без доменных слов.
- Домен не патчит core; core не импортирует домен статически — только динамически
  через манифест (плагины, адаптеры). Отсутствие плагина/секции — валидный случай
  (generic-поведение).
- Публичные URL не меняются: `index.html`, `assets/`, `data/games*`,
  `data/projection.json`, `data/meta.json`, `data/lexicon.json`, `api/*`, `docs/*`.

## 2. Точка входа

`index.html` — **единственный источник правды** для разметки и текстов входа;
из манифеста не генерируется. Домен выбирается атрибутом `data-domain` у `#app`
(сейчас `games`). Загрузка: `core/ui/main.js` → `loadDomain(id)`
(`core/ui/domain.js`) → `domains/<id>/manifest.json` (валидация `core/manifest.js`)
→ `texts` по пути `manifest.texts` → данные по `manifest.data.*`.

## 3. Канон путей

Новые домены (`movies`, `books`, …):

```
data/<domain>/items/<id>.json   # исходники (одна запись = один файл)
data/<domain>/items.json        # агрегат (generated), массив items[]
data/<domain>/projection.json   # зафиксированная проекция
data/<domain>/meta.json         # метаданные/порядок
api/<domain>/                   # сгенерированное API домена
domains/<domain>/               # манифест, рубрика, лексикон, тексты, плагины, tools, tests
```

**`games` — легаси-исключение:** данные остаются на текущих URL
(`data/games/<id>.json`, `data/games.json` с массивом `games[]` через
`data.itemsKey: "games"`, `data/projection.json`, `data/meta.json`, `api/*`);
пути в манифесте заданы явно. Имя массива агрегата core читает из
`data.itemsKey` (по умолчанию `"items"`).

## 4. Манифест (`domains/<id>/manifest.json`)

Валидация — `core/manifest.js` (`validateManifest`):
- обязательные поля: `id`, `axes.file`, `data.items`;
- `id` — slug `^[a-z0-9][a-z0-9-]*$`;
- `data.itemsKey` — по умолчанию `"items"`, непустая строка;
- `axes.count` сверяется с `rubric.axes.length` (при загрузке с рубрикой);
- `sizeBy` — объект или `null`; `plugins` — объект;
- пути относительны корню сайта (работа в подпапке Pages).

Поля (на примере `domains/games/manifest.json`):

| Поле | Назначение |
|---|---|
| `id`, `title`, `subtitle`, `description` | идентификация и бренд домена |
| `verbs` `{done, want}` | действия пользователя (для UI/будущего) |
| `axes` `{file, count}` | рубрика (§5) |
| `data` `{items, itemsKey, itemFile, projection, lexicon, meta, apiDir, order}` | пути данных; `itemFile` — шаблон догрузки деталей (`{id}`) |
| `item` `{id, title, year, by, searchFields, detailFields, tags, facets, idPattern}` | маппинг полей объекта; `idPattern` — regex стабильного id (для movies — QID) |
| `links` `{repo, site, docs}` | ссылки домена |
| `colorBy` `{groups, theme}` | группировка/цвет по полю; **декларативно**: текущая реализация берёт цвета групп из `rubric.groups[].hue`; `theme.json` опционален (для games не создавался) |
| `sizeBy` `{field, scale}` или `null` | метрика размера точки (`state.js` читает `sizeBy.field`; `"activity.hours"`, площадь ∝ значению) |
| `plugins` `{card, promptBridge}` | слоты плагинов (§7) |
| `adapters` | путь к модулю адаптеров домена (§8). **Отклонение:** поле добавлено в шаге 6, в черновике плана его не было |
| `texts` | путь к `texts.json` (подписи, справка, легенда, бренд) |
| `filters` `{year{field, eras}, chips, groups}` | фильтры-чипы (`chips`), диапазоны года, группировка ориентиров: `groups` — имя поля или `{field, top}` (`top: 1` — только первое значение поля у объекта; games: `{field: "autoGenres", top: 1}`) |

**Отклонение:** `sizeBy.emptyColor` из черновика не реализован (не используется).

## 5. Рубрика (`domains/<id>/rubric.json`)

Единый источник правды об осях. Фактический формат games:

```jsonc
{
  "version": "rubric-games-1",
  "modelVersion": "profile-1.1.0",
  "range": [0, 1],
  "groups": [ { "id": "thinking", "name": "Мышление", "hue": "#35e0ff" } /* … */ ],
  "axes": [
    { "id": "tact", "name": "…", "short": "…", "group": "thinking",
      "type": "number", "range": [0, 1], "weight": 1, "description": "…" }
    /* … 22 оси; порядок axes = порядок компонент вектора */
  ]
}
```

- `validateRubric`: непустой `axes`, уникальные `id`, числовой `range`
  (дефолт `[0,1]`), `group` ссылается на существующую группу.
- `toVector(features, rubric)` — `core/state/vector.js`; принимает объект
  `{axisId: value}` и массив чисел в порядке осей.
- **Отклонения от черновика:** калибровочные `anchors` в рубрику не включены
  (остаются в `api/schema.json`); связки `pairs` живут в лексиконе
  (`domains/games/lexicon.json`), не в рубрике.
- Совместимый адаптер `src/core/features.js` сохраняет прежний публичный
  интерфейс (`FEATURES`, `FEATURE_KEYS`, `FEATURE_GROUPS`, `GROUP_HUES`,
  `MODEL_VERSION`, `toVector`) поверх рубрики. Менять порядок осей нельзя без
  bump версии модели.

## 6. Контракт данных

- **Исходник** (`data/games/<id>.json`): `id, title, year, developer, platforms,
  genres, modes?, mode?, parent?, description, features{axisId: number},
  rationale, sources[], confidence, activity?{hours, period, source, coverage},
  mechanics?{version, tags[], unique[], reasons{}, sources[], confidence}`.
  Формат зафиксирован `api/schema.json` (`profileFile`).
- **Агрегат** (`data/games.json`): `{schema, methodology, modelVersion,
  featureOrder, mechanicsVersion, mechanicOrder, note, games[]}`;
  `compactItem`: `id, title, year, developer, platforms, genres, modes?, mode?,
  parent?, confidence, activity?, features: number[], mechanics: number[]|null,
  autoGenres: string[], autoWeights: number[], autoDistance: number`.
  Тяжёлые тексты (`description`, `rationale`, `sources`) в агрегат не входят и
  догружаются карточкой по шаблону `data.itemFile`.
- **Производная классификация (автожанры).** `autoGenres`/`autoWeights`/
  `autoDistance` вычисляются сборкой домена из профиля: чистая функция ядра
  `classifyByPrototypes(vector, prototypes, opts)` (`core/math/prototypes.js`,
  RMS по объявленным осям прототипа, веса `softmax(-d/T)`; параметры T, ratio,
  maxLabels, dMax). Доменная обёртка games — `classifyGenres`
  (`domains/games/genres.js`), прототипы — `domains/games/genres.json`
  (частичные профили, значения на сетке 0.1; служебные теги без прототипов
  объявлены в `_meta.excluded`). Исторические теги `genres` и слой механик
  в классификацию не входят; классификация никогда не опирается на жанры
  соседей. Пусто `autoGenres` при `autoDistance > dMax` — статус
  «вне жанров / новая ниша». Гипотезы лаборатории классифицируются той же
  функцией в рантайме (`hypothesis.classification`, рендер —
  `texts.inspector.classification`). Жанр в промпт не передаётся; в окне
  настройки промпта автожанр только для чтения. Проверки —
  `validate_genres`, `genres_check`; калибровка — `genres_report` →
  `docs/genres-calibration.md`.
- **Проекция** (`data/projection.json`): `{schema, version, modelVersion,
  algorithm{…}, generatedAt, ids[], coords[][], seeds{vectors[][], coords[][]}}`;
  порядок `ids` = порядок агрегата; новые объекты — интерполяция по якорям
  (`placeAmongAnchors`); удаление id → полный пересчёт. Соседи в файле не
  хранятся — считаются на клиенте в исходном N-мерном пространстве.
- **Соседи:** режим осей — kNN (евклидово), режим тегов — взвешенный Жаккар;
  формат результата `{index, item, distance}` (доменно-нейтрально).
- **Лексикон:** источник — `domains/games/lexicon.json`; `data/lexicon.json` —
  **генерируемая копия** (публичный URL сохранён). Формат (`bands`,
  `features{key:{low,high}}`, `pairs`) не менялся.
- **API домена:** `api/<name>.json|txt` — производные от данных; для games имена
  и URL сохраняются (`schema`, `ideas`, `prompt`, `games-index`).

## 7. Плагины (слоты)

Загрузка — `core/plugins.js` (`loadPlugin(manifest, slot)`): динамический
`import("../" + path)` от каталога `core/`; пути в манифесте — от корня сайта.
Ошибка загрузки/отсутствие слота → `null` (generic-поведение).

- **`card`** (`domains/games/card.js`): `renderItemCard(root, state, index,
  onSelect, actions)` — карточка объекта. Core вызывает её из `main.js` при
  `selection.type === "item"`; без плагина — пустая заглушка. Каркас кластера и
  гипотезы (`renderClusterCard`, `renderHypothesisCard`, `renderProfile`) — в
  `core/ui/inspector.js`, тексты — из `texts.inspector`.
- **`promptBridge`** (`domains/games/promptBridge.js`): фабрика
  `createPromptBridge(state, hooks)` → `{promptActions, labController}`;
  оболочка `core/ui/promptBridge.js` (`loadPromptBridge`). Hooks:
  `{renderInspector, requestRender, getSpacePoints}`. Без плагина лаборатория
  и кнопка «Лаборатория гипотез» не показываются, карточки получают пустые actions.
- **actions карточек** (от `promptActions`): `itemActions(index)` /
  `hypothesisActions(hypothesis)` → `{seed?, buildPrompt(), onConfigure()}`.
  Кнопка копирования рендерится только при наличии сборки промпта.

## 8. Адаптеры домена (`manifest.adapters`)

Модуль подгружается динамически (`main.js` → `loadAdaptersFrom`) и кладётся в
`state.domain.adapters`. Контракт games (`domains/games/adapters.js`):
- `resolveTagLayer(texts)` — дескриптор слоя тегов `{field, dictionary,
  labelKey, descKey, title, note, emptyNote, …}` (для games поле `mechanics`);
- `excludedTargetsFor(settings)` — исключённые носители трактовок лексикона;
- `promptSettingsDefaults` — дефолты настроек промпта (core хранит как есть).

## 9. Терминология core и неприкосновенные ключи данных

- Core: `model.items`, `item.tags`, `state.tagFilter`, `mapMode: "rules"|"tags"`,
  `selection.type: "item"|"cluster"|"hypothesis"|"space"`, соседи `{index, item,
  distance}`, `state.domain.tagLayer`.
- **Ключи форматов данных и публичные идентификаторы не переименовываются:**
  `games`, `mechanics`, `genres`, `platforms`, `notPlatforms`, пути `data/**`,
  `api/**`. Доменные плагины читают сырые поля объекта по именам из манифеста.

## 10. localStorage

Namespace `atlas:<domainId>:<key>` (games — `atlas:games:*`). Хелпер
`core/storage.js`: `nsKey`/`read`/`write`, JSON-сериализация, кэш сессии +
localStorage; при недоступном хранилище — тихий fallback в память. Миграция
legacy-ключей не делается (старых ключей в коде нет).

## 11. Grep-инвариант

`build/checks/grep_invariant.mjs` сканирует `core/**` и `build/**` (.js/.mjs).
Словари вне проверки: `build/checks/domain_words.json` и
`domain_words.allow.json`. RU — по основам (подстрока), EN — целым словом после
токенизации camelCase/snake_case/kebab-case. Allow-запись: файл + слово +
причина, без номеров строк. Единственная allow-запись: `core/lexicon.js` /
`platforms` — поле данных чтений `notPlatforms` (публичный формат лексикона).
`data/`, `api/`, `docs/`, `domains/` не сканируются. Запускается в CI
(`validate.yml`, блок Core checks).

## 12. Golden-эталоны

- Эталоны: `domains/games/tests/golden/` (артефакты `data/games.json`,
  `data/projection.json`, `api/{prompt.txt,schema.json,ideas.json}` + контрольные
  соседи kNN). Сверка — `domains/games/tests/golden_check.mjs` (побайтово).
- **Эталоны следуют за легитимными изменениями данных main:** после мержа/
  пересборки перезафиксируются `domains/games/tests/golden_snapshot.mjs`
  (вызывается в automerge `validate.yml`, `rebuild.yml`, `merge-fork-pr.yml`,
  `rotate-ideas.yml`). Game-only PR пропускают golden-сверку в CI.
- **При рефакторинге эталоны не обновляются** — расхождение пересборки с
  эталоном означает непреднамеренный дрейф алгоритмов.

## 13. Совместимые пути и сборка

- `tools/*.mjs` — тонкие обёртки, прежние пути запуска работают:
  `build_data`, `validate_games`, `validate_lexicon`, `validate_mechanics`,
  `validate_genres`, `genres_check`, `genres_report`,
  `make_idea`, `contribute`, `build_projection`, `core_check`, `ui_check`,
  `card_check`, `imports_check`, `lib.mjs`. Реализация — в
  `domains/games/tools/`, `domains/games/tests/`, `build/`.
- `src/core/features.js` — совместимый адаптер к рубрике (§5).
- Сборка: `build/build_data.mjs` — generic-раннер: обходит
  `domains/<id>/manifest.json` и запускает `domains/<id>/tools/build_data.mjs`
  (конвенция пути сборщика домена).
- Проверки: generic — `build/checks/` (`imports_check`, `grep_invariant`);
  доменные — `domains/games/tests/` (`core_check`, `ui_check`, `card_check`,
  `genres_check`, `golden_check`, `golden_snapshot`).
