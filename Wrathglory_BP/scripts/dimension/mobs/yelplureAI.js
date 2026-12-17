// Yelplure Custom Horror AI Engine (Milestone 5 Phase 3 — v0.7.0)
// Exact Specs:
//  - Main hostile mob of Lampadia: 2x normal Zombie stats (40 HP, 6 base melee damage)
//  - Floating uncanny villager with bright glowstone inside its mouth lighting up surroundings (trailing light block)
//  - Bait Mode: hovers silently, ALWAYS stares directly at the nearest player from afar
//  - Terminator Mode: if a player enters its 7x7 area (|dx|<=3.5, |dz|<=3.5), locks permanently onto them
//    and chases everywhere at cat speed (~0.43 blocks/tick) until either it or the player dies!
//  - Drops 1 Gru Rune on death with equal 33.3% chances (Grute Rune / Gruwail Rune / Grudge Rune)

import { world, system, ItemStack, BlockPermutation, EntityDamageCause } from "@minecraft/server";
import { DOOM_CONFIG } from "../../config.js";
import {
  isValidEntity,
  isSurvivalTargetPlayer,
  setDoomProp,
  playArenaSound,
  applyDirectionalKnockback
} from "../../utils/entityUtils.js";
import { isInsideDeathRoom } from "../lampadiaLayout.js";

// Map<yelplureId, { mode, targetPlayerId, lightPos, lightDimId, baseHoverY, nextAttackTick, nextSoundTick, attackAnimEndTick }>
const yelpStates = new Map();

let cachedLightPerm = null;
let cachedAirPerm = null;

function getLightPerm() {
  if (!cachedLightPerm) {
    try {
      cachedLightPerm = BlockPermutation.resolve("minecraft:light_block_12");
    } catch {
      try {
        cachedLightPerm = BlockPermutation.resolve("minecraft:light_block", { block_light_level: 12 });
      } catch {
        cachedLightPerm = null;
      }
    }
  }
  if (!cachedAirPerm) {
    cachedAirPerm = BlockPermutation.resolve("minecraft:air");
  }
  return cachedLightPerm;
}

function getOrCreateState(yelp) {
  let st = yelpStates.get(yelp.id);
  if (!st) {
    st = {
      mode: "bait", // "bait" | "terminator"
      targetPlayerId: null,
      lightPos: null,
      lightDimId: null,
      baseHoverY: yelp.location.y,
      nextAttackTick: 0,
      nextSoundTick: system.currentTick + 40 + Math.floor(Math.random() * 80),
      attackAnimEndTick: 0
    };
    yelpStates.set(yelp.id, st);
  }
  return st;
}

function clearMouthLight(st) {
  if (!st || !st.lightPos || !st.lightDimId) return;
  try {
    const dim = world.getDimension(st.lightDimId);
    const blk = dim.getBlock(st.lightPos);
    if (blk && blk.typeId.startsWith("minecraft:light_block")) {
      blk.setPermutation(cachedAirPerm || BlockPermutation.resolve("minecraft:air"));
    }
  } catch {
    // Chunk unloaded or invalid
  }
  st.lightPos = null;
  st.lightDimId = null;
}

function updateMouthLight(yelp, st) {
  const lightPerm = getLightPerm();
  if (!lightPerm) return;

  const dim = yelp.dimension;
  const nx = Math.floor(yelp.location.x);
  const ny = Math.floor(yelp.location.y + 1.68);
  const nz = Math.floor(yelp.location.z);

  if (
    st.lightPos &&
    st.lightDimId === dim.id &&
    st.lightPos.x === nx &&
    st.lightPos.y === ny &&
    st.lightPos.z === nz
  ) {
    return;
  }

  clearMouthLight(st);

  if (ny < 1 || ny >= 111) return;
  try {
    const blk = dim.getBlock({ x: nx, y: ny, z: nz });
    if (blk && blk.isAir) {
      blk.setPermutation(lightPerm);
      st.lightPos = { x: nx, y: ny, z: nz };
      st.lightDimId = dim.id;
    }
  } catch {
    // Ignore
  }
}

function findGroundYBelow(dim, x, startY, z) {
  const bx = Math.floor(x);
  const bz = Math.floor(z);
  const sy = Math.floor(startY);
  for (let y = sy; y >= Math.max(1, sy - 14); y--) {
    try {
      const blk = dim.getBlock({ x: bx, y, z: bz });
      if (blk && !blk.isAir && !blk.isLiquid && blk.typeId !== DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL) {
        return y + 1.0;
      }
    } catch {
      break;
    }
  }
  return startY;
}

function isPassableAt(dim, x, y, z) {
  try {
    const b1 = dim.getBlock({ x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) });
    const b2 = dim.getBlock({ x: Math.floor(x), y: Math.floor(y + 1.4), z: Math.floor(z) });
    const ok1 = !b1 || b1.isAir || b1.isLiquid || b1.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL || b1.typeId.startsWith("minecraft:light_block");
    const ok2 = !b2 || b2.isAir || b2.isLiquid || b2.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL || b2.typeId.startsWith("minecraft:light_block");
    return ok1 && ok2;
  } catch {
    return false;
  }
}

function playYelplureTerminatorShriek(dim, loc) {
  playArenaSound(dim, loc, "mob.villager.death", { volume: 1.0, pitch: 0.46 }, 56);
  playArenaSound(dim, loc, "mob.endermen.stare", { volume: 0.85, pitch: 0.68 }, 56);
  playArenaSound(dim, loc, "mob.ghast.scream", { volume: 0.65, pitch: 0.58 }, 56);
}

function playYelplureBaitWhisper(dim, loc) {
  playArenaSound(dim, loc, "mob.villager.idle", { volume: 0.52, pitch: 0.42 + Math.random() * 0.14 }, 32);
  playArenaSound(dim, loc, "mob.endermen.idle", { volume: 0.25, pitch: 0.55 }, 28);
}

/**
 * If a player hits a baiting Yelplure from range, immediately trigger Terminator lock on the attacker!
 */
export function handleYelplureHurt(yelp, attacker) {
  if (!isValidEntity(yelp) || yelp.typeId !== DOOM_CONFIG.LAMPADIA.MOBS.YELPLURE_ID) return;
  if (!isValidEntity(attacker) || attacker.typeId !== "minecraft:player") return;
  if (!isSurvivalTargetPlayer(attacker)) return;

  const st = getOrCreateState(yelp);
  if (st.mode !== "terminator") {
    st.mode = "terminator";
    st.targetPlayerId = attacker.id;
    setDoomProp(yelp, "doom:state", "terminator");
    playYelplureTerminatorShriek(yelp.dimension, yelp.location);
  }
}

/**
 * Cleans up mouth light immediately and drops 1 Gru Rune with exact equal 33.3% chance each!
 */
export function handleYelplureDie(deadEntity) {
  if (!isValidEntity(deadEntity) || deadEntity.typeId !== DOOM_CONFIG.LAMPADIA.MOBS.YELPLURE_ID) {
    return false;
  }

  const st = yelpStates.get(deadEntity.id);
  if (st) {
    clearMouthLight(st);
    yelpStates.delete(deadEntity.id);
  }

  const I = DOOM_CONFIG.LAMPADIA.ITEMS;
  const runePool = [I.GRUTE_RUNE, I.GRUWAIL_RUNE, I.GRUDGE_RUNE];
  const chosenRune = runePool[Math.floor(Math.random() * runePool.length)];

  try {
    const dropPos = {
      x: deadEntity.location.x,
      y: deadEntity.location.y + 0.7,
      z: deadEntity.location.z
    };
    deadEntity.dimension.spawnItem(new ItemStack(chosenRune, 1), dropPos);
    playArenaSound(deadEntity.dimension, dropPos, "mob.villager.death", { volume: 0.85, pitch: 0.38 }, 36);
    playArenaSound(deadEntity.dimension, dropPos, "note.chime", { volume: 0.8, pitch: 1.5 }, 32);
  } catch {
    // Ignore
  }
  return true;
}

function updateSingleYelplure(yelp, now) {
  const Y = DOOM_CONFIG.LAMPADIA.MOBS.YELPLURE;
  const st = getOrCreateState(yelp);
  const dim = yelp.dimension;
  const loc = yelp.location;

  // Keep mouth glowstone illuminating surroundings cleanly
  updateMouthLight(yelp, st);

  // --- TERMINATOR MODE (Relentless Cat-Speed Pursuit until target or Yelplure dies!) ---
  if (st.mode === "terminator") {
    let target = null;
    if (st.targetPlayerId) {
      try { target = world.getEntity(st.targetPlayerId); } catch { target = null; }
    }

    // Check if target died, left dimension, switched to Creative/Spectator, or entered the sealed Death Room
    let targetAlive = false;
    if (
      isValidEntity(target) &&
      target.dimension.id === dim.id &&
      isSurvivalTargetPlayer(target) &&
      !isInsideDeathRoom(dim, target.location.x, target.location.y, target.location.z, 1)
    ) {
      try {
        const hp = target.getComponent("minecraft:health");
        targetAlive = Boolean(hp && hp.currentValue > 0);
      } catch {
        targetAlive = true;
      }
    }

    if (!targetAlive) {
      st.mode = "bait";
      st.targetPlayerId = null;
      st.baseHoverY = loc.y;
      setDoomProp(yelp, "doom:state", "bait");
      return;
    }

    const tLoc = target.location;
    const dx = tLoc.x - loc.x;
    const dy = (tLoc.y + 0.35) - loc.y;
    const dz = tLoc.z - loc.z;
    const dist = Math.hypot(dx, dy, dz);

    // Aggressive raspy chase cues
    if (now >= st.nextSoundTick) {
      st.nextSoundTick = now + 38 + Math.floor(Math.random() * 24);
      playArenaSound(dim, loc, "mob.villager.haggle", { volume: 0.72, pitch: 0.42 }, 40);
      playArenaSound(dim, loc, "mob.phantom.bite", { volume: 0.55, pitch: 0.75 }, 36);
    }

    // Cat-speed smooth floating chase (runs every 2 ticks -> step = CAT_SPEED_PER_TICK * 2!)
    if (dist > 1.25) {
      const step = Math.min(dist - 0.9, Y.CAT_SPEED_PER_TICK * 2.0);
      const nx = loc.x + (dx / dist) * step;
      const ny = loc.y + (dy / dist) * step;
      const nz = loc.z + (dz / dist) * step;

      let nextPos = null;
      if (isPassableAt(dim, nx, ny, nz)) {
        nextPos = { x: nx, y: ny, z: nz };
      } else if (isPassableAt(dim, nx, ny + 1.2, nz)) {
        // Effortlessly glide over low walls, fences, and Shunstone barriers!
        nextPos = { x: nx, y: ny + 1.15, z: nz };
      } else if (isPassableAt(dim, loc.x, loc.y + 1.0, loc.z)) {
        // Rise up to clear tall obstacles
        nextPos = { x: loc.x, y: loc.y + 0.85, z: loc.z };
      }

      if (nextPos) {
        try {
          yelp.teleport(nextPos, {
            facingLocation: { x: tLoc.x, y: tLoc.y + 1.4, z: tLoc.z }
          });
        } catch {
          // Ignore
        }
      }
    } else {
      try {
        yelp.teleport(loc, { facingLocation: { x: tLoc.x, y: tLoc.y + 1.4, z: tLoc.z } });
      } catch {
        // Ignore
      }
    }

    // Melee Attack (6 damage = 2x normal Zombie!)
    if (dist <= Y.ATTACK_REACH && now >= st.nextAttackTick) {
      st.nextAttackTick = now + Y.ATTACK_COOLDOWN_TICKS;
      st.attackAnimEndTick = now + 10;
      setDoomProp(yelp, "doom:state", "attack");

      try {
        target.applyDamage(Y.ATTACK_DAMAGE, {
          cause: EntityDamageCause.entityAttack,
          damagingEntity: yelp
        });
      } catch {
        try { target.applyDamage(Y.ATTACK_DAMAGE); } catch { /* ignore */ }
      }
      applyDirectionalKnockback(target, dx, dz, 0.85, 0.25);
      playArenaSound(dim, tLoc, "mob.villager.hit", { volume: 0.9, pitch: 0.42 }, 32);
      playArenaSound(dim, tLoc, "mob.zombie.wood", { volume: 0.65, pitch: 0.75 }, 32);
    } else if (now >= st.attackAnimEndTick) {
      setDoomProp(yelp, "doom:state", "terminator");
    }
    return;
  }

  // --- BAIT MODE: Hover Silently, Always Face Nearest Player, Trigger Terminator on 7x7 Entry! ---
  let nearestAny = null;
  let nearestDist = Infinity;
  let triggerTarget = null;

  try {
    const players = dim.getPlayers({ location: loc, maxDistance: 64 });
    for (const p of players) {
      if (!isValidEntity(p)) continue;
      const dx = p.location.x - loc.x;
      const dy = p.location.y - loc.y;
      const dz = p.location.z - loc.z;
      const d = Math.hypot(dx, dy, dz);
      if (d < nearestDist) {
        nearestDist = d;
        nearestAny = p;
      }

      // Exact 7x7 horizontal trigger box (|dx| <= 3.5 && |dz| <= 3.5) for Survival/Adventure players!
      if (
        !triggerTarget &&
        isSurvivalTargetPlayer(p) &&
        !isInsideDeathRoom(dim, p.location.x, p.location.y, p.location.z, 1) &&
        Math.abs(dx) <= Y.TRIGGER_HALF_EXTENT &&
        Math.abs(dz) <= Y.TRIGGER_HALF_EXTENT &&
        Math.abs(dy) <= 6.5
      ) {
        triggerTarget = p;
      }
    }
  } catch {
    // Ignore
  }

  if (triggerTarget) {
    st.mode = "terminator";
    st.targetPlayerId = triggerTarget.id;
    setDoomProp(yelp, "doom:state", "terminator");
    playYelplureTerminatorShriek(dim, loc);
    return;
  }

  // Gentle eerie hovering bob 1.4..2.0 blocks above ground, ALWAYS facing nearest player!
  if (now % 20 === 0) {
    const gy = findGroundYBelow(dim, loc.x, loc.y, loc.z);
    st.baseHoverY = gy + 1.45;
  }
  const hoverY = st.baseHoverY + Math.sin(now * 0.09) * 0.22;
  try {
    const opts = nearestAny
      ? { facingLocation: { x: nearestAny.location.x, y: nearestAny.location.y + 1.5, z: nearestAny.location.z } }
      : undefined;
    yelp.teleport({ x: loc.x, y: hoverY, z: loc.z }, opts);
  } catch {
    // Ignore
  }

  if (now >= st.nextSoundTick && nearestDist <= 34) {
    st.nextSoundTick = now + 120 + Math.floor(Math.random() * 110);
    playYelplureBaitWhisper(dim, loc);
  }
}

/**
 * 2-tick AI loop for all active Yelplures across dimensions + stale light cleanup on despawn.
 */
export function tickAllYelplures() {
  const now = system.currentTick;
  const yId = DOOM_CONFIG.LAMPADIA.MOBS.YELPLURE_ID;
  const aliveIds = new Set();

  for (const dimId of DOOM_CONFIG.DIMENSIONS) {
    let dim;
    try { dim = world.getDimension(dimId); } catch { continue; }
    let list = [];
    try { list = dim.getEntities({ type: yId }); } catch { continue; }

    for (const yelp of list) {
      if (!isValidEntity(yelp)) continue;
      aliveIds.add(yelp.id);
      updateSingleYelplure(yelp, now);
    }
  }

  if (now % 30 === 0) {
    for (const [id, st] of yelpStates) {
      if (!aliveIds.has(id)) {
        clearMouthLight(st);
        yelpStates.delete(id);
      }
    }
  }
}
