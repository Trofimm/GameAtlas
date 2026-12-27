/**
 * Регрессионная проверка карточки игры (плагин слота card) на агрегате.
 *
 * Карточка рендерится минимальным DOM-стабом: проверяется, что рендер не
 * падает на данных агрегата (текстовые поля sources/description/rationale
 * догружаются отдельно), что секции профиля, механик и кнопок промпта
 * присутствуют, и что после догрузки деталей карточка перерисовывается.
 */
import { readFileSync } from "node:fs";
import { buildModel, createState } from "../../../core/ui/state.js";
import { renderItemCard } from "../card.js";
import { MECHANICS } from "../mechanics.js";
import * as adapters from "../adapters.js";
import RUBRIC from "../rubric.json" with { type: "json" };

/* ---------- минимальный DOM-стаб ---------- */

class El {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this._html = "";
    this._listeners = {};
    this._found = {};
    this.style = { setProperty() {} };
    this.className = "";
    this.textContent = "";
  }
  set innerHTML(value) {
    this._html = String(value);
    this.children = [];
  }
  get innerHTML() {
    return this._html;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  addEventListener(type, fn) {
    (this._listeners[type] ??= []).push(fn);
  }
  /** Поддержаны только селекторы [data-*] — их использует карточка. */
  querySelector(selector) {
    const m = /^\[data-([\w-]+)\]$/.exec(selector);
    if (!m || !this._html.includes(`data-${m[1]}`)) return null;
    return (this._found[m[1]] ??= new El("stub"));
  }
  remove() {}
}

globalThis.document = {
  createElement: (tag) => new El(tag),
  body: new El("body"),
  execCommand: () => false,
};

/** Все элементы дерева (стаб не парсит innerHTML — только appendChild). */
function all(root) {
  const out = [];
  const walk = (el) => {
    out.push(el);
    el.children.forEach(walk);
  };
  walk(root);
  return out;
}

// Заголовки секций живут в innerHTML-строках (стаб их не парсит в детей).
const sectionTitles = (root) =>
  all(root).flatMap((el) =>
    [...el._html.matchAll(/class="section-title">([^<]*)</g)].map((m) => m[1]),
  );

/* ---------- модель на реальных данных ---------- */

const raw = JSON.parse(readFileSync(new URL("../../../data/games.json", import.meta.url), "utf8"));
const saved = JSON.parse(readFileSync(new URL("../../../data/projection.json", import.meta.url), "utf8"));
const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const texts = JSON.parse(readFileSync(new URL("../texts.json", import.meta.url), "utf8"));
const tagLayer = adapters.resolveTagLayer(texts);

console.log("Построение модели (зафиксированная проекция)...");
const model = buildModel(raw.games, saved, manifest, tagLayer, RUBRIC);
const state = createState(model, { manifest, texts, tagLayer, adapters, rubric: RUBRIC });
state.lexicon = JSON.parse(readFileSync(new URL("../../../data/lexicon.json", import.meta.url), "utf8"));

// Догрузка деталей: стаб fetch отдаёт исходный профиль шахмат.
const detail = JSON.parse(readFileSync(new URL("../../../data/games/chess.json", import.meta.url), "utf8"));
globalThis.fetch = async (url) =>
  String(url).endsWith("/chess.json") ? { ok: true, json: async () => detail } : { ok: false };

const chessIndex = model.items.findIndex((g) => g.id === "chess");
if (chessIndex < 0) throw new Error("В датасете нет chess");

/* ---------- 1. Рендер всех карточек без падений ---------- */

console.log("\nРендер карточек всех игр агрегата:");
for (const item of model.items) {
  const root = new El("div");
  renderItemCard(root, state, item.index, () => {}, {});
  const titles = sectionTitles(root);
  if (!titles.some((t) => t.includes("Профиль характеристик"))) {
    throw new Error(`Карточка ${item.id}: нет секции профиля`);
  }
  if (!all(root).some((el) => el.className === "prompt-actions")) {
    throw new Error(`Карточка ${item.id}: нет блока кнопок промпта`);
  }
}
console.log(`  ${model.items.length} карточек: профиль и блок промпта на месте`);

/* ---------- 2. Карточка шахмат: секции и кнопки ---------- */

console.log("\nКарточка chess (с actions промпта):");
state.selection = { type: "item", index: chessIndex };
const actions = { seed: 42, onConfigure: () => {}, buildPrompt: () => "промпт" };
const root = new El("div");
renderItemCard(root, state, chessIndex, () => {}, actions);

const elements = all(root);
const barRows = elements.filter((el) => el.className === "bar-row").length;
if (barRows !== 22) throw new Error(`Профиль: ожидалось 22 оси, получено ${barRows}`);
const mechChips = elements.filter((el) => el.className === "tag mech").length;
if (!mechChips) throw new Error("Механики: нет чипов тегов");
const promptBlock = elements.find((el) => el.className === "prompt-actions");
const buttons = promptBlock.children.filter((el) => el.tagName === "button");
if (buttons.length !== 2) throw new Error(`Кнопки промпта: ожидалось 2, получено ${buttons.length}`);
console.log(`  профиль 22 оси, механик ${mechChips}, кнопок промпта ${buttons.length}: OK`);

/* ---------- 2b. Жанровые поля: исторические теги и автожанр ---------- */

console.log("\nЖанровые поля карточки:");
const kvHtml = elements.filter((el) => el.className === "kv").map((el) => el._html).join("\n");
if (!kvHtml.includes("Жанр") || !kvHtml.includes("Автожанр")) {
  throw new Error("Карточка: нет полей «Жанр» и «Автожанр»");
}
if (!kvHtml.includes("Как игру называют источники")) {
  throw new Error("Карточка: нет подсказки к историческим тегам");
}
const chessAuto = model.items[chessIndex].autoGenres;
if (!Array.isArray(chessAuto) || !chessAuto.length) throw new Error("Агрегат: у chess нет autoGenres");
for (const g of chessAuto) {
  if (!kvHtml.includes(`${g} `)) throw new Error(`Карточка: автожанр ${g} не показан`);
}
if (!kvHtml.includes("%")) throw new Error("Карточка: автожанры без весов");
// Вне жанров: бейдж вместо ярлыков.
const chessItem = model.items[chessIndex];
const savedAuto = chessItem.autoGenres;
chessItem.autoGenres = [];
const outRoot = new El("div");
renderItemCard(outRoot, state, chessIndex, () => {}, actions);
const outHtml = all(outRoot).filter((el) => el.className === "kv").map((el) => el._html).join("\n");
if (!outHtml.includes("вне жанров / новая ниша")) throw new Error("Карточка: нет бейджа «вне жанров / новая ниша»");
chessItem.autoGenres = savedAuto;
console.log("  «Жанр» (теги) и «Автожанр» (ярлыки с весами), бейдж вне жанров: OK");

/* ---------- 3. Догрузка деталей перерисовывает карточку ---------- */

console.log("\nДогрузка деталей (description/rationale/sources):");
await new Promise((resolve) => setTimeout(resolve, 20));
const game = model.items[chessIndex];
if (!game.detailsLoaded) throw new Error("Детали не догрузились");
const after = all(root);
if (!after.some((el) => el.className === "desc" && el.textContent === detail.description)) {
  throw new Error("После догрузки деталей нет описания (перерисовка не сработала)");
}
const titlesAfter = sectionTitles(root);
if (!titlesAfter.some((t) => t.includes("Обоснование профиля"))) throw new Error("Нет обоснования профиля");
if (!titlesAfter.some((t) => t.includes("Источники"))) throw new Error("Нет источников");
console.log("  описание, обоснование, источники после догрузки: OK");

/* ---------- 4. Защита от отсутствующих полей и режим тегов ---------- */

console.log("\nГраничные случаи:");
const savedModes = game.modes;
delete game.modes;
renderItemCard(new El("div"), state, chessIndex, () => {}, actions);
game.modes = savedModes;
console.log("  игра без modes: рендер не падает");

state.mapMode = "tags";
const tagsRoot = new El("div");
renderItemCard(tagsRoot, state, chessIndex, () => {}, actions);
if (!sectionTitles(tagsRoot).some((t) => t.includes("по механикам"))) {
  throw new Error("В режиме тегов заголовок соседей должен быть «по механикам»");
}
state.mapMode = "rules";
console.log("  режим тегов: заголовок соседей «по механикам»");

console.log("\nВсе проверки карточки пройдены.");
