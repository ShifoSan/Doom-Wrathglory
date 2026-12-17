import {
  world,
  system,
  ItemStack,
  EquipmentSlot,
  GameMode,
  EntityDamageCause
} from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  setDoomProp,
  playArenaSound,
  applyDirectionalKnockback,
  triggerCameraShake,
  debugLog
} from "../utils/entityUtils.js";
import { shatterSovereignAegis, isBossAegisActive } from "../boss/abilities.js";
import { isWearingMysticCloak } from "./mysticCloak.js";
import { isInsideDeathRoom } from "../dimension/lampadiaLayout.js";

// Active hold-to-charge state: Map<playerId, { startTick, slotIndex, readyPlayed, fadeStage, nextLoopTick, loopToggle, listenerIds, loopId }>
const chargingPlayers = new Map();

// Active thrown Authrift sessions: Map<playerId, { savedItem, brokeOnThrow, slotIndex, projEntity, loopId }>
const activeThrows = new Map();

// Mace continuous fall-height tracker: Map<playerId, { peakY, fallDistance, lastValidFall, lastValidFallTick, tier1Played, tier2Played, nextAltitudeMilestone, smashSafeUntilTick }>
const maceFallTrackers = new Map();

// Guard set to prevent recursive crit / Mace smash bonus damage processing
const bonusDamageGuard = new Set();

const ALL_ACTIVE_SPIN_SOUNDS = [
  "doom:authrift.spin_in_1",
  "doom:authrift.spin_in_2",
  "doom:authrift.spin_in_3",
  "doom:authrift.spin_loop_1",
  "doom:authrift.spin_loop_2"
];

const ALL_FADEOUT_SPIN_SOUNDS = [
  "doom:authrift.spin_out_1",
  "doom:authrift.spin_out_2",
  "doom:authrift.spin_out_3"
];

// Invisible formatting-code title tags consumed by Wrathglory_RP/ui/hud_screen.json
// to show a dead-center Trident-style crosshair ONLY while spinning Authrift!
const CROSSHAIR_TAG_AIM = "§1§a";
const CROSSHAIR_TAG_READY = "§2§a";
const CROSSHAIR_TAG_CLEAR = "§r";

function showSpinCrosshair(player, ready = false) {
  if (!isValidEntity(player)) return;
  const tag = ready ? CROSSHAIR_TAG_READY : CROSSHAIR_TAG_AIM;
  try {
    player.onScreenDisplay.setTitle(tag, {
      fadeInDuration: 0,
      stayDuration: 24,
      fadeOutDuration: 0
    });
  } catch {
    // Ignore
  }
}

function clearSpinCrosshair(player) {
  if (!isValidEntity(player)) return;
  try {
    player.onScreenDisplay.setTitle(CROSSHAIR_TAG_CLEAR, {
      fadeInDuration: 0,
      stayDuration: 1,
      fadeOutDuration: 0
    });
  } catch {
    // Ignore
  }
  system.runTimeout(() => {
    if (!isValidEntity(player)) return;
    if (chargingPlayers.has(player.id)) return;
    try {
      player.runCommand("title @s clear");
    } catch {
      // Ignore
    }
  }, 1);
}

const NON_LIVING_EXCLUSIONS = new Set([
  "minecraft:item",
  "minecraft:xp_orb",
  "minecraft:arrow",
  "minecraft:snowball",
  "minecraft:egg",
  "minecraft:lightning_bolt",
  "minecraft:falling_block",
  "minecraft:tnt",
  "minecraft:armor_stand",
  DOOM_CONFIG.AUTHRIFT_PROJECTILE_ID,
  DOOM_CONFIG.SIGIL_PROJECTILE_ID,
  DOOM_CONFIG.ARCANE_BOLT_ID,
  DOOM_CONFIG.ORB_ENTITY_ID
]);

const PASS_THROUGH_BLOCKS = new Set([
  "minecraft:air",
  "minecraft:cave_air",
  "minecraft:void_air",
  "minecraft:water",
  "minecraft:flowing_water",
  "minecraft:lava",
  "minecraft:flowing_lava",
  "minecraft:tallgrass",
  "minecraft:short_grass",
  "minecraft:fern",
  "minecraft:large_fern",
  "minecraft:double_plant",
  "minecraft:deadbush",
  "minecraft:snow_layer",
  "minecraft:vine",
  "minecraft:torch",
  "minecraft:redstone_torch",
  "minecraft:soul_torch",
  "minecraft:fire",
  "minecraft:soul_fire",
  "minecraft:light_block"
]);

function isAuthriftStack(itemStack) {
  return Boolean(itemStack && itemStack.typeId === DOOM_CONFIG.AUTHRIFT_ITEM_ID);
}

function isCreativePlayer(player) {
  if (!isValidEntity(player)) return false;
  try {
    return player.getGameMode() === GameMode.Creative;
  } catch {
    return false;
  }
}

function getMainhandItem(player) {
  try {
    return player.getComponent("minecraft:equippable")?.getEquipment(EquipmentSlot.Mainhand) ?? null;
  } catch {
    return null;
  }
}

/**
 * Applies `amount` durability wear to an Authrift ItemStack (2500 max durability),
 * respecting any Unbreaking enchantment. Returns `{ stack, broke }`.
 */
function applyAuthriftDurabilityWear(itemStack, amount, player) {
  if (!itemStack || isCreativePlayer(player)) {
    return { stack: itemStack, broke: false };
  }
  try {
    const dur = itemStack.getComponent("minecraft:durability");
    if (!dur) return { stack: itemStack, broke: false };

    let unbreakingLevel = 0;
    try {
      const ench = itemStack.getComponent("minecraft:enchantable");
      const unb = ench?.getEnchantment("unbreaking");
      if (unb && typeof unb.level === "number") unbreakingLevel = unb.level;
    } catch {
      unbreakingLevel = 0;
    }

    let wear = 0;
    for (let i = 0; i < amount; i++) {
      if (Math.random() < 1 / (unbreakingLevel + 1)) {
        wear++;
      }
    }

    if (wear <= 0) return { stack: itemStack, broke: false };

    const nextDmg = dur.damage + wear;
    if (nextDmg >= dur.maxDurability) {
      playArenaSound(player.dimension, player.location, "random.break", { volume: 1.0, pitch: 0.9 }, 24);
      return { stack: undefined, broke: true };
    }

    dur.damage = nextDmg;
    return { stack: itemStack, broke: false };
  } catch {
    return { stack: itemStack, broke: false };
  }
}

function markPendingAuthrift(player, pending) {
  if (!isValidEntity(player)) return;
  try {
    player.setDynamicProperty(DOOM_CONFIG.AUTHRIFT.PENDING_PROP, Boolean(pending));
  } catch {
    // Ignore
  }
}

function restoreAuthriftToPlayer(player, savedItem, preferredSlot) {
  if (!isValidEntity(player)) return false;
  markPendingAuthrift(player, false);

  const stack = savedItem ? savedItem.clone() : new ItemStack(DOOM_CONFIG.AUTHRIFT_ITEM_ID, 1);

  try {
    const inv = player.getComponent("minecraft:inventory");
    const container = inv?.container;
    if (container) {
      if (typeof preferredSlot === "number" && preferredSlot >= 0 && preferredSlot < container.size) {
        const existing = container.getItem(preferredSlot);
        if (!existing) {
          container.setItem(preferredSlot, stack);
          return true;
        }
      }
      const leftover = container.addItem(stack);
      if (!leftover) return true;
    }
  } catch {
    // Fall through to drop at feet
  }

  try {
    player.dimension.spawnItem(stack, {
      x: player.location.x,
      y: player.location.y + 0.5,
      z: player.location.z
    });
  } catch {
    // Ignore
  }
  return true;
}

// ==========================================
// 0. MACE FALL-HEIGHT TRACKER (ALL VANILLA MACE ABILITIES ON AUTHRIFT!)
// ==========================================

function isPlayerInFallResetCondition(player) {
  try {
    if (player.isOnGround || player.isInWater || player.isSwimming || player.isClimbing || player.isGliding || player.isFlying) {
      return true;
    }
    const blk = player.dimension.getBlock({
      x: Math.floor(player.location.x),
      y: Math.floor(player.location.y),
      z: Math.floor(player.location.z)
    });
    if (blk && (blk.typeId === "minecraft:web" || blk.typeId === "minecraft:lava" || blk.typeId === "minecraft:flowing_lava" || blk.typeId === "minecraft:powder_snow")) {
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

function getOrCreateFallTracker(player) {
  let tr = maceFallTrackers.get(player.id);
  if (!tr) {
    tr = {
      peakY: player.location.y,
      fallDistance: 0,
      lastValidFall: 0,
      lastValidFallTick: -9999,
      tier1Played: false,
      tier2Played: false,
      nextAltitudeMilestone: 15,
      smashSafeUntilTick: -9999
    };
    maceFallTrackers.set(player.id, tr);
  }
  return tr;
}

/**
 * Exact vanilla Minecraft Mace fall-distance bonus damage formula (uncapped!):
 *   - First 3 blocks fallen (> 1.5 blocks): +4 damage per block
 *   - Next 5 blocks (3..8):                 +2 damage per block
 *   - Everything beyond 8 blocks (> 8):     +1 damage per block (charges for as long as you fall!)
 */
function computeMaceFallBonusDamage(fallDistance) {
  if (fallDistance <= DOOM_CONFIG.AUTHRIFT.MACE_MIN_FALL_BLOCKS) return 0;
  const first3 = Math.min(fallDistance, 3.0);
  const next5 = Math.min(Math.max(fallDistance - 3.0, 0), 5.0);
  const beyond8 = Math.max(fallDistance - 8.0, 0);
  return first3 * 4.0 + next5 * 2.0 + beyond8 * 1.0;
}

/**
 * Runs every tick to track continuous fall height for Authrift's Mace smash attack.
 * Audio-only subtle wind/energy charge cues while falling with Authrift (zero HUD bar clutter!).
 */
export function tickAuthriftMaceFallTracker() {
  const now = system.currentTick;
  const A = DOOM_CONFIG.AUTHRIFT;

  for (const player of world.getAllPlayers()) {
    if (!isValidEntity(player)) continue;
    const tr = getOrCreateFallTracker(player);
    const curY = player.location.y;

    if (isPlayerInFallResetCondition(player)) {
      if (tr.fallDistance > A.MACE_MIN_FALL_BLOCKS) {
        tr.lastValidFall = tr.fallDistance;
        tr.lastValidFallTick = now;
      }
      tr.peakY = curY;
      tr.fallDistance = 0;
      tr.tier1Played = false;
      tr.tier2Played = false;
      tr.nextAltitudeMilestone = 15;
      continue;
    }

    // Track highest point reached during jump/wind-charge/drop
    if (curY > tr.peakY) {
      tr.peakY = curY;
    }

    let vy = 0;
    try {
      vy = player.getVelocity().y;
    } catch {
      vy = 0;
    }

    if (vy < -0.05) {
      tr.fallDistance = Math.max(0, tr.peakY - curY);
      if (tr.fallDistance > A.MACE_MIN_FALL_BLOCKS) {
        tr.lastValidFall = tr.fallDistance;
        tr.lastValidFallTick = now;
      }

      // Play subtle Mace falling-charge cues if player is holding Authrift (no actionbar clutter!)
      if (isAuthriftStack(getMainhandItem(player))) {
        if (!tr.tier1Played && tr.fallDistance >= A.MACE_MIN_FALL_BLOCKS) {
          tr.tier1Played = true;
          try {
            player.playSound("mob.phantom.flap", { volume: 0.42, pitch: 1.25 });
          } catch {
            // Ignore
          }
        }
        if (!tr.tier2Played && tr.fallDistance >= A.MACE_HEAVY_FALL_BLOCKS) {
          tr.tier2Played = true;
          try {
            player.playSound("beacon.ambient", { volume: 0.55, pitch: 1.55 });
            player.dimension.spawnParticle("minecraft:critical_hit_emitter", {
              x: player.location.x,
              y: player.location.y + 0.8,
              z: player.location.z
            });
          } catch {
            // Ignore
          }
        }
        if (tr.fallDistance >= tr.nextAltitudeMilestone) {
          const pitch = Math.min(2.0, 1.35 + (tr.nextAltitudeMilestone / 60));
          tr.nextAltitudeMilestone += 10;
          try {
            player.playSound("note.chime", { volume: 0.45, pitch });
          } catch {
            // Ignore
          }
        }
      }
    }
  }
}

/**
 * Prevents residual fall damage if a player's Mace Smash lands on the exact same tick as touching ground.
 */
export function handleAuthriftFallProtection(hurtEvent) {
  const hurt = hurtEvent.hurtEntity;
  if (!isValidEntity(hurt) || hurt.typeId !== "minecraft:player") return;
  if (hurtEvent.damageSource?.cause !== EntityDamageCause.fall) return;

  const tr = maceFallTrackers.get(hurt.id);
  if (!tr || system.currentTick > tr.smashSafeUntilTick) return;

  // Refund any same-tick fall graze immediately (vanilla Mace negates fall damage on smash hit!)
  const dmg = hurtEvent.damage || 0;
  if (dmg > 0) {
    try {
      const hp = hurt.getComponent("minecraft:health");
      if (hp && hp.currentValue > 0) {
        hp.setCurrentValue(Math.min(hp.effectiveMax, hp.currentValue + dmg));
      }
    } catch {
      // Ignore
    }
  }
}

function getEffectiveMaceFallDistance(player) {
  const tr = maceFallTrackers.get(player.id);
  if (!tr) return 0;
  const now = system.currentTick;
  if (tr.fallDistance > DOOM_CONFIG.AUTHRIFT.MACE_MIN_FALL_BLOCKS) {
    return tr.fallDistance;
  }
  if (now - tr.lastValidFallTick <= DOOM_CONFIG.AUTHRIFT.MACE_GRACE_TICKS) {
    return tr.lastValidFall;
  }
  return 0;
}

function consumeMaceFallAndNegateFallDamage(player, fallDistance) {
  const tr = getOrCreateFallTracker(player);
  const now = system.currentTick;

  tr.peakY = player.location.y;
  tr.fallDistance = 0;
  tr.lastValidFall = 0;
  tr.lastValidFallTick = -9999;
  tr.tier1Played = false;
  tr.tier2Played = false;
  tr.nextAltitudeMilestone = 15;
  tr.smashSafeUntilTick = now + 14;

  // Negate fall damage identically to vanilla Mace:
  //   1. Clear downward momentum
  //   2. Brief invisible Slow Falling (4 ticks) instantly zeroes Bedrock's internal fall-distance counter
  //   3. Crisp upward rebound hop off the smashed target
  try {
    player.clearVelocity();
    if (player.dimension?.id !== DOOM_CONFIG.LAMPADIA.DIMENSION_ID) {
      player.addEffect("slow_falling", 4, { amplifier: 0, showParticles: false });
    }
    const rebound = fallDistance >= DOOM_CONFIG.AUTHRIFT.MACE_HEAVY_FALL_BLOCKS ? 0.42 : 0.32;
    player.applyKnockback({ x: 0, z: 0 }, rebound);
  } catch {
    // Ignore
  }
}

/**
 * Vanilla Mace radial knockback shockwave around the smashed target (3.5-block radius).
 */
function triggerMaceSmashShockwave(dimension, center, attacker, primaryTargetId, fallDistance) {
  const A = DOOM_CONFIG.AUTHRIFT;
  const heavy = fallDistance >= A.MACE_HEAVY_FALL_BLOCKS;
  const radius = A.MACE_SHOCKWAVE_RADIUS;

  let nearby = [];
  try {
    nearby = dimension.getEntities({ location: center, maxDistance: radius });
  } catch {
    return;
  }

  for (const ent of nearby) {
    if (!isDamageableLivingTarget(ent, attacker.id)) continue;
    if (ent.id === primaryTargetId) continue;

    const dx = ent.location.x - center.x;
    const dz = ent.location.z - center.z;
    const dist = Math.hypot(dx, dz);
    const falloff = Math.max(0.35, 1.0 - dist / (radius + 0.5));
    const hStr = (heavy ? 2.15 : 1.35) * falloff;
    const vStr = heavy ? 0.58 : 0.38;

    applyDirectionalKnockback(ent, dx, dz, hStr, vStr);
  }
}

// ==========================================
// HELICOPTER SPIN AUDIO ENGINE (SMOOTH FADE-IN, SEAMLESS LOOP, SMOOTH FADE-OUT)
// ==========================================

function playSpinChannel(player, soundId, volume, pitch, listenerIds) {
  if (!isValidEntity(player)) return;
  let nearby = [];
  try {
    nearby = player.dimension.getPlayers({ location: player.location, maxDistance: 28 });
  } catch {
    nearby = [player];
  }
  for (const p of nearby) {
    if (!isValidEntity(p)) continue;
    listenerIds.add(p.id);
    const dist = Math.hypot(
      p.location.x - player.location.x,
      p.location.y - player.location.y,
      p.location.z - player.location.z
    );
    const atten = dist <= 10 ? 1.0 : Math.max(0.25, 1.0 - (dist - 10) / 22);
    try {
      p.playSound(soundId, { volume: volume * atten, pitch });
    } catch {
      // Ignore
    }
  }
}

function stopSoundIdsForListeners(listenerIds, soundIds) {
  for (const p of world.getAllPlayers()) {
    if (!isValidEntity(p) || !listenerIds.has(p.id)) continue;
    for (const sid of soundIds) {
      try {
        p.runCommand(`stopsound @s ${sid}`);
      } catch {
        // Ignore
      }
    }
  }
}

function triggerSmoothSpinFadeOut(player, listenerIds, hadSpinStarted) {
  stopSoundIdsForListeners(listenerIds, ALL_ACTIVE_SPIN_SOUNDS);
  stopSoundIdsForListeners(listenerIds, ALL_FADEOUT_SPIN_SOUNDS);

  if (!hadSpinStarted || !isValidEntity(player)) return;

  const tailListeners = new Set(listenerIds);
  tailListeners.add(player.id);

  playSpinChannel(player, "doom:authrift.spin_out_1", 0.46, 0.96, tailListeners);

  system.runTimeout(() => {
    stopSoundIdsForListeners(tailListeners, ["doom:authrift.spin_out_1"]);
    if (isValidEntity(player)) {
      playSpinChannel(player, "doom:authrift.spin_out_2", 0.24, 0.84, tailListeners);
    }
  }, 4);

  system.runTimeout(() => {
    stopSoundIdsForListeners(tailListeners, ["doom:authrift.spin_out_2"]);
    if (isValidEntity(player)) {
      playSpinChannel(player, "doom:authrift.spin_out_3", 0.10, 0.72, tailListeners);
    }
  }, 8);

  system.runTimeout(() => {
    stopSoundIdsForListeners(tailListeners, ["doom:authrift.spin_out_3"]);
  }, 12);
}

export function recoverAuthriftOnJoin(player) {
  if (!isValidEntity(player)) return;
  clearSpinCrosshair(player);
  maceFallTrackers.delete(player.id);
  try {
    if (player.getDynamicProperty(DOOM_CONFIG.AUTHRIFT.PENDING_PROP) === true) {
      restoreAuthriftToPlayer(player, null, player.selectedSlotIndex);
      player.sendMessage("§5§l[Authrift]§r §7Your hammer returned to your hand.");
      debugLog(`Recovered in-flight Authrift for rejoining player ${player.name}.`);
    }
  } catch {
    // Ignore
  }
}

export function handleThrowerDeath(player) {
  if (!isValidEntity(player)) return;
  cancelAuthriftCharge(player, true);
  maceFallTrackers.delete(player.id);

  const active = activeThrows.get(player.id);
  if (!active) return;

  activeThrows.delete(player.id);
  if (active.loopId !== null) {
    try { system.clearRun(active.loopId); } catch { /* ignore */ }
  }
  if (isValidEntity(active.projEntity)) {
    try { active.projEntity.remove(); } catch { /* ignore */ }
  }

  markPendingAuthrift(player, false);
  try {
    player.dimension.spawnItem(active.savedItem.clone(), {
      x: player.location.x,
      y: player.location.y + 0.5,
      z: player.location.z
    });
  } catch {
    // Ignore
  }
}

// ==========================================
// 1. SINGLE-TAP MELEE + FULL VANILLA MACE FALL-SMASH HANDLER
//    - Normal tap: +12 damage
//    - Short jump crit (<=1.5 blocks): 150% (18) damage
//    - Mace Fall Smash (>1.5 blocks): Base/Crit + Uncapped Vanilla Mace Fall Bonus (+4/blk first 3, +2/blk next 5, +1/blk beyond 8)
//      + Negates Fall Damage + Radial 3.5-block Knockback Shockwave + Mace Smash Audio/VFX!
// ==========================================

export function handleAuthriftMeleeHurt(hurtEvent) {
  const target = hurtEvent.hurtEntity;
  const attacker = hurtEvent.damageSource?.damagingEntity;
  const cause = hurtEvent.damageSource?.cause;

  if (!isValidEntity(target) || !isValidEntity(attacker)) return;
  if (attacker.typeId !== "minecraft:player") return;
  if (cause !== EntityDamageCause.entityAttack) return;
  if (bonusDamageGuard.has(target.id)) return;

  const slot = attacker.selectedSlotIndex;
  const held = getMainhandItem(attacker);
  if (!isAuthriftStack(held)) return;

  // Deduct 1 durability per melee strike in Survival (out of 2500)
  const { stack: wornStack } = applyAuthriftDurabilityWear(held.clone(), 1, attacker);
  try {
    attacker.getComponent("minecraft:inventory")?.container?.setItem(slot, wornStack);
  } catch {
    // Ignore
  }

  const A = DOOM_CONFIG.AUTHRIFT;
  const fallDist = getEffectiveMaceFallDistance(attacker);

  let isFallingCrit = false;
  try {
    const vel = attacker.getVelocity();
    isFallingCrit = !attacker.isOnGround && vel.y < -0.08 && !attacker.isInWater;
  } catch {
    isFallingCrit = false;
  }

  const hitPos = {
    x: target.location.x,
    y: target.location.y + 1.05,
    z: target.location.z
  };

  // --- CASE A: MACE FALL-HEIGHT SMASH ATTACK (> 1.5 blocks fallen!) ---
  if (fallDist > A.MACE_MIN_FALL_BLOCKS) {
    const heavy = fallDist >= A.MACE_HEAVY_FALL_BLOCKS;
    const fallBonus = Math.round(computeMaceFallBonusDamage(fallDist));
    const critBaseTarget = Math.round(A.BASE_DAMAGE * A.CRIT_MULTIPLIER); // 18
    const dealt = hurtEvent.damage || 0;
    const critTopUp = dealt > 0 && dealt < critBaseTarget - 0.5 ? (critBaseTarget - dealt) : 0;
    const extraTotal = Math.max(1, Math.round(critTopUp + fallBonus));

    // Shatter Dr. Doom's Sovereign Aegis instantly on Heavy Smash (>= 5 blocks)!
    if (heavy && target.typeId === DOOM_CONFIG.ENTITY_ID && isBossAegisActive(target.id)) {
      shatterSovereignAegis(target, true, attacker);
    }

    // Apply full Mace fall-charged bonus damage (override bypasses same-tick melee i-frames cleanly!)
    bonusDamageGuard.add(target.id);
    try {
      target.applyDamage(extraTotal, {
        cause: EntityDamageCause.override,
        damagingEntity: attacker
      });
    } catch {
      try { target.applyDamage(extraTotal); } catch { /* ignore */ }
    }
    system.runTimeout(() => bonusDamageGuard.delete(target.id), 1);

    // Negate thrower's fall damage + crisp Mace rebound hop!
    consumeMaceFallAndNegateFallDamage(attacker, fallDist);

    // Radial 3.5-block Mace shockwave knockback to surrounding mobs
    triggerMaceSmashShockwave(target.dimension, target.location, attacker, target.id, fallDist);

    // Authentic Mace Smash audio + crisp VFX + camera punch!
    const targetOnGround = Boolean(target.isOnGround);
    const maceSfx = !targetOnGround
      ? "mace.smash_air"
      : heavy
        ? "mace.heavy_smash_ground"
        : "mace.smash_ground";

    playArenaSound(target.dimension, hitPos, maceSfx, { volume: 1.0, pitch: 1.0 }, 56);
    playArenaSound(target.dimension, hitPos, "random.anvil_land", { volume: heavy ? 0.8 : 0.45, pitch: heavy ? 0.65 : 1.15 }, 44);

    try {
      target.dimension.spawnParticle("minecraft:smash_ground_particle", target.location);
      target.dimension.spawnParticle("minecraft:critical_hit_emitter", hitPos);
      target.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_SLASH, hitPos);
      if (heavy) {
        target.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_SHOCKWAVE, target.location);
      }
    } catch {
      // Ignore
    }

    triggerCameraShake(
      target.dimension,
      hitPos,
      heavy ? 36 : 20,
      heavy ? 0.36 : 0.20,
      heavy ? 0.28 : 0.16,
      "positional"
    );

    debugLog(
      `Authrift Mace ${heavy ? "§cHEAVY SMASH" : "§eSMASH"}§r! Fall: §b${fallDist.toFixed(1)} blk§r -> +${fallBonus} Mace bonus (total ~${Math.round(dealt + extraTotal)} dmg, fall damage negated!).`
    );
    return;
  }

  // --- CASE B: NORMAL GROUND SINGLE-TAP (+12) ---
  if (!isFallingCrit) {
    try {
      target.dimension.spawnParticle("minecraft:totem_particle", hitPos);
      attacker.runCommand("camerashake add @s 0.08 0.10 positional");
    } catch {
      // Ignore
    }
    playArenaSound(target.dimension, hitPos, "mob.irongolem.attack", { volume: 0.72, pitch: 0.78 }, 28);
    playArenaSound(target.dimension, hitPos, "random.anvil_land", { volume: 0.28, pitch: 1.32 }, 24);
    return;
  }

  // --- CASE C: SHORT-HOP FALLING CRIT (150% = 18 dmg) ---
  const targetCritDmg = Math.round(A.BASE_DAMAGE * A.CRIT_MULTIPLIER); // 18 damage (150%)
  const dealt = hurtEvent.damage || 0;

  if (dealt > 0 && dealt < targetCritDmg - 0.5) {
    const bonus = Math.round(targetCritDmg - dealt);
    bonusDamageGuard.add(target.id);
    try {
      target.applyDamage(bonus, {
        cause: EntityDamageCause.override,
        damagingEntity: attacker
      });
    } catch {
      // Ignore
    }
    system.runTimeout(() => bonusDamageGuard.delete(target.id), 1);
  }

  try {
    target.dimension.spawnParticle("minecraft:critical_hit_emitter", hitPos);
    target.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_SLASH, hitPos);
    attacker.runCommand("camerashake add @s 0.16 0.14 positional");
  } catch {
    // Ignore
  }
  playArenaSound(target.dimension, hitPos, "mob.irongolem.attack", { volume: 0.90, pitch: 0.65 }, 32);
  playArenaSound(target.dimension, hitPos, "random.anvil_land", { volume: 0.55, pitch: 1.48 }, 32);
  debugLog(`Authrift Crit -> §d150% (${targetCritDmg} dmg)§r!`);
}

// ==========================================
// 2. HOLD-TO-CHARGE (NO LOADING BAR — TRIDENT CROSSHAIR + HELICOPTER SPIN LOOP + 2x REDUCED PARTICLES!)
// ==========================================

function getEffectiveAuthriftChargeTicks(player) {
  return isWearingMysticCloak(player)
    ? DOOM_CONFIG.MYSTIC_CLOAK.AUTHRIFT_FAST_CHARGE_TICKS
    : DOOM_CONFIG.AUTHRIFT.CHARGE_TICKS;
}

export function handleAuthriftStartUse(event) {
  const player = event.source;
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return;
  if (!isAuthriftStack(event.itemStack)) return;
  if (activeThrows.has(player.id)) return;

  cancelAuthriftCharge(player, true);

  const slotIndex = player.selectedSlotIndex;
  const startTick = system.currentTick;
  const A = DOOM_CONFIG.AUTHRIFT;
  const listenerIds = new Set([player.id]);

  stopSoundIdsForListeners(listenerIds, ALL_ACTIVE_SPIN_SOUNDS);
  stopSoundIdsForListeners(listenerIds, ALL_FADEOUT_SPIN_SOUNDS);

  // Show Trident-style dead-center aiming crosshair immediately while spinning!
  showSpinCrosshair(player, false);

  // Instant plate-detachment metallic sound!
  playArenaSound(player.dimension, player.location, "random.anvil_land", { volume: 0.55, pitch: 1.75 }, 24);
  playArenaSound(player.dimension, player.location, "beacon.activate", { volume: 0.35, pitch: 1.4 }, 24);

  const state = {
    startTick,
    slotIndex,
    readyPlayed: false,
    fadeStage: 0,
    nextLoopTick: 0,
    loopToggle: false,
    listenerIds,
    loopId: null
  };

  state.loopId = system.runInterval(() => {
    if (!isValidEntity(player) || !chargingPlayers.has(player.id)) {
      if (state.loopId !== null) system.clearRun(state.loopId);
      chargingPlayers.delete(player.id);
      return;
    }

    const currentItem = getMainhandItem(player);
    if (player.selectedSlotIndex !== state.slotIndex || !isAuthriftStack(currentItem)) {
      cancelAuthriftCharge(player, false);
      return;
    }

    const now = system.currentTick;
    const elapsed = now - state.startTick;

    // --- SMOOTH MULTI-STAGE HELICOPTER BLADE FADE-IN (0.40s -> 1.90s) ---
    if (state.fadeStage === 0 && elapsed >= 8) {
      state.fadeStage = 1;
      playSpinChannel(player, "doom:authrift.spin_in_1", 0.16, 0.72, state.listenerIds);
    } else if (state.fadeStage === 1 && elapsed >= 16) {
      state.fadeStage = 2;
      playSpinChannel(player, "doom:authrift.spin_in_2", 0.38, 0.86, state.listenerIds);
    } else if (state.fadeStage === 2 && elapsed >= 26) {
      state.fadeStage = 3;
      stopSoundIdsForListeners(state.listenerIds, ["doom:authrift.spin_in_1"]);
      playSpinChannel(player, "doom:authrift.spin_in_3", 0.64, 1.00, state.listenerIds);
    } else if (state.fadeStage === 3 && elapsed >= 38) {
      state.fadeStage = 4;
      stopSoundIdsForListeners(state.listenerIds, ["doom:authrift.spin_in_2"]);
      playSpinChannel(player, "doom:authrift.spin_loop_1", 0.85, 1.12, state.listenerIds);
      state.loopToggle = true;
      state.nextLoopTick = now + A.SPIN_LOOP_TICKS;
      system.runTimeout(() => {
        stopSoundIdsForListeners(state.listenerIds, ["doom:authrift.spin_in_3"]);
      }, 6);
    } else if (state.fadeStage === 4 && now >= state.nextLoopTick) {
      const nextCh = state.loopToggle ? "doom:authrift.spin_loop_2" : "doom:authrift.spin_loop_1";
      const prevCh = state.loopToggle ? "doom:authrift.spin_loop_1" : "doom:authrift.spin_loop_2";
      state.loopToggle = !state.loopToggle;
      state.nextLoopTick = now + A.SPIN_LOOP_TICKS;

      playSpinChannel(player, nextCh, 0.85, 1.12, state.listenerIds);
      system.runTimeout(() => {
        stopSoundIdsForListeners(state.listenerIds, [prevCh]);
      }, 5);
    }

    // Keep Trident-style crosshair crisp & persistent as long as player keeps spinning
    if (elapsed % 10 === 0) {
      showSpinCrosshair(player, state.readyPlayed);
    }

    // 2x reduced energy sparks while spinning (every 12 ticks instead of 6)
    if (elapsed >= 12 && elapsed % 12 === 0) {
      try {
        const view = player.getViewDirection();
        player.dimension.spawnParticle("minecraft:totem_particle", {
          x: player.location.x + view.x * 0.9 + (Math.random() - 0.5) * 0.35,
          y: player.location.y + 1.2 + (Math.random() - 0.5) * 0.25,
          z: player.location.z + view.z * 0.9 + (Math.random() - 0.5) * 0.35
        });
      } catch {
        // Ignore
      }
    }

    // --- 3.0s FULLY CHARGED AUDIO + 2x LIGHTER FLASH + GOLD CROSSHAIR ---
    const reqTicks = getEffectiveAuthriftChargeTicks(player);
    if (!state.readyPlayed && elapsed >= reqTicks) {
      state.readyPlayed = true;
      showSpinCrosshair(player, true);
      playArenaSound(player.dimension, player.location, "beacon.power", { volume: 0.85, pitch: 1.6 }, 32);
      playArenaSound(player.dimension, player.location, "note.bell", { volume: 0.85, pitch: 1.8 }, 32);
      try {
        player.dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_FLASH, player.location);
      } catch {
        // Ignore
      }
      debugLog(`Authrift -> Fully charged (${(reqTicks / 20).toFixed(1)}s) — audio chime fired!`);
    }
  }, 2);

  chargingPlayers.set(player.id, state);
}

export function cancelAuthriftCharge(player, instantStop = false) {
  if (!isValidEntity(player)) return;
  const st = chargingPlayers.get(player.id);
  if (!st) return;

  chargingPlayers.delete(player.id);
  if (st.loopId !== null) {
    try { system.clearRun(st.loopId); } catch { /* ignore */ }
  }
  clearSpinCrosshair(player);

  if (instantStop) {
    stopSoundIdsForListeners(st.listenerIds, ALL_ACTIVE_SPIN_SOUNDS);
    stopSoundIdsForListeners(st.listenerIds, ALL_FADEOUT_SPIN_SOUNDS);
  } else {
    triggerSmoothSpinFadeOut(player, st.listenerIds, st.fadeStage > 0);
  }
}

export function handleAuthriftRelease(event) {
  const player = event.source;
  if (!isValidEntity(player) || player.typeId !== "minecraft:player") return;

  const st = chargingPlayers.get(player.id);
  if (!st) return;

  const elapsed = system.currentTick - st.startTick;
  const slotIndex = st.slotIndex;
  const hadSpin = st.fadeStage > 0;
  const listeners = st.listenerIds;

  chargingPlayers.delete(player.id);
  if (st.loopId !== null) {
    try { system.clearRun(st.loopId); } catch { /* ignore */ }
  }

  clearSpinCrosshair(player);
  triggerSmoothSpinFadeOut(player, listeners, hadSpin);

  if (elapsed < getEffectiveAuthriftChargeTicks(player)) {
    return;
  }

  launchAuthrift(player, slotIndex);
}

// ==========================================
// 3. LAUNCH, 5x5x5 BLOCK DESTRUCTION (EXCEPT BEDROCK), 350% / 200% DAMAGE & SONIC BOOM RETURN
//    (All throw-attack particle counts reduced by 2x!)
// ==========================================

function isSolidImpactBlock(block) {
  if (!block || block.isAir || block.isLiquid) return false;
  return !PASS_THROUGH_BLOCKS.has(block.typeId);
}

function isDamageableLivingTarget(entity, throwerId) {
  if (!isValidEntity(entity)) return false;
  if (entity.id === throwerId) return false;
  if (NON_LIVING_EXCLUSIONS.has(entity.typeId)) return false;
  try {
    return Boolean(entity.getComponent("minecraft:health"));
  } catch {
    return false;
  }
}

function destroy5x5x5ExceptBedrock(dimension, center) {
  const cx = Math.floor(center.x);
  const cy = Math.floor(center.y);
  const cz = Math.floor(center.z);
  const half = DOOM_CONFIG.AUTHRIFT.DESTROY_HALF_EXTENT;
  let destroyed = 0;

  for (let dx = -half; dx <= half; dx++) {
    for (let dy = -half; dy <= half; dy++) {
      for (let dz = -half; dz <= half; dz++) {
        try {
          const blk = dimension.getBlock({ x: cx + dx, y: cy + dy, z: cz + dz });
          if (!blk || blk.isAir) continue;
          if (
            blk.typeId === "minecraft:bedrock" ||
            blk.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.BADROCK ||
            blk.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_CANOPY ||
            blk.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.VOID_VEIL ||
            blk.typeId === DOOM_CONFIG.LAMPADIA.BLOCKS.CITADEL_PORTAL ||
            isInsideDeathRoom(dimension, cx + dx, cy + dy, cz + dz)
          ) continue;
          blk.setType("minecraft:air");
          destroyed++;
        } catch {
          // Out of vertical/chunk bounds
        }
      }
    }
  }
  return destroyed;
}

function deal5x5x5AoEDamage(dimension, center, thrower, directTargetId = null) {
  const A = DOOM_CONFIG.AUTHRIFT;
  const aoeDmg = Math.round(A.BASE_DAMAGE * A.AOE_THROW_MULTIPLIER); // 200% = 24 damage
  const lim = A.AOE_HALF_EXTENT;

  let nearby = [];
  try {
    nearby = dimension.getEntities({ location: center, maxDistance: 4.8 });
  } catch {
    return 0;
  }

  let hitCount = 0;
  for (const ent of nearby) {
    if (!isDamageableLivingTarget(ent, thrower.id)) continue;
    if (directTargetId && ent.id === directTargetId) continue;

    const dx = Math.abs(ent.location.x - center.x);
    const dy = Math.abs((ent.location.y + 0.8) - center.y);
    const dz = Math.abs(ent.location.z - center.z);
    if (dx > lim || dy > lim || dz > lim) continue;

    if (ent.typeId === DOOM_CONFIG.ENTITY_ID && isBossAegisActive(ent.id)) {
      shatterSovereignAegis(ent, true, thrower);
    }

    try {
      ent.applyDamage(aoeDmg, {
        cause: EntityDamageCause.entityExplosion,
        damagingEntity: thrower
      });
    } catch {
      try { ent.applyDamage(aoeDmg); } catch { /* ignore */ }
    }

    applyDirectionalKnockback(
      ent,
      ent.location.x - center.x,
      ent.location.z - center.z,
      1.75,
      0.50
    );
    hitCount++;
  }
  return hitCount;
}

/**
 * 2x cleaner impact explosion feedback (uses dedicated 50%-particle Authrift emitters + single large_explosion).
 */
function spawnExplosionFeedback(dimension, pos) {
  try {
    dimension.spawnParticle("minecraft:large_explosion", pos);
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_SHOCKWAVE, pos);
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_FLASH, pos);
    dimension.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_SLASH, pos);
  } catch {
    // Ignore
  }
  playArenaSound(dimension, pos, "random.explode", { volume: 1.0, pitch: 0.80 }, 64);
  playArenaSound(dimension, pos, "random.anvil_land", { volume: 0.9, pitch: 0.55 }, 56);
  triggerCameraShake(dimension, pos, 52, 0.46, 0.38, "positional");
}

function launchAuthrift(player, slotIndex) {
  if (!isValidEntity(player) || activeThrows.has(player.id)) return;

  const inv = player.getComponent("minecraft:inventory");
  const container = inv?.container;
  if (!container) return;

  const held = container.getItem(slotIndex);
  if (!isAuthriftStack(held)) return;

  const { stack: wornItem, broke } = applyAuthriftDurabilityWear(held.clone(), 2, player);

  try {
    container.setItem(slotIndex, undefined);
  } catch {
    return;
  }
  if (!broke) {
    markPendingAuthrift(player, true);
  }

  const A = DOOM_CONFIG.AUTHRIFT;
  const dim = player.dimension;
  const dir = player.getViewDirection();
  const dirLen = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const vx = dir.x / dirLen;
  const vy = dir.y / dirLen;
  const vz = dir.z / dirLen;

  let curPos = {
    x: player.location.x + vx * 1.15,
    y: player.location.y + 1.45 + vy * 1.15,
    z: player.location.z + vz * 1.15
  };

  let projEntity;
  try {
    projEntity = dim.spawnEntity(DOOM_CONFIG.AUTHRIFT_PROJECTILE_ID, curPos);
    setDoomProp(projEntity, DOOM_CONFIG.PROPERTIES.FLIGHT_PHASE, "flying");
    projEntity.teleport(curPos, {
      facingLocation: { x: curPos.x + vx * 5, y: curPos.y + vy * 5, z: curPos.z + vz * 5 }
    });
  } catch {
    if (!broke) restoreAuthriftToPlayer(player, wornItem, slotIndex);
    return;
  }

  playArenaSound(dim, curPos, "mob.irongolem.throw", { volume: 1.0, pitch: 0.72 }, 48);
  playArenaSound(dim, curPos, "item.trident.throw", { volume: 1.0, pitch: 0.78 }, 48);
  try {
    dim.spawnParticle(DOOM_CONFIG.PARTICLES.AUTHRIFT_SHOCKWAVE, curPos);
  } catch {
    // Ignore
  }

  const throwSession = {
    savedItem: wornItem,
    brokeOnThrow: broke,
    slotIndex,
    projEntity,
    loopId: null
  };
  activeThrows.set(player.id, throwSession);

  let phase = "flying";
  let distanceTraveled = 0;
  let tickCount = 0;
  let reconnectTick = 0;
  let safetyTicks = 0;

  const startSonicBoomReturn = (reason) => {
    if (phase !== "flying") return;

    if (throwSession.brokeOnThrow) {
      system.clearRun(throwSession.loopId);
      activeThrows.delete(player.id);
      if (isValidEntity(projEntity)) {
        try { projEntity.remove(); } catch { /* ignore */ }
      }
      return;
    }

    phase = "returning";
    if (isValidEntity(projEntity)) {
      setDoomProp(projEntity, DOOM_CONFIG.PROPERTIES.FLIGHT_PHASE, "returning");
    }
    playArenaSound(dim, curPos, "mob.warden.sonic_boom", { volume: 1.0, pitch: 1.05 }, 72);
    try {
      dim.spawnParticle("minecraft:sonic_explosion", curPos);
    } catch {
      // Ignore
    }
    triggerCameraShake(dim, curPos, 48, 0.30, 0.30, "positional");
    debugLog(`Authrift -> §bSonic Boom Return§r (${reason})!`);
  };

  throwSession.loopId = system.runInterval(() => {
    tickCount++;
    safetyTicks++;

    if (!isValidEntity(player) || player.dimension.id !== dim.id || !isValidEntity(projEntity) || safetyTicks > 240) {
      system.clearRun(throwSession.loopId);
      activeThrows.delete(player.id);
      if (isValidEntity(projEntity)) {
        try { projEntity.remove(); } catch { /* ignore */ }
      }
      if (isValidEntity(player) && !throwSession.brokeOnThrow) {
        restoreAuthriftToPlayer(player, wornItem, slotIndex);
      }
      return;
    }

    // ==========================
    // PHASE 1: OUTBOUND FLIGHT (2x fewer trail particles: every 4 ticks)
    // ==========================
    if (phase === "flying") {
      const steps = 3;
      const stepDist = A.OUTBOUND_SPEED / steps;

      for (let s = 0; s < steps; s++) {
        curPos = {
          x: curPos.x + vx * stepDist,
          y: curPos.y + vy * stepDist,
          z: curPos.z + vz * stepDist
        };
        distanceTraveled += stepDist;

        let hitMob = null;
        try {
          const candidates = dim.getEntities({ location: curPos, maxDistance: 1.45 });
          for (const c of candidates) {
            if (isDamageableLivingTarget(c, player.id)) {
              hitMob = c;
              break;
            }
          }
        } catch {
          hitMob = null;
        }

        if (hitMob) {
          const directDmg = Math.round(A.BASE_DAMAGE * A.DIRECT_THROW_MULTIPLIER);

          if (hitMob.typeId === DOOM_CONFIG.ENTITY_ID && isBossAegisActive(hitMob.id)) {
            shatterSovereignAegis(hitMob, true, player);
          }

          try {
            hitMob.applyDamage(directDmg, {
              cause: EntityDamageCause.projectile,
              damagingEntity: player
            });
          } catch {
            try { hitMob.applyDamage(directDmg); } catch { /* ignore */ }
          }

          applyDirectionalKnockback(hitMob, vx, vz, 2.35, 0.55);
          const aoeHits = deal5x5x5AoEDamage(dim, curPos, player, hitMob.id);
          spawnExplosionFeedback(dim, curPos);

          debugLog(`Authrift Direct Hit -> 350% (${directDmg} dmg) + ${aoeHits} AoE hits (200%, 5x5x5)!`);
          startSonicBoomReturn(`mob hit: ${hitMob.typeId}`);
          break;
        }

        let hitBlock = null;
        try {
          const blk = dim.getBlock({
            x: Math.floor(curPos.x),
            y: Math.floor(curPos.y),
            z: Math.floor(curPos.z)
          });
          if (isSolidImpactBlock(blk)) hitBlock = blk;
        } catch {
          // Out of bounds
        }

        if (hitBlock) {
          const destroyed = destroy5x5x5ExceptBedrock(dim, curPos);
          const aoeHits = deal5x5x5AoEDamage(dim, curPos, player, null);
          spawnExplosionFeedback(dim, curPos);

          debugLog(`Authrift 5x5x5 impact -> destroyed ${destroyed} blocks (bedrock spared) + ${aoeHits} AoE hits.`);
          startSonicBoomReturn(`block hit: ${hitBlock.typeId}`);
          break;
        }

        if (distanceTraveled >= A.MAX_RANGE) {
          startSonicBoomReturn("max Trident range (48 blocks)");
          break;
        }
      }

      try {
        projEntity.teleport(curPos, {
          facingLocation: { x: curPos.x + vx * 5, y: curPos.y + vy * 5, z: curPos.z + vz * 5 }
        });
        if (tickCount % 4 === 0) {
          dim.spawnParticle("minecraft:totem_particle", curPos);
        }
      } catch {
        // Ignore
      }
      return;
    }

    // ==========================
    // PHASE 2: SONIC BOOM RETURN (2x fewer trail particles: every 4 ticks)
    // ==========================
    if (phase === "returning") {
      const pView = player.getViewDirection();
      const handTarget = {
        x: player.location.x + pView.x * 1.05,
        y: player.location.y + 1.35 + pView.y * 0.4,
        z: player.location.z + pView.z * 1.05
      };

      const rx = handTarget.x - curPos.x;
      const ry = handTarget.y - curPos.y;
      const rz = handTarget.z - curPos.z;
      const dist = Math.hypot(rx, ry, rz);

      if (dist <= A.RETURN_SPEED + 0.45) {
        curPos = handTarget;
        phase = "reconnecting";
        reconnectTick = 0;
        setDoomProp(projEntity, DOOM_CONFIG.PROPERTIES.FLIGHT_PHASE, "reconnecting");
        playArenaSound(dim, curPos, "random.anvil_use", { volume: 0.75, pitch: 1.55 }, 24);
        playArenaSound(dim, curPos, "item.trident.return", { volume: 0.9, pitch: 1.15 }, 24);
        try {
          projEntity.teleport(curPos, {
            facingLocation: {
              x: curPos.x + pView.x * 5,
              y: curPos.y + pView.y * 5,
              z: curPos.z + pView.z * 5
            }
          });
        } catch {
          // Ignore
        }
        return;
      }

      const nx = rx / dist;
      const ny = ry / dist;
      const nz = rz / dist;
      curPos = {
        x: curPos.x + nx * A.RETURN_SPEED,
        y: curPos.y + ny * A.RETURN_SPEED,
        z: curPos.z + nz * A.RETURN_SPEED
      };

      try {
        projEntity.teleport(curPos, {
          facingLocation: { x: handTarget.x, y: handTarget.y, z: handTarget.z }
        });
        if (tickCount % 4 === 0) {
          dim.spawnParticle("minecraft:sonic_explosion", curPos);
        }
      } catch {
        // Ignore
      }
      return;
    }

    // ==========================
    // PHASE 3: PIECE RECONNECT AT HAND (0.45s) -> SNAP BACK INTO INVENTORY
    // ==========================
    if (phase === "reconnecting") {
      reconnectTick++;
      const pView = player.getViewDirection();
      const hoverSpot = {
        x: player.location.x + pView.x * 1.15,
        y: player.location.y + 1.28 + pView.y * 0.45,
        z: player.location.z + pView.z * 1.15
      };

      try {
        projEntity.teleport(hoverSpot, {
          facingLocation: {
            x: hoverSpot.x + pView.x * 5,
            y: hoverSpot.y + pView.y * 5,
            z: hoverSpot.z + pView.z * 5
          }
        });
      } catch {
        // Ignore
      }

      if (reconnectTick === 6) {
        playArenaSound(dim, hoverSpot, "random.anvil_land", { volume: 0.6, pitch: 1.85 }, 24);
        try {
          dim.spawnParticle("minecraft:critical_hit_emitter", hoverSpot);
        } catch {
          // Ignore
        }
      }

      if (reconnectTick >= A.RECONNECT_TICKS) {
        system.clearRun(throwSession.loopId);
        activeThrows.delete(player.id);
        try {
          projEntity.remove();
        } catch {
          // Ignore
        }
        restoreAuthriftToPlayer(player, wornItem, slotIndex);
        debugLog("Authrift -> Pieces reconnected & returned cleanly to hand!");
      }
    }
  }, 1);
}
