// Lampadia Strictly Death-Only Badrock Choice Room & Safe Item Chest System (Milestone 5 Phase 2 — v0.6.0)
// Handles:
//  - Live pre-death inventory snapshot (36 slots + 4 armor + 1 offhand) while inside Lampadia
//  - Zero-duplication death item capture -> stored safely inside the Badrock Room Double Chest
//  - Respawn routing into the sealed Badrock Choice Room (even if the Tower hasn't been visited yet!)
//  - Strict protection preventing breaking/placing/exploding any Death Room block (windows, chest, buttons, signs)
//  - Interactive GIVE UP (despawns Doom & Doombots, cancels fight, returns to Overworld) &
//    CONTINUE (returns to Lampadia spawn to resume the challenge) buttons

import { world, system, EquipmentSlot } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  getAllActiveDooms,
  debugLog
} from "../utils/entityUtils.js";
import { clearDoombotsNear } from "../boss/abilities.js";
import { stopBgmForAll } from "../boss/bgm.js";
import { clearStormIfNoDoomsRemain, clearGreenSky } from "../utils/atmosphere.js";
import {
  isLampadiaDimension,
  getLampadiaDimension,
  getLampadiaSeed,
  generateChunkImmediate,
  teleportToLampadia,
  returnFromLampadia
} from "./worldGen.js";
import { getLampadiaLayout, isInsideDeathRoom } from "./lampadiaLayout.js";
import { stampStructuresForChunk } from "./structures/structureIndex.js";
import { enterLampadiaState, exitLampadiaState } from "./lampadiaManager.js";

// Pre-death live snapshots: Map<playerId, ItemStack[]>
const liveInventorySnapshots = new Map();
// Captured stacks awaiting placement into Death Room Double Chest: Map<playerId, ItemStack[]>
const pendingChestItems = new Map();
// Recent item entity spawn ticks inside Lampadia (to identify exact death drops cleanly): Map<entityId, tick>
const recentLampadiaItemDrops = new Map();
// Button debounce per player
const lastButtonTick = new Map();

const EQUIP_SLOTS = [
  EquipmentSlot.Head,
  EquipmentSlot.Chest,
  EquipmentSlot.Legs,
  EquipmentSlot.Feet,
  EquipmentSlot.Offhand
];

export function snapshotPlayerInventory(player) {
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return;
  if (!isLampadiaDimension(player.dimension)) return;

  const stacks = [];
  try {
    const container = player.getComponent("minecraft:inventory")?.container;
    if (container) {
      for (let i = 0; i < container.size; i++) {
        const it = container.getItem(i);
        if (it) stacks.push(it.clone());
      }
    }
  } catch {
    // Ignore
  }

  try {
    const eq = player.getComponent("minecraft:equippable");
    if (eq) {
      for (const slot of EQUIP_SLOTS) {
        const it = eq.getEquipment(slot);
        if (it) stacks.push(it.clone());
      }
    }
  } catch {
    // Ignore
  }

  liveInventorySnapshots.set(player.id, stacks);
}

export function tickLampadiaInventorySnapshots() {
  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    if (isLampadiaDimension(player.dimension)) {
      // Only snapshot while alive & outside the Death Room (so we don't overwrite snapshot with empty respawn inv!)
      const hp = player.getComponent("minecraft:health");
      const deadPending = player.getDynamicProperty(DOOM_CONFIG.LAMPADIA.DEATH_PENDING_PROP) === true;
      if (hp && hp.currentValue > 0 && !deadPending) {
        snapshotPlayerInventory(player);
      }
    }
  }

  // Prune old item drop spawn timestamps
  const cutoff = system.currentTick - 40;
  for (const [id, tick] of recentLampadiaItemDrops) {
    if (tick < cutoff) recentLampadiaItemDrops.delete(id);
  }
}

export function trackLampadiaItemDropSpawn(entity) {
  if (!isValidEntity(entity) || entity.typeId !== "minecraft:item") return;
  if (!isLampadiaDimension(entity.dimension)) return;
  recentLampadiaItemDrops.set(entity.id, system.currentTick);
}

function collectDeathDropsNear(dim, loc, deathTick, outStacks) {
  try {
    const items = dim.getEntities({
      type: "minecraft:item",
      location: loc,
      maxDistance: 4.2
    });
    for (const ent of items) {
      if (!isValidEntity(ent)) continue;
      const spawnedTick = recentLampadiaItemDrops.get(ent.id);
      if (spawnedTick !== undefined && Math.abs(spawnedTick - deathTick) > 3) continue;
      const itemComp = ent.getComponent("minecraft:item");
      if (itemComp && itemComp.itemStack) {
        outStacks.push(itemComp.itemStack.clone());
      }
      recentLampadiaItemDrops.delete(ent.id);
      try { ent.remove(); } catch { /* ignore */ }
    }
  } catch {
    // Ignore
  }
}

function clearPlayerInventoryCompletely(player) {
  if (!isValidEntity(player)) return;
  try {
    const c = player.getComponent("minecraft:inventory")?.container;
    if (c) {
      for (let i = 0; i < c.size; i++) {
        c.setItem(i, undefined);
      }
    }
  } catch {
    // Ignore
  }
  try {
    const eq = player.getComponent("minecraft:equippable");
    if (eq) {
      for (const slot of EQUIP_SLOTS) {
        eq.setEquipment(slot, undefined);
      }
    }
  } catch {
    // Ignore
  }
}

/**
 * Triggered when a player dies inside doom:lampadia.
 * Captures all items safely without duplication and flags the player to wake up in the Badrock Death Room.
 */
export function handleLampadiaPlayerDie(player) {
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return false;
  if (!isLampadiaDimension(player.dimension)) return false;

  const deathDim = player.dimension;
  const deathLoc = { x: player.location.x, y: player.location.y, z: player.location.z };
  const deathTick = system.currentTick;
  const playerId = player.id;

  try {
    player.setDynamicProperty(DOOM_CONFIG.LAMPADIA.DEATH_PENDING_PROP, true);
  } catch {
    // Ignore
  }

  const snap = liveInventorySnapshots.get(playerId) || [];
  const captured = [];

  if (!world.gameRules.keepInventory) {
    collectDeathDropsNear(deathDim, deathLoc, deathTick, captured);
    // Catch any item entities spawned on the very next tick (tick + 1)
    system.runTimeout(() => {
      const extra = [];
      collectDeathDropsNear(deathDim, deathLoc, deathTick, extra);
      if (extra.length > 0) {
        const cur = pendingChestItems.get(playerId) || [];
        for (const s of extra) cur.push(s);
        pendingChestItems.set(playerId, cur);
      }
    }, 1);
  }

  // Prefer live ground drops if found (exact millisecond of death); otherwise fall back to pre-death snapshot
  // (handles void/lava/fire deaths and keepInventory cleanly!)
  const finalStacks = captured.length > 0 ? captured : snap.map((s) => s.clone());
  pendingChestItems.set(playerId, finalStacks);

  debugLog(`Captured ${finalStacks.length} item stack(s) for ${player.name}'s Death Room chest.`);
  return true;
}

function storeStacksInDeathRoomChest(dim, layout, stacks) {
  if (!stacks || stacks.length === 0) return;
  const dr = layout.tower.deathRoom;
  const c1 = dim.getBlock(dr.chestPrimary)?.getComponent("minecraft:inventory")?.container;
  const c2 = dim.getBlock(dr.chestSecondary)?.getComponent("minecraft:inventory")?.container;

  const overflow = [];
  for (const stack of stacks) {
    let rem = stack;
    if (c1 && rem) {
      try { rem = c1.addItem(rem); } catch { /* ignore */ }
    }
    if (c2 && rem) {
      try { rem = c2.addItem(rem); } catch { /* ignore */ }
    }
    if (rem) overflow.push(rem);
  }

  // Edge safety if chest already had >54 stacks: drop neatly beside chest inside sealed room
  for (const rem of overflow) {
    try {
      dim.spawnItem(rem, {
        x: dr.chestPrimary.x + 0.5,
        y: dr.chestPrimary.y + 1.1,
        z: dr.chestPrimary.z + 0.5
      });
    } catch {
      // Ignore
    }
  }
}

/**
 * Sweeps any items still sitting inside the Death Room double chest back into the player's inventory
 * when they press GIVE UP or CONTINUE so nobody accidentally leaves their Authrift or gear behind!
 */
function sweepRemainingChestItemsToPlayer(dim, layout, player) {
  if (!isValidEntity(player)) return;
  const dr = layout.tower.deathRoom;
  const pCont = player.getComponent("minecraft:inventory")?.container;
  if (!pCont) return;

  const seenContainers = [];
  const c1 = dim.getBlock(dr.chestPrimary)?.getComponent("minecraft:inventory")?.container;
  if (c1) seenContainers.push(c1);
  // Only scan c2 separately if c1 isn't already linked as a 54-slot double chest
  if (!c1 || c1.size <= 27) {
    const c2 = dim.getBlock(dr.chestSecondary)?.getComponent("minecraft:inventory")?.container;
    if (c2) seenContainers.push(c2);
  }

  let swept = 0;
  for (const chestCont of seenContainers) {
    for (let i = 0; i < chestCont.size; i++) {
      const it = chestCont.getItem(i);
      if (!it) continue;
      const rem = pCont.addItem(it.clone());
      if (!rem) {
        chestCont.setItem(i, undefined);
        swept++;
      } else {
        chestCont.setItem(i, rem);
      }
    }
  }

  if (swept > 0) {
    try {
      player.sendMessage(`§7Recovered §f${swept}§7 remaining stack(s) from the Death Room chest.`);
    } catch {
      // Ignore
    }
  }
}

/**
 * Prepares the Tower Death Room chunks via tickingarea, places the player's saved items into the Double Chest,
 * and teleports them into the Badrock Choice Room.
 */
export function sendPlayerToDeathRoom(player, options = {}) {
  if (!isValidEntity(player)) return false;
  const lampadia = getLampadiaDimension();
  if (!lampadia) return false;

  const seed = getLampadiaSeed();
  const layout = getLampadiaLayout(seed);
  const T = layout.tower;
  const dr = T.deathRoom;
  const tcx = Math.floor(T.x / 16);
  const tcz = Math.floor(T.z / 16);
  const areaName = DOOM_CONFIG.LAMPADIA.WARP_TICKING_AREA;

  try { lampadia.runCommand(`tickingarea remove ${areaName}`); } catch { /* ignore */ }
  try {
    lampadia.runCommand(`tickingarea add circle ${T.x} 0 ${T.z} 3 ${areaName} true`);
  } catch {
    // Ignore
  }

  let attempts = 0;
  const poll = system.runInterval(() => {
    attempts++;
    if (!isValidEntity(player)) {
      system.clearRun(poll);
      try { lampadia.runCommand(`tickingarea remove ${areaName}`); } catch { /* ignore */ }
      return;
    }

    const centerReady = generateChunkImmediate(lampadia, tcx, tcz, seed);
    if (!centerReady && attempts < 20) return;

    system.clearRun(poll);

    // Ensure the full Tower 3x3 chunk footprint around the Death Room is generated & stamped
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        generateChunkImmediate(lampadia, tcx + dx, tcz + dz, seed);
        stampStructuresForChunk(lampadia, tcx + dx, tcz + dz, seed);
      }
    }

    // Teleport player right inside the sealed Badrock Death Room facing the North choice wall!
    try {
      player.teleport(dr.spawnPos, {
        dimension: lampadia,
        facingLocation: { x: T.x + 0.5, y: dr.minY + 2.5, z: dr.minZ + 0.5 },
        keepVelocity: false
      });
      enterLampadiaState(player);
    } catch {
      // Ignore
    }

    // Transfer saved items into the Double Chest (2 ticks later so Bedrock links both chest halves!)
    const savedStacks = pendingChestItems.get(player.id);
    if (savedStacks && savedStacks.length > 0) {
      pendingChestItems.delete(player.id);
      if (world.gameRules.keepInventory && !options.debugWarp) {
        clearPlayerInventoryCompletely(player);
      }
      system.runTimeout(() => {
        storeStacksInDeathRoomChest(lampadia, layout, savedStacks);
      }, 2);
    }

    if (!options.debugWarp) {
      try {
        player.onScreenDisplay.setTitle("§f§lTHE SEALED PERCH", {
          subtitle: "§7Your items are safe in the chest behind you. Choose your fate.",
          fadeInDuration: 8,
          stayDuration: 70,
          fadeOutDuration: 14
        });
        player.playSound("block.respawn_anchor.ambient", { volume: 0.7, pitch: 0.7 });
      } catch {
        // Ignore
      }
    }

    system.runTimeout(() => {
      try { lampadia.runCommand(`tickingarea remove ${areaName}`); } catch { /* ignore */ }
    }, 50);
  }, 2);

  return true;
}

/**
 * Intercepts player respawn after dying in Lampadia -> routes directly to the Badrock Choice Room!
 */
export function handleLampadiaPlayerRespawn(player) {
  if (!isValidEntity(player)) return false;
  let pending = false;
  try {
    pending = player.getDynamicProperty(DOOM_CONFIG.LAMPADIA.DEATH_PENDING_PROP) === true;
  } catch {
    pending = false;
  }
  if (!pending) return false;

  // Delay 2 ticks after respawn so Bedrock finishes resetting player state
  system.runTimeout(() => {
    if (!isValidEntity(player)) return;
    sendPlayerToDeathRoom(player, { debugWarp: false });
  }, 2);
  return true;
}

// ==========================================
// STRICT DEATH-ONLY PROTECTION (UNBREAKABLE WINDOWS, WALLS, BUTTONS & CHEST)
// ==========================================

export function handleDeathRoomBlockBreak(event) {
  const blk = event.block;
  if (!blk) return;
  if (isInsideDeathRoom(blk.dimension, blk.location.x, blk.location.y, blk.location.z)) {
    event.cancel = true;
  }
}

export function handleDeathRoomBlockPlaceAfter(event) {
  const blk = event.block;
  if (!blk) return;
  const dim = event.dimension ?? blk.dimension;
  if (!dim) return;
  if (isInsideDeathRoom(dim, blk.location.x, blk.location.y, blk.location.z)) {
    try {
      blk.setType("minecraft:air");
    } catch {
      // Ignore
    }
  }
}

export function handleDeathRoomExplosion(event) {
  if (!isLampadiaDimension(event.dimension)) return;
  const impacted = event.getImpactedBlocks();
  if (!impacted || impacted.length === 0) return;

  const filtered = impacted.filter(
    (b) => !isInsideDeathRoom(event.dimension, b.location.x, b.location.y, b.location.z)
  );
  if (filtered.length !== impacted.length) {
    event.setImpactedBlocks(filtered);
  }
}

// ==========================================
// CHOICE BUTTON HANDLER: GIVE UP vs CONTINUE
// ==========================================

function cancelActiveBossFightForGiveUp() {
  const dooms = getAllActiveDooms();
  for (const doom of dooms) {
    const dim = doom.dimension;
    const loc = { x: doom.location.x, y: doom.location.y, z: doom.location.z };
    clearDoombotsNear(dim, loc, 128);
    try {
      doom.remove();
    } catch {
      // Ignore
    }
    clearStormIfNoDoomsRemain(dim);
  }

  // Sweep any stray Doombots across all dimensions
  for (const dimId of DOOM_CONFIG.DIMENSIONS) {
    try {
      const dim = world.getDimension(dimId);
      const bots = dim.getEntities({ type: DOOM_CONFIG.DOOMBOT_ID });
      for (const b of bots) {
        if (isValidEntity(b)) {
          try { b.remove(); } catch { /* ignore */ }
        }
      }
    } catch {
      // Ignore
    }
  }

  stopBgmForAll();
  for (const p of world.getAllPlayers()) {
    clearGreenSky(p);
  }
}

export function handleDeathRoomButtonPush(event) {
  const blk = event.block;
  const source = event.source;
  if (!blk || !isValidEntity(source) || source.typeId !== "minecraft:player") return;
  if (!isLampadiaDimension(blk.dimension)) return;

  const layout = getLampadiaLayout();
  const dr = layout.tower.deathRoom;
  const bx = blk.location.x;
  const by = blk.location.y;
  const bz = blk.location.z;

  const isGiveUp =
    bx === dr.giveUpButton.x && by === dr.giveUpButton.y && bz === dr.giveUpButton.z;
  const isContinue =
    bx === dr.continueButton.x && by === dr.continueButton.y && bz === dr.continueButton.z;

  if (!isGiveUp && !isContinue) return;

  const now = system.currentTick;
  const prev = lastButtonTick.get(source.id) ?? -999;
  if (now - prev < 20) return;
  lastButtonTick.set(source.id, now);

  // Sweep any unlooted items safely back to player before teleporting out
  sweepRemainingChestItemsToPlayer(blk.dimension, layout, source);

  try {
    source.setDynamicProperty(DOOM_CONFIG.LAMPADIA.DEATH_PENDING_PROP, false);
  } catch {
    // Ignore
  }

  if (isGiveUp) {
    exitLampadiaState(source);
    returnFromLampadia(source);
    try {
      source.playSound("beacon.deactivate", { volume: 0.8, pitch: 0.7 });
      source.sendMessage("§7You left §fLampadia§7 and returned safely to the Overworld.");
    } catch {
      // Ignore
    }
    debugLog(`${source.name} chose GIVE UP -> returned safely to Overworld.`);
    return;
  }

  if (isContinue) {
    try {
      const hp = source.getComponent("minecraft:health");
      if (hp) hp.setCurrentValue(hp.effectiveMax);
      source.playSound("beacon.power", { volume: 0.8, pitch: 1.25 });
      source.sendMessage("§aYou chose to continue. §7Returning to Lampadia's entrance...");
    } catch {
      // Ignore
    }
    teleportToLampadia(source, { x: 0, z: 0 }, (p) => {
      enterLampadiaState(p);
    });
    debugLog(`${source.name} chose CONTINUE -> warped back to Lampadia spawn.`);
  }
}

export function handleDeathRoomPlayerLeave(playerId) {
  lastButtonTick.delete(playerId);
}
