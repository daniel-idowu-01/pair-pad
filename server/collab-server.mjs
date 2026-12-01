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
 *
 * This process also relays WebRTC signaling for video calls, on a separate
 * connection type distinguished by URL prefix (`/webrtc/<id>`) - see
 * handleSignalingConnection.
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

// Free-tier cap on simultaneous collaborators per room. 4400-4499 is
// y-websocket's convention for "don't bother reconnecting" (see
// WebsocketProvider's defaultShouldReconnect), so the client stops retrying
// instead of hammering the same rejection.
const FREE_ROOM_CAP = 5;
const ROOM_FULL_CLOSE_CODE = 4403;

// WebRTC signaling relay, kept separate from the Yjs connection below since
// WebsocketProvider owns that socket's onmessage. Plain JSON, no Yjs/Mongo,
// no cap check (a client only opens this after already being accepted into
// the Yjs room, so FREE_ROOM_CAP there is the real enforcement point).
const WEBRTC_PATH_PREFIX = "/webrtc/";
/** @type {Map<string, Map<string, { conn: import("ws").WebSocket, identity: unknown }>>} roomId -> peerId -> peer */
const signalingRooms = new Map();

let documents = null; // Mongo collection, or null if persistence is unavailable
// "rooms" (visit history) and "users" (billing) are the Next.js app's
// collections (src/lib/mongo.ts). A room whose visitors include a currently
// active Pro user has the free-tier cap above lifted. Read-only from here.
let roomsCollection = null;
let usersCollection = null;

// Mirrors activeProFilter() in src/lib/billing.ts (this file can't import
// TypeScript) - change both together.
const PRO_GRACE_PERIOD_MS = 3 * 24 * 60 * 60 * 1000;
function activeProFilter(now = new Date()) {
  return {
    plan: "pro",
    status: "active",
    $or: [
      { currentPeriodEnd: null },
      { currentPeriodEnd: { $gt: new Date(now.getTime() - PRO_GRACE_PERIOD_MS) } },
    ],
  };
}

// Retried: Docker's restart policy can bring Mongo back up after this
// process starts, so the first attempt can legitimately lose that race.
async function connectToMongo() {
  const RETRY_DELAY_MS = 5_000;
  const MAX_ATTEMPTS = 12;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const client = new MongoClient(MONGODB_URI, { serverSelectionTimeoutMS: 5_000 });
      await client.connect();
      documents = client.db().collection("documents");
      roomsCollection = client.db().collection("rooms");
      usersCollection = client.db().collection("users");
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

// Only called once a room is already at FREE_ROOM_CAP, so normal-sized
// rooms never pay for these queries. Fails open on error - a Mongo hiccup
// shouldn't block someone from joining.
//
// Checks each signed-in visitor's plan as it is now, not as it was when
// they last visited - so a visitor who has since downgraded no longer keeps
// the room unlocked.
async function isRoomUnlocked(name) {
  if (!roomsCollection || !usersCollection) return true;
  try {
    const visitorIds = await roomsCollection.distinct("ownerId", { roomId: name });
    if (visitorIds.length === 0) return false;
    const proVisitor = await usersCollection.findOne(
      { _id: { $in: visitorIds }, ...activeProFilter() },
      { projection: { _id: 1 } }
    );
    return proVisitor != null;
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

function isWebrtcPath(url) {
  const pathname = (url ?? "/").split("?")[0];
  return pathname.startsWith(WEBRTC_PATH_PREFIX);
}

function webrtcRoomIdFromUrl(url) {
  const pathname = (url ?? "/").split("?")[0];
  const name = pathname.slice(WEBRTC_PATH_PREFIX.length);
  return decodeURIComponent(name) || "default";
}

function sendJSON(conn, msg) {
  if (conn.readyState !== conn.OPEN) return;
  try {
    conn.send(JSON.stringify(msg));
  } catch {
    conn.close();
  }
}

// "join" registers the peer and replies with the current roster; "signal"
// (SDP/ICE) is forwarded only to its named target, never broadcast.
function handleSignalingConnection(conn, roomId) {
  let peerId = null;

  conn.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    if (msg.type === "join" && typeof msg.peerId === "string" && msg.peerId) {
      peerId = msg.peerId;
      let peers = signalingRooms.get(roomId);
      if (!peers) {
        peers = new Map();
        signalingRooms.set(roomId, peers);
      }
      const roster = Array.from(peers.entries()).map(([id, p]) => ({ peerId: id, identity: p.identity }));
      peers.set(peerId, { conn, identity: msg.identity });
      sendJSON(conn, { type: "peers", peers: roster });
      for (const [id, p] of peers) {
        if (id !== peerId) sendJSON(p.conn, { type: "peer-joined", peerId, identity: msg.identity });
      }
      return;
    }

    if (msg.type === "signal" && peerId && typeof msg.to === "string") {
      const peers = signalingRooms.get(roomId);
      const target = peers?.get(msg.to);
      if (target) sendJSON(target.conn, { type: "signal", from: peerId, data: msg.data });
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
    if (!peerId) return;
    const peers = signalingRooms.get(roomId);
    if (!peers) return;
    peers.delete(peerId);
    for (const [, p] of peers) sendJSON(p.conn, { type: "peer-left", peerId });
    if (peers.size === 0) signalingRooms.delete(roomId);
  });
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("pair-pad collab server\n");
});

const wss = new WebSocketServer({ server });

wss.on("connection", async (conn, req) => {
  if (isWebrtcPath(req.url)) {
    handleSignalingConnection(conn, webrtcRoomIdFromUrl(req.url));
    return;
  }

  conn.binaryType = "arraybuffer";
  const roomName = roomNameFromUrl(req.url);
  const room = await getOrCreateRoom(roomName);

  if (room.conns.size >= FREE_ROOM_CAP && !(await isRoomUnlocked(roomName))) {
    conn.close(
      ROOM_FULL_CLOSE_CODE,
      `This room is at the free-tier limit of ${FREE_ROOM_CAP} people. Upgrade to Pro to remove the cap.`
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
