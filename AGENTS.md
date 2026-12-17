# Doom: Wrathglory — Multi-Agent Engineering Rulebook

This repository contains the **Doom: Wrathglory** Minecraft Bedrock Edition add-on (`Wrathglory_BP/` and `Wrathglory_RP/`). Multiple autonomous agents work on this repo in parallel waves. Follow these rules strictly to prevent merge conflicts, broken JSON registries, and duplicate runtime bugs.

---

## 1. Agent Identity & Blackboard Protocol

* **Identity:** Every agent is assigned a numeric ID in its task prompt (e.g., `Agent 1`, `Agent 2`, `Agent 3`, or `Integrator`). Always sign log entries, bug reports, and handoff notes with your ID.
* **Read First (Mandatory):** Before modifying any code, you MUST read:
  1. This file (`AGENTS.md`).
  2. **All** existing logs inside `.agents/agent-*.md` to see active bugs, newly added IDs/tags, and unfinished handoffs from prior waves.
  3. `Wrathglory_BP/manifest.json`, `Wrathglory_RP/manifest.json`, and `Wrathglory_BP/scripts/config.js` to confirm the exact add-on namespace, `@minecraft/server` API version, and shared constants.
* **Write Isolation:**
  * **NEVER** edit `AGENTS.md` unless you are explicitly prompted as the `Integrator` or asked to update repo rules.
  * **NEVER** edit another agent's log file. Only create or update your own file: `.agents/agent-<N>.md` (copying the format from `.agents/TEMPLATE.md`).
  * Keep log entries tight and scannable—exact file paths, line numbers, IDs, and copy-paste registration snippets. No long essays.

---

## 2. Repository Map

### Behavior Pack (`Wrathglory_BP/`)
* **Core Entry & Config:** `scripts/main.js`, `scripts/config.js`, `manifest.json`
* **Boss System (`scripts/boss/`):** `stateMachine.js`, `abilities.js`, `adaptiveAI.js`, `bgm.js`, `dialogue.js`, `impactFrames.js`
* **Cutscenes (`scripts/cutscene/`):** `summon.js`, `finale.js`
* **Items & Gear (`scripts/items/`):** `authrift.js`, `mysticCloak.js`, `lampadiaItems.js`
* **Lampadia Dimension (`scripts/dimension/`):**
  * Core & Mechanics: `lampadiaManager.js`, `lampadiaLayout.js`, `lampadiaPortal.js`, `citadelPortal.js`, `worldGen.js`, `deathRoom.js`, `ocularite.js`, `shunstone.js`, `villageLore.js`
  * Mobs (`scripts/dimension/mobs/`): `gnarlfinAI.js`, `yelplureAI.js`, `lampadiaSpawner.js`
  * Structures (`scripts/dimension/structures/`): `structureIndex.js`, `structureUtils.js`, `citadel.js`, `tower.js`, `village.js`, `urbaTree.js`, `clueTrail.js`
* **Utilities & Debug:** `scripts/utils/atmosphere.js`, `scripts/utils/entityUtils.js`, `scripts/debug/debugTools.js`
* **Data JSONs:** `entities/` (10 files), `items/` (10 files), `blocks/` (13 files), `recipes/` (4 files), `biomes/lampadia_void.biome.json`, `dimensions/lampadia.json`

### Resource Pack (`Wrathglory_RP/`)
* **Entity & Attachable Visuals:** `entity/` (10 files), `attachables/` (4 files), `animations/` (10 files), `animation_controllers/` (6 files), `render_controllers/` (12 files), `models/entity/`, `models/blocks/`
* **VFX, Audio & Atmosphere:** `particles/` (17 files), `fogs/` (`wrathglory_sky.json`, `lampadia_sky.json`), `biomes/lampadia_void.client_biome.json`, `sounds/doom/` (24 `.ogg` files)
* **Shared Registries & UI:** `blocks.json`, `texts/en_US.lang`, `texts/languages.json`, `textures/item_texture.json`, `textures/terrain_texture.json`, `textures/flipbook_textures.json`, `sounds/sound_definitions.json`, `ui/hud_screen.json`

---

## 3. Safe Parallel Lanes

When multiple agents run in the same wave, stay strictly inside your assigned lane:

| Lane | Safe Files to Edit / Create |
| :--- | :--- |
| **Boss AI & Combat** | `Wrathglory_BP/scripts/boss/*`, `Wrathglory_BP/entities/dr_doom.json`, `doombot.json`, `arcane_bolt.json` |
| **Cutscenes & Atmosphere** | `Wrathglory_BP/scripts/cutscene/*`, `Wrathglory_BP/scripts/utils/atmosphere.js`, `Wrathglory_RP/fogs/*`, `Wrathglory_RP/particles/*` |
| **Items & Weapons** | `Wrathglory_BP/scripts/items/*`, `Wrathglory_BP/items/*`, `Wrathglory_BP/recipes/*`, `Wrathglory_BP/entities/authrift_projectile.json`, `gnarl_tether_hook.json`, `sovereign_sigil_projectile.json`, `Wrathglory_RP/attachables/*` |
| **Lampadia Mobs** | `Wrathglory_BP/scripts/dimension/mobs/*`, `Wrathglory_BP/entities/gnarlfin.json`, `gnarlfin_tongue.json`, `yelplure.json` |
| **Lampadia Structures** | `Wrathglory_BP/scripts/dimension/structures/*` (except `structureIndex.js`—see Section 4) |
| **Lampadia World & Blocks** | `Wrathglory_BP/scripts/dimension/{ocularite,shunstone,deathRoom,villageLore,lampadiaPortal,citadelPortal,worldGen,lampadiaLayout}.js`, `Wrathglory_BP/blocks/*`, `biomes/*`, `dimensions/*` |
| **RP Visuals & Anim** | `Wrathglory_RP/entity/*`, `animations/*`, `animation_controllers/*`, `render_controllers/*`, `models/*`, `particles/*` |

---

## 4. Locked Bottleneck Files (DO NOT EDIT IN PARALLEL)

The following shared files are **locked during parallel feature waves** because simultaneous edits cause broken JSON or merge conflicts:

* **BP Entry & Shared Registries:**
  * `Wrathglory_BP/scripts/main.js`
  * `Wrathglory_BP/scripts/config.js`
  * `Wrathglory_BP/scripts/dimension/lampadiaManager.js`
  * `Wrathglory_BP/scripts/dimension/structures/structureIndex.js`
  * `Wrathglory_BP/manifest.json`
* **RP Shared Registries & UI:**
  * `Wrathglory_RP/manifest.json`
  * `Wrathglory_RP/blocks.json`
  * `Wrathglory_RP/texts/en_US.lang`
  * `Wrathglory_RP/textures/item_texture.json`
  * `Wrathglory_RP/textures/terrain_texture.json`
  * `Wrathglory_RP/textures/flipbook_textures.json`
  * `Wrathglory_RP/sounds/sound_definitions.json`
  * `Wrathglory_RP/ui/hud_screen.json`

**How feature agents wire into locked files:**
1. Export clean `init*()` or `tick*()` functions from your own module instead of editing `main.js` or `lampadiaManager.js`.
2. Paste the exact lines needed (import statements, `config.js` keys, `.lang` lines, `item_texture.json` entries, etc.) into the **Pending Registry Edits** section of your `.agents/agent-<N>.md` log.
3. The **Integrator** agent (or repo owner) applies all pending edits in a single pass at the end of the wave.

*(Exception: If your prompt explicitly grants you solo ownership of a locked file or designates you as the `Integrator`, you may edit it.)*

---

## 5. Bedrock & Script API Guardrails

* **Namespace & Format Versions:** Match the exact identifier prefix and `format_version` already used in sibling files inside `Wrathglory_BP/` and `Wrathglory_RP/`. Do not invent a second namespace.
* **Entity Validity Checks:** Inside any `system.runInterval`, `system.runTimeout`, or async callback, always verify `entity?.isValid` (or the exact validity helper used in `scripts/utils/entityUtils.js`) before reading or mutating entity state.
* **No Runaway Tick Loops:** Do not spin up redundant `system.runInterval(..., 1)` loops if an existing manager/state machine already ticks that subsystem. Reuse `entityUtils.js` helpers rather than duplicating math/query utilities.
* **Dynamic Properties & Tags:** Document every new entity tag, entity property, scoreboard objective, or dynamic property key in your `.agents/agent-<N>.md` log so other agents use the exact same string.
* **JSON Validity:** Validate every edited or created `.json` file (no trailing commas, no broken braces, matching identifiers between BP and RP).
* **Cross-Lane Bugs:** If you discover a bug in a file outside your assigned lane, **do not fix it directly**. Log it under `Bugs & Issues Spotted` in `.agents/agent-<N>.md` with the exact `file:line`, reproduction/cause, and suggested fix so the owning lane or next wave handles it cleanly.
