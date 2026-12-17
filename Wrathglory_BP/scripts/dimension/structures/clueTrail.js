// Dynamic Seed-Aware Clue Signs & Continuous Pale Waystone Trail (Milestone 5 Phase 2.5 — v0.6.1)
// Makes navigating pitch-black Lampadia intuitive & eerie:
//  - Clue #1 strictly inside the 3x3 area around Spawn (0, 0)
//  - Glowing Pale Waystone Posts every 18 blocks along Spawn -> Village -> Tower Entrance
//    (always visible ahead inside the 44-block fog, with ground pointer slabs facing the next post!)
//  - Sparse sunken Ocularite stepping tiles between posts so walking illuminates the path naturally

import { getStructurePalette } from "./structureUtils.js";
import { chunkIntersectsBounds, getSignFacingRotation } from "../lampadiaLayout.js";

function stampCairnWithSign(batch, clue, faceX, faceZ, includePillar, P) {
  const { x, y, z, text } = clue;
  const baseY = y - 1;

  if (includePillar) {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (Math.abs(dx) === 1 && Math.abs(dz) === 1) continue;
        batch.set(
          x + dx,
          baseY,
          z + dz,
          dx === 0 && dz === 0 ? "watchstone" : "ocularite",
          dx === 0 && dz === 0 ? P.watchstone : P.ocularite
        );
      }
    }
    const bx = x + (faceX < x ? 1 : -1);
    batch.set(bx, baseY + 1, z, "watchstone", P.watchstone);
    batch.set(bx, baseY + 2, z, "pellucidite", P.pellucidite);
  } else {
    batch.set(x, baseY, z, "watchstone", P.watchstone);
  }

  const rot = getSignFacingRotation(x, z, faceX, faceZ);
  batch.addStandingSign(x, y, z, rot, text);
  batch.set(x, y + 1, z, "light8", P.light8);
}

function stampWaystonePost(batch, post, P) {
  const { x, y, z, dirX, dirZ } = post;

  // Watchstone base flush with terrain + 2-block tall Watchstone/Pellucidite pale lantern post
  batch.set(x, y, z, "watchstone", P.watchstone);
  batch.set(x, y + 1, z, "watchstone", P.watchstone);
  batch.set(x, y + 2, z, "pellucidite", P.pellucidite);
  batch.set(x, y + 3, z, "light8", P.light8);

  // 2-block ground pointer nose pointing directly toward the NEXT waystone/landmark!
  for (let step = 1; step <= 2; step++) {
    const px = Math.round(x + dirX * step);
    const pz = Math.round(z + dirZ * step);
    batch.set(px, y, pz, step === 1 ? "ocularite" : "pallidstone", step === 1 ? P.ocularite : P.pallidstone);
  }
}

export function stampCluesInChunk(cx, cz, layout, batch) {
  const P = getStructurePalette();
  const C = layout.clues;

  // 1. Stamp Waystone Posts & Sunken Stepping Stones in this chunk
  const bucket = layout.waystones.byChunk.get(`${cx},${cz}`);
  if (bucket) {
    for (const s of bucket.steps) {
      batch.set(s.x, s.y, s.z, "ocularite", P.ocularite);
    }
    for (const post of bucket.posts) {
      stampWaystonePost(batch, post, P);
    }
  }

  // 2. Stamp the 3 standalone Clue Signs (Spawn 3x3, Trail 1, Trail 2)
  if (chunkIntersectsBounds(cx, cz, C.spawn.bounds)) {
    stampCairnWithSign(batch, C.spawn, 0, 0, false, P);
  }

  if (chunkIntersectsBounds(cx, cz, C.trail1.bounds)) {
    stampCairnWithSign(batch, C.trail1, 0, 0, true, P);
  }

  if (chunkIntersectsBounds(cx, cz, C.trail2.bounds)) {
    stampCairnWithSign(batch, C.trail2, layout.village.x, layout.village.z, true, P);
  }
}
