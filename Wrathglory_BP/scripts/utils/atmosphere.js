import { world, WeatherType } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity, getAllActiveDooms, debugLog } from "./entityUtils.js";

const foggedPlayerIds = new Set();

function pushGreenSky(player) {
  if (!isValidEntity(player)) return;
  try {
    player.runCommand(
      `fog @s push ${DOOM_CONFIG.ATMOSPHERE.FOG_ID} ${DOOM_CONFIG.ATMOSPHERE.FOG_STACK_KEY}`
    );
    foggedPlayerIds.add(player.id);
  } catch {
    // Ignore
  }
}

export function clearGreenSky(player) {
  if (!isValidEntity(player)) return;
  try {
    player.runCommand(`fog @s remove ${DOOM_CONFIG.ATMOSPHERE.FOG_STACK_KEY}`);
  } catch {
    // Ignore
  }
  foggedPlayerIds.delete(player.id);
}

export function unlockPlayerMovement(player) {
  if (!isValidEntity(player)) return;
  try {
    player.runCommand("inputpermission set @s movement enabled");
  } catch {
    // Ignore
  }
  try {
    player.setDynamicProperty(DOOM_CONFIG.SUMMON.CUTSCENE_LOCK_PROP, false);
  } catch {
    // Ignore
  }
}

export function lockPlayerMovement(player) {
  if (!isValidEntity(player)) return;
  try {
    player.runCommand("inputpermission set @s movement disabled");
  } catch {
    // Ignore
  }
  try {
    player.setDynamicProperty(DOOM_CONFIG.SUMMON.CUTSCENE_LOCK_PROP, true);
  } catch {
    // Ignore
  }
}

export function clearPlayerCamera(player) {
  if (!isValidEntity(player)) return;
  try {
    player.runCommand("camera @s clear");
  } catch {
    // Ignore
  }
  try {
    player.setDynamicProperty(DOOM_CONFIG.FINALE.CAMERA_LOCK_PROP, false);
  } catch {
    // Ignore
  }
}

export function markPlayerCameraLocked(player) {
  if (!isValidEntity(player)) return;
  try {
    player.setDynamicProperty(DOOM_CONFIG.FINALE.CAMERA_LOCK_PROP, true);
  } catch {
    // Ignore
  }
}

export function updateBattleAtmosphere(activeDooms) {
  const radius = DOOM_CONFIG.ATMOSPHERE.ARENA_RADIUS;
  const shouldHaveFog = new Set();

  for (const doom of activeDooms) {
    if (!isValidEntity(doom)) continue;
    try {
      const nearby = doom.dimension.getPlayers({
        location: doom.location,
        maxDistance: radius
      });
      for (const p of nearby) {
        if (isValidEntity(p)) shouldHaveFog.add(p.id);
      }
    } catch {
      // Ignore
    }
  }

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    const want = shouldHaveFog.has(player.id);
    const has = foggedPlayerIds.has(player.id);

    if (want && !has) {
      pushGreenSky(player);
    } else if (!want && has) {
      clearGreenSky(player);
    }
  }
}

/**
 * Cleans up leftover sky fog, cutscene movement locks, camera locks, and BGM on player rejoin.
 */
export function cleanupPlayerAtmosphereOnJoin(player) {
  if (!isValidEntity(player)) return;

  try {
    if (player.getDynamicProperty(DOOM_CONFIG.SUMMON.CUTSCENE_LOCK_PROP) === true) {
      unlockPlayerMovement(player);
      debugLog(`Restored movement input for rejoining player ${player.name}.`);
    }
  } catch {
    unlockPlayerMovement(player);
  }

  try {
    if (player.getDynamicProperty(DOOM_CONFIG.FINALE.CAMERA_LOCK_PROP) === true) {
      clearPlayerCamera(player);
      debugLog(`Restored camera for rejoining player ${player.name}.`);
    }
  } catch {
    clearPlayerCamera(player);
  }

  const activeDooms = getAllActiveDooms();
  if (activeDooms.length === 0) {
    clearGreenSky(player);
    try {
      player.runCommand(`stopsound @s ${DOOM_CONFIG.BGM.SOUND_ID}`);
    } catch {
      // Ignore
    }
  }
}

export function clearStormIfNoDoomsRemain(dimension) {
  const remaining = getAllActiveDooms();
  if (remaining.length > 0) return;

  for (const p of world.getAllPlayers()) {
    clearGreenSky(p);
  }

  try {
    dimension.setWeather(WeatherType.Clear);
    debugLog("No active Dr. Dooms remain -> restored clear sky & removed green fog.");
  } catch {
    // Ignore
  }
}
