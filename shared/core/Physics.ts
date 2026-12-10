import {
  COLLISION_SOLVER_ITERATIONS,
  KART_ACCEL,
  KART_BOUNCE_RESTITUTION,
  KART_FRICTION,
  KART_LATERAL_GRIP,
  KART_MAX_SPEED,
  KART_RADIUS,
  MAX_TURN_RATE_RAD_PER_SEC,
  STEER_DEADZONE_PX,
  TICK_DT,
} from '../config/balance';
import type { ArenaMap, KartState, OBB, PlayerInput } from '../types';

export interface CollisionResult {
  collided: boolean;
  normalX: number;
  normalY: number;
  penetration: number;
  pushX: number;
  pushY: number;
  closestX: number;
  closestY: number;
}

const NO_COLLISION: CollisionResult = {
  collided: false,
  normalX: 0,
  normalY: 0,
  penetration: 0,
  pushX: 0,
  pushY: 0,
  closestX: 0,
  closestY: 0,
};

/** Wrap an angle into [-PI, PI]. */
export function normalizeAngle(angle: number): number {
  if (!Number.isFinite(angle)) {
    return 0;
  }
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) {
    a -= Math.PI * 2;
  } else if (a < -Math.PI) {
    a += Math.PI * 2;
  }
  return a;
}

/** Signed shortest angular difference (to - from) in [-PI, PI]. */
export function shortestAngleDelta(from: number, to: number): number {
  return normalizeAngle(to - from);
}

/** Smoothly interpolate between two angles along the shortest arc. */
export function lerpAngle(from: number, to: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return normalizeAngle(from + shortestAngleDelta(from, to) * clamped);
}

/**
 * Steer kart nose toward world cursor coordinates (aimX, aimY).
 * Holds current angle inside deadzone to prevent jitter when cursor hovers over the kart.
 */
export function steerTowardsPoint(
  x: number,
  y: number,
  currentAngle: number,
  aimX: number,
  aimY: number,
  dt: number,
  maxTurnRate = MAX_TURN_RATE_RAD_PER_SEC,
  deadzone = STEER_DEADZONE_PX,
): number {
  if (!Number.isFinite(aimX) || !Number.isFinite(aimY) || dt <= 0) {
    return normalizeAngle(currentAngle);
  }
  const dx = aimX - x;
  const dy = aimY - y;
  const dist = Math.hypot(dx, dy);
  if (dist < deadzone) {
    return normalizeAngle(currentAngle);
  }

  const targetAngle = Math.atan2(dy, dx);
  const delta = shortestAngleDelta(currentAngle, targetAngle);
  const maxStep = maxTurnRate * dt;
  const step = Math.abs(delta) <= maxStep ? delta : Math.sign(delta) * maxStep;
  return normalizeAngle(currentAngle + step);
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** Signed distance from point (px, py) to an OBB (>0 outside, <=0 inside or on edge). */
export function distancePointToOBB(px: number, py: number, obb: OBB): number {
  const dx = px - obb.cx;
  const dy = py - obb.cy;
  const cos = Math.cos(-obb.angle);
  const sin = Math.sin(-obb.angle);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;

  const hw = obb.w * 0.5;
  const hh = obb.h * 0.5;
  if (Math.abs(lx) <= hw && Math.abs(ly) <= hh) {
    return -Math.min(hw - Math.abs(lx), hh - Math.abs(ly));
  }
  const clampedX = clamp(lx, -hw, hw);
  const clampedY = clamp(ly, -hh, hh);
  return Math.hypot(lx - clampedX, ly - clampedY);
}

/**
 * Exact Circle vs Oriented Bounding Box (OBB) collision test and push-out vector.
 * Handles both exterior overlaps and deep/interior center penetration without NaN.
 */
export function collideCircleOBB(
  cx: number,
  cy: number,
  radius: number,
  obb: OBB,
): CollisionResult {
  const dx = cx - obb.cx;
  const dy = cy - obb.cy;
  const cosNeg = Math.cos(-obb.angle);
  const sinNeg = Math.sin(-obb.angle);
  const localX = dx * cosNeg - dy * sinNeg;
  const localY = dx * sinNeg + dy * cosNeg;

  const hw = obb.w * 0.5;
  const hh = obb.h * 0.5;
  const clampedX = clamp(localX, -hw, hw);
  const clampedY = clamp(localY, -hh, hh);

  const diffX = localX - clampedX;
  const diffY = localY - clampedY;
  const distSq = diffX * diffX + diffY * diffY;

  if (distSq >= radius * radius) {
    return NO_COLLISION;
  }

  let localNx = 0;
  let localNy = 0;
  let penetration = 0;

  if (distSq > 1e-12) {
    const dist = Math.sqrt(distSq);
    localNx = diffX / dist;
    localNy = diffY / dist;
    penetration = radius - dist;
  } else {
    // Circle center is inside or on the OBB boundary: push out through the nearest face.
    const distLeft = localX + hw;
    const distRight = hw - localX;
    const distTop = localY + hh;
    const distBottom = hh - localY;
    const minFace = Math.min(distLeft, distRight, distTop, distBottom);

    if (minFace === distLeft) {
      localNx = -1;
      localNy = 0;
    } else if (minFace === distRight) {
      localNx = 1;
      localNy = 0;
    } else if (minFace === distTop) {
      localNx = 0;
      localNy = -1;
    } else {
      localNx = 0;
      localNy = 1;
    }
    penetration = radius + minFace;
  }

  const cosPos = Math.cos(obb.angle);
  const sinPos = Math.sin(obb.angle);
  const normalX = localNx * cosPos - localNy * sinPos;
  const normalY = localNx * sinPos + localNy * cosPos;
  const closestX = obb.cx + (clampedX * cosPos - clampedY * sinPos);
  const closestY = obb.cy + (clampedX * sinPos + clampedY * cosPos);

  return {
    collided: true,
    normalX,
    normalY,
    penetration,
    pushX: normalX * penetration,
    pushY: normalY * penetration,
    closestX,
    closestY,
  };
}

/** Clamp a circle inside the arena inner walls and cancel inward normal velocity. */
export function resolveArenaBounds(
  x: number,
  y: number,
  vx: number,
  vy: number,
  radius: number,
  map: ArenaMap,
): { x: number; y: number; vx: number; vy: number; hitWall: boolean } {
  const minX = map.wallThickness + radius;
  const maxX = map.width - map.wallThickness - radius;
  const minY = map.wallThickness + radius;
  const maxY = map.height - map.wallThickness - radius;

  let nx = x;
  let ny = y;
  let nvx = vx;
  let nvy = vy;
  let hitWall = false;

  if (nx < minX) {
    nx = minX;
    if (nvx < 0) nvx = 0;
    hitWall = true;
  } else if (nx > maxX) {
    nx = maxX;
    if (nvx > 0) nvx = 0;
    hitWall = true;
  }

  if (ny < minY) {
    ny = minY;
    if (nvy < 0) nvy = 0;
    hitWall = true;
  } else if (ny > maxY) {
    ny = maxY;
    if (nvy > 0) nvy = 0;
    hitWall = true;
  }

  return { x: nx, y: ny, vx: nvx, vy: nvy, hitWall };
}

/** Returns true if a circle hits the outer border walls or any OBB obstacle on the map. */
export function doesCircleHitWallsOrObstacles(
  x: number,
  y: number,
  radius: number,
  map: ArenaMap,
): boolean {
  const minX = map.wallThickness + radius;
  const maxX = map.width - map.wallThickness - radius;
  const minY = map.wallThickness + radius;
  const maxY = map.height - map.wallThickness - radius;
  if (x <= minX || x >= maxX || y <= minY || y >= maxY) {
    return true;
  }
  for (const obb of map.obstacles) {
    if (collideCircleOBB(x, y, radius, obb).collided) {
      return true;
    }
  }
  return false;
}

/** Slab test for line segment intersection against an OBB inflated by inflateRadius. */
export function segmentIntersectsOBB(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  obb: OBB,
  inflateRadius = 0,
): boolean {
  const cos = Math.cos(-obb.angle);
  const sin = Math.sin(-obb.angle);
  const dx1 = x1 - obb.cx;
  const dy1 = y1 - obb.cy;
  const dx2 = x2 - obb.cx;
  const dy2 = y2 - obb.cy;

  const lx1 = dx1 * cos - dy1 * sin;
  const ly1 = dx1 * sin + dy1 * cos;
  const lx2 = dx2 * cos - dy2 * sin;
  const ly2 = dx2 * sin + dy2 * cos;

  const hw = obb.w * 0.5 + inflateRadius;
  const hh = obb.h * 0.5 + inflateRadius;

  let tMin = 0;
  let tMax = 1;
  const segX = lx2 - lx1;
  const segY = ly2 - ly1;

  const axes: readonly [number, number, number][] = [
    [lx1, segX, hw],
    [ly1, segY, hh],
  ];

  for (const [origin, dir, half] of axes) {
    if (Math.abs(dir) < 1e-9) {
      if (origin < -half || origin > half) {
        return false;
      }
    } else {
      let t1 = (-half - origin) / dir;
      let t2 = (half - origin) / dir;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) {
        return false;
      }
    }
  }

  return true;
}

/** Check clear line of sight between two world points against arena walls and all OBB obstacles. */
export function hasLineOfSight(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  map: ArenaMap,
  inflateRadius = 0,
): boolean {
  const minX = map.wallThickness + inflateRadius;
  const maxX = map.width - map.wallThickness - inflateRadius;
  const minY = map.wallThickness + inflateRadius;
  const maxY = map.height - map.wallThickness - inflateRadius;
  if (
    x1 < minX ||
    x1 > maxX ||
    y1 < minY ||
    y1 > maxY ||
    x2 < minX ||
    x2 > maxX ||
    y2 < minY ||
    y2 > maxY
  ) {
    return false;
  }
  for (const obb of map.obstacles) {
    if (segmentIntersectsOBB(x1, y1, x2, y2, obb, inflateRadius)) {
      return false;
    }
  }
  return true;
}

/** Circle vs Circle overlap test with deterministic normal fallback on exact coincidence. */
export function collideCircleCircle(
  x1: number,
  y1: number,
  r1: number,
  x2: number,
  y2: number,
  r2: number,
): { collided: boolean; normalX: number; normalY: number; penetration: number } {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const sumR = r1 + r2;
  const distSq = dx * dx + dy * dy;

  if (distSq >= sumR * sumR) {
    return { collided: false, normalX: 0, normalY: 0, penetration: 0 };
  }

  if (distSq <= 1e-12) {
    return { collided: true, normalX: 1, normalY: 0, penetration: sumR };
  }

  const dist = Math.sqrt(distSq);
  return {
    collided: true,
    normalX: dx / dist,
    normalY: dy / dist,
    penetration: sumR - dist,
  };
}

/** Separate two alive overlapping karts and apply mild inelastic bounce. */
export function resolveKartPairCollision(
  a: KartState,
  b: KartState,
  map?: ArenaMap,
): boolean {
  if (!a.alive || !b.alive) {
    return false;
  }

  const col = collideCircleCircle(a.x, a.y, KART_RADIUS, b.x, b.y, KART_RADIUS);
  if (!col.collided) {
    return false;
  }

  const halfPush = col.penetration * 0.5;
  a.x -= col.normalX * halfPush;
  a.y -= col.normalY * halfPush;
  b.x += col.normalX * halfPush;
  b.y += col.normalY * halfPush;

  // Separate relative velocity along collision normal when karts move toward each other.
  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongNormal = rvx * col.normalX + rvy * col.normalY;
  if (velAlongNormal < 0) {
    const impulse = -(1 + KART_BOUNCE_RESTITUTION) * velAlongNormal * 0.5;
    a.vx -= impulse * col.normalX;
    a.vy -= impulse * col.normalY;
    b.vx += impulse * col.normalX;
    b.vy += impulse * col.normalY;
  }

  if (map) {
    const boundA = resolveArenaBounds(a.x, a.y, a.vx, a.vy, KART_RADIUS, map);
    a.x = boundA.x;
    a.y = boundA.y;
    a.vx = boundA.vx;
    a.vy = boundA.vy;

    const boundB = resolveArenaBounds(b.x, b.y, b.vx, b.vy, KART_RADIUS, map);
    b.x = boundB.x;
    b.y = boundB.y;
    b.vx = boundB.vx;
    b.vy = boundB.vy;
  }

  a.speed = Math.hypot(a.vx, a.vy);
  b.speed = Math.hypot(b.vx, b.vy);
  return true;
}

/**
 * Advance one kart's arcade motion and Circle vs OBB / wall collisions for one fixed tick.
 * Driving physics is strictly identical across every arena map (no ice slipping).
 */
export function stepKartPhysics(
  kart: KartState,
  input: PlayerInput,
  map: ArenaMap,
  dt = TICK_DT,
): void {
  if (!kart.alive || dt <= 0) {
    return;
  }

  kart.angle = steerTowardsPoint(kart.x, kart.y, kart.angle, input.aimX, input.aimY, dt);

  const dirX = Math.cos(kart.angle);
  const dirY = Math.sin(kart.angle);
  const rightX = -dirY;
  const rightY = dirX;

  let forwardVel = kart.vx * dirX + kart.vy * dirY;
  let lateralVel = kart.vx * rightX + kart.vy * rightY;

  // Damp lateral slide quickly so karts feel responsive and carve turns cleanly.
  lateralVel *= Math.max(0, 1 - KART_LATERAL_GRIP * dt);

  if (input.gas) {
    forwardVel = Math.min(KART_MAX_SPEED, forwardVel + KART_ACCEL * dt);
  } else {
    const decel = KART_FRICTION * dt;
    if (Math.abs(forwardVel) <= decel) {
      forwardVel = 0;
    } else {
      forwardVel -= Math.sign(forwardVel) * decel;
    }
  }

  kart.vx = dirX * forwardVel + rightX * lateralVel;
  kart.vy = dirY * forwardVel + rightY * lateralVel;

  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;

  // Multi-iteration OBB + wall solver ensures smooth gliding along corners & diagonal walls.
  for (let iter = 0; iter < COLLISION_SOLVER_ITERATIONS; iter++) {
    for (const obb of map.obstacles) {
      const col = collideCircleOBB(kart.x, kart.y, KART_RADIUS, obb);
      if (!col.collided) {
        continue;
      }
      kart.x += col.pushX;
      kart.y += col.pushY;

      const vn = kart.vx * col.normalX + kart.vy * col.normalY;
      if (vn < 0) {
        kart.vx -= vn * col.normalX;
        kart.vy -= vn * col.normalY;
      }
    }

    const bounded = resolveArenaBounds(kart.x, kart.y, kart.vx, kart.vy, KART_RADIUS, map);
    kart.x = bounded.x;
    kart.y = bounded.y;
    kart.vx = bounded.vx;
    kart.vy = bounded.vy;
  }

  kart.speed = Math.hypot(kart.vx, kart.vy);
}
