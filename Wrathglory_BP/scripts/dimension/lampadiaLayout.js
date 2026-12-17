// Deterministic World Layout, Waystone Trail & Bounds Registry for Lampadia (Milestone 5 Phase 2.5 — v0.6.2)
// Guarantees:
//  - Spawn (0, 0) is > 300 blocks from the Tower (355..395)
//  - Empty Village (4 unique houses) is 200..300 blocks from the Tower (220..270)
//  - Grand Floating Citadel is 100..150 blocks from the Tower (118..142) and floats 30 blocks high
//  - Continuous Pale Waystone Trail (every 18 blocks) links Spawn -> Village -> Tower Entrance
//  - Zero overlap between structures or horizon void veils, strictly inside Y = 1..111

import { DOOM_CONFIG } from "../config.js";
import { getLampadiaSeed, getLampadiaSurfaceY, isLampadiaDimension } from "./worldGen.js";

let cachedSeed = null;
let cachedLayout = null;

function hashUnit(n, seed) {
  let h = (Math.imul(n, 374761393) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

export function getCompassDirection(dx, dz) {
  const angle = Math.atan2(dz, dx);
  const deg = ((angle * 180) / Math.PI + 360) % 360;
  if (deg >= 337.5 || deg < 22.5) return "East";
  if (deg < 67.5) return "Southeast";
  if (deg < 112.5) return "South";
  if (deg < 157.5) return "Southwest";
  if (deg < 202.5) return "West";
  if (deg < 247.5) return "Northwest";
  if (deg < 292.5) return "North";
  return "Northeast";
}

export function getCardinalDirection(dx, dz) {
  if (Math.abs(dx) >= Math.abs(dz)) {
    return dx >= 0 ? "east" : "west";
  }
  return dz >= 0 ? "south" : "north";
}

export function getSignFacingRotation(signX, signZ, targetX, targetZ) {
  const dx = targetX - signX;
  const dz = targetZ - signZ;
  const rad = Math.atan2(-dx, dz);
  let rot = Math.round((rad / (Math.PI * 2)) * 16) % 16;
  if (rot < 0) rot += 16;
  return rot;
}

function buildWaystoneSegment(x1, z1, x2, z2, spacing, seed, skipStartDist, skipEndDist) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const totalDist = Math.hypot(dx, dz);
  if (totalDist < skipStartDist + skipEndDist + 10) return { posts: [], steps: [] };

  const ux = dx / totalDist;
  const uz = dz / totalDist;
  const posts = [];
  const steps = [];

  for (let d = skipStartDist; d <= totalDist - skipEndDist; d += spacing) {
    const px = Math.round(x1 + ux * d);
    const pz = Math.round(z1 + uz * d);
    const py = getLampadiaSurfaceY(px, pz, seed);
    posts.push({
      x: px,
      y: py,
      z: pz,
      dirX: ux,
      dirZ: uz,
      bounds: { minX: px - 2, maxX: px + 2, minZ: pz - 2, maxZ: pz + 2 }
    });
  }

  // Sparse Ocularite/Pallidstone stepping tiles between waystones so foot-light tracks the path cleanly
  for (let d = Math.max(4, skipStartDist - 8); d <= totalDist - skipEndDist + 6; d += 5) {
    const sx = Math.round(x1 + ux * d);
    const sz = Math.round(z1 + uz * d);
    const sy = getLampadiaSurfaceY(sx, sz, seed);
    steps.push({ x: sx, y: sy, z: sz });
  }

  return { posts, steps };
}

export function getLampadiaLayout(seed = getLampadiaSeed()) {
  if (cachedLayout && cachedSeed === seed) {
    return cachedLayout;
  }

  const S = DOOM_CONFIG.LAMPADIA.STRUCTURES;

  // 1. Spawn at origin (0, 0)
  const spawnY = getLampadiaSurfaceY(0, 0, seed);

  // 2. Curved Tower: 355..395 blocks away from Spawn (strictly > 300)
  const tAngle = hashUnit(101, seed) * Math.PI * 2;
  const tDist =
    S.TOWER_MIN_DIST_FROM_SPAWN +
    hashUnit(102, seed) * (S.TOWER_MAX_DIST_FROM_SPAWN - S.TOWER_MIN_DIST_FROM_SPAWN);
  const tx = Math.round(Math.cos(tAngle) * tDist);
  const tz = Math.round(Math.sin(tAngle) * tDist);
  const towerBaseY = Math.max(6, Math.min(14, getLampadiaSurfaceY(tx, tz, seed)));

  // 3. Empty Village (4 unique houses): 220..270 blocks from Tower (strictly 200..300)
  const vOffset = (hashUnit(201, seed) - 0.5) * 0.70;
  const vAngle = tAngle + Math.PI + vOffset;
  const vDist =
    S.VILLAGE_MIN_DIST_FROM_TOWER +
    hashUnit(202, seed) * (S.VILLAGE_MAX_DIST_FROM_TOWER - S.VILLAGE_MIN_DIST_FROM_TOWER);
  const vx = Math.round(tx + Math.cos(vAngle) * vDist);
  const vz = Math.round(tz + Math.sin(vAngle) * vDist);
  const villageBaseY = Math.max(6, Math.min(15, getLampadiaSurfaceY(vx, vz, seed)));

  // 4. Grand Floating Citadel ("The Grand Pale Astrolabe"): 118..142 blocks from Tower (strictly 100..150)
  const cSide = hashUnit(301, seed) >= 0.5 ? 1.0 : -1.0;
  const cAngle = tAngle + cSide * (1.15 + hashUnit(302, seed) * 0.30);
  const cDist =
    S.CITADEL_MIN_DIST_FROM_TOWER +
    hashUnit(303, seed) * (S.CITADEL_MAX_DIST_FROM_TOWER - S.CITADEL_MIN_DIST_FROM_TOWER);
  const cx = Math.round(tx + Math.cos(cAngle) * cDist);
  const cz = Math.round(tz + Math.sin(cAngle) * cDist);
  const citadelGroundY = Math.max(6, Math.min(18, getLampadiaSurfaceY(cx, cz, seed)));
  const citadelDeckY = citadelGroundY + S.CITADEL_FLOAT_HEIGHT; // Exact +30 blocks high!

  // Tower entrance faces Village
  const entranceDir = getCardinalDirection(vx - tx, vz - tz);
  const entVec =
    entranceDir === "north"
      ? { fx: 0, fz: -1 }
      : entranceDir === "south"
      ? { fx: 0, fz: 1 }
      : entranceDir === "east"
      ? { fx: 1, fz: 0 }
      : { fx: -1, fz: 0 };
  const towerEntranceOutside = {
    x: tx + entVec.fx * 27,
    y: towerBaseY,
    z: tz + entVec.fz * 27
  };

  // Badrock Death Choice Room suspended at relY = 40..46 inside Tower
  const deathFloorY = towerBaseY + S.TOWER_DEATH_ROOM_REL_Y;
  const deathRoom = {
    minX: tx - 5,
    maxX: tx + 5,
    minY: deathFloorY,
    maxY: deathFloorY + 6,
    minZ: tz - 5,
    maxZ: tz + 5,
    spawnPos: { x: tx + 0.5, y: deathFloorY + 1.15, z: tz + 0.5 },
    giveUpButton: { x: tx - 2, y: deathFloorY + 2, z: tz - 4 },
    continueButton: { x: tx + 2, y: deathFloorY + 2, z: tz - 4 },
    chestPrimary: { x: tx, y: deathFloorY + 1, z: tz + 3 },
    chestSecondary: { x: tx + 1, y: deathFloorY + 1, z: tz + 3 }
  };

  // Hanging Citadel Portal suspended cleanly at the top center of the Tower (relY = 53..58)
  const parapetY = towerBaseY + S.TOWER_HEIGHT - 3; // baseY + 53
  const hangingPortal = {
    x: tx,
    y: parapetY + 1, // Portal bottom opening starts at parapetY + 1, spans 3x3 up to parapetY + 3
    z: tz,
    center: { x: tx + 0.5, y: parapetY + 2.5, z: tz + 0.5 },
    triggerMin: { x: tx - 1.35, y: parapetY + 0.8, z: tz - 1.35 },
    triggerMax: { x: tx + 2.35, y: parapetY + 4.3, z: tz + 2.35 }
  };

  // Compass labels for smartly worded clues
  const spawnToVillageDir = getCompassDirection(vx, vz);
  const villageToTowerDir = getCompassDirection(tx - vx, tz - vz);
  const towerToCitadelDir = getCompassDirection(cx - tx, cz - tz);

  // Clue 1: strictly inside the 3x3 area around Spawn (0, 0)
  const c1x = Math.abs(vx) >= Math.abs(vz) * 0.4 ? Math.sign(vx) : 0;
  const c1z = Math.abs(vz) >= Math.abs(vx) * 0.4 ? Math.sign(vz) : (c1x === 0 ? 1 : 0);
  const clue1Pos = { x: c1x, y: getLampadiaSurfaceY(c1x, c1z, seed) + 1, z: c1z };

  // Clue 2: halfway between Spawn and Village
  const c2x = Math.round(vx * 0.48);
  const c2z = Math.round(vz * 0.48);
  const clue2Pos = { x: c2x, y: getLampadiaSurfaceY(c2x, c2z, seed) + 1, z: c2z };

  // Clue 4: halfway between Village and Tower
  const c4x = Math.round((vx + towerEntranceOutside.x) * 0.5);
  const c4z = Math.round((vz + towerEntranceOutside.z) * 0.5);
  const clue4Pos = { x: c4x, y: getLampadiaSurfaceY(c4x, c4z, seed) + 1, z: c4z };

  // Continuous Pale Waystone Trail (every 18 blocks) connecting Spawn -> Village -> Tower Entrance!
  const seg1 = buildWaystoneSegment(0, 0, vx, vz, 18, seed, 14, 38);
  const seg2 = buildWaystoneSegment(vx, vz, towerEntranceOutside.x, towerEntranceOutside.z, 18, seed, 38, 12);
  const waystonePosts = [...seg1.posts, ...seg2.posts];
  const waystoneSteps = [...seg1.steps, ...seg2.steps];

  // Index waystones by chunk for O(1) lookup during chunk generation!
  const trailByChunk = new Map();
  const addToChunk = (cxKey, item, field) => {
    let bucket = trailByChunk.get(cxKey);
    if (!bucket) {
      bucket = { posts: [], steps: [] };
      trailByChunk.set(cxKey, bucket);
    }
    bucket[field].push(item);
  };

  for (const post of waystonePosts) {
    // Register in all chunks overlapped by post's 5x5 footprint
    const minCx = Math.floor((post.x - 2) / 16);
    const maxCx = Math.floor((post.x + 2) / 16);
    const minCz = Math.floor((post.z - 2) / 16);
    const maxCz = Math.floor((post.z + 2) / 16);
    for (let pcx = minCx; pcx <= maxCx; pcx++) {
      for (let pcz = minCz; pcz <= maxCz; pcz++) {
        addToChunk(`${pcx},${pcz}`, post, "posts");
      }
    }
  }
  for (const step of waystoneSteps) {
    const key = `${Math.floor(step.x / 16)},${Math.floor(step.z / 16)}`;
    addToChunk(key, step, "steps");
  }

  const layout = {
    seed,
    spawn: { x: 0, y: spawnY, z: 0 },
    tower: {
      x: tx,
      z: tz,
      baseY: towerBaseY,
      parapetY,
      height: S.TOWER_HEIGHT,
      outerRadius: 22.5,
      entranceDir,
      entranceOutside: towerEntranceOutside,
      deathRoom,
      hangingPortal,
      // Expanded bounds include the r=44 pass-through Void Veil horizon curtain (zero stars at top!)
      bounds: {
        minX: tx - 46,
        maxX: tx + 46,
        minZ: tz - 46,
        maxZ: tz + 46
      },
      structureBounds: {
        minX: tx - 27,
        maxX: tx + 27,
        minZ: tz - 27,
        maxZ: tz + 27
      }
    },
    village: {
      x: vx,
      z: vz,
      baseY: villageBaseY,
      churchPos: { x: vx, y: villageBaseY, z: vz - 13 },
      watchtowerPos: { x: vx, y: villageBaseY, z: vz + 18 },
      bounds: {
        minX: vx - 30,
        maxX: vx + 30,
        minZ: vz - 39,
        maxZ: vz + 32
      }
    },
    citadel: {
      x: cx,
      z: cz,
      groundY: citadelGroundY,
      deckY: citadelDeckY,
      // Southern Arrival Terrace facing North straight across the grand arena toward the Boss Dais!
      arrivalPos: { x: cx + 0.5, y: citadelDeckY + 1.15, z: cz + 19.5 },
      arrivalFacing: { x: cx + 0.5, y: citadelDeckY + 3.0, z: cz - 14.0 },
      // Reserved for Phase 5 Mini-Boss & 3x3x3 Return Portal
      daisPos: { x: cx + 0.5, y: citadelDeckY + 2.1, z: cz - 13.5 },
      // Expanded bounds cover both the grand ~44x44 Citadel AND its r=44 zero-star Void Veil curtain!
      bounds: {
        minX: cx - 46,
        maxX: cx + 46,
        minZ: cz - 46,
        maxZ: cz + 46
      },
      structureBounds: {
        minX: cx - 26,
        maxX: cx + 26,
        minZ: cz - 26,
        maxZ: cz + 26
      }
    },
    directions: {
      spawnToVillage: spawnToVillageDir,
      villageToTower: villageToTowerDir,
      towerToCitadel: towerToCitadelDir
    },
    waystones: {
      posts: waystonePosts,
      steps: waystoneSteps,
      byChunk: trailByChunk
    },
    clues: {
      spawn: {
        ...clue1Pos,
        bounds: { minX: clue1Pos.x - 1, maxX: clue1Pos.x + 1, minZ: clue1Pos.z - 1, maxZ: clue1Pos.z + 1 },
        text: `Follow the pale\nwaystones ${spawnToVillageDir}\n& drifting wisps\nto empty roofs.`
      },
      trail1: {
        ...clue2Pos,
        bounds: { minX: clue2Pos.x - 2, maxX: clue2Pos.x + 2, minZ: clue2Pos.z - 2, maxZ: clue2Pos.z + 2 },
        text: `Still ${spawnToVillageDir} along\nthe glowing posts.\nA silent village\nwaits ahead.`
      },
      village: {
        x: vx,
        y: villageBaseY + 2,
        z: vz + 3,
        text: `Four empty roofs,\nno souls remain.\nFollow the stones\n${villageToTowerDir} to the Spire.`
      },
      trail2: {
        ...clue4Pos,
        bounds: { minX: clue4Pos.x - 2, maxX: clue4Pos.x + 2, minZ: clue4Pos.z - 2, maxZ: clue4Pos.z + 2 },
        text: `${villageToTowerDir}, nearer now.\nClimb the hollow\nspire's ribs to\nreach the gate.`
      },
      towerEntrance: {
        text: `Hollow heart, curved\nagainst the black.\nAscend the spiral\nto the hanging gate.`
      },
      towerParapet: {
        text: `Above the hollow\nspine, the rift hangs.\nStep through the gate\nto reach the Citadel.`
      }
    }
  };

  cachedSeed = seed;
  cachedLayout = layout;
  return layout;
}

export function chunkIntersectsBounds(cx, cz, bounds) {
  const x0 = cx * 16;
  const x1 = x0 + 15;
  const z0 = cz * 16;
  const z1 = z0 + 15;
  return !(x1 < bounds.minX || x0 > bounds.maxX || z1 < bounds.minZ || z0 > bounds.maxZ);
}

export function isInsideDeathRoom(dimension, x, y, z, pad = 0) {
  if (!isLampadiaDimension(dimension)) return false;
  const dr = getLampadiaLayout().tower.deathRoom;
  return (
    x >= dr.minX - pad &&
    x <= dr.maxX + pad &&
    y >= dr.minY - pad &&
    y <= dr.maxY + pad &&
    z >= dr.minZ - pad &&
    z <= dr.maxZ + pad
  );
}
