---
name: create-jeopardy-game
description: >-
  Creates a new Jeopardy game deck using a two-agent Creator + Auditor workflow.
  Use when the user asks to create, design, or generate a new Jeopardy game,
  trivia deck, or themed board in `games/*.json`.
---

# Create New Jeopardy Game (Two-Agent Creator + Auditor Workflow)

Follow this structured two-agent workflow whenever creating a new Jeopardy game
deck in `games/*.json`. It encodes playtest-verified quality standards:
mainstream categories, fact-checked clues, zero answer leaks, calibrated
difficulty curves, TTS-friendly phrasing, and strict spoiler-free reporting.

---

## Step 1: Clarify Audience & Theme (If Needed)

If the user has already specified the theme and target audience (e.g.,
*"Millennials & Boomers holiday trivia"*, *"90s–2000s pop culture & sports"*),
proceed immediately. Otherwise, ask briefly for:
- Target theme / occasion
- Audience mix (e.g., family all-ages, Millennials & Gen Z, Millennials & Boomers)
- Any must-have or avoid topics

---

## Step 2: Launch the **Creator Subagent** (Research & Initial Draft)

Invoke a `self` subagent (`Role: "Jeopardy Deck Creator"`) with these exact
requirements:

1. **Schema & Structure:**
   - Match the exact v1 Jeopardy deck JSON schema used by existing decks in
     `games/*.json` (validate against `GamePayload.model_validate` and
     `migrate_and_validate_game` with `0` warnings).
   - **51 clues total:**
     - Round 1 (`$100`, `$200`, `$300`, `$400`, `$500`): 5 categories × 5 clues (25 clues), **1 Daily Double** placed in rows 2–4 (`$300–$500`, never row 0).
     - Round 2 (`$200`, `$400`, `$600`, `$800`, `$1000`): 5 categories × 5 clues (25 clues), **2 Daily Doubles** in distinct categories placed in rows 2–4 (`$600–$1000`, never row 0).
     - Final Jeopardy: 1 category, 1 clue, 1 answer.
   - Save as `games/<kebab-case-deck-id>.json` (auto-discovered by the server).

2. **Category & Audience Standards:**
   - Keep categories **mainstream, recognizable, and broadly playable** for the
     target audience (e.g., movies, music, TV, mainstream sports, food,
     traditions, pop culture, history/travel).
   - Avoid overly niche subcultures (such as pro esports, Twitch streamers, or
     hyper-obscure internet lore) unless the user explicitly asks for them.
   - Include a balanced mix so every player at the table has strong categories.

3. **Fact-Checking & Deduplication:**
   - Use `search_web` to verify all non-trivial dates, sports stats, chart
     records, movie/song releases, and historical trivia.
   - Check every answer against **all existing `games/*.json` decks** — require
     **0 duplicate answers** both within the new deck and across existing decks.

4. **AI Host / TTS Readability Rules:**
   - Write crisp, natural Jeopardy-style clues that sound smooth when read aloud
     by Microsoft Edge TTS.
   - **NEVER use consecutive underscores** (`___` or `_____`) — Edge TTS reads
     `"blank"` for *each* underscore! Use a single `_` (or rephrase naturally)
     for fill-in-the-blank clues.
   - Avoid awkward abbreviations, slash-heavy strings, or unpronounceable
     symbols.

5. **No Spoilers in Creator Report:**
   - Return only the file path, deck title/subtitle, category list, and
     validation summary — never quote clues or answers in chat.

---

## Step 3: Launch the **Auditor Subagent** (Independent Quality Pass)

Once the Creator Subagent finishes, launch a **separate** `self` subagent
(`Role: "Jeopardy Deck Auditor"`) to independently review and fix the new deck
file across four mandatory checks:

1. **Direct & Partial Answer Leak Audit:**
   - Inspect every clue and category title (both via automated token-overlap
     script and manual clue-by-clue read) to ensure the answer—or a giveaway
     word, band/person name, or cognate root from the answer—never appears in
     the clue or category title.

2. **Trivial Math & Heavy-Hint Audit:**
   - Flag and rewrite any clue that asks for a number/duration while giving both
     years/numbers in the clue (making it simple subtraction instead of trivia).
   - Flag and tighten overly heavy hints—e.g., naming a sports team's exact city
     or home arena when asking for the team name (prefer clues about players,
     records, uniforms, coaches, or iconic moments instead).

3. **Difficulty Curve Calibration:**
   - Evaluate all 5 clues in each of the 10 categories by genuine real-world
     difficulty for the target audience and reorder from easiest → hardest:
     - Row 0 (`$100` / `$200`): Most universally recognizable gimme in the category.
     - Row 1 (`$200` / `$400`): Very approachable mainstream trivia.
     - Row 2 (`$300` / `$600`): Solid mid-tier trivia.
     - Row 3 (`$400` / `$800`): Challenging detail or deeper cut.
     - Row 4 (`$500` / `$1000`): Hardest clue in the category.
   - After reordering, ensure `value` arrays remain strictly
     `[100, 200, 300, 400, 500]` / `[200, 400, 600, 800, 1000]` and Daily
     Doubles stay in rows 2–4 (`[1, 2]` total in distinct categories).

4. **TTS, Schema & Deduplication Verification:**
   - Verify **zero consecutive underscores** (`re.search(r"_{2,}", clue)` returns
     0 matches across all 51 clues).
   - Re-verify `GamePayload.model_validate`, `migrate_and_validate_game` (0
     warnings), 51 clues, and 0 answer duplicates within the deck or across all
     existing `games/*.json` files.
   - Use `search_web` to verify any replacement facts introduced during edits.

---

## Step 4: Final Reporting (STRICT ZERO SPOILERS)

- **NEVER quote any actual clues or answers** from any deck in your response to
  the user.
- Present only:
  - Clickable `file://` link to the new deck JSON
  - Title & subtitle
  - Round 1, Round 2, and Final Jeopardy category names
  - Spoiler-free summary of what the Auditor caught and fixed (counts of leaks,
    heavy hints, math giveaways, and categories reordered)
  - Reminder to restart/reload the server if needed and click **Prepare Voice**
    before starting AI Host Mode
