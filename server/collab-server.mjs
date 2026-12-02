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

// Close codes 4400-4499 tell y-websocket not to reconnect.
const FREE_ROOM_CAP = 5;
const ROOM_FULL_CLOSE_CODE = 4403;

const VIEW_PATH_PREFIX = "/view/";
const INVALID_VIEW_LINK_CLOSE_CODE = 4401;

// Outside production, read only AUTH_SECRET from the app's env files - loading them whole would also pick up Next.js's PORT.
function loadAuthSecret() {
  if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET;
  if (process.env.NODE_ENV === "production") return null;
  for (const file of [".env.local", ".env"]) {
    try {
      const value = parseEnv(fs.readFileSync(file, "utf8")).AUTH_SECRET;
      if (value) return value;
    } catch {
    }
  }
  return null;
}
const AUTH_SECRET = loadAuthSecret();

// Mirrors decryptViewToken() in src/lib/viewLink.ts - keep both in sync.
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

const WEBRTC_PATH_PREFIX = "/webrtc/";
const signalingRooms = new Map();

let persistence = "memory";
let documents = null; // Mongo collection, or null when persistence is "memory"
let roomsCollection = null;
let usersCollection = null;

// Mirrors activeProFilter() in src/lib/billing.ts - keep both in sync.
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

// Throws instead of returning null, so a failed read can't open the room empty and overwrite saved content.
async function loadDocState(name) {
  if (!documents) return null;
  const row = await documents.findOne({ _id: name });
  return row?.state ? new Uint8Array(row.state.buffer) : null;
}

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

const MAX_EVICTION_SAVE_ATTEMPTS = 3;

// Lifecycle: loading -> open <-> closing -> closed (or loading -> failed); pendingJoins blocks eviction mid-join.
class Room {
  constructor(name) {
    this.name = name;
    this.stage = "loading";
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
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
    if (!saved) this.dirty = true;
  }

  isEmpty() {
    return this.conns.size === 0 && this.pendingJoins === 0;
  }

  async maybeEvict() {
    if (this.stage !== "open" || !this.isEmpty()) return;
    this.stage = "closing";

    let attempts = 0;
    do {
      await this.flush();
      attempts++;
    } while (this.dirty && this.isEmpty() && attempts < MAX_EVICTION_SAVE_ATTEMPTS);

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
    // Awareness runs its own interval timer, which would otherwise leak per room.
    this.awareness.destroy();
    this.doc.destroy();
  }

  broadcast(message, exclude) {
    for (const conn of this.conns.keys()) {
      if (conn !== exclude) send(conn, message);
    }
  }
}

const rooms = new Map();

// Synchronous so a joiner reserves its place (pendingJoins) before anything can evict the room.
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
    }
  }, PING_INTERVAL_MS);
  return () => clearInterval(pingInterval);
}

function handleSignalingConnection(conn, roomId) {
  let peerId = null;

  // Only removes the entry if it's still this socket's, so a late close can't evict someone else.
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
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "join" && typeof msg.peerId === "string" && msg.peerId) {
      const holder = signalingRooms.get(roomId)?.get(msg.peerId);
      if (holder && holder.conn !== conn) return;
      if (peerId && peerId !== msg.peerId) leave();

      // Looked up after leave(), which may have deleted the room's map.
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

// Spectators may only request the document (sync step 1); any update they send is dropped.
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
  // Attached before any await: ws doesn't buffer events, and the client's first sync message arrives immediately.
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
      // Retryable close code; the failed room is already gone, so the retry reloads it.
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
