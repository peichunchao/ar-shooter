// ---------- 資料 ----------
// rate: 兩發間隔 ms；spread: 基礎散布 px；bloom: 連射時每發增加的散布；kick: 後座力
const GUNS = [
  { id: 'pistol', name: '手槍', mag: 12, dmg: 34, rate: 220, auto: false, pellets: 1, spread: 4, bloom: 5, kick: 7, reload: 1100, w: 0.6 },
  { id: 'smg', name: '衝鋒槍', mag: 30, dmg: 12, rate: 70, auto: true, pellets: 1, spread: 12, bloom: 3, kick: 4, reload: 1600, w: 0.8 },
  { id: 'rifle', name: '步槍', mag: 30, dmg: 28, rate: 110, auto: true, pellets: 1, spread: 5, bloom: 6, kick: 9, reload: 2000, w: 0.9 },
  { id: 'mg', name: '機關槍', mag: 100, dmg: 20, rate: 85, auto: true, pellets: 1, spread: 9, bloom: 2.5, kick: 7, reload: 3600, w: 1.1 },
  { id: 'shotgun', name: '散彈槍', mag: 6, dmg: 14, rate: 800, auto: false, pellets: 8, spread: 55, bloom: 0, kick: 22, reload: 2400, w: 1.1 },
];

// ---------- 狀態 ----------
const $ = (id) => document.getElementById(id);
const video = $('cam'), canvas = $('fx'), ctx = canvas.getContext('2d'), stage = $('stage');
let W = 0, H = 0, dpr = 1, rot = false;   // rot：裝置是直向（例如開了直向鎖定），介面轉 90° 以橫向呈現
let holes = [], floats = [];
let gun = GUNS[0], ammo = Object.fromEntries(GUNS.map((g) => [g.id, g.mag]));
let firing = false, triggerFresh = false, lastShot = 0, reloadUntil = 0, bloom = 0;
let shake = 0, flash = 0, hitMark = 0, kickAnim = 0;
let reloadGun = null;
let score = 0, kills = 0, running = false, audio = null, noiseBuf = null;

// ---------- 音效（Web Audio 合成）----------
function initAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audio = new AC();
  noiseBuf = audio.createBuffer(1, audio.sampleRate * 0.5, audio.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}
function noise(dur, freq, vol, type = 'lowpass') {
  if (!audio) return;
  const t = audio.currentTime, src = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
  src.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(audio.destination); src.start(t); src.stop(t + dur);
}
function thump(from, to, dur, vol) {
  if (!audio) return;
  const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
  o.type = 'triangle'; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(audio.destination); o.start(t); o.stop(t + dur);
}
const SFX = {
  pistol: () => { noise(0.12, 3200, 0.5); thump(220, 60, 0.1, 0.5); },
  smg: () => { noise(0.07, 4200, 0.35); thump(260, 90, 0.06, 0.3); },
  rifle: () => { noise(0.16, 2600, 0.55); thump(180, 45, 0.14, 0.6); },
  mg: () => { noise(0.13, 2300, 0.6); thump(160, 42, 0.12, 0.65); },
  shotgun: () => { noise(0.35, 1500, 0.8); thump(140, 35, 0.25, 0.8); },
  empty: () => noise(0.03, 5000, 0.2, 'highpass'),
  reload: () => { noise(0.04, 3000, 0.3, 'highpass'); setTimeout(() => noise(0.06, 1800, 0.35, 'bandpass'), 350); },
  kill: () => { thump(880, 1320, 0.12, 0.25); },
};

// ---------- 版面 ----------
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const sw = window.innerWidth, sh = window.innerHeight;
  rot = sh > sw;                                   // 遊戲永遠以橫向繪製
  W = rot ? sh : sw; H = rot ? sw : sh;
  stage.style.width = W + 'px'; stage.style.height = H + 'px';
  stage.style.transform = rot ? `translateX(${sw}px) rotate(90deg)` : '';
  document.documentElement.classList.toggle('rot', rot);
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
// ---------- 鏡頭轉動追蹤 ----------
// 把相機畫面縮小，拿畫面中央區塊與參考畫格比對，量出中央移動了幾個像素，換算成鏡頭轉了幾度。
// 彈孔記錄的是「世界中的方向」，每一格依目前鏡頭朝向重新投影，所以會停在射擊的位置。
const flowCanvas = document.createElement('canvas'), flowCtx = flowCanvas.getContext('2d', { willReadFrequently: true });
const FLOW_W = 256, FOV = (+new URLSearchParams(location.search).get('fov') || 63) * Math.PI / 180;   // 相機水平視角（估計值）
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mmul = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
let flowRef = null, flowRefC = null, flowShift = [0, 0], flowVel = [0, 0], lastFlowTime = -1;
let camM = I3, focal = 0;          // camM：世界 → 目前鏡頭；focal：以螢幕像素計的焦距
const getFocal = () => focal || Math.max(W, H) * 0.8;
function worldFromScreen(x, y) {
  const d = [x - W / 2, y - H / 2, getFocal()], m = camM;
  return [m[0] * d[0] + m[3] * d[1] + m[6] * d[2], m[1] * d[0] + m[4] * d[1] + m[7] * d[2], m[2] * d[0] + m[5] * d[1] + m[8] * d[2]];
}
function screenFromWorld(w) {
  const m = camM, z = m[6] * w[0] + m[7] * w[1] + m[8] * w[2];
  if (z <= 1e-6) return null;
  const f = getFocal();
  return [W / 2 + (f * (m[0] * w[0] + m[1] * w[1] + m[2] * w[2])) / z, H / 2 + (f * (m[3] * w[0] + m[4] * w[1] + m[5] * w[2])) / z];
}
function downsample4(src, w, h) {
  const cw = w >> 2, ch = h >> 2, out = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    let a = 0; const b = y * 4 * w + x * 4;
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) a += src[b + j * w + i];
    out[y * cw + x] = a >> 4;
  }
  return out;
}
// 在 (cx0,cy0)±R 內找讓「目前畫面中央視窗」與參考畫格最吻合的位移；回傳 [dx, dy, 是否可信]
function matchShift(cur, ref, w, h, cx0, cy0, R, step, win) {
  const wx0 = Math.round(w * (0.5 - win / 2)), wx1 = Math.round(w * (0.5 + win / 2)), wy0 = Math.round(h * (0.5 - win / 2)), wy1 = Math.round(h * (0.5 + win / 2));
  const n = R * 2 + 1, sad = new Float32Array(n * n);
  let best = Infinity, bi = R, bj = R, sum = 0, valid = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const dx = cx0 + i - R, dy = cy0 + j - R;
    const x0 = Math.max(wx0, dx), x1 = Math.min(wx1, w + dx), y0 = Math.max(wy0, dy), y1 = Math.min(wy1, h + dy);
    let acc = 0, cnt = 0;
    for (let y = y0; y < y1; y += step) {
      const rc = y * w, rr = (y - dy) * w - dx;
      for (let x = x0; x < x1; x += step) { const d = cur[rc + x] - ref[rr + x]; acc += d < 0 ? -d : d; cnt++; }
    }
    const v = cnt > 60 ? acc / cnt : -1;
    sad[j * n + i] = v;
    if (v >= 0) { sum += v; valid++; if (v < best) { best = v; bi = i; bj = j; } }
  }
  if (!valid) return [cx0, cy0, false];
  const mean = sum / valid, ok = mean - best > 0.1 * mean + 0.35;
  const sub = (l, c, r) => { if (l < 0 || r < 0) return 0; const den = l - 2 * c + r; return den > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den)) : 0; };
  const c = sad[bj * n + bi];
  const ox = bi > 0 && bi < n - 1 ? sub(sad[bj * n + bi - 1], c, sad[bj * n + bi + 1]) : 0;
  const oy = bj > 0 && bj < n - 1 ? sub(sad[(bj - 1) * n + bi], c, sad[(bj + 1) * n + bi]) : 0;
  return [cx0 + bi - R + ox, cy0 + bj - R + oy, ok];
}
// tFrame：這一格相機畫面的時間（與 performance.now() 同一時基），用來對齊陀螺儀讀數
function trackMotion(tFrame) {
  if (video.readyState < 2 || !video.videoWidth) return;
  const vw = video.videoWidth, vh = video.videoHeight, lw = rot ? vh : vw, lh = rot ? vw : vh;
  const fw = FLOW_W, fh = Math.round((FLOW_W * lh) / lw / 4) * 4, k = fw / lw;
  if (flowCanvas.width !== fw || flowCanvas.height !== fh) { flowCanvas.width = fw; flowCanvas.height = fh; flowRef = null; }
  if (rot) flowCtx.setTransform(0, -k, k, 0, 0, vw * k); else flowCtx.setTransform(k, 0, 0, k, 0, 0);
  flowCtx.drawImage(video, 0, 0);
  const px = flowCtx.getImageData(0, 0, fw, fh).data, cur = new Uint8Array(fw * fh);
  for (let i = 0; i < cur.length; i++) cur[i] = px[i * 4 + 1];
  const curC = downsample4(cur, fw, fh);
  const s = Math.max(W / fw, H / fh), fFlow = focalFlow || fw / 2 / Math.tan(FOV / 2);
  focal = fFlow * s;
  if (!flowRef || flowRef.length !== cur.length) { flowRef = cur; flowRefC = curC; flowShift = [0, 0]; flowVel = [0, 0]; return; }

  // 先在 1/4 解析度粗找（以等速預測為中心），再回到原解析度細找
  const px0 = flowShift[0] + flowVel[0], py0 = flowShift[1] + flowVel[1];
  const coarse = matchShift(curC, flowRefC, fw >> 2, fh >> 2, Math.round(px0 / 4), Math.round(py0 / 4), 5, 1, 0.6);
  let next;
  if (coarse[2]) {
    const fine = matchShift(cur, flowRef, fw, fh, Math.round(coarse[0] * 4), Math.round(coarse[1] * 4), 3, 2, 0.5);
    next = [fine[0], fine[1]];
  } else {
    next = [flowShift[0] + flowVel[0] * 0.8, flowShift[1] + flowVel[1] * 0.8];   // 畫面沒有紋理可比對：沿用上一格的速度並逐漸減速
  }
  flowVel = [next[0] - flowShift[0], next[1] - flowShift[1]];
  flowShift = next;

  // 中央位移 → 相對參考畫格的轉動（a：左右，b：上下）→ 目前鏡頭朝向
  const a = Math.atan(flowShift[0] / fFlow), b = Math.atan(flowShift[1] / fFlow);
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  visM = mmul(mmul([ca, 0, sa, 0, 1, 0, -sa, 0, ca], [1, 0, 0, 0, cb, sb, 0, -sb, cb]), visRef);
  if (Math.abs(flowShift[0]) > fw * 0.17 || Math.abs(flowShift[1]) > fh * 0.17) {   // 轉太遠就換新的參考畫格
    visRef = visM; flowRef = cur; flowRefC = curC; flowShift = [0, 0];
  }
  fuseGyro(tFrame, coarse[2] ? flowVel : null, fw);
}

// ---------- 射擊 ----------
function shoot(now) {
  if (now < reloadUntil) return;
  if (ammo[gun.id] <= 0) { if (triggerFresh) { SFX.empty(); reload(now); } return; }
  if (now - lastShot < gun.rate) return;
  if (!gun.auto && !triggerFresh) return;
  lastShot = now; ammo[gun.id]--;
  SFX[gun.id]();
  if (navigator.vibrate) navigator.vibrate(gun.kick > 15 ? 60 : 18);
  shake = Math.min(shake + gun.kick, 30); flash = 1; kickAnim = 1;

  const cx = W / 2, cy = H / 2, r = gun.spread + bloom;
  let anyHit = false;
  for (let i = 0; i < gun.pellets; i++) {
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r;
    const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d;
    const h = targetAt(x, y);
    if (h) { anyHit = true; hitTarget(h, x, y, now); } else addHole(x, y, now);
  }
  if (anyHit) hitMark = 1;
  bloom = Math.min(bloom + gun.bloom, 40);
  if (holes.length > 400) holes.splice(0, holes.length - 400);
  updateHud();
}
function reload(now) {
  if (now < reloadUntil || ammo[gun.id] === gun.mag) return;
  reloadUntil = now + gun.reload; reloadGun = gun; SFX.reload();
  updateHud();
}
function selectGun(i) {
  if (!GUNS[i] || GUNS[i] === gun) return;
  gun = GUNS[i]; reloadUntil = 0; reloadGun = null; bloom = 0; lastShot = 0;
  updateHud();
}

// ---------- HUD ----------
function updateHud() {
  $('score').textContent = score; $('kills').textContent = kills;
  $('gun-name').textContent = gun.name; $('mag').textContent = gun.mag;
  const reloading = performance.now() < reloadUntil;
  $('ammo').textContent = reloading ? '換彈中' : ammo[gun.id];
  $('ammo').style.fontSize = reloading ? '22px' : '';
  $('ammo').classList.toggle('low', !reloading && ammo[gun.id] <= gun.mag * 0.25);
  [...$('weapons').children].forEach((b, i) => b.classList.toggle('on', GUNS[i] === gun));
}

// ---------- 繪圖 ----------
// ---------- 彈孔 ----------
// 預先畫好幾種彈痕貼圖：焦黑暈、崩裂的淺色缺口、放射狀裂紋、不規則的深色孔洞
const HOLE_LIFE = 6000, DECAL_PX = 96, DECALS = [];
function makeDecal(seed) {
  let r = seed * 9301 + 49297; const rnd = () => ((r = (r * 9301 + 49297) % 233280) / 233280);
  const c = document.createElement('canvas'); c.width = c.height = DECAL_PX;
  const g = c.getContext('2d'), m = DECAL_PX / 2; g.translate(m, m);
  const blob = (r0, jit, n) => { g.beginPath(); for (let i = 0; i < n; i++) { const a = (i / n) * 6.283, rr = r0 * (1 + (rnd() - 0.5) * jit); i ? g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); } g.closePath(); };
  let gr = g.createRadialGradient(0, 0, 6, 0, 0, 40);                       // 焦黑暈
  gr.addColorStop(0, 'rgba(0,0,0,.5)'); gr.addColorStop(0.5, 'rgba(0,0,0,.18)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 40, 0, 7); g.fill();
  g.strokeStyle = 'rgba(15,15,15,.75)'; g.lineCap = 'round';                // 裂紋
  for (let i = 0, n = 5 + Math.floor(rnd() * 4); i < n; i++) {
    let a = rnd() * 6.283, d = 12; const end = 22 + rnd() * 20;
    g.lineWidth = 1.6; g.beginPath(); g.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    while (d < end) { d += 4 + rnd() * 5; a += (rnd() - 0.5) * 0.5; g.lineTo(Math.cos(a) * d, Math.sin(a) * d); }
    g.stroke();
    if (rnd() < 0.5) { const a2 = a + (rnd() < 0.5 ? 0.7 : -0.7); g.lineWidth = 1; g.beginPath(); g.moveTo(Math.cos(a) * d * 0.7, Math.sin(a) * d * 0.7); g.lineTo(Math.cos(a2) * (d * 0.7 + 8), Math.sin(a2) * (d * 0.7 + 8)); g.stroke(); }
  }
  blob(19, 0.45, 13);                                                       // 崩裂缺口（露出淺色底材）
  gr = g.createRadialGradient(-3, -3, 4, 0, 0, 22); gr.addColorStop(0, 'rgba(120,115,108,.95)'); gr.addColorStop(1, 'rgba(214,208,198,.9)');
  g.fillStyle = gr; g.fill(); g.strokeStyle = 'rgba(40,36,32,.55)'; g.lineWidth = 1; g.stroke();
  for (let i = 0; i < 7; i++) { const a = rnd() * 6.283, d = 22 + rnd() * 14; g.fillStyle = 'rgba(225,220,210,.8)'; g.fillRect(Math.cos(a) * d, Math.sin(a) * d, 1.5 + rnd() * 2, 1.5 + rnd() * 2); }   // 碎屑
  blob(9.5, 0.3, 11);                                                       // 孔洞
  gr = g.createRadialGradient(2, 2, 1, 0, 0, 11); gr.addColorStop(0, '#000'); gr.addColorStop(1, '#17120e');
  g.fillStyle = gr; g.fill();
  g.strokeStyle = 'rgba(255,255,255,.3)'; g.lineWidth = 1.2; g.beginPath(); g.arc(0, 0, 10, 0.4, 1.9); g.stroke();   // 邊緣反光
  return c;
}
for (let i = 1; i <= 6; i++) DECALS.push(makeDecal(i));
function addHole(x, y, now) {
  holes.push({ w: worldFromScreen(x, y), born: now, img: DECALS[Math.floor(Math.random() * DECALS.length)], ang: Math.random() * 6.283, size: 30 + Math.random() * 10 });
}
function drawHoles(now) {
  holes = holes.filter((h) => now - h.born < HOLE_LIFE);
  for (const h of holes) {
    const p = screenFromWorld(h.w);
    if (!p || p[0] < -30 || p[0] > W + 30 || p[1] < -30 || p[1] > H + 30) continue;
    const age = now - h.born;
    ctx.save(); ctx.translate(p[0], p[1]);
    ctx.globalAlpha = Math.min(1, (HOLE_LIFE - age) / 900);
    ctx.rotate(h.ang); ctx.drawImage(h.img, -h.size / 2, -h.size / 2, h.size, h.size);
    if (age < 260) {                                                        // 命中瞬間的火花與塵煙
      const t = age / 260;
      ctx.globalAlpha = (1 - t) * 0.55; ctx.fillStyle = '#d9d2c4'; ctx.beginPath(); ctx.arc(0, 0, 7 + t * 20, 0, 7); ctx.fill();
      ctx.globalAlpha = 1 - t; ctx.strokeStyle = '#ffd98a'; ctx.lineWidth = 1.5; ctx.beginPath();
      for (let i = 0; i < 6; i++) { const a = i * 1.047 + h.ang, r0 = 6 + t * 18, r1 = r0 + 7 * (1 - t); ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1); }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}
function drawFloats(now) {
  floats = floats.filter((f) => now - f.born < 800);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const f of floats) {
    const p = (now - f.born) / 800;
    ctx.globalAlpha = 1 - p; ctx.font = `800 ${f.big ? 30 : 15}px sans-serif`;
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.7)';
    ctx.strokeText(f.text, f.x, f.y - p * 50); ctx.fillStyle = f.color; ctx.fillText(f.text, f.x, f.y - p * 50);
  }
  ctx.globalAlpha = 1;
}
function drawCrosshair(aimed) {
  const cx = W / 2, cy = H / 2, gap = 7 + (gun.spread + bloom) * 0.6, len = 11;
  ctx.strokeStyle = aimed ? '#ff4d4d' : '#7dff9c'; ctx.lineWidth = 2.5; ctx.lineCap = 'round';
  ctx.shadowColor = '#000'; ctx.shadowBlur = 3;
  ctx.beginPath();
  ctx.moveTo(cx - gap - len, cy); ctx.lineTo(cx - gap, cy); ctx.moveTo(cx + gap, cy); ctx.lineTo(cx + gap + len, cy);
  ctx.moveTo(cx, cy - gap - len); ctx.lineTo(cx, cy - gap); ctx.moveTo(cx, cy + gap); ctx.lineTo(cx, cy + gap + len);
  ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(cx, cy, 1.6, 0, 7); ctx.fill();
  if (hitMark > 0) {
    ctx.globalAlpha = hitMark; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    const a = 9, b = 19; ctx.beginPath();
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) { ctx.moveTo(cx + sx * a, cy + sy * a); ctx.lineTo(cx + sx * b, cy + sy * b); }
    ctx.stroke(); ctx.globalAlpha = 1;
  }
  ctx.shadowBlur = 0;
}
// ---------- 第一人稱持槍模型 ----------
// 每把槍由「側面輪廓 × 厚度」的稜柱組成，經透視投影後由遠到近繪製。
// 輪廓座標：x 沿槍管（槍口在 x = L）、y 向下；hw 為半寬；off 為左右偏移（右為正）。
const R = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const METAL = '#59626d', DARK = '#23272d', BLACK = '#15181c', STEEL = '#a3acb6', STEEL_D = '#7d858e';
const WOOD = '#8a5326', WOOD_D = '#6b3f1b', POLY = '#5d6350', GLOVE = '#2a2f35', SLEEVE = '#4d5a3c';
const MODELS = {
  pistol: { L: 100, gx: 18, k: 0.0027, pos: [0.115, -0.1, 0.36], grip: 'pistol', parts: [
    [BLACK, 5.5, [[8, 12], [36, 12], [27, 64], [-3, 64], [2, 30]]],
    [DARK, 5.5, [[4, 6], [96, 6], [96, 11], [60, 14], [6, 14]]],
    [METAL, 6.5, R(0, -10, 100, 17)],
    [BLACK, 1.2, R(91, -13, 5, 3)], [BLACK, 1.6, R(3, -13, 6, 3), -4], [BLACK, 1.6, R(3, -13, 6, 3), 4],
  ] },
  smg: { L: 150, gx: 35, k: 0.0027, pos: [0.125, -0.1, 0.32], grip: 120, parts: [
    [BLACK, 1.3, R(-45, -6, 67, 3), -6], [BLACK, 1.3, R(-45, -6, 67, 3), 6], [BLACK, 7.5, R(-49, -8, 4, 30)],
    [DARK, 4, [[60, 11], [77, 11], [73, 74], [56, 74]]],
    [BLACK, 5.5, [[26, 11], [45, 11], [38, 50], [19, 50]]],
    [DARK, 3, R(112, -3, 38, 6)], [METAL, 7, R(108, -8, 30, 15)], [METAL, 7.5, R(20, -11, 90, 23)],
    [BLACK, 1.6, R(26, -16, 8, 5), -4], [BLACK, 1.6, R(26, -16, 8, 5), 4], [BLACK, 1.2, R(100, -17, 4, 6)],
    [BLACK, 5, [[114, 7], [126, 7], [124, 34], [113, 34]]],
  ] },
  rifle: { L: 240, gx: 74, k: 0.0027, pos: [0.125, -0.1, 0.3], grip: 172, parts: [
    [POLY, 6, [[62, -9], [0, -8], [-6, 26], [10, 26], [28, 10], [62, 10]]],
    [DARK, 4.5, [[100, 11], [124, 11], [140, 64], [116, 72]]],
    [BLACK, 5.5, [[66, 11], [84, 11], [76, 50], [57, 50]]],
    [DARK, 3, R(205, -3, 35, 6)], [BLACK, 4.5, R(228, -5.5, 12, 11)],
    [POLY, 9, R(140, -10, 68, 19)], [METAL, 7.5, R(60, -12, 82, 24)], [BLACK, 4, R(64, -16, 76, 4)],
    [BLACK, 1.6, [[70, -16], [84, -16], [82, -24], [72, -24]], -4], [BLACK, 1.6, [[70, -16], [84, -16], [82, -24], [72, -24]], 4],
    [BLACK, 1.5, [[196, -10], [206, -10], [203, -25], [199, -25]]],
  ] },
  mg: { L: 270, gx: 74, k: 0.0027, pos: [0.125, -0.1, 0.3], grip: 180, parts: [
    [POLY, 6.5, [[62, -10], [0, -9], [-6, 28], [10, 28], [28, 11], [62, 11]]],
    ['#3f4a33', 10, R(102, 13, 38, 30)], [DARK, 10.5, R(100, 11, 42, 4)],                    // 彈藥箱
    [BLACK, 5.5, [[66, 12], [84, 12], [76, 52], [57, 52]]],
    [DARK, 3.4, R(150, -4, 120, 8)], [BLACK, 5, R(256, -6.5, 14, 13)],                       // 重型槍管、槍口
    [POLY, 8, R(150, -10, 62, 18)],                                                          // 護木
    [BLACK, 1.5, R(214, 6, 44, 3), -6], [BLACK, 1.5, R(214, 6, 44, 3), 6],                   // 收起的兩腳架
    [METAL, 8.5, R(60, -14, 92, 27)], [DARK, 7, R(64, -18, 84, 4)],                          // 機匣、上蓋
    [BLACK, 1.6, R(96, -30, 3, 12), 0], [BLACK, 1.6, R(134, -30, 3, 12), 0], [BLACK, 2, R(94, -32, 46, 3)],   // 提把
    [BLACK, 1.6, R(68, -24, 8, 6), -4], [BLACK, 1.6, R(68, -24, 8, 6), 4],
    [BLACK, 1.5, [[206, -10], [216, -10], [213, -26], [209, -26]]],
  ] },
  shotgun: { L: 230, gx: 66, k: 0.0027, pos: [0.125, -0.1, 0.3], grip: 170, parts: [
    [WOOD, 6.5, [[56, -9], [-8, -3], [-14, 28], [2, 28], [26, 13], [44, 22], [56, 12]]],
    [DARK, 4, R(118, 1, 98, 8)], [METAL, 4.5, R(118, -9, 112, 8)],
    [WOOD, 8.5, R(142, -2, 56, 15)], [METAL, 7.5, R(54, -11, 66, 23)],
    ['#d8b24a', 1.2, R(223, -12, 3, 3)],
  ] },
};
const v3 = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  norm: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
// 稜柱：頂點為 [沿槍管, 向下, 向右]
function prism(color, hw, pts, off = 0) {
  const a = pts.map((p) => [p[0], p[1], off + hw]), b = pts.map((p) => [p[0], p[1], off - hw]);
  const faces = [a, b];
  for (let i = 0; i < pts.length; i++) { const j = (i + 1) % pts.length; faces.push([a[i], a[j], b[j], b[i]]); }
  return { color, faces };
}
// 兩點之間的方柱（手臂用）
function beam(color, p0, p1, w, h) {
  const d = v3.norm(v3.sub(p1, p0)), s = v3.norm(v3.cross(d, [0, 1, 0])), t = v3.cross(d, s);
  const c = (p, i, j) => v3.add(v3.add(p, v3.mul(s, i * w / 2)), v3.mul(t, j * h / 2));
  const A = [c(p0, -1, -1), c(p0, 1, -1), c(p0, 1, 1), c(p0, -1, 1)], B = [c(p1, -1, -1), c(p1, 1, -1), c(p1, 1, 1), c(p1, -1, 1)];
  const faces = [A, B];
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; faces.push([A[i], A[j], B[j], B[i]]); }
  return { color, faces };
}
function buildModel(m) {
  const g = m.gx, solids = m.parts.map((p) => prism(...p));
  // 右手握住握把，前臂往畫面右下延伸
  solids.push(prism(GLOVE, 9.5, [[g - 15, 17], [g + 17, 17], [g + 13, 47], [g - 19, 47]], 1));
  solids.push(prism(GLOVE, 4, [[g - 6, 2], [g + 22, 4], [g + 22, 12], [g - 6, 14]], -8));          // 拇指
  solids.push(beam(GLOVE, [g - 10, 34, 3], [g - 42, 58, 22], 21, 19));
  solids.push(beam(SLEEVE, [g - 38, 55, 20], [g - 190, 165, 110], 27, 25));
  if (m.grip === 'pistol') {                                                                      // 左手托在握把下方
    solids.push(prism(GLOVE, 9, [[g - 12, 34], [g + 20, 30], [g + 16, 62], [g - 16, 64]], -7));
    solids.push(beam(GLOVE, [g - 8, 52, -10], [g - 40, 72, -40], 21, 19));
    solids.push(beam(SLEEVE, [g - 36, 70, -37], [g - 190, 170, -190], 27, 25));
  } else {                                                                                        // 左手托住護木
    const h = m.grip;
    solids.push(prism(GLOVE, 12.5, [[h - 18, 6], [h + 16, 6], [h + 14, 18], [h - 16, 20]]));
    solids.push(prism(GLOVE, 3, [[h - 14, -8], [h + 12, -8], [h + 12, 8], [h - 14, 8]], -11.5));  // 手指扣住側面
    solids.push(beam(GLOVE, [h - 6, 18, -4], [h - 44, 38, -34], 21, 19));
    solids.push(beam(SLEEVE, [h - 40, 36, -31], [h - 260, 150, -200], 27, 25));
  }
  return solids;
}
for (const m of Object.values(MODELS)) m.solids = buildModel(m);

const rgbCache = {};
function lit(hex, i) {
  const c = rgbCache[hex] || (rgbCache[hex] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)));
  return `rgb(${c.map((x) => Math.min(255, Math.round(x * i))).join(',')})`;
}
const LIGHT = v3.norm([-0.45, 0.8, -0.4]), NEAR = 0.05;
function drawGun(now) {
  const u = Math.min(W, H), m = MODELS[gun.id], reloading = now < reloadUntil;
  const down = reloading ? Math.min(1, Math.min(now - (reloadUntil - gun.reload), reloadUntil - now) / 250) : 0;
  const kick = kickAnim * Math.min(2, gun.kick / 9);
  const pitch = 0.05 + kick * 0.07 - down * 0.45, yaw = 0.085, roll = down * 0.5;
  const px = m.pos[0] + Math.sin(now / 1100) * 0.0015, py = m.pos[1] + Math.sin(now / 700) * 0.0015 - down * 0.2, pz = m.pos[2] - kick * 0.022;
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cyw = Math.cos(yaw), syw = Math.sin(yaw), cr = Math.cos(roll), sr = Math.sin(roll);
  const toCam = (p) => {
    let x = p[2] * m.k, y = -p[1] * m.k, z = (p[0] - m.gx) * m.k;
    [x, y] = [x * cr - y * sr, x * sr + y * cr];
    [y, z] = [y * cp + z * sp, -y * sp + z * cp];
    [x, z] = [x * cyw - z * syw, x * syw + z * cyw];
    return [x + px, y + py, z + pz];
  };
  const f = u * 1.05, offY = Math.max(0, H / 2 - u * 0.52) * 0.5;        // 直向時把槍往下移到畫面底部
  const proj = (p) => [W / 2 + (f * p[0]) / p[2], H / 2 - (f * p[1]) / p[2] + offY];

  const out = [];
  for (const s of m.solids) {
    const faces = s.faces.map((fc) => fc.map(toCam));
    let n = 0; const cen = [0, 0, 0];
    for (const fc of faces) for (const p of fc) { cen[0] += p[0]; cen[1] += p[1]; cen[2] += p[2]; n++; }
    cen[0] /= n; cen[1] /= n; cen[2] /= n;
    for (const fc of faces) {
      let nx = 0, ny = 0, nz = 0; const fcen = [0, 0, 0];
      for (let i = 0; i < fc.length; i++) {                              // Newell 法求面法線
        const a = fc[i], b = fc[(i + 1) % fc.length];
        nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]);
        fcen[0] += a[0] / fc.length; fcen[1] += a[1] / fc.length; fcen[2] += a[2] / fc.length;
      }
      let nrm = v3.norm([nx, ny, nz]);
      if (v3.dot(nrm, v3.sub(fcen, cen)) < 0) nrm = v3.mul(nrm, -1);     // 朝外
      if (v3.dot(nrm, fcen) >= 0) continue;                              // 背對鏡頭
      const clipped = [];                                                // 裁切近平面
      for (let i = 0; i < fc.length; i++) {
        const a = fc[i], b = fc[(i + 1) % fc.length], ain = a[2] >= NEAR, bin = b[2] >= NEAR;
        if (ain) clipped.push(a);
        if (ain !== bin) { const t = (NEAR - a[2]) / (b[2] - a[2]); clipped.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]); }
      }
      if (clipped.length < 3) continue;
      out.push({ z: fcen[2], pts: clipped.map(proj), fill: lit(s.color, 0.5 + 0.6 * Math.max(0, v3.dot(nrm, LIGHT))) });
    }
  }
  out.sort((a, b) => b.z - a.z);
  ctx.lineJoin = 'round'; ctx.lineWidth = 0.8;
  for (const o of out) {
    ctx.beginPath(); o.pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath();
    ctx.fillStyle = o.fill; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.4)'; ctx.stroke();
  }
  if (flash > 0 && !reloading) {
    const [tx, ty] = proj(toCam([m.L + 6, -1, 0])), r = u * 0.085 * (0.6 + flash) * gun.w;
    const g = ctx.createRadialGradient(tx, ty, 0, tx, ty, r);
    g.addColorStop(0, `rgba(255,250,210,${flash})`); g.addColorStop(0.4, `rgba(255,170,40,${flash * 0.8})`); g.addColorStop(1, 'rgba(255,120,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(tx, ty, r, 0, 7); ctx.fill();
  }
}

// ---------- 陀螺儀融合 ----------
// 陀螺儀直接量出鏡頭朝向，不受畫面紋理影響；畫面比對只用來自動校正三件事：
// 相機焦距（視角）、相機影像相對感測器的延遲、以及螢幕軸向（萬一裝置回報的方向與預期不同）。
const LAGS = [0, 30, 60, 90, 120, 160], LAG_PARAM = +new URLSearchParams(location.search).get('lag') || 0;
const QS = [[1, 0, 0, 1], [1, 0, 0, -1], [-1, 0, 0, 1], [-1, 0, 0, -1], [0, 1, 1, 0], [0, -1, 1, 0], [0, 1, -1, 0], [0, -1, -1, 0]];
const mT = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
let gyroBuf = [], cal = LAGS.map(() => ({ prev: null, S: 0, B: [0, 0, 0, 0], V: 0 }));
let gyroP = I3, gyroLag = LAG_PARAM || 80, gyroCal = false, visM = I3, visRef = I3, camKey = 'vis', camO = I3, focalFlow = 0, trackInfo = '';
function onOrient(e) {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  const d = Math.PI / 180, cZ = Math.cos(e.alpha * d), sZ = Math.sin(e.alpha * d), cX = Math.cos(e.beta * d), sX = Math.sin(e.beta * d), cY = Math.cos(e.gamma * d), sY = Math.sin(e.gamma * d);
  // 裝置座標 → 世界座標（W3C 規格：R = Rz(alpha)·Rx(beta)·Ry(gamma)）
  const R = [cZ * cY - sZ * sX * sY, -cX * sZ, cY * sZ * sX + cZ * sY, cY * sZ + cZ * sX * sY, cZ * cX, sZ * sY - cZ * cY * sX, -cX * sY, sX, cX * cY];
  // 遊戲畫面的右、下、前三個方向在裝置座標中的位置；介面自轉（rot）時等同裝置逆時針轉 90°
  const A = (rot ? 90 : (screen.orientation?.angle ?? window.orientation ?? 90)) * d, ca = Math.cos(A), sa = Math.sin(A);
  const col = (x, y, z) => [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z];
  const ex = col(ca, -sa, 0), ey = col(-sa, -ca, 0), ez = col(0, 0, -1);
  gyroBuf.push({ t: performance.now(), m: [...ex, ...ey, ...ez] });           // 世界 → 鏡頭
  if (gyroBuf.length > 90) gyroBuf.shift();
}
function gyroAt(t) {
  const n = gyroBuf.length; if (t >= gyroBuf[n - 1].t) return gyroBuf[n - 1].m;
  for (let i = n - 2; i >= 0; i--) if (gyroBuf[i].t <= t) {
    const a = gyroBuf[i], b = gyroBuf[i + 1], k = (t - a.t) / Math.max(1e-3, b.t - a.t);
    return a.m.map((v, j) => v + (b.m[j] - v) * k);
  }
  return gyroBuf[0].m;
}
function setCam(src, key) {                                                    // 換追蹤來源時保持畫面上的東西不跳動
  if (key !== camKey) { camO = mmul(mT(src), camM); camKey = key; }
  camM = mmul(src, camO);
}
// vis：這一格畫面比對量到的中央位移（比對畫面的像素），不可信時為 null
function fuseGyro(now, vis, fw) {
  if (!gyroBuf.length || performance.now() - gyroBuf[gyroBuf.length - 1].t > 400) {
    for (const c of cal) c.prev = null;
    setCam(visM, 'vis'); trackInfo = '追蹤：畫面比對'; return;
  }
  let best = null, keep = null;
  LAGS.forEach((L, i) => {
    const c = cal[i], g = gyroAt(now - L);
    if (c.prev && vis) {
      const D = mmul(g, mT(c.prev)), tx = D[2] / D[8], ty = D[5] / D[8], m2 = tx * tx + ty * ty;
      if (m2 > 4e-6 && m2 < 0.04) {
        const k = 0.9992; c.S = c.S * k + m2; c.V = c.V * k + vis[0] * vis[0] + vis[1] * vis[1];
        c.B = [c.B[0] * k + vis[0] * tx, c.B[1] * k + vis[0] * ty, c.B[2] * k + vis[1] * tx, c.B[3] * k + vis[1] * ty];
      }
    }
    c.prev = g;
    if (c.S < 0.004 || c.V <= 0) return;
    // 找最能解釋「畫面位移 = 焦距 × Q × 陀螺儀轉動」的軸向 Q（正常應為單位矩陣）
    let q = 0, tr = c.B[0] + c.B[3];
    for (let j = 1; j < 8; j++) { const t = QS[j][0] * c.B[0] + QS[j][1] * c.B[1] + QS[j][2] * c.B[2] + QS[j][3] * c.B[3]; if (t > tr * 1.08 && t > 0) { q = j; tr = t; } }
    const r2 = tr > 0 ? (tr * tr) / (c.S * c.V) : 0;
    const cand = { r2, q, f: (tr / c.S) * 0.96, L };                          // 0.96：扣掉比對視窗與正切非線性造成的系統性高估
    if (!best || r2 > best.r2) best = cand;
    if (!keep || Math.abs(L - gyroLag) < Math.abs(keep.L - gyroLag)) keep = cand;
    if (window.__cal) window.__cal[L] = [q, +r2.toFixed(3), Math.round(cand.f), +c.S.toFixed(4)];
  });
  if (best && keep && best.r2 < keep.r2 + 0.03) best = keep;                    // 差距不明顯就維持目前的延遲估計
  if (best && best.r2 > 0.6) {
    const Q = QS[best.q], dq = Q[0] * Q[3] - Q[1] * Q[2];
    gyroP = [dq * Q[0], dq * Q[1], 0, dq * Q[2], dq * Q[3], 0, 0, 0, dq];
    const f = Math.max(fw / 2 / Math.tan(1.05), Math.min(fw / 2 / Math.tan(0.3), best.f));     // 視角限制在 34°–120°
    focalFlow = focalFlow && gyroCal ? focalFlow + (f - focalFlow) * 0.05 : f;
    if (!LAG_PARAM) gyroLag += (best.L - gyroLag) * 0.05;
    gyroCal = true;
  }
  setCam(mmul(gyroP, gyroAt(now - gyroLag)), 'gyro' + gyroP.join());
  trackInfo = gyroCal ? `追蹤：陀螺儀　視角 ${Math.round((2 * Math.atan(fw / 2 / focalFlow) * 180) / Math.PI)}°　延遲 ${Math.round(gyroLag)}ms` : '追蹤：陀螺儀（校正中，請左右上下轉動手機）';
}
async function enableGyro() {
  try {
    if (typeof DeviceOrientationEvent === 'undefined') return;
    if (typeof DeviceOrientationEvent.requestPermission === 'function' && (await DeviceOrientationEvent.requestPermission()) !== 'granted') return;   // iPhone 會跳出詢問
    addEventListener('deviceorientation', onOrient);
  } catch (e) { console.warn('陀螺儀無法使用', e); }
}

// ---------- 虛擬標靶 ----------
// 標靶記錄的是世界中的方向，和彈孔一樣會停在場景的固定位置；命中與否是純幾何計算。
const MAX_TARGETS = 3;
const CENTER_TEST = location.search.includes('centertest');   // 自動測試用：標靶出現在準星附近
const SPREAD_A = CENTER_TEST ? 0.03 : 0.8, SPREAD_B = CENTER_TEST ? 0.03 : 0.3;
let targetsOn = true, vts = [], shards = [], nextSpawn = 0;
function camFromWorld(w) {
  const m = camM;
  return [m[0] * w[0] + m[1] * w[1] + m[2] * w[2], m[3] * w[0] + m[4] * w[1] + m[5] * w[2], m[6] * w[0] + m[7] * w[1] + m[8] * w[2]];
}
function spawnTarget(now) {
  for (let tries = 0; tries < 20; tries++) {
    const a = (Math.random() * 2 - 1) * SPREAD_A, b = (Math.random() * 2 - 1) * SPREAD_B;          // 以目前視線為中心，左右 ±46°、上下 ±17°
    const dc = [Math.sin(a) * Math.cos(b), Math.sin(b), Math.cos(a) * Math.cos(b)];
    if (!CENTER_TEST && dc[2] > Math.cos(0.2)) continue;                                                  // 不要直接出現在準星上
    const m = camM, dir = [m[0] * dc[0] + m[3] * dc[1] + m[6] * dc[2], m[1] * dc[0] + m[4] * dc[1] + m[7] * dc[2], m[2] * dc[0] + m[5] * dc[1] + m[8] * dc[2]];
    if (!CENTER_TEST && vts.some((t) => v3.dot(t.dir, dir) > Math.cos(0.24))) continue;                   // 與其他標靶保持距離
    vts.push({ dir, rad: 0.045 + Math.random() * 0.04, hp: 100, born: now, life: 9000 + Math.random() * 4000, hitAt: 0, marks: [] });
    return;
  }
}
function updateTargets(now) {
  if (!targetsOn) return;
  vts = vts.filter((t) => now - t.born < t.life);
  if (vts.length < MAX_TARGETS && now > nextSpawn) { spawnTarget(now); nextSpawn = now + 700; }
}
// 螢幕上的一點打中哪個標靶；frac 為離靶心的比例（0 = 正中，1 = 邊緣）
function targetAt(x, y) {
  if (!targetsOn) return null;
  const r = v3.norm(worldFromScreen(x, y)); let best = null;
  for (const t of vts) {
    const frac = Math.acos(Math.max(-1, Math.min(1, v3.dot(r, t.dir)))) / t.rad;
    if (frac < 1 && (!best || frac < best.frac)) best = { t, frac };
  }
  return best;
}
function hitTarget(h, x, y, now) {
  const t = h.t, bull = h.frac < 0.22, mult = bull ? 3 : h.frac < 0.55 ? 1.6 : 1, d = Math.round(gun.dmg * mult);
  const p = screenFromWorld(t.dir), rpx = getFocal() * Math.tan(t.rad);
  if (p) t.marks.push([(x - p[0]) / rpx, (y - p[1]) / rpx]);
  t.hp -= d; t.hitAt = now; score += d;
  floats.push({ x, y, text: String(d), born: now, color: bull ? '#ffd23f' : '#fff' });
  noise(0.035, 5500, 0.22, 'highpass');
  if (t.hp > 0) return;
  const left = 1 - (now - t.born) / t.life, bonus = 50 + Math.round(50 * left) + Math.round(((0.085 - t.rad) / 0.04) * 30);   // 越快、靶越小加分越多
  score += bonus; kills++;
  if (p) floats.push({ x: p[0], y: p[1], text: `+${bonus}`, born: now, color: '#ffd23f', big: true });
  vts.splice(vts.indexOf(t), 1); shards.push({ dir: t.dir, rad: t.rad, born: now }); nextSpawn = now + 500;
  SFX.kill(); if (navigator.vibrate) navigator.vibrate([30, 40, 60]);
  const el = document.createElement('div'); el.textContent = `${gun.name} ▸ 標靶 +${bonus}`;
  $('feed').prepend(el); setTimeout(() => el.remove(), 3500);
  while ($('feed').children.length > 5) $('feed').lastChild.remove();
}
const RINGS = [[1, '#f4f1ea'], [0.78, '#d7332e'], [0.55, '#f4f1ea'], [0.38, '#d7332e'], [0.22, '#ffd23f']];
function drawTargets(now) {
  if (!targetsOn) return;
  const f = getFocal();
  for (const t of vts) {
    const p = screenFromWorld(t.dir), age = now - t.born, left = 1 - age / t.life;
    const rpx = f * Math.tan(t.rad) * Math.min(1, age / 180) * Math.min(1, (t.life - age) / 250);
    if (p && p[0] > -rpx && p[0] < W + rpx && p[1] > -rpx && p[1] < H + rpx) {
      ctx.save(); ctx.translate(p[0], p[1]);
      ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(0, 0, rpx * 1.06, 0, 7); ctx.fill();
      ctx.shadowColor = 'transparent';
      for (const [k, col] of RINGS) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(0, 0, rpx * k, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#111'; for (const mk of t.marks) { ctx.beginPath(); ctx.arc(mk[0] * rpx, mk[1] * rpx, Math.max(1.5, rpx * 0.06), 0, 7); ctx.fill(); }
      if (now - t.hitAt < 90) { ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.beginPath(); ctx.arc(0, 0, rpx * 1.06, 0, 7); ctx.fill(); }
      ctx.strokeStyle = left > 0.5 ? '#5dff8a' : left > 0.25 ? '#ffd23f' : '#ff4d4d'; ctx.lineWidth = 3; ctx.lineCap = 'round';   // 剩餘時間
      ctx.beginPath(); ctx.arc(0, 0, rpx * 1.06 + 6, -Math.PI / 2, -Math.PI / 2 + 6.283 * left); ctx.stroke();
      if (t.hp < 100) {                                                                    // 耐久
        const bw = rpx * 1.6; ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(-bw / 2, rpx * 1.06 + 13, bw, 4);
        ctx.fillStyle = '#ffd23f'; ctx.fillRect(-bw / 2, rpx * 1.06 + 13, (bw * Math.max(0, t.hp)) / 100, 4);
      }
      ctx.restore();
    } else {                                                                               // 不在畫面內：在邊緣畫箭頭指引
      const c = camFromWorld(t.dir); let dx = c[0], dy = c[1]; const l = Math.hypot(dx, dy);
      if (l < 1e-6) { dx = 1; dy = 0; } else { dx /= l; dy /= l; }
      const k = Math.min((W / 2 - 34) / Math.max(1e-6, Math.abs(dx)), (H / 2 - 34) / Math.max(1e-6, Math.abs(dy)));
      ctx.save(); ctx.translate(W / 2 + dx * k, H / 2 + dy * k); ctx.rotate(Math.atan2(dy, dx));
      ctx.globalAlpha = 0.6 + 0.4 * Math.sin(now / 150); ctx.fillStyle = '#ffd23f'; ctx.strokeStyle = 'rgba(0,0,0,.7)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(14, 0); ctx.lineTo(-8, -11); ctx.lineTo(-3, 0); ctx.lineTo(-8, 11); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }
  shards = shards.filter((s) => now - s.born < 380);                                        // 擊破的碎片
  for (const s of shards) {
    const p = screenFromWorld(s.dir); if (!p) continue;
    const t = (now - s.born) / 380, rpx = f * Math.tan(s.rad);
    ctx.save(); ctx.translate(p[0], p[1]); ctx.globalAlpha = 1 - t;
    for (let i = 0; i < 9; i++) {
      const a = i * 0.698 + 0.3, d = rpx * (0.4 + t * 1.6);
      ctx.save(); ctx.translate(Math.cos(a) * d, Math.sin(a) * d + t * t * 30); ctx.rotate(a + t * 4);
      ctx.fillStyle = i % 2 ? '#d7332e' : '#f4f1ea'; ctx.fillRect(-rpx * 0.22, -rpx * 0.14, rpx * 0.44, rpx * 0.28); ctx.restore();
    }
    ctx.restore();
  }
}
function setTargets(on) {
  targetsOn = on; if (!on) { vts = []; shards = []; }
  const b = $('targets-toggle'); b.textContent = on ? '標靶：開' : '標靶：關'; b.classList.toggle('off', !on);
}

// ---------- 主迴圈 ----------
// 支援時用 requestVideoFrameCallback 取得每格相機畫面的精確時間，讓陀螺儀讀數對得準
const useRVFC = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
function onVideoFrame(now, meta) {
  if (running) trackMotion(meta.captureTime || meta.expectedDisplayTime || now);
  video.requestVideoFrameCallback(onVideoFrame);
}
let prev = 0;
function frame(now) {
  if (!running) return;
  const dt = Math.min(50, now - prev); prev = now;
  if (!useRVFC) { if (video.currentTime !== lastFlowTime) { lastFlowTime = video.currentTime; trackMotion(performance.now()); } }
  updateTargets(now);
  if (firing) shoot(now);
  triggerFresh = false;

  bloom = Math.max(0, bloom - dt * 0.05);
  shake *= Math.pow(0.86, dt / 16); flash = Math.max(0, flash - dt / 70);
  hitMark = Math.max(0, hitMark - dt / 220); kickAnim = Math.max(0, kickAnim - dt / 120);
  const sx = (Math.random() - 0.5) * shake, sy = -shake * 0.5 + (Math.random() - 0.5) * shake * 0.5;
  video.style.transform = `translate(${(rot ? -sy : sx).toFixed(1)}px,${(rot ? sx : sy).toFixed(1)}px) scale(1.05)`;

  const aimed = targetAt(W / 2, H / 2);

  ctx.clearRect(0, 0, W, H);
  ctx.save(); ctx.translate(sx, sy);
  drawHoles(now); drawTargets(now); drawFloats(now);
  ctx.restore();
  drawGun(now); drawCrosshair(aimed);
  if ($('track-info').textContent !== trackInfo) $('track-info').textContent = trackInfo;
  if (reloadGun && now >= reloadUntil) { ammo[reloadGun.id] = reloadGun.mag; reloadGun = null; updateHud(); }
  requestAnimationFrame(frame);
}

// ---------- 啟動 ----------
async function start() {
  const btn = $('start-btn'), status = $('status');
  btn.disabled = true; status.style.color = '#cfe'; status.textContent = '正在開啟相機…';
  const gyroReady = enableGyro();   // 必須在點擊當下呼叫，iPhone 才會跳出授權詢問
  initAudio(); if (audio && audio.state === 'suspended') audio.resume();
  // Android：進全螢幕並鎖定橫向；不支援的瀏覽器（如 iPhone Safari）改由介面自行轉向
  document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: 'Insecure' });
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    video.srcObject = stream; await video.play();
  } catch (e) {
    status.style.color = '';
    status.textContent = e.name === 'NotAllowedError' ? '相機權限被拒絕。\n請到瀏覽器的網站設定允許相機後重新整理。'
      : e.name === 'Insecure' ? '這個瀏覽器無法使用相機。\n請用 HTTPS 網址，並以 Safari 或 Chrome 開啟（不要用 App 內建瀏覽器）。'
      : e.name === 'NotFoundError' ? '找不到相機裝置。' : `無法開啟相機：${e.message || e.name}`;
    btn.disabled = false; return;
  }
  await gyroReady;
  $('start').remove(); $('hud').hidden = false;
  resize(); updateHud(); running = true; if (useRVFC) video.requestVideoFrameCallback(onVideoFrame); prev = performance.now(); requestAnimationFrame(frame);
}

function bind() {
  GUNS.forEach((g, i) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = g.name;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); selectGun(i); });
    $('weapons').append(b);
  });
  const fire = $('fire');
  const down = (e) => { e.preventDefault(); firing = true; triggerFresh = true; fire.classList.add('down'); };
  const up = () => { firing = false; fire.classList.remove('down'); };
  fire.addEventListener('pointerdown', (e) => { fire.setPointerCapture?.(e.pointerId); down(e); });
  fire.addEventListener('pointerup', up); fire.addEventListener('pointercancel', up); fire.addEventListener('lostpointercapture', up);
  $('reload').addEventListener('pointerdown', (e) => { e.preventDefault(); reload(performance.now()); });
  $('targets-toggle').addEventListener('pointerdown', (e) => { e.preventDefault(); setTargets(!targetsOn); });
  $('start-btn').addEventListener('click', start);
  // 桌機測試用：空白鍵開火、1–4 切槍、R 換彈
  addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) { firing = true; triggerFresh = true; }
    else if (e.key >= '1' && e.key <= '5') selectGun(+e.key - 1);
    else if (e.key === 'r' || e.key === 'R') reload(performance.now());
    else if (e.key === 't' || e.key === 'T') setTargets(!targetsOn);
  });
  addEventListener('keyup', (e) => { if (e.code === 'Space') firing = false; });
  addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 200));
  addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('visibilitychange', () => { firing = false; });
}
bind(); resize();
