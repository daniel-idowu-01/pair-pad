/**
 * Standalone WebSocket server that relays Yjs document updates between clients.
 *
 * Next.js API routes can't hold a persistent WebSocket connection, so this runs
 * as its own process (see README). It speaks the wire protocol y-websocket's
 * client-side `WebsocketProvider` expects: two binary message types, sync
 * (doc updates) and awareness (presence — wired up here since the client always
 * sends it, even though nothing renders it until Milestone 3).
 *
 * The room name is taken from the connection's URL path. There's no room
 * management (creation, persistence, access control) yet — that's Milestone 4;
 * for now every client that connects to the same path shares the same in-memory
 * Y.Doc, and documents disappear once every client in that room disconnects.
 */

import http from "node:http";
import { WebSocketServer } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";

const PORT = process.env.PORT ?? 1234;
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const PING_INTERVAL_MS = 30_000;

class Room {
  constructor(name) {
    this.name = name;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    /** @type {Map<import("ws").WebSocket, Set<number>>} conn -> awareness client IDs it owns */
    this.conns = new Map();

    this.doc.on("update", (update, origin) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder), origin);
    });

    this.awareness.on("update", ({ added, updated, removed }, origin) => {
      const changedClients = added.concat(updated, removed);
      if (origin && this.conns.has(origin)) {
        const owned = this.conns.get(origin);
        added.forEach((id) => owned.add(id));
        removed.forEach((id) => owned.delete(id));
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients)
      );
      this.broadcast(encoding.toUint8Array(encoder), origin);
    });
  }

  broadcast(message, exclude) {
    for (const conn of this.conns.keys()) {
      if (conn !== exclude) send(conn, message);
    }
  }
}

/** @type {Map<string, Room>} */
const rooms = new Map();

function getRoom(name) {
  let room = rooms.get(name);
  if (!room) {
    room = new Room(name);
    rooms.set(name, room);
  }
  return room;
}

function send(conn, message) {
  if (conn.readyState !== conn.OPEN) return;
  try {
    conn.send(message);
  } catch {
    conn.close();
  }
}

function roomNameFromUrl(url) {
  const pathname = (url ?? "/").split("?")[0];
  const name = pathname.replace(/^\//, "");
  return decodeURIComponent(name) || "default";
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("mini-google-docs collab server\n");
});

const wss = new WebSocketServer({ server });

wss.on("connection", (conn, req) => {
  conn.binaryType = "arraybuffer";
  const room = getRoom(roomNameFromUrl(req.url));
  room.conns.set(conn, new Set());

  {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_SYNC);
    syncProtocol.writeSyncStep1(encoder, room.doc);
    send(conn, encoding.toUint8Array(encoder));
  }

  const awarenessStates = room.awareness.getStates();
  if (awarenessStates.size > 0) {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
    encoding.writeVarUint8Array(
      encoder,
      awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys()))
    );
    send(conn, encoding.toUint8Array(encoder));
  }

  conn.on("message", (data) => {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const messageType = decoding.readVarUint(decoder);

    switch (messageType) {
      case MESSAGE_SYNC: {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn);
        if (encoding.length(encoder) > 1) send(conn, encoding.toUint8Array(encoder));
        break;
      }
      case MESSAGE_AWARENESS: {
        awarenessProtocol.applyAwarenessUpdate(
          room.awareness,
          decoding.readVarUint8Array(decoder),
          conn
        );
        break;
      }
    }
  });

  let isAlive = true;
  conn.on("pong", () => {
    isAlive = true;
  });
  const pingInterval = setInterval(() => {
    if (!isAlive) {
      conn.terminate();
      return;
    }
    isAlive = false;
    try {
      conn.ping();
    } catch {
      /* connection already closing */
    }
  }, PING_INTERVAL_MS);

  conn.on("close", () => {
    clearInterval(pingInterval);
    const ownedClientIds = room.conns.get(conn);
    room.conns.delete(conn);
    if (ownedClientIds && ownedClientIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(ownedClientIds), null);
    }
    if (room.conns.size === 0) {
      rooms.delete(room.name);
    }
  });
});

server.listen(PORT, () => {
  console.log(`Collab WebSocket server listening on ws://localhost:${PORT}`);
});
