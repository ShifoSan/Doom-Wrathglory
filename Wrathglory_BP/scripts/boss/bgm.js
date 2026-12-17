import { world, system } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity, getDoomProp, debugLog } from "../utils/entityUtils.js";

// Map<playerId, lastStartedTick>
const activeBgmPlayers = new Map();

// States where BGM should be SILENCED (after Coup de Grace hit -> blackout / twist / orb)
const BGM_SILENT_STATES = new Set([
  DOOM_CONFIG.STATES.FINALE_HOVER,
  DOOM_CONFIG.STATES.FINALE_LIFT,
  DOOM_CONFIG.STATES.FINALE_SLAM,
  DOOM_CONFIG.STATES.FINALE_ORB,
  DOOM_CONFIG.STATES.DEFEATED
]);

export function isBgmEnabled() {
  try {
    const val = world.getDynamicProperty(DOOM_CONFIG.BGM.WORLD_ENABLED_KEY);
    return typeof val === "boolean" ? val : true;
  } catch {
    return true;
  }
}

export function setBgmEnabled(enabled) {
  const next = Boolean(enabled);
  try {
    world.setDynamicProperty(DOOM_CONFIG.BGM.WORLD_ENABLED_KEY, next);
  } catch {
    // Ignore
  }
  if (!next) {
    stopBgmForAll();
  }
}

export function startBgmForPlayer(player) {
  if (!isValidEntity(player)) return;
  try {
    // Clear any stale instance before looping cleanly
    player.runCommand(`stopsound @s ${DOOM_CONFIG.BGM.SOUND_ID}`);
  } catch {
    // Ignore
  }
  try {
    player.playSound(DOOM_CONFIG.BGM.SOUND_ID, {
      volume: DOOM_CONFIG.BGM.VOLUME,
      pitch: 1.0
    });
    activeBgmPlayers.set(player.id, system.currentTick);
  } catch {
    // Ignore
  }
}

export function stopBgmForPlayer(player) {
  if (!isValidEntity(player)) return;
  try {
    player.runCommand(`stopsound @s ${DOOM_CONFIG.BGM.SOUND_ID}`);
  } catch {
    // Ignore
  }
  activeBgmPlayers.delete(player.id);
}

export function stopBgmInRadius(dimension, origin, radius = DOOM_CONFIG.BGM.ARENA_RADIUS) {
  try {
    const players = dimension.getPlayers({ location: origin, maxDistance: radius });
    for (const p of players) {
      stopBgmForPlayer(p);
    }
  } catch {
    // Ignore
  }
}

export function stopBgmForAll() {
  for (const p of world.getAllPlayers()) {
    stopBgmForPlayer(p);
  }
  activeBgmPlayers.clear();
}

/**
 * Syncs "The Iron Monarch" boss soundtrack for all players near active combat/kneeling Dooms.
 * Automatically cuts dead silent once the Coup de Grace hits or Doom vanishes.
 */
export function updateBossBgm(activeDooms, silencedDoomIds = new Set()) {
  if (!isBgmEnabled()) {
    if (activeBgmPlayers.size > 0) stopBgmForAll();
    return;
  }

  const now = system.currentTick;
  const radius = DOOM_CONFIG.BGM.ARENA_RADIUS;
  const shouldHearBgm = new Set();

  for (const doom of activeDooms) {
    if (!isValidEntity(doom)) continue;
    if (silencedDoomIds.has(doom.id)) continue;

    const st = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
    if (BGM_SILENT_STATES.has(st)) continue;

    try {
      const nearby = doom.dimension.getPlayers({ location: doom.location, maxDistance: radius });
      for (const p of nearby) {
        if (isValidEntity(p)) shouldHearBgm.add(p.id);
      }
    } catch {
      // Ignore
    }
  }

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    const want = shouldHearBgm.has(player.id);
    const startedTick = activeBgmPlayers.get(player.id);

    if (want) {
      if (startedTick === undefined || now - startedTick >= DOOM_CONFIG.BGM.LOOP_TICKS) {
        startBgmForPlayer(player);
        debugLog(`Playing Boss BGM (§6The Iron Monarch§r) for ${player.name}.`);
      }
    } else if (startedTick !== undefined) {
      stopBgmForPlayer(player);
    }
  }
}
