/* ============================================================
   机械臂客户端 · 前端逻辑
   数据源为本地 SSE 状态流，回退到 HTTP 轮询。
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
  lastData: 0,
  offline: true,
  connection: '',
  busy: false,
  logsSig: '',
  joints: [],          // DOM 引用
  sparks: [],          // 每关节历史
  calibBuilt: false,
};

/* ---------------------------- 工具 ---------------------------- */
let toastTimer;
function notify(message, error = false) {
  const box = el('toast');
  box.textContent = message;
  box.classList.toggle('bad', error);
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, error ? 6000 : 3400);
}

async function request(path, data) {
  try {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(5000),
    });
    return await r.json();
  } catch {
    return {ok: false, msg: '本机服务没有响应，请确认客户端正在运行。'};
  }
}

async function post(cmd, extra = {}) {
  if (state.offline || !state.last) return;
  const result = await request('/api/cmd', { cmd, session:state.last.session, ...extra });
  if (!result.ok || result.msg) notify(result.msg || '命令未执行。', !result.ok);
  return result;
}

const fmt = (v, d = 1) => {
  if (!Number.isFinite(v)) return '--';
  return (Math.abs(v) < 0.5 * 10 ** (-d) ? 0 : v).toFixed(d);
};

/* ------------------------- 关节卡片骨架 ------------------------- */
function buildJoints() {
  const host = el('joints');
  host.innerHTML = '';
  state.joints = [];
  state.sparks = [];

  for (let i = 0; i < 6; i++) {
    const card = document.createElement('div');
    card.className = 'joint';
    card.innerHTML = `
      <div class="errbar"><i></i></div>
      <div class="head">
        <span class="key"></span>
        <span class="name"></span>
      </div>
      <div class="val">0.0<span class="unit">°</span></div>
      <div class="sub"><span class="t">目标 --</span><span class="e">误差 --</span></div>
      <div class="spark"><svg viewBox="0 0 100 28" preserveAspectRatio="none">
        <polyline fill="none" stroke="rgba(237,237,240,.55)" stroke-width="1.8"
                  vector-effect="non-scaling-stroke"
                  stroke-linejoin="round" stroke-linecap="round" points=""></polyline>
        <polyline fill="none" stroke="rgba(139,139,147,.45)" stroke-width="1.2"
                  vector-effect="non-scaling-stroke"
                  stroke-dasharray="3 3" stroke-linejoin="round" points=""></polyline>
      </svg></div>`;
    card.querySelector('.spark').setAttribute('aria-hidden', 'true');
    host.appendChild(card);

    const poly = card.querySelectorAll('polyline');
    state.joints.push({
      name: card.querySelector('.name'),
      key: card.querySelector('.key'),
      val: card.querySelector('.val'),
      subT: card.querySelector('.t'),
      subE: card.querySelector('.e'),
      bar: card.querySelector('.errbar i'),
      posLine: poly[0],
      tgtLine: poly[1],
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

/* --------------------------- 标定面板 --------------------------- */
function buildCalib(joints) {
  const host = el('calib-rows');
  host.innerHTML = '';
  joints.forEach((j, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `
      <span class="k">${j.key}</span>
      <input class="zero" type="number" min="400" max="2600" step="1" title="零点 PWM" />
      <div class="seg">
        <button data-dir="1">+</button><button data-dir="-1">−</button>
      </div>
      <input class="gain" type="number" min="0.01" max="100" step="0.001" title="比例"
              />`;

    const zero = row.querySelector('.zero');
    const gain = row.querySelector('.gain');
    const segs = row.querySelectorAll('.seg button');

    async function setValue(cmd, input, v) {
      if (input && (!input.value.trim() || !input.reportValidity())) {
        notify('输入值无效，未修改标定。', true);
        return;
      }
      if (state.last.link_mode === 'f103') {
        const what = {set_zero:'零点 PWM',set_gain:'增益',set_dir:'方向'}[cmd];
        if (!confirm('将 J' + i + ' 的' + what + '设为 ' + v + '？命令会改变手柄目标角度，且没有执行回执。')) return;
      }
      await post(cmd, {i, v});
    }
    zero.setAttribute('aria-label', 'J' + i + ' 零点 PWM');
    gain.setAttribute('aria-label', 'J' + i + ' 增益');
    zero.addEventListener('change', () => setValue('set_zero', zero, Number(zero.value)));
    gain.addEventListener('change', () => setValue('set_gain', gain, Number(gain.value)));
    segs.forEach((b) => {
      b.title = 'J' + i + (b.dataset.dir === '1' ? ' 正向' : ' 反向');
      b.addEventListener('click', () => setValue('set_dir', null, Number(b.dataset.dir)));
    });

    host.appendChild(row);
  });
  state.calibBuilt = true;
}

function updateCalib(joints) {
  const rows = el('calib-rows').children;
  const s = state.last;
  const fw = s.link_mode === 'f103';
  const locked = state.offline || !!s.estop || (s.mode === 'real' && (!s.fresh || (fw && !s.writable)));
  joints.forEach((j, i) => {
    const row = rows[i];
    if (!row) return;
    for (const key of ['zero','gain']) {
      const input = row.querySelector('.' + key);
      input.disabled = locked;
      input.placeholder = fw ? '固件' : '—';
      if (document.activeElement !== input) {
        const value = j[key];
        input.value = value == null ? '' : key === 'gain' ? String(Number(value.toFixed(3))) : value;
      }
    }
    row.querySelectorAll('.seg button').forEach((b) => {
      b.disabled = locked;
      b.classList.toggle('on', !fw && Number(b.dataset.dir) === j.dir);
    });
  });
}

/* ----------------------------- 日志 ----------------------------- */
function renderLogs(logs) {
  if (el('log-pause').checked) return;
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
    p.title = v == null ? '无现场数据' : v ? '收到链路信息' : '当前未连接';
    // true=on / false=off / null·undefined=不可观测（直通模式下下游链路本端看不到）
    p.className = 'pill ' + (v === true ? 'on' : (v === null || v === undefined ? 'na' : 'off'));
  });
}

/* ---------------------------- 主刷新 ---------------------------- */
function apply(s) {
  const connection = [s.session,s.mode,s.port,s.link_mode].join(':');
  if (state.connection !== connection) {
    state.connection = connection;
    state.sparks = s.joints.map(() => ({pos:[],tgt:[]}));
    state.calibBuilt = false;
    el('console-line').value = '';
    el('log-pause').checked = false;
  }
  state.lastData = performance.now();
  if (state.offline && state.last) init3D();
  state.offline = false;
  state.last = s;
  const mock = s.mode === 'mock';
  if (state.approx && el('viewer3d').contentWindow) {
    el('viewer3d').contentWindow.postMessage({
      type:'arm-angles', session:s.session, angles:s.joints.map(j => j.pos ?? j.servo)
    }, location.origin);
  }
  const fw = s.link_mode === 'f103';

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
    ui.name.textContent = j.name.replace(/^J[0-5] /, '');
    ui.key.textContent = j.key;
    ui.val.innerHTML = `${fmt(servoDeg)}<span class="unit">°</span>`;
    ui.subT.textContent = `目标 ${fmt(hasTgt ? j.target / DEG : null)}°`;
    const hasErr = j.err !== null && j.err !== undefined;
    ui.subE.textContent = hasPos && hasErr
      ? `${mock ? '模拟' : '实测'} ${fmt(posDeg)}°  误差 ${j.err >= 0 ? '+' : ''}${fmt(j.err / DEG)}°`
      : `实测 ${hasPos ? fmt(posDeg) + '°' : '--'}`;

    // 误差条：满量程 20° 打满；无实测时归零
    const errAbs = hasErr ? Math.abs(j.err) / DEG : 0;
    const pct = Math.min(100, (errAbs / 20) * 100);
    ui.bar.style.width = pct.toFixed(0) + '%';
    ui.bar.style.background = pct > 66 ? 'var(--err)' : pct > 33 ? 'var(--warn)' : 'var(--ok)';

    if (performance.now() - (ui.lastPoint || 0) > 40) {
      pushHist(i, servoDeg, hasPos ? posDeg : (hasTgt ? j.target / DEG : null));
      ui.lastPoint = performance.now();
    }
    const h = state.sparks[i];
    const lo = Math.min(...h.pos,...h.tgt,servoDeg ?? 0), hi = Math.max(...h.pos,...h.tgt,servoDeg ?? 0);
    // 最小量程 3°，否则静止时曲线会被压成一条直线看不出变化
    const span = Math.max(3, hi - lo);
    const mid = (hi + lo) / 2;
    const pad = span * 0.1;
    const loV = mid - span / 2 - pad, hiV = mid + span / 2 + pad;
    const lo0 = loV, hi0 = hiV;
    ui.posLine.setAttribute('points', sparkPoints(h.pos, lo0, hi0));
    ui.tgtLine.setAttribute('points', sparkPoints(h.tgt, lo0, hi0));
  });

  if (!state.calibBuilt) buildCalib(s.joints);
  updateCalib(s.joints);
  el('calib-tag').textContent = mock ? '仅本次模拟' :
    fw ? (s.writable ? '写入 F103 · 无回执' : 'F103 · 只读') : (s.fresh ? '仅本地换算' : '等待数据');
  updatePills(mock ? {} : s.links);
  renderLogs(s.logs);
  el('age-label').textContent = mock ? '模拟延迟' : '最新帧距今';
  el('st-lat').textContent = fmt(mock ? s.latency_ms : s.age_ms) + ' ms';
  el('rx-label').textContent = mock ? '模拟关节' : '有效收帧';
  el('st-rx').textContent = mock ? '6 / 6' : String(s.rx);
  const meta = el('frame-meta');
  meta.hidden = !fw || !s.fresh || s.flags == null || s.buttons == null;
  if (!meta.hidden) {
    const hex = n => '0x' + n.toString(16).padStart(2,'0').toUpperCase();
    meta.textContent = '序号 ' + s.seq + ' · 按键 ' + hex(s.buttons) + ' · 标志 ' + hex(s.flags);
  }
  el('drop-label').textContent = mock ? '数据源' : '序号缺口';
  el('st-drop').textContent = mock ? '本机模拟' : String(s.missing);
  el('estop-banner').classList.toggle('show', !!s.estop);
  el('estop-title').textContent = mock ? '模拟已暂停' : '本地写入已锁定';
  el('estop-msg').textContent = mock ? '只影响模拟画面，未发送任何硬件指令。' : '没有发送硬件急停指令，不能据此确认机械臂已停止。';
  el('btn-clear-fault').textContent = mock ? '返回模拟界面' : '清除本地标记';
  el('btn-connect').hidden = !!s._demo;
  el('btn-enable').hidden = !mock || s.enabled;
  el('btn-disable').hidden = !mock || !s.enabled;
  el('btn-estop').hidden = !mock;
  el('btn-estop').disabled = !!s.estop;
  el('btn-resync').hidden = !mock && !fw;
  el('btn-resync').disabled = mock ? !!s.estop : (!s.writable || !s.fresh || s.nan_axes.some(Boolean));
  el('btn-resync').textContent = mock ? '重新同步' : '六轴置零';
  el('btn-unlock').hidden = !fw;
  el('btn-unlock').disabled = !s.fresh || !!s.estop;
  el('btn-unlock').textContent = s.writable ? '锁定标定' : '允许标定';
  el('console').hidden = !fw || !s.writable;
  el('console-line').disabled = el('btn-send').disabled = !s.writable;
  const mode = fw ? 'F103 直通' : s.link_mode === 's3' ? 'S3 旧版' : '等待数据';
  el('brand-sub').textContent = mock ? (s._demo ? '在线演示 · 合成数据' : '模拟模式 · 未连接硬件') : (s.connected ? mode : '已断开') + ' · ' + s.port;
  el('brand-sub').classList.toggle('real', !mock && s.fresh);
  const notice = el('notice');
  notice.hidden = mock && !state.viewerFailed;
  notice.textContent = [state.viewerFailed ? '三维服务不可用。' : '', s.error,
    mock ? '' : '网页没有硬件急停功能。断开网页或串口不能保证机械臂停止。'].filter(Boolean).join(' ');
  el('pose-tag').textContent = mock ? '模拟' : !s.fresh ? '无实时目标' :
    s.nan_axes.some(Boolean) ? '部分轴保持' : s.motor_fresh ? '电机回传' : '手柄目标';
}

let fpsMark = performance.now(), fpsCount = 0;
let pendingState = null;
let nextDraw = 0;
function drawStream(now) {
  if (pendingState && now >= nextDraw) {
    const data = pendingState;
    pendingState = null;
    nextDraw = now + 1000 / 60 - 1;
    try {
      apply(JSON.parse(data));
      fpsCount++;
      if (now - fpsMark >= 1000) {
        const fps = fpsCount * 1000 / (now - fpsMark);
        fpsMark = now;
        fpsCount = 0;
        el('st-hz').textContent = fps.toFixed(0) + ' Hz';
        el('st-link').textContent = state.last.mode === 'mock' ? '—' : fmt(state.last.hz,1) + ' Hz';
      }
    } catch (error) { console.error(error); state.drops++; }
  }
  requestAnimationFrame(drawStream);
}
function disconnected() {
  state.offline = true;
  el('notice').hidden = false;
  el('notice').textContent = '本机服务已断开，正在重连。画面已冻结，无法确认现场状态。';
  el('brand-sub').textContent = '服务已断开';
  el('pose-tag').textContent = '上次姿态';
  updatePills({});
  el('frame-meta').hidden = true;
  for (const item of ['st-hz','st-link','st-lat','st-rx','st-drop']) el(item).textContent = '—';
  document.querySelectorAll('.calib button, .calib input, #console input, #console button, #btn-resync, #btn-unlock').forEach(x=>x.disabled=true);
  state.joints.forEach(j => {
    j.val.textContent = '—';
    j.subT.textContent = '目标 —';
    j.subE.textContent = '实测 —';
  });
}

function startStream() {
  try {
    const es = new EventSource('/api/stream');
    es.onmessage = ev => { pendingState = ev.data; };
    es.onerror = () => { pendingState = null; disconnected(); };
    return true;
  } catch (e) { return false; }
}

async function tick() {
  if (state.busy) return;
  state.busy = true;
  try {
    const r = await fetch('/api/state', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    pendingState = await r.text();
  } catch (e) {
    state.drops++;
    disconnected();
  } finally {
    state.busy = false;
  }
}

/* ----------------------------- 交互 ----------------------------- */
function wire() {
  el('btn-enable').addEventListener('click', () => post('enable'));
  el('btn-disable').addEventListener('click', () => post('disable'));
  el('btn-estop').addEventListener('click', () => post('estop'));
  el('btn-resync').addEventListener('click', () => {
    if (state.last.mode === 'mock' || confirm('请求将六个关节的当前读数设为零点？这会改变目标角度，且无逐轴回执。')) post('resync');
  });
  el('btn-clear-fault').addEventListener('click', () => post('clear_fault'));
  el('btn-reset-view').addEventListener('click', () => {
    const frame = el('viewer3d');
    if (frame.src.startsWith('http://127.0.0.1:') || frame.src.startsWith(location.origin + '/')) frame.contentWindow.postMessage('arm-reset-view', new URL(frame.src).origin);
  });
  el('btn-unlock').addEventListener('click', () => {
    const s = state.last;
    if (s.writable) return post('lock');
    if (confirm('确认 ' + s.port + ' 对应正确的手柄，且已核对桥和 F103 固件？标定会改变目标角度。旧版桥可能忽略命令，部分固件会自动保存。')) {
      post('unlock', {port:s.port});
    }
  });
  el('console').addEventListener('submit', async event => {
    event.preventDefault();
    const line = el('console-line').value.trim();
    if (!line || !state.last.writable) return;
    if (!confirm('将以下命令写入 ' + state.last.port + '？没有执行回执。\n' + line)) return;
    const result = await post('console', {line});
    if (result && result.ok) el('console-line').value = '';
  });
  el('btn-connect').addEventListener('click', () => {
    el('connect-error').textContent = '';
    el('modal').classList.add('show');
    refreshPorts();
  });
  el('btn-modal-cancel').addEventListener('click', () => el('modal').classList.remove('show'));
  el('btn-refresh-ports').addEventListener('click', refreshPorts);
  el('port-select').addEventListener('change', () => {
    el('btn-connect-real').disabled = !el('port-select').value;
  });

  async function connect(options) {
    const btn = el('btn-connect-real');
    el('connect-error').textContent = '';
    btn.disabled = el('btn-mock').disabled = true;
    const result = await request('/api/connect', options);
    btn.disabled = !el('port-select').value;
    el('btn-mock').disabled = false;
    if (!result.ok) {
      el('connect-error').textContent = result.msg || '连接失败。';
      return;
    }
    el('modal').classList.remove('show');
    state.logsSig = '';
    state.connection = '';
    await tick();
  }
  el('btn-mock').addEventListener('click', () => connect({mode:'mock'}));
  el('btn-connect-real').addEventListener('click', () => {
    const port = el('port-select').value;
    if (port) connect({mode:'real', port});
  });

  // 真机模式不把全局按键解释成设备指令。
  window.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') el('modal').classList.remove('show');
    if (ev.repeat || ev.ctrlKey || ev.altKey || ev.metaKey || state.last?.mode !== 'mock'
        || el('modal').classList.contains('show') || ['BUTTON','INPUT','SELECT','TEXTAREA'].includes(ev.target.tagName)) return;
    const k = ev.key.toLowerCase();
    if (k === ' ') { ev.preventDefault(); post('estop'); }
    else if (k === 'r') post('resync');
    else if (k === 'e' && !state.last.estop) post('enable');
    else if (k === 'd') post('disable');
  });
}

async function refreshPorts() {
  const sel = el('port-select');
  const btn = el('btn-connect-real');
  btn.disabled = true;
  sel.replaceChildren(new Option('正在查找串口…',''));
  try {
    const r = await fetch('/api/ports', {cache:'no-store'});
    const {ports} = await r.json();
    sel.replaceChildren(new Option(ports.length ? '请选择串口' : '没有可用串口',''));
    for (const p of ports) {
      const detail = [p.vid, p.pid].filter(Boolean).join('/');
      const row = new Option([p.device,p.label,detail,p.desc].filter(Boolean).join('  ·  '),p.device);
      row.disabled = p.rank === 99;
      sel.add(row);
    }
    const bridges = ports.filter(p => p.kind === 'bridge');
    if (bridges.length === 1) sel.value = bridges[0].device;
    btn.disabled = !sel.value;
    el('connect-error').textContent = '';
  } catch {
    sel.replaceChildren(new Option('读取串口失败',''));
  }
}

/* --------------------------- 3D 视图 --------------------------- */
addEventListener('message', e => {
  if (e.source === el('viewer3d').contentWindow && e.origin === location.origin &&
      e.data === 'arm-preview-failed') state.viewerFailed = true;
});
async function init3D() {
  try {
    const r = await fetch('/api/viewer');
    const { url, preview, approx } = await r.json();
    if (!url) throw new Error('no viewer');
    const target = new URL(url, location.href);
    state.approx = !!approx;
    document.querySelector('.pose .help').textContent = (approx ? '简模 · 转轴为估算值 ｜ ' : '转轴按外形估算 ｜ ') + '左键旋转 · 右键平移 · 滚轮缩放';
    const switcher = el('btn-quality');
    switcher.hidden = !preview;
    const loadModel = full => {
      if (preview) target.searchParams.set('quality', full ? 'full' : 'lite');
      el('viewer3d').src = target.href;
      switcher.textContent = full ? '轻量预览' : '查看原模';
    };
    switcher.onclick = () => loadModel(target.searchParams.get('quality') !== 'full');
    loadModel(false);
    state.viewerFailed = false;
  } catch { state.viewerFailed = true; }
}

/* ----------------------------- 启动 ----------------------------- */
init3D();
buildPills();
buildJoints();
wire();
requestAnimationFrame(drawStream);
if (!startStream()) { tick(); setInterval(tick, 50); }
setInterval(() => {
  if (!state.offline && !document.hidden && performance.now() - state.lastData > 2200) disconnected();
}, 500);
