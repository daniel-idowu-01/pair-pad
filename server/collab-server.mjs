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
 * memory only while at least one client is connected (or joining); state is
 * flushed to Mongo (debounced while active, and before eviction on the last
 * disconnect) and reloaded from Mongo the next time anyone joins that room.
 * See the Room class for the full lifecycle.
 *
 * This process also relays WebRTC signaling for video calls, on a separate
 * connection type distinguished by URL prefix (`/webrtc/<id>`) - see
 * handleSignalingConnection.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { parseEnv } from "node:util";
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

// View-only (spectator) connections arrive on `/view/<token>` instead of
// `/<roomId>` - see src/lib/viewLink.ts for the token format. Close code
// is in the 4400-4499 "don't reconnect" range, like ROOM_FULL_CLOSE_CODE.
const VIEW_PATH_PREFIX = "/view/";
const INVALID_VIEW_LINK_CLOSE_CODE = 4401;

// AUTH_SECRET, shared with the Next.js app (deploy/setup-server.sh puts it
// in the one env file both processes load). `npm run dev:ws` loads no env
// file, and loading all of .env would also pick up the Next.js PORT - so
// outside production, read just this one key from the app's env files.
function loadAuthSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === "production") return null;
  for (const file of [".env.local", ".env"]) {
    try {
      const value = parseEnv(fs.readFileSync(file, "utf8")).AUTH_SECRET;
      if (value) return value;
    } catch {
      /* file missing or unreadable - try the next */
    }
  }
  return null;
}
const AUTH_SECRET = loadAuthSecret();

// Mirrors decryptViewToken() in src/lib/viewLink.ts (this file can't import
// TypeScript) - change both together. Returns the room name, or null.
function decryptViewToken(token) {
  if (!AUTH_SECRET) return null;
  try {
    const key = crypto.createHmac("sha256", AUTH_SECRET).update("pair-pad:view-link:enc:v1").digest();
    const raw = Buffer.from(token, "base64url");
    if (raw.length < 12 + 1 + 16) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(raw.length - 16));
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// WebRTC signaling relay, kept separate from the Yjs connection below since
// WebsocketProvider owns that socket's onmessage. Plain JSON, no Yjs/Mongo,
// no cap check (a client only opens this after already being accepted into
// the Yjs room, so FREE_ROOM_CAP there is the real enforcement point).
const WEBRTC_PATH_PREFIX = "/webrtc/";
/** @type {Map<string, Map<string, { conn: import("ws").WebSocket, identity: unknown }>>} roomId -> peerId -> peer */
const signalingRooms = new Map();

// Decided once at startup (connectToMongo) and logged when the server
// starts listening: "mongo" saves rooms and enforces the free-tier cap,
// "memory" does neither - rooms reset when their last client leaves.
/** @type {"mongo" | "memory"} */
let persistence = "memory";
let documents = null; // Mongo collection, or null when persistence is "memory"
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
      persistence = "mongo";
      console.log(`Connected to MongoDB (${MONGODB_URI})`);
      return;
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) {
        console.warn(
          `Could not connect to MongoDB (${MONGODB_URI}) after ${MAX_ATTEMPTS} attempts. Error: ${err.message}`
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

// Throws on a read error rather than returning null: "nothing saved" and
// "couldn't read what's saved" must not look the same, or a Mongo hiccup
// opens the room empty and the next save overwrites the real content.
async function loadDocState(name) {
  if (!documents) return null;
  const row = await documents.findOne({ _id: name });
  return row?.state ? new Uint8Array(row.state.buffer) : null;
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

// Returns whether the save succeeded (trivially true without persistence).
async function saveDocState(name, update) {
  if (!documents) return true;
  try {
    await documents.updateOne(
      { _id: name },
      { $set: { state: new Binary(Buffer.from(update)), updatedAt: new Date() } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    console.error(`Failed to persist state for room "${name}":`, err.message);
    return false;
  }
}

// How many times an emptying room retries a failed final save before it's
// evicted anyway (and the unsaved edits are lost, loudly).
const MAX_EVICTION_SAVE_ATTEMPTS = 3;

/**
 * One room's in-memory Y.Doc, presence and connections. Its lifecycle:
 *
 *   loading -> open <-> closing -> closed
 *          \-> failed
 *
 * - loading: reading persisted state. Joiners wait on `ready`.
 * - open:    serving connections.
 * - closing: empty, flushing to Mongo before eviction. Still in `rooms`, so
 *            a joiner arriving now reuses it and sends it back to "open".
 * - closed:  evicted from `rooms` and destroyed. Never reused.
 * - failed:  the persisted state couldn't be read. Removed from `rooms`
 *            and destroyed so the next join retries the load from scratch.
 *
 * pendingJoins counts connections between "got this room" and "accepted
 * or rejected" - they hold no entry in `conns` yet, but eviction must wait
 * for them, or a joiner could end up in a room nobody else can see.
 */
class Room {
  constructor(name) {
    this.name = name;
    /** @type {"loading" | "open" | "closing" | "closed" | "failed"} */
    this.stage = "loading";
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    /** @type {Map<import("ws").WebSocket, Set<number>>} conn -> awareness client IDs it owns */
    this.conns = new Map();
    this.pendingJoins = 0;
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

    this.ready = this.load();
  }

  async load() {
    try {
      const persisted = await loadDocState(this.name);
      if (persisted) Y.applyUpdate(this.doc, persisted, "persistence-load");
    } catch (err) {
      console.error(`Failed to load persisted state for room "${this.name}":`, err.message);
      this.stage = "failed";
      if (rooms.get(this.name) === this) rooms.delete(this.name);
      this.destroy();
      throw err;
    }
    // Wired up after the load so applying persisted state doesn't itself
    // schedule a pointless save.
    this.listenForUpdates();
    this.stage = "open";
  }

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
    const saved = await saveDocState(this.name, Y.encodeStateAsUpdate(this.doc));
    // Still unsaved - the next flush (debounced edit or eviction) retries.
    if (!saved) this.dirty = true;
  }

  isEmpty() {
    return this.conns.size === 0 && this.pendingJoins === 0;
  }

  // Called whenever a connection leaves or a join is abandoned. Saves and
  // evicts the room if nobody is in it or on their way in.
  async maybeEvict() {
    if (this.stage !== "open" || !this.isEmpty()) return;
    this.stage = "closing";

    let attempts = 0;
    do {
      await this.flush();
      attempts++;
    } while (this.dirty && this.isEmpty() && attempts < MAX_EVICTION_SAVE_ATTEMPTS);

    // Someone joined while the flush was in flight - keep serving them.
    if (!this.isEmpty()) {
      this.stage = "open";
      return;
    }
    if (this.dirty) {
      console.error(
        `Evicting room "${this.name}" with unsaved edits after ${attempts} failed save attempts - those edits are lost.`
      );
    }
    this.stage = "closed";
    if (rooms.get(this.name) === this) rooms.delete(this.name);
    this.destroy();
  }

  destroy() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    // Awareness runs its own interval timer - without this, every room
    // ever opened would leak one.
    this.awareness.destroy();
    this.doc.destroy();
  }

  broadcast(message, exclude) {
    for (const conn of this.conns.keys()) {
      if (conn !== exclude) send(conn, message);
    }
  }
}

/** @type {Map<string, Room>} Only rooms in "loading", "open" or "closing". */
const rooms = new Map();

// Synchronous on purpose: a joiner reserves its place (pendingJoins) in the
// same tick it gets the room, before anything can evict it.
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

// Terminates a connection that stops answering pings. Returns a stop function.
function startHeartbeat(conn) {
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
  return () => clearInterval(pingInterval);
}

// "join" registers the peer and replies with the current roster; "signal"
// (SDP/ICE) is forwarded only to its named target, never broadcast.
function handleSignalingConnection(conn, roomId) {
  // This socket's current roster entry, or null if it hasn't joined.
  let peerId = null;

  // Removes this socket's entry - but only if the entry is still this
  // socket's, so a late close can never evict someone else's entry.
  function leave() {
    if (!peerId) return;
    const peers = signalingRooms.get(roomId);
    if (peers?.get(peerId)?.conn === conn) {
      peers.delete(peerId);
      for (const [, p] of peers) sendJSON(p.conn, { type: "peer-left", peerId });
      if (peers.size === 0) signalingRooms.delete(roomId);
    }
    peerId = null;
  }

  conn.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    // Valid JSON isn't necessarily an object ("null", "3") - reading .type
    // off those would throw out of this listener and crash the process.
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "join" && typeof msg.peerId === "string" && msg.peerId) {
      // An id another live socket already holds - ignore rather than hijack.
      const holder = signalingRooms.get(roomId)?.get(msg.peerId);
      if (holder && holder.conn !== conn) return;
      // Re-joining on the same socket replaces this socket's previous entry
      // instead of leaving it behind as a ghost peer.
      if (peerId && peerId !== msg.peerId) leave();

      // Looked up only after leave(), which deletes the room's map if that
      // emptied it - a reference taken earlier could be a detached map.
      let peers = signalingRooms.get(roomId);
      peerId = msg.peerId;
      if (!peers) {
        peers = new Map();
        signalingRooms.set(roomId, peers);
      }
      const roster = Array.from(peers.entries())
        .filter(([id]) => id !== peerId)
        .map(([id, p]) => ({ peerId: id, identity: p.identity }));
      peers.set(peerId, { conn, identity: msg.identity });
      sendJSON(conn, { type: "peers", peers: roster });
      for (const [id, p] of peers) {
        if (id !== peerId) sendJSON(p.conn, { type: "peer-joined", peerId, identity: msg.identity });
      }
      return;
    }

    if (msg.type === "signal" && peerId && typeof msg.to === "string") {
      const target = signalingRooms.get(roomId)?.get(msg.to);
      if (target) sendJSON(target.conn, { type: "signal", from: peerId, data: msg.data });
    }
  });

  const stopHeartbeat = startHeartbeat(conn);
  conn.on("close", () => {
    stopHeartbeat();
    leave();
  });
}

// A malformed binary message throws while decoding - caught here so one
// bad client gets disconnected instead of crashing the process for everyone.
//
// A read-only (spectator) connection may only ask for the document (sync
// step 1) and share presence. Its step-2 replies and updates - i.e. any
// change to the document - are dropped, so a spectator can't edit the
// code, run state or chat no matter what its client sends.
function handleDocMessage(room, conn, data, readOnly) {
  try {
    const decoder = decoding.createDecoder(new Uint8Array(data));
    const messageType = decoding.readVarUint(decoder);

    switch (messageType) {
      case MESSAGE_SYNC: {
        if (readOnly && decoding.peekVarUint(decoder) !== syncProtocol.messageYjsSyncStep1) return;
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, room.doc, conn);
        if (encoding.length(encoder) > 1) send(conn, encoding.toUint8Array(encoder));
        break;
      }
      case MESSAGE_AWARENESS: {
        awarenessProtocol.applyAwarenessUpdate(room.awareness, decoding.readVarUint8Array(decoder), conn);
        break;
      }
    }
  } catch (err) {
    console.error(`Malformed message in room "${room.name}", closing connection:`, err.message);
    conn.close(1007, "Malformed message");
  }
}

async function handleDocConnection(conn, roomName, { readOnly }) {
  // Both listeners go on before the first await: ws doesn't buffer events
  // for listeners attached later, and a client sends its first sync message
  // the moment the socket opens - previously that message could be lost
  // while the room loaded, leaving the client never synced. Until the
  // connection is accepted, messages queue and a close is just recorded.
  const queued = [];
  let onMessage = (data) => queued.push(data);
  let closedEarly = false;
  let onClose = () => {
    closedEarly = true;
  };
  conn.on("message", (data) => onMessage(data));
  conn.on("close", () => onClose());

  const room = getRoom(roomName);
  room.pendingJoins++;
  let accepted = false;
  try {
    try {
      await room.ready;
    } catch {
      // Not 4400-4499, so y-websocket keeps retrying - and the failed room
      // is already gone from `rooms`, so the retry reloads it from scratch.
      conn.close(1011, "Could not load this room. Retrying…");
      return;
    }
    if (closedEarly) return;

    if (room.conns.size >= FREE_ROOM_CAP && !(await isRoomUnlocked(roomName))) {
      conn.close(
        ROOM_FULL_CLOSE_CODE,
        `This room is at the free-tier limit of ${FREE_ROOM_CAP} people. Upgrade to Pro to remove the cap.`
      );
      return;
    }
    if (closedEarly) return;

    room.conns.set(conn, new Set());
    accepted = true;
  } finally {
    room.pendingJoins--;
    if (!accepted) room.maybeEvict();
  }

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

  onMessage = (data) => handleDocMessage(room, conn, data, readOnly);
  for (const data of queued.splice(0)) handleDocMessage(room, conn, data, readOnly);

  const stopHeartbeat = startHeartbeat(conn);
  onClose = () => {
    stopHeartbeat();
    const ownedClientIds = room.conns.get(conn);
    room.conns.delete(conn);
    if (ownedClientIds && ownedClientIds.size > 0) {
      awarenessProtocol.removeAwarenessStates(room.awareness, Array.from(ownedClientIds), null);
    }
    room.maybeEvict();
  };
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("pair-pad collab server\n");
});

const wss = new WebSocketServer({ server });

wss.on("connection", (conn, req) => {
  if (isWebrtcPath(req.url)) {
    handleSignalingConnection(conn, webrtcRoomIdFromUrl(req.url));
    return;
  }
  conn.binaryType = "arraybuffer";

  const pathname = (req.url ?? "/").split("?")[0];
  let roomName;
  let readOnly = false;
  if (pathname.startsWith(VIEW_PATH_PREFIX)) {
    roomName = decryptViewToken(pathname.slice(VIEW_PATH_PREFIX.length));
    if (!roomName) {
      conn.close(INVALID_VIEW_LINK_CLOSE_CODE, "This view-only link isn't valid. Ask for a new one.");
      return;
    }
    readOnly = true;
  } else {
    roomName = roomNameFromUrl(req.url);
  }

  handleDocConnection(conn, roomName, { readOnly }).catch((err) => {
    console.error("Failed to set up connection:", err);
    conn.close(1011, "Internal error");
  });
});

server.listen(PORT, () => {
  console.log(`Collab WebSocket server listening on ws://localhost:${PORT}`);
  console.log(
    persistence === "mongo"
      ? "Persistence: MongoDB - rooms are saved and survive restarts."
      : "Persistence: none (in-memory only) - a room resets when its last client leaves, and the free-tier cap is not enforced."
  );
  if (!AUTH_SECRET) {
    console.warn("AUTH_SECRET is not set - view-only links will be refused.");
  }
});
