import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { DEFAULT_MAP_ID } from '../shared/data/maps';
import type { ClientMessage, MapId, PlayerInput } from '../shared/types';
import { ProfileStore } from './ProfileStore';
import { type ClientSession, RoomManager, sendWsMessage } from './RoomManager';

export interface GameServerOptions {
  port?: number;
  profileFilePath?: string;
  staticDir?: string;
}

export interface GameServerHandle {
  port: number;
  profileStore: ProfileStore;
  roomManager: RoomManager;
  start: () => Promise<number>;
  stop: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sanitizeMapId(raw: unknown): MapId {
  return raw === 'ice_stadium' ? 'ice_stadium' : DEFAULT_MAP_ID;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

function parseClientMessage(rawText: string): ClientMessage | null {
  try {
    const data = JSON.parse(rawText) as Record<string, unknown>;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
      return null;
    }

    switch (data.type) {
      case 'identify':
        if (!isNonEmptyString(data.playerId)) return null;
        return {
          type: 'identify',
          playerId: data.playerId,
          nickname: typeof data.nickname === 'string' ? data.nickname : '',
          equippedSkin: typeof data.equippedSkin === 'string' ? data.equippedSkin : undefined,
        };
      case 'join_quick':
        if (!isNonEmptyString(data.playerId)) return null;
        return {
          type: 'join_quick',
          playerId: data.playerId,
          nickname: typeof data.nickname === 'string' ? data.nickname : '',
          equippedSkin: typeof data.equippedSkin === 'string' ? data.equippedSkin : '',
          mapId: sanitizeMapId(data.mapId),
        };
      case 'create_room':
        if (!isNonEmptyString(data.playerId)) return null;
        return {
          type: 'create_room',
          playerId: data.playerId,
          nickname: typeof data.nickname === 'string' ? data.nickname : '',
          equippedSkin: typeof data.equippedSkin === 'string' ? data.equippedSkin : '',
          mapId: sanitizeMapId(data.mapId),
          withBots: typeof data.withBots === 'boolean' ? data.withBots : true,
        };
      case 'join_room':
        if (!isNonEmptyString(data.playerId) || typeof data.roomCode !== 'string') return null;
        return {
          type: 'join_room',
          playerId: data.playerId,
          nickname: typeof data.nickname === 'string' ? data.nickname : '',
          equippedSkin: typeof data.equippedSkin === 'string' ? data.equippedSkin : '',
          roomCode: data.roomCode,
        };
      case 'player_input': {
        if (
          typeof data.aimX !== 'number' ||
          !Number.isFinite(data.aimX) ||
          typeof data.aimY !== 'number' ||
          !Number.isFinite(data.aimY) ||
          typeof data.gas !== 'boolean' ||
          typeof data.fireSeq !== 'number' ||
          !Number.isFinite(data.fireSeq)
        ) {
          return null;
        }
        return {
          type: 'player_input',
          aimX: data.aimX,
          aimY: data.aimY,
          gas: data.gas,
          fireSeq: Math.max(0, Math.floor(data.fireSeq)),
        };
      }
      case 'buy_skin':
        if (!isNonEmptyString(data.skinId)) return null;
        return { type: 'buy_skin', skinId: data.skinId };
      case 'equip_skin':
        if (!isNonEmptyString(data.skinId)) return null;
        return { type: 'equip_skin', skinId: data.skinId };
      case 'leave_room':
        return { type: 'leave_room' };
      default:
        return null;
    }
  } catch {
    return null;
  }
}

function serveStaticOrFallback(
  reqPath: string,
  staticDir: string,
  res: ServerResponse,
): boolean {
  const indexHtml = path.join(staticDir, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    return false;
  }

  const normalizedPath = reqPath === '/' ? '/index.html' : reqPath;
  const candidate = path.resolve(staticDir, `.${normalizedPath}`);
  const rootPrefix = path.resolve(staticDir) + path.sep;

  let filePath = indexHtml;
  if (candidate.startsWith(rootPrefix) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    filePath = candidate;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

/**
 * Create the Kart Clash HTTP + WebSocket server instance.
 */
export function createGameServer(options: GameServerOptions = {}): GameServerHandle {
  const requestedPort = options.port ?? (Number(process.env.PORT) || 3001);
  const staticDir = options.staticDir ?? path.resolve(process.cwd(), 'dist');
  const profileStore = new ProfileStore(options.profileFilePath);
  const roomManager = new RoomManager(profileStore);
  const startedAtMs = Date.now();
  let connSeq = 1;

  const httpServer = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const rawUrl = req.url ?? '/';
    const urlPath = rawUrl.split('?')[0];

    if (req.method === 'GET' && urlPath === '/health') {
      const stats = roomManager.getStats();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          status: 'ok',
          game: 'Kart Clash',
          rooms: stats.rooms,
          players: stats.players,
          uptimeSec: Math.floor((Date.now() - startedAtMs) / 1000),
        }),
      );
      return;
    }

    if (req.method === 'GET' && serveStaticOrFallback(urlPath, staticDir, res)) {
      return;
    }

    if (req.method === 'GET' && urlPath === '/') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'ok', service: 'kart-clash-server' }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not found' }));
  });

  const wss = new WebSocketServer({
    server: httpServer,
    maxPayload: 16 * 1024,
  });

  const sessions = new Set<ClientSession>();

  wss.on('connection', (ws: WebSocket) => {
    const session: ClientSession = {
      ws,
      connId: `conn_${connSeq++}`,
      playerId: null,
      roomCode: null,
      isAlive: true,
    };
    sessions.add(session);

    ws.on('pong', () => {
      session.isAlive = true;
    });

    ws.on('message', (raw) => {
      const msg = parseClientMessage(raw.toString());
      if (!msg) {
        sendWsMessage(ws, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Некоректний формат повідомлення.',
        });
        return;
      }

      switch (msg.type) {
        case 'identify': {
          const profile = profileStore.getOrCreate(
            msg.playerId,
            msg.nickname,
            msg.equippedSkin,
          );
          session.playerId = profile.playerId;
          sendWsMessage(ws, {
            type: 'welcome',
            profile,
            serverTime: Date.now(),
          });
          break;
        }
        case 'join_quick': {
          const profile = profileStore.getOrCreate(
            msg.playerId,
            msg.nickname,
            msg.equippedSkin,
          );
          if (session.roomCode) {
            roomManager.leaveRoom(session);
          }
          session.playerId = profile.playerId;
          sendWsMessage(ws, {
            type: 'welcome',
            profile,
            serverTime: Date.now(),
          });
          roomManager.joinQuick(session, profile, msg.mapId);
          break;
        }
        case 'create_room': {
          const profile = profileStore.getOrCreate(
            msg.playerId,
            msg.nickname,
            msg.equippedSkin,
          );
          if (session.roomCode) {
            roomManager.leaveRoom(session);
          }
          session.playerId = profile.playerId;
          sendWsMessage(ws, {
            type: 'welcome',
            profile,
            serverTime: Date.now(),
          });
          roomManager.createPrivateRoom(session, profile, msg.mapId, msg.withBots ?? true);
          break;
        }
        case 'join_room': {
          const profile = profileStore.getOrCreate(
            msg.playerId,
            msg.nickname,
            msg.equippedSkin,
          );
          if (session.roomCode && session.playerId !== profile.playerId) {
            roomManager.leaveRoom(session);
          }
          session.playerId = profile.playerId;
          sendWsMessage(ws, {
            type: 'welcome',
            profile,
            serverTime: Date.now(),
          });
          roomManager.joinPrivateRoom(session, profile, msg.roomCode);
          break;
        }
        case 'player_input': {
          const input: PlayerInput = {
            aimX: msg.aimX,
            aimY: msg.aimY,
            gas: msg.gas,
            fireSeq: msg.fireSeq,
          };
          roomManager.handlePlayerInput(session, input);
          break;
        }
        case 'buy_skin': {
          if (!session.playerId) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'NOT_IDENTIFIED',
              message: 'Спочатку ідентифікуйте гравця.',
            });
            return;
          }
          const res = profileStore.buySkin(session.playerId, msg.skinId);
          if (!res.ok) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'SKIN_BUY_FAILED',
              message: res.reason ?? 'Не вдалося придбати скін.',
            });
            return;
          }
          roomManager.updatePlayerSkin(session.playerId, res.profile.equippedSkin);
          sendWsMessage(ws, { type: 'profile_sync', profile: res.profile });
          break;
        }
        case 'equip_skin': {
          if (!session.playerId) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'NOT_IDENTIFIED',
              message: 'Спочатку ідентифікуйте гравця.',
            });
            return;
          }
          const res = profileStore.equipSkin(session.playerId, msg.skinId);
          if (!res.ok) {
            sendWsMessage(ws, {
              type: 'error',
              code: 'SKIN_EQUIP_FAILED',
              message: res.reason ?? 'Не вдалося обрати скін.',
            });
            return;
          }
          roomManager.updatePlayerSkin(session.playerId, res.profile.equippedSkin);
          sendWsMessage(ws, { type: 'profile_sync', profile: res.profile });
          break;
        }
        case 'leave_room': {
          roomManager.leaveRoom(session);
          break;
        }
      }
    });

    ws.on('close', () => {
      sessions.delete(session);
      roomManager.leaveRoom(session);
    });

    ws.on('error', () => {
      sessions.delete(session);
      roomManager.leaveRoom(session);
    });
  });

  const heartbeat = setInterval(() => {
    for (const s of sessions) {
      if (!s.isAlive) {
        s.ws.terminate();
        continue;
      }
      s.isAlive = false;
      if (s.ws.readyState === WebSocket.OPEN) {
        s.ws.ping();
      }
    }
  }, 25_000);
  heartbeat.unref();

  const handle: GameServerHandle = {
    port: requestedPort,
    profileStore,
    roomManager,
    start: () =>
      new Promise<number>((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(requestedPort, () => {
          httpServer.off('error', reject);
          roomManager.startLoop();
          const addr = httpServer.address();
          if (addr && typeof addr === 'object') {
            handle.port = addr.port;
          }
          resolve(handle.port);
        });
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        clearInterval(heartbeat);
        roomManager.dispose();
        for (const s of sessions) {
          s.ws.terminate();
        }
        sessions.clear();
        wss.close(() => {
          httpServer.close(() => resolve());
        });
      }),
  };

  return handle;
}

const currentFile = fileURLToPath(import.meta.url);
const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entryFile === currentFile) {
  const server = createGameServer();
  server
    .start()
    .then((boundPort) => {
      console.log(`[Kart Clash] Server listening on http://localhost:${boundPort} (WS + /health)`);
    })
    .catch((err) => {
      console.error('[Kart Clash] Failed to start server:', err);
      process.exit(1);
    });

  const shutdown = () => {
    server.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
