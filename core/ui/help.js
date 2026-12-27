/**
 * Справка и легенда карты: строки легенды, отрисовка легенды,
 * текст справки и модальное окно справки (кнопка «?» в шапке).
 *
 * Все тексты берутся из текстов домена (state.domain.texts.help),
 * поэтому core не содержит доменных слов.
 */

import { escapeHtml } from "./dom.js";

/** Тексты домена; null, если домен ещё не загружен. */
function textsOf(state) {
  return state?.domain?.texts ?? {};
}

export function renderLegend(state) {
  document.getElementById("legend").innerHTML = legendHtml(state);
}

export function legendHtml(state) {
  return textsOf(state).help?.legendHtml ?? "";
}

/** Содержимое справки: общее для модального окна и мобильной вкладки. */
function helpContentHtml(state) {
  return textsOf(state).help?.contentHtml ?? "";
}

/** Справка для пользователя сайта: что это, зачем и как пользоваться. */
export function showInfo(state) {
  const texts = textsOf(state);
  const backdrop = document.createElement("div");
  backdrop.className = "modal-backdrop";
  backdrop.innerHTML = `
    <div class="modal">
      ${helpContentHtml(state)}
      <div style="margin-top:1.125rem;text-align:right">
        <button class="btn primary" data-close>${escapeHtml(texts.help?.close ?? "OK")}</button>
      </div>
    </div>
  `;
  backdrop.querySelector("[data-close]").addEventListener("click", () => backdrop.remove());
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) backdrop.remove();
  });
  document.body.appendChild(backdrop);
}
