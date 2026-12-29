if (location.search.includes('static')) document.documentElement.classList.add('still');
/* ============================================================
   机械臂客户端 · 前端逻辑
   数据源：host.py  GET /api/state（25 Hz 轮询）  POST /api/cmd
   ============================================================ */
'use strict';

const el = (id) => document.getElementById(id);
const DEG = Math.PI / 180;

const LINK_DEFS = [
  ['s3', 'PC↔桥'],
  ['f103', 'F103'],
  ['radio', 'ESP-NOW'],
  ['c3', 'C3'],
  ['can1', 'CAN1'],
  ['can2', 'CAN2'],
  ['uart1', 'UART1'],
];

const state = {
  last: null,
  drops: 0,
  busy: false,
  logsSig: '',
  joints: [],          // DOM 引用
  sparks: [],          // 每关节历史
  calibBuilt: false,
};

/* ---------------------------- 工具 ---------------------------- */
async function post(cmd, extra = {}) {
  try {
    const r = await fetch('/api/cmd', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd, ...extra }),
    });
    return await r.json();
  } catch (e) {
    return { ok: false, msg: String(e) };
  }
}

const fmt = (v, d = 1) => (v === undefined || v === null ? '--' : Number(v).toFixed(d));

/* ------------------------- 关节卡片骨架 ------------------------- */
function buildJoints() {
  const host = el('joints');
  host.innerHTML = '';
  state.joints = [];
  state.sparks = [];

  for (let i = 0; i < 6; i++) {
    const card = document.createElement('div');
    card.className = 'joint';
    card.style.setProperty('--i', String(i));
    card.innerHTML = `
      <div class="errbar"><i></i></div>
      <div class="head">
        <span class="name"></span>
        <span class="key"></span>
      </div>
      <div class="val">0.0<span class="unit">°</span></div>
      <div class="sub"><span class="t">目标 --</span><span class="e">误差 --</span></div>
      <div class="track"><i class="fill"></i><b class="mark"></b></div>
      <div class="spark"><svg viewBox="0 0 100 28" preserveAspectRatio="none">
        <defs><linearGradient id="sg${i}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="rgba(245,165,36,.20)"/>
          <stop offset="100%" stop-color="rgba(245,165,36,0)"/>
        </linearGradient></defs>
        <polygon class="area" fill="url(#sg${i})" points=""></polygon>
        <polyline class="posline" fill="none" stroke="rgba(245,165,36,.85)"
                  stroke-width="1.6" vector-effect="non-scaling-stroke"
                  stroke-linejoin="round" stroke-linecap="round" points=""></polyline>
        <polyline class="tgtline" fill="none" stroke="rgba(162,171,184,.5)"
                  stroke-width="1.1" vector-effect="non-scaling-stroke"
                  stroke-dasharray="3 3" stroke-linejoin="round" points=""></polyline>
      </svg></div>`;
    host.appendChild(card);

    state.joints.push({
      card,
      name: card.querySelector('.name'),
      key: card.querySelector('.key'),
      val: card.querySelector('.val'),
      subT: card.querySelector('.t'),
      subE: card.querySelector('.e'),
      bar: card.querySelector('.errbar i'),
      fill: card.querySelector('.track .fill'),
      mark: card.querySelector('.track .mark'),
      area: card.querySelector('.area'),
      posLine: card.querySelector('.posline'),
      tgtLine: card.querySelector('.tgtline'),
    });
    state.sparks.push({ pos: [], tgt: [] });
  }
}

/* --------------------------- 迷你曲线 --------------------------- */
function sparkPoints(arr, min, max) {
  const n = arr.length;
  if (n < 2) return '';
  const span = max - min || 1;
  return arr
    .map((v, i) => {
      const x = (i / (n - 1)) * 100;
      const y = 27 - ((v - min) / span) * 26;
      return `${x.toFixed(1)},${Math.max(1, Math.min(27, y)).toFixed(1)}`;
    })
    .join(' ');
}

function pushHist(i, pos, tgt) {
  const h = state.sparks[i];
  if (pos === null || pos === undefined) return;   // 该轴本帧不可信：曲线保留上一段
  h.pos.push(pos);
  h.tgt.push(tgt);
  if (h.pos.length > 200) { h.pos.shift(); h.tgt.shift(); }
}

/* --------------------------- 姿态可视化 --------------------------- */
const ARM = { ox: 200, oy: 250, lens: [96, 82, 46, 20] };
const dir = (a) => [Math.sin(a), -Math.cos(a)];

const jAng = (j) => (j.pos !== null && j.pos !== undefined ? j.pos : j.servo);

function drawPose(joints) {
  if (el('pose-grid').childElementCount === 0) {
    const g = el('pose-grid');
    for (let x = 0; x <= 400; x += 40) {
      g.insertAdjacentHTML('beforeend',
        `<line x1="${x}" y1="0" x2="${x}" y2="300"/>`);
    }
    for (let y = 0; y <= 300; y += 40) {
      g.insertAdjacentHTML('beforeend',
        `<line x1="0" y1="${y}" x2="400" y2="${y}"/>`);
    }
  }
  const a1 = jAng(joints[1]), a2 = a1 + jAng(joints[2]), a3 = a2 + jAng(joints[4]);
  const pts = [[ARM.ox, ARM.oy]];
  let [x, y] = [ARM.ox, ARM.oy];
  [a1, a2, a3, a3].forEach((a, k) => {
    const [dx, dy] = dir(a);
    x += dx * ARM.lens[k];
    y += dy * ARM.lens[k];
    pts.push([x, y]);
  });

  const path = pts.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
  const dots = pts
    .map(([px, py], k) => k === 0
      ? `<circle cx="${px}" cy="${py}" r="7" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.5"/>`
      : `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${k === 4 ? 4 : 5.5}"
            fill="#0a0f18" stroke="url(#armGrad)" stroke-width="2.2"/>`)
    .join('');

  el('pose-arm').innerHTML = `
    <polyline points="${path}" fill="none" stroke="url(#armGrad)" stroke-width="5"
              stroke-linecap="round" stroke-linejoin="round" filter="url(#glow)" opacity=".95"/>
    <polyline points="${path}" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.2"
              stroke-linecap="round" stroke-linejoin="round"/>
    ${dots}`;
  el('pose-tag').textContent =
    `侧视 · 肩 ${(a1 / DEG).toFixed(0)}° 肘 ${(jAng(joints[2]) / DEG).toFixed(0)}°`;
}

/* --------------------------- 标定面板 --------------------------- */
function buildCalib(joints) {
  const host = el('calib-rows');
  host.innerHTML = '';
  joints.forEach((j, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `
      <span class="k">${j.key}</span>
      <input class="zero" type="number" min="500" max="2500" step="1" title="零点 PWM" />
      <div class="seg">
        <button data-dir="1">+</button><button data-dir="-1">−</button>
      </div>
      <input class="gain" type="number" min="0" max="4" step="0.05" title="比例"
             style="width:62px" />`;

    const zero = row.querySelector('.zero');
    const gain = row.querySelector('.gain');
    const segs = row.querySelectorAll('.seg button');

    zero.addEventListener('change', () => post('set_zero', { i, v: Number(zero.value) }));
    gain.addEventListener('change', () => post('set_gain', { i, v: Number(gain.value) }));
    segs.forEach((b) =>
      b.addEventListener('click', () => post('set_dir', { i, v: Number(b.dataset.dir) })));

    host.appendChild(row);
  });
  state.calibBuilt = true;
}

function updateCalib(joints) {
  const rows = el('calib-rows').children;
  // F103 直通：零点/方向/增益都在 F103 里，本端读不回来 → 只显示“固件”，
  // 但输入仍然可用：改一下就是给 F103 发一条控制台命令（无回读，看角度确认）
  const fw = state.last && state.last.link_mode === 'f103';
  joints.forEach((j, i) => {
    const row = rows[i];
    if (!row) return;
    const zero = row.querySelector('.zero');
    const gain = row.querySelector('.gain');
    if (fw) {
      zero.value = '';
      gain.value = '';
      zero.placeholder = '固件';
      gain.placeholder = '固件';
      row.querySelectorAll('.seg button').forEach((b) => {
        b.disabled = true;
        b.classList.remove('on');
      });
      return;
    }
    // 正在编辑时不覆盖，避免把用户输入打断
    if (document.activeElement !== zero) zero.value = j.zero;
    if (document.activeElement !== gain && j.gain !== null) {
      gain.value = Number(j.gain).toFixed(2);
    }
    row.querySelectorAll('.seg button').forEach((b) => {
      b.disabled = false;
      b.classList.toggle('on', Number(b.dataset.dir) === Number(j.dir));
    });
  });
}

/* ----------------------------- 日志 ----------------------------- */
function renderLogs(logs) {
  const sig = logs.map((l) => l.t.toFixed(3) + l.msg).join('|');
  if (sig === state.logsSig) return;
  state.logsSig = sig;

  const host = el('log-stream');
  const atBottom = host.scrollTop + host.clientHeight >= host.scrollHeight - 8;
  host.innerHTML = logs
    .map((l) => {
      const d = new Date(l.t * 1000);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      const ss = String(d.getSeconds()).padStart(2, '0');
      return `<div class="line ${l.level}"><span class="t">${hh}:${mm}:${ss}</span>
              <span class="m">${escapeHtml(l.msg)}</span></div>`;
    })
    .join('');
  if (atBottom && !el('log-pause').checked) host.scrollTop = host.scrollHeight;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ----------------------------- 顶栏 ----------------------------- */
function buildPills() {
  el('pills').innerHTML = LINK_DEFS
    .map(([k, label]) => `<div class="pill" id="pill-${k}">
        <span class="dot"></span><span>${label}</span></div>`)
    .join('');
}

function updatePills(links) {
  LINK_DEFS.forEach(([k]) => {
    const p = el('pill-' + k);
    if (!p) return;
    const v = links[k];
    // true=on / false=off / null·undefined=不可观测（直通模式下下游链路本端看不到）
    p.className = 'pill ' + (v === true ? 'on' : (v === null || v === undefined ? 'na' : 'off'));
  });
}

/* ---------------------------- 主刷新 ---------------------------- */
function apply(s) {
  state.last = s;

  // 关节
  s.joints.forEach((j, i) => {
    const ui = state.joints[i];
    if (!ui) return;
    // 大字 = 关节角。F103 直通帧直接给角度；旧 S3 帧要先乘本端标定。
    // null = 该轴不可信（NaN），显示 -- 且曲线不推进
    const hasServo = j.servo !== null && j.servo !== undefined;
    const servoDeg = hasServo ? j.servo / DEG : null;
    const hasTgt = j.target !== null && j.target !== undefined;
    const hasPos = j.pos !== null && j.pos !== undefined;
    const posDeg = hasPos ? j.pos / DEG : servoDeg;
    ui.name.textContent = j.name;
    ui.key.textContent = j.key;
    ui.val.innerHTML = `${fmt(servoDeg)}<span class="unit">°</span>`;
    ui.subT.textContent = `目标 ${fmt(hasTgt ? j.target / DEG : null)}°`;
    const hasErr = j.err !== null && j.err !== undefined;
    ui.subE.textContent = hasPos && hasErr
      ? `实测 ${fmt(posDeg)}°  误差 ${j.err >= 0 ? '+' : ''}${fmt(j.err / DEG)}°`
      : `实测 ${hasPos ? fmt(posDeg) + '°' : '--'}`;

    // 误差柱：满量程 20° 打满；无实测时归零
    const errAbs = hasErr ? Math.abs(j.err) / DEG : 0;
    const pct = Math.min(100, (errAbs / 20) * 100);
    ui.bar.style.height = pct.toFixed(0) + '%';
    ui.bar.style.background = pct > 66 ? 'var(--err)' : pct > 33 ? 'var(--warn)' : 'var(--ok)';
    ui.card.classList.toggle('hot', pct > 60);

    // 位置 / 目标刻度轨（-180°..180° → 0..100%）
    const pctOf = (deg) => Math.max(0, Math.min(100, ((deg + 180) / 360) * 100));
    if (hasServo) ui.fill.style.width = pctOf(servoDeg).toFixed(1) + '%';
    if (hasTgt) ui.mark.style.left = pctOf(j.target / DEG).toFixed(1) + '%';

    pushHist(i, servoDeg, hasTgt ? j.target / DEG : null);
    const h = state.sparks[i];
    const lo = Math.min(...h.pos), hi = Math.max(...h.pos);
    // 最小量程 3°，否则静止时曲线会被压成一条直线看不出变化
    const span = Math.max(3, hi - lo);
    const mid = (hi + lo) / 2;
    const pad = span * 0.1;
    const loV = mid - span / 2 - pad, hiV = mid + span / 2 + pad;
    const lo0 = loV, hi0 = hiV;
    const pts = sparkPoints(h.pos, lo0, hi0);
    ui.posLine.setAttribute('points', pts);
    ui.tgtLine.setAttribute('points', sparkPoints(h.tgt, lo0, hi0));
    ui.area.setAttribute('points', pts ? `0,28 ${pts} 100,28` : '');
  });

  if (!state.calibBuilt) buildCalib(s.joints);
  updateCalib(s.joints);
  const tag = el('calib-tag');
  if (tag) {
    tag.textContent = (state.last && state.last.link_mode === 'f103')
      ? '固件内 · 改值 = 下发 F103 命令（无回读）'
      : '零点 / 方向 / 增益';
  }

  updatePills(s.links);
  renderLogs(s.logs);

  el('st-lat').innerHTML = `${fmt(s.latency_ms, 1)}<small> ms</small>`;
  el('st-drop').textContent = String(state.drops);

  el('estop-banner').classList.toggle('show', !!s.estop);
  el('btn-enable').disabled = s.enabled;
  el('btn-disable').disabled = !s.enabled && !s.estop;
  el('btn-estop').disabled = !!s.estop;

  const modeTxt = s.mode === 'mock' ? 'Mock 模拟'
    : s.link_mode === 'f103' ? 'F103 直通'
      : s.link_mode === 's3' ? 'S3 直连' : '真机';
  const nBad = (s.nan_axes || []).filter(Boolean).length;
  el('brand-sub').textContent =
    `RM2027 · ${modeTxt}${nBad ? ` · ${nBad} 轴不可信` : ''} · ${s.port || '未连接'}`;
}

let fpsMark = performance.now(), fpsCount = 0, fps = 0, lastMsg = 0;

function startStream() {
  try {
    const es = new EventSource('/api/stream');
    es.onmessage = (ev) => {
      try {
        apply(JSON.parse(ev.data));
        fpsCount++;
        const now = performance.now();
        // 首帧后立即给个瞬时值，避免统计条在窗口采满前一直显示「—」
        if (fps === 0 && lastMsg) {
          const inst = 1000 / Math.max(1, now - lastMsg);
          el('st-hz').innerHTML = `${inst.toFixed(0)}<small> Hz</small>`;
        }
        lastMsg = now;
        if (now - fpsMark >= 500) {
          fps = fpsCount * 1000 / (now - fpsMark);
          fpsMark = now; fpsCount = 0;
          const rx = state.last && state.last.rx_hz;
          el('st-hz').innerHTML = `${fps.toFixed(0)}<small> Hz</small>`
            + (rx ? `<span class="lnk">链路 ${Number(rx).toFixed(1)}</span>` : '');
        }
      } catch (e) { /* 单帧坏数据忽略 */ }
    };
    es.onerror = () => { /* 断线由浏览器自动重连 */ };
    return true;
  } catch (e) { return false; }
}

async function tick() {
  if (state.busy) return;
  state.busy = true;
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    apply(await r.json());
  } catch (e) {
    state.drops++;
    el('st-drop').textContent = String(state.drops);
  } finally {
    state.busy = false;
  }
}

/* ----------------------------- 交互 ----------------------------- */
function wire() {
  el('btn-enable').addEventListener('click', () => post('enable'));
  el('btn-disable').addEventListener('click', () => post('disable'));
  el('btn-estop').addEventListener('click', () => post('estop'));
  el('btn-resync').addEventListener('click', () => post('resync'));
  el('btn-clear-fault').addEventListener('click', () => post('clear_fault'));

  el('btn-connect').addEventListener('click', async () => {
    el('modal').classList.add('show');
    await refreshPorts();
  });
  el('btn-modal-cancel').addEventListener('click', () => el('modal').classList.remove('show'));
  el('btn-refresh-ports').addEventListener('click', refreshPorts);

  el('btn-mock').addEventListener('click', async () => {
    await fetch('/api/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'mock' }),
    });
    el('modal').classList.remove('show');
    state.calibBuilt = false;
    state.logsSig = '';
    tick();
  });

  el('btn-connect-real').addEventListener('click', async () => {
    const port = el('port-select').value;
    if (!port) return;
    await fetch('/api/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'real', port }),
    });
    el('modal').classList.remove('show');
    state.calibBuilt = false;
    state.logsSig = '';
    tick();
  });

  // 快捷键：空格=急停，R=重新同步，E=使能，D=失能
  window.addEventListener('keydown', (ev) => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(ev.target.tagName)) return;
    const k = ev.key.toLowerCase();
    if (k === ' ') { ev.preventDefault(); post('estop'); }
    else if (k === 'r') post('resync');
    else if (k === 'e') post('enable');
    else if (k === 'd') post('disable');
  });
}

async function refreshPorts() {
  const sel = el('port-select');
  try {
    const r = await fetch('/api/ports');
    const { ports } = await r.json();
    sel.innerHTML = ports.length
      ? ports.map((p) => {
          const dev = typeof p === 'string' ? p : p.device;
          const label = typeof p === 'string' ? '' : p.label;
          const vid = typeof p === 'string' ? '' : p.vid;
          const dis = typeof p === 'string' ? '' : (p.kind === 'other' && label.includes('系统') ? ' disabled' : '');
          const mark = typeof p === 'string' ? '' : (p.kind === 's3' ? ' ★' : '');
          return `<option value="${dev}"${dis}>${label}${mark} — ${dev}${vid ? ' (' + vid + ')' : ''}</option>`;
        }).join('')
      : '<option value="">（没有可用串口）</option>';
    // 自动选中 ESP32-S3（kind === 's3' 排在最前）
    const best = ports.find((p) => typeof p === 'object' && p.kind === 's3');
    if (best) sel.value = best.device;
  } catch {
    sel.innerHTML = '<option value="">（读取串口失败）</option>';
  }
}

/* --------------------------- 3D 视图 --------------------------- */
async function init3D() {
  try {
    const r = await fetch('/api/viewer');
    const { url } = await r.json();
    el('viewer3d').src = url || 'arm3d.html?embed=1';
  } catch { /* 3D 起不来不影响主界面 */ }
}

/* ----------------------------- 启动 ----------------------------- */
init3D();
buildPills();
buildJoints();
wire();
if (!startStream()) { tick(); setInterval(tick, 8); }   // 回退：轮询 ~120 Hz
