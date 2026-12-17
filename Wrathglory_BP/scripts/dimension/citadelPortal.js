// Tower Top Hanging Citadel Portal + Self-Healing Beacon Rift + Guiding Void Wisps (Milestone 5 — v0.9.3)
// Fixes in v0.9.3:
//  - Uses deterministic step counter (ZERO tick-parity modulo skip bugs!)
//  - Self-heals the Tower Top Hanging Beacon-Portal & 3x3 animated doom:citadel_portal panes whenever missing!
//  - Detects entry via BOTH block contact (doom:citadel_portal) AND 3x3 aperture bounds for 100% reliable Citadel warps!

import { world, system } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity, debugLog } from "../utils/entityUtils.js";
import { isLampadiaDimension, teleportToLampadia } from "./worldGen.js";
import { getLampadiaLayout, isInsideDeathRoom } from "./lampadiaLayout.js";
import { ensureTowerHangingPortalBuilt } from "./structures/tower.js";

const portalCooldownUntil = new Map();
let navStep = 0;

function pickGuideTargetForPlayer(player, layout) {
  const px = player.location.x;
  const py = player.location.y;
  const pz = player.location.z;

  if (isInsideDeathRoom(player.dimension, px, py, pz, 2)) return null;
  if (Math.hypot(px - layout.citadel.x, pz - layout.citadel.z) <= 36 && py >= layout.citadel.deckY - 6) {
    return null;
  }

  const distToTower = Math.hypot(px - layout.tower.x, pz - layout.tower.z);
  if (distToTower <= 23) return null;

  const distToVillage = Math.hypot(px - layout.village.x, pz - layout.village.z);
  const villageToTowerDist = Math.hypot(
    layout.tower.x - layout.village.x,
    layout.tower.z - layout.village.z
  );

  if (distToVillage > 26 && distToTower > villageToTowerDist + 15) {
    return { x: layout.village.x + 0.5, z: layout.village.z + 0.5 };
  }

  return {
    x: layout.tower.entranceOutside.x + 0.5,
    z: layout.tower.entranceOutside.z + 0.5
  };
}

function spawnGuidingVoidWisp(player, targetXZ) {
  const dim = player.dimension;
  const px = player.location.x;
  const py = player.location.y + 1.35;
  const pz = player.location.z;

  const dx = targetXZ.x - px;
  const dz = targetXZ.z - pz;
  const dist = Math.hypot(dx, dz);
  if (dist < 6) return;

  const ux = dx / dist;
  const uz = dz / dist;

  for (let i = 0; i < 4; i++) {
    const stepDist = 2.6 + i * 1.45;
    const heightWave = Math.sin(i * 0.9) * 0.25;
    system.runTimeout(() => {
      if (!isValidEntity(player) || !isLampadiaDimension(player.dimension)) return;
      try {
        dim.spawnParticle("minecraft:endrod", {
          x: px + ux * stepDist,
          y: py + heightWave,
          z: pz + uz * stepDist
        });
      } catch {
        // Ignore
      }
    }, i * 3);
  }
}

function spawnHangingPortalVfx(dim, portal, stepCount) {
  const c = portal.center;
  const baseY = portal.y - 0.2;

  try {
    // 1. Shimmering pale-gold rift particles inside the 3x3 single-block-thick aperture
    for (let i = 0; i < 3; i++) {
      dim.spawnParticle("minecraft:endrod", {
        x: c.x + (Math.random() - 0.5) * 2.1,
        y: c.y + (Math.random() - 0.5) * 2.2,
        z: c.z + (Math.random() - 0.5) * 2.1
      });
    }

    // 2. Vertical Beacon Light Beam rising smoothly from the Beacon heart up into the black void!
    const phaseOff = (stepCount % 8) * 0.35;
    for (let h = 0.4; h <= 24.0; h += 2.4) {
      const jitterX = (Math.random() - 0.5) * 0.14;
      const jitterZ = (Math.random() - 0.5) * 0.14;
      dim.spawnParticle("minecraft:endrod", {
        x: c.x + jitterX,
        y: baseY + h + phaseOff,
        z: c.z + jitterZ
      });
    }

    // 3. Radiant Beacon heart aura + gentle resonant Beacon hum
    if (stepCount % 4 === 0) {
      dim.spawnParticle(DOOM_CONFIG.PARTICLES.ORB_AURA, {
        x: c.x,
        y: c.y - 0.5,
        z: c.z
      });
    }
    if (stepCount % 20 === 0) {
      dim.playSound("beacon.ambient", c, { volume: 0.6, pitch: 1.15 });
    }
  } catch {
    // Ignore
  }
}

function isTouchingCitadelPortalBlock(dim, loc) {
  const cid = DOOM_CONFIG.LAMPADIA.BLOCKS.CITADEL_PORTAL;
  const bx = Math.floor(loc.x);
  const by = Math.floor(loc.y);
  const bz = Math.floor(loc.z);
  try {
    const b0 = dim.getBlock({ x: bx, y: by, z: bz });
    if (b0 && b0.typeId === cid) return true;
    const b1 = dim.getBlock({ x: bx, y: by + 1, z: bz });
    if (b1 && b1.typeId === cid) return true;
  } catch {
    // Ignore
  }
  return false;
}

/**
 * Called every 4 ticks cleanly (via deterministic step counter in lampadiaManager.js).
 */
export function tickLampadiaNavigationAndPortal(onArrivedCallback) {
  navStep++;
  const now = system.currentTick;
  let layout = null;
  let spawnedPortalVfxThisTick = false;
  let checkedPortalIntegrity = false;

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    if (!isLampadiaDimension(player.dimension)) continue;

    if (!layout) layout = getLampadiaLayout();
    const dim = player.dimension;
    const portal = layout.tower.hangingPortal;
    const loc = player.location;

    const distToPortal = Math.hypot(
      loc.x - portal.center.x,
      loc.y + 1.0 - portal.center.y,
      loc.z - portal.center.z
    );

    // Self-heal Tower Top Hanging Beacon-Portal if missing or un-upgraded on any world!
    if (distToPortal <= 44 && !checkedPortalIntegrity && navStep % 5 === 0) {
      checkedPortalIntegrity = true;
      if (ensureTowerHangingPortalBuilt(dim, layout)) {
        debugLog("Restored/upgraded Tower Top Hanging Citadel Beacon-Portal!");
      }
    }

    if (distToPortal <= 38 && !spawnedPortalVfxThisTick) {
      spawnedPortalVfxThisTick = true;
      spawnHangingPortalVfx(dim, portal, navStep);
    }

    const inApertureBox =
      loc.x >= portal.triggerMin.x &&
      loc.x <= portal.triggerMax.x &&
      loc.y + 0.8 >= portal.triggerMin.y &&
      loc.y <= portal.triggerMax.y &&
      loc.z >= portal.triggerMin.z &&
      loc.z <= portal.triggerMax.z;

    if (inApertureBox || isTouchingCitadelPortalBlock(dim, loc)) {
      const readyTick = portalCooldownUntil.get(player.id) ?? 0;
      if (now >= readyTick) {
        portalCooldownUntil.set(player.id, now + 80);

        try {
          player.playSound("mob.endermen.portal", { volume: 0.95, pitch: 0.72 });
          player.playSound("beacon.power", { volume: 0.75, pitch: 1.35 });
          dim.spawnParticle(DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING, portal.center);
        } catch {
          // Ignore
        }

        const cit = layout.citadel;
        teleportToLampadia(
          player,
          {
            x: cit.arrivalPos.x,
            y: cit.deckY,
            z: cit.arrivalPos.z,
            facingLocation: cit.arrivalFacing,
            widePreload: true
          },
          (p) => {
            if (typeof onArrivedCallback === "function") onArrivedCallback(p);
            try {
              p.playSound("mob.endermen.portal", { volume: 0.85, pitch: 1.15 });
              p.onScreenDisplay.setTitle("§f§lTHE PALE ASTROLABE", {
                subtitle: "§7Floating Citadel of Lampadia",
                fadeInDuration: 8,
                stayDuration: 55,
                fadeOutDuration: 14
              });
            } catch {
              // Ignore
            }
          }
        );

        debugLog(`${player.name} entered Tower Hanging Beacon-Portal -> warping to Grand Floating Citadel!`);
        continue;
      }
    }

    // Waystone beacon wisps (every 4 navSteps = 16 ticks)
    if (navStep % 4 === 0) {
      const posts = layout.waystones.posts;
      for (let i = 0; i < posts.length; i++) {
        const wp = posts[i];
        if (Math.hypot(wp.x - loc.x, wp.z - loc.z) <= 34) {
          try {
            dim.spawnParticle("minecraft:endrod", {
              x: wp.x + 0.5,
              y: wp.y + 3.1,
              z: wp.z + 0.5
            });
          } catch {
            // Ignore
          }
        }
      }
    }

    // Guiding Void Wisp (every 15 navSteps = 60 ticks = 3.0s)
    if (navStep % 15 === 0) {
      const targetXZ = pickGuideTargetForPlayer(player, layout);
      if (targetXZ) {
        spawnGuidingVoidWisp(player, targetXZ);
      }
    }
  }
}

export function handlePortalPlayerLeave(playerId) {
  portalCooldownUntil.delete(playerId);
}
