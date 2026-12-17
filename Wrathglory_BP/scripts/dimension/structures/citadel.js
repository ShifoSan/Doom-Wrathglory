// Grand Floating Citadel — "The Grand Pale Astrolabe" (Milestone 5 Phase 2.5 — v0.6.1)
// Monumental ~44x44 floating monolith suspended 30 blocks above Lampadia's surface, 100-150 blocks from the Tower.
// Features:
//  - Deep 18-block stepped octagonal under-keel veined with glowing Pellucidite crystal ribs
//  - Southern Arrival Terrace (landing plaza from Tower's Hanging Portal) with twin carved entry obelisks
//  - Grand Octagonal Arena Deck (radius 21) with sunken central combat ring, concentric Watchstone astrolabe inlays,
//    Ocularite radial light spokes, 4 large Pellucidite floor grates, and 8 spaced Shunstone vertex obelisks
//  - Raised Northern Sanctuary Dais with dual curved Watchstone flanking wings (reserved for Phase 5 Mini-Boss & Return Portal)
//  - 4 Monumental Parabolic Cathedral Crown Arches + Double Suspended Astrolabe Halo Ring (30 blocks overhead)
//  - 4 Grand Detached Floating Shunstone Monoliths off diagonal corners
//  - Seamless pass-through optical Void Veil horizon curtain (r=44, Y=groundY+12..110) -> ZERO stars from any angle!

import { getStructurePalette } from "./structureUtils.js";
import { chunkIntersectsBounds } from "../lampadiaLayout.js";

function inOctagon(dx, dz, r) {
  const ax = Math.abs(dx);
  const az = Math.abs(dz);
  return ax <= r && az <= r && ax + az <= r * 1.42;
}

export function stampCitadelInChunk(cx, cz, layout, batch) {
  const C = layout.citadel;
  if (!chunkIntersectsBounds(cx, cz, C.bounds)) return;

  const P = getStructurePalette();
  const ox = C.x;
  const oz = C.z;
  const deckY = C.deckY; // Exact groundY + 30!

  // 0. Pass-Through Optical Void Veil Cylindrical Horizon Curtain (r = 43.0..44.6, Y = groundY+12..110)
  //    Pure #000000 unshaded, collision-free veil dissolves seamlessly into black fog -> ZERO stars, ZERO moon, ZERO sun!
  const vMinX = Math.max(batch.x0, C.bounds.minX);
  const vMaxX = Math.min(batch.x1, C.bounds.maxX);
  const vMinZ = Math.max(batch.z0, C.bounds.minZ);
  const vMaxZ = Math.min(batch.z1, C.bounds.maxZ);
  const veilStartY = Math.max(C.groundY + 12, 20);

  for (let x = vMinX; x <= vMaxX; x++) {
    const dx = x - ox;
    for (let z = vMinZ; z <= vMaxZ; z++) {
      const dz = z - oz;
      const d = Math.hypot(dx, dz);
      if (d >= 43.0 && d <= 44.6) {
        batch.fillBox(x, veilStartY, z, x, 110, z, "voidVeil", P.voidVeil);
      }
    }
  }

  // Stop here if this chunk only overlaps the outer Void Veil ring
  if (!chunkIntersectsBounds(cx, cz, C.structureBounds)) return;

  const minX = Math.max(batch.x0, C.structureBounds.minX);
  const maxX = Math.min(batch.x1, C.structureBounds.maxX);
  const minZ = Math.max(batch.z0, C.structureBounds.minZ);
  const maxZ = Math.min(batch.z1, C.structureBounds.maxZ);

  // 1. Deep 18-Block Inverted Octagonal Spire Under-Keel (deckY - 18 .. deckY - 1)
  for (let depth = 1; depth <= 18; depth++) {
    const y = deckY - depth;
    const r = Math.max(0.8, 20.5 - depth * 1.12);
    for (let x = minX; x <= maxX; x++) {
      const dx = x - ox;
      for (let z = minZ; z <= maxZ; z++) {
        const dz = z - oz;
        if (!inOctagon(dx, dz, r)) continue;

        const isVein = Math.abs(dx) === Math.abs(dz) || dx === 0 || dz === 0;
        const onOuterHull = !inOctagon(dx, dz, r - 1.5);
        if (!onOuterHull && depth > 2 && depth < 16) continue; // Hollow interior keel -> faster gen!

        if (depth >= 16) {
          batch.set(x, y, z, depth === 18 ? "pellucidite" : "watchstone", depth === 18 ? P.pellucidite : P.watchstone);
        } else if (isVein && depth % 2 === 0) {
          batch.set(x, y, z, "pellucidite", P.pellucidite);
        } else if (depth === 1 || depth === 6 || depth === 12) {
          batch.set(x, y, z, "watchstone", P.watchstone);
        } else {
          batch.set(x, y, z, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // 2. Grand Octagonal Arena Deck (radius 21) + Raised Outer Gallery + Perimeter Battlements
  const deckR = 21.0;
  for (let x = minX; x <= maxX; x++) {
    const dx = x - ox;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = z - oz;
      if (!inOctagon(dx, dz, deckR)) continue;

      const ax = Math.abs(dx);
      const az = Math.abs(dz);
      const dist = Math.hypot(dx, dz);
      const onOuterRim = !inOctagon(dx, dz, deckR - 1.25);
      const onGallery = dist >= 16.5;
      const isSpoke = ax <= 1 || az <= 1 || Math.abs(ax - az) <= 1;
      const isGrate =
        ax >= 5 && ax <= 10 && az >= 5 && az <= 10 && (ax + az) % 2 === 0 && Math.abs(ax - az) > 1;
      const isRing =
        Math.abs(dist - 6.0) <= 0.65 ||
        Math.abs(dist - 12.5) <= 0.65 ||
        Math.abs(dist - 16.8) <= 0.65;

      if (onOuterRim) {
        batch.set(x, deckY, z, "watchstone", P.watchstone);
        // Sculpted parapet railing leaving open vista notches
        if ((ax + az) % 4 !== 0) {
          batch.set(x, deckY + 1, z, "pallidstone", P.pallidstone);
          if ((ax + az) % 4 === 2) {
            batch.set(x, deckY + 2, z, "watchstone", P.watchstone);
          }
        }
      } else if (isGrate) {
        batch.set(x, deckY, z, "pellucidite", P.pellucidite);
      } else if (isSpoke && (ax + az) % 2 === 0 && dist <= 19.2) {
        batch.set(x, deckY, z, "ocularite", P.ocularite);
      } else if (isRing) {
        batch.set(x, deckY, z, "watchstone", P.watchstone);
      } else {
        batch.set(x, deckY, z, "pallidstone", P.pallidstone);
      }

      // Subtle perimeter accent lighting along gallery pillars
      if (onGallery && Math.abs(dist - 18.0) < 0.7 && (ax === 0 || az === 0)) {
        batch.set(x, deckY + 3, z, "light8", P.light8);
      }
    }
  }

  // 3. Southern Arrival Terrace (Portal Landing Plaza at z = oz + 16 .. oz + 23) + Twin Entry Obelisks!
  for (let dx = -5; dx <= 5; dx++) {
    for (let dz = 16; dz <= 23; dz++) {
      const x = ox + dx;
      const z = oz + dz;
      if (!batch.inChunk(x, z)) continue;
      const isEdge = Math.abs(dx) === 5 || dz === 23;
      const isCenterPath = Math.abs(dx) <= 1;
      // Under-support lip
      batch.set(x, deckY - 1, z, "pallidstone", P.pallidstone);
      batch.set(x, deckY - 2, z, "watchstone", P.watchstone);
      // Terrace floor
      batch.set(
        x,
        deckY,
        z,
        isEdge ? "watchstone" : isCenterPath ? "ocularite" : "pallidstone",
        isEdge ? P.watchstone : isCenterPath ? P.ocularite : P.pallidstone
      );
      // Clear any parapet blocks across arrival gateway
      for (let hy = 1; hy <= 5; hy++) {
        batch.set(x, deckY + hy, z, "air", P.air);
      }
    }
  }

  // Twin Carved Arrival Obelisks framing the landing plaza (dx = +-4, dz = 21)
  for (const side of [-4, 4]) {
    const px = ox + side;
    const pz = oz + 21;
    if (!batch.inChunk(px, pz)) continue;
    for (let ry = 1; ry <= 7; ry++) {
      const isEye = ry === 1 || ry === 4 || ry === 7;
      const isCrystal = ry === 5 || ry === 6;
      batch.set(
        px,
        deckY + ry,
        pz,
        isCrystal ? "pellucidite" : isEye ? "watchstone" : "pallidstone",
        isCrystal ? P.pellucidite : isEye ? P.watchstone : P.pallidstone
      );
    }
    batch.set(px, deckY + 8, pz, "light11", P.light11);
  }
  batch.set(ox, deckY + 3, oz + 19, "light11", P.light11);

  // 4. 8 Spaced Shunstone Vertex Bumper Obelisks along the outer Octagon corners (tactical magnetic hazards)
  const vertexOffsets = [
    [19, 7], [19, -7], [-19, 7], [-19, -7],
    [7, 19], [-7, 19], [7, -19], [-7, -19]
  ];
  for (const [vxOff, vzOff] of vertexOffsets) {
    const px = ox + vxOff;
    const pz = oz + vzOff;
    if (!batch.inChunk(px, pz)) continue;
    batch.set(px, deckY + 1, pz, "watchstone", P.watchstone);
    batch.set(px, deckY + 2, pz, "shunstone", P.shunstone);
    batch.set(px, deckY + 3, pz, "shunstone", P.shunstone);
    batch.set(px, deckY + 4, pz, "watchstone", P.watchstone);
    batch.set(px, deckY + 5, pz, "pellucidite", P.pellucidite);
  }

  // 5. 4 Grand Detached Floating Shunstone Monoliths off diagonal corners (+-22, +-22)
  const pylonCorners = [[22, 22], [22, -22], [-22, 22], [-22, -22]];
  for (const [cxOff, czOff] of pylonCorners) {
    const px = ox + cxOff;
    const pz = oz + czOff;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        if (Math.abs(dx) === 1 && Math.abs(dz) === 1) continue;
        const bx = px + dx;
        const bz = pz + dz;
        if (!batch.inChunk(bx, bz)) continue;
        const isCore = dx === 0 && dz === 0;
        for (let ry = -6; ry <= 10; ry++) {
          if (!isCore && (ry < -2 || ry > 5)) continue;
          const y = deckY + ry;
          if (isCore && ry >= 0 && ry <= 4) {
            batch.set(bx, y, bz, "shunstone", P.shunstone);
          } else if (ry <= -5 || ry >= 9) {
            batch.set(bx, y, bz, "pellucidite", P.pellucidite);
          } else {
            batch.set(bx, y, bz, isCore ? "watchstone" : "pallidstone", isCore ? P.watchstone : P.pallidstone);
          }
        }
      }
    }
  }

  // 6. Four Monumental Parabolic Cathedral Crown Arches + Double Suspended Astrolabe Halo Ring!
  const archDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (const [adx, adz] of archDirs) {
    // Massive 3-wide base buttress pier (r = 19..20, height 1..8)
    for (let rOff = 19; rOff <= 20; rOff++) {
      for (let lat = -1; lat <= 1; lat++) {
        const bx = ox + adx * rOff + adz * lat;
        const bz = oz + adz * rOff + adx * lat;
        if (!batch.inChunk(bx, bz)) continue;
        for (let ry = 1; ry <= 8; ry++) {
          if (Math.abs(lat) === 1 && ry > 6) continue;
          const isEye = ry === 1 || ry === 5 || ry === 8;
          batch.set(bx, deckY + ry, bz, isEye ? "watchstone" : "pallidstone", isEye ? P.watchstone : P.pallidstone);
        }
      }
    }

    // Sweeping parabolic twin-thick rib rising from r=19.5 (ry=7) to outer halo r=8.5 (ry=30)
    for (let step = 0; step <= 34; step++) {
      const t = step / 34;
      const r = 19.5 - 11.5 * Math.pow(t, 0.88);
      const ry = Math.round(7 + 23 * Math.sin(t * Math.PI * 0.5));
      const ax = Math.round(ox + adx * r);
      const az = Math.round(oz + adz * r);
      const isEye = step % 5 === 0;
      batch.set(ax, deckY + ry, az, isEye ? "watchstone" : "pallidstone", isEye ? P.watchstone : P.pallidstone);
      batch.set(ax, deckY + ry - 1, az, "pellucidite", P.pellucidite);
      batch.set(ax + adz, deckY + ry, az + adx, "pallidstone", P.pallidstone);
      batch.set(ax - adz, deckY + ry, az - adx, "pallidstone", P.pallidstone);
    }
  }

  // Double Suspended Overhead Astrolabe Halo Ring (Outer r=8.5 at deckY+30, Inner r=4.5 at deckY+27)
  const outerHaloY = deckY + 30;
  const innerHaloY = deckY + 27;
  for (let x = minX; x <= maxX; x++) {
    const dx = x - ox;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = z - oz;
      const d = Math.hypot(dx, dz);
      if (d >= 7.8 && d <= 9.2) {
        const isTrim = Math.abs(dx) <= 1 || Math.abs(dz) <= 1;
        batch.set(x, outerHaloY, z, isTrim ? "watchstone" : "pellucidite", isTrim ? P.watchstone : P.pellucidite);
      } else if (d >= 3.9 && d <= 5.1) {
        const isTrim = Math.abs(dx) === Math.abs(dz);
        batch.set(x, innerHaloY, z, isTrim ? "watchstone" : "pellucidite", isTrim ? P.watchstone : P.pellucidite);
      }
    }
  }

  // 7. Grand Raised Northern Sanctuary Dais (z = oz - 16 .. oz - 10) + Flanking Wings (Phase 5 Boss & Portal Stage!)
  batch.fillBox(ox - 5, deckY + 1, oz - 16, ox + 5, deckY + 1, oz - 10, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 3, deckY + 1, oz - 15, ox + 3, deckY + 1, oz - 11, "watchstone", P.watchstone);
  batch.fillBox(ox - 1, deckY + 1, oz - 14, ox + 1, deckY + 1, oz - 12, "ocularite", P.ocularite);

  // Curved ceremonial backdrop wings behind the Northern Dais
  for (let wing = -6; wing <= 6; wing++) {
    const wx = ox + wing;
    const wz = oz - 17 + Math.floor(Math.abs(wing) * 0.35);
    const wingH = Math.max(3, 9 - Math.abs(wing));
    for (let ry = 1; ry <= wingH; ry++) {
      const isCrown = ry === wingH;
      const isCrystal = Math.abs(wing) === 3 && ry >= 2 && ry <= wingH - 1;
      batch.set(
        wx,
        deckY + ry,
        wz,
        isCrystal ? "pellucidite" : isCrown ? "watchstone" : "pallidstone",
        isCrystal ? P.pellucidite : isCrown ? P.watchstone : P.pallidstone
      );
    }
  }

  // Soft ceremonial lighting across arena & dais so the Grand Pale Astrolabe looms dramatically through black fog
  batch.set(ox, deckY + 5, oz - 13, "light11", P.light11);
  batch.set(ox, deckY + 4, oz, "light11", P.light11);
  batch.set(ox + 10, deckY + 3, oz, "light8", P.light8);
  batch.set(ox - 10, deckY + 3, oz, "light8", P.light8);
  batch.set(ox, deckY + 3, oz + 10, "light8", P.light8);
}
