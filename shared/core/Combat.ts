import {
  KART_MAX_HP,
  KART_RADIUS,
  RESPAWN_DELAY_SEC,
  ROCKET_DAMAGE,
  ROCKET_EXPLOSION_RADIUS,
  ROCKET_RADIUS,
  ROCKET_SPEED,
  ROCKET_TTL_SEC,
  SHOTS_BURST_INTERVAL_SEC,
  SHOTS_DAMAGE,
  SHOTS_RADIUS,
  SHOTS_SPEED,
  SHOTS_TTL_SEC,
  SPAWN_INVULNERABILITY_SEC,
  SPIKES_DAMAGE,
  SPIKES_DURATION_SEC,
  SPIKES_KILL_RADIUS,
  TICK_DT,
} from '../config/balance';
import type {
  ArenaMap,
  KartSpawn,
  KartState,
  PlayerInput,
  ProjectileState,
  WeaponType,
  WorldEvent,
} from '../types';
import { doesCircleHitWallsOrObstacles } from './Physics';

const PROJECTILE_SPAWN_OFFSET_PX = 16;

/**
 * Choose the spawn point on the map that maximizes the minimum distance
 * to all currently alive enemy karts.
 */
export function selectFarthestSpawn(
  karts: readonly KartState[],
  map: ArenaMap,
  excludeKartId?: string,
): KartSpawn {
  const aliveRivals = karts.filter((k) => k.alive && k.id !== excludeKartId);
  if (aliveRivals.length === 0) {
    return map.kartSpawns[0];
  }

  let bestSpawn = map.kartSpawns[0];
  let bestMinDistSq = -1;

  for (const spawn of map.kartSpawns) {
    let minDistSq = Infinity;
    for (const rival of aliveRivals) {
      const dx = spawn.x - rival.x;
      const dy = spawn.y - rival.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < minDistSq) {
        minDistSq = dSq;
      }
    }
    if (minDistSq > bestMinDistSq) {
      bestMinDistSq = minDistSq;
      bestSpawn = spawn;
    }
  }

  return bestSpawn;
}

/** Respawn a destroyed kart at the safest spawn point with post-spawn invulnerability. */
export function respawnKart(
  kart: KartState,
  karts: readonly KartState[],
  map: ArenaMap,
  events: WorldEvent[],
): void {
  const spawn = selectFarthestSpawn(karts, map, kart.id);
  kart.x = spawn.x;
  kart.y = spawn.y;
  kart.vx = 0;
  kart.vy = 0;
  kart.speed = 0;
  kart.angle = spawn.angle;
  kart.hp = KART_MAX_HP;
  kart.maxHp = KART_MAX_HP;
  kart.alive = true;
  kart.respawnTimer = 0;
  kart.invulnTimer = SPAWN_INVULNERABILITY_SEC;
  kart.weapon = null;
  kart.ammo = 0;
  kart.burstRemaining = 0;
  kart.burstTimer = 0;
  kart.spikesTimer = 0;
  kart.fireCooldown = 0;
  kart.botStuckAccum = 0;
  kart.botUnstuckTimer = 0;

  events.push({
    type: 'respawn',
    kartId: kart.id,
    x: kart.x,
    y: kart.y,
  });
}

/** Advance respawn, invulnerability, fire cooldown, and spikes timers for one kart. */
export function stepKartCombatTimers(
  kart: KartState,
  karts: readonly KartState[],
  map: ArenaMap,
  events: WorldEvent[],
  dt = TICK_DT,
): void {
  if (!kart.alive) {
    kart.respawnTimer = Math.max(0, kart.respawnTimer - dt);
    if (kart.respawnTimer <= 1e-9) {
      respawnKart(kart, karts, map, events);
    }
    return;
  }

  if (kart.invulnTimer > 0) {
    kart.invulnTimer = Math.max(0, kart.invulnTimer - dt);
    if (kart.invulnTimer <= 1e-9) kart.invulnTimer = 0;
  }

  if (kart.fireCooldown > 0) {
    kart.fireCooldown = Math.max(0, kart.fireCooldown - dt);
    if (kart.fireCooldown <= 1e-9) kart.fireCooldown = 0;
  }

  if (kart.spikesTimer > 0) {
    kart.spikesTimer = Math.max(0, kart.spikesTimer - dt);
    if (kart.spikesTimer <= 1e-9) kart.spikesTimer = 0;
  }
}

/**
 * Apply damage to a vulnerable kart and handle destruction, kill attribution, and respawn delay.
 * Returns true if the victim was destroyed by this hit.
 */
export function applyDamageToKart(
  victim: KartState,
  attacker: KartState | undefined,
  damage: number,
  weapon: WeaponType,
  events: WorldEvent[],
): boolean {
  if (!victim.alive || victim.invulnTimer > 0 || damage <= 0) {
    return false;
  }

  victim.hp = Math.max(0, victim.hp - damage);
  events.push({
    type: 'hit',
    x: victim.x,
    y: victim.y,
    targetId: victim.id,
    damage,
  });

  if (victim.hp > 0) {
    return false;
  }

  victim.alive = false;
  victim.vx = 0;
  victim.vy = 0;
  victim.speed = 0;
  victim.weapon = null;
  victim.ammo = 0;
  victim.burstRemaining = 0;
  victim.burstTimer = 0;
  victim.spikesTimer = 0;
  victim.fireCooldown = 0;
  victim.respawnTimer = RESPAWN_DELAY_SEC;
  victim.deaths += 1;

  if (attacker && attacker.id !== victim.id) {
    attacker.kills += 1;
  }

  events.push({
    type: 'explosion',
    x: victim.x,
    y: victim.y,
    radius: ROCKET_EXPLOSION_RADIUS,
  });

  events.push({
    type: 'kill',
    killerId: attacker?.id ?? victim.id,
    killerName: attacker?.name ?? victim.name,
    victimId: victim.id,
    victimName: victim.name,
    weapon,
  });

  return true;
}

function spawnBullet(
  kart: KartState,
  projectiles: ProjectileState[],
  map: ArenaMap,
  nextProjId: () => string,
  events: WorldEvent[],
): void {
  const dirX = Math.cos(kart.angle);
  const dirY = Math.sin(kart.angle);
  const spawnX = kart.x + dirX * PROJECTILE_SPAWN_OFFSET_PX;
  const spawnY = kart.y + dirY * PROJECTILE_SPAWN_OFFSET_PX;

  events.push({
    type: 'weapon_fired',
    kartId: kart.id,
    weapon: 'shots',
    x: spawnX,
    y: spawnY,
    angle: kart.angle,
  });

  if (!doesCircleHitWallsOrObstacles(spawnX, spawnY, SHOTS_RADIUS, map)) {
    projectiles.push({
      id: nextProjId(),
      type: 'bullet',
      ownerId: kart.id,
      x: spawnX,
      y: spawnY,
      vx: dirX * SHOTS_SPEED,
      vy: dirY * SHOTS_SPEED,
      angle: kart.angle,
      radius: SHOTS_RADIUS,
      damage: SHOTS_DAMAGE,
      ttl: SHOTS_TTL_SEC,
    });
  }
}

/**
 * Process discrete weapon firing/activation when input.fireSeq advances.
 * For 'shots' (Автомат), one press triggers the full 6-round burst at 350 ms intervals.
 */
export function tryFireWeapon(
  kart: KartState,
  input: PlayerInput,
  projectiles: ProjectileState[],
  map: ArenaMap,
  nextProjId: () => string,
  events: WorldEvent[],
): boolean {
  const wantsFire = input.fireSeq > kart.lastProcessedFireSeq;
  if (wantsFire) {
    kart.lastProcessedFireSeq = input.fireSeq;
  }

  if (!wantsFire || !kart.alive || kart.weapon === null || kart.ammo <= 0) {
    return false;
  }

  const weapon = kart.weapon;

  if (weapon === 'spikes') {
    kart.spikesTimer = SPIKES_DURATION_SEC;
    kart.weapon = null;
    kart.ammo = 0;
    events.push({
      type: 'weapon_fired',
      kartId: kart.id,
      weapon: 'spikes',
      x: kart.x,
      y: kart.y,
      angle: kart.angle,
    });
    return true;
  }

  if (weapon === 'shots' && kart.burstRemaining > 0) {
    return false;
  }

  const dirX = Math.cos(kart.angle);
  const dirY = Math.sin(kart.angle);
  const spawnX = kart.x + dirX * PROJECTILE_SPAWN_OFFSET_PX;
  const spawnY = kart.y + dirY * PROJECTILE_SPAWN_OFFSET_PX;

  if (weapon === 'rocket') {
    kart.weapon = null;
    kart.ammo = 0;

    events.push({
      type: 'weapon_fired',
      kartId: kart.id,
      weapon: 'rocket',
      x: spawnX,
      y: spawnY,
      angle: kart.angle,
    });

    if (doesCircleHitWallsOrObstacles(spawnX, spawnY, ROCKET_RADIUS, map)) {
      events.push({
        type: 'explosion',
        x: spawnX,
        y: spawnY,
        radius: ROCKET_EXPLOSION_RADIUS,
      });
      return true;
    }

    projectiles.push({
      id: nextProjId(),
      type: 'rocket',
      ownerId: kart.id,
      x: spawnX,
      y: spawnY,
      vx: dirX * ROCKET_SPEED,
      vy: dirY * ROCKET_SPEED,
      angle: kart.angle,
      radius: ROCKET_RADIUS,
      damage: ROCKET_DAMAGE,
      ttl: ROCKET_TTL_SEC,
    });
    return true;
  }

  // Автомат (shots): fire first bullet immediately and queue remaining rounds at 350 ms intervals.
  kart.ammo = Math.max(0, kart.ammo - 1);
  kart.burstRemaining = kart.ammo;
  kart.burstTimer = kart.burstRemaining > 0 ? SHOTS_BURST_INTERVAL_SEC : 0;
  if (kart.burstRemaining <= 0) {
    kart.weapon = null;
  }

  spawnBullet(kart, projectiles, map, nextProjId, events);
  return true;
}

/**
 * Advance automatic burst firing for 'shots' (Автомат) every 350 ms until all 6 rounds are fired.
 */
export function stepBurstFire(
  kart: KartState,
  projectiles: ProjectileState[],
  map: ArenaMap,
  nextProjId: () => string,
  events: WorldEvent[],
  dt = TICK_DT,
): void {
  if (!kart.alive || kart.burstRemaining <= 0) {
    return;
  }

  kart.burstTimer -= dt;
  if (kart.burstTimer > 1e-9) {
    return;
  }

  spawnBullet(kart, projectiles, map, nextProjId, events);
  kart.burstRemaining -= 1;
  kart.ammo = Math.max(0, kart.ammo - 1);

  if (kart.burstRemaining > 0) {
    kart.burstTimer = SHOTS_BURST_INTERVAL_SEC;
  } else {
    kart.burstTimer = 0;
    kart.ammo = 0;
    kart.weapon = null;
  }
}

/**
 * Advance all active projectiles with 2-substep swept checks against walls/OBBs and karts.
 */
export function stepProjectiles(
  projectiles: ProjectileState[],
  karts: KartState[],
  map: ArenaMap,
  events: WorldEvent[],
  dt = TICK_DT,
): void {
  const kartById = new Map<string, KartState>();
  for (const k of karts) {
    kartById.set(k.id, k);
  }

  const subSteps = 2;
  const subDt = dt / subSteps;

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.ttl -= dt;

    let destroyed = false;

    for (let s = 0; s < subSteps; s++) {
      p.x += p.vx * subDt;
      p.y += p.vy * subDt;

      if (doesCircleHitWallsOrObstacles(p.x, p.y, p.radius, map)) {
        if (p.type === 'rocket') {
          events.push({
            type: 'explosion',
            x: p.x,
            y: p.y,
            radius: ROCKET_EXPLOSION_RADIUS,
          });
        }
        destroyed = true;
        break;
      }

      const hitThreshold = KART_RADIUS + p.radius;
      const hitThresholdSq = hitThreshold * hitThreshold;

      for (const target of karts) {
        if (!target.alive || target.id === p.ownerId) {
          continue;
        }
        const dx = target.x - p.x;
        const dy = target.y - p.y;
        if (dx * dx + dy * dy > hitThresholdSq) {
          continue;
        }

        if (target.invulnTimer > 0) {
          if (p.type === 'rocket') {
            events.push({
              type: 'explosion',
              x: p.x,
              y: p.y,
              radius: ROCKET_EXPLOSION_RADIUS,
            });
          }
          destroyed = true;
          break;
        }

        const owner = kartById.get(p.ownerId);
        const weapon: WeaponType = p.type === 'rocket' ? 'rocket' : 'shots';
        const killed = applyDamageToKart(target, owner, p.damage, weapon, events);
        if (p.type === 'rocket' && !killed) {
          events.push({
            type: 'explosion',
            x: p.x,
            y: p.y,
            radius: ROCKET_EXPLOSION_RADIUS,
          });
        }
        destroyed = true;
        break;
      }

      if (destroyed) {
        break;
      }
    }

    if (destroyed || p.ttl <= 0) {
      projectiles.splice(i, 1);
    }
  }
}

/**
 * Resolve spike ring contact kills symmetrically so mutual spike-vs-spike collisions
 * destroy both karts and award +1 kill to each.
 */
export function stepSpikesCollisions(
  karts: KartState[],
  events: WorldEvent[],
): void {
  interface SpikeHit {
    attacker: KartState;
    victim: KartState;
  }

  const pendingHits: SpikeHit[] = [];
  const hitRadius = SPIKES_KILL_RADIUS + KART_RADIUS;
  const hitRadiusSq = hitRadius * hitRadius;

  for (let i = 0; i < karts.length; i++) {
    const a = karts[i];
    if (!a.alive) continue;

    for (let j = i + 1; j < karts.length; j++) {
      const b = karts[j];
      if (!b.alive) continue;

      const aArmed = a.spikesTimer > 0 && a.invulnTimer <= 0;
      const bArmed = b.spikesTimer > 0 && b.invulnTimer <= 0;
      if (!aArmed && !bArmed) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx * dx + dy * dy > hitRadiusSq) continue;

      if (aArmed && b.invulnTimer <= 0) {
        pendingHits.push({ attacker: a, victim: b });
      }
      if (bArmed && a.invulnTimer <= 0) {
        pendingHits.push({ attacker: b, victim: a });
      }
    }
  }

  const killedVictims = new Set<string>();
  for (const hit of pendingHits) {
    if (killedVictims.has(hit.victim.id)) {
      continue;
    }
    killedVictims.add(hit.victim.id);
    applyDamageToKart(hit.victim, hit.attacker, SPIKES_DAMAGE, 'spikes', events);
  }
}
