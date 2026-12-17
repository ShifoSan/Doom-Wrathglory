// Upgraded Empty Village — 6 Complex Pale Structures, Connected Streets, 6 Signed Lore Books & Church Loot Barrel (v0.6.2)
// Builds:
//   - Central Octagonal Town Square + Canopied Dry Well + Clue Sign #3
//   - Connected 3-wide cobbled Pallidstone/Ocularite streets + street bollards
//   1. NW: Cartographer's Ossuary Cottage (chimney, pale oak rafters, bay windows, alcove w/ Lore Book #1)
//   2. NE: Twin-Pillar Watchman's Hall (stepped portico, fluted columns, nave benches, rear shrine w/ Lore Book #2)
//   3. SW: Domed Apothecary Sanctuary (exterior buttresses, ribbed dome, central Shunstone plinth, nook w/ Lore Book #3)
//   4. SE: Split-Level Loom & Study House (overhanging 2nd floor, void balcony, loft study w/ Lore Book #4)
//   5. NORTH (BIGGEST): Chapel of the Borrowed Light (17x23 Church, 22-block steeple, Rose Window, pews,
//      Sanctuary Altar Dais, Randomized Diamond/Food/Lampadia Loot Barrel, vestry w/ Lore Book #5)
//   6. SOUTH: Village Watchtower (9x9 base, 24-block tall lookout spire, interior stairs, battlements,
//      upper observation deck w/ Lore Book #6)

import { getStructurePalette } from "./structureUtils.js";
import { chunkIntersectsBounds, getSignFacingRotation } from "../lampadiaLayout.js";

function stampFoundation(batch, x1, z1, x2, z2, baseY, P) {
  batch.fillBox(x1, 1, z1, x2, baseY - 1, z2, "pallidstone", P.pallidstone);
}

function stampRoadSegment(batch, x1, z1, x2, z2, baseY, P) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const steps = Math.max(Math.abs(dx), Math.abs(dz));
  if (steps < 1) return;

  for (let i = 0; i <= steps; i++) {
    const cx = Math.round(x1 + (dx * i) / steps);
    const cz = Math.round(z1 + (dz * i) / steps);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const rx = cx + ox;
        const rz = cz + oz;
        if (!batch.inChunk(rx, rz)) continue;
        const isCenter = ox === 0 && oz === 0;
        for (let y = 1; y < baseY; y++) {
          batch.set(rx, y, rz, "pallidstone", P.pallidstone);
        }
        batch.fillBox(rx, baseY + 1, rz, rx, baseY + 4, rz, "air", P.air);
        batch.set(
          rx,
          baseY,
          rz,
          isCenter && i % 2 === 0 ? "ocularite" : isCenter ? "pallidstone" : "pallidstone",
          isCenter && i % 2 === 0 ? P.ocularite : P.pallidstone
        );
      }
    }
  }
}

/**
 * 1. NW — The Cartographer's Ossuary Cottage (Upgraded 11x11 + chimney + pale rafters + Lore Book #1)
 */
function stampHouse1(batch, ox, baseY, oz, P) {
  stampFoundation(batch, ox - 5, oz - 5, ox + 5, oz + 5, baseY, P);
  batch.fillBox(ox - 5, baseY, oz - 5, ox + 5, baseY, oz + 5, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 2, baseY, oz - 2, ox + 2, baseY, oz + 2, "palePlanks", P.palePlanks);
  batch.fillBox(ox - 1, baseY, oz - 1, ox + 1, baseY, oz + 1, "ocularite", P.ocularite);
  batch.fillBox(ox - 4, baseY + 1, oz - 4, ox + 4, baseY + 9, oz + 4, "air", P.air);

  // Layered Walls with Watchstone corner quoins, recessed Pellucidite bay windows & sills
  for (let x = ox - 5; x <= ox + 5; x++) {
    for (let z = oz - 5; z <= oz + 5; z++) {
      const onEdge = x === ox - 5 || x === ox + 5 || z === oz - 5 || z === oz + 5;
      if (!onEdge) continue;
      const isCorner = (x === ox - 5 || x === ox + 5) && (z === oz - 5 || z === oz + 5);
      for (let ry = 1; ry <= 5; ry++) {
        const isWin = (ry === 2 || ry === 3) && (Math.abs(x - ox) <= 1 || Math.abs(z - oz) <= 1) && !(z === oz + 5);
        if (isCorner || ry === 1 && (Math.abs(x - ox) === 2 || Math.abs(z - oz) === 2)) {
          batch.set(x, baseY + ry, z, "watchstone", P.watchstone);
        } else if (isWin) {
          batch.set(x, baseY + ry, z, "pellucidite", P.pellucidite);
        } else {
          batch.set(x, baseY + ry, z, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // Stepped Asymmetrical Slanted Roof with overhanging Watchstone eaves & pale oak beam rafters
  for (let lx = -6; lx <= 6; lx++) {
    const roofY = baseY + 5 + Math.floor((lx + 6) * 0.48);
    for (let lz = -6; lz <= 6; lz++) {
      const isTrim = lx === -6 || lx === 6 || lz === -6 || lz === 6;
      batch.set(ox + lx, roofY, oz + lz, isTrim ? "watchstone" : "pallidstone", isTrim ? P.watchstone : P.pallidstone);
      // Gable walls underneath slanted roof
      if ((lz === -5 || lz === 5) && lx >= -5 && lx <= 5) {
        for (let gy = baseY + 6; gy < roofY; gy++) {
          batch.set(ox + lx, gy, oz + lz, lx === 0 && gy === baseY + 7 ? "pellucidite" : "pallidstone", lx === 0 && gy === baseY + 7 ? P.pellucidite : P.pallidstone);
        }
      }
      // Interior pale oak rafters every 3 blocks
      if ((lz === -2 || lz === 2) && lx >= -4 && lx <= 4) {
        batch.set(ox + lx, roofY - 1, oz + lz, "palePlanks", P.palePlanks);
      }
    }
  }

  // Tall Stone Hearth Chimney rising along the East wall (ox + 5, oz - 2)
  for (let ry = 1; ry <= 12; ry++) {
    batch.set(ox + 5, baseY + ry, oz - 2, ry % 3 === 0 ? "watchstone" : "pallidstone", ry % 3 === 0 ? P.watchstone : P.pallidstone);
    batch.set(ox + 6, baseY + ry, oz - 2, ry === 12 ? "watchstone" : "pallidstone", ry === 12 ? P.watchstone : P.pallidstone);
  }
  batch.set(ox + 5, baseY + 13, oz - 2, "quartzSlabBottom", P.quartzSlabBottom);

  // Interior Cartographer Study: bookshelves, desk, pale oak chair, recessed alcove
  batch.fillBox(ox - 4, baseY + 1, oz - 4, ox - 2, baseY + 3, oz - 4, "bookshelf", P.bookshelf);
  batch.set(ox + 2, baseY + 1, oz - 3, "paleFence", P.paleFence);
  batch.set(ox + 2, baseY + 2, oz - 3, "quartzSlabBottom", P.quartzSlabBottom);
  batch.set(ox + 3, baseY + 1, oz - 3, "paleStairsW", P.paleStairsW);
  batch.set(ox - 4, baseY + 1, oz - 2, "craftingTable", P.craftingTable);
  batch.set(ox, baseY + 4, oz, "hangingLantern", P.hangingLantern);
  batch.set(ox, baseY + 3, oz, "light8", P.light8);

  // Recessed NW Study Alcove -> Lore Book #1 ("Before the Black") mounted on North wall (facing South = 3)
  batch.set(ox, baseY + 2, oz - 5, "watchstone", P.watchstone); // Solid backing block guaranteed!
  batch.set(ox, baseY + 2, oz - 4, "air", P.air);
  batch.addFramedLoreBook(ox, baseY + 2, oz - 4, 3, "before_the_black");

  // South Porch + Recessed Doorway + Selective Shunstone Stoop Bumper
  batch.fillBox(ox - 1, baseY + 1, oz + 5, ox + 1, baseY + 3, oz + 5, "air", P.air);
  batch.set(ox, baseY + 4, oz + 5, "watchstone", P.watchstone);
  batch.fillBox(ox - 2, baseY, oz + 6, ox + 2, baseY, oz + 6, "pallidstone", P.pallidstone);
  batch.set(ox, baseY, oz + 6, "ocularite", P.ocularite);
  batch.set(ox - 2, baseY + 1, oz + 6, "shunstone", P.shunstone);
  batch.set(ox + 2, baseY + 1, oz + 6, "paleFence", P.paleFence);
  batch.set(ox + 2, baseY + 2, oz + 6, "lantern", P.lantern);
}

/**
 * 2. NE — The Twin-Pillar Watchman's Hall (Upgraded 13x9 + colonnaded porch + interior nave + Lore Book #2)
 */
function stampHouse2(batch, ox, baseY, oz, P) {
  stampFoundation(batch, ox - 6, oz - 4, ox + 6, oz + 5, baseY, P);
  batch.fillBox(ox - 6, baseY, oz - 4, ox + 6, baseY, oz + 5, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 4, baseY, oz, ox + 4, baseY, oz, "ocularite", P.ocularite);
  batch.fillBox(ox - 5, baseY + 1, oz - 3, ox + 5, baseY + 6, oz + 3, "air", P.air);

  // Main Hall Walls (height 6) with Watchstone plinths, corner pilasters & clerestory Pellucidite bands
  for (let x = ox - 6; x <= ox + 6; x++) {
    for (let z = oz - 4; z <= oz + 3; z++) {
      const onEdge = x === ox - 6 || x === ox + 6 || z === oz - 4 || z === oz + 3;
      if (!onEdge) continue;
      const isCorner = (x === ox - 6 || x === ox + 6) && (z === oz - 4 || z === oz + 3);
      const isPilaster = (x === ox - 3 || x === ox + 3) && (z === oz - 4 || z === oz + 3);
      for (let ry = 1; ry <= 6; ry++) {
        const isClerestory = ry === 4 && ((x - ox) % 2 === 0 || (z - oz) % 2 === 0);
        if (isCorner || isPilaster || ry === 6) {
          batch.set(x, baseY + ry, z, "watchstone", P.watchstone);
        } else if (isClerestory) {
          batch.set(x, baseY + ry, z, "pellucidite", P.pellucidite);
        } else {
          batch.set(x, baseY + ry, z, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // Vaulted Crenellated Roof with raised central Watchstone lantern ridge
  batch.fillBox(ox - 6, baseY + 7, oz - 4, ox + 6, baseY + 7, oz + 5, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 4, baseY + 8, oz - 2, ox + 4, baseY + 8, oz + 1, "watchstone", P.watchstone);
  batch.fillBox(ox - 3, baseY + 8, oz - 1, ox + 3, baseY + 8, oz, "pellucidite", P.pellucidite);
  for (let x = ox - 6; x <= ox + 6; x++) {
    for (let z = oz - 4; z <= oz + 5; z++) {
      const onRim = x === ox - 6 || x === ox + 6 || z === oz - 4 || z === oz + 5;
      if (onRim && ((x + z) & 1) === 0) {
        batch.set(x, baseY + 8, z, "watchstone", P.watchstone);
      }
    }
  }

  // Colonnaded Front Portico (4 tall carved columns along South face oz + 5)
  for (const cxOff of [-5, -2, 2, 5]) {
    for (let ry = 1; ry <= 6; ry++) {
      const isCap = ry === 1 || ry === 6;
      batch.set(ox + cxOff, baseY + ry, oz + 5, isCap ? "watchstone" : "pallidstone", isCap ? P.watchstone : P.pallidstone);
    }
  }

  // Interior Hall Furnishing: pale benches, bookshelves, twin rear Shunstone corner hazards
  batch.fillBox(ox - 4, baseY + 1, oz + 1, ox - 2, baseY + 1, oz + 1, "paleStairsS", P.paleStairsS);
  batch.fillBox(ox + 2, baseY + 1, oz + 1, ox + 4, baseY + 1, oz + 1, "paleStairsS", P.paleStairsS);
  batch.fillBox(ox - 5, baseY + 1, oz - 2, ox - 5, baseY + 3, oz, "bookshelf", P.bookshelf);
  batch.set(ox - 5, baseY + 1, oz - 3, "shunstone", P.shunstone);
  batch.set(ox + 5, baseY + 1, oz - 3, "shunstone", P.shunstone);
  batch.set(ox, baseY + 5, oz, "light8", P.light8);

  // Recessed Rear Wall Shrine -> Lore Book #2 ("The Hollow Gaze") mounted on North wall (facing South = 3)
  batch.fillBox(ox - 1, baseY + 1, oz - 3, ox + 1, baseY + 1, oz - 3, "watchstone", P.watchstone);
  batch.set(ox, baseY + 2, oz - 4, "watchstone", P.watchstone); // Solid backing block
  batch.set(ox, baseY + 2, oz - 3, "air", P.air);
  batch.addFramedLoreBook(ox, baseY + 2, oz - 3, 3, "the_hollow_gaze");
  batch.set(ox, baseY + 3, oz - 3, "light8", P.light8);

  // Wide grand front entrance
  batch.fillBox(ox - 1, baseY + 1, oz + 3, ox + 1, baseY + 4, oz + 3, "air", P.air);
  batch.set(ox, baseY + 5, oz + 3, "pellucidite", P.pellucidite);
}

/**
 * 3. SW — The Domed Apothecary Sanctuary (Upgraded circular r=6.5 + exterior buttresses + Lore Book #3)
 */
function stampHouse3(batch, ox, baseY, oz, P) {
  for (let dx = -6; dx <= 6; dx++) {
    for (let dz = -6; dz <= 6; dz++) {
      const d = Math.hypot(dx, dz);
      if (d > 6.6) continue;
      const x = ox + dx;
      const z = oz + dz;

      for (let y = 1; y < baseY; y++) {
        batch.set(x, y, z, "pallidstone", P.pallidstone);
      }
      batch.set(
        x,
        baseY,
        z,
        d <= 3.6 && d >= 2.4 ? "ocularite" : d <= 1.5 ? "watchstone" : "pallidstone",
        d <= 3.6 && d >= 2.4 ? P.ocularite : d <= 1.5 ? P.watchstone : P.pallidstone
      );

      if (d < 5.1) {
        batch.fillBox(x, baseY + 1, z, x, baseY + 9, z, "air", P.air);
      }

      // Circular Sanctuary Wall (relY = 1..5) with ribbed buttresses
      if (d >= 5.1 && d <= 6.3) {
        const isButtress = Math.abs(dx) <= 1 || Math.abs(dz) <= 1;
        for (let ry = 1; ry <= 5; ry++) {
          const isWin = (ry === 2 || ry === 3) && Math.abs(Math.abs(dx) - Math.abs(dz)) <= 1;
          if (ry === 1 || ry === 5 || (isButtress && ry === 3)) {
            batch.set(x, baseY + ry, z, "watchstone", P.watchstone);
          } else if (isWin) {
            batch.set(x, baseY + ry, z, "pellucidite", P.pellucidite);
          } else {
            batch.set(x, baseY + ry, z, "pallidstone", P.pallidstone);
          }
        }
      }

      // Stepped Ribbed Dome (relY = 6..10) with Pellucidite Oculus Crown
      if (d >= 4.2 && d <= 5.8) batch.set(x, baseY + 6, z, "pallidstone", P.pallidstone);
      if (d >= 3.0 && d <= 4.6) batch.set(x, baseY + 7, z, (Math.abs(dx) <= 1 || Math.abs(dz) <= 1) ? "watchstone" : "pallidstone", (Math.abs(dx) <= 1 || Math.abs(dz) <= 1) ? P.watchstone : P.pallidstone);
      if (d >= 1.8 && d <= 3.3) batch.set(x, baseY + 8, z, "pellucidite", P.pellucidite);
      if (d <= 2.0) batch.set(x, baseY + 9, z, d <= 1.0 ? "pellucidite" : "watchstone", d <= 1.0 ? P.pellucidite : P.watchstone);
      if (d <= 0.8) batch.set(x, baseY + 10, z, "watchstone", P.watchstone);
    }
  }

  // Arched North Doorway (facing Plaza)
  batch.fillBox(ox - 1, baseY + 1, oz - 6, ox + 1, baseY + 3, oz - 4, "air", P.air);
  batch.set(ox, baseY + 4, oz - 6, "watchstone", P.watchstone);
  batch.set(ox - 2, baseY + 1, oz - 6, "watchstone", P.watchstone);
  batch.set(ox + 2, baseY + 1, oz - 6, "watchstone", P.watchstone);

  // Central Shunstone Repelling Plinth + Hanging Crystal Lantern
  batch.set(ox, baseY + 1, oz, "shunstone", P.shunstone);
  batch.set(ox, baseY + 2, oz, "watchstone", P.watchstone);
  batch.set(ox, baseY + 3, oz, "pellucidite", P.pellucidite);
  batch.set(ox, baseY + 7, oz, "light8", P.light8);

  // Interior Apothecary Counters (East & West sides) + Recessed South Nook w/ Lore Book #3 ("Doom's Crucible")
  batch.fillBox(ox - 4, baseY + 1, oz - 1, ox - 4, baseY + 2, oz + 1, "bookshelf", P.bookshelf);
  batch.fillBox(ox + 4, baseY + 1, oz - 1, ox + 4, baseY + 1, oz + 1, "palePlanks", P.palePlanks);
  batch.set(ox + 4, baseY + 2, oz, "lantern", P.lantern);

  // South Wall Backing guaranteed solid at oz + 5 -> Glow Frame facing North (2) at oz + 4!
  batch.set(ox, baseY + 2, oz + 5, "watchstone", P.watchstone);
  batch.set(ox, baseY + 2, oz + 4, "air", P.air);
  batch.addFramedLoreBook(ox, baseY + 2, oz + 4, 2, "dooms_crucible");
}

/**
 * 4. SE — The Split-Level Loom & Study House (Upgraded 9x11, 2.5 stories + overhanging loft + Lore Book #4)
 */
function stampHouse4(batch, ox, baseY, oz, P) {
  stampFoundation(batch, ox - 4, oz - 5, ox + 5, oz + 5, baseY, P);
  batch.fillBox(ox - 4, baseY, oz - 5, ox + 5, baseY, oz + 5, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 1, baseY, oz - 3, ox + 1, baseY, oz + 3, "ocularite", P.ocularite);
  batch.fillBox(ox - 3, baseY + 1, oz - 4, ox + 2, baseY + 10, oz + 4, "air", P.air);

  // Ground Floor Walls (ox-4..ox+3, oz-5..oz+5, relY = 1..5)
  for (let x = ox - 4; x <= ox + 3; x++) {
    for (let z = oz - 5; z <= oz + 5; z++) {
      const onEdge = x === ox - 4 || x === ox + 3 || z === oz - 5 || z === oz + 5;
      if (!onEdge) continue;
      const isCorner = (x === ox - 4 || x === ox + 3) && (z === oz - 5 || z === oz + 5);
      for (let ry = 1; ry <= 5; ry++) {
        if (ry === 5 || isCorner) {
          batch.set(x, baseY + ry, z, "watchstone", P.watchstone);
        } else if ((ry === 2 || ry === 3) && (x === ox - 1 || z === oz)) {
          batch.set(x, baseY + ry, z, "pellucidite", P.pellucidite);
        } else {
          batch.set(x, baseY + ry, z, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // Overhanging Upper Study Floor (relY = 6..10, expands 1 block West to ox-5 for dramatic architectural overhang!)
  batch.fillBox(ox - 5, baseY + 5, oz - 5, ox + 3, baseY + 5, oz + 5, "palePlanks", P.palePlanks);
  batch.fillBox(ox - 4, baseY + 6, oz - 4, ox + 2, baseY + 9, oz + 4, "air", P.air);
  for (let x = ox - 5; x <= ox + 3; x++) {
    for (let z = oz - 5; z <= oz + 5; z++) {
      const onEdge = x === ox - 5 || x === ox + 3 || z === oz - 5 || z === oz + 5;
      if (!onEdge) continue;
      const isCorner = (x === ox - 5 || x === ox + 3) && (z === oz - 5 || z === oz + 5);
      for (let ry = 6; ry <= 9; ry++) {
        if (isCorner) {
          batch.set(x, baseY + ry, z, "watchstone", P.watchstone);
        } else if ((ry === 7 || ry === 8) && (Math.abs(x - (ox - 1)) <= 1 || Math.abs(z - oz) <= 1)) {
          batch.set(x, baseY + ry, z, "pellucidite", P.pellucidite);
        } else {
          batch.set(x, baseY + ry, z, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // Stepped Gabled Roof Cap (relY = 10..12)
  batch.fillBox(ox - 5, baseY + 10, oz - 5, ox + 3, baseY + 10, oz + 5, "watchstone", P.watchstone);
  batch.fillBox(ox - 4, baseY + 11, oz - 4, ox + 2, baseY + 11, oz + 4, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 2, baseY + 12, oz - 3, ox, baseY + 12, oz + 3, "watchstone", P.watchstone);

  // Doors + Exterior Staircase up East Side (ox + 4..ox + 5) to Cantilevered Balcony w/ Railings & Shunstone Hazard
  batch.fillBox(ox - 1, baseY + 1, oz - 5, ox + 1, baseY + 3, oz - 5, "air", P.air);
  batch.fillBox(ox + 3, baseY + 6, oz - 1, ox + 3, baseY + 8, oz + 1, "air", P.air);
  for (let step = 0; step < 5; step++) {
    const sy = baseY + 1 + step;
    const sz = oz - 4 + step;
    batch.set(ox + 4, sy, sz, step === 2 ? "ocularite" : "pallidstone", step === 2 ? P.ocularite : P.pallidstone);
    batch.set(ox + 5, sy, sz, "pallidstone", P.pallidstone);
  }
  batch.fillBox(ox + 4, baseY + 5, oz + 1, ox + 5, baseY + 5, oz + 4, "watchstone", P.watchstone);
  batch.fillBox(ox + 5, baseY + 6, oz + 1, ox + 5, baseY + 6, oz + 3, "paleFence", P.paleFence);
  batch.set(ox + 5, baseY + 6, oz + 4, "shunstone", P.shunstone); // Tactical balcony hazard

  // Interior Ground Loom Frame + Upper Study Loft w/ Lore Book #4 ("The Bent Spire")
  batch.fillBox(ox - 3, baseY + 1, oz + 3, ox + 1, baseY + 1, oz + 3, "palePlanks", P.palePlanks);
  batch.set(ox - 3, baseY + 2, oz + 3, "paleFence", P.paleFence);
  batch.set(ox + 1, baseY + 2, oz + 3, "paleFence", P.paleFence);
  batch.set(ox - 1, baseY + 3, oz, "light8", P.light8);

  // Upper Loft Study: Bookshelves + Lore Book #4 mounted on West wall (ox - 5, facing East = 5)
  batch.fillBox(ox - 4, baseY + 6, oz - 3, ox - 4, baseY + 8, oz - 2, "bookshelf", P.bookshelf);
  batch.fillBox(ox - 4, baseY + 6, oz + 2, ox - 4, baseY + 8, oz + 3, "bookshelf", P.bookshelf);
  batch.set(ox - 5, baseY + 7, oz, "watchstone", P.watchstone); // Solid backing guaranteed
  batch.set(ox - 4, baseY + 7, oz, "air", P.air);
  batch.addFramedLoreBook(ox - 4, baseY + 7, oz, 5, "the_bent_spire");
  batch.set(ox - 2, baseY + 8, oz, "light8", P.light8);
}

/**
 * 5. NORTH (BIGGEST STRUCTURE) — Chapel of the Borrowed Light (17x23 Church, 22-block Steeple,
 *    Pellucidite Rose Window, Pews, Sanctuary Dais, Randomized Diamond/Food/Block Loot Barrel & Lore Book #5!)
 */
function stampChurch(batch, ox, baseY, oz, seed, P) {
  // Footprint: x in [ox-8..ox+8], z in [oz-11..oz+11] (faces South toward plaza at oz+11)
  stampFoundation(batch, ox - 8, oz - 11, ox + 8, oz + 11, baseY, P);

  // Main Sanctuary Floor + Central Ocularite Nave Aisle
  batch.fillBox(ox - 7, baseY, oz - 10, ox + 7, baseY, oz + 10, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 1, baseY, oz - 6, ox + 1, baseY, oz + 11, "ocularite", P.ocularite);
  batch.fillBox(ox - 6, baseY + 1, oz - 9, ox + 6, baseY + 12, oz + 9, "air", P.air);

  // Outer Nave Walls (x = +-7, z = -10..+9, height 9) + Exterior Buttresses (x = +-8)
  for (let z = oz - 10; z <= oz + 9; z++) {
    const relZ = z - oz;
    const isButtressZ = relZ === -10 || relZ === -6 || relZ === -2 || relZ === 2 || relZ === 6 || relZ === 9;
    const isLancetZ = relZ === -8 || relZ === -4 || relZ === 0 || relZ === 4;

    for (const side of [-1, 1]) {
      const wx = ox + side * 7;
      for (let ry = 1; ry <= 9; ry++) {
        if (isButtressZ) {
          batch.set(wx, baseY + ry, z, ry === 1 || ry === 5 || ry === 9 ? "watchstone" : "pallidstone", ry === 1 || ry === 5 || ry === 9 ? P.watchstone : P.pallidstone);
          if (ry <= 7) {
            batch.set(ox + side * 8, baseY + ry, z, ry === 1 || ry === 7 ? "watchstone" : "pallidstone", ry === 1 || ry === 7 ? P.watchstone : P.pallidstone);
          }
        } else if (isLancetZ && ry >= 3 && ry <= 7) {
          batch.set(wx, baseY + ry, z, "pellucidite", P.pellucidite);
        } else {
          batch.set(wx, baseY + ry, z, ry === 1 || ry === 9 ? "watchstone" : "pallidstone", ry === 1 || ry === 9 ? P.watchstone : P.pallidstone);
        }
      }
    }
  }

  // North Apse Wall (z = oz - 10) & South Facade Wall (z = oz + 9)
  for (let x = ox - 7; x <= ox + 7; x++) {
    const dx = Math.abs(x - ox);
    for (let ry = 1; ry <= 10; ry++) {
      // North wall behind altar: tall glowing Pellucidite sanctuary cross/eye motif
      const isAltarCross = (dx === 0 && ry >= 4 && ry <= 9) || (dx <= 2 && ry === 7);
      batch.set(
        x,
        baseY + ry,
        oz - 10,
        isAltarCross ? "pellucidite" : (dx === 7 || ry === 1 || ry === 10) ? "watchstone" : "pallidstone",
        isAltarCross ? P.pellucidite : (dx === 7 || ry === 1 || ry === 10) ? P.watchstone : P.pallidstone
      );

      // South facade wall: grand doorway + Pellucidite Rose Window (center at ry = 8, dx <= 2)
      const isRose = dx * dx + (ry - 8) * (ry - 8) <= 4;
      batch.set(
        x,
        baseY + ry,
        oz + 9,
        isRose ? "pellucidite" : (dx === 7 || dx === 3 || ry === 1 || ry === 10) ? "watchstone" : "pallidstone",
        isRose ? P.pellucidite : (dx === 7 || dx === 3 || ry === 1 || ry === 10) ? P.watchstone : P.pallidstone
      );
    }
  }

  // Vaulted Cathedral Pitched Roof (relY = 10..15)
  for (let tier = 0; tier <= 5; tier++) {
    const halfW = 7 - tier;
    const ry = baseY + 10 + tier;
    for (let z = oz - 11; z <= oz + 10; z++) {
      const isGable = z === oz - 10 || z === oz + 9;
      if (isGable) {
        for (let x = ox - halfW; x <= ox + halfW; x++) {
          batch.set(x, ry, z, Math.abs(x - ox) === halfW ? "watchstone" : "pallidstone", Math.abs(x - ox) === halfW ? P.watchstone : P.pallidstone);
        }
      } else {
        batch.set(ox - halfW, ry, z, tier === 5 || z === oz - 11 || z === oz + 10 ? "watchstone" : "pallidstone", tier === 5 || z === oz - 11 || z === oz + 10 ? P.watchstone : P.pallidstone);
        batch.set(ox + halfW, ry, z, tier === 5 || z === oz - 11 || z === oz + 10 ? "watchstone" : "pallidstone", tier === 5 || z === oz - 11 || z === oz + 10 ? P.watchstone : P.pallidstone);
        if (tier === 5) {
          batch.fillBox(ox - halfW, ry, z, ox + halfW, ry, z, "watchstone", P.watchstone);
        }
      }
    }
  }

  // Soaring 22-Block Front Bell-Belfry Steeple rising over the South Entrance (oz + 6 .. oz + 10, relY = 11..22)
  for (let ry = 11; ry <= 20; ry++) {
    const y = baseY + ry;
    const isBelfryOpen = ry >= 16 && ry <= 18;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const onRim = Math.abs(dx) === 2 || Math.abs(dz) === 2;
        const isCorner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
        if (!onRim) {
          if (ry === 17 && dx === 0 && dz === 0) {
            batch.set(ox, y, oz + 8, "pellucidite", P.pellucidite);
          } else {
            batch.set(ox + dx, y, oz + 8 + dz, "air", P.air);
          }
          continue;
        }
        if (isBelfryOpen && !isCorner) {
          batch.set(ox + dx, y, oz + 8 + dz, "air", P.air);
        } else {
          batch.set(ox + dx, y, oz + 8 + dz, isCorner || ry === 20 ? "watchstone" : "pallidstone", isCorner || ry === 20 ? P.watchstone : P.pallidstone);
        }
      }
    }
  }
  // Steeple Spire Cap (relY = 21..23)
  batch.fillBox(ox - 1, baseY + 21, oz + 7, ox + 1, baseY + 21, oz + 9, "watchstone", P.watchstone);
  batch.set(ox, baseY + 22, oz + 8, "pellucidite", P.pellucidite);
  batch.set(ox, baseY + 23, oz + 8, "watchstone", P.watchstone);
  batch.set(ox, baseY + 18, oz + 8, "light11", P.light11);

  // Grand Stepped South Entry Portico (carves 3x5 archway cleanly)
  batch.fillBox(ox - 1, baseY + 1, oz + 9, ox + 1, baseY + 4, oz + 11, "air", P.air);
  batch.fillBox(ox - 3, baseY, oz + 10, ox + 3, baseY, oz + 11, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 1, baseY, oz + 10, ox + 1, baseY, oz + 11, "ocularite", P.ocularite);
  for (const side of [-2, 2]) {
    for (let ry = 1; ry <= 5; ry++) {
      batch.set(ox + side, baseY + ry, oz + 10, ry === 1 || ry === 5 ? "watchstone" : "pallidstone", ry === 1 || ry === 5 ? P.watchstone : P.pallidstone);
    }
  }
  batch.fillBox(ox - 2, baseY + 5, oz + 10, ox + 2, baseY + 5, oz + 10, "watchstone", P.watchstone);
  batch.set(ox, baseY + 4, oz + 10, "light11", P.light11);

  // 4 Rows of Pale Oak Cathedral Pews flanking the central Ocularite aisle (z = oz - 2 .. oz + 5)
  for (const pewZ of [oz + 5, oz + 3, oz + 1, oz - 1]) {
    for (let px = ox - 5; px <= ox - 3; px++) {
      batch.set(px, baseY + 1, pewZ, "paleStairsS", P.paleStairsS);
    }
    for (let px = ox + 3; px <= ox + 5; px++) {
      batch.set(px, baseY + 1, pewZ, "paleStairsS", P.paleStairsS);
    }
  }

  // Selective Side-Chapel Shunstone Confession Bumpers (out of the main aisle so navigation stays clean)
  batch.set(ox - 6, baseY + 1, oz + 2, "shunstone", P.shunstone);
  batch.set(ox + 6, baseY + 1, oz + 2, "shunstone", P.shunstone);

  // Raised 2-Step Sanctuary Altar Dais (z = oz - 9 .. oz - 4)
  batch.fillBox(ox - 6, baseY + 1, oz - 9, ox + 6, baseY + 1, oz - 4, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 4, baseY + 2, oz - 9, ox + 4, baseY + 2, oz - 6, "watchstone", P.watchstone);
  batch.fillBox(ox - 1, baseY + 2, oz - 7, ox + 1, baseY + 2, oz - 6, "ocularite", P.ocularite);

  // Carved Sanctuary Altar Table (z = oz - 7)
  batch.fillBox(ox - 1, baseY + 3, oz - 7, ox + 1, baseY + 3, oz - 7, "watchstone", P.watchstone);
  batch.set(ox - 2, baseY + 3, oz - 7, "paleFence", P.paleFence);
  batch.set(ox - 2, baseY + 4, oz - 7, "lantern", P.lantern);
  batch.set(ox + 2, baseY + 3, oz - 7, "paleFence", P.paleFence);
  batch.set(ox + 2, baseY + 4, oz - 7, "lantern", P.lantern);

  // RANDOMIZED HIGH-TIER LOOT BARREL inside the Sanctuary (East side of altar, facing South = 3)
  batch.addChurchLootBarrel(ox + 3, baseY + 3, oz - 8, 3, seed);
  batch.set(ox + 3, baseY + 4, oz - 8, "light8", P.light8);

  // Recessed Vestry Reliquary behind/beside Altar (West side, ox - 3, oz - 9) -> Lore Book #5 ("The Last Rite")
  batch.set(ox - 3, baseY + 4, oz - 10, "watchstone", P.watchstone); // Solid backing guaranteed
  batch.set(ox - 3, baseY + 4, oz - 9, "air", P.air);
  batch.addFramedLoreBook(ox - 3, baseY + 4, oz - 9, 3, "the_last_rite");
  batch.set(ox - 3, baseY + 5, oz - 9, "light8", P.light8);

  // Warm ceremonial sanctuary & nave lighting
  batch.set(ox, baseY + 6, oz - 6, "light11", P.light11);
  batch.set(ox, baseY + 7, oz + 2, "light8", P.light8);
}

/**
 * 6. SOUTH (NEW STRUCTURE) — The Village Watchtower (9x9 flared base, 24-block tall lookout spire,
 *    walkable interior spiral climb, cantilevered Observation Deck & Lore Book #6!)
 */
function stampWatchtower(batch, ox, baseY, oz, P) {
  stampFoundation(batch, ox - 4, oz - 4, ox + 4, oz + 4, baseY, P);
  batch.fillBox(ox - 4, baseY, oz - 4, ox + 4, baseY, oz + 4, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 1, baseY, oz - 1, ox + 1, baseY, oz + 1, "ocularite", P.ocularite);

  // Flared Base Skirt (relY = 1..3, 9x9 outer, 5x5 inner)
  for (let ry = 1; ry <= 3; ry++) {
    for (let dx = -4; dx <= 4; dx++) {
      for (let dz = -4; dz <= 4; dz++) {
        const onOuter = Math.abs(dx) === 4 || Math.abs(dz) === 4;
        const onInner = Math.abs(dx) === 3 || Math.abs(dz) === 3;
        if (onOuter && ry <= 2) {
          batch.set(ox + dx, baseY + ry, oz + dz, (Math.abs(dx) === 4 && Math.abs(dz) === 4) ? "watchstone" : "pallidstone", (Math.abs(dx) === 4 && Math.abs(dz) === 4) ? P.watchstone : P.pallidstone);
        } else if (onInner) {
          batch.set(ox + dx, baseY + ry, oz + dz, (Math.abs(dx) === 3 && Math.abs(dz) === 3) ? "watchstone" : "pallidstone", (Math.abs(dx) === 3 && Math.abs(dz) === 3) ? P.watchstone : P.pallidstone);
        } else {
          batch.set(ox + dx, baseY + ry, oz + dz, "air", P.air);
        }
      }
    }
  }

  // Main Slim Lookout Shaft (relY = 4..16, 7x7 outer, 5x5 hollow interior)
  for (let ry = 4; ry <= 16; ry++) {
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const onWall = Math.abs(dx) === 3 || Math.abs(dz) === 3;
        if (!onWall) {
          batch.set(ox + dx, baseY + ry, oz + dz, "air", P.air);
          continue;
        }
        const isCorner = Math.abs(dx) === 3 && Math.abs(dz) === 3;
        const isSlit = (dx === 0 || dz === 0) && (ry === 7 || ry === 8 || ry === 12 || ry === 13);
        const isBand = ry === 10 || ry === 16;
        if (isCorner || isBand) {
          batch.set(ox + dx, baseY + ry, oz + dz, "watchstone", P.watchstone);
        } else if (isSlit) {
          batch.set(ox + dx, baseY + ry, oz + dz, "pellucidite", P.pellucidite);
        } else {
          batch.set(ox + dx, baseY + ry, oz + dz, "pallidstone", P.pallidstone);
        }
      }
    }
  }

  // North Entry Archway (facing Village Plaza at oz - 4 .. oz - 3)
  batch.fillBox(ox - 1, baseY + 1, oz - 4, ox + 1, baseY + 3, oz - 3, "air", P.air);
  batch.set(ox, baseY + 4, oz - 3, "watchstone", P.watchstone);
  batch.set(ox, baseY, oz - 4, "ocularite", P.ocularite);

  // Walkable Interior Perimeter Spiral Staircase hugging inner walls (relY = 1..16)
  // Path walks clockwise around the 5x5 interior perimeter (2-block wide corners, 100% clear headroom!)
  const ringCoords = [
    [2, -2], [2, -1], [2, 0], [2, 1], [2, 2],
    [1, 2], [0, 2], [-1, 2], [-2, 2],
    [-2, 1], [-2, 0], [-2, -1], [-2, -2],
    [-1, -2], [0, -2], [1, -2]
  ];
  for (let s = 1; s <= 16; s++) {
    const [rdx, rdz] = ringCoords[(s - 1) % ringCoords.length];
    const [ndX, ndZ] = ringCoords[s % ringCoords.length];
    const sy = baseY + s;
    const isLit = s % 4 === 0;
    batch.set(ox + rdx, sy, oz + rdz, isLit ? "ocularite" : "pallidstone", isLit ? P.ocularite : P.pallidstone);
    // Double-step landing support for effortless low-gravity walking
    batch.set(ox + ndX, sy, oz + ndZ, "palePlanks", P.palePlanks);
  }
  // Subtle Shunstone bumper tucked in the center shaft pillar at mid-height (relY = 9)
  batch.set(ox, baseY + 9, oz, "shunstone", P.shunstone);

  // Cantilevered Observation Deck (relY = 17, 9x9 wide with Watchstone corbels & stairwell cutout!)
  const deckY = baseY + 17;
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) {
      // Leave clean 2x2 stairwell cutout right over step 16 ([1, -2] / [2, -2])!
      if (dx >= 1 && dx <= 2 && dz >= -2 && dz <= -1) {
        batch.set(ox + dx, deckY, oz + dz, "air", P.air);
        continue;
      }
      const onRim = Math.abs(dx) === 4 || Math.abs(dz) === 4;
      const isCenter = Math.abs(dx) <= 1 && Math.abs(dz) <= 1;
      batch.set(
        ox + dx,
        deckY,
        oz + dz,
        onRim ? "watchstone" : isCenter ? "ocularite" : "pallidstone",
        onRim ? P.watchstone : isCenter ? P.ocularite : P.pallidstone
      );
      // Clear full lookout deck headroom (relY = 18..21)
      batch.fillBox(ox + dx, deckY + 1, oz + dz, ox + dx, deckY + 4, oz + dz, "air", P.air);
    }
  }

  // Battlement Railings + 4 Corner Canopy Pillars (relY = 18..21)
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) {
      const onRim = Math.abs(dx) === 4 || Math.abs(dz) === 4;
      if (!onRim) continue;
      const isCorner = Math.abs(dx) === 4 && Math.abs(dz) === 4;
      if (isCorner) {
        for (let ry = 1; ry <= 4; ry++) {
          batch.set(ox + dx, deckY + ry, oz + dz, ry === 1 || ry === 4 ? "watchstone" : "pallidstone", ry === 1 || ry === 4 ? P.watchstone : P.pallidstone);
        }
      } else if (((dx + dz) & 1) === 0) {
        batch.set(ox + dx, deckY + 1, oz + dz, "pallidstone", P.pallidstone);
      } else {
        batch.set(ox + dx, deckY + 1, oz + dz, "paleFence", P.paleFence);
      }
    }
  }

  // Pitched Watchtower Roof Canopy + Glowing Pellucidite Lookout Brazier (relY = 22..24)
  batch.fillBox(ox - 4, deckY + 5, oz - 4, ox + 4, deckY + 5, oz + 4, "watchstone", P.watchstone);
  batch.fillBox(ox - 3, deckY + 6, oz - 3, ox + 3, deckY + 6, oz + 3, "pallidstone", P.pallidstone);
  batch.fillBox(ox - 1, deckY + 7, oz - 1, ox + 1, deckY + 7, oz + 1, "watchstone", P.watchstone);
  batch.set(ox, deckY + 8, oz, "pellucidite", P.pellucidite);
  batch.set(ox, deckY + 3, oz, "light11", P.light11);

  // Central Lookout Pillar + Lore Book #6 ("Watchman's Log") mounted cleanly on South side facing North (2)
  batch.set(ox - 2, deckY + 1, oz + 2, "watchstone", P.watchstone);
  batch.set(ox - 2, deckY + 2, oz + 2, "watchstone", P.watchstone);
  batch.set(ox - 2, deckY + 2, oz + 1, "air", P.air);
  batch.addFramedLoreBook(ox - 2, deckY + 2, oz + 1, 2, "watchmans_log");
}

export function stampVillageInChunk(cx, cz, layout, batch) {
  const V = layout.village;
  if (!chunkIntersectsBounds(cx, cz, V.bounds)) return;

  const P = getStructurePalette();
  const vx = V.x;
  const vz = V.z;
  const baseY = V.baseY;

  // 1. Grand Octagonal Town Square (radius 8) + Canopied Dry Well + Clue Sign #3
  for (let dx = -8; dx <= 8; dx++) {
    for (let dz = -8; dz <= 8; dz++) {
      const d = Math.hypot(dx, dz);
      if (d > 8.4) continue;
      const x = vx + dx;
      const z = vz + dz;
      if (!batch.inChunk(x, z)) continue;

      for (let y = 1; y < baseY; y++) {
        batch.set(x, y, z, "pallidstone", P.pallidstone);
      }
      batch.fillBox(x, baseY + 1, z, x, baseY + 7, z, "air", P.air);

      if (d >= 7.2) {
        batch.set(x, baseY, z, "watchstone", P.watchstone);
      } else if (Math.abs(dx) <= 1 || Math.abs(dz) <= 1) {
        batch.set(x, baseY, z, (Math.abs(dx + dz) % 2 === 0) ? "ocularite" : "pallidstone", (Math.abs(dx + dz) % 2 === 0) ? P.ocularite : P.pallidstone);
      } else if (Math.abs(d - 4.5) <= 0.6) {
        batch.set(x, baseY, z, "pellucidite", P.pellucidite);
      } else {
        batch.set(x, baseY, z, "pallidstone", P.pallidstone);
      }
    }
  }

  // Ornate Canopied Dry Well Centerpiece
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const isCenter = dx === 0 && dz === 0;
      batch.set(vx + dx, baseY + 1, vz + dz, isCenter ? "pellucidite" : "watchstone", isCenter ? P.pellucidite : P.watchstone);
    }
  }
  for (const [pdx, pdz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    batch.set(vx + pdx, baseY + 2, vz + pdz, "paleFence", P.paleFence);
    batch.set(vx + pdx, baseY + 3, vz + pdz, "paleFence", P.paleFence);
  }
  batch.fillBox(vx - 1, baseY + 4, vz - 1, vx + 1, baseY + 4, vz + 1, "watchstone", P.watchstone);
  batch.set(vx, baseY + 5, vz, "pellucidite", P.pellucidite);
  batch.set(vx, baseY + 3, vz, "hangingLantern", P.hangingLantern);
  batch.set(vx, baseY + 2, vz, "light11", P.light11);

  // Subtle low street lantern bollards at the 4 diagonal corners of the Town Square
  for (const [bxOff, bzOff] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) {
    batch.set(vx + bxOff, baseY + 1, vz + bzOff, "watchstone", P.watchstone);
    batch.set(vx + bxOff, baseY + 2, vz + bzOff, "pellucidite", P.pellucidite);
    batch.set(vx + bxOff, baseY + 3, vz + bzOff, "light8", P.light8);
  }

  // Clue Sign #3 in the Town Square pointing straight toward the Curved Spire
  const clue = layout.clues.village;
  if (batch.inChunk(clue.x, clue.z)) {
    batch.set(clue.x, baseY + 1, clue.z, "watchstone", P.watchstone);
    const rot = getSignFacingRotation(clue.x, clue.z, vx, vz + 8);
    batch.addStandingSign(clue.x, baseY + 2, clue.z, rot, clue.text);
    batch.set(clue.x, baseY + 3, clue.z, "light8", P.light8);
  }

  // 2. Connected Pale Streets linking the Square directly to all 6 structures!
  stampRoadSegment(batch, vx, vz - 8, vx, vz - 14, baseY, P);       // North avenue -> Church
  stampRoadSegment(batch, vx, vz + 8, vx, vz + 20, baseY, P);       // South avenue -> Watchtower
  stampRoadSegment(batch, vx - 7, vz - 5, vx - 20, vz - 8, baseY, P); // NW lane -> House 1
  stampRoadSegment(batch, vx + 7, vz - 5, vx + 20, vz - 9, baseY, P); // NE lane -> House 2
  stampRoadSegment(batch, vx - 7, vz + 5, vx - 19, vz + 8, baseY, P); // SW lane -> House 3
  stampRoadSegment(batch, vx + 7, vz + 5, vx + 19, vz + 9, baseY, P); // SE lane -> House 4

  // 3. Stamp All 6 Distinct, Complex Village Structures (0% overlap!)
  stampHouse1(batch, vx - 20, baseY, vz - 14, P);                  // NW: Cartographer's Cottage (Lore #1)
  stampHouse2(batch, vx + 20, baseY, vz - 14, P);                  // NE: Twin-Pillar Watchman's Hall (Lore #2)
  stampHouse3(batch, vx - 19, baseY, vz + 14, P);                  // SW: Domed Apothecary Sanctuary (Lore #3)
  stampHouse4(batch, vx + 19, baseY, vz + 14, P);                  // SE: Split-Level Loom House (Lore #4)
  stampChurch(batch, vx, baseY, vz - 25, layout.seed, P);          // NORTH: Grand Church + Loot Barrel (Lore #5)
  stampWatchtower(batch, vx, baseY, vz + 24, P);                   // SOUTH: Tall Watchtower (Lore #6)
}
