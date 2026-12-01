/* 1. CONFIGURATION */
const CONFIG = {
  targetCols: 120,
  chars: " .:-=+*#%@",
  minBrightness: 12,
  spring: 0.135,
  friction: 0.78,
  touchRadius: 60,
  touchForce: 5.0,
  defaultPhoto: "photo.jpg"
};

const MODES = [
  { id: "bw", label: "B&W" },
  { id: "natural", label: "Natural" },
  { id: "color", label: "Color" }
];

/* 2. DOM ELEMENTS & STATE */
const canvas = document.getElementById("canvas");
if (!canvas) {
  console.error("FACE CARD: canvas element #canvas was not found. Check index.html.");
  throw new Error("FACE CARD cannot start: missing #canvas element.");
}
const ctx = canvas.getContext("2d");
if (!ctx) {
  console.error("FACE CARD: this browser does not support 2D canvas.");
  throw new Error("FACE CARD cannot start: 2D canvas is unavailable.");
}
const fileInput = document.getElementById("fileInput");
const modeBtn = document.getElementById("modeBtn");
const replayBtn = document.getElementById("replayBtn");
const fullscreenBtn = document.getElementById("fullscreenBtn");
const exitViewBtn = document.getElementById("exitViewBtn");
const controls = document.getElementById("controls");
const topTag = document.getElementById("topTag");
const caption = document.getElementById("caption");

const staticCanvas = document.createElement("canvas");
const staticCtx = staticCanvas.getContext("2d");
const prevStaticCanvas = document.createElement("canvas");
const prevStaticCtx = prevStaticCanvas.getContext("2d");

let particles = [];
let awakeParticles = [];
let dust = [];
let currentImg = null;
let animId = null;
let captionTimer = null;
let mouseIdleTimer = null;
let startTime = 0;
let frameCount = 0;
let settled = false;

let modeIndex = 0;
let colorMode = MODES[0].id;
let modeBlend = 1;

let viewW = window.innerWidth;
let viewH = window.innerHeight;
let dpr = 1;
let cellW = 4;
let cellH = 4.2;
let fontStr = "500 6px monospace";
let lastTap = 0;
let spriteBox = 8;
const spriteCache = new Map();

function getSprite(ch, color) {
  const key = ch + color;
  let s = spriteCache.get(key);
  if (s) return s;
  s = document.createElement("canvas");
  s.width = s.height = Math.ceil(spriteBox * dpr);
  const sc = s.getContext("2d");
  sc.scale(dpr, dpr);
  sc.font = fontStr;
  sc.textAlign = "center";
  sc.textBaseline = "middle";
  sc.fillStyle = color;
  sc.fillText(ch, spriteBox / 2, spriteBox / 2);
  spriteCache.set(key, s);
  return s;
}

function drawParticle(p, x, y) {
  let s = p.spr[colorMode];
  if (!s) {
    const q = colorMode === "bw" ? p.qBw : colorMode === "color" ? p.qCol : p.qNat;
    s = p.spr[colorMode] = getSprite(p.char, q);
  }
  ctx.drawImage(s, x - spriteBox / 2, y - spriteBox / 2, spriteBox, spriteBox);
}

const pointer = { x: -999, y: -999, active: false, isDown: false };

/* 3. CANVAS SETUP & DUST */
function setupCanvasSize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  viewW = window.innerWidth;
  viewH = window.innerHeight;

  const physW = Math.floor(viewW * dpr);
  const physH = Math.floor(viewH * dpr);

  canvas.width = physW;
  canvas.height = physH;
  canvas.style.width = viewW + "px";
  canvas.style.height = viewH + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  staticCanvas.width = physW;
  staticCanvas.height = physH;
  staticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  prevStaticCanvas.width = physW;
  prevStaticCanvas.height = physH;
  prevStaticCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  createDust();
}

function createDust() {
  dust = [];
  for (let i = 0; i < 16; i++) {
    dust.push({
      x: Math.random() * viewW,
      y: Math.random() * viewH,
      r: Math.random() * 1.1 + 0.3,
      vx: (Math.random() - 0.5) * 0.12,
      vy: -Math.random() * 0.20 - 0.04,
      alpha: Math.random() * 0.16 + 0.04
    });
  }
}

function showMessage(text) {
  if (animId) cancelAnimationFrame(animId);
  animId = null;
  setupCanvasSize();
  ctx.clearRect(0, 0, viewW, viewH);
  ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
  ctx.font = '400 13.5px "Inter", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, viewW / 2, viewH / 2 - 12);
}

/* 4. STATIC CACHE & MODE CROSSFADE */
function getParticleColor(p, mode) {
  if (mode === "bw") return p.bwColor;
  if (mode === "color") return p.vividColor;
  return p.natColor;
}

function bakeStaticLayer(withCrossfade = false) {
  if (withCrossfade && settled) {
    prevStaticCtx.clearRect(0, 0, viewW, viewH);
    prevStaticCtx.drawImage(staticCanvas, 0, 0, viewW, viewH);
    modeBlend = 0;
  } else {
    modeBlend = 1;
  }

  staticCtx.clearRect(0, 0, viewW, viewH);
  staticCtx.font = fontStr;
  staticCtx.textAlign = "center";
  staticCtx.textBaseline = "middle";

  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    staticCtx.fillStyle = getParticleColor(p, colorMode);
    staticCtx.fillText(p.char, p.tx, p.ty);
  }
  staticCtx.shadowBlur = 0;
}

/* 5. PORTRAIT SAMPLING & ASCII ENGINE */
function buildPortrait(img) {
  if (!img || !img.width || !img.height) return;
  currentImg = img;
  setupCanvasSize();

  clearTimeout(captionTimer);
  caption.classList.remove("show");

  const topReserve = 66;
  const bottomReserve = 148;
  const maxW = Math.min(viewW * 0.92, 440);
  const maxH = Math.max(220, viewH - topReserve - bottomReserve);
  const imgRatio = img.width / img.height;

  let drawW = maxW;
  let drawH = drawW / imgRatio;
  if (drawH > maxH) {
    drawH = maxH;
    drawW = drawH * imgRatio;
  }

  const baseSpan = Math.max(drawW, drawH * 0.80);
  cellW = Math.max(3.0, Math.min(5.2, baseSpan / CONFIG.targetCols));
  cellH = cellW * 1.05;

  const cols = Math.max(24, Math.floor(drawW / cellW));
  const rows = Math.max(24, Math.floor(drawH / cellH));

  const fontSize = +(cellW * 1.66).toFixed(2);
  fontStr = `600 ${fontSize}px "Roboto Mono", "Courier New", monospace`;
  spriteBox = fontSize * 1.4;
  spriteCache.clear();

  const gridW = cols * cellW;
  const gridH = rows * cellH;
  const centerY = topReserve + (viewH - topReserve - bottomReserve) / 2;
  const offsetX = (viewW - gridW) / 2;
  const offsetY = centerY - gridH / 2;

  const off = document.createElement("canvas");
  off.width = cols;
  off.height = rows;
  const offCtx = off.getContext("2d");
  offCtx.imageSmoothingEnabled = true;
  offCtx.imageSmoothingQuality = "high";
  offCtx.drawImage(img, 0, 0, cols, rows);

  let pixels;
  try {
    pixels = offCtx.getImageData(0, 0, cols, rows).data;
  } catch (err) {
    showMessage("Tap 'Photo' below to select a portrait");
    return;
  }

  // sharpen: brings back eyes / hair / edge detail
  {
    const src = new Uint8ClampedArray(pixels);
    const amt = 0.85;
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = (y * cols + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const n = src[i - cols * 4 + ch] + src[i + cols * 4 + ch] + src[i - 4 + ch] + src[i + 4 + ch];
          pixels[i + ch] = src[i + ch] * (1 + 4 * amt) - n * amt;
        }
      }
    }
  }

  const visibleLums = [];
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 40) continue;
    const l = 0.299 * pixels[i] + 0.587 * pixels[i + 1] + 0.114 * pixels[i + 2];
    if (l > 16) visibleLums.push(l);
  }
  visibleLums.sort((a, b) => a - b);
  const p94 = visibleLums.length
    ? visibleLums[Math.floor(visibleLums.length * 0.94)]
    : 224;
  const autoGain = Math.min(2.0, Math.max(1.08, 246 / Math.max(45, p94)));

  const cx = viewW / 2;
  const cloudRadius = Math.min(gridW, gridH) * 0.46;

  particles = [];
  awakeParticles = [];
  settled = false;
  frameCount = 0;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 4;
      const rRaw = pixels[i];
      const gRaw = pixels[i + 1];
      const bRaw = pixels[i + 2];
      const a = pixels[i + 3];

      if (a < 40) continue;

      const lum = 0.299 * rRaw + 0.587 * gRaw + 0.114 * bRaw;
      if (lum < CONFIG.minBrightness) continue;

      const nx = Math.abs((x / (cols - 1)) * 2 - 1);
      const ny = Math.abs((y / (rows - 1)) * 2 - 1);
      const border = Math.max(nx, ny);
      const edgeFade = border > 0.92 ? Math.max(0.25, 1 - (border - 0.92) / 0.10) : 1;

      const exposedNorm = Math.min(1, (lum * autoGain) / 255);
      const liftedLum = Math.pow(exposedNorm, 0.62) * 255;
      const scale = liftedLum / Math.max(1, lum);

      const maxRaw = Math.max(rRaw, gRaw, bRaw, 1);
      const safeMaxScale = 255 / maxRaw;
      let rBase, gBase, bBase;

      if (scale <= safeMaxScale) {
        rBase = rRaw * scale;
        gBase = gRaw * scale;
        bBase = bRaw * scale;
      } else {
        rBase = rRaw * safeMaxScale;
        gBase = gRaw * safeMaxScale;
        bBase = bRaw * safeMaxScale;
        const whiteMix = Math.min(0.68, (scale / safeMaxScale - 1) * 0.85);
        rBase += (255 - rBase) * whiteMix;
        gBase += (255 - gBase) * whiteMix;
        bBase += (255 - bBase) * whiteMix;
      }

      const baseLum = 0.299 * rBase + 0.587 * gBase + 0.114 * bBase;

      const natSat = 0.92;
      const rNat = Math.min(255, Math.max(0, Math.round((baseLum + (rBase - baseLum) * natSat) * edgeFade)));
      const gNat = Math.min(255, Math.max(0, Math.round((baseLum + (gBase - baseLum) * natSat) * edgeFade)));
      const bNat = Math.min(255, Math.max(0, Math.round((baseLum + (bBase - baseLum) * natSat) * edgeFade)));

      const colSat = 1.18;
      const rCol = Math.min(255, Math.max(0, Math.round((baseLum + (rBase - baseLum) * colSat) * edgeFade)));
      const gCol = Math.min(255, Math.max(0, Math.round((baseLum + (gBase - baseLum) * colSat) * edgeFade)));
      const bCol = Math.min(255, Math.max(0, Math.round((baseLum + (bBase - baseLum) * colSat) * edgeFade)));

      let bwV = Math.pow(exposedNorm, 0.58);
      bwV = bwV + (bwV * bwV * (3 - 2 * bwV) - bwV) * 0.45;
      const bwLum = Math.min(1, bwV * 1.06) * 255 * edgeFade;
      const rBw = Math.min(255, Math.max(0, Math.round(bwLum)));
      const gBw = rBw;
      const bBw = rBw;

      const charIdx = Math.max(
        1,
        Math.min(CONFIG.chars.length - 1, Math.floor((liftedLum / 255) * CONFIG.chars.length))
      );

      const angle = Math.random() * Math.PI * 2;
      const dist = Math.sqrt(Math.random()) * cloudRadius;

      particles.push({
        x: cx + Math.cos(angle) * dist,
        y: centerY + Math.sin(angle) * dist,
        tx: offsetX + x * cellW + cellW / 2,
        ty: offsetY + y * cellH + cellH / 2,
        vx: 0,
        vy: 0,
        spr: {},
        qBw: `rgb(${Math.min(255, Math.round(rBw / 8) * 8)},${Math.min(255, Math.round(rBw / 8) * 8)},${Math.min(255, Math.round(rBw / 8) * 8)})`,
        qNat: `rgb(${Math.min(255, Math.round(rNat / 24) * 24)},${Math.min(255, Math.round(gNat / 24) * 24)},${Math.min(255, Math.round(bNat / 24) * 24)})`,
        qCol: `rgb(${Math.min(255, Math.round(rCol / 24) * 24)},${Math.min(255, Math.round(gCol / 24) * 24)},${Math.min(255, Math.round(bCol / 24) * 24)})`,
        natColor: `rgb(${rNat},${gNat},${bNat})`,
        vividColor: `rgb(${rCol},${gCol},${bCol})`,
        bwColor: `rgb(${rBw},${gBw},${bBw})`,
        char: CONFIG.chars[charIdx],
        charIdx,
        bright: bwLum > 215,
        phase: Math.random() * Math.PI * 2,
        delay: Math.random() * 520,
        awake: false
      });
    }
  }

  bakeStaticLayer(false);

  startTime = performance.now();
  if (animId) cancelAnimationFrame(animId);
  animId = requestAnimationFrame(animate);

  captionTimer = setTimeout(() => {
    caption.classList.add("show");
  }, 1550);
}

/* 6. 60 FPS ANIMATION & INTERACTION LOOP */
function animate(now) {
  animId = requestAnimationFrame(animate);
  const elapsed = now - startTime;
  frameCount++;

  ctx.clearRect(0, 0, viewW, viewH);

  for (let i = 0; i < dust.length; i++) {
    const d = dust[i];
    d.x += d.vx;
    d.y += d.vy;
    if (d.y < -5) {
      d.y = viewH + 5;
      d.x = Math.random() * viewW;
    }
    ctx.fillStyle = `rgba(255, 255, 255, ${d.alpha})`;
    ctx.beginPath();
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.font = fontStr;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const rSq = CONFIG.touchRadius * CONFIG.touchRadius;

  if (!settled) {
    let stillMoving = false;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];

      if (elapsed < p.delay) {
        p.x += Math.cos(p.phase + now * 0.0025) * 0.30;
        p.y += Math.sin(p.phase + now * 0.0025) * 0.30;
        stillMoving = true;
      } else {
        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        p.vx = (p.vx + dx * CONFIG.spring) * CONFIG.friction;
        p.vy = (p.vy + dy * CONFIG.spring) * CONFIG.friction;
        p.x += p.vx;
        p.y += p.vy;

        if (Math.abs(dx) > 0.35 || Math.abs(dy) > 0.35 || Math.abs(p.vx) > 0.15) {
          stillMoving = true;
        }
      }

      drawParticle(p, p.x, p.y);
    }

    if (!stillMoving || elapsed > 2600) {
      for (let i = 0; i < particles.length; i++) {
        particles[i].x = particles[i].tx;
        particles[i].y = particles[i].ty;
        particles[i].vx = 0;
        particles[i].vy = 0;
      }
      settled = true;
    }
    return;
  }

  if (modeBlend < 1) {
    modeBlend = Math.min(1, modeBlend + 0.075);
    ctx.save();
    ctx.globalAlpha = 1 - modeBlend;
    ctx.drawImage(prevStaticCanvas, 0, 0, viewW, viewH);
    ctx.globalAlpha = modeBlend;
    ctx.drawImage(staticCanvas, 0, 0, viewW, viewH);
    ctx.restore();
  } else {
    ctx.drawImage(staticCanvas, 0, 0, viewW, viewH);
  }

  if (pointer.active) {
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (p.awake) continue;
      const dx = p.tx - pointer.x;
      const dy = p.ty - pointer.y;
      if (dx * dx + dy * dy < rSq) {
        p.awake = true;
        awakeParticles.push(p);
      }
    }
  }

  const eraseW = cellW * 1.05;
  const eraseH = cellH * 1.05;
  for (let i = 0; i < awakeParticles.length; i++) {
    const p = awakeParticles[i];
    ctx.clearRect(p.tx - eraseW / 2, p.ty - eraseH / 2, eraseW, eraseH);
  }

  for (let i = awakeParticles.length - 1; i >= 0; i--) {
    const p = awakeParticles[i];
    p.vx += (p.tx - p.x) * CONFIG.spring;
    p.vy += (p.ty - p.y) * CONFIG.spring;

    if (pointer.active) {
      const dx = p.x - pointer.x;
      const dy = p.y - pointer.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > 0.1 && distSq < rSq) {
        const dist = Math.sqrt(distSq);
        const force = (1 - dist / CONFIG.touchRadius) * CONFIG.touchForce;
        p.vx += (dx / dist) * force;
        p.vy += (dy / dist) * force;
      }
    }

    p.vx *= CONFIG.friction;
    p.vy *= CONFIG.friction;
    p.x += p.vx;
    p.y += p.vy;

    drawParticle(p, p.x, p.y);

    const atHome =
      Math.abs(p.tx - p.x) < 0.3 &&
      Math.abs(p.ty - p.y) < 0.3 &&
      Math.abs(p.vx) < 0.12 &&
      Math.abs(p.vy) < 0.12;

    if (atHome) {
      const dxP = p.tx - pointer.x;
      const dyP = p.ty - pointer.y;
      if (!pointer.active || dxP * dxP + dyP * dyP >= rSq) {
        p.x = p.tx;
        p.y = p.ty;
        p.vx = 0;
        p.vy = 0;
        p.awake = false;
        awakeParticles.splice(i, 1);
      }
    }
  }

  if (particles.length > 0 && modeBlend >= 1 && frameCount % 5 === 0) {
    const count = Math.min(10, particles.length);
    for (let k = 0; k < count; k++) {
      const p = particles[Math.floor(Math.random() * particles.length)];
      if (p.awake) continue;
      const shift = Math.random() > 0.5 ? 1 : -1;
      const altIdx = Math.max(1, Math.min(CONFIG.chars.length - 1, p.charIdx + shift));
      ctx.clearRect(p.tx - eraseW / 2, p.ty - eraseH / 2, eraseW, eraseH);
      ctx.fillStyle = p.bright ? "#ffffff" : getParticleColor(p, colorMode);
      ctx.fillText(p.bright ? "@" : CONFIG.chars[altIdx], p.tx, p.ty);
    }
  }
}

/* 7. POINTER, MODES, CLEAN VIEW & FILE EVENTS */
function setPointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = e.clientX - rect.left;
  pointer.y = e.clientY - rect.top;
}

function toggleCleanView(forceState) {
  const next = typeof forceState === "boolean"
    ? forceState
    : !document.body.classList.contains("clean-view");

  // Keep clean view inside the page. Avoid requestFullscreen because
  // mobile preview apps may reject fullscreen requests.
  document.body.classList.toggle("clean-view", next);

  if (topTag) topTag.classList.toggle("hidden", next);
  if (controls) controls.classList.toggle("hidden", next);
  if (caption) caption.classList.toggle("hidden", next);
  if (exitViewBtn) exitViewBtn.classList.toggle("show", next);
}

canvas.addEventListener("pointerdown", (e) => {
  const now = Date.now();
  if (now - lastTap < 280) {
    toggleCleanView();
  }
  lastTap = now;

  pointer.isDown = true;
  pointer.active = true;
  setPointerPos(e);
});

canvas.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch") {
    if (!pointer.isDown) return;
    setPointerPos(e);
    pointer.active = true;
  } else {
    setPointerPos(e);
    pointer.active = true;
    clearTimeout(mouseIdleTimer);
    mouseIdleTimer = setTimeout(() => {
      if (!pointer.isDown) pointer.active = false;
    }, 120);
  }
});

function releasePointer() {
  pointer.isDown = false;
  pointer.active = false;
  pointer.x = -999;
  pointer.y = -999;
}

window.addEventListener("pointerup", releasePointer);
window.addEventListener("pointercancel", releasePointer);
canvas.addEventListener("pointerleave", () => {
  if (!pointer.isDown) releasePointer();
});

modeBtn.addEventListener("click", () => {
  modeIndex = (modeIndex + 1) % MODES.length;
  const current = MODES[modeIndex];
  colorMode = current.id;
  modeBtn.textContent = current.label;
  modeBtn.dataset.mode = current.id;

  if (particles.length > 0) {
    bakeStaticLayer(true);
  }
});

modeBtn.dataset.mode = MODES[0].id;

fileInput.addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    const img = new Image();
    img.onload = () => buildPortrait(img);
    img.onerror = () => showMessage("Could not read image. Try another photo.");
    img.src = event.target.result;
  };
  reader.readAsDataURL(file);
  e.target.value = "";
});

replayBtn.addEventListener("click", () => {
  if (currentImg) buildPortrait(currentImg);
});

fullscreenBtn.addEventListener("click", () => toggleCleanView(true));
exitViewBtn.addEventListener("click", () => toggleCleanView(false));

let resizeTimer = null;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const widthChanged = Math.abs(window.innerWidth - viewW) > 10;
    const majorHeightChanged = Math.abs(window.innerHeight - viewH) > 100;
    if (currentImg && (widthChanged || majorHeightChanged)) {
      buildPortrait(currentImg);
    }
  }, 180);
});

const intro = document.getElementById("intro");
const openBtn = document.getElementById("openBtn");
let introOpened = false;
let starterReady = false;

openBtn.addEventListener("click", () => {
  introOpened = true;
  intro.classList.add("hide");
  setTimeout(() => { intro.style.display = "none"; }, 1000);
  if (starterReady && currentImg) buildPortrait(currentImg);
});

const starterImg = new Image();
starterImg.onload = () => {
  starterReady = true;
  currentImg = starterImg;
  if (introOpened) buildPortrait(starterImg);
};
starterImg.onerror = () => showMessage("Tap 'Photo' below to select a portrait");
starterImg.src = CONFIG.defaultPhoto;
