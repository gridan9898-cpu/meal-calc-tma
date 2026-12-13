(function () {
  'use strict';

  const STORAGE_KEY = 'meal_calc_tma_v1';
  const tg = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;
  const CHECK_SVG = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  const MEAL_LABELS = {
    lunch: 'Обед',
    dinner: 'Ужин',
    salad: 'Салат'
  };

  const FORMAT_LABELS = {
    hot: 'Горячее',
    soup: 'Суп',
    bowl: 'Боул',
    salad: 'Салат'
  };

  const FLAVOR_LABELS = {
    mild: 'Мягкое',
    spiced: 'Пряное'
  };

  const METHOD_LABELS = {
    onepot: '1 кастрюля',
    pan: 'Сковорода',
    oven: 'Духовка',
    nocook: 'Без варки'
  };

  const state = {
    search: '',
    meal: 'all',
    format: 'all',
    flavor: 'all',
    time: 'all',
    method: 'all',
    days: 1,
    includeTags: [],
    excludeTags: [],
    productTab: 'include',
    cart: {}, // { [dishId]: days (1|2|3) }
    includeBase: true,
    checkedItems: {}, // { [itemKey]: true }
    theme: null,
    activeRecipeId: null
  };

  // ---------- Persistence ----------
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        if ([1, 2, 3].includes(saved.days)) state.days = saved.days;
        if (saved.cart && typeof saved.cart === 'object') state.cart = saved.cart;
        if (typeof saved.includeBase === 'boolean') state.includeBase = saved.includeBase;
        if (saved.checkedItems && typeof saved.checkedItems === 'object') state.checkedItems = saved.checkedItems;
        if (saved.theme === 'light' || saved.theme === 'dark') state.theme = saved.theme;
      }
    } catch (_) {}
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          days: state.days,
          cart: state.cart,
          includeBase: state.includeBase,
          checkedItems: state.checkedItems,
          theme: state.theme
        })
      );
    } catch (_) {}
  }

  // ---------- Telegram & Theme ----------
  function resolveTheme() {
    if (state.theme) return state.theme;
    if (tg && (tg.colorScheme === 'dark' || tg.colorScheme === 'light')) {
      return tg.colorScheme;
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }

  function applyTheme() {
    const theme = resolveTheme();
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', theme === 'dark' ? '#0E131D' : '#F6F4EE');
    const toggleBtn = document.getElementById('themeToggle');
    if (toggleBtn) toggleBtn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    if (tg) {
      try {
        tg.setHeaderColor(theme === 'dark' ? '#0E131D' : '#F6F4EE');
        tg.setBackgroundColor(theme === 'dark' ? '#0E131D' : '#F6F4EE');
      } catch (_) {}
    }
  }

  function haptic(type) {
    if (!tg || !tg.HapticFeedback) return;
    try {
      if (type === 'success') tg.HapticFeedback.notificationOccurred('success');
      else if (type === 'medium') tg.HapticFeedback.impactOccurred('medium');
      else tg.HapticFeedback.selectionChanged();
    } catch (_) {}
  }

  function initTelegram() {
    if (!tg) return;
    try {
      tg.ready();
      tg.expand();
      tg.onEvent('themeChanged', function () {
        if (!state.theme) applyTheme();
      });
      if (tg.BackButton) {
        tg.BackButton.onClick(closeTopModal);
      }
      if (tg.MainButton) {
        tg.MainButton.onClick(function () {
          openModal('cartModal');
          renderCartModal();
        });
      }
    } catch (_) {}
  }

  function syncTelegramChrome() {
    if (!tg) return;
    const anyModalOpen = Boolean(getTopOpenModal());
    try {
      if (tg.BackButton) {
        if (anyModalOpen) tg.BackButton.show();
        else tg.BackButton.hide();
      }
      if (tg.MainButton) {
        const count = Object.keys(state.cart).length;
        if (count > 0 && !anyModalOpen) {
          tg.MainButton.setText(`Список покупок (${count})`);
          tg.MainButton.show();
        } else {
          tg.MainButton.hide();
        }
      }
    } catch (_) {}
  }

  // ---------- Helpers ----------
  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtNum(val) {
    const rounded = Math.round(val * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace('.', ',');
  }

  function fmtQty(val, unit) {
    if (unit === 'г' && val >= 1000) {
      return `${fmtNum(val / 1000)} кг`;
    }
    if (unit === 'мл' && val >= 1000) {
      return `${fmtNum(val / 1000)} л`;
    }
    return `${fmtNum(val)} ${unit}`;
  }

  function daysWord(n) {
    if (n === 1) return '1 день';
    if (n >= 2 && n <= 4) return `${n} дня`;
    return `${n} дней`;
  }

  function dishesWord(n) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} блюдо`;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${n} блюда`;
    return `${n} блюд`;
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(function () {
      el.hidden = true;
    }, 2200);
  }

  function getDishById(id) {
    return DISHES.find((d) => d.id === id) || null;
  }

  // ---------- Filtering ----------
  function getFilteredDishes() {
    const q = state.search.trim().toLowerCase();
    return DISHES.filter((dish) => {
      if (state.meal !== 'all' && dish.meal !== state.meal) return false;
      if (state.format !== 'all' && dish.format !== state.format) return false;
      if (state.flavor !== 'all' && dish.flavor !== state.flavor) return false;
      if (state.time === 'fast' && dish.time > 25) return false;
      if (state.time === 'slow' && dish.time <= 25) return false;
      if (state.method !== 'all' && dish.method !== state.method) return false;

      if (state.includeTags.length > 0) {
        const hasAll = state.includeTags.every((tag) => dish.productTags.includes(tag));
        if (!hasAll) return false;
      }

      if (state.excludeTags.length > 0) {
        const hasAny = state.excludeTags.some((tag) => dish.productTags.includes(tag));
        if (hasAny) return false;
      }

      if (q) {
        const haystack = [
          dish.title,
          dish.subtitle,
          dish.microTags.join(' '),
          dish.ingredients.map((i) => i.name).join(' ')
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }

  function hasActiveFilters() {
    return (
      state.search.trim() !== '' ||
      state.meal !== 'all' ||
      state.format !== 'all' ||
      state.flavor !== 'all' ||
      state.time !== 'all' ||
      state.method !== 'all' ||
      state.includeTags.length > 0 ||
      state.excludeTags.length > 0
    );
  }

  function resetFilters() {
    state.search = '';
    state.meal = 'all';
    state.format = 'all';
    state.flavor = 'all';
    state.time = 'all';
    state.method = 'all';
    state.includeTags = [];
    state.excludeTags = [];
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    syncControlsUI();
    renderCatalog();
  }

  // ---------- Rendering Catalog ----------
  function syncControlsUI() {
    const searchClear = document.getElementById('searchClear');
    if (searchClear) searchClear.hidden = state.search.trim() === '';

    document.querySelectorAll('#mealFilter .chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === state.meal);
    });
    document.querySelectorAll('#formatFilter .chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === state.format);
    });
    document.querySelectorAll('#flavorFilter .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.value === state.flavor);
    });
    document.querySelectorAll('#daysFilter .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.days) === state.days);
    });
    document.querySelectorAll('#extraFilter .chip').forEach((btn) => {
      const f = btn.dataset.filter;
      const v = btn.dataset.value;
      if (f === 'time') btn.classList.toggle('active', state.time === v);
      if (f === 'method') btn.classList.toggle('active', state.method === v);
    });

    const resetBtn = document.getElementById('resetFiltersBtn');
    if (resetBtn) resetBtn.hidden = !hasActiveFilters();

    // Product summary bar
    const totalProdCount = state.includeTags.length + state.excludeTags.length;
    const prodBtn = document.getElementById('openProductsBtn');
    const prodBadge = document.getElementById('productsBadge');
    const prodSub = document.getElementById('productsSummary');

    if (prodBtn) prodBtn.classList.toggle('has-active', totalProdCount > 0);
    if (prodBadge) {
      prodBadge.hidden = totalProdCount === 0;
      prodBadge.textContent = String(totalProdCount);
    }

    if (prodSub) {
      if (totalProdCount === 0) {
        prodSub.textContent = 'Все разрешённые продукты';
      } else {
        const labelMap = Object.fromEntries(PRODUCT_CHIPS.map((c) => [c.tag, c.label]));
        const parts = [];
        if (state.includeTags.length) {
          parts.push('с: ' + state.includeTags.map((t) => labelMap[t] || t).join(', '));
        }
        if (state.excludeTags.length) {
          parts.push('без: ' + state.excludeTags.map((t) => labelMap[t] || t).join(', '));
        }
        prodSub.textContent = parts.join(' • ');
      }
    }

    document.getElementById('scaleLabel').textContent = daysWord(state.days);
    document.getElementById('portionHint').textContent = `Граммы на двоих ×${state.days}`;
  }

  function renderCatalog() {
    const filtered = getFilteredDishes();
    const grid = document.getElementById('dishGrid');
    const empty = document.getElementById('emptyState');

    document.getElementById('matchCount').textContent = String(filtered.length);
    document.getElementById('resultsHeading').textContent = `Подходящие блюда (${filtered.length})`;

    if (filtered.length === 0) {
      grid.innerHTML = '';
      empty.hidden = false;
    } else {
      empty.hidden = true;
      grid.innerHTML = filtered
        .map((dish) => {
          const inCartDays = state.cart[dish.id] || 0;
          const isInCart = inCartDays > 0;
          const mealBadgeClass = `badge-${dish.meal}`;
          const previewIngs = dish.ingredients
            .slice(0, 4)
            .map((ing) => {
              const total = (ing.d + ing.k) * state.days;
              return `${ing.name.split(' (')[0]} — ${fmtQty(total, ing.unit)}`;
            })
            .join(' · ');

          return `
            <article class="dish-card ${isInCart ? 'in-cart' : ''}" data-dish-id="${dish.id}">
              <div class="dish-meta-row">
                <span class="badge ${mealBadgeClass}">${MEAL_LABELS[dish.meal]}</span>
                <span class="badge ${dish.flavor === 'spiced' ? 'badge-spiced' : ''}">${FLAVOR_LABELS[dish.flavor]}</span>
                <span class="badge">${dish.time} мин</span>
                <span class="badge">${METHOD_LABELS[dish.method]}</span>
              </div>
              <h3 class="dish-title">${escHtml(dish.title)}</h3>
              <p class="dish-sub">${escHtml(dish.subtitle)}</p>
              <div class="dish-stats">
                <span class="dish-protein">Белок: <strong>${dish.proteinD} г</strong> Д · <strong>${dish.proteinK} г</strong> К</span>
                <span>~${dish.kcalD} / ${dish.kcalK} ккал</span>
              </div>
              <div class="dish-ing-preview">${escHtml(previewIngs)}</div>
              <div class="dish-actions">
                <button type="button" class="btn-card-recipe" data-action="recipe" data-id="${dish.id}">Рецепт</button>
                <button type="button" class="btn-card-cart ${isInCart ? 'active' : ''}" data-action="toggle-cart" data-id="${dish.id}">
                  ${isInCart ? `${CHECK_SVG}<span>В покупках (${inCartDays}д)</span>` : '+ В покупки'}
                </button>
              </div>
            </article>
          `;
        })
        .join('');
    }

    syncCartSummary();
  }

  function syncCartSummary() {
    const ids = Object.keys(state.cart).filter((id) => getDishById(id));
    const count = ids.length;
    document.getElementById('cartCount').textContent = String(count);
    document.getElementById('stickyCartPill').textContent = String(count);

    const stickyTitle = document.getElementById('stickyCartTitle');
    const stickySub = document.getElementById('stickyCartSub');
    if (count === 0) {
      stickyTitle.textContent = 'Список покупок пуст';
      stickySub.textContent = 'Нажми «+ В покупки» на нужных блюдах';
    } else {
      const names = ids.slice(0, 2).map((id) => getDishById(id).title.split(':')[0]);
      stickyTitle.textContent = `Выбрано ${dishesWord(count)}`;
      stickySub.textContent = count > 2 ? `${names.join(', ')} и ещё ${count - 2}` : names.join(', ');
    }

    const stickyBar = document.getElementById('stickyCartBar');
    if (tg && tg.MainButton && count > 0) {
      stickyBar.hidden = true;
    } else {
      stickyBar.hidden = false;
    }

    syncTelegramChrome();
  }

  // ---------- Cart actions ----------
  function toggleCartDish(dishId) {
    if (state.cart[dishId]) {
      delete state.cart[dishId];
      haptic('selection');
      showToast('Убрано из списка покупок');
    } else {
      state.cart[dishId] = state.days;
      haptic('success');
      showToast(`Добавлено (${daysWord(state.days)})`);
    }
    saveState();
    renderCatalog();
    if (state.activeRecipeId === dishId) {
      syncRecipeCartButton();
    }
  }

  // ---------- Modals ----------
  const MODAL_IDS = ['recipeModal', 'productsModal', 'cartModal'];

  function getTopOpenModal() {
    for (let i = MODAL_IDS.length - 1; i >= 0; i--) {
      const el = document.getElementById(MODAL_IDS[i]);
      if (el && !el.hidden) return el;
    }
    return null;
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const sheet = el.querySelector('.sheet');
    if (sheet) {
      sheet.classList.remove('dragging');
      sheet.style.transform = '';
    }
    el.style.backgroundColor = '';
    el.hidden = false;
    el.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (tg && typeof tg.disableVerticalSwipes === 'function') {
      try { tg.disableVerticalSwipes(); } catch (_) {}
    }
    syncTelegramChrome();
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    const sheet = el.querySelector('.sheet');
    if (sheet) {
      sheet.classList.remove('dragging');
      sheet.style.transform = '';
    }
    el.style.backgroundColor = '';
    el.hidden = true;
    el.setAttribute('aria-hidden', 'true');
    if (id === 'recipeModal') state.activeRecipeId = null;
    if (!getTopOpenModal()) {
      document.body.style.overflow = '';
      if (tg && typeof tg.enableVerticalSwipes === 'function') {
        try { tg.enableVerticalSwipes(); } catch (_) {}
      }
    }
    syncTelegramChrome();
  }

  function closeTopModal() {
    const top = getTopOpenModal();
    if (top) closeModal(top.id);
  }

  // ---------- Recipe Modal ----------
  function openRecipe(dishId) {
    const dish = getDishById(dishId);
    if (!dish) return;
    state.activeRecipeId = dishId;
    renderRecipeModal(dish);
    openModal('recipeModal');
    haptic('selection');
  }

  function renderRecipeModal(dish) {
    const days = state.days;
    const badgesEl = document.getElementById('recipeBadges');
    badgesEl.innerHTML = `
      <span class="badge badge-${dish.meal}">${MEAL_LABELS[dish.meal]}</span>
      <span class="badge">${FORMAT_LABELS[dish.format]}</span>
      <span class="badge ${dish.flavor === 'spiced' ? 'badge-spiced' : ''}">${FLAVOR_LABELS[dish.flavor]}</span>
      <span class="badge">${dish.time} мин · ${METHOD_LABELS[dish.method]}</span>
    `;

    document.getElementById('recipeTitle').textContent = dish.title;
    document.getElementById('recipeSubtitle').textContent = dish.subtitle;

    const macrosEl = document.getElementById('recipeMacros');
    macrosEl.innerHTML = `
      <div class="macro-box">Данил (1 день)<strong>${dish.proteinD} г белка · ~${dish.kcalD} ккал</strong></div>
      <div class="macro-box">Кристина (1 день)<strong>${dish.proteinK} г белка · ~${dish.kcalK} ккал</strong></div>
    `;

    document.querySelectorAll('#recipeDaysSeg .seg-btn').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.days) === days);
    });

    document.getElementById('recipeIngLabel').textContent = `на двоих (${daysWord(days)})`;
    const tbody = document.getElementById('recipeIngBody');
    tbody.innerHTML = dish.ingredients
      .map((ing) => {
        const dQty = ing.d * days;
        const kQty = ing.k * days;
        const total = dQty + kQty;
        return `
          <tr>
            <td>${escHtml(ing.name)}</td>
            <td>${escHtml(fmtQty(total, ing.unit))}</td>
            <td>${escHtml(`${fmtNum(dQty)} + ${fmtNum(kQty)} ${ing.unit}`)}</td>
          </tr>
        `;
      })
      .join('');

    const stepsEl = document.getElementById('recipeSteps');
    stepsEl.innerHTML = dish.steps.map((s) => `<li>${escHtml(s)}</li>`).join('');

    const tipEl = document.getElementById('recipeTip');
    if (dish.tip) {
      tipEl.hidden = false;
      tipEl.textContent = 'Совет: ' + dish.tip;
    } else {
      tipEl.hidden = true;
    }

    syncRecipeCartButton();
  }

  function syncRecipeCartButton() {
    const btn = document.getElementById('recipeToggleCartBtn');
    if (!btn || !state.activeRecipeId) return;
    const inCart = Boolean(state.cart[state.activeRecipeId]);
    btn.innerHTML = inCart
      ? `${CHECK_SVG}<span>В списке покупок (${state.cart[state.activeRecipeId]}д) — убрать</span>`
      : `+ Добавить в список покупок (${daysWord(state.days)})`;
  }

  function formatRecipeText(dish, days) {
    const lines = [
      `${dish.title}`,
      `${MEAL_LABELS[dish.meal]} · ${FLAVOR_LABELS[dish.flavor]} · ${dish.time} мин · ${METHOD_LABELS[dish.method]}`,
      `Порции на двоих на ${daysWord(days)} (Д: ${dish.proteinD} г белка / ~${dish.kcalD} ккал, К: ${dish.proteinK} г белка / ~${dish.kcalK} ккал в день)`,
      '',
      'Ингредиенты:'
    ];
    dish.ingredients.forEach((ing) => {
      const dQty = ing.d * days;
      const kQty = ing.k * days;
      const total = dQty + kQty;
      lines.push(`- ${ing.name}: ${fmtQty(total, ing.unit)} (Д ${fmtNum(dQty)} + К ${fmtNum(kQty)} ${ing.unit})`);
    });
    lines.push('', 'Приготовление:');
    dish.steps.forEach((step, idx) => {
      lines.push(`${idx + 1}. ${step}`);
    });
    if (dish.tip) {
      lines.push('', `Совет: ${dish.tip}`);
    }
    return lines.join('\n');
  }

  // ---------- Product Include/Exclude Modal ----------
  function renderProductsModal() {
    document.getElementById('incTabCount').textContent = String(state.includeTags.length);
    document.getElementById('excTabCount').textContent = String(state.excludeTags.length);

    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.mode === state.productTab);
    });

    const groups = [];
    PRODUCT_CHIPS.forEach((chip) => {
      let g = groups.find((x) => x.name === chip.group);
      if (!g) {
        g = { name: chip.group, items: [] };
        groups.push(g);
      }
      g.items.push(chip);
    });

    const body = document.getElementById('productsSheetBody');
    body.innerHTML = groups
      .map(
        (g) => `
        <div class="prod-group">
          <h3 class="prod-group-title">${escHtml(g.name)}</h3>
          <div class="prod-chips-wrap">
            ${g.items
              .map((chip) => {
                const isInc = state.includeTags.includes(chip.tag);
                const isExc = state.excludeTags.includes(chip.tag);
                let cls = 'prod-chip';
                if (isInc) cls += ' sel-include';
                if (isExc) cls += ' sel-exclude';
                const prefix = isInc ? '✓ ' : isExc ? '✕ ' : '';
                return `<button type="button" class="${cls}" data-tag="${chip.tag}">${prefix}${escHtml(chip.label)}</button>`;
              })
              .join('')}
          </div>
        </div>
      `
      )
      .join('');
  }

  // ---------- Shopping List Aggregation ----------
  function buildShoppingGroups() {
    const map = new Map();
    const selectedIds = Object.keys(state.cart).filter((id) => getDishById(id));

    selectedIds.forEach((id) => {
      const dish = getDishById(id);
      const mult = state.cart[id] || 1;
      dish.ingredients.forEach((ing) => {
        const aggKey = `${ing.key}__${ing.unit}`;
        const addQty = (ing.d + ing.k) * mult;
        if (!map.has(aggKey)) {
          map.set(aggKey, {
            itemKey: aggKey,
            name: ing.name,
            category: ing.category,
            qty: 0,
            unit: ing.unit
          });
        }
        map.get(aggKey).qty += addQty;
      });
    });

    if (state.includeBase) {
      BASE_BASKET.forEach((base) => {
        const aggKey = `${base.key}__${base.unit}`;
        if (!map.has(aggKey)) {
          map.set(aggKey, {
            itemKey: aggKey,
            name: base.name,
            category: base.category,
            qty: 0,
            unit: base.unit
          });
        }
        map.get(aggKey).qty += base.qty;
      });
    }

    const grouped = [];
    CATEGORIES.forEach((cat) => {
      const items = Array.from(map.values())
        .filter((i) => i.category === cat)
        .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
      if (items.length > 0) {
        grouped.push({ category: cat, items });
      }
    });

    return { selectedIds, grouped };
  }

  function renderCartModal() {
    const { selectedIds, grouped } = buildShoppingGroups();
    const dishesBox = document.getElementById('selectedDishesBox');
    const listWrap = document.getElementById('shoppingListWrap');
    const baseCheckbox = document.getElementById('includeBaseCheckbox');
    if (baseCheckbox) baseCheckbox.checked = state.includeBase;

    if (selectedIds.length === 0) {
      dishesBox.innerHTML = '<div class="cart-empty">Пока не выбрано ни одного блюда. Отметь нужные в каталоге — или используй базовую корзину ниже.</div>';
      document.getElementById('cartModalDesc').textContent = 'Выбери блюда в каталоге для расчёта продуктов';
    } else {
      document.getElementById('cartModalDesc').textContent = `Выбрано ${dishesWord(selectedIds.length)} • порции на двоих`;
      dishesBox.innerHTML = selectedIds
        .map((id) => {
          const dish = getDishById(id);
          const d = state.cart[id];
          return `
            <div class="cart-dish-row" data-cart-dish="${id}">
              <span class="cart-dish-name">${escHtml(dish.title)}</span>
              <div class="cart-dish-controls">
                ${[1, 2, 3]
                  .map(
                    (n) =>
                      `<button type="button" class="mini-day-btn ${d === n ? 'active' : ''}" data-cart-days="${n}" data-id="${id}">${n}д</button>`
                  )
                  .join('')}
                <button type="button" class="mini-remove-btn" data-cart-remove="${id}" aria-label="Убрать">×</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    if (grouped.length === 0) {
      listWrap.innerHTML = '<div class="cart-empty">Список пуст. Добавь блюда или включи базовую корзину.</div>';
      return;
    }

    listWrap.innerHTML = grouped
      .map(
        (g) => `
        <div class="shop-cat">
          <h3 class="shop-cat-title">${escHtml(g.category)}</h3>
          <div class="shop-items">
            ${g.items
              .map((item) => {
                const isChecked = Boolean(state.checkedItems[item.itemKey]);
                return `
                  <label class="shop-item ${isChecked ? 'checked' : ''}">
                    <span class="shop-item-left">
                      <input type="checkbox" data-item-key="${escHtml(item.itemKey)}" ${isChecked ? 'checked' : ''}>
                      <span class="shop-item-name">${escHtml(item.name)}</span>
                    </span>
                    <span class="shop-item-qty">${escHtml(fmtQty(item.qty, item.unit))}</span>
                  </label>
                `;
              })
              .join('')}
          </div>
        </div>
      `
      )
      .join('');
  }

  function formatShoppingListText() {
    const { selectedIds, grouped } = buildShoppingGroups();
    if (grouped.length === 0) return '';

    const lines = ['СПИСОК ПОКУПОК (на двоих: Д + К)', ''];
    if (selectedIds.length > 0) {
      lines.push('Выбранные блюда:');
      selectedIds.forEach((id) => {
        const dish = getDishById(id);
        lines.push(`• ${dish.title} (${daysWord(state.cart[id])})`);
      });
      lines.push('');
    }
    if (state.includeBase) {
      lines.push('+ Базовая недельная корзина (яйца, сыр, молоко Ca, протеин, йогурт, овсянка, масла, специи)', '');
    }

    let remainingCount = 0;
    grouped.forEach((g) => {
      const pending = g.items.filter((i) => !state.checkedItems[i.itemKey]);
      if (pending.length === 0) return;
      lines.push(`${g.category.toUpperCase()}:`);
      pending.forEach((item) => {
        remainingCount += 1;
        lines.push(`[ ] ${item.name} — ${fmtQty(item.qty, item.unit)}`);
      });
      lines.push('');
    });

    if (remainingCount === 0) {
      lines.push('Все пункты уже отмечены как купленные!');
    }
    return lines.join('\n').trim();
  }

  // ---------- Copy & Export ----------
  async function copyText(text, successMsg) {
    if (!text) {
      showToast('Нечего копировать');
      return;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      haptic('success');
      showToast(successMsg);
    } catch (_) {
      showToast('Не удалось скопировать в буфер');
    }
  }

  async function shareText(title, text) {
    if (!text) {
      showToast('Нечего отправлять');
      return;
    }
    if (tg && typeof tg.openTelegramLink === 'function' && tg.initData && text.length <= 3500) {
      try {
        tg.openTelegramLink('https://t.me/share/url?url=&text=' + encodeURIComponent(text));
        haptic('success');
        return;
      } catch (_) {}
    }
    if (navigator.share) {
      try {
        await navigator.share({ title, text });
        haptic('success');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    if (text.length <= 3500) {
      try {
        window.open('https://t.me/share/url?url=&text=' + encodeURIComponent(text), '_blank', 'noopener');
      } catch (_) {}
      await copyText(text, 'Открыта отправка в Telegram (и скопировано)');
      return;
    }
    await copyText(text, 'Список скопирован — вставь в чат');
  }

  // ---------- Event Binding ----------
  function bindEvents() {
    document.getElementById('themeToggle').addEventListener('click', function () {
      const current = resolveTheme();
      state.theme = current === 'dark' ? 'light' : 'dark';
      saveState();
      applyTheme();
      haptic('selection');
    });

    const searchInput = document.getElementById('searchInput');
    searchInput.addEventListener('input', function (e) {
      state.search = e.target.value;
      syncControlsUI();
      renderCatalog();
    });

    document.getElementById('searchClear').addEventListener('click', function () {
      state.search = '';
      searchInput.value = '';
      syncControlsUI();
      renderCatalog();
      searchInput.focus();
    });

    document.getElementById('randomBtn').addEventListener('click', function () {
      const filtered = getFilteredDishes();
      if (filtered.length === 0) {
        showToast('Нет подходящих блюд');
        return;
      }
      const pick = filtered[Math.floor(Math.random() * filtered.length)];
      openRecipe(pick.id);
    });

    document.getElementById('resetFiltersBtn').addEventListener('click', function () {
      resetFilters();
      haptic('selection');
    });

    document.getElementById('emptyResetBtn').addEventListener('click', function () {
      resetFilters();
      haptic('selection');
    });

    document.getElementById('mealFilter').addEventListener('click', function (e) {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      state.meal = btn.dataset.value;
      if (state.meal === 'salad') state.format = 'all';
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('formatFilter').addEventListener('click', function (e) {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      state.format = btn.dataset.value;
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('flavorFilter').addEventListener('click', function (e) {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.flavor = btn.dataset.value;
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('daysFilter').addEventListener('click', function (e) {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.days = Number(btn.dataset.days);
      saveState();
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('extraFilter').addEventListener('click', function (e) {
      const btn = e.target.closest('.chip');
      if (!btn) return;
      const f = btn.dataset.filter;
      const v = btn.dataset.value;
      if (f === 'time') {
        state.time = state.time === v ? 'all' : v;
      } else if (f === 'method') {
        state.method = state.method === v ? 'all' : v;
      }
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('dishGrid').addEventListener('click', function (e) {
      const btn = e.target.closest('button[data-action]');
      if (btn) {
        const id = btn.dataset.id;
        if (btn.dataset.action === 'recipe') openRecipe(id);
        else if (btn.dataset.action === 'toggle-cart') toggleCartDish(id);
        return;
      }
      const card = e.target.closest('.dish-card');
      if (card) openRecipe(card.dataset.dishId);
    });

    // Recipe Modal events
    document.getElementById('recipeDaysSeg').addEventListener('click', function (e) {
      const btn = e.target.closest('.seg-btn');
      if (!btn || !state.activeRecipeId) return;
      state.days = Number(btn.dataset.days);
      saveState();
      syncControlsUI();
      renderCatalog();
      const dish = getDishById(state.activeRecipeId);
      if (dish) renderRecipeModal(dish);
      haptic('selection');
    });

    document.getElementById('recipeToggleCartBtn').addEventListener('click', function () {
      if (state.activeRecipeId) toggleCartDish(state.activeRecipeId);
    });

    document.getElementById('copyRecipeBtn').addEventListener('click', function () {
      const dish = getDishById(state.activeRecipeId);
      if (!dish) return;
      copyText(formatRecipeText(dish, state.days), 'Рецепт скопирован');
    });

    document.getElementById('shareRecipeBtn').addEventListener('click', function () {
      const dish = getDishById(state.activeRecipeId);
      if (!dish) return;
      shareText(dish.title, formatRecipeText(dish, state.days));
    });

    // Products Modal events
    document.getElementById('openProductsBtn').addEventListener('click', function () {
      renderProductsModal();
      openModal('productsModal');
      haptic('selection');
    });

    document.querySelectorAll('.mode-tab').forEach((tab) => {
      tab.addEventListener('click', function () {
        state.productTab = tab.dataset.mode;
        renderProductsModal();
        haptic('selection');
      });
    });

    document.getElementById('productsSheetBody').addEventListener('click', function (e) {
      const chip = e.target.closest('.prod-chip');
      if (!chip) return;
      const tag = chip.dataset.tag;
      if (state.productTab === 'include') {
        state.excludeTags = state.excludeTags.filter((t) => t !== tag);
        if (state.includeTags.includes(tag)) {
          state.includeTags = state.includeTags.filter((t) => t !== tag);
        } else {
          state.includeTags.push(tag);
        }
      } else {
        state.includeTags = state.includeTags.filter((t) => t !== tag);
        if (state.excludeTags.includes(tag)) {
          state.excludeTags = state.excludeTags.filter((t) => t !== tag);
        } else {
          state.excludeTags.push(tag);
        }
      }
      renderProductsModal();
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('clearProductsBtn').addEventListener('click', function () {
      state.includeTags = [];
      state.excludeTags = [];
      renderProductsModal();
      syncControlsUI();
      renderCatalog();
      haptic('selection');
    });

    document.getElementById('applyProductsBtn').addEventListener('click', function () {
      closeModal('productsModal');
    });

    // Cart Modal events
    document.getElementById('openCartBtn').addEventListener('click', function () {
      renderCartModal();
      openModal('cartModal');
      haptic('selection');
    });

    document.getElementById('selectedDishesBox').addEventListener('click', function (e) {
      const dayBtn = e.target.closest('button[data-cart-days]');
      if (dayBtn) {
        const id = dayBtn.dataset.id;
        state.cart[id] = Number(dayBtn.dataset.cartDays);
        saveState();
        renderCartModal();
        renderCatalog();
        haptic('selection');
        return;
      }
      const remBtn = e.target.closest('button[data-cart-remove]');
      if (remBtn) {
        delete state.cart[remBtn.dataset.cartRemove];
        saveState();
        renderCartModal();
        renderCatalog();
        haptic('selection');
      }
    });

    document.getElementById('includeBaseCheckbox').addEventListener('change', function (e) {
      state.includeBase = e.target.checked;
      saveState();
      renderCartModal();
      haptic('selection');
    });

    document.getElementById('shoppingListWrap').addEventListener('change', function (e) {
      const cb = e.target.closest('input[type="checkbox"][data-item-key]');
      if (!cb) return;
      const key = cb.dataset.itemKey;
      if (cb.checked) state.checkedItems[key] = true;
      else delete state.checkedItems[key];
      saveState();
      cb.closest('.shop-item').classList.toggle('checked', cb.checked);
      haptic('selection');
    });

    document.getElementById('shareListBtn').addEventListener('click', function () {
      shareText('Список покупок', formatShoppingListText());
    });

    document.getElementById('copyListBtn').addEventListener('click', function () {
      copyText(formatShoppingListText(), 'Список покупок скопирован');
    });

    document.getElementById('resetChecksBtn').addEventListener('click', function () {
      state.checkedItems = {};
      saveState();
      renderCartModal();
      showToast('Галочки сброшены');
    });

    document.getElementById('clearCartBtn').addEventListener('click', function () {
      state.cart = {};
      saveState();
      renderCartModal();
      renderCatalog();
      showToast('Выбор блюд очищен');
    });

    // Global modal closing
    document.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', function () {
        closeModal(btn.dataset.close);
      });
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeTopModal();
    });

    // Swipe-to-dismiss on modal handle & header
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      const sheet = backdrop.querySelector('.sheet');
      const handle = backdrop.querySelector('.sheet-handle');
      const header = backdrop.querySelector('.sheet-header');
      if (!sheet) return;

      let startY = 0;
      let lastY = 0;
      let startTime = 0;
      let active = false;

      function startDrag(clientY, target) {
        if (target && target.closest('.btn-close')) return;
        active = true;
        startY = clientY;
        lastY = clientY;
        startTime = Date.now();
        sheet.classList.add('dragging');
      }

      function moveDrag(clientY, ev) {
        if (!active) return;
        const dy = Math.max(0, clientY - startY);
        lastY = clientY;
        if (dy > 0 && ev && ev.cancelable) ev.preventDefault();
        sheet.style.transform = `translateY(${dy}px)`;
        const ratio = Math.max(0.08, 0.48 - (dy / 450) * 0.4);
        backdrop.style.backgroundColor = `rgba(14, 20, 17, ${ratio.toFixed(3)})`;
      }

      function endDrag() {
        if (!active) return;
        active = false;
        sheet.classList.remove('dragging');
        const dy = Math.max(0, lastY - startY);
        const dt = Math.max(1, Date.now() - startTime);
        const velocity = dy / dt;

        if (dy > 75 || (velocity > 0.45 && dy > 30)) {
          sheet.style.transform = 'translateY(100%)';
          haptic('selection');
          setTimeout(() => closeModal(backdrop.id), 160);
        } else {
          sheet.style.transform = '';
          backdrop.style.backgroundColor = '';
        }
      }

      [handle, header].forEach((zone) => {
        if (!zone) return;
        zone.addEventListener('touchstart', (e) => {
          if (e.touches && e.touches[0]) startDrag(e.touches[0].clientY, e.target);
        }, { passive: true });
        zone.addEventListener('touchmove', (e) => {
          if (e.touches && e.touches[0]) moveDrag(e.touches[0].clientY, e);
        }, { passive: false });
        zone.addEventListener('touchend', endDrag);
        zone.addEventListener('touchcancel', endDrag);
      });

      if (handle) {
        handle.addEventListener('mousedown', (e) => {
          startDrag(e.clientY, e.target);
          const onMove = (ev) => moveDrag(ev.clientY, ev);
          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            endDrag();
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      }
    });
  }

  // Expose minimal debug hooks for automated verification if needed
  window.__MEAL_CALC__ = {
    getState: () => state,
    getFilteredDishes,
    formatShoppingListText,
    formatRecipeText
  };

  function syncMealCounts() {
    const counts = {
      all: DISHES.length,
      lunch: DISHES.filter((d) => d.meal === 'lunch').length,
      dinner: DISHES.filter((d) => d.meal === 'dinner').length,
      salad: DISHES.filter((d) => d.meal === 'salad').length
    };
    const labels = {
      all: 'Все',
      lunch: 'Обед',
      dinner: 'Ужин',
      salad: 'Салат'
    };
    document.querySelectorAll('#mealFilter .chip').forEach((btn) => {
      const val = btn.dataset.value;
      if (counts[val] !== undefined) {
        btn.textContent = `${labels[val]} (${counts[val]})`;
      }
    });
  }

  loadState();
  applyTheme();
  initTelegram();
  bindEvents();
  syncMealCounts();
  syncControlsUI();
  renderCatalog();
})();
