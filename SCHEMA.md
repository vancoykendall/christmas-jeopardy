# Christmas Jeopardy JSON Input Format (Schema v1)

Load any `.json` file directly inside `christmas-jeopardy.html` via **📂 Game Data** (uploaded files are automatically saved to `games/` so you only have to drag them in once).

## Schema Versioning & Legacy Compatibility

* **`schemaVersion` (`integer`, current: `1`)**: Stamped on all saved library files.
* **Automatic migration (`schema.py`)**: Older unversioned (`v0`) or incomplete files are automatically normalized when listed, loaded, or uploaded:
  * Missing `schemaVersion`, `title`, `titleAccent`, `currency`, `timerSeconds`, `teams`, or round `id`/`name` fields receive sensible defaults.
  * Top-level `categories` without a `rounds` wrapper is automatically wrapped into `round-1`.
  * Legacy aliases (`question`/`prompt` → `clue`, `response` → `answer`, `points` → `value`, `isDailyDouble` → `dailyDouble`, `img` → `image`) and string dollar values (e.g. `"$200"` → `200`) are coerced safely.
  * Inspect the formal JSON Schema anytime at `GET /api/schema`.

## Top-Level Fields

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `schemaVersion` | `integer` | Recommended | Schema version (currently `1`; legacy files without it auto-migrate). |
| `title` | `string` | No | White top line on the title screen (default: `"Christmas"`). |
| `titleAccent` | `string` | No | Gold second line on the title screen (default: `"Jeopardy"`). |
| `subtitle` | `string` | No | Smaller tagline under the title. |
| `currency` | `string` | No | Prefix for point/dollar values (default: `"$"`). |
| `timerSeconds` | `number` | No | Default countdown timer seconds for clues (default: `20`). |
| `teams` | `string[]` | No | Initial team names for the scoreboard (defaults to 3 teams). |
| `rounds` | `Round[]` | **Yes** | Array of 1 or more Jeopardy boards (e.g., Round 1 + Double Jeopardy). |
| `finalJeopardy` | `FinalJeopardy` | No | Optional Final Jeopardy round with wager, clue, and answer screens. |

## Round Object

```json
{
  "id": "round-2",
  "accentPrefix": "Double Jeopardy",
  "name": "Board",
  "categories": [ ... ]
}
```

- `accentPrefix` *(optional)*: Rendered in gold before `name` (e.g., `"Double Jeopardy"` + `"Board"`).
- `name`: Rendered in white on the board header (e.g., `"The Board"` or `"Board"`).
- `categories`: Array of category objects (designed for 5 columns, also scales cleanly to 3–6 columns).

## Category Object

```json
{
  "title": "Category Name",
  "clues": [ ... ]
}
```

## Clue Object

```json
{
  "value": 300,
  "clue": "The clue text shown to players.",
  "answer": "What is the answer?",
  "dailyDouble": false,
  "image": "https://example.com/photo.jpg",
  "imagePosition": "right"
}
```

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `value` | `number` | **Yes** | Dollar/point value displayed on the board tile (e.g., `100`, `200`, ...). |
| `clue` | `string` | **Yes** | The clue text displayed when the tile is clicked. |
| `answer` | `string` | **Yes** | The answer revealed when clicking **Reveal Answer** (or pressing `Space`). |
| `dailyDouble` | `boolean` | No | If `true`, shows a Daily Double wager screen before revealing the clue. |
| `image` | `string` | No | Optional image URL, relative path, or `data:image/...` URI to show beside the clue (also supports built-in festive demos `svg:starry-sky`, `svg:gift-card`, `svg:winter-window`). |
| `imagePosition` | `"left" \| "right"` | No | Side of the clue screen where the image appears (default: `"right"`). |

## Final Jeopardy Object

```json
{
  "category": "Category Name",
  "prompt": "Place your wagers.",
  "clue": "The Final Jeopardy clue text.",
  "answer": "What is the answer?"
}
```
