/**
 * Generic-валидатор профилей: один движок на все медиа.
 *
 * Правила приходят извне и только декларативно: рубрика домена (оси,
 * диапазоны), манифест (idPattern, поле автора), схема домена
 * (domains/<id>/schema.json: поля, закрытые словари, сетка значений).
 * Доменных слов и per-media ветвлений здесь нет.
 *
 * Базовый контракт профиля (одинаков для всех медиа): id, title, year,
 * поле автора (manifest.item.by), features (ровно оси рубрики), confidence,
 * description, rationale, sources. Остальные поля описывает схема домена.
 * Опциональный слой домена подключается хуком ctx.extraValidate(item)
 * (например, слой тегов или проверка whitelist) — движок его не знает.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

const ID_RE_DEFAULT = /^[a-z0-9][a-z0-9-]*$/;

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Проверка одного поля по декларативному правилу схемы. */
function checkField(value, rule, path, schema, ctx, errors) {
  if (value === undefined || value === null) {
    if (value === null && rule.nullable) return;
    if (rule.optional) return;
    errors.push(`${path}: обязательное поле`);
    return;
  }
  const vocabulary = rule.vocabulary ? schema.vocabularies?.[rule.vocabulary] : null;
  if (rule.vocabulary && !Array.isArray(vocabulary)) {
    errors.push(`${path}: неизвестный словарь «${rule.vocabulary}» в схеме`);
    return;
  }

  switch (rule.type) {
    case "string":
      if (typeof value !== "string") errors.push(`${path}: ожидается строка`);
      else if (rule.nonEmpty && !value.trim()) errors.push(`${path}: непустая строка обязательна`);
      else if (vocabulary && !vocabulary.includes(value)) {
        errors.push(`${path}: неизвестное значение «${value}»; допустимы: ${vocabulary.join(", ")}`);
      }
      break;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) errors.push(`${path}: конечное число обязательно`);
      else {
        if (rule.min != null && value < rule.min) errors.push(`${path}: число ≥ ${rule.min}`);
        if (rule.max != null && value > rule.max) errors.push(`${path}: число ≤ ${rule.max}`);
      }
      break;
    case "string[]":
      if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
        errors.push(`${path}: массив строк`);
      } else {
        if (rule.nonEmpty && !value.length) errors.push(`${path}: непустой массив строк`);
        if (vocabulary) {
          for (const v of value) {
            if (!vocabulary.includes(v)) errors.push(`${path}: неизвестное значение «${v}»; допустимы: ${vocabulary.join(", ")}`);
          }
        }
      }
      break;
    case "object":
      if (!isPlainObject(value)) errors.push(`${path}: объект`);
      else {
        if (rule.fields) {
          for (const [key, subRule] of Object.entries(rule.fields)) {
            checkField(value[key], subRule, `${path}.${key}`, schema, ctx, errors);
          }
        }
        if (rule.values === "number") {
          for (const [key, v] of Object.entries(value)) {
            if (typeof v !== "number" || !Number.isFinite(v)) errors.push(`${path}.${key}: конечное число обязательно`);
          }
        }
      }
      break;
    case "id":
      if (typeof value !== "string" || !(ctx.idPattern ?? ID_RE_DEFAULT).test(value)) {
        errors.push(`${path}: стабильный id (slug)`);
      } else {
        if (ctx.itemId && value === ctx.itemId) errors.push(`${path}: не может ссылаться на себя`);
        if (ctx.ids && !ctx.ids.has(value)) errors.push(`${path}: запись "${value}" не найдена`);
      }
      break;
    default:
      errors.push(`${path}: неизвестный тип правила «${rule.type}» в схеме`);
  }
}

/**
 * Проверка одной записи. Возвращает массив строк-ошибок (пустой = OK).
 *
 * @param {object} item запись профиля
 * @param {object} ctx { rubric, manifest, schema, ids?, titles?, idPattern? }
 *   rubric/manifest/schema — конфигурация домена; ids — множество известных
 *   id (для ссылочных полей); titles — Map нормализованных названий (дубли).
 */
export function validateItem(item, ctx) {
  const errors = [];
  const err = (msg) => errors.push(msg);
  const { rubric, manifest, schema } = ctx;
  if (!rubric || !manifest || !schema) return ["валидатор: нужны rubric, manifest и schema домена"];
  if (!isPlainObject(item)) return ["запись не является объектом"];

  const idPattern = manifest.item?.idPattern ? new RegExp(manifest.item.idPattern) : ID_RE_DEFAULT;
  const byField = manifest.item?.by ?? "author";

  if (typeof item.id !== "string" || !idPattern.test(item.id)) err(`id: ожидается стабильный slug (${idPattern}), получено ${JSON.stringify(item.id)}`);
  if (typeof item.title !== "string" || !item.title.trim()) err("title: непустая строка обязательна");
  if (!Number.isFinite(item.year)) err("year: конечное число обязательно");
  if (typeof item[byField] !== "string" || !item[byField].trim()) err(`${byField}: непустая строка обязательна`);
  if (typeof item.description !== "string" || !item.description.trim()) err("description: непустая строка обязательна");
  if (typeof item.rationale !== "string" || !item.rationale.trim()) err("rationale: обоснование профиля обязательно");
  if (!Array.isArray(item.sources) || !item.sources.length || item.sources.some((s) => typeof s !== "string" || !/^https?:\/\//.test(s))) err("sources: непустой массив http(s)-ссылок");
  if (typeof item.confidence !== "number" || item.confidence < 0 || item.confidence > 1) err("confidence: число в [0, 1]");

  const axes = rubric.axes;
  const step = schema.features?.step ?? null;
  const f = item.features;
  if (!isPlainObject(f)) {
    err(`features: объект с ${axes.length} характеристиками обязателен`);
  } else {
    const keys = Object.keys(f);
    const axisIds = axes.map((a) => a.id);
    const missing = axisIds.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !axisIds.includes(k));
    if (missing.length) err(`features: отсутствуют ключи ${missing.join(", ")}`);
    if (extra.length) err(`features: лишние ключи ${extra.join(", ")}`);
    for (const axis of axes) {
      const value = f[axis.id];
      const [lo, hi] = axis.range ?? rubric.range ?? [0, 1];
      if (typeof value !== "number" || Number.isNaN(value) || value < lo || value > hi) {
        err(`features.${axis.id}: число в [${lo}, ${hi}], получено ${JSON.stringify(value)}`);
      } else if (step != null && Math.abs(value / step - Math.round(value / step)) > 1e-9) {
        err(`features.${axis.id}: значение ${value} не на сетке шага ${step}`);
      }
    }
  }

  const fieldCtx = { idPattern, itemId: item.id, ids: ctx.ids };
  for (const [name, rule] of Object.entries(schema.fields ?? {})) {
    checkField(item[name], rule, name, schema, fieldCtx, errors);
  }

  if (ctx.titles && typeof item.title === "string") {
    const key = item.title.trim().toLowerCase();
    if (ctx.titles.has(key) && ctx.titles.get(key) !== item.id) err(`title: дубликат названия у "${ctx.titles.get(key)}"`);
  }

  return errors;
}

/**
 * Загрузка и проверка всех файлов каталога (одна запись = один файл).
 * Возвращает { items, problems, warnings }. Хук ctx.extraValidate(item)
 * подключает опциональный слой домена: { errors, warnings }.
 */
export function loadAndValidateItems(dir, ctx) {
  const problems = [];
  const warnings = [];
  const items = [];
  if (!existsSync(dir)) return { items, problems: [`каталог не найден: ${dir}`], warnings };

  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const ids = new Map();
  const titles = new Map();

  for (const file of files) {
    let item;
    try {
      item = JSON.parse(readFileSync(join(dir, file), "utf8"));
    } catch (e) {
      problems.push(`${file}: невалидный JSON — ${e.message}`);
      continue;
    }
    if (item.id && ids.has(item.id)) problems.push(`${file}: id "${item.id}" уже встречен в ${ids.get(item.id)}`);
    if (item.id) ids.set(item.id, file);
    if (typeof item.id === "string" && file !== `${item.id}.json`) problems.push(`${file}: имя файла не совпадает с id "${item.id}"`);
    if (item.title) {
      const key = String(item.title).trim().toLowerCase();
      if (titles.has(key)) problems.push(`${file}: название дублирует ${titles.get(key)}`);
      else titles.set(key, file);
    }
    items.push(item);
  }

  const idSet = new Set(ids.keys());
  for (const [i, item] of items.entries()) {
    const file = files[i] ?? item.id;
    const errs = validateItem(item, { ...ctx, ids: idSet });
    for (const e of errs) problems.push(`${file}: ${e}`);
    if (typeof ctx.extraValidate === "function") {
      const extra = ctx.extraValidate(item) ?? {};
      for (const e of extra.errors ?? []) problems.push(`${file}: ${e}`);
      for (const w of extra.warnings ?? []) warnings.push(`${file}: ${w}`);
    }
  }

  return { items, problems, warnings };
}
