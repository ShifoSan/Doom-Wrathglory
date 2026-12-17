// Unified Per-Chunk Structure Stamper & Persistent Stamp Registry (Milestone 5 Phase 2 — v0.6.0)
// Guarantees:
//  - Only chunks overlapping one of Lampadia's 3 structures or 3 trail clues do any structure work
//  - Persists stamped chunk keys (~35 total across the entire world!) so structures never re-stamp over player edits
//    AND legacy v0.5.x worlds automatically stamp structures cleanly on first visit!

import { world } from "@minecraft/server";
import { DOOM_CONFIG } from "../../config.js";
import { getLampadiaLayout, chunkIntersectsBounds } from "../lampadiaLayout.js";
import { ChunkBlockBatch } from "./structureUtils.js";
import { stampTowerInChunk } from "./tower.js";
import { stampVillageInChunk } from "./village.js";
import { stampCitadelInChunk } from "./citadel.js";
import { stampCluesInChunk } from "./clueTrail.js";

let stampedSet = null;

function chunkKey(cx, cz) {
  return `${cx},${cz}`;
}

function loadStampedSet() {
  if (stampedSet) return stampedSet;
  stampedSet = new Set();
  try {
    const raw = world.getDynamicProperty(DOOM_CONFIG.LAMPADIA.STAMPED_CHUNKS_WORLD_KEY);
    if (typeof raw === "string" && raw.length > 0) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        for (const k of arr) stampedSet.add(k);
      }
    }
  } catch {
    // Ignore
  }
  return stampedSet;
}

function saveStampedSet() {
  if (!stampedSet) return;
  try {
    world.setDynamicProperty(
      DOOM_CONFIG.LAMPADIA.STAMPED_CHUNKS_WORLD_KEY,
      JSON.stringify(Array.from(stampedSet))
    );
  } catch {
    // Ignore
  }
}

export function chunkHasAnyStructure(cx, cz, seed) {
  const layout = getLampadiaLayout(seed);
  if (layout.waystones.byChunk.has(`${cx},${cz}`)) return true;
  return (
    chunkIntersectsBounds(cx, cz, layout.tower.bounds) ||
    chunkIntersectsBounds(cx, cz, layout.village.bounds) ||
    chunkIntersectsBounds(cx, cz, layout.citadel.bounds) ||
    chunkIntersectsBounds(cx, cz, layout.clues.spawn.bounds) ||
    chunkIntersectsBounds(cx, cz, layout.clues.trail1.bounds) ||
    chunkIntersectsBounds(cx, cz, layout.clues.trail2.bounds)
  );
}

export function isStructureChunkStamped(cx, cz) {
  return loadStampedSet().has(chunkKey(cx, cz));
}

/**
 * Stamps any Phase 2 Lampadia structure slice falling inside chunk (cx, cz).
 * Safe to call repeatedly — already-stamped chunks short-circuit in O(1).
 */
export function stampStructuresForChunk(dim, cx, cz, seed) {
  if (!chunkHasAnyStructure(cx, cz, seed)) return false;

  const set = loadStampedSet();
  const key = chunkKey(cx, cz);
  if (set.has(key)) return false;

  const layout = getLampadiaLayout(seed);
  const batch = new ChunkBlockBatch(cx, cz);

  stampVillageInChunk(cx, cz, layout, batch);
  stampTowerInChunk(cx, cz, layout, batch);
  stampCitadelInChunk(cx, cz, layout, batch);
  stampCluesInChunk(cx, cz, layout, batch);

  const flushed = batch.flush(dim);
  set.add(key);
  saveStampedSet();
  return flushed;
}
