import {
  KART_MAX_SPEED,
  KART_RADIUS,
  ROCKET_RADIUS,
  ROCKET_SPEED,
  SHOTS_RADIUS,
  SHOTS_SPEED,
  TICK_DT,
} from '../config/balance';
import type {
  ArenaMap,
  BotFsmState,
  CrateSlotState,
  KartState,
  PlayerInput,
} from '../types';
import { doesCircleHitWallsOrObstacles, hasLineOfSight, shortestAngleDelta } from './Physics';

const SPIKE_EVADE_RANGE_PX = 230;
const SPIKE_ACTIVATE_RANGE_PX = 180;
const SHOOT_MAX_RANGE_PX = 480;
const SHOOT_AIM_TOLERANCE_RAD = 0.28;
const BOT_FIRE_DELAY_SEC = 0.55;
const BOT_AIM_SPREAD_RAD = 0.24;
const UNSTUCK_DURATION_SEC = 0.6;
const STUCK_TRIGGER_SEC = 0.35;

/** Pick a steering angle toward desiredAngle while steering around nearby walls/OBBs. */
function chooseClearHeading(
  kart: KartState,
  desiredAngle: number,
  map: ArenaMap,
): number {
  const probeDist = 66;
  const offsets = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35];

  let bestAngle = desiredAngle;
  let bestScore = -Infinity;

  for (const offset of offsets) {
    const candidate = desiredAngle + offset;
    const midX = kart.x + Math.cos(candidate) * (probeDist * 0.55);
    const midY = kart.y + Math.sin(candidate) * (probeDist * 0.55);
    const farX = kart.x + Math.cos(candidate) * probeDist;
    const farY = kart.y + Math.sin(candidate) * probeDist;

    const hitMid = doesCircleHitWallsOrObstacles(midX, midY, KART_RADIUS + 3, map);
    const hitFar = doesCircleHitWallsOrObstacles(farX, farY, KART_RADIUS + 3, map);

    let score = 100 - Math.abs(offset) * 35;
    if (hitMid) score -= 180;
    else if (hitFar) score -= 80;

    // Slight preference to stay aligned with current heading to avoid oscillation.
    score -= Math.abs(shortestAngleDelta(kart.angle, candidate)) * 8;

    if (score > bestScore) {
      bestScore = score;
      bestAngle = candidate;
    }
  }

  return bestAngle;
}

function findNearestThreatWithSpikes(
  bot: KartState,
  karts: readonly KartState[],
): KartState | null {
  let closest: KartState | null = null;
  let closestDistSq = SPIKE_EVADE_RANGE_PX * SPIKE_EVADE_RANGE_PX;

  for (const other of karts) {
    if (!other.alive || other.id === bot.id) continue;
    if (other.spikesTimer <= 0 || other.invulnTimer > 0) continue;

    const dx = other.x - bot.x;
    const dy = other.y - bot.y;
    const dSq = dx * dx + dy * dy;
    if (dSq < closestDistSq) {
      closestDistSq = dSq;
      closest = other;
    }
  }
  return closest;
}

function findNearestEnemy(
  bot: KartState,
  karts: readonly KartState[],
): KartState | null {
  let bestVulnerable: KartState | null = null;
  let bestVulnerableDistSq = Infinity;
  let bestAny: KartState | null = null;
  let bestAnyDistSq = Infinity;

  for (const other of karts) {
    if (!other.alive || other.id === bot.id) continue;
    const dx = other.x - bot.x;
    const dy = other.y - bot.y;
    const dSq = dx * dx + dy * dy;

    if (other.invulnTimer <= 0 && dSq < bestVulnerableDistSq) {
      bestVulnerableDistSq = dSq;
      bestVulnerable = other;
    }
    if (dSq < bestAnyDistSq) {
      bestAnyDistSq = dSq;
      bestAny = other;
    }
  }

  return bestVulnerable ?? bestAny;
}

function findBestCrate(
  bot: KartState,
  crates: readonly CrateSlotState[],
  map: ArenaMap,
): CrateSlotState | null {
  let bestClear: CrateSlotState | null = null;
  let bestClearDistSq = Infinity;
  let bestActive: CrateSlotState | null = null;
  let bestActiveDistSq = Infinity;
  let soonestRespawn: CrateSlotState | null = null;
  let soonestTimer = Infinity;

  for (const crate of crates) {
    if (!crate.active) {
      if (crate.respawnTimer < soonestTimer) {
        soonestTimer = crate.respawnTimer;
        soonestRespawn = crate;
      }
      continue;
    }

    const dx = crate.x - bot.x;
    const dy = crate.y - bot.y;
    const dSq = dx * dx + dy * dy;

    if (dSq < bestActiveDistSq) {
      bestActiveDistSq = dSq;
      bestActive = crate;
    }
    if (
      dSq < bestClearDistSq &&
      hasLineOfSight(bot.x, bot.y, crate.x, crate.y, map, KART_RADIUS * 0.5)
    ) {
      bestClearDistSq = dSq;
      bestClear = crate;
    }
  }

  return bestClear ?? bestActive ?? soonestRespawn;
}

/**
 * Compute deterministic 4-state FSM steering/gas/fire decisions for an AI bot.
 * States: SEEK_CRATE, ENGAGE, EVADE, UNSTUCK.
 */
export function computeBotInput(
  bot: KartState,
  karts: readonly KartState[],
  crates: readonly CrateSlotState[],
  map: ArenaMap,
  dt = TICK_DT,
): PlayerInput {
  let fireSeq = bot.lastProcessedFireSeq;

  if (!bot.alive) {
    return { aimX: bot.x, aimY: bot.y, gas: false, fireSeq };
  }

  // Update stuck detection
  const noseProbeX = bot.x + Math.cos(bot.angle) * (KART_RADIUS + 10);
  const noseProbeY = bot.y + Math.sin(bot.angle) * (KART_RADIUS + 10);
  const noseBlocked = doesCircleHitWallsOrObstacles(noseProbeX, noseProbeY, KART_RADIUS * 0.75, map);

  if ((bot.botUnstuckTimer ?? 0) > 0) {
    bot.botUnstuckTimer = Math.max(0, (bot.botUnstuckTimer ?? 0) - dt);
  } else if (bot.speed < KART_MAX_SPEED * 0.28 || (noseBlocked && bot.speed < KART_MAX_SPEED * 0.5)) {
    bot.botStuckAccum = (bot.botStuckAccum ?? 0) + dt;
    if (bot.botStuckAccum >= STUCK_TRIGGER_SEC) {
      bot.botStuckAccum = 0;
      bot.botUnstuckTimer = UNSTUCK_DURATION_SEC;

      // Pick side with better clearance around straight/diagonal OBBs
      const leftAngle = bot.angle - 1.35;
      const rightAngle = bot.angle + 1.35;
      const leftHit = doesCircleHitWallsOrObstacles(
        bot.x + Math.cos(leftAngle) * 58,
        bot.y + Math.sin(leftAngle) * 58,
        KART_RADIUS,
        map,
      );
      const rightHit = doesCircleHitWallsOrObstacles(
        bot.x + Math.cos(rightAngle) * 58,
        bot.y + Math.sin(rightAngle) * 58,
        KART_RADIUS,
        map,
      );
      bot.botTurnDir = leftHit && !rightHit ? 1 : !leftHit && rightHit ? -1 : -1;
    }
  } else {
    bot.botStuckAccum = 0;
  }

  let nextState: BotFsmState = 'SEEK_CRATE';
  let targetX = map.width * 0.5;
  let targetY = map.height * 0.5;
  let useObstacleAvoidance = true;

  const spikeThreat = bot.spikesTimer <= 0 ? findNearestThreatWithSpikes(bot, karts) : null;
  const enemy = findNearestEnemy(bot, karts);

  if ((bot.botUnstuckTimer ?? 0) > 0) {
    nextState = 'UNSTUCK';
    bot.botTargetId = null;
    const escapeAngle = bot.angle + (bot.botTurnDir ?? 1) * 1.45;
    const chosen = chooseClearHeading(bot, escapeAngle, map);
    targetX = bot.x + Math.cos(chosen) * 180;
    targetY = bot.y + Math.sin(chosen) * 180;
    useObstacleAvoidance = false;
  } else if (spikeThreat) {
    nextState = 'EVADE';
    bot.botTargetId = spikeThreat.id;
    const awayAngle = Math.atan2(bot.y - spikeThreat.y, bot.x - spikeThreat.x);
    const chosen = chooseClearHeading(bot, awayAngle, map);
    targetX = bot.x + Math.cos(chosen) * 200;
    targetY = bot.y + Math.sin(chosen) * 200;
    useObstacleAvoidance = false;

    if (bot.weapon === 'spikes' && bot.invulnTimer <= 0) {
      fireSeq += 1;
    }
  } else if (bot.weapon !== null || bot.spikesTimer > 0) {
    nextState = 'ENGAGE';
    if (enemy) {
      bot.botTargetId = enemy.id;
      const dx = enemy.x - bot.x;
      const dy = enemy.y - bot.y;
      const dist = Math.hypot(dx, dy);

      if (bot.weapon === 'spikes') {
        targetX = enemy.x;
        targetY = enemy.y;
        if (
          dist <= SPIKE_ACTIVATE_RANGE_PX &&
          enemy.invulnTimer <= 0 &&
          bot.invulnTimer <= 0
        ) {
          fireSeq += 1;
        }
      } else if (bot.spikesTimer > 0) {
        targetX = enemy.x;
        targetY = enemy.y;
        bot.botAimTimer = 0;
      } else if (bot.burstRemaining > 0) {
        // Keep pursuing/spraying while burst finishes
        targetX = enemy.x;
        targetY = enemy.y;
        bot.botAimTimer = 0;
      } else {
        // Rocket or Auto-rifle: weaker lead + aim wobble + reaction delay before firing
        const projSpeed = bot.weapon === 'rocket' ? ROCKET_SPEED : SHOTS_SPEED;
        const projRadius = bot.weapon === 'rocket' ? ROCKET_RADIUS : SHOTS_RADIUS;
        const leadTime = Math.min(0.25, (dist / projSpeed) * 0.25);
        const rawLeadX = enemy.x + enemy.vx * leadTime;
        const rawLeadY = enemy.y + enemy.vy * leadTime;

        const baseAngle = Math.atan2(rawLeadY - bot.y, rawLeadX - bot.x);
        const phase = (bot.botAimNoise ?? 0) + dt * 2.3;
        bot.botAimNoise = phase;
        const noisyAngle = baseAngle + Math.sin(phase * 3.1) * BOT_AIM_SPREAD_RAD;

        targetX = bot.x + Math.cos(noisyAngle) * Math.max(120, dist);
        targetY = bot.y + Math.sin(noisyAngle) * Math.max(120, dist);

        const clearShot = hasLineOfSight(bot.x, bot.y, enemy.x, enemy.y, map, projRadius);
        const aimErr = Math.abs(shortestAngleDelta(bot.angle, baseAngle));

        if (
          clearShot &&
          enemy.invulnTimer <= 0 &&
          dist <= SHOOT_MAX_RANGE_PX &&
          aimErr <= SHOOT_AIM_TOLERANCE_RAD &&
          bot.fireCooldown <= 0
        ) {
          bot.botAimTimer = (bot.botAimTimer ?? 0) + dt;
          if (bot.botAimTimer >= BOT_FIRE_DELAY_SEC) {
            bot.botAimTimer = 0;
            fireSeq += 1;
          }
        } else {
          bot.botAimTimer = 0;
        }

        if (!clearShot) {
          const desired = Math.atan2(enemy.y - bot.y, enemy.x - bot.x);
          const chosen = chooseClearHeading(bot, desired, map);
          targetX = bot.x + Math.cos(chosen) * 180;
          targetY = bot.y + Math.sin(chosen) * 180;
          useObstacleAvoidance = false;
        }
      }
    }
  } else {
    nextState = 'SEEK_CRATE';
    const crate = findBestCrate(bot, crates, map);
    if (crate) {
      bot.botTargetId = crate.id;
      targetX = crate.x;
      targetY = crate.y;
    } else if (enemy) {
      bot.botTargetId = enemy.id;
      targetX = enemy.x;
      targetY = enemy.y;
    }
  }

  bot.botState = nextState;

  let aimX = targetX;
  let aimY = targetY;
  if (useObstacleAvoidance) {
    const distToTarget = Math.hypot(targetX - bot.x, targetY - bot.y);
    if (distToTarget > 72) {
      const desired = Math.atan2(targetY - bot.y, targetX - bot.x);
      const chosen = chooseClearHeading(bot, desired, map);
      aimX = bot.x + Math.cos(chosen) * Math.min(distToTarget, 180);
      aimY = bot.y + Math.sin(chosen) * Math.min(distToTarget, 180);
    }
  }

  return {
    aimX,
    aimY,
    gas: true,
    fireSeq,
  };
}
