// Emerald + Iron Chain + Torch Mystic Green Lampadia Portal Engine (Milestone 5 — v0.8.2)
// Exact Portal Structure:
//   Row y+4:  [Emerald] [Emerald] [Emerald]
//   Row y+3:  [ Chain ] [ Portal] [ Chain ]
//   Row y+2:  [ Chain ] [ Portal] [ Chain ]
//   Row y+1:  [ Chain ] [ Portal] [ Chain ]   <- Ignite by placing a Torch here (middle bottom emerald)!
//   Row y  :  [Emerald] [Emerald] [Emerald]
// Supports both X-axis and Z-axis orientations, collapses cleanly if any frame block breaks,
// and teleports players seamlessly two-way between the Overworld and Lampadia!

import { world, system, BlockPermutation, GameMode } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity, playArenaSound, debugLog } from "../utils/entityUtils.js";
import {
  isLampadiaDimension,
  getLampadiaDimension,
  getLampadiaSeed,
  getLampadiaSurfaceY,
  teleportToLampadia,
  returnFromLampadia
} from "./worldGen.js";
import { getLampadiaLayout } from "./lampadiaLayout.js";
import { enterLampadiaState, exitLampadiaState } from "./lampadiaManager.js";

// Per-player portal charge & cooldown state: Map<playerId, { chargeTicks, cooldownUntil, mustStepOut }>
const portalPlayerState = new Map();
let portalTickStep = 0;

function isEmeraldBlock(blk) {
  return Boolean(blk && blk.typeId === "minecraft:emerald_block");
}

function isIronChainBlock(blk) {
  if (!blk) return false;
  return blk.typeId === "minecraft:iron_chain" || blk.typeId === "minecraft:chain";
}

function isPortalBlock(blk) {
  return Boolean(blk && blk.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.PORTAL);
}

const PASSABLE_PORTAL_CLUTTER = new Set([
  "minecraft:torch",
  "minecraft:soul_torch",
  "minecraft:short_grass",
  "minecraft:tallgrass",
  "minecraft:fern",
  "minecraft:snow_layer",
  "minecraft:light_block"
]);

function isIgnitableInner(blk) {
  if (!blk) return false;
  return blk.isAir || PASSABLE_PORTAL_CLUTTER.has(blk.typeId) || blk.typeId.startsWith("minecraft:light_block") || isPortalBlock(blk);
}

function getSafeBlock(dim, x, y, z) {
  try {
    return dim.getBlock({ x, y, z }) ?? null;
  } catch {
    return null;
  }
}

function resolveChainPermutation() {
  for (const id of ["minecraft:iron_chain", "minecraft:chain"]) {
    try {
      return BlockPermutation.resolve(id);
    } catch {
      // Try next alias
    }
  }
  return BlockPermutation.resolve("minecraft:iron_bars");
}

function getPortalPermutation(axis) {
  return BlockPermutation.resolve(DOOM_CONFIG.LAMPADIA.BLOCKS.PORTAL, {
    "doom:axis": axis === "z" ? "z" : "x"
  });
}

/**
 * Validates the exact Emerald + 6 Iron Chains frame centered on bottom-middle emerald (bx, by, bz)
 * along `axis` ("x" or "z").
 * If `requireLit` is true, also verifies all 3 interior blocks are still doom:lampadia_portal.
 */
export function validatePortalFrameAt(dim, bx, by, bz, axis, requireLit = false) {
  const dx = axis === "x" ? 1 : 0;
  const dz = axis === "z" ? 1 : 0;

  // Bottom row (3 emeralds at by) & Top row (3 emeralds at by + 4)
  for (const off of [-1, 0, 1]) {
    if (!isEmeraldBlock(getSafeBlock(dim, bx + dx * off, by, bz + dz * off))) return false;
    if (!isEmeraldBlock(getSafeBlock(dim, bx + dx * off, by + 4, bz + dz * off))) return false;
  }

  // Side columns (3 vertical chains on left & right) + Center 3 interior blocks
  for (const dy of [1, 2, 3]) {
    if (!isIronChainBlock(getSafeBlock(dim, bx - dx, by + dy, bz - dz))) return false;
    if (!isIronChainBlock(getSafeBlock(dim, bx + dx, by + dy, bz + dz))) return false;

    const mid = getSafeBlock(dim, bx, by + dy, bz);
    if (requireLit) {
      if (!isPortalBlock(mid)) return false;
    } else {
      if (!isIgnitableInner(mid)) return false;
    }
  }

  return true;
}

/**
 * Fills the 3 empty vertical center blocks with the animated mystic green portal block.
 */
export function ignitePortalAt(dim, bx, by, bz, axis) {
  let portalPerm;
  try {
    portalPerm = getPortalPermutation(axis);
  } catch (err) {
    debugLog(`§cFailed to resolve doom:lampadia_portal: ${err}`);
    return;
  }
  for (const dy of [1, 2, 3]) {
    try {
      dim.getBlock({ x: bx, y: by + dy, z: bz })?.setPermutation(portalPerm);
    } catch {
      // Ignore
    }
  }

  const center = { x: bx + 0.5, y: by + 2.5, z: bz + 0.5 };
  playArenaSound(dim, center, "portal.trigger", { volume: 0.9, pitch: 1.15 }, 36);
  playArenaSound(dim, center, "beacon.activate", { volume: 0.75, pitch: 1.35 }, 36);
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.LAMPADIA_PORTAL, center);
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, { x: bx + 0.5, y: by + 1.2, z: bz + 0.5 });
  } catch {
    // Ignore
  }
}

/**
 * Builds a complete, lit Emerald + Iron Chain + Mystic Green Portal at bottom-middle (bx, by, bz).
 * Used both for Lampadia's linked Spawn Return Portal and the debug helper command.
 */
export function buildCompleteLampadiaPortal(dim, bx, by, bz, axis = "x", ignite = true) {
  const dx = axis === "x" ? 1 : 0;
  const dz = axis === "z" ? 1 : 0;
  const emeraldPerm = BlockPermutation.resolve("minecraft:emerald_block");
  const chainPerm = resolveChainPermutation();
  const airPerm = BlockPermutation.resolve("minecraft:air");

  // Clear slight 1-block breathing space in front & behind so player never suffocates
  for (const off of [-1, 0, 1]) {
    for (const dy of [1, 2, 3]) {
      try {
        dim.getBlock({ x: bx + dx * off + dz, y: by + dy, z: bz + dz * off + dx })?.setPermutation(airPerm);
        dim.getBlock({ x: bx + dx * off - dz, y: by + dy, z: bz + dz * off - dx })?.setPermutation(airPerm);
      } catch {
        // Ignore
      }
    }
  }

  // Bottom & Top 3 Emerald Blocks
  for (const off of [-1, 0, 1]) {
    try {
      dim.getBlock({ x: bx + dx * off, y: by, z: bz + dz * off })?.setPermutation(emeraldPerm);
      dim.getBlock({ x: bx + dx * off, y: by + 4, z: bz + dz * off })?.setPermutation(emeraldPerm);
    } catch {
      // Ignore
    }
  }

  // Left & Right 3 Iron Chains + Center 3 blocks
  for (const dy of [1, 2, 3]) {
    try {
      dim.getBlock({ x: bx - dx, y: by + dy, z: bz - dz })?.setPermutation(chainPerm);
      dim.getBlock({ x: bx + dx, y: by + dy, z: bz + dz })?.setPermutation(chainPerm);
      dim.getBlock({ x: bx, y: by + dy, z: bz })?.setPermutation(airPerm);
    } catch {
      // Ignore
    }
  }

  if (ignite) {
    ignitePortalAt(dim, bx, by, bz, axis);
  }
}

/**
 * Computes the deterministic location of Lampadia's linked Spawn Return Portal
 * (6 blocks behind Spawn, opposite the Village direction so it stays completely clear of Clue #1 & Waystones).
 */
export function getLampadiaReturnPortalSpec(seed = getLampadiaSeed()) {
  const layout = getLampadiaLayout(seed);
  const vx = layout.village.x;
  const vz = layout.village.z;
  const vLen = Math.hypot(vx, vz) || 1;
  // Place 6 blocks in the opposite direction of the Village
  const px = Math.round((-vx / vLen) * 6);
  const pz = Math.round((-vz / vLen) * 6);
  const py = getLampadiaSurfaceY(px, pz, seed);
  // Orient portal plane perpendicular to vector toward Spawn (0,0) so it faces Spawn cleanly!
  const axis = Math.abs(px) >= Math.abs(pz) ? "z" : "x";
  return { x: px, y: py, z: pz, axis };
}

/**
 * Torch Ignition Hook: runs on world.afterEvents.playerPlaceBlock.
 * Placing a minecraft:torch on the middle emerald block of the lower row vanishes the torch
 * and fills the 3 empty center blocks with the mystic green portal!
 */
function tryIgnitePortalOnEmerald(dim, bx, by, bz) {
  if (!dim) return false;
  const dimId = dim.id || "";
  const allowedDim =
    dimId === "minecraft:overworld" ||
    dimId === "overworld" ||
    isLampadiaDimension(dim);
  if (!allowedDim) return false;

  if (!isEmeraldBlock(getSafeBlock(dim, bx, by, bz))) return false;

  let matchedAxis = null;
  if (validatePortalFrameAt(dim, bx, by, bz, "x", false)) {
    matchedAxis = "x";
  } else if (validatePortalFrameAt(dim, bx, by, bz, "z", false)) {
    matchedAxis = "z";
  }

  if (!matchedAxis) return false;

  ignitePortalAt(dim, bx, by, bz, matchedAxis);
  debugLog(`Ignited Mystic Green Lampadia Portal at (${bx}, ${by}, ${bz}) [axis=${matchedAxis}]!`);
  return true;
}

export function handleLampadiaPortalTorchPlace(event) {
  const block = event.block;
  if (!block) return;
  const dim = event.dimension ?? block.dimension;
  if (!dim) return;
  if (block.typeId !== "minecraft:torch") return;

  tryIgnitePortalOnEmerald(dim, block.location.x, block.location.y - 1, block.location.z);
}

/**
 * Backup hook: if a player taps the top of the bottom-middle Emerald Block with a Torch
 * (e.g. mobile touch placement quirk), also verify & ignite on the next tick.
 */
export function handleLampadiaPortalTorchInteract(event) {
  const block = event.block;
  const item = event.itemStack;
  if (!block || !item) return;
  if (block.typeId !== "minecraft:emerald_block") return;
  if (item.typeId !== "minecraft:torch") return;

  const dim = block.dimension;
  const bx = block.location.x;
  const by = block.location.y;
  const bz = block.location.z;

  system.runTimeout(() => {
    const above = getSafeBlock(dim, bx, by + 1, bz);
    if (above && above.typeId === "minecraft:torch") {
      tryIgnitePortalOnEmerald(dim, bx, by, bz);
    }
  }, 1);
}

/**
 * Collapses any nearby doom:lampadia_portal column whose Emerald+Chain frame was broken.
 */
function collapseBrokenPortalsNear(dim, origin) {
  const ox = Math.floor(origin.x);
  const oy = Math.floor(origin.y);
  const oz = Math.floor(origin.z);
  const checkedColumns = new Set();
  const airPerm = BlockPermutation.resolve("minecraft:air");

  for (let dx = -2; dx <= 2; dx++) {
    for (let dz = -2; dz <= 2; dz++) {
      for (let dy = -4; dy <= 4; dy++) {
        const px = ox + dx;
        const py = oy + dy;
        const pz = oz + dz;
        const blk = getSafeBlock(dim, px, py, pz);
        if (!isPortalBlock(blk)) continue;

        const colKey = `${px},${pz}`;
        if (checkedColumns.has(colKey)) continue;
        checkedColumns.add(colKey);

        // Find bottom-most portal block in this vertical column
        let minY = py;
        while (isPortalBlock(getSafeBlock(dim, px, minY - 1, pz))) {
          minY--;
        }
        const baseEmeraldY = minY - 1;

        let axis = "x";
        try {
          const st = blk.permutation.getState("doom:axis");
          if (st === "z") axis = "z";
        } catch {
          axis = "x";
        }

        if (!validatePortalFrameAt(dim, px, baseEmeraldY, pz, axis, true)) {
          // Frame broken -> shatter all contiguous portal blocks in this column
          let y = minY;
          let brokeAny = false;
          while (isPortalBlock(getSafeBlock(dim, px, y, pz))) {
            try {
              dim.getBlock({ x: px, y, z: pz })?.setPermutation(airPerm);
              brokeAny = true;
            } catch {
              // Ignore
            }
            y++;
          }
          if (brokeAny) {
            playArenaSound(dim, { x: px + 0.5, y: minY + 1.5, z: pz + 0.5 }, "random.glass", { volume: 0.85, pitch: 0.65 }, 24);
          }
        }
      }
    }
  }
}

export function handleLampadiaPortalBlockBreak(event) {
  const brokenId = event.brokenBlockPermutation?.type?.id;
  if (
    brokenId !== "minecraft:emerald_block" &&
    brokenId !== "minecraft:iron_chain" &&
    brokenId !== "minecraft:chain" &&
    brokenId !== DOOM_CONFIG.LAMPADIA.BLOCKS.PORTAL
  ) {
    return;
  }
  collapseBrokenPortalsNear(event.dimension, event.block.location);
}

export function handleLampadiaPortalExplosion(event) {
  const impacted = event.getImpactedBlocks();
  if (!impacted || impacted.length === 0) return;
  const dim = event.dimension;
  const centers = [];
  for (const b of impacted) {
    const id = b.typeId;
    if (
      id === "minecraft:emerald_block" ||
      id === "minecraft:iron_chain" ||
      id === "minecraft:chain" ||
      id === DOOM_CONFIG.LAMPADIA.BLOCKS.PORTAL
    ) {
      centers.push({ x: b.location.x, y: b.location.y, z: b.location.z });
      if (centers.length >= 4) break;
    }
  }
  if (centers.length > 0) {
    system.runTimeout(() => {
      for (const c of centers) {
        collapseBrokenPortalsNear(dim, c);
      }
    }, 1);
  }
}

function getPlayerPortalBlock(player) {
  const dim = player.dimension;
  const bx = Math.floor(player.location.x);
  const by = Math.floor(player.location.y);
  const bz = Math.floor(player.location.z);
  const b0 = getSafeBlock(dim, bx, by, bz);
  if (isPortalBlock(b0)) return b0;
  const b1 = getSafeBlock(dim, bx, by + 1, bz);
  if (isPortalBlock(b1)) return b1;
  return null;
}

function saveSafeOverworldReturnSpot(player, portalBlock) {
  if (!isValidEntity(player) || isLampadiaDimension(player.dimension)) return;
  const bx = portalBlock.location.x;
  const by = portalBlock.location.y;
  const bz = portalBlock.location.z;

  // Step 1.7 blocks perpendicularly outside the portal sheet so returning never drops you inside it!
  let axis = "x";
  try {
    if (portalBlock.permutation.getState("doom:axis") === "z") axis = "z";
  } catch {
    axis = "x";
  }

  // Normal perpendicular to portal plane
  const nx = axis === "z" ? 1 : 0;
  const nz = axis === "x" ? 1 : 0;
  // Pick the side the player approached from
  const rel = (player.location.x - (bx + 0.5)) * nx + (player.location.z - (bz + 0.5)) * nz;
  const side = rel >= 0 ? 1 : -1;

  // Find floor Y right outside the portal
  let standY = Math.floor(player.location.y);
  const outX = bx + 0.5 + nx * side * 1.7;
  const outZ = bz + 0.5 + nz * side * 1.7;
  const floorCheck = getSafeBlock(player.dimension, Math.floor(outX), standY - 1, Math.floor(outZ));
  if (!floorCheck || floorCheck.isAir) {
    // Fallback to opposite side if one side is a drop-off
    const altX = bx + 0.5 - nx * side * 1.7;
    const altZ = bz + 0.5 - nz * side * 1.7;
    const altFloor = getSafeBlock(player.dimension, Math.floor(altX), standY - 1, Math.floor(altZ));
    if (altFloor && !altFloor.isAir) {
      saveReturnPayload(player, altX, standY + 0.1, altZ);
      return;
    }
  }
  saveReturnPayload(player, outX, standY + 0.1, outZ);
}

function saveReturnPayload(player, x, y, z) {
  try {
    const rot = player.getRotation();
    player.setDynamicProperty(
      DOOM_CONFIG.LAMPADIA.RETURN_POS_PROP,
      JSON.stringify({
        dim: player.dimension.id,
        x,
        y,
        z,
        rx: rot.x,
        ry: rot.y
      })
    );
  } catch {
    // Ignore
  }
}

/**
 * Runs every 2 ticks across Overworld & Lampadia:
 *  - Animates subtle mystic green portal particles around players near a portal
 *  - Smoothly warps players standing inside doom:lampadia_portal between Overworld <-> Lampadia
 */
export function tickLampadiaPortals() {
  portalTickStep++;
  const now = system.currentTick;

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;

    let st = portalPlayerState.get(player.id);
    if (!st) {
      st = { chargeTicks: 0, cooldownUntil: 0, mustStepOut: false };
      portalPlayerState.set(player.id, st);
    }

    const portalBlk = getPlayerPortalBlock(player);

    // Ambient portal wisps when nearby (every 12 ticks)
    if (portalTickStep % 6 === 0 && portalBlk) {
      try {
        player.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.LAMPADIA_PORTAL, {
          x: portalBlk.location.x + 0.5,
          y: portalBlk.location.y + 0.5,
          z: portalBlk.location.z + 0.5
        });
      } catch {
        // Ignore
      }
    }

    if (!portalBlk) {
      st.chargeTicks = 0;
      st.mustStepOut = false;
      continue;
    }

    if (st.mustStepOut || now < st.cooldownUntil) {
      continue;
    }

    st.chargeTicks += 2;

    if (st.chargeTicks === 4) {
      try {
        player.playSound("portal.portal", { volume: 0.75, pitch: 1.15 });
      } catch {
        // Ignore
      }
    }

    let isCreative = false;
    try {
      isCreative = player.getGameMode() === GameMode.Creative;
    } catch {
      isCreative = false;
    }

    const requiredTicks = isCreative ? 6 : 24; // Instantaneous feel in Creative, ~1.2s Nether-portal feel in Survival
    if (st.chargeTicks < requiredTicks) continue;

    // Trigger dimensional warp!
    st.chargeTicks = 0;
    st.cooldownUntil = now + 80;
    st.mustStepOut = true;

    if (isLampadiaDimension(player.dimension)) {
      exitLampadiaState(player);
      returnFromLampadia(player, (p) => {
        try {
          p.playSound("portal.travel", { volume: 0.85, pitch: 1.1 });
        } catch {
          // Ignore
        }
      });
      debugLog(`${player.name} traveled through Lampadia Portal -> Overworld.`);
    } else {
      saveSafeOverworldReturnSpot(player, portalBlk);
      const retPortal = getLampadiaReturnPortalSpec();

      teleportToLampadia(
        player,
        {
          x: 0.5,
          z: 0.5,
          preserveReturnPos: true,
          facingLocation: { x: retPortal.x + 0.5, y: retPortal.y + 2.0, z: retPortal.z + 0.5 }
        },
        (p) => {
          enterLampadiaState(p);
          // Ensure a matching physical Emerald + Iron Chain Return Portal stands ready near Lampadia Spawn!
          const lDim = getLampadiaDimension();
          if (lDim) {
            const existing = getSafeBlock(lDim, retPortal.x, retPortal.y + 1, retPortal.z);
            if (!isPortalBlock(existing)) {
              buildCompleteLampadiaPortal(lDim, retPortal.x, retPortal.y, retPortal.z, retPortal.axis, true);
            }
          }
          try {
            p.playSound("portal.travel", { volume: 0.85, pitch: 0.85 });
          } catch {
            // Ignore
          }
        }
      );
      debugLog(`${player.name} traveled through Mystic Green Portal -> Lampadia!`);
    }
  }
}

export function handleLampadiaPortalPlayerLeave(playerId) {
  portalPlayerState.delete(playerId);
}
