/* Pages 只使用本页面内的模拟器。普通网页客户端不会加载此文件。 */
(() => {
  'use strict';
  const keys = ['肩转','肩俯仰','肘','腕转','腕俯仰','末端'];
  const rows = keys.map((name,i) => ({
    name:'J'+i+' '+name, key:'J'+i, dir:[1,-1,-1,-1,1,1][i], zero:1500, gain:1,
    servo:0, pos:0, target:0, err:0, pwm:1500, offset:0
  }));
  const logs = [];
  function log(msg) {
    logs.push({t:Date.now()/1000, msg, level:'info'});
    if (logs.length > 30) logs.shift();
  }
  log('在线演示仅使用合成数据，未连接硬件。');
  let time = 0, last = performance.now(), paused = false, estop = false;
  function sample() {
    const now = performance.now();
    const dt = Math.min(.1, Math.max(0,(now - last)/1000));
    last = now;
    if (!paused) {
      time += dt;
      rows.forEach((j,i) => {
        const a = .44 * Math.sin(time * (.45 + i*.053) + i*1.15);
        j.pwm = 1500 + Math.round(a / .002356);
        j.servo = (j.pwm - j.zero)*.002356*j.dir*j.gain;
        j.target = j.servo + j.offset;
        j.pos += (j.target - j.pos)*(1 - Math.exp(-dt/.12));
        j.err = j.target - j.pos;
      });
    }
    return { mode:'mock', session:'demo', connected:false, port:'DEMO', enabled:!paused,
      estop, writable:false, links:{}, rx:null, hz:null, missing:null, latency_ms:10.2,
      joints:rows, logs, _demo:true };
  }
  function command(p) {
    const j = rows[p.i];
    if (p.cmd === 'enable') { paused = false; estop = false; log('恢复模拟'); }
    else if (p.cmd === 'disable') { paused = true; log('已暂停模拟'); }
    else if (p.cmd === 'estop') { paused = true; estop = true; log('模拟急停已触发'); }
    else if (p.cmd === 'clear_fault') { estop = false; log('可以恢复模拟'); }
    else if (p.cmd === 'resync') {
      rows.forEach(x => { x.offset=x.pos-x.servo; x.target=x.pos; x.err=0; });
      log('重新同步模拟姿态');
    } else if (j && Number.isFinite(p.v)) {
      if (p.cmd === 'set_dir' && Math.abs(p.v) === 1) j.dir = p.v;
      else if (p.cmd === 'set_gain' && p.v >= .01 && p.v <= 100) j.gain = p.v;
      else if (p.cmd === 'set_zero' && Number.isInteger(p.v) && p.v >= 400 && p.v <= 2600) j.zero = p.v;
      else return {ok:false,msg:'演示参数无效。'};
      log(j.key+' 模拟标定已调整，刷新页面即重置。');
    } else return {ok:false,msg:'在线演示不连接硬件。'};
    return {ok:true};
  }
  const json = (obj,status=200) => new Response(JSON.stringify(obj),{status,headers:{'Content-Type':'application/json'}});
  const original = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const path = new URL(typeof input === 'string' ? input : input.url || input, location.href).pathname;
    if (path.endsWith('/api/state')) return json(sample());
    if (path.endsWith('/api/ports')) return json({ports:[]});
    if (path.endsWith('/api/viewer')) return json({url:'arm3d.html?embed=1',approx:true});
    if (path.endsWith('/api/cmd')) {
      try { return json(command(JSON.parse(options.body))); }
      catch { return json({ok:false,msg:'演示参数无效。'},400); }
    }
    if (path.includes('/api/')) return json({ok:false,msg:'演示模式不支持该操作。'},403);
    return original(input,options);
  };
  window.EventSource = class DemoStream {
    constructor() {
      this.timer = setInterval(() => this.onmessage?.({data:JSON.stringify(sample())}), 1000/30);
    }
    addEventListener(type, callback) { if (type === 'message') this.onmessage = callback; }
    close() { clearInterval(this.timer); }
  };
})();
