import type {
  ClientMessage,
  LeaderboardEntry,
  MapId,
  PlayerInput,
  PlayerProfile,
  RoomInfo,
  ServerMessage,
  WorldEvent,
  WorldSnapshot,
} from '../../shared/types';

export interface NetworkHandlers {
  onWelcome?: (profile: PlayerProfile) => void;
  onRoomState?: (room: RoomInfo) => void;
  onSnapshot?: (snapshot: WorldSnapshot) => void;
  onGameEvent?: (event: WorldEvent) => void;
  onMatchEnd?: (data: {
    leaderboard: LeaderboardEntry[];
    rewardCoins: number;
    profile: PlayerProfile;
  }) => void;
  onProfileSync?: (profile: PlayerProfile) => void;
  onError?: (code: string, message: string) => void;
  onDisconnect?: () => void;
}

const CONNECT_TIMEOUT_MS = 2200;

export function resolveWebSocketUrl(): string {
  const configured = import.meta.env?.VITE_WS_URL as string | undefined;
  if (configured && configured.trim().length > 0) {
    return configured.trim();
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

/**
 * WebSocket client with fast connection timeout for seamless offline bot fallback.
 */
export class NetworkClient {
  private ws: WebSocket | null = null;
  private handlers: NetworkHandlers = {};
  private connectPromise: Promise<boolean> | null = null;

  public setHandlers(handlers: NetworkHandlers): void {
    this.handlers = handlers;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public connect(): Promise<boolean> {
    if (this.isConnected()) {
      return Promise.resolve(true);
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    this.connectPromise = new Promise<boolean>((resolve) => {
      let settled = false;
      const url = resolveWebSocketUrl();

      let socket: WebSocket;
      try {
        socket = new WebSocket(url);
      } catch {
        this.connectPromise = null;
        resolve(false);
        return;
      }

      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          try {
            socket.close();
          } catch {
            // ignore
          }
          resolve(false);
        }
      }, CONNECT_TIMEOUT_MS);

      socket.addEventListener('open', () => {
        window.clearTimeout(timer);
        if (settled) return;
        settled = true;
        this.ws = socket;
        this.connectPromise = null;
        resolve(true);
      });

      socket.addEventListener('message', (ev) => {
        this.handleRawMessage(String(ev.data));
      });

      socket.addEventListener('error', () => {
        window.clearTimeout(timer);
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          resolve(false);
        }
      });

      socket.addEventListener('close', () => {
        window.clearTimeout(timer);
        const wasActive = this.ws === socket;
        if (wasActive) {
          this.ws = null;
          this.handlers.onDisconnect?.();
        }
        if (!settled) {
          settled = true;
          this.connectPromise = null;
          resolve(false);
        }
      });
    });

    return this.connectPromise;
  }

  private handleRawMessage(raw: string): void {
    try {
      const msg = JSON.parse(raw) as ServerMessage;
      switch (msg.type) {
        case 'welcome':
          this.handlers.onWelcome?.(msg.profile);
          break;
        case 'room_state':
          this.handlers.onRoomState?.(msg.room);
          break;
        case 'world_snapshot':
          this.handlers.onSnapshot?.(msg.snapshot);
          break;
        case 'game_event':
          this.handlers.onGameEvent?.(msg.event);
          break;
        case 'match_end':
          this.handlers.onMatchEnd?.({
            leaderboard: msg.leaderboard,
            rewardCoins: msg.rewardCoins,
            profile: msg.profile,
          });
          break;
        case 'profile_sync':
          this.handlers.onProfileSync?.(msg.profile);
          break;
        case 'error':
          this.handlers.onError?.(msg.code, msg.message);
          break;
      }
    } catch {
      // Ignore malformed server payload
    }
  }

  private send(msg: ClientMessage): boolean {
    if (!this.isConnected() || !this.ws) {
      return false;
    }
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  public identify(profile: PlayerProfile): boolean {
    return this.send({
      type: 'identify',
      playerId: profile.playerId,
      nickname: profile.nickname,
      equippedSkin: profile.equippedSkin,
    });
  }

  public joinQuick(profile: PlayerProfile, mapId: MapId): boolean {
    return this.send({
      type: 'join_quick',
      playerId: profile.playerId,
      nickname: profile.nickname,
      equippedSkin: profile.equippedSkin,
      mapId,
    });
  }

  public createRoom(profile: PlayerProfile, mapId: MapId, withBots = true): boolean {
    return this.send({
      type: 'create_room',
      playerId: profile.playerId,
      nickname: profile.nickname,
      equippedSkin: profile.equippedSkin,
      mapId,
      withBots,
    });
  }

  public joinRoom(profile: PlayerProfile, roomCode: string): boolean {
    return this.send({
      type: 'join_room',
      playerId: profile.playerId,
      nickname: profile.nickname,
      equippedSkin: profile.equippedSkin,
      roomCode,
    });
  }

  public sendInput(input: PlayerInput): boolean {
    return this.send({
      type: 'player_input',
      aimX: input.aimX,
      aimY: input.aimY,
      gas: input.gas,
      fireSeq: input.fireSeq,
    });
  }

  public buySkin(skinId: string): boolean {
    return this.send({ type: 'buy_skin', skinId });
  }

  public equipSkin(skinId: string): boolean {
    return this.send({ type: 'equip_skin', skinId });
  }

  public leaveRoom(): boolean {
    return this.send({ type: 'leave_room' });
  }

  public disconnect(): void {
    if (this.ws) {
      const sock = this.ws;
      this.ws = null;
      sock.close();
    }
  }
}
