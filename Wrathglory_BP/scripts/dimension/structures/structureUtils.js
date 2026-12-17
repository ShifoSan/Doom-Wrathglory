// High-Speed Chunk-Clipped Structure Batcher, Palette & Interactive Stamps (Milestone 5 Phase 2.6 — v0.6.2)

import { ListBlockVolume, BlockPermutation } from "@minecraft/server";
import { DOOM_CONFIG } from "../../config.js";
import { createLoreBookItem, populateChurchLootBarrel } from "../villageLore.js";

const permCache = new Map();

export function resolveSafePermutation(primaryId, states = null, fallbacks = []) {
  const key = `${primaryId}|${states ? JSON.stringify(states) : ""}`;
  if (permCache.has(key)) return permCache.get(key);

  const candidates = [{ id: primaryId, states }, ...fallbacks];
  for (const cand of candidates) {
    try {
      const p = cand.states
        ? BlockPermutation.resolve(cand.id, cand.states)
        : BlockPermutation.resolve(cand.id);
      permCache.set(key, p);
      return p;
    } catch {
      // Try next candidate
    }
  }

  const air = BlockPermutation.resolve("minecraft:air");
  permCache.set(key, air);
  return air;
}

export function getStructurePalette() {
  const B = DOOM_CONFIG.LAMPADIA.BLOCKS;
  return {
    air: resolveSafePermutation("minecraft:air"),
    badrock: resolveSafePermutation(B.BADROCK),
    ocularite: resolveSafePermutation(B.OCULARITE, { [DOOM_CONFIG.LAMPADIA.OCULARITE.STATE_KEY]: 0 }),
    pellucidite: resolveSafePermutation(B.PELLUCIDITE),
    shunstone: resolveSafePermutation(B.SHUNSTONE),
    pallidstone: resolveSafePermutation(B.PALLIDSTONE),
    watchstone: resolveSafePermutation(B.WATCHSTONE),
    voidVeil: resolveSafePermutation(B.VOID_VEIL),
    urbaLog: resolveSafePermutation(B.URBA_LOG),
    urbaLeaves: resolveSafePermutation(B.URBA_LEAVES),
    citadelPortalX: resolveSafePermutation(B.CITADEL_PORTAL, { "doom:axis": "x" }),
    citadelPortalZ: resolveSafePermutation(B.CITADEL_PORTAL, { "doom:axis": "z" }),

    // Pale architectural accents (matching Lampadia's bright bone/ivory palette!)
    palePlanks: resolveSafePermutation("minecraft:pale_oak_planks", null, [
      { id: "minecraft:birch_planks", states: null },
      { id: B.PALLIDSTONE, states: null }
    ]),
    paleFence: resolveSafePermutation("minecraft:pale_oak_fence", null, [
      { id: "minecraft:birch_fence", states: null },
      { id: "minecraft:quartz_pillar", states: null }
    ]),
    paleSlabTop: resolveSafePermutation("minecraft:pale_oak_slab", { "minecraft:vertical_half": "top" }, [
      { id: "minecraft:smooth_quartz_slab", states: { "minecraft:vertical_half": "top" } },
      { id: B.PALLIDSTONE, states: null }
    ]),
    paleStairsN: resolveSafePermutation("minecraft:pale_oak_stairs", { weirdo_direction: 3, upside_down_bit: false }, [
      { id: "minecraft:quartz_stairs", states: { weirdo_direction: 3, upside_down_bit: false } },
      { id: B.PALLIDSTONE, states: null }
    ]),
    paleStairsS: resolveSafePermutation("minecraft:pale_oak_stairs", { weirdo_direction: 2, upside_down_bit: false }, [
      { id: "minecraft:quartz_stairs", states: { weirdo_direction: 2, upside_down_bit: false } },
      { id: B.PALLIDSTONE, states: null }
    ]),
    paleStairsE: resolveSafePermutation("minecraft:pale_oak_stairs", { weirdo_direction: 0, upside_down_bit: false }, [
      { id: "minecraft:quartz_stairs", states: { weirdo_direction: 0, upside_down_bit: false } },
      { id: B.PALLIDSTONE, states: null }
    ]),
    paleStairsW: resolveSafePermutation("minecraft:pale_oak_stairs", { weirdo_direction: 1, upside_down_bit: false }, [
      { id: "minecraft:quartz_stairs", states: { weirdo_direction: 1, upside_down_bit: false } },
      { id: B.PALLIDSTONE, states: null }
    ]),
    quartzSlabBottom: resolveSafePermutation("minecraft:smooth_quartz_slab", { "minecraft:vertical_half": "bottom" }, [
      { id: "minecraft:quartz_slab", states: null },
      { id: B.PALLIDSTONE, states: null }
    ]),
    quartzSlabTop: resolveSafePermutation("minecraft:smooth_quartz_slab", { "minecraft:vertical_half": "top" }, [
      { id: "minecraft:quartz_slab", states: null },
      { id: B.PALLIDSTONE, states: null }
    ]),
    craftingTable: resolveSafePermutation("minecraft:crafting_table", null, [{ id: B.PALLIDSTONE, states: null }]),
    bookshelf: resolveSafePermutation("minecraft:bookshelf", null, [
      { id: B.WATCHSTONE, states: null }
    ]),
    beacon: resolveSafePermutation("minecraft:beacon", null, [
      { id: B.PELLUCIDITE, states: null }
    ]),
    lantern: resolveSafePermutation("minecraft:soul_lantern", { hanging: false }, [
      { id: "minecraft:lantern", states: { hanging: false } },
      { id: B.PELLUCIDITE, states: null }
    ]),
    hangingLantern: resolveSafePermutation("minecraft:soul_lantern", { hanging: true }, [
      { id: "minecraft:lantern", states: { hanging: true } },
      { id: B.PELLUCIDITE, states: null }
    ]),
    light7: resolveSafePermutation("minecraft:light_block_7", null, [
      { id: "minecraft:light_block", states: { block_light_level: 7 } },
      { id: "minecraft:air", states: null }
    ]),
    light8: resolveSafePermutation("minecraft:light_block_8", null, [
      { id: "minecraft:light_block", states: { block_light_level: 8 } },
      { id: "minecraft:air", states: null }
    ]),
    light11: resolveSafePermutation("minecraft:light_block_11", null, [
      { id: "minecraft:light_block", states: { block_light_level: 11 } },
      { id: "minecraft:air", states: null }
    ])
  };
}

export class ChunkBlockBatch {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.x0 = cx * 16;
    this.x1 = this.x0 + 15;
    this.z0 = cz * 16;
    this.z1 = this.z0 + 15;
    this.cells = new Map();
    this.postOps = [];
  }

  inChunk(x, z) {
    return x >= this.x0 && x <= this.x1 && z >= this.z0 && z <= this.z1;
  }

  set(x, y, z, permKey, perm) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (ix < this.x0 || ix > this.x1 || iz < this.z0 || iz > this.z1) return;
    if (iy < 1 || iy >= 111) return;
    const key = ((ix - this.x0) << 12) | ((iz - this.z0) << 8) | iy;
    this.cells.set(key, { x: ix, y: iy, z: iz, permKey, perm });
  }

  fillBox(x1, y1, z1, x2, y2, z2, permKey, perm) {
    const minX = Math.max(this.x0, Math.min(x1, x2));
    const maxX = Math.min(this.x1, Math.max(x1, x2));
    const minZ = Math.max(this.z0, Math.min(z1, z2));
    const maxZ = Math.min(this.z1, Math.max(z1, z2));
    const minY = Math.max(1, Math.min(y1, y2));
    const maxY = Math.min(110, Math.max(y1, y2));
    if (minX > maxX || minZ > maxZ || minY > maxY) return;

    for (let x = minX; x <= maxX; x++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let y = minY; y <= maxY; y++) {
          const key = ((x - this.x0) << 12) | ((z - this.z0) << 8) | y;
          this.cells.set(key, { x, y, z, permKey, perm });
        }
      }
    }
  }

  addStandingSign(x, y, z, rotation, text) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inChunk(ix, iz) || iy < 1 || iy >= 111) return;
    this.postOps.push({ type: "standing_sign", x: ix, y: iy, z: iz, rotation, text });
  }

  addWallSign(x, y, z, facingDirection, text) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inChunk(ix, iz) || iy < 1 || iy >= 111) return;
    this.postOps.push({ type: "wall_sign", x: ix, y: iy, z: iz, facingDirection, text });
  }

  addButton(x, y, z, facingDirection) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inChunk(ix, iz) || iy < 1 || iy >= 111) return;
    this.postOps.push({ type: "button", x: ix, y: iy, z: iz, facingDirection });
  }

  addChest(x, y, z, cardinalDirection = "north") {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inChunk(ix, iz) || iy < 1 || iy >= 111) return;
    this.postOps.push({ type: "chest", x: ix, y: iy, z: iz, cardinalDirection });
  }

  /**
   * Mounts a Glow Item Frame (facingDirection: 1=up, 2=north, 3=south, 4=west, 5=east)
   * containing a signed written Lampadia Lore Book!
   */
  addFramedLoreBook(x, y, z, facingDirection, bookId) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inChunk(ix, iz) || iy < 1 || iy >= 111) return;
    this.postOps.push({ type: "framed_lore_book", x: ix, y: iy, z: iz, facingDirection, bookId });
  }

  /**
   * Places a Church Sanctuary Barrel filled with randomized high-tier survival loot & Lampadia blocks.
   */
  addChurchLootBarrel(x, y, z, facingDirection, seed) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    if (!this.inChunk(ix, iz) || iy < 1 || iy >= 111) return;
    this.postOps.push({ type: "church_loot_barrel", x: ix, y: iy, z: iz, facingDirection, seed });
  }

  flush(dim) {
    if (this.cells.size === 0 && this.postOps.length === 0) return false;

    const groups = new Map();
    for (const entry of this.cells.values()) {
      let g = groups.get(entry.permKey);
      if (!g) {
        g = { perm: entry.perm, locs: [] };
        groups.set(entry.permKey, g);
      }
      g.locs.push({ x: entry.x, y: entry.y, z: entry.z });
    }

    const fillOpts = { ignoreChunkBoundErrors: true };
    const BATCH_MAX = 4096;

    for (const group of groups.values()) {
      const locs = group.locs;
      for (let i = 0; i < locs.length; i += BATCH_MAX) {
        const slice = locs.length > BATCH_MAX ? locs.slice(i, i + BATCH_MAX) : locs;
        try {
          dim.fillBlocks(new ListBlockVolume(slice), group.perm, fillOpts);
        } catch {
          for (let j = 0; j < slice.length; j++) {
            try {
              dim.getBlock(slice[j])?.setPermutation(group.perm);
            } catch {
              // Ignore
            }
          }
        }
      }
    }

    for (const op of this.postOps) {
      try {
        const blk = dim.getBlock({ x: op.x, y: op.y, z: op.z });
        if (!blk) continue;

        if (op.type === "standing_sign") {
          const rot = ((op.rotation % 16) + 16) % 16;
          const perm = resolveSafePermutation(
            "minecraft:pale_oak_standing_sign",
            { ground_sign_direction: rot },
            [
              { id: "minecraft:birch_standing_sign", states: { ground_sign_direction: rot } },
              { id: "minecraft:standing_sign", states: { ground_sign_direction: rot } }
            ]
          );
          blk.setPermutation(perm);
          const signComp = blk.getComponent("minecraft:sign");
          if (signComp) {
            signComp.setText(op.text);
            try { signComp.setWaxed(true); } catch { /* ignore */ }
          }
        } else if (op.type === "wall_sign") {
          const perm = resolveSafePermutation(
            "minecraft:pale_oak_wall_sign",
            { facing_direction: op.facingDirection },
            [
              { id: "minecraft:birch_wall_sign", states: { facing_direction: op.facingDirection } },
              { id: "minecraft:wall_sign", states: { facing_direction: op.facingDirection } }
            ]
          );
          blk.setPermutation(perm);
          const signComp = blk.getComponent("minecraft:sign");
          if (signComp) {
            signComp.setText(op.text);
            try { signComp.setWaxed(true); } catch { /* ignore */ }
          }
        } else if (op.type === "button") {
          const perm = resolveSafePermutation(
            "minecraft:pale_oak_button",
            { facing_direction: op.facingDirection },
            [
              { id: "minecraft:birch_button", states: { facing_direction: op.facingDirection } },
              { id: "minecraft:stone_button", states: { facing_direction: op.facingDirection } }
            ]
          );
          blk.setPermutation(perm);
        } else if (op.type === "chest") {
          const perm = resolveSafePermutation(
            "minecraft:chest",
            { "minecraft:cardinal_direction": op.cardinalDirection },
            [
              { id: "minecraft:chest", states: { facing_direction: 2 } },
              { id: "minecraft:chest", states: null }
            ]
          );
          blk.setPermutation(perm);
        } else if (op.type === "framed_lore_book") {
          const bookStack = createLoreBookItem(op.bookId);
          const framePerm = resolveSafePermutation(
            "minecraft:glow_frame",
            { facing_direction: op.facingDirection },
            [
              { id: "minecraft:frame", states: { facing_direction: op.facingDirection } }
            ]
          );
          blk.setPermutation(framePerm);

          let placedInFrame = false;
          if (bookStack) {
            try {
              const frameComp = blk.getComponent("minecraft:item_frame");
              if (frameComp && typeof frameComp.setFramedItem === "function") {
                frameComp.setFramedItem(bookStack);
                placedInFrame = true;
              }
            } catch {
              placedInFrame = false;
            }
          }

          // Fallback safety if item_frame component is ever unavailable: store book cleanly in a barrel
          if (!placedInFrame && bookStack) {
            try {
              const bPerm = resolveSafePermutation("minecraft:barrel", { facing_direction: 1 }, [
                { id: "minecraft:barrel", states: null }
              ]);
              blk.setPermutation(bPerm);
              blk.getComponent("minecraft:inventory")?.container?.setItem(13, bookStack);
            } catch {
              // Ignore
            }
          }
        } else if (op.type === "church_loot_barrel") {
          const barrelPerm = resolveSafePermutation(
            "minecraft:barrel",
            { facing_direction: op.facingDirection },
            [{ id: "minecraft:barrel", states: null }]
          );
          blk.setPermutation(barrelPerm);
          populateChurchLootBarrel(blk, op.seed);
        }
      } catch {
        // Ignore single-op errors
      }
    }

    return true;
  }
}
