# Nutricook Smart Pot 2 — Interactive Cookbook & Workbench

Modular static web app for browsing, scaling, adapting (Thawed vs. From Frozen), timing, and building a persistent grocery list for **Nutricook Smart Pot 2 (NC-SP208K)** recipes, with clickable links back to every original recipe source.

## Architecture (UI Locked, Data Separated)

```text
index.html                  # Locked HTML layout (Canopy design)
styles.css                  # Locked Canopy theme & responsive/print styles
app.js                      # Locked UI logic, source links, timers, scaling & localStorage state
data/
  recipes.json              # Standalone recipe collection (with per-recipe original source URLs)
  sources.json              # Master registry of all manual, guide, and recipe source URLs
  hardware.json             # Smart Pot 2 presets & mid-cook troubleshooting reference
scripts/
  validate-recipes.js       # Zero-dependency JSON schema & URL validator
RECIPE_SCHEMA.md            # Annotated schema & Smart Pot 2 console values
GEMINI.md                   # Always-on rule keeping future Project chats focused on data/*.json
.nojekyll                   # Serves static assets directly on GitHub Pages
```

## Adding New Recipes from URLs

Open any chat inside this Project, share a recipe URL (or PDF/screenshot/Notebook note), and say *"Add this recipe."* Per `GEMINI.md`:
1. The source URL is recorded in `data/sources.json` and linked in the recipe's `sources` array in `data/recipes.json`.
2. The recipe is adapted to Nutricook Smart Pot 2 rules and appears in the app with clickable links to the original source on the recipe card, Workbench header, `.txt` export, and footer source directory.
3. UI files stay locked, `node scripts/validate-recipes.js` verifies the JSON, and pushing to `main` updates GitHub Pages automatically.

## Local Validation & Preview

```bash
node scripts/validate-recipes.js
python3 -m http.server 8080
```

## Live Hosting & Google Sites Embed

Live GitHub Pages URL: `https://marwanehab98.github.io/cookbook/`

To embed in **Google Sites** without manual re-exporting, choose **Embed → By URL** and paste that link once.
