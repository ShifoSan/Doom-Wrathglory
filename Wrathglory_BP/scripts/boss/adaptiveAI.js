import { system, EquipmentSlot, EntityDamageCause } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  isIndestructibleBlock,
  isSurvivalTargetPlayer,
  getDoomProp,
  findCombatTargetPlayer,
  findSafeStandSpot,
  extinguishFireAround,
  playArenaSound,
  applyDirectionalKnockback,
  triggerCameraShake,
  debugLog
} from "../utils/entityUtils.js";
import { playDoomLine } from "./dialogue.js";
import {
  isBossBusyWithAbility,
  isBossAegisActive,
  activateSovereignAegis,
  grantAbilityCadenceBoost,
  castGravitySnare
} from "./abilities.js";

const adaptiveState = new Map();
// Track players holding Totem of Undying so we detect pops cleanly
const playerTotemTracker = new Map();
// Track players hiding inside 1x2/2x2 dirt/cobble boxes
const playerBoxTicks = new Map();

function getAdapt(doomId) {
  let st = adaptiveState.get(doomId);
  if (!st) {
    st = {
      damageHistory: [], // { tick, amount }
      rangedHits: [],    // tick timestamps
      nextWaterShockTick: 0,
      nextCaveRenovateTick: 0,
      nextPillarPullTick: 0,
      nextHighDpsTick: 0,
      nextKiteBlinkTick: 0,
      nextDirtBoxTick: 0,
      nextHornEggTick: 0,
      nextReedEggTick: 0,
      nextTotemEggTick: 0,
      renovating: false
    };
    adaptiveState.set(doomId, st);
  }
  return st;
}

export function cleanupAdaptiveState(doomId) {
  adaptiveState.delete(doomId);
}

// ==========================================
// 1. HIGH-DPS COUNTER-BURST & RANGED KITING DETECTION (ON HURT)
// ==========================================

export function recordBossDamageForAdaptiveAI(doom, hurtEvent) {
  if (!isValidEntity(doom)) return;
  const st = getAdapt(doom.id);
  const A = DOOM_CONFIG.ADAPTIVE;
  const now = system.currentTick;
  const dmg = hurtEvent.damage || 0;
  const source = hurtEvent.damageSource;
  const attacker = source?.damagingEntity;
  const cause = source?.cause;

  // --- High-DPS rolling window ---
  if (dmg > 0) {
    st.damageHistory.push({ tick: now, amount: dmg });
    const cutoff = now - A.HIGH_DPS_WINDOW_TICKS;
    st.damageHistory = st.damageHistory.filter((d) => d.tick >= cutoff);

    const totalBurst = st.damageHistory.reduce((sum, d) => sum + d.amount, 0);
    if (totalBurst >= A.HIGH_DPS_THRESHOLD && now >= st.nextHighDpsTick && !isBossAegisActive(doom.id)) {
      st.nextHighDpsTick = now + A.HIGH_DPS_COOLDOWN_TICKS;
      st.damageHistory = [];
      triggerHighDpsCounterBurst(doom);
    }
  }

  // --- Ranged-Kiting projectile counter ---
  if (
    (cause === EntityDamageCause.projectile || isValidEntity(source?.damagingProjectile)) &&
    isValidEntity(attacker) &&
    attacker.typeId === "minecraft:player"
  ) {
    const dist = Math.hypot(
      attacker.location.x - doom.location.x,
      attacker.location.z - doom.location.z
    );
    if (dist >= A.KITE_RANGE) {
      st.rangedHits.push(now);
      st.rangedHits = st.rangedHits.filter((t) => now - t <= 120);
      if (st.rangedHits.length >= A.KITE_PROJECTILE_HITS && now >= st.nextKiteBlinkTick) {
        st.nextKiteBlinkTick = now + A.KITE_BLINK_COOLDOWN_TICKS;
        st.rangedHits = [];
        triggerArcaneBlink(doom, attacker);
      }
    }
  }
}

function triggerHighDpsCounterBurst(doom) {
  if (!isValidEntity(doom)) return;
  const dim = doom.dimension;
  const loc = doom.location;

  playDoomLine(dim, loc, "adapt_dps_01", { force: true });
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, loc);
  } catch {
    // Ignore
  }
  playArenaSound(dim, loc, "random.explode", { volume: 0.65, pitch: 1.15 });
  triggerCameraShake(dim, loc, 24, 0.3, 0.35, "positional");

  // Push melee burst-spammers away
  try {
    const nearby = dim.getPlayers({ location: loc, maxDistance: 7.5 });
    for (const p of nearby) {
      if (!isSurvivalTargetPlayer(p)) continue;
      applyDirectionalKnockback(p, p.location.x - loc.x, p.location.z - loc.z, 2.2, 0.45);
    }
  } catch {
    // Ignore
  }

  // Pop emergency Sovereign Aegis + speed up ability cadence
  activateSovereignAegis(doom, { silent: true, skipGlobalLockout: true });
  grantAbilityCadenceBoost(doom.id, 180);

  debugLog("Adaptive AI -> §eHigh-DPS Counter-Burst§r triggered (shockwave + Aegis + cadence boost)!");
}

export function triggerArcaneBlink(doom, target) {
  if (!isValidEntity(doom) || !isValidEntity(target)) return false;
  const dim = doom.dimension;
  const oldLoc = { x: doom.location.x, y: doom.location.y, z: doom.location.z };

  // Blink behind/beside the kiting player (~2.8 blocks away)
  const view = target.getViewDirection();
  const hLen = Math.hypot(view.x, view.z);
  const fx = hLen > 0.01 ? view.x / hLen : 0;
  const fz = hLen > 0.01 ? view.z / hLen : 1;

  const blinkSpot = findSafeStandSpot(dim, target.location, -fx * 2.8, -fz * 2.8);

  playDoomLine(dim, oldLoc, "adapt_kite_02");
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, oldLoc);
    doom.teleport(blinkSpot, {
      facingLocation: { x: target.location.x, y: target.location.y + 1.4, z: target.location.z }
    });
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, blinkSpot);
  } catch {
    return false;
  }
  playArenaSound(dim, blinkSpot, "mob.endermen.portal", { volume: 0.9, pitch: 0.7 });

  debugLog("Adaptive AI -> §bArcane Blink§r closed gap on ranged kiter!");
  return true;
}

// ==========================================
// 2. ENVIRONMENTAL ADAPTATION (WATER, CAVE RENOVATION, ANTI-PILLAR, DIRT-BOX)
// ==========================================

function isBlockWater(dimension, loc) {
  try {
    const blk = dimension.getBlock({
      x: Math.floor(loc.x),
      y: Math.floor(loc.y),
      z: Math.floor(loc.z)
    });
    if (!blk) return false;
    return blk.typeId === "minecraft:water" || blk.typeId === "minecraft:flowing_water";
  } catch {
    return false;
  }
}

function checkWaterElectrification(doom, target, st, now) {
  const A = DOOM_CONFIG.ADAPTIVE;
  if (now < st.nextWaterShockTick) return false;

  const targetWet = target.isInWater || isBlockWater(doom.dimension, target.location);
  const doomWet = doom.isInWater || isBlockWater(doom.dimension, doom.location);
  if (!targetWet && !doomWet) return false;

  st.nextWaterShockTick = now + A.WATER_SHOCK_COOLDOWN_TICKS;
  const dim = doom.dimension;
  const shockPos = targetWet ? target.location : doom.location;

  playDoomLine(dim, doom.location, "env_water_01");
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.EMERALD_LIGHTNING, shockPos);
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, shockPos);
  } catch {
    // Ignore
  }
  playArenaSound(dim, shockPos, "ambient.weather.thunder", { volume: 0.55, pitch: 1.25 });

  // Lift Doom slightly above water if submerged
  if (doomWet) {
    try {
      doom.teleport({ x: doom.location.x, y: doom.location.y + 1.2, z: doom.location.z });
    } catch {
      // Ignore
    }
  }

  try {
    const victims = dim.getPlayers({ location: shockPos, maxDistance: A.WATER_SHOCK_RADIUS });
    for (const p of victims) {
      if (!isSurvivalTargetPlayer(p)) continue;
      if (p.isInWater || isBlockWater(dim, p.location)) {
        try {
          p.applyDamage(A.WATER_SHOCK_DAMAGE, {
            cause: EntityDamageCause.lightning,
            damagingEntity: doom
          });
        } catch {
          try { p.applyDamage(A.WATER_SHOCK_DAMAGE); } catch { /* ignore */ }
        }
        applyDirectionalKnockback(p, p.location.x - shockPos.x, p.location.z - shockPos.z, 1.1, 0.35);
      }
    }
  } catch {
    // Ignore
  }

  debugLog("Adaptive AI -> §3Water Electrification§r shocked submerged players!");
  return true;
}

function isInTightCave(doom) {
  const dim = doom.dimension;
  const cx = Math.floor(doom.location.x);
  const cy = Math.floor(doom.location.y);
  const cz = Math.floor(doom.location.z);

  // Check for low solid ceiling within 2..4 blocks above feet
  let hasLowCeiling = false;
  for (let dy = 2; dy <= 4; dy++) {
    try {
      const blk = dim.getBlock({ x: cx, y: cy + dy, z: cz });
      if (blk && !blk.isAir && !blk.isLiquid) {
        hasLowCeiling = true;
        break;
      }
    } catch {
      // Ignore
    }
  }
  if (!hasLowCeiling) return false;

  // Check how many cardinal sides have solid walls within 2 blocks
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let blockedSides = 0;
  for (const [dx, dz] of dirs) {
    for (const step of [1, 2]) {
      try {
        const blk = dim.getBlock({ x: cx + dx * step, y: cy + 1, z: cz + dz * step });
        if (blk && !blk.isAir && !blk.isLiquid) {
          blockedSides++;
          break;
        }
      } catch {
        // Ignore
      }
    }
  }
  return blockedSides >= 3;
}

/**
 * Staggered 7x5x7 cave clearing queued across multiple ticks (16 blocks/tick) -> zero FPS lag!
 */
function checkTightCaveRenovation(doom, st, now) {
  const A = DOOM_CONFIG.ADAPTIVE;
  if (st.renovating || now < st.nextCaveRenovateTick) return false;
  if (!isInTightCave(doom)) return false;

  st.renovating = true;
  st.nextCaveRenovateTick = now + A.CAVE_RENOVATE_COOLDOWN_TICKS;

  const dim = doom.dimension;
  const cx = Math.floor(doom.location.x);
  const cy = Math.floor(doom.location.y);
  const cz = Math.floor(doom.location.z);

  playDoomLine(dim, doom.location, "env_cave_01");
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, doom.location);
  } catch {
    // Ignore
  }
  playArenaSound(dim, doom.location, "random.explode", { volume: 0.7, pitch: 0.75 });
  triggerCameraShake(dim, doom.location, 24, 0.28, 0.45, "positional");

  // Build compact dome list (radius 3 horizontally, height 0..4 above feet)
  const queue = [];
  for (let dy = 0; dy <= 4; dy++) {
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        // Round off far corners for a natural dome
        if (dx * dx + dz * dz > 11) continue;
        queue.push({ x: cx + dx, y: cy + dy, z: cz + dz });
      }
    }
  }

  let idx = 0;
  const clearLoop = system.runInterval(() => {
    let processed = 0;
    while (idx < queue.length && processed < A.CAVE_BLOCKS_PER_TICK) {
      const pos = queue[idx++];
      processed++;
      try {
        const blk = dim.getBlock(pos);
        if (!blk || blk.isAir || blk.isLiquid) continue;
        if (isIndestructibleBlock(blk.typeId)) continue;
        blk.setType("minecraft:air");
      } catch {
        // Out of bounds
      }
    }

    if (idx >= queue.length) {
      system.clearRun(clearLoop);
      st.renovating = false;
    }
  }, 1);

  debugLog(`Adaptive AI -> §6Cave Renovation§r queued (${queue.length} blocks staggered @ ${A.CAVE_BLOCKS_PER_TICK}/tick).`);
  return true;
}

function checkAntiPillarPull(doom, target, st, now) {
  const A = DOOM_CONFIG.ADAPTIVE;
  if (now < st.nextPillarPullTick) return false;

  const dy = target.location.y - doom.location.y;
  const horiz = Math.hypot(target.location.x - doom.location.x, target.location.z - doom.location.z);
  if (dy < A.PILLAR_MIN_HEIGHT_DIFF || horiz > 18) return false;

  // Verify player is actually standing on blocks (not just mid-jump / elytra)
  const dim = doom.dimension;
  const px = Math.floor(target.location.x);
  const py = Math.floor(target.location.y);
  const pz = Math.floor(target.location.z);
  let onPillar = false;
  try {
    const below1 = dim.getBlock({ x: px, y: py - 1, z: pz });
    const below2 = dim.getBlock({ x: px, y: py - 2, z: pz });
    if (below1 && !below1.isAir && !below1.isLiquid && below2 && !below2.isAir && !below2.isLiquid) {
      onPillar = true;
    }
  } catch {
    return false;
  }
  if (!onPillar) return false;

  st.nextPillarPullTick = now + A.PILLAR_PULL_COOLDOWN_TICKS;

  // Brief 0.3s telegraph chime before shattering pillar & yanking player down
  playArenaSound(dim, target.location, "beacon.ambient", { volume: 0.75, pitch: 1.75 }, 32);
  playDoomLine(dim, doom.location, "atk_snare_01");

  system.runTimeout(() => {
    if (!isValidEntity(doom) || !isValidEntity(target)) return;
    const tpx = Math.floor(target.location.x);
    const tpy = Math.floor(target.location.y);
    const tpz = Math.floor(target.location.z);
    for (const offset of [1, 2]) {
      try {
        const blk = dim.getBlock({ x: tpx, y: tpy - offset, z: tpz });
        if (blk && !blk.isAir && !blk.isLiquid && !isIndestructibleBlock(blk.typeId)) {
          blk.setType("minecraft:air");
        }
      } catch {
        // Ignore
      }
    }
    try {
      dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, target.location);
    } catch {
      // Ignore
    }
    playArenaSound(dim, target.location, "mob.shulker.shoot", { volume: 0.9, pitch: 0.55 });
    applyDirectionalKnockback(
      target,
      doom.location.x - target.location.x,
      doom.location.z - target.location.z,
      1.95,
      -0.35
    );
  }, 6);

  debugLog("Adaptive AI -> §dAnti-Pillar Gravity Pull§r shattered pillar & yanked player down!");
  return true;
}

function checkDirtBoxHiding(doom, target, st, now) {
  const A = DOOM_CONFIG.ADAPTIVE;
  if (now < st.nextDirtBoxTick) return false;

  const dim = doom.dimension;
  const px = Math.floor(target.location.x);
  const py = Math.floor(target.location.y);
  const pz = Math.floor(target.location.z);

  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let walls = 0;
  let hasRoof = false;

  try {
    const roof = dim.getBlock({ x: px, y: py + 2, z: pz });
    hasRoof = Boolean(roof && !roof.isAir && !roof.isLiquid);
    for (const [dx, dz] of dirs) {
      const b1 = dim.getBlock({ x: px + dx, y: py + 1, z: pz + dz });
      if (b1 && !b1.isAir && !b1.isLiquid) walls++;
    }
  } catch {
    return false;
  }

  if (hasRoof && walls === 4) {
    const prev = playerBoxTicks.get(target.id) || 0;
    const next = prev + DOOM_CONFIG.TICK_RATE;
    playerBoxTicks.set(target.id, next);

    if (next >= 60) {
      playerBoxTicks.set(target.id, 0);
      st.nextDirtBoxTick = now + A.DIRT_BOX_COOLDOWN_TICKS;

      // Blast open the box walls facing Doom
      for (const [dx, dz] of dirs) {
        for (const dy of [0, 1, 2]) {
          try {
            const blk = dim.getBlock({ x: px + dx, y: py + dy, z: pz + dz });
            if (blk && !blk.isAir && !blk.isLiquid && !isIndestructibleBlock(blk.typeId)) {
              blk.setType("minecraft:air");
            }
          } catch {
            // Ignore
          }
        }
      }
      try {
        dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, target.location);
        target.onScreenDisplay.setActionBar(
          "§2§l[Dr. Doom]§r §fHiding inside a box of dirt? How gloriously beneath me."
        );
      } catch {
        // Ignore
      }
      playArenaSound(dim, target.location, "random.explode", { volume: 0.6, pitch: 1.2 });
      debugLog("Easter Egg / Anti-Cheese -> §6Dirt-Box Breach§r!");
      return true;
    }
  } else {
    playerBoxTicks.set(target.id, 0);
  }
  return false;
}

// ==========================================
// 3. RARE EASTER EGG DETECTORS (HORN, TOTEM POP, "REED" NAMETAG)
// ==========================================

export function handleGoatHornEasterEgg(player, itemStack) {
  if (!isValidEntity(player) || !itemStack) return;
  if (itemStack.typeId !== "minecraft:goat_horn" && itemStack.typeId !== "doom:sovereign_horn") return;

  let nearbyDooms = [];
  try {
    nearbyDooms = player.dimension.getEntities({
      type: DOOM_CONFIG.ENTITY_ID,
      location: player.location,
      maxDistance: 56
    });
  } catch {
    return;
  }
  if (nearbyDooms.length === 0) return;

  const doom = nearbyDooms[0];
  if (!isValidEntity(doom)) return;
  const st = getAdapt(doom.id);
  const now = system.currentTick;
  if (now < st.nextHornEggTick) return;

  st.nextHornEggTick = now + DOOM_CONFIG.ADAPTIVE.EGG_HORN_COOLDOWN_TICKS;
  playDoomLine(doom.dimension, doom.location, "egg_horn_01", { force: true });
  try {
    doom.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, doom.location);
  } catch {
    // Ignore
  }
  debugLog("Easter Egg -> §aGoat Horn ('Only Doom toots as he pleases!')§r triggered!");
}

function checkTotemPopForPlayers(doom, st, now) {
  const dim = doom.dimension;
  let players = [];
  try {
    players = dim.getPlayers({ location: doom.location, maxDistance: 42 });
  } catch {
    return;
  }

  for (const p of players) {
    if (!isValidEntity(p)) continue;
    let holdingTotem = false;
    try {
      const equip = p.getComponent("minecraft:equippable");
      const main = equip?.getEquipment(EquipmentSlot.Mainhand);
      const off = equip?.getEquipment(EquipmentSlot.Offhand);
      holdingTotem =
        main?.typeId === "minecraft:totem_of_undying" ||
        off?.typeId === "minecraft:totem_of_undying";
    } catch {
      // Ignore
    }

    const hadTotem = playerTotemTracker.get(p.id) === true;
    playerTotemTracker.set(p.id, holdingTotem);

    // Detect classic Totem pop signature: player held a Totem, it vanished, AND they now have Regeneration + Fire Resistance + Absorption
    if (hadTotem && !holdingTotem && now >= st.nextTotemEggTick) {
      try {
        const hasRegen = Boolean(p.getEffect("regeneration"));
        const hasFireRes = Boolean(p.getEffect("fire_resistance"));
        const hasAbsorb = Boolean(p.getEffect("absorption"));
        if (hasRegen && hasFireRes && hasAbsorb) {
          st.nextTotemEggTick = now + DOOM_CONFIG.ADAPTIVE.EGG_TOTEM_COOLDOWN_TICKS;
          playDoomLine(dim, doom.location, "adapt_totem_01", { force: true });
          debugLog("Adaptive Easter Egg -> §eTotem of Undying pop§r detected!");
        }
      } catch {
        // Ignore
      }
    }
  }
}

function checkReedNametagEasterEgg(doom, st, now) {
  if (now < st.nextReedEggTick) return false;
  const dim = doom.dimension;

  let candidates = [];
  try {
    candidates = dim.getEntities({
      location: doom.location,
      maxDistance: 32,
      excludeTypes: [
        "minecraft:player",
        "minecraft:item",
        "minecraft:xp_orb",
        DOOM_CONFIG.ENTITY_ID,
        DOOM_CONFIG.DOOMBOT_ID,
        DOOM_CONFIG.ARCANE_BOLT_ID
      ]
    });
  } catch {
    return false;
  }

  for (const mob of candidates) {
    if (!isValidEntity(mob)) continue;
    const tag = (mob.nameTag || "").trim().toLowerCase();
    if (!tag || !tag.includes("reed")) continue;

    // Found a mob named "Reed" — Doom immediately snaps & vaporizes it!
    st.nextReedEggTick = now + DOOM_CONFIG.ADAPTIVE.EGG_REED_COOLDOWN_TICKS;

    playDoomLine(dim, doom.location, "egg_reed_01", { force: true });
    try {
      doom.teleport(doom.location, {
        facingLocation: { x: mob.location.x, y: mob.location.y + 1.0, z: mob.location.z }
      });
    } catch {
      // Ignore
    }

    const mobLoc = { x: mob.location.x, y: mob.location.y, z: mob.location.z };
    system.runTimeout(() => {
      const strikePos = isValidEntity(mob) ? mob.location : mobLoc;
      try {
        dim.spawnEntity("minecraft:lightning_bolt", strikePos);
        dim.spawnParticle(DOOM_CONFIG.PARTICLES.EMERALD_LIGHTNING, strikePos);
        dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, strikePos);
        if (isValidEntity(mob)) {
          mob.applyDamage(200, {
            cause: EntityDamageCause.lightning,
            damagingEntity: isValidEntity(doom) ? doom : undefined
          });
        }
      } catch {
        // Ignore
      }
      playArenaSound(dim, strikePos, "ambient.weather.thunder", { volume: 0.65, pitch: 0.9 });
      system.runTimeout(() => extinguishFireAround(dim, strikePos, 3), 1);
    }, 16);

    debugLog(`Easter Egg -> §c"Reed" nametag detected on ${mob.typeId}§r -> obliterating!`);
    return true;
  }
  return false;
}

// ==========================================
// MAIN ADAPTIVE AI TICK (CALLED EVERY 5 TICKS)
// ==========================================

export function tickAdaptiveAI(doom) {
  if (!isValidEntity(doom)) return;

  const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
  if (
    state === DOOM_CONFIG.STATES.SUMMONING ||
    state === DOOM_CONFIG.STATES.SUMMON_GAZE ||
    state === DOOM_CONFIG.STATES.HEAVY_STRIKE ||
    state === DOOM_CONFIG.STATES.DEFEATED
  ) {
    return;
  }

  const st = getAdapt(doom.id);
  const now = system.currentTick;

  // Always watch for Totem pops & "Reed" Easter egg
  checkTotemPopForPlayers(doom, st, now);
  if (now % 10 === 0 && checkReedNametagEasterEgg(doom, st, now)) {
    return;
  }

  if (state !== DOOM_CONFIG.STATES.COMBAT || isBossBusyWithAbility(doom.id)) return;

  // Check tight cave renovation even if player stepped slightly around a corner
  if (now % 15 === 0 && checkTightCaveRenovation(doom, st, now)) {
    return;
  }

  const target = findCombatTargetPlayer(doom, 40);
  if (!target) return;

  // Check Water Electrification
  if (checkWaterElectrification(doom, target, st, now)) return;

  // Check Anti-Pillar Gravity Pull
  if (checkAntiPillarPull(doom, target, st, now)) return;

  // Check Dirt-Box Hiding
  if (checkDirtBoxHiding(doom, target, st, now)) return;

  // Fallback ranged-kiting check if player stays super far away (>18 blocks)
  const dist = Math.hypot(
    target.location.x - doom.location.x,
    target.location.z - doom.location.z
  );
  if (dist >= DOOM_CONFIG.ADAPTIVE.KITE_PASSIVE_DISTANCE && now >= st.nextKiteBlinkTick) {
    st.nextKiteBlinkTick = now + DOOM_CONFIG.ADAPTIVE.KITE_BLINK_COOLDOWN_TICKS;
    if (triggerArcaneBlink(doom, target)) {
      const phase = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.PHASE, 1);
      if (phase >= 2) {
        system.runTimeout(() => {
          if (isValidEntity(doom) && isValidEntity(target)) {
            castGravitySnare(doom, target, phase);
          }
        }, 12);
      }
    }
  }
}
