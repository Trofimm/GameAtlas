# Калибровка автожанров (games)

Сгенерировано: node tools/genres_report.mjs. Прототипы: domains/games/genres.json
(черновик автора; значения не подгонялись под исторические теги).
Метрика: RMS по объявленным осям прототипа; веса — softmax(-d/T), T=0.1;
ярлыки пока w_i >= 0.7·w1, максимум 3; d1 > 0.35 → «вне жанров / новая ниша».

Профилей: 400. d1: медиана 0.137, p90 0.196, max 0.285.

## Гистограмма d1 (шаг 0.05)

| d1 | игр | |
|---|---|---|
| 0.00–0.05 | 3 | █ |
| 0.05–0.10 | 72 | ██████████████████ |
| 0.10–0.15 | 161 | ████████████████████████████████████████ |
| 0.15–0.20 | 129 | ████████████████████████████████ |
| 0.20–0.25 | 31 | ████████ |
| 0.25–0.30 | 4 | █ |

## Число ярлыков

| ярлыков | игр |
|---|---|
| 1 | 217 |
| 2 | 94 |
| 3 | 89 |
| вне жанров | 0 |

## Пустые жанры

Прототипы, не встречающиеся ни в одном автожанре: нет.

Использование прототипов (любой ярлык / top-1):

| жанр | любой | top-1 |
|---|---|---|
| action | 130 | 105 |
| shooter | 38 | 20 |
| adventure | 55 | 25 |
| puzzle | 16 | 8 |
| strategy | 52 | 30 |
| rts | 28 | 19 |
| roguelike | 55 | 18 |
| rpg | 76 | 49 |
| sandbox | 18 | 11 |
| management | 23 | 15 |
| simulation | 43 | 24 |
| board | 44 | 29 |
| card | 11 | 5 |
| deckbuilder | 23 | 14 |
| social | 6 | 6 |
| sports | 30 | 8 |
| narrative | 19 | 11 |
| life | 5 | 3 |

## Топ-30 расхождений с историческими тегами

Автожанр не пересекается с тегами источников; сортировка по d1 (уверенные
расхождения первыми). Расхождения — ожидаемый контент, не ошибки.
Всего расхождений: 44.

| игра | жанры источников | автожанр | d1 |
|---|---|---|---|
| Dota 2 | strategy, action | rts 33% | 0.061 |
| Arkham Horror: The Card Game | card, board, rpg | roguelike 29% | 0.065 |
| League of Legends | strategy, action | rts 26% | 0.071 |
| Gwent: The Witcher Card Game | card, strategy | deckbuilder 29% | 0.085 |
| Football Manager | simulation, sports, management | strategy 30% | 0.100 |
| Pikmin 3 | strategy, puzzle | adventure 34% | 0.113 |
| Celeste | other | action 34% | 0.115 |
| Little Nightmares | adventure, puzzle, action | simulation 37% | 0.117 |
| Yu-Gi-Oh! Trading Card Game | card, strategy | deckbuilder 27% | 0.120 |
| Everdell | board, strategy | deckbuilder 26% | 0.120 |
| Destiny 2 | shooter, rpg | action 22% | 0.120 |
| Coup | card, social | narrative 44% | 0.122 |
| Ratchet & Clank | action, adventure | simulation 33% | 0.122 |
| Dead by Daylight | action, other | shooter 29%, sports 25% | 0.122 |
| RimWorld | simulation, management | strategy 19%, roguelike 18%, rpg 13% | 0.125 |
| Heroes of the Storm | strategy, action | shooter 27% | 0.126 |
| Overcooked! 2 | action | simulation 32% | 0.127 |
| Inside | puzzle, adventure | simulation 29% | 0.132 |
| Limbo | puzzle, adventure | simulation 32% | 0.132 |
| Rust | sandbox, action | rts 22% | 0.132 |
| Return of the Obra Dinn | puzzle, narrative | adventure 28% | 0.136 |
| XCOM: Enemy Unknown | strategy | card 20%, roguelike 15% | 0.138 |
| Path of Exile | rpg, action | roguelike 18%, rts 14% | 0.151 |
| The Legend of Zelda: Breath of the Wild | action, adventure, sandbox | strategy 17%, roguelike 14% | 0.151 |
| DayZ | sandbox, action, shooter | rts 17%, roguelike 15%, adventure 12% | 0.154 |
| Don't Starve | sandbox, simulation, adventure | strategy 17%, roguelike 16% | 0.156 |
| Into the Breach | strategy, puzzle | board 29% | 0.158 |
| Hanabi | card, board | narrative 36% | 0.163 |
| Slime Rancher | simulation, sandbox | adventure 22% | 0.169 |
| 7 Days to Die | sandbox, action, simulation | management 14%, adventure 11%, rpg 11% | 0.169 |

## Дымовые тесты консенсуса

| игра | ожидалось | автожанр | d1 | итог |
|---|---|---|---|---|
| DOOM | shooter | shooter | 0.122 | OK |
| Шахматы | board | board | 0.207 | OK |
| Civilization VI | strategy | strategy, deckbuilder | 0.131 | OK |
| Counter-Strike 2 | shooter | shooter | 0.089 | OK |
| Мафия | social | social | 0.093 | OK |
| EA Sports FC (FIFA 23) | sports | sports | 0.094 | OK |
| The Walking Dead: The Game | narrative | narrative | 0.108 | OK |
| Slay the Spire | deckbuilder / roguelike | deckbuilder, roguelike | 0.093 | OK |
| Hades | roguelike | roguelike | 0.093 | OK |

Итог: все пройдены.

## Словарь исторических тегов

| тег | игр | статус |
|---|---|---|
| action | 193 | прототип есть |
| adventure | 107 | прототип есть |
| strategy | 93 | прототип есть |
| rpg | 76 | прототип есть |
| shooter | 52 | прототип есть |
| board | 49 | прототип есть |
| simulation | 44 | прототип есть |
| sandbox | 41 | прототип есть |
| puzzle | 23 | прототип есть |
| management | 21 | прототип есть |
| card | 19 | прототип есть |
| rts | 19 | прототип есть |
| roguelike | 13 | прототип есть |
| sports | 11 | прототип есть |
| social | 10 | прототип есть |
| narrative | 10 | прототип есть |
| deckbuilder | 7 | прототип есть |
| other | 7 | без прототипа (служебный тег) |
| life | 3 | прототип есть |
| mmo | 2 | без прототипа (масштаб, не правила) |

Объявлены служебными, но отсутствуют в данных: action-rpg.
