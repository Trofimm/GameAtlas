/**
 * Автожанры домена films: обёртка над классификатором ядра
 * (core/math/prototypes.js) и загрузка прототипов domains/films/genres.json.
 *
 * «Жанр» — исторические теги источников; «автожанр» — производный атрибут,
 * вычисляемый близостью профиля к прототипам. Только для чтения: жанр не
 * редактируется. Механизм — общий с games, параметры (T/порог) — в _meta
 * прототипов.
 */

import { classifyByPrototypes } from "../../core/math/prototypes.js";
import RUBRIC from "./rubric.json" with { type: "json" };

/** Порядок осей рубрики films (для массивных векторов). */
export const FEATURE_KEYS = RUBRIC.axes.map((a) => a.id);

/** Путь к прототипам от корня сайта (для fetch и Node-инструментов). */
export const GENRES_FILE = "domains/films/genres.json";

/**
 * Классификация профиля по прототипам жанров домена films.
 *
 * @param {number[]|object} vector профиль (массив в порядке FEATURE_KEYS
 *   или объект {axisId: value})
 * @param {object} prototypes документ genres.json ({_meta, genres}) или
 *   карта жанров {id: {axes, note}}
 * @param {object} [opts] переопределения T/ratio/maxLabels/dMax
 * @returns {{labels: {genre: string, weight: number}[], distance: number|null,
 *   outOfGenres: boolean, nearest: {genre: string, distance: number}[]}}
 */
export function classifyGenres(vector, prototypes, opts = {}) {
  const doc = prototypes?.genres ? prototypes : { genres: prototypes ?? {} };
  const T = opts.T ?? doc._meta?.softmaxT ?? 0.1;
  const result = classifyByPrototypes(vector, doc.genres, {
    axisOrder: FEATURE_KEYS,
    T,
    ...opts,
  });
  return {
    labels: result.labels.map((l) => ({ genre: l.id, weight: l.weight })),
    distance: result.distance,
    outOfGenres: result.outOfRange,
    nearest: result.nearest.map((n) => ({ genre: n.id, distance: n.distance })),
  };
}

/* ---------- загрузка прототипов в рантайме (браузер) ---------- */

let cached = null;
let loading = null;

/**
 * Загружает прототипы один раз за сессию; повторные вызовы ждут тот же
 * запрос. При ошибке сети возвращает null (карточка показывает автожанры
 * из агрегата без подсказок прототипов).
 */
export function loadGenrePrototypes() {
  if (cached) return Promise.resolve(cached);
  if (!loading) {
    loading = fetch(GENRES_FILE, { cache: "no-cache" })
      .then((response) => (response.ok ? response.json() : null))
      .then((doc) => {
        cached = doc;
        return doc;
      })
      .catch(() => null)
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

/** Уже загруженные прототипы или null (синхронный доступ для рендера). */
export function getGenrePrototypes() {
  return cached;
}

/**
 * Описание автожанров профиля для карточек. null, если прототипы ещё не
 * загрузились. Формат нейтрален к носителю: ярлыки с весами и подсказками,
 * расстояния до ближайших прототипов, статус «вне жанров».
 */
export function describeAutoGenres(vector) {
  const doc = getGenrePrototypes();
  if (!doc) return null;
  const res = classifyGenres(vector, doc);
  return {
    labels: res.labels.map((l) => ({
      label: l.genre,
      weight: l.weight,
      tip: doc.genres[l.genre]?.note ?? "",
    })),
    distance: res.distance,
    outOfRange: res.outOfGenres,
    nearest: res.nearest.map((n) => ({ label: n.genre, distance: n.distance })),
  };
}