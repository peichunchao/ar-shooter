import { FilesetResolver, ObjectDetector } from './vendor/vision_bundle.mjs';

// ---------- 資料 ----------
const ZH = {
  person: '人', bicycle: '腳踏車', car: '汽車', motorcycle: '機車', airplane: '飛機', bus: '公車', train: '火車',
  truck: '卡車', boat: '船', 'traffic light': '紅綠燈', 'fire hydrant': '消防栓', 'stop sign': '停止標誌',
  'parking meter': '停車計費器', bench: '長椅', bird: '鳥', cat: '貓', dog: '狗', horse: '馬', sheep: '羊', cow: '牛',
  elephant: '大象', bear: '熊', zebra: '斑馬', giraffe: '長頸鹿', backpack: '背包', umbrella: '雨傘', handbag: '手提包',
  tie: '領帶', suitcase: '行李箱', frisbee: '飛盤', skis: '滑雪板', snowboard: '單板滑雪板', 'sports ball': '球',
  kite: '風箏', 'baseball bat': '球棒', 'baseball glove': '棒球手套', skateboard: '滑板', surfboard: '衝浪板',
  'tennis racket': '網球拍', bottle: '瓶子', 'wine glass': '酒杯', cup: '杯子', fork: '叉子', knife: '刀子',
  spoon: '湯匙', bowl: '碗', banana: '香蕉', apple: '蘋果', sandwich: '三明治', orange: '柳橙', broccoli: '花椰菜',
  carrot: '紅蘿蔔', 'hot dog': '熱狗', pizza: '披薩', donut: '甜甜圈', cake: '蛋糕', chair: '椅子', couch: '沙發',
  'potted plant': '盆栽', bed: '床', 'dining table': '餐桌', toilet: '馬桶', tv: '電視', laptop: '筆電', mouse: '滑鼠',
  remote: '遙控器', keyboard: '鍵盤', 'cell phone': '手機', microwave: '微波爐', oven: '烤箱', toaster: '烤麵包機',
  sink: '水槽', refrigerator: '冰箱', book: '書', clock: '時鐘', vase: '花瓶', scissors: '剪刀', 'teddy bear': '泰迪熊',
  'hair drier': '吹風機', toothbrush: '牙刷',
};
const ANIMALS = new Set(['bird', 'cat', 'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe']);
const VEHICLES = new Set(['bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat']);
const pointsFor = (c) => (c === 'person' ? 100 : ANIMALS.has(c) ? 150 : VEHICLES.has(c) ? 120 : 50);

// rate: 兩發間隔 ms；spread: 基礎散布 px；bloom: 連射時每發增加的散布；kick: 後座力
const GUNS = [
  { id: 'pistol', name: '手槍', mag: 12, dmg: 34, rate: 220, auto: false, pellets: 1, spread: 4, bloom: 5, kick: 7, reload: 1100, len: 0.55, w: 0.6 },
  { id: 'deagle', name: '沙漠之鷹', mag: 7, dmg: 55, rate: 380, auto: false, pellets: 1, spread: 5, bloom: 14, kick: 17, reload: 1500, len: 0.6, w: 1 },
  { id: 'smg', name: '衝鋒槍', mag: 30, dmg: 12, rate: 70, auto: true, pellets: 1, spread: 12, bloom: 3, kick: 4, reload: 1600, len: 0.75, w: 0.8 },
  { id: 'rifle', name: '步槍', mag: 30, dmg: 28, rate: 110, auto: true, pellets: 1, spread: 5, bloom: 6, kick: 9, reload: 2000, len: 1, w: 0.9 },
  { id: 'ak47', name: 'AK-47', mag: 30, dmg: 36, rate: 100, auto: true, pellets: 1, spread: 6, bloom: 8, kick: 12, reload: 2300, len: 1, w: 1 },
  { id: 'shotgun', name: '霰彈槍', mag: 6, dmg: 14, rate: 800, auto: false, pellets: 8, spread: 55, bloom: 0, kick: 22, reload: 2400, len: 0.95, w: 1.1 },
];

// ---------- 狀態 ----------
const $ = (id) => document.getElementById(id);
const video = $('cam'), canvas = $('fx'), ctx = canvas.getContext('2d'), stage = $('stage');
const DEBUG = new URLSearchParams(location.search).has('debug');   // 網址加 ?debug 可顯示辨識框
const detCanvas = document.createElement('canvas'), detCtx = detCanvas.getContext('2d', { willReadFrequently: false });
let W = 0, H = 0, dpr = 1, rot = false;   // rot：裝置是直向（例如開了直向鎖定），介面轉 90° 以橫向呈現
let detector = null, lastDetect = 0, lastVideoTime = -1;
let targets = [], nextId = 1;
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
  deagle: () => { noise(0.22, 2200, 0.75); thump(170, 40, 0.18, 0.8); },
  ak47: () => { noise(0.18, 2000, 0.65); thump(150, 40, 0.16, 0.7); },
  smg: () => { noise(0.07, 4200, 0.35); thump(260, 90, 0.06, 0.3); },
  rifle: () => { noise(0.16, 2600, 0.55); thump(180, 45, 0.14, 0.6); },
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
// 把相機畫面縮小（必要時轉正）後交給辨識模型，回傳是否成功
function grabFrame() {
  const vw = video.videoWidth, vh = video.videoHeight, k = Math.min(1, 640 / Math.max(vw, vh));
  const dw = Math.round((rot ? vh : vw) * k), dh = Math.round((rot ? vw : vh) * k);
  if (detCanvas.width !== dw || detCanvas.height !== dh) { detCanvas.width = dw; detCanvas.height = dh; }
  if (rot) detCtx.setTransform(0, -k, k, 0, 0, vw * k); else detCtx.setTransform(k, 0, 0, k, 0, 0);
  detCtx.drawImage(video, 0, 0);
}
// ---------- 鏡頭轉動追蹤 ----------
// 把相機畫面縮小，拿畫面中央區塊與參考畫格比對，量出中央移動了幾個像素，換算成鏡頭轉了幾度。
// 彈孔記錄的是「世界中的方向」，每一格依目前鏡頭朝向重新投影，所以會停在射擊的位置。
const flowCanvas = document.createElement('canvas'), flowCtx = flowCanvas.getContext('2d', { willReadFrequently: true });
const FLOW_W = 256, FOV = (+new URLSearchParams(location.search).get('fov') || 63) * Math.PI / 180;   // 相機水平視角（估計值）
const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const mmul = (a, b) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]; return o; };
let flowRef = null, flowRefC = null, flowShift = [0, 0], flowVel = [0, 0], lastFlowTime = -1;
let camM = I3, camRef = I3, focal = 0;          // camM：世界 → 目前鏡頭；focal：以螢幕像素計的焦距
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
function trackMotion() {
  if (video.readyState < 2 || !video.videoWidth || video.currentTime === lastFlowTime) return;
  lastFlowTime = video.currentTime;
  const vw = video.videoWidth, vh = video.videoHeight, lw = rot ? vh : vw, lh = rot ? vw : vh;
  const fw = FLOW_W, fh = Math.round((FLOW_W * lh) / lw / 4) * 4, k = fw / lw;
  if (flowCanvas.width !== fw || flowCanvas.height !== fh) { flowCanvas.width = fw; flowCanvas.height = fh; flowRef = null; }
  if (rot) flowCtx.setTransform(0, -k, k, 0, 0, vw * k); else flowCtx.setTransform(k, 0, 0, k, 0, 0);
  flowCtx.drawImage(video, 0, 0);
  const px = flowCtx.getImageData(0, 0, fw, fh).data, cur = new Uint8Array(fw * fh);
  for (let i = 0; i < cur.length; i++) cur[i] = px[i * 4 + 1];
  const curC = downsample4(cur, fw, fh);
  const s = Math.max(W / fw, H / fh), fFlow = fw / 2 / Math.tan(FOV / 2);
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
  for (const t of targets) { t.box.x += flowVel[0] * s; t.box.y += flowVel[1] * s; }   // 兩次辨識之間，目標框也跟著鏡頭移動
  flowShift = next;

  // 中央位移 → 相對參考畫格的轉動（a：左右，b：上下）→ 目前鏡頭朝向
  const a = Math.atan(flowShift[0] / fFlow), b = Math.atan(flowShift[1] / fFlow);
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  camM = mmul(mmul([ca, 0, sa, 0, 1, 0, -sa, 0, ca], [1, 0, 0, 0, cb, sb, 0, -sb, cb]), camRef);
  if (Math.abs(flowShift[0]) > fw * 0.17 || Math.abs(flowShift[1]) > fh * 0.17) {   // 轉太遠就換新的參考畫格
    camRef = camM; flowRef = cur; flowRefC = curC; flowShift = [0, 0];
  }
}

// 辨識畫面座標 → 遊戲畫面座標（對應 object-fit: cover）
function videoToScreen(b) {
  const vw = detCanvas.width, vh = detCanvas.height;
  const s = Math.max(W / vw, H / vh), ox = (W - vw * s) / 2, oy = (H - vh * s) / 2;
  return { x: b.originX * s + ox, y: b.originY * s + oy, w: b.width * s, h: b.height * s };
}

// ---------- 辨識與追蹤 ----------
function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}
function updateTargets(dets, now) {
  const used = new Set();
  for (const d of dets) {
    const cat = d.categories[0];
    if (!cat || !d.boundingBox) continue;
    const box = videoToScreen(d.boundingBox);
    let best = null, bestScore = 0.2;
    for (const t of targets) {
      if (used.has(t) || t.cls !== cat.categoryName) continue;
      const s = iou(t.box, box);
      if (s > bestScore) { best = t; bestScore = s; }
    }
    if (best) {
      const k = 0.55;
      for (const p of ['x', 'y', 'w', 'h']) best.box[p] += (box[p] - best.box[p]) * k;
      best.seen = now; used.add(best);
    } else {
      const t = { id: nextId++, cls: cat.categoryName, name: ZH[cat.categoryName] || cat.categoryName, box, hp: 100, seen: now, deadUntil: 0 };
      targets.push(t); used.add(t);
    }
  }
  targets = targets.filter((t) => now - t.seen < 900);
}
function detect(now) {
  if (!detector || video.readyState < 2 || !video.videoWidth) return;
  if (video.currentTime === lastVideoTime || now - lastDetect < 60) return;
  lastVideoTime = video.currentTime; lastDetect = now;
  try { grabFrame(); updateTargets(detector.detectForVideo(detCanvas, now).detections, now); } catch (e) { console.warn(e); }
}
function targetAt(x, y, now) {
  let hit = null;
  for (const t of targets) {
    const b = t.box;
    if (now < t.deadUntil || x < b.x || x > b.x + b.w || y < b.y || y > b.y + b.h) continue;
    if (!hit || b.w * b.h < hit.box.w * hit.box.h) hit = t; // 重疊時取較小（較前景）的
  }
  return hit;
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
    const t = targetAt(x, y, now);
    if (t) { anyHit = true; damage(t, gun.dmg, x, y, now); }
    addHole(x, y, now);
  }
  if (anyHit) hitMark = 1;
  bloom = Math.min(bloom + gun.bloom, 40);
  if (holes.length > 400) holes.splice(0, holes.length - 400);
  updateHud();
}
function damage(t, dmg, x, y, now) {
  if (now < t.deadUntil) return;
  t.hp -= dmg;
  floats.push({ x, y, text: String(dmg), born: now, color: '#fff' });
  if (t.hp <= 0) {
    const pts = pointsFor(t.cls);
    score += pts; kills++;
    t.deadUntil = now + 4000; t.hp = 100;
    floats.push({ x: t.box.x + t.box.w / 2, y: t.box.y + t.box.h / 2, text: `+${pts}`, born: now, color: '#ffd23f', big: true });
    SFX.kill();
    if (navigator.vibrate) navigator.vibrate([30, 40, 60]);
    const el = document.createElement('div');
    el.textContent = `${gun.name} ▸ ${t.name}`;
    $('feed').prepend(el); setTimeout(() => el.remove(), 3500);
    while ($('feed').children.length > 5) $('feed').lastChild.remove();
  }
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
function drawTargets(now, aimed) {
  for (const t of targets) {
    const b = t.box, dead = now < t.deadUntil, on = t === aimed;
    const c = dead ? 'rgba(160,160,160,.7)' : on ? '#ff4d4d' : 'rgba(120,255,160,.8)';
    const L = Math.min(18, b.w / 4, b.h / 4);
    ctx.strokeStyle = c; ctx.lineWidth = on ? 3 : 2; ctx.beginPath();
    for (const [x, y, sx, sy] of [[b.x, b.y, 1, 1], [b.x + b.w, b.y, -1, 1], [b.x, b.y + b.h, 1, -1], [b.x + b.w, b.y + b.h, -1, -1]]) {
      ctx.moveTo(x + sx * L, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * L);
    }
    ctx.stroke();
    ctx.font = '600 12px sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
    const label = dead ? `${t.name}（已擊倒）` : t.name;
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(b.x, b.y - 26, ctx.measureText(label).width + 8, 18);
    ctx.fillStyle = c; ctx.fillText(label, b.x + 4, b.y - 10);
    if (!dead) {
      const bw = Math.max(b.w, 60);
      ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(b.x, b.y - 7, bw, 5);
      ctx.fillStyle = t.hp > 50 ? '#5dff8a' : t.hp > 25 ? '#ffd23f' : '#ff4d4d';
      ctx.fillRect(b.x, b.y - 7, bw * Math.max(t.hp, 0) / 100, 5);
    }
  }
}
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
  deagle: { L: 120, gx: 20, k: 0.0028, pos: [0.115, -0.1, 0.36], grip: 'pistol', parts: [
    [BLACK, 6.5, [[6, 14], [38, 14], [30, 72], [-4, 72], [0, 34]]],
    [STEEL_D, 6.5, [[2, 6], [120, 6], [120, 12], [66, 17], [4, 17]]],
    [STEEL, 7.5, R(0, -12, 62, 19)],
    [STEEL, 6.5, [[62, -12], [120, -9], [120, 6], [62, 7]]],
    [STEEL_D, 3, R(62, -15, 56, 3)],
    [BLACK, 1.3, R(111, -19, 5, 4)], [BLACK, 1.8, R(3, -16, 7, 4), -4.5], [BLACK, 1.8, R(3, -16, 7, 4), 4.5],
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
  ak47: { L: 250, gx: 78, k: 0.0027, pos: [0.125, -0.1, 0.3], grip: 170, parts: [
    [WOOD, 6, [[62, -8], [0, -2], [-8, 26], [6, 28], [30, 10], [62, 8]]],
    [DARK, 4.5, [[112, 11], [136, 11], [150, 34], [160, 56], [168, 78], [144, 86], [138, 60], [128, 36]]],
    [WOOD_D, 5.5, [[70, 11], [88, 11], [80, 48], [62, 48]]],
    [DARK, 3, R(200, -3, 50, 6)], [DARK, 3, R(150, -13, 64, 5)], [BLACK, 4, R(207, -13, 9, 16)],
    [BLACK, 4, R(226, -5, 11, 8)], [BLACK, 1.5, [[228, -5], [236, -5], [234, -23], [230, -23]]],
    [WOOD, 8.5, R(142, -2, 58, 13)], [WOOD, 6.5, R(146, -15, 50, 8)],
    [METAL, 7, R(60, -11, 84, 22)], [DARK, 6, R(64, -14, 76, 4)], [BLACK, 4, R(138, -19, 9, 5)],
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

// ---------- 主迴圈 ----------
let prev = 0;
function frame(now) {
  if (!running) return;
  const dt = Math.min(50, now - prev); prev = now;
  trackMotion(); detect(now);
  if (firing) shoot(now);
  triggerFresh = false;

  bloom = Math.max(0, bloom - dt * 0.05);
  shake *= Math.pow(0.86, dt / 16); flash = Math.max(0, flash - dt / 70);
  hitMark = Math.max(0, hitMark - dt / 220); kickAnim = Math.max(0, kickAnim - dt / 120);
  const sx = (Math.random() - 0.5) * shake, sy = -shake * 0.5 + (Math.random() - 0.5) * shake * 0.5;
  video.style.transform = `translate(${(rot ? -sy : sx).toFixed(1)}px,${(rot ? sx : sy).toFixed(1)}px) scale(1.05)`;

  const aimed = targetAt(W / 2, H / 2, now);

  ctx.clearRect(0, 0, W, H);
  ctx.save(); ctx.translate(sx, sy);
  if (DEBUG) drawTargets(now, aimed);
  drawHoles(now); drawFloats(now);
  ctx.restore();
  drawGun(now); drawCrosshair(DEBUG ? aimed : null);
  if (reloadGun && now >= reloadUntil) { ammo[reloadGun.id] = reloadGun.mag; reloadGun = null; updateHud(); }
  requestAnimationFrame(frame);
}

// ---------- 啟動 ----------
async function loadDetector() {
  const fileset = await FilesetResolver.forVisionTasks('./vendor/wasm');
  const make = (delegate) => ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: './models/efficientdet_lite0.tflite', delegate },
    runningMode: 'VIDEO', scoreThreshold: 0.35, maxResults: 12,
  });
  try { return await make('GPU'); } catch (e) { console.warn('GPU 失敗，改用 CPU', e); return make('CPU'); }
}
async function start() {
  const btn = $('start-btn'), status = $('status');
  btn.disabled = true; status.style.color = '#cfe'; status.textContent = '正在開啟相機…';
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
  status.textContent = '正在載入辨識模型（約 16 MB，第一次較久）…';
  try { detector = await loadDetector(); } catch (e) {
    console.error(e); status.style.color = '';
    status.textContent = '辨識模型載入失敗，請檢查網路後重新整理。'; btn.disabled = false; return;
  }
  $('start').remove(); $('hud').hidden = false;
  resize(); updateHud(); running = true; prev = performance.now(); requestAnimationFrame(frame);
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
  $('start-btn').addEventListener('click', start);
  // 桌機測試用：空白鍵開火、1–4 切槍、R 換彈
  addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !e.repeat) { firing = true; triggerFresh = true; }
    else if (e.key >= '1' && e.key <= '6') selectGun(+e.key - 1);
    else if (e.key === 'r' || e.key === 'R') reload(performance.now());
  });
  addEventListener('keyup', (e) => { if (e.code === 'Space') firing = false; });
  addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 200));
  addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('visibilitychange', () => { firing = false; });
}
bind(); resize();
