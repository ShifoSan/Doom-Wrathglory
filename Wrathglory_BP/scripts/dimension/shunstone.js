// Perfected 3D Shunstone Magnetic Repulsion & Connected-Surface Physics (Milestone 5 Phase 1 Final — v0.5.3)
// Architecture:
//  1. True 3D Entity-AABB to Block-AABB closest-point separation (zero torso-height upward bias!)
//  2. Seam-Fusion & Occlusion Clamping: internal faces between connected Shunstones (or buried solid blocks)
//     are cancelled so any two (or more) connected Shunstones push in one uniform direction with zero seam jitter.
//  3. 6-Channel Directional Max Envelope (+X/-X/+Y/-Y/+Z/-Z):
//     - Constant bounded strength whether facing 1 block or a 100-block wall (zero force stacking)
//     - Smooth natural cancellation to 0 in the center of narrow corridors (zero hallway pinball)
//     - Walls never outvote closer floors/ceilings just by having more blocks
//  4. Velocity-Regulated 1-Tick Player Controller:
//     - Preserves jump/fall vertical arcs alongside walls (passes 0 vertical force on horizontal pushes)
//     - Regulates upward speed separately for Slow Falling (Lampadia 1/3 gravity) vs normal gravity
//     - Skips redundant downward push when already standing on ground beneath a ceiling
//  5. Zero-allocation Int8Array block cache + full dimension.heightRange support (works at Y=-64..319!)

import { world, system, GameMode } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity } from "../utils/entityUtils.js";
import { getLampadiaDimension, isLampadiaDimension } from "./worldGen.js";

const NON_PUSHABLE_TYPES = new Set([
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
  "minecraft:thrown_trident",
  "minecraft:snowball",
  "minecraft:egg",
  "minecraft:ender_pearl",
  "minecraft:falling_block",
  "minecraft:lightning_bolt",
  "minecraft:area_effect_cloud",
  "minecraft:painting",
  "minecraft:armor_stand",
  DOOM_CONFIG.ARCANE_BOLT_ID,
  DOOM_CONFIG.SIGIL_PROJECTILE_ID,
  DOOM_CONFIG.AUTHRIFT_PROJECTILE_ID,
  DOOM_CONFIG.ORB_ENTITY_ID,
  DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN_TONGUE_ID,
  DOOM_CONFIG.LAMPADIA.TETHER.HOOK_ENTITY_ID
]);

// Non-occluding decorative/passable blocks that should NEVER mute an adjacent Shunstone face
const NON_OCCLUDING_TOKENS = [
  "button",
  "torch",
  "sign",
  "lever",
  "pressure_plate",
  "rail",
  "carpet",
  "banner",
  "vine",
  "flower",
  "grass",
  "fern",
  "bush",
  "sapling",
  "web",
  "ladder",
  "lantern",
  "chain",
  "door",
  "trapdoor",
  "fence",
  "gate",
  "bars",
  "pane",
  "snow_layer",
  "fire",
  "light_block",
  "redstone_wire",
  "repeater",
  "comparator",
  "string",
  "tripwire"
];

// Reusable flat typed cache for zero-GC per-entity neighborhood lookups
// Values: -1 = uncached, 0 = open/passable, 1 = solid occluder, 2 = shunstone
const CACHE_CAPACITY = 2048;
const blockClassCache = new Int8Array(CACHE_CAPACITY);

// Audio throttle per player so magnetic hum feels subtle and atmospheric
const lastHumTickByPlayer = new Map();

// Players currently near Shunstone (used to also push nearby mobs in non-Lampadia dimensions!)
const activeShunPlayerIds = new Set();

function isNonOccludingType(typeId) {
  for (let i = 0; i < NON_OCCLUDING_TOKENS.length; i++) {
    if (typeId.includes(NON_OCCLUDING_TOKENS[i])) return true;
  }
  return false;
}

function getDimensionYBounds(dim) {
  try {
    const hr = dim.heightRange;
    if (hr && typeof hr.min === "number" && typeof hr.max === "number") {
      return { minY: hr.min, maxY: hr.max };
    }
  } catch {
    // Fallback below
  }
  return isLampadiaDimension(dim) ? { minY: 0, maxY: 128 } : { minY: -64, maxY: 320 };
}

function getEntityBox(entity) {
  const loc = entity.location;
  if (entity.typeId === "minecraft:player") {
    let h = 1.8;
    try {
      if (entity.isSneaking) h = 1.5;
      else if (entity.isSwimming || entity.isGliding) h = 0.6;
    } catch {
      // Default 1.8
    }
    return {
      ex: loc.x,
      ey: loc.y,
      ez: loc.z,
      eMinX: loc.x - 0.3,
      eMaxX: loc.x + 0.3,
      eMinY: loc.y,
      eMaxY: loc.y + h,
      eMinZ: loc.z - 0.3,
      eMaxZ: loc.z + 0.3
    };
  }

  return {
    ex: loc.x,
    ey: loc.y,
    ez: loc.z,
    eMinX: loc.x - 0.35,
    eMaxX: loc.x + 0.35,
    eMinY: loc.y,
    eMaxY: loc.y + 1.5,
    eMinZ: loc.z - 0.35,
    eMaxZ: loc.z + 0.35
  };
}

/**
 * Checks whether an entity is immune to Shunstone repulsion.
 * Ready for Phase 4: add early-dimension counter item IDs to DOOM_CONFIG.LAMPADIA.SHUNSTONE.COUNTER_ITEM_IDS.
 */
export function isShunstoneImmune(entity) {
  if (!isValidEntity(entity)) return true;

  const S = DOOM_CONFIG.LAMPADIA.SHUNSTONE;

  try {
    if (entity.hasTag(S.IMMUNE_TAG)) return true;
  } catch {
    // Ignore
  }

  if (entity.typeId === "minecraft:player") {
    try {
      const gm = entity.getGameMode();
      if (gm === GameMode.Spectator) return true;
      // Creative players can fly freely without repulsion, while walking lets them test physics
      if (gm === GameMode.Creative && entity.isFlying) return true;
    } catch {
      // Ignore
    }

    if (S.COUNTER_ITEM_IDS.length > 0) {
      try {
        const eq = entity.getComponent("minecraft:equippable");
        if (eq) {
          for (const slot of ["Mainhand", "Offhand", "Head", "Chest", "Legs", "Feet"]) {
            const stack = eq.getEquipment(slot);
            if (stack && S.COUNTER_ITEM_IDS.includes(stack.typeId)) {
              return true;
            }
          }
        }
      } catch {
        // Ignore
      }
    }
  }

  return false;
}

/**
 * Computes the exact 3D Shunstone repulsion vector using AABB-to-AABB separation,
 * connected-surface seam clamping, and a 6-channel directional max envelope.
 *
 * Returns null if no exposed Shunstone is in range, otherwise:
 *   { fx, fy, fz, strength, nearestSurface: { x, y, z } }
 * where |F| === strength in (0, 1].
 */
function computeShunstoneRepelField(entity) {
  const S = DOOM_CONFIG.LAMPADIA.SHUNSTONE;
  const shunId = DOOM_CONFIG.LAMPADIA.BLOCKS.SHUNSTONE;
  const dim = entity.dimension;
  const maxRange = S.MAX_SURFACE_RANGE;
  const { minY: dimMinY, maxY: dimMaxY } = getDimensionYBounds(dim);

  const box = getEntityBox(entity);

  const minBx = Math.floor(box.eMinX - maxRange);
  const maxBx = Math.floor(box.eMaxX + maxRange);
  const minBy = Math.max(dimMinY, Math.floor(box.eMinY - maxRange));
  const maxBy = Math.min(dimMaxY - 1, Math.floor(box.eMaxY + maxRange));
  const minBz = Math.floor(box.eMinZ - maxRange);
  const maxBz = Math.floor(box.eMaxZ + maxRange);

  if (minBy > maxBy) return null;

  // +1 padding on every side for neighbor occlusion queries
  const padMinX = minBx - 1;
  const padMinY = minBy - 1;
  const padMinZ = minBz - 1;
  const sizeX = (maxBx - minBx + 1) + 2;
  const sizeY = (maxBy - minBy + 1) + 2;
  const sizeZ = (maxBz - minBz + 1) + 2;
  const totalCells = sizeX * sizeY * sizeZ;
  const useCache = totalCells <= CACHE_CAPACITY;
  if (useCache) {
    blockClassCache.fill(-1, 0, totalCells);
  }

  function classifyBlock(x, y, z) {
    if (y < dimMinY || y >= dimMaxY) return 0;

    let idx = -1;
    if (useCache) {
      const lx = x - padMinX;
      const ly = y - padMinY;
      const lz = z - padMinZ;
      if (lx >= 0 && lx < sizeX && ly >= 0 && ly < sizeY && lz >= 0 && lz < sizeZ) {
        idx = (lx * sizeY + ly) * sizeZ + lz;
        const cached = blockClassCache[idx];
        if (cached !== -1) return cached;
      }
    }

    let cls = 0;
    try {
      const blk = dim.getBlock({ x, y, z });
      if (blk) {
        const tid = blk.typeId;
        if (tid === shunId) {
          cls = 2;
        } else if (!blk.isAir && !blk.isLiquid && !isNonOccludingType(tid)) {
          cls = 1;
        }
      }
    } catch {
      cls = 0;
    }

    if (idx !== -1) {
      blockClassCache[idx] = cls;
    }
    return cls;
  }

  function isFaceOccluded(bx, by, bz, dx, dy, dz) {
    // Connected Shunstone (2) OR solid full block (1) seals this face
    return classifyBlock(bx + dx, by + dy, bz + dz) > 0;
  }

  let posX = 0;
  let negX = 0;
  let posY = 0;
  let negY = 0;
  let posZ = 0;
  let negZ = 0;
  let maxWeight = 0;
  let nearestDist = Infinity;
  let nearestSurfX = box.ex;
  let nearestSurfY = box.ey + 0.8;
  let nearestSurfZ = box.ez;
  let hits = 0;

  for (let bx = minBx; bx <= maxBx; bx++) {
    let gx = 0;
    if (box.eMinX > bx + 1.0) gx = box.eMinX - (bx + 1.0);
    else if (box.eMaxX < bx) gx = box.eMaxX - bx;

    for (let by = minBy; by <= maxBy; by++) {
      let gy = 0;
      if (box.eMinY > by + 1.0) gy = box.eMinY - (by + 1.0);
      else if (box.eMaxY < by) gy = box.eMaxY - by;

      for (let bz = minBz; bz <= maxBz; bz++) {
        let gz = 0;
        if (box.eMinZ > bz + 1.0) gz = box.eMinZ - (bz + 1.0);
        else if (box.eMaxZ < bz) gz = box.eMaxZ - bz;

        // Cheap distance reject BEFORE calling dim.getBlock()!
        const distSq = gx * gx + gy * gy + gz * gz;
        if (distSq > maxRange * maxRange) continue;

        if (classifyBlock(bx, by, bz) !== 2) continue;

        const dist = Math.sqrt(distSq);
        let ux = 0;
        let uy = 0;
        let uz = 0;

        if (dist < 0.0001) {
          // Exact contact or micro-overlap: choose shallowest exposed separating face
          const penPosX = (bx + 1.0) - box.eMinX;
          const penNegX = box.eMaxX - bx;
          const penPosY = (by + 1.0) - box.eMinY;
          const penNegY = box.eMaxY - by;
          const penPosZ = (bz + 1.0) - box.eMinZ;
          const penNegZ = box.eMaxZ - bz;

          let bestPen = Infinity;
          if (penPosX < bestPen && !isFaceOccluded(bx, by, bz, 1, 0, 0)) {
            bestPen = penPosX; ux = 1; uy = 0; uz = 0;
          }
          if (penNegX < bestPen && !isFaceOccluded(bx, by, bz, -1, 0, 0)) {
            bestPen = penNegX; ux = -1; uy = 0; uz = 0;
          }
          if (penPosY < bestPen && !isFaceOccluded(bx, by, bz, 0, 1, 0)) {
            bestPen = penPosY; ux = 0; uy = 1; uz = 0;
          }
          if (penNegY < bestPen && !isFaceOccluded(bx, by, bz, 0, -1, 0)) {
            bestPen = penNegY; ux = 0; uy = -1; uz = 0;
          }
          if (penPosZ < bestPen && !isFaceOccluded(bx, by, bz, 0, 0, 1)) {
            bestPen = penPosZ; ux = 0; uy = 0; uz = 1;
          }
          if (penNegZ < bestPen && !isFaceOccluded(bx, by, bz, 0, 0, -1)) {
            bestPen = penNegZ; ux = 0; uy = 0; uz = -1;
          }

          if (bestPen === Infinity) continue;
        } else {
          // Clamp any axis component pointing through an internal connected seam or solid occluder!
          const exGx =
            (gx > 0 && isFaceOccluded(bx, by, bz, 1, 0, 0)) ||
            (gx < 0 && isFaceOccluded(bx, by, bz, -1, 0, 0))
              ? 0
              : gx;
          const exGy =
            (gy > 0 && isFaceOccluded(bx, by, bz, 0, 1, 0)) ||
            (gy < 0 && isFaceOccluded(bx, by, bz, 0, -1, 0))
              ? 0
              : gy;
          const exGz =
            (gz > 0 && isFaceOccluded(bx, by, bz, 0, 0, 1)) ||
            (gz < 0 && isFaceOccluded(bx, by, bz, 0, 0, -1))
              ? 0
              : gz;

          const elen = Math.hypot(exGx, exGy, exGz);
          if (elen < 0.0001) continue; // Fully occluded behind connected Shunstone / solid block

          ux = exGx / elen;
          uy = exGy / elen;
          uz = exGz / elen;
        }

        const t = Math.max(0, Math.min(1, 1.0 - dist / maxRange));
        const w = Math.pow(t, S.FALLOFF_EXPONENT);

        if (ux > 0) {
          const c = ux * w;
          if (c > posX) posX = c;
        } else if (ux < 0) {
          const c = -ux * w;
          if (c > negX) negX = c;
        }

        if (uy > 0) {
          const c = uy * w;
          if (c > posY) posY = c;
        } else if (uy < 0) {
          const c = -uy * w;
          if (c > negY) negY = c;
        }

        if (uz > 0) {
          const c = uz * w;
          if (c > posZ) posZ = c;
        } else if (uz < 0) {
          const c = -uz * w;
          if (c > negZ) negZ = c;
        }

        if (w > maxWeight) maxWeight = w;
        if (dist < nearestDist) {
          nearestDist = dist;
          nearestSurfX = Math.max(bx, Math.min(bx + 1, box.ex));
          nearestSurfY = Math.max(by, Math.min(by + 1, box.ey + 0.9));
          nearestSurfZ = Math.max(bz, Math.min(bz + 1, box.ez));
        }
        hits++;
      }
    }
  }

  if (hits === 0) return null;

  let fx = posX - negX;
  let fy = posY - negY;
  let fz = posZ - negZ;
  let flen = Math.hypot(fx, fy, fz);
  if (flen < 0.0001) return null;

  // Bound total vector length to strongest single closest surface (no corner/multi-axis amplification)
  if (flen > maxWeight) {
    const scale = maxWeight / flen;
    fx *= scale;
    fy *= scale;
    fz *= scale;
    flen = maxWeight;
  }

  return {
    fx,
    fy,
    fz,
    strength: flen,
    nearestSurface: { x: nearestSurfX, y: nearestSurfY, z: nearestSurfZ }
  };
}

function applyShunstonePush(entity, field) {
  const S = DOOM_CONFIG.LAMPADIA.SHUNSTONE;
  const isPlayer = entity.typeId === "minecraft:player";

  let vel = { x: 0, y: 0, z: 0 };
  let onGround = false;
  let hasSlowFalling = false;
  try {
    vel = entity.getVelocity();
    onGround = Boolean(entity.isOnGround);
    hasSlowFalling = isLampadiaDimension(entity.dimension) || Boolean(entity.getEffect("slow_falling"));
  } catch {
    // Fallback defaults
  }

  const hMag = Math.hypot(field.fx, field.fz);
  let kx = 0;
  let kz = 0;

  if (hMag > 0.01) {
    const hx = field.fx / hMag;
    const hz = field.fz / hMag;
    const speedAlongRepel = vel.x * hx + vel.z * hz;
    const targetH = S.MAX_HORIZONTAL_SPEED * hMag;
    const headroom = Math.max(0, 1.0 - Math.max(0, speedAlongRepel) / Math.max(0.05, targetH));
    const hForce = S.HORIZONTAL_STRENGTH * hMag * headroom;
    kx = hx * hForce;
    kz = hz * hForce;
  }

  let ky = 0;
  if (field.fy > 0.05) {
    const maxUp = (hasSlowFalling ? S.LOW_GRAV_MAX_UP_SPEED : S.NORMAL_MAX_UP_SPEED) * field.fy;
    if (vel.y < maxUp) {
      ky = Math.min(S.VERTICAL_UP_STRENGTH * field.fy, maxUp - Math.max(-0.15, vel.y) * 0.5);
      if (ky < 0) ky = 0;
    }
  } else if (field.fy < -0.05) {
    // Skip spamming downward force if entity is already planted on ground beneath a low ceiling
    if (!onGround || vel.y > 0.02) {
      const downMag = -field.fy;
      const maxDown = S.MAX_DOWN_SPEED * downMag;
      if (vel.y > -maxDown) {
        ky = -Math.min(S.VERTICAL_DOWN_STRENGTH * downMag, maxDown + Math.max(0, vel.y) * 0.5);
        if (ky > 0) ky = 0;
      }
    }
  }

  // Deadzone skip: avoid sending pointless micro-knockback packets that interfere with smooth walking
  if (Math.hypot(kx, kz) < S.MIN_APPLY_FORCE && Math.abs(ky) < S.MIN_APPLY_FORCE) {
    return;
  }

  if (isPlayer) {
    try {
      entity.applyKnockback({ x: kx, z: kz }, ky);
    } catch {
      // Ignore
    }

    // Subtle tactile audio hum only when pressing close to Shunstone
    const now = system.currentTick;
    if (field.strength > 0.55) {
      const prevHum = lastHumTickByPlayer.get(entity.id) ?? -999;
      if (now - prevHum >= 18) {
        lastHumTickByPlayer.set(entity.id, now);
        try {
          entity.playSound("block.amethyst_block.chime", { volume: 0.14, pitch: 1.85 });
        } catch {
          // Ignore
        }
      }
    }
  } else {
    const mobScale = 0.62;
    try {
      entity.applyImpulse({
        x: kx * mobScale,
        y: ky * mobScale,
        z: kz * mobScale
      });
    } catch {
      try {
        entity.applyKnockback({ x: kx * 0.8, z: kz * 0.8 }, ky * 0.8);
      } catch {
        // Ignore
      }
    }
  }

  // Pale magnetic spark right on the nearest Shunstone surface pushing the entity
  if (isPlayer && field.strength > 0.22 && system.currentTick % 6 === 0) {
    try {
      const ns = field.nearestSurface;
      const invLen = 1.0 / Math.max(0.01, field.strength);
      entity.dimension.spawnParticle("minecraft:endrod", {
        x: ns.x + field.fx * invLen * 0.18,
        y: ns.y + field.fy * invLen * 0.18,
        z: ns.z + field.fz * invLen * 0.18
      });
    } catch {
      // Ignore
    }
  }
}

/**
 * 1-tick smooth Shunstone repulsion loop for all players across all dimensions.
 */
export function tickShunstonePlayers() {
  activeShunPlayerIds.clear();

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    if (isShunstoneImmune(player)) continue;

    const field = computeShunstoneRepelField(player);
    if (field) {
      activeShunPlayerIds.add(player.id);
      applyShunstonePush(player, field);
    }
  }
}

/**
 * 2-tick Shunstone repulsion loop for non-player living entities:
 *  - All living mobs inside Lampadia
 *  - Nearby mobs (within 10 blocks) around any player actively near Shunstone in other dimensions
 */
export function tickShunstoneMobs() {
  const processedIds = new Set();

  // 1. Mobs inside Lampadia
  const lampadia = getLampadiaDimension();
  if (lampadia) {
    let mobs = [];
    try {
      mobs = lampadia.getEntities();
    } catch {
      mobs = [];
    }

    for (const entity of mobs) {
      if (!isValidEntity(entity)) continue;
      if (entity.typeId === "minecraft:player") continue;
      if (NON_PUSHABLE_TYPES.has(entity.typeId)) continue;
      if (processedIds.has(entity.id)) continue;
      processedIds.add(entity.id);
      if (isShunstoneImmune(entity)) continue;

      const field = computeShunstoneRepelField(entity);
      if (field) applyShunstonePush(entity, field);
    }
  }

  // 2. Nearby mobs in Overworld / Nether / End when a player is around placed Shunstone
  if (activeShunPlayerIds.size === 0) return;

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player) || !activeShunPlayerIds.has(player.id)) continue;
    if (isLampadiaDimension(player.dimension)) continue;

    let nearby = [];
    try {
      nearby = player.dimension.getEntities({
        location: player.location,
        maxDistance: 10
      });
    } catch {
      continue;
    }

    for (const entity of nearby) {
      if (!isValidEntity(entity)) continue;
      if (entity.typeId === "minecraft:player") continue;
      if (NON_PUSHABLE_TYPES.has(entity.typeId)) continue;
      if (processedIds.has(entity.id)) continue;
      processedIds.add(entity.id);
      if (isShunstoneImmune(entity)) continue;

      const field = computeShunstoneRepelField(entity);
      if (field) applyShunstonePush(entity, field);
    }
  }
}

export function handleShunstonePlayerLeave(playerId) {
  lastHumTickByPlayer.delete(playerId);
  activeShunPlayerIds.delete(playerId);
}
