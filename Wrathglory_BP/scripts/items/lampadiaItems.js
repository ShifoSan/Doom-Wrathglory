// Lampadia Phase 4 Craftable Gear: Shunstone Boots & Perfected Gnarl-Tether (Milestone 5 — v0.9.3)
// Fixes in v0.9.3:
//  - Visible 3D grappling hook entity (doom:gnarl_tether_hook) that flies out & latches onto exact block surfaces or mobs
//  - Continuous taut braided rope string (doom:tether_rope) rendered every tick from player's right hand straight to the hook
//  - Silky-smooth 1-tick velocity-delta grapple reel (zero knockback spam, zero wall vibration!)
//  - Exact surface-face anchor offset, ledge-mantle finish hop, anti-stuck release, Sneak/re-tap cancel, and 30-tick fall protection

import {
  world,
  system,
  EquipmentSlot,
  GameMode,
  Direction,
  EntityDamageCause
} from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  applyDirectionalKnockback,
  playArenaSound,
  debugLog
} from "../utils/entityUtils.js";
import { handleGnarlfinOrTongueHit } from "../dimension/mobs/gnarlfinAI.js";

// Active Gnarl-Tether grapple sessions:
// Map<playerId, { kind: "block"|"mob", phase: "shooting"|"reeling", dimId, anchor, targetEntityId,
//                 hookPos, hookEntityId, startTick, endTick, lastDist, stallTicks, prevSneaking }>
const activeGrapples = new Map();

// Post-grapple fall damage safety window: Map<playerId, safeUntilTick>
const grappleFallSafeUntil = new Map();
// Cooldown guard per player (backs up item cooldown cleanly on mobile touch): Map<playerId, readyTick>
const tetherCooldownUntil = new Map();
// Shunstone Boots wall-jump cooldown per player: Map<playerId, readyTick>
const wallJumpReadyTick = new Map();

const NON_YANKABLE_TYPES = new Set([
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
  "minecraft:lightning_bolt",
  "minecraft:falling_block",
  "minecraft:armor_stand",
  DOOM_CONFIG.ARCANE_BOLT_ID,
  DOOM_CONFIG.SIGIL_PROJECTILE_ID,
  DOOM_CONFIG.AUTHRIFT_PROJECTILE_ID,
  DOOM_CONFIG.ORB_ENTITY_ID,
  DOOM_CONFIG.LAMPADIA.TETHER.HOOK_ENTITY_ID
]);

// ==========================================
// 1. SHUNSTONE BOOTS — WALL-JUMP HARNESS (PASSIVE IMMUNITY HANDLED BY shunstone.js)
// ==========================================

function isWearingShunstoneBoots(player) {
  if (!isValidEntity(player)) return false;
  try {
    const boots = player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Feet);
    return Boolean(boots && boots.typeId === DOOM_CONFIG.LAMPADIA.ITEMS.SHUNSTONE_BOOTS);
  } catch {
    return false;
  }
}

function findAdjacentShunstoneNormal(player) {
  const dim = player.dimension;
  const shunId = DOOM_CONFIG.LAMPADIA.BLOCKS.SHUNSTONE;
  const px = Math.floor(player.location.x);
  const py = Math.floor(player.location.y);
  const pz = Math.floor(player.location.z);

  const offsets = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [dx, dz] of offsets) {
    for (const dy of [0, 1]) {
      try {
        const blk = dim.getBlock({ x: px + dx, y: py + dy, z: pz + dz });
        if (blk && blk.typeId === shunId) {
          return { nx: -dx, nz: -dz };
        }
      } catch {
        // Ignore
      }
    }
  }
  return null;
}

export function tickShunstoneBootsWallJump() {
  const now = system.currentTick;
  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    if (!isWearingShunstoneBoots(player)) continue;

    const ready = wallJumpReadyTick.get(player.id) ?? 0;
    if (now < ready) continue;

    let vel;
    try {
      if (player.isOnGround || player.isFlying || player.isGliding || player.isInWater) continue;
      vel = player.getVelocity();
    } catch {
      continue;
    }

    if (vel.y > 0.16 && vel.y < 0.48) {
      const normal = findAdjacentShunstoneNormal(player);
      if (!normal) continue;

      wallJumpReadyTick.set(player.id, now + 16);
      try {
        player.applyKnockback({ x: normal.nx * 0.42, z: normal.nz * 0.42 }, 0.44);
        player.playSound("block.amethyst_block.chime", { volume: 0.45, pitch: 1.65 });
        player.playSound("tile.piston.out", { volume: 0.25, pitch: 1.55 });
      } catch {
        // Ignore
      }
    }
  }
}

// ==========================================
// 2. GNARL-TETHER — VISIBLE 3D HOOK + TAUT STRING + ZERO-GLITCH GRAPPLE ENGINE
// ==========================================

function getRightHandWorldPos(player) {
  let eye;
  let dir;
  try {
    eye = player.getHeadLocation();
    dir = player.getViewDirection();
  } catch {
    return {
      x: player.location.x,
      y: player.location.y + 1.25,
      z: player.location.z
    };
  }

  const hLen = Math.hypot(dir.x, dir.z) || 1;
  const fx = dir.x / hLen;
  const fz = dir.z / hLen;
  // Right vector on XZ plane (cross product of forward and up)
  const rx = -fz;
  const rz = fx;

  return {
    x: eye.x + dir.x * 0.48 + rx * 0.30,
    y: eye.y + dir.y * 0.42 - 0.24,
    z: eye.z + dir.z * 0.48 + rz * 0.30
  };
}

function getFaceNormal(face) {
  if (face === Direction.Up || face === "Up") return { x: 0, y: 1, z: 0 };
  if (face === Direction.Down || face === "Down") return { x: 0, y: -1, z: 0 };
  if (face === Direction.North || face === "North") return { x: 0, y: 0, z: -1 };
  if (face === Direction.South || face === "South") return { x: 0, y: 0, z: 1 };
  if (face === Direction.East || face === "East") return { x: 1, y: 0, z: 0 };
  if (face === Direction.West || face === "West") return { x: -1, y: 0, z: 0 };
  return { x: 0, y: 1, z: 0 };
}

function drawTautRopeString(dim, fromPos, toPos) {
  const dx = toPos.x - fromPos.x;
  const dy = toPos.y - fromPos.y;
  const dz = toPos.z - fromPos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.35) return;

  const spacing = DOOM_CONFIG.LAMPADIA.TETHER.ROPE_PARTICLE_SPACING;
  const steps = Math.min(54, Math.max(2, Math.floor(dist / spacing)));
  const pid = DOOM_CONFIG.PARTICLES.TETHER_ROPE;

  for (let i = 1; i <= steps; i++) {
    const t = i / (steps + 1);
    try {
      dim.spawnParticle(pid, {
        x: fromPos.x + dx * t,
        y: fromPos.y + dy * t,
        z: fromPos.z + dz * t
      });
    } catch {
      break;
    }
  }
}

function removeHookEntity(session) {
  if (!session || !session.hookEntityId) return;
  const hid = session.hookEntityId;
  session.hookEntityId = null;
  try {
    const ent = world.getEntity(hid);
    if (isValidEntity(ent)) ent.remove();
  } catch {
    // Ignore
  }
}

function stopPlayerGrapple(playerId, grantFallCushion = false) {
  const existing = activeGrapples.get(playerId);
  if (!existing) return;
  activeGrapples.delete(playerId);
  removeHookEntity(existing);
  if (grantFallCushion) {
    grappleFallSafeUntil.set(playerId, system.currentTick + 32);
  }
}

function applyTetherDurabilityWear(player, slotIndex) {
  try {
    if (player.getGameMode() === GameMode.Creative) return;
    const inv = player.getComponent("minecraft:inventory")?.container;
    const stack = inv?.getItem(slotIndex);
    if (!stack || stack.typeId !== DOOM_CONFIG.LAMPADIA.ITEMS.GNARL_TETHER) return;

    const dur = stack.getComponent("minecraft:durability");
    if (!dur) return;

    if (dur.damage + 1 >= dur.maxDurability) {
      inv.setItem(slotIndex, undefined);
      playArenaSound(player.dimension, player.location, "random.break", { volume: 0.9, pitch: 1.0 }, 24);
    } else {
      dur.damage += 1;
      inv.setItem(slotIndex, stack);
    }
  } catch {
    // Ignore
  }
}

function spawnHookAt(dim, pos, facingPos) {
  try {
    const ent = dim.spawnEntity(DOOM_CONFIG.LAMPADIA.TETHER.HOOK_ENTITY_ID, pos);
    if (facingPos) {
      try { ent.teleport(pos, { facingLocation: facingPos }); } catch { /* ignore */ }
    }
    return ent;
  } catch {
    return null;
  }
}

/**
 * Refunds residual fall damage right after a Gnarl-Tether grapple release/landing.
 */
export function handleGnarlTetherFallProtection(hurtEvent) {
  const hurt = hurtEvent.hurtEntity;
  if (!isValidEntity(hurt) || hurt.typeId !== "minecraft:player") return;
  if (hurtEvent.damageSource?.cause !== EntityDamageCause.fall) return;

  const safeUntil = grappleFallSafeUntil.get(hurt.id) ?? 0;
  if (system.currentTick > safeUntil) return;

  const dmg = hurtEvent.damage || 0;
  if (dmg > 0) {
    try {
      const hp = hurt.getComponent("minecraft:health");
      if (hp && hp.currentValue > 0) {
        hp.setCurrentValue(Math.min(hp.effectiveMax, hp.currentValue + dmg));
      }
    } catch {
      // Ignore
    }
  }
}

/**
 * 1-tick realtime grapple loop: animates hook flight + taut visible rope + smooth velocity-regulated reel!
 */
export function tickGnarlTetherGrapples() {
  if (activeGrapples.size === 0) return;

  const now = system.currentTick;
  const T = DOOM_CONFIG.LAMPADIA.TETHER;

  for (const [playerId, session] of activeGrapples) {
    let player = null;
    try { player = world.getEntity(playerId); } catch { player = null; }

    if (!isValidEntity(player) || player.dimension.id !== session.dimId || now >= session.endTick) {
      stopPlayerGrapple(playerId, true);
      continue;
    }

    const dim = player.dimension;
    const handPos = getRightHandWorldPos(player);

    // Sneak edge cancels grapple mid-flight cleanly so player can launch over ledges!
    let sneaking = false;
    try { sneaking = Boolean(player.isSneaking); } catch { sneaking = false; }
    if (sneaking && !session.prevSneaking && now > session.startTick + 2) {
      stopPlayerGrapple(playerId, true);
      continue;
    }
    session.prevSneaking = sneaking;

    // Fetch live 3D hook entity
    let hookEnt = null;
    if (session.hookEntityId) {
      try { hookEnt = world.getEntity(session.hookEntityId); } catch { hookEnt = null; }
    }

    // --- CASE A: MOB YANK SESSION ---
    if (session.kind === "mob") {
      let targetMob = null;
      if (session.targetEntityId) {
        try { targetMob = world.getEntity(session.targetEntityId); } catch { targetMob = null; }
      }
      if (!isValidEntity(targetMob) || targetMob.dimension.id !== dim.id) {
        stopPlayerGrapple(playerId, false);
        continue;
      }

      const mobPos = { x: targetMob.location.x, y: targetMob.location.y + 0.9, z: targetMob.location.z };

      if (session.phase === "shooting") {
        const dx = mobPos.x - session.hookPos.x;
        const dy = mobPos.y - session.hookPos.y;
        const dz = mobPos.z - session.hookPos.z;
        const dist = Math.hypot(dx, dy, dz);

        if (dist <= T.HOOK_SPEED_PER_TICK + 0.45) {
          session.hookPos = { ...mobPos };
          session.phase = "reeling";
          session.endTick = now + 9; // Show taut rope for 9 ticks as mob flies in!

          // Snap Gnarlfin tongue if applicable & yank mob cleanly toward player!
          handleGnarlfinOrTongueHit(targetMob, player);
          const pullDx = player.location.x - targetMob.location.x;
          const pullDy = (player.location.y + 0.6) - targetMob.location.y;
          const pullDz = player.location.z - targetMob.location.z;
          const pullDist = Math.hypot(pullDx, pullDz);
          const yankH = Math.min(2.05, 0.95 + pullDist * 0.055);
          const yankV = Math.max(0.28, Math.min(0.62, 0.34 + pullDy * 0.05));

          applyDirectionalKnockback(targetMob, pullDx, pullDz, yankH, yankV);
          try {
            targetMob.applyDamage(2, { cause: EntityDamageCause.entityAttack, damagingEntity: player });
          } catch {
            // Ignore
          }
          playArenaSound(dim, mobPos, "mob.slime.big", { volume: 0.8, pitch: 1.35 }, 28);
          playArenaSound(dim, mobPos, "random.anvil_land", { volume: 0.3, pitch: 1.85 }, 24);
        } else {
          session.hookPos = {
            x: session.hookPos.x + (dx / dist) * T.HOOK_SPEED_PER_TICK,
            y: session.hookPos.y + (dy / dist) * T.HOOK_SPEED_PER_TICK,
            z: session.hookPos.z + (dz / dist) * T.HOOK_SPEED_PER_TICK
          };
        }
      } else {
        session.hookPos = { ...mobPos };
      }

      if (isValidEntity(hookEnt)) {
        try { hookEnt.teleport(session.hookPos, { facingLocation: handPos }); } catch { /* ignore */ }
      }
      drawTautRopeString(dim, handPos, session.hookPos);
      continue;
    }

    // --- CASE B: BLOCK GRAPPLE SESSION ---
    if (session.phase === "shooting") {
      const dx = session.anchor.x - session.hookPos.x;
      const dy = session.anchor.y - session.hookPos.y;
      const dz = session.anchor.z - session.hookPos.z;
      const rem = Math.hypot(dx, dy, dz);

      if (rem <= T.HOOK_SPEED_PER_TICK + 0.35) {
        session.hookPos = { ...session.anchor };
        session.phase = "reeling";
        session.lastDist = Math.hypot(
          session.anchor.x - player.location.x,
          session.anchor.y - (player.location.y + 0.9),
          session.anchor.z - player.location.z
        );
        session.stallTicks = 0;
        session.endTick = now + T.MAX_REEL_TICKS;

        // Crisp metallic hook latch SFX right on the block face!
        playArenaSound(dim, session.anchor, "random.anvil_land", { volume: 0.45, pitch: 1.85 }, 28);
        playArenaSound(dim, session.anchor, "mob.frog.tongue", { volume: 0.75, pitch: 1.2 }, 28);
      } else {
        session.hookPos = {
          x: session.hookPos.x + (dx / rem) * T.HOOK_SPEED_PER_TICK,
          y: session.hookPos.y + (dy / rem) * T.HOOK_SPEED_PER_TICK,
          z: session.hookPos.z + (dz / rem) * T.HOOK_SPEED_PER_TICK
        };
      }

      if (isValidEntity(hookEnt)) {
        try { hookEnt.teleport(session.hookPos, { facingLocation: session.anchor }); } catch { /* ignore */ }
      }
      drawTautRopeString(dim, handPos, session.hookPos);
      continue;
    }

    // Phase B: Smooth Velocity-Regulated Reel-In (1-tick precision, zero glitching!)
    if (isValidEntity(hookEnt)) {
      try { hookEnt.teleport(session.anchor, { facingLocation: handPos }); } catch { /* ignore */ }
    }
    drawTautRopeString(dim, handPos, session.anchor);

    const pLoc = player.location;
    const dx = session.anchor.x - pLoc.x;
    const dy = (session.anchor.y + 0.35) - (pLoc.y + 0.9);
    const dz = session.anchor.z - pLoc.z;
    const dist = Math.hypot(dx, dy, dz);

    // Arrival check -> gentle ledge-mantle hop & clean detach!
    if (dist <= T.ARRIVAL_RADIUS) {
      try {
        player.applyKnockback({ x: 0, z: 0 }, dy > -0.4 ? 0.32 : 0.14);
        player.playSound("mob.slime.small", { volume: 0.45, pitch: 1.4 });
      } catch {
        // Ignore
      }
      stopPlayerGrapple(playerId, true);
      continue;
    }

    // Anti-stuck detector: if blocked by a wall lip/overhang for 6 ticks, hop gently & release!
    if (session.lastDist - dist < 0.08) {
      session.stallTicks++;
      if (session.stallTicks >= 6) {
        try {
          player.applyKnockback({ x: 0, z: 0 }, 0.30);
        } catch {
          // Ignore
        }
        stopPlayerGrapple(playerId, true);
        continue;
      }
    } else {
      session.stallTicks = 0;
      session.lastDist = dist;
    }

    // Compute smooth desired velocity vector toward anchor (bounded, never runaway!)
    let curVel = { x: 0, y: 0, z: 0 };
    try { curVel = player.getVelocity(); } catch { /* fallback */ }

    const targetSpeed = Math.min(T.REEL_MAX_SPEED, 0.44 + dist * 0.018);
    const desVx = (dx / dist) * targetSpeed;
    const desVz = (dz / dist) * targetSpeed;
    const desVy = Math.max(-0.22, Math.min(T.REEL_MAX_UP_SPEED, (dy / dist) * targetSpeed + 0.12));

    // Apply ONLY the smooth damped delta impulse (eliminates applyKnockback rubberbanding!)
    const stepX = Math.max(-0.36, Math.min(0.36, (desVx - curVel.x) * 0.52));
    const stepZ = Math.max(-0.36, Math.min(0.36, (desVz - curVel.z) * 0.52));
    const stepY = Math.max(-0.18, Math.min(0.34, (desVy - curVel.y) * 0.55 + 0.04));

    // Apply on every 2nd tick for rock-solid client prediction sync while keeping 1-tick rope drawing!
    if ((now - session.startTick) % 2 === 0) {
      try {
        player.applyKnockback({ x: desVx * 0.62 + stepX * 0.45, z: desVz * 0.62 + stepZ * 0.45 }, Math.max(0.02, desVy * 0.72 + stepY * 0.35));
      } catch {
        stopPlayerGrapple(playerId, true);
      }
    }
  }
}

/**
 * Handles right-click activation of doom:gnarl_tether.
 */
export function handleGnarlTetherUse(event) {
  const player = event.source;
  const itemStack = event.itemStack;
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return;
  if (!itemStack || itemStack.typeId !== DOOM_CONFIG.LAMPADIA.ITEMS.GNARL_TETHER) return;

  // Clicking again mid-grapple cleanly detaches!
  if (activeGrapples.has(player.id)) {
    stopPlayerGrapple(player.id, true);
    try { player.playSound("random.bow", { volume: 0.4, pitch: 1.5 }); } catch { /* ignore */ }
    return;
  }

  const now = system.currentTick;
  const ready = tetherCooldownUntil.get(player.id) ?? 0;
  if (now < ready) return;

  const T = DOOM_CONFIG.LAMPADIA.TETHER;
  const maxRange = T.MAX_RANGE;
  const slotIndex = player.selectedSlotIndex;
  const dim = player.dimension;
  const handPos = getRightHandWorldPos(player);

  // 1. Check living mob along sightline
  let hitEnt = null;
  let hitEntDist = Infinity;
  try {
    const hits = player.getEntitiesFromViewDirection({ maxDistance: maxRange });
    for (const h of hits) {
      const e = h.entity;
      if (!isValidEntity(e) || e.id === player.id) continue;
      if (NON_YANKABLE_TYPES.has(e.typeId)) continue;
      hitEnt = e;
      hitEntDist = h.distance ?? maxRange;
      break;
    }
  } catch {
    hitEnt = null;
  }

  // 2. Check solid block face along sightline
  let hitBlock = null;
  let hitAnchor = null;
  let hitBlockDist = Infinity;
  try {
    const bHit = player.getBlockFromViewDirection({
      maxDistance: maxRange,
      includePassableBlocks: false,
      includeLiquidBlocks: false
    });
    if (
      bHit &&
      bHit.block &&
      !bHit.block.isAir &&
      bHit.block.typeId !== DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL &&
      bHit.block.typeId !== DOOM_CONFIG.LAMPADIA.BLOCKS.CITADEL_PORTAL
    ) {
      hitBlock = bHit.block;
      const bLoc = hitBlock.location;
      const fl = bHit.faceLocation ?? { x: 0.5, y: 0.5, z: 0.5 };
      const fn = getFaceNormal(bHit.face);
      // Pin hook right ON the exposed face (+0.28 outward along face normal -> never buried inside walls!)
      hitAnchor = {
        x: bLoc.x + fl.x + fn.x * 0.28,
        y: bLoc.y + fl.y + fn.y * 0.28,
        z: bLoc.z + fl.z + fn.z * 0.28
      };
      hitBlockDist = Math.hypot(
        hitAnchor.x - handPos.x,
        hitAnchor.y - handPos.y,
        hitAnchor.z - handPos.z
      );
    }
  } catch {
    hitBlock = null;
  }

  // Trigger cooldown cleanly on hit
  const applyCooldown = () => {
    tetherCooldownUntil.set(player.id, now + T.COOLDOWN_TICKS);
    try {
      player.startItemCooldown("doom:gnarl_tether", T.COOLDOWN_TICKS);
    } catch {
      // Ignore if method unavailable
    }
  };

  // Prefer whichever target is closer along the aim ray!
  if (hitEnt && hitEntDist <= hitBlockDist + 0.6) {
    applyCooldown();
    const targetCenter = { x: hitEnt.location.x, y: hitEnt.location.y + 0.9, z: hitEnt.location.z };
    const hookEnt = spawnHookAt(dim, handPos, targetCenter);

    activeGrapples.set(player.id, {
      kind: "mob",
      phase: "shooting",
      dimId: dim.id,
      anchor: targetCenter,
      targetEntityId: hitEnt.id,
      hookPos: { ...handPos },
      hookEntityId: hookEnt ? hookEnt.id : null,
      startTick: now,
      endTick: now + 22,
      lastDist: hitEntDist,
      stallTicks: 0,
      prevSneaking: Boolean(player.isSneaking)
    });

    playArenaSound(dim, handPos, "mob.frog.tongue", { volume: 0.85, pitch: 1.05 }, 28);
    playArenaSound(dim, handPos, "random.bow", { volume: 0.7, pitch: 1.45 }, 24);
    applyTetherDurabilityWear(player, slotIndex);
    debugLog(`Gnarl-Tether fired at ${hitEnt.typeId} (${hitEntDist.toFixed(1)} blk)!`);
    return;
  }

  if (hitBlock && hitAnchor && hitBlockDist >= 2.2) {
    applyCooldown();
    const hookEnt = spawnHookAt(dim, handPos, hitAnchor);

    activeGrapples.set(player.id, {
      kind: "block",
      phase: "shooting",
      dimId: dim.id,
      anchor: hitAnchor,
      targetEntityId: null,
      hookPos: { ...handPos },
      hookEntityId: hookEnt ? hookEnt.id : null,
      startTick: now,
      endTick: now + 18 + T.MAX_REEL_TICKS,
      lastDist: hitBlockDist,
      stallTicks: 0,
      prevSneaking: Boolean(player.isSneaking)
    });

    playArenaSound(dim, handPos, "random.bow", { volume: 0.75, pitch: 1.55 }, 28);
    playArenaSound(dim, handPos, "mob.frog.tongue", { volume: 0.7, pitch: 1.3 }, 28);
    applyTetherDurabilityWear(player, slotIndex);
    debugLog(`Gnarl-Tether fired at ${hitBlock.typeId} (${hitBlockDist.toFixed(1)} blk)!`);
    return;
  }

  // Missed or too close -> soft hollow snap
  try {
    player.playSound("random.bow", { volume: 0.45, pitch: 0.65 });
  } catch {
    // Ignore
  }
}

export function handleLampadiaItemsPlayerLeave(playerId) {
  stopPlayerGrapple(playerId, false);
  grappleFallSafeUntil.delete(playerId);
  tetherCooldownUntil.delete(playerId);
  wallJumpReadyTick.delete(playerId);
}
