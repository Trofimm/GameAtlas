/**
 * Смоук-тест домена films: манифест + рубрика + тексты + пустой датасет.
 * Имитирует то, что делает браузер при загрузке, но без DOM и canvas.
 * Сборщик (domains/films/tools/build_data.mjs) должен быть запущен заранее.
 */
import { readFileSync } from "node:fs";
import { validateRubric, validateManifest } from "../../../core/manifest.js";
import { buildModel, createState, visibleIndices } from "../../../core/ui/state.js";
import { computeMarkers } from "../../../core/ui/map.js";

const rubricRaw = JSON.parse(readFileSync(new URL("../rubric.json", import.meta.url), "utf8"));
const manifestRaw = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
const texts = JSON.parse(readFileSync(new URL("../texts.json", import.meta.url), "utf8"));

console.log("Рубрика и манифест:");
const rubric = validateRubric(rubricRaw);
if (rubric.axes.length !== 25) throw new Error(`Осей ${rubric.axes.length}, ожидалось 25`);
const manifest = validateManifest(manifestRaw, { axisCount: rubric.axes.length });
if (manifest.axes.count !== rubric.axes.length) {
  throw new Error(`manifest.axes.count ${manifest.axes.count} ≠ ${rubric.axes.length}`);
}
console.log(`  осей: ${rubric.axes.length}, групп: ${rubric.groups.length}, манифест валиден: OK`);
if (!texts.brand?.title || !texts.help?.contentHtml) throw new Error("Тексты: нет brand.title или help.contentHtml");
console.log("  тексты домена читаемы: OK");

console.log("\nПустой датасет:");
const itemsDoc = JSON.parse(readFileSync(new URL("../../../data/films/items.json", import.meta.url), "utf8"));
const projection = JSON.parse(readFileSync(new URL("../../../data/films/projection.json", import.meta.url), "utf8"));
const model = buildModel(itemsDoc[manifest.data.itemsKey] ?? [], projection, manifest, null, rubric);
if (model.items.length !== 0) throw new Error(`Фильмов ${model.items.length}, ожидалось 0`);
if (model.tree.root !== -1) throw new Error(`tree.root ${model.tree.root}, ожидалось -1`);
console.log("  фильмов: 0, дерево Уорда пустое: OK");

const state = createState(model, { manifest, texts, rubric });
if (visibleIndices(state).length !== 0) throw new Error("visibleIndices: ожидался пустой список");
console.log("  видимых фильмов: 0: OK");

const { markers, points } = computeMarkers(state, 800, 600);
if (markers.length !== 0 || points.length !== 0) {
  throw new Error(`computeMarkers: маркеров ${markers.length}, точек ${points.length}, ожидалось 0/0`);
}
console.log("  computeMarkers(800×600): маркеров 0, точек 0, без падений: OK");

if (!model.projection.frozen) throw new Error("Пустая заглушка проекции должна использоваться как зафиксированная");
console.log("  зафиксированная проекция (пустая заглушка): OK");

console.log("\nfilms ui_check: OK");
