import { system } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  setDoomProp,
  playArenaSound,
  triggerCameraShake,
  debugLog
} from "../utils/entityUtils.js";

const lastCombatImpactTick = new Map();

/**
 * Triggers a crisp, alive 5-layer Impact Frame (no dark-green screen hold!):
 *   1. High-contrast B&W/Emerald silhouette flash on Dr. Doom (`doom:impact_frame`)
 *   2. Instant bright white-emerald camera flash (snappy v0.3.5 style — never lingers!)
 *   3. Alive 3D anime crescent slashes (`doom:impact_slash`) + radial speed-spikes (`doom:impact_flash`)
 *      bursting on Tick 0 and staggered again on Tick 2 so you clearly see them pop after the flash!
 *   4. Dual-axis (positional + rotational) camera jolt + micro hitstop
 *   5. Heavy layered impact crunch SFX
 *
 * Styles: "heavy" | "finisher" | "slam" | "orb"
 */
export function triggerImpactFrame(dimension, origin, options = {}) {
  const {
    style = "heavy",
    doom = null,
    radius = 48,
    force = false
  } = options;

  const now = system.currentTick;
  if (!force && style === "heavy" && isValidEntity(doom)) {
    const prev = lastCombatImpactTick.get(doom.id) || -9999;
    if (now - prev < DOOM_CONFIG.IMPACT.COMBAT_COOLDOWN_TICKS) {
      return false;
    }
    lastCombatImpactTick.set(doom.id, now);
  }

  let players = [];
  try {
    players = dimension.getPlayers({ location: origin, maxDistance: radius });
  } catch {
    players = [];
  }

  // Layer 1: High-Contrast Ink Silhouette on Dr. Doom (held 5-7 ticks so it stays visible right after the crisp flash!)
  const silhouetteDuration = style === "slam" ? 7 : style === "finisher" ? 5 : DOOM_CONFIG.IMPACT.SILHOUETTE_TICKS;
  if (isValidEntity(doom)) {
    setDoomProp(doom, DOOM_CONFIG.PROPERTIES.IMPACT_FRAME, true);

    if (style === "heavy") {
      try {
        doom.addEffect("slowness", 4, { amplifier: 10, showParticles: false });
      } catch {
        // Ignore
      }
    }

    system.runTimeout(() => {
      if (isValidEntity(doom)) {
        setDoomProp(doom, DOOM_CONFIG.PROPERTIES.IMPACT_FRAME, false);
      }
    }, silhouetteDuration);
  }

  // Layer 2: Snappy Bright White-Emerald Flash (Restored v0.3.5 brightness & speed — zero muddy dark hold!)
  for (const p of players) {
    if (!isValidEntity(p)) continue;
    try {
      if (style === "orb") {
        // Blinding white detonation nova
        p.runCommand("camera @s fade time 0.0 0.22 0.85 color 255 255 255");
      } else if (style === "slam") {
        // Crisp bright emerald-white ground slam flash
        p.runCommand("camera @s fade time 0.0 0.06 0.18 color 210 255 232");
      } else if (style === "finisher") {
        // Razor-sharp bright impact flash right before blackout
        p.runCommand("camera @s fade time 0.0 0.04 0.05 color 242 255 248");
      } else {
        // Ultra-snappy heavy combat hit flash
        p.runCommand("camera @s fade time 0.0 0.02 0.06 color 235 255 245");
      }
    } catch {
      // Ignore
    }
  }

  // Layer 3: Alive 3D Anime Crescent Slashes + Radial Speed-Spikes (Tick 0 + staggered Tick 2 follow-through!)
  try {
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.IMPACT_SLASH, origin);
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.IMPACT_FLASH, origin);
    if (style !== "heavy") {
      dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, origin);
    }
  } catch {
    // Ignore
  }

  system.runTimeout(() => {
    const pos = isValidEntity(doom) ? doom.location : origin;
    try {
      dimension.spawnParticle(DOOM_CONFIG.PARTICLES.IMPACT_SLASH, {
        x: pos.x,
        y: pos.y + 0.35,
        z: pos.z
      });
      dimension.spawnParticle(DOOM_CONFIG.PARTICLES.IMPACT_FLASH, pos);
      if (style === "slam" || style === "orb") {
        dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, pos);
      }
    } catch {
      // Ignore
    }
  }, 2);

  // Layer 4: Dual-Axis Camera Jolt (Positional punch + crisp Rotational tilt)
  const posShake = style === "slam" ? 0.62 : style === "orb" ? 0.50 : style === "finisher" ? 0.48 : 0.25;
  const rotShake = style === "slam" ? 0.42 : style === "orb" ? 0.34 : style === "finisher" ? 0.32 : 0.15;
  const shakeDur = style === "slam" ? 0.40 : style === "orb" ? 0.48 : style === "finisher" ? 0.30 : 0.15;
  triggerCameraShake(dimension, origin, radius, posShake, shakeDur, "positional");
  triggerCameraShake(dimension, origin, radius, rotShake, Math.min(0.20, shakeDur), "rotational");

  // Layer 5: Layered Heavy Crunch Audio
  if (style === "orb") {
    playArenaSound(dimension, origin, "random.explode", { volume: 0.95, pitch: 0.72 }, radius);
    playArenaSound(dimension, origin, "beacon.power", { volume: 0.9, pitch: 1.55 }, radius);
  } else if (style === "slam") {
    playArenaSound(dimension, origin, "random.anvil_land", { volume: 1.0, pitch: 0.52 }, radius);
    playArenaSound(dimension, origin, "random.explode", { volume: 0.9, pitch: 0.82 }, radius);
    playArenaSound(dimension, origin, "mob.irongolem.throw", { volume: 1.0, pitch: 0.58 }, radius);
  } else if (style === "finisher") {
    playArenaSound(dimension, origin, "random.anvil_land", { volume: 0.95, pitch: 0.60 }, radius);
    playArenaSound(dimension, origin, "random.glass", { volume: 0.9, pitch: 0.55 }, radius);
  } else {
    playArenaSound(dimension, origin, "random.anvil_land", { volume: 0.55, pitch: 1.15 }, radius);
    playArenaSound(dimension, origin, "random.glass", { volume: 0.45, pitch: 0.72 }, radius);
  }

  debugLog(`Impact Frame -> §f§l${style.toUpperCase()}§r (bright flash + 3D anime slashes + silhouette) fired!`);
  return true;
}

export function cleanupImpactState(doomId) {
  lastCombatImpactTick.delete(doomId);
}
