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
const video = $('cam'), canvas = $('fx'), ctx = canvas.getContext('2d');
let W = 0, H = 0, dpr = 1;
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
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
// 影片像素座標 → 螢幕座標（對應 object-fit: cover）
function videoToScreen(b) {
  const vw = video.videoWidth, vh = video.videoHeight;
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
  try { updateTargets(detector.detectForVideo(video, now).detections, now); } catch (e) { console.warn(e); }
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
    if (t) {
      anyHit = true;
      holes.push({ t, u: (x - t.box.x) / t.box.w, v: (y - t.box.y) / t.box.h, born: now, life: 2500 });
      damage(t, gun.dmg, x, y, now);
    } else {
      holes.push({ x, y, born: now, life: 1100 });
    }
  }
  if (anyHit) hitMark = 1;
  bloom = Math.min(bloom + gun.bloom, 40);
  if (holes.length > 150) holes.splice(0, holes.length - 150);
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
  gun = GUNS[i]; reloadUntil = 0; reloadGun = null; bloom = 0; lastShot = performance.now() + 150 - gun.rate; // 切槍小延遲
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
function drawHoles(now) {
  holes = holes.filter((h) => now - h.born < h.life && (!h.t || targets.includes(h.t)));
  for (const h of holes) {
    const a = Math.min(1, (h.life - (now - h.born)) / 400);
    const x = h.t ? h.t.box.x + h.u * h.t.box.w : h.x, y = h.t ? h.t.box.y + h.v * h.t.box.h : h.y;
    ctx.globalAlpha = a;
    ctx.fillStyle = h.t ? 'rgba(255,90,60,.9)' : 'rgba(255,255,255,.35)';
    ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#0a0a0a'; ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 7); ctx.fill();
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
// 槍枝以側面輪廓繪製：局部座標中槍口朝 +x、槍身上緣朝 -y，槍口在 (L, 0)
const METAL = '#4b535d', DARK = '#1c2025', EDGE = 'rgba(255,255,255,.28)', WOOD = '#7a4a22', WOOD_D = '#4e2d12', POLY = '#555a48';
function poly(pts, fill, stroke = EDGE) {
  ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
  ctx.fillStyle = fill; ctx.fill(); if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 0.8; ctx.stroke(); }
}
const box = (x, y, w, h, fill, stroke) => poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], fill, stroke);
function shade(y0, y1, base) { // 上亮下暗的金屬漸層
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#9aa4af'); g.addColorStop(0.3, base); g.addColorStop(1, DARK); return g;
}
function lines(x0, x1, step, y0, y1, color = 'rgba(0,0,0,.55)') {
  ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.beginPath();
  for (let x = x0; x <= x1; x += step) { ctx.moveTo(x, y0); ctx.lineTo(x, y1); } ctx.stroke();
}
function guard(x, y, w, h) { // 扳機護弓與扳機
  ctx.strokeStyle = DARK; ctx.lineWidth = 2.4; ctx.beginPath();
  ctx.moveTo(x, y); ctx.quadraticCurveTo(x + w * 0.1, y + h * 1.3, x + w * 0.6, y + h); ctx.lineTo(x + w, y); ctx.stroke();
  ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(x + w * 0.45, y); ctx.quadraticCurveTo(x + w * 0.55, y + h * 0.5, x + w * 0.42, y + h * 0.75); ctx.stroke();
}
const GUN_ART = {
  pistol: { L: 100, size: 0.6, draw() {
    poly([[8, 12], [36, 12], [27, 64], [-3, 64], [2, 30]], shade(12, 64, '#383d44'));      // 握把
    lines(6, 26, 5, 24, 58, 'rgba(255,255,255,.08)');
    box(-1, 62, 30, 5, DARK);                                                                // 彈匣底板
    guard(34, 13, 24, 15);
    poly([[4, 6], [96, 6], [96, 11], [60, 14], [6, 14]], '#33383f');                          // 槍身下框
    box(0, -10, 100, 17, shade(-10, 7, METAL));                                              // 滑套
    lines(6, 22, 3.2, -8, 5);                                                                // 滑套防滑紋
    box(46, -7, 26, 8, DARK, null);                                                          // 拋殼口
    box(92, -13, 4, 3, DARK, null); box(3, -13, 6, 3, DARK, null);                           // 準星、照門
    box(97, -4, 3, 7, '#000', null);                                                         // 槍口
  } },
  deagle: { L: 120, size: 0.72, draw() {
    const STEEL = '#8d96a0';
    poly([[6, 14], [38, 14], [30, 72], [-4, 72], [0, 34]], shade(14, 72, '#2a2d31'));       // 握把
    lines(6, 28, 5, 28, 66, 'rgba(255,255,255,.08)');
    box(-3, 70, 34, 5, DARK);                                                                // 彈匣底板
    guard(38, 15, 26, 16);
    poly([[2, 6], [120, 6], [120, 12], [66, 17], [4, 17]], shade(6, 17, '#6f7780'));         // 槍身下框（延伸到槍口）
    box(0, -12, 62, 19, shade(-12, 7, STEEL));                                               // 滑套後段
    lines(6, 24, 3.2, -10, 5);                                                               // 防滑紋
    poly([[62, -12], [120, -9], [120, 6], [62, 7]], shade(-12, 7, STEEL));                   // 固定式重型槍管
    box(62, -15, 56, 3, '#6f7780');                                                          // 槍管上方導軌
    lines(66, 114, 6, -15, -12, 'rgba(0,0,0,.4)');
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(62, -12); ctx.lineTo(62, 7); ctx.moveTo(66, -2); ctx.lineTo(118, -1); ctx.stroke();
    ctx.fillStyle = DARK; ctx.beginPath(); ctx.arc(30, 10, 2.5, 0, 7); ctx.fill();           // 保險
    box(112, -19, 4, 4, DARK, null); box(3, -16, 7, 4, DARK, null);                          // 準星、照門
    box(117, -6, 3, 9, '#000', null);                                                        // 槍口
  } },
  ak47: { L: 250, size: 1.22, draw() {
    poly([[62, -8], [0, -2], [-8, 26], [6, 28], [30, 10], [62, 8]], shade(-8, 28, WOOD));    // 木槍托
    ctx.strokeStyle = WOOD_D; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(4, 6); ctx.lineTo(54, -1); ctx.stroke();
    box(-10, -2, 4, 30, '#1a1a1a');                                                          // 托底板
    ctx.beginPath(); ctx.moveTo(112, 11); ctx.lineTo(136, 11);                               // 香蕉形彎彈匣
    ctx.quadraticCurveTo(156, 40, 168, 78); ctx.lineTo(144, 86); ctx.quadraticCurveTo(134, 46, 112, 11); ctx.closePath();
    ctx.fillStyle = shade(11, 86, '#3a3f45'); ctx.fill(); ctx.strokeStyle = EDGE; ctx.lineWidth = 0.8; ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.12)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(126, 26); ctx.lineTo(146, 22); ctx.moveTo(136, 48); ctx.lineTo(157, 43); ctx.moveTo(142, 68); ctx.lineTo(164, 62); ctx.stroke();
    poly([[70, 11], [88, 11], [80, 48], [62, 48]], shade(11, 48, WOOD));                     // 木握把
    guard(88, 12, 22, 13);
    box(200, -3, 50, 6, shade(-3, 3, '#5a626c'));                                            // 槍管
    poly([[241, -5], [250, -3], [250, 4], [241, 5]], '#33383f');                             // 斜切槍口
    box(150, -13, 64, 5, shade(-13, -8, '#5a626c'));                                         // 導氣管
    poly([[207, -13], [216, -13], [216, 3], [207, 3]], '#33383f');                           // 導氣箍
    poly([[226, -3], [237, -3], [235, -23], [229, -23]], DARK);                              // 準星座
    box(142, -2, 58, 13, shade(-2, 11, WOOD)); lines(150, 194, 22, 1, 8, WOOD_D);            // 下護木
    box(146, -15, 50, 8, shade(-15, -7, WOOD));                                              // 上護木
    box(60, -11, 84, 22, shade(-11, 11, METAL));                                             // 機匣
    box(64, -14, 76, 4, '#33383f');                                                          // 防塵蓋
    box(104, -6, 24, 6, DARK, null); box(128, -5, 9, 3, '#9aa4af', null);                    // 拋殼口、拉柄
    ctx.strokeStyle = '#1c2025'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(74, 2); ctx.lineTo(100, 6); ctx.stroke(); // 快慢機
    box(138, -19, 9, 5, DARK, null);                                                         // 表尺
    box(247, -3, 3, 6, '#000', null);
  } },
  smg: { L: 150, size: 0.8, draw() {
    ctx.strokeStyle = '#1b1d20'; ctx.lineWidth = 4; ctx.lineJoin = 'round';                  // 折疊槍托
    ctx.beginPath(); ctx.moveTo(22, -5); ctx.lineTo(-45, -5); ctx.lineTo(-45, 22); ctx.lineTo(-38, 22); ctx.moveTo(-45, 6); ctx.lineTo(22, 6); ctx.stroke();
    poly([[60, 11], [77, 11], [73, 74], [56, 74]], shade(11, 74, '#383d44'));                // 直彈匣
    box(55, 72, 20, 4, DARK);
    poly([[26, 11], [45, 11], [38, 50], [19, 50]], shade(11, 50, '#383d44'));                // 握把
    guard(44, 12, 16, 13);
    box(112, -3, 38, 6, shade(-3, 3, '#5a626c'));                                            // 槍管
    box(108, -8, 30, 15, shade(-8, 7, METAL));                                               // 散熱護套
    for (let x = 113; x < 136; x += 7) { ctx.fillStyle = '#000'; ctx.beginPath(); ctx.arc(x, -1, 2, 0, 7); ctx.fill(); }
    box(20, -11, 90, 23, shade(-11, 12, METAL));                                             // 機匣
    box(60, -7, 24, 7, DARK, null);                                                          // 拋殼口
    box(88, -5, 12, 3, '#555b63', null);                                                     // 拉柄
    box(26, -16, 8, 5, DARK, null); box(100, -17, 4, 6, DARK, null);                         // 照門、準星
    poly([[114, 7], [126, 7], [124, 34], [113, 34]], shade(7, 34, '#383d44'));               // 前握把
    box(147, -3, 3, 6, '#000', null);
  } },
  rifle: { L: 240, size: 1.2, draw() {
    poly([[62, -9], [0, -8], [-6, 26], [10, 26], [28, 10], [62, 10]], shade(-9, 26, POLY));  // 槍托
    box(-8, -8, 4, 34, DARK);
    poly([[100, 11], [124, 11], [140, 64], [116, 72]], shade(11, 72, '#383d44'));            // 彎彈匣
    ctx.strokeStyle = 'rgba(255,255,255,.1)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(106, 24); ctx.lineTo(128, 22); ctx.moveTo(112, 46); ctx.lineTo(134, 42); ctx.stroke();
    poly([[66, 11], [84, 11], [76, 50], [57, 50]], shade(11, 50, '#383d44'));                // 握把
    guard(83, 12, 17, 13);
    box(205, -3, 35, 6, shade(-3, 3, '#5a626c'));                                            // 槍管
    box(228, -5.5, 12, 11, shade(-5, 6, '#383d44')); lines(231, 237, 3, -5, 5);              // 槍口制退器
    box(140, -10, 68, 19, shade(-10, 9, POLY));                                              // 護木
    for (let x = 148; x < 202; x += 11) box(x, -3, 7, 3.5, '#0a0b0c', null);                 // 散熱孔
    box(60, -12, 82, 24, shade(-12, 12, METAL));                                             // 機匣
    box(98, -7, 26, 7, DARK, null); box(126, -5, 9, 3, '#555b63', null);                     // 拋殼口、拉柄
    box(64, -16, 76, 4, '#1a1c1f'); lines(68, 138, 5, -16, -12, 'rgba(255,255,255,.12)');    // 上導軌
    poly([[70, -16], [84, -16], [82, -24], [72, -24]], DARK);                                // 照門
    poly([[196, -10], [206, -10], [203, -25], [199, -25]], DARK);                            // 準星座
    box(237, -3, 3, 6, '#000', null);
  } },
  shotgun: { L: 230, size: 1.15, draw() {
    poly([[56, -9], [-8, -3], [-14, 28], [2, 28], [26, 13], [44, 22], [56, 12]], shade(-9, 28, WOOD)); // 木槍托
    ctx.strokeStyle = WOOD_D; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(-4, 4); ctx.lineTo(46, -3); ctx.moveTo(-6, 16); ctx.lineTo(24, 8); ctx.stroke();
    box(-16, -3, 5, 31, '#1a1a1a');                                                          // 托底板
    guard(62, 12, 22, 14);
    box(118, 1, 98, 8, shade(1, 9, '#4b535d'));                                              // 彈倉管
    box(214, 0, 5, 10, DARK);
    box(118, -9, 112, 8, shade(-9, -1, '#5a626c'));                                          // 槍管
    box(200, -3, 6, 6, DARK);                                                                // 管箍
    box(142, -2, 56, 15, shade(-2, 13, WOOD)); lines(147, 194, 5, 0, 12, WOOD_D);            // 木製泵動護木
    box(54, -11, 66, 23, shade(-11, 12, METAL));                                             // 機匣
    box(84, -5, 24, 8, DARK, null);                                                          // 拋殼口
    box(72, 9, 30, 3, '#0a0b0c', null);                                                      // 裝彈口
    ctx.fillStyle = '#d8b24a'; ctx.beginPath(); ctx.arc(225, -11, 2, 0, 7); ctx.fill();      // 準星珠
    box(227, -8, 3, 6, '#000', null);
  } },
};
function drawGun(now) {
  const u = Math.min(W, H), art = GUN_ART[gun.id], reloading = now < reloadUntil;
  const down = reloading ? Math.min(1, Math.min(now - (reloadUntil - gun.reload), reloadUntil - now) / 250) : 0;
  const ang = -2.15 + kickAnim * 0.06 - down * 0.35;                        // 槍口指向左上方的準星
  const back = kickAnim * u * 0.035;
  const tipX = W / 2 + u * 0.11 - Math.cos(ang) * back, tipY = H - Math.max(u * 0.43, H * 0.36) - Math.sin(ang) * back + down * u * 0.3;
  if (flash > 0 && !reloading) {
    const r = u * 0.09 * (0.6 + flash) * gun.w;
    const g = ctx.createRadialGradient(tipX, tipY, 0, tipX, tipY, r);
    g.addColorStop(0, `rgba(255,250,210,${flash})`); g.addColorStop(0.4, `rgba(255,170,40,${flash * 0.8})`); g.addColorStop(1, 'rgba(255,120,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(tipX, tipY, r, 0, 7); ctx.fill();
  }
  const s = (u * art.size) / art.L;
  ctx.save();
  ctx.translate(tipX, tipY); ctx.rotate(ang); ctx.scale(s, s); ctx.translate(-art.L, 0);
  ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = 8 * dpr;
  art.draw();
  ctx.restore();
}

// ---------- 主迴圈 ----------
let prev = 0;
function frame(now) {
  if (!running) return;
  const dt = Math.min(50, now - prev); prev = now;
  detect(now);
  if (firing) shoot(now);
  triggerFresh = false;

  bloom = Math.max(0, bloom - dt * 0.05);
  shake *= Math.pow(0.86, dt / 16); flash = Math.max(0, flash - dt / 70);
  hitMark = Math.max(0, hitMark - dt / 220); kickAnim = Math.max(0, kickAnim - dt / 120);
  const sx = (Math.random() - 0.5) * shake, sy = -shake * 0.5 + (Math.random() - 0.5) * shake * 0.5;
  video.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) scale(1.05)`;

  const aimed = targetAt(W / 2, H / 2, now);
  $('target-name').textContent = aimed ? `${aimed.name}　${Math.ceil(aimed.hp)}` : '';

  ctx.clearRect(0, 0, W, H);
  ctx.save(); ctx.translate(sx, sy);
  drawTargets(now, aimed); drawHoles(now); drawFloats(now);
  ctx.restore();
  drawGun(now); drawCrosshair(aimed);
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
