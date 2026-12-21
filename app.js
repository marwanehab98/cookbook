// =========================================================================
// 1. EXTERNAL DATA BINDINGS (Loaded from ./data/*.json)
// =========================================================================
let RECIPES = [];
let SMARTPOT_PRESETS = [];
let TROUBLESHOOT_TOPICS = {};
let SOURCES_REGISTRY = [];
const STORAGE_KEY = `nutricook_smartpot2_cookbook_v1`;

function parseGvizTable(rawText) {
  const start = rawText.indexOf(`{`);
  const end = rawText.lastIndexOf(`}`);
  if (start === -1 || end === -1 || end <= start) return [];
  const payload = JSON.parse(rawText.slice(start, end + 1));
  const table = payload && payload.table;
  if (!table || !Array.isArray(table.cols) || !Array.isArray(table.rows)) return [];
  let headers = table.cols.map(function (c) { return String((c && c.label) || ``).trim(); });
  let startRow = 0;
  if (headers.every(function (h) { return !h; }) && table.rows.length > 0) {
    headers = (table.rows[0].c || []).map(function (cell) {
      return cell && cell.v != null ? String(cell.v).trim() : ``;
    });
    startRow = 1;
  }
  const records = [];
  for (let i = startRow; i < table.rows.length; i++) {
    const cells = (table.rows[i] && table.rows[i].c) || [];
    const obj = {};
    let hasValue = false;
    for (let j = 0; j < headers.length; j++) {
      const key = headers[j];
      if (!key) continue;
      const cell = cells[j];
      const val = cell && cell.v != null ? String(cell.v).trim() : ``;
      if (val) hasValue = true;
      obj[key] = val;
    }
    if (hasValue) records.push(obj);
  }
  return records;
}

async function fetchSheetTab(sheetId, tabName) {
  const url = `https://docs.google.com/spreadsheets/d/` + encodeURIComponent(sheetId)
    + `/gviz/tq?tqx=out:json&sheet=` + encodeURIComponent(tabName);
  const res = await fetch(url, { cache: `no-cache` });
  if (!res.ok) return [];
  const text = await res.text();
  return parseGvizTable(text);
}

function mergeById(baseList, remoteList) {
  const result = Array.isArray(baseList) ? baseList.slice() : [];
  const indexById = new Map();
  result.forEach(function (item, idx) {
    if (item && item.id) indexById.set(item.id, idx);
  });
  (remoteList || []).forEach(function (item) {
    if (!item || !item.id) return;
    if (indexById.has(item.id)) {
      result[indexById.get(item.id)] = item;
    } else {
      indexById.set(item.id, result.length);
      result.push(item);
    }
  });
  return result;
}

async function loadCookbookData() {
  const cfg = (typeof window !== `undefined` && window.__COOKBOOK_CONFIG__) || {};
  const sheetId = typeof cfg.sheetId === `string` ? cfg.sheetId.trim() : ``;

  const [recipesRes, hardwareRes, sourcesRes, sheetRecipesRows, sheetSourcesRows] = await Promise.all([
    fetch(`./data/recipes.json`, { cache: `no-cache` }),
    fetch(`./data/hardware.json`, { cache: `no-cache` }),
    fetch(`./data/sources.json`, { cache: `no-cache` }).catch(function () { return null; }),
    sheetId ? fetchSheetTab(sheetId, `Recipes`).catch(function () { return []; }) : Promise.resolve([]),
    sheetId ? fetchSheetTab(sheetId, `Sources`).catch(function () { return []; }) : Promise.resolve([])
  ]);
  if (!recipesRes.ok || !hardwareRes.ok) {
    throw new Error(`HTTP error loading cookbook data (${recipesRes.status}, ${hardwareRes.status})`);
  }
  const baseRecipes = await recipesRes.json();
  const hardwareData = await hardwareRes.json();
  const baseSources = (sourcesRes && sourcesRes.ok) ? await sourcesRes.json() : [];

  const remoteRecipes = [];
  (sheetRecipesRows || []).forEach(function (row) {
    if (!row || !row.recipe_json) return;
    try {
      const parsed = JSON.parse(row.recipe_json);
      if (parsed && parsed.id && parsed.title) remoteRecipes.push(parsed);
    } catch (err) {
      console.warn(`Skipping invalid recipe_json row in Google Sheet:`, row.id || err);
    }
  });

  const remoteSources = (sheetSourcesRows || []).filter(function (row) {
    return row && row.id && row.label && row.url;
  }).map(function (row) {
    return {
      id: row.id,
      label: row.label,
      url: row.url,
      type: row.type || `recipe`
    };
  });

  RECIPES = mergeById(Array.isArray(baseRecipes) ? baseRecipes : [], remoteRecipes);
  SMARTPOT_PRESETS = (hardwareData && Array.isArray(hardwareData.presets)) ? hardwareData.presets : [];
  TROUBLESHOOT_TOPICS = (hardwareData && hardwareData.troubleshootTopics && typeof hardwareData.troubleshootTopics === `object`)
    ? hardwareData.troubleshootTopics
    : {};
  SOURCES_REGISTRY = mergeById(Array.isArray(baseSources) ? baseSources : [], remoteSources);
}

// =========================================================================
// 2. PERSISTENT APPLICATION STATE
// =========================================================================
let appState = {
  potSize: `6L`,
  categoryFilter: `all`,
  searchQuery: ``,
  activeRecipeId: `one-pot-spaghetti`,
  activeVariationId: `classic-browned`,
  isFrozen: false,
  scale: 1,
  swaps: {},           // { recipeId: { ingredientId: swapId } }
  completedSteps: {},  // { "recipeId:variationId": [stepIndex, ...] }
  activePhaseIdx: 0,
  troubleshootTopic: `burn`,
  selectedPresetId: `pressure-cook`,
  marketItems: []      // [{ id, name, qty, recipeTitle, swapNote, checked }]
};

// Timer state (runtime)
let timerState = {
  totalSeconds: 360,
  remainingSeconds: 360,
  running: false,
  soundOn: true,
  phaseLabel: `Pressure`,
  intervalId: null
};

// =========================================================================
// 3. STATE PERSISTENCE HELPERS (localStorage + optional gemini_notebook_shim_api)
// =========================================================================
async function saveAppState() {
  try {
    if (window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appState));
    }
  } catch (err) {
    // Non-blocking fallback (e.g. private browsing or restricted iframe)
  }
  try {
    if (window.notebookAppApi && typeof window.notebookAppApi.setAppState === `function`) {
      await window.notebookAppApi.setAppState(appState);
    }
  } catch (err) {
    // Non-blocking fallback
  }
}

async function loadAppState() {
  let saved = null;
  try {
    if (window.localStorage) {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === `object` && !Array.isArray(parsed)) {
          saved = parsed;
        }
      }
    }
  } catch (err) {
    // Ignore storage read/parse errors and check fallback
  }
  if (!saved) {
    try {
      if (window.notebookAppApi && typeof window.notebookAppApi.getAppState === `function`) {
        const shimSaved = await window.notebookAppApi.getAppState();
        if (shimSaved && typeof shimSaved === `object` && !Array.isArray(shimSaved)) {
          saved = shimSaved;
        }
      }
    } catch (err) {
      // Proceed with defaults
    }
  }
  if (saved) {
    appState = Object.assign({}, appState, saved);
  }
  if (!Array.isArray(appState.marketItems)) appState.marketItems = [];
  if (!appState.swaps || typeof appState.swaps !== `object` || Array.isArray(appState.swaps)) appState.swaps = {};
  if (!appState.completedSteps || typeof appState.completedSteps !== `object` || Array.isArray(appState.completedSteps)) appState.completedSteps = {};
}

// =========================================================================
// 4. UTILITY FORMATTING & LOOKUP
// =========================================================================
function getRecipeById(id) {
  return RECIPES.find(function (r) { return r.id === id; }) || RECIPES[0] || null;
}

function getActiveVariation(recipe) {
  if (!recipe) return null;
  return recipe.variations.find(function (v) { return v.id === appState.activeVariationId; }) || recipe.variations[0] || null;
}

function formatCulinaryQuantity(val) {
  if (typeof val !== `number` || isNaN(val)) return String(val);
  const rounded = Math.round(val * 8) / 8;
  const whole = Math.floor(rounded);
  const frac = rounded - whole;
  const fracMap = {
    0: ``,
    0.125: `⅛`,
    0.25: `¼`,
    0.375: `⅜`,
    0.5: `½`,
    0.625: `⅝`,
    0.75: `¾`,
    0.875: `⅞`
  };
  // Check closest standard kitchen fraction (including 1/3 and 2/3)
  const thirdCheck = Math.round((val - whole) * 3) / 3;
  let fracStr = fracMap[frac] !== undefined ? fracMap[frac] : ``;
  if (Math.abs((val - whole) - 1 / 3) < 0.05) fracStr = `⅓`;
  else if (Math.abs((val - whole) - 2 / 3) < 0.05) fracStr = `⅔`;

  if (whole === 0 && !fracStr) return val.toFixed(2).replace(/\.?0+$/, ``);
  if (whole === 0) return fracStr;
  return fracStr ? `${whole} ${fracStr}` : `${whole}`;
}

function showStatusBanner(msg) {
  const banner = document.getElementById(`global-status-banner`);
  const textEl = document.getElementById(`global-status-text`);
  if (!banner || !textEl) return;
  textEl.textContent = msg;
  banner.classList.add(`is-visible`);
}

function hideStatusBanner() {
  const banner = document.getElementById(`global-status-banner`);
  if (banner) banner.classList.remove(`is-visible`);
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === `function`) {
    window.lucide.createIcons();
  }
}

function sanitizeExternalUrl(rawUrl) {
  if (typeof rawUrl !== `string` || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === `http:` || parsed.protocol === `https:`) {
      return parsed.href;
    }
  } catch (err) {
    // Reject invalid or non-HTTP(S) URLs
  }
  return null;
}

function populateRecipeSources(containerEl, recipe, includePrefix) {
  if (!containerEl || !recipe) return;
  containerEl.textContent = ``;
  containerEl.classList.add(`source-links-wrap`);

  if (includePrefix) {
    const prefix = document.createElement(`span`);
    prefix.className = `mono-label`;
    prefix.textContent = `Original Source:`;
    containerEl.appendChild(prefix);
  }

  const entries = Array.isArray(recipe.sources) && recipe.sources.length > 0
    ? recipe.sources
    : (recipe.source ? [{ label: recipe.source }] : []);

  entries.forEach(function (src) {
    if (!src || !src.label) return;
    const safeHref = sanitizeExternalUrl(src.url);
    if (safeHref) {
      const link = document.createElement(`a`);
      link.className = `source-link`;
      link.href = safeHref;
      link.target = `_blank`;
      link.rel = `noopener noreferrer`;
      link.setAttribute(`aria-label`, `${src.label} — original source for ${recipe.title} (opens in new tab)`);
      const labelSpan = document.createElement(`span`);
      labelSpan.textContent = src.label;
      const arrowSpan = document.createElement(`span`);
      arrowSpan.setAttribute(`aria-hidden`, `true`);
      arrowSpan.textContent = `↗`;
      link.appendChild(labelSpan);
      link.appendChild(arrowSpan);
      containerEl.appendChild(link);
    } else {
      const tag = document.createElement(`span`);
      tag.className = `mono-label`;
      tag.style.textTransform = `none`;
      tag.style.letterSpacing = `0`;
      tag.textContent = src.label;
      containerEl.appendChild(tag);
    }
  });
}

function renderSourcesFooter() {
  const wrap = document.getElementById(`sources-directory-wrap`);
  if (!wrap) return;
  wrap.textContent = ``;

  const seenUrls = new Set();
  const combined = [];

  SOURCES_REGISTRY.forEach(function (item) {
    if (!item || !item.label) return;
    const safeHref = sanitizeExternalUrl(item.url);
    if (safeHref) {
      if (seenUrls.has(safeHref)) return;
      seenUrls.add(safeHref);
      combined.push({ label: item.label, url: safeHref });
    }
  });

  RECIPES.forEach(function (r) {
    if (!Array.isArray(r.sources)) return;
    r.sources.forEach(function (src) {
      if (!src || !src.label) return;
      const safeHref = sanitizeExternalUrl(src.url);
      if (safeHref && !seenUrls.has(safeHref)) {
        seenUrls.add(safeHref);
        combined.push({ label: `${src.label} (${r.title})`, url: safeHref });
      }
    });
  });

  if (combined.length === 0) return;

  const list = document.createElement(`ul`);
  list.className = `sources-directory`;
  list.setAttribute(`role`, `list`);

  combined.forEach(function (entry) {
    const li = document.createElement(`li`);
    const link = document.createElement(`a`);
    link.className = `source-link`;
    link.href = entry.url;
    link.target = `_blank`;
    link.rel = `noopener noreferrer`;
    const labelSpan = document.createElement(`span`);
    labelSpan.textContent = entry.label;
    const arrowSpan = document.createElement(`span`);
    arrowSpan.setAttribute(`aria-hidden`, `true`);
    arrowSpan.textContent = `↗`;
    link.appendChild(labelSpan);
    link.appendChild(arrowSpan);
    li.appendChild(link);
    list.appendChild(li);
  });

  wrap.appendChild(list);
}

// =========================================================================
// 5. RECIPE BROWSER RENDER & FILTERS
// =========================================================================
function setCategoryFilter(cat) {
  appState.categoryFilter = cat;
  const btns = document.querySelectorAll(`#category-filters .pill-btn`);
  const order = [`all`, `pasta-grains`, `meats-stews`, `eggs-express`, `setup`];
  btns.forEach(function (btn, idx) {
    if (order[idx] === cat) btn.classList.add(`is-active`);
    else btn.classList.remove(`is-active`);
  });
  renderRecipeGrid();
  saveAppState();
}

function setSearchQuery(q) {
  appState.searchQuery = (q || ``).trim().toLowerCase();
  renderRecipeGrid();
}

function renderRecipeGrid() {
  const grid = document.getElementById(`recipe-card-grid`);
  if (!grid) return;

  const filtered = RECIPES.filter(function (r) {
    const catMatch = appState.categoryFilter === `all` || r.category === appState.categoryFilter;
    if (!catMatch) return false;
    if (!appState.searchQuery) return true;
    const extraSources = Array.isArray(r.sources)
      ? r.sources.map(function (s) { return `${s.label || ``} ${s.url || ``}`; }).join(` `)
      : ``;
    const hay = `${r.title} ${r.summary} ${r.source} ${extraSources} ${r.ingredients.map(function (i) { return i.name; }).join(` `)}`.toLowerCase();
    return hay.indexOf(appState.searchQuery) !== -1;
  });

  if (filtered.length === 0) {
    grid.innerHTML = `<div class="card"><span class="kicker">No Matching Recipes</span><p>No dishes matched "${appState.searchQuery}". Clear the search box or choose All Categories to view all ${RECIPES.length} Nutricook recipes.</p><div><button type="button" class="btn btn-secondary btn-sm" onclick="clearRecipeFilters()">Reset Filters</button></div></div>`;
    return;
  }

  grid.innerHTML = filtered.map(function (r) {
    const isActive = r.id === appState.activeRecipeId;
    const primaryVar = r.variations[0];
    const servesLabel = r.baseServings === 1 ? `Calibration` : `Serves ${r.baseServings}`;
    return `
      <article class="card is-interactive ${isActive ? `is-leaf-highlight` : ``}">
        <div style="display: flex; justify-content: space-between; align-items: center; gap: var(--space-sm);">
          <span class="kicker">${r.categoryLabel}</span>
          <span class="mono-label">${servesLabel}</span>
        </div>
        <h3>${r.title}</h3>
        <p>${r.summary}</p>
        <div style="display: flex; flex-wrap: wrap; gap: var(--space-xs);">
          <span class="badge badge-ochre">${primaryVar.program} · ${primaryVar.cookMinutes}m</span>
          <span class="badge badge-neutral">${r.variations.length} variation${r.variations.length > 1 ? `s` : ``}</span>
        </div>
        <div class="recipe-card-sources" data-recipe-sources="${r.id}"></div>
        <div class="recipe-card-meta">
          <button type="button" class="btn btn-sm ${isActive ? `btn-primary` : `btn-secondary`}" style="width: 100%;" onclick="selectRecipe('${r.id}')">
            ${isActive ? `Active in Workbench` : `Open in Workbench`}
          </button>
        </div>
      </article>
    `;
  }).join(``);

  filtered.forEach(function (r) {
    const srcWrap = grid.querySelector(`[data-recipe-sources="${r.id}"]`);
    if (srcWrap) populateRecipeSources(srcWrap, r, false);
  });
}

function clearRecipeFilters() {
  appState.searchQuery = ``;
  const input = document.getElementById(`recipe-search-input`);
  if (input) input.value = ``;
  setCategoryFilter(`all`);
}

function selectRecipe(id) {
  const recipe = getRecipeById(id);
  appState.activeRecipeId = recipe.id;
  appState.activeVariationId = recipe.variations[0].id;
  appState.scale = 1;
  appState.isFrozen = false;
  appState.activePhaseIdx = 0;
  renderRecipeGrid();
  renderWorkbench();
  saveAppState();
  const wb = document.getElementById(`section-workbench`);
  if (wb) wb.scrollIntoView({ behavior: `smooth`, block: `start` });
}

// =========================================================================
// 6. WORKBENCH: VARIATION, FROZEN, SCALING, SWAPS, TIMERS & STEPS
// =========================================================================
function setPotSize(size) {
  appState.potSize = size === `8L` ? `8L` : `6L`;
  const b6 = document.getElementById(`pot-btn-6L`);
  const b8 = document.getElementById(`pot-btn-8L`);
  if (b6) b6.classList.toggle(`is-active`, appState.potSize === `6L`);
  if (b8) b8.classList.toggle(`is-active`, appState.potSize === `8L`);
  renderWorkbench();
  saveAppState();
}

function setVariation(varId) {
  appState.activeVariationId = varId;
  appState.activePhaseIdx = 0;
  renderWorkbench();
  saveAppState();
}

function setFrozenState(frozen) {
  appState.isFrozen = Boolean(frozen);
  renderWorkbench();
  saveAppState();
}

function setScalePreset(val) {
  const num = parseFloat(val);
  if (isNaN(num)) return;
  appState.scale = Math.max(0.5, Math.min(3, num));
  const slider = document.getElementById(`wb-scale-slider`);
  const numberInput = document.getElementById(`wb-scale-number`);
  if (slider) slider.value = appState.scale;
  if (numberInput) numberInput.value = appState.scale;
  renderWorkbenchDynamicParts();
  saveAppState();
}

function syncScaleFromSlider(val) {
  const num = parseFloat(val);
  if (isNaN(num)) return;
  appState.scale = Math.max(0.5, Math.min(3, num));
  const numberInput = document.getElementById(`wb-scale-number`);
  if (numberInput) numberInput.value = appState.scale;
  renderWorkbenchDynamicParts();
  saveAppState();
}

function syncScaleFromNumber(val) {
  const num = parseFloat(val);
  if (isNaN(num)) return;
  const clamped = Math.max(0.5, Math.min(3, num));
  appState.scale = clamped;
  const slider = document.getElementById(`wb-scale-slider`);
  if (slider) slider.value = clamped;
  renderWorkbenchDynamicParts();
  saveAppState();
}

function setIngredientSwap(recipeId, ingId, swapId) {
  if (!appState.swaps[recipeId]) appState.swaps[recipeId] = {};
  if (swapId === ingId) {
    delete appState.swaps[recipeId][ingId];
  } else {
    appState.swaps[recipeId][ingId] = swapId;
  }
  renderWorkbenchDynamicParts();
  saveAppState();
}

function resetIngredientSwaps() {
  delete appState.swaps[appState.activeRecipeId];
  renderWorkbenchDynamicParts();
  saveAppState();
  showStatusBanner(`Ingredient replacements reset to original recipe defaults.`);
}

function toggleStepComplete(stepIndex) {
  const key = `${appState.activeRecipeId}:${appState.activeVariationId}`;
  if (!Array.isArray(appState.completedSteps[key])) appState.completedSteps[key] = [];
  const arr = appState.completedSteps[key];
  const pos = arr.indexOf(stepIndex);
  if (pos === -1) arr.push(stepIndex);
  else arr.splice(pos, 1);
  renderSteps();
  saveAppState();
}

function setActivePhase(idx, timerMin, label) {
  appState.activePhaseIdx = idx;
  renderCycleStrip();
  if (timerMin && timerMin > 0) {
    loadTimerMinutes(timerMin, label);
  }
  saveAppState();
}

function renderWorkbench() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const variation = getActiveVariation(recipe);
  if (!recipe || !variation) return;

  const catBadge = document.getElementById(`wb-category-badge`);
  const srcBadge = document.getElementById(`wb-source-badge`);
  const titleEl = document.getElementById(`wb-recipe-title`);
  const sumEl = document.getElementById(`wb-recipe-summary`);
  const potBadge = document.getElementById(`wb-pot-badge`);
  if (catBadge) catBadge.textContent = recipe.categoryLabel;
  if (srcBadge) populateRecipeSources(srcBadge, recipe, true);
  if (titleEl) titleEl.textContent = recipe.title;
  if (sumEl) sumEl.textContent = recipe.summary;
  if (potBadge) potBadge.textContent = `${appState.potSize} Pot`;

  // Variation pills
  const varContainer = document.getElementById(`wb-variation-pills`);
  if (varContainer) {
    varContainer.innerHTML = recipe.variations.map(function (v) {
      const active = v.id === variation.id;
      return `<button type="button" class="pill-btn ${active ? `is-active` : ``}" onclick="setVariation('${v.id}')">${v.label}</button>`;
    }).join(``);
  }

  // Thawed vs Frozen buttons
  const thawedBtn = document.getElementById(`state-btn-thawed`);
  const frozenBtn = document.getElementById(`state-btn-frozen`);
  const frozenNote = document.getElementById(`wb-frozen-note`);
  if (thawedBtn) thawedBtn.classList.toggle(`is-active`, !appState.isFrozen);
  if (frozenBtn) frozenBtn.classList.toggle(`is-active`, appState.isFrozen);
  if (frozenNote) {
    frozenNote.textContent = appState.isFrozen
      ? variation.frozenSummary
      : `Standard thawed/fresh timing active.`;
  }

  // Sync scale inputs
  const slider = document.getElementById(`wb-scale-slider`);
  const numberInput = document.getElementById(`wb-scale-number`);
  if (slider) slider.value = appState.scale;
  if (numberInput) numberInput.value = appState.scale;

  // Load default cook timer when switching recipe/variation
  loadTimerMinutes(variation.cookMinutes + (appState.isFrozen ? variation.frozenAdjustMin : 0), variation.program);

  renderWorkbenchDynamicParts();
  renderCycleStrip();
  renderTimerPresets();
  renderSteps();
  renderTroubleshootTopic();
  refreshIcons();
}

function renderWorkbenchDynamicParts() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const variation = getActiveVariation(recipe);
  if (!recipe || !variation) return;

  // Update Preset Readout (adjusting cookMinutes if frozen)
  const totalCookMin = variation.cookMinutes + (appState.isFrozen ? variation.frozenAdjustMin : 0);
  const specProg = document.getElementById(`wb-spec-program`);
  const specMode = document.getElementById(`wb-spec-mode`);
  const specValve = document.getElementById(`wb-spec-valve`);
  const specTime = document.getElementById(`wb-spec-time`);
  const specRel = document.getElementById(`wb-spec-release`);
  const specFill = document.getElementById(`wb-spec-fill`);

  if (specProg) specProg.textContent = variation.program;
  if (specMode) specMode.textContent = variation.mode;
  if (specValve) specValve.textContent = variation.valve;
  if (specTime) {
    specTime.textContent = appState.isFrozen && variation.frozenAdjustMin > 0
      ? `${totalCookMin} min (+${variation.frozenAdjustMin}m frozen)`
      : `${totalCookMin} min`;
  }
  if (specRel) specRel.textContent = variation.releaseMethod;
  if (specFill) specFill.textContent = recipe.fillRule;

  // Scale Presets showing exact people count
  const presetWrap = document.getElementById(`wb-scale-presets`);
  const peopleDisplay = document.getElementById(`wb-people-display`);
  const ingHeading = document.getElementById(`wb-ingredients-heading`);
  const scaledPeople = Math.max(1, Math.round(recipe.baseServings * appState.scale * 10) / 10);

  if (peopleDisplay) {
    peopleDisplay.textContent = recipe.baseServings === 1
      ? `${appState.scale}x Batch`
      : `${appState.scale}x (${scaledPeople} People)`;
  }
  if (ingHeading) {
    ingHeading.textContent = recipe.baseServings === 1
      ? `Test Run Water (${appState.scale}x)`
      : `Ingredients for ${scaledPeople} People (${appState.scale}x)`;
  }

  if (presetWrap) {
    const scales = [0.5, 1, 1.5, 2];
    presetWrap.innerHTML = scales.map(function (s) {
      const ppl = Math.max(1, Math.round(recipe.baseServings * s * 10) / 10);
      const lbl = recipe.baseServings === 1 ? `${s}x` : `${s}x (${ppl} People)`;
      const active = Math.abs(appState.scale - s) < 0.01;
      return `<button type="button" class="pill-btn ${active ? `is-active` : ``}" onclick="setScalePreset(${s})">${lbl}</button>`;
    }).join(``);
  }

  // Compute thin liquid check against 6L (1.5 cups) or 8L (2.0 cups)
  const minCups = appState.potSize === `8L` ? 2.0 : 1.5;
  let totalThinCups = 0;
  recipe.ingredients.forEach(function (ing) {
    if (ing.isLiquid && ing.liquidCups) {
      totalThinCups += ing.liquidCups * appState.scale;
    }
  });

  const guardEl = document.getElementById(`wb-liquid-guard`);
  if (guardEl) {
    if (variation.program === `Sauté`) {
      guardEl.className = `liquid-guard-box is-safe`;
      guardEl.innerHTML = `<i data-lucide="flame" aria-hidden="true"></i><span><strong>Open-Lid Sauté Mode:</strong> Non-pressure program. Never place or lock the lid while sautéing or frying.</span>`;
    } else if (totalThinCups >= minCups) {
      guardEl.className = `liquid-guard-box is-safe`;
      guardEl.innerHTML = `<i data-lucide="shield-check" aria-hidden="true"></i><span><strong>Pressurization Check Passed (${appState.potSize}):</strong> Scaled thin liquid is <strong>${formatCulinaryQuantity(totalThinCups)} cups</strong> (meets ${minCups} cup minimum).</span>`;
    } else {
      const deficit = Math.ceil((minCups - totalThinCups) * 4) / 4;
      guardEl.className = `liquid-guard-box is-warn`;
      guardEl.innerHTML = `<i data-lucide="alert-triangle" aria-hidden="true"></i><span><strong>Minimum Liquid Warning (${appState.potSize}):</strong> Scaled thin liquid is <strong>${formatCulinaryQuantity(totalThinCups)} cups</strong>. Add <strong>${formatCulinaryQuantity(deficit)} cup(s)</strong> water or broth to reach the ${minCups}-cup Smart Pot minimum and prevent a Burn notice.</span>`;
    }
  }

  // Render Ingredients with Swaps
  const activeSwaps = appState.swaps[recipe.id] || {};
  const hasAnySwaps = Object.keys(activeSwaps).length > 0;
  const resetSwapsBtn = document.getElementById(`wb-reset-swaps-btn`);
  if (resetSwapsBtn) resetSwapsBtn.style.display = hasAnySwaps ? `inline-flex` : `none`;

  const listEl = document.getElementById(`wb-ingredients-list`);
  if (listEl) {
    listEl.innerHTML = recipe.ingredients.map(function (ing) {
      const swapId = activeSwaps[ing.id];
      let displayName = ing.name;
      let displayUnit = ing.unit;
      let mult = 1;
      let isSwapped = false;

      if (swapId && ing.swaps && ing.swaps.length > 0) {
        const found = ing.swaps.find(function (sw) { return sw.id === swapId; });
        if (found && found.id !== ing.id) {
          displayName = found.name;
          if (found.unitOverride) displayUnit = found.unitOverride;
          mult = found.mult || 1;
          isSwapped = true;
        }
      }

      const scaledQty = formatCulinaryQuantity(ing.qty * appState.scale * mult);
      const swapControl = ing.swaps && ing.swaps.length > 0
        ? `<div class="ingredient-swap-bar no-print">
            <label for="swap-${recipe.id}-${ing.id}" class="field-label" style="margin-right: var(--space-xs);">Swap:</label>
            <select id="swap-${recipe.id}-${ing.id}" class="swap-select" onchange="setIngredientSwap('${recipe.id}', '${ing.id}', this.value)">
              ${ing.swaps.map(function (sw) {
                const sel = (swapId ? swapId === sw.id : sw.id === ing.id) ? `selected` : ``;
                return `<option value="${sw.id}" ${sel}>${sw.label}</option>`;
              }).join(``)}
            </select>
          </div>`
        : ``;

      return `
        <div class="ingredient-row ${isSwapped ? `is-swapped` : ``}">
          <div class="ingredient-main">
            <div>
              <span class="ingredient-qty tabular">${scaledQty} ${displayUnit}</span>
              <span>${displayName}</span>
              ${isSwapped ? `<span class="badge badge-ochre" style="margin-left: var(--space-xs);">Swapped</span>` : ``}
            </div>
            <button type="button" class="btn btn-sm btn-secondary no-print" onclick="addSingleIngredientToMarket('${ing.id}')" aria-label="Add ${displayName} to market list">+ List</button>
          </div>
          ${swapControl}
        </div>
      `;
    }).join(``);
  }
  refreshIcons();
}

function renderCycleStrip() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const variation = getActiveVariation(recipe);
  if (!recipe || !variation) return;
  const container = document.getElementById(`wb-cycle-cells`);
  if (!container) return;

  container.innerHTML = variation.phases.map(function (ph, idx) {
    const activeClass = idx === appState.activePhaseIdx ? `is-peak` : (ph.type === `prep` ? `is-prep` : ``);
    return `<button type="button" class="season-cell ${activeClass}" onclick="setActivePhase(${idx}, ${ph.timerMin}, '${ph.label}')">${idx + 1}. ${ph.label} (${ph.timerMin}m)</button>`;
  }).join(``);
}

function renderSteps() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const variation = getActiveVariation(recipe);
  if (!recipe || !variation) return;
  const key = `${recipe.id}:${variation.id}`;
  const doneArr = Array.isArray(appState.completedSteps[key]) ? appState.completedSteps[key] : [];

  const progBadge = document.getElementById(`wb-steps-progress`);
  if (progBadge) progBadge.textContent = `${doneArr.length} of ${variation.steps.length} done`;

  const listEl = document.getElementById(`wb-steps-list`);
  if (!listEl) return;

  listEl.innerHTML = variation.steps.map(function (st, idx) {
    const isDone = doneArr.indexOf(idx) !== -1;
    const bodyText = (appState.isFrozen && st.frozenText) ? st.frozenText : st.text;
    const frozenFlag = (appState.isFrozen && st.frozenText) ? `<span class="badge badge-danger">Frozen Adjustment</span>` : ``;
    const timerBtn = st.timerMin > 0
      ? `<button type="button" class="btn btn-sm btn-ochre no-print" onclick="loadTimerMinutes(${st.timerMin}, '${st.phase}')">Load ${st.timerMin}m Timer</button>`
      : ``;

    return `
      <div class="step-card ${isDone ? `is-complete` : ``}">
        <button type="button" class="step-check-btn" onclick="toggleStepComplete(${idx})" aria-pressed="${isDone}" aria-label="Mark step ${idx + 1} complete">
          ${isDone ? `✓` : idx + 1}
        </button>
        <div class="step-body">
          <div class="step-header-row">
            <div style="display: flex; flex-wrap: wrap; gap: var(--space-xs); align-items: center;">
              <span class="badge badge-neutral">${st.phase}</span>
              ${frozenFlag}
            </div>
            ${timerBtn}
          </div>
          <p>${bodyText}</p>
        </div>
      </div>
    `;
  }).join(``);
}

function setTroubleshootTopic(topicId) {
  appState.troubleshootTopic = topicId;
  const btns = document.querySelectorAll(`#troubleshoot-tabs .pill-btn`);
  const order = [`burn`, `deglaze`, `seal`, `release`];
  btns.forEach(function (btn, idx) {
    const isSel = order[idx] === topicId;
    btn.classList.toggle(`is-active`, isSel);
    btn.setAttribute(`aria-pressed`, String(isSel));
  });
  renderTroubleshootTopic();
  saveAppState();
}

function renderTroubleshootTopic() {
  const box = document.getElementById(`troubleshoot-content`);
  if (!box) return;
  const topic = TROUBLESHOOT_TOPICS[appState.troubleshootTopic] || TROUBLESHOOT_TOPICS.burn;
  if (!topic) return;
  box.innerHTML = `
    <h4>${topic.title}</h4>
    <ul style="margin: 0; padding-left: 1.15rem; display: grid; gap: var(--space-xs);">
      ${topic.steps.map(function (s) { return `<li>${s}</li>`; }).join(``)}
    </ul>
  `;
}

// =========================================================================
// 7. INTEGRATED TIMER WITH WEB AUDIO CHIME
// =========================================================================
function renderTimerPresets() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const variation = getActiveVariation(recipe);
  if (!recipe || !variation) return;
  const wrap = document.getElementById(`timer-preset-pills`);
  if (!wrap) return;

  wrap.innerHTML = variation.phases.filter(function (p) { return p.timerMin > 0; }).map(function (p) {
    const mins = (p.id === `cook` && appState.isFrozen) ? p.timerMin + variation.frozenAdjustMin : p.timerMin;
    return `<button type="button" class="pill-btn" onclick="loadTimerMinutes(${mins}, '${p.label}')">${p.label}: ${mins}m</button>`;
  }).join(``);
}

function loadTimerMinutes(mins, label) {
  stopTimerInterval();
  timerState.running = false;
  timerState.totalSeconds = Math.max(60, Math.round(mins * 60));
  timerState.remainingSeconds = timerState.totalSeconds;
  timerState.phaseLabel = label || `Cook Phase`;
  updateTimerDisplay();
}

function toggleTimer() {
  if (timerState.running) {
    stopTimerInterval();
    timerState.running = false;
  } else {
    if (timerState.remainingSeconds <= 0) {
      timerState.remainingSeconds = timerState.totalSeconds;
    }
    timerState.running = true;
    timerState.intervalId = setInterval(tickTimer, 1000);
  }
  updateTimerDisplay();
}

function stopTimerInterval() {
  if (timerState.intervalId !== null) {
    clearInterval(timerState.intervalId);
    timerState.intervalId = null;
  }
}

function tickTimer() {
  if (timerState.remainingSeconds > 0) {
    timerState.remainingSeconds -= 1;
    updateTimerDisplay();
  }
  if (timerState.remainingSeconds <= 0) {
    stopTimerInterval();
    timerState.running = false;
    updateTimerDisplay();
    playGentleChime();
    showStatusBanner(`Timer complete: ${timerState.phaseLabel} finished! Check float valve & venting instructions.`);
  }
}

function resetTimer() {
  stopTimerInterval();
  timerState.running = false;
  timerState.remainingSeconds = timerState.totalSeconds;
  updateTimerDisplay();
}

function adjustTimerSeconds(delta) {
  timerState.remainingSeconds = Math.max(0, timerState.remainingSeconds + delta);
  if (timerState.remainingSeconds > timerState.totalSeconds) {
    timerState.totalSeconds = timerState.remainingSeconds;
  }
  updateTimerDisplay();
}

function toggleTimerSound() {
  timerState.soundOn = !timerState.soundOn;
  const btn = document.getElementById(`timer-sound-btn`);
  if (btn) {
    btn.textContent = timerState.soundOn ? `Chime: On` : `Chime: Muted`;
    btn.setAttribute(`aria-pressed`, String(timerState.soundOn));
  }
}

function updateTimerDisplay() {
  const disp = document.getElementById(`timer-display`);
  const phaseEl = document.getElementById(`timer-phase-label`);
  const fill = document.getElementById(`timer-progress-fill`);
  const startLabel = document.getElementById(`timer-start-label`);

  const mins = Math.floor(timerState.remainingSeconds / 60);
  const secs = timerState.remainingSeconds % 60;
  const formatted = `${String(mins).padStart(2, `0`)}:${String(secs).padStart(2, `0`)}`;

  if (disp) {
    disp.textContent = formatted;
    disp.classList.toggle(`is-done`, timerState.remainingSeconds === 0);
  }
  if (phaseEl) phaseEl.textContent = timerState.phaseLabel;
  if (startLabel) startLabel.textContent = timerState.running ? `Pause` : `Start`;
  if (fill) {
    const pct = timerState.totalSeconds > 0
      ? Math.min(100, Math.max(0, ((timerState.totalSeconds - timerState.remainingSeconds) / timerState.totalSeconds) * 100))
      : 0;
    fill.style.width = `${pct}%`;
  }
}

function playGentleChime() {
  if (!timerState.soundOn) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99];
    notes.forEach(function (freq, i) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = `sine`;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, ctx.currentTime + i * 0.18);
      gain.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + i * 0.18 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.18);
      osc.stop(ctx.currentTime + i * 0.18 + 0.5);
    });
  } catch (e) {
    // Audio blocked in background
  }
}

// =========================================================================
// 8. PERSISTENT MARKET & PANTRY LIST
// =========================================================================
function buildScaledIngredientEntry(recipe, ing) {
  const activeSwaps = appState.swaps[recipe.id] || {};
  const swapId = activeSwaps[ing.id];
  let displayName = ing.name;
  let displayUnit = ing.unit;
  let mult = 1;
  let swapNote = ``;

  if (swapId && ing.swaps && ing.swaps.length > 0) {
    const found = ing.swaps.find(function (sw) { return sw.id === swapId; });
    if (found && found.id !== ing.id) {
      displayName = found.name;
      if (found.unitOverride) displayUnit = found.unitOverride;
      mult = found.mult || 1;
      swapNote = `Swapped`;
    }
  }
  const scaledQty = `${formatCulinaryQuantity(ing.qty * appState.scale * mult)} ${displayUnit}`;
  return {
    id: `${recipe.id}-${ing.id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name: displayName,
    qty: scaledQty,
    recipeTitle: `${recipe.title} (${appState.scale}x)`,
    swapNote: swapNote,
    checked: false
  };
}

function sendAllIngredientsToMarket() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const newItems = recipe.ingredients.map(function (ing) {
    return buildScaledIngredientEntry(recipe, ing);
  });
  appState.marketItems = appState.marketItems.concat(newItems);
  renderMarketList();
  saveAppState();
  showStatusBanner(`Sent ${newItems.length} scaled ingredients from "${recipe.title}" to your Market List.`);
}

function addSingleIngredientToMarket(ingId) {
  const recipe = getRecipeById(appState.activeRecipeId);
  const ing = recipe.ingredients.find(function (i) { return i.id === ingId; });
  if (!ing) return;
  const entry = buildScaledIngredientEntry(recipe, ing);
  appState.marketItems.push(entry);
  renderMarketList();
  saveAppState();
  showStatusBanner(`Added ${entry.qty} ${entry.name} to Market List.`);
}

function addCustomMarketItem() {
  const nameEl = document.getElementById(`market-custom-name`);
  const qtyEl = document.getElementById(`market-custom-qty`);
  if (!nameEl) return;
  const name = nameEl.value.trim();
  const qty = qtyEl ? qtyEl.value.trim() : ``;
  if (!name) {
    showStatusBanner(`Please enter an item name before adding to the Market List.`);
    return;
  }
  appState.marketItems.push({
    id: `custom-${Date.now()}`,
    name: name,
    qty: qty || `1`,
    recipeTitle: `Custom Pantry`,
    swapNote: ``,
    checked: false
  });
  nameEl.value = ``;
  if (qtyEl) qtyEl.value = ``;
  renderMarketList();
  saveAppState();
}

function toggleMarketItem(id) {
  const item = appState.marketItems.find(function (m) { return m.id === id; });
  if (!item) return;
  item.checked = !item.checked;
  renderMarketList();
  saveAppState();
}

function removeMarketItem(id) {
  appState.marketItems = appState.marketItems.filter(function (m) { return m.id !== id; });
  renderMarketList();
  saveAppState();
}

function clearCheckedMarketItems() {
  const before = appState.marketItems.length;
  appState.marketItems = appState.marketItems.filter(function (m) { return !m.checked; });
  renderMarketList();
  saveAppState();
  if (before !== appState.marketItems.length) {
    showStatusBanner(`Cleared checked items from Market List.`);
  }
}

function resetMarketList(btn) {
  if (!btn) return;
  if (btn.dataset.armed !== `true`) {
    btn.dataset.armed = `true`;
    btn.textContent = `Click Again to Confirm Reset`;
    setTimeout(function () {
      if (btn) {
        btn.dataset.armed = `false`;
        btn.textContent = `Reset All Items`;
      }
    }, 4000);
    return;
  }
  btn.dataset.armed = `false`;
  btn.textContent = `Reset All Items`;
  appState.marketItems = [];
  renderMarketList();
  saveAppState();
  showStatusBanner(`Market & Pantry List cleared.`);
}

function renderMarketList() {
  const container = document.getElementById(`market-list-container`);
  const badge = document.getElementById(`market-counter-badge`);
  const navCount = document.getElementById(`nav-market-count`);
  const total = appState.marketItems.length;
  const remaining = appState.marketItems.filter(function (m) { return !m.checked; }).length;

  if (badge) badge.textContent = `${remaining} remaining · ${total} total`;
  if (navCount) navCount.textContent = String(remaining);

  if (!container) return;
  if (total === 0) {
    container.innerHTML = `
      <div class="panel-surface" style="text-align: center; padding: var(--space-xl);">
        <h3>Your Market &amp; Pantry List Is Empty</h3>
        <p style="max-width: 55ch; margin: 0 auto;">Scale any recipe and swap ingredients in the Workbench above, then send them straight here for grocery shopping.</p>
        <div style="margin-top: var(--space-sm);">
          <button type="button" class="btn btn-primary no-print" onclick="sendAllIngredientsToMarket()">Send Current Recipe Ingredients</button>
        </div>
      </div>
    `;
    return;
  }

  container.innerHTML = `
    <div class="market-grid">
      ${appState.marketItems.map(function (item) {
        return `
          <div class="market-item ${item.checked ? `is-checked` : ``}">
            <label class="market-check-wrap">
              <input type="checkbox" class="market-checkbox" ${item.checked ? `checked` : ``} onchange="toggleMarketItem('${item.id}')">
              <div style="display: grid; gap: 2px;">
                <span class="market-item-title"><strong>${item.qty}</strong> · ${item.name}</span>
                <span class="mono-label" style="text-transform: none; letter-spacing: 0;">${item.recipeTitle}${item.swapNote ? ` · ${item.swapNote}` : ``}</span>
              </div>
            </label>
            <button type="button" class="btn btn-sm btn-secondary no-print" onclick="removeMarketItem('${item.id}')" aria-label="Remove ${item.name}">✕</button>
          </div>
        `;
      }).join(``)}
    </div>
  `;
}

// =========================================================================
// 9. SMART POT 2 CONTROL PANEL EXPLORER
// =========================================================================
function selectControlPreset(presetId) {
  appState.selectedPresetId = presetId;
  renderControlExplorer();
  saveAppState();
}

function renderControlExplorer() {
  const pGrid = document.getElementById(`preset-pressure-grid`);
  const npGrid = document.getElementById(`preset-nonpressure-grid`);
  const detail = document.getElementById(`preset-detail-card`);

  if (pGrid) {
    pGrid.innerHTML = SMARTPOT_PRESETS.filter(function (p) { return p.group === `pressure`; }).map(function (p) {
      const sel = p.id === appState.selectedPresetId;
      return `<button type="button" class="preset-key ${sel ? `is-selected` : ``}" onclick="selectControlPreset('${p.id}')"><span>${p.name}</span></button>`;
    }).join(``);
  }

  if (npGrid) {
    npGrid.innerHTML = SMARTPOT_PRESETS.filter(function (p) { return p.group === `nonpressure`; }).map(function (p) {
      const sel = p.id === appState.selectedPresetId;
      return `<button type="button" class="preset-key ${sel ? `is-selected` : ``}" onclick="selectControlPreset('${p.id}')"><span>${p.name}</span></button>`;
    }).join(``);
  }

  if (detail) {
    const preset = SMARTPOT_PRESETS.find(function (p) { return p.id === appState.selectedPresetId; }) || SMARTPOT_PRESETS[0];
    detail.innerHTML = `
      <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-sm);">
        <div>
          <span class="kicker">Selected Smart Pot 2 Program</span>
          <h3>${preset.name}</h3>
        </div>
        <span class="badge badge-ochre">${preset.valve}</span>
      </div>
      <div class="preset-specs-grid">
        <div class="spec-tile">
          <span class="mono-label">Low Mode</span>
          <span class="spec-val tabular">${preset.low}</span>
        </div>
        <div class="spec-tile">
          <span class="mono-label">Med Mode</span>
          <span class="spec-val tabular">${preset.med}</span>
        </div>
        <div class="spec-tile">
          <span class="mono-label">High Mode</span>
          <span class="spec-val tabular">${preset.high}</span>
        </div>
        <div class="spec-tile">
          <span class="mono-label">Pressure Level</span>
          <span class="spec-val">${preset.pressure}</span>
        </div>
        <div class="spec-tile">
          <span class="mono-label">Adjustable Range</span>
          <span class="spec-val tabular">${preset.range}</span>
        </div>
      </div>
      <p><strong>Recommended Venting &amp; Notes:</strong> ${preset.venting}</p>
    `;
  }
}

// =========================================================================
// 10. PRINT / PDF & FILE EXPORT
// =========================================================================
function triggerPrintPdf() {
  window.print();
}

function exportActiveRecipeTxt() {
  const recipe = getRecipeById(appState.activeRecipeId);
  const variation = getActiveVariation(recipe);
  const activeSwaps = appState.swaps[recipe.id] || {};
  const people = Math.max(1, Math.round(recipe.baseServings * appState.scale * 10) / 10);

  let out = `NUTRICOOK SMART POT 2 (${appState.potSize}) — SCALED RECIPE\n`;
  out += `==========================================================\n`;
  out += `${recipe.title} (${variation.label})\n`;
  if (Array.isArray(recipe.sources) && recipe.sources.length > 0) {
    const formattedSources = recipe.sources.map(function (s) {
      return s.url ? `${s.label} (${s.url})` : s.label;
    }).join(` | `);
    out += `Original Source: ${formattedSources}\n`;
  } else if (recipe.source) {
    out += `Original Source: ${recipe.source}\n`;
  }
  out += `Scale: ${appState.scale}x (${people} People) | State: ${appState.isFrozen ? `From Frozen` : `Thawed / Fresh`}\n`;
  out += `Program: ${variation.program} | Mode: ${variation.mode} | Valve: ${variation.valve}\n`;
  out += `Cook Time: ${variation.cookMinutes + (appState.isFrozen ? variation.frozenAdjustMin : 0)} min | Release: ${variation.releaseMethod}\n\n`;
  out += `INGREDIENTS:\n`;
  recipe.ingredients.forEach(function (ing) {
    const swapId = activeSwaps[ing.id];
    let name = ing.name;
    let unit = ing.unit;
    let mult = 1;
    if (swapId && ing.swaps) {
      const found = ing.swaps.find(function (s) { return s.id === swapId; });
      if (found && found.id !== ing.id) {
        name = `${found.name} [Swapped]`;
        if (found.unitOverride) unit = found.unitOverride;
        mult = found.mult || 1;
      }
    }
    out += `- ${formatCulinaryQuantity(ing.qty * appState.scale * mult)} ${unit} ${name}\n`;
  });
  out += `\nSTEPS:\n`;
  variation.steps.forEach(function (st, i) {
    const txt = (appState.isFrozen && st.frozenText) ? st.frozenText : st.text;
    out += `${i + 1}. [${st.phase}] ${txt}\n`;
  });

  downloadTextFile(out, `${recipe.id}-${appState.scale}x.txt`);
}

function exportMarketListTxt() {
  if (appState.marketItems.length === 0) {
    showStatusBanner(`Market List is empty — send ingredients from a recipe first.`);
    return;
  }
  let out = `NUTRICOOK SMART POT 2 — MARKET & PANTRY LIST\n`;
  out += `============================================\n`;
  appState.marketItems.forEach(function (item) {
    out += `[${item.checked ? `x` : ` `}] ${item.qty} - ${item.name} (${item.recipeTitle}${item.swapNote ? `, ${item.swapNote}` : ``})\n`;
  });
  downloadTextFile(out, `nutricook-market-list.txt`);
}

function downloadTextFile(content, filename) {
  if (window.notebookAppApi && typeof window.notebookAppApi.triggerFileDownload === `function`) {
    window.notebookAppApi.triggerFileDownload({
      content: content,
      contentType: `text/plain`,
      encoding: `UTF-8`,
      filename: filename
    });
    showStatusBanner(`Downloaded ${filename}.`);
  } else {
    const blob = new Blob([content], { type: `text/plain;charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement(`a`);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
}

// =========================================================================
// 11. INITIALIZATION
// =========================================================================
async function initApp() {
  try {
    await loadCookbookData();
  } catch (err) {
    showStatusBanner(`Unable to load cookbook data (data/recipes.json). Ensure the site is served via HTTP or GitHub Pages.`);
    return;
  }

  await loadAppState();

  const activeRecipe = getRecipeById(appState.activeRecipeId);
  if (activeRecipe) {
    appState.activeRecipeId = activeRecipe.id;
    const activeVar = getActiveVariation(activeRecipe);
    if (activeVar) appState.activeVariationId = activeVar.id;
  }

  // Restore Pot button state
  const b6 = document.getElementById(`pot-btn-6L`);
  const b8 = document.getElementById(`pot-btn-8L`);
  if (b6) b6.classList.toggle(`is-active`, appState.potSize === `6L`);
  if (b8) b8.classList.toggle(`is-active`, appState.potSize === `8L`);

  const recipeCount = document.getElementById(`nav-recipe-count`);
  if (recipeCount) recipeCount.textContent = String(RECIPES.length);
  const catAllCount = document.getElementById(`cat-all-count`);
  if (catAllCount) catAllCount.textContent = String(RECIPES.length);

  setCategoryFilter(appState.categoryFilter || `all`);
  renderRecipeGrid();
  renderWorkbench();
  setTroubleshootTopic(appState.troubleshootTopic || `burn`);
  renderMarketList();
  renderControlExplorer();
  renderSourcesFooter();
  refreshIcons();

  if (window.notebookAppApi && typeof window.notebookAppApi.notifyAppReady === `function`) {
    window.notebookAppApi.notifyAppReady();
  }
}

document.addEventListener(`DOMContentLoaded`, initApp);
