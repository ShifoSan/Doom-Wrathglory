// Gnarlfin Custom AI Engine (Milestone 5 Phase 3 — v0.7.0)
// Exact Specs:
//  - 18 HP, harmless (0 damage), one-legged hopping movement on ground
//  - Can hang via its tongue onto solid blocks 2-15 blocks straight above it (Urba branches / structure ceilings)
//  - Higher priority: if a player enters 15 blocks, shoots its tongue at 2 blocks/sec (0.1 blk/tick) toward them
//  - Once stuck to player, reels them steadily toward Gnarlfin until the player hits Gnarlfin OR its tongue once!
//  - Drops 1x doom:pik on death + rich mixed wet/aquatic audio

import { world, system, ItemStack } from "@minecraft/server";
import { DOOM_CONFIG } from "../../config.js";
import {
  isValidEntity,
  isSurvivalTargetPlayer,
  setDoomProp,
  playArenaSound
} from "../../utils/entityUtils.js";
import { isLampadiaDimension, getLampadiaDimension } from "../worldGen.js";
import { isInsideDeathRoom } from "../lampadiaLayout.js";

// Per-Gnarlfin runtime state:
// Map<gnarlfinId, { mode, hangAnchor, hangLength, targetPlayerId, tongueTipPos, tongueProxyId,
//                   cooldownUntil, nextHopTick, nextSoundTick, hopEndTick, lastLatchWarnTick }>
const gnarlStates = new Map();

// Reverse lookup from tongue proxy entity ID -> parent Gnarlfin entity ID (for 1-hit snap!)
const tongueProxyToOwner = new Map();

function getOrCreateState(id) {
  let st = gnarlStates.get(id);
  if (!st) {
    st = {
      mode: "idle", // "idle" | "hopping" | "hanging" | "grabbing" | "reeling"
      hangAnchor: null,
      hangLength: 0,
      targetPlayerId: null,
      tongueTipPos: null,
      tongueProxyId: null,
      cooldownUntil: 0,
      nextHopTick: system.currentTick + 15 + Math.floor(Math.random() * 25),
      nextSoundTick: system.currentTick + 40 + Math.floor(Math.random() * 90),
      hopEndTick: 0,
      lastLatchWarnTick: -999
    };
    gnarlStates.set(id, st);
  }
  return st;
}

function getMouthPos(gnarl) {
  const loc = gnarl.location;
  let fx = 0;
  let fz = 1;
  try {
    const v = gnarl.getViewDirection();
    const l = Math.hypot(v.x, v.z);
    if (l > 0.01) {
      fx = v.x / l;
      fz = v.z / l;
    }
  } catch {
    // Fallback
  }
  return {
    x: loc.x + fx * 0.35,
    y: loc.y + 1.38,
    z: loc.z + fz * 0.35
  };
}

function removeTongueProxy(st, dim) {
  if (!st.tongueProxyId) return;
  const pid = st.tongueProxyId;
  st.tongueProxyId = null;
  tongueProxyToOwner.delete(pid);
  try {
    const ent = world.getEntity(pid);
    if (isValidEntity(ent)) ent.remove();
  } catch {
    // Fallback scan if needed
    if (dim) {
      try {
        const list = dim.getEntities({ type: DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN_TONGUE_ID });
        for (const e of list) {
          if (e.id === pid && isValidEntity(e)) e.remove();
        }
      } catch {
        // Ignore
      }
    }
  }
}

function ensureTongueProxy(gnarl, st, pos) {
  if (st.tongueProxyId) {
    try {
      const existing = world.getEntity(st.tongueProxyId);
      if (isValidEntity(existing)) {
        existing.teleport(pos);
        return existing;
      }
    } catch {
      // Respawn below
    }
    tongueProxyToOwner.delete(st.tongueProxyId);
    st.tongueProxyId = null;
  }

  try {
    const proxy = gnarl.dimension.spawnEntity(DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN_TONGUE_ID, pos);
    st.tongueProxyId = proxy.id;
    tongueProxyToOwner.set(proxy.id, gnarl.id);
    return proxy;
  } catch {
    return null;
  }
}

function hasClearLineOfSight(dim, fromPos, toPos) {
  const dx = toPos.x - fromPos.x;
  const dy = toPos.y - fromPos.y;
  const dz = toPos.z - fromPos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.5) return true;

  const steps = Math.min(18, Math.ceil(dist * 1.1));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    try {
      const blk = dim.getBlock({
        x: Math.floor(fromPos.x + dx * t),
        y: Math.floor(fromPos.y + dy * t),
        z: Math.floor(fromPos.z + dz * t)
      });
      if (blk && !blk.isAir && !blk.isLiquid && blk.typeId !== DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Scans 2..15 blocks straight above `gnarl` for a solid ceiling/branch block to hang from.
 */
function findOverheadHangBlock(gnarl) {
  const dim = gnarl.dimension;
  const G = DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN;
  const bx = Math.floor(gnarl.location.x);
  const startY = Math.floor(gnarl.location.y + 1.8);
  const bz = Math.floor(gnarl.location.z);
  const skipCanopy = DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_CANOPY;
  const skipVeil = DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL;

  for (let dy = G.HANG_MIN_BLOCKS; dy <= G.HANG_MAX_BLOCKS; dy++) {
    const y = startY + dy;
    if (y >= 111) break;
    try {
      const blk = dim.getBlock({ x: bx, y, z: bz });
      if (
        blk &&
        !blk.isAir &&
        !blk.isLiquid &&
        blk.typeId !== skipCanopy &&
        blk.typeId !== skipVeil
      ) {
        return { x: bx + 0.5, y: y, z: bz + 0.5, clearDist: dy };
      }
    } catch {
      break;
    }
  }
  return null;
}

function findGrabCandidatePlayer(gnarl) {
  const G = DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN;
  const mouth = getMouthPos(gnarl);
  let players = [];
  try {
    players = gnarl.dimension.getPlayers({
      location: gnarl.location,
      maxDistance: G.GRAB_RANGE
    });
  } catch {
    return null;
  }

  let best = null;
  let bestDist = Infinity;
  for (const p of players) {
    if (!isSurvivalTargetPlayer(p)) continue;
    if (isInsideDeathRoom(p.dimension, p.location.x, p.location.y, p.location.z, 1)) continue;
    const pCenter = { x: p.location.x, y: p.location.y + 1.0, z: p.location.z };
    const dist = Math.hypot(pCenter.x - mouth.x, pCenter.y - mouth.y, pCenter.z - mouth.z);
    if (dist <= G.GRAB_RANGE && dist < bestDist && hasClearLineOfSight(gnarl.dimension, mouth, pCenter)) {
      bestDist = dist;
      best = p;
    }
  }
  return best;
}

function releaseGnarlfinTongue(gnarl, st, withCooldown = true, playSnapSfx = false) {
  const now = system.currentTick;
  removeTongueProxy(st, gnarl?.dimension);

  if (st.mode === "hanging" && isValidEntity(gnarl)) {
    try {
      gnarl.triggerEvent("doom:stop_hang");
    } catch {
      // Ignore
    }
  }

  st.mode = "idle";
  st.hangAnchor = null;
  st.hangLength = 0;
  st.targetPlayerId = null;
  st.tongueTipPos = null;
  if (withCooldown) {
    st.cooldownUntil = now + DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN.SNAP_COOLDOWN_TICKS;
  }

  if (isValidEntity(gnarl)) {
    setDoomProp(gnarl, "doom:state", "idle");
    setDoomProp(gnarl, "doom:tongue_len", 0.0);
    setDoomProp(gnarl, "doom:tongue_pitch", 0.0);
    if (playSnapSfx) {
      playArenaSound(gnarl.dimension, gnarl.location, "mob.slime.big", { volume: 0.9, pitch: 1.55 }, 28);
      playArenaSound(gnarl.dimension, gnarl.location, "random.bow", { volume: 0.7, pitch: 1.7 }, 28);
    }
  }
}

/**
 * Mixed eerie wet aquatic-eel soundscape for Gnarlfin!
 */
function playGnarlfinAmbientSound(gnarl) {
  const dim = gnarl.dimension;
  const loc = gnarl.location;
  const roll = Math.random();
  if (roll < 0.45) {
    playArenaSound(dim, loc, "mob.slime.small", { volume: 0.45, pitch: 0.65 + Math.random() * 0.25 }, 22);
    playArenaSound(dim, loc, "mob.frog.ambient", { volume: 0.35, pitch: 0.55 + Math.random() * 0.2 }, 22);
  } else {
    playArenaSound(dim, loc, "mob.guardian.flop", { volume: 0.38, pitch: 0.7 + Math.random() * 0.2 }, 22);
  }
}

/**
 * 1-Hit Tongue Snap Hook! Fires when EITHER a Gnarlfin OR its tongue tip proxy is struck by a player.
 */
export function handleGnarlfinOrTongueHit(targetEntity, attackerEntity) {
  if (!isValidEntity(targetEntity)) return false;
  const M = DOOM_CONFIG.LAMPADIA.MOBS;

  // Case 1: Player hit the moving/latched tongue proxy entity!
  if (targetEntity.typeId === M.GNARLFIN_TONGUE_ID) {
    const ownerId = tongueProxyToOwner.get(targetEntity.id);
    if (ownerId) {
      const st = gnarlStates.get(ownerId);
      let owner = null;
      try { owner = world.getEntity(ownerId); } catch { owner = null; }
      if (st) {
        releaseGnarlfinTongue(owner, st, true, true);
      }
    }
    try { targetEntity.remove(); } catch { /* ignore */ }
    return true;
  }

  // Case 2: Player hit the Gnarlfin itself while its tongue is out or latched!
  if (targetEntity.typeId === M.GNARLFIN_ID) {
    const st = gnarlStates.get(targetEntity.id);
    if (st && (st.mode === "grabbing" || st.mode === "reeling" || st.mode === "hanging")) {
      const wasPlayerGrab = st.mode === "grabbing" || st.mode === "reeling";
      releaseGnarlfinTongue(targetEntity, st, true, true);
      return true;
    }
  }

  return false;
}

/**
 * Drops 1x doom:pik on Gnarlfin death + cleans up its tongue proxy & state.
 */
export function handleGnarlfinDie(deadEntity) {
  if (!isValidEntity(deadEntity)) return false;
  const M = DOOM_CONFIG.LAMPADIA.MOBS;

  if (deadEntity.typeId === M.GNARLFIN_TONGUE_ID) {
    handleGnarlfinOrTongueHit(deadEntity, null);
    return true;
  }

  if (deadEntity.typeId !== M.GNARLFIN_ID) return false;

  const st = gnarlStates.get(deadEntity.id);
  if (st) {
    removeTongueProxy(st, deadEntity.dimension);
    gnarlStates.delete(deadEntity.id);
  }

  try {
    const dropPos = {
      x: deadEntity.location.x,
      y: deadEntity.location.y + 0.5,
      z: deadEntity.location.z
    };
    deadEntity.dimension.spawnItem(new ItemStack(DOOM_CONFIG.LAMPADIA.ITEMS.PIK, 1), dropPos);
    playArenaSound(deadEntity.dimension, dropPos, "mob.slime.big", { volume: 0.7, pitch: 0.65 }, 24);
    playArenaSound(deadEntity.dimension, dropPos, "random.orb", { volume: 0.55, pitch: 1.45 }, 24);
  } catch {
    // Ignore
  }
  return true;
}

function updateSingleGnarlfin(gnarl, now) {
  const G = DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN;
  const st = getOrCreateState(gnarl.id);
  const dim = gnarl.dimension;
  const mouth = getMouthPos(gnarl);

  // Ambient eerie wet sounds
  if (now >= st.nextSoundTick) {
    st.nextSoundTick = now + 90 + Math.floor(Math.random() * 110);
    playGnarlfinAmbientSound(gnarl);
  }

  // --- PRIORITY 1: PLAYER GRAB / REELING (Highest priority within 15 blocks!) ---
  if (st.mode === "grabbing" || st.mode === "reeling") {
    let target = null;
    if (st.targetPlayerId) {
      try { target = world.getEntity(st.targetPlayerId); } catch { target = null; }
    }

    if (
      !isValidEntity(target) ||
      target.dimension.id !== dim.id ||
      !isSurvivalTargetPlayer(target) ||
      isInsideDeathRoom(dim, target.location.x, target.location.y, target.location.z, 1)
    ) {
      releaseGnarlfinTongue(gnarl, st, false, false);
      return;
    }

    const pCenter = { x: target.location.x, y: target.location.y + 1.0, z: target.location.z };
    const totalDist = Math.hypot(pCenter.x - mouth.x, pCenter.y - mouth.y, pCenter.z - mouth.z);

    // If player somehow warped or ran far beyond 22 blocks, snap cleanly
    if (totalDist > 22.0) {
      releaseGnarlfinTongue(gnarl, st, true, true);
      return;
    }

    // Face the player cleanly
    try {
      gnarl.teleport(gnarl.location, { facingLocation: pCenter });
    } catch {
      // Ignore
    }

    if (st.mode === "grabbing") {
      // Slow, menacing 2 blocks/second tongue travel (0.10 blocks per 1 tick!)
      if (!st.tongueTipPos) st.tongueTipPos = { ...mouth };
      const dx = pCenter.x - st.tongueTipPos.x;
      const dy = pCenter.y - st.tongueTipPos.y;
      const dz = pCenter.z - st.tongueTipPos.z;
      const remDist = Math.hypot(dx, dy, dz);

      if (remDist <= 0.85) {
        // LATCHED ONTO PLAYER!
        st.mode = "reeling";
        st.tongueTipPos = { ...pCenter };
        setDoomProp(gnarl, "doom:state", "reeling");
        playArenaSound(dim, pCenter, "mob.slime.big", { volume: 0.9, pitch: 1.1 }, 28);
        playArenaSound(dim, pCenter, "mob.frog.tongue", { volume: 1.0, pitch: 0.75 }, 28);
      } else {
        const step = Math.min(remDist, G.TONGUE_SPEED_PER_TICK); // 0.10 blk/tick = exact 2.0 blk/sec!
        st.tongueTipPos = {
          x: st.tongueTipPos.x + (dx / remDist) * step,
          y: st.tongueTipPos.y + (dy / remDist) * step,
          z: st.tongueTipPos.z + (dz / remDist) * step
        };
      }
    } else {
      // REELING: tongue stays stuck to player & steadily pulls them toward Gnarlfin (harmless, 0 damage!)
      st.tongueTipPos = { ...pCenter };
      if (now % 2 === 0 && totalDist > 1.85) {
        const pullX = mouth.x - pCenter.x;
        const pullY = mouth.y - pCenter.y;
        const pullZ = mouth.z - pCenter.z;
        const pLen = Math.hypot(pullX, pullZ) || 1;
        const hStrength = Math.min(0.24, 0.14 + totalDist * 0.008);
        const vStrength = pullY > 0.6 ? Math.min(0.18, pullY * 0.04) : 0.03;
        try {
          target.applyKnockback({ x: (pullX / pLen) * hStrength, z: (pullZ / pLen) * hStrength }, vStrength);
        } catch {
          // Ignore
        }
      }
      if (now % 24 === 0) {
        playArenaSound(dim, mouth, "mob.slime.small", { volume: 0.55, pitch: 0.8 }, 24);
      }
    }

    // Update 3D tongue bone length + pitch, move hit-proxy entity, and draw continuous tongue tether!
    const tx = st.tongueTipPos.x - mouth.x;
    const ty = st.tongueTipPos.y - mouth.y;
    const tz = st.tongueTipPos.z - mouth.z;
    const curLen = Math.min(16.0, Math.hypot(tx, ty, tz));
    const hDist = Math.hypot(tx, tz) || 0.001;
    const pitchDeg = Math.max(-85, Math.min(85, (-Math.atan2(ty, hDist) * 180) / Math.PI));

    setDoomProp(gnarl, "doom:tongue_len", curLen);
    setDoomProp(gnarl, "doom:tongue_pitch", pitchDeg);
    ensureTongueProxy(gnarl, st, st.tongueTipPos);
    return;
  }

  // Check if a player entered 15-block range (higher priority than ceiling hang or hopping!)
  if (now >= st.cooldownUntil && now % 4 === 0) {
    const candidate = findGrabCandidatePlayer(gnarl);
    if (candidate) {
      if (st.mode === "hanging") {
        // Detach from ceiling cleanly to grab the player!
        try { gnarl.triggerEvent("doom:stop_hang"); } catch { /* ignore */ }
      }
      st.mode = "grabbing";
      st.hangAnchor = null;
      st.targetPlayerId = candidate.id;
      st.tongueTipPos = { ...mouth };
      setDoomProp(gnarl, "doom:state", "grabbing");
      playArenaSound(dim, mouth, "mob.frog.tongue", { volume: 0.9, pitch: 0.68 }, 28);
      playArenaSound(dim, mouth, "mob.slime.small", { volume: 0.65, pitch: 1.35 }, 28);
      return;
    }
  }

  // --- PRIORITY 2: CEILING / BRANCH HANG (2..15 blocks above!) ---
  if (st.mode === "hanging") {
    const anchor = st.hangAnchor;
    if (!anchor) {
      releaseGnarlfinTongue(gnarl, st, false, false);
      return;
    }

    // Verify ceiling block still exists every 10 ticks
    if (now % 10 === 0) {
      try {
        const blk = dim.getBlock({ x: Math.floor(anchor.x), y: Math.floor(anchor.y), z: Math.floor(anchor.z) });
        if (!blk || blk.isAir || blk.isLiquid) {
          releaseGnarlfinTongue(gnarl, st, false, true);
          return;
        }
      } catch {
        releaseGnarlfinTongue(gnarl, st, false, false);
        return;
      }
    }

    // Keep dangling smoothly beneath the branch with gentle pendulum bob!
    const bob = Math.sin(now * 0.08) * 0.14;
    const targetY = anchor.y - st.hangLength + bob;
    try {
      gnarl.teleport({ x: anchor.x, y: targetY, z: anchor.z });
    } catch {
      // Ignore
    }

    const curMouth = getMouthPos(gnarl);
    const tLen = Math.min(16.0, Math.max(0.5, anchor.y - curMouth.y));
    setDoomProp(gnarl, "doom:tongue_len", tLen);
    return;
  }

  // Attempt to latch onto an overhead Urba branch / ceiling (2..15 blocks above)
  if (now >= st.cooldownUntil && now % 15 === 0) {
    const ceiling = findOverheadHangBlock(gnarl);
    if (ceiling) {
      st.mode = "hanging";
      st.hangAnchor = ceiling;
      // Hang comfortably 2.2..5.5 blocks below the branch (never clipped into floor)
      const maxDrop = Math.max(2.0, Math.min(5.5, ceiling.clearDist - 0.5));
      st.hangLength = 2.0 + Math.random() * Math.max(0.4, maxDrop - 2.0);
      try {
        gnarl.triggerEvent("doom:start_hang");
        gnarl.teleport({ x: ceiling.x, y: ceiling.y - st.hangLength, z: ceiling.z });
      } catch {
        // Ignore
      }
      setDoomProp(gnarl, "doom:state", "hanging");
      playArenaSound(dim, mouth, "mob.frog.tongue", { volume: 0.7, pitch: 0.9 }, 22);
      return;
    }
  }

  // --- PRIORITY 3: ONE-LEGGED BUOYANT HOPPING WANDER ---
  if (st.mode === "hopping" && now >= st.hopEndTick) {
    st.mode = "idle";
    setDoomProp(gnarl, "doom:state", "idle");
  }

  if (now >= st.nextHopTick && gnarl.isOnGround) {
    st.nextHopTick = now + 26 + Math.floor(Math.random() * 26);
    st.mode = "hopping";
    st.hopEndTick = now + 14;
    setDoomProp(gnarl, "doom:state", "hopping");

    const ang = Math.random() * Math.PI * 2;
    const fx = Math.cos(ang);
    const fz = Math.sin(ang);
    const hopH = 0.28 + Math.random() * 0.14;
    const hopV = isLampadiaDimension(dim) ? 0.34 : 0.44;

    try {
      gnarl.teleport(gnarl.location, {
        facingLocation: { x: gnarl.location.x + fx * 4, y: gnarl.location.y + 0.8, z: gnarl.location.z + fz * 4 }
      });
      gnarl.applyImpulse({ x: fx * hopH, y: hopV, z: fz * hopH });
    } catch {
      // Ignore
    }
    playArenaSound(dim, gnarl.location, "mob.slime.small", { volume: 0.4, pitch: 1.15 }, 18);
  }
}

/**
 * 1-tick realtime update loop for all active Gnarlfins (needed for smooth 2 blk/sec tongue motion!).
 */
export function tickAllGnarlfins() {
  const now = system.currentTick;
  const gId = DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN_ID;
  const aliveIds = new Set();

  for (const dimId of DOOM_CONFIG.DIMENSIONS) {
    let dim;
    try { dim = world.getDimension(dimId); } catch { continue; }
    let list = [];
    try { list = dim.getEntities({ type: gId }); } catch { continue; }

    for (const gnarl of list) {
      if (!isValidEntity(gnarl)) continue;
      aliveIds.add(gnarl.id);
      updateSingleGnarlfin(gnarl, now);
    }
  }

  // Clean up states & stray tongue proxies for any despawned Gnarlfins
  if (now % 40 === 0) {
    for (const [id, st] of gnarlStates) {
      if (!aliveIds.has(id)) {
        removeTongueProxy(st, getLampadiaDimension());
        gnarlStates.delete(id);
      }
    }
  }
}
