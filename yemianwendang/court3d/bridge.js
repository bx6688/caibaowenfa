/*
 * AI 模拟法庭 3D 场景 · 嵌入桥接
 * 供 mock-court 页面以 iframe 方式嵌入时使用：
 *  - 定时上报六个角色的屏幕坐标（父页面用于定位气泡/名牌）
 *  - 接收父页面的 speak / view 指令
 *  - 把画布上的角色点击回传给父页面
 */
(function () {
  var ROLES = ['judge', 'clerk', 'lawyer_p', 'plaintiff', 'lawyer_d', 'defendant'];
  var PARENT = window.parent && window.parent !== window ? window.parent : null;

  function post(msg) {
    if (!PARENT) return;
    try {
      msg.source = 'court3d';
      PARENT.postMessage(msg, '*');
    } catch (e) {}
  }

  function api() {
    return window.aiCourtroom && window.aiCourtroom.ready ? window.aiCourtroom : null;
  }

  window.addEventListener('courtroom-ready', function () {
    post({ type: 'ready' });
    // iframe 尺寸与独立页面不同，就绪后回到标准全景机位，避免初始环绕角度偏斜
    var a = api();
    if (a) { try { a.goTo('wide'); } catch (e) {} }
  });

  // 角色屏幕锚点：约 15fps 上报，父页面据此摆放气泡
  var last = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    if (now - last < 66) return;
    last = now;
    var a = api();
    if (!a) return;
    var pos = {};
    for (var i = 0; i < ROLES.length; i++) {
      try { pos[ROLES[i]] = a.projectActor(ROLES[i], 0.92); } catch (e) {}
    }
    post({ type: 'anchors', w: window.innerWidth, h: window.innerHeight, view: a.getState().view, pos: pos });
  }
  requestAnimationFrame(tick);

  window.addEventListener('message', function (ev) {
    var d = ev.data || {};
    if (d.source !== 'court3d-parent') return;
    var a = api();
    if (!a) return;
    if (d.type === 'speak') a.setSpeaking(d.id, !!d.on);
    else if (d.type === 'focus') a.goTo(d.id);
    else if (d.type === 'view') a.goTo(d.view);
    else if (d.type === 'reset') a.goTo('wide');
  });

  // 点击角色（非拖拽）→ 回传 pick，由父页面决定行为
  var down = null;
  var canvas = document.getElementById('stage');
  if (canvas) {
    canvas.addEventListener('pointerdown', function (e) {
      if (e.button === 0) down = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
  }
  window.addEventListener('pointerup', function (e) {
    if (!down) return;
    var dx = e.clientX - down.x, dy = e.clientY - down.y, dt = performance.now() - down.t;
    down = null;
    if (Math.hypot(dx, dy) > 6 || dt > 560) return;
    var a = api();
    if (!a) return;
    var best = null, bd = 1e9;
    for (var i = 0; i < ROLES.length; i++) {
      var p = null;
      try { p = a.projectActor(ROLES[i], 0.62); } catch (err) {}
      if (!p || !p.visible) continue;
      var dist = Math.hypot(p.x - e.clientX, p.y - e.clientY);
      if (dist < bd) { bd = dist; best = ROLES[i]; }
    }
    if (best && bd < 130) post({ type: 'pick', id: best });
  });
})();
