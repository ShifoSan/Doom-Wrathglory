// Curved Hollow Tower + Unobstructed Spiral Stairs + Hanging Citadel Portal + Badrock Death Room (v0.6.1)
// Fixes & Upgrades:
//  - Upper Parapet Ring stamped BEFORE stairs with an explicit stairwell cutout behind the arrival step (zero blocked stairs!)
//  - Dedicated Final Headroom Carve Pass guarantees 4-5 full blocks clear above every step 1..53
//  - Walkable Watchstone/Ocularite Skybridge from stair arrival straight to a Hanging 5x5 Citadel Portal over the hollow shaft
//  - Pass-through optical Void Veil horizon curtain (r=44, Y=baseY+34..111) blocks 100% of stars at Tower top

import { getStructurePalette, ChunkBlockBatch } from "./structureUtils.js";
import { chunkIntersectsBounds, getSignFacingRotation } from "../lampadiaLayout.js";

function getTowerRadii(relY, totalHeight) {
  let outerR = 22.5;
  if (relY > 24) {
    const t = Math.min(1.0, (relY - 24) / Math.max(1, totalHeight - 25));
    outerR = 22.5 - 9.0 * Math.pow(t, 1.45);
  }
  const innerR = outerR - 3.6;
  return { outerR, innerR };
}

function getEntranceAxisVector(dir) {
  if (dir === "north") return { fx: 0, fz: -1, rx: 1, rz: 0, angle: -Math.PI / 2 };
  if (dir === "south") return { fx: 0, fz: 1, rx: -1, rz: 0, angle: Math.PI / 2 };
  if (dir === "east") return { fx: 1, fz: 0, rx: 0, rz: 1, angle: 0 };
  return { fx: -1, fz: 0, rx: 0, rz: -1, angle: Math.PI };
}

function angleDiffSigned(a, b) {
  let d = (a - b + Math.PI) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d - Math.PI;
}

export function stampTowerInChunk(cx, cz, layout, batch) {
  const T = layout.tower;
  if (!chunkIntersectsBounds(cx, cz, T.bounds)) return;

  const P = getStructurePalette();
  const tx = T.x;
  const tz = T.z;
  const baseY = T.baseY;
  const H = T.height; // 56 blocks tall
  const parapetY = T.parapetY; // baseY + 53
  const ent = getEntranceAxisVector(T.entranceDir);

  // 0. Pass-through Optical Void Veil Horizon Curtain (r = 43.2..44.6, Y = baseY+34..110)
  //    Eliminates stars at the Tower top parapet while remaining 100% pass-through & invisible in black fog!
  const vMinX = Math.max(batch.x0, T.bounds.minX);
  const vMaxX = Math.min(batch.x1, T.bounds.maxX);
  const vMinZ = Math.max(batch.z0, T.bounds.minZ);
  const vMaxZ = Math.min(batch.z1, T.bounds.maxZ);
  const veilStartY = Math.max(baseY + 34, 42);

  for (let x = vMinX; x <= vMaxX; x++) {
    const dx = x - tx;
    for (let z = vMinZ; z <= vMaxZ; z++) {
      const dz = z - tz;
      const d = Math.hypot(dx, dz);
      if (d >= 43.0 && d <= 44.6) {
        batch.fillBox(x, veilStartY, z, x, 110, z, "voidVeil", P.voidVeil);
      }
    }
  }

  // Stop here if this chunk only touched the outer Void Veil ring
  if (!chunkIntersectsBounds(cx, cz, T.structureBounds)) return;

  const minX = Math.max(batch.x0, T.structureBounds.minX);
  const maxX = Math.min(batch.x1, T.structureBounds.maxX);
  const minZ = Math.max(batch.z0, T.structureBounds.minZ);
  const maxZ = Math.min(batch.z1, T.structureBounds.maxZ);

  // 1. Foundation skirt down to Y=1 + Ground floor slab
  for (let x = minX; x <= maxX; x++) {
    const dx = x - tx;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = z - tz;
      const dist = Math.hypot(dx, dz);

      if (dist <= 23.0) {
        for (let y = 1; y < baseY; y++) {
          batch.set(x, y, z, "pallidstone", P.pallidstone);
        }

        if (dist <= 22.5) {
          const isSpoke = Math.abs(dx) <= 1 || Math.abs(dz) <= 1;
          const isRing = Math.abs(dist - 12.0) <= 0.7 || Math.abs(dist - 5.0) <= 0.7;
          if (isSpoke && dist <= 18.0 && (Math.abs(dx + dz) % 2 === 0)) {
            batch.set(x, baseY, z, "ocularite", P.ocularite);
          } else if (isRing) {
            batch.set(x, baseY, z, "watchstone", P.watchstone);
          } else {
            batch.set(x, baseY, z, "pallidstone", P.pallidstone);
          }
        }
      }
    }
  }

  // 2. Curved 3-4 Block Thick Outer Shell + Hollow 37-Block Interior (relY = 1..55)
  for (let relY = 1; relY < H; relY++) {
    const y = baseY + relY;
    const { outerR, innerR } = getTowerRadii(relY, H);
    const outerR2 = outerR * outerR;
    const innerR2 = innerR * innerR;
    const isBandY = relY === 12 || relY === 24 || relY === 36 || relY === 48 || relY === H - 2;
    const isTopRim = relY >= H - 2;

    for (let x = minX; x <= maxX; x++) {
      const dx = x - tx;
      for (let z = minZ; z <= maxZ; z++) {
        const dz = z - tz;
        const d2 = dx * dx + dz * dz;

        if (d2 > outerR2) continue;

        if (d2 < innerR2) {
          if (relY <= 22) {
            batch.set(x, y, z, "air", P.air);
          }
          continue;
        }

        const ang = Math.atan2(dz, dx);
        const deg = ((ang * 180) / Math.PI + 360) % 360;
        if (relY === H - 1 && Math.floor(deg / 15) % 2 === 1) {
          batch.set(x, y, z, "air", P.air);
          continue;
        }

        const dist = Math.sqrt(d2);
        const onOuterSkin = dist >= outerR - 1.15;
        const onInnerSkin = dist <= innerR + 1.15;
        const nearRib = (deg % 45) < 4.5 || (deg % 45) > 40.5;
        const isSlitAngle = Math.abs((deg % 45) - 22.5) < 2.2;
        const isSlitY = (relY >= 14 && relY <= 21) || (relY >= 28 && relY <= 34);

        const isShunHazard =
          onInnerSkin &&
          relY >= 6 &&
          relY <= 44 &&
          (relY % 11 === 0 || relY % 11 === 1) &&
          Math.abs((deg % 90) - 45) < 5.5;

        if (isSlitAngle && isSlitY && !isTopRim) {
          batch.set(x, y, z, "pellucidite", P.pellucidite);
        } else if (isShunHazard) {
          batch.set(x, y, z, "shunstone", P.shunstone);
        } else if ((onOuterSkin && (nearRib || isBandY)) || isTopRim) {
          batch.set(x, y, z, "watchstone", P.watchstone);
        } else {
          batch.set(x, y, z, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // 3. Upper Parapet Walkable Ring FIRST (relY = 53) WITH EXPLICIT STAIRWELL OPENING!
  const totalSteps = H - 3; // 53
  const startAngle = ent.angle + 0.35;
  const anglePerStep = (Math.PI * 4) / totalSteps; // 2 clean full revolutions
  const endAngle = startAngle + totalSteps * anglePerStep;
  const openingSpan = 6.5 * anglePerStep; // Wide cutout right behind s=53 so parapet NEVER blocks top stairs!

  const { innerR: topInnerR } = getTowerRadii(totalSteps, H);
  for (let x = minX; x <= maxX; x++) {
    const dx = x - tx;
    for (let z = minZ; z <= maxZ; z++) {
      const dz = z - tz;
      const d = Math.hypot(dx, dz);
      if (d >= topInnerR - 3.6 && d <= topInnerR + 0.6) {
        const ang = Math.atan2(dz, dx);
        const diff = angleDiffSigned(ang, endAngle);
        if (diff >= -openingSpan && diff <= -0.08) {
          // Open stairwell shaft!
          continue;
        }
        const isLit = Math.abs(dx) <= 1 || Math.abs(dz) <= 1;
        batch.set(x, parapetY, z, isLit ? "ocularite" : "pallidstone", isLit ? P.ocularite : P.pallidstone);
        // Clear generous open sky headroom above parapet ring
        for (let hy = 1; hy <= 5; hy++) {
          batch.set(x, parapetY + hy, z, "air", P.air);
        }
      }
    }
  }

  // 4. Sweeping Interior Spiral Staircase (relY = 1..53) + Dedicated Unobstructed Headroom Carve Pass!
  const stairKeys = new Set();
  const markKey = (sx, sy, sz) => `${sx},${sy},${sz}`;

  // 4A. Place all solid stair treads first
  for (let s = 1; s <= totalSteps; s++) {
    const y = baseY + s;
    const { innerR } = getTowerRadii(s, H);
    const stairAngle = startAngle + s * anglePerStep;

    for (let aOff = -0.14; aOff <= 0.141; aOff += 0.03) {
      const a = stairAngle + aOff;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      // Pulled slightly inward (rOff = 0.2..3.5) so curving upper wall never overhangs the walkway
      for (let rOff = 0.2; rOff <= 3.55; rOff += 0.55) {
        const r = innerR - rOff;
        if (r < 6.8) continue;
        const sx = Math.round(tx + cosA * r);
        const sz = Math.round(tz + sinA * r);
        if (!batch.inChunk(sx, sz)) continue;

        stairKeys.add(markKey(sx, y, sz));
        const isCenterTread = rOff >= 1.3 && rOff <= 2.2 && s % 3 === 0;
        const isInnerTrim = rOff >= 2.8;
        if (isCenterTread) {
          batch.set(sx, y, sz, "ocularite", P.ocularite);
        } else if (isInnerTrim) {
          batch.set(sx, y, sz, "watchstone", P.watchstone);
        } else {
          batch.set(sx, y, sz, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // 4B. Dedicated Final Headroom Carve Pass: guarantees 5 full blocks clear above every step 1..53
  //     (never erases an adjacent ascending stair tread, and stays outside central Badrock Death Room!)
  const dr = T.deathRoom;
  for (let s = 1; s <= totalSteps; s++) {
    const y = baseY + s;
    const { innerR } = getTowerRadii(s, H);
    const stairAngle = startAngle + s * anglePerStep;

    for (let aOff = -0.14; aOff <= 0.141; aOff += 0.03) {
      const a = stairAngle + aOff;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      for (let rOff = 0.2; rOff <= 3.55; rOff += 0.55) {
        const r = innerR - rOff;
        if (r < 6.8) continue;
        const sx = Math.round(tx + cosA * r);
        const sz = Math.round(tz + sinA * r);
        if (!batch.inChunk(sx, sz)) continue;

        for (let hy = 1; hy <= 5; hy++) {
          const cy = y + hy;
          if (stairKeys.has(markKey(sx, cy, sz))) continue;
          if (
            sx >= dr.minX && sx <= dr.maxX &&
            cy >= dr.minY && cy <= dr.maxY &&
            sz >= dr.minZ && sz <= dr.maxZ
          ) {
            continue;
          }
          batch.set(sx, cy, sz, "air", P.air);
        }
      }
    }
  }

  // 5. Walkable Skybridge + Suspended Hanging Citadel Portal at Tower Top Center!
  //    Bridge extends cleanly from the stair arrival side of the parapet straight to (tx, parapetY, tz)
  const bridgeAngle = endAngle + 0.35;
  const bFx = Math.cos(bridgeAngle);
  const bFz = Math.sin(bridgeAngle);
  const bRx = -bFz;
  const bRz = bFx;

  for (let dist = 0; dist <= topInnerR - 0.5; dist += 0.5) {
    for (let lat = -1.3; lat <= 1.35; lat += 0.65) {
      const bx = Math.round(tx + bFx * dist + bRx * lat);
      const bz = Math.round(tz + bFz * dist + bRz * lat);
      if (!batch.inChunk(bx, bz)) continue;
      const isCenter = Math.abs(lat) < 0.5;
      batch.set(
        bx,
        parapetY,
        bz,
        isCenter && Math.round(dist) % 2 === 0 ? "ocularite" : isCenter ? "pallidstone" : "watchstone",
        isCenter && Math.round(dist) % 2 === 0 ? P.ocularite : isCenter ? P.pallidstone : P.watchstone
      );
      for (let hy = 1; hy <= 4; hy++) {
        batch.set(bx, parapetY + hy, bz, "air", P.air);
      }
    }
  }

  // Central Hanging Portal Stepping Cradle (compact diamond walkway at parapetY so player steps right into the rift)
  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      const manh = Math.abs(dx) + Math.abs(dz);
      if (manh > 3) continue;
      const isRim = manh === 3;
      batch.set(
        tx + dx,
        parapetY,
        tz + dz,
        isRim ? "watchstone" : "ocularite",
        isRim ? P.watchstone : P.ocularite
      );
    }
  }

  // SINGLE-BLOCK-THICK (depth = 1) NATURAL ORGANIC HANGING BEACON-PORTAL!
  // Sculpted 7x7 pointed eye/cathedral arch contained strictly within one single block plane (tx or tz),
  // anchored by a real Beacon heart at its bottom keystone, organic hanging Pellucidite crystal roots below,
  // stepped Watchstone/Pallidstone outer crest, and a luminous vertical Beacon Light Beam rising overhead!
  const portalAlongZ = Math.abs(bFx) >= Math.abs(bFz);
  const placePortalPlane = (u, relV, permKey, perm) => {
    const px = portalAlongZ ? tx : tx + u;
    const py = parapetY + relV;
    const pz = portalAlongZ ? tz + u : tz;
    batch.set(px, py, pz, permKey, perm);
  };

  // Organic hanging Pellucidite & Watchstone crystal roots dripping underneath the 1-block plane (relV = -3..-1)
  placePortalPlane(0, -3, "pellucidite", P.pellucidite);
  placePortalPlane(0, -2, "pellucidite", P.pellucidite);
  placePortalPlane(-1, -2, "pellucidite", P.pellucidite);
  placePortalPlane(1, -2, "pellucidite", P.pellucidite);
  placePortalPlane(-2, -1, "pallidstone", P.pallidstone);
  placePortalPlane(-1, -1, "watchstone", P.watchstone);
  placePortalPlane(0, -1, "watchstone", P.watchstone);
  placePortalPlane(1, -1, "watchstone", P.watchstone);
  placePortalPlane(2, -1, "pallidstone", P.pallidstone);

  // Real Beacon heart embedded cleanly inside the single-block-thick bottom keystone (relV = 0)
  placePortalPlane(0, 0, "beacon", P.beacon);
  placePortalPlane(-1, 0, "pellucidite", P.pellucidite);
  placePortalPlane(1, 0, "pellucidite", P.pellucidite);
  placePortalPlane(-2, 0, "watchstone", P.watchstone);
  placePortalPlane(2, 0, "watchstone", P.watchstone);
  placePortalPlane(-3, 0, "pallidstone", P.pallidstone);
  placePortalPlane(3, 0, "pallidstone", P.pallidstone);

  // Sculpted Pointed Eye-Arch Frame (strictly 1-block thick, relV = 1..7)
  // Fills the 3x3 walk-through Beacon Rift aperture with radiant animated doom:citadel_portal panes!
  const portalPermKey = portalAlongZ ? "citadelPortalZ" : "citadelPortalX";
  const portalPerm = portalAlongZ ? P.citadelPortalZ : P.citadelPortalX;
  for (let v = 1; v <= 3; v++) {
    for (let u = -1; u <= 1; u++) {
      placePortalPlane(u, v, portalPermKey, portalPerm);
    }
    // Inner crystalline Pellucidite bevel + natural stepped outer Watchstone/Pallidstone ribs
    placePortalPlane(-2, v, v === 2 ? "watchstone" : "pellucidite", v === 2 ? P.watchstone : P.pellucidite);
    placePortalPlane(2, v, v === 2 ? "watchstone" : "pellucidite", v === 2 ? P.watchstone : P.pellucidite);
    if (v === 1 || v === 2) {
      placePortalPlane(-3, v, v === 1 ? "pallidstone" : "pellucidite", v === 1 ? P.pallidstone : P.pellucidite);
      placePortalPlane(3, v, v === 1 ? "pallidstone" : "pellucidite", v === 1 ? P.pallidstone : P.pellucidite);
    }
  }

  // Tapered Natural Pointed Crown (relV = 4..7) with Beacon lens opening at center so the beam shoots cleanly up!
  placePortalPlane(-2, 4, "pallidstone", P.pallidstone);
  placePortalPlane(-1, 4, "watchstone", P.watchstone);
  placePortalPlane(0, 4, "pellucidite", P.pellucidite);
  placePortalPlane(1, 4, "watchstone", P.watchstone);
  placePortalPlane(2, 4, "pallidstone", P.pallidstone);

  placePortalPlane(-1, 5, "pellucidite", P.pellucidite);
  placePortalPlane(0, 5, "watchstone", P.watchstone);
  placePortalPlane(1, 5, "pellucidite", P.pellucidite);

  placePortalPlane(0, 6, "pellucidite", P.pellucidite);
  placePortalPlane(0, 7, "light11", P.light11);

  // Two delicate organic crystalline suspension tendons anchoring the 1-block-thick arch's upper flanks
  // cleanly to the Tower's inward-curving crown rim!
  const tendrilDirs = portalAlongZ ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]];
  for (const [hdx, hdz] of tendrilDirs) {
    for (let step = 0; step <= 13; step++) {
      const t = step / 13;
      const r = 2.6 + t * (topInnerR - 2.2);
      const ry = Math.round(4.5 + 3.5 * Math.sin(t * Math.PI * 0.62));
      const hx = Math.round(tx + hdx * r);
      const hz = Math.round(tz + hdz * r);
      const isNode = step % 4 === 0;
      batch.set(hx, parapetY + ry, hz, isNode ? "watchstone" : "pellucidite", isNode ? P.watchstone : P.pellucidite);
    }
  }

  // Clue Sign #6 right beside the Skybridge entrance pointing players into the Hanging Portal!
  const signDist = topInnerR - 2.0;
  const pSignX = Math.round(tx + bFx * signDist + bRx * 2.2);
  const pSignZ = Math.round(tz + bFz * signDist + bRz * 2.2);
  if (batch.inChunk(pSignX, pSignZ)) {
    batch.set(pSignX, parapetY, pSignZ, "watchstone", P.watchstone);
    const pRot = getSignFacingRotation(pSignX, pSignZ, tx + bFx * signDist, tz + bFz * signDist);
    batch.addStandingSign(pSignX, parapetY + 1, pSignZ, pRot, layout.clues.towerParapet.text);
    batch.set(pSignX, parapetY + 2, pSignZ, "light8", P.light8);
  }

  // 6. Small Carved Designed Entrance Archway (facing Village) + Clue Sign #5
  for (let fwd = 17; fwd <= 25; fwd++) {
    for (let lat = -3; lat <= 3; lat++) {
      const ex = tx + ent.fx * fwd + ent.rx * lat;
      const ez = tz + ent.fz * fwd + ent.rz * lat;
      if (!batch.inChunk(ex, ez)) continue;

      if (fwd >= 22) {
        for (let y = 1; y < baseY; y++) {
          batch.set(ex, y, ez, "pallidstone", P.pallidstone);
        }
        batch.set(ex, baseY, ez, Math.abs(lat) <= 1 ? "ocularite" : "pallidstone", Math.abs(lat) <= 1 ? P.ocularite : P.pallidstone);
      }

      if (fwd >= 22 && fwd <= 24) {
        if (Math.abs(lat) === 2) {
          for (let ry = 1; ry <= 5; ry++) {
            const isEye = ry === 1 || ry === 3 || ry === 5;
            batch.set(ex, baseY + ry, ez, isEye ? "watchstone" : "pallidstone", isEye ? P.watchstone : P.pallidstone);
          }
        }
        if (Math.abs(lat) === 3 && fwd === 23) {
          batch.set(ex, baseY + 1, ez, "shunstone", P.shunstone);
          batch.set(ex, baseY + 2, ez, "watchstone", P.watchstone);
        }
        if (Math.abs(lat) <= 1) {
          batch.set(ex, baseY + 5, ez, lat === 0 ? "watchstone" : "pellucidite", lat === 0 ? P.watchstone : P.pellucidite);
          batch.set(ex, baseY + 6, ez, "watchstone", P.watchstone);
          if (lat === 0 && fwd === 23) {
            batch.set(ex, baseY + 7, ez, "watchstone", P.watchstone);
          }
        }
      }

      if (Math.abs(lat) <= 1 && fwd >= 17 && fwd <= 24) {
        for (let ry = 1; ry <= 4; ry++) {
          batch.set(ex, baseY + ry, ez, "air", P.air);
        }
      }
    }
  }

  const archLightX = tx + ent.fx * 23;
  const archLightZ = tz + ent.fz * 23;
  if (batch.inChunk(archLightX, archLightZ)) {
    batch.set(archLightX, baseY + 4, archLightZ, "light11", P.light11);
  }
  const entSignX = tx + ent.fx * 25 + ent.rx * 2;
  const entSignZ = tz + ent.fz * 25 + ent.rz * 2;
  if (batch.inChunk(entSignX, entSignZ)) {
    batch.set(entSignX, baseY, entSignZ, "watchstone", P.watchstone);
    const rot = getSignFacingRotation(entSignX, entSignZ, entSignX + ent.fx * 4, entSignZ + ent.fz * 4);
    batch.addStandingSign(entSignX, baseY + 1, entSignZ, rot, layout.clues.towerEntrance.text);
    batch.set(entSignX, baseY + 2, entSignZ, "light8", P.light8);
  }

  // 7. Strictly Death-Only Badrock Choice Room suspended at relY = 40..46
  const strutDirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const { innerR: roomLevelInnerR } = getTowerRadii(40, H);
  for (const [sdx, sdz] of strutDirs) {
    for (let r = 6; r <= Math.ceil(roomLevelInnerR); r++) {
      batch.set(tx + sdx * r, dr.minY, tz + sdz * r, "badrock", P.badrock);
    }
  }

  batch.fillBox(dr.minX, dr.minY, dr.minZ, dr.maxX, dr.maxY, dr.maxZ, "badrock", P.badrock);
  batch.fillBox(dr.minX + 1, dr.minY + 1, dr.minZ + 1, dr.maxX - 1, dr.maxY - 1, dr.maxZ - 1, "air", P.air);

  for (let wy = dr.minY + 2; wy <= dr.minY + 4; wy++) {
    for (let off = -2; off <= 2; off++) {
      batch.set(dr.maxX, wy, tz + off, "pellucidite", P.pellucidite);
      batch.set(dr.minX, wy, tz + off, "pellucidite", P.pellucidite);
      batch.set(tx + off, wy, dr.maxZ, "pellucidite", P.pellucidite);
    }
  }

  batch.set(tx, dr.maxY - 1, tz, "light11", P.light11);
  batch.set(tx, dr.minY + 3, dr.minZ + 2, "light11", P.light11);
  batch.set(tx, dr.minY + 3, dr.maxZ - 2, "light11", P.light11);

  batch.set(tx, dr.minY + 2, dr.minZ, "watchstone", P.watchstone);
  batch.set(tx, dr.minY + 3, dr.minZ, "watchstone", P.watchstone);

  batch.addButton(dr.giveUpButton.x, dr.giveUpButton.y, dr.giveUpButton.z, 3);
  batch.addWallSign(
    dr.giveUpButton.x,
    dr.giveUpButton.y + 1,
    dr.giveUpButton.z,
    3,
    "§c§lGIVE UP§r\nLeave Lampadia\nReturn safely to\nthe Overworld"
  );

  batch.addButton(dr.continueButton.x, dr.continueButton.y, dr.continueButton.z, 3);
  batch.addWallSign(
    dr.continueButton.x,
    dr.continueButton.y + 1,
    dr.continueButton.z,
    3,
    "§a§lCONTINUE§r\nReturn to Lampadia\nSpawn & Resume\nThe Challenge"
  );

  batch.addWallSign(
    tx,
    dr.minY + 4,
    dr.minZ + 1,
    3,
    "THE SEALED PERCH\nChoose your fate.\nYour gear rests\nin the chest behind."
  );

  batch.addChest(dr.chestPrimary.x, dr.chestPrimary.y, dr.chestPrimary.z, "north");
  batch.addChest(dr.chestSecondary.x, dr.chestSecondary.y, dr.chestSecondary.z, "north");
  batch.addStandingSign(
    dr.chestPrimary.x - 1,
    dr.chestPrimary.y,
    dr.chestPrimary.z,
    8,
    "YOUR BELONGINGS\nKept safe here\nbefore death\nin Lampadia."
  );
}

/**
 * Self-healing builder: guarantees the Tower Top Hanging Beacon-Portal, animated 3x3 Beacon Rift panes,
 * and walkable Skybridge ALWAYS exist cleanly (fixes existing worlds or partial edge chunk stamps!).
 */
export function ensureTowerHangingPortalBuilt(dim, layout) {
  const T = layout.tower;
  const tx = T.x;
  const tz = T.z;
  const parapetY = T.parapetY;
  const H = T.height;

  // Quick check: if Beacon heart AND center Citadel Portal pane are both intact, nothing to repair!
  try {
    const heart = dim.getBlock({ x: tx, y: parapetY, z: tz });
    const pane = dim.getBlock({ x: tx, y: parapetY + 2, z: tz });
    if (
      heart && heart.typeId === "minecraft:beacon" &&
      pane && pane.typeId === "doom:citadel_portal"
    ) {
      return false;
    }
  } catch {
    return false;
  }

  const P = getStructurePalette();
  const ent = getEntranceAxisVector(T.entranceDir);
  const totalSteps = H - 3;
  const startAngle = ent.angle + 0.35;
  const anglePerStep = (Math.PI * 4) / totalSteps;
  const endAngle = startAngle + totalSteps * anglePerStep;
  const { innerR: topInnerR } = getTowerRadii(totalSteps, H);
  const bridgeAngle = endAngle + 0.35;
  const bFx = Math.cos(bridgeAngle);
  const bFz = Math.sin(bridgeAngle);
  const bRx = -bFz;
  const bRz = bFx;
  const portalAlongZ = Math.abs(bFx) >= Math.abs(bFz);
  const portalPermKey = portalAlongZ ? "citadelPortalZ" : "citadelPortalX";
  const portalPerm = portalAlongZ ? P.citadelPortalZ : P.citadelPortalX;

  // Collect all chunks overlapped by the Tower top center & skybridge
  const minCx = Math.floor((tx - Math.ceil(topInnerR) - 2) / 16);
  const maxCx = Math.floor((tx + Math.ceil(topInnerR) + 2) / 16);
  const minCz = Math.floor((tz - Math.ceil(topInnerR) - 2) / 16);
  const maxCz = Math.floor((tz + Math.ceil(topInnerR) + 2) / 16);

  for (let cx = minCx; cx <= maxCx; cx++) {
    for (let cz = minCz; cz <= maxCz; cz++) {
      const batch = new ChunkBlockBatch(cx, cz);

      // Skybridge from parapet edge to center portal
      for (let dist = 0; dist <= topInnerR - 0.5; dist += 0.5) {
        for (let lat = -1.3; lat <= 1.35; lat += 0.65) {
          const bx = Math.round(tx + bFx * dist + bRx * lat);
          const bz = Math.round(tz + bFz * dist + bRz * lat);
          const isCenter = Math.abs(lat) < 0.5;
          batch.set(
            bx,
            parapetY,
            bz,
            isCenter && Math.round(dist) % 2 === 0 ? "ocularite" : isCenter ? "pallidstone" : "watchstone",
            isCenter && Math.round(dist) % 2 === 0 ? P.ocularite : isCenter ? P.pallidstone : P.watchstone
          );
          for (let hy = 1; hy <= 4; hy++) {
            batch.set(bx, parapetY + hy, bz, "air", P.air);
          }
        }
      }

      // Stepping cradle
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const manh = Math.abs(dx) + Math.abs(dz);
          if (manh > 3) continue;
          const isRim = manh === 3;
          batch.set(tx + dx, parapetY, tz + dz, isRim ? "watchstone" : "ocularite", isRim ? P.watchstone : P.ocularite);
        }
      }

      const placePortalPlane = (u, relV, permKey, perm) => {
        const px = portalAlongZ ? tx : tx + u;
        const py = parapetY + relV;
        const pz = portalAlongZ ? tz + u : tz;
        batch.set(px, py, pz, permKey, perm);
      };

      // Hanging crystal roots
      placePortalPlane(0, -3, "pellucidite", P.pellucidite);
      placePortalPlane(0, -2, "pellucidite", P.pellucidite);
      placePortalPlane(-1, -2, "pellucidite", P.pellucidite);
      placePortalPlane(1, -2, "pellucidite", P.pellucidite);
      placePortalPlane(-2, -1, "pallidstone", P.pallidstone);
      placePortalPlane(-1, -1, "watchstone", P.watchstone);
      placePortalPlane(0, -1, "watchstone", P.watchstone);
      placePortalPlane(1, -1, "watchstone", P.watchstone);
      placePortalPlane(2, -1, "pallidstone", P.pallidstone);

      // Beacon heart keystone
      placePortalPlane(0, 0, "beacon", P.beacon);
      placePortalPlane(-1, 0, "pellucidite", P.pellucidite);
      placePortalPlane(1, 0, "pellucidite", P.pellucidite);
      placePortalPlane(-2, 0, "watchstone", P.watchstone);
      placePortalPlane(2, 0, "watchstone", P.watchstone);
      placePortalPlane(-3, 0, "pallidstone", P.pallidstone);
      placePortalPlane(3, 0, "pallidstone", P.pallidstone);

      // Animated 3x3 Citadel Beacon Rift aperture + single-block-thick frame
      for (let v = 1; v <= 3; v++) {
        for (let u = -1; u <= 1; u++) {
          placePortalPlane(u, v, portalPermKey, portalPerm);
        }
        placePortalPlane(-2, v, v === 2 ? "watchstone" : "pellucidite", v === 2 ? P.watchstone : P.pellucidite);
        placePortalPlane(2, v, v === 2 ? "watchstone" : "pellucidite", v === 2 ? P.watchstone : P.pellucidite);
        if (v === 1 || v === 2) {
          placePortalPlane(-3, v, v === 1 ? "pallidstone" : "pellucidite", v === 1 ? P.pallidstone : P.pellucidite);
          placePortalPlane(3, v, v === 1 ? "pallidstone" : "pellucidite", v === 1 ? P.pallidstone : P.pellucidite);
        }
      }

      // Pointed crown
      placePortalPlane(-2, 4, "pallidstone", P.pallidstone);
      placePortalPlane(-1, 4, "watchstone", P.watchstone);
      placePortalPlane(0, 4, "pellucidite", P.pellucidite);
      placePortalPlane(1, 4, "watchstone", P.watchstone);
      placePortalPlane(2, 4, "pallidstone", P.pallidstone);
      placePortalPlane(-1, 5, "pellucidite", P.pellucidite);
      placePortalPlane(0, 5, "watchstone", P.watchstone);
      placePortalPlane(1, 5, "pellucidite", P.pellucidite);
      placePortalPlane(0, 6, "pellucidite", P.pellucidite);
      placePortalPlane(0, 7, "light11", P.light11);

      // Suspension tendons
      const tendrilDirs = portalAlongZ ? [[0, 1], [0, -1]] : [[1, 0], [-1, 0]];
      for (const [hdx, hdz] of tendrilDirs) {
        for (let step = 0; step <= 13; step++) {
          const t = step / 13;
          const r = 2.6 + t * (topInnerR - 2.2);
          const ry = Math.round(4.5 + 3.5 * Math.sin(t * Math.PI * 0.62));
          const hx = Math.round(tx + hdx * r);
          const hz = Math.round(tz + hdz * r);
          const isNode = step % 4 === 0;
          batch.set(hx, parapetY + ry, hz, isNode ? "watchstone" : "pellucidite", isNode ? P.watchstone : P.pellucidite);
        }
      }

      batch.flush(dim);
    }
  }
  return true;
}
