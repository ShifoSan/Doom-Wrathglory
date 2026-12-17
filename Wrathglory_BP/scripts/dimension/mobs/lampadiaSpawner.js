// Lampadia Custom Mob Spawner (Milestone 5 Phase 3 — v0.7.0)
// Exact Specs:
//  1. Yelplure:
//     - Spawns FAR from players at the outer edges of generated chunks (30..46 blocks away)
//     - 25% spawn chance (within 20-30% uncommon range), strictly capped at MAX 2 Yelplures per chunk!
//     - Never spawns right on top of Spawn (0,0) or inside the Badrock Death Room
//  2. Gnarlfin:
//     - Spawns naturally near Urba Trees right beneath their many branches (hanging ready!)
//     - Occasionally spawns near Village / Church / Watchtower / Tower structures when player is nearby
//       and there is a solid ceiling/overhang 2-15 blocks above to hang onto!

import { system } from "@minecraft/server";
import { DOOM_CONFIG } from "../../config.js";
import { isValidEntity, debugLog } from "../../utils/entityUtils.js";
import {
  getLampadiaDimension,
  getLampadiaSeed,
  getLampadiaSurfaceY,
  isChunkGenerated
} from "../worldGen.js";
import { getLampadiaLayout, isInsideDeathRoom } from "../lampadiaLayout.js";
import { findNearbyUrbaTrees } from "../structures/urbaTree.js";

// Session per-chunk Yelplure roll registry so chunks never spam spawns: Map<"cx,cz", spawnedCount>
const yelplureChunkSpawned = new Map();
// Session per-Urba-tree Gnarlfin roll registry: Map<"tx,tz", lastSpawnTick>
const gnarlTreeCooldown = new Map();
// Session structure Gnarlfin cooldown: Map<playerId, nextTick>
const gnarlStructCooldown = new Map();

function countNearbyMob(dim, typeId, origin, radius) {
  try {
    return dim.getEntities({ type: typeId, location: origin, maxDistance: radius }).length;
  } catch {
    return 0;
  }
}

function hasOverheadCeiling(dim, x, y, z) {
  const skipCanopy = DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_CANOPY;
  const skipVeil = DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL;
  for (let dy = 3; dy <= 15; dy++) {
    const cy = y + dy;
    if (cy >= 110) break;
    try {
      const blk = dim.getBlock({ x, y: cy, z });
      if (blk && !blk.isAir && !blk.isLiquid && blk.typeId !== skipCanopy && blk.typeId !== skipVeil) {
        return cy;
      }
    } catch {
      break;
    }
  }
  return null;
}

function isAirSpotClear(dim, x, y, z) {
  try {
    const b0 = dim.getBlock({ x, y, z });
    const b1 = dim.getBlock({ x, y: y + 1, z });
    return Boolean(b0 && b0.isAir && b1 && b1.isAir);
  } catch {
    return false;
  }
}

/**
 * Attempts uncommon Yelplure spawns near the outer edges of generated chunks (25% chance, max 2/chunk).
 */
function trySpawnChunkEdgeYelplures(dim, player, seed, layout) {
  const M = DOOM_CONFIG.LAMPADIA.MOBS;
  const Y = M.YELPLURE;
  const pLoc = player.location;

  if (countNearbyMob(dim, M.YELPLURE_ID, pLoc, 64) >= Y.MAX_NEARBY_PLAYER) {
    return;
  }

  const pcx = Math.floor(pLoc.x / 16);
  const pcz = Math.floor(pLoc.z / 16);
  const edgeR = DOOM_CONFIG.LAMPADIA.GEN.CHUNK_RADIUS; // Outer edge ring = radius 2..3 (30..46 blocks away!)

  // Pick a random chunk on the outer perimeter ring
  const ringCoords = [];
  for (let dx = -edgeR; dx <= edgeR; dx++) {
    for (let dz = -edgeR; dz <= edgeR; dz++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dz));
      if (ring >= 2 && ring <= edgeR) {
        ringCoords.push({ cx: pcx + dx, cz: pcz + dz });
      }
    }
  }
  if (ringCoords.length === 0) return;

  const picked = ringCoords[Math.floor(Math.random() * ringCoords.length)];
  const key = `${picked.cx},${picked.cz}`;

  // Already rolled this chunk (either 0, 1, or 2 spawned) -> respect per-chunk cap & rarity!
  if (yelplureChunkSpawned.has(key)) return;
  if (!isChunkGenerated(dim, picked.cx, picked.cz)) return;

  // 25% uncommon spawn chance (strictly inside 20-30% spec!)
  if (Math.random() >= Y.CHUNK_SPAWN_CHANCE) {
    yelplureChunkSpawned.set(key, 0);
    return;
  }

  // Decide 1 or 2 Yelplures (strictly capped at 2 per chunk!)
  const desiredCount = Math.random() < 0.35 ? 2 : 1;
  let spawned = 0;

  for (let attempt = 0; attempt < desiredCount * 3 && spawned < desiredCount; attempt++) {
    const wx = picked.cx * 16 + 2 + Math.floor(Math.random() * 12);
    const wz = picked.cz * 16 + 2 + Math.floor(Math.random() * 12);

    // Stay far from Spawn clearing, player, and Death Room
    if (Math.hypot(wx, wz) < 26) continue;
    const distToPlayer = Math.hypot(wx - pLoc.x, wz - pLoc.z);
    if (distToPlayer < 26 || distToPlayer > 52) continue;

    const sy = getLampadiaSurfaceY(wx, wz, seed);
    const spawnY = sy + 2;
    if (isInsideDeathRoom(dim, wx, spawnY, wz, 4)) continue;
    if (!isAirSpotClear(dim, wx, spawnY, wz)) continue;

    try {
      dim.spawnEntity(M.YELPLURE_ID, { x: wx + 0.5, y: spawnY + 0.2, z: wz + 0.5 });
      spawned++;
    } catch {
      // Ignore
    }
  }

  yelplureChunkSpawned.set(key, spawned);
  if (spawned > 0) {
    debugLog(`Spawned §e${spawned} Yelplure(s)§r at outer edge chunk (${picked.cx}, ${picked.cz}).`);
  }
}

/**
 * Spawns Gnarlfins under nearby Urba Tree branches & occasionally under structure overhangs.
 */
function trySpawnGnarlfins(dim, player, seed, layout, now) {
  const M = DOOM_CONFIG.LAMPADIA.MOBS;
  const G = M.GNARLFIN;
  const pLoc = player.location;

  if (countNearbyMob(dim, M.GNARLFIN_ID, pLoc, 48) >= G.MAX_NEARBY_PLAYER) {
    return;
  }

  // 1. Primary habitat: Urba Tree branches (within 40 blocks of player)
  const trees = findNearbyUrbaTrees(pLoc.x, pLoc.z, 40, seed);
  for (const tree of trees) {
    const tKey = `${tree.tx},${tree.tz}`;
    const nextAllowed = gnarlTreeCooldown.get(tKey) ?? 0;
    if (now < nextAllowed) continue;

    const dist = Math.hypot(tree.tx - pLoc.x, tree.tz - pLoc.z);
    if (dist < 10 || dist > 40) continue;

    gnarlTreeCooldown.set(tKey, now + 2400); // 2-minute cooldown per tree

    if (Math.random() > 0.72) continue; // ~72% of Urba trees host 1-2 Gnarlfins!
    const count = Math.random() < 0.4 ? 2 : 1;

    for (let i = 0; i < count; i++) {
      // Pick a branch offset inside the 11x11 canopy around trunk
      const ang = Math.random() * Math.PI * 2;
      const rad = 2.0 + Math.random() * 2.6;
      const sx = Math.round(tree.tx + Math.cos(ang) * rad);
      const sz = Math.round(tree.tz + Math.sin(ang) * rad);
      const sy = getLampadiaSurfaceY(sx, sz, seed) + 1;

      const ceilY = hasOverheadCeiling(dim, sx, sy, sz);
      if (!ceilY || !isAirSpotClear(dim, sx, sy, sz)) continue;

      try {
        dim.spawnEntity(M.GNARLFIN_ID, { x: sx + 0.5, y: sy + 0.1, z: sz + 0.5 });
        debugLog(`Spawned §bGnarlfin§r under Urba tree branches at (${sx}, ${sy}, ${sz}).`);
      } catch {
        // Ignore
      }
    }
    return;
  }

  // 2. Occasional structure overhang spawn when player is near Village / Tower / Citadel
  const nextStructTick = gnarlStructCooldown.get(player.id) ?? 0;
  if (now < nextStructTick) return;
  gnarlStructCooldown.set(player.id, now + 500); // Check every 25s

  const nearVillage = Math.hypot(pLoc.x - layout.village.x, pLoc.z - layout.village.z) <= 45;
  const nearTower = Math.hypot(pLoc.x - layout.tower.x, pLoc.z - layout.tower.z) <= 34;
  if (!nearVillage && !nearTower) return;
  if (Math.random() > 0.35) return;

  for (let tries = 0; tries < 6; tries++) {
    const ang = Math.random() * Math.PI * 2;
    const rad = 10 + Math.random() * 14;
    const sx = Math.floor(pLoc.x + Math.cos(ang) * rad);
    const sz = Math.floor(pLoc.z + Math.sin(ang) * rad);
    const sy = Math.floor(pLoc.y);

    if (isInsideDeathRoom(dim, sx, sy, sz, 3)) continue;
    if (!isAirSpotClear(dim, sx, sy, sz)) continue;
    const ceilY = hasOverheadCeiling(dim, sx, sy, sz);
    if (!ceilY) continue;

    try {
      dim.spawnEntity(M.GNARLFIN_ID, { x: sx + 0.5, y: sy + 0.1, z: sz + 0.5 });
      debugLog(`Spawned §bGnarlfin§r under structure overhang at (${sx}, ${sy}, ${sz}).`);
      return;
    } catch {
      // Ignore
    }
  }
}

/**
 * Periodic Lampadia mob spawner (called every 40 ticks = 2.0s).
 */
export function tickLampadiaSpawner() {
  const dim = getLampadiaDimension();
  if (!dim) return;

  let players = [];
  try { players = dim.getPlayers(); } catch { return; }
  if (players.length === 0) return;

  const seed = getLampadiaSeed();
  const layout = getLampadiaLayout(seed);
  const now = system.currentTick;

  for (const player of players) {
    if (!isValidEntity(player)) continue;
    if (isInsideDeathRoom(dim, player.location.x, player.location.y, player.location.z, 2)) continue;

    trySpawnChunkEdgeYelplures(dim, player, seed, layout);
    trySpawnGnarlfins(dim, player, seed, layout, now);
  }
}
