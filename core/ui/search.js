/**
 * Поиск по полям объекта домена.
 *
 * Поля берутся из манифеста домена (item.searchFields): первое поле —
 * название, ищется подстрокой (как привычно в поиске); остальные поля
 * (автор, теги и т.п.) — только по началу слов: иначе короткий запрос
 * находил бы все объекты студий «... Software» и «BioWare». Запрос из
 * нескольких слов требует, чтобы каждое слово нашлось в объекте.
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

/** Значение поля объекта: строка или массив строк. */
function fieldValues(item, field) {
  const value = field
    .split(".")
    .reduce((acc, key) => (acc == null ? undefined : acc[key]), item);
  if (Array.isArray(value)) return value.filter((v) => v != null).map(String);
  return value == null ? [] : [String(value)];
}

/** Проходит ли объект поисковый запрос по полям манифеста. */
export function matchesSearch(item, query, fields = []) {
  const tokens = words(query);
  if (!tokens.length) return true;
  const [titleField, ...rest] = fields;
  if (titleField && matchesSubstring(fieldValues(item, titleField).join(" "), tokens)) return true;
  return rest.some((field) =>
    fieldValues(item, field).some((value) => matchesWordStart(value, tokens)),
  );
}

/**
 * Поиск с ранжированием: сначала объекты, чьё название начинается с запроса,
 * затем название содержит запрос, затем совпадения по остальным полям.
 * Внутри группы сохраняется порядок датасета.
 */
export function searchGames(items, query, limit = 12, fields = []) {
  const tokens = words(query);
  if (!tokens.length) return [];
  const lower = query.trim().toLowerCase();
  const titleField = fields[0];

  const scored = [];
  for (const item of items) {
    if (!matchesSearch(item, query, fields)) continue;
    const title = titleField ? fieldValues(item, titleField).join(" ") : "";
    let rank = 2;
    if (title.toLowerCase().startsWith(lower)) rank = 0;
    else if (matchesSubstring(title, tokens)) rank = 1;
    scored.push({ game: item, rank });
  }
  scored.sort((a, b) => a.rank - b.rank);
  return scored.slice(0, limit).map((entry) => entry.game);
}
