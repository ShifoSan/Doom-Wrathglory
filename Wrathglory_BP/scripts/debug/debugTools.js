import { world, ItemStack } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import {
  isValidEntity,
  findNearestDoom,
  getAllActiveDooms,
  getHealthInfo,
  setHealthValue,
  getDoomProp,
  getEvokerPityStacks,
  setEvokerPityStacks,
  getCurrentSigilDropChance,
  isDebugEnabled,
  setDebugEnabled
} from "../utils/entityUtils.js";
import { forceDoomPhase, forceDoomState, setDoomShield } from "../boss/stateMachine.js";
import {
  castRepulsorBlast,
  activateSovereignAegis,
  castGravitySnare,
  castDoombotSummon,
  castWrathgloryCataclysm,
  executeAerialDodge
} from "../boss/abilities.js";
import { triggerArcaneBlink } from "../boss/adaptiveAI.js";
import { DOOM_DIALOGUE, playDoomLine } from "../boss/dialogue.js";
import { startSummonCutscene } from "../cutscene/summon.js";
import { unlockPlayerMovement, clearPlayerCamera } from "../utils/atmosphere.js";
import { startFinaleCutscene } from "../cutscene/finale.js";
import { triggerImpactFrame } from "../boss/impactFrames.js";
import { isBgmEnabled, setBgmEnabled, stopBgmForAll } from "../boss/bgm.js";
import {
  isLampadiaDimension,
  getLampadiaSeed,
  getGeneratedChunkCount,
  teleportToLampadia,
  returnFromLampadia
} from "../dimension/worldGen.js";
import { getActiveOculariteCount } from "../dimension/ocularite.js";
import { getLampadiaLayout } from "../dimension/lampadiaLayout.js";
import { sendPlayerToDeathRoom } from "../dimension/deathRoom.js";
import { getAllLoreBookIds, createLoreBookItem } from "../dimension/villageLore.js";
import { growUrbaTreeAt } from "../dimension/structures/urbaTree.js";
import { buildCompleteLampadiaPortal } from "../dimension/lampadiaPortal.js";
import { ensureTowerHangingPortalBuilt } from "../dimension/structures/tower.js";
import { createMysticCloakItem } from "../items/mysticCloak.js";
import {
  enterLampadiaState,
  exitLampadiaState,
  restoreLampadiaStatusHud
} from "../dimension/lampadiaManager.js";


function reply(sourceEntity, msg) {
  const formatted = `§8[§2Doom Debug§8]§r ${msg}`;
  if (isValidEntity(sourceEntity) && sourceEntity.typeId === "minecraft:player") {
    sourceEntity.sendMessage(formatted);
  } else {
    world.sendMessage(formatted);
  }
}

function resolveTargetDoom(sourceEntity) {
  if (isValidEntity(sourceEntity)) {
    const nearest = findNearestDoom(sourceEntity.dimension, sourceEntity.location, 128);
    if (nearest) return nearest;
  }
  const all = getAllActiveDooms();
  return all.length > 0 ? all[0] : null;
}

function getSpotInFront(player, distance = 5) {
  const view = player.getViewDirection();
  let fx = view.x;
  let fz = view.z;
  const len = Math.hypot(fx, fz);
  if (len < 0.01) {
    fx = 0;
    fz = 1;
  } else {
    fx /= len;
    fz /= len;
  }
  return {
    x: Math.floor(player.location.x + fx * distance),
    y: Math.floor(player.location.y),
    z: Math.floor(player.location.z + fz * distance)
  };
}

export function handleDebugScriptEvent(event) {
  const { id, message, sourceEntity } = event;
  const arg = (message || "").trim().toLowerCase();

  if (id === "doom:debug") {
    let next = !isDebugEnabled();
    if (arg === "on" || arg === "true" || arg === "1") next = true;
    else if (arg === "off" || arg === "false" || arg === "0") next = false;
    setDebugEnabled(next);
    reply(sourceEntity, `Debug mode is now ${next ? "§aENABLED" : "§cDISABLED"}§r.`);
    return;
  }

  if (id === "doom:unlock") {
    for (const p of world.getAllPlayers()) {
      unlockPlayerMovement(p);
      clearPlayerCamera(p);
      restoreLampadiaStatusHud(p);
    }
    stopBgmForAll();
    reply(sourceEntity, "Unlocked movement, cleared cameras, and stopped BGM for all players.");
    return;
  }

  if (id === "doom:help") {
    reply(
      sourceEntity,
      [
        "§aDoom: Wrathglory Debug Commands (v0.9.3)§r:",
        "§7/scriptevent doom:lampadia <enter|leave|blocks|info|structures|tp ...> §8(test Lampadia & Phase 2 structures)",
        "§7/scriptevent doom:debug <on|off|toggle>",
        "§7/scriptevent doom:sigil §8(gives Sovereign's Sigil)",
        "§7/scriptevent doom:authrift §8(gives Authrift hammer + Rifa + Mace + Redstone Block)",
        "§7/scriptevent doom:rifa §8(gives Rifa orb)",
        "§7/scriptevent doom:cloak §8(gives Mystic Cloak chestplate)",
        "§7/scriptevent doom:altar §8(builds 3x3 Obsidian ring + 2 Iron + Emerald altar)",
        "§7/scriptevent doom:cutscene §8(triggers dialogue-synced summon cutscene)",
        "§7/scriptevent doom:finale §8(triggers Kneeling Coup de Grace + Twist Finale)",
        "§7/scriptevent doom:impact <heavy|finisher|slam|orb> §8(test Impact Frames)",
        "§7/scriptevent doom:bgm <on|off|stop> §8(toggle or stop Boss BGM)",
        "§7/scriptevent doom:ability <blast|aegis|snare|clones|cataclysm|blink|dodge>",
        "§7/scriptevent doom:doombot §8(spawns a Doombot in front of you)",
        "§7/scriptevent doom:pity [reset] §8(view/reset Evoker Sigil pity chance)",
        "§7/scriptevent doom:particle <vortex|lightning|shockwave|aegis|snare|cataclysm|mist|runes|tendrils|orbaura|impact|slash>",
        "§7/scriptevent doom:phase <1|2|3>",
        "§7/scriptevent doom:state <idle|summoning|summon_gaze|heavy_strike|combat|casting|hovering|phase_shift>",
        "§7/scriptevent doom:shield <on|off|toggle>",
        "§7/scriptevent doom:hp <1-700>",
        "§7/scriptevent doom:voice <line_id>",
        "§7/scriptevent doom:status | doom:unlock"
      ].join("\n")
    );
    return;
  }

  if (!isDebugEnabled()) {
    reply(sourceEntity, "Debug mode is §cOFF§r. Run §e/scriptevent doom:debug on§r first.");
    return;
  }

  if (id === "doom:lampadia") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }

    const sub = arg || "enter";
    if (sub === "enter" || sub === "tp") {
      reply(sourceEntity, "Preparing §fLampadia§r terrain & warping you in...");
      teleportToLampadia(sourceEntity, { x: 0, z: 0 }, (p) => {
        enterLampadiaState(p);
      });
      return;
    }

    if (sub === "leave" || sub === "exit" || sub === "back") {
      exitLampadiaState(sourceEntity);
      returnFromLampadia(sourceEntity);
      reply(sourceEntity, "Returned from §fLampadia§r.");
      return;
    }

    if (sub === "blocks") {
      try {
        const c = sourceEntity.getComponent("minecraft:inventory")?.container;
        const B = DOOM_CONFIG.LAMPADIA.BLOCKS;
        c?.addItem(new ItemStack(B.BADROCK, 64));
        c?.addItem(new ItemStack(B.OCULARITE, 64));
        c?.addItem(new ItemStack(B.PELLUCIDITE, 64));
        c?.addItem(new ItemStack(B.SHUNSTONE, 64));
        c?.addItem(new ItemStack(B.PALLIDSTONE, 64));
        c?.addItem(new ItemStack(B.WATCHSTONE, 64));
        c?.addItem(new ItemStack(B.URBA_LOG, 64));
        c?.addItem(new ItemStack(B.URBA_LEAVES, 64));
        c?.addItem(new ItemStack(B.URBA_SAPLING, 16));
        reply(sourceEntity, "Granted Lampadia blocks + §eUrba Log, Urba Leaves & Urba Sapling§r!");
      } catch {
        reply(sourceEntity, "Failed to give Lampadia blocks.");
      }
      return;
    }

    if (sub === "info") {
      const inL = isLampadiaDimension(sourceEntity.dimension);
      const cx = Math.floor(sourceEntity.location.x / 16);
      const cz = Math.floor(sourceEntity.location.z / 16);
      reply(
        sourceEntity,
        `Lampadia Seed: §f${getLampadiaSeed()}§r | In Lampadia: ${inL ? "§aYES" : "§7NO"}§r | Chunk: §b(${cx}, ${cz})§r | Cached Chunks: §e${getGeneratedChunkCount()}§r | Lit Ocularite: §e${getActiveOculariteCount()}§r`
      );
      return;
    }

    if (sub === "structures" || sub === "map") {
      const L = getLampadiaLayout();
      const dST = Math.round(Math.hypot(L.tower.x, L.tower.z));
      const dVT = Math.round(Math.hypot(L.village.x - L.tower.x, L.village.z - L.tower.z));
      const dCT = Math.round(Math.hypot(L.citadel.x - L.tower.x, L.citadel.z - L.tower.z));
      reply(
        sourceEntity,
        [
          `§fLampadia Phase 2 Layout §8(seed ${L.seed})§r:`,
          `§7Spawn: §f(0, ${L.spawn.y + 1}, 0) §8-> Clue #1 at (${L.clues.spawn.x}, ${L.clues.spawn.y}, ${L.clues.spawn.z})`,
          `§7Village (4 houses): §e(${L.village.x}, ${L.village.baseY + 1}, ${L.village.z}) §8[${dVT} blk from Tower]`,
          `§7Curved Tower (56h): §b(${L.tower.x}, ${L.tower.baseY + 1}, ${L.tower.z}) §8[${dST} blk from Spawn, door ${L.tower.entranceDir}]`,
          `§7Death Room (Badrock): §c(${L.tower.x}, ${L.tower.deathRoom.minY + 1}, ${L.tower.z}) §8[+40h inside Tower]`,
          `§7Floating Citadel: §d(${L.citadel.x}, ${L.citadel.deckY + 1}, ${L.citadel.z}) §8[${dCT} blk from Tower, +30h floating]`
        ].join("\n")
      );
      return;
    }

    if (sub === "items") {
      try {
        const c = sourceEntity.getComponent("minecraft:inventory")?.container;
        const L = DOOM_CONFIG.LAMPADIA;
        c?.addItem(new ItemStack(L.ITEMS.SHUNSTONE_BOOTS, 1));
        c?.addItem(new ItemStack(L.ITEMS.GNARL_TETHER, 1));
        reply(sourceEntity, "Granted §fShunstone Boots§r and §bGnarl-Tether§r!");
      } catch {
        reply(sourceEntity, "Failed to give Phase 4 items.");
      }
      return;
    }

    if (sub === "portal_frame") {
      const spot = getSpotInFront(sourceEntity, 4);
      try {
        buildCompleteLampadiaPortal(sourceEntity.dimension, spot.x, spot.y, spot.z, "x", false);
        const c = sourceEntity.getComponent("minecraft:inventory")?.container;
        c?.addItem(new ItemStack("minecraft:torch", 1));
        reply(sourceEntity, `Built Emerald & Iron Chain portal frame at (${spot.x}, ${spot.y}, ${spot.z})! Place the §eTorch§r on the bottom middle emerald!`);
      } catch {
        reply(sourceEntity, "Failed to build Lampadia portal frame.");
      }
      return;
    }

    if (sub === "drops") {
      try {
        const c = sourceEntity.getComponent("minecraft:inventory")?.container;
        const I = DOOM_CONFIG.LAMPADIA.ITEMS;
        c?.addItem(new ItemStack(I.PIK, 16));
        c?.addItem(new ItemStack(I.GRUTE_RUNE, 4));
        c?.addItem(new ItemStack(I.GRUWAIL_RUNE, 4));
        c?.addItem(new ItemStack(I.GRUDGE_RUNE, 4));
        reply(sourceEntity, "Granted §bPik§r, §aGrute Rune§r, §9Gruwail Rune§r, and §cGrudge Rune§r!");
      } catch {
        reply(sourceEntity, "Failed to give mob drops.");
      }
      return;
    }

    if (sub === "gnarlfin") {
      const spot = getSpotInFront(sourceEntity, 5);
      try {
        sourceEntity.dimension.spawnEntity(DOOM_CONFIG.LAMPADIA.MOBS.GNARLFIN_ID, {
          x: spot.x + 0.5,
          y: spot.y + 0.2,
          z: spot.z + 0.5
        });
        reply(sourceEntity, "Spawned a §bGnarlfin§r (18 HP, 1-leg hopper, 15-blk tongue grab)!");
      } catch {
        reply(sourceEntity, "Failed to spawn Gnarlfin.");
      }
      return;
    }

    if (sub === "yelplure") {
      const spot = getSpotInFront(sourceEntity, 10);
      try {
        sourceEntity.dimension.spawnEntity(DOOM_CONFIG.LAMPADIA.MOBS.YELPLURE_ID, {
          x: spot.x + 0.5,
          y: spot.y + 1.5,
          z: spot.z + 0.5
        });
        reply(sourceEntity, "Spawned a §eYelplure§r (40 HP, glowing jaw bait -> 7x7 Terminator)!");
      } catch {
        reply(sourceEntity, "Failed to spawn Yelplure.");
      }
      return;
    }

    if (sub === "tree" || sub === "urba") {
      const spot = getSpotInFront(sourceEntity, 7);
      try {
        growUrbaTreeAt(sourceEntity.dimension, spot.x, spot.y - 1, spot.z, getLampadiaSeed() + spot.x * 17 + spot.z * 31);
        reply(sourceEntity, `Grew a giant multi-branched §eUrba Tree§r at (${spot.x}, ${spot.y}, ${spot.z})!`);
      } catch {
        reply(sourceEntity, "Failed to grow Urba Tree.");
      }
      return;
    }

    if (sub === "books") {
      try {
        const c = sourceEntity.getComponent("minecraft:inventory")?.container;
        for (const bid of getAllLoreBookIds()) {
          const bk = createLoreBookItem(bid);
          if (bk) c?.addItem(bk);
        }
        reply(sourceEntity, "Granted all §e6 signed Lampadia Lore Books§r!");
      } catch {
        reply(sourceEntity, "Failed to give lore books.");
      }
      return;
    }

    if (sub.startsWith("tp ") || ["village", "church", "watchtower", "tower", "towertop", "portal", "citadel", "deathroom", "spawn"].includes(sub)) {
      const target = sub.startsWith("tp ") ? sub.slice(3).trim() : sub;
      const L = getLampadiaLayout();
      if (target === "deathroom" || target === "death") {
        reply(sourceEntity, "Warping to §cBadrock Death Choice Room§r...");
        sendPlayerToDeathRoom(sourceEntity, { debugWarp: true });
        return;
      }
      if (target === "spawn") {
        reply(sourceEntity, "Warping to §fLampadia Spawn§r...");
        teleportToLampadia(sourceEntity, { x: 0, z: 0 }, (p) => enterLampadiaState(p));
        return;
      }
      if (target === "village") {
        reply(sourceEntity, `Warping to §eUpgraded Empty Village§r (${L.village.x}, ${L.village.z})...`);
        teleportToLampadia(sourceEntity, { x: L.village.x, y: L.village.baseY, z: L.village.z + 6, widePreload: true }, (p) => enterLampadiaState(p));
        return;
      }
      if (target === "church") {
        reply(sourceEntity, `Warping to §6Chapel of the Borrowed Light§r (${L.village.churchPos.x}, ${L.village.churchPos.z})...`);
        teleportToLampadia(sourceEntity, { x: L.village.churchPos.x + 0.5, y: L.village.baseY, z: L.village.churchPos.z + 0.5, facingLocation: { x: L.village.x + 0.5, y: L.village.baseY + 4, z: L.village.z - 25 }, widePreload: true }, (p) => enterLampadiaState(p));
        return;
      }
      if (target === "watchtower") {
        reply(sourceEntity, `Warping to §bVillage Watchtower§r (${L.village.watchtowerPos.x}, ${L.village.watchtowerPos.z})...`);
        teleportToLampadia(sourceEntity, { x: L.village.watchtowerPos.x + 0.5, y: L.village.baseY, z: L.village.watchtowerPos.z + 0.5, facingLocation: { x: L.village.x + 0.5, y: L.village.baseY + 6, z: L.village.z + 24 }, widePreload: true }, (p) => enterLampadiaState(p));
        return;
      }
      if (target === "tower") {
        reply(sourceEntity, `Warping to §bCurved Tower§r (${L.tower.x}, ${L.tower.z})...`);
        const dirOff = L.tower.entranceDir === "north" ? { x: 0, z: -26 } : L.tower.entranceDir === "south" ? { x: 0, z: 26 } : L.tower.entranceDir === "east" ? { x: 26, z: 0 } : { x: -26, z: 0 };
        teleportToLampadia(sourceEntity, { x: L.tower.x + dirOff.x, y: L.tower.baseY, z: L.tower.z + dirOff.z }, (p) => enterLampadiaState(p));
        return;
      }
      if (target === "towertop" || target === "portal") {
        reply(sourceEntity, `Warping to §bTower Parapet & Hanging Portal§r (${L.tower.x}, ${L.tower.parapetY + 1}, ${L.tower.z})...`);
        teleportToLampadia(
          sourceEntity,
          { x: L.tower.x + 7.5, y: L.tower.parapetY, z: L.tower.z + 0.5, facingLocation: L.tower.hangingPortal.center, widePreload: true },
          (p) => {
            enterLampadiaState(p);
            ensureTowerHangingPortalBuilt(p.dimension, L);
          }
        );
        return;
      }
      if (target === "citadel") {
        reply(sourceEntity, `Warping to §dGrand Floating Citadel§r (${L.citadel.x}, ${L.citadel.deckY + 1}, ${L.citadel.z})...`);
        teleportToLampadia(
          sourceEntity,
          {
            x: L.citadel.arrivalPos.x,
            y: L.citadel.deckY,
            z: L.citadel.arrivalPos.z,
            facingLocation: L.citadel.arrivalFacing,
            widePreload: true
          },
          (p) => enterLampadiaState(p)
        );
        return;
      }
    }

    reply(sourceEntity, "Usage: §e/scriptevent doom:lampadia <enter|leave|blocks|info|structures|items|portal_frame|books|drops|gnarlfin|yelplure|tree|tp spawn|village|church|watchtower|tower|towertop|citadel|deathroom>§r");
    return;
  }

  if (id === "doom:bgm") {
    if (arg === "stop") {
      stopBgmForAll();
      reply(sourceEntity, "Stopped Boss BGM for all players.");
      return;
    }
    let next = !isBgmEnabled();
    if (arg === "on" || arg === "true" || arg === "1") next = true;
    else if (arg === "off" || arg === "false" || arg === "0") next = false;
    setBgmEnabled(next);
    reply(sourceEntity, `Boss BGM (§6The Iron Monarch§r) is now ${next ? "§aENABLED" : "§cDISABLED"}§r.`);
    return;
  }

  if (id === "doom:impact") {
    const style = ["heavy", "finisher", "slam", "orb"].includes(arg) ? arg : "heavy";
    const doomRef = resolveTargetDoom(sourceEntity);
    const anchor = doomRef || sourceEntity;
    if (!isValidEntity(anchor)) {
      reply(sourceEntity, "Run as a player or spawn Doom first.");
      return;
    }
    triggerImpactFrame(anchor.dimension, anchor.location, { style, doom: doomRef, force: true });
    reply(sourceEntity, `Triggered §f§l${style.toUpperCase()}§r Impact Frame!`);
    return;
  }

  if (id === "doom:finale") {
    const doomRef = resolveTargetDoom(sourceEntity);
    if (!doomRef) {
      reply(sourceEntity, "No active §2Dr. Doom§r found nearby. Spawn one first!");
      return;
    }
    const hero = isValidEntity(sourceEntity) && sourceEntity.typeId === "minecraft:player" ? sourceEntity : null;
    startFinaleCutscene(doomRef, hero);
    reply(sourceEntity, "Triggered §a§lKneeling Coup de Grace & Fakeout Finale§r!");
    return;
  }

  if (id === "doom:pity") {
    if (arg === "reset") {
      setEvokerPityStacks(0);
      reply(sourceEntity, "Reset Evoker Sigil pity stacks to §a0 (20% drop chance)§r.");
      return;
    }
    const stacks = getEvokerPityStacks();
    const pct = Math.round(getCurrentSigilDropChance() * 100);
    reply(sourceEntity, `Evoker Sigil Pity: §e${stacks} miss(es)§r -> Next Evoker drop chance: §a${pct}%§r.`);
    return;
  }

  if (id === "doom:cloak") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    try {
      sourceEntity.getComponent("minecraft:inventory")?.container?.addItem(createMysticCloakItem());
      reply(sourceEntity, "Granted §2§lMystic Cloak§r (equip in Chestplate slot)!");
    } catch {
      reply(sourceEntity, "Failed to give Mystic Cloak.");
    }
    return;
  }

  if (id === "doom:rifa") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    try {
      sourceEntity.getComponent("minecraft:inventory")?.container?.addItem(new ItemStack(DOOM_CONFIG.RIFA_ITEM_ID, 1));
      reply(sourceEntity, "Granted §2§lRifa§r.");
    } catch {
      reply(sourceEntity, "Failed to give Rifa.");
    }
    return;
  }

  if (id === "doom:authrift") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    try {
      const c = sourceEntity.getComponent("minecraft:inventory")?.container;
      c?.addItem(new ItemStack(DOOM_CONFIG.AUTHRIFT_ITEM_ID, 1));
      c?.addItem(new ItemStack(DOOM_CONFIG.RIFA_ITEM_ID, 1));
      c?.addItem(new ItemStack("minecraft:mace", 1));
      c?.addItem(new ItemStack("minecraft:redstone_block", 1));
      reply(sourceEntity, "Granted §5§lAuthrift§r + crafting ingredients (§2Rifa§r, Mace, Redstone Block)!");
    } catch {
      reply(sourceEntity, "Failed to give Authrift.");
    }
    return;
  }

  if (id === "doom:sigil") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    try {
      const inv = sourceEntity.getComponent("minecraft:inventory");
      inv?.container?.addItem(new ItemStack(DOOM_CONFIG.SIGIL_ITEM_ID, 1));
      reply(sourceEntity, "Granted §a§lSovereign's Sigil§r.");
    } catch {
      reply(sourceEntity, "Failed to give Sovereign's Sigil.");
    }
    return;
  }

  if (id === "doom:doombot") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    const spot = getSpotInFront(sourceEntity, 4);
    try {
      sourceEntity.dimension.spawnEntity(DOOM_CONFIG.DOOMBOT_ID, {
        x: spot.x + 0.5,
        y: spot.y + 0.2,
        z: spot.z + 0.5
      });
      reply(sourceEntity, "Spawned a §7Doombot§r automaton.");
    } catch {
      reply(sourceEntity, "Failed to spawn Doombot.");
    }
    return;
  }

  if (id === "doom:altar") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    const base = getSpotInFront(sourceEntity, 5);
    const dim = sourceEntity.dimension;
    try {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const type = dx === 0 && dz === 0 ? "minecraft:iron_block" : "minecraft:obsidian";
          dim.getBlock({ x: base.x + dx, y: base.y, z: base.z + dz })?.setType(type);
        }
      }
      dim.getBlock({ x: base.x, y: base.y + 1, z: base.z })?.setType("minecraft:iron_block");
      dim.getBlock({ x: base.x, y: base.y + 2, z: base.z })?.setType("minecraft:emerald_block");

      reply(
        sourceEntity,
        `Built Doom Altar at (${base.x}, ${base.y}, ${base.z}). Throw §aSovereign's Sigil§r at the top Emerald Block!`
      );
    } catch {
      reply(sourceEntity, "Could not place altar blocks here.");
    }
    return;
  }

  if (id === "doom:cutscene") {
    if (!isValidEntity(sourceEntity) || sourceEntity.typeId !== "minecraft:player") {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    const spot = getSpotInFront(sourceEntity, 6);
    const origin = { x: spot.x + 0.5, y: spot.y + 0.2, z: spot.z + 0.5 };
    startSummonCutscene(sourceEntity.dimension, origin, sourceEntity);
    reply(sourceEntity, "Triggered dialogue-synced summoning cutscene!");
    return;
  }

  if (id === "doom:particle") {
    if (!isValidEntity(sourceEntity)) {
      reply(sourceEntity, "Run this command as a player.");
      return;
    }
    const map = {
      vortex: DOOM_CONFIG.PARTICLES.SUMMON_VORTEX,
      lightning: DOOM_CONFIG.PARTICLES.EMERALD_LIGHTNING,
      shockwave: DOOM_CONFIG.PARTICLES.SHOCKWAVE_RING,
      aegis: DOOM_CONFIG.PARTICLES.AEGIS_SHIELD,
      snare: DOOM_CONFIG.PARTICLES.GRAVITY_SNARE_RING,
      cataclysm: DOOM_CONFIG.PARTICLES.CATACLYSM_MARKER,
      mist: DOOM_CONFIG.PARTICLES.VANISH_MIST,
      impact: DOOM_CONFIG.PARTICLES.IMPACT_FLASH,
      slash: DOOM_CONFIG.PARTICLES.IMPACT_SLASH,
      runes: DOOM_CONFIG.PARTICLES.VANISH_RUNES,
      tendrils: DOOM_CONFIG.PARTICLES.VANISH_TENDRILS,
      orbaura: DOOM_CONFIG.PARTICLES.ORB_AURA
    };
    const pid = map[arg];
    if (!pid) {
      reply(sourceEntity, "Usage: §e/scriptevent doom:particle <vortex|lightning|shockwave|aegis|snare|cataclysm|mist|runes|tendrils|orbaura|impact|slash>§r");
      return;
    }
    const spot = sourceEntity.typeId === "minecraft:player" ? getSpotInFront(sourceEntity, 5) : sourceEntity.location;
    try {
      sourceEntity.dimension.spawnParticle(pid, { x: spot.x + 0.5, y: spot.y + 0.5, z: spot.z + 0.5 });
      reply(sourceEntity, `Spawned GPU particle §a${pid}§r.`);
    } catch {
      reply(sourceEntity, `Failed to spawn particle ${pid}.`);
    }
    return;
  }

  if (id === "doom:voice") {
    if (!arg || !DOOM_DIALOGUE[arg]) {
      const sample = Object.keys(DOOM_DIALOGUE).slice(0, 6).join(", ");
      reply(sourceEntity, `Unknown line ID. Try e.g.: §a${sample}§r (20 lines total).`);
      return;
    }
    const anchor = isValidEntity(sourceEntity) ? sourceEntity : resolveTargetDoom(sourceEntity);
    if (!anchor) {
      reply(sourceEntity, "No player or Dr. Doom found to play audio at.");
      return;
    }
    playDoomLine(anchor.dimension, anchor.location, arg, { force: true });
    reply(sourceEntity, `Triggered voice line §a${arg}§r.`);
    return;
  }

  const doom = resolveTargetDoom(sourceEntity);
  if (!doom) {
    reply(sourceEntity, "No active §2Dr. Doom§r found nearby. Spawn one with the altar or §e/summon doom:dr_doom§r.");
    return;
  }

  if (id === "doom:ability") {
    const phase = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.PHASE, 1);
    const target = isValidEntity(sourceEntity) && sourceEntity.typeId === "minecraft:player" ? sourceEntity : null;

    if (arg === "blast") {
      if (!target) { reply(sourceEntity, "Stand near Doom as a player."); return; }
      castRepulsorBlast(doom, target, phase);
      reply(sourceEntity, "Forced §aArcane Repulsor Blast§r.");
    } else if (arg === "aegis") {
      activateSovereignAegis(doom);
      reply(sourceEntity, "Forced §bSovereign Aegis§r.");
    } else if (arg === "snare") {
      if (!target) { reply(sourceEntity, "Stand near Doom as a player."); return; }
      castGravitySnare(doom, target, Math.max(2, phase));
      reply(sourceEntity, "Forced §2Gravity Snare§r.");
    } else if (arg === "clones") {
      castDoombotSummon(doom, target, Math.max(2, phase));
      reply(sourceEntity, "Forced §7Doombot Summon§r.");
    } else if (arg === "cataclysm") {
      castWrathgloryCataclysm(doom, target);
      reply(sourceEntity, "Forced §c§lWrathglory Cataclysm§r.");
    } else if (arg === "blink") {
      if (!target) { reply(sourceEntity, "Stand near Doom as a player."); return; }
      triggerArcaneBlink(doom, target);
      reply(sourceEntity, "Forced §bArcane Blink§r.");
    } else if (arg === "dodge") {
      executeAerialDodge(doom, target, { force: true });
      reply(sourceEntity, "Forced §bEvasive Air-Dodge (+5-6 blocks)§r.");
    } else {
      reply(sourceEntity, "Usage: §e/scriptevent doom:ability <blast|aegis|snare|clones|cataclysm|blink|dodge>§r");
    }
    return;
  }

  if (id === "doom:status") {
    const hp = getHealthInfo(doom);
    const phase = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.PHASE, 1);
    const state = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.STATE, "unknown");
    const shield = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.SHIELD_ACTIVE, false);
    const openSky = getDoomProp(doom, DOOM_CONFIG.PROPERTIES.OPEN_SKY, false);
    const loc = doom.location;
    reply(
      sourceEntity,
      `HP: §a${Math.round(hp?.current ?? 0)}/${Math.round(hp?.max ?? 700)}§r | Phase: §e${phase}§r | State: §b${state}§r | Sky: ${openSky ? "§aHOVER" : "§7WALK"}§r | Shield: ${shield ? "§aON" : "§7OFF"}§r | Pos: (${Math.floor(loc.x)}, ${Math.floor(loc.y)}, ${Math.floor(loc.z)})`
    );
    return;
  }

  if (id === "doom:phase") {
    const p = parseInt(arg, 10);
    if (![1, 2, 3].includes(p)) {
      reply(sourceEntity, "Usage: §e/scriptevent doom:phase <1|2|3>§r");
      return;
    }
    forceDoomPhase(doom, p);
    reply(sourceEntity, `Forced Dr. Doom into §ePhase ${p}§r.`);
    return;
  }

  if (id === "doom:state") {
    const ok = forceDoomState(doom, arg);
    if (!ok) {
      const states = Object.values(DOOM_CONFIG.STATES).join("|");
      reply(sourceEntity, `Invalid state. Valid: §b${states}§r`);
      return;
    }
    reply(sourceEntity, `Set §ddoom:state§r = §b${arg}§r.`);
    return;
  }

  if (id === "doom:shield") {
    const next = setDoomShield(doom, arg || "toggle");
    reply(sourceEntity, `Set §ddoom:shield_active§r = ${next ? "§aTRUE" : "§cFALSE"}§r.`);
    return;
  }

  if (id === "doom:hp") {
    const val = parseFloat(arg);
    if (Number.isNaN(val) || val < 1 || val > DOOM_CONFIG.MAX_HP) {
      reply(sourceEntity, `Usage: §e/scriptevent doom:hp <1-${DOOM_CONFIG.MAX_HP}>§r`);
      return;
    }
    setHealthValue(doom, val);
    reply(sourceEntity, `Set Dr. Doom HP to §a${Math.round(val)}/${DOOM_CONFIG.MAX_HP}§r.`);
    return;
  }
}
