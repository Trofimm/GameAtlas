/**
 * Панель генерации гипотетических игровых систем.
 *
 * Режимы: мутация, комбинация, поиск необычных сочетаний и случайный
 * посев всего пространства возможных систем. В режиме мутации два
 * ползунка: «Мутация правил» управляет отклонением в 22-мерном
 * пространстве, «Мутация механик» — изменением набора тегов механик;
 * в режиме посева вместо них — ползунок числа точек.
 */

/**
 * @param {HTMLElement} host контейнер
 * @param {object} state состояние приложения
 * @param {object} callbacks onModeChange, onGenerate, onSelect, onMutationChange
 */
export function renderLab(host, state, callbacks) {
  const { lab } = state;

  host.innerHTML = "";

  const panel = document.createElement("div");
  panel.className = "lab";
  host.appendChild(panel);

  const head = document.createElement("div");
  head.className = "lab-head";
  head.innerHTML = `
    <span class="title">Лаборатория гипотез</span>
    <span class="chip ${lab.mode === "mutate" ? "on" : ""}" data-mode="mutate">Мутация</span>
    <span class="chip ${lab.mode === "combine" ? "on" : ""}" data-mode="combine">Комбинация</span>
    <span class="chip ${lab.mode === "unusual" ? "on" : ""}" data-mode="unusual">Необычные сочетания</span>
    <span class="chip ${lab.mode === "space" ? "on" : ""}" data-mode="space">Всё пространство</span>
    <div style="flex:1"></div>
    <button class="btn primary" id="lab-generate">Сгенерировать</button>
    <button class="btn ghost small" id="lab-close" title="Закрыть">✕</button>
  `;
  panel.appendChild(head);

  head.querySelectorAll("[data-mode]").forEach((chip) => {
    chip.addEventListener("click", () => {
      lab.mode = chip.dataset.mode;
      head.querySelectorAll("[data-mode]").forEach((c) => c.classList.toggle("on", c === chip));
      // Сначала сбрасываем результаты, потом перерисовываем тело панели,
      // иначе список покажет устаревшие гипотезы прежнего режима.
      callbacks.onModeChange();
      body.innerHTML = "";
      renderBody(body, state, callbacks);
    });
  });

  head.querySelector("#lab-generate").addEventListener("click", () => callbacks.onGenerate());
  head.querySelector("#lab-close").addEventListener("click", () => {
    lab.open = false;
    host.remove();
  });

  const body = document.createElement("div");
  body.className = "lab-body";
  panel.appendChild(body);

  renderBody(body, state, callbacks);
}

/**
 * Перерисовка только списка результатов. Ползунок и пикеры не трогаются:
 * пересоздание ползунка во время input обрывает перетаскивание мышью.
 */
export function refreshLabResults(host, state, callbacks) {
  const results = host.querySelector(".lab-hist");
  if (!results) return;
  renderResults(results, state, callbacks);
}

function renderBody(body, state, callbacks) {
  const { lab, model } = state;
  body.innerHTML = "";
  body.classList.remove("single");

  const left = document.createElement("div");
  left.className = "lab-col";
  const right = document.createElement("div");
  right.className = "lab-col";

  if (lab.mode === "space") {
    // Равномерный посев не зависит от ползунка мутации: пространство
    // засевается случайными точками по всему гиперкубу [0,1]^22.
    left.appendChild(buildSpaceCountField(state, callbacks));
    left.appendChild(buildConflictFilter(state, callbacks));

    const note = document.createElement("div");
    note.className = "callout";
    note.textContent =
      "Равномерный посев в 22-мерном пространстве: каждая точка — случайная комбинация 22 характеристик, поставленная на ту же карту, что и игры. " +
      "Пунктир — граница облака карты: игры и случайные профили вместе. " +
      "Цвет точки — противоречия её профиля: зелёный — нет, красный — много редких пар характеристик; яркость — дальность от известных игр в 22D («новые земли»). " +
      "Клик по любой точке открывает её профиль.";
    left.appendChild(note);
  } else {
    if (lab.mode === "mutate") {
      // Ползунки мутации — только для режима мутации. Минимум 1%: 0% дал бы
      // исходную систему без изменений, что не является гипотезой.
      const mutationField = document.createElement("div");
      mutationField.className = "field";
      mutationField.innerHTML = `
        <div class="field-label">
          <span>Мутация правил</span>
          <b>${(lab.mutation * 100).toFixed(0)}%</b>
        </div>
        <input type="range" id="lab-mutation" min="1" max="100" value="${lab.mutation * 100}" />
        <div class="desc" style="margin-top:0.25rem">
          ${lab.mutation < 0.33 ? "Близкие варианты знакомых систем" : lab.mutation < 0.66 ? "Заметные отклонения" : "Радикальные конфигурации"}
        </div>
      `;
      left.appendChild(mutationField);

      const slider = mutationField.querySelector("#lab-mutation");
      slider.addEventListener("input", (event) => {
        lab.mutation = Math.max(0.01, Number(event.target.value) / 100);
        const label = mutationField.querySelector("b");
        label.textContent = `${(lab.mutation * 100).toFixed(0)}%`;
        const hint = mutationField.querySelector(".desc");
        hint.textContent =
          lab.mutation < 0.33
            ? "Близкие варианты знакомых систем"
            : lab.mutation < 0.66
              ? "Заметные отклонения"
              : "Радикальные конфигурации";
        callbacks.onMutationChange();
      });

      const mechanicField = document.createElement("div");
      mechanicField.className = "field";
      mechanicField.innerHTML = `
        <div class="field-label">
          <span>Мутация механик</span>
          <b>${(lab.mechanicMutation * 100).toFixed(0)}%</b>
        </div>
        <input type="range" id="lab-mechanic-mutation" min="1" max="100" value="${lab.mechanicMutation * 100}" />
        <div class="desc" style="margin-top:0.25rem">
          ${lab.mechanicMutation < 0.33 ? "Пара тегов добавлена или убрана" : lab.mechanicMutation < 0.66 ? "Заметная перестройка набора механик" : "Почти полностью новый набор механик"}
        </div>
      `;
      left.appendChild(mechanicField);

      const mechanicSlider = mechanicField.querySelector("#lab-mechanic-mutation");
      mechanicSlider.addEventListener("input", (event) => {
        lab.mechanicMutation = Math.max(0.01, Number(event.target.value) / 100);
        const label = mechanicField.querySelector("b");
        label.textContent = `${(lab.mechanicMutation * 100).toFixed(0)}%`;
        const hint = mechanicField.querySelector(".desc");
        hint.textContent =
          lab.mechanicMutation < 0.33
            ? "Пара тегов добавлена или убрана"
            : lab.mechanicMutation < 0.66
              ? "Заметная перестройка набора механик"
              : "Почти полностью новый набор механик";
        callbacks.onMutationChange();
      });
    }

    left.appendChild(buildConflictFilter(state, callbacks));

    if (lab.mode === "mutate") {
      const note = document.createElement("div");
      note.className = "callout";
      note.textContent =
        `Посев от всех ${model.games.length} систем сразу: каждая игра порождает одну мутировавшую гипотезу — ` +
        "«новые территории» по всему пространству правил. «Мутация правил» меняет характеристики профиля, " +
        "«Мутация механик» — набор тегов механик.";
      left.appendChild(note);
    } else if (lab.mode === "combine") {
      const note = document.createElement("div");
      note.className = "callout";
      note.textContent =
        "Комбинация систем: характеристики родителей плавно смешиваются между собой. Мутации не применяются.";
      left.appendChild(note);
      left.appendChild(buildParentPicker(state, callbacks));
    } else {
      const note = document.createElement("div");
      note.className = "callout";
      note.textContent =
        "Поиск редких сочетаний характеристик: отдельные механики могут быть распространены, но их комбинация — нет.";
      left.appendChild(note);
    }
  }

  body.appendChild(left);

  // В режиме посева всего пространства список результатов не нужен:
  // точки открываются кликом по карте, а правая колонка только мешает.
  if (lab.mode === "space") {
    body.classList.add("single");
    return;
  }

  // Список результатов.
  const results = document.createElement("div");
  results.className = "lab-hist";
  renderResults(results, state, callbacks);
  right.appendChild(results);
  body.appendChild(right);
}

/** Содержимое списка результатов (используется и при точечном обновлении). */
function renderResults(results, state, callbacks) {
  const { lab, model } = state;
  results.innerHTML = "";

  if (lab.results.length === 0) {
    const empty = document.createElement("div");
    empty.className = "desc";
    empty.textContent =
      lab.excludeConflicted && lab.allResults?.length
        ? "Все гипотезы отсеяны фильтром противоречий. Поднимите порог или снимите галочку."
        : "Нажмите «Сгенерировать».";
    results.appendChild(empty);
    return;
  }

  for (const hypothesis of lab.results) {
    const item = document.createElement("div");
    item.className = "lab-hist-item";
    const origin = model.games[hypothesis.origins[0]]?.title ?? "?";
    // В режиме посева origins — ближайшая существующая система, а не родитель.
    const originText = lab.mode === "space" ? `ближайшая: ${origin}` : `от ${origin}`;
    item.innerHTML = `
      <span>${escapeHtml(hypothesis.title)}</span>
      <span class="desc">${escapeHtml(originText)}</span>
      <span class="x">←</span>
    `;
    item.addEventListener("click", () => callbacks.onSelect(hypothesis.index));
    results.appendChild(item);
  }
}

/** Ползунок числа точек случайного посева (режим «Всё пространство»). */
function buildSpaceCountField(state, callbacks) {
  const format = (value) => value.toLocaleString("ru-RU");

  const field = document.createElement("div");
  field.className = "field";
  field.innerHTML = `
    <div class="field-label">
      <span>Точек посева</span>
      <b>${format(state.lab.spaceCount)}</b>
    </div>
    <input type="range" id="lab-space-count" min="1000" max="50000" step="1000" value="${state.lab.spaceCount}" />
    <div class="desc" style="margin-top:0.25rem">
      Равномерно по 22 характеристикам
    </div>
  `;

  const slider = field.querySelector("#lab-space-count");
  slider.addEventListener("input", (event) => {
    state.lab.spaceCount = Number(event.target.value);
    field.querySelector("b").textContent = format(state.lab.spaceCount);
    callbacks.onCountChange();
  });

  return field;
}

/** Фильтр противоречивых идей: чекбокс и порог силы противоречий. */
function buildConflictFilter(state, callbacks) {
  const { lab } = state;

  const field = document.createElement("div");
  field.className = "field";
  field.innerHTML = `
    <label style="display:flex;align-items:center;gap:0.375rem;cursor:pointer">
      <input type="checkbox" id="lab-exclude-conflicted" ${lab.excludeConflicted ? "checked" : ""} />
      <span>Убрать противоречивые</span>
    </label>
    <div class="lab-threshold" style="margin-top:0.375rem" ${lab.excludeConflicted ? "" : "hidden"}>
      <div class="field-label">
        <span>Порог силы противоречий</span>
        <b>${lab.conflictThreshold.toFixed(2)}</b>
      </div>
      <input type="range" id="lab-conflict-threshold" min="0" max="5" step="0.25" value="${lab.conflictThreshold}" />
      <div class="desc" style="margin-top:0.25rem">
        Сила противоречий — сумма по парам характеристик, которые редко встречаются вместе
        в существующих играх: 0 — противоречий нет, 5 и выше — сильные.
        Идеи с силой выше порога скрываются; чем ниже порог, тем строже фильтр.
      </div>
    </div>
  `;

  const checkbox = field.querySelector("#lab-exclude-conflicted");
  const threshold = field.querySelector(".lab-threshold");
  const slider = field.querySelector("#lab-conflict-threshold");

  checkbox.addEventListener("change", () => {
    lab.excludeConflicted = checkbox.checked;
    threshold.hidden = !lab.excludeConflicted;
    callbacks.onFilterChange();
  });

  slider.addEventListener("input", (event) => {
    lab.conflictThreshold = Number(event.target.value);
    field.querySelector(".lab-threshold b").textContent = lab.conflictThreshold.toFixed(2);
    callbacks.onFilterChange();
  });

  return field;
}

/** Выбор родителей для комбинации (до трёх систем). */
function buildParentPicker(state, callbacks) {
  const field = document.createElement("div");
  field.className = "field lab-picker";
  field.innerHTML = `
    <div class="field-label"><span>Родительские системы</span><b id="lab-parent-count">${state.lab.parents.length}/3</b></div>
    <input type="text" id="lab-parent-input" placeholder="Добавить систему…" />
    <div class="lab-picker-list" id="lab-parent-list" hidden></div>
    <div class="chips" id="lab-parent-chips" style="margin-top:0.375rem"></div>
  `;

  const input = field.querySelector("#lab-parent-input");
  const list = field.querySelector("#lab-parent-list");
  const chips = field.querySelector("#lab-parent-chips");
  const count = field.querySelector("#lab-parent-count");

  const refreshChips = () => {
    count.textContent = `${state.lab.parents.length}/3`;
    chips.innerHTML = "";
    for (const index of state.lab.parents) {
      const chip = document.createElement("span");
      chip.className = "chip on";
      chip.textContent = state.model.games[index].title;
      chip.addEventListener("click", () => {
        state.lab.parents = state.lab.parents.filter((p) => p !== index);
        refreshChips();
        callbacks.onMutationChange();
      });
      chips.appendChild(chip);
    }
  };

  const showList = () => {
    const query = input.value.trim().toLowerCase();
    const matches = state.model.games
      .filter((game) => !query || game.title.toLowerCase().includes(query))
      .filter((game) => !state.lab.parents.includes(game.index))
      .slice(0, 20);

    list.innerHTML = "";
    for (const game of matches) {
      const item = document.createElement("div");
      item.className = "lab-hist-item";
      item.textContent = game.title;
      item.addEventListener("click", () => {
        if (state.lab.parents.length >= 3) return;
        state.lab.parents.push(game.index);
        input.value = "";
        list.hidden = true;
        refreshChips();
        callbacks.onMutationChange();
      });
      list.appendChild(item);
    }
    list.hidden = false;
  };

  input.addEventListener("focus", showList);
  input.addEventListener("input", showList);
  input.addEventListener("blur", () => {
    setTimeout(() => {
      list.hidden = true;
    }, 150);
  });

  refreshChips();
  return field;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}