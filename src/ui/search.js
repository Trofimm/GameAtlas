/**
 * Поиск игр по названию, разработчику и жанрам.
 *
 * Название ищется подстрокой (как привычно в поиске), разработчик и жанры —
 * только по началу слов: иначе «war» находил бы все игры студий
 * «... Software» и «BioWare». Запрос из нескольких слов требует, чтобы
 * каждое слово нашлось в игре.
 */

/** Слова строки в нижнем регистре (буквы и цифры). */
function words(text) {
  return String(text)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Каждое слово запроса встречается в строке подстрокой. */
function matchesSubstring(text, tokens) {
  const lower = String(text).toLowerCase();
  return tokens.every((token) => lower.includes(token));
}

/** Каждое слово запроса — начало какого-то слова строки. */
function matchesWordStart(text, tokens) {
  const list = words(text);
  return tokens.every((token) => list.some((word) => word.startsWith(token)));
}

/** Проходит ли игра поисковый запрос (по названию, разработчику, жанрам). */
export function matchesSearch(game, query) {
  const tokens = words(query);
  if (!tokens.length) return true;
  if (matchesSubstring(game.title, tokens)) return true;
  if (game.developer && matchesWordStart(game.developer, tokens)) return true;
  return game.genres.some((genre) => matchesWordStart(genre, tokens));
}

/**
 * Поиск с ранжированием: сначала игры, чьё название начинается с запроса,
 * затем название содержит запрос, затем совпадения по разработчику/жанрам.
 * Внутри группы сохраняется порядок датасета.
 */
export function searchGames(games, query, limit = 12) {
  const tokens = words(query);
  if (!tokens.length) return [];
  const lower = query.trim().toLowerCase();

  const scored = [];
  for (const game of games) {
    if (!matchesSearch(game, query)) continue;
    let rank = 2;
    if (game.title.toLowerCase().startsWith(lower)) rank = 0;
    else if (matchesSubstring(game.title, tokens)) rank = 1;
    scored.push({ game, rank });
  }
  scored.sort((a, b) => a.rank - b.rank);
  return scored.slice(0, limit).map((entry) => entry.game);
}
