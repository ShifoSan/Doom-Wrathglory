import { system } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  isSurvivalTargetPlayer,
  getHealthInfo,
  setHealthValue,
  getDoomProp,
  setDoomProp,
  getAllActiveDooms,
  hasOpenSkyAbove,
  playArenaSound,
  applyDirectionalKnockback,
  triggerCameraShake,
  debugLog
} from "../utils/entityUtils.js";
import { playRandomDoomLine } from "./dialogue.js";
import { playDoomLine } from "./dialogue.js";
import { updateBattleAtmosphere, clearStormIfNoDoomsRemain } from "../utils/atmosphere.js";
import { updateBossBgm } from "./bgm.js";
import { triggerImpactFrame, cleanupImpactState } from "./impactFrames.js";
import {
  tickBossAbilities,
  handleAegisHurt,
  tryAerialDodgeOnHurt,
  cleanupBossAbilityState,
  clearDoombotsNear
} from "./abilities.js";
import {
  tickAdaptiveAI,
  recordBossDamageForAdaptiveAI,
  cleanupAdaptiveState
} from "./adaptiveAI.js";
import {
  isDoomInFinale,
  getSilencedBgmDoomIds,
  startFinaleCutscene,
  handleFinisherHit
} from "../cutscene/finale.js";

const transitioningIds = new Set();
const lastSkyCheckTick = new Map();

const NON_COMBAT_STATES = new Set([
  DOOM_CONFIG.STATES.SUMMONING,
  DOOM_CONFIG.STATES.SUMMON_GAZE,
  DOOM_CONFIG.STATES.HEAVY_STRIKE,
  DOOM_CONFIG.STATES.KNEELING,
  DOOM_CONFIG.STATES.KNEEL_WAIT,
  DOOM_CONFIG.STATES.FINALE_HOVER,
  DOOM_CONFIG.STATES.FINALE_LIFT,
  DOOM_CONFIG.STATES.FINALE_SLAM,
  DOOM_CONFIG.STATES.FINALE_ORB,
  DOOM_CONFIG.STATES.DEFEATED
]);

function getHighestPhaseReached(entity) {
  let stored = 1;
  try {
    const val = entity.getDynamicProperty(DOOM_CONFIG.HIGHEST_PHASE_PROP);
    if (typeof val === "number" && val >= 1 && val <= 3) stored = Math.floor(val);
  } catch {
    // Ignore
  }
  const propPhase = getDoomProp(entity, DOOM_CONFIG.PROPERTIES.PHASE, 1);
  return Math.max(stored, propPhase);
}

function setHighestPhaseReached(entity, phaseNum) {
  try {
    entity.setDynamicProperty(DOOM_CONFIG.HIGHEST_PHASE_PROP, phaseNum);
  } catch {
    // Ignore
  }
}

function syncOpenSkyFlightMode(doom, forceCheck = false) {
  if (!isValidEntity(doom)) return;
  const now = system.currentTick;
  const last = lastSkyCheckTick.get(doom.id) || 0;
  if (!forceCheck && now - last < DOOM_CONFIG.FLIGHT.OPEN_SKY_SCAN_INTERVAL) return;
  lastSkyCheckTick.set(doom.id, now);

  const openSky = hasOpenSkyAbove(doom);
  const current = Boolean(getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false));

  if (openSky !== current) {
    try {
      doom.triggerEvent(openSky ? DOOM_CONFIG.EVENTS.SET_OPEN_SKY : DOOM_CONFIG.EVENTS.CLEAR_OPEN_SKY);
      setDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, openSky);
      debugLog(`Movement mode -> ${openSky ? "§aOpen-Sky Levitation (40+ blocks clear)" : "§7Ground Walking (ceiling detected)"}§r.`);
    } catch {
      // Ignore
    }
  }
}

export function initDoomEntity(entity) {
  if (!isValidEntity(entity) || entity.typeId !== DOOM_CONFIG.ENTITY_ID) return;

  const currentPhase = getHighestPhaseReached(entity);
  setHighestPhaseReached(entity, currentPhase);

  const currentState = getDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.IDLE);
  if (currentState === DOOM_CONFIG.STATES.IDLE) {
    setDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
  }

  if (!NON_COMBAT_STATES.has(currentState)) {
    syncOpenSkyFlightMode(entity, true);
  }

  debugLog(`Dr. Doom initialized (Phase ${currentPhase}, State: ${getDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE)})`);
}

function triggerPhaseTransition(entity, targetPhase, options = {}) {
  if (!isValidEntity(entity)) return;
  if (transitioningIds.has(entity.id) && !options.force) return;

  const highest = getHighestPhaseReached(entity);
  if (!options.force && targetPhase <= highest) {
    return;
  }

  transitioningIds.add(entity.id);

  const eventMap = {
    1: DOOM_CONFIG.EVENTS.ENTER_PHASE_1,
    2: DOOM_CONFIG.EVENTS.ENTER_PHASE_2,
    3: DOOM_CONFIG.EVENTS.ENTER_PHASE_3
  };

  const targetEvent = eventMap[targetPhase];
  if (!targetEvent) {
    transitioningIds.delete(entity.id);
    return;
  }

  if (!options.skipHpClamp && targetPhase > highest) {
    const hp = getHealthInfo(entity);
    if (hp && hp.current > 0) {
      if (targetPhase === 2) {
        const floor2 = Math.floor(hp.max * DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_2);
        if (hp.current < floor2) setHealthValue(entity, floor2);
      } else if (targetPhase === 3) {
        const floor3 = Math.floor(hp.max * DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_3);
        if (hp.current < floor3) setHealthValue(entity, floor3);
      }
    }
  }

  try {
    entity.triggerEvent(targetEvent);
    setDoomProp(entity, DOOM_CONFIG.PROPERTIES.PHASE, targetPhase);
    setHighestPhaseReached(entity, targetPhase);
  } catch {
    transitioningIds.delete(entity.id);
    return;
  }

  if (targetPhase === 1) {
    setDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
    try {
      entity.triggerEvent(DOOM_CONFIG.EVENTS.CLEAR_INVULNERABLE);
    } catch {
      // Ignore
    }
    transitioningIds.delete(entity.id);
    debugLog("Dr. Doom reset to §aPhase 1§r.");
    return;
  }

  try {
    entity.triggerEvent(DOOM_CONFIG.EVENTS.SET_INVULNERABLE);
  } catch {
    // Ignore
  }
  setDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.PHASE_SHIFT);

  const dim = entity.dimension;
  const loc = entity.location;

  // Impact Frame on Phase 2 & Phase 3 break!
  triggerImpactFrame(dim, loc, { style: "heavy", doom: entity, force: true });

  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, loc);
    if (targetPhase === 3) {
      dim.spawnParticle(DOOM_CONFIG.PARTICLES.EMERALD_LIGHTNING, loc);
    }
    playArenaSound(dim, loc, "beacon.activate", {
      volume: DOOM_CONFIG.PHASE_SHIFT_SFX_VOLUME,
      pitch: targetPhase === 3 ? 0.58 : 0.72
    });
    const closePlayers = dim.getPlayers({ location: loc, maxDistance: 6.5 });
    for (const p of closePlayers) {
      if (!isSurvivalTargetPlayer(p)) continue;
      applyDirectionalKnockback(p, p.location.x - loc.x, p.location.z - loc.z, 1.85, 0.38);
    }
  } catch {
    // Ignore
  }
  triggerCameraShake(dim, loc, 40, targetPhase === 3 ? 0.3 : 0.2, 0.45, "positional");

  if (targetPhase === 2) {
    debugLog("Dr. Doom entered §ePhase 2 (Sovereign's Ire)§r [2s burst-cap shield active]!");
  } else if (targetPhase === 3) {
    debugLog("Dr. Doom entered §cPhase 3 (Wrathglory Ascendant)§r [2s burst-cap shield active]!");
  }

  system.runTimeout(() => {
    const voiceDim = isValidEntity(entity) ? entity.dimension : dim;
    const voiceLoc = isValidEntity(entity) ? entity.location : loc;
    if (targetPhase === 2) {
      playRandomDoomLine(voiceDim, voiceLoc, ["phase2_01", "phase2_02"], { force: true });
    } else if (targetPhase === 3) {
      playRandomDoomLine(voiceDim, voiceLoc, ["phase3_01", "phase3_02"], { force: true });
    }
  }, DOOM_CONFIG.PHASE_SHIFT_VOICE_DELAY_TICKS);

  system.runTimeout(() => {
    transitioningIds.delete(entity.id);
    if (!isValidEntity(entity)) return;
    if (isDoomInFinale(entity.id)) return;
    try {
      entity.triggerEvent(DOOM_CONFIG.EVENTS.CLEAR_INVULNERABLE);
    } catch {
      // Ignore
    }
    const st = getDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE);
    if (st === DOOM_CONFIG.STATES.PHASE_SHIFT) {
      setDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
    }
    debugLog(`Phase ${targetPhase} 2-second burst-cap shield cleared -> combat resumed.`);
  }, DOOM_CONFIG.PHASE_SHIFT_INVULN_TICKS);
}

/**
 * Instant damage hook for Dr. Doom:
 *   1. Routes finisher hits if Doom is kneeling & awaiting Coup de Grace
 *   2. Triggers Kneeling Coup de Grace Finale when Phase 3 Doom drops to <= 26 HP
 *   3. Rolls Open-Sky Evasive Air-Dodge
 *   4. Runs Sovereign Aegis & Combat Impact Frames (16+ damage)
 *   5. Enforces monotonic Phase Gates & Adaptive AI telemetry
 */
export function handleDoomHurt(doom, hurtEvent) {
  if (!isValidEntity(doom)) return;

  const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
  const attacker = hurtEvent.damageSource?.damagingEntity;

  // Interactive Coup de Grace check
  if (state === DOOM_CONFIG.STATES.KNEEL_WAIT) {
    handleFinisherHit(doom, attacker);
    return;
  }

  if (isDoomInFinale(doom.id) || transitioningIds.has(doom.id)) return;
  if (NON_COMBAT_STATES.has(state)) return;

  // Check Phase 3 low-HP threshold -> seamlessly enter Kneeling Coup de Grace!
  const hpNow = getHealthInfo(doom);
  const highest = getHighestPhaseReached(doom);
  if (hpNow && hpNow.current > 0 && highest >= 3 && hpNow.current <= DOOM_CONFIG.FINALE.TRIGGER_HP_THRESHOLD) {
    startFinaleCutscene(doom, attacker);
    return;
  }

  // 1. Open-Sky Evasive Air-Dodge roll
  if (tryAerialDodgeOnHurt(doom, hurtEvent)) {
    return;
  }

  // 2. Sovereign Aegis handling
  handleAegisHurt(doom, hurtEvent);

  // 3. Heavy-Hit Anime Impact Frame (16+ damage crits, Mace smashes, charged power shots)
  const dmg = hurtEvent.damage || 0;
  if (dmg >= DOOM_CONFIG.IMPACT.HEAVY_HIT_THRESHOLD) {
    triggerImpactFrame(doom.dimension, doom.location, {
      style: "heavy",
      doom
    });
  }

  // 4. Instant Phase Gate check using monotonic highestPhaseReached
  const hp = getHealthInfo(doom);
  if (hp && hp.current > 0) {
    if (highest < 2 && hp.ratio <= DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_2) {
      triggerPhaseTransition(doom, 2);
      return;
    }
    if (highest < 3 && hp.ratio <= DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_3) {
      triggerPhaseTransition(doom, 3);
      return;
    }
  }

  // 5. Adaptive AI damage/kiting telemetry
  recordBossDamageForAdaptiveAI(doom, hurtEvent);
}

/**
 * Main boss tick monitor (runs every 5 ticks):
 *   - Syncs light-green battle sky fog & "The Iron Monarch" Boss BGM
 *   - Evaluates 40-block open-sky clearance -> Hover vs Walk
 *   - Enforces monotonic phase thresholds & drives Adaptive AI + Combat Abilities
 */
export function updateAllDooms() {
  const dooms = getAllActiveDooms();

  updateBattleAtmosphere(dooms);
  updateBossBgm(dooms, getSilencedBgmDoomIds());

  for (const doom of dooms) {
    if (transitioningIds.has(doom.id) || isDoomInFinale(doom.id)) continue;

    const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
    if (NON_COMBAT_STATES.has(state)) continue;

    if (state === DOOM_CONFIG.STATES.COMBAT || state === DOOM_CONFIG.STATES.IDLE) {
      syncOpenSkyFlightMode(doom);
    }

    const hp = getHealthInfo(doom);
    if (!hp || hp.current <= 0) continue;

    const highest = getHighestPhaseReached(doom);
    if (highest < 2 && hp.ratio <= DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_2) {
      triggerPhaseTransition(doom, 2);
      continue;
    }
    if (highest < 3 && hp.ratio <= DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_3) {
      triggerPhaseTransition(doom, 3);
      continue;
    }

    tickAdaptiveAI(doom);
    tickBossAbilities(doom);
  }
}

/**
 * Ironclad One-Shot Fallback:
 * If a player somehow one-shots Doom from >26 HP to 0 HP (e.g., massive Mace slam or /kill),
 * hide the vanilla red flop-over corpse and seamlessly spawn Finale Doom for the full Coup de Grace!
 */
export function handleDoomDefeated(deadEntity, killerEntity = null) {
  const dim = deadEntity.dimension;
  const loc = { x: deadEntity.location.x, y: deadEntity.location.y, z: deadEntity.location.z };

  transitioningIds.delete(deadEntity.id);
  lastSkyCheckTick.delete(deadEntity.id);
  cleanupBossAbilityState(deadEntity.id);
  cleanupAdaptiveState(deadEntity.id);
  cleanupImpactState(deadEntity.id);

  // If `/kill` was used without a player killer, allow clean instant cleanup (great for testing!)
  const killedByPlayer = isValidEntity(killerEntity) && killerEntity.typeId === "minecraft:player";

  if (killedByPlayer && !isDoomInFinale(deadEntity.id)) {
    // Hide the dying corpse instantly below bedrock so there's zero ugly red flop-over
    try {
      deadEntity.teleport({ x: loc.x, y: -120, z: loc.z });
    } catch {
      // Ignore
    }

    // Spawn dedicated invulnerable Finale Doom at the exact spot & start Kneeling Coup de Grace!
    try {
      const finaleDoom = dim.spawnEntity(DOOM_CONFIG.ENTITY_ID, loc);
      setHighestPhaseReached(finaleDoom, 3);
      startFinaleCutscene(finaleDoom, killerEntity);
      debugLog("One-shot intercept -> seamlessly spawned Finale Doom for Coup de Grace!");
      return;
    } catch {
      // Fallback below if spawn fails
    }
  }

  // Non-player death (e.g. /kill @e[type=doom:dr_doom]): clean up Doombots & storm smoothly
  clearDoombotsNear(dim, loc, 64);
  system.runTimeout(() => {
    clearStormIfNoDoomsRemain(dim);
  }, 20);
}

export function handleDoomKilledPlayer(doomEntity) {
  if (!isValidEntity(doomEntity)) return;
  playDoomLine(doomEntity.dimension, doomEntity.location, "kill_01");
  debugLog("Dr. Doom eliminated a player -> triggered §6kill_01§r.");
}

// ==========================================
// DEBUG HELPERS
// ==========================================

export function forceDoomPhase(entity, phaseNum) {
  if (!isValidEntity(entity)) return false;
  const clamped = Math.max(1, Math.min(3, Math.floor(phaseNum)));

  setHighestPhaseReached(entity, clamped);

  const targetHpMap = {
    1: DOOM_CONFIG.MAX_HP,
    2: Math.floor(DOOM_CONFIG.MAX_HP * DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_2),
    3: Math.floor(DOOM_CONFIG.MAX_HP * DOOM_CONFIG.PHASE_THRESHOLDS.PHASE_3)
  };
  setHealthValue(entity, targetHpMap[clamped]);
  triggerPhaseTransition(entity, clamped, { force: true, skipHpClamp: true });
  return true;
}

export function forceDoomState(entity, stateName) {
  if (!isValidEntity(entity)) return false;
  const validStates = Object.values(DOOM_CONFIG.STATES);
  if (!validStates.includes(stateName)) return false;
  return setDoomProp(entity, DOOM_CONFIG.PROPERTIES.STATE, stateName);
}

export function setDoomShield(entity, mode = "toggle") {
  if (!isValidEntity(entity)) return null;
  const current = Boolean(getDoomProp(entity, DOOM_CONFIG.PROPERTIES.SHIELD_ACTIVE, false));
  let next = current;
  if (mode === "on" || mode === "true") next = true;
  else if (mode === "off" || mode === "false") next = false;
  else next = !current;
  setDoomProp(entity, DOOM_CONFIG.PROPERTIES.SHIELD_ACTIVE, next);
  return next;
}
