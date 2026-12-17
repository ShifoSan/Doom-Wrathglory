import { system, world, ItemStack } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { createMysticCloakItem } from "../items/mysticCloak.js";
import {
  isValidEntity,
  isIndestructibleBlock,
  setHealthValue,
  setDoomProp,
  findSafeStandSpot,
  playArenaSound,
  debugLog
} from "../utils/entityUtils.js";
import { DOOM_DIALOGUE, playDoomLine } from "../boss/dialogue.js";
import { triggerImpactFrame } from "../boss/impactFrames.js";
import { stopBgmInRadius } from "../boss/bgm.js";
import { clearDoombotsNear } from "../boss/abilities.js";
import {
  lockPlayerMovement,
  unlockPlayerMovement,
  clearPlayerCamera,
  markPlayerCameraLocked,
  clearStormIfNoDoomsRemain
} from "../utils/atmosphere.js";

const activeFinales = new Map();
const silencedBgmDoomIds = new Set();

export function isDoomInFinale(doomId) {
  return activeFinales.has(doomId);
}

export function getSilencedBgmDoomIds() {
  return silencedBgmDoomIds;
}

/**
 * Placeholder hook for Milestone 4 custom boss reward items (Gauntlet, Monarch's Cloak, Horn).
 */
function spawnMilestone4BonusLoot(dimension, orbPos) {
  try {
    const cloakItem = dimension.spawnItem(
      createMysticCloakItem(),
      { x: orbPos.x, y: orbPos.y + 0.35, z: orbPos.z }
    );
    cloakItem.applyImpulse({ x: 0, y: 0.42, z: 0 });
    playArenaSound(dimension, orbPos, "random.levelup", { volume: 1.0, pitch: 0.85 }, 64);
    debugLog("Wrathglory Orb dropped guaranteed §2§lMystic Cloak§r!");
  } catch (err) {
    debugLog(`Failed to spawn Mystic Cloak reward: ${err}`);
  }
}

function clearEntityMomentum(entity) {
  if (!isValidEntity(entity)) return;
  try {
    entity.clearVelocity();
  } catch {
    // Ignore
  }
}

function clearVerticalColumn(dimension, center, height = 8) {
  const cx = Math.floor(center.x);
  const cy = Math.floor(center.y);
  const cz = Math.floor(center.z);
  for (let dy = 1; dy <= height; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        try {
          const blk = dimension.getBlock({ x: cx + dx, y: cy + dy, z: cz + dz });
          if (!blk || blk.isAir || blk.isLiquid) continue;
          if (isIndestructibleBlock(blk.typeId)) continue;
          blk.setType("minecraft:air");
        } catch {
          // Out of bounds
        }
      }
    }
  }
}

/**
 * Computes a clean standing spot ~3.8 blocks directly in front of `kneelPos` along the direction
 * toward `player`, so the player is always framed right in front of kneeling Doom (never too far, never clipped).
 */
function computeKneelStandoffSpot(dimension, kneelPos, player) {
  let dx = 0;
  let dz = 1;
  if (isValidEntity(player)) {
    const rawX = player.location.x - kneelPos.x;
    const rawZ = player.location.z - kneelPos.z;
    const len = Math.hypot(rawX, rawZ);
    if (len > 0.2) {
      dx = rawX / len;
      dz = rawZ / len;
    } else {
      const view = player.getViewDirection();
      const vLen = Math.hypot(view.x, view.z);
      if (vLen > 0.05) {
        dx = -view.x / vLen;
        dz = -view.z / vLen;
      }
    }
  }

  const baseAngle = Math.atan2(dz, dx);
  const angleOffsets = [0, 0.45, -0.45, 0.9, -0.9, 1.57, -1.57, Math.PI];
  for (const offset of angleOffsets) {
    const ang = baseAngle + offset;
    const ox = Math.cos(ang) * 3.8;
    const oz = Math.sin(ang) * 3.8;
    const spot = findSafeStandSpot(dimension, kneelPos, ox, oz);
    if (Math.abs(spot.y - kneelPos.y) <= 2.5) {
      return spot;
    }
  }

  return findSafeStandSpot(dimension, kneelPos, dx * 3.8, dz * 3.8);
}

function aimPlayerCameraAt(player, lookTarget, easeSec = 0.45) {
  if (!isValidEntity(player)) return;
  const pLoc = player.location;
  const dx = lookTarget.x - pLoc.x;
  const dz = lookTarget.z - pLoc.z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = dx / len;
  const nz = dz / len;

  // Place camera +0.72 blocks IN FRONT of the player toward lookTarget (completely outside player's 0.3-radius body)
  // so the player's own back/helmet NEVER blocks Dr. Doom during kneeling or reveal scenes!
  let camX = pLoc.x + nx * 0.72;
  let camY = pLoc.y + 1.58;
  let camZ = pLoc.z + nz * 0.72;

  try {
    const chk = player.dimension.getBlock({
      x: Math.floor(camX),
      y: Math.floor(camY),
      z: Math.floor(camZ)
    });
    if (chk && !chk.isAir) {
      camX = pLoc.x + nx * 0.38;
      camY = pLoc.y + 1.62;
      camZ = pLoc.z + nz * 0.38;
    }
  } catch {
    camX = pLoc.x + nx * 0.38;
    camY = pLoc.y + 1.62;
    camZ = pLoc.z + nz * 0.38;
  }

  try {
    player.runCommand(
      `camera @s set minecraft:free ease ${easeSec.toFixed(2)} in_out_sine pos ${camX.toFixed(2)} ${camY.toFixed(2)} ${camZ.toFixed(2)} facing ${lookTarget.x.toFixed(2)} ${lookTarget.y.toFixed(2)} ${lookTarget.z.toFixed(2)}`
    );
    markPlayerCameraLocked(player);
  } catch {
    // Ignore
  }
}

function protectParticipants(participantIds, durationTicks = 200) {
  for (const p of world.getAllPlayers()) {
    if (!isValidEntity(p) || !participantIds.has(p.id)) continue;
    try {
      p.addEffect("resistance", durationTicks, { amplifier: 255, showParticles: false });
      p.addEffect("fire_resistance", durationTicks, { amplifier: 1, showParticles: false });
    } catch {
      // Ignore
    }
  }
}

function unlockParticipants(participantIds, restoreCamera = true) {
  for (const p of world.getAllPlayers()) {
    if (!isValidEntity(p) || !participantIds.has(p.id)) continue;
    unlockPlayerMovement(p);
    if (restoreCamera) {
      clearPlayerCamera(p);
    }
  }
}

function getParticipantPlayers(participantIds, dimension) {
  const out = [];
  for (const p of world.getAllPlayers()) {
    if (isValidEntity(p) && participantIds.has(p.id) && p.dimension.id === dimension.id) {
      out.push(p);
    }
  }
  return out;
}

/**
 * Stage 1 -> Stage 2:
 *   Doom collapses to one knee, pinned rock-solid at `kneelPos` with zero sliding!
 *   Lead player is staged cleanly ~3.8 blocks directly in front of Doom facing him,
 *   so when `death_01` finishes, they're right in front of him for the Coup de Grace!
 */
export function startFinaleCutscene(doom, primaryPlayer = null) {
  if (!isValidEntity(doom)) return false;
  if (activeFinales.has(doom.id)) return false;

  const F = DOOM_CONFIG.FINALE;
  const dim = doom.dimension;
  const kneelPos = findSafeStandSpot(dim, doom.location, 0, 0);

  clearDoombotsNear(dim, kneelPos, 64);
  try {
    clearEntityMomentum(doom);
    doom.triggerEvent(DOOM_CONFIG.EVENTS.START_FINALE);
    setHealthValue(doom, 1);
    setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.KNEELING);
  } catch {
    return false;
  }

  const participantIds = new Set();
  let leadPlayer = isValidEntity(primaryPlayer) && primaryPlayer.typeId === "minecraft:player" ? primaryPlayer : null;
  try {
    const nearby = dim.getPlayers({ location: kneelPos, maxDistance: F.LOCK_RADIUS });
    for (const p of nearby) {
      if (!isValidEntity(p)) continue;
      participantIds.add(p.id);
      if (!leadPlayer) leadPlayer = p;
    }
  } catch {
    // Ignore
  }

  // Stage the lead player cleanly 3.8 blocks directly in front of kneeling Doom!
  const heroStandoffPos = computeKneelStandoffSpot(dim, kneelPos, leadPlayer);
  if (isValidEntity(leadPlayer)) {
    clearEntityMomentum(leadPlayer);
    try {
      leadPlayer.teleport(heroStandoffPos, {
        facingLocation: { x: kneelPos.x, y: kneelPos.y + 1.15, z: kneelPos.z }
      });
    } catch {
      // Ignore
    }
  }

  const session = {
    doomId: doom.id,
    doom,
    dimension: dim,
    kneelPos,
    heroStandoffPos,
    stage: "kneel_speech",
    leadPlayerId: leadPlayer ? leadPlayer.id : null,
    participantIds,
    finisherTriggered: false,
    waitTimeoutId: null,
    pinLoopId: null
  };
  activeFinales.set(doom.id, session);

  const doomFaceTarget = {
    x: heroStandoffPos.x,
    y: kneelPos.y + 1.1,
    z: heroStandoffPos.z
  };

  try {
    clearEntityMomentum(doom);
    doom.teleport(kneelPos, { facingLocation: doomFaceTarget });
  } catch {
    // Ignore
  }

  protectParticipants(participantIds, 500);
  const doomLookPt = { x: kneelPos.x, y: kneelPos.y + 1.02, z: kneelPos.z };
  for (const p of getParticipantPlayers(participantIds, dim)) {
    lockPlayerMovement(p);
    aimPlayerCameraAt(p, doomLookPt, 0.45);
  }

  playArenaSound(dim, kneelPos, "mob.irongolem.death", { volume: 0.7, pitch: 0.65 });
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, kneelPos);
  } catch {
    // Ignore
  }
  playDoomLine(dim, kneelPos, "death_01", { force: true });

  const deathDurationTicks = Math.round((DOOM_DIALOGUE.death_01?.durationSec ?? 16.95) * 20);

  // Pin Doom rock-solid at kneelPos every 2 ticks during BOTH `kneel_speech` and `awaiting_finisher` -> ZERO sliding!
  let speechTick = 0;
  session.pinLoopId = system.runInterval(() => {
    if (!isValidEntity(doom) || (session.stage !== "kneel_speech" && session.stage !== "awaiting_finisher")) {
      system.clearRun(session.pinLoopId);
      session.pinLoopId = null;
      return;
    }

    // Keep Doom strictly anchored at kneelPos facing the lead player (kills any residual sliding velocity!)
    clearEntityMomentum(doom);
    const activeLead = isValidEntity(leadPlayer) ? leadPlayer : getParticipantPlayers(participantIds, dim)[0] || null;
    const facePt = activeLead
      ? { x: activeLead.location.x, y: kneelPos.y + 1.1, z: activeLead.location.z }
      : doomFaceTarget;
    try {
      doom.teleport(kneelPos, { facingLocation: facePt });
    } catch {
      // Ignore
    }

    if (session.stage !== "kneel_speech") return;

    speechTick += 2;

    if (speechTick % 10 === 0) {
      try {
        dim.spawnParticle("minecraft:totem_particle", {
          x: kneelPos.x + (Math.random() - 0.5) * 0.8,
          y: kneelPos.y + 0.9 + Math.random() * 0.6,
          z: kneelPos.z + (Math.random() - 0.5) * 0.8
        });
      } catch {
        // Ignore
      }
    }

    if (speechTick === 130) {
      playArenaSound(dim, kneelPos, "beacon.ambient", { volume: 0.6, pitch: 0.75 });
    }

    if (speechTick >= deathDurationTicks) {
      enterInteractiveFinisherStage(session);
    }
  }, 2);

  debugLog("Finale Stage 1 -> Dr. Doom pinned on one knee & player staged 3.8 blocks in front.");
  return true;
}

/**
 * Stage 2: Interactive Coup de Grace Prompt!
 * Player is standing right in front of kneeling Doom (~3.8 blocks away), staring straight at him!
 */
function enterInteractiveFinisherStage(session) {
  const { doom, dimension, participantIds, kneelPos, heroStandoffPos } = session;
  if (!isValidEntity(doom) || session.finisherTriggered) return;

  session.stage = "awaiting_finisher";
  try {
    clearEntityMomentum(doom);
    doom.triggerEvent(DOOM_CONFIG.EVENTS.AWAIT_FINISHER);
    setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.KNEEL_WAIT);
    doom.teleport(kneelPos, {
      facingLocation: { x: heroStandoffPos.x, y: kneelPos.y + 1.1, z: heroStandoffPos.z }
    });
  } catch {
    // Ignore
  }

  unlockParticipants(participantIds, true);
  protectParticipants(participantIds, 320);

  // Ensure lead player's 1st-person view snaps cleanly facing kneeling Doom right as camera clears!
  for (const p of getParticipantPlayers(participantIds, dimension)) {
    if (p.id === session.leadPlayerId) {
      try {
        p.teleport(heroStandoffPos, {
          facingLocation: { x: kneelPos.x, y: kneelPos.y + 1.15, z: kneelPos.z }
        });
      } catch {
        // Ignore
      }
    }
    try {
      p.onScreenDisplay.setTitle("§a§lCOUP DE GRÂCE", {
        subtitle: "§7Strike Dr. Doom to finish him",
        fadeInDuration: 6,
        stayDuration: 70,
        fadeOutDuration: 14
      });
      p.onScreenDisplay.setActionBar("§a§l[Strike the kneeling Dr. Doom to deliver the final blow]");
    } catch {
      // Ignore
    }
  }

  playArenaSound(dimension, kneelPos, "note.bell", { volume: 0.85, pitch: 0.65 });

  session.waitTimeoutId = system.runTimeout(() => {
    if (session.stage === "awaiting_finisher" && !session.finisherTriggered) {
      const fallback = getParticipantPlayers(participantIds, dimension)[0] || null;
      triggerFakeoutBlackoutAndTwist(session, fallback);
    }
  }, DOOM_CONFIG.FINALE.FINISHER_WAIT_TIMEOUT_TICKS);

  debugLog("Finale Stage 2 -> Awaiting Coup de Grace strike (player positioned right in front of Doom).");
}

export function handleFinisherHit(doom, attacker) {
  if (!isValidEntity(doom)) return false;
  const session = activeFinales.get(doom.id);
  if (!session || session.stage !== "awaiting_finisher" || session.finisherTriggered) {
    return false;
  }

  const hitter = isValidEntity(attacker) && attacker.typeId === "minecraft:player" ? attacker : null;
  triggerFakeoutBlackoutAndTwist(session, hitter);
  return true;
}

/**
 * Stage 3 -> Stage 7:
 *   Finisher Impact Frame -> Blackout & Laugh -> Towering Reveal -> Telekinetic Lift ->
 *   1 HP Slam + Sakuga Impact Frame -> Detailed Gradient Orb + Massive Dark-Green Mist & Runes ->
 *   Blinding Orb Explosion -> 128 Emeralds + Huge XP!
 */
function triggerFakeoutBlackoutAndTwist(session, finisherPlayer) {
  if (session.finisherTriggered) return;
  session.finisherTriggered = true;
  session.stage = "blackout";

  if (session.waitTimeoutId !== null) {
    try { system.clearRun(session.waitTimeoutId); } catch { /* ignore */ }
    session.waitTimeoutId = null;
  }
  if (session.pinLoopId !== null) {
    try { system.clearRun(session.pinLoopId); } catch { /* ignore */ }
    session.pinLoopId = null;
  }

  const F = DOOM_CONFIG.FINALE;
  const { doom, dimension, participantIds } = session;
  if (!isValidEntity(doom)) {
    cleanupFinaleSession(session);
    return;
  }

  // Silence Boss BGM immediately on the finisher blow!
  silencedBgmDoomIds.add(doom.id);
  stopBgmInRadius(dimension, doom.location, DOOM_CONFIG.BGM.ARENA_RADIUS);

  let hero = isValidEntity(finisherPlayer) ? finisherPlayer : null;
  if (!hero) {
    const list = getParticipantPlayers(participantIds, dimension);
    hero = list[0] || null;
  }
  if (hero) {
    participantIds.add(hero.id);
    session.leadPlayerId = hero.id;
  }

  try {
    const extra = dimension.getPlayers({ location: doom.location, maxDistance: F.LOCK_RADIUS });
    for (const p of extra) {
      if (isValidEntity(p)) participantIds.add(p.id);
    }
  } catch {
    // Ignore
  }
  protectParticipants(participantIds, 760);
  for (const p of getParticipantPlayers(participantIds, dimension)) {
    lockPlayerMovement(p);
  }

  // 1. Alive Sakuga Finisher Impact Frame #1!
  triggerImpactFrame(dimension, doom.location, {
    style: "finisher",
    doom,
    radius: 64,
    force: true
  });

  // 2. Five ticks later (after the 2-beat sakuga slash pops cleanly): PITCH BLACKOUT + Menacing Laugh!
  system.runTimeout(() => {
    for (const p of getParticipantPlayers(participantIds, dimension)) {
      try {
        p.runCommand("camera @s fade time 0.08 4.1 0.8 color 0 0 0");
      } catch {
        // Ignore
      }
    }

    const laughOrigin = isValidEntity(doom) ? doom.location : session.kneelPos;
    playDoomLine(dimension, laughOrigin, "finale_laugh", { force: true });
    debugLog("Finale Stage 3 -> PITCH BLACKOUT + finale_laugh playing (4.75s)!");
  }, 4);

  // 3. During blackout (~2.8s in), position Doom 5.5 blocks high, 6 blocks directly in front of the player
  let heroGroundPos = hero ? findSafeStandSpot(dimension, hero.location, 0, 0) : session.kneelPos;
  let doomHoverPos = { x: heroGroundPos.x, y: heroGroundPos.y + F.REVEAL_HEIGHT, z: heroGroundPos.z + F.HORIZONTAL_GAP };

  system.runTimeout(() => {
    if (!isValidEntity(doom)) return;

    if (isValidEntity(hero)) {
      heroGroundPos = findSafeStandSpot(dimension, hero.location, 0, 0);
      // Prefer the vector from hero -> kneelPos so Doom rises directly in front of where he was kneeling
      let fx = session.kneelPos.x - heroGroundPos.x;
      let fz = session.kneelPos.z - heroGroundPos.z;
      let hLen = Math.hypot(fx, fz);
      if (hLen < 0.35) {
        const view = hero.getViewDirection();
        fx = view.x;
        fz = view.z;
        hLen = Math.hypot(fx, fz);
      }
      if (hLen < 0.01) { fx = 0; fz = 1; } else { fx /= hLen; fz /= hLen; }

      doomHoverPos = {
        x: heroGroundPos.x + fx * F.HORIZONTAL_GAP,
        y: heroGroundPos.y + F.REVEAL_HEIGHT,
        z: heroGroundPos.z + fz * F.HORIZONTAL_GAP
      };

      clearVerticalColumn(dimension, heroGroundPos, 9);
      clearVerticalColumn(dimension, { x: doomHoverPos.x, y: heroGroundPos.y, z: doomHoverPos.z }, 9);

      clearEntityMomentum(hero);
      try {
        hero.teleport(heroGroundPos, {
          facingLocation: { x: doomHoverPos.x, y: doomHoverPos.y + 1.4, z: doomHoverPos.z }
        });
      } catch {
        // Ignore
      }
    }

    try {
      clearEntityMomentum(doom);
      doom.triggerEvent(DOOM_CONFIG.EVENTS.ENTER_FINALE_AIRBORNE);
      setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.FINALE_HOVER);
      const faceOpts = isValidEntity(hero)
        ? { facingLocation: { x: heroGroundPos.x, y: heroGroundPos.y + 1.4, z: heroGroundPos.z } }
        : undefined;
      doom.teleport(doomHoverPos, faceOpts);
    } catch {
      // Ignore
    }

    for (const p of getParticipantPlayers(participantIds, dimension)) {
      aimPlayerCameraAt(p, { x: doomHoverPos.x, y: doomHoverPos.y + 1.2, z: doomHoverPos.z }, 0.1);
    }
  }, 56);

  // 4. Darkness clears -> Stage 4: Towering Reveal + `finale_twist` (22.24s) + Lift + 1 HP Slam + Huge Mist + Orb!
  system.runTimeout(() => {
    if (!isValidEntity(doom)) {
      cleanupFinaleSession(session);
      return;
    }

    session.stage = "twist_monologue";
    playDoomLine(dimension, doomHoverPos, "finale_twist", { force: true });
    playArenaSound(dimension, doomHoverPos, "ambient.weather.thunder", { volume: 0.4, pitch: 0.78 });

    let t = 0;
    let liftStarted = false;
    let slamStarted = false;
    let slamLanded = false;
    let orbSpawned = false;
    let mistStarted = false;
    let doomVanished = false;
    let mistCleared = false;
    let orbCharging = false;
    let orbEntity = null;

    const orbPos = {
      x: (heroGroundPos.x + doomHoverPos.x) * 0.5,
      y: heroGroundPos.y + 2.8,
      z: (heroGroundPos.z + doomHoverPos.z) * 0.5
    };

    const finaleLoopId = system.runInterval(() => {
      t += 2;

      const activeHero = isValidEntity(hero) ? hero : getParticipantPlayers(participantIds, dimension)[0] || null;
      const doomAlive = !doomVanished && isValidEntity(doom);

      if (doomAlive) {
        clearEntityMomentum(doom);
        try {
          const faceY = activeHero ? activeHero.location.y + 1.3 : heroGroundPos.y + 1.3;
          const faceX = activeHero ? activeHero.location.x : heroGroundPos.x;
          const faceZ = activeHero ? activeHero.location.z : heroGroundPos.z;
          const bob = Math.sin(t * 0.16) * 0.18;
          doom.teleport(
            { x: doomHoverPos.x, y: doomHoverPos.y + bob, z: doomHoverPos.z },
            { facingLocation: { x: faceX, y: faceY, z: faceZ } }
          );
        } catch {
          // Ignore
        }
      }

      // --- BEAT A: Telekinetic Lift (8.8s -> 13.7s) ---
      if (t >= F.LIFT_START_TICK && t <= F.LIFT_END_TICK) {
        if (!liftStarted) {
          liftStarted = true;
          if (doomAlive) {
            setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.FINALE_LIFT);
          }
          playArenaSound(dimension, heroGroundPos, "beacon.power", { volume: 0.85, pitch: 0.7 });
          try {
            dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, heroGroundPos);
          } catch {
            // Ignore
          }
        }

        if (activeHero) {
          const progress = Math.min(1.0, (t - F.LIFT_START_TICK) / Math.max(1, F.LIFT_END_TICK - F.LIFT_START_TICK));
          const eased = 0.5 - 0.5 * Math.cos(Math.PI * progress);
          const liftedY = heroGroundPos.y + F.PLAYER_LIFT_HEIGHT * eased;
          const liftedPos = { x: heroGroundPos.x, y: liftedY, z: heroGroundPos.z };

          try {
            activeHero.teleport(liftedPos, {
              facingLocation: { x: doomHoverPos.x, y: doomHoverPos.y + 1.4, z: doomHoverPos.z }
            });
            if (t % 6 === 0) {
              dimension.spawnParticle("minecraft:totem_particle", {
                x: liftedPos.x,
                y: liftedPos.y + 0.2,
                z: liftedPos.z
              });
            }
          } catch {
            // Ignore
          }
          if (t % 4 === 0) {
            aimPlayerCameraAt(activeHero, { x: doomHoverPos.x, y: doomHoverPos.y + 1.35, z: doomHoverPos.z }, 0.2);
          }
        }
      }

      // --- BEAT B: "NOW FALL!" -> Rapid Telekinetic Ground Slam (13.8s -> 14.3s) ---
      if (t >= F.SLAM_START_TICK && t < F.SLAM_IMPACT_TICK) {
        if (!slamStarted) {
          slamStarted = true;
          if (doomAlive) {
            setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.FINALE_SLAM);
          }
          playArenaSound(dimension, doomHoverPos, "mob.shulker.shoot", { volume: 0.95, pitch: 0.5 });
        }

        if (activeHero) {
          const p = Math.min(1.0, (t - F.SLAM_START_TICK) / Math.max(1, F.SLAM_IMPACT_TICK - F.SLAM_START_TICK));
          const curY = heroGroundPos.y + F.PLAYER_LIFT_HEIGHT * (1.0 - p * p);
          try {
            activeHero.teleport(
              { x: heroGroundPos.x, y: curY, z: heroGroundPos.z },
              { facingLocation: { x: doomHoverPos.x, y: doomHoverPos.y + 1.2, z: doomHoverPos.z } }
            );
          } catch {
            // Ignore
          }
        }
      }

      // --- BEAT C: Ground Slam Impact -> Crazy Sakuga Impact Frame + Unkillable 1 HP! (14.3s) ---
      if (!slamLanded && t >= F.SLAM_IMPACT_TICK) {
        slamLanded = true;

        if (activeHero) {
          try {
            clearEntityMomentum(activeHero);
            activeHero.teleport(heroGroundPos, {
              facingLocation: { x: doomHoverPos.x, y: doomHoverPos.y + 1.2, z: doomHoverPos.z }
            });
            activeHero.addEffect("resistance", 320, { amplifier: 255, showParticles: false });
            setHealthValue(activeHero, 1);
            aimPlayerCameraAt(activeHero, { x: doomHoverPos.x, y: doomHoverPos.y + 1.2, z: doomHoverPos.z }, 0.25);
          } catch {
            // Ignore
          }
        }

        triggerImpactFrame(dimension, heroGroundPos, {
          style: "slam",
          doom: doomAlive ? doom : null,
          radius: 64,
          force: true
        });
      }

      // --- BEAT D: Doom Conjures Detailed Rotating Gradient Orb + Original Arcane Orb Aura (16.1s) ---
      if (!orbSpawned && t >= F.ORB_CONJURE_TICK) {
        orbSpawned = true;
        if (doomAlive) {
          setDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, DOOM_CONFIG.STATES.FINALE_ORB);
        }
        try {
          orbEntity = dimension.spawnEntity(DOOM_CONFIG.ORB_ENTITY_ID, orbPos);
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, orbPos);
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.ORB_AURA, orbPos);
        } catch {
          orbEntity = null;
        }
        playArenaSound(dimension, orbPos, "beacon.activate", { volume: 0.9, pitch: 1.25 });

        for (const p of getParticipantPlayers(participantIds, dimension)) {
          aimPlayerCameraAt(p, { x: orbPos.x, y: orbPos.y + 0.8, z: orbPos.z }, 0.7);
        }
      }

      // --- BEAT E: MASSIVE Dark-Green Mist + Original Swirling Runes & Shadow Tendrils Engulf Doom (18.4s) ---
      if (!mistStarted && t >= F.MIST_START_TICK) {
        mistStarted = true;
        try {
          // Layered massive mist shroud spanning Doom's full hovering silhouette
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.VANISH_MIST, {
            x: doomHoverPos.x,
            y: doomHoverPos.y - 0.8,
            z: doomHoverPos.z
          });
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.VANISH_MIST, {
            x: doomHoverPos.x,
            y: doomHoverPos.y + 1.4,
            z: doomHoverPos.z
          });
          // Original spiraling arcane diamond runes + swirling dark-emerald shadow tendrils!
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.VANISH_RUNES, doomHoverPos);
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.VANISH_TENDRILS, doomHoverPos);
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, doomHoverPos);
        } catch {
          // Ignore
        }
        playArenaSound(dimension, doomHoverPos, "mob.phantom.swoop", { volume: 0.85, pitch: 0.52 });
        playArenaSound(dimension, doomHoverPos, "beacon.ambient", { volume: 0.7, pitch: 0.65 });
      }

      // --- BEAT F: Remove Doom Completely Once Hidden Inside the Massive Mist (21.2s) ---
      if (!doomVanished && t >= F.DOOM_VANISH_TICK) {
        doomVanished = true;
        if (isValidEntity(doom)) {
          try {
            doom.remove();
          } catch {
            // Ignore
          }
        }
        clearStormIfNoDoomsRemain(dimension);
      }

      // --- BEAT G: Doom Has Departed -> IMMEDIATELY Unlock Controls & Camera (~3.9s BEFORE Orb Explodes!) ---
      if (!mistCleared && t >= F.MIST_CLEAR_TICK) {
        mistCleared = true;
        unlockParticipants(participantIds, true);
        protectParticipants(participantIds, 140);
        playArenaSound(dimension, orbPos, "beacon.deactivate", { volume: 0.45, pitch: 0.85 });
        for (const p of getParticipantPlayers(participantIds, dimension)) {
          try {
            p.onScreenDisplay.setActionBar("§7§oDr. Doom has vanished... his glowing Orb remains.");
          } catch {
            // Ignore
          }
        }
        debugLog("Finale Stage 7 -> Doom departed! Controls & camera unlocked ~3.9s before Orb detonation.");
      }

      // --- BEAT H: Orb Accelerates Spin & Surges with Arcane Runes (22.7s) ---
      if (!orbCharging && t >= F.ORB_CHARGE_TICK) {
        orbCharging = true;
        if (isValidEntity(orbEntity)) {
          setDoomProp(orbEntity, DOOM_CONFIG.PROPERTIES.ORB_CHARGING, true);
        }
        try {
          dimension.spawnParticle(DOOM_CONFIG.PARTICLES.VANISH_RUNES, orbPos);
        } catch {
          // Ignore
        }
        playArenaSound(dimension, orbPos, "beacon.power", { volume: 0.95, pitch: 1.65 });
      }

      // --- BEAT I: VIOLENT BLINDING ORB EXPLOSION -> 128 EMERALDS + HUGE XP! (24.5s) ---
      if (t >= F.ORB_EXPLODE_TICK) {
        system.clearRun(finaleLoopId);

        if (isValidEntity(orbEntity)) {
          try {
            orbEntity.remove();
          } catch {
            // Ignore
          }
        }

        triggerImpactFrame(dimension, orbPos, {
          style: "orb",
          doom: null,
          radius: 72,
          force: true
        });

        const stackCount = Math.floor(F.EMERALD_TOTAL / F.EMERALD_STACK_SIZE);
        for (let i = 0; i < stackCount; i++) {
          const angle = (i / stackCount) * Math.PI * 2 + Math.random() * 0.25;
          const speed = 0.24 + Math.random() * 0.18;
          try {
            const itemEnt = dimension.spawnItem(
              new ItemStack("minecraft:emerald", F.EMERALD_STACK_SIZE),
              orbPos
            );
            itemEnt.applyImpulse({
              x: Math.cos(angle) * speed,
              y: 0.32 + Math.random() * 0.22,
              z: Math.sin(angle) * speed
            });
          } catch {
            // Ignore
          }
        }

        for (let i = 0; i < F.XP_ORB_COUNT; i++) {
          const angle = Math.random() * Math.PI * 2;
          const r = 0.3 + Math.random() * 1.4;
          try {
            const xpOrb = dimension.spawnEntity("minecraft:xp_orb", {
              x: orbPos.x + Math.cos(angle) * r,
              y: orbPos.y + 0.3 + Math.random() * 0.8,
              z: orbPos.z + Math.sin(angle) * r
            });
            xpOrb.applyImpulse({
              x: Math.cos(angle) * (0.2 + Math.random() * 0.2),
              y: 0.35 + Math.random() * 0.25,
              z: Math.sin(angle) * (0.2 + Math.random() * 0.2)
            });
          } catch {
            // Ignore
          }
        }

        const winners = getParticipantPlayers(participantIds, dimension);
        const share = Math.max(400, Math.floor(F.DIRECT_XP_BONUS / Math.max(1, winners.length)));
        for (const p of winners) {
          try {
            p.addExperience(share);
            p.onScreenDisplay.setActionBar(
              `§a§lVICTORY! §r§7Dr. Doom vanished — §a+128 Emeralds §7& §e+${share} XP`
            );
          } catch {
            // Ignore
          }
        }

        spawnMilestone4BonusLoot(dimension, orbPos);
        cleanupFinaleSession(session);
        debugLog("Finale Complete -> Reward Orb exploded (128 Emeralds + Huge XP awarded)!");
      }
    }, 2);
  }, F.BLACKOUT_TICKS);
}

function cleanupFinaleSession(session) {
  if (session.pinLoopId !== null) {
    try { system.clearRun(session.pinLoopId); } catch { /* ignore */ }
    session.pinLoopId = null;
  }
  unlockParticipants(session.participantIds, true);
  activeFinales.delete(session.doomId);
  silencedBgmDoomIds.delete(session.doomId);
}
