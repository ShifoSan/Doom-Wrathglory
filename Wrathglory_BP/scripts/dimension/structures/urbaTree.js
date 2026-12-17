// Giant Multi-Branched Urba Trees for Lampadia (Milestone 5 Phase 3.1 — v0.7.1)
// Specs:
//  - Pre-generated upon entering Lampadia & across infinite terrain, strictly growing ON Ocularite blocks
//  - Strict exclusive 11x11 horizontal cell grid (NO other Urba tree can ever share an 11x11 area!)
//  - Uncommon density (~3.6% of 11x11 cells -> ~58 blocks average spacing)
//  - Strict structure exclusion (never spawns near Spawn, Village, Tower, Citadel, Waystones, or Clue Signs)
//  - Massive 17-21 block tall twisting pale Urba trunk with 24-28 gnarled branches across 4 tiers
//  - Urba Saplings only plant & grow via Bone Meal on top of doom:ocularite

import { ItemStack, GameMode } from "@minecraft/server";
import { DOOM_CONFIG } from "../../config.js";
import { isValidEntity } from "../../utils/entityUtils.js";
import { getLampadiaSeed, getLampadiaSurfaceY } from "../worldGen.js";
import { getLampadiaLayout } from "../lampadiaLayout.js";
import { ChunkBlockBatch, getStructurePalette } from "./structureUtils.js";

const CELL_SIZE = 11;
const upgradedTreeChunks = new Set();

function hash2D(ix, iz, seed) {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

function insidePaddedBounds(x, z, b, pad) {
  return x >= b.minX - pad && x <= b.maxX + pad && z >= b.minZ - pad && z <= b.maxZ + pad;
}

function isClearOfAllStructures(tx, tz, layout) {
  if (Math.hypot(tx, tz) < 22) return false;
  if (insidePaddedBounds(tx, tz, layout.village.bounds, 22)) return false;
  if (insidePaddedBounds(tx, tz, layout.tower.structureBounds, 24)) return false;
  if (insidePaddedBounds(tx, tz, layout.citadel.structureBounds, 22)) return false;

  const clues = [layout.clues.spawn, layout.clues.trail1, layout.clues.trail2];
  for (let i = 0; i < clues.length; i++) {
    if (Math.hypot(tx - clues[i].x, tz - clues[i].z) < 12) return false;
  }

  const posts = layout.waystones.posts;
  for (let i = 0; i < posts.length; i++) {
    if (Math.hypot(tx - posts[i].x, tz - posts[i].z) < 10) return false;
  }

  return true;
}

export function getUrbaTreeInCell(cellX, cellZ, seed = getLampadiaSeed(), layout = getLampadiaLayout(seed)) {
  const tx = cellX * CELL_SIZE + 5;
  const tz = cellZ * CELL_SIZE + 5;

  if (!isClearOfAllStructures(tx, tz, layout)) return null;

  const prob = DOOM_CONFIG.LAMPADIA.URBA.CELL_SPAWN_CHANCE;
  const roll = hash2D(cellX, cellZ, seed + 7771);
  if (roll >= prob) return null;

  const baseY = getLampadiaSurfaceY(tx, tz, seed);
  return { tx, tz, baseY, cellX, cellZ };
}

export function getUrbaTreesIntersectingChunk(cx, cz, seed = getLampadiaSeed(), layout = getLampadiaLayout(seed)) {
  const x0 = cx * 16;
  const x1 = x0 + 15;
  const z0 = cz * 16;
  const z1 = z0 + 15;

  const minCellX = Math.floor(x0 / CELL_SIZE);
  const maxCellX = Math.floor(x1 / CELL_SIZE);
  const minCellZ = Math.floor(z0 / CELL_SIZE);
  const maxCellZ = Math.floor(z1 / CELL_SIZE);

  const out = [];
  for (let gx = minCellX; gx <= maxCellX; gx++) {
    for (let gz = minCellZ; gz <= maxCellZ; gz++) {
      const tree = getUrbaTreeInCell(gx, gz, seed, layout);
      if (tree) out.push(tree);
    }
  }
  return out;
}

export function findNearbyUrbaTrees(wx, wz, radius = 40, seed = getLampadiaSeed()) {
  const layout = getLampadiaLayout(seed);
  const minCellX = Math.floor((wx - radius) / CELL_SIZE);
  const maxCellX = Math.floor((wx + radius) / CELL_SIZE);
  const minCellZ = Math.floor((wz - radius) / CELL_SIZE);
  const maxCellZ = Math.floor((wz + radius) / CELL_SIZE);

  const out = [];
  for (let gx = minCellX; gx <= maxCellX; gx++) {
    for (let gz = minCellZ; gz <= maxCellZ; gz++) {
      const tree = getUrbaTreeInCell(gx, gz, seed, layout);
      if (tree && Math.hypot(tree.tx - wx, tree.tz - wz) <= radius) {
        out.push(tree);
      }
    }
  }
  return out;
}

/**
 * Builds one massive, gnarled, multi-branched Urba Tree strictly inside [tx-5..tx+5, tz-5..tz+5],
 * rooted cleanly ON TOP OF the Ocularite surface at `surfaceY` (trunk starts at `surfaceY + 1`,
 * keeping the Ocularite floor intact underneath!).
 */
export function stampSingleUrbaTree(batch, tx, surfaceY, tz, seed, P) {
  const trunkStartY = surfaceY + 1;
  const height = 17 + Math.floor(hash2D(tx, tz, seed + 11) * 5); // 17..21 blocks tall!
  const logKeys = new Set();
  const minX = tx - 5;
  const maxX = tx + 5;
  const minZ = tz - 5;
  const maxZ = tz + 5;

  const setLog = (x, y, z) => {
    const cx = Math.max(minX, Math.min(maxX, x));
    const cz = Math.max(minZ, Math.min(maxZ, z));
    if (y < 1 || y >= 110) return;
    logKeys.add(`${cx},${y},${cz}`);
    batch.set(cx, y, cz, "urbaLog", P.urbaLog);
  };

  const setLeaf = (x, y, z) => {
    const cx = Math.max(minX, Math.min(maxX, x));
    const cz = Math.max(minZ, Math.min(maxZ, z));
    if (y < 2 || y >= 110) return;
    if (logKeys.has(`${cx},${y},${cz}`)) return;
    batch.set(cx, y, cz, "urbaLeaves", P.urbaLeaves);
  };

  // 1. Sturdy 2x2 pale Urba lower trunk resting ON Ocularite (dy = 0..6 above surfaceY)
  for (let dy = 0; dy <= 6; dy++) {
    setLog(tx, trunkStartY + dy, tz);
    setLog(tx + 1, trunkStartY + dy, tz);
    setLog(tx, trunkStartY + dy, tz + 1);
    setLog(tx + 1, trunkStartY + dy, tz + 1);
  }

  // Flared roots gripping the Ocularite surface without floating on gentle hills
  const rootOffsets = [
    [-1, 0], [-1, 1], [2, 0], [2, 1],
    [0, -1], [1, -1], [0, 2], [1, 2]
  ];
  for (const [rx, rz] of rootOffsets) {
    if (hash2D(tx + rx, tz + rz, seed + 23) < 0.68) {
      setLog(tx + rx, trunkStartY, tz + rz);
      if (hash2D(tx + rx, tz + rz, seed + 29) < 0.48) {
        setLog(tx + rx, trunkStartY + 1, tz + rz);
      }
    }
  }

  // 2. Upper twisting core trunk (dy = 7..height)
  for (let dy = 7; dy <= height; dy++) {
    setLog(tx, trunkStartY + dy, tz);
    if (dy < 12) {
      setLog(tx + 1, trunkStartY + dy, tz);
    }
  }

  // 3. 16 Sweeping Primary Branches + 12 Forked Sub-Branches across 4 Vertical Tiers!
  const tiers = [
    { startDy: 7, count: 4, maxLen: 4.5 },
    { startDy: 10, count: 4, maxLen: 4.9 },
    { startDy: 13, count: 4, maxLen: 4.6 },
    { startDy: 16, count: 4, maxLen: 3.9 }
  ];

  const leafSpots = [];

  for (let ti = 0; ti < tiers.length; ti++) {
    const tier = tiers[ti];
    if (tier.startDy > height - 2) continue;

    const baseAng = hash2D(tx + ti * 17, tz - ti * 13, seed + 41) * Math.PI * 2;
    for (let b = 0; b < tier.count; b++) {
      const ang =
        baseAng +
        (b / tier.count) * Math.PI * 2 +
        (hash2D(tx + b, tz + ti, seed + 53) - 0.5) * 0.42;
      const ux = Math.cos(ang);
      const uz = Math.sin(ang);
      const blen = tier.maxLen * (0.78 + hash2D(tx + b * 7, tz + ti * 11, seed + 61) * 0.28);
      const rise = 1.4 + hash2D(tx + b * 3, tz + ti * 19, seed + 71) * 2.2;

      let endX = tx;
      let endY = trunkStartY + tier.startDy;
      let endZ = tz;

      for (let s = 1; s <= 6; s++) {
        const t = s / 6.0;
        const bx = Math.max(minX, Math.min(maxX, tx + Math.round(ux * blen * t)));
        const bz = Math.max(minZ, Math.min(maxZ, tz + Math.round(uz * blen * t)));
        const by = trunkStartY + tier.startDy + Math.round(rise * Math.pow(t, 1.15));
        setLog(bx, by, bz);
        endX = bx;
        endY = by;
        endZ = bz;

        if (s === 3 && ti <= 2) {
          const side = (b + ti) % 2 === 0 ? 1.0 : -1.0;
          const fang = ang + side * 0.65;
          const fx = Math.cos(fang);
          const fz = Math.sin(fang);
          let fbx = bx;
          let fby = by;
          let fbz = bz;
          for (let fs = 1; fs <= 2; fs++) {
            fbx = Math.max(minX, Math.min(maxX, bx + Math.round(fx * fs * 1.15)));
            fbz = Math.max(minZ, Math.min(maxZ, bz + Math.round(fz * fs * 1.15)));
            fby = by + (fs === 2 ? 1 : 0);
            setLog(fbx, fby, fbz);
          }
          leafSpots.push({ x: fbx, y: fby, z: fbz, r: 1 });
        }
      }

      leafSpots.push({ x: endX, y: endY, z: endZ, r: 1 });
    }
  }

  // 4. Spiky golden Urba Leaves around every branch tip & upper crown
  for (const spot of leafSpots) {
    for (let lx = -spot.r; lx <= spot.r; lx++) {
      for (let lz = -spot.r; lz <= spot.r; lz++) {
        for (let ly = -1; ly <= 1; ly++) {
          if (Math.abs(lx) + Math.abs(lz) + Math.abs(ly) <= 2) {
            setLeaf(spot.x + lx, spot.y + ly, spot.z + lz);
          }
        }
      }
    }
  }

  for (let lx = -2; lx <= 2; lx++) {
    for (let lz = -2; lz <= 2; lz++) {
      for (let ly = 0; ly <= 2; ly++) {
        if (Math.abs(lx) + Math.abs(lz) + ly <= 3) {
          setLeaf(tx + lx, trunkStartY + height + ly, tz + lz);
        }
      }
    }
  }
}

/**
 * Stamps any Urba tree slices overlapping chunk (cx, cz), verifying Ocularite ground when trunk is in-chunk.
 */
export function stampUrbaTreesInChunk(dim, cx, cz, seed = getLampadiaSeed()) {
  const layout = getLampadiaLayout(seed);
  const trees = getUrbaTreesIntersectingChunk(cx, cz, seed, layout);
  const key = `${cx},${cz}`;
  upgradedTreeChunks.add(key);
  if (trees.length === 0) return false;

  const P = getStructurePalette();
  const batch = new ChunkBlockBatch(cx, cz);
  const ocId = DOOM_CONFIG.LAMPADIA.BLOCKS.OCULARITE;

  for (const t of trees) {
    // Confirm Ocularite substrate underneath trunk (always true on Lampadia terrain; protects player edits)
    let okSubstrate = true;
    try {
      const ground = dim.getBlock({ x: t.tx, y: t.baseY, z: t.tz });
      if (ground && ground.typeId !== ocId) {
        okSubstrate = false;
      }
    } catch {
      // Trunk is in adjacent chunk -> safe to stamp overhanging branch slice
      okSubstrate = true;
    }
    if (!okSubstrate) continue;

    stampSingleUrbaTree(batch, t.tx, t.baseY, t.tz, seed, P);
  }

  return batch.flush(dim);
}

/**
 * Checks whether an already-generated chunk (from an earlier world/version) still needs its Urba tree
 * or overhanging branch slices stamped!
 */
export function chunkNeedsUrbaTreeUpgrade(dim, cx, cz, seed = getLampadiaSeed()) {
  const key = `${cx},${cz}`;
  if (upgradedTreeChunks.has(key)) return false;

  const layout = getLampadiaLayout(seed);
  const trees = getUrbaTreesIntersectingChunk(cx, cz, seed, layout);
  if (trees.length === 0) {
    upgradedTreeChunks.add(key);
    return false;
  }

  const logId = DOOM_CONFIG.LAMPADIA.BLOCKS.URBA_LOG;
  for (const t of trees) {
    try {
      const blk = dim.getBlock({ x: t.tx, y: t.baseY + 2, z: t.tz });
      if (blk && blk.typeId !== logId) return true;
    } catch {
      // Neighbor chunk trunk not loaded yet -> stamp branch slice once
      return true;
    }
  }

  upgradedTreeChunks.add(key);
  return false;
}

/**
 * Grows a full giant Urba Tree resting ON TOP OF Ocularite at (wx, surfaceY, wz).
 */
export function growUrbaTreeAt(dim, wx, surfaceY, wz, seed = getLampadiaSeed()) {
  const P = getStructurePalette();
  const minCx = Math.floor((wx - 5) / 16);
  const maxCx = Math.floor((wx + 5) / 16);
  const minCz = Math.floor((wz - 5) / 16);
  const maxCz = Math.floor((wz + 5) / 16);

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const batch = new ChunkBlockBatch(cx, cz);
      stampSingleUrbaTree(batch, wx, surfaceY, wz, seed, P);
      batch.flush(dim);
    }
  }
}

export function handleUrbaLeafBreak(event) {
  const brokenId = event.brokenBlockPermutation?.type?.id;
  if (brokenId !== DOOM_CONFIG.LAMPADIA.BLOCKS.URBA_LEAVES) return;
  const player = event.player;
  try {
    if (isValidEntity(player) && player.getGameMode() === GameMode.Creative) return;
  } catch {
    // Ignore
  }

  if (Math.random() < 0.16) {
    const loc = event.block.location;
    try {
      event.dimension.spawnItem(
        new ItemStack(DOOM_CONFIG.LAMPADIA.BLOCKS.URBA_SAPLING, 1),
        { x: loc.x + 0.5, y: loc.y + 0.5, z: loc.z + 0.5 }
      );
    } catch {
      // Ignore
    }
  }
}

/**
 * Bone Meal grows an Urba Sapling into a giant multi-branched Urba Tree ONLY when planted on doom:ocularite!
 */
export function handleUrbaSaplingBoneMeal(event) {
  const { player, block, itemStack } = event;
  if (!isValidEntity(player) || !block || !itemStack) return;
  if (block.typeId !== DOOM_CONFIG.LAMPADIA.BLOCKS.URBA_SAPLING) return;
  if (itemStack.typeId !== "minecraft:bone_meal") return;

  const loc = block.location;
  const dim = player.dimension;

  // Enforce Ocularite substrate requirement
  try {
    const below = dim.getBlock({ x: loc.x, y: loc.y - 1, z: loc.z });
    if (!below || below.typeId !== DOOM_CONFIG.LAMPADIA.BLOCKS.OCULARITE) return;
  } catch {
    return;
  }

  try {
    if (player.getGameMode() !== GameMode.Creative) {
      const inv = player.getComponent("minecraft:inventory")?.container;
      const slot = player.selectedSlotIndex;
      const cur = inv?.getItem(slot);
      if (cur && cur.typeId === "minecraft:bone_meal") {
        if (cur.amount > 1) {
          cur.amount -= 1;
          inv.setItem(slot, cur);
        } else {
          inv.setItem(slot, undefined);
        }
      }
    }
  } catch {
    // Ignore
  }

  try {
    dim.spawnParticle("minecraft:crop_growth_emitter", {
      x: loc.x + 0.5,
      y: loc.y + 0.5,
      z: loc.z + 0.5
    });
    dim.playSound("item.bone_meal.use", loc, { volume: 0.9, pitch: 1.0 });
  } catch {
    // Ignore
  }

  if (Math.random() < 0.45) {
    growUrbaTreeAt(dim, loc.x, loc.y - 1, loc.z, getLampadiaSeed() + loc.x * 13 + loc.z * 7);
    try {
      dim.playSound("dig.wood", loc, { volume: 1.0, pitch: 0.72 });
    } catch {
      // Ignore
    }
  }
}
