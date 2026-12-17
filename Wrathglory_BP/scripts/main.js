import { world, system, ItemStack } from "@minecraft/server";
import { DOOM_CONFIG } from "./config.js";
import {
  isValidEntity,
  getEvokerPityStacks,
  setEvokerPityStacks,
  getCurrentSigilDropChance,
  debugLog
} from "./utils/entityUtils.js";
import {
  initDoomEntity,
  updateAllDooms,
  handleDoomHurt,
  handleDoomDefeated,
  handleDoomKilledPlayer
} from "./boss/stateMachine.js";
import {
  trackArcaneBolt,
  handleArcaneBoltImpact
} from "./boss/abilities.js";
import { handleGoatHornEasterEgg } from "./boss/adaptiveAI.js";
import {
  trackSigilProjectile,
  handleSigilHitBlock,
  handleSigilHitEntity
} from "./cutscene/summon.js";
import { handleFinisherHit } from "./cutscene/finale.js";
import { cleanupPlayerAtmosphereOnJoin } from "./utils/atmosphere.js";
import { handleDebugScriptEvent } from "./debug/debugTools.js";
import {
  handleLampadiaBedInteract,
  handleLampadiaEntitySpawn,
  tickLampadiaRealtime,
  tickLampadiaFast,
  tickLampadiaEnvironment,
  handleLampadiaPlayerJoin,
  handleLampadiaPlayerLeave
} from "./dimension/lampadiaManager.js";
import {
  snapshotPlayerInventory,
  handleLampadiaPlayerDie,
  handleLampadiaPlayerRespawn,
  handleDeathRoomBlockBreak,
  handleDeathRoomBlockPlaceAfter,
  handleDeathRoomExplosion,
  handleDeathRoomButtonPush
} from "./dimension/deathRoom.js";
import {
  handleGnarlfinOrTongueHit,
  handleGnarlfinDie
} from "./dimension/mobs/gnarlfinAI.js";
import {
  handleYelplureHurt,
  handleYelplureDie
} from "./dimension/mobs/yelplureAI.js";
import {
  handleUrbaLeafBreak,
  handleUrbaSaplingBoneMeal
} from "./dimension/structures/urbaTree.js";
import { handleGnarlTetherUse, handleGnarlTetherFallProtection } from "./items/lampadiaItems.js";
import {
  tickMysticCloakRealtime,
  tickMysticCloak,
  handleMysticCloakHurt,
  handleMysticCloakProjectileImpact,
  handleMysticCloakKill,
  handleMysticCloakPlayerLeave
} from "./items/mysticCloak.js";
import { handleLampadiaPortalTorchPlace, handleLampadiaPortalTorchInteract, handleLampadiaPortalBlockBreak, handleLampadiaPortalExplosion } from "./dimension/lampadiaPortal.js";



import {
  handleAuthriftStartUse,
  handleAuthriftRelease,
  handleAuthriftMeleeHurt,
  handleAuthriftFallProtection,
  tickAuthriftMaceFallTracker,
  recoverAuthriftOnJoin,
  handleThrowerDeath
} from "./items/authrift.js";

// 1. Initialize newly spawned Dr. Doom bosses & track custom projectiles
world.afterEvents.entitySpawn.subscribe((event) => {
  const entity = event.entity;
  if (!isValidEntity(entity)) return;

  if (entity.typeId === DOOM_CONFIG.ENTITY_ID) {
    initDoomEntity(entity);
    return;
  }

  if (entity.typeId === DOOM_CONFIG.SIGIL_PROJECTILE_ID) {
    trackSigilProjectile(entity);
    return;
  }

  if (entity.typeId === DOOM_CONFIG.ARCANE_BOLT_ID) {
    trackArcaneBolt(entity);
    return;
  }

  handleLampadiaEntitySpawn(entity);
});

// 2. Projectile impact handlers (Throwable Sovereign's Sigil + Arcane Repulsor Bolt + Ranged Coup de Grace)
world.afterEvents.projectileHitBlock.subscribe((event) => {
  handleSigilHitBlock(event);
  handleArcaneBoltImpact(event);
  handleMysticCloakProjectileImpact(event);
});

world.afterEvents.projectileHitEntity.subscribe((event) => {
  handleSigilHitEntity(event);
  handleArcaneBoltImpact(event);
  handleMysticCloakProjectileImpact(event);

  try {
    const hitEnt = event.getEntityHit()?.entity;
    if (isValidEntity(hitEnt) && hitEnt.typeId === DOOM_CONFIG.ENTITY_ID) {
      handleFinisherHit(hitEnt, event.source);
    }
  } catch {
    // Ignore
  }
});

// 3. Direct melee swing hook (fires even when kneeling Doom has `deals_damage: no`!)
world.afterEvents.entityHitEntity.subscribe((event) => {
  const target = event.hitEntity;
  if (!isValidEntity(target)) return;
  if (target.typeId === DOOM_CONFIG.ENTITY_ID) {
    handleFinisherHit(target, event.damagingEntity);
    return;
  }
  handleGnarlfinOrTongueHit(target, event.damagingEntity);
});

// 4. Entity Hurt handler: Authrift 150% Crits + Dr. Doom Combat / Finale / Impact Frames / Adaptive AI
world.afterEvents.entityHurt.subscribe((event) => {
  const hurt = event.hurtEntity;
  if (!isValidEntity(hurt)) return;

  handleMysticCloakHurt(event);
  handleAuthriftFallProtection(event);
  handleGnarlTetherFallProtection(event);
  handleAuthriftMeleeHurt(event);

  if (hurt.typeId === "minecraft:player") {
    snapshotPlayerInventory(hurt);
  }

  if (hurt.typeId === DOOM_CONFIG.ENTITY_ID) {
    handleDoomHurt(hurt, event);
    return;
  }
  handleGnarlfinOrTongueHit(hurt, event.damageSource?.damagingEntity);
  handleYelplureHurt(hurt, event.damageSource?.damagingEntity);
});

// 5. Item use hooks (Goat Horn Easter Egg + Authrift 3s Mjolnir Hold-to-Charge & Launch!)
world.afterEvents.itemUse.subscribe((event) => {
  handleGoatHornEasterEgg(event.source, event.itemStack);
  handleGnarlTetherUse(event);
});

world.afterEvents.itemStartUse.subscribe((event) => {
  handleAuthriftStartUse(event);
});

world.afterEvents.itemReleaseUse.subscribe((event) => {
  handleAuthriftRelease(event);
});

world.afterEvents.itemStopUse.subscribe((event) => {
  handleAuthriftRelease(event);
});

// 6. Entity deaths: Dr. Doom defeat fallback, player elimination, Evoker Sigil drop, and Allay 90% Rifa drop!
world.afterEvents.entityDie.subscribe((event) => {
  const dead = event.deadEntity;
  if (!isValidEntity(dead)) return;

  handleMysticCloakKill(dead, event.damageSource?.damagingEntity ?? null);

  if (dead.typeId === DOOM_CONFIG.ENTITY_ID) {
    handleDoomDefeated(dead, event.damageSource?.damagingEntity ?? null);
    return;
  }
  if (handleGnarlfinDie(dead)) return;
  if (handleYelplureDie(dead)) return;

  // Allay -> 90% Rifa drop!
  if (dead.typeId === DOOM_CONFIG.ALLAY_ENTITY_ID) {
    if (Math.random() < DOOM_CONFIG.RIFA_DROP_CHANCE) {
      try {
        const dropLoc = {
          x: dead.location.x,
          y: dead.location.y + 0.4,
          z: dead.location.z
        };
        dead.dimension.spawnItem(new ItemStack(DOOM_CONFIG.RIFA_ITEM_ID, 1), dropLoc);
        dead.dimension.playSound("random.orb", dropLoc, { volume: 0.9, pitch: 1.45 });
        dead.dimension.spawnParticle("minecraft:totem_particle", dropLoc);
        debugLog("Allay dropped §2§lRifa§r (90% drop chance)!");
      } catch {
        // Ignore
      }
    }
    return;
  }

  // Evoker -> Sovereign's Sigil drop w/ +10% pity
  if (dead.typeId === DOOM_CONFIG.EVOKER_ENTITY_ID) {
    const chance = getCurrentSigilDropChance();
    const roll = Math.random();

    if (roll < chance) {
      setEvokerPityStacks(0);
      try {
        const dropLoc = {
          x: dead.location.x,
          y: dead.location.y + 0.5,
          z: dead.location.z
        };
        dead.dimension.spawnItem(new ItemStack(DOOM_CONFIG.SIGIL_ITEM_ID, 1), dropLoc);
        dead.dimension.playSound("random.orb", dropLoc, { volume: 0.9, pitch: 1.35 });
        debugLog(
          `Evoker dropped §a§lSovereign's Sigil§r (${Math.round(chance * 100)}% chance)! Pity reset to 20%.`
        );
      } catch {
        // Ignore
      }
    } else {
      const nextStacks = getEvokerPityStacks() + 1;
      setEvokerPityStacks(nextStacks);
      const nextChance = Math.round(getCurrentSigilDropChance() * 100);
      debugLog(
        `Evoker missed Sigil (had ${Math.round(chance * 100)}%) -> Pity increased to §e${nextChance}%§r for next kill.`
      );
    }
    return;
  }

  if (dead.typeId === "minecraft:player") {
    handleThrowerDeath(dead);
    handleLampadiaPlayerDie(dead);
    const killer = event.damageSource?.damagingEntity;
    if (isValidEntity(killer) && killer.typeId === DOOM_CONFIG.ENTITY_ID) {
      handleDoomKilledPlayer(killer);
    }
  }
});

// 7. Restore sky fog, camera, movement, BGM & any mid-flight Authrift cleanly on player rejoin
world.afterEvents.playerSpawn.subscribe((event) => {
  if (!isValidEntity(event.player)) return;
  if (event.initialSpawn) {
    cleanupPlayerAtmosphereOnJoin(event.player);
    recoverAuthriftOnJoin(event.player);
    handleLampadiaPlayerJoin(event.player);
  }
  handleLampadiaPlayerRespawn(event.player);
});

// 8. Lightweight boss, BGM, ability, adaptive AI & battle-sky monitor (runs every 5 ticks)
system.runInterval(() => {
  updateAllDooms();
}, DOOM_CONFIG.TICK_RATE);

// 8B. Continuous 1-tick Mace fall-height tracker for Authrift fall-charged smash attacks
system.runInterval(() => {
  tickAuthriftMaceFallTracker();
  tickLampadiaRealtime();
  tickMysticCloakRealtime();
}, 1);

// 9. Toggleable debug commands via /scriptevent doom:<cmd>
system.afterEvents.scriptEventReceive.subscribe(
  (event) => {
    handleDebugScriptEvent(event);
  },
  { namespaces: ["doom"] }
);

// 10. Lampadia Dimension (Milestone 5 Phase 1.5): No-Bed rule, rejoin/leave cleanup, fast lighting/Shunstone, & streaming gen
world.beforeEvents.playerInteractWithBlock.subscribe((event) => {
  handleLampadiaBedInteract(event);
});

world.afterEvents.playerLeave.subscribe((event) => {
  handleLampadiaPlayerLeave(event.playerId);
  handleMysticCloakPlayerLeave(event.playerId);
});

system.runInterval(() => {
  tickLampadiaFast();
  tickMysticCloak();
}, 2);

system.runInterval(() => {
  tickLampadiaEnvironment();
}, 10);

// 11. Lampadia Phase 2: Strictly Death-Only Badrock Room Protection & Choice Buttons
world.beforeEvents.playerBreakBlock.subscribe((event) => {
  handleDeathRoomBlockBreak(event);
});

world.beforeEvents.explosion.subscribe((event) => {
  handleDeathRoomExplosion(event);
  handleLampadiaPortalExplosion(event);
});

world.afterEvents.buttonPush.subscribe((event) => {
  handleDeathRoomButtonPush(event);
});

// 12. Lampadia Phase 3: Urba Leaves Sapling Drop & Bone Meal Giant Tree Growth
world.afterEvents.playerBreakBlock.subscribe((event) => {
  handleUrbaLeafBreak(event);
  handleLampadiaPortalBlockBreak(event);
});

world.afterEvents.playerInteractWithBlock.subscribe((event) => {
  handleUrbaSaplingBoneMeal(event);
  handleLampadiaPortalTorchInteract(event);
});

// 13. Lampadia Mystic Green Portal Ignition & Death Room Placement Guard (100% Stable APIs — Zero Beta!)
world.afterEvents.playerPlaceBlock.subscribe((event) => {
  handleDeathRoomBlockPlaceAfter(event);
  handleLampadiaPortalTorchPlace(event);
});
