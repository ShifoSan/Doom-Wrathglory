// Lampadia Village Lore Books & Randomized Church Sanctuary Loot Barrel (Milestone 5 Phase 2.6 — v0.6.2)
// Uses stable @minecraft/server 2.10.0 ItemBookComponent (zero Beta APIs!) with clean tooltip fallback.

import { ItemStack, system } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";

export const LAMPADIA_LORE_BOOKS = {
  before_the_black: {
    title: "Before the Black",
    author: "Archivist Vael",
    pages: [
      "We were the Vigilants of Lampadia.\n\nBefore the dark sealed the sky, pale stone stretched beneath a quiet pale dome. We carved Watchstone to record our sight, and walked across Ocularite that woke beneath our heels.",
      "Pellucidite gave us glass; Shunstone gave us force—stone that pushes flesh away without a hand.\n\nWe built the Curved Spire to measure the heavens, and the Astrolabe above it to anchor our realm. Then the sky went out."
    ]
  },
  the_hollow_gaze: {
    title: "The Hollow Gaze",
    author: "Warden Orin",
    pages: [
      "First the stars died. Then the villagers began to vanish.\n\nAt the edge of the black fog, something wears our shape—pale faces hanging in the air with a bright amber glow inside their jaws.",
      "Do not walk toward a lone light in the dark.\n\nBy the time you realize it is not a lantern, it is already staring at you. Once you step too close, it never stops chasing until the ground claims you."
    ]
  },
  dooms_crucible: {
    title: "Doom's Crucible",
    author: "Exile Kael",
    pages: [
      "I was not born here. Neither were you.\n\nWhen I pushed the Iron Monarch past his patience, green lightning swallowed the ground and dropped me into this lightless desert. He uses Lampadia as his crucible.",
      "Dr. Doom does not banish you to hide. He sends challengers here to break their nerve—to make you climb to the Sealed Perch and beg to return empty-handed, or fall to the Warden he bound above the Spire."
    ]
  },
  the_bent_spire: {
    title: "The Bent Spire",
    author: "Mason Soren",
    pages: [
      "Follow the glowing Waystones out of this town toward the Bent Spire.\n\nIts walls bend inward near the crown. We set Shunstone along its ribs so only steady feet can climb the spiral.",
      "Near the fortieth step hangs the Sealed Perch of Badrock. No living hand can open it from outside. Only death carries a challenger within—offering surrender to the Overworld, or another breath at the start."
    ]
  },
  the_last_rite: {
    title: "The Last Rite",
    author: "Prelate Mira",
    pages: [
      "If you read this in our empty chapel, you are the next soul Doom cast down.\n\nWe gathered our last diamond arms, rations, and pale stone into the sanctuary barrel behind this altar. Take them.",
      "Climb the Bent Spire to its highest crown. Step into the hanging Beacon Rift suspended over the shaft—it will carry you to the Grand Pale Astrolabe. Defeat what waits there, and tear open your way back to Doom."
    ]
  },
  watchmans_log: {
    title: "Watchman's Log",
    author: "Sentry Talo",
    pages: [
      "Night 14 (or Day 14—none can tell).\n\nBeds refuse to bind your soul here. Trust only the pale Waystones and the drifting wisps in the dark; they always lean toward the town, then the Spire.",
      "Keep light-footed near Shunstone ledges, and watch the rafters of high halls for hanging tongues.\n\nI leave my post for the Spire tonight. If this book still hangs here, I did not make it back."
    ]
  }
};

export function getAllLoreBookIds() {
  return Object.keys(LAMPADIA_LORE_BOOKS);
}

/**
 * Builds a real readable, signed Minecraft Written Book using stable ItemBookComponent.
 * Safely falls back to a named/lore-tagged book if the component is ever unavailable.
 */
export function createLoreBookItem(bookId) {
  const entry = LAMPADIA_LORE_BOOKS[bookId];
  if (!entry) return null;

  let stack;
  try {
    stack = new ItemStack("minecraft:writable_book", 1);
  } catch {
    try {
      stack = new ItemStack("minecraft:book", 1);
    } catch {
      return null;
    }
  }

  let signed = false;
  try {
    const bookComp = stack.getComponent("minecraft:book");
    if (bookComp && typeof bookComp.setContents === "function") {
      bookComp.setContents(entry.pages);
      if (typeof bookComp.signBook === "function") {
        // Bedrock title limit is 16 characters; all lore titles are pre-validated <= 16
        bookComp.signBook(entry.title.slice(0, 16), entry.author);
        signed = true;
      }
    }
  } catch {
    signed = false;
  }

  if (!signed) {
    try {
      stack.nameTag = `§f§l${entry.title}`;
      stack.setLore([`§7by ${entry.author}`, `§8${entry.pages[0].slice(0, 48)}...`]);
    } catch {
      // Ignore
    }
  }

  return stack;
}

// ==========================================
// RANDOMIZED CHURCH SANCTUARY LOOT BARREL
// ==========================================

function randInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function maybeEnchantGear(itemStack, candidates) {
  try {
    const enchComp = itemStack.getComponent("minecraft:enchantable");
    if (!enchComp) return;
    for (const cand of candidates) {
      if (Math.random() < cand.chance) {
        const lvl = randInt(cand.min, cand.max);
        try {
          enchComp.addEnchantment({ type: cand.id, level: lvl });
        } catch {
          // Ignore incompatible or version-specific enchantment type
        }
      }
    }
  } catch {
    // Ignore
  }
}

/**
 * Generates a randomized high-tier survival kit for the Chapel of the Borrowed Light barrel:
 *  - 2-3 pieces of Diamond Armor (random pieces, occasional light Protection/Unbreaking/Feather Falling)
 *  - 1 Diamond Sword (occasional light Sharpness/Unbreaking)
 *  - 2-3 varied Food Rations (Golden Carrots, Steak, Golden Apples, Bread/Baked Potatoes)
 *  - 4-6 randomized stacks of Lampadia native blocks (Pallidstone, Watchstone, Pellucidite, Ocularite, Shunstone)
 */
export function populateChurchLootBarrel(barrelBlock, seed = 0) {
  if (!barrelBlock) return false;
  let container = null;
  try {
    container = barrelBlock.getComponent("minecraft:inventory")?.container;
  } catch {
    return false;
  }
  if (!container) return false;

  // Mix runtime randomness cleanly with world tick/seed (Math.random() is already non-fixed per visit)
  const _salt = (seed ^ system.currentTick) & 0xff;
  void _salt;

  const loot = [];
  const B = DOOM_CONFIG.LAMPADIA.BLOCKS;

  // 1. Diamond Armor (2 to 3 randomly chosen pieces)
  const armorPool = shuffleArray([
    { id: "minecraft:diamond_helmet", ench: [{ id: "protection", min: 1, max: 2, chance: 0.55 }, { id: "unbreaking", min: 1, max: 2, chance: 0.45 }] },
    { id: "minecraft:diamond_chestplate", ench: [{ id: "protection", min: 1, max: 2, chance: 0.6 }, { id: "unbreaking", min: 1, max: 2, chance: 0.45 }] },
    { id: "minecraft:diamond_leggings", ench: [{ id: "protection", min: 1, max: 2, chance: 0.5 }, { id: "unbreaking", min: 1, max: 2, chance: 0.4 }] },
    { id: "minecraft:diamond_boots", ench: [{ id: "protection", min: 1, max: 2, chance: 0.45 }, { id: "feather_falling", min: 1, max: 2, chance: 0.55 }] }
  ]);
  const armorCount = randInt(2, 3);
  for (let i = 0; i < armorCount; i++) {
    try {
      const piece = new ItemStack(armorPool[i].id, 1);
      maybeEnchantGear(piece, armorPool[i].ench);
      loot.push(piece);
    } catch {
      // Ignore
    }
  }

  // 2. Diamond Sword (always 1, occasional 2nd backup blade rare roll)
  const swordCount = Math.random() < 0.22 ? 2 : 1;
  for (let i = 0; i < swordCount; i++) {
    try {
      const sword = new ItemStack("minecraft:diamond_sword", 1);
      maybeEnchantGear(sword, [
        { id: "sharpness", min: 1, max: 2, chance: 0.65 },
        { id: "unbreaking", min: 1, max: 2, chance: 0.45 },
        { id: "knockback", min: 1, max: 1, chance: 0.25 }
      ]);
      loot.push(sword);
    } catch {
      // Ignore
    }
  }

  // 3. Randomized Food Rations (2-3 stacks)
  const foodPool = shuffleArray([
    { id: "minecraft:cooked_beef", min: 10, max: 22 },
    { id: "minecraft:golden_carrot", min: 6, max: 14 },
    { id: "minecraft:golden_apple", min: 1, max: 3 },
    { id: "minecraft:baked_potato", min: 12, max: 24 },
    { id: "minecraft:bread", min: 10, max: 20 }
  ]);
  const foodPicks = randInt(2, 3);
  for (let i = 0; i < foodPicks; i++) {
    try {
      loot.push(new ItemStack(foodPool[i].id, randInt(foodPool[i].min, foodPool[i].max)));
    } catch {
      // Ignore
    }
  }

  // 4. Lampadia Native Building Block Stacks (randomized quantities & extra stack rolls!)
  const blockSpecs = [
    { id: B.PALLIDSTONE, min: 32, max: 64, chance: 1.0 },
    { id: B.PALLIDSTONE, min: 24, max: 64, chance: 0.55 },
    { id: B.WATCHSTONE, min: 16, max: 48, chance: 0.9 },
    { id: B.PELLUCIDITE, min: 16, max: 48, chance: 0.9 },
    { id: B.OCULARITE, min: 16, max: 40, chance: 0.85 },
    { id: B.SHUNSTONE, min: 8, max: 24, chance: 0.7 }
  ];
  for (const spec of blockSpecs) {
    if (Math.random() <= spec.chance) {
      try {
        loot.push(new ItemStack(spec.id, randInt(spec.min, spec.max)));
      } catch {
        // Ignore
      }
    }
  }

  // Place items into randomly shuffled barrel slots (0..26) so layout feels organic
  const slots = shuffleArray(Array.from({ length: container.size }, (_, idx) => idx));
  const limit = Math.min(loot.length, slots.length);
  for (let i = 0; i < limit; i++) {
    try {
      container.setItem(slots[i], loot[i]);
    } catch {
      // Ignore
    }
  }

  return true;
}
