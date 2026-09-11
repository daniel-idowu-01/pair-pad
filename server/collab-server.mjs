/**
 * Standalone WebSocket server that relays Yjs document updates between clients
 * and persists each room's document to MongoDB.
 *
 * Next.js API routes can't hold a persistent WebSocket connection, so this runs
 * as its own process (see README). It speaks the wire protocol y-websocket's
 * client-side `WebsocketProvider` expects: two binary message types, sync
 * (doc updates) and awareness (presence).
 *
 * The room name is taken from the connection's URL path - `/room/<id>` on the
 * Next.js side connects here as `ws://.../<id>`, so each shareable room link
 * maps to its own Y.Doc and its own row in MongoDB. A room's Y.Doc lives in
 * memory only while at least one client is connected; state is flushed to
 * Mongo (debounced while active, and unconditionally on the last disconnect)
 * and reloaded from Mongo the next time anyone joins that room.
 */

import http from "node:http";
import { WebSocketServer } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { MongoClient, Binary } from "mongodb";

const PORT = process.env.PORT ?? 1234;
const MONGODB_URI = process.env.MONGODB_URI ?? "mongodb://localhost:27018/pair-pad";
const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const PING_INTERVAL_MS = 30_000;
const SAVE_DEBOUNCE_MS = 3_000;

// Free-tier cap on simultaneous collaborators per room. Close codes
// 4400-4499 are y-websocket's own convention (see WebsocketProvider's
// defaultShouldReconnect) for "the server made a deliberate decision that
// reconnecting can't fix" - using one here means the client's provider
// automatically stops retrying and emits a 'closed' event with this reason,
// instead of endlessly reconnecting into the same rejection.
const FREE_ROOM_CAP = 5;
const ROOM_FULL_CLOSE_CODE = 4403;

let documents = null; // Mongo collection, or null if persistence is unavailable
// "rooms" is the Next.js app's own collection (src/lib/mongo.ts) - a row
// here means at least one signed-in user has visited this room (see
// src/app/rooms/actions.ts's recordRoomVisit). Its mere existence for a
// given roomId is what lifts the free-tier cap below; nothing here writes
// to it, only reads.
let roomsCollection = null;

// Retried, not a single attempt: on a server reboot, Docker's own restart
// policy brings the Mongo container back up independently of (and not
// necessarily before) this process starting, so the first connection
// attempt can legitimately lose that race. ~60s of retrying covers a normal
// boot; after that, fall back to no-persistence rather than block forever.
async function connectToMongo() {
  const RETRY_DELAY_MS = 5_000;
  const MAX_ATTEMPTS = 12;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
      await client.connect();
      documents = client.db().collection("documents");
      roomsCollection = client.db().collection("rooms");
      console.log(`Connected to MongoDB (${MONGODB_URI})`);
      return;
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) {
        console.warn(
          `Could not connect to MongoDB (${MONGODB_URI}) after ${MAX_ATTEMPTS} attempts - running without persistence. Rooms will reset when their last client disconnects. Error: ${err.message}`
        );
        return;
      }
      console.warn(
        `MongoDB connection attempt ${attempt}/${MAX_ATTEMPTS} failed, retrying in ${RETRY_DELAY_MS}ms: ${err.message}`
      );
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

await connectToMongo();

async function loadDocState(name) {
  if (!documents) return null;
  try {
    const row = await documents.findOne({ _id: name });
    return row?.state ? new Uint8Array(row.state.buffer) : null;
  } catch (err) {
    console.error(`Failed to load persisted state for room "${name}":`, err.message);
    return null;
  }
}

// Only called once a room is already at FREE_ROOM_CAP (see the connection
// handler below) - normal-sized rooms never pay for this Mongo round trip.
// Fails open (unlocked) on any error, same stance as the rest of this file
// takes on Mongo being unavailable: a persistence hiccup shouldn't be the
// reason someone can't join a room.
async function isRoomUnlocked(name) {
  if (!roomsCollection) return true;
  try {
    const owner = await roomsCollection.findOne({ roomId: name });
    return owner != null;
  } catch (err) {
    console.error(`Failed to check unlock status for room "${name}":`, err.message);
    return true;
  }
}

async function saveDocState(name, update) {
  if (!documents) return;
  try {
    await documents.updateOne(
      { _id: name },
      { $set: { state: new Binary(Buffer.from(update)), updatedAt: new Date() } },
      { upsert: true }
    );
  } catch (err) {
    console.error(`Failed to persist state for room "${name}":`, err.message);
  }
}

class Room {
  constructor(name) {
    this.name = name;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    /** @type {Map<import("ws").WebSocket, Set<number>>} conn -> awareness client IDs it owns */
    this.conns = new Map();
    this.saveTimer = null;
    this.dirty = false;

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

  // Wired up separately from the constructor so an initial persisted-state
  // load (applied by the caller right after construction) doesn't itself
  // schedule a pointless save.
  listenForUpdates() {
    this.doc.on("update", (update, origin) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder), origin);

      this.dirty = true;
      if (!this.saveTimer) {
        this.saveTimer = setTimeout(() => this.flush(), SAVE_DEBOUNCE_MS);
      }
    });
  }

  async flush() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    await saveDocState(this.name, Y.encodeStateAsUpdate(this.doc));
  }

  broadcast(message, exclude) {
    for (const conn of this.conns.keys()) {
      if (conn !== exclude) send(conn, message);
    }
  }
}

/** @type {Map<string, Promise<Room>>} */
const rooms = new Map();

async function createRoom(name) {
  const room = new Room(name);
  const persisted = await loadDocState(name);
  if (persisted) {
    Y.applyUpdate(room.doc, persisted, "persistence-load");
  }
  room.listenForUpdates();
  return room;
}

function getOrCreateRoom(name) {
  let roomPromise = rooms.get(name);
  if (!roomPromise) {
    roomPromise = createRoom(name);
    rooms.set(name, roomPromise);
  }
  return roomPromise;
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
  res.end("pair-pad collab server\n");
});

const wss = new WebSocketServer({ server });

wss.on("connection", async (conn, req) => {
  conn.binaryType = "arraybuffer";
  const roomName = roomNameFromUrl(req.url);
  const room = await getOrCreateRoom(roomName);

  if (room.conns.size >= FREE_ROOM_CAP && !(await isRoomUnlocked(roomName))) {
    conn.close(
      ROOM_FULL_CLOSE_CODE,
      `This room is at the free-tier limit of ${FREE_ROOM_CAP} people. Sign in to remove the cap.`
    );
    return;
  }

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

  conn.on("close", async () => {
    clearInterval(pingInterval);
    const ownedClientIds = room.conns.get(conn);
    room.conns.delete(conn);
    if (ownedClientIds && ownedClientIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(ownedClientIds), null);
    }
    if (room.conns.size === 0) {
      await room.flush();
      // A new client may have joined this room while the flush above was
      // in flight - only evict if it's still actually empty.
      if (room.conns.size === 0) {
        rooms.delete(roomName);
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Collab WebSocket server listening on ws://localhost:${PORT}`);
});
