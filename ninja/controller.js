const statusEl = document.getElementById("status");
const connectBtn = document.getElementById("connectBtn");
const calibrateBtn = document.getElementById("calibrateBtn");
const bladePreview = document.querySelector("#bladePreview span");
const xRead = document.getElementById("xRead");
const yRead = document.getElementById("yRead");
const speedRead = document.getElementById("speedRead");

let ws = null;
let connected = false;
let tracking = false;
let calibrating = false;
let calibrationSamples = [];
let neutralQuaternion = null;
let smoothX = 0.5;
let smoothY = 0.5;
let filteredHorizontal = 0;
let filteredVertical = 0;
let lastOrientationTime = 0;
let lastPoint = null;
let lastSent = 0;

const CALIBRATION_SAMPLES = 28;
const HORIZONTAL_RANGE = 34;
const VERTICAL_RANGE = 25;
const DEAD_ZONE = 0.55;
const MIN_FILTER = 0.18;
const MAX_FILTER = 0.62;
const FILTER_SPEED = 90;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function degreesToRadians(value) {
  return value * Math.PI / 180;
}

function setStatus(text) {
  statusEl.textContent = text;
}

function connectSocket() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${protocol}//${location.host}/ws`);
  ws.addEventListener("open", () => {
    connected = true;
    if (!calibrating) {
      setStatus(tracking ? "Connected and tracking" : "Connected");
    }
    ws.send(JSON.stringify({ type: "hello", role: "controller" }));
  });
  ws.addEventListener("close", () => {
    connected = false;
    setStatus("Disconnected");
    setTimeout(connectSocket, 900);
  });
}

async function requestOrientationPermission() {
  if (typeof DeviceOrientationEvent.requestPermission !== "function") {
    return true;
  }
  return (await DeviceOrientationEvent.requestPermission()) === "granted";
}

async function startSensors() {
  if (typeof DeviceOrientationEvent === "undefined") {
    setStatus("Orientation sensor is unavailable");
    return;
  }
  if (!(await requestOrientationPermission())) {
    setStatus("Motion permission denied");
    return;
  }

  tracking = true;
  connectBtn.textContent = "Tracking";
  beginAutomaticCalibration();
}

function beginAutomaticCalibration() {
  if (!tracking) {
    return;
  }
  calibrating = true;
  calibrationSamples = [];
  neutralQuaternion = null;
  smoothX = 0.5;
  smoothY = 0.5;
  filteredHorizontal = 0;
  filteredVertical = 0;
  lastOrientationTime = 0;
  lastPoint = null;
  setStatus("Hold naturally and keep still...");
  updatePreview(0, 0);
}

function quaternionFromOrientation(alpha, beta, gamma) {
  const z = degreesToRadians(alpha) * 0.5;
  const x = degreesToRadians(beta) * 0.5;
  const y = degreesToRadians(gamma) * 0.5;

  const cZ = Math.cos(z);
  const sZ = Math.sin(z);
  const cX = Math.cos(x);
  const sX = Math.sin(x);
  const cY = Math.cos(y);
  const sY = Math.sin(y);

  return {
    w: cZ * cX * cY - sZ * sX * sY,
    x: cZ * sX * cY - sZ * cX * sY,
    y: cZ * cX * sY + sZ * sX * cY,
    z: sZ * cX * cY + cZ * sX * sY,
  };
}

function normalizeQuaternion(q) {
  const length = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  return { w: q.w / length, x: q.x / length, y: q.y / length, z: q.z / length };
}

function inverseQuaternion(q) {
  return { w: q.w, x: -q.x, y: -q.y, z: -q.z };
}

function multiplyQuaternions(a, b) {
  return normalizeQuaternion({
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  });
}

function averageQuaternions(samples) {
  const reference = samples[0];
  const total = samples.reduce((sum, sample) => {
    const dot = reference.w * sample.w + reference.x * sample.x + reference.y * sample.y + reference.z * sample.z;
    const sign = dot < 0 ? -1 : 1;
    sum.w += sample.w * sign;
    sum.x += sample.x * sign;
    sum.y += sample.y * sign;
    sum.z += sample.z * sign;
    return sum;
  }, { w: 0, x: 0, y: 0, z: 0 });
  return normalizeQuaternion(total);
}

function relativeLandscapeAngles(relative) {
  const sinPitch = clamp(2 * (relative.w * relative.x - relative.y * relative.z), -1, 1);
  const pitch = Math.asin(sinPitch);
  const yaw = Math.atan2(
    2 * (relative.w * relative.z + relative.x * relative.y),
    1 - 2 * (relative.x * relative.x + relative.z * relative.z),
  );

  return {
    horizontal: yaw * 180 / Math.PI,
    vertical: pitch * 180 / Math.PI,
  };
}

function applyDeadZone(value) {
  if (Math.abs(value) <= DEAD_ZONE) {
    return 0;
  }
  return value - Math.sign(value) * DEAD_ZONE;
}

function updatePreview(speed, angle) {
  bladePreview.style.left = `${smoothX * 100}%`;
  bladePreview.style.top = `${smoothY * 100}%`;
  bladePreview.style.transform = `translate(-50%, -50%) rotate(${angle}deg)`;
  xRead.textContent = smoothX.toFixed(2);
  yRead.textContent = smoothY.toFixed(2);
  speedRead.textContent = speed.toFixed(2);
}

function sendPosition(now, horizontal, vertical) {
  const dt = lastOrientationTime ? Math.max((now - lastOrientationTime) / 1000, 0.001) : 1 / 60;
  lastOrientationTime = now;
  const angularSpeed = Math.hypot(
    horizontal - filteredHorizontal,
    vertical - filteredVertical,
  ) / dt;
  const filter = MIN_FILTER + (MAX_FILTER - MIN_FILTER) * clamp(angularSpeed / FILTER_SPEED, 0, 1);

  filteredHorizontal += (horizontal - filteredHorizontal) * filter;
  filteredVertical += (vertical - filteredVertical) * filter;

  const targetX = clamp(0.5 - applyDeadZone(filteredHorizontal) / HORIZONTAL_RANGE, 0.02, 0.98);
  const targetY = clamp(0.5 - applyDeadZone(filteredVertical) / VERTICAL_RANGE, 0.04, 0.96);
  const positionFilter = 1 - Math.exp(-18 * dt);
  smoothX += (targetX - smoothX) * positionFilter;
  smoothY += (targetY - smoothY) * positionFilter;

  const speed = lastPoint
    ? Math.hypot(smoothX - lastPoint.x, smoothY - lastPoint.y) / Math.max((now - lastPoint.time) / 1000, 0.001)
    : 0;
  const angle = lastPoint
    ? Math.atan2(smoothY - lastPoint.y, smoothX - lastPoint.x) * 180 / Math.PI
    : -18;
  lastPoint = { x: smoothX, y: smoothY, time: now };
  updatePreview(speed, angle);

  if (connected && ws.readyState === WebSocket.OPEN && now - lastSent > 16) {
    ws.send(JSON.stringify({ type: "motion", x: smoothX, y: smoothY, speed }));
    lastSent = now;
  }
}

function updateOrientation(event) {
  if (!tracking || event.alpha == null || event.beta == null || event.gamma == null) {
    return;
  }

  const currentQuaternion = quaternionFromOrientation(event.alpha, event.beta, event.gamma);
  if (calibrating) {
    calibrationSamples.push(currentQuaternion);
    if (calibrationSamples.length >= CALIBRATION_SAMPLES) {
      neutralQuaternion = averageQuaternions(calibrationSamples);
      calibrating = false;
      setStatus(connected ? "Calibrated and tracking" : "Calibrated, waiting for PC");
    }
    return;
  }

  if (!neutralQuaternion) {
    return;
  }

  const relative = multiplyQuaternions(inverseQuaternion(neutralQuaternion), currentQuaternion);
  const angles = relativeLandscapeAngles(relative);
  sendPosition(performance.now(), angles.horizontal, angles.vertical);
}

window.addEventListener("deviceorientation", updateOrientation);
window.addEventListener("orientationchange", () => {
  if (tracking) {
    beginAutomaticCalibration();
  }
});
connectBtn.addEventListener("click", startSensors);
calibrateBtn.addEventListener("click", beginAutomaticCalibration);
connectSocket();
