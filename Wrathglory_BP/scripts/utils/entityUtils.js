import { world, GameMode } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";

const INDESTRUCTIBLE_SET = new Set(DOOM_CONFIG.INDESTRUCTIBLE_BLOCKS);

export function isValidEntity(entity) {
  if (!entity) return false;
  try {
    return typeof entity.isValid === "function" ? entity.isValid() : Boolean(entity.isValid);
  } catch {
    return false;
  }
}

export function isIndestructibleBlock(typeId) {
  return INDESTRUCTIBLE_SET.has(typeId);
}

export function isSurvivalTargetPlayer(player) {
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return false;
  try {
    const gm = player.getGameMode();
    return gm !== GameMode.Creative && gm !== GameMode.Spectator;
  } catch {
    return true;
  }
}

export function getHealthInfo(entity) {
  if (!isValidEntity(entity)) return null;
  const health = entity.getComponent("minecraft:health");
  if (!health) return null;
  const max = health.effectiveMax || DOOM_CONFIG.MAX_HP;
  const current = health.currentValue;
  return {
    current,
    max,
    ratio: max > 0 ? current / max : 0
  };
}

export function setHealthValue(entity, value) {
  if (!isValidEntity(entity)) return false;
  const health = entity.getComponent("minecraft:health");
  if (!health) return false;
  const max = health.effectiveMax || DOOM_CONFIG.MAX_HP;
  const clamped = Math.max(1, Math.min(max, value));
  health.setCurrentValue(clamped);
  return true;
}

export function getDoomProp(entity, propId, fallback = undefined) {
  if (!isValidEntity(entity)) return fallback;
  try {
    const val = entity.getProperty(propId);
    return val !== undefined ? val : fallback;
  } catch {
    return fallback;
  }
}

export function setDoomProp(entity, propId, value) {
  if (!isValidEntity(entity)) return false;
  try {
    entity.setProperty(propId, value);
    return true;
  } catch {
    return false;
  }
}

export function getAllActiveDooms() {
  const results = [];
  for (const dimId of DOOM_CONFIG.DIMENSIONS) {
    try {
      const dim = world.getDimension(dimId);
      const found = dim.getEntities({ type: DOOM_CONFIG.ENTITY_ID });
      for (const e of found) {
        if (isValidEntity(e)) results.push(e);
      }
    } catch {
      // Dimension not loaded
    }
  }
  return results;
}

export function findNearestDoom(dimension, location, maxDistance = 96) {
  try {
    const found = dimension.getEntities({
      type: DOOM_CONFIG.ENTITY_ID,
      location,
      maxDistance,
      closest: 1
    });
    return found.length > 0 && isValidEntity(found[0]) ? found[0] : null;
  } catch {
    return null;
  }
}

/**
 * Finds the nearest valid combat player (prefers Survival/Adventure players, falls back to any player in debug).
 */
export function findCombatTargetPlayer(doom, maxDistance = 42) {
  if (!isValidEntity(doom)) return null;
  let players = [];
  try {
    players = doom.dimension.getPlayers({
      location: doom.location,
      maxDistance
    });
  } catch {
    return null;
  }
  if (players.length === 0) return null;

  let best = null;
  let bestDist = Infinity;
  for (const p of players) {
    if (!isSurvivalTargetPlayer(p)) continue;
    const d = Math.hypot(
      p.location.x - doom.location.x,
      p.location.y - doom.location.y,
      p.location.z - doom.location.z
    );
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

/**
 * Finds a safe 2-block-tall standing spot near `origin` within horizontal offset (ox, oz).
 */
export function findSafeStandSpot(dimension, origin, ox = 0, oz = 0) {
  const tx = Math.floor(origin.x + ox) + 0.5;
  const tz = Math.floor(origin.z + oz) + 0.5;
  const baseY = Math.floor(origin.y);

  for (const dy of [0, 1, -1, 2, -2, 3]) {
    const ty = baseY + dy;
    try {
      const floor = dimension.getBlock({ x: Math.floor(tx), y: ty - 1, z: Math.floor(tz) });
      const feet = dimension.getBlock({ x: Math.floor(tx), y: ty, z: Math.floor(tz) });
      const head = dimension.getBlock({ x: Math.floor(tx), y: ty + 1, z: Math.floor(tz) });
      const floorSolid = floor && !floor.isAir && !floor.isLiquid;
      const feetClear = !feet || feet.isAir || feet.isLiquid;
      const headClear = !head || head.isAir;
      if (floorSolid && feetClear && headClear) {
        return { x: tx, y: ty, z: tz };
      }
    } catch {
      // Out of bounds
    }
  }
  return { x: tx, y: origin.y + 0.2, z: tz };
}

/**
 * Extinguish fire blocks around a lightning strike so fire spread never lags low-end devices.
 */
export function extinguishFireAround(dimension, center, radius = 3) {
  const cx = Math.floor(center.x);
  const cy = Math.floor(center.y);
  const cz = Math.floor(center.z);
  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dy = -2; dy <= 2; dy++) {
        try {
          const blk = dimension.getBlock({ x: cx + dx, y: cy + dy, z: cz + dz });
          if (blk && blk.typeId === "minecraft:fire") {
            blk.setType("minecraft:air");
          }
        } catch {
          // Ignore
        }
      }
    }
  }
}

export function playArenaSound(dimension, origin, soundId, options = {}, radius = DOOM_CONFIG.AUDIO_RADIUS) {
  const baseVol = options.volume ?? 1.0;
  const pitch = options.pitch ?? 1.0;

  let players = [];
  try {
    players = dimension.getPlayers({ location: origin, maxDistance: radius });
  } catch {
    return;
  }

  for (const p of players) {
    if (!isValidEntity(p)) continue;
    const dist = Math.hypot(
      p.location.x - origin.x,
      p.location.y - origin.y,
      p.location.z - origin.z
    );
    const factor = dist <= 45 ? 1.0 : Math.max(0.55, 1.0 - ((dist - 45) / Math.max(1, radius - 45)) * 0.45);
    try {
      p.playSound(soundId, { volume: baseVol * factor, pitch });
    } catch {
      // Ignore
    }
  }
}

export function applyDirectionalKnockback(entity, dirX, dirZ, horizontalStrength, verticalStrength) {
  if (!isValidEntity(entity)) return false;
  const len = Math.hypot(dirX, dirZ);
  const nx = len > 0.0001 ? dirX / len : 0;
  const nz = len > 0.0001 ? dirZ / len : 1;
  try {
    entity.applyKnockback(
      { x: nx * horizontalStrength, z: nz * horizontalStrength },
      verticalStrength
    );
    return true;
  } catch {
    return false;
  }
}

export function triggerCameraShake(dimension, origin, radius, intensity, durationSec, shakeType = "positional") {
  let players = [];
  try {
    players = dimension.getPlayers({ location: origin, maxDistance: radius });
  } catch {
    return;
  }
  for (const p of players) {
    if (!isValidEntity(p)) continue;
    const dist = Math.hypot(
      p.location.x - origin.x,
      p.location.y - origin.y,
      p.location.z - origin.z
    );
    const scaled = dist <= 32 ? intensity : Math.max(0.05, intensity * 0.55);
    try {
      p.runCommand(`camerashake add @s ${scaled.toFixed(2)} ${durationSec.toFixed(2)} ${shakeType}`);
    } catch {
      // Ignore
    }
  }
}

// ==========================================
// EVOKER SIGIL PITY TRACKING (+10% PER MISS)
// ==========================================

export function getEvokerPityStacks() {
  try {
    const val = world.getDynamicProperty(DOOM_CONFIG.SIGIL_PITY_WORLD_KEY);
    return typeof val === "number" && val >= 0 ? Math.floor(val) : 0;
  } catch {
    return 0;
  }
}

export function setEvokerPityStacks(stacks) {
  try {
    world.setDynamicProperty(DOOM_CONFIG.SIGIL_PITY_WORLD_KEY, Math.max(0, Math.floor(stacks)));
  } catch {
    // Ignore
  }
}

export function getCurrentSigilDropChance() {
  const stacks = getEvokerPityStacks();
  return Math.min(1.0, DOOM_CONFIG.SIGIL_DROP_BASE_CHANCE + stacks * DOOM_CONFIG.SIGIL_PITY_INCREMENT);
}

// ==========================================
// DEBUG HELPERS
// ==========================================

export function isDebugEnabled() {
  try {
    const val = world.getDynamicProperty(DOOM_CONFIG.DEBUG_WORLD_KEY);
    return typeof val === "boolean" ? val : DOOM_CONFIG.DEBUG_DEFAULT;
  } catch {
    return DOOM_CONFIG.DEBUG_DEFAULT;
  }
}

export function setDebugEnabled(enabled) {
  try {
    world.setDynamicProperty(DOOM_CONFIG.DEBUG_WORLD_KEY, Boolean(enabled));
  } catch {
    // Ignore
  }
}

export function debugLog(message) {
  if (!isDebugEnabled()) return;
  try {
    world.sendMessage(`§8[§2Doom Debug§8]§r ${message}`);
  } catch {
    // Ignore
  }
}


/**
 * Checks whether there is fully open vertical air space above `entity` for `checkHeight` blocks (default 40).
 * Samples every `step` blocks for minimal CPU impact on mobile devices.
 */
export function hasOpenSkyAbove(entity, checkHeight = DOOM_CONFIG.FLIGHT.OPEN_SKY_CHECK_HEIGHT, step = DOOM_CONFIG.FLIGHT.OPEN_SKY_CHECK_STEP) {
  if (!isValidEntity(entity)) return false;
  const dim = entity.dimension;
  const cx = Math.floor(entity.location.x);
  const startY = Math.floor(entity.location.y) + 3;
  const cz = Math.floor(entity.location.z);

  for (let dy = 0; dy <= checkHeight; dy += step) {
    const y = startY + dy;
    // Stop cleanly if we reach above Overworld/Nether/End build limits
    if (y >= 319) return true;
    try {
      const blk = dim.getBlock({ x: cx, y, z: cz });
      if (blk && !blk.isAir) {
        return false;
      }
    } catch {
      // Out of vertical world bounds above sky -> treat as open sky
      return true;
    }
  }
  return true;
}

/**
 * Snaps a world position downward onto the nearest solid surface (up to 6 blocks below)
 * so ground telegraph rings never float in mid-air when a player jumps.
 */
export function snapToGround(dimension, loc) {
  const bx = Math.floor(loc.x);
  const by = Math.floor(loc.y);
  const bz = Math.floor(loc.z);

  for (let dy = 0; dy <= 6; dy++) {
    try {
      const blk = dimension.getBlock({ x: bx, y: by - dy - 1, z: bz });
      if (blk && !blk.isAir && !blk.isLiquid) {
        return { x: loc.x, y: by - dy + 0.05, z: loc.z };
      }
    } catch {
      break;
    }
  }
  return { x: loc.x, y: loc.y, z: loc.z };
}
