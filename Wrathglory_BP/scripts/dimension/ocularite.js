// Instant 5x6 Surface-Matched Ocularite Lighting Engine (Milestone 5 Phase 1.5 — v0.5.2)
// Spec:
//  - Instantly snaps Ocularite from light level 0 (off) to light level 7 (on) inside the 5x6 front area
//  - Keeps exact 5-wide (-2..+2) x 6-deep (-0.5..+4.5) surface-matched forward footprint
//  - Instantly resets to 0 once behind the player + outer-rim sweep for any stale lit blocks

import { world, system, BlockPermutation } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity } from "../utils/entityUtils.js";
import { isLampadiaDimension } from "./worldGen.js";

let cachedOffPerm = null;
let cachedOnPerm = null;

// Map<key, { dimId, x, y, z, lastSeenTick }>
const activeBlocks = new Map();
let ocStep = 0;

function getPermutations() {
  if (!cachedOffPerm || !cachedOnPerm) {
    const id = DOOM_CONFIG.LAMPADIA.BLOCKS.OCULARITE;
    const O = DOOM_CONFIG.LAMPADIA.OCULARITE;
    cachedOffPerm = BlockPermutation.resolve(id, { [O.STATE_KEY]: O.OFF_LEVEL });
    cachedOnPerm = BlockPermutation.resolve(id, { [O.STATE_KEY]: O.ON_LEVEL });
  }
  return { offPerm: cachedOffPerm, onPerm: cachedOnPerm };
}

function posKey(dimId, x, y, z) {
  return `${dimId}|${x},${y},${z}`;
}

function getHorizontalForward(player) {
  try {
    const view = player.getViewDirection();
    const len = Math.hypot(view.x, view.z);
    if (len > 0.05) {
      return { fx: view.x / len, fz: view.z / len };
    }
    const rot = player.getRotation();
    const yawRad = (rot.y * Math.PI) / 180;
    return { fx: -Math.sin(yawRad), fz: Math.cos(yawRad) };
  } catch {
    return { fx: 0, fz: 1 };
  }
}

function findSurfaceOcularite(dim, bx, baseY, bz) {
  const ocId = DOOM_CONFIG.LAMPADIA.BLOCKS.OCULARITE;
  const scanUp = DOOM_CONFIG.LAMPADIA.OCULARITE.SURFACE_SCAN_UP;
  const scanDown = DOOM_CONFIG.LAMPADIA.OCULARITE.SURFACE_SCAN_DOWN;

  for (let y = baseY + scanUp; y >= baseY - scanDown; y--) {
    if (y < 1 || y >= 111) continue;
    try {
      const blk = dim.getBlock({ x: bx, y, z: bz });
      if (blk && blk.typeId === ocId) {
        return { y, blk };
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Immediately switches off any lit Ocularite near a departing player back to level 0.
 */
export function dimOculariteNearPlayer(player) {
  if (!isValidEntity(player)) return;
  const dim = player.dimension;
  const px = player.location.x;
  const pz = player.location.z;
  const { offPerm } = getPermutations();

  for (const [key, entry] of activeBlocks) {
    if (entry.dimId !== dim.id) continue;
    if (Math.hypot(entry.x - px, entry.z - pz) <= 9.0) {
      try {
        dim.getBlock({ x: entry.x, y: entry.y, z: entry.z })?.setPermutation(offPerm);
      } catch {
        // Ignore
      }
      activeBlocks.delete(key);
    }
  }
}

/**
 * Runs every 2 ticks: instantly lights Ocularite to level 7 inside each player's 5x6 front cone
 * and instantly resets blocks leaving the cone back to level 0.
 */
export function tickOculariteLighting() {
  const now = system.currentTick;
  const O = DOOM_CONFIG.LAMPADIA.OCULARITE;
  const ocId = DOOM_CONFIG.LAMPADIA.BLOCKS.OCULARITE;
  const stateKey = O.STATE_KEY;
  const { offPerm, onPerm } = getPermutations();
  ocStep++;
  const doRimSweep = ocStep % 10 === 0;

  const players = world.getAllPlayers();
  for (const player of players) {
    if (!isValidEntity(player)) continue;
    if (!isLampadiaDimension(player.dimension)) continue;

    const dim = player.dimension;
    const px = player.location.x;
    const py = Math.floor(player.location.y);
    const pz = player.location.z;

    const { fx, fz } = getHorizontalForward(player);
    const rx = -fz;
    const rz = fx;

    const visitedCols = new Set();

    // Exact 5-wide (-2..+2) x 6-deep (-0.5..+4.5) footprint ahead of player (keeps heels lit)
    for (let fwd = -0.5; fwd <= 4.55; fwd += 0.75) {
      for (let lat = -2.0; lat <= 2.05; lat += 0.75) {
        const bx = Math.floor(px + fx * fwd + rx * lat);
        const bz = Math.floor(pz + fz * fwd + rz * lat);
        const colKey = `${bx},${bz}`;
        if (visitedCols.has(colKey)) continue;
        visitedCols.add(colKey);

        const found = findSurfaceOcularite(dim, bx, py, bz);
        if (!found) continue;

        const key = posKey(dim.id, bx, found.y, bz);
        const entry = activeBlocks.get(key);
        if (!entry) {
          try {
            const curState = found.blk.permutation.getState(stateKey);
            if (curState !== O.ON_LEVEL) {
              found.blk.setPermutation(onPerm);
            }
            activeBlocks.set(key, {
              dimId: dim.id,
              x: bx,
              y: found.y,
              z: bz,
              lastSeenTick: now
            });
          } catch {
            // Ignore unloaded edge
          }
        } else {
          entry.lastSeenTick = now;
        }
      }
    }

    // Periodic lightweight outer-rim sweep (once/sec) to clean any orphaned lit Ocularite from reloads
    if (doRimSweep) {
      for (let fwd = -2.0; fwd <= 6.0; fwd += 1.0) {
        for (let lat = -3.0; lat <= 3.0; lat += 1.0) {
          if (fwd >= -0.5 && fwd <= 4.5 && lat >= -2.0 && lat <= 2.0) continue;
          const bx = Math.floor(px + fx * fwd + rx * lat);
          const bz = Math.floor(pz + fz * fwd + rz * lat);
          const colKey = `${bx},${bz}`;
          if (visitedCols.has(colKey)) continue;
          visitedCols.add(colKey);

          const found = findSurfaceOcularite(dim, bx, py, bz);
          if (!found) continue;

          const key = posKey(dim.id, bx, found.y, bz);
          if (activeBlocks.has(key)) continue;

          try {
            const curState = found.blk.permutation.getState(stateKey);
            if (curState !== O.OFF_LEVEL) {
              found.blk.setPermutation(offPerm);
            }
          } catch {
            // Ignore
          }
        }
      }
    }
  }

  // Instantly turn off any tracked Ocularite that is no longer inside any player's 5x6 front area
  for (const [key, entry] of activeBlocks) {
    if (entry.lastSeenTick === now) continue;

    try {
      const dim = world.getDimension(entry.dimId);
      const blk = dim.getBlock({ x: entry.x, y: entry.y, z: entry.z });
      if (blk && blk.typeId === ocId) {
        blk.setPermutation(offPerm);
      }
    } catch {
      // Chunk unloaded or dimension invalid
    }
    activeBlocks.delete(key);
  }
}

export function getActiveOculariteCount() {
  return activeBlocks.size;
}
