import { describe, expect, it } from 'vitest';
import {
  KART_MAX_SPEED,
  KART_RADIUS,
  MAX_TURN_RATE_RAD_PER_SEC,
  STEER_DEADZONE_PX,
  TICK_DT,
} from '../shared/config/balance';
import {
  collideCircleCircle,
  collideCircleOBB,
  lerpAngle,
  normalizeAngle,
  resolveKartPairCollision,
  shortestAngleDelta,
  stepKartPhysics,
  steerTowardsPoint,
} from '../shared/core/Physics';
import { CITY_POLYGON_MAP, ICE_STADIUM_MAP } from '../shared/data/maps';
import type { KartState, OBB } from '../shared/types';

function makeKart(overrides: Partial<KartState> = {}): KartState {
  return {
    id: 'k1',
    name: 'Test',
    isBot: false,
    skinId: 'classic_red',
    x: 800,
    y: 500,
    vx: 0,
    vy: 0,
    angle: 0,
    speed: 0,
    hp: 3,
    maxHp: 3,
    alive: true,
    respawnTimer: 0,
    invulnTimer: 0,
    weapon: null,
    ammo: 0,
    burstRemaining: 0,
    burstTimer: 0,
    spikesTimer: 0,
    fireCooldown: 0,
    lastProcessedFireSeq: 0,
    kills: 0,
    deaths: 0,
    ...overrides,
  };
}

describe('Physics — steering, acceleration, friction and Circle vs OBB', () => {
  it('normalizes and interpolates angles cleanly across the ±PI wrap boundary', () => {
    expect(normalizeAngle(Number.NaN)).toBe(0);
    expect(normalizeAngle(Math.PI * 3)).toBeCloseTo(Math.PI, 6);
    expect(shortestAngleDelta(Math.PI - 0.1, -Math.PI + 0.1)).toBeCloseTo(0.2, 6);
    const mid = lerpAngle(Math.PI - 0.2, -Math.PI + 0.2, 0.5);
    expect(Math.abs(Math.abs(mid) - Math.PI)).toBeLessThan(1e-6);
  });

  it('holds heading inside the 22 px cursor deadzone and turns outside it', () => {
    const inside = steerTowardsPoint(
      500,
      500,
      0.75,
      500 + STEER_DEADZONE_PX - 1,
      500,
      TICK_DT,
    );
    expect(inside).toBe(0.75);

    const outside = steerTowardsPoint(
      500,
      500,
      0,
      500 + STEER_DEADZONE_PX + 20,
      540,
      TICK_DT,
    );
    expect(outside).toBeGreaterThan(0);
  });

  it('caps angular turn rate to maxTurnRate (never snaps 180 degrees in one tick)', () => {
    const nextAngle = steerTowardsPoint(500, 500, 0, 200, 500, TICK_DT);
    expect(Math.abs(nextAngle)).toBeCloseTo(MAX_TURN_RATE_RAD_PER_SEC * TICK_DT, 6);
    expect(Math.abs(nextAngle)).toBeLessThan(0.2);
  });

  it('accelerates forward on gas up to maxSpeed and smoothly decelerates to 0 on friction', () => {
    const kart = makeKart({ x: 420, y: 120, angle: 0 });
    for (let i = 0; i < 120; i++) {
      stepKartPhysics(
        kart,
        { aimX: kart.x + 200, aimY: kart.y, gas: true, fireSeq: 0 },
        CITY_POLYGON_MAP,
        TICK_DT,
      );
    }
    expect(kart.speed).toBeCloseTo(KART_MAX_SPEED, 1);

    for (let i = 0; i < 120; i++) {
      stepKartPhysics(
        kart,
        { aimX: kart.x + 200, aimY: kart.y, gas: false, fireSeq: 0 },
        CITY_POLYGON_MAP,
        TICK_DT,
      );
    }
    expect(kart.speed).toBe(0);
    expect(kart.vx).toBe(0);
    expect(kart.vy).toBe(0);
  });

  it('resolves Circle vs OBB collisions for straight and diagonal obstacles without NaN', () => {
    const straight: OBB = { cx: 800, cy: 414, w: 180, h: 32, angle: 0 };
    const hitStraight = collideCircleOBB(800, 414 + 16 + 10, KART_RADIUS, straight);
    expect(hitStraight.collided).toBe(true);
    expect(hitStraight.normalY).toBeCloseTo(1, 5);
    expect(hitStraight.penetration).toBeCloseTo(KART_RADIUS - 10, 5);

    const diagonal: OBB = { cx: 580, cy: 330, w: 105, h: 26, angle: -0.78 };
    const hitCenter = collideCircleOBB(diagonal.cx, diagonal.cy, KART_RADIUS, diagonal);
    expect(hitCenter.collided).toBe(true);
    expect(Number.isNaN(hitCenter.pushX)).toBe(false);
    expect(Number.isNaN(hitCenter.pushY)).toBe(false);
    expect(Math.hypot(hitCenter.normalX, hitCenter.normalY)).toBeCloseTo(1, 5);
  });

  it('slides smoothly along straight and diagonal OBB walls without getting stuck', () => {
    // 1. Straight OBB { cx: 800, cy: 414, w: 180, h: 32, angle: 0 }
    const straightObb = CITY_POLYGON_MAP.obstacles[0];
    const straightKart = makeKart({
      x: 730,
      y: 375,
      angle: 0.45,
      vx: Math.cos(0.45) * 280,
      vy: Math.sin(0.45) * 280,
      speed: 280,
    });
    const sStartX = straightKart.x;
    const sStartY = straightKart.y;
    let touchedStraight = false;
    for (let i = 0; i < 45; i++) {
      if (collideCircleOBB(straightKart.x, straightKart.y, KART_RADIUS + 2, straightObb).collided) {
        touchedStraight = true;
      }
      stepKartPhysics(
        straightKart,
        { aimX: 930, aimY: 405, gas: true, fireSeq: 0 },
        CITY_POLYGON_MAP,
        TICK_DT,
      );
      expect(Number.isNaN(straightKart.x)).toBe(false);
      expect(Number.isNaN(straightKart.y)).toBe(false);
      expect(collideCircleOBB(straightKart.x, straightKart.y, KART_RADIUS, straightObb).penetration).toBeLessThan(1e-4);
    }
    expect(touchedStraight).toBe(true);
    expect(Math.hypot(straightKart.x - sStartX, straightKart.y - sStartY)).toBeGreaterThan(100);

    // 2. Diagonal 170 px barrier { cx: 267, cy: 764, w: 170, h: 26, angle: 0.68 }
    const diagObb = CITY_POLYGON_MAP.obstacles[14];
    const kart = makeKart({
      x: 235,
      y: 710,
      angle: 0.95,
      vx: Math.cos(0.95) * 280,
      vy: Math.sin(0.95) * 280,
      speed: 280,
    });

    const startX = kart.x;
    const startY = kart.y;
    let touchedWall = false;
    for (let i = 0; i < 60; i++) {
      const preDist = collideCircleOBB(kart.x, kart.y, KART_RADIUS + 2, diagObb);
      if (preDist.collided) touchedWall = true;

      stepKartPhysics(
        kart,
        { aimX: 390, aimY: 810, gas: true, fireSeq: 0 },
        CITY_POLYGON_MAP,
        TICK_DT,
      );
      expect(Number.isNaN(kart.x)).toBe(false);
      expect(Number.isNaN(kart.y)).toBe(false);
      expect(collideCircleOBB(kart.x, kart.y, KART_RADIUS, diagObb).penetration).toBeLessThan(
        1e-4,
      );
    }
    const travelDist = Math.hypot(kart.x - startX, kart.y - startY);
    expect(touchedWall).toBe(true);
    expect(travelDist).toBeGreaterThan(120);
  });

  it('has 100% identical driving physics on city_polygon and ice_stadium (no ice slipping)', () => {
    const kCity = makeKart({ x: 350, y: 115, angle: 0 });
    const kIce = makeKart({ x: 350, y: 115, angle: 0 });

    for (let i = 0; i < 90; i++) {
      const gas = i < 50;
      const aimX = i < 30 ? 900 : 900;
      const aimY = i < 30 ? 115 : 320;
      stepKartPhysics(kCity, { aimX, aimY, gas, fireSeq: 0 }, CITY_POLYGON_MAP, TICK_DT);
      stepKartPhysics(kIce, { aimX, aimY, gas, fireSeq: 0 }, ICE_STADIUM_MAP, TICK_DT);
    }

    expect(kCity.x).toBeCloseTo(kIce.x, 8);
    expect(kCity.y).toBeCloseTo(kIce.y, 8);
    expect(kCity.vx).toBeCloseTo(kIce.vx, 8);
    expect(kCity.vy).toBeCloseTo(kIce.vy, 8);
    expect(kCity.angle).toBeCloseTo(kIce.angle, 8);
  });

  it('separates overlapping karts deterministically even on exact coincidence', () => {
    const exact = collideCircleCircle(400, 400, KART_RADIUS, 400, 400, KART_RADIUS);
    expect(exact.collided).toBe(true);
    expect(exact.penetration).toBe(KART_RADIUS * 2);

    const a = makeKart({ id: 'a', x: 400, y: 400, vx: 100 });
    const b = makeKart({ id: 'b', x: 410, y: 400, vx: -100 });
    const hit = resolveKartPairCollision(a, b, CITY_POLYGON_MAP);
    expect(hit).toBe(true);
    expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(KART_RADIUS * 2, 4);
  });
});
