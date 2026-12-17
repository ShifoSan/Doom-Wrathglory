// Mystic Cloak Relic Engine — Dr. Doom Boss Reward (Milestone 5 — v0.9.2)
// Complete Refined Ability Suite:
//  1. Smooth Native Sovereign Levitation:
//     - Fall Damage Immunity while worn
//     - Hold Sneak mid-air: look upward (view.y > 0.45) to smoothly Levitate upward; look level/down to Smooth-Glide via native slow_falling
//       (Zero applyKnockback rubberbanding; respects Lampadia's ambient slow_falling & Authrift Mace smashes!)
//  2. Responsive 1-Tick Arcane Blink (Double-Sneak within 0.8s, 5.0s cooldown):
//     - Teleports up to 9.5 blocks forward with emerald shockwaves & portal SFX
//  3. Infinite Monarch Passives while worn (cleanly stripped on unequip):
//     - Regeneration II (amplifier 1), Strength II (amplifier 1), Health Boost III (amplifier 2, zero heart-reset refresh!), Fire & Lightning Immunity
//  4. Refined Reactive Sovereign Aegis (7.0s cooldown — Epic Boss Relic tier):
//     - Mitigates 65% incoming combat damage, grants 1.5s Resistance II combo buffer, reflects 5 magic dmg + knockback, spawns Aegis + shockwave
//  5. Automatic Light-Level Night Vision (hysteresis <= 6 ON / >= 8 OFF, 320-tick flicker-free refresh):
//     - Automatically evaluates sky light + time of day + nearby light-emitting blocks across all dimensions (including Lampadia!)
//  6. Explosive Ranged Attacks:
//     - Any ranged projectile (arrow, snowball, egg, trident, wind charge, etc.) fired by a cloaked player detonates on impact!
//       (Excludes Sovereign's Sigil & Authrift projectile so Doom Altar & Authrift 5x5x5 never conflict.)
//  7. Vampiric Lifesteal (Close-Range Kill Reward) + Proximity Combat Regeneration (r=4):
//     - Defeating any living mob within 7 blocks grants +6 HP instant heal & Absorption II (4 golden hearts for 15s)
//     - Whenever any living non-player entity is within 4 blocks (r=4), upgrades Regeneration to Level 3 for 2s (hidden particles)
//  8. Authrift Fast-Charge Synergy:
//     - Cuts Authrift spin-charge time from 3.0s down to 1.5s (30 ticks) via isWearingMysticCloak()

import { world, system, ItemStack, EquipmentSlot, EntityDamageCause } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  findSafeStandSpot,
  applyDirectionalKnockback,
  playArenaSound,
  debugLog
} from "../utils/entityUtils.js";
import { isLampadiaDimension } from "../dimension/worldGen.js";
import { isInsideDeathRoom } from "../dimension/lampadiaLayout.js";

// Per-player cloak runtime state
const cloakState = new Map();
let cloakStep = 0;

// Deduplicate ranged projectile explosions by projectile entity ID
const explodedProjectileIds = new Set();

const NON_LIVING_TYPES = new Set([
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
  "minecraft:snowball",
  "minecraft:egg",
  "minecraft:ender_pearl",
  "minecraft:thrown_trident",
  "minecraft:lightning_bolt",
  "minecraft:falling_block",
  "minecraft:area_effect_cloud",
  "minecraft:painting",
  "minecraft:armor_stand",
  "minecraft:tnt",
  DOOM_CONFIG.ARCANE_BOLT_ID,
  DOOM_CONFIG.SIGIL_PROJECTILE_ID,
  DOOM_CONFIG.AUTHRIFT_PROJECTILE_ID,
  DOOM_CONFIG.ORB_ENTITY_ID,
  DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN_TONGUE_ID,
  DOOM_CONFIG.LAMPADIA.TETHER.HOOK_ENTITY_ID
]);

const EXCLUDED_RANGED_PROJECTILES = new Set([
  DOOM_CONFIG.SIGIL_PROJECTILE_ID,
  DOOM_CONFIG.AUTHRIFT_PROJECTILE_ID
]);

// Known light-emitting blocks for accurate zero-Beta light-level detection
const BLOCK_LIGHT_EMISSION = {
  "minecraft:torch": 14,
  "minecraft:wall_torch": 14,
  "minecraft:soul_torch": 10,
  "minecraft:redstone_torch": 7,
  "minecraft:lantern": 15,
  "minecraft:soul_lantern": 10,
  "minecraft:glowstone": 15,
  "minecraft:sea_lantern": 15,
  "minecraft:shroomlight": 15,
  "minecraft:beacon": 15,
  "minecraft:jack_o_lantern": 15,
  "minecraft:lit_pumpkin": 15,
  "minecraft:redstone_lamp": 15,
  "minecraft:lit_redstone_lamp": 15,
  "minecraft:end_rod": 14,
  "minecraft:lava": 15,
  "minecraft:flowing_lava": 15,
  "minecraft:fire": 15,
  "minecraft:soul_fire": 10,
  "minecraft:campfire": 15,
  "minecraft:soul_campfire": 10,
  "minecraft:ochre_froglight": 15,
  "minecraft:verdant_froglight": 15,
  "minecraft:pearlescent_froglight": 15,
  "minecraft:copper_bulb": 15,
  "minecraft:magma": 3,
  "minecraft:crying_obsidian": 10,
  "minecraft:respawn_anchor": 11,
  "minecraft:portal": 11,
  "minecraft:end_portal": 15,
  "minecraft:glow_lichen": 7,
  "doom:lampadia_portal": 11
};

function getOrCreateState(playerId) {
  let st = cloakState.get(playerId);
  if (!st) {
    st = {
      wasSneaking: false,
      lastSneakTapTick: -999,
      blinkReadyTick: 0,
      aegisReadyTick: 0,
      aegisNotified: true,
      passivesApplied: false,
      levitationApplied: false,
      glideSlowFallApplied: false,
      nightVisionApplied: false,
      selfBlastSafeUntilTick: 0,
      lowHpSummonReadyTick: 0,
      prevVel: { x: 0, y: 0, z: 0 }
    };
    cloakState.set(playerId, st);
  }
  return st;
}

/**
 * Returns true if `player` is wearing `doom:mystic_cloak` in their Chestplate slot.
 */
export const MYSTIC_CLOAK_LORE = [
  "§9+8 Armor Toughness",
  "§9+3 Knockback Resistance",
  "§2Sovereign Relic of Dr. Doom"
];

/**
 * Creates a Mystic Cloak ItemStack stamped with its stat lore lines.
 */
export function createMysticCloakItem() {
  const stack = new ItemStack(DOOM_CONFIG.MYSTIC_CLOAK.ITEM_ID, 1);
  try {
    stack.setLore(MYSTIC_CLOAK_LORE);
  } catch {
    // Ignore
  }
  return stack;
}

function ensureCloakLoreStamped(player) {
  try {
    const eq = player.getComponent("minecraft:equippable");
    const chest = eq?.getEquipment(EquipmentSlot.Chest);
    if (!chest || chest.typeId !== DOOM_CONFIG.MYSTIC_CLOAK.ITEM_ID) return;
    const existing = chest.getLore();
    if (!existing || existing.length === 0) {
      chest.setLore(MYSTIC_CLOAK_LORE);
      eq.setEquipment(EquipmentSlot.Chest, chest);
    }
  } catch {
    // Ignore
  }
}

/**
 * Summons 5 Allied Doombots in a pentagon ring around the player to attack nearby enemies!
 */
function summonAlliedDoombotSquad(player, primaryEnemy = null) {
  const C = DOOM_CONFIG.MYSTIC_CLOAK;
  const dim = player.dimension;
  const origin = player.location;

  // Locate target to orient bots toward (prefer direct attacker, else nearest hostile mob)
  let focus = isValidEntity(primaryEnemy) && isLivingNonPlayer(primaryEnemy) ? primaryEnemy : null;
  if (!focus) {
    try {
      const nearby = dim.getEntities({ location: origin, maxDistance: 32 });
      let bestDist = Infinity;
      for (const e of nearby) {
        if (!isLivingNonPlayer(e)) continue;
        if (e.hasTag(C.ALLY_DOOMBOT_TAG)) continue;
        const d = Math.hypot(e.location.x - origin.x, e.location.z - origin.z);
        if (d < bestDist) {
          bestDist = d;
          focus = e;
        }
      }
    } catch {
      focus = null;
    }
  }

  const count = C.LOW_HP_DOOMBOT_COUNT;
  let spawned = 0;

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + 0.3;
    const ox = Math.cos(angle) * 2.8;
    const oz = Math.sin(angle) * 2.8;
    const spot = findSafeStandSpot(dim, origin, ox, oz);

    try {
      const bot = dim.spawnEntity(DOOM_CONFIG.DOOMBOT_ID, spot);
      bot.triggerEvent("doom:set_player_ally");
      bot.addTag(C.ALLY_DOOMBOT_TAG);

      if (focus && isValidEntity(focus)) {
        try {
          bot.teleport(spot, {
            facingLocation: { x: focus.location.x, y: focus.location.y + 1.0, z: focus.location.z }
          });
        } catch {
          // Ignore
        }
      }
      dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, spot);
      spawned++;
    } catch {
      // Ignore individual spawn error
    }
  }

  if (spawned > 0) {
    playArenaSound(dim, origin, "mob.evocation_illager.prepare_summon", { volume: 0.9, pitch: 0.95 }, 36);
    playArenaSound(dim, origin, "mob.endermen.portal", { volume: 0.8, pitch: 1.05 }, 36);
    debugLog(`${player.name}'s Mystic Cloak summoned §a${spawned} Allied Doombots§r at <=30% HP!`);
  }
}

export function isWearingMysticCloak(player) {
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return false;
  try {
    const chest = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Chest);
    return Boolean(chest && chest.typeId === DOOM_CONFIG.MYSTIC_CLOAK.ITEM_ID);
  } catch {
    return false;
  }
}

function healPlayerImmediate(player, amount) {
  if (!isValidEntity(player) || amount <= 0) return;
  try {
    const hp = player.getComponent("minecraft:health");
    if (hp && hp.currentValue > 0) {
      hp.setCurrentValue(Math.min(hp.effectiveMax, hp.currentValue + amount));
    }
  } catch {
    // Ignore
  }
}

function isLivingNonPlayer(entity) {
  if (!isValidEntity(entity)) return false;
  if (entity.typeId === "minecraft:player") return false;
  if (NON_LIVING_TYPES.has(entity.typeId)) return false;
  try { if (entity.hasTag(DOOM_CONFIG.MYSTIC_CLOAK.ALLY_DOOMBOT_TAG)) return false; } catch { /* ignore */ }
  try {
    return Boolean(entity.getComponent("minecraft:health"));
  } catch {
    return false;
  }
}

function clearCloakEffectsOnUnequip(player, st) {
  if (!st) return;
  const inLampadia = isLampadiaDimension(player.dimension);

  if (st.passivesApplied) {
    st.passivesApplied = false;
    try { player.removeEffect("regeneration"); } catch { /* ignore */ }
    try { player.removeEffect("strength"); } catch { /* ignore */ }
    try { player.removeEffect("health_boost"); } catch { /* ignore */ }
    try { player.removeEffect("fire_resistance"); } catch { /* ignore */ }
  }
  if (st.levitationApplied) {
    st.levitationApplied = false;
    try { player.removeEffect("levitation"); } catch { /* ignore */ }
  }
  if (st.glideSlowFallApplied) {
    st.glideSlowFallApplied = false;
    if (!inLampadia) {
      try { player.removeEffect("slow_falling"); } catch { /* ignore */ }
    }
  }
  if (st.nightVisionApplied) {
    st.nightVisionApplied = false;
    try { player.removeEffect("night_vision"); } catch { /* ignore */ }
  }
  st.wasSneaking = false;
}

// ==========================================
// ABILITY C: 1-TICK RESPONSIVE DOUBLE-SNEAK ARCANE BLINK (0.8s window, 5s cooldown)
// ==========================================

function isClearStandSpace(dim, x, y, z) {
  const bx = Math.floor(x);
  const by = Math.floor(y);
  const bz = Math.floor(z);
  try {
    const feet = dim.getBlock({ x: bx, y: by, z: bz });
    const head = dim.getBlock({ x: bx, y: by + 1, z: bz });
    const fOk = !feet || feet.isAir || feet.isLiquid || feet.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL;
    const hOk = !head || head.isAir || head.isLiquid || head.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL;
    return fOk && hOk;
  } catch {
    return false;
  }
}

function executePlayerArcaneBlink(player, st) {
  const C = DOOM_CONFIG.MYSTIC_CLOAK;
  const dim = player.dimension;
  const pLoc = player.location;

  try {
    if (player.getDynamicProperty(DOOM_CONFIG.SUMMON.CUTSCENE_LOCK_PROP) === true) return false;
  } catch {
    // Ignore
  }
  if (isInsideDeathRoom(dim, pLoc.x, pLoc.y, pLoc.z, 1)) return false;

  let dir;
  try {
    dir = player.getViewDirection();
  } catch {
    return false;
  }
  const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const vx = dir.x / len;
  const vy = Math.max(-0.55, Math.min(0.65, dir.y / len));
  const vz = dir.z / len;

  const maxDist = C.BLINK_DISTANCE;
  let bestPos = null;

  for (let d = 1.0; d <= maxDist; d += 0.5) {
    const tx = pLoc.x + vx * d;
    const ty = pLoc.y + vy * d;
    const tz = pLoc.z + vz * d;

    if (isInsideDeathRoom(dim, tx, ty, tz, 1)) break;

    if (isClearStandSpace(dim, tx, ty, tz)) {
      bestPos = { x: tx, y: ty, z: tz };
    } else if (isClearStandSpace(dim, tx, ty + 1.0, tz)) {
      bestPos = { x: tx, y: ty + 1.0, z: tz };
    } else {
      break;
    }
  }

  if (!bestPos || Math.hypot(bestPos.x - pLoc.x, bestPos.y - pLoc.y, bestPos.z - pLoc.z) < 1.5) {
    return false;
  }

  const oldPos = { x: pLoc.x, y: pLoc.y, z: pLoc.z };
  st.blinkReadyTick = system.currentTick + C.BLINK_COOLDOWN_TICKS;

  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, oldPos);
    player.teleport(bestPos, { keepVelocity: false });
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, bestPos);
  } catch {
    return false;
  }

  playArenaSound(dim, oldPos, "mob.endermen.portal", { volume: 0.85, pitch: 1.15 }, 32);
  playArenaSound(dim, bestPos, "mob.endermen.portal", { volume: 0.85, pitch: 1.35 }, 32);
  debugLog(`${player.name} used Mystic Cloak Arcane Blink!`);
  return true;
}

/**
 * 1-tick realtime hook: ultra-responsive Double-Sneak Arcane Blink (0.8s window)
 * + clean zero-jitter Sovereign Levitation / Glide control!
 */
export function tickMysticCloakRealtime() {
  const now = system.currentTick;
  const C = DOOM_CONFIG.MYSTIC_CLOAK;

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    const wearing = isWearingMysticCloak(player);
    const st = cloakState.get(player.id);

    if (!wearing) {
      if (st) clearCloakEffectsOnUnequip(player, st);
      continue;
    }

    const activeSt = st || getOrCreateState(player.id);
    try {
      const v = player.getVelocity();
      activeSt.prevVel = { x: v.x, y: v.y, z: v.z };
    } catch {
      // Ignore
    }

    let sneaking = false;
    let onGround = true;
    let airborneFree = false;
    try {
      sneaking = Boolean(player.isSneaking);
      onGround = Boolean(player.isOnGround);
      airborneFree = !onGround && !player.isInWater && !player.isFlying && !player.isGliding && !player.isClimbing;
    } catch {
      sneaking = false;
    }

    // 1. Double-Sneak Arcane Blink (0.8s = 16-tick window, 5s = 100-tick cooldown)
    if (sneaking && !activeSt.wasSneaking) {
      if (now - activeSt.lastSneakTapTick <= C.DOUBLE_SNEAK_WINDOW_TICKS && now >= activeSt.blinkReadyTick) {
        activeSt.lastSneakTapTick = -999;
        executePlayerArcaneBlink(player, activeSt);
      } else {
        activeSt.lastSneakTapTick = now;
      }
    }
    activeSt.wasSneaking = sneaking;

    // 2. Refined Smooth Native Sovereign Levitation (zero applyKnockback jitter!)
    const inLampadia = isLampadiaDimension(player.dimension);

    if (sneaking && airborneFree) {
      let lookY = 0;
      try {
        lookY = player.getViewDirection().y;
      } catch {
        lookY = 0;
      }

      if (lookY > C.LEVITATE_LOOK_UP_THRESHOLD) {
        // Looking upward while sneaking mid-air -> smooth native upward Levitation!
        if (activeSt.glideSlowFallApplied && !inLampadia) {
          activeSt.glideSlowFallApplied = false;
          try { player.removeEffect("slow_falling"); } catch { /* ignore */ }
        }
        if (now % 3 === 0 || !activeSt.levitationApplied) {
          try {
            player.addEffect("levitation", 8, { amplifier: 1, showParticles: false });
            activeSt.levitationApplied = true;
          } catch {
            // Ignore
          }
        }
      } else {
        // Looking level or down while sneaking mid-air -> buttery-smooth native Slow-Falling glide!
        if (activeSt.levitationApplied) {
          activeSt.levitationApplied = false;
          try { player.removeEffect("levitation"); } catch { /* ignore */ }
        }
        if (!inLampadia && (now % 3 === 0 || !activeSt.glideSlowFallApplied)) {
          try {
            player.addEffect("slow_falling", 8, { amplifier: 0, showParticles: false });
            activeSt.glideSlowFallApplied = true;
          } catch {
            // Ignore
          }
        }
      }

      // Subtle emerald hover wisps underfoot
      if (now % 6 === 0) {
        try {
          player.dimension.spawnParticle("minecraft:totem_particle", {
            x: player.location.x + (Math.random() - 0.5) * 0.45,
            y: player.location.y + 0.08,
            z: player.location.z + (Math.random() - 0.5) * 0.45
          });
        } catch {
          // Ignore
        }
      }
    } else {
      // Released Sneak or touched ground -> immediately release levitation/glide cleanly!
      if (activeSt.levitationApplied) {
        activeSt.levitationApplied = false;
        try { player.removeEffect("levitation"); } catch { /* ignore */ }
      }
      if (activeSt.glideSlowFallApplied) {
        activeSt.glideSlowFallApplied = false;
        if (!inLampadia) {
          try { player.removeEffect("slow_falling"); } catch { /* ignore */ }
        }
      }
    }
  }
}

// ==========================================
// AUTOMATIC LIGHT-LEVEL DETECTOR (NIGHT VISION)
// ==========================================

function getBlockLightEmission(blk) {
  if (!blk) return 0;
  const id = blk.typeId;
  if (id === "minecraft:air") return 0;

  if (id === DOOM_CONFIG.LAMPADIA.BLOCKS.OCULARITE) {
    try {
      const val = blk.permutation.getState(DOOM_CONFIG.LAMPADIA.OCULARITE.STATE_KEY);
      return typeof val === "number" ? val : 0;
    } catch {
      return 0;
    }
  }

  if (id.startsWith("minecraft:light_block_")) {
    const parsed = parseInt(id.slice("minecraft:light_block_".length), 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (id === "minecraft:light_block") {
    try {
      const lv = blk.permutation.getState("block_light_level");
      return typeof lv === "number" ? lv : 0;
    } catch {
      return 0;
    }
  }

  return BLOCK_LIGHT_EMISSION[id] ?? 0;
}

function estimateAmbientLightLevel(player) {
  const dim = player.dimension;
  const cx = Math.floor(player.location.x);
  const cy = Math.floor(player.location.y + 1.0);
  const cz = Math.floor(player.location.z);

  // Use native lightLevel if exposed by engine
  try {
    const centerBlk = dim.getBlock({ x: cx, y: cy, z: cz });
    if (centerBlk) {
      if (typeof centerBlk.lightLevel === "number") return centerBlk.lightLevel;
      if (typeof centerBlk.getLightLevel === "function") {
        const lv = centerBlk.getLightLevel();
        if (typeof lv === "number") return lv;
      }
    }
  } catch {
    // Fall through to deterministic estimator
  }

  // 1. Estimate Sky Light
  let skyLight = 0;
  const dimId = dim.id || "";
  if (dimId === "minecraft:overworld" || dimId === "overworld") {
    let time = 6000;
    try {
      time = world.getTimeOfDay();
    } catch {
      time = 6000;
    }

    let sunSky = 15;
    if (time >= 13200 && time <= 22800) {
      sunSky = 4; // Nighttime outdoors
    } else if (time > 12000 && time < 13200) {
      sunSky = Math.round(15 - ((time - 12000) / 1200) * 11);
    } else if (time > 22800) {
      sunSky = Math.round(4 + ((time - 22800) / 1200) * 11);
    }

    // Check if player is under a roof / inside a cave (scan up 1..24 blocks)
    let hasRoof = false;
    for (let dy = 1; dy <= 24; dy++) {
      try {
        const above = dim.getBlock({ x: cx, y: cy + dy, z: cz });
        if (
          above &&
          !above.isAir &&
          !above.isLiquid &&
          !above.typeId.includes("glass") &&
          !above.typeId.includes("leaves") &&
          !above.typeId.startsWith("minecraft:light_block")
        ) {
          hasRoof = true;
          break;
        }
      } catch {
        break;
      }
    }
    skyLight = hasRoof ? 0 : sunSky;
  }

  if (skyLight >= 10) return skyLight;

  // 2. Scan nearby block light sources (radius 5 horizontally, -2..+3 vertically)
  let maxBlockLight = 0;
  for (let dx = -5; dx <= 5; dx++) {
    const adx = Math.abs(dx);
    for (let dz = -5; dz <= 5; dz++) {
      const adz = Math.abs(dz);
      if (adx + adz > 7) continue;
      for (let dy = -2; dy <= 3; dy++) {
        const manh = adx + Math.abs(dy) + adz;
        if (15 - manh <= maxBlockLight) continue;
        try {
          const blk = dim.getBlock({ x: cx + dx, y: cy + dy, z: cz + dz });
          const em = getBlockLightEmission(blk);
          if (em > 0) {
            const eff = em - manh;
            if (eff > maxBlockLight) maxBlockLight = eff;
          }
        } catch {
          // Out of bounds
        }
      }
    }
  }

  return Math.max(skyLight, maxBlockLight);
}

// ==========================================
// 2-TICK / PERIODIC PASSIVES: REGEN II, STRENGTH II, HEALTH BOOST III, AUTO NIGHT VISION, R=4 REGEN III
// ==========================================

export function tickMysticCloak() {
  cloakStep++;
  const now = system.currentTick;
  const C = DOOM_CONFIG.MYSTIC_CLOAK;

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    const wearing = isWearingMysticCloak(player);
    const st = cloakState.get(player.id);

    if (!wearing) {
      if (st) clearCloakEffectsOnUnequip(player, st);
      continue;
    }

    const activeSt = st || getOrCreateState(player.id);

    // Subtle chime when Reactive Sovereign Aegis is ready again
    if (!activeSt.aegisNotified && now >= activeSt.aegisReadyTick) {
      activeSt.aegisNotified = true;
      try {
        player.playSound("note.chime", { volume: 0.35, pitch: 1.75 });
      } catch {
        // Ignore
      }
    }

    // 1. Proximity Combat Regeneration (r = 4 blocks -> Level 3 Regeneration for 2s, hidden particles!)
    //    Equivalent to: execute as @a at @s if entity @e[type=!player,r=4] run effect @s regeneration 2 2 true
    let hasCloseEntity = false;
    if (cloakStep % 5 === 0) {
      try {
        const near = player.dimension.getEntities({
          location: player.location,
          maxDistance: C.CLOSE_REGEN_RADIUS
        });
        for (const e of near) {
          if (isLivingNonPlayer(e)) {
            hasCloseEntity = true;
            break;
          }
        }
      } catch {
        hasCloseEntity = false;
      }

      if (hasCloseEntity) {
        try {
          player.addEffect("regeneration", 40, { amplifier: 2, showParticles: false });
        } catch {
          // Ignore
        }
      }
    }

    // 2. Infinite Passive Buffs (Regeneration II, Strength III, Health Boost III, Fire Resistance)
    if (cloakStep % 5 === 0 || !activeSt.passivesApplied) {
      if (!activeSt.passivesApplied) {
        ensureCloakLoreStamped(player);
      }
      activeSt.passivesApplied = true;
      try {
        // Never downgrade active Proximity Regen III (amplifier 2)!
        if (!hasCloseEntity) {
          const curRegen = player.getEffect("regeneration");
          if (!curRegen || curRegen.amplifier < 1 || (curRegen.amplifier === 1 && curRegen.duration < 45)) {
            player.addEffect("regeneration", 100, { amplifier: 1, showParticles: false });
          }
        }

        // Infinite Strength III (amplifier 2)
        const curStr = player.getEffect("strength");
        if (!curStr || curStr.amplifier < C.PASSIVE_STRENGTH_AMPLIFIER || curStr.duration < 45) {
          player.addEffect("strength", 100, { amplifier: C.PASSIVE_STRENGTH_AMPLIFIER, showParticles: false });
        }

        // Infinite Health Boost III (amplifier 2 -> +12 HP / +6 hearts)
        // Only refresh when remaining duration < 600 ticks so bonus hearts NEVER reset/flicker!
        const curHb = player.getEffect("health_boost");
        if (!curHb || curHb.amplifier !== 2 || curHb.duration < 600) {
          player.addEffect("health_boost", 2400, { amplifier: 2, showParticles: false });
        }

        // Fire & Lava Immunity
        const curFr = player.getEffect("fire_resistance");
        if (!curFr || curFr.duration < 45) {
          player.addEffect("fire_resistance", 100, { amplifier: 0, showParticles: false });
        }
      } catch {
        // Ignore
      }
    }

    // 3. Automatic Light-Level Night Vision (checked every 8 ticks with hysteresis <=6 ON / >=8 OFF)
    if (cloakStep % 4 === 0) {
      const light = estimateAmbientLightLevel(player);
      if (light <= C.NIGHT_VISION_ON_THRESHOLD) {
        try {
          const curNv = player.getEffect("night_vision");
          // Keep duration > 220 ticks so Bedrock's 10-second Night Vision flicker NEVER happens!
          if (!curNv || curNv.duration < 240) {
            player.addEffect("night_vision", 320, { amplifier: 0, showParticles: false });
          }
          activeSt.nightVisionApplied = true;
        } catch {
          // Ignore
        }
      } else if (light >= C.NIGHT_VISION_OFF_THRESHOLD && activeSt.nightVisionApplied) {
        activeSt.nightVisionApplied = false;
        try {
          player.removeEffect("night_vision");
        } catch {
          // Ignore
        }
      }
    }
  }
}

// ==========================================
// ENTITY HURT: FALL/FIRE/LIGHTNING IMMUNITY + REFINED 7s REACTIVE SOVEREIGN AEGIS
// ==========================================

export function handleMysticCloakHurt(hurtEvent) {
  const player = hurtEvent.hurtEntity;
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return;
  if (!isWearingMysticCloak(player)) return;

  const st = getOrCreateState(player.id);
  const C = DOOM_CONFIG.MYSTIC_CLOAK;
  const now = system.currentTick;
  const cause = hurtEvent.damageSource?.cause;
  const dmg = hurtEvent.damage || 0;
  const attacker = hurtEvent.damageSource?.damagingEntity;

  // 1. Fall, Fire, Lava & Lightning Immunity + point-blank self ranged blast protection
  if (
    cause === EntityDamageCause.fall ||
    cause === EntityDamageCause.lightning ||
    cause === EntityDamageCause.fire ||
    cause === EntityDamageCause.fireTick ||
    cause === EntityDamageCause.lava ||
    cause === EntityDamageCause.magma ||
    ((cause === EntityDamageCause.entityExplosion || cause === EntityDamageCause.blockExplosion) &&
      now <= st.selfBlastSafeUntilTick)
  ) {
    if (dmg > 0) {
      healPlayerImmediate(player, dmg);
    }
    return;
  }

  const isCombatHit =
    dmg > 0 &&
    ((isValidEntity(attacker) && attacker.id !== player.id) ||
      cause === EntityDamageCause.projectile ||
      cause === EntityDamageCause.sonicBoom ||
      cause === EntityDamageCause.magic ||
      cause === EntityDamageCause.entityExplosion ||
      cause === EntityDamageCause.blockExplosion);

  // 2A. +8 Armor Toughness: reduces heavy-hit armor penetration (scales up smoothly with hit size!)
  const bypassToughness =
    cause === EntityDamageCause.void ||
    cause === EntityDamageCause.starve ||
    cause === EntityDamageCause.suicide ||
    cause === EntityDamageCause.drowning;

  if (dmg > 0 && !bypassToughness) {
    const toughnessFactor = (C.ARMOR_TOUGHNESS / (C.ARMOR_TOUGHNESS + 18.0)) * Math.min(1.0, dmg / 8.0);
    const toughnessSaved = Math.min(dmg * 0.30, dmg * toughnessFactor);
    if (toughnessSaved >= 0.4) {
      healPlayerImmediate(player, toughnessSaved);
    }
  }

  // 2B. +3 Knockback Resistance: damps incoming combat knockback velocity cleanly without freezing movement!
  if (isCombatHit && isValidEntity(attacker) && attacker.id !== player.id) {
    const damp = C.KNOCKBACK_DAMPING_RATIO;
    const prevV = st.prevVel || { x: 0, y: 0, z: 0 };
    const ax = attacker.location.x;
    const az = attacker.location.z;
    system.run(() => {
      if (!isValidEntity(player)) return;
      try {
        const curV = player.getVelocity();
        const dvx = curV.x - prevV.x;
        const dvz = curV.z - prevV.z;
        // Project velocity impulse onto the away-from-attacker vector so we ONLY cancel knockback push!
        const outX = player.location.x - ax;
        const outZ = player.location.z - az;
        const outLen = Math.hypot(outX, outZ);
        if (outLen > 0.05) {
          const nx = outX / outLen;
          const nz = outZ / outLen;
          const pushedOut = dvx * nx + dvz * nz;
          if (pushedOut > 0.06) {
            const cancelH = Math.min(0.65, pushedOut * damp);
            player.applyKnockback({ x: -nx * cancelH, z: -nz * cancelH }, 0);
          }
        }
      } catch {
        // Ignore
      }
    });
  }

  // 2C. Refined Reactive Sovereign Aegis (7.0s cooldown, 65% mitigation, 1.5s Resistance II buffer, 5 counter-dmg + knockback)
  if (isCombatHit && now >= st.aegisReadyTick) {
    st.aegisReadyTick = now + C.AEGIS_COOLDOWN_TICKS;
    st.aegisNotified = false;

    const mitigated = Math.max(1, Math.round(dmg * C.AEGIS_MITIGATION_RATIO));
    healPlayerImmediate(player, mitigated);

    try {
      player.addEffect("resistance", 30, { amplifier: 1, showParticles: false });
      player.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AEGIS_SHIELD, player.location);
      player.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, player.location);
    } catch {
      // Ignore
    }
    playArenaSound(player.dimension, player.location, "item.shield.block", { volume: 0.95, pitch: 0.88 }, 32);
    playArenaSound(player.dimension, player.location, "beacon.power", { volume: 0.65, pitch: 1.5 }, 32);

    // Emerald counter-pulse on close attackers
    if (isValidEntity(attacker) && attacker.id !== player.id) {
      const dist = Math.hypot(
        attacker.location.x - player.location.x,
        attacker.location.z - player.location.z
      );
      if (dist <= 6.5) {
        applyDirectionalKnockback(
          attacker,
          attacker.location.x - player.location.x,
          attacker.location.z - player.location.z,
          1.65,
          0.38
        );
        try {
          attacker.applyDamage(C.AEGIS_REFLECT_DAMAGE, {
            cause: EntityDamageCause.magic,
            damagingEntity: player
          });
        } catch {
          // Ignore
        }
      }
    }
    debugLog(`${player.name}'s Reactive Sovereign Aegis mitigated ${mitigated} dmg (7s CD)!`);
  }

  // 3. Low-HP Sovereign Guard: when player drops to <= 30% HP, automatically summon 5 Allied Doombots!
  if (now >= st.lowHpSummonReadyTick) {
    try {
      const hp = player.getComponent("minecraft:health");
      if (hp && hp.currentValue > 0 && hp.effectiveMax > 0) {
        const ratio = hp.currentValue / hp.effectiveMax;
        if (ratio <= C.LOW_HP_SUMMON_THRESHOLD) {
          st.lowHpSummonReadyTick = now + C.LOW_HP_SUMMON_COOLDOWN_TICKS;
          summonAlliedDoombotSquad(player, attacker);
        }
      }
    } catch {
      // Ignore
    }
  }
}

// ==========================================
// RANGED ATTACK EXPLOSION HOOK (ANY PROJECTILE FIRED BY CLOAKED PLAYER)
// ==========================================

export function handleMysticCloakProjectileImpact(event) {
  const shooter = event.source;
  if (!isValidEntity(shooter) || shooter.typeId !== "minecraft:player") return;
  if (!isWearingMysticCloak(shooter)) return;

  const proj = event.projectile;
  if (proj) {
    try {
      if (EXCLUDED_RANGED_PROJECTILES.has(proj.typeId)) return;
    } catch {
      // Ignore
    }
    if (explodedProjectileIds.has(proj.id)) return;
    explodedProjectileIds.add(proj.id);
    const pid = proj.id;
    system.runTimeout(() => explodedProjectileIds.delete(pid), 20);
  }

  const dim = event.dimension ?? shooter.dimension;
  const hitPos = event.location;
  if (!dim || !hitPos) return;

  // Brief point-blank self-blast cushion if player throws snowball/arrow right at their own feet
  const distToShooter = Math.hypot(
    hitPos.x - shooter.location.x,
    hitPos.y - shooter.location.y,
    hitPos.z - shooter.location.z
  );
  if (distToShooter <= 4.0) {
    const st = getOrCreateState(shooter.id);
    st.selfBlastSafeUntilTick = system.currentTick + 3;
  }

  try {
    dim.createExplosion(hitPos, DOOM_CONFIG.MYSTIC_CLOAK.RANGED_EXPLOSION_POWER, {
      source: shooter,
      causesFire: false,
      breaksBlocks: true,
      allowUnderwater: true
    });
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_FLASH, hitPos);
  } catch {
    // Fallback explosion command if createExplosion is blocked
    try {
      dim.runCommand(
        `summon minecraft:tnt ${hitPos.x.toFixed(2)} ${hitPos.y.toFixed(2)} ${hitPos.z.toFixed(2)}`
      );
    } catch {
      // Ignore
    }
  }
}

// ==========================================
// VAMPIRIC LIFESTEAL (CLOSE-RANGE KILL REWARD: INSTANT HEAL + ABSORPTION HEARTS)
// ==========================================

export function handleMysticCloakKill(deadEntity, killerEntity) {
  if (!isValidEntity(killerEntity) || killerEntity.typeId !== "minecraft:player") return;
  if (!isWearingMysticCloak(killerEntity)) return;
  if (!isLivingNonPlayer(deadEntity)) return;

  const dist = Math.hypot(
    deadEntity.location.x - killerEntity.location.x,
    deadEntity.location.y - killerEntity.location.y,
    deadEntity.location.z - killerEntity.location.z
  );
  if (dist > DOOM_CONFIG.MYSTIC_CLOAK.VAMPIRIC_KILL_RANGE) return;

  const C = DOOM_CONFIG.MYSTIC_CLOAK;
  healPlayerImmediate(killerEntity, C.VAMPIRIC_HEAL_AMOUNT);

  try {
    killerEntity.addEffect("absorption", C.VAMPIRIC_ABSORPTION_TICKS, {
      amplifier: C.VAMPIRIC_ABSORPTION_AMPLIFIER,
      showParticles: false
    });
    killerEntity.dimension.spawnParticle("minecraft:heart_particle", {
      x: killerEntity.location.x,
      y: killerEntity.location.y + 1.9,
      z: killerEntity.location.z
    });
    killerEntity.playSound("random.orb", { volume: 0.75, pitch: 1.55 });
  } catch {
    // Ignore
  }
  debugLog(`${killerEntity.name} triggered Vampiric Lifesteal (+${C.VAMPIRIC_HEAL_AMOUNT} HP + Absorption II)!`);
}

export function handleMysticCloakPlayerLeave(playerId) {
  cloakState.delete(playerId);
}
