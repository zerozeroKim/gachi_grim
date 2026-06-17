const canvas = document.querySelector("#drawingCanvas");
const frame = document.querySelector(".canvas-frame");
const ctx = canvas.getContext("2d");
const cursorLayer = document.querySelector("#cursorLayer");

const lobbyScreen = document.querySelector("#lobbyScreen");
const lobbyRandom = document.querySelector("#lobbyRandom");
const lobbyStatus = document.querySelector("#lobbyStatus");
const createRoomForm = document.querySelector("#createRoomForm");
const createRoomName = document.querySelector("#createRoomName");
const createRoomPassword = document.querySelector("#createRoomPassword");
const roomList = document.querySelector("#roomList");
const refreshRooms = document.querySelector("#refreshRooms");
const randomMatch = document.querySelector("#randomMatch");
const matchStatus = document.querySelector("#matchStatus");
const roomInput = document.querySelector("#roomInput");
const roomPassword = document.querySelector("#roomPassword");
const joinRoom = document.querySelector("#joinRoom");
const roomStatus = document.querySelector("#roomStatus");
const activeRoom = document.querySelector("#activeRoom");
const presenceText = document.querySelector("#presenceText");
const connectionPill = document.querySelector("#connectionPill");
const readyButton = document.querySelector("#readyButton");
const readyStatus = document.querySelector("#readyStatus");
const gridToggle = document.querySelector("#gridToggle");
const finishIndicator = document.querySelector("#finishIndicator");
const finishIndicatorText = document.querySelector("#finishIndicatorText");
const toastStack = document.querySelector("#toastStack");
const finishDialog = document.querySelector("#finishDialog");
const dialogDownload = document.querySelector("#dialogDownload");
const dialogConfirm = document.querySelector("#dialogConfirm");

const brushButtons = [...document.querySelectorAll(".brush-button")];
const undoButton = document.querySelector("#undoButton");
const clearButton = document.querySelector("#clearButton");
const colorPicker = document.querySelector("#colorPicker");
const hexInput = document.querySelector("#hexInput");
const redSlider = document.querySelector("#redSlider");
const greenSlider = document.querySelector("#greenSlider");
const blueSlider = document.querySelector("#blueSlider");
const swatches = [...document.querySelectorAll(".swatch")];
const sizeSlider = document.querySelector("#sizeSlider");
const sizeValue = document.querySelector("#sizeValue");
const opacitySlider = document.querySelector("#opacitySlider");
const opacityValue = document.querySelector("#opacityValue");
const copyLink = document.querySelector("#copyLink");
const saveButton = document.querySelector("#saveButton");
const leaveRoomButton = document.querySelector("#leaveRoomButton");
const destroyRoomButton = document.querySelector("#destroyRoomButton");
const galleryGrid = document.querySelector("#galleryGrid");
const galleryStatus = document.querySelector("#galleryStatus");

const clientId = crypto.randomUUID();
const clientColor = `hsl(${Math.floor(Math.random() * 360)} 72% 48%)`;
const MAX_STROKES = 900;

let room = new URLSearchParams(location.search).get("room") || "";
let eventSource;
let strokes = [];
let drawing = false;
let currentStroke = null;
let vectorPath = [];
let brush = "pen";
let lastPointTime = 0;
let participantCount = 1;
let roomCapacity = 5;
let readyCount = 0;
let round = 1;
let isReady = false;
let remoteClients = new Map();
let connected = false;
let fallbackMode = false;
let pollTimer = null;
let roomListPollTimer = null;
let showGrid = true;
let lastVectorCommitAt = 0;
let knownRooms = [];
let knownRoomsSignature = "";
let resolveConnected;
const connectedPromise = new Promise((resolve) => {
  resolveConnected = resolve;
});

randomMatch.disabled = true;
lobbyRandom.disabled = true;

function normalizeRoom(value) {
  return (value || "atelier")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^\w가-힣-]/g, "")
    .slice(0, 24) || "atelier";
}

function canvasCssSize() {
  const rect = canvas.getBoundingClientRect();
  return { width: rect.width || 1, height: rect.height || 1 };
}

function resizeCanvas() {
  const rect = frame.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.floor(rect.width * ratio));
  canvas.height = Math.max(1, Math.floor(rect.height * ratio));
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  redraw();
}

function pointFromEvent(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function seededNoise(seed, index) {
  const value = Math.sin(seed * 1000 + index * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function scaledPoints(stroke, targetWidth, targetHeight) {
  const sourceWidth = stroke.canvasWidth || targetWidth;
  const sourceHeight = stroke.canvasHeight || targetHeight;
  const scaleX = targetWidth / sourceWidth;
  const scaleY = targetHeight / sourceHeight;
  return stroke.points.map((point) => ({
    x: point.x * scaleX,
    y: point.y * scaleY,
  }));
}

function drawSmoothLine(drawCtx, points, width, color, opacity, composite = "source-over") {
  if (points.length < 2) return;
  drawCtx.save();
  drawCtx.globalAlpha = opacity;
  drawCtx.globalCompositeOperation = composite;
  drawCtx.strokeStyle = color;
  drawCtx.lineWidth = width;
  drawCtx.lineCap = "round";
  drawCtx.lineJoin = "round";
  drawCtx.beginPath();
  drawCtx.moveTo(points[0].x, points[0].y);

  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    drawCtx.quadraticCurveTo(previous.x, previous.y, (previous.x + current.x) / 2, (previous.y + current.y) / 2);
  }

  const last = points[points.length - 1];
  drawCtx.lineTo(last.x, last.y);
  drawCtx.stroke();
  drawCtx.restore();
}

function drawSpray(drawCtx, stroke, points, width, color, opacity, composite) {
  drawCtx.save();
  drawCtx.globalAlpha = opacity;
  drawCtx.globalCompositeOperation = composite;
  drawCtx.fillStyle = color;
  const radius = Math.max(4, width * 1.35);
  const dots = Math.max(10, Math.floor(width * 1.7));
  points.forEach((point, pointIndex) => {
    for (let index = 0; index < dots; index += 1) {
      const angle = seededNoise(stroke.seed, pointIndex * 97 + index) * Math.PI * 2;
      const distance = seededNoise(stroke.seed, pointIndex * 131 + index) * radius;
      drawCtx.beginPath();
      drawCtx.arc(point.x + Math.cos(angle) * distance, point.y + Math.sin(angle) * distance, Math.max(0.8, width / 9), 0, Math.PI * 2);
      drawCtx.fill();
    }
  });
  drawCtx.restore();
}

function drawPencil(drawCtx, stroke, points, width, color, opacity, composite) {
  drawSmoothLine(drawCtx, points, Math.max(1, width * 0.55), color, opacity * 0.72, composite);
  const roughA = points.map((point, index) => ({
    x: point.x + (seededNoise(stroke.seed, index) - 0.5) * width * 0.45,
    y: point.y + (seededNoise(stroke.seed + 2, index) - 0.5) * width * 0.45,
  }));
  drawSmoothLine(drawCtx, roughA, Math.max(1, width * 0.28), color, opacity * 0.42, composite);
}

function drawRibbon(drawCtx, points, width, color, opacity, composite) {
  drawSmoothLine(drawCtx, points, width * 1.1, color, opacity * 0.5, composite);
  const offset = width * 0.8;
  const upper = points.map((point) => ({ x: point.x + offset, y: point.y - offset }));
  const lower = points.map((point) => ({ x: point.x - offset, y: point.y + offset }));
  drawSmoothLine(drawCtx, upper, Math.max(1, width * 0.32), color, opacity * 0.55, composite);
  drawSmoothLine(drawCtx, lower, Math.max(1, width * 0.32), color, opacity * 0.35, composite);
}

function pointDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function cleanVectorPoints(points, minDistance = 8) {
  const clean = [];
  points.forEach((point) => {
    const previous = clean[clean.length - 1];
    if (!previous || pointDistance(previous, point) >= minDistance) {
      clean.push(point);
    }
  });
  return clean;
}

function hexToRgbaString(hex, opacity) {
  const rgb = hexToRgb(hex) || { r: 0, g: 0, b: 0 };
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${opacity})`;
}

function rgbaFromHex(hex, opacity = 1) {
  const rgb = hexToRgb(hex) || { r: 0, g: 0, b: 0 };
  return [rgb.r, rgb.g, rgb.b, Math.round(255 * opacity)];
}

function colorDistance(data, index, target) {
  return Math.abs(data[index] - target[0])
    + Math.abs(data[index + 1] - target[1])
    + Math.abs(data[index + 2] - target[2])
    + Math.abs(data[index + 3] - target[3]);
}

function drawBucket(drawCtx, stroke) {
  const canvasWidth = drawCtx.canvas.width;
  const canvasHeight = drawCtx.canvas.height;
  const sourceWidth = stroke.canvasWidth || canvasWidth;
  const sourceHeight = stroke.canvasHeight || canvasHeight;
  const startX = Math.max(0, Math.min(canvasWidth - 1, Math.floor(stroke.point.x / sourceWidth * canvasWidth)));
  const startY = Math.max(0, Math.min(canvasHeight - 1, Math.floor(stroke.point.y / sourceHeight * canvasHeight)));
  const image = drawCtx.getImageData(0, 0, canvasWidth, canvasHeight);
  const data = image.data;
  const startIndex = (startY * canvasWidth + startX) * 4;
  const target = [data[startIndex], data[startIndex + 1], data[startIndex + 2], data[startIndex + 3]];
  const fill = rgbaFromHex(stroke.color, stroke.opacity);
  const tolerance = stroke.tolerance || 58;

  if (colorDistance(fill, 0, target) <= 4) return;

  const stack = [[startX, startY]];
  const visited = new Uint8Array(canvasWidth * canvasHeight);
  let filled = 0;
  const maxFill = canvasWidth * canvasHeight;

  while (stack.length && filled < maxFill) {
    const [x, y] = stack.pop();
    if (x < 0 || x >= canvasWidth || y < 0 || y >= canvasHeight) continue;
    const pixel = y * canvasWidth + x;
    if (visited[pixel]) continue;
    visited[pixel] = 1;

    const index = pixel * 4;
    if (colorDistance(data, index, target) > tolerance) continue;

    data[index] = fill[0];
    data[index + 1] = fill[1];
    data[index + 2] = fill[2];
    data[index + 3] = fill[3];
    filled += 1;

    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }

  drawCtx.putImageData(image, 0, 0);
}

function buildVectorPath(drawCtx, points, closed = false) {
  if (points.length < 2) return;
  drawCtx.beginPath();
  drawCtx.moveTo(points[0].x, points[0].y);

  if (points.length === 2) {
    drawCtx.lineTo(points[1].x, points[1].y);
  } else {
    const curvePoints = closed ? [points[points.length - 1], ...points, points[0], points[1]] : [points[0], ...points, points[points.length - 1]];
    const start = closed ? 1 : 1;
    const end = closed ? curvePoints.length - 2 : curvePoints.length - 2;

    for (let index = start; index < end; index += 1) {
      const p0 = curvePoints[index - 1];
      const p1 = curvePoints[index];
      const p2 = curvePoints[index + 1];
      const p3 = curvePoints[index + 2];
      const cp1 = {
        x: p1.x + (p2.x - p0.x) / 6,
        y: p1.y + (p2.y - p0.y) / 6,
      };
      const cp2 = {
        x: p2.x - (p3.x - p1.x) / 6,
        y: p2.y - (p3.y - p1.y) / 6,
      };
      drawCtx.bezierCurveTo(cp1.x, cp1.y, cp2.x, cp2.y, p2.x, p2.y);
    }
  }

  if (closed) drawCtx.closePath();
}

function drawVectorPath(drawCtx, points, width, color, opacity, composite, closed = false) {
  if (points.length < 2) return;
  drawCtx.save();
  drawCtx.globalCompositeOperation = composite;
  drawCtx.lineWidth = width;
  drawCtx.lineCap = "round";
  drawCtx.lineJoin = "round";
  buildVectorPath(drawCtx, points, closed);

  if (closed) {
    drawCtx.fillStyle = hexToRgbaString(color, Math.min(0.18, opacity * 0.18));
    drawCtx.fill();
  }

  drawCtx.globalAlpha = opacity;
  drawCtx.strokeStyle = color;
  drawCtx.stroke();
  drawCtx.restore();
}

function drawStrokeOn(drawCtx, stroke, targetWidth, targetHeight) {
  if (stroke.brush === "bucket") {
    drawBucket(drawCtx, stroke);
    return;
  }

  if (stroke.points.length < 2) return;
  const points = scaledPoints(stroke, targetWidth, targetHeight);
  const width = stroke.size * Math.min(targetWidth / (stroke.canvasWidth || targetWidth), targetHeight / (stroke.canvasHeight || targetHeight));
  const composite = stroke.brush === "eraser" || stroke.tool === "eraser" ? "destination-out" : "source-over";
  const color = stroke.color;
  const opacity = stroke.opacity;

  if (stroke.brush === "marker") {
    drawSmoothLine(drawCtx, points, width * 1.8, color, opacity * 0.45, composite);
  } else if (stroke.brush === "pencil") {
    drawPencil(drawCtx, stroke, points, width, color, opacity, composite);
  } else if (stroke.brush === "spray") {
    drawSpray(drawCtx, stroke, points, width, color, opacity * 0.75, composite);
  } else if (stroke.brush === "ribbon") {
    drawRibbon(drawCtx, points, width, color, opacity, composite);
  } else if (stroke.brush === "vectorPen") {
    drawVectorPath(drawCtx, points, width, color, opacity, composite, stroke.closed);
  } else {
    drawSmoothLine(drawCtx, points, stroke.brush === "eraser" ? width * 1.3 : width, color, opacity, composite);
  }
}

function drawStroke(stroke) {
  const size = canvasCssSize();
  drawStrokeOn(ctx, stroke, size.width, size.height);
}

function drawVectorPreview() {
  if (brush !== "vectorPen" || vectorPath.length === 0) return;
  ctx.save();
  ctx.strokeStyle = colorPicker.value;
  ctx.fillStyle = "#ffffff";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  drawVectorPath(ctx, vectorPath, Math.max(2, Number(sizeSlider.value)), colorPicker.value, 0.75, "source-over", vectorPath.length >= 3);
  ctx.setLineDash([]);

  vectorPath.forEach((point) => {
    ctx.beginPath();
    ctx.arc(point.x, point.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  });
  ctx.restore();
}

function redraw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  strokes.forEach(drawStroke);
  drawVectorPreview();
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed: ${response.status}`);
  return data;
}

async function waitForConnection() {
  if (connected) return true;
  await Promise.race([
    connectedPromise,
    new Promise((resolve) => setTimeout(resolve, 1400)),
  ]);
  if (!connected) await activateFallbackMode();
  return connected;
}

async function activateFallbackMode() {
  if (fallbackMode) return true;
  try {
    const state = await fetch(`/api/state?clientId=${encodeURIComponent(clientId)}`).then((response) => response.json());
    fallbackMode = true;
    connected = true;
    lobbyStatus.textContent = "터널 호환 모드로 연결됐어요";
    renderRooms(state.rooms || []);
    renderGallery(state.gallery || []);
    applyPolledState(state);
    startPolling();
    updateRoomUi();
    return true;
  } catch {
    return false;
  }
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(async () => {
    try {
      const state = await fetch(`/api/state?clientId=${encodeURIComponent(clientId)}`).then((response) => response.json());
      applyPolledState(state);
    } catch {
      connected = false;
      updateRoomUi();
    }
  }, 900);
}

function applyPolledState(state) {
  renderRooms(state.rooms || knownRooms);
  renderGallery(state.gallery || []);
  if (!state.room) {
    if (room) returnToLobby("방이 없어졌거나 나간 상태입니다", false);
    return;
  }

  const incoming = state.room;
  const shouldRedraw = incoming.room !== room || incoming.round !== round || (incoming.strokes || []).length !== strokes.length;
  room = incoming.room;
  participantCount = incoming.count || 1;
  roomCapacity = incoming.capacity || 5;
  readyCount = incoming.readyCount || 0;
  round = incoming.round || 1;
  if (shouldRedraw) {
    strokes = incoming.strokes || [];
    redraw();
  }
  lobbyScreen.classList.add("hidden");
  updateRoomUi();
}

function sendMessage(payload) {
  if (!connected || !room) return;
  postJson("/api/message", {
    ...payload,
    clientId,
    clientColor,
  }).catch(() => {
    connectionPill.textContent = "재연결 필요";
    connectionPill.classList.add("offline");
  });
}

function showToast(message) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  toastStack.append(toast);
  setTimeout(() => {
    toast.remove();
  }, 3600);
}

function setBrush(nextBrush) {
  if (brush === "vectorPen" && nextBrush !== "vectorPen") {
    vectorPath = [];
    redraw();
  }
  brush = nextBrush;
  brushButtons.forEach((button) => {
    const active = button.dataset.brush === brush;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function updateRoomUi() {
  roomInput.value = room || "";
  activeRoom.textContent = room ? `#${room} · ${round}번째 캔버스` : "랜덤 매칭 대기";
  roomStatus.textContent = room ? `${room} 방에서 작업 중` : "아직 방에 들어가지 않았어요";
  presenceText.textContent = `${participantCount}/${roomCapacity}명 참여 · 완료 ${readyCount}/${participantCount}`;
  readyStatus.textContent = isReady ? "완료 표시됨. 모두 완료하면 다음 캔버스로 넘어가요" : "완성하면 완료를 눌러주세요";
  readyButton.classList.toggle("active", isReady);
  finishIndicatorText.textContent = `완료 ${readyCount}/${participantCount}`;
  finishIndicator.classList.toggle("complete", participantCount > 0 && readyCount === participantCount);
  connectionPill.textContent = connected ? "연결됨" : "오프라인";
  connectionPill.classList.toggle("offline", !connected);
  randomMatch.disabled = !connected;
  lobbyRandom.disabled = !connected;
  readyButton.disabled = !room;
}

function applyRoomPayload(data) {
  room = data.room;
  strokes = data.strokes || [];
  participantCount = data.count || 1;
  roomCapacity = data.capacity || 5;
  readyCount = data.readyCount || 0;
  round = data.round || 1;
  isReady = false;
  remoteClients = new Map();
  cursorLayer.replaceChildren();
  if (new URLSearchParams(location.search).get("room") !== room) {
    history.pushState({ room }, "", `?room=${encodeURIComponent(room)}`);
  }
  lobbyScreen.classList.add("hidden");
  redraw();
  updateRoomUi();
}

async function joinSpecificRoom(nextRoom, password = roomPassword.value) {
  const next = normalizeRoom(nextRoom);
  lobbyStatus.textContent = "입장 준비 중...";
  const ready = await waitForConnection();
  if (!ready) {
    const message = "서버 연결 후 다시 시도해 주세요";
    matchStatus.textContent = message;
    lobbyStatus.textContent = message;
    return;
  }

  try {
    await postJson("/api/join", { clientId, room: next, password: String(password || "").trim() });
    matchStatus.textContent = "방에 입장했어요";
    lobbyStatus.textContent = "방에 입장했어요";
  } catch (error) {
    const message = error.message === "Room is full"
      ? "이 방은 5명으로 가득 찼어요"
      : error.message === "Password is incorrect"
        ? "비밀번호가 맞지 않아요"
        : "방 입장에 실패했어요";
    matchStatus.textContent = message;
    lobbyStatus.textContent = message;
  }
}

async function requestRandomMatch() {
  randomMatch.disabled = true;
  lobbyRandom.disabled = true;
  matchStatus.textContent = "랜덤 방을 찾는 중...";
  lobbyStatus.textContent = "2인 랜덤 상대를 찾는 중...";
  const ready = await waitForConnection();
  if (!ready) {
    const message = "서버 연결 후 다시 시도해 주세요";
    matchStatus.textContent = message;
    lobbyStatus.textContent = message;
    randomMatch.disabled = false;
    lobbyRandom.disabled = false;
    return;
  }

  try {
    const result = await postJson("/api/random-match", { clientId });
    matchStatus.textContent = result.waiting ? "대기 중이에요. 한 명이 더 들어오면 시작됩니다" : "2인 랜덤매칭이 시작됐어요";
    lobbyStatus.textContent = matchStatus.textContent;
  } catch (error) {
    matchStatus.textContent = error.message === "Room is full" ? "랜덤 방이 모두 가득 찼어요" : "서버 연결을 확인해 주세요";
    lobbyStatus.textContent = matchStatus.textContent;
  } finally {
    randomMatch.disabled = false;
    lobbyRandom.disabled = false;
  }
}

async function createRoom(event) {
  event.preventDefault();
  if (!createRoomName.value.trim()) return;
  lobbyStatus.textContent = "방을 만드는 중...";
  const ready = await waitForConnection();
  if (!ready) {
    lobbyStatus.textContent = "서버 연결 후 다시 시도해 주세요";
    return;
  }

  try {
    await postJson("/api/create-room", {
      clientId,
      title: createRoomName.value,
      room: createRoomName.value,
      password: createRoomPassword.value.trim(),
    });
    lobbyStatus.textContent = "방을 만들었어요";
  } catch (error) {
    lobbyStatus.textContent = error.message || "방 만들기에 실패했어요";
  }
}

function roomsSignature(rooms = []) {
  return JSON.stringify(rooms.map((listedRoom) => ({
    id: listedRoom.id,
    title: listedRoom.title,
    count: listedRoom.count,
    capacity: listedRoom.capacity,
    private: listedRoom.private,
    round: listedRoom.round,
  })));
}

function renderRooms(rooms = [], options = {}) {
  const nextSignature = roomsSignature(rooms);
  const focusedInsideRoomList = roomList.contains(document.activeElement);
  if (!options.force && nextSignature === knownRoomsSignature) {
    knownRooms = rooms;
    return;
  }
  if (!options.force && focusedInsideRoomList) {
    knownRooms = rooms;
    knownRoomsSignature = nextSignature;
    return;
  }

  knownRooms = rooms;
  knownRoomsSignature = nextSignature;
  roomList.replaceChildren();

  if (rooms.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-rooms";
    empty.textContent = "아직 열린 방이 없어요. 직접 방을 만들거나 2인 랜덤매칭을 시작해보세요.";
    roomList.append(empty);
    return;
  }

  rooms.forEach((listedRoom) => {
    const card = document.createElement("article");
    card.className = "room-card";
    const info = document.createElement("div");
    info.innerHTML = `<strong>${listedRoom.title}</strong><span>${listedRoom.private ? "비밀번호 방" : "공개방"} · ${listedRoom.count}/${listedRoom.capacity}명 · ${listedRoom.round}번째</span>`;

    const actions = document.createElement("div");
    actions.className = "room-card-actions";
    const passwordInput = document.createElement("input");
    passwordInput.type = "password";
    passwordInput.placeholder = "비밀번호";
    passwordInput.hidden = !listedRoom.private;

    const button = document.createElement("button");
    button.className = "secondary-button compact-button";
    button.type = "button";
    button.textContent = "입장";
    button.addEventListener("click", () => joinSpecificRoom(listedRoom.id, passwordInput.value));
    actions.append(passwordInput, button);
    card.append(info, actions);
    roomList.append(card);
  });
}

async function refreshRoomList(options = {}) {
  try {
    const result = await fetch("/api/rooms").then((response) => response.json());
    renderRooms(result.rooms || [], { force: Boolean(options.force) });
  } catch {
    lobbyStatus.textContent = "방 목록을 가져오지 못했어요";
  }
}

function startRoomListPolling() {
  if (roomListPollTimer) return;
  roomListPollTimer = setInterval(() => {
    if (lobbyScreen.classList.contains("hidden")) return;
    refreshRoomList();
  }, 1500);
}

function renderCursor(id, point, color) {
  let cursor = cursorLayer.querySelector(`[data-client-id="${id}"]`);
  if (!cursor) {
    cursor = document.createElement("div");
    cursor.className = "remote-cursor";
    cursor.dataset.clientId = id;
    cursorLayer.append(cursor);
  }
  cursor.style.setProperty("--cursor-color", color);
  cursor.style.left = `${point.x}px`;
  cursor.style.top = `${point.y}px`;
}

function handleRemoteMessage(message) {
  if (!message || message.clientId === clientId) return;

  remoteClients.set(message.clientId, {
    color: message.clientColor,
    seenAt: Date.now(),
  });

  if (message.type === "stroke") {
    strokes.push(message.stroke);
    strokes = strokes.slice(-MAX_STROKES);
    drawStroke(message.stroke);
  }

  if (message.type === "undo") {
    const index = strokes.findLastIndex((stroke) => stroke.clientId === message.targetClientId);
    if (index >= 0) {
      strokes.splice(index, 1);
      redraw();
    }
  }

  if (message.type === "clear") {
    strokes = [];
    isReady = false;
    redraw();
  }

  if (message.type === "cursor") {
    renderCursor(message.clientId, message.point, message.clientColor);
  }

  updateRoomUi();
}

function returnToLobby(message = "방 목록으로 돌아왔어요", updateHistory = true) {
  room = "";
  strokes = [];
  vectorPath = [];
  participantCount = 1;
  readyCount = 0;
  round = 1;
  isReady = false;
  remoteClients = new Map();
  cursorLayer.replaceChildren();
  redraw();
  lobbyScreen.classList.remove("hidden");
  lobbyStatus.textContent = message;
  if (updateHistory) history.pushState({}, "", location.pathname);
  refreshRoomList();
  updateRoomUi();
}

function renderGallery(items = []) {
  galleryGrid.replaceChildren();
  galleryStatus.textContent = items.length ? `${items.length}개의 완성작` : "완성된 캔버스가 여기에 올라와요";

  items.forEach((item) => {
    const card = document.createElement("article");
    card.className = "gallery-card";

    const preview = document.createElement("canvas");
    preview.width = 308;
    preview.height = 188;
    const previewCtx = preview.getContext("2d");
    previewCtx.setTransform(1, 0, 0, 1, 0, 0);
    item.strokes.forEach((stroke) => drawStrokeOn(previewCtx, stroke, preview.width, preview.height));

    const meta = document.createElement("div");
    meta.className = "gallery-meta";
    meta.innerHTML = `<strong>#${item.room}</strong><span>${item.round}번째 · ${item.strokeCount}획</span>`;
    card.append(preview, meta);
    galleryGrid.append(card);
  });
}

function connectEvents() {
  eventSource?.close();
  eventSource = new EventSource(`/events?clientId=${encodeURIComponent(clientId)}`);

  eventSource.addEventListener("ready", (event) => {
    const data = JSON.parse(event.data);
    connected = true;
    fallbackMode = false;
    resolveConnected?.();
    roomCapacity = data.capacity || 5;
    renderGallery(data.gallery || []);
    lobbyStatus.textContent = "공개방을 선택하거나 새 방을 만들어보세요";
    refreshRoomList();
    updateRoomUi();
    if (room) joinSpecificRoom(room);
  });

  eventSource.addEventListener("rooms", (event) => {
    renderRooms(JSON.parse(event.data).rooms || []);
  });

  eventSource.addEventListener("joined", (event) => {
    const data = JSON.parse(event.data);
    applyRoomPayload(data);
    matchStatus.textContent = room.startsWith("random-") ? "랜덤 방에 입장했어요" : "방에 입장했어요";
  });

  eventSource.addEventListener("matched", (event) => {
    const data = JSON.parse(event.data);
    room = data.room;
    matchStatus.textContent = data.waiting ? "대기 중이에요. 한 명이 더 들어오면 시작됩니다" : "2인 랜덤매칭이 시작됐어요";
    lobbyStatus.textContent = matchStatus.textContent;
    updateRoomUi();
  });

  eventSource.addEventListener("presence", (event) => {
    const data = JSON.parse(event.data);
    participantCount = data.count || 1;
    roomCapacity = data.capacity || 5;
    readyCount = data.readyCount || 0;
    round = data.round || round;
    if (readyCount === 0) isReady = false;
    updateRoomUi();
  });

  eventSource.addEventListener("ready-notice", (event) => {
    const data = JSON.parse(event.data);
    showToast(`한 사용자가 완료했어요. 남은 완료 ${Math.max(0, data.count - data.readyCount)}명`);
  });

  eventSource.addEventListener("canvas-next", (event) => {
    const data = JSON.parse(event.data);
    strokes = data.strokes || [];
    readyCount = data.readyCount || 0;
    participantCount = data.count || participantCount;
    round = data.round || round + 1;
    isReady = false;
    redraw();
    matchStatus.textContent = "모두 완료해서 새 캔버스로 넘어갔어요";
    updateRoomUi();
  });

  eventSource.addEventListener("room-destroyed", () => {
    returnToLobby("방이 폭파됐어요");
  });

  eventSource.addEventListener("gallery", (event) => {
    renderGallery(JSON.parse(event.data).gallery || []);
  });

  eventSource.addEventListener("message", (event) => {
    handleRemoteMessage(JSON.parse(event.data));
  });

  eventSource.onerror = () => {
    if (fallbackMode) return;
    connected = false;
    lobbyStatus.textContent = "서버 연결을 기다리는 중입니다. 터널 링크가 새로 필요할 수 있어요";
    updateRoomUi();
    activateFallbackMode();
  };
}

function markNotReady() {
  if (!isReady) return;
  isReady = false;
  postJson("/api/ready", { clientId, ready: false }).catch(() => {});
  updateRoomUi();
}

function commitStroke(stroke) {
  strokes.push(stroke);
  strokes = strokes.slice(-MAX_STROKES);
  drawStroke(stroke);
  sendMessage({ type: "stroke", stroke });
}

function makeBaseStroke(point) {
  const size = canvasCssSize();
  return {
    id: crypto.randomUUID(),
    clientId,
    brush,
    tool: brush,
    color: colorPicker.value,
    size: Number(sizeSlider.value),
    opacity: Number(opacitySlider.value) / 100,
    canvasWidth: size.width,
    canvasHeight: size.height,
    seed: Math.random(),
    points: point ? [point] : [],
    createdAt: Date.now(),
  };
}

function paintBucketAt(point) {
  markNotReady();
  const fillStroke = {
    ...makeBaseStroke(point),
    point,
    tolerance: 72,
  };
  commitStroke(fillStroke);
}

function addVectorPoint(point, shouldFinish = false) {
  markNotReady();
  if (vectorPath.length >= 3 && pointDistance(vectorPath[0], point) < 18) {
    finishVectorPath(true);
    return;
  }

  const previous = vectorPath[vectorPath.length - 1];
  if (previous && pointDistance(previous, point) < 8) {
    if (shouldFinish) finishVectorPath();
    return;
  }

  vectorPath.push(point);
  redraw();

  if (shouldFinish) finishVectorPath();
}

function finishVectorPath(forceClosed = false) {
  const cleanPoints = cleanVectorPoints(vectorPath);
  if (cleanPoints.length < 2) return;
  const closed = forceClosed || cleanPoints.length >= 3;
  const vectorStroke = {
    ...makeBaseStroke(),
    points: cleanPoints,
    closed,
  };
  vectorPath = [];
  lastVectorCommitAt = performance.now();
  commitStroke(vectorStroke);
  redraw();
}

function startStroke(event) {
  event.preventDefault();
  if (!room) return;
  const point = pointFromEvent(event);

  if (brush === "bucket") {
    paintBucketAt(point);
    return;
  }

  if (brush === "vectorPen") {
    if (performance.now() - lastVectorCommitAt < 350) return;
    addVectorPoint(point, event.detail >= 2);
    return;
  }

  markNotReady();
  drawing = true;
  canvas.setPointerCapture(event.pointerId);
  currentStroke = {
    ...makeBaseStroke(point),
    points: [point],
  };
}

function continueStroke(event) {
  event.preventDefault();
  const point = pointFromEvent(event);
  const now = performance.now();
  if (room && now - lastPointTime > 40) {
    sendMessage({ type: "cursor", point });
    lastPointTime = now;
  }

  if (!drawing || !currentStroke) return;
  currentStroke.points.push(point);
  redraw();
  drawStroke(currentStroke);
}

function endStroke(event) {
  if (event && event.preventDefault) {
    event.preventDefault();
  }
  if (!drawing || !currentStroke) return;
  drawing = false;

  if (currentStroke.points.length === 1) {
    const point = currentStroke.points[0];
    currentStroke.points.push({ x: point.x + 0.1, y: point.y + 0.1 });
  }

  commitStroke(currentStroke);
  currentStroke = null;
}

function undoLast() {
  const index = strokes.findLastIndex((stroke) => stroke.clientId === clientId);
  if (index < 0) return;
  markNotReady();
  strokes.splice(index, 1);
  redraw();
  sendMessage({ type: "undo", targetClientId: clientId });
}

function clearCanvas() {
  markNotReady();
  strokes = [];
  vectorPath = [];
  redraw();
  sendMessage({ type: "clear" });
}

async function toggleReady() {
  if (!room) return;

  if (isReady) {
    isReady = false;
    updateRoomUi();
    await postJson("/api/ready", { clientId, ready: false }).catch(() => {
      readyStatus.textContent = "완료 취소를 보낼 수 없어요";
      updateRoomUi();
    });
    return;
  }

  if (readyCount >= Math.max(0, participantCount - 1)) {
    finishDialog.showModal();
    return;
  }

  isReady = true;
  updateRoomUi();
  await postJson("/api/ready", { clientId, ready: isReady }).catch(() => {
    isReady = !isReady;
    readyStatus.textContent = "완료 상태를 보낼 수 없어요";
    updateRoomUi();
  });
}

async function confirmReady() {
  finishDialog.close();
  isReady = true;
  updateRoomUi();
  await postJson("/api/ready", { clientId, ready: true }).catch(() => {
    isReady = false;
    readyStatus.textContent = "완료 상태를 보낼 수 없어요";
    updateRoomUi();
  });
}

async function leaveCurrentRoom(updateHistory = true) {
  if (!room) {
    returnToLobby("방 목록으로 돌아왔어요", updateHistory);
    return;
  }
  await postJson("/api/leave", { clientId }).catch(() => {});
  returnToLobby("방을 나왔어요. 그림은 방폭 전까지 남아있습니다", updateHistory);
}

async function destroyCurrentRoom() {
  if (!room) return;
  const ok = window.confirm("정말 이 방을 폭파할까요? 방의 진행 중인 그림도 사라집니다.");
  if (!ok) return;

  await postJson("/api/destroy-room", { clientId }).catch((error) => {
    showToast(error.message || "방폭에 실패했어요");
  });
  returnToLobby("방을 폭파했어요");
}

function savePng() {
  const link = document.createElement("a");
  link.download = `${room || "random"}-drawing.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
}

async function copyRoomLink() {
  if (!room) {
    matchStatus.textContent = "먼저 랜덤 매칭 또는 방 입장을 해주세요";
    return;
  }
  const url = `${location.origin}${location.pathname}?room=${encodeURIComponent(room)}`;
  await navigator.clipboard.writeText(url);
  roomStatus.textContent = "현재 방 링크를 복사했어요";
}

function clampColorNumber(value) {
  return Math.max(0, Math.min(255, Number(value) || 0));
}

function hexToRgb(value) {
  const normalized = value.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) return null;
  return {
    r: parseInt(normalized.slice(0, 2), 16),
    g: parseInt(normalized.slice(2, 4), 16),
    b: parseInt(normalized.slice(4, 6), 16),
  };
}

function rgbToHex(r, g, b) {
  return `#${[r, g, b].map((value) => clampColorNumber(value).toString(16).padStart(2, "0")).join("")}`;
}

function syncColor(value) {
  const rgb = hexToRgb(value);
  if (!rgb) return;
  const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
  colorPicker.value = hex;
  hexInput.value = hex.toUpperCase();
  redSlider.value = rgb.r;
  greenSlider.value = rgb.g;
  blueSlider.value = rgb.b;
  swatches.forEach((swatch) => {
    swatch.classList.toggle("active", swatch.dataset.color.toLowerCase() === hex.toLowerCase());
  });
  if (brush === "eraser") setBrush("pen");
}

function syncRgbSliders() {
  syncColor(rgbToHex(redSlider.value, greenSlider.value, blueSlider.value));
}

function setGridVisible(visible) {
  showGrid = visible;
  frame.classList.toggle("no-grid", !showGrid);
}

canvas.addEventListener("pointerdown", startStroke, { passive: false });
canvas.addEventListener("pointermove", continueStroke, { passive: false });
canvas.addEventListener("pointerup", endStroke, { passive: false });
canvas.addEventListener("pointercancel", endStroke, { passive: false });
canvas.addEventListener("pointerleave", endStroke, { passive: false });
canvas.addEventListener("dblclick", (event) => {
  if (brush !== "vectorPen") return;
  event.preventDefault();
  finishVectorPath();
  vectorPath = [];
  redraw();
});

brushButtons.forEach((button) => {
  button.addEventListener("click", () => setBrush(button.dataset.brush));
});
undoButton.addEventListener("click", undoLast);
clearButton.addEventListener("click", clearCanvas);
readyButton.addEventListener("click", toggleReady);
leaveRoomButton.addEventListener("click", leaveCurrentRoom);
destroyRoomButton.addEventListener("click", destroyCurrentRoom);
dialogDownload.addEventListener("click", savePng);
dialogConfirm.addEventListener("click", confirmReady);
saveButton.addEventListener("click", savePng);
copyLink.addEventListener("click", copyRoomLink);
randomMatch.addEventListener("click", requestRandomMatch);
lobbyRandom.addEventListener("click", requestRandomMatch);
createRoomForm.addEventListener("submit", createRoom);
refreshRooms.addEventListener("click", () => refreshRoomList({ force: true }));
joinRoom.addEventListener("click", () => joinSpecificRoom(roomInput.value));
roomInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinSpecificRoom(roomInput.value);
});
roomPassword.addEventListener("keydown", (event) => {
  if (event.key === "Enter") joinSpecificRoom(roomInput.value);
});

colorPicker.addEventListener("input", (event) => syncColor(event.target.value));
hexInput.addEventListener("input", (event) => syncColor(event.target.value));
redSlider.addEventListener("input", syncRgbSliders);
greenSlider.addEventListener("input", syncRgbSliders);
blueSlider.addEventListener("input", syncRgbSliders);
swatches.forEach((swatch) => {
  swatch.addEventListener("click", () => syncColor(swatch.dataset.color));
});
gridToggle.addEventListener("change", () => setGridVisible(gridToggle.checked));

sizeSlider.addEventListener("input", () => {
  sizeValue.textContent = sizeSlider.value;
});
opacitySlider.addEventListener("input", () => {
  opacityValue.textContent = `${opacitySlider.value}%`;
});

setInterval(() => {
  const now = Date.now();
  for (const [id, client] of remoteClients) {
    if (now - client.seenAt > 8000) {
      remoteClients.delete(id);
      cursorLayer.querySelector(`[data-client-id="${id}"]`)?.remove();
    }
  }
}, 3000);

window.addEventListener("resize", resizeCanvas);
window.addEventListener("popstate", () => {
  const nextRoom = new URLSearchParams(location.search).get("room");
  if (nextRoom) {
    joinSpecificRoom(nextRoom);
    return;
  }
  leaveCurrentRoom(false);
});

syncColor(colorPicker.value);
setGridVisible(gridToggle.checked);
connectEvents();
startRoomListPolling();
updateRoomUi();
requestAnimationFrame(resizeCanvas);
setTimeout(() => {
  if (!connected) activateFallbackMode();
}, 1800);
