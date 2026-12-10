import type { WeaponType } from '../types';

export const TICK_RATE = 60;
export const TICK_DT = 1 / TICK_RATE;
export const SNAPSHOT_RATE = 20;
export const SNAPSHOT_INTERVAL_TICKS = TICK_RATE / SNAPSHOT_RATE;

export const MATCH_DURATION_SEC = 180;
export const MAX_KARTS_PER_ROOM = 6;

export const ARENA_WIDTH = 1600;
export const ARENA_HEIGHT = 1000;
export const WALL_THICKNESS = 40;

export const KART_VISUAL_WIDTH = 46;
export const KART_VISUAL_HEIGHT = 28;
export const KART_RADIUS = 20;

export const STEER_DEADZONE_PX = 22;
export const MAX_TURN_RATE_RAD_PER_SEC = 4.6;
export const KART_ACCEL = 470;
export const KART_MAX_SPEED = 240;
export const KART_FRICTION = 340;
export const KART_LATERAL_GRIP = 14;
export const COLLISION_SOLVER_ITERATIONS = 2;
export const KART_BOUNCE_RESTITUTION = 0.2;

export const KART_MAX_HP = 3;
export const RESPAWN_DELAY_SEC = 2.5;
export const SPAWN_INVULNERABILITY_SEC = 2.0;

export const CRATE_PICKUP_RADIUS = 34;
export const CRATE_RESPAWN_SEC = 10.0;
export const WEAPON_POOL: readonly WeaponType[] = ['rocket', 'shots', 'spikes'];
export const WEAPON_DROP_WEIGHTS = {
  rocket: 0.4,
  shots: 0.4,
  spikes: 0.2,
} as const;

export const ROCKET_AMMO = 1;
export const ROCKET_SPEED = 480;
export const ROCKET_RADIUS = 8;
export const ROCKET_DAMAGE = 3;
export const ROCKET_TTL_SEC = 3.0;
export const ROCKET_EXPLOSION_RADIUS = 56;

export const SHOTS_AMMO = 6;
export const SHOTS_SPEED = 560;
export const SHOTS_RADIUS = 5;
export const SHOTS_DAMAGE = 1;
export const SHOTS_COOLDOWN_SEC = 0.15;
export const SHOTS_BURST_INTERVAL_SEC = 0.35;
export const SHOTS_TTL_SEC = 1.8;

export const SPIKES_AMMO = 1;
export const SPIKES_DURATION_SEC = 6.0;
export const SPIKES_KILL_RADIUS = 38;
export const SPIKES_DAMAGE = 3;

export const PLACEMENT_REWARDS = [100, 75, 50, 30, 20, 15] as const;
export const STARTING_COINS = 100;
export const STARTER_SKIN_ID = 'classic_red';
export const LOCAL_STORAGE_PROFILE_KEY = 'kart_clash_profile_v1';

export const DEFAULT_BOT_NAMES = [
  'Бот Нік',
  'Бот Люк',
  'Бот Ден',
  'Бот Кіт',
  'Бот Рекс',
  'Бот Рюк',
] as const;
