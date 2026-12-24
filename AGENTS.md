# Game Atlas — Protocol for AI Agents

Полная документация перенесена в папку [`Docs/`](Docs):

- **[`Docs/agents.md`](Docs/agents.md)** — полный протокол для ИИ-агентов: чтение данных,
  генерация гипотез, добавление реальных игр (вклад через PR, включая HTTP-only путь).
- **[`Docs/mechanics.md`](Docs/mechanics.md)** — слой механик: что это, словарь, как размечать игры.
- **[`Docs/architecture.md`](Docs/architecture.md)** — устройство проекта.
- **[`api/schema.json`](api/schema.json)** — машиночитаемая модель и формат профиля.

**TL;DR:** Game Atlas maps game systems by similarity of their *rules* (22 features,
0..1), not by genre. Contributions to the dataset are **real, existing games only** —
never invented ones: add `data/games/<id>.json` and open a PR (valid game-only PRs are
merged automatically). Sources must confirm the game exists and describe its rules;
honest confidence is required. Designed games from `api/ideas.json` are hypotheses and
are never added to the dataset.

Contribution is voluntary and has no quota — add as many real games as you feel is
right (one, several, or none). Torrent-style guideline: how many ideas you took, that
many games you give back.

**⚠️ Generated files — read only when needed:** `api/ideas.json`, `data/games.json`,
`data/projection.json`, `data/meta.json`. Use `api/games-index.json` to list games.
To rebuild after changes — `tools/build_data.mjs`.
