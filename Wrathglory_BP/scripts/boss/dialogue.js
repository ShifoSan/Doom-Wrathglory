import { system } from "@minecraft/server";
import { DOOM_CONFIG } from "../config.js";
import { isValidEntity, debugLog } from "../utils/entityUtils.js";

// Synced 20-line Doom: Wrathglory voice + subtitle table
export const DOOM_DIALOGUE = {
  summon_01: {
    sound: "doom:vo.summon_01",
    durationSec: 16.09,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 138, text: "You tore open the sky to beg for judgment..." },
      { delayTicks: 142, durationTicks: 176, text: "and Doom has answered. Look upon perfection—and despair." }
    ]
  },
  summon_02: {
    sound: "doom:vo.summon_02",
    durationSec: 13.44,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 128, text: "A mortal dares disturb the sovereign of shadow and steel?" },
      { delayTicks: 132, durationTicks: 133, text: "Come, then. Show Doom why you thought you deserved to live." }
    ]
  },
  phase2_01: {
    sound: "doom:vo.phase2_01",
    durationSec: 15.26,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 145, text: "You survived the opening act. Commendable—for an insect." },
      { delayTicks: 149, durationTicks: 152, text: "Now, witness the marriage of science and forbidden sorcery!" }
    ]
  },
  phase2_02: {
    sound: "doom:vo.phase2_02",
    durationSec: 10.06,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 146, text: "Enough amusement. You have earned a fraction of Doom's true attention..." },
      { delayTicks: 150, durationTicks: 47, text: "and you will regret it." }
    ]
  },
  phase3_01: {
    sound: "doom:vo.phase3_01",
    durationSec: 13.06,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 75, text: "Armor fractures. Flesh bleeds." },
      { delayTicks: 79, durationTicks: 158, text: "Willpower is eternal! You stand at the threshold of Wrathglory—" },
      { delayTicks: 237, durationTicks: 20, text: "KNEEL!" }
    ]
  },
  phase3_02: {
    sound: "doom:vo.phase3_02",
    durationSec: 12.58,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 225, text: "Impossible? No—merely inconvenient! Doom does not yield to mortals, nor gods, nor fate itself!" },
      { delayTicks: 229, durationTicks: 19, text: "BURN!" }
    ]
  },
  atk_blast_02: {
    sound: "doom:vo.atk_blast_02",
    durationSec: 3.47,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 61, text: "Perish in emerald fire." }
    ]
  },
  atk_shield_01: {
    sound: "doom:vo.atk_shield_01",
    durationSec: 6.61,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 124, text: "Strike all you wish. Steel and sorcery do not bend." }
    ]
  },
  atk_snare_01: {
    sound: "doom:vo.atk_snare_01",
    durationSec: 5.25,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 64, text: "Gravity obeys Doom." },
      { delayTicks: 68, durationTicks: 33, text: "Come here!" }
    ]
  },
  atk_clone_01: {
    sound: "doom:vo.atk_clone_01",
    durationSec: 5.96,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 111, text: "Why soil my hands when my automatons will suffice?" }
    ]
  },
  atk_ult_01: {
    sound: "doom:vo.atk_ult_01",
    durationSec: 7.66,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 145, text: "HEAVENS, OBEY! LET WRATHGLORY CONSUME THIS REALM!" }
    ]
  },
  adapt_dps_01: {
    sound: "doom:vo.adapt_dps_01",
    durationSec: 6.94,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 79, text: "Impressive... for a mortal." },
      { delayTicks: 83, durationTicks: 52, text: "No more restraint." }
    ]
  },
  adapt_kite_02: {
    sound: "doom:vo.adapt_kite_02",
    durationSec: 4.38,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 80, text: "Distance means nothing to Doom." }
    ]
  },
  adapt_totem_01: {
    sound: "doom:vo.adapt_totem_01",
    durationSec: 6.81,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 71, text: "Cheating death once is a parlor trick." },
      { delayTicks: 75, durationTicks: 57, text: "Show me if you can do it twice." }
    ]
  },
  env_water_01: {
    sound: "doom:vo.env_water_01",
    durationSec: 8.99,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 172, text: "Water conducts lightning beautifully. Thank you for the advantage." }
    ]
  },
  env_cave_01: {
    sound: "doom:vo.env_cave_01",
    durationSec: 7.51,
    priority: 1,
    cues: [
      { delayTicks: 4, durationTicks: 90, text: "Fighting in a rat's burrow? Disgraceful." },
      { delayTicks: 94, durationTicks: 52, text: "Allow Doom to renovate!" }
    ]
  },
  kill_01: {
    sound: "doom:vo.kill_01",
    durationSec: 6.79,
    priority: 2,
    cues: [
      { delayTicks: 4, durationTicks: 128, text: "A pathetic end. History will not even remember your name." }
    ]
  },
  death_01: {
    sound: "doom:vo.death_01",
    durationSec: 16.95,
    priority: 3,
    cues: [
      { delayTicks: 4, durationTicks: 60, text: "No... my armor fails..." },
      { delayTicks: 64, durationTicks: 198, text: "yet hear me well, mortal! You have defeated a shadow—a fraction of my might!" },
      { delayTicks: 262, durationTicks: 73, text: "Doom... NEVER truly falls..." }
    ]
  },
  egg_horn_01: {
    sound: "doom:vo.egg_horn_01",
    durationSec: 5.56,
    priority: 2,
    cues: [
      { delayTicks: 4, durationTicks: 103, text: "Silence, fool! Only Doom toots as he pleases!" }
    ]
  },
  egg_reed_01: {
    sound: "doom:vo.egg_reed_01",
    durationSec: 5.41,
    priority: 2,
    cues: [
      { delayTicks: 4, durationTicks: 32, text: "THAT WRETCHED NAME!" },
      { delayTicks: 36, durationTicks: 68, text: "Obliterate that miserable creature first!" }
    ]
  },
  finale_laugh: {
    sound: "doom:vo.finale_laugh",
    durationSec: 4.75,
    priority: 4,
    cues: [
      { delayTicks: 4, durationTicks: 89, text: "§7§o[Cold, echoing laughter]§r" }
    ]
  },
  finale_twist: {
    sound: "doom:vo.finale_twist",
    durationSec: 22.24,
    priority: 4,
    cues: [
      { delayTicks: 4, durationTicks: 176, text: "Foolish mortal... did you truly believe a hollow shell was the measure of Doom?" },
      { delayTicks: 180, durationTicks: 96, text: "Let me remind you of the gulf between us..." },
      { delayTicks: 276, durationTicks: 22, text: "§c§lNOW FALL!§r" },
      { delayTicks: 298, durationTicks: 143, text: "Yet your defiance amused me. Take this token, and grow stronger." }
    ]
  }
};

let activeUntilTick = 0;
let activePriority = 0;
let lastBarkTick = -9999;
let activeSubtitleRunIds = [];

export function clearActiveSubtitles() {
  for (const runId of activeSubtitleRunIds) {
    try {
      system.clearRun(runId);
    } catch {
      // Run already completed
    }
  }
  activeSubtitleRunIds = [];
}

/**
 * Play a Doom voice clip with interrupt-safe synced actionbar subtitles.
 */
export function playDoomLine(dimension, origin, lineId, options = {}) {
  const entry = DOOM_DIALOGUE[lineId];
  if (!entry) return false;

  const {
    radius = DOOM_CONFIG.VOICE_RADIUS,
    force = false
  } = options;

  const now = system.currentTick;

  if (!force) {
    if (now < activeUntilTick && entry.priority < activePriority) {
      return false;
    }
    if (entry.priority === 1 && now - lastBarkTick < DOOM_CONFIG.BARK_COOLDOWN_TICKS) {
      return false;
    }
  }

  let players = [];
  try {
    players = dimension.getPlayers({ location: origin, maxDistance: radius });
  } catch {
    return false;
  }
  if (players.length === 0) return false;

  // Cancel any earlier subtitle timers so high-priority lines never flicker over old barks
  clearActiveSubtitles();

  for (const player of players) {
    if (!isValidEntity(player)) continue;
    try {
      player.playSound(entry.sound, { volume: DOOM_CONFIG.VOICE_VOLUME, pitch: 1.0 });
    } catch {
      // Ignore audio errors for disconnected players
    }
  }

  let endTickOffset = 0;
  for (const cue of entry.cues) {
    endTickOffset = Math.max(endTickOffset, cue.delayTicks + cue.durationTicks);
    const formatted = `§2§l[Dr. Doom]§r §f${cue.text}`;

    // Refresh actionbar every 20 ticks so long cues never fade prematurely
    for (let t = 0; t < cue.durationTicks; t += 20) {
      const runId = system.runTimeout(() => {
        for (const player of players) {
          if (isValidEntity(player)) {
            try {
              player.onScreenDisplay.setActionBar(formatted);
            } catch {
              // Ignore
            }
          }
        }
      }, cue.delayTicks + t);
      activeSubtitleRunIds.push(runId);
    }
  }

  activePriority = entry.priority;
  activeUntilTick = now + endTickOffset;
  if (entry.priority === 1) {
    lastBarkTick = now;
  }

  debugLog(`Played voice line §a${lineId}§r (priority ${entry.priority}, ${entry.durationSec}s)`);
  return true;
}

export function playRandomDoomLine(dimension, origin, lineIds, options = {}) {
  if (!Array.isArray(lineIds) || lineIds.length === 0) return false;
  const picked = lineIds[Math.floor(Math.random() * lineIds.length)];
  return playDoomLine(dimension, origin, picked, options);
}
