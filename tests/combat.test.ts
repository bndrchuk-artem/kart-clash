import { describe, expect, it } from 'vitest';
import {
  KART_MAX_HP,
  RESPAWN_DELAY_SEC,
  ROCKET_AMMO,
  SHOTS_AMMO,
  SPAWN_INVULNERABILITY_SEC,
  SPIKES_AMMO,
  SPIKES_DURATION_SEC,
  TICK_DT,
  TICK_RATE,
} from '../shared/config/balance';
import {
  applyDamageToKart,
  selectFarthestSpawn,
  stepKartCombatTimers,
  stepProjectiles,
  stepSpikesCollisions,
  tryFireWeapon,
} from '../shared/core/Combat';
import { CITY_POLYGON_MAP } from '../shared/data/maps';
import type { KartState, ProjectileState, WorldEvent } from '../shared/types';

function makeKart(overrides: Partial<KartState> = {}): KartState {
  return {
    id: 'k1',
    name: 'Kart',
    isBot: false,
    skinId: 'classic_red',
    x: 700,
    y: 255,
    vx: 0,
    vy: 0,
    angle: 0,
    speed: 0,
    hp: KART_MAX_HP,
    maxHp: KART_MAX_HP,
    alive: true,
    respawnTimer: 0,
    invulnTimer: 0,
    weapon: null,
    ammo: 0,
    spikesTimer: 0,
    fireCooldown: 0,
    lastProcessedFireSeq: 0,
    kills: 0,
    deaths: 0,
    ...overrides,
  };
}

describe('Combat — rocket, 6 semi-auto shots, 9 s spikes, respawn & invulnerability', () => {
  it('rocket (1 charge) deals 3 damage (100% HP instant kill) and clears weapon slot', () => {
    const events: WorldEvent[] = [];
    const projectiles: ProjectileState[] = [];
    let seq = 1;

    const shooter = makeKart({
      id: 'shooter',
      name: 'Артем',
      x: 650,
      y: 255,
      angle: 0,
      weapon: 'rocket',
      ammo: ROCKET_AMMO,
    });
    const victim = makeKart({ id: 'victim', name: 'Бот Макс', x: 820, y: 255 });

    const fired = tryFireWeapon(
      shooter,
      { aimX: 820, aimY: 255, gas: false, fireSeq: 1 },
      projectiles,
      CITY_POLYGON_MAP,
      () => `p_${seq++}`,
      events,
    );
    expect(fired).toBe(true);
    expect(shooter.weapon).toBeNull();
    expect(shooter.ammo).toBe(0);
    expect(projectiles).toHaveLength(1);

    for (let i = 0; i < 30; i++) {
      stepProjectiles(projectiles, [shooter, victim], CITY_POLYGON_MAP, events, TICK_DT);
    }

    expect(projectiles).toHaveLength(0);
    expect(victim.alive).toBe(false);
    expect(victim.hp).toBe(0);
    expect(victim.deaths).toBe(1);
    expect(shooter.kills).toBe(1);
    expect(events.some((e) => e.type === 'explosion')).toBe(true);
    expect(
      events.some(
        (e) =>
          e.type === 'kill' &&
          e.killerId === 'shooter' &&
          e.victimId === 'victim' &&
          e.weapon === 'rocket',
      ),
    ).toBe(true);
  });

  it('rocket explodes and disappears upon hitting a straight or diagonal OBB obstacle', () => {
    const events: WorldEvent[] = [];
    const projectiles: ProjectileState[] = [];
    let seq = 1;

    // 1. Straight OBB { cx: 800, cy: 414, w: 180, h: 32, angle: 0 }
    const straightShooter = makeKart({
      id: 'straight_s',
      x: 800,
      y: 350,
      angle: Math.PI * 0.5,
      weapon: 'rocket',
      ammo: 1,
    });
    const behindStraight = makeKart({ id: 'behind_s', x: 800, y: 470 });
    tryFireWeapon(
      straightShooter,
      { aimX: 800, aimY: 470, gas: false, fireSeq: 1 },
      projectiles,
      CITY_POLYGON_MAP,
      () => `p_${seq++}`,
      events,
    );
    for (let i = 0; i < 20; i++) {
      stepProjectiles(projectiles, [straightShooter, behindStraight], CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(projectiles).toHaveLength(0);
    expect(events.some((e) => e.type === 'explosion')).toBe(true);
    expect(behindStraight.alive).toBe(true);

    // 2. Diagonal OBB { cx: 580, cy: 330, angle: -0.78 }
    events.length = 0;
    const angleToDiag = Math.atan2(330 - 280, 580 - 520);
    const shooter = makeKart({
      id: 'shooter',
      x: 520,
      y: 280,
      angle: angleToDiag,
      weapon: 'rocket',
      ammo: 1,
    });
    const shieldedBehind = makeKart({ id: 'behind', x: 640, y: 380 });

    tryFireWeapon(
      shooter,
      { aimX: 580, aimY: 330, gas: false, fireSeq: 1 },
      projectiles,
      CITY_POLYGON_MAP,
      () => `p_${seq++}`,
      events,
    );

    for (let i = 0; i < 30; i++) {
      stepProjectiles(
        projectiles,
        [shooter, shieldedBehind],
        CITY_POLYGON_MAP,
        events,
        TICK_DT,
      );
    }

    expect(projectiles).toHaveLength(0);
    expect(events.some((e) => e.type === 'explosion')).toBe(true);
    expect(shieldedBehind.alive).toBe(true);
    expect(shieldedBehind.hp).toBe(3);
  });

  it('shots (6 rounds) is semi-auto (1 Space = 1 shot), enforces cooldown and deals 1/3 HP per hit', () => {
    const events: WorldEvent[] = [];
    const projectiles: ProjectileState[] = [];
    let seq = 1;

    const shooter = makeKart({
      id: 'shooter',
      x: 640,
      y: 255,
      angle: 0,
      weapon: 'shots',
      ammo: SHOTS_AMMO,
    });
    const target = makeKart({ id: 'target', x: 850, y: 255 });

    // First press fires 1 bullet
    expect(
      tryFireWeapon(
        shooter,
        { aimX: 850, aimY: 255, gas: false, fireSeq: 1 },
        projectiles,
        CITY_POLYGON_MAP,
        () => `p_${seq++}`,
        events,
      ),
    ).toBe(true);
    expect(shooter.ammo).toBe(5);

    // Holding Space (same fireSeq) does NOT autofire
    expect(
      tryFireWeapon(
        shooter,
        { aimX: 850, aimY: 255, gas: false, fireSeq: 1 },
        projectiles,
        CITY_POLYGON_MAP,
        () => `p_${seq++}`,
        events,
      ),
    ).toBe(false);

    // Rapid spam within 0.15 s cooldown is rejected
    expect(
      tryFireWeapon(
        shooter,
        { aimX: 850, aimY: 255, gas: false, fireSeq: 2 },
        projectiles,
        CITY_POLYGON_MAP,
        () => `p_${seq++}`,
        events,
      ),
    ).toBe(false);
    expect(shooter.ammo).toBe(5);

    // Advance first shot projectile -> 1 damage (3 HP -> 2 HP)
    for (let i = 0; i < 30; i++) {
      stepProjectiles(projectiles, [shooter, target], CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(target.alive).toBe(true);
    expect(target.hp).toBe(2);

    // Fire 2 more times after cooldown -> 2nd hit leaves 1 HP, 3rd hit destroys 3-HP target
    let currentFireSeq = 2;
    const expectedHpAfterHit = [1, 0];
    for (let shot = 0; shot < 2; shot++) {
      for (let t = 0; t < 12; t++) {
        stepKartCombatTimers(shooter, [shooter, target], CITY_POLYGON_MAP, events, TICK_DT);
      }
      currentFireSeq += 1;
      expect(
        tryFireWeapon(
          shooter,
          { aimX: 850, aimY: 255, gas: false, fireSeq: currentFireSeq },
          projectiles,
          CITY_POLYGON_MAP,
          () => `p_${seq++}`,
          events,
        ),
      ).toBe(true);
      for (let i = 0; i < 30; i++) {
        stepProjectiles(projectiles, [shooter, target], CITY_POLYGON_MAP, events, TICK_DT);
      }
      expect(target.hp).toBe(expectedHpAfterHit[shot]);
    }

    expect(target.alive).toBe(false);
    expect(shooter.kills).toBe(1);
    expect(shooter.ammo).toBe(3);

    // Remaining 3 shots empty the weapon slot
    for (let shot = 0; shot < 3; shot++) {
      for (let t = 0; t < 12; t++) {
        stepKartCombatTimers(shooter, [shooter, target], CITY_POLYGON_MAP, events, TICK_DT);
      }
      currentFireSeq += 1;
      expect(
        tryFireWeapon(
          shooter,
          { aimX: 850, aimY: 255, gas: false, fireSeq: currentFireSeq },
          projectiles,
          CITY_POLYGON_MAP,
          () => `p_${seq++}`,
          events,
        ),
      ).toBe(true);
    }
    expect(shooter.ammo).toBe(0);
    expect(shooter.weapon).toBeNull();
  });

  it('spikes last 9.0 s, persist after killing a rival, deactivate at 9.0 s, and support mutual kills', () => {
    const events: WorldEvent[] = [];
    const projectiles: ProjectileState[] = [];
    const spiked = makeKart({
      id: 'spiked',
      x: 700,
      y: 500,
      weapon: 'spikes',
      ammo: SPIKES_AMMO,
    });
    const victim1 = makeKart({ id: 'v1', x: 740, y: 500 });

    const activated = tryFireWeapon(
      spiked,
      { aimX: 740, aimY: 500, gas: false, fireSeq: 1 },
      projectiles,
      CITY_POLYGON_MAP,
      () => 'unused',
      events,
    );
    expect(activated).toBe(true);
    expect(spiked.weapon).toBeNull();
    expect(spiked.spikesTimer).toBe(SPIKES_DURATION_SEC);

    stepSpikesCollisions([spiked, victim1], events);
    expect(victim1.alive).toBe(false);
    expect(spiked.alive).toBe(true);
    expect(spiked.kills).toBe(1);
    expect(spiked.spikesTimer).toBe(SPIKES_DURATION_SEC);

    // Tick 8.95 s (537 ticks) -> still active; remaining 3 ticks (9.0 s) -> expires cleanly
    for (let i = 0; i < TICK_RATE * 9 - 3; i++) {
      stepKartCombatTimers(spiked, [spiked], CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(spiked.spikesTimer).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      stepKartCombatTimers(spiked, [spiked], CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(spiked.spikesTimer).toBe(0);

    const safeRival = makeKart({ id: 'safe', x: 730, y: 500 });
    stepSpikesCollisions([spiked, safeRival], events);
    expect(safeRival.alive).toBe(true);

    // Mutual spike-vs-spike collision destroys BOTH and awards +1 kill each
    const a = makeKart({ id: 'a', x: 500, y: 500, spikesTimer: 4.0 });
    const b = makeKart({ id: 'b', x: 530, y: 500, spikesTimer: 4.0 });
    stepSpikesCollisions([a, b], events);
    expect(a.alive).toBe(false);
    expect(b.alive).toBe(false);
    expect(a.kills).toBe(1);
    expect(b.kills).toBe(1);
    expect(a.deaths).toBe(1);
    expect(b.deaths).toBe(1);
  });

  it('respawns after 2.5 s at farthest spawn with 2.0 s invulnerability (blocks damage & spike kills)', () => {
    const events: WorldEvent[] = [];
    const projectiles: ProjectileState[] = [];
    const karts = [
      makeKart({ id: 'dead', x: 350, y: 115, alive: false, hp: 0, respawnTimer: RESPAWN_DELAY_SEC }),
      makeKart({ id: 'r1', x: 350, y: 120, alive: true }),
      makeKart({ id: 'r2', x: 800, y: 120, alive: true }),
      makeKart({ id: 'r3', x: 1250, y: 120, alive: true }),
    ];

    const expectedSpawn = selectFarthestSpawn(karts, CITY_POLYGON_MAP, 'dead');
    expect(expectedSpawn.y).toBeGreaterThan(500); // Farthest from top-row rivals

    // Tick 2.45 s (147 ticks) -> still dead; remaining 3 ticks reach 2.5 s -> respawns
    for (let i = 0; i < TICK_RATE * 2.5 - 3; i++) {
      stepKartCombatTimers(karts[0], karts, CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(karts[0].alive).toBe(false);
    for (let i = 0; i < 3; i++) {
      stepKartCombatTimers(karts[0], karts, CITY_POLYGON_MAP, events, TICK_DT);
    }
    const respawned = karts[0];
    expect(respawned.alive).toBe(true);
    expect(respawned.hp).toBe(KART_MAX_HP);
    expect(respawned.x).toBe(expectedSpawn.x);
    expect(respawned.y).toBe(expectedSpawn.y);
    expect(respawned.invulnTimer).toBe(SPAWN_INVULNERABILITY_SEC);

    // Invulnerable kart takes zero damage and cannot kill with spikes
    respawned.spikesTimer = 5.0;
    const hitDuringShield = applyDamageToKart(respawned, karts[1], 3, 'rocket', events);
    expect(hitDuringShield).toBe(false);
    expect(respawned.hp).toBe(KART_MAX_HP);

    const nearby = makeKart({ id: 'near', x: respawned.x + 25, y: respawned.y });
    stepSpikesCollisions([respawned, nearby], events);
    expect(nearby.alive).toBe(true);

    // Also verify rocket impact while shielded leaves victim unharmed
    const attacker = makeKart({
      id: 'att',
      x: respawned.x - 100,
      y: respawned.y,
      angle: 0,
      weapon: 'rocket',
      ammo: 1,
    });
    tryFireWeapon(
      attacker,
      { aimX: respawned.x, aimY: respawned.y, gas: false, fireSeq: 1 },
      projectiles,
      CITY_POLYGON_MAP,
      () => 'p_inv',
      events,
    );
    for (let i = 0; i < 20; i++) {
      stepProjectiles(projectiles, [attacker, respawned], CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(respawned.alive).toBe(true);
    expect(respawned.hp).toBe(KART_MAX_HP);

    // After 2.0 s invulnerability expires, kart becomes vulnerable again
    for (let i = 0; i < TICK_RATE * 2; i++) {
      stepKartCombatTimers(respawned, karts, CITY_POLYGON_MAP, events, TICK_DT);
    }
    expect(respawned.invulnTimer).toBe(0);
    expect(applyDamageToKart(respawned, karts[1], 3, 'rocket', events)).toBe(true);
    expect(respawned.alive).toBe(false);
  });
});
