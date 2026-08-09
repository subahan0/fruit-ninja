const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const toggleBtn = document.getElementById("toggleBtn");

const fruitTypes = [
  { name: "mango", color: "#ffcf33", flesh: "#ffe06e", shade: "#ef8f1f", radius: 34 },
  { name: "lime", color: "#7ed957", flesh: "#b8f27c", shade: "#2f9e44", radius: 30 },
  { name: "plum", color: "#b46cff", flesh: "#d6a8ff", shade: "#6f2dbd", radius: 32 },
  { name: "melon", color: "#39d6b3", flesh: "#8ff5df", shade: "#168f7a", radius: 36 },
  { name: "apple", color: "#ff4d5a", flesh: "#ff9aa4", shade: "#c9182b", radius: 32 },
];

const GRAVITY = 860;

let width = 0;
let height = 0;
let fruits = [];
let splashes = [];
let blade = [];
let pointer = { x: 0, y: 0, active: false, source: "mouse" };
let phoneTarget = { x: 0, y: 0 };
let phoneHasPosition = false;
let lastPointer = null;
let running = false;
let lastTime = performance.now();
let spawnTimer = 0;
let ws = null;

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function connectSocket() {
  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  ws = new WebSocket(`${protocol}//${location.host}/ws`);
  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({ type: "hello", role: "game" }));
  });
  ws.addEventListener("message", (event) => {
    const data = JSON.parse(event.data);
    if (data.type === "motion" || data.type === "gyro") {
      pointer.source = "phone";
      pointer.active = true;
      phoneTarget.x = data.x * width;
      phoneTarget.y = data.y * height;
      if (!phoneHasPosition) {
        pointer.x = phoneTarget.x;
        pointer.y = phoneTarget.y;
        phoneHasPosition = true;
      }
    }
  });
  ws.addEventListener("close", () => {
    setTimeout(connectSocket, 900);
  });
}

function setRunning(nextRunning) {
  running = nextRunning;
  toggleBtn.textContent = running ? "Stop" : "Start";
  if (running) {
    spawnTimer = 0;
    return;
  }
  fruits = [];
  splashes = [];
  blade = [];
}

function spawnFruit() {
  const type = fruitTypes[Math.floor(Math.random() * fruitTypes.length)];
  const x = width * (0.14 + Math.random() * 0.72);
  const y = height + type.radius + 20;
  const targetX = Math.max(width * 0.1, Math.min(width * 0.9, x + (Math.random() - 0.5) * width * 0.28));
  const peakY = height * (0.4 + Math.random() * 0.18);
  const timeToPeak = 1.05 + Math.random() * 0.25;
  const vx = (targetX - x) / (timeToPeak * 1.8);
  const vy = -Math.sqrt(2 * GRAVITY * Math.max(120, y - peakY));
  fruits.push({
    ...type,
    x,
    y,
    vx,
    vy,
    rotation: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 5,
    sliced: false,
  });
}

function createSplash(fruit, angle) {
  for (let i = 0; i < 18; i++) {
    const force = 100 + Math.random() * 250;
    const direction = angle + (Math.random() - 0.5) * 1.9;
    splashes.push({
      x: fruit.x,
      y: fruit.y,
      vx: Math.cos(direction) * force,
      vy: Math.sin(direction) * force,
      life: 0.8 + Math.random() * 0.45,
      maxLife: 1.2,
      color: i % 4 === 0 ? "#fff2b8" : i % 2 === 0 ? fruit.flesh : fruit.color,
      size: 5 + Math.random() * 9,
    });
  }
}

function sliceFruit(fruit, angle) {
  fruit.sliced = true;
  createSplash(fruit, angle);
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
  const x = ax + t * dx;
  const y = ay + t * dy;
  return Math.hypot(px - x, py - y);
}

function update(dt) {
  if (pointer.source === "phone" && pointer.active) {
    const follow = 1 - Math.exp(-24 * dt);
    pointer.x += (phoneTarget.x - pointer.x) * follow;
    pointer.y += (phoneTarget.y - pointer.y) * follow;
  }

  if (running) {
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      const count = 1 + Math.floor(Math.random() * 3);
      for (let i = 0; i < count; i++) {
        setTimeout(() => {
          if (running) {
            spawnFruit();
          }
        }, i * 140);
      }
      spawnTimer = 0.75 + Math.random() * 0.35;
    }
  }

  if (pointer.active) {
    const nowPoint = { x: pointer.x, y: pointer.y, age: 0 };
    if (lastPointer) {
      const speed = Math.hypot(nowPoint.x - lastPointer.x, nowPoint.y - lastPointer.y) / Math.max(dt, 0.001);
      if (speed > 260) {
        for (const fruit of fruits) {
          if (!fruit.sliced && distanceToSegment(fruit.x, fruit.y, lastPointer.x, lastPointer.y, nowPoint.x, nowPoint.y) < fruit.radius) {
            sliceFruit(fruit, Math.atan2(nowPoint.y - lastPointer.y, nowPoint.x - lastPointer.x));
          }
        }
      }
    }
    blade.unshift(nowPoint);
    blade = blade.filter((point) => point.age < 0.22).slice(0, 12);
    lastPointer = nowPoint;
  } else {
    lastPointer = null;
  }

  for (const point of blade) {
    point.age += dt;
  }

  for (const fruit of fruits) {
    fruit.vy += GRAVITY * dt;
    fruit.x += fruit.vx * dt;
    fruit.y += fruit.vy * dt;
    fruit.rotation += fruit.spin * dt;
  }
  fruits = fruits.filter((fruit) => fruit.y < height + 140 && !fruit.sliced);

  for (const drop of splashes) {
    drop.life -= dt;
    drop.vy += 520 * dt;
    drop.x += drop.vx * dt;
    drop.y += drop.vy * dt;
  }
  splashes = splashes.filter((drop) => drop.life > 0);
}

function drawFruit(fruit) {
  ctx.save();
  ctx.translate(fruit.x, fruit.y);
  ctx.rotate(fruit.rotation);

  ctx.fillStyle = "rgba(0, 0, 0, 0.24)";
  ctx.beginPath();
  ctx.arc(fruit.radius * 0.13, fruit.radius * 0.17, fruit.radius * 1.02, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = fruit.color;
  ctx.strokeStyle = "#fff8d8";
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, fruit.radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = fruit.shade;
  ctx.beginPath();
  ctx.arc(fruit.radius * 0.38, fruit.radius * 0.28, fruit.radius * 0.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 255, 255, 0.64)";
  ctx.beginPath();
  ctx.arc(-fruit.radius * 0.28, -fruit.radius * 0.34, fruit.radius * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBlade() {
  if (blade.length < 2) {
    return;
  }
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (let i = 1; i < blade.length; i++) {
    const a = blade[i - 1];
    const b = blade[i];
    const alpha = Math.max(0, 1 - b.age / 0.22);
    ctx.strokeStyle = `rgba(255, 236, 102, ${alpha})`;
    ctx.lineWidth = 18 * alpha + 4;
    ctx.shadowColor = "rgba(255, 92, 0, 0.75)";
    ctx.shadowBlur = 10 * alpha;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    ctx.strokeStyle = `rgba(255, 122, 24, ${alpha * 0.78})`;
    ctx.lineWidth = 7 * alpha + 2;
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
}

function draw() {
  ctx.clearRect(0, 0, width, height);

  for (const drop of splashes) {
    ctx.globalAlpha = Math.max(0, drop.life / drop.maxLife);
    ctx.fillStyle = drop.color;
    ctx.beginPath();
    ctx.arc(drop.x, drop.y, drop.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const fruit of fruits) {
    drawFruit(fruit);
  }
  drawBlade();
}

function frame(time) {
  const dt = Math.min(0.033, (time - lastTime) / 1000);
  lastTime = time;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

function setPointer(clientX, clientY, active = true) {
  pointer.source = "mouse";
  pointer.active = active;
  pointer.x = clientX;
  pointer.y = clientY;
}

window.addEventListener("resize", resize);
canvas.addEventListener("pointerdown", (event) => {
  canvas.setPointerCapture(event.pointerId);
  setPointer(event.clientX, event.clientY);
});
canvas.addEventListener("pointermove", (event) => setPointer(event.clientX, event.clientY, event.buttons !== 0));
canvas.addEventListener("pointerup", () => {
  pointer.active = false;
  blade = [];
});
canvas.addEventListener("pointerleave", () => {
  pointer.active = false;
});
toggleBtn.addEventListener("click", () => setRunning(!running));
resize();
connectSocket();
requestAnimationFrame(frame);
