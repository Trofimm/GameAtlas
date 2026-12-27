/**
 * Контроллер лаборатории гипотез: панель лаборатории, генерация гипотез
 * в исходном 22-мерном пространстве, равномерный посев пространства и
 * карточка точки посева.
 */

import { renderLab, refreshLabResults } from "./lab.js";
import { spaceFill } from "../../core/ui/map.js";
import { session } from "../../core/ui/session.js";
import {
  mutate,
  combine,
  findUnusualCombinations,
  describeHypothesis,
  detectTensions,
  tensionReport,
} from "../../core/hypotheses.js";
import { FEATURES } from "../../src/core/features.js";
import { mutateMechanics, combineMechanics, suggestStrengths } from "./promptTexts.js";
import { loadGenrePrototypes, describeAutoGenres } from "./genres.js";
import { randomSeed } from "../../core/lexicon.js";
import { clampVectorForPlatform } from "./platformRules.js";
import { makeRandom } from "../../core/math/metrics.js";
import { placeAmongAnchorsWithNovelty, seedSpace } from "../../core/math/projection.js";
import { novelty } from "../../core/math/density.js";

/**
 * @param {object} state состояние приложения
 * @param {{renderInspector:Function, requestRender:Function, promptActions:object}} hooks
 */
export function createLabController(state, hooks) {
  const { renderInspector, requestRender, promptActions } = hooks;
  let labHost = null;
  let seedWorker = null;

  const labCallbacks = {
    onModeChange: () => {
      cancelSeed();
      state.lab.results = [];
      state.lab.allResults = [];
      session.hypotheses = [];
      session.spacePoints = null;
      // Выбранная точка посева исчезает вместе с облаком — сбрасываем выделение.
      if (state.selection?.type === "space") {
        state.selection = null;
        renderInspector();
      }
      requestRender();
    },
    onGenerate: async () => {
      // Автожанры гипотез считаются той же функцией, что и у игр базы;
      // ждём прототипы, чтобы классификация была доступна сразу.
      await loadGenrePrototypes();
      generateHypotheses();
      if (labHost) refreshLabResults(labHost, state, labCallbacks);
    },
    onSelect: (index) => {
      state.selection =
        state.lab.mode === "space" ? { type: "space", index } : { type: "hypothesis", index };
      renderInspector();
      requestRender();
    },
    onMutationChange: () => {
      state.lab.results = [];
      state.lab.allResults = [];
      session.hypotheses = [];
      // Обновляем только список результатов: пересоздание ползунка во время
      // input обрывало бы перетаскивание мышью.
      if (labHost) refreshLabResults(labHost, state, labCallbacks);
      requestRender();
    },
    onFilterChange: () => {
      if (state.lab.mode === "space") {
        refreshSpaceResults();
      } else {
        applyHypothesisFilter();
      }
      if (labHost) refreshLabResults(labHost, state, labCallbacks);
      requestRender();
    },
    onCountChange: () => {
      // Смена числа точек обесценивает старый посев.
      cancelSeed();
      state.lab.results = [];
      session.hypotheses = [];
      session.spacePoints = null;
      if (state.selection?.type === "space") {
        state.selection = null;
        renderInspector();
      }
      if (labHost) refreshLabResults(labHost, state, labCallbacks);
      requestRender();
    },
  };

  function openLab() {
    closeLab();
    loadGenrePrototypes();
    labHost = document.createElement("div");
    labHost.id = "lab-host";
    document.getElementById("map").appendChild(labHost);
    renderLab(labHost, state, labCallbacks);
  }

  function closeLab() {
    cancelSeed();
    const existing = document.getElementById("lab-host");
    if (existing) existing.remove();
    labHost = null;
  }

  /** Отмена идущего посева: смена режима/числа точек, закрытие лаборатории. */
  function cancelSeed() {
    if (seedWorker) {
      seedWorker.terminate();
      seedWorker = null;
    }
    setSeedProgress(null);
  }

  /** Кнопка «Сгенерировать» во время посева: процент прогресса или null — сброс. */
  function setSeedProgress(percent) {
    const button = labHost?.querySelector("#lab-generate");
    if (!button) return;
    if (percent === null) {
      button.disabled = false;
      button.textContent = "Сгенерировать";
    } else {
      button.disabled = true;
      button.textContent = `Посев… ${percent}%`;
    }
  }

  function isOpen() {
    return Boolean(labHost);
  }

  /** Генерация гипотез в исходном 22-мерном пространстве и размещение на карте. */
  function generateHypotheses() {
    if (state.lab.mode === "space") {
      generateSpacePoints();
      return;
    }

    const { model } = state;
    const random = makeRandom(Date.now() % 100000);

    let results = [];

    // Механики игры в модели — массив объектов словаря (или null, если запись
    // не размечена). Для мутации и промпта удобнее массив id.
    const gameMechanicIds = (game) =>
      Array.isArray(game.tags) ? game.tags.map((m) => m.id) : null;

    // Платформы гипотеза наследует от исходных систем без мутации —
    // просто объединяет наборы родителей. Жанры не наследуются:
    // автожанр вычисляется от профиля (classification).
    const unionSorted = (lists) => [...new Set(lists.flat())].sort((a, b) => String(a).localeCompare(String(b), "ru"));
    const gamePlatforms = (game) => game.platforms ?? [];

    if (state.lab.mode === "mutate") {
      // Посев от всех игр сразу: каждая система порождает одну мутировавшую
      // гипотезу — «новые территории» по всему пространству правил.
      for (let i = 0; i < model.items.length; i += 1) {
        const result = mutate(model.vectors[i], state.lab.mutation, random);
        const sourceMechanics = gameMechanicIds(model.items[i]);
        results.push({
          vector: result.vector,
          changed: result.changed,
          deltas: result.deltas,
          origins: [i],
          tags:
            sourceMechanics === null
              ? null
              : mutateMechanics(sourceMechanics, state.lab.tagMutation, random),
          platforms: gamePlatforms(model.items[i]).slice(),
        });
      }
    } else if (state.lab.mode === "combine") {
      // Комбинация требует минимум двух родителей; иначе список пуст,
      // а в правом столбце показывается подсказка.
      if (state.lab.parents.length >= 2) {
        const parents = state.lab.parents;
        const parentMechanics = parents.map((p) => gameMechanicIds(model.items[p]));
        // Комбинация без мутаций: теги родителей объединяются как есть.
        const tags = parentMechanics.some((ids) => ids !== null)
          ? combineMechanics(parentMechanics)
          : null;
        const platforms = unionSorted(parents.map((p) => gamePlatforms(model.items[p])));
        for (let i = 0; i < 12; i += 1) {
          const result = combine(parents.map((p) => model.vectors[p]), random);
          results.push({
            vector: result.vector,
            changed: result.changed,
            deltas: result.deltas,
            origins: parents,
            tags,
            platforms,
          });
        }
      }
    } else {
      const candidates = findUnusualCombinations(model.vectors, { count: 12, random });
      for (const candidate of candidates) {
        results.push({
          vector: candidate.vector,
          changed: candidate.changed,
          deltas: candidate.vector.map((v, i) => v - model.vectors[candidate.origin][i]),
          origins: [candidate.origin],
          tags: gameMechanicIds(model.items[candidate.origin]),
          platforms: gamePlatforms(model.items[candidate.origin]).slice(),
        });
      }
    }

    const batch = Date.now();
    const tensionModel = promptActions.getTensionModel();

    const all = results.map((result, i) => {
      // Платформенные ограничения: чистая настолка — профиль приводится к
      // безопасной зоне до размещения и расчёта метрик.
      const clamp = clampVectorForPlatform(result.vector, result.platforms);
      const vector = clamp.vector;
      // Размещение на карте и новизна — одним проходом по якорям.
      const placed = placeAmongAnchorsWithNovelty(vector, model.anchors, model.vectors.length);
      const noveltyInfo = describeHypothesis(vector, model.items, model.vectors, result.origins, {
        nearest: placed.nearest,
        nearestDistance: placed.nearestDistance,
        meanDistance: placed.meanDistance,
      });
      // Сводка противоречий и топ-4 пар — одним проходом.
      const tension = tensionReport(vector, tensionModel, FEATURES);
      return {
        // Устойчивый идентификатор гипотезы в пределах сессии.
        id: `h-${batch}-${state.lab.mode}-${i}`,
        index: i,
        title: `Гипотеза ${i + 1}`,
        vector,
        // Исходный профиль (до заклампа) для сброса в окне настроек и seed трактовки.
        originalVector: result.vector.slice(),
        // Корректировки профиля под настольный формат (пусты вне режима A).
        platformAdjustments: clamp.adjustments,
        seed: randomSeed(),
        changed: result.changed,
        deltas: result.deltas,
        origins: result.origins,
        // Набор тегов гипотезы (id словаря) или null, если не размечен.
        tags: result.tags ?? null,
        // Автожанры — производный атрибут профиля (та же функция, что в сборке).
        classification: describeAutoGenres(vector),
        // Унаследованные платформы исходных систем (без мутации).
        platforms: result.platforms ?? [],
        // Размещение на ФИКСИРОВАННОЙ совместной карте интерполяцией по
        // якорям: карта не пересчитывается и не «уезжает» при генерации.
        coords: placed.coords,
        novelty: noveltyInfo,
        tensions: tension.tensions,
        tensionSum: tension.sum,
        tensionCount: tension.count,
        strengths: suggestStrengths(vector),
      };
    });

    state.lab.allResults = all;
    applyHypothesisFilter();
    requestRender();
  }

  /** Применяет фильтр противоречий к сгенерированным гипотезам. */
  function applyHypothesisFilter() {
    const { lab } = state;
    const all = lab.allResults ?? [];
    const filtered = lab.excludeConflicted
      ? all.filter((hypothesis) => (hypothesis.tensionSum ?? 0) <= lab.conflictThreshold)
      : all;

    session.hypotheses = filtered;
    lab.results = filtered;

    if (
      state.selection?.type === "hypothesis" &&
      !filtered.some((hypothesis) => hypothesis.index === state.selection.index)
    ) {
      state.selection = null;
      renderInspector();
    }
  }

  /**
   * Посев всего пространства: count точек Соболя (QMC, случайный цифровой
   * сдвиг), равномерных в гиперкубе [0,1]^22, поставленных на совместную
   * карту интерполяцией по якорям (игры + посевные якоря) — тем же правилом,
   * что и новые игры. Расчёт идёт в воркере с прогрессом на кнопке; смена
   * режима/числа точек или закрытие лаборатории отменяет его.
   * Контур — выпуклая оболочка показанных точек (игры + посев). В список
   * попадают самые далёкие от известных систем точки — «новые земли»;
   * остальные доступны кликом.
   */
  function generateSpacePoints() {
    const { model } = state;
    const count = state.lab.spaceCount || 10_000;
    const seed = Date.now() % 100000;

    // Новый посев — прежняя выбранная точка больше не существует.
    if (state.selection?.type === "space") {
      state.selection = null;
      renderInspector();
    }

    cancelSeed();

    // Посев идёт в воркере: главный поток остаётся отзывчивым даже на 50К
    // точек. Если Worker недоступен (например, file://) — синхронный расчёт.
    let worker = null;
    try {
      worker = new Worker(new URL("../../core/ui/seedWorker.js", import.meta.url), { type: "module" });
    } catch {
      worker = null;
    }

    if (!worker) {
      finalizeSeeding(seedSpace(model.vectors, model.anchors, count, makeRandom(seed)));
      return;
    }

    seedWorker = worker;
    setSeedProgress(0);
    worker.onmessage = (event) => {
      if (seedWorker !== worker) return;
      const message = event.data;
      if (message.type === "progress") {
        setSeedProgress(Math.round((message.done / message.count) * 100));
      } else if (message.type === "done") {
        seedWorker = null;
        worker.terminate();
        finalizeSeeding(message);
      }
    };
    worker.onerror = () => {
      if (seedWorker !== worker) return;
      seedWorker = null;
      worker.terminate();
      setSeedProgress(null);
      finalizeSeeding(seedSpace(model.vectors, model.anchors, count, makeRandom(seed)));
    };
    worker.postMessage({ itemVectors: model.vectors, anchors: model.anchors, count, seed });
  }

  /** Результат посева: цветовые группы, порядок отрисовки, список «новых земель». */
  function finalizeSeeding(seeded) {
    const count = seeded.count;

    // Пока шёл расчёт, пользователь мог кликнуть старую точку — сбрасываем.
    if (state.selection?.type === "space") {
      state.selection = null;
      renderInspector();
    }

    // Вид не меняем: пользователь сам отмасштабирует карту.

    // Цвет точки — противоречия профиля (зелёный → красный), яркость —
    // новизна: чем дальше от известных систем, тем ярче. Точки группируются
    // по (уровень противоречий × уровень новизны), drawOrder сортирует по
    // группе, чтобы за кадр fillStyle менялся 20 раз, а не на каждую точку.
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const d = seeded.nearestDist[i];
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }

    const noveltyLevels = 4;
    const tensionLevels = 5;
    // Шкала противоречий: сумма напряжений ~ p50 1.0, p90 3.6, max 8.5;
    // насыщение на 5.0 — правый край (красный) для редких «противоречивых» точек.
    const tensionScale = 5;

    const groups = noveltyLevels * tensionLevels;
    const buckets = new Uint8Array(count);
    const counts = new Array(groups).fill(0);
    for (let i = 0; i < count; i += 1) {
      const nNorm = hi > lo ? (seeded.nearestDist[i] - lo) / (hi - lo) : 0.5;
      const nLevel = Math.min(noveltyLevels - 1, Math.floor(nNorm * noveltyLevels));
      const tNorm = Math.min(1, seeded.tensionSum[i] / tensionScale);
      const tLevel = Math.min(tensionLevels - 1, Math.floor(tNorm * tensionLevels));
      const g = tLevel * noveltyLevels + nLevel;
      buckets[i] = g;
      counts[g] += 1;
    }
    seeded.buckets = buckets;

    const starts = [0];
    for (let g = 0; g < groups; g += 1) starts.push(starts[g] + counts[g]);
    seeded.bucketStarts = starts;

    // Заливка каждой группы: цвет — противоречия, альфа — новизна.
    const fills = new Array(groups);
    for (let t = 0; t < tensionLevels; t += 1) {
      for (let n = 0; n < noveltyLevels; n += 1) {
        fills[t * noveltyLevels + n] = spaceFill(t, n);
      }
    }
    seeded.bucketFills = fills;

    const drawOrder = new Uint32Array(count);
    for (let i = 0; i < count; i += 1) drawOrder[i] = i;
    drawOrder.sort((a, b) => buckets[a] - buckets[b]);
    seeded.drawOrder = drawOrder;

    // Кэш карточек: тяжёлые поля считаются при первом открытии точки.
    seeded.cards = new Map();
    session.spacePoints = seeded;

    // Список — самые далёкие от известных систем точки (с учётом фильтра).
    const byDistance = Array.from({ length: count }, (_, i) => i).sort(
      (a, b) => seeded.nearestDist[b] - seeded.nearestDist[a],
    );
    seeded.byDistance = byDistance;
    refreshSpaceResults();

    setSeedProgress(null);
    requestRender();
  }

  /** Список и выделение для посева с учётом фильтра противоречий. */
  function refreshSpaceResults() {
    const sp = session.spacePoints;
    if (!sp) return;
    const { lab } = state;

    const allowed = sp.byDistance.filter(
      (i) => !lab.excludeConflicted || sp.tensionSum[i] <= lab.conflictThreshold,
    );
    lab.results = allowed.slice(0, 8).map((i) => ({
      index: i,
      title: `Точка №${i + 1}`,
      origins: [sp.nearest[i]],
    }));

    if (state.selection?.type === "space" && lab.excludeConflicted) {
      const index = state.selection.index;
      if (index >= sp.count || sp.tensionSum[index] > lab.conflictThreshold) {
        state.selection = null;
        renderInspector();
      }
    }
  }

  /**
   * Карточка точки посева: тяжёлые поля (средняя дистанция, напряжения,
   * сильные стороны) считаются при первом открытии и кэшируются — посев
   * тысяч точек не тратит на это время.
   */
  function spacePointCard(index) {
    const sp = session.spacePoints;
    if (!sp || index < 0 || index >= sp.count) return null;

    const cached = sp.cards.get(index);
    if (cached) return cached;

    const { model } = state;
    const vector = Array.from(sp.vectors.subarray(index * sp.dim, (index + 1) * sp.dim));
    const nearestIndex = sp.nearest[index];
    const near = novelty(vector, model.vectors);

    const card = {
      id: `space-${index}`,
      index,
      title: `Точка пространства №${index + 1}`,
      vector,
      originalVector: vector.slice(),
      seed: randomSeed(),
      changed: [],
      // Дельты — относительно ближайшей существующей системы.
      deltas: vector.map((v, i) => v - model.vectors[nearestIndex][i]),
      origins: [nearestIndex],
      coords: [sp.coords[index * 2], sp.coords[index * 2 + 1]],
      fromSpace: true,
      novelty: {
        nearestDistance: sp.nearestDist[index],
        meanDistance: near.meanDistance,
        nearestItem: model.items[near.nearest]?.title ?? null,
        activeAxes: vector.filter((v) => v >= 0.5).length,
      },
      tensions: detectTensions(vector, model.vectors, promptActions.getTensionModel(), FEATURES),
      tensionSum: sp.tensionSum[index],
      tensionCount: sp.tensionCount[index],
      strengths: suggestStrengths(vector),
      classification: describeAutoGenres(vector),
    };

    // Прототипы могли ещё не загрузиться: догружаем и перерисовываем карточку.
    if (!card.classification) {
      loadGenrePrototypes().then((doc) => {
        if (!doc) return;
        card.classification = describeAutoGenres(vector);
        renderInspector();
      });
    }

    sp.cards.set(index, card);
    return card;
  }

  return { openLab, closeLab, isOpen, spacePointCard };
}
