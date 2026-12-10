import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import {
  MAX_KARTS_PER_ROOM,
  SNAPSHOT_INTERVAL_TICKS,
  TICK_DT,
  TICK_RATE,
} from '../shared/config/balance';
import { GameWorld } from '../shared/core/GameWorld';
import type {
  LeaderboardEntry,
  MapId,
  PlayerInput,
  PlayerProfile,
  RoomInfo,
  ServerMessage,
  WorldEvent,
} from '../shared/types';
import type { ProfileStore } from './ProfileStore';

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 4;

export interface ClientSession {
  ws: WebSocket;
  connId: string;
  playerId: string | null;
  roomCode: string | null;
  isAlive: boolean;
}

interface RoomInstance {
  code: string;
  isPrivate: boolean;
  withBots: boolean;
  mapId: MapId;
  world: GameWorld;
  clients: Map<string, ClientSession>;
  rewardsDistributed: boolean;
}

export function sendWsMessage(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

/**
 * Manages public Quick Play rooms and 4-character Private Rooms, running
 * authoritative 60 Hz GameWorld ticks and 20 Hz world_snapshot broadcasts.
 */
export class RoomManager {
  private readonly profileStore: ProfileStore;
  private readonly rooms = new Map<string, RoomInstance>();
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private lastTickMs = 0;
  private accumulatorSec = 0;

  constructor(profileStore: ProfileStore) {
    this.profileStore = profileStore;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 200; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Failed to generate unique room code');
  }

  private createRoom(isPrivate: boolean, mapId: MapId, withBots = true): RoomInstance {
    const code = this.generateRoomCode();
    const seed = Math.floor(Math.random() * 0xffffffff);
    const room: RoomInstance = {
      code,
      isPrivate,
      withBots,
      mapId,
      world: new GameWorld({ mapId, seed, autoFillBots: withBots }),
      clients: new Map(),
      rewardsDistributed: false,
    };
    this.rooms.set(code, room);
    return room;
  }

  private buildRoomInfo(room: RoomInstance, playerId: string): RoomInfo {
    return {
      roomCode: room.code,
      isPrivate: room.isPrivate,
      withBots: room.withBots,
      mapId: room.mapId,
      yourKartId: playerId,
      playersCount: room.clients.size,
      maxPlayers: MAX_KARTS_PER_ROOM,
    };
  }

  private broadcastRoomState(room: RoomInstance): void {
    for (const [pid, client] of room.clients.entries()) {
      sendWsMessage(client.ws, {
        type: 'room_state',
        room: this.buildRoomInfo(room, pid),
      });
    }
  }

  private attachSessionToRoom(
    session: ClientSession,
    profile: PlayerProfile,
    room: RoomInstance,
  ): void {
    if (session.roomCode && session.roomCode !== room.code) {
      this.leaveRoom(session);
    }

    const previousClient = room.clients.get(profile.playerId);
    if (previousClient && previousClient !== session) {
      previousClient.roomCode = null;
    }

    const joined = room.world.addHumanPlayer({
      id: profile.playerId,
      name: profile.nickname,
      skinId: profile.equippedSkin,
    });

    if (!joined) {
      sendWsMessage(session.ws, {
        type: 'error',
        code: 'ROOM_FULL',
        message: 'Кімната вже заповнена (6/6 гравців).',
      });
      return;
    }

    session.playerId = profile.playerId;
    session.roomCode = room.code;
    room.clients.set(profile.playerId, session);

    this.broadcastRoomState(room);
    sendWsMessage(session.ws, {
      type: 'world_snapshot',
      snapshot: room.world.getSnapshot(),
    });
  }

  public joinQuick(session: ClientSession, profile: PlayerProfile, mapId: MapId): void {
    let targetRoom: RoomInstance | undefined;
    for (const room of this.rooms.values()) {
      if (
        !room.isPrivate &&
        room.mapId === mapId &&
        !room.world.matchEnded &&
        room.clients.size < MAX_KARTS_PER_ROOM
      ) {
        targetRoom = room;
        break;
      }
    }

    if (!targetRoom) {
      targetRoom = this.createRoom(false, mapId);
    }

    this.attachSessionToRoom(session, profile, targetRoom);
  }

  public createPrivateRoom(
    session: ClientSession,
    profile: PlayerProfile,
    mapId: MapId,
    withBots = true,
  ): void {
    const room = this.createRoom(true, mapId, withBots);
    this.attachSessionToRoom(session, profile, room);
  }

  public joinPrivateRoom(
    session: ClientSession,
    profile: PlayerProfile,
    rawCode: string,
  ): void {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      sendWsMessage(session.ws, {
        type: 'error',
        code: 'ROOM_NOT_FOUND',
        message: `Кімнату з кодом «${code || '?'}» не знайдено.`,
      });
      return;
    }

    const alreadyInRoom = room.clients.has(profile.playerId);
    if (!alreadyInRoom && room.clients.size >= MAX_KARTS_PER_ROOM) {
      sendWsMessage(session.ws, {
        type: 'error',
        code: 'ROOM_FULL',
        message: 'Приватна кімната заповнена (6/6 гравців).',
      });
      return;
    }

    if (room.world.matchEnded) {
      room.world.resetMatch(room.mapId);
      room.rewardsDistributed = false;
    }

    this.attachSessionToRoom(session, profile, room);
  }

  public handlePlayerInput(session: ClientSession, input: PlayerInput): void {
    if (!session.playerId || !session.roomCode) {
      return;
    }
    const room = this.rooms.get(session.roomCode);
    if (!room || !room.clients.has(session.playerId)) {
      return;
    }
    room.world.setPlayerInput(session.playerId, input);
  }

  /** Sync a newly purchased or equipped skin onto the player's live kart if in a match. */
  public updatePlayerSkin(playerId: string, skinId: string): void {
    for (const room of this.rooms.values()) {
      if (!room.clients.has(playerId)) continue;
      const kart = room.world.karts.find((k) => k.id === playerId);
      if (kart) {
        kart.skinId = skinId;
      }
    }
  }

  public leaveRoom(session: ClientSession): void {
    const code = session.roomCode;
    const playerId = session.playerId;
    session.roomCode = null;

    if (!code || !playerId) {
      return;
    }

    const room = this.rooms.get(code);
    if (!room) {
      return;
    }

    const activeSession = room.clients.get(playerId);
    if (activeSession !== session) {
      return;
    }

    room.clients.delete(playerId);
    room.world.removeHumanPlayer(playerId);

    if (room.clients.size === 0) {
      this.rooms.delete(code);
    } else {
      this.broadcastRoomState(room);
    }
  }

  private handleMatchEnded(room: RoomInstance, leaderboard: LeaderboardEntry[]): void {
    if (room.rewardsDistributed) {
      return;
    }
    room.rewardsDistributed = true;

    for (const [playerId, client] of room.clients.entries()) {
      const payout = this.profileStore.creditMatchReward(playerId, leaderboard);
      if (!payout) continue;

      sendWsMessage(client.ws, {
        type: 'match_end',
        leaderboard,
        rewardCoins: payout.rewardCoins,
        profile: payout.profile,
      });
      sendWsMessage(client.ws, {
        type: 'profile_sync',
        profile: payout.profile,
      });
    }
  }

  private broadcastEvents(room: RoomInstance, events: WorldEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'match_end') {
        this.handleMatchEnded(room, ev.leaderboard);
        continue;
      }
      const payload = JSON.stringify({ type: 'game_event', event: ev } satisfies ServerMessage);
      for (const client of room.clients.values()) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(payload);
        }
      }
    }
  }

  private broadcastSnapshot(room: RoomInstance): void {
    const payload = JSON.stringify({
      type: 'world_snapshot',
      snapshot: room.world.getSnapshot(),
    } satisfies ServerMessage);

    for (const client of room.clients.values()) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(payload);
      }
    }
  }

  public stepAllRooms(dt = TICK_DT): void {
    for (const room of this.rooms.values()) {
      if (room.world.matchEnded) {
        continue;
      }
      const events = room.world.step(dt);
      if (events.length > 0) {
        this.broadcastEvents(room, events);
      }
      if (room.world.matchEnded || room.world.tick % SNAPSHOT_INTERVAL_TICKS === 0) {
        this.broadcastSnapshot(room);
      }
    }
  }

  public startLoop(): void {
    if (this.loopTimer) {
      return;
    }
    this.lastTickMs = performance.now();
    this.accumulatorSec = 0;

    this.loopTimer = setInterval(() => {
      const now = performance.now();
      const elapsedSec = Math.min(0.25, (now - this.lastTickMs) / 1000);
      this.lastTickMs = now;
      this.accumulatorSec += elapsedSec;

      let steps = 0;
      while (this.accumulatorSec >= TICK_DT && steps < 5) {
        this.stepAllRooms(TICK_DT);
        this.accumulatorSec -= TICK_DT;
        steps += 1;
      }
    }, 1000 / TICK_RATE);
  }

  public stopLoop(): void {
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
  }

  public getStats(): { rooms: number; players: number } {
    let players = 0;
    for (const room of this.rooms.values()) {
      players += room.clients.size;
    }
    return { rooms: this.rooms.size, players };
  }

  public dispose(): void {
    this.stopLoop();
    this.rooms.clear();
  }
}
