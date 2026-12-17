import {
  system,
  world,
  ItemStack,
  WeatherType,
  GameMode,
  EntityDamageCause
} from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  setDoomProp,
  playArenaSound,
  applyDirectionalKnockback,
  triggerCameraShake,
  debugLog
} from "../utils/entityUtils.js";
import { DOOM_DIALOGUE, playDoomLine } from "../boss/dialogue.js";
import {
  updateBattleAtmosphere,
  lockPlayerMovement,
  unlockPlayerMovement
} from "../utils/atmosphere.js";

const activeRitualKeys = new Set();
const INDESTRUCTIBLE_SET = new Set(DOOM_CONFIG.INDESTRUCTIBLE_BLOCKS);

// Track active thrown Sovereign's Sigil projectiles by entity ID for 100% reliable hit detection
const trackedSigilProjectiles = new Set();

function posKey(dimId, loc) {
  return `${dimId}:${Math.floor(loc.x)},${Math.floor(loc.y)},${Math.floor(loc.z)}`;
}

function isCreativePlayer(entity) {
  if (!isValidEntity(entity) || entity.typeId !== "minecraft:player") return false;
  try {
    return entity.getGameMode() === GameMode.Creative;
  } catch {
    return false;
  }
}

/**
 * Registers a newly thrown doom:sovereign_sigil_projectile with an automatic cleanup fallback.
 */
export function trackSigilProjectile(entity) {
  if (!isValidEntity(entity) || entity.typeId !== DOOM_CONFIG.SIGIL_PROJECTILE_ID) return;
  const id = entity.id;
  trackedSigilProjectiles.add(id);

  // Safety cleanup in case the projectile flies into unloaded chunks or void
  system.runTimeout(() => {
    trackedSigilProjectiles.delete(id);
    if (isValidEntity(entity)) {
      try {
        entity.remove();
      } catch {
        // Ignore
      }
    }
  }, 160);
}

/**
 * Validates the Doom Summoning Altar:
 *   y     (top)   : minecraft:emerald_block at (x, y, z)
 *   y - 1 (mid)   : minecraft:iron_block at (x, y-1, z)
 *   y - 2 (base)  : minecraft:iron_block at (x, y-2, z) surrounded by an 8-block 3x3 horizontal
 *                   ring of minecraft:obsidian.
 */
export function validateSummonAltar(dimension, emeraldBlock) {
  if (!emeraldBlock || emeraldBlock.typeId !== "minecraft:emerald_block") {
    return { valid: false, reason: "not_emerald" };
  }

  const { x, y, z } = emeraldBlock.location;

  for (let i = 1; i <= DOOM_CONFIG.SUMMON.IRON_STACK_HEIGHT; i++) {
    let blk;
    try {
      blk = dimension.getBlock({ x, y: y - i, z });
    } catch {
      return { valid: false, reason: "unloaded" };
    }
    if (!blk || blk.typeId !== "minecraft:iron_block") {
      return { valid: false, reason: "missing_iron" };
    }
  }

  const baseY = y - DOOM_CONFIG.SUMMON.IRON_STACK_HEIGHT;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      if (dx === 0 && dz === 0) continue;
      let ringBlk;
      try {
        ringBlk = dimension.getBlock({ x: x + dx, y: baseY, z: z + dz });
      } catch {
        return { valid: false, reason: "unloaded" };
      }
      if (!ringBlk || ringBlk.typeId !== "minecraft:obsidian") {
        return { valid: false, reason: "missing_obsidian_ring" };
      }
    }
  }

  return { valid: true };
}

function isSigilProjectile(projectile) {
  if (!projectile) return false;
  if (trackedSigilProjectiles.has(projectile.id)) return true;
  try {
    return projectile.typeId === DOOM_CONFIG.SIGIL_PROJECTILE_ID;
  } catch {
    return false;
  }
}

function removeSigilProjectile(projectile) {
  if (!projectile) return;
  trackedSigilProjectiles.delete(projectile.id);
  if (isValidEntity(projectile)) {
    try {
      projectile.remove();
    } catch {
      // Ignore
    }
  }
}

/**
 * Handles a thrown Sovereign's Sigil hitting a block.
 * Throwing it onto the Emerald Block of a completed altar shatters the Sigil & summons Dr. Doom!
 */
export function handleSigilHitBlock(event) {
  const { projectile, dimension, location, source } = event;
  if (!isSigilProjectile(projectile)) return;

  let hitBlock = null;
  try {
    hitBlock = event.getBlockHit()?.block ?? null;
  } catch {
    hitBlock = null;
  }

  // Always break & remove the projectile entity cleanly on impact
  removeSigilProjectile(projectile);

  const hitPos = location || hitBlock?.location;
  if (!hitPos) return;

  // Check if the Sigil struck an Emerald Block
  if (hitBlock && hitBlock.typeId === "minecraft:emerald_block") {
    const check = validateSummonAltar(dimension, hitBlock);

    if (!check.valid) {
      let hint = "";
      if (check.reason === "missing_iron") {
        hint = "§cAltar incomplete: place 2 Iron Blocks stacked directly beneath the Emerald Block.";
      } else if (check.reason === "missing_obsidian_ring") {
        hint = "§cAltar incomplete: surround the bottom Iron Block with a 3x3 horizontal Obsidian ring.";
      }

      if (hint && isValidEntity(source) && source.typeId === "minecraft:player") {
        try {
          source.onScreenDisplay.setActionBar(hint);
          source.playSound("note.bass", { volume: 0.75, pitch: 0.6 });
        } catch {
          // Ignore
        }
      }

      // Refund the Sigil in Survival if the altar isn't built properly yet
      if (!isCreativePlayer(source)) {
        try {
          dimension.spawnItem(new ItemStack(DOOM_CONFIG.SIGIL_ITEM_ID, 1), {
            x: hitBlock.location.x + 0.5,
            y: hitBlock.location.y + 1.2,
            z: hitBlock.location.z + 0.5
          });
        } catch {
          // Ignore
        }
      }
      return;
    }

    const key = posKey(dimension.id, hitBlock.location);
    if (activeRitualKeys.has(key)) {
      if (!isCreativePlayer(source)) {
        try {
          dimension.spawnItem(new ItemStack(DOOM_CONFIG.SIGIL_ITEM_ID, 1), {
            x: hitBlock.location.x + 0.5,
            y: hitBlock.location.y + 1.2,
            z: hitBlock.location.z + 0.5
          });
        } catch {
          // Ignore
        }
      }
      return;
    }

    // Valid altar! Shatter the Sigil & the Emerald Block, then summon Dr. Doom!
    const altarTop = {
      x: hitBlock.location.x + 0.5,
      y: hitBlock.location.y + 0.1,
      z: hitBlock.location.z + 0.5
    };

    try {
      hitBlock.setType("minecraft:air");
      dimension.spawnParticle("minecraft:totem_particle", {
        x: altarTop.x,
        y: altarTop.y + 0.5,
        z: altarTop.z
      });
    } catch {
      // Ignore
    }
    playArenaSound(dimension, altarTop, "random.glass", { volume: 0.9, pitch: 0.75 });

    const thrower = isValidEntity(source) && source.typeId === "minecraft:player" ? source : null;
    startSummonCutscene(dimension, altarTop, thrower, key);
    return;
  }

  // Hit a non-emerald block: refund in Survival so accidental throws don't waste a rare Evoker drop
  try {
    dimension.playSound("random.glass", hitPos, { volume: 0.45, pitch: 1.35 });
  } catch {
    // Ignore
  }
  if (!isCreativePlayer(source)) {
    try {
      dimension.spawnItem(new ItemStack(DOOM_CONFIG.SIGIL_ITEM_ID, 1), {
        x: hitPos.x,
        y: hitPos.y + 0.25,
        z: hitPos.z
      });
    } catch {
      // Ignore
    }
  }
}

/**
 * Handles a thrown Sovereign's Sigil hitting an entity (removes projectile & refunds in Survival).
 */
export function handleSigilHitEntity(event) {
  const { projectile, dimension, location, source } = event;
  if (!isSigilProjectile(projectile)) return;

  removeSigilProjectile(projectile);

  if (location && !isCreativePlayer(source)) {
    try {
      dimension.spawnItem(new ItemStack(DOOM_CONFIG.SIGIL_ITEM_ID, 1), {
        x: location.x,
        y: location.y + 0.25,
        z: location.z
      });
    } catch {
      // Ignore
    }
  }
}

function extinguishFireAround(dimension, center, radius = 4) {
  const cx = Math.floor(center.x);
  const cy = Math.floor(center.y);
  const cz = Math.floor(center.z);

  for (let dx = -radius; dx <= radius; dx++) {
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dy = -3; dy <= 3; dy++) {
        try {
          const blk = dimension.getBlock({ x: cx + dx, y: cy + dy, z: cz + dz });
          if (blk && blk.typeId === "minecraft:fire") {
            blk.setType("minecraft:air");
          }
        } catch {
          // Out of bounds
        }
      }
    }
  }
}

/**
 * Spawns one controlled lightning bolt + custom GPU emerald lightning + 100-block thunder cue + fire cleanup.
 */
function fireControlledLightning(dimension, pos, shakeIntensity = 0.16) {
  try {
    dimension.spawnEntity("minecraft:lightning_bolt", pos);
  } catch {
    // Ignore
  }
  try {
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.EMERALD_LIGHTNING, pos);
  } catch {
    // Ignore
  }
  // Ensure distant players up to 100 blocks also hear the thunderclap cleanly
  playArenaSound(dimension, pos, "ambient.weather.thunder", { volume: 0.45, pitch: 0.95 });
  triggerCameraShake(dimension, pos, DOOM_CONFIG.AUDIO_RADIUS, shakeIntensity, 0.4, "positional");

  system.runTimeout(() => {
    extinguishFireAround(dimension, pos, 4);
  }, 1);
}

/**
 * Clears any solid (non-indestructible) blocks in a 3x3 horizontal slice at worldY.
 */
function clearLevitationSlice(dimension, centerX, worldY, centerZ) {
  const cx = Math.floor(centerX);
  const cy = Math.floor(worldY);
  const cz = Math.floor(centerZ);
  let brokeAny = false;

  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      try {
        const blk = dimension.getBlock({ x: cx + dx, y: cy, z: cz + dz });
        if (!blk || blk.isAir || blk.isLiquid) continue;
        if (INDESTRUCTIBLE_SET.has(blk.typeId)) continue;
        blk.setType("minecraft:air");
        brokeAny = true;
      } catch {
        // Out of bounds
      }
    }
  }

  if (brokeAny) {
    const fxPos = { x: cx + 0.5, y: cy + 0.5, z: cz + 0.5 };
    playArenaSound(dimension, fxPos, "dig.stone", { volume: 0.6, pitch: 0.75 });
    try {
      dimension.spawnParticle("minecraft:large_explosion", fxPos);
    } catch {
      // Ignore
    }
  }
}

function pulseVortexUpgradeKnockback(dimension, center, tier) {
  try {
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, center);
  } catch {
    // Ignore
  }

  let players = [];
  try {
    players = dimension.getPlayers({ location: center, maxDistance: tier.radius });
  } catch {
    return;
  }

  for (const p of players) {
    if (!isValidEntity(p)) continue;
    const dx = p.location.x - center.x;
    const dz = p.location.z - center.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) {
      applyDirectionalKnockback(p, 1, 0, tier.knockH, tier.knockV);
    } else {
      const falloff = Math.max(0.45, 1.0 - dist / (tier.radius + 4.0));
      applyDirectionalKnockback(p, dx, dz, tier.knockH * falloff, tier.knockV);
    }
  }
}

function pickAmbushTarget(dimension, origin, preferredPlayer) {
  if (isValidEntity(preferredPlayer) && preferredPlayer.dimension.id === dimension.id) {
    const dx = preferredPlayer.location.x - origin.x;
    const dy = preferredPlayer.location.y - origin.y;
    const dz = preferredPlayer.location.z - origin.z;
    if (Math.hypot(dx, dy, dz) <= 64) {
      return preferredPlayer;
    }
  }

  try {
    const nearby = dimension.getPlayers({ location: origin, maxDistance: 64, closest: 1 });
    if (nearby.length > 0 && isValidEntity(nearby[0])) {
      return nearby[0];
    }
  } catch {
    // Ignore
  }
  return null;
}

function computeFaceToFaceSpot(dimension, player) {
  const pLoc = player.location;
  const view = player.getViewDirection();
  let fx = view.x;
  let fz = view.z;
  const hLen = Math.hypot(fx, fz);
  if (hLen < 0.01) {
    fx = 0;
    fz = 1;
  } else {
    fx /= hLen;
    fz /= hLen;
  }

  for (const dist of [2.0, 1.5, 0.9]) {
    const tx = pLoc.x + fx * dist;
    const tz = pLoc.z + fz * dist;

    for (const yOff of [0, 1, -1]) {
      const ty = pLoc.y + yOff;
      try {
        const feet = dimension.getBlock({ x: Math.floor(tx), y: Math.floor(ty), z: Math.floor(tz) });
        const head = dimension.getBlock({ x: Math.floor(tx), y: Math.floor(ty + 1), z: Math.floor(tz) });
        const feetClear = !feet || feet.isAir || feet.isLiquid;
        const headClear = !head || head.isAir;
        if (feetClear && headClear) {
          return { x: tx, y: ty, z: tz };
        }
      } catch {
        // Ignore
      }
    }
  }

  return { x: pLoc.x + fx * 1.4, y: pLoc.y, z: pLoc.z + fz * 1.4 };
}

function releaseLockedPlayers(lockedIds) {
  for (const player of world.getAllPlayers()) {
    if (isValidEntity(player) && lockedIds.has(player.id)) {
      unlockPlayerMovement(player);
    }
  }
  lockedIds.clear();
}

/**
 * Runs the Immovable, Dialogue-Synced Dr. Doom Summoning Cutscene (100-block audio range).
 */
export function startSummonCutscene(dimension, altarOrigin, summonerPlayer = null, lockKey = null) {
  const ritualKey = lockKey || posKey(dimension.id, altarOrigin);
  if (activeRitualKeys.has(ritualKey)) return false;
  activeRitualKeys.add(ritualKey);

  const S = DOOM_CONFIG.SUMMON;

  const summonPool = ["summon_01", "summon_02"];
  const chosenLineId = summonPool[Math.floor(Math.random() * summonPool.length)];
  const chosenMeta = DOOM_DIALOGUE[chosenLineId];
  const dialogueDurationTicks = Math.max(140, Math.round((chosenMeta?.durationSec ?? 13.5) * 20));

  const vortexStartTick = S.VORTEX_START_TICK;
  const dialogueEndTick = S.VOICE_DELAY_TICKS + dialogueDurationTicks;
  const levitationSpanTicks = Math.max(80, dialogueEndTick - vortexStartTick);
  const gazeEndTick = dialogueEndTick + S.GAZE_HOLD_TICKS;
  const cutsceneEndTick = gazeEndTick + S.POST_STRIKE_RELEASE_OFFSET;

  // 1. Lock nearby players in place for the immovable cutscene
  const lockedPlayerIds = new Set();
  try {
    const cutscenePlayers = dimension.getPlayers({
      location: altarOrigin,
      maxDistance: S.PLAYER_LOCK_RADIUS
    });
    for (const p of cutscenePlayers) {
      if (isValidEntity(p)) {
        lockPlayerMovement(p);
        lockedPlayerIds.add(p.id);
      }
    }
  } catch {
    // Ignore
  }

  // 2. Shift weather to Thunderstorm
  try {
    dimension.setWeather(WeatherType.Thunder, S.THUNDER_DURATION_TICKS);
  } catch {
    // Ignore
  }

  // 3. Strike #1 hits the emerald altar -> spawns Doom in backward-tilted T-pose
  fireControlledLightning(dimension, altarOrigin, 0.20);

  let doom;
  try {
    doom = dimension.spawnEntity(DOOM_CONFIG.ENTITY_ID, altarOrigin);
    doom.triggerEvent(DOOM_CONFIG.EVENTS.START_CUTSCENE);
    setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.SUMMONING);
  } catch (err) {
    releaseLockedPlayers(lockedPlayerIds);
    activeRitualKeys.delete(ritualKey);
    debugLog(`Failed to spawn Dr. Doom for cutscene: ${err}`);
    return false;
  }

  // Push light-green Wrathglory sky fog to everyone within 100 blocks
  updateBattleAtmosphere([doom]);

  try {
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, altarOrigin);
  } catch {
    // Ignore
  }
  playArenaSound(dimension, altarOrigin, "beacon.activate", { volume: 0.45, pitch: 0.55 });

  // Start chosen summon monologue right after Strike #1's thunderclap clears (100-block radius!)
  system.runTimeout(() => {
    const voiceOrigin = isValidEntity(doom) ? doom.location : altarOrigin;
    playDoomLine(dimension, voiceOrigin, chosenLineId, { force: true, radius: DOOM_CONFIG.VOICE_RADIUS });
  }, S.VOICE_DELAY_TICKS);

  let highestClearedY = Math.floor(altarOrigin.y) - 1;
  for (let y = Math.floor(altarOrigin.y); y <= Math.floor(altarOrigin.y) + 2; y++) {
    clearLevitationSlice(dimension, altarOrigin.x, y, altarOrigin.z);
    highestClearedY = Math.max(highestClearedY, y);
  }

  const tierTriggered = S.VORTEX_UPGRADE_TIERS.map(() => false);
  const tierTicks = S.VORTEX_UPGRADE_TIERS.map((t) =>
    vortexStartTick + Math.round(levitationSpanTicks * t.progress)
  );

  let elapsed = 0;
  let vortexSpawned = false;
  let gazeStarted = false;
  let strikeExecuted = false;
  let ambushTarget = summonerPlayer;

  const cutsceneLoopId = system.runInterval(() => {
    elapsed += 2;

    if (!isValidEntity(doom)) {
      system.clearRun(cutsceneLoopId);
      releaseLockedPlayers(lockedPlayerIds);
      activeRitualKeys.delete(ritualKey);
      return;
    }

    // --- PHASE A: Hold on Altar until Strike #2 ignites Vortex ---
    if (elapsed < vortexStartTick) {
      const target = pickAmbushTarget(dimension, altarOrigin, ambushTarget);
      if (target) ambushTarget = target;
      try {
        const opts = target
          ? { facingLocation: { x: target.location.x, y: altarOrigin.y, z: target.location.z } }
          : undefined;
        doom.teleport(altarOrigin, opts);
      } catch {
        // Ignore
      }
      return;
    }

    // --- PHASE B: Strike #2 ignites escalating GPU Vortex + Dialogue-Synced 10-Block Ascent ---
    if (elapsed <= dialogueEndTick) {
      if (!vortexSpawned) {
        vortexSpawned = true;
        try {
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SUMMON_VORTEX, altarOrigin);
        } catch {
          // Ignore
        }
        debugLog(
          `Cutscene -> Strike #2 ignited GPU vortex! Syncing +${S.ASCENT_HEIGHT} block ascent to ${chosenLineId}.`
        );
      }

      const progress = Math.min(1.0, (elapsed - vortexStartTick) / levitationSpanTicks);
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * progress);
      const currentY = altarOrigin.y + S.ASCENT_HEIGHT * eased;
      const currentPos = { x: altarOrigin.x, y: currentY, z: altarOrigin.z };

      const neededTopY = Math.ceil(currentY + 2.5);
      while (highestClearedY < neededTopY) {
        highestClearedY += 1;
        clearLevitationSlice(dimension, altarOrigin.x, highestClearedY, altarOrigin.z);
      }

      const target = pickAmbushTarget(dimension, currentPos, ambushTarget);
      if (target) ambushTarget = target;

      try {
        const opts = target
          ? { facingLocation: { x: target.location.x, y: currentY, z: target.location.z } }
          : undefined;
        doom.teleport(currentPos, opts);
      } catch {
        // Ignore
      }

      for (let i = 0; i < S.VORTEX_UPGRADE_TIERS.length; i++) {
        if (!tierTriggered[i] && elapsed >= tierTicks[i]) {
          tierTriggered[i] = true;
          const tier = S.VORTEX_UPGRADE_TIERS[i];
          fireControlledLightning(dimension, currentPos, tier.shake);
          pulseVortexUpgradeKnockback(dimension, altarOrigin, tier);
          debugLog(`Cutscene -> Vortex Upgrade Tier ${i + 1} triggered.`);
        }
      }
      return;
    }

    // --- PHASE C: Dialogue Finished -> Stop at +10 Blocks (Mid-Air) & Lock Gaze on Player ---
    if (elapsed <= gazeEndTick) {
      const peakPos = { x: altarOrigin.x, y: altarOrigin.y + S.ASCENT_HEIGHT, z: altarOrigin.z };
      const target = pickAmbushTarget(dimension, peakPos, ambushTarget);
      if (target) ambushTarget = target;

      if (!gazeStarted) {
        gazeStarted = true;
        setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.SUMMON_GAZE);
        playArenaSound(dimension, peakPos, "block.end_portal_frame.fill", { volume: 0.65, pitch: 0.55 });
        debugLog("Cutscene -> Dialogue complete. Hovering at +10 blocks & locking gaze onto player.");
      }

      if (target) {
        try {
          doom.teleport(peakPos, {
            facingLocation: {
              x: target.location.x,
              y: target.location.y + 1.5,
              z: target.location.z
            }
          });
        } catch {
          // Ignore
        }
      }
      return;
    }

    // --- PHASE D: Face-to-Face Teleport & Heavy Right-Hand Strike (12 Damage + Massive Knockback) ---
    if (!strikeExecuted) {
      strikeExecuted = true;
      const peakPos = doom.location;
      const target = pickAmbushTarget(dimension, peakPos, ambushTarget);

      try {
        dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, peakPos);
      } catch {
        // Ignore
      }

      if (target && isValidEntity(target)) {
        const strikeSpot = computeFaceToFaceSpot(dimension, target);

        try {
          doom.teleport(strikeSpot, {
            facingLocation: {
              x: target.location.x,
              y: target.location.y + 1.5,
              z: target.location.z
            }
          });
          setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.HEAVY_STRIKE);
        } catch {
          // Ignore
        }
        playArenaSound(dimension, strikeSpot, "mob.endermen.portal", { volume: 0.9, pitch: 0.65 });

        // Right-hand gauntlet slam impact frame
        system.runTimeout(() => {
          // Unlock player movement right on impact so full knockback momentum launches cleanly
          releaseLockedPlayers(lockedPlayerIds);

          if (!isValidEntity(doom) || !isValidEntity(target)) return;

          const dLoc = doom.location;
          const pLoc = target.location;
          const dx = pLoc.x - dLoc.x;
          const dz = pLoc.z - dLoc.z;

          // Deal 12 armor-piercing damage (6 full hearts) credited to Dr. Doom
          try {
            target.applyDamage(S.AMBUSH_DAMAGE, {
              cause: EntityDamageCause.sonicBoom,
              damagingEntity: doom
            });
          } catch {
            try {
              target.applyDamage(S.AMBUSH_DAMAGE, { cause: EntityDamageCause.override });
            } catch {
              try {
                target.applyDamage(S.AMBUSH_DAMAGE);
              } catch {
                // Ignore
              }
            }
          }

          // Massive knockback launch away from Doom
          applyDirectionalKnockback(
            target,
            dx,
            dz,
            S.AMBUSH_KNOCKBACK_H,
            S.AMBUSH_KNOCKBACK_V
          );

          try {
            dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, {
              x: pLoc.x,
              y: pLoc.y + 0.9,
              z: pLoc.z
            });
          } catch {
            // Ignore
          }
          playArenaSound(dimension, pLoc, "mob.irongolem.throw", { volume: 1.0, pitch: 0.65 });
          playArenaSound(dimension, pLoc, "random.explode", { volume: 0.55, pitch: 1.25 });
          triggerCameraShake(dimension, pLoc, DOOM_CONFIG.AUDIO_RADIUS, 0.42, 0.4, "positional");
          debugLog(`Cutscene -> Right-hand strike connected (${S.AMBUSH_DAMAGE} damage + heavy knockback H=${S.AMBUSH_KNOCKBACK_H})!`);
        }, S.STRIKE_CONNECT_OFFSET);
      } else {
        releaseLockedPlayers(lockedPlayerIds);
        try {
          doom.teleport(altarOrigin);
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, altarOrigin);
        } catch {
          // Ignore
        }
      }
    }

    // --- PHASE E: Release Dr. Doom into Live Phase 1 ---
    if (elapsed >= cutsceneEndTick) {
      system.clearRun(cutsceneLoopId);
      releaseLockedPlayers(lockedPlayerIds);
      activeRitualKeys.delete(ritualKey);

      if (isValidEntity(doom)) {
        try {
          doom.triggerEvent(DOOM_CONFIG.EVENTS.END_CUTSCENE);
          setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.COMBAT);
        } catch {
          // Ignore
        }
        debugLog("Summoning cutscene complete -> Dr. Doom Phase 1 LIVE!");
      }
    }
  }, 2);

  debugLog(`Started immovable dialogue-synced cutscene (${chosenLineId}, 100-block audio).`);
  return true;
}
