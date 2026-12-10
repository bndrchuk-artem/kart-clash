export interface Vec2 {
  x: number;
  y: number;
}

/** Oriented Bounding Box centered at (cx, cy) and rotated by angle (radians). */
export interface OBB {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
}

export interface KartSpawn {
  x: number;
  y: number;
  angle: number;
}

export type MapId = 'city_polygon' | 'ice_stadium';
export type MapTheme = 'city' | 'ice';

export interface ArenaMap {
  id: MapId;
  name: string;
  width: number;
  height: number;
  wallThickness: number;
  theme: MapTheme;
  obstacles: readonly OBB[];
  crateSpawns: readonly Vec2[];
  kartSpawns: readonly KartSpawn[];
}

export type SkinPattern =
  | 'solid'
  | 'center-stripe'
  | 'twin-stripes'
  | 'split-lr'
  | 'split-fb'
  | 'diagonal';

export interface SkinDef {
  id: string;
  name: string;
  pattern: SkinPattern;
  primaryColor: string;
  secondaryColor: string;
  price: number;
}

export interface PlayerProfile {
  playerId: string;
  nickname: string;
  coins: number;
  ownedSkins: string[];
  equippedSkin: string;
}

export type WeaponType = 'rocket' | 'shots' | 'spikes';
export type ProjectileType = 'rocket' | 'bullet';
export type BotFsmState = 'SEEK_CRATE' | 'ENGAGE' | 'EVADE' | 'UNSTUCK';

export interface PlayerInput {
  aimX: number;
  aimY: number;
  gas: boolean;
  /** Monotonically increasing counter per Space press for reliable discrete firing. */
  fireSeq: number;
}

export interface KartState {
  id: string;
  name: string;
  isBot: boolean;
  skinId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  speed: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  invulnTimer: number;
  weapon: WeaponType | null;
  ammo: number;
  burstRemaining: number;
  burstTimer: number;
  spikesTimer: number;
  fireCooldown: number;
  lastProcessedFireSeq: number;
  kills: number;
  deaths: number;
  botState?: BotFsmState;
  botTargetId?: string | null;
  botUnstuckTimer?: number;
  botTurnDir?: number;
  botStuckAccum?: number;
  botAimTimer?: number;
  botAimNoise?: number;
}

export interface ProjectileState {
  id: string;
  type: ProjectileType;
  ownerId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  damage: number;
  ttl: number;
}

export interface CrateSlotState {
  id: string;
  x: number;
  y: number;
  active: boolean;
  respawnTimer: number;
}

export interface LeaderboardEntry {
  id: string;
  name: string;
  isBot: boolean;
  skinId: string;
  kills: number;
  deaths: number;
  place: number;
  rewardCoins: number;
}

export type WorldEvent =
  | { type: 'explosion'; x: number; y: number; radius: number }
  | {
      type: 'kill';
      killerId: string;
      killerName: string;
      victimId: string;
      victimName: string;
      weapon: WeaponType;
    }
  | { type: 'hit'; x: number; y: number; targetId: string; damage: number }
  | { type: 'crate_pickup'; crateId: string; kartId: string; weapon: WeaponType; x: number; y: number }
  | { type: 'weapon_fired'; kartId: string; weapon: WeaponType; x: number; y: number; angle: number }
  | { type: 'respawn'; kartId: string; x: number; y: number }
  | { type: 'match_end'; leaderboard: LeaderboardEntry[] };

export interface WorldSnapshot {
  tick: number;
  mapId: MapId;
  timeRemaining: number;
  matchEnded: boolean;
  karts: KartState[];
  projectiles: ProjectileState[];
  crates: CrateSlotState[];
  leaderboard: LeaderboardEntry[];
}

export interface RoomInfo {
  roomCode: string;
  isPrivate: boolean;
  withBots: boolean;
  mapId: MapId;
  yourKartId: string;
  playersCount: number;
  maxPlayers: number;
}

export type ClientMessage =
  | {
      type: 'identify';
      playerId: string;
      nickname: string;
      equippedSkin?: string;
    }
  | {
      type: 'join_quick';
      playerId: string;
      nickname: string;
      equippedSkin: string;
      mapId: MapId;
    }
  | {
      type: 'create_room';
      playerId: string;
      nickname: string;
      equippedSkin: string;
      mapId: MapId;
      withBots?: boolean;
    }
  | {
      type: 'join_room';
      playerId: string;
      nickname: string;
      equippedSkin: string;
      roomCode: string;
    }
  | {
      type: 'player_input';
      aimX: number;
      aimY: number;
      gas: boolean;
      fireSeq: number;
    }
  | {
      type: 'buy_skin';
      skinId: string;
    }
  | {
      type: 'equip_skin';
      skinId: string;
    }
  | {
      type: 'leave_room';
    };

export type ServerMessage =
  | {
      type: 'welcome';
      profile: PlayerProfile;
      serverTime: number;
    }
  | {
      type: 'room_state';
      room: RoomInfo;
    }
  | {
      type: 'world_snapshot';
      snapshot: WorldSnapshot;
    }
  | {
      type: 'game_event';
      event: WorldEvent;
    }
  | {
      type: 'match_end';
      leaderboard: LeaderboardEntry[];
      rewardCoins: number;
      profile: PlayerProfile;
    }
  | {
      type: 'profile_sync';
      profile: PlayerProfile;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };
