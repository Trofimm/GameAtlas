/**
 * Действия карточек: окно «Настроить промпт», копирование настроенного
 * промпта и правка профиля гипотезы. Собирает промпт из текущих настроек
 * трактовки (state.promptSettings, state.lexicon) и датасета.
 */

import { MECHANICS } from "./mechanics.js";
import { decodeSpec, hash32 } from "../../core/lexicon.js";
import { describeHypothesis, tensionReport, buildTensionModel } from "../../core/hypotheses.js";
import { buildDesignPrompt, suggestStrengths } from "./promptTexts.js";
import { placeAmongAnchorsWithNovelty } from "../../core/math/projection.js";
import { openPromptSettings } from "./promptSettings.js";
import { isBoardOnly } from "./platformRules.js";

/**
 * @param {object} state состояние приложения
 * @param {{renderInspector:Function, requestRender:Function, getSpacePoints:Function}} hooks
 */
export function createPromptActions(state, hooks) {
  const { renderInspector, requestRender, getSpacePoints } = hooks;

  // Модель противоречий зависит только от датасета — строим один раз за сессию.
  let tensionModelCache = null;

  function getTensionModel() {
    if (!tensionModelCache) tensionModelCache = buildTensionModel(state.model.vectors);
    return tensionModelCache;
  }

  /**
   * Промпт по вектору и seed с текущими настройками трактовки.
   * settings (необязательно) — контекстный набор жанров/платформ (для игры);
   * без него берутся общие настройки сессии (для гипотез).
   */
  function buildPromptFor(vector, seed, settings = null) {
    const { model, promptSettings, lexicon } = state;
    const genres = settings?.genres ?? promptSettings.genres;
    const platforms = settings?.platforms ?? promptSettings.platforms;
    const platformAdjustments = settings?.platformAdjustments ?? [];
    const excludedPlatforms = platforms.length && isBoardOnly(platforms) ? ["настольная"] : [];
    const spec = lexicon ? decodeSpec(vector, lexicon, seed, { ...promptSettings, platforms, excludedPlatforms }) : null;
    const mechanicIds = settings?.mechanics ?? promptSettings.mechanics;
    const mechanics = mechanicIds
      .map((id) => MECHANICS.find((m) => m.id === id))
      .filter(Boolean);
    return buildDesignPrompt(vector, model.games, model.vectors, 3, {
      spec,
      // Сырой вектор всегда в промпте (includeRaw по умолчанию true).
      includeNeighbors: promptSettings.includeNeighbors,
      genres,
      platforms,
      mechanics,
      platformAdjustments,
      genreFreedom: !genres.length && !platforms.length,
    });
  }

  /** Промпт гипотезы с её унаследованными жанрами, платформами и механиками. */
  function buildHypothesisPrompt(hypothesis) {
    return buildPromptFor(hypothesis.vector, hypothesis.seed, {
      genres: hypothesis.genres ?? [],
      platforms: hypothesis.platforms ?? [],
      mechanics: hypothesis.mechanics ?? [],
      platformAdjustments: hypothesis.platformAdjustments ?? [],
    });
  }

  // Черновики промптов от существующих игр: правки в окне настроек не меняют
  // саму игру в базе — игру можно взять за основу как есть.
  const gameDrafts = new Map();

  /** Колбэки карточки игры: окно настроек и копирование промпта от игры. */
  function gameActions(index) {
    const game = state.model.games[index];
    let draft = gameDrafts.get(game.id);
    if (!draft) {
      draft = {
        title: game.title,
        vector: game.vector.slice(),
        originalVector: game.vector.slice(),
        // Стабильная трактовка игры: одинаковый seed при каждом открытии.
        seed: hash32(game.id),
        baseGame: true,
        // Контекстные выборы для промпта на основе игры: её жанры, платформы
        // и механики. Массивы общие со state.promptSettings во время окна.
        settings: {
          genres: game.genres.slice(),
          platforms: game.platforms.slice(),
          mechanics: (game.mechanics ?? []).map((m) => m.id),
        },
      };
      gameDrafts.set(game.id, draft);
    }
    return {
      seed: draft.seed,
      buildPrompt: () =>
        buildPromptFor(draft.vector, draft.seed, {
          ...draft.settings,
          platformAdjustments: draft.platformAdjustments ?? [],
        }),
      onConfigure: () => {
        // Прокидываем выборы игры в окно настроек: жанры, платформы, механики.
        // Прежние ссылки (контекст гипотез) восстанавливаем при закрытии окна.
        const ps = state.promptSettings;
        const prev = { genres: ps.genres, platforms: ps.platforms, mechanics: ps.mechanics };
        ps.genres = draft.settings.genres;
        ps.platforms = draft.settings.platforms;
        ps.mechanics = draft.settings.mechanics;
        openPromptSettings(state, draft, {
          buildPrompt: () =>
            buildPromptFor(draft.vector, draft.seed, {
              ...draft.settings,
              platformAdjustments: draft.platformAdjustments ?? [],
            }),
          onVectorChange: (vector) => {
            draft.vector = vector.slice();
          },
          refresh: () => {},
          onClose: () => {
            ps.genres = prev.genres;
            ps.platforms = prev.platforms;
            ps.mechanics = prev.mechanics;
          },
        });
      },
    };
  }

  /** Колбэки карточки гипотезы: окно настроек и копирование настроенного промпта. */
  function hypothesisActions(hypothesis) {
    return {
      buildPrompt: () => buildHypothesisPrompt(hypothesis),
      onConfigure: () => {
        // Жанры, платформы и механики гипотезы наследуются от исходных систем
        // и прокидываются в окно настроек. Правки сохраняются в гипотезу.
        const ps = state.promptSettings;
        const prev = { genres: ps.genres, platforms: ps.platforms, mechanics: ps.mechanics };
        ps.genres = hypothesis.genres ? [...hypothesis.genres] : [];
        ps.platforms = hypothesis.platforms ? [...hypothesis.platforms] : [];
        ps.mechanics = hypothesis.mechanics ? [...hypothesis.mechanics] : [];
        openPromptSettings(state, hypothesis, {
          buildPrompt: () =>
            buildPromptFor(hypothesis.vector, hypothesis.seed, {
              genres: ps.genres,
              platforms: ps.platforms,
              mechanics: ps.mechanics,
              platformAdjustments: hypothesis.platformAdjustments ?? [],
            }),
          onVectorChange: (vector) => applyVectorEdit(hypothesis, vector),
          refresh: () => {
            renderInspector();
            requestRender();
          },
          onClose: () => {
            hypothesis.genres = ps.genres.slice();
            hypothesis.platforms = ps.platforms.slice();
            hypothesis.mechanics = ps.mechanics.slice();
            ps.genres = prev.genres;
            ps.platforms = prev.platforms;
            ps.mechanics = prev.mechanics;
          },
        });
      },
    };
  }

  /**
   * Правка профиля гипотезы (ползунки окна настроек): точка едет по карте,
   * карточка пересчитывает дельты, новизну, противоречия и сильные стороны.
   * У точки посева также двигается её позиция в облаке; цвет остаётся
   * как при посеве (он кодирует противоречия исходного случайного профиля).
   */
  function applyVectorEdit(hypothesis, vector) {
    const { model } = state;
    hypothesis.vector = vector.slice();

    const originVector = model.vectors[hypothesis.origins[0]];
    hypothesis.deltas = vector.map((v, i) => v - originVector[i]);
    hypothesis.changed = hypothesis.deltas
      .map((d, i) => (Math.abs(d) > 1e-6 ? i : -1))
      .filter((i) => i >= 0);

    // Размещение на карте и новизна — одним проходом по якорям.
    const placed = placeAmongAnchorsWithNovelty(vector, model.anchors, model.vectors.length);
    hypothesis.coords = placed.coords;
    hypothesis.novelty = describeHypothesis(vector, model.games, model.vectors, hypothesis.origins, {
      nearest: placed.nearest,
      nearestDistance: placed.nearestDistance,
      meanDistance: placed.meanDistance,
    });

    // Сводка противоречий и топ-4 пар — одним проходом.
    const tensionModel = getTensionModel();
    const tension = tensionReport(vector, tensionModel);
    hypothesis.tensions = tension.tensions;
    hypothesis.tensionSum = tension.sum;
    hypothesis.tensionCount = tension.count;
    hypothesis.strengths = suggestStrengths(vector);

    const spacePoints = getSpacePoints();
    if (hypothesis.fromSpace && spacePoints) {
      spacePoints.coords[hypothesis.index * 2] = hypothesis.coords[0];
      spacePoints.coords[hypothesis.index * 2 + 1] = hypothesis.coords[1];
    }

    renderInspector();
    requestRender();
  }

  return { getTensionModel, gameActions, hypothesisActions };
}
