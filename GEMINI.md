# Nutricook Smart Pot 2 Cookbook — Workspace Rules

## 1. UI Lock Rule (Strict)

These files are **LOCKED**:
- `index.html`
- `styles.css`
- `app.js`
- `data/hardware.json`

When adding, updating, or removing recipes or source links (from URLs, PDFs, photos, Gemini Notebook notes, or pasted text), **ONLY edit `data/recipes.json` and `data/sources.json`**. Do NOT modify HTML, CSS, JavaScript, or hardware reference files unless the user explicitly requests a UI, layout, feature, or hardware-reference change.

## 2. Recipe URL & Source Attribution Rule (Mandatory)

Whenever the user gives a URL containing a recipe (or asks to add/update source URLs):
1. Read/extract the recipe and site/author title from the provided URL.
2. Add the URL to [`data/sources.json`](data/sources.json) (`id`, `label`, `url`, `type: "recipe"`) if that URL is not already listed.
3. Add the adapted recipe to [`data/recipes.json`](data/recipes.json) with **both**:
   - `source`: human-readable site/author credit string, and
   - `sources`: `[{ "label": "<Site or Recipe Source>", "url": "<exact URL>" }]` so the app renders clickable links to the original source on the recipe card, in the Workbench header, in `.txt` exports, and in the footer directory.

## 3. Nutricook Smart Pot 2 (NC-SP208K) Adaptation Rules

Always adapt incoming recipes to the Nutricook Smart Pot 2 using these mandatory rules (also read `RECIPE_SCHEMA.md`):

1. **Minimum Thin Liquid:** Supply at least **1.5 cups (350 ml)** for 6L or **2.0 cups (475 ml)** for 8L of thin water-based liquid (`water`, `broth`, `stock`). Set `isLiquid: true` and numeric `liquidCups` ONLY on thin aqueous liquids. Thick tomato sauces, cream, coconut milk, and oils do **not** generate steam (`isLiquid: false`).
2. **Fill Line Limits:** Use `"1/2 Max (...)"` in `fillRule` for foaming or expanding foods (pasta, rice, beans, lentils, oatmeal, split peas); use `"2/3 Max (...)"` for non-expanding dishes.
3. **Deglaze & Non-Stir Layering:** After `Sauté` (always open-lid, `valve: "NO LID ALLOWED"`), instruct pressing `CANCEL` and deglazing all browned fond with thin liquid. Layer thick tomato sauces, paste, or dairy **on top without stirring** to prevent `burn` notices.
4. **Exact Console Presets & Venting:** Use exact Smart Pot 2 preset names: `Pressure Cook`, `Soup`, `Meat`, `Bean`, `Rice` (Low `40-50 kPa`), `Oatmeal`, `Steam`, `Sauté`, `Slow Cook`, `Yogurt`, `Sous Vide`. Pressure programs use `UP · Sealing`; `Slow Cook`/`Yogurt`/`Sous Vide` use `DOWN · Venting`; `Sauté` uses `NO LID ALLOWED`.
5. **Variations, Frozen Support & Swaps:** Include practical `variations` when relevant (e.g., stovetop-adapted vs. express), include `frozenAdjustMin`, `frozenSummary`, and per-step `frozenText` for **Thawed vs. From Frozen** cooking, and populate practical `swaps` on key ingredients (default entry first).

## 4. Mandatory Validation & Publish Workflow

After editing `data/recipes.json` and `data/sources.json`:

1. Ensure entries follow `RECIPE_SCHEMA.md` (unique kebab-case `id`, valid `category` + matching `categoryLabel`, positive `qty`, `source` + `sources` with valid `http(s)` URLs).
2. Run:
   ```bash
   node scripts/validate-recipes.js
   ```
   Fix any reported errors before committing.
3. Commit **only** `data/recipes.json` and `data/sources.json` (plus any files the user explicitly asked to change) and push to `origin main` so GitHub Pages updates automatically.
