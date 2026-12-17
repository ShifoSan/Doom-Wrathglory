// Central configuration and shared constants for Doom: Wrathglory (Milestone 5 Phase 1.5 - v0.9.3)

export const DOOM_CONFIG = {
  ENTITY_ID: "doom:dr_doom",
  DOOMBOT_ID: "doom:doombot",
  ARCANE_BOLT_ID: "doom:arcane_bolt",
  ORB_ENTITY_ID: "doom:wrathglory_orb",
  SIGIL_ITEM_ID: "doom:sovereign_sigil",
  SIGIL_PROJECTILE_ID: "doom:sovereign_sigil_projectile",
  RIFA_ITEM_ID: "doom:rifa",
  AUTHRIFT_ITEM_ID: "doom:authrift",
  AUTHRIFT_PROJECTILE_ID: "doom:authrift_projectile",
  ALLAY_ENTITY_ID: "minecraft:allay",
  RIFA_DROP_CHANCE: 0.90,
  EVOKER_ENTITY_ID: "minecraft:evocation_illager",

  SIGIL_DROP_BASE_CHANCE: 0.20,
  SIGIL_PITY_INCREMENT: 0.10,
  SIGIL_PITY_WORLD_KEY: "doom:evoker_pity_stacks",
  HIGHEST_PHASE_PROP: "doom:highest_phase",

  MAX_HP: 700,

  PHASE_THRESHOLDS: {
    PHASE_2: 0.65, // 455 HP
    PHASE_3: 0.30  // 210 HP
  },

  PHASE_SHIFT_INVULN_TICKS: 40,
  PHASE_SHIFT_VOICE_DELAY_TICKS: 16,
  PHASE_SHIFT_SFX_VOLUME: 0.30,

  // Boss Soundtrack ("The Iron Monarch" — 123.82s seamless loop at low voice-safe volume)
  BGM: {
    SOUND_ID: "doom.bgm.iron_monarch",
    VOLUME: 0.19,
    LOOP_TICKS: 2470,        // 123.5s loop period matching bgm_iron_monarch.ogg (123.82s)
    ARENA_RADIUS: 100,
    WORLD_ENABLED_KEY: "doom:bgm_enabled"
  },

  // Mystic Cloak (Guaranteed Dr. Doom Boss Reward — Milestone 5 v0.9.3)
  MYSTIC_CLOAK: {
    ITEM_ID: "doom:mystic_cloak",
    ARMOR_TOUGHNESS: 8,             // +8 Armor Toughness (heavy-hit armor-pierce reduction!)
    KNOCKBACK_RESISTANCE_TIER: 3,   // +3 Knockback Resistance (strong incoming knockback damping!)
    KNOCKBACK_DAMPING_RATIO: 0.60,  // Cancels 60% of incoming combat knockback velocity
    PASSIVE_STRENGTH_AMPLIFIER: 2,  // Infinite Strength III (Level 3)
    AUTHRIFT_FAST_CHARGE_TICKS: 30, // 1.5s spin charge (down from 3.0s) when wearing Mystic Cloak!
    LEVITATE_LOOK_UP_THRESHOLD: 0.45,// Look up while sneaking mid-air to smoothly rise; level/down to glide
    AEGIS_COOLDOWN_TICKS: 140,      // 7.0s Reactive Sovereign Aegis cooldown (Epic relic rarity)
    AEGIS_MITIGATION_RATIO: 0.65,   // 65% incoming combat damage mitigated
    AEGIS_REFLECT_DAMAGE: 5,        // Counter-pulse magic damage to close attackers
    BLINK_DISTANCE: 9.5,            // Double-Sneak Arcane Blink range
    BLINK_COOLDOWN_TICKS: 100,      // 5.0s Arcane Blink cooldown
    DOUBLE_SNEAK_WINDOW_TICKS: 16,  // 0.8s double-tap Sneak window
    NIGHT_VISION_ON_THRESHOLD: 6,   // Auto Night Vision ON when ambient light <= 6
    NIGHT_VISION_OFF_THRESHOLD: 8,  // Auto Night Vision OFF when ambient light >= 8
    RANGED_EXPLOSION_POWER: 2.4,    // Explosion radius on any ranged attack while wearing cloak
    VAMPIRIC_KILL_RANGE: 7.0,       // Close-range kill radius for Vampiric Lifesteal
    VAMPIRIC_HEAL_AMOUNT: 6,        // +6 HP (3 full hearts) instant heal on close kill
    VAMPIRIC_ABSORPTION_TICKS: 300, // 15s Absorption II (+4 golden hearts) on close kill
    VAMPIRIC_ABSORPTION_AMPLIFIER: 1,
    CLOSE_REGEN_RADIUS: 4.0,        // r=4 proximity Regeneration III (effect @s regeneration 2 2 true)
    LOW_HP_SUMMON_THRESHOLD: 0.30,  // Triggers when player drops to <= 30% HP
    LOW_HP_DOOMBOT_COUNT: 5,        // Summons 5 Allied Doombots to attack enemies!
    LOW_HP_SUMMON_COOLDOWN_TICKS: 900, // 45s cooldown between 5-Doombot squad summons
    ALLY_DOOMBOT_TAG: "doom:player_ally_bot"
  },

  // Authrift Hammer (Pre-Fight Weapon — Milestone 4 Phase 1 v0.4.3)
  AUTHRIFT: {
    BASE_DAMAGE: 12,
    MAX_DURABILITY: 2500,
    CRIT_MULTIPLIER: 1.50,        // 150% = 18 damage on falling crit
    DIRECT_THROW_MULTIPLIER: 3.50,// 350% = 42 damage direct hit on thrown launch
    AOE_THROW_MULTIPLIER: 2.00,   // 200% = 24 damage across 5x5x5 AoE box
    DESTROY_HALF_EXTENT: 2,       // -2..+2 => exact 5x5x5 block destruction (125 blocks, bedrock spared)
    AOE_HALF_EXTENT: 2.75,        // Covers full 5x5x5 AoE blast box
    CHARGE_TICKS: 60,             // 3.0 seconds to fully charge
    MAX_RANGE: 48.0,              // Bedrock Trident flight range
    OUTBOUND_SPEED: 2.4,          // Blocks per tick outbound
    RETURN_SPEED: 2.9,            // Blocks per tick on Sonic Boom return
    RECONNECT_TICKS: 9,           // 0.45s visible piece-reconnect hover before snapping into hand
    SPIN_LOOP_TICKS: 34,          // Crossfaded loop interval for 2.116s authrift_spinning.ogg @ 1.12 pitch
    MACE_MIN_FALL_BLOCKS: 1.5,    // Vanilla Mace smash threshold (>1.5 blocks fallen)
    MACE_HEAVY_FALL_BLOCKS: 5.0,  // Heavy Smash audio/shockwave threshold (>=5 blocks fallen)
    MACE_SHOCKWAVE_RADIUS: 3.5,   // Vanilla Mace radial knockback radius around smashed target
    MACE_GRACE_TICKS: 3,          // 0.15s landing grace window so frame-perfect smashes never miss
    PENDING_PROP: "doom:pending_authrift"
  },

  // Impact Frames Engine
  IMPACT: {
    HEAVY_HIT_THRESHOLD: 16, // Triggers combat Impact Frame on 16+ damage crits / Mace hits
    COMBAT_COOLDOWN_TICKS: 45,
    SILHOUETTE_TICKS: 5
  },

  // Coup de Grace & True-Form Fakeout Finale Tuning (20 ticks = 1 second)
  FINALE: {
    TRIGGER_HP_THRESHOLD: 26,         // In Phase 3, hitting <=26 HP immediately locks into Kneeling Finale
    LOCK_RADIUS: 42,
    CAMERA_LOCK_PROP: "doom:camera_locked",
    FINISHER_WAIT_TIMEOUT_TICKS: 260, // 13s auto-continue safety if player hesitates
    BLACKOUT_TICKS: 96,               // 4.8s pitch blackness synced to finale_laugh.ogg (4.75s)
    REVEAL_HEIGHT: 5.5,               // Doom levitates 5-6 blocks above ground facing player
    HORIZONTAL_GAP: 6.0,              // 6-block horizontal standoff distance
    PLAYER_LIFT_HEIGHT: 6.5,          // Player slowly telekinetically lifted 6-7 blocks high
    // Exact choreography beats synced to finale_twist.ogg (22.24s) & finale_twist.srt:
    LIFT_START_TICK: 176,             // 8.8s ("Let me remind you of the gulf between us...")
    LIFT_END_TICK: 274,               // 13.7s (peaks right before "NOW FALL!")
    SLAM_START_TICK: 276,             // 13.8s ("NOW FALL!")
    SLAM_IMPACT_TICK: 286,            // 14.3s (violent ground slam -> 1 HP + Impact Frame!)
    ORB_CONJURE_TICK: 322,            // 16.1s ("Yet your defiance amused me. Take this token...")
    MIST_START_TICK: 368,             // 18.4s (heavy dark-green mist engulfs Doom)
    DOOM_VANISH_TICK: 416,            // 20.8s (Doom silently removed once fully obscured in mist)
    MIST_CLEAR_TICK: 426,             // 21.3s (IMMEDIATELY unlocks player controls & camera right after Doom leaves!)
    ORB_CHARGE_TICK: 468,             // 23.4s (Orb spins faster & flares while player is free to watch/move)
    ORB_EXPLODE_TICK: 504,            // 25.2s (3.9s after unlock: blinding detonation -> 128 Emeralds + Huge XP!)
    EMERALD_TOTAL: 128,               // 128 emeralds (16 stacks of 8 for lag-free fountain)
    EMERALD_STACK_SIZE: 8,
    XP_ORB_COUNT: 28,                 // 28 physical XP orbs + direct XP bonus
    DIRECT_XP_BONUS: 1200             // Huge XP payoff (~35+ levels!)
  },

  FLIGHT: {
    OPEN_SKY_CHECK_HEIGHT: 40,
    OPEN_SKY_CHECK_STEP: 2,
    OPEN_SKY_SCAN_INTERVAL: 15,
    DODGE_HEIGHT_MIN: 5.0,
    DODGE_HEIGHT_MAX: 6.0,
    DODGE_COOLDOWN_TICKS: 150,
    DODGE_CHANCE_BY_PHASE: {
      1: 0.22,
      2: 0.30,
      3: 0.38
    },
    DODGE_RISE_TICKS: 12,
    DODGE_HANG_TICKS: 16,
    DODGE_DESCENT_TICKS: 12
  },

  SUMMON: {
    IRON_STACK_HEIGHT: 2,
    ASCENT_HEIGHT: 10.0,
    VOICE_DELAY_TICKS: 8,
    VORTEX_START_TICK: 38,
    GAZE_HOLD_TICKS: 22,
    STRIKE_CONNECT_OFFSET: 5,
    POST_STRIKE_RELEASE_OFFSET: 16,

    PLAYER_LOCK_RADIUS: 34,
    CUTSCENE_LOCK_PROP: "doom:cutscene_locked",

    VORTEX_UPGRADE_TIERS: [
      { progress: 0.00, knockH: 1.15, knockV: 0.32, shake: 0.16, radius: 16 },
      { progress: 0.44, knockH: 1.70, knockV: 0.42, shake: 0.24, radius: 22 },
      { progress: 0.78, knockH: 2.30, knockV: 0.52, shake: 0.32, radius: 28 }
    ],

    AMBUSH_DAMAGE: 12,
    AMBUSH_KNOCKBACK_H: 4.6,
    AMBUSH_KNOCKBACK_V: 0.85,

    THUNDER_DURATION_TICKS: 18000
  },

  ABILITIES: {
    GLOBAL_LOCKOUT_TICKS: 45,
    PHASE3_LOCKOUT_TICKS: 32,

    BLAST_COOLDOWN_TICKS: 90,
    BLAST_WINDUP_TICKS: 9,
    BLAST_SPEED: 1.85,
    BLAST_MAX_RANGE: 34,

    AEGIS_COOLDOWN_TICKS: 360,
    AEGIS_DURATION_TICKS: 180,
    AEGIS_MAX_INTEGRITY: 100,
    AEGIS_MELEE_REFUND_RATIO: 0.65,
    AEGIS_MELEE_REFLECT_H: 1.50,
    AEGIS_MELEE_REFLECT_V: 0.32,
    AEGIS_PROJECTILE_INTEGRITY_HIT: 40,
    AEGIS_BACKSTAB_INTEGRITY_HIT: 35,
    AEGIS_MELEE_INTEGRITY_HIT: 18,

    SNARE_COOLDOWN_TICKS: 220,
    SNARE_TELEGRAPH_TICKS: 30,
    SNARE_RADIUS: 3.6,
    SNARE_DAMAGE: 5,
    SNARE_PULL_H: 2.05,
    SNARE_PULL_V: 0.40,

    CLONE_COOLDOWN_TICKS: 380,
    CLONE_MAX_PHASE2: 2,
    CLONE_MAX_PHASE3: 3,

    CATACLYSM_COOLDOWN_TICKS: 460,
    CATACLYSM_HOVER_HEIGHT: 3.8,
    CATACLYSM_TELEGRAPH_TICKS: 30,
    CATACLYSM_STRIKE_COUNT: 6,
    CATACLYSM_STRIKE_RADIUS: 2.8,
    CATACLYSM_STRIKE_DAMAGE: 10
  },

  ADAPTIVE: {
    WATER_SHOCK_COOLDOWN_TICKS: 140,
    WATER_SHOCK_RADIUS: 5.5,
    WATER_SHOCK_DAMAGE: 6,

    CAVE_RENOVATE_COOLDOWN_TICKS: 400,
    CAVE_BLOCKS_PER_TICK: 16,

    PILLAR_PULL_COOLDOWN_TICKS: 180,
    PILLAR_MIN_HEIGHT_DIFF: 3.8,

    HIGH_DPS_WINDOW_TICKS: 80,
    HIGH_DPS_THRESHOLD: 85,
    HIGH_DPS_COOLDOWN_TICKS: 380,

    KITE_RANGE: 14.0,
    KITE_PROJECTILE_HITS: 2,
    KITE_PASSIVE_DISTANCE: 22.0,
    KITE_BLINK_COOLDOWN_TICKS: 240,

    DIRT_BOX_COOLDOWN_TICKS: 300,
    EGG_HORN_COOLDOWN_TICKS: 500,
    EGG_REED_COOLDOWN_TICKS: 400,
    EGG_TOTEM_COOLDOWN_TICKS: 300
  },

  INDESTRUCTIBLE_BLOCKS: [
    "minecraft:bedrock",
    "doom:badrock",
    "doom:void_canopy",
    "doom:void_veil",
    "doom:citadel_portal",
    "minecraft:barrier",
    "minecraft:end_portal_frame",
    "minecraft:end_portal",
    "minecraft:end_gateway",
    "minecraft:command_block",
    "minecraft:repeating_command_block",
    "minecraft:chain_command_block",
    "minecraft:structure_block",
    "minecraft:structure_void",
    "minecraft:jigsaw",
    "minecraft:allow",
    "minecraft:deny",
    "minecraft:border_block",
    "minecraft:reinforced_deepslate"
  ],

  PARTICLES: {
    SUMMON_VORTEX: "doom:summon_vortex",
    EMERALD_LIGHTNING: "doom:emerald_lightning",
    SHOCKWAVE_RING: "doom:shockwave_ring",
    AEGIS_SHIELD: "doom:aegis_shield",
    GRAVITY_SNARE_RING: "doom:gravity_snare_ring",
    CATACLYSM_MARKER: "doom:cataclysm_marker",
    VANISH_MIST: "doom:vanish_mist",
    IMPACT_FLASH: "doom:impact_flash",
    IMPACT_SLASH: "doom:impact_slash",
    VANISH_RUNES: "doom:vanish_runes",
    VANISH_TENDRILS: "doom:vanish_tendrils",
    ORB_AURA: "doom:orb_aura",
    AUTHRIFT_SHOCKWAVE: "doom:authrift_shockwave",
    AUTHRIFT_FLASH: "doom:authrift_flash",
    AUTHRIFT_SLASH: "doom:authrift_slash",
    LAMPADIA_PORTAL: "doom:lampadia_portal",
    TETHER_ROPE: "doom:tether_rope"
  },

  ATMOSPHERE: {
    FOG_ID: "doom:wrathglory_sky",
    FOG_STACK_KEY: "doom_wrathglory",
    ARENA_RADIUS: 100
  },

  TICK_RATE: 5,

  VOICE_RADIUS: 100,
  AUDIO_RADIUS: 100,
  VOICE_VOLUME: 1.0,
  BARK_COOLDOWN_TICKS: 260,

  DEBUG_WORLD_KEY: "doom:debug_enabled",
  DEBUG_DEFAULT: false,

  PROPERTIES: {
    STATE: "doom:state",
    PHASE: "doom:phase",
    SHIELD_ACTIVE: "doom:shield_active",
    OPEN_SKY: "doom:open_sky",
    IMPACT_FRAME: "doom:impact_frame",
    ORB_CHARGING: "doom:orb_charging",
    FLIGHT_PHASE: "doom:flight_phase"
  },

  STATES: {
    IDLE: "idle",
    SUMMONING: "summoning",
    SUMMON_GAZE: "summon_gaze",
    HEAVY_STRIKE: "heavy_strike",
    COMBAT: "combat",
    CASTING: "casting",
    HOVERING: "hovering",
    DODGING: "dodging",
    PHASE_SHIFT: "phase_shift",
    KNEELING: "kneeling",
    KNEEL_WAIT: "kneel_wait",
    FINALE_HOVER: "finale_hover",
    FINALE_LIFT: "finale_lift",
    FINALE_SLAM: "finale_slam",
    FINALE_ORB: "finale_orb",
    DEFEATED: "defeated"
  },

  EVENTS: {
    START_CUTSCENE: "doom:start_cutscene",
    END_CUTSCENE: "doom:end_cutscene",
    START_FINALE: "doom:start_finale",
    AWAIT_FINISHER: "doom:await_finisher",
    ENTER_FINALE_AIRBORNE: "doom:enter_finale_airborne",
    LOCK_AIRBORNE: "doom:lock_airborne",
    UNLOCK_AIRBORNE: "doom:unlock_airborne",
    SET_OPEN_SKY: "doom:set_open_sky",
    CLEAR_OPEN_SKY: "doom:clear_open_sky",
    ENTER_PHASE_1: "doom:enter_phase_1",
    ENTER_PHASE_2: "doom:enter_phase_2",
    ENTER_PHASE_3: "doom:enter_phase_3",
    SET_INVULNERABLE: "doom:set_invulnerable",
    CLEAR_INVULNERABLE: "doom:clear_invulnerable"
  },

  LAMPADIA: {
    DIMENSION_ID: "doom:lampadia",
    BIOME_ID: "doom:lampadia_void",
    FOG_ID: "doom:lampadia_sky",
    FOG_STACK_KEY: "doom_lampadia",
    SEED_WORLD_KEY: "doom:lampadia_seed",
    RETURN_POS_PROP: "doom:lampadia_return_pos",
    HUD_HIDDEN_PROP: "doom:lampadia_hud_hidden",
    WARP_TICKING_AREA: "doom_lampadia_warp",
    DEATH_PENDING_PROP: "doom:lampadia_death_pending",
    STAMPED_CHUNKS_WORLD_KEY: "doom:lampadia_stamped_chunks_v4",
    BLOCKS: {
      BADROCK: "doom:badrock",
      OCULARITE: "doom:ocularite",
      PELLUCIDITE: "doom:pellucidite",
      SHUNSTONE: "doom:shunstone",
      PALLIDSTONE: "doom:pallidstone",
      WATCHSTONE: "doom:watchstone",
      VOID_CANOPY: "doom:void_canopy",
      VOID_VEIL: "doom:void_veil",
      URBA_LOG: "doom:urba_log",
      URBA_LEAVES: "doom:urba_leaves",
      URBA_SAPLING: "doom:urba_sapling",
      PORTAL: "doom:lampadia_portal",
      CITADEL_PORTAL: "doom:citadel_portal"
    },
    URBA: {
      CELL_SIZE: 11,
      CELL_SPAWN_CHANCE: 0.036  // Uncommon (~58 blocks average spacing, strict 11x11 exclusivity)
    },
    ITEMS: {
      PIK: "doom:pik",
      GRUTE_RUNE: "doom:grute_rune",
      GRUWAIL_RUNE: "doom:gruwail_rune",
      GRUDGE_RUNE: "doom:grudge_rune",
      SHUNSTONE_BOOTS: "doom:shunstone_boots",
      GNARL_TETHER: "doom:gnarl_tether"
    },
    TETHER: {
      MAX_RANGE: 24.0,
      HOOK_ENTITY_ID: "doom:gnarl_tether_hook",
      HOOK_SPEED_PER_TICK: 2.6,
      REEL_MAX_SPEED: 0.72,
      REEL_MAX_UP_SPEED: 0.48,
      ARRIVAL_RADIUS: 2.15,
      MAX_REEL_TICKS: 45,
      COOLDOWN_TICKS: 20,
      ROPE_PARTICLE_SPACING: 0.36
    },
    MOBS: {
      GNARLFIN_ID: "doom:gnarlfin",
      GNARLFIN_TONGUE_ID: "doom:gnarlfin_tongue",
      YELPLURE_ID: "doom:yelplure",
      GNARLFIN: {
        MAX_HP: 18,
        HANG_MIN_BLOCKS: 2,
        HANG_MAX_BLOCKS: 15,
        GRAB_RANGE: 15.0,
        TONGUE_SPEED_PER_TICK: 0.10, // Exact 2.0 blocks/second!
        SNAP_COOLDOWN_TICKS: 100,    // 5 seconds after being hit
        MAX_NEARBY_PLAYER: 8
      },
      YELPLURE: {
        MAX_HP: 40,                  // 2x normal Zombie
        ATTACK_DAMAGE: 6,            // 2x normal Zombie
        ATTACK_REACH: 2.15,
        ATTACK_COOLDOWN_TICKS: 16,
        TRIGGER_HALF_EXTENT: 3.5,    // Exact 7x7 horizontal Terminator box
        CAT_SPEED_PER_TICK: 0.43,    // Cat sprint pursuit speed!
        CHUNK_SPAWN_CHANCE: 0.25,    // 25% uncommon chance (inside 20-30%)
        MAX_PER_CHUNK: 2,
        MAX_NEARBY_PLAYER: 6
      }
    },
    STRUCTURES: {
      TOWER_MIN_DIST_FROM_SPAWN: 355,
      TOWER_MAX_DIST_FROM_SPAWN: 395,
      TOWER_HEIGHT: 56,
      TOWER_DEATH_ROOM_REL_Y: 40,
      VILLAGE_MIN_DIST_FROM_TOWER: 220,
      VILLAGE_MAX_DIST_FROM_TOWER: 270,
      CITADEL_MIN_DIST_FROM_TOWER: 118,
      CITADEL_MAX_DIST_FROM_TOWER: 142,
      CITADEL_FLOAT_HEIGHT: 30
    },
    GEN: {
      CHUNK_RADIUS: 3,        // 7x7 chunks (112x112 blocks) streamed around player (matches 44-block fog!)
      CANOPY_Y: 112,          // Pitch-black unbreakable sky canopy blocking sun/moon/stars & skylight
      BASE_HEIGHT: 7,
      SPAWN_HEIGHT: 8,
      SPAWN_FLAT_RADIUS: 18,
      HILL_AMPLITUDE: 10.5,
      MIN_SURFACE_Y: 4,
      MAX_SURFACE_Y: 22
    },
    OCULARITE: {
      STATE_KEY: "doom:light",
      OFF_LEVEL: 0,           // Dormant dark state outside player's front cone
      ON_LEVEL: 7,            // Instant brightness level 7 inside 5x6 front area
      WIDTH: 5,               // 5 blocks wide (-2..+2)
      DEPTH: 6,               // 6 blocks deep (-0.5..+4.5 ahead, keeps heels lit)
      SURFACE_SCAN_UP: 3,
      SURFACE_SCAN_DOWN: 4
    },
    SHUNSTONE: {
      MAX_SURFACE_RANGE: 1.65,        // Smooth AABB-to-AABB surface range (0.0 at contact -> 0.0 force at 1.65 blocks)
      FALLOFF_EXPONENT: 1.35,         // Smooth continuous curve (no sudden edge slap)
      HORIZONTAL_STRENGTH: 0.24,      // 1-tick smooth horizontal magnetic push
      MAX_HORIZONTAL_SPEED: 0.36,     // Velocity cap along repel axis (prevents runaway launch)
      VERTICAL_UP_STRENGTH: 0.18,     // Gentle upward floor repulsion
      VERTICAL_DOWN_STRENGTH: 0.22,   // Crisp downward ceiling repulsion
      LOW_GRAV_MAX_UP_SPEED: 0.15,    // Smooth hover equilibrium in Lampadia (1/3 gravity)
      NORMAL_MAX_UP_SPEED: 0.25,      // Smooth magnetic lift in Overworld / Nether / End
      MAX_DOWN_SPEED: 0.28,           // Max downward ceiling push speed
      MIN_APPLY_FORCE: 0.012,         // Deadzone to avoid unnecessary motion packets
      IMMUNE_TAG: "doom:shun_immune",
      COUNTER_ITEM_IDS: ["doom:shunstone_boots"]
    },
    GRAVITY: {
      JUMP_BOOST_AMPLIFIER: 2,     // ~3x jump height feel (1/3 gravity)
      SLOW_FALLING_AMPLIFIER: 0,   // Floaty 1/3 gravity descent
      EFFECT_DURATION_TICKS: 40    // Refreshed every 10 ticks; HUD StatusEffects icon hidden
    }
  },

  DIMENSIONS: ["overworld", "nether", "the_end", "doom:lampadia"]
};
