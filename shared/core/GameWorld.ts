import {
  DEFAULT_BOT_NAMES,
  KART_MAX_HP,
  MATCH_DURATION_SEC,
  MAX_KARTS_PER_ROOM,
  SPAWN_INVULNERABILITY_SEC,
  TICK_DT,
} from '../config/balance';
import { DEFAULT_MAP_ID, getArenaMap } from '../data/maps';
import { SKINS } from '../data/skins';
import type {
  ArenaMap,
  CrateSlotState,
  KartState,
  LeaderboardEntry,
  MapId,
  PlayerInput,
  ProjectileState,
  WorldEvent,
  WorldSnapshot,
} from '../types';
import { computeBotInput } from './BotAI';
import {
  selectFarthestSpawn,
  stepBurstFire,
  stepKartCombatTimers,
  stepProjectiles,
  stepSpikesCollisions,
  tryFireWeapon,
} from './Combat';
import { createCrateSlots, stepCrates } from './Crates';
import { buildLeaderboard } from './Economy';
import { resolveKartPairCollision, stepKartPhysics } from './Physics';

export interface GameWorldOptions {
  mapId?: MapId;
  seed?: number;
  autoFillBots?: boolean;
}

export interface HumanJoinOptions {
  id: string;
  name: string;
  skinId: string;
}

/** Deterministic PRNG (Mulberry32) so tests and server runs stay reproducible. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createNeutralInput(kart: KartState): PlayerInput {
  return {
    aimX: kart.x + Math.cos(kart.angle) * 120,
    aimY: kart.y + Math.sin(kart.angle) * 120,
    gas: false,
    fireSeq: kart.lastProcessedFireSeq,
  };
}

/**
 * Pure deterministic simulation of a 6-kart 3-minute Kart Clash arena match.
 * Shared identically by offline client, Node.js WebSocket server, and Vitest.
 */
export class GameWorld {
  public map: ArenaMap;
  public tick = 0;
  public timeRemaining = MATCH_DURATION_SEC;
  public matchEnded = false;
  public karts: KartState[] = [];
  public projectiles: ProjectileState[] = [];
  public crates: CrateSlotState[] = [];

  private readonly autoFillBots: boolean;
  private rng: () => number;
  private inputs = new Map<string, PlayerInput>();
  private nextProjSeq = 1;
  private nextBotSeq = 1;

  constructor(options: GameWorldOptions = {}) {
    this.map = getArenaMap(options.mapId ?? DEFAULT_MAP_ID);
    this.rng = createSeededRng(options.seed ?? 1);
    this.autoFillBots = options.autoFillBots ?? true;
    this.crates = createCrateSlots(this.map);

    if (this.autoFillBots) {
      this.fillWithBots();
    }
  }

  private nextProjectileId = (): string => {
    const id = `proj_${this.nextProjSeq}`;
    this.nextProjSeq += 1;
    return id;
  };

  private createKart(params: {
    id: string;
    name: string;
    isBot: boolean;
    skinId: string;
    spawnIndex?: number;
  }): KartState {
    const spawn =
      params.spawnIndex !== undefined
        ? this.map.kartSpawns[params.spawnIndex % this.map.kartSpawns.length]
        : selectFarthestSpawn(this.karts, this.map, params.id);

    const kart: KartState = {
      id: params.id,
      name: params.name,
      isBot: params.isBot,
      skinId: params.skinId,
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      angle: spawn.angle,
      speed: 0,
      hp: KART_MAX_HP,
      maxHp: KART_MAX_HP,
      alive: true,
      respawnTimer: 0,
      invulnTimer: SPAWN_INVULNERABILITY_SEC,
      weapon: null,
      ammo: 0,
      burstRemaining: 0,
      burstTimer: 0,
      spikesTimer: 0,
      fireCooldown: 0,
      lastProcessedFireSeq: 0,
      kills: 0,
      deaths: 0,
    };
    if (params.isBot) {
      kart.botState = 'SEEK_CRATE';
      kart.botTargetId = null;
      kart.botUnstuckTimer = 0;
      kart.botTurnDir = 1;
      kart.botStuckAccum = 0;
      kart.botAimTimer = 0;
      kart.botAimNoise = 0;
    }
    return kart;
  }

  private spawnBot(): KartState {
    const index = this.nextBotSeq - 1;
    const id = `bot_${this.nextBotSeq}`;
    this.nextBotSeq += 1;

    const usedNames = new Set(this.karts.map((k) => k.name));
    const preferred = DEFAULT_BOT_NAMES[index % DEFAULT_BOT_NAMES.length];
    const name = usedNames.has(preferred) ? `Бот #${this.nextBotSeq - 1}` : preferred;
    const skin = SKINS[(index + 1) % SKINS.length];

    const bot = this.createKart({
      id,
      name,
      isBot: true,
      skinId: skin.id,
      spawnIndex: this.karts.length,
    });
    this.karts.push(bot);
    this.inputs.set(bot.id, createNeutralInput(bot));
    return bot;
  }

  /** Ensure free room slots (up to 6 karts) are filled with AI bots. */
  public fillWithBots(): void {
    while (this.karts.length < MAX_KARTS_PER_ROOM) {
      this.spawnBot();
    }
  }

  /**
   * Add a human player into the match, replacing one AI bot if all 6 slots are occupied.
   * Returns true if added/updated, false if room is already full of humans.
   */
  public addHumanPlayer(player: HumanJoinOptions): boolean {
    const existing = this.karts.find((k) => k.id === player.id);
    if (existing) {
      existing.name = player.name;
      existing.skinId = player.skinId;
      existing.isBot = false;
      return true;
    }

    if (this.karts.length >= MAX_KARTS_PER_ROOM) {
      const botIndex = this.karts.findIndex((k) => k.isBot);
      if (botIndex === -1) {
        return false;
      }
      const removed = this.karts.splice(botIndex, 1)[0];
      this.inputs.delete(removed.id);
    }

    const kart = this.createKart({
      id: player.id,
      name: player.name,
      isBot: false,
      skinId: player.skinId,
    });
    this.karts.push(kart);
    this.inputs.set(kart.id, createNeutralInput(kart));
    return true;
  }

  /** Remove a human player and backfill the vacated slot with a bot if autoFillBots is enabled. */
  public removeHumanPlayer(playerId: string): boolean {
    const idx = this.karts.findIndex((k) => k.id === playerId && !k.isBot);
    if (idx === -1) {
      return false;
    }
    this.karts.splice(idx, 1);
    this.inputs.delete(playerId);

    if (this.autoFillBots) {
      this.fillWithBots();
    }
    return true;
  }

  /** Record latest player input for a kart. */
  public setPlayerInput(kartId: string, input: PlayerInput): void {
    this.inputs.set(kartId, { ...input });
  }

  /** Advance the simulation by one fixed step (default 1/60 s) and emit events. */
  public step(dt = TICK_DT): WorldEvent[] {
    if (this.matchEnded) {
      return [];
    }

    const events: WorldEvent[] = [];
    this.tick += 1;
    this.timeRemaining = Math.max(0, this.timeRemaining - dt);

    // 1. Respawns & status timers
    for (const kart of this.karts) {
      stepKartCombatTimers(kart, this.karts, this.map, events, dt);
    }

    // 2. AI decisions + weapon firing/activation + movement & OBB collisions
    for (const kart of this.karts) {
      if (!kart.alive) {
        continue;
      }

      const input = kart.isBot
        ? computeBotInput(kart, this.karts, this.crates, this.map, dt)
        : (this.inputs.get(kart.id) ?? createNeutralInput(kart));

      if (kart.isBot) {
        this.inputs.set(kart.id, input);
      }

      stepBurstFire(kart, this.projectiles, this.map, this.nextProjectileId, events, dt);
      tryFireWeapon(kart, input, this.projectiles, this.map, this.nextProjectileId, events);
      stepKartPhysics(kart, input, this.map, dt);
    }

    // 3. Spikes ring collisions (supports simultaneous spike-vs-spike kills)
    stepSpikesCollisions(this.karts, events);

    // 4. Kart-vs-kart circle separation
    for (let i = 0; i < this.karts.length; i++) {
      for (let j = i + 1; j < this.karts.length; j++) {
        resolveKartPairCollision(this.karts[i], this.karts[j], this.map);
      }
    }

    // 5. Projectiles vs walls/OBBs/karts
    stepProjectiles(this.projectiles, this.karts, this.map, events, dt);

    // 6. Fixed ?-crates cooldown & pickups
    stepCrates(this.crates, this.karts, events, dt, this.rng);

    // 7. Match end check (180 seconds)
    if (this.timeRemaining <= 1e-9) {
      this.timeRemaining = 0;
      this.matchEnded = true;
      events.push({
        type: 'match_end',
        leaderboard: this.getLeaderboard(),
      });
    }

    return events;
  }

  public getLeaderboard(): LeaderboardEntry[] {
    return buildLeaderboard(this.karts);
  }

  /** Return a serializable snapshot of the world for networking or rendering. */
  public getSnapshot(): WorldSnapshot {
    return {
      tick: this.tick,
      mapId: this.map.id,
      timeRemaining: this.timeRemaining,
      matchEnded: this.matchEnded,
      karts: this.karts.map((k) => ({ ...k })),
      projectiles: this.projectiles.map((p) => ({ ...p })),
      crates: this.crates.map((c) => ({ ...c })),
      leaderboard: this.getLeaderboard(),
    };
  }

  /** Reset match state for a fresh 3-minute round while keeping connected players. */
  public resetMatch(newMapId?: MapId): void {
    if (newMapId) {
      this.map = getArenaMap(newMapId);
    }
    this.tick = 0;
    this.timeRemaining = MATCH_DURATION_SEC;
    this.matchEnded = false;
    this.projectiles = [];
    this.crates = createCrateSlots(this.map);

    this.karts.forEach((kart, idx) => {
      const spawn = this.map.kartSpawns[idx % this.map.kartSpawns.length];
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
      kart.kills = 0;
      kart.deaths = 0;
      kart.botStuckAccum = 0;
      kart.botUnstuckTimer = 0;
      kart.botAimTimer = 0;
      this.inputs.set(kart.id, createNeutralInput(kart));
    });
  }
}
