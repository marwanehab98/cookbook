# Nutricook Smart Pot 2 — Interactive Cookbook & Workbench

Modular static web app for browsing, scaling, adapting (Thawed vs. From Frozen), timing, and building a persistent grocery list for **Nutricook Smart Pot 2 (NC-SP208K)** recipes.

## Architecture (UI Locked, Data Separated)

```text
index.html                  # Locked HTML layout (Canopy design)
styles.css                  # Locked Canopy theme & responsive/print styles
app.js                      # Locked UI logic, timers, scaling & localStorage state
data/
  recipes.json              # Standalone recipe collection (edit this to add/update recipes)
  hardware.json             # Smart Pot 2 presets & mid-cook troubleshooting reference
scripts/
  validate-recipes.js       # Zero-dependency JSON schema validator
RECIPE_SCHEMA.md            # Annotated schema & Smart Pot 2 console values
GEMINI.md                   # Always-on rule keeping future Project chats focused on data/recipes.json
.nojekyll                   # Serves static assets directly on GitHub Pages
```

## Adding New Recipes from Sources

Open any chat inside this Project, drop a recipe URL, PDF, photo, or Gemini Notebook note, and say *"Add this recipe to the cookbook."* Because `GEMINI.md` locks the UI files, new recipes only append to `data/recipes.json`, pass validation, and push straight to GitHub.

## Local Validation & Preview

Validate recipe data:

```bash
node scripts/validate-recipes.js
```

Run locally over HTTP (required because the app loads `./data/*.json` via `fetch`):

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080/`. State (pot size, active recipe, checked steps, swaps, and Market & Pantry List) persists automatically in browser `localStorage`.

## Live Hosting & Google Sites Embed

When GitHub Pages is enabled on branch `main` / `(root)`, the live site is served at:

`https://marwanehab98.github.io/cookbook/`

To display it inside **Google Sites** without manual re-exporting, choose **Embed → By URL** and paste that URL once. Every future push to `data/recipes.json` updates your live site and embedded Google Site automatically.
