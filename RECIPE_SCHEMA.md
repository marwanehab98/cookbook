# Recipe JSON Schema Reference

All recipes live in [`data/recipes.json`](data/recipes.json) as a JSON array. Validate every edit with:

```bash
node scripts/validate-recipes.js
```

## Valid Categories (`category` → `categoryLabel`)

| `category` | `categoryLabel` |
| --- | --- |
| `pasta-grains` | `Pasta & Grains` |
| `meats-stews` | `Meats & Stews` |
| `eggs-express` | `Eggs & Quick Meals` |
| `setup` | `Setup & Calibration` |

## Nutricook Smart Pot 2 Console Values

- **`program`** (exact Smart Pot 2 console name):
  - Pressure (Sealing): `Pressure Cook`, `Soup`, `Meat`, `Bean`, `Rice`, `Oatmeal`, `Steam`
  - Non-pressure: `Sauté`, `Slow Cook`, `Yogurt`, `Sous Vide`
- **`mode`**:
  - High pressure: `High (70-80 kPa)`
  - Low pressure: `Low (40-50 kPa)` (default for `Rice` preset)
  - Non-pressure: e.g. `Med (Sauté · Open Lid)`, `Low (Slow Cook)`, etc.
- **`valve`**:
  - Pressure programs: `UP · Sealing`
  - Non-pressure closed-lid (`Slow Cook`, `Yogurt`, `Sous Vide`): `DOWN · Venting`
  - Open-lid (`Sauté`): `NO LID ALLOWED`
- **`fillRule`**:
  - Foaming/expanding foods (pasta, rice, beans, lentils, oatmeal): `1/2 Max (<reason>)`
  - Non-expanding dishes: `2/3 Max (<reason>)`

## Pressurization Liquid Guard (`isLiquid` & `liquidCups`)

The Workbench compares the sum of `liquidCups * scale` across all ingredients where `isLiquid: true` against:
- **6L inner pot minimum:** `1.5` cups (350 ml)
- **8L inner pot minimum:** `2.0` cups (475 ml)

Only thin water-based liquids (`water`, `broth`, `stock`) should set `isLiquid: true` with a numeric `liquidCups > 0`. Thick tomato sauce, cream, yogurt, coconut milk, and oil do **not** generate steam and must use `isLiquid: false`.

## Complete Annotated Recipe Example

```json
{
  "id": "example-chickpea-stew",
  "title": "Spiced Chickpea Tomato Stew",
  "category": "meats-stews",
  "categoryLabel": "Meats & Stews",
  "source": "Author / Blog Name or URL",
  "summary": "One-sentence description shown on the recipe card and workbench header.",
  "baseServings": 4,
  "fillRule": "2/3 Max (Non-foaming stew)",
  "variations": [
    {
      "id": "classic-stew",
      "label": "Classic (Sauté + Pressure)",
      "program": "Pressure Cook",
      "mode": "High (70-80 kPa)",
      "valve": "UP · Sealing",
      "cookMinutes": 10,
      "releaseMethod": "10m NPR + QR",
      "releaseDetail": "Allow 10 minutes natural pressure release, then quick release remaining steam.",
      "frozenAdjustMin": 3,
      "frozenSummary": "If using frozen cooked vegetables or protein, add +3 min High Pressure.",
      "phases": [
        { "id": "saute", "label": "Sauté", "type": "prep", "timerMin": 5 },
        { "id": "deglaze", "label": "Deglaze", "type": "prep", "timerMin": 2 },
        { "id": "cook", "label": "Pressure", "type": "peak", "timerMin": 10 },
        { "id": "release", "label": "NPR", "type": "peak", "timerMin": 10 }
      ],
      "steps": [
        {
          "phase": "Sauté",
          "text": "Select Sauté (Med) with no lid and soften onion and spices in oil.",
          "timerMin": 5
        },
        {
          "phase": "Deglaze",
          "text": "Press CANCEL. Pour ½ cup vegetable broth into the hot pot and scrape up any browned bits.",
          "timerMin": 2
        },
        {
          "phase": "Layer",
          "text": "Add remaining broth and chickpeas, then pour crushed tomatoes on top. DO NOT STIR.",
          "timerMin": 0,
          "frozenText": "FROM FROZEN: Place frozen ingredients over chickpeas before layering crushed tomatoes on top without stirring."
        },
        {
          "phase": "Pressure",
          "text": "Lock lid, verify release button is UP (Sealing), and run Pressure Cook High for 10 min.",
          "timerMin": 10
        },
        {
          "phase": "Release",
          "text": "Natural Release for 10 minutes, then carefully press button DOWN to Venting until float valve drops.",
          "timerMin": 10
        }
      ]
    }
  ],
  "ingredients": [
    {
      "id": "broth",
      "name": "Vegetable broth (thin liquid base)",
      "qty": 2,
      "unit": "cups",
      "isLiquid": true,
      "liquidCups": 2,
      "swaps": [
        { "id": "broth", "label": "Vegetable broth (default)", "name": "Vegetable broth (thin liquid base)", "mult": 1 },
        { "id": "water", "label": "Hot water + 1 tsp bouillon", "name": "Hot water + 1 tsp bouillon", "mult": 1 }
      ]
    },
    {
      "id": "tomatoes",
      "name": "Crushed tomatoes (layered on top)",
      "qty": 14,
      "unit": "oz",
      "isLiquid": false,
      "swaps": []
    },
    {
      "id": "chickpeas",
      "name": "Canned chickpeas (drained & rinsed)",
      "qty": 30,
      "unit": "oz",
      "isLiquid": false,
      "swaps": [
        { "id": "chickpeas", "label": "Canned chickpeas (default)", "name": "Canned chickpeas (drained & rinsed)", "mult": 1 },
        { "id": "white-beans", "label": "Canned cannellini beans", "name": "Canned cannellini beans (drained)", "mult": 1 }
      ]
    }
  ]
}
```

## Notes

- Every recipe `id` must be unique kebab-case (`a-z`, `0-9`, hyphens).
- In `swaps`, include the default ingredient as the first entry with `id` matching the parent ingredient's `id`. Optional fields `mult` (default `1`) and `unitOverride` adjust the scaled quantity when swapped.
- Optional `frozenText` on a step replaces `text` when the user toggles **From Frozen** in the Workbench.
