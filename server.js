const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT || 8000);
const ROOT = __dirname;
const MAX_STROKES = 900;
const ROOM_CAPACITY = 5;
const GALLERY_LIMIT = 60;

const clients = new Map();
const rooms = new Map();
const gallery = [];
const randomQueue = [];

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1_500_000) {
        reject(new Error("Body too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
  });
}

function normalizedRoom(value) {
  return String(value || "atelier")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w가-힣-]/g, "")
    .slice(0, 24) || "atelier";
}

function publicGallery() {
  return gallery.map((item) => ({
    id: item.id,
    room: item.room,
    round: item.round,
    createdAt: item.createdAt,
    strokeCount: item.strokes.length,
    strokes: item.strokes,
  }));
}

function roomState(roomId, options = {}) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      id: roomId,
      title: options.title || roomId,
      password: options.password || "",
      isPrivate: Boolean(options.password),
      clients: new Set(),
      ready: new Set(),
      strokes: [],
      round: 1,
      random: Boolean(options.random) || roomId.startsWith("random-"),
      createdAt: new Date().toISOString(),
    });
  }
  return rooms.get(roomId);
}

function publicRooms() {
  return [...rooms.values()]
    .filter((room) => !room.random)
    .map((room) => ({
      id: room.id,
      title: room.title,
      count: room.clients.size,
      capacity: ROOM_CAPACITY,
      private: room.isPrivate,
      round: room.round,
      createdAt: room.createdAt,
    }))
    .sort((a, b) => a.createdAt < b.createdAt ? 1 : -1);
}

function roomPayload(room) {
  return {
    room: room.id,
    strokes: room.strokes,
    count: room.clients.size,
    capacity: ROOM_CAPACITY,
    readyCount: room.ready.size,
    round: room.round,
  };
}

function ensureClient(clientId) {
  if (!clients.has(clientId)) {
    clients.set(clientId, { id: clientId, res: null, room: null });
  }
  return clients.get(clientId);
}

function writeEvent(client, event, data) {
  if (!client?.res) return;
  client.res.write(`event: ${event}\n`);
  client.res.write(`data: ${JSON.stringify(data)}\n\n`);
}

function broadcast(roomId, event, data, excludeClientId) {
  const room = rooms.get(roomId);
  if (!room) return;

  for (const clientId of room.clients) {
    if (clientId === excludeClientId) continue;
    const client = clients.get(clientId);
    if (client) writeEvent(client, event, data);
  }
}

function broadcastAll(event, data) {
  for (const client of clients.values()) {
    writeEvent(client, event, data);
  }
}

function broadcastRooms() {
  broadcastAll("rooms", { rooms: publicRooms() });
}

function broadcastPresence(room) {
  broadcast(room.id, "presence", roomPayload(room));
}

function broadcastRoomDestroyed(roomId) {
  broadcast(roomId, "room-destroyed", { room: roomId });
}

function maybeAdvanceRoom(room) {
  if (room.clients.size === 0 || room.ready.size !== room.clients.size) return false;

  const archived = {
    id: crypto.randomUUID(),
    room: room.id,
    round: room.round,
    createdAt: new Date().toISOString(),
    strokes: room.strokes,
  };

  if (archived.strokes.length > 0) {
    gallery.unshift(archived);
    gallery.splice(GALLERY_LIMIT);
    broadcastAll("gallery", { gallery: publicGallery() });
  }

  room.strokes = [];
  room.ready.clear();
  room.round += 1;
  broadcast(room.id, "canvas-next", roomPayload(room));
  return true;
}

function leaveRoom(clientId) {
  const client = clients.get(clientId);
  if (!client?.room) return;

  const room = rooms.get(client.room);
  if (room) {
    room.clients.delete(clientId);
    room.ready.delete(clientId);
    broadcastPresence(room);
    if (!room.random) broadcastRooms();
  }
  client.room = null;
}

function destroyRoom(roomId) {
  const room = rooms.get(roomId);
  if (!room) return false;
  broadcastRoomDestroyed(roomId);
  for (const clientId of room.clients) {
    const client = clients.get(clientId);
    if (client) client.room = null;
  }
  rooms.delete(roomId);
  broadcastRooms();
  return true;
}

function joinRoom(clientId, roomId, password = "") {
  const client = ensureClient(clientId);

  const room = roomState(roomId);
  const normalizedPassword = String(password || "").trim();
  if (room.isPrivate && room.password !== normalizedPassword && !room.clients.has(clientId)) {
    return { ok: false, locked: true, error: "Password is incorrect" };
  }

  if (!room.clients.has(clientId) && room.clients.size >= ROOM_CAPACITY) {
    return { ok: false, full: true, error: "Room is full" };
  }

  leaveRoom(clientId);
  room.clients.add(clientId);
  room.ready.delete(clientId);
  client.room = roomId;
  writeEvent(client, "joined", roomPayload(room));
  broadcastPresence(room);
  if (!room.random) broadcastRooms();
  return { ok: true, room };
}

function matchRandom(clientId) {
  ensureClient(clientId);

  const waitingIndex = randomQueue.findIndex((id) => id !== clientId && clients.has(id));
  if (waitingIndex === -1) {
    if (!randomQueue.includes(clientId)) randomQueue.push(clientId);
    return { ok: true, waiting: true };
  }

  const [otherClientId] = randomQueue.splice(waitingIndex, 1);
  const roomId = `random-${crypto.randomBytes(3).toString("hex")}`;
  roomState(roomId, { title: "2인 랜덤매칭", random: true });
  const joined = joinRoom(clientId, roomId);
  if (!joined.ok) return joined;
  const otherJoined = joinRoom(otherClientId, roomId);
  if (!otherJoined.ok) return otherJoined;

  const room = joined.room;
  writeEvent(clients.get(clientId), "matched", roomPayload(room));
  writeEvent(clients.get(otherClientId), "matched", roomPayload(room));
  broadcastPresence(room);
  return { ok: true, waiting: false, room: room.id, count: room.clients.size, capacity: 2 };
}

function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.normalize(path.join(ROOT, requestedPath));

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": mimeTypes[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  try {
    if (req.method === "GET" && url.pathname === "/events") {
      const clientId = url.searchParams.get("clientId");
      if (!clientId) {
        sendJson(res, 400, { error: "Missing clientId" });
        return;
      }

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });
      res.write("\n");

      const client = ensureClient(clientId);
      client.res = res;
      writeEvent(client, "ready", { clientId, capacity: ROOM_CAPACITY, gallery: publicGallery() });
      writeEvent(client, "rooms", { rooms: publicRooms() });

      req.on("close", () => {
        const queueIndex = randomQueue.indexOf(clientId);
        if (queueIndex >= 0) randomQueue.splice(queueIndex, 1);
        const closedClient = clients.get(clientId);
        if (closedClient) closedClient.res = null;
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/state") {
      const clientId = url.searchParams.get("clientId");
      const client = clientId ? ensureClient(clientId) : null;
      const room = client?.room ? rooms.get(client.room) : null;
      sendJson(res, 200, {
        connected: true,
        room: room ? roomPayload(room) : null,
        rooms: publicRooms(),
        gallery: publicGallery(),
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/rooms") {
      sendJson(res, 200, { rooms: publicRooms() });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/gallery") {
      sendJson(res, 200, { gallery: publicGallery() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/create-room") {
      const body = await parseBody(req);
      ensureClient(body.clientId);
      const roomId = normalizedRoom(body.room || body.title);
      const password = String(body.password || "").trim();
      const room = roomState(roomId, {
        title: String(body.title || roomId).trim().slice(0, 32) || roomId,
        password,
      });
      room.title = String(body.title || roomId).trim().slice(0, 32) || roomId;
      room.password = password;
      room.isPrivate = Boolean(password);
      room.random = false;

      const result = joinRoom(body.clientId, roomId, password);
      broadcastRooms();
      sendJson(res, result.ok ? 200 : 409, result.ok ? { room: result.room.id } : result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/random-match") {
      const body = await parseBody(req);
      ensureClient(body.clientId);
      const result = matchRandom(body.clientId);
      sendJson(res, result.ok === false ? 409 : 200, result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/join") {
      const body = await parseBody(req);
      ensureClient(body.clientId);
      const result = joinRoom(body.clientId, normalizedRoom(body.room), String(body.password || "").trim());
      sendJson(res, result.ok ? 200 : 409, result.ok ? { room: result.room.id } : result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/leave") {
      const body = await parseBody(req);
      ensureClient(body.clientId);
      leaveRoom(body.clientId);
      sendJson(res, 200, { ok: true, rooms: publicRooms() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/destroy-room") {
      const body = await parseBody(req);
      const client = ensureClient(body.clientId);
      if (!client.room) {
        sendJson(res, 409, { error: "Client is not in a room" });
        return;
      }
      const destroyed = destroyRoom(client.room);
      sendJson(res, destroyed ? 200 : 404, { ok: destroyed, rooms: publicRooms() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/ready") {
      const body = await parseBody(req);
      const client = ensureClient(body.clientId);
      if (!client?.room) {
        sendJson(res, 409, { error: "Client is not in a room" });
        return;
      }

      const room = roomState(client.room);
      const wasReady = room.ready.has(body.clientId);
      if (body.ready) {
        room.ready.add(body.clientId);
      } else {
        room.ready.delete(body.clientId);
      }
      broadcastPresence(room);
      if (body.ready && !wasReady) {
        broadcast(room.id, "ready-notice", {
          clientId: body.clientId,
          readyCount: room.ready.size,
          count: room.clients.size,
        }, body.clientId);
      }
      maybeAdvanceRoom(room);
      sendJson(res, 200, { ok: true, readyCount: room.ready.size, count: room.clients.size });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/message") {
      const body = await parseBody(req);
      const client = ensureClient(body.clientId);
      if (!client?.room) {
        sendJson(res, 409, { error: "Client is not in a room" });
        return;
      }

      const room = roomState(client.room);
      if (body.type === "stroke") {
        room.ready.delete(body.clientId);
        room.strokes.push(body.stroke);
        room.strokes = room.strokes.slice(-MAX_STROKES);
      }

      if (body.type === "undo") {
        room.ready.delete(body.clientId);
        const index = room.strokes.findLastIndex((stroke) => stroke.clientId === body.targetClientId);
        if (index >= 0) room.strokes.splice(index, 1);
      }

      if (body.type === "clear") {
        room.ready.clear();
        room.strokes = [];
      }

      broadcast(client.room, "message", body, body.clientId);
      broadcastPresence(room);
      sendJson(res, 200, { ok: true });
      return;
    }

    serveStatic(req, res);
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Server error" });
  }
});

server.listen(PORT, () => {
  console.log(`Random draw server running at http://localhost:${PORT}`);
});
