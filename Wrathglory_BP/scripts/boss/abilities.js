import { system, EquipmentSlot, EntityDamageCause } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  isSurvivalTargetPlayer,
  getDoomProp,
  setDoomProp,
  getHealthInfo,
  setHealthValue,
  findCombatTargetPlayer,
  findSafeStandSpot,
  snapToGround,
  playArenaSound,
  applyDirectionalKnockback,
  triggerCameraShake,
  debugLog
} from "../utils/entityUtils.js";
import { playDoomLine } from "./dialogue.js";
import { triggerImpactFrame } from "./impactFrames.js";

const bossAbilityState = new Map();
const trackedArcaneBolts = new Set();

function getState(doomId) {
  let st = bossAbilityState.get(doomId);
  if (!st) {
    st = {
      busyUntilTick: 0,
      globalNextTick: 0,
      nextBlastTick: 0,
      nextAegisTick: 0,
      nextSnareTick: 0,
      nextCloneTick: 0,
      nextCataclysmTick: 0,
      nextDodgeTick: 0,
      dodging: false,
      aegisActive: false,
      aegisIntegrity: 0,
      aegisEndTick: 0,
      aegisLastFxTick: 0,
      cadenceBoostUntilTick: 0
    };
    bossAbilityState.set(doomId, st);
  }
  return st;
}

export function cleanupBossAbilityState(doomId) {
  bossAbilityState.delete(doomId);
}

export function isBossBusyWithAbility(doomId) {
  const st = bossAbilityState.get(doomId);
  if (!st) return false;
  return st.dodging || system.currentTick < st.busyUntilTick;
}

export function isBossAegisActive(doomId) {
  const st = bossAbilityState.get(doomId);
  return Boolean(st && st.aegisActive);
}

export function grantAbilityCadenceBoost(doomId, durationTicks = 160) {
  const st = getState(doomId);
  st.cadenceBoostUntilTick = Math.max(st.cadenceBoostUntilTick, system.currentTick + durationTicks);
}

export function trackArcaneBolt(entity) {
  if (!isValidEntity(entity) || entity.typeId !== DOOM_CONFIG.ARCANE_BOLT_ID) return;
  const id = entity.id;
  trackedArcaneBolts.add(id);
  system.runTimeout(() => {
    trackedArcaneBolts.delete(id);
  }, 80);
}

export function handleArcaneBoltImpact(event) {
  const { projectile, dimension, location } = event;
  if (!projectile) return;
  const isBolt = trackedArcaneBolts.has(projectile.id) || (() => {
    try { return projectile.typeId === DOOM_CONFIG.ARCANE_BOLT_ID; } catch { return false; }
  })();
  if (!isBolt) return;

  trackedArcaneBolts.delete(projectile.id);
  if (!location) return;

  try {
    dimension.spawnParticle("minecraft:totem_particle", location);
  } catch {
    // Ignore
  }
  playArenaSound(dimension, location, "firework.blast", { volume: 0.45, pitch: 1.45 }, 40);
}

// ==========================================
// 0. EVASIVE AERIAL DODGE (OPEN-SKY ONLY: +5 TO +6 BLOCKS UP -> SWOOP BACK DOWN)
// ==========================================

/**
 * Triggers Doom's open-sky evasive dodge: rockets 5-6 blocks straight up, hangs briefly
 * (firing a counter bolt in Phase 2/3), then swoops smoothly back down to attack.
 */
export function executeAerialDodge(doom, target = null, options = {}) {
  if (!isValidEntity(doom)) return false;
  const F = DOOM_CONFIG.FLIGHT;
  const st = getState(doom.id);
  const now = system.currentTick;

  if (!options.force) {
    const openSky = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));
    if (!openSky) return false;
    if (st.dodging || now < st.nextDodgeTick || now < st.busyUntilTick) return false;
  }

  const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
  if (!options.force && state !== DOOM_CONFIG.STATES.COMBAT) return false;

  const phase = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.PHASE, 1);
  const totalTicks = F.DODGE_RISE_TICKS + F.DODGE_HANG_TICKS + F.DODGE_DESCENT_TICKS;
  const dodgeHeight = F.DODGE_HEIGHT_MIN + Math.random() * (F.DODGE_HEIGHT_MAX - F.DODGE_HEIGHT_MIN);

  st.dodging = true;
  st.busyUntilTick = now + totalTicks + 4;
  st.nextDodgeTick = now + (phase >= 3 ? Math.floor(F.DODGE_COOLDOWN_TICKS * 0.78) : F.DODGE_COOLDOWN_TICKS);

  const dim = doom.dimension;
  const startPos = { x: doom.location.x, y: doom.location.y, z: doom.location.z };

  // Safe airborne lock: disables gravity/walk WITHOUT ever modifying doom:phase!
  try {
    doom.triggerEvent(DOOM_CONFIG.EVENTS.LOCK_AIRBORNE);
    setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.DODGING);
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, startPos);
  } catch {
    st.dodging = false;
    return false;
  }

  playArenaSound(dim, startPos, "mob.phantom.flap", { volume: 0.9, pitch: 0.65 });
  playArenaSound(dim, startPos, "mob.endermen.portal", { volume: 0.45, pitch: 1.45 });

  let elapsed = 0;
  let counterBoltFired = false;

  const loopId = system.runInterval(() => {
    elapsed += 2;
    if (!isValidEntity(doom)) {
      system.clearRun(loopId);
      st.dodging = false;
      return;
    }

    // Abort cleanly if a phase shift interrupted the dodge
    if (getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE) === DOOM_CONFIG.STATES.PHASE_SHIFT) {
      system.clearRun(loopId);
      st.dodging = false;
      try {
        doom.triggerEvent(DOOM_CONFIG.EVENTS.UNLOCK_AIRBORNE);
      } catch {
        // Ignore
      }
      return;
    }

    const activeTarget = isValidEntity(target) ? target : findCombatTargetPlayer(doom, 32);
    const faceOpts = activeTarget
      ? { facingLocation: { x: activeTarget.location.x, y: activeTarget.location.y + 1.3, z: activeTarget.location.z } }
      : undefined;

    if (elapsed <= F.DODGE_RISE_TICKS) {
      // Smooth ease-out rise to +5..6 blocks
      const p = elapsed / F.DODGE_RISE_TICKS;
      const eased = 1 - Math.pow(1 - p, 2.2);
      try {
        doom.teleport({ x: startPos.x, y: startPos.y + dodgeHeight * eased, z: startPos.z }, faceOpts);
      } catch {
        // Ignore
      }
    } else if (elapsed <= F.DODGE_RISE_TICKS + F.DODGE_HANG_TICKS) {
      // Hang menacingly at apex (+5..6 blocks)
      const apexY = startPos.y + dodgeHeight + Math.sin(elapsed * 0.4) * 0.15;
      try {
        doom.teleport({ x: startPos.x, y: apexY, z: startPos.z }, faceOpts);
      } catch {
        // Ignore
      }

      // In Phase 2+, fire a sharp downward counter Repulsor Bolt from apex!
      if (!counterBoltFired && phase >= 2 && activeTarget && elapsed >= F.DODGE_RISE_TICKS + 6) {
        counterBoltFired = true;
        fireSingleArcaneBolt(doom, {
          x: activeTarget.location.x,
          y: activeTarget.location.y + 1.0,
          z: activeTarget.location.z
        }, 0, 1.55);
        playArenaSound(dim, doom.location, "mob.blaze.shoot", { volume: 0.7, pitch: 1.45 });
      }
    } else if (elapsed <= totalTicks) {
      // Swoop smoothly back down toward ground (and slightly toward the player to re-engage!)
      const p = (elapsed - (F.DODGE_RISE_TICKS + F.DODGE_HANG_TICKS)) / F.DODGE_DESCENT_TICKS;
      const curY = startPos.y + dodgeHeight * (1 - p * p);
      try {
        doom.teleport({ x: startPos.x, y: curY, z: startPos.z }, faceOpts);
      } catch {
        // Ignore
      }
    } else {
      system.clearRun(loopId);
      st.dodging = false;
      try {
        const landSpot = findSafeStandSpot(dim, startPos, 0, 0);
        doom.teleport(landSpot, faceOpts);
        doom.triggerEvent(DOOM_CONFIG.EVENTS.UNLOCK_AIRBORNE);
        if (getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE) === DOOM_CONFIG.STATES.DODGING) {
          setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
        }
      } catch {
        // Ignore
      }
      debugLog(`Evasive Air-Dodge complete -> swooped back down (${dodgeHeight.toFixed(1)} blocks).`);
    }
  }, 2);

  debugLog(`Flight AI -> §bEvasive Air-Dodge§r triggered (+${dodgeHeight.toFixed(1)} blocks)!`);
  return true;
}

/**
 * Rolls for an evasive air-dodge when Doom is attacked in open sky.
 * If he dodges a non-lethal blow, he gracefully evades up 5-6 blocks and refunds that glancing hit!
 */
export function tryAerialDodgeOnHurt(doom, hurtEvent) {
  if (!isValidEntity(doom)) return false;
  const openSky = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));
  if (!openSky) return false;

  const hp = getHealthInfo(doom);
  // NEVER refund or dodge a fatal blow (prevents immortal/revive bug!)
  if (!hp || hp.current <= 0) return false;

  const st = getState(doom.id);
  const now = system.currentTick;
  if (st.dodging || now < st.nextDodgeTick || now < st.busyUntilTick) return false;

  const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
  if (state !== DOOM_CONFIG.STATES.COMBAT) return false;

  const attacker = hurtEvent.damageSource?.damagingEntity;
  if (!isValidEntity(attacker) || attacker.typeId !== "minecraft:player") return false;

  const phase = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.PHASE, 1);
  const chance = DOOM_CONFIG.FLIGHT.DODGE_CHANCE_BY_PHASE[phase] ?? 0.25;
  if (Math.random() >= chance) return false;

  // Dodge succeeded! Negate this single hit (never above max HP) & rocket 5-6 blocks up!
  const dmg = hurtEvent.damage || 0;
  if (dmg > 0) {
    setHealthValue(doom, hp.current + dmg);
  }
  try {
    attacker.onScreenDisplay.setActionBar("§bDr. Doom evaded skyward!");
  } catch {
    // Ignore
  }

  return executeAerialDodge(doom, attacker);
}

// ==========================================
// 1. ARCANE REPULSOR BLAST
// ==========================================

function fireSingleArcaneBolt(doom, targetPos, yawOffsetRad = 0, customHeightOffset = null) {
  if (!isValidEntity(doom)) return;
  const dim = doom.dimension;
  const openSky = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));
  const yOff = customHeightOffset !== null ? customHeightOffset : (openSky ? 2.55 : 1.6);

  const origin = {
    x: doom.location.x,
    y: doom.location.y + yOff,
    z: doom.location.z
  };

  let dx = targetPos.x - origin.x;
  let dy = targetPos.y - origin.y;
  let dz = targetPos.z - origin.z;

  if (yawOffsetRad !== 0) {
    const cos = Math.cos(yawOffsetRad);
    const sin = Math.sin(yawOffsetRad);
    const rdx = dx * cos - dz * sin;
    const rdz = dx * sin + dz * cos;
    dx = rdx;
    dz = rdz;
  }

  const len = Math.hypot(dx, dy, dz);
  if (len < 0.01) return;
  const speed = DOOM_CONFIG.ABILITIES.BLAST_SPEED;
  const vx = (dx / len) * speed;
  const vy = (dy / len) * speed;
  const vz = (dz / len) * speed;

  const spawnPos = {
    x: origin.x + (dx / len) * 1.35,
    y: origin.y + (dy / len) * 0.45,
    z: origin.z + (dz / len) * 1.35
  };

  try {
    const bolt = dim.spawnEntity(DOOM_CONFIG.ARCANE_BOLT_ID, spawnPos);
    trackArcaneBolt(bolt);
    const proj = bolt.getComponent("minecraft:projectile");
    if (proj) {
      proj.owner = doom;
      proj.shoot({ x: vx, y: vy, z: vz });
    } else {
      bolt.applyImpulse({ x: vx, y: vy, z: vz });
    }
  } catch {
    // Ignore
  }
}

function getAimWithLead(target, phase) {
  const loc = target.location;
  let lx = loc.x;
  let ly = loc.y + 1.15;
  let lz = loc.z;

  // Subtle velocity prediction in Phase 2 & 3 so bolts feel sharp without being undodgeable
  if (phase >= 2) {
    try {
      const vel = target.getVelocity();
      const lead = phase >= 3 ? 4.0 : 2.5;
      lx += vel.x * lead;
      lz += vel.z * lead;
    } catch {
      // Ignore
    }
  }
  return { x: lx, y: ly, z: lz };
}

export function castRepulsorBlast(doom, target, phase = 1) {
  if (!isValidEntity(doom) || !isValidEntity(target)) return false;
  const A = DOOM_CONFIG.ABILITIES;
  const st = getState(doom.id);
  const now = system.currentTick;

  st.busyUntilTick = now + 22;
  st.nextBlastTick = now + (phase >= 3 ? Math.floor(A.BLAST_COOLDOWN_TICKS * 0.72) : A.BLAST_COOLDOWN_TICKS);
  st.globalNextTick = now + (phase >= 3 ? A.PHASE3_LOCKOUT_TICKS : A.GLOBAL_LOCKOUT_TICKS);

  setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.CASTING);
  playArenaSound(doom.dimension, doom.location, "mob.evocation_illager.cast_spell", { volume: 0.7, pitch: 1.15 });
  playDoomLine(doom.dimension, doom.location, "atk_blast_02");

  try {
    doom.teleport(doom.location, {
      facingLocation: { x: target.location.x, y: target.location.y + 1.2, z: target.location.z }
    });
  } catch {
    // Ignore
  }

  system.runTimeout(() => {
    if (!isValidEntity(doom) || !isValidEntity(target)) return;
    const aim = getAimWithLead(target, phase);

    playArenaSound(doom.dimension, doom.location, "mob.blaze.shoot", { volume: 0.75, pitch: 1.35 });

    if (phase >= 3) {
      fireSingleArcaneBolt(doom, aim, -0.18);
      fireSingleArcaneBolt(doom, aim, 0);
      fireSingleArcaneBolt(doom, aim, 0.18);
    } else if (phase === 2) {
      fireSingleArcaneBolt(doom, aim, 0);
      system.runTimeout(() => {
        if (!isValidEntity(doom) || !isValidEntity(target)) return;
        fireSingleArcaneBolt(doom, getAimWithLead(target, phase), 0);
        playArenaSound(doom.dimension, doom.location, "mob.blaze.shoot", { volume: 0.65, pitch: 1.5 });
      }, 6);
    } else {
      fireSingleArcaneBolt(doom, aim, 0);
    }
  }, A.BLAST_WINDUP_TICKS);

  system.runTimeout(() => {
    if (!isValidEntity(doom)) return;
    if (getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE) === DOOM_CONFIG.STATES.CASTING) {
      setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
    }
  }, 22);

  debugLog(`Ability -> §aArcane Repulsor Blast§r (Phase ${phase})`);
  return true;
}

// ==========================================
// 2. SOVEREIGN AEGIS (FORCE FIELD + AUTHRIFT / FLANK COUNTERPLAY)
// ==========================================

export function activateSovereignAegis(doom, options = {}) {
  if (!isValidEntity(doom)) return false;
  const A = DOOM_CONFIG.ABILITIES;
  const st = getState(doom.id);
  const now = system.currentTick;

  st.aegisActive = true;
  st.aegisIntegrity = A.AEGIS_MAX_INTEGRITY;
  st.aegisEndTick = now + A.AEGIS_DURATION_TICKS;
  st.aegisLastFxTick = now;
  st.nextAegisTick = now + A.AEGIS_COOLDOWN_TICKS;
  if (!options.skipGlobalLockout) {
    st.globalNextTick = now + A.GLOBAL_LOCKOUT_TICKS;
  }

  setDoomProp(doom, DOOM_CONFIG.PROPERTIES.SHIELD_ACTIVE, true);

  const openSky = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));
  const fxLoc = { x: doom.location.x, y: doom.location.y + (openSky ? 1.1 : 0), z: doom.location.z };
  try {
    doom.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AEGIS_SHIELD, fxLoc);
    doom.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, doom.location);
  } catch {
    // Ignore
  }
  playArenaSound(doom.dimension, doom.location, "beacon.power", { volume: 0.75, pitch: 1.35 });

  if (!options.silent) {
    playDoomLine(doom.dimension, doom.location, "atk_shield_01");
  }

  debugLog("Ability -> §bSovereign Aegis§r activated (100 integrity, 9s).");
  return true;
}

export function shatterSovereignAegis(doom, shatteredByPlayer = true, attackerPlayer = null) {
  if (!isValidEntity(doom)) return;
  const st = getState(doom.id);
  st.aegisActive = false;
  st.aegisIntegrity = 0;
  st.aegisEndTick = 0;
  setDoomProp(doom, DOOM_CONFIG.PROPERTIES.SHIELD_ACTIVE, false);

  if (shatteredByPlayer) {
    triggerImpactFrame(doom.dimension, doom.location, {
      style: "heavy",
      doom,
      force: true
    });
    try {
      doom.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, doom.location);
      doom.addEffect("slowness", 40, { amplifier: 2, showParticles: false });
    } catch {
      // Ignore
    }
    playArenaSound(doom.dimension, doom.location, "random.glass", { volume: 1.0, pitch: 0.65 });
    playArenaSound(doom.dimension, doom.location, "mob.irongolem.death", { volume: 0.55, pitch: 1.35 });

    if (isValidEntity(attackerPlayer) && attackerPlayer.typeId === "minecraft:player") {
      try {
        attackerPlayer.onScreenDisplay.setActionBar("§a§lSovereign Aegis SHATTERED!");
      } catch {
        // Ignore
      }
    }
    debugLog("Sovereign Aegis §cSHATTERED§r by player counterplay!");
  } else {
    playArenaSound(doom.dimension, doom.location, "beacon.deactivate", { volume: 0.45, pitch: 1.1 });
    debugLog("Sovereign Aegis expired naturally.");
  }
}

export function handleAegisHurt(doom, hurtEvent) {
  if (!isValidEntity(doom)) return;
  const st = bossAbilityState.get(doom.id);
  const propOn = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.SHIELD_ACTIVE, false));
  if (!propOn && (!st || !st.aegisActive)) return;

  const hp = getHealthInfo(doom);
  // NEVER refund or resurrect on a lethal blow!
  if (!hp || hp.current <= 0) return;

  const activeSt = getState(doom.id);
  if (!activeSt.aegisActive) {
    activeSt.aegisActive = true;
    activeSt.aegisIntegrity = DOOM_CONFIG.ABILITIES.AEGIS_MAX_INTEGRITY;
    activeSt.aegisEndTick = system.currentTick + DOOM_CONFIG.ABILITIES.AEGIS_DURATION_TICKS;
  }

  const A = DOOM_CONFIG.ABILITIES;
  const damage = hurtEvent.damage || 0;
  const source = hurtEvent.damageSource;
  const cause = source?.cause;
  const attacker = source?.damagingEntity;
  const projectile = source?.damagingProjectile;

  // 1. Authrift Hammer heavy Aegis counterplay (charged throw shatters instantly in authrift.js; melee hits crack heavily)
  if (isValidEntity(attacker) && attacker.typeId === "minecraft:player") {
    try {
      const held = attacker.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand);
      if (held && held.typeId === DOOM_CONFIG.AUTHRIFT_ITEM_ID) {
        activeSt.aegisIntegrity -= 36;
        playArenaSound(doom.dimension, doom.location, "random.anvil_land", { volume: 0.75, pitch: 1.35 });
        if (activeSt.aegisIntegrity <= 0) {
          shatterSovereignAegis(doom, true, attacker);
        } else {
          attacker.onScreenDisplay.setActionBar(
            `§5Authrift §acracked the Aegis! §7(${Math.max(0, activeSt.aegisIntegrity)}% remaining)`
          );
        }
        return;
      }
    } catch {
      // Ignore
    }
  }

  // 2. Projectiles pierce & heavily crack Sovereign Aegis
  if (cause === EntityDamageCause.projectile || isValidEntity(projectile)) {
    activeSt.aegisIntegrity -= A.AEGIS_PROJECTILE_INTEGRITY_HIT;
    playArenaSound(doom.dimension, doom.location, "random.anvil_land", { volume: 0.45, pitch: 1.6 });
    if (activeSt.aegisIntegrity <= 0) {
      shatterSovereignAegis(doom, true, attacker);
    } else if (isValidEntity(attacker) && attacker.typeId === "minecraft:player") {
      try {
        attacker.onScreenDisplay.setActionBar(
          `§aAegis Cracked! §7(${Math.max(0, activeSt.aegisIntegrity)}% remaining)`
        );
      } catch {
        // Ignore
      }
    }
    return;
  }

  // 3. Melee hits: Backstab vs Frontal Reflection
  if (isValidEntity(attacker)) {
    const view = doom.getViewDirection();
    const toAtkX = attacker.location.x - doom.location.x;
    const toAtkZ = attacker.location.z - doom.location.z;
    const dist = Math.hypot(toAtkX, toAtkZ);
    const dot = dist > 0.01 ? (view.x * toAtkX + view.z * toAtkZ) / dist : 1.0;

    if (dot < -0.25) {
      activeSt.aegisIntegrity -= A.AEGIS_BACKSTAB_INTEGRITY_HIT;
      playArenaSound(doom.dimension, doom.location, "random.glass", { volume: 0.65, pitch: 1.3 });
      if (activeSt.aegisIntegrity <= 0) {
        shatterSovereignAegis(doom, true, attacker);
      } else if (attacker.typeId === "minecraft:player") {
        try {
          attacker.onScreenDisplay.setActionBar(
            `§eFlank Strike hit the Aegis! §7(${Math.max(0, activeSt.aegisIntegrity)}% remaining)`
          );
        } catch {
          // Ignore
        }
      }
      return;
    }

    // Frontal melee hit -> reflect 65% damage & bounce attacker away
    if (damage > 0) {
      const refund = damage * A.AEGIS_MELEE_REFUND_RATIO;
      setHealthValue(doom, hp.current + refund);
    }

    applyDirectionalKnockback(
      attacker,
      toAtkX,
      toAtkZ,
      A.AEGIS_MELEE_REFLECT_H,
      A.AEGIS_MELEE_REFLECT_V
    );
    playArenaSound(doom.dimension, doom.location, "item.shield.block", { volume: 0.9, pitch: 0.85 });

    const openSky = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));
    try {
      doom.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AEGIS_SHIELD, {
        x: doom.location.x,
        y: doom.location.y + (openSky ? 1.1 : 0),
        z: doom.location.z
      });
    } catch {
      // Ignore
    }

    activeSt.aegisIntegrity -= A.AEGIS_MELEE_INTEGRITY_HIT;
    if (activeSt.aegisIntegrity <= 0) {
      shatterSovereignAegis(doom, true, attacker);
    } else if (attacker.typeId === "minecraft:player") {
      try {
        attacker.onScreenDisplay.setActionBar(
          `§bSovereign Aegis deflected! §7Use a bow, flank behind, or throw a charged Authrift (${activeSt.aegisIntegrity}%)`
        );
      } catch {
        // Ignore
      }
    }
  }
}

// ==========================================
// 3. GRAVITY SNARE (1.5s GROUND-SNAPPED TELEGRAPH -> PULL)
// ==========================================

export function castGravitySnare(doom, target, phase = 2) {
  if (!isValidEntity(doom) || !isValidEntity(target)) return false;
  const A = DOOM_CONFIG.ABILITIES;
  const st = getState(doom.id);
  const now = system.currentTick;

  st.busyUntilTick = now + 26;
  st.nextSnareTick = now + (phase >= 3 ? Math.floor(A.SNARE_COOLDOWN_TICKS * 0.78) : A.SNARE_COOLDOWN_TICKS);
  st.globalNextTick = now + (phase >= 3 ? A.PHASE3_LOCKOUT_TICKS : A.GLOBAL_LOCKOUT_TICKS);

  const dim = doom.dimension;
  const snareCenter = snapToGround(dim, target.location);

  setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.CASTING);
  playDoomLine(dim, doom.location, "atk_snare_01");

  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.GRAVITY_SNARE_RING, snareCenter);
  } catch {
    // Ignore
  }
  playArenaSound(dim, snareCenter, "beacon.ambient", { volume: 0.85, pitch: 1.65 });

  // Crisp 0.5s pre-snap warning chime
  system.runTimeout(() => {
    if (!isValidEntity(doom)) return;
    playArenaSound(dim, snareCenter, "note.pling", { volume: 0.6, pitch: 1.5 }, 32);
  }, Math.max(4, A.SNARE_TELEGRAPH_TICKS - 10));

  system.runTimeout(() => {
    if (isValidEntity(doom) && getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE) === DOOM_CONFIG.STATES.CASTING) {
      setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
    }
  }, 20);

  // Snap shut after 1.5 seconds (30 ticks)
  system.runTimeout(() => {
    if (!isValidEntity(doom)) return;

    playArenaSound(dim, snareCenter, "mob.shulker.shoot", { volume: 0.9, pitch: 0.6 });
    try {
      dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, snareCenter);
    } catch {
      // Ignore
    }

    let caught = [];
    try {
      caught = dim.getPlayers({ location: snareCenter, maxDistance: A.SNARE_RADIUS });
    } catch {
      return;
    }

    for (const p of caught) {
      if (!isSurvivalTargetPlayer(p)) continue;

      const pullX = doom.location.x - p.location.x;
      const pullZ = doom.location.z - p.location.z;

      try {
        p.addEffect("slowness", 30, { amplifier: 4, showParticles: true });
        p.applyDamage(A.SNARE_DAMAGE, {
          cause: EntityDamageCause.magic,
          damagingEntity: doom
        });
      } catch {
        // Ignore
      }
      applyDirectionalKnockback(p, pullX, pullZ, A.SNARE_PULL_H, A.SNARE_PULL_V);
      triggerCameraShake(dim, p.location, 12, 0.22, 0.3, "positional");
    }
  }, A.SNARE_TELEGRAPH_TICKS);

  debugLog("Ability -> §2Gravity Snare§r placed (1.5s ground-snapped telegraph).");
  return true;
}

// ==========================================
// 4. DOOMBOT SUMMONS
// ==========================================

export function countActiveDoombotsNear(doom, radius = 48) {
  if (!isValidEntity(doom)) return 0;
  try {
    const bots = doom.dimension.getEntities({
      type: DOOM_CONFIG.DOOMBOT_ID,
      location: doom.location,
      maxDistance: radius
    });
    return bots.filter((b) => isValidEntity(b) && !b.hasTag(DOOM_CONFIG.MYSTIC_CLOAK.ALLY_DOOMBOT_TAG)).length;
  } catch {
    return 0;
  }
}

export function castDoombotSummon(doom, target, phase = 2) {
  if (!isValidEntity(doom)) return false;
  const A = DOOM_CONFIG.ABILITIES;
  const maxBots = phase >= 3 ? A.CLONE_MAX_PHASE3 : A.CLONE_MAX_PHASE2;
  const existing = countActiveDoombotsNear(doom, 48);
  const toSpawn = Math.min(2, maxBots - existing);
  if (toSpawn <= 0) return false;

  const st = getState(doom.id);
  const now = system.currentTick;
  st.busyUntilTick = now + 32;
  st.nextCloneTick = now + A.CLONE_COOLDOWN_TICKS;
  st.globalNextTick = now + A.GLOBAL_LOCKOUT_TICKS;

  const dim = doom.dimension;
  setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.CASTING);
  playDoomLine(dim, doom.location, "atk_clone_01");
  playArenaSound(dim, doom.location, "mob.evocation_illager.prepare_summon", { volume: 0.85, pitch: 0.8 });

  const offsets = [
    { x: 3.2, z: 2.2 },
    { x: -3.2, z: -2.2 }
  ];

  system.runTimeout(() => {
    if (!isValidEntity(doom)) return;

    for (let i = 0; i < toSpawn; i++) {
      const spot = findSafeStandSpot(dim, doom.location, offsets[i].x, offsets[i].z);
      try {
        dim.spawnEntity(DOOM_CONFIG.DOOMBOT_ID, spot);
        dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, spot);
      } catch {
        // Ignore
      }
    }
    playArenaSound(dim, doom.location, "mob.endermen.portal", { volume: 0.75, pitch: 0.9 });

    if (isValidEntity(target)) {
      fireSingleArcaneBolt(doom, getAimWithLead(target, phase), 0);
    }

    system.runTimeout(() => {
      if (!isValidEntity(doom)) return;
      if (getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE) === DOOM_CONFIG.STATES.CASTING) {
        setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
      }
    }, 18);
  }, 12);

  debugLog(`Ability -> §7Doombot Summon§r (spawned ${toSpawn} automaton clones).`);
  return true;
}

export function clearDoombotsNear(dimension, origin, radius = 64) {
  try {
    const bots = dimension.getEntities({
      type: DOOM_CONFIG.DOOMBOT_ID,
      location: origin,
      maxDistance: radius
    });
    for (const bot of bots) {
      if (isValidEntity(bot) && !bot.hasTag(DOOM_CONFIG.MYSTIC_CLOAK.ALLY_DOOMBOT_TAG)) {
        try {
          dimension.spawnParticle("minecraft:large_explosion", bot.location);
          bot.triggerEvent("doom:despawn");
        } catch {
          try { bot.remove(); } catch { /* ignore */ }
        }
      }
    }
  } catch {
    // Ignore
  }
}

// ==========================================
// 5. PHASE 3 ULTIMATE: WRATHGLORY CATACLYSM (FIXED: ZERO PHASE RESET, ZERO LAG, EXACT DAMAGE)
// ==========================================

export function castWrathgloryCataclysm(doom, target) {
  if (!isValidEntity(doom)) return false;
  const A = DOOM_CONFIG.ABILITIES;
  const st = getState(doom.id);
  const now = system.currentTick;

  st.busyUntilTick = now + 96;
  st.nextCataclysmTick = now + A.CATACLYSM_COOLDOWN_TICKS;
  st.globalNextTick = now + 110;

  const dim = doom.dimension;
  const basePos = { x: doom.location.x, y: doom.location.y, z: doom.location.z };
  const hoverPos = { x: basePos.x, y: basePos.y + A.CATACLYSM_HOVER_HEIGHT, z: basePos.z };

  // FIXED: Uses dedicated LOCK_AIRBORNE (NEVER touches doom:phase or doom:phase_1!)
  try {
    doom.triggerEvent(DOOM_CONFIG.EVENTS.LOCK_AIRBORNE);
  } catch {
    // Ignore
  }
  setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.HOVERING);

  playDoomLine(dim, basePos, "atk_ult_01", { force: true });
  playArenaSound(dim, basePos, "ambient.weather.thunder", { volume: 0.55, pitch: 0.8 });
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, basePos);
  } catch {
    // Ignore
  }

  let tick = 0;
  const loopId = system.runInterval(() => {
    tick += 2;
    if (!isValidEntity(doom)) {
      system.clearRun(loopId);
      return;
    }

    if (tick <= 16) {
      const p = tick / 16;
      const curY = basePos.y + A.CATACLYSM_HOVER_HEIGHT * (1 - Math.pow(1 - p, 2));
      try {
        doom.teleport({ x: basePos.x, y: curY, z: basePos.z });
      } catch {
        // Ignore
      }
    } else if (tick <= 76) {
      try {
        const opts = isValidEntity(target)
          ? { facingLocation: { x: target.location.x, y: target.location.y + 1.2, z: target.location.z } }
          : undefined;
        doom.teleport(hoverPos, opts);
      } catch {
        // Ignore
      }
    } else if (tick <= 92) {
      const p = (tick - 76) / 16;
      const curY = hoverPos.y - A.CATACLYSM_HOVER_HEIGHT * p;
      try {
        doom.teleport({ x: basePos.x, y: curY, z: basePos.z });
      } catch {
        // Ignore
      }
    } else {
      system.clearRun(loopId);
      try {
        const landPos = findSafeStandSpot(dim, basePos, 0, 0);
        doom.teleport(landPos);
        doom.triggerEvent(DOOM_CONFIG.EVENTS.UNLOCK_AIRBORNE);
        setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
        dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, landPos);
      } catch {
        // Ignore
      }
    }
  }, 2);

  // 6 staggered emerald lightning pillars (pure GPU emerald_lightning + shockwave -> zero fire/entity lag & exact 10 damage!)
  for (let i = 0; i < A.CATACLYSM_STRIKE_COUNT; i++) {
    const markerDelay = 16 + i * 8;
    system.runTimeout(() => {
      if (!isValidEntity(doom)) return;

      const anchor = isValidEntity(target) ? target.location : basePos;
      let ox = 0;
      let oz = 0;
      if (i !== 0 && i !== 3) {
        const angle = (i * 1.35) + Math.random() * 0.7;
        const dist = 3.2 + Math.random() * 5.2;
        ox = Math.cos(angle) * dist;
        oz = Math.sin(angle) * dist;
      }
      const strikeSpot = findSafeStandSpot(dim, anchor, ox, oz);

      try {
        dim.spawnParticle(DOOM_CONFIG.PARTICLES.CATACLYSM_MARKER, strikeSpot);
      } catch {
        // Ignore
      }
      playArenaSound(dim, strikeSpot, "note.chime", { volume: 0.55, pitch: 0.5 + i * 0.08 }, 48);

      system.runTimeout(() => {
        if (!isValidEntity(doom)) return;
        try {
          dim.spawnParticle(DOOM_CONFIG.PARTICLES.EMERALD_LIGHTNING, strikeSpot);
          dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, strikeSpot);
        } catch {
          // Ignore
        }
        playArenaSound(dim, strikeSpot, "ambient.weather.thunder", { volume: 0.55, pitch: 1.05 });
        triggerCameraShake(dim, strikeSpot, 32, 0.22, 0.3, "positional");

        let victims = [];
        try {
          victims = dim.getPlayers({ location: strikeSpot, maxDistance: A.CATACLYSM_STRIKE_RADIUS });
        } catch {
          return;
        }
        for (const p of victims) {
          if (!isSurvivalTargetPlayer(p)) continue;
          try {
            p.applyDamage(A.CATACLYSM_STRIKE_DAMAGE, {
              cause: EntityDamageCause.lightning,
              damagingEntity: doom
            });
          } catch {
            try { p.applyDamage(A.CATACLYSM_STRIKE_DAMAGE); } catch { /* ignore */ }
          }
          applyDirectionalKnockback(
            p,
            p.location.x - strikeSpot.x,
            p.location.z - strikeSpot.z,
            1.75,
            0.55
          );
        }
      }, A.CATACLYSM_TELEGRAPH_TICKS);
    }, markerDelay);
  }

  debugLog("Ability -> §c§lWRATHGLORY CATACLYSM§r unleashed (safe airborne lock, exact 10 damage)!");
  return true;
}

// ==========================================
// MAIN ABILITY TICK SCHEDULER
// ==========================================

export function tickBossAbilities(doom) {
  if (!isValidEntity(doom)) return;

  const now = system.currentTick;
  const st = getState(doom.id);
  const phase = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.PHASE, 1);
  const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
  const openSky = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));

  // Maintain active Sovereign Aegis VFX pulse & expiration timer
  if (st.aegisActive) {
    if (now >= st.aegisEndTick) {
      shatterSovereignAegis(doom, false);
    } else if (now - st.aegisLastFxTick >= 24) {
      st.aegisLastFxTick = now;
      try {
        doom.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AEGIS_SHIELD, {
          x: doom.location.x,
          y: doom.location.y + (openSky ? 1.1 : 0),
          z: doom.location.z
        });
      } catch {
        // Ignore
      }
    }
  }

  if (state !== DOOM_CONFIG.STATES.COMBAT) return;
  if (st.dodging || now < st.busyUntilTick) return;

  const boosted = now < st.cadenceBoostUntilTick;
  const effectiveGlobalReady = boosted ? st.globalNextTick - 15 : st.globalNextTick;
  if (now < effectiveGlobalReady) return;

  const target = findCombatTargetPlayer(doom, DOOM_CONFIG.ABILITIES.BLAST_MAX_RANGE);
  if (!target) return;

  const dist = Math.hypot(
    target.location.x - doom.location.x,
    target.location.y - doom.location.y,
    target.location.z - doom.location.z
  );

  // Priority 1: Phase 3 Ultimate — Wrathglory Cataclysm
  if (phase >= 3 && now >= st.nextCataclysmTick && dist <= 28) {
    if (castWrathgloryCataclysm(doom, target)) return;
  }

  // Priority 2: Phase 2+ Sovereign Aegis when under melee pressure
  if (phase >= 2 && !st.aegisActive && now >= st.nextAegisTick && dist <= 12) {
    if (activateSovereignAegis(doom)) return;
  }

  // Priority 3: Phase 2+ Doombot Summons
  if (phase >= 2 && now >= st.nextCloneTick && dist <= 26) {
    if (castDoombotSummon(doom, target, phase)) return;
  }

  // Priority 4: Phase 2+ Gravity Snare (mid-range catcher)
  if (phase >= 2 && now >= st.nextSnareTick && dist >= 5.5 && dist <= 20) {
    if (castGravitySnare(doom, target, phase)) return;
  }

  // Priority 5: All Phases — Arcane Repulsor Blast
  if (now >= st.nextBlastTick && dist >= 4.5 && dist <= DOOM_CONFIG.ABILITIES.BLAST_MAX_RANGE) {
    castRepulsorBlast(doom, target, phase);
  }
}
