/**
 * Плагин слота `card` домена films: карточка фильма.
 *
 * Core вызывает renderItemCard из main.js через реестр плагинов; каркасные
 * части карточки (кластер) остаются в core/ui/inspector.js и используют
 * общий renderProfile. Лаборатории и промптов в домене films нет.
 */

import { neighborsOf } from "../../core/ui/state.js";
import { escapeHtml } from "../../core/ui/dom.js";
import { renderProfile } from "../../core/ui/inspector.js";

/** Тексты карточки (шаблон домена). */
const TEXTS = {
  closeTitle: "Закрыть",
  genres: "Жанр",
  genresTip:
    "Как фильм называют источники: исторические жанровые теги. Часто про мир фильма: фантастика, фэнтези, вестерн. Не влияют на положение точки и не участвуют в вычислении автожанра.",
  autoGenres: "Автожанр",
  autoTip:
    "Вычислен по устройству истории: насколько профиль фильма похож на эталонные описания жанров. Про то, как история работает, а не про сеттинг. Только для чтения — не редактируется.",
  autoOut: "вне жанров / новая ниша",
  autoOutTip: "Профиль слишком далёк от всех эталонных жанров — возможная новая ниша.",
  autoNearest: "Ближайшие прототипы",
  autoEmpty: "—",
  country: "Страна",
  episodes: "Серий",
  episodesUnit: "шт.",
  runtime: "Хронометраж",
  runtimeUnit: "мин",
  ruLocalization: "Локализация",
  distribution: "Дистрибуция",
  ratings: "Рейтинги",
  neighbors: "Ближайшие фильмы по устройству истории",
  sources: "Источники",
  profile: "Профиль характеристик",
  rationale: "Обоснование профиля",
};

/**
 * Карточка фильма (слот `card` манифеста домена).
 * @param {HTMLElement} root контейнер инспектора
 * @param {object} state состояние приложения
 * @param {number} index индекс фильма в model.items
 * @param {Function} onSelect перерисовать инспектор
 * @param {object} actions не используется (в домене films нет промптов)
 */
export function renderItemCard(root, state, index, onSelect, actions = {}) {
  const { model } = state;
  const film = model.items[index];
  const cls = state.domain?.texts?.inspector?.classification ?? {};

  root.innerHTML = "";

  const head = document.createElement("div");
  head.className = "card-head";
  head.innerHTML = `
    <div>
      <div class="card-title">${escapeHtml(film.title)}</div>
      <div class="card-sub">${escapeHtml(String(film.year ?? ""))} · ${escapeHtml(film.director ?? "")}</div>
    </div>
    <button class="btn ghost small card-close" data-close title="${TEXTS.closeTitle}">✕</button>
  `;
  root.appendChild(head);

  head.querySelector("[data-close]").addEventListener("click", () => {
    state.selection = null;
    onSelect(null);
  });

  // Два жанровых поля: исторические теги источников и вычисленный автожанр
  // (производный атрибут профиля, только для чтения). Все поля автожанра
  // могут отсутствовать: классификация появится в более поздней фазе.
  const autoLabels = film.autoGenres ?? [];
  const autoWeights = film.autoWeights ?? [];
  const outOfGenres = !autoLabels.length && Number.isFinite(film.autoDistance);

  let autoTipHtml = escapeHtml(cls.help ?? TEXTS.autoTip);
  let autoChipsHtml;
  if (autoLabels.length) {
    autoChipsHtml = autoLabels
      .map((g, i) => {
        const weight = Math.round((autoWeights[i] ?? 0) * 100);
        return `<span class="tag">${escapeHtml(g)} ${weight}%</span>`;
      })
      .join("");
  } else if (outOfGenres) {
    autoChipsHtml = `<span class="tag accent" title="${escapeHtml(cls.outHelp ?? TEXTS.autoOutTip)}">${escapeHtml(cls.outLabel ?? TEXTS.autoOut)}</span>`;
    autoTipHtml += `<br>${escapeHtml(cls.outHelp ?? TEXTS.autoOutTip)}`;
  } else {
    autoChipsHtml = `<span class="desc">${TEXTS.autoEmpty}</span>`;
  }
  if (Number.isFinite(film.autoDistance)) {
    autoTipHtml += `<br>${escapeHtml(cls.nearest ?? TEXTS.autoNearest)}: ${film.autoDistance.toFixed(2)}`;
  }

  const genreFields = document.createElement("dl");
  genreFields.className = "kv";
  genreFields.style.marginBottom = "0.625rem";
  genreFields.innerHTML = `
    <dt>${TEXTS.genres}<span class="ps-help" tabindex="0" aria-label="Подсказка: жанр">?<span class="ps-tooltip" role="tooltip">${escapeHtml(TEXTS.genresTip)}</span></span></dt>
    <dd><div class="chips">${(film.genres ?? []).map((g) => `<span class="tag">${escapeHtml(g)}</span>`).join("")}</div></dd>
    <dt>${escapeHtml(cls.title ?? TEXTS.autoGenres)}<span class="ps-help" tabindex="0" aria-label="Подсказка: автожанр">?<span class="ps-tooltip" role="tooltip">${autoTipHtml}</span></span></dt>
    <dd><div class="chips">${autoChipsHtml}</div></dd>
  `;
  root.appendChild(genreFields);

  // Метаданные: хронометраж, локализация, дистрибуция, рейтинги.
  // Все поля с проверками: датасет может их не содержать.
  const localization = film.ru_localization;
  const localizationText = localization?.kind
    ? `${localization.kind}${localization.studio ? ` · ${localization.studio}` : ""}`
    : "—";
  const ratingsText = film.ratings
    ? Object.entries(film.ratings)
        .map(([key, value]) => `${escapeHtml(key)}: ${escapeHtml(String(value))}`)
        .join(", ")
    : "—";
  const meta = document.createElement("dl");
  meta.className = "kv";
  // Строка «Серий» только у сериалов: у фильмов поле episodes отсутствует.
  const episodesRow =
    film.episodes != null
      ? `<dt>${TEXTS.episodes}</dt><dd>${escapeHtml(String(film.episodes))} ${TEXTS.episodesUnit}</dd>`
      : "";
  meta.innerHTML = `
    <dt>${TEXTS.country}</dt><dd><div class="chips">${(film.country ?? []).map((c) => `<span class="tag">${escapeHtml(c)}</span>`).join("") || "—"}</div></dd>
    <dt>${TEXTS.runtime}</dt><dd>${film.runtime != null ? `${escapeHtml(String(film.runtime))} ${TEXTS.runtimeUnit}` : "—"}</dd>
    ${episodesRow}
    <dt>${TEXTS.ruLocalization}</dt><dd>${escapeHtml(localizationText)}</dd>
    <dt>${TEXTS.distribution}</dt><dd>${escapeHtml((film.distribution ?? []).join(", ") || "—")}</dd>
    <dt>${TEXTS.ratings}</dt><dd>${ratingsText}</dd>
  `;
  root.appendChild(meta);

  // Текстовые поля (описание, обоснование, источники) не входят в агрегат
  // data/films/items.json — догружаем их из исходного профиля при открытии
  // карточки по шаблону data.itemFile манифеста.
  if (!film.detailsLoaded) {
    const url = state.domain.manifest.data.itemFile.replace("{id}", encodeURIComponent(film.id));
    fetch(url, { cache: "no-cache" })
      .then((response) => (response.ok ? response.json() : null))
      .then((detail) => {
        if (!detail) return;
        film.description = detail.description ?? "";
        film.rationale = detail.rationale ?? "";
        film.sources = detail.sources ?? [];
        // Метаданные вне агрегата: объект локализации, хронометраж, рейтинги.
        film.ru_localization = detail.ru_localization ?? film.ru_localization;
        film.runtime = detail.runtime ?? film.runtime;
        film.ratings = detail.ratings ?? film.ratings;
        film.distribution = detail.distribution ?? film.distribution;
        film.detailsLoaded = true;
        if (state.selection?.type === "item" && state.selection.index === index) {
          renderItemCard(root, state, index, onSelect, actions);
        }
      })
      .catch(() => {});
  }

  // Ближайшие соседи — в исходном 25-мерном пространстве устройства истории.
  const neighbors = neighborsOf(state, index);
  const neighborSection = document.createElement("div");
  neighborSection.className = "section";
  neighborSection.innerHTML = `<div class="section-title">${TEXTS.neighbors}</div>`;

  for (const [rank, neighbor] of neighbors.entries()) {
    const row = document.createElement("div");
    row.className = "neighbor";
    row.innerHTML = `
      <span class="rank">${rank + 1}</span>
      <span class="name">${escapeHtml(neighbor.item.title)}</span>
      <span class="dist">${neighbor.distance.toFixed(3)}</span>
    `;
    row.addEventListener("click", () => {
      state.selection = { type: "item", index: neighbor.index };
      onSelect(state.selection);
    });
    neighborSection.appendChild(row);
  }
  root.appendChild(neighborSection);

  // Профиль характеристик — общий рендер по рубрике домена.
  const profileSection = document.createElement("div");
  profileSection.className = "section";
  profileSection.innerHTML = `<div class="section-title">${TEXTS.profile}</div>`;
  const profile = document.createElement("div");
  profileSection.appendChild(profile);
  root.appendChild(profileSection);
  renderProfile(profile, film.vector, { rubric: state.domain.rubric });

  // Описание, обоснование и источники — после догрузки деталей.
  if (film.description) {
    const desc = document.createElement("p");
    desc.className = "desc";
    desc.textContent = film.description;
    root.appendChild(desc);
  }

  if (film.rationale) {
    const section = document.createElement("div");
    section.className = "section";
    section.innerHTML = `<div class="section-title">${TEXTS.rationale}</div>`;
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = film.rationale;
    section.appendChild(note);
    root.appendChild(section);
  }

  if (film.sources?.length) {
    const section = document.createElement("div");
    section.className = "section";
    section.innerHTML = `<div class="section-title">${TEXTS.sources}</div>`;
    const list = document.createElement("div");
    list.className = "src-list";
    for (const url of film.sources) {
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = url.replace(/^https?:\/\//, "");
      list.appendChild(a);
    }
    section.appendChild(list);
    root.appendChild(section);
  }
}
