/* 静态演示 shim（GitHub Pages 用）
 * 把 /api/* 请求替换成本地合成数据，让真实前端在无后端、无硬件时也能动起来。
 * 通过 tools/build_pages.py 注入到 docs/demo/index.html（在 app.js 之前加载）。
 */
(function () {
  'use strict';
  const DEFS = [
    { name: 'J0 肩转', key: 'J0', dir: +1, zero: 500, amp: 0.62, w: 0.50, ph: 0.0 },
    { name: 'J1 肩俯仰', key: 'J1', dir: -1, zero: 500, amp: 0.55, w: 0.66, ph: 0.9 },
    { name: 'J2 肘', key: 'J2', dir: -1, zero: 500, amp: 0.48, w: 0.80, ph: 1.7 },
    { name: 'J3 腕旋', key: 'J3', dir: -1, zero: 500, amp: 0.70, w: 0.44, ph: 2.4 },
    { name: 'J4 腕俯仰', key: 'J4', dir: +1, zero: 500, amp: 0.52, w: 0.72, ph: 3.1 },
    { name: 'J5 夹爪转', key: 'J5', dir: +1, zero: 500, amp: 0.40, w: 0.58, ph: 3.8 },
  ];
  const T0 = performance.now();
  const logs = [
    { t: Date.now() / 1000, msg: '静态演示：前端真实 UI + 合成数据（未连接硬件）', level: 'ok' },
    { t: Date.now() / 1000, msg: '协议：0x0311 上行 60B @ ~77 Hz', level: 'ok' },
  ];
  let frames = 0;
  let lastLogT = 0;

  function sample() {
    const t = (performance.now() - T0) / 1000;
    const joints = DEFS.map((d, i) => {
      const target = d.amp * Math.sin(t * d.w + d.ph);
      const servo = target;
      const pos = target + 0.02 * Math.sin(t * 9 + i);   // 微抖，模拟跟踪误差
      const err = servo - pos;
      const pwm = Math.max(500, Math.min(2500, Math.round(1500 + d.dir * servo * 636.6)));
      return {
        name: d.name, key: d.key,
        servo: +servo.toFixed(4), target: +target.toFixed(4),
        pos: +pos.toFixed(4), err: +err.toFixed(4),
        pwm, zero: d.zero, dir: d.dir, gain: 1.0,
      };
    });
    const s = joints.reduce((a, j) => a + j.pos, 0) / joints.length;
    frames++;
    const nowS = Date.now() / 1000;
    if (!lastLogT || nowS - lastLogT > 1) {
      lastLogT = nowS;
      logs.push({ t: nowS, msg: `合成帧 ${frames} · 平均关节角 ${s.toFixed(2)} rad`, level: 'ok' });
      if (logs.length > 12) logs.shift();
    }
    return {
      mode: 'mock', connected: false, port: 'DEMO（静态演示）',
      enabled: true, estop: false,
      links: { s3: true, radio: true, c3: true, can1: true, can2: true, uart1: true, f103: true },
      rx_hz: 77.4, latency_ms: 9.6, nan_axes: [false, false, false, false, false, false],
      gripper: +(0.5 + 0.45 * Math.sin(t * 0.4)).toFixed(3),
      buttons: 0, flags: 0,
      joints, logs: logs.slice(), boot: [0, 0, 0, 0, 0, 0],
      _demo: true, _t: +t.toFixed(2), _s: +s.toFixed(3),
    };
  }

  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

  const realFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    const raw = typeof input === 'string' ? input : (input && input.url) || '';
    let path = raw;
    try { path = new URL(raw, location.href).pathname; } catch (_) {}

    if (path.endsWith('/api/state')) return Promise.resolve(json(sample()));
    if (path.endsWith('/api/ports')) return Promise.resolve(json({ ports: [
      { device: 'DEMO-S3', label: 'ESP32-S3 桥（演示）', kind: 's3', rank: 1, desc: 'demo', vid: '0x303A', pid: '0x1001' },
    ] }));
    if (path.endsWith('/api/viewer')) return Promise.resolve(json({ url: 'arm3d.html' }));
    if (path.endsWith('/api/connect')) return Promise.resolve(json({ ok: true, mode: 'demo' }));
    if (path.endsWith('/api/cmd')) {
      let name = '';
      try { name = JSON.parse((init && init.body) || '{}').cmd || ''; } catch (_) {}
      return Promise.resolve(json({ ok: true, demo: true, cmd: name }));
    }
    return realFetch(input, init);
  };

  // SSE：100 Hz 推合成帧（与真机 ~77 Hz 接近）
  class DemoEventSource {
    constructor(url) {
      this.url = url;
      this.onmessage = null;
      this.onerror = null;
      this._timer = setInterval(() => this._emit(), 100);
      setTimeout(() => this._emit(), 30);
    }
    _emit() {
      if (!this.onmessage) return;
      try { this.onmessage({ data: JSON.stringify(sample()) }); } catch (_) {}
    }
    addEventListener(type, fn) { if (type === 'message') this.onmessage = fn; }
    removeEventListener() {}
    close() { clearInterval(this._timer); }
  }
  window.EventSource = DemoEventSource;

  // 角标：明确这是演示页
  window.addEventListener('DOMContentLoaded', () => {
    const a = document.createElement('a');
    a.href = 'https://github.com/Richardxrz/arm-controller';
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = '静态演示 · 合成数据（无硬件）';
    a.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:9999;padding:6px 10px;border-radius:999px;'
      + 'background:rgba(10,16,26,.86);color:#8fd4ff;border:1px solid rgba(143,212,255,.35);'
      + 'font:12px/1.4 -apple-system,system-ui,sans-serif;text-decoration:none;backdrop-filter:blur(6px)';
    document.body.appendChild(a);
  });
})();
