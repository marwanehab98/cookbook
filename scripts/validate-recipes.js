#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const RECIPES_PATH = path.join(ROOT, 'data', 'recipes.json');
const HARDWARE_PATH = path.join(ROOT, 'data', 'hardware.json');
const SOURCES_PATH = path.join(ROOT, 'data', 'sources.json');

const CATEGORY_LABELS = {
  'pasta-grains': 'Pasta & Grains',
  'meats-stews': 'Meats & Stews',
  'eggs-express': 'Eggs & Quick Meals',
  'setup': 'Setup & Calibration'
};

const ALLOWED_SOURCE_TYPES = new Set(['manual', 'recipe', 'recipe-collection', 'guide']);
const REQUIRED_TROUBLESHOOT_KEYS = ['burn', 'deglaze', 'seal', 'release'];
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const errors = [];

function fail(msg) {
  errors.push(msg);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function isValidHttpUrl(v) {
  if (!isNonEmptyString(v)) return false;
  try {
    const parsed = new URL(v.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (err) {
    return false;
  }
}

let recipes;
let hardware;
let sources;

try {
  recipes = JSON.parse(fs.readFileSync(RECIPES_PATH, 'utf8'));
} catch (err) {
  console.error(`Failed to read/parse data/recipes.json: ${err.message}`);
  process.exit(1);
}

try {
  hardware = JSON.parse(fs.readFileSync(HARDWARE_PATH, 'utf8'));
} catch (err) {
  console.error(`Failed to read/parse data/hardware.json: ${err.message}`);
  process.exit(1);
}

try {
  sources = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
} catch (err) {
  console.error(`Failed to read/parse data/sources.json: ${err.message}`);
  process.exit(1);
}

if (!Array.isArray(sources) || sources.length === 0) {
  fail('data/sources.json must be a non-empty array.');
} else {
  const seenSourceIds = new Set();
  const seenSourceUrls = new Set();
  sources.forEach((src, sIdx) => {
    const sLabel = src && src.id ? `source "${src.id}"` : `sources[${sIdx}]`;
    if (!src || typeof src !== 'object' || Array.isArray(src)) {
      fail(`${sLabel}: must be an object.`);
      return;
    }
    if (!isNonEmptyString(src.id) || !KEBAB_RE.test(src.id)) {
      fail(`${sLabel}: id must be a non-empty kebab-case string.`);
    } else if (seenSourceIds.has(src.id)) {
      fail(`${sLabel}: duplicate source id "${src.id}".`);
    } else {
      seenSourceIds.add(src.id);
    }
    if (!isNonEmptyString(src.label)) fail(`${sLabel}: missing non-empty label.`);
    if (!isValidHttpUrl(src.url)) {
      fail(`${sLabel}: url "${src.url}" must be a valid http:// or https:// URL.`);
    } else if (seenSourceUrls.has(src.url)) {
      fail(`${sLabel}: duplicate source url "${src.url}".`);
    } else {
      seenSourceUrls.add(src.url);
    }
    if (!ALLOWED_SOURCE_TYPES.has(src.type)) {
      fail(`${sLabel}: invalid type "${src.type}". Allowed: ${Array.from(ALLOWED_SOURCE_TYPES).join(', ')}.`);
    }
  });
}

if (!Array.isArray(recipes) || recipes.length === 0) {
  fail('data/recipes.json must be a non-empty array.');
} else {
  const seenIds = new Set();

  recipes.forEach((recipe, rIdx) => {
    const label = recipe && recipe.id ? `recipe "${recipe.id}"` : `recipe[${rIdx}]`;
    if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe)) {
      fail(`${label}: must be an object.`);
      return;
    }

    if (!isNonEmptyString(recipe.id) || !KEBAB_RE.test(recipe.id)) {
      fail(`${label}: id must be a non-empty kebab-case string.`);
    } else if (seenIds.has(recipe.id)) {
      fail(`${label}: duplicate recipe id "${recipe.id}".`);
    } else {
      seenIds.add(recipe.id);
    }

    if (!isNonEmptyString(recipe.title)) fail(`${label}: missing non-empty title.`);
    if (!Object.prototype.hasOwnProperty.call(CATEGORY_LABELS, recipe.category)) {
      fail(`${label}: invalid category "${recipe.category}". Allowed: ${Object.keys(CATEGORY_LABELS).join(', ')}.`);
    } else if (recipe.categoryLabel !== CATEGORY_LABELS[recipe.category]) {
      fail(`${label}: categoryLabel "${recipe.categoryLabel}" does not match "${CATEGORY_LABELS[recipe.category]}" for category "${recipe.category}".`);
    }

    if (!isNonEmptyString(recipe.source)) fail(`${label}: missing non-empty source.`);
    if (!Array.isArray(recipe.sources) || recipe.sources.length === 0) {
      fail(`${label}: sources must be a non-empty array of { label, url? } objects.`);
    } else {
      recipe.sources.forEach((s, srcIdx) => {
        const srcLabel = `${label}.sources[${srcIdx}]`;
        if (!s || typeof s !== 'object' || Array.isArray(s)) {
          fail(`${srcLabel}: must be an object.`);
          return;
        }
        if (!isNonEmptyString(s.label)) fail(`${srcLabel}: missing non-empty label.`);
        if (s.url !== undefined && !isValidHttpUrl(s.url)) {
          fail(`${srcLabel}: url "${s.url}" must be a valid http:// or https:// URL when provided.`);
        }
      });
    }

    if (!isNonEmptyString(recipe.summary)) fail(`${label}: missing non-empty summary.`);
    if (!isFiniteNumber(recipe.baseServings) || recipe.baseServings < 1) {
      fail(`${label}: baseServings must be a number >= 1.`);
    }
    if (!isNonEmptyString(recipe.fillRule)) fail(`${label}: missing non-empty fillRule.`);

    if (!Array.isArray(recipe.variations) || recipe.variations.length === 0) {
      fail(`${label}: variations must be a non-empty array.`);
    } else {
      recipe.variations.forEach((v, vIdx) => {
        const vLabel = `${label}.variations[${vIdx}]`;
        if (!v || typeof v !== 'object' || Array.isArray(v)) {
          fail(`${vLabel}: must be an object.`);
          return;
        }
        for (const field of ['id', 'label', 'program', 'mode', 'valve', 'releaseMethod', 'releaseDetail', 'frozenSummary']) {
          if (!isNonEmptyString(v[field])) fail(`${vLabel}: missing non-empty ${field}.`);
        }
        if (!isFiniteNumber(v.cookMinutes) || v.cookMinutes < 0) {
          fail(`${vLabel}: cookMinutes must be a number >= 0.`);
        }
        if (!isFiniteNumber(v.frozenAdjustMin) || v.frozenAdjustMin < 0) {
          fail(`${vLabel}: frozenAdjustMin must be a number >= 0.`);
        }
        if (!Array.isArray(v.phases) || v.phases.length === 0) {
          fail(`${vLabel}: phases must be a non-empty array.`);
        } else {
          v.phases.forEach((ph, pIdx) => {
            const pLabel = `${vLabel}.phases[${pIdx}]`;
            if (!ph || typeof ph !== 'object') {
              fail(`${pLabel}: must be an object.`);
              return;
            }
            if (!isNonEmptyString(ph.id)) fail(`${pLabel}: missing non-empty id.`);
            if (!isNonEmptyString(ph.label)) fail(`${pLabel}: missing non-empty label.`);
            if (!isNonEmptyString(ph.type)) fail(`${pLabel}: missing non-empty type.`);
            if (!isFiniteNumber(ph.timerMin) || ph.timerMin < 0) {
              fail(`${pLabel}: timerMin must be a number >= 0.`);
            }
          });
        }
        if (!Array.isArray(v.steps) || v.steps.length === 0) {
          fail(`${vLabel}: steps must be a non-empty array.`);
        } else {
          v.steps.forEach((st, sIdx) => {
            const sLabel = `${vLabel}.steps[${sIdx}]`;
            if (!st || typeof st !== 'object') {
              fail(`${sLabel}: must be an object.`);
              return;
            }
            if (!isNonEmptyString(st.phase)) fail(`${sLabel}: missing non-empty phase.`);
            if (!isNonEmptyString(st.text)) fail(`${sLabel}: missing non-empty text.`);
            if (!isFiniteNumber(st.timerMin) || st.timerMin < 0) {
              fail(`${sLabel}: timerMin must be a number >= 0.`);
            }
          });
        }
      });
    }

    if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) {
      fail(`${label}: ingredients must be a non-empty array.`);
    } else {
      recipe.ingredients.forEach((ing, iIdx) => {
        const iLabel = `${label}.ingredients[${iIdx}]`;
        if (!ing || typeof ing !== 'object' || Array.isArray(ing)) {
          fail(`${iLabel}: must be an object.`);
          return;
        }
        if (!isNonEmptyString(ing.id)) fail(`${iLabel}: missing non-empty id.`);
        if (!isNonEmptyString(ing.name)) fail(`${iLabel}: missing non-empty name.`);
        if (!isFiniteNumber(ing.qty) || ing.qty <= 0) {
          fail(`${iLabel}: qty must be a number > 0.`);
        }
        if (typeof ing.unit !== 'string') {
          fail(`${iLabel}: unit must be a string.`);
        }
        if (typeof ing.isLiquid !== 'boolean') {
          fail(`${iLabel}: isLiquid must be a boolean.`);
        } else if (ing.isLiquid && (!isFiniteNumber(ing.liquidCups) || ing.liquidCups <= 0)) {
          fail(`${iLabel}: liquidCups must be a number > 0 when isLiquid is true.`);
        }
        if (!Array.isArray(ing.swaps)) {
          fail(`${iLabel}: swaps must be an array.`);
        }
      });
    }
  });
}

if (!hardware || typeof hardware !== 'object' || Array.isArray(hardware)) {
  fail('data/hardware.json must be an object.');
} else {
  if (!Array.isArray(hardware.presets) || hardware.presets.length === 0) {
    fail('data/hardware.json: presets must be a non-empty array.');
  }
  const topics = hardware.troubleshootTopics;
  if (!topics || typeof topics !== 'object' || Array.isArray(topics)) {
    fail('data/hardware.json: troubleshootTopics must be an object.');
  } else {
    for (const key of REQUIRED_TROUBLESHOOT_KEYS) {
      if (!topics[key] || typeof topics[key] !== 'object') {
        fail(`data/hardware.json: missing troubleshootTopics.${key}.`);
      }
    }
  }
}

if (errors.length > 0) {
  console.error(`Validation failed with ${errors.length} error(s):`);
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(`Validation passed: ${recipes.length} recipes, ${sources.length} source URLs, and ${hardware.presets.length} presets OK.`);
