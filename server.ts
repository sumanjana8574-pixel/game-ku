import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import type { GameLevel, RemotePlayerState, ChatMessage } from './src/types/game.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface RoomData {
  roomCode: string;
  hostId: string;
  hostName: string;
  level: GameLevel | null;
  players: Map<string, RemotePlayerState>;
  sockets: Map<string, WebSocket>;
  switches: Record<string, boolean>;
  duckPositions: Record<string, { x: number; y: number; holderId?: string }>;
  chatHistory: ChatMessage[];
  createdAt: number;
}

const rooms = new Map<string, RoomData>();

function getWeekId(): string {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const diffDays = Math.floor((now.getTime() - start.getTime()) / 86400000);
  const week = Math.ceil((diffDays + start.getUTCDay() + 1) / 7);
  return `${now.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    let totalPlayers = 0;
    for (const room of rooms.values()) {
      totalPlayers += room.players.size;
    }
    res.json({ ok: true, rooms: rooms.size, playersOnline: totalPlayers });
  });

  app.get('/api/rooms', (_req, res) => {
    const list = [];
    for (const room of rooms.values()) {
      list.push({
        roomCode: room.roomCode,
        hostName: room.hostName,
        levelTitle: room.level?.title || '01. Plunger & Whoopee Academy',
        playerCount: room.players.size,
        maxPlayers: 6,
      });
    }
    res.json({ rooms: list });
  });

  app.get('/api/events', (_req, res) => {
    const today = new Date().toISOString().slice(0, 10);
    res.json({
      season: {
        id: 'season_4',
        title: 'Season 4: Return of the Rubber Chicken',
        subtitle: 'Limited-time disco gravity bursts, golden plunger drops, and weekly co-op gauntlets.',
        endsAt: '2026-12-31',
      },
      dailyDate: today,
      weekId: getWeekId(),
      activeEvents: [
        {
          id: 'ev_chicken_blitz',
          title: 'Rubber Chicken Blitz',
          reward: '+50% Coins in Co-op Rooms',
          status: 'Live Now',
        },
        {
          id: 'ev_creator_jam',
          title: 'Community Contraption Jam',
          reward: 'Publish a level to unlock Mad Contraptionist',
          status: 'Live Now',
        },
      ],
    });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  const broadcastToRoom = (room: RoomData, payload: Record<string, unknown>, excludePlayerId?: string) => {
    const raw = JSON.stringify(payload);
    for (const [pid, sock] of room.sockets.entries()) {
      if (excludePlayerId && pid === excludePlayerId) continue;
      if (sock.readyState === WebSocket.OPEN) {
        sock.send(raw);
      }
    }
  };

  wss.on('connection', (ws) => {
    let currentRoomCode = '';
    let currentPlayerId = '';

    const leaveCurrentRoom = () => {
      if (!currentRoomCode || !currentPlayerId) return;
      const room = rooms.get(currentRoomCode);
      if (!room) return;
      const leavingPlayer = room.players.get(currentPlayerId);
      room.players.delete(currentPlayerId);
      room.sockets.delete(currentPlayerId);

      // Release any held duck
      for (const duckId of Object.keys(room.duckPositions)) {
        if (room.duckPositions[duckId].holderId === currentPlayerId) {
          room.duckPositions[duckId].holderId = undefined;
        }
      }

      if (room.players.size === 0) {
        rooms.delete(currentRoomCode);
      } else {
        if (room.hostId === currentPlayerId) {
          const nextHost = room.players.values().next().value;
          if (nextHost) {
            room.hostId = nextHost.playerId;
            room.hostName = nextHost.displayName;
          }
        }
        broadcastToRoom(room, {
          type: 'room:playerLeft',
          playerId: currentPlayerId,
          displayName: leavingPlayer?.displayName || 'Player',
          hostId: room.hostId,
        });
      }
      currentRoomCode = '';
      currentPlayerId = '';
    };

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(rawBuf.toString());
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';

      if (type === 'room:join') {
        leaveCurrentRoom();
        const code = String(msg.roomCode || 'SQUAD1')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 8) || 'SQUAD1';
        const playerId = String(msg.playerId || '').slice(0, 64);
        if (!playerId) return;

        const playerState: RemotePlayerState = {
          playerId,
          displayName: String(msg.displayName || 'Wobbler').slice(0, 28),
          character: (msg.character as RemotePlayerState['character']) || 'frog_knight',
          equippedAccessory: String(msg.equippedAccessory || 'none').slice(0, 64),
          x: 80,
          y: 420,
          vx: 0,
          vy: 0,
          facing: 1,
          squashX: 1,
          squashY: 1,
          isMuted: true,
          isSpeaking: false,
        };

        let room = rooms.get(code);
        if (!room) {
          room = {
            roomCode: code,
            hostId: playerId,
            hostName: playerState.displayName,
            level: (msg.level as GameLevel) || null,
            players: new Map(),
            sockets: new Map(),
            switches: {},
            duckPositions: {},
            chatHistory: [],
            createdAt: Date.now(),
          };
          rooms.set(code, room);
        }

        if (room.players.size >= 6 && !room.players.has(playerId)) {
          ws.send(JSON.stringify({ type: 'room:error', message: 'Room is full (max 6 wobblers).' }));
          return;
        }

        currentRoomCode = code;
        currentPlayerId = playerId;
        room.players.set(playerId, playerState);
        room.sockets.set(playerId, ws);

        const sysMsg: ChatMessage = {
          id: `sys_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          senderId: 'system',
          senderName: 'Squad HQ',
          character: playerState.character,
          text: `${playerState.displayName} bounced into the room!`,
          timestamp: Date.now(),
          isSystem: true,
        };
        room.chatHistory.push(sysMsg);
        if (room.chatHistory.length > 40) room.chatHistory.shift();

        ws.send(
          JSON.stringify({
            type: 'room:init',
            roomCode: code,
            hostId: room.hostId,
            level: room.level,
            players: Array.from(room.players.values()),
            switches: room.switches,
            duckPositions: room.duckPositions,
            chatHistory: room.chatHistory,
          })
        );

        broadcastToRoom(
          room,
          {
            type: 'room:playerJoined',
            player: playerState,
            chatMessage: sysMsg,
          },
          playerId
        );
        return;
      }

      if (!currentRoomCode || !currentPlayerId) return;
      const room = rooms.get(currentRoomCode);
      if (!room) return;

      if (type === 'room:leave') {
        leaveCurrentRoom();
        return;
      }

      if (type === 'player:state') {
        const existing = room.players.get(currentPlayerId);
        if (!existing) return;
        const payload = msg.state as Partial<RemotePlayerState> | undefined;
        if (!payload) return;
        existing.x = Number(payload.x ?? existing.x);
        existing.y = Number(payload.y ?? existing.y);
        existing.vx = Number(payload.vx ?? 0);
        existing.vy = Number(payload.vy ?? 0);
        existing.facing = payload.facing === -1 ? -1 : 1;
        existing.squashX = Number(payload.squashX ?? 1);
        existing.squashY = Number(payload.squashY ?? 1);
        if (payload.emote) {
          existing.emote = String(payload.emote).slice(0, 24);
          existing.emoteUntil = Date.now() + 1800;
        }
        if (typeof payload.finished === 'boolean') {
          existing.finished = payload.finished;
        }
        broadcastToRoom(room, { type: 'player:state', player: existing }, currentPlayerId);
        return;
      }

      if (type === 'world:event') {
        const eventName = String(msg.eventName || '');
        if (eventName === 'switch:set') {
          const linkId = String(msg.linkId || '');
          const active = Boolean(msg.active);
          if (linkId) {
            room.switches[linkId] = active;
            broadcastToRoom(room, { type: 'world:event', eventName, linkId, active }, currentPlayerId);
          }
        } else if (eventName === 'duck:update') {
          const duckId = String(msg.duckId || '');
          if (duckId) {
            room.duckPositions[duckId] = {
              x: Number(msg.x ?? 0),
              y: Number(msg.y ?? 0),
              holderId: msg.holderId ? String(msg.holderId) : undefined,
            };
            broadcastToRoom(
              room,
              { type: 'world:event', eventName, duckId, ...room.duckPositions[duckId] },
              currentPlayerId
            );
          }
        } else if (eventName === 'honk:wave') {
          broadcastToRoom(
            room,
            {
              type: 'world:event',
              eventName,
              playerId: currentPlayerId,
              x: Number(msg.x ?? 0),
              y: Number(msg.y ?? 0),
            },
            currentPlayerId
          );
        }
        return;
      }

      if (type === 'room:levelChange') {
        const level = msg.level as GameLevel | undefined;
        if (!level || !level.id) return;
        room.level = level;
        room.switches = {};
        room.duckPositions = {};
        for (const p of room.players.values()) {
          p.finished = false;
        }
        broadcastToRoom(room, { type: 'room:levelSync', level });
        return;
      }

      if (type === 'chat:send') {
        const text = String(msg.text || '').trim().slice(0, 240);
        if (!text) return;
        const sender = room.players.get(currentPlayerId);
        if (!sender) return;
        const chatMsg: ChatMessage = {
          id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          senderId: currentPlayerId,
          senderName: sender.displayName,
          character: sender.character,
          text,
          timestamp: Date.now(),
        };
        room.chatHistory.push(chatMsg);
        if (room.chatHistory.length > 40) room.chatHistory.shift();
        broadcastToRoom(room, { type: 'chat:message', message: chatMsg });
        return;
      }

      if (type === 'voice:state') {
        const p = room.players.get(currentPlayerId);
        if (!p) return;
        p.isMuted = Boolean(msg.isMuted);
        p.isSpeaking = Boolean(msg.isSpeaking);
        broadcastToRoom(
          room,
          { type: 'voice:state', playerId: currentPlayerId, isMuted: p.isMuted, isSpeaking: p.isSpeaking },
          currentPlayerId
        );
        return;
      }

      if (type === 'rtc:signal') {
        const targetId = String(msg.targetId || '');
        const targetSocket = room.sockets.get(targetId);
        if (targetSocket && targetSocket.readyState === WebSocket.OPEN) {
          targetSocket.send(
            JSON.stringify({
              type: 'rtc:signal',
              fromId: currentPlayerId,
              signalType: msg.signalType,
              payload: msg.payload,
            })
          );
        }
      }
    });

    ws.on('close', leaveCurrentRoom);
    ws.on('error', leaveCurrentRoom);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  const PORT = 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`WobbleSquad server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
