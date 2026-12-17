// Master Coordinator for the Lampadia Dimension (Milestone 5 Phase 1.5 — v0.9.3)
// Handles:
//  - Pitch-black sky fog stack (doom:lampadia_sky)
//  - 1/3 Overworld low gravity with hidden top-right StatusEffects HUD (HudElement.StatusEffects)
//  - Vanilla hostile mob spawn suppression in Light Level 0 darkness (keeps Lampadia eerie & clean)
//  - No-Beds rule + clean exit/rejoin restoration of HUD, fog, gravity, and Ocularite

import { world, system, HudElement, HudVisibility } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity, debugLog } from "../utils/entityUtils.js";
import { isLampadiaDimension, tickLampadiaWorldGen } from "./worldGen.js";
import { tickOculariteLighting, dimOculariteNearPlayer } from "./ocularite.js";
import { tickLampadiaNavigationAndPortal, handlePortalPlayerLeave } from "./citadelPortal.js";
import { tickLampadiaPortals, handleLampadiaPortalPlayerLeave } from "./lampadiaPortal.js";
import { tickAllGnarlfins } from "./mobs/gnarlfinAI.js";
import { tickAllYelplures } from "./mobs/yelplureAI.js";
import { tickShunstoneBootsWallJump, tickGnarlTetherGrapples, handleLampadiaItemsPlayerLeave } from "../items/lampadiaItems.js";
import { tickLampadiaSpawner } from "./mobs/lampadiaSpawner.js";
import { tickShunstonePlayers, tickShunstoneMobs, handleShunstonePlayerLeave } from "./shunstone.js";
import {
  tickLampadiaInventorySnapshots,
  trackLampadiaItemDropSpawn,
  handleDeathRoomPlayerLeave
} from "./deathRoom.js";

const lampadiaFoggedIds = new Set();
const lampadiaGravityIds = new Set();
const lampadiaHudHiddenIds = new Set();
const lastBedWarnTick = new Map();
let fastStep = 0;
let envStep = 0;

const VANILLA_HOSTILE_BLOCKLIST = new Set([
  "minecraft:zombie",
  "minecraft:zombie_villager",
  "minecraft:zombie_villager_v2",
  "minecraft:husk",
  "minecraft:drowned",
  "minecraft:skeleton",
  "minecraft:stray",
  "minecraft:bogged",
  "minecraft:creeper",
  "minecraft:spider",
  "minecraft:cave_spider",
  "minecraft:enderman",
  "minecraft:witch",
  "minecraft:slime",
  "minecraft:phantom"
]);

export function pushLampadiaSky(player) {
  if (!isValidEntity(player)) return;
  const L = DOOM_CONFIG.LAMPADIA;
  try {
    player.runCommand(`fog @s push ${L.FOG_ID} ${L.FOG_STACK_KEY}`);
    lampadiaFoggedIds.add(player.id);
  } catch {
    // Ignore
  }
}

export function clearLampadiaSky(player) {
  if (!isValidEntity(player)) return;
  const L = DOOM_CONFIG.LAMPADIA;
  try {
    player.runCommand(`fog @s remove ${L.FOG_STACK_KEY}`);
  } catch {
    // Ignore
  }
  lampadiaFoggedIds.delete(player.id);
}

export function hideLampadiaStatusHud(player) {
  if (!isValidEntity(player)) return;
  try {
    player.onScreenDisplay.setHudVisibility(HudVisibility.Hide, [HudElement.StatusEffects]);
    lampadiaHudHiddenIds.add(player.id);
    player.setDynamicProperty(DOOM_CONFIG.LAMPADIA.HUD_HIDDEN_PROP, true);
  } catch {
    // Ignore
  }
}

export function restoreLampadiaStatusHud(player) {
  if (!isValidEntity(player)) return;
  try {
    player.onScreenDisplay.setHudVisibility(HudVisibility.Reset, [HudElement.StatusEffects]);
    player.setDynamicProperty(DOOM_CONFIG.LAMPADIA.HUD_HIDDEN_PROP, false);
  } catch {
    // Ignore
  }
  lampadiaHudHiddenIds.delete(player.id);
}

export function applyLampadiaGravity(player) {
  if (!isValidEntity(player)) return;
  const G = DOOM_CONFIG.LAMPADIA.GRAVITY;
  try {
    player.addEffect("jump_boost", G.EFFECT_DURATION_TICKS, {
      amplifier: G.JUMP_BOOST_AMPLIFIER,
      showParticles: false
    });
    player.addEffect("slow_falling", G.EFFECT_DURATION_TICKS, {
      amplifier: G.SLOW_FALLING_AMPLIFIER,
      showParticles: false
    });
    lampadiaGravityIds.add(player.id);
  } catch {
    // Ignore
  }
  if (!lampadiaHudHiddenIds.has(player.id)) {
    hideLampadiaStatusHud(player);
  }
}

export function clearLampadiaGravity(player) {
  if (!isValidEntity(player)) return;
  try {
    player.removeEffect("jump_boost");
    player.removeEffect("slow_falling");
  } catch {
    // Ignore
  }
  lampadiaGravityIds.delete(player.id);
  restoreLampadiaStatusHud(player);
}

export function enterLampadiaState(player) {
  if (!isValidEntity(player)) return;
  pushLampadiaSky(player);
  hideLampadiaStatusHud(player);
  applyLampadiaGravity(player);
}

export function exitLampadiaState(player) {
  if (!isValidEntity(player)) return;
  dimOculariteNearPlayer(player);
  clearLampadiaSky(player);
  clearLampadiaGravity(player);
}

/**
 * Prevents vanilla Overworld hostile mobs from spawning in Lampadia's Light Level 0 darkness.
 * Keeps doom:* entities (Dr. Doom, Doombots, and Phase 3 Gnarlfin / Yelplure) completely untouched.
 */
export function handleLampadiaEntitySpawn(entity) {
  if (!isValidEntity(entity)) return;
  if (!isLampadiaDimension(entity.dimension)) return;
  if (entity.typeId === "minecraft:item") {
    trackLampadiaItemDropSpawn(entity);
    return;
  }
  if (VANILLA_HOSTILE_BLOCKLIST.has(entity.typeId)) {
    try {
      entity.remove();
    } catch {
      // Ignore
    }
  }
}

/**
 * Prevents beds from being used or setting a respawn point in Lampadia.
 */
export function handleLampadiaBedInteract(event) {
  const player = event.player;
  const block = event.block;
  if (!player || !block) return;
  if (!isLampadiaDimension(player.dimension)) return;

  if (block.typeId === "minecraft:bed") {
    event.cancel = true;
    const now = system.currentTick;
    const prev = lastBedWarnTick.get(player.id) ?? -999;
    if (now - prev >= 15) {
      lastBedWarnTick.set(player.id, now);
      system.run(() => {
        if (!isValidEntity(player)) return;
        try {
          player.playSound("block.respawn_anchor.deplete", { volume: 0.75, pitch: 0.65 });
          player.onScreenDisplay.setActionBar("§7Beds cannot anchor your soul in §fLampadia§7.");
        } catch {
          // Ignore
        }
      });
    }
  }
}

export function tickLampadiaRealtime() {
  tickShunstonePlayers();
  tickAllGnarlfins();
  tickGnarlTetherGrapples();
}

export function tickLampadiaFast() {
  fastStep++;
  tickOculariteLighting();
  if (fastStep % 2 === 0) {
    tickShunstoneMobs();
    tickLampadiaNavigationAndPortal(enterLampadiaState);
  }
  tickAllYelplures();
  tickShunstoneBootsWallJump();
  tickLampadiaPortals();
}

export function tickLampadiaEnvironment() {
  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    const inLampadia = isLampadiaDimension(player.dimension);

    if (inLampadia) {
      if (!lampadiaFoggedIds.has(player.id)) {
        pushLampadiaSky(player);
      }
      applyLampadiaGravity(player);
    } else {
      if (lampadiaFoggedIds.has(player.id)) {
        clearLampadiaSky(player);
      }
      if (lampadiaGravityIds.has(player.id) || lampadiaHudHiddenIds.has(player.id)) {
        clearLampadiaGravity(player);
      }
    }
  }

  envStep++;
  tickLampadiaInventorySnapshots();
  tickLampadiaWorldGen();
  if (envStep % 4 === 0) {
    tickLampadiaSpawner();
  }
}

export function handleLampadiaPlayerJoin(player) {
  if (!isValidEntity(player)) return;
  if (isLampadiaDimension(player.dimension)) {
    enterLampadiaState(player);
    debugLog(`Restored Lampadia atmosphere, low gravity & hidden StatusEffects HUD for ${player.name}.`);
  } else {
    clearLampadiaSky(player);
    try {
      if (player.getDynamicProperty(DOOM_CONFIG.LAMPADIA.HUD_HIDDEN_PROP) === true) {
        restoreLampadiaStatusHud(player);
      }
    } catch {
      restoreLampadiaStatusHud(player);
    }
  }
}

export function handleLampadiaPlayerLeave(playerId) {
  lampadiaFoggedIds.delete(playerId);
  lampadiaGravityIds.delete(playerId);
  lampadiaHudHiddenIds.delete(playerId);
  lastBedWarnTick.delete(playerId);
  handleShunstonePlayerLeave(playerId);
  handleDeathRoomPlayerLeave(playerId);
  handlePortalPlayerLeave(playerId);
  handleLampadiaItemsPlayerLeave(playerId);
  handleLampadiaPortalPlayerLeave(playerId);
}
