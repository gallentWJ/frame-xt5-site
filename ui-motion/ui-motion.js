/* ============================================================================
   ui-motion.js · 十个标准 UI 动效（行为层）
   配套：UI-MOTION-SPEC.md / ui-motion/ui-motion.css
   自动初始化：扫描 [data-um="hover|drop|magnet|cursor|spot|tilt|reveal|sticky|smooth|top"]
   手动调用：UIMotion.init({ scope: '#app' })  /  UIMotion.scrollTo(el, { duration:600 })
   设计原则：
     1) 全库只挂 1 个 scroll + 1 个 resize 监听，rAF 批处理；
     2) 只写 transform / opacity / CSS 变量，不读写会触发强制同步布局的属性；
     3) 尊重 prefers-reduced-motion 与触屏（(hover:none)/(pointer:coarse)）；
     4) 任一模块抛错不影响其余模块。
   ========================================================================== */
(function () {
  'use strict';

  var doc = document;
  var root = doc.documentElement;
  if (!root || root.__umInstalled) { return; }
  root.__umInstalled = true;
  root.classList.add('um-js');

  var mqReduce = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  var mqFine = window.matchMedia ? matchMedia('(hover: hover) and (pointer: fine)') : null;

  function reduce() { return !!(mqReduce && mqReduce.matches); }
  function fine() { return !!(mqFine && mqFine.matches); }

  /* ------------------------------------------------------------ 小工具 */
  function qsa(sel, scope) {
    return Array.prototype.slice.call((scope || doc).querySelectorAll(sel));
  }
  function on(el, type, fn, opt) { if (el) { el.addEventListener(type, fn, opt || false); } }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function raf(fn) { return requestAnimationFrame(fn); }
  function px(name, fallback, el) {
    var v = parseFloat(getComputedStyle(el || root).getPropertyValue(name));
    return isNaN(v) ? fallback : v;
  }
  function pageY() { return window.pageYOffset || root.scrollTop || 0; }
  function warn(e) { if (window.console && console.warn) { console.warn('[ui-motion]', e); } }

  /* ------------------------------- 共享调度：1 组监听 + rAF 批处理 --- */
  var scrollCbs = [], resizeCbs = [], sRaf = false, rRaf = false;
  function onScroll(fn) { scrollCbs.push(fn); return fn; }
  function onResize(fn) { resizeCbs.push(fn); return fn; }
  function fire(list) {
    for (var i = 0; i < list.length; i++) { try { list[i](); } catch (e) { warn(e); } }
  }
  on(window, 'scroll', function () {
    if (sRaf) { return; }
    sRaf = true;
    raf(function () { sRaf = false; fire(scrollCbs); });
  }, { passive: true });
  on(window, 'resize', function () {
    if (rRaf) { return; }
    rRaf = true;
    raf(function () { rRaf = false; fire(resizeCbs); fire(scrollCbs); });
  }, { passive: true });

  /* ------------------------- 平滑滚动核心（09 用，10 也复用） -------- */
  var scrollToken = 0;
  function easeInOutCubic(t) { return t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function stopScroll() { scrollToken++; root.classList.remove('um-scrolling'); }
  on(window, 'wheel', stopScroll, { passive: true });
  on(window, 'touchstart', stopScroll, { passive: true });

  function scrollTo(target, opt) {
    opt = opt || {};
    var offset = opt.offset != null ? opt.offset : px('--um-smooth-offset', 64);
    var el = null, fixedY = 0;
    if (typeof target === 'number') {
      fixedY = target;
    } else {
      el = typeof target === 'string' ? doc.querySelector(target) : target;
      if (!el) { return; }
    }
    function maxY() { return Math.max(0, doc.documentElement.scrollHeight - window.innerHeight); }
    /* 元素目标每帧重算：吸顶导航滚动途中收缩会改变文档高度（demo 里 80→64 差 16px），
       只在开头算一次终点会差这 16px。layoutRect(..., true) 绕过缓存并扣掉目标自身的入场位移。 */
    function dest() { return clamp(el ? (layoutRect(el, true).top + pageY() - offset) : fixedY, 0, maxY()); }
    var y = dest();
    var dur = opt.duration != null ? opt.duration : px('--um-smooth-dur', 600);
    if (reduce() || dur <= 0) { window.scrollTo(0, y); return; }
    var token = ++scrollToken;
    root.classList.add('um-scrolling');
    var start = pageY(), t0 = performance.now();
    function step(now) {
      if (token !== scrollToken) { return; }               // 用户手动滚动 → 立刻让位
      var p = clamp((now - t0) / dur, 0, 1);
      var aim = el ? dest() : y;                           // 每帧校正终点，p=1 时精确落点
      window.scrollTo(0, start + (aim - start) * easeInOutCubic(p));
      if (p < 1) { raf(step); } else {
        root.classList.remove('um-scrolling');
        fire(scrollCbs);                       // 收尾同步：末帧可能不派发 scroll 事件
      }
    }
    raf(step);
  }

  /* ------------------- 几何缓存失效：滚动/尺寸变化时统一清空 -------- */
  var MAGNETS = [], SPOTS = [];
  function invalidate() {
    for (var i = 0; i < MAGNETS.length; i++) { MAGNETS[i].__umRect = null; }
    for (var j = 0; j < SPOTS.length; j++) { SPOTS[j].__umRect = null; }
  }
  onScroll(invalidate);
  onResize(invalidate);

  /* 去掉自身 transform 后的布局矩形（磁吸/聚光都用它，避免自反馈漂移） */
  function layoutRect(el, fresh) {
    if (!fresh && el.__umRect) { return el.__umRect; }
    var r = el.getBoundingClientRect();
    var tx = 0, ty = 0;
    var m = getComputedStyle(el).transform;
    if (m && m !== 'none') {
      var nums = m.slice(m.indexOf('(') + 1, -1).split(',');
      if (nums.length >= 16) { tx = parseFloat(nums[12]) || 0; ty = parseFloat(nums[13]) || 0; }
      else if (nums.length >= 6) { tx = parseFloat(nums[4]) || 0; ty = parseFloat(nums[5]) || 0; }
    }
    el.__umRect = {
      left: r.left - tx, top: r.top - ty, right: r.right - tx, bottom: r.bottom - ty,
      width: r.width, height: r.height
    };
    return el.__umRect;
  }

  /* ================================================ 01 · 悬停反馈 HOVER */
  function initHover(scope) {
    qsa('[data-um="hover"]', scope).forEach(function (el) { el.classList.add('um-hover'); });
  }

  /* ================================================ 02 · 下拉菜单 DROP */
  function initDrop(scope) {
    qsa('[data-um="drop"], .um-drop', scope).forEach(function (box) {
      if (box.__umDrop) { return; }
      box.__umDrop = true;
      var trigger = box.querySelector('[data-um-drop-trigger], .um-drop__trigger') || box.firstElementChild;
      var menu = box.querySelector('[data-um-drop-menu], .um-drop__menu');
      if (!trigger || !menu) { return; }
      if (!menu.id) { menu.id = 'um-drop-' + Math.random().toString(36).slice(2, 8); }
      trigger.setAttribute('aria-haspopup', 'true');
      trigger.setAttribute('aria-controls', menu.id);
      trigger.setAttribute('aria-expanded', 'false');

      var tIn = null, tOut = null, open = false, hoverLock = false;

      function setOpen(v) {
        if (open === v) { return; }
        open = v;
        box.classList.toggle('is-open', v);
        trigger.setAttribute('aria-expanded', v ? 'true' : 'false');
      }
      function openSoon() {
        clearTimeout(tOut); clearTimeout(tIn);
        if (hoverLock) { return; }
        tIn = setTimeout(function () { setOpen(true); }, px('--um-drop-delay-in', 120));
      }
      function closeSoon() {
        clearTimeout(tIn); clearTimeout(tOut);
        tOut = setTimeout(function () { setOpen(false); }, px('--um-drop-delay-out', 300));
      }

      on(box, 'pointerenter', openSoon);
      on(box, 'pointerleave', function () { hoverLock = false; closeSoon(); });
      on(box, 'focusin', function () { clearTimeout(tOut); setOpen(true); });
      on(box, 'focusout', function (e) {
        if (!box.contains(e.relatedTarget)) { setOpen(false); }
      });
      on(trigger, 'click', function (e) {
        if (e) { e.preventDefault(); }
        clearTimeout(tIn); clearTimeout(tOut);
        if (fine() && open) { hoverLock = true; setOpen(false); }   // 桌面：点一下关掉，别再被 hover 弹开
        else { setOpen(true); }
      });
      on(doc, 'pointerdown', function (e) {
        if (open && !box.contains(e.target)) { setOpen(false); }
      });
      on(doc, 'keydown', function (e) {
        if (open && e.key === 'Escape') { setOpen(false); trigger.focus(); }
      });
    });
  }

  /* ================================================ 03 · 磁吸按钮 MAGNET */
  var magX = 0, magY = 0, magRaf = false;
  function magnetStep() {
    magRaf = false;
    for (var i = 0; i < MAGNETS.length; i++) {
      var el = MAGNETS[i];
      var r = layoutRect(el);
      var range = px('--um-magnet-range', 80, el);
      var ratio = parseFloat(getComputedStyle(el).getPropertyValue('--um-magnet-ratio')) || 0.3;
      var max = px('--um-magnet-max', 12, el);
      var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      // 指针到元素外框的最短距离（框内为 0）
      var ox = Math.max(r.left - magX, magX - r.right, 0);
      var oy = Math.max(r.top - magY, magY - r.bottom, 0);
      var dist = Math.sqrt(ox * ox + oy * oy);
      if (dist < range) {
        el.classList.add('is-magnetizing');
        var tx = clamp((magX - cx) * ratio, -max, max);
        var ty = clamp((magY - cy) * ratio, -max, max);
        el.style.setProperty('--um-mag-x', tx.toFixed(2) + 'px');
        el.style.setProperty('--um-mag-y', ty.toFixed(2) + 'px');
      } else if (el.classList.contains('is-magnetizing')) {
        el.classList.remove('is-magnetizing');
        el.style.setProperty('--um-mag-x', '0px');
        el.style.setProperty('--um-mag-y', '0px');
      }
    }
  }
  function initMagnet(scope) {
    if (!fine() || reduce()) { return; }
    var found = false;
    qsa('[data-um="magnet"], .um-magnet', scope).forEach(function (el) {
      if (el.__umMag) { return; }
      el.__umMag = true;
      el.__umRect = null;
      MAGNETS.push(el);
      found = true;
    });
    if (!found || MAGNETS.__bound) { return; }
    MAGNETS.__bound = true;
    on(doc, 'pointermove', function (e) {
      magX = e.clientX; magY = e.clientY;
      if (!magRaf) { magRaf = true; raf(magnetStep); }
    }, { passive: true });
  }

  /* ================================================ 04 · 自定义光标 CURSOR */
  function initCursor() {
    // 全局生效（整站接管光标）；若某页不想要自定义光标，在 <html> 上加 data-um-cursor-off
    if (!fine() || reduce() || root.hasAttribute('data-um-cursor-off') || root.__umCursor) { return; }
    root.__umCursor = true;
    var dot = doc.createElement('div');
    var ring = doc.createElement('div');
    dot.className = 'um-cursor-dot';
    ring.className = 'um-cursor-ring';
    dot.setAttribute('aria-hidden', 'true');
    ring.setAttribute('aria-hidden', 'true');
    doc.body.appendChild(dot);
    doc.body.appendChild(ring);

    var tx = window.innerWidth / 2, ty = window.innerHeight / 2;
    var dx = tx, dy = ty, rx = tx, ry = ty;
    var down = false, running = false;
    var lag = parseFloat(getComputedStyle(root).getPropertyValue('--um-cursor-lag')) || 0.18;

    function frame() {
      dx += (tx - dx) * 0.9; dy += (ty - dy) * 0.9;          // 圆点：轻微延迟
      rx += (tx - rx) * lag; ry += (ty - ry) * lag;          // 圆环：更慢，形成拖尾
      dot.style.transform = 'translate3d(' + dx.toFixed(2) + 'px,' + dy.toFixed(2) + 'px,0)';
      ring.style.transform = 'translate3d(' + rx.toFixed(2) + 'px,' + ry.toFixed(2) + 'px,0) scale(' + (down ? .82 : 1) + ')';
      if (Math.abs(tx - rx) > .2 || Math.abs(ty - ry) > .2 || Math.abs(tx - dx) > .2 || Math.abs(ty - dy) > .2) {
        raf(frame);
      } else { running = false; }
    }
    function kick() { if (!running) { running = true; raf(frame); } }

    var HIT = 'a,button,[role="button"],summary,label,.um-cursor-target,[data-um-cursor-target]';
    on(doc, 'pointermove', function (e) { tx = e.clientX; ty = e.clientY; kick(); }, { passive: true });
    on(doc, 'pointerdown', function () { down = true; kick(); });
    on(doc, 'pointerup', function () { down = false; kick(); });
    on(doc, 'pointerover', function (e) {
      if (e.target.closest && e.target.closest(HIT)) { ring.classList.add('is-target'); }
    });
    on(doc, 'pointerout', function (e) {
      if (e.target.closest && e.target.closest(HIT)) { ring.classList.remove('is-target'); }
    });
    on(root, 'pointerenter', function () { root.classList.add('um-cursor-on'); });
    on(root, 'pointerleave', function () { root.classList.remove('um-cursor-on'); });
    root.classList.add('um-cursor-on');
  }

  /* ================================================ 05 · 光标聚光 SPOT */
  function initSpot(scope) {
    if (!fine() || reduce()) { return; }
    qsa('[data-um="spot"], .um-spot', scope).forEach(function (box) {
      if (box.__umSpot) { return; }
      box.__umSpot = true;
      box.__umRect = null;
      SPOTS.push(box);
      var px_ = 0, py_ = 0, pending = false;
      function apply() {
        pending = false;
        box.style.setProperty('--um-mx', px_ + 'px');
        box.style.setProperty('--um-my', py_ + 'px');
      }
      on(box, 'pointerenter', function () { box.classList.add('is-on'); });
      on(box, 'pointermove', function (e) {
        var r = layoutRect(box);
        px_ = e.clientX - r.left; py_ = e.clientY - r.top;
        if (!pending) { pending = true; raf(apply); }
      }, { passive: true });
      on(box, 'pointerleave', function () { box.classList.remove('is-on'); });
    });
  }

  /* ================================================ 06 · 倾斜卡片 TILT */
  function initTilt(scope) {
    if (!fine() || reduce()) { return; }
    qsa('[data-um="tilt"], .um-tilt', scope).forEach(function (box) {
      if (box.__umTilt) { return; }
      box.__umTilt = true;
      var inner = box.querySelector('.um-tilt__inner') || box;
      var glare = box.querySelector('.um-tilt__glare');
      var max = px('--um-tilt-max', 8, box);
      var tRX = 0, tRY = 0, cRX = 0, cRY = 0, gx = 50, gy = 50;
      var active = false, running = false, last = 0;

      function frame(now) {
        if (!last) { last = now; }
        var dt = Math.min(now - last, 64);
        last = now;
        var k = 1 - Math.exp(-dt / 90);                 // 时间常数 90ms → 视觉上约 300ms 复位
        cRX += (tRX - cRX) * k;
        cRY += (tRY - cRY) * k;
        inner.style.setProperty('--um-rx', cRX.toFixed(3) + 'deg');
        inner.style.setProperty('--um-ry', cRY.toFixed(3) + 'deg');
        if (glare) {
          glare.style.setProperty('--um-gx', gx.toFixed(1) + '%');
          glare.style.setProperty('--um-gy', gy.toFixed(1) + '%');
        }
        if (active || Math.abs(tRX - cRX) > .02 || Math.abs(tRY - cRY) > .02) {
          raf(frame);
        } else { running = false; last = 0; }
      }
      function kick() { if (!running) { running = true; last = 0; raf(frame); } }

      on(box, 'pointerenter', function () { active = true; box.classList.add('is-active'); kick(); });
      on(box, 'pointerleave', function () {
        active = false; tRX = 0; tRY = 0;
        box.classList.remove('is-active'); kick();
      });
      on(box, 'pointermove', function (e) {
        var r = box.getBoundingClientRect();
        var nx = (e.clientX - r.left) / r.width - .5;
        var ny = (e.clientY - r.top) / r.height - .5;
        tRX = -ny * 2 * max;
        tRY = nx * 2 * max;
        gx = (nx + .5) * 100; gy = (ny + .5) * 100;
        kick();
      }, { passive: true });
    });
  }

  /* ================================================ 07 · 滚动渐显 REVEAL */
  function initReveal(scope) {
    qsa('[data-um-stagger]', scope).forEach(function (group) {
      var step = parseFloat(group.getAttribute('data-um-stagger'));
      if (isNaN(step)) { step = px('--um-reveal-stagger', 80, group); }
      var i = 0;
      qsa('[data-um="reveal"], .um-reveal', group).forEach(function (el) {
        // 嵌套在另一个渐显元素里的，由外层带动，不重复占用延迟序号
        if (el.parentElement && el.parentElement.closest('[data-um="reveal"], .um-reveal')) { return; }
        if (!el.hasAttribute('data-um-delay')) { el.setAttribute('data-um-delay', String(Math.round(i * step))); }
        i++;
      });
    });

    var els = qsa('[data-um="reveal"], .um-reveal', scope).filter(function (el) {
      if (el.__umReveal) { return false; }
      el.__umReveal = true;
      el.classList.add('um-reveal');   // 只有 data-um="reveal" 时也要拿到隐藏态（CSS 挂在 .um-reveal:not(.is-in)）
      return true;
    });
    if (!els.length) { return; }
    void els[0].offsetWidth;    // 强制样式结算：让隐藏态先落地，之后加 .is-in 才会有淡入过渡

    if (reduce() || !('IntersectionObserver' in window)) {
      els.forEach(function (el) { el.classList.add('is-in', 'is-settled'); });
      return;
    }
    var dur = px('--um-reveal-dur', 400);
    var threshold = parseFloat(getComputedStyle(root).getPropertyValue('--um-reveal-threshold')) || 0.15;
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) { return; }
        var el = entry.target;
        var d = parseFloat(el.getAttribute('data-um-delay')) || 0;
        el.style.transitionDelay = d + 'ms';
        el.classList.add('is-in');
        io.unobserve(el);                                     // 只播一次：往回滚不再重播
        setTimeout(function () {
          el.style.transitionDelay = '';
          el.classList.add('is-settled');                     // 回收 will-change
        }, d + dur + 60);
      });
    }, { threshold: threshold, rootMargin: '0px 0px -8% 0px' });
    els.forEach(function (el) { io.observe(el); });
  }

  /* ================================================ 08 · 导航吸顶 STICKY */
  function initSticky(scope) {
    qsa('[data-um="sticky"], .um-sticky', scope).forEach(function (nav) {
      if (nav.__umSticky) { return; }
      nav.__umSticky = true;
      var trigger = px('--um-sticky-trigger', 80, nav);
      var was = null;
      function check() {
        var on_ = pageY() > trigger;
        if (on_ === was) { return; }                          // 只在跨过阈值时改一次 class
        was = on_;
        nav.classList.toggle('is-shrunk', on_);
      }
      onScroll(check);
      check();
    });
  }

  /* ======================================== 09 · 平滑滚动 + 目录高亮 SMOOTH */
  function initSmooth(scope) {
    qsa('[data-um="smooth"], .um-smooth-list', scope).forEach(function (list) {
      if (list.__umSmooth) { return; }
      list.__umSmooth = true;
      var map = [], sections = [], links = qsa('a[href^="#"]', list);
      if (!links.length) { return; }

      function setActive(el) {
        map.forEach(function (m) {
          var on_ = m.el === el;
          m.a.setAttribute('aria-current', on_ ? 'true' : 'false');
          m.a.classList.toggle('is-current', on_);
        });
      }
      links.forEach(function (a) {
        var id = (a.getAttribute('href') || '').slice(1);
        var target = id ? doc.getElementById(id) : null;
        if (!target) { return; }
        map.push({ a: a, el: target });
        if (sections.indexOf(target) < 0) { sections.push(target); }
        on(a, 'click', function (e) {
          e.preventDefault();
          scrollTo(target, { duration: px('--um-smooth-dur', 600) });
          if (window.history && history.replaceState) {
            history.replaceState(null, '', '#' + id);          // 地址栏同步，不产生跳变
          }
          setActive(target);
        });
      });
      if (!sections.length || !('IntersectionObserver' in window)) { return; }

      var seen = new Map();
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) { seen.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0); });
        var best = null, bestRatio = -1;
        seen.forEach(function (ratio, el) {
          if (ratio > bestRatio) { bestRatio = ratio; best = el; }
        });
        if (best && bestRatio > 0) { setActive(best); }
      }, {
        rootMargin: '-' + px('--um-smooth-offset', 64) + 'px 0px -55% 0px',
        threshold: [0, .15, .35, .6, 1]
      });
      sections.forEach(function (s) { io.observe(s); });
      raf(function () {                        // 首屏 / 深链进入时也立刻给出当前章节
        var line = pageY() + px('--um-smooth-offset', 64) + 1, hit = null;
        sections.forEach(function (s) {
          if (layoutRect(s).top + pageY() <= line) { hit = s; }
        });
        if (hit) { setActive(hit); }
      });
    });
  }

  /* ================================================ 10 · 回到顶部 TOP */
  function initTop(scope) {
    var btns = qsa('[data-um="top"], .um-top', scope);
    if (!btns.length && doc.body && doc.body.hasAttribute('data-um-top')) {
      var made = doc.createElement('button');
      made.type = 'button';
      made.className = 'um-top';
      made.setAttribute('aria-label', '回到顶部');
      made.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
        'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M12 19V5M5 12l7-7 7 7"/></svg>';
      doc.body.appendChild(made);
      btns = [made];
    }
    btns.forEach(function (btn) {
      if (btn.__umTop) { return; }
      btn.__umTop = true;
      if (!btn.getAttribute('aria-label')) { btn.setAttribute('aria-label', '回到顶部'); }
      var was = null;
      function check() {
        var on_ = pageY() > window.innerHeight;                 // 滚过一屏才浮出
        if (on_ === was) { return; }
        was = on_;
        btn.classList.toggle('is-on', on_);
        btn.tabIndex = on_ ? 0 : -1;                            // 隐藏时移出 Tab 序列
      }
      onScroll(check);
      check();
      on(btn, 'click', function () {
        scrollTo(0, { duration: px('--um-top-dur', 500), offset: 0 });
      });
    });
  }

  /* ------------------------------------------------------------ 入口 */
  function init(opts) {
    opts = opts || {};
    var scope = opts.scope || doc;
    var tasks = [initHover, initDrop, initMagnet, initReveal, initSticky, initSmooth, initTop,
                 initTilt, initSpot, initCursor];
    for (var i = 0; i < tasks.length; i++) {
      try { tasks[i](scope); } catch (e) { warn(e); }
    }
  }

  window.UIMotion = {
    version: '1.0.0',
    init: init,
    scrollTo: scrollTo,
    stopScroll: stopScroll,
    refresh: function () { fire(resizeCbs); },
    isReduced: reduce,
    isFinePointer: fine
  };

  if (doc.readyState === 'loading') {
    on(doc, 'DOMContentLoaded', function () { init(); });
  } else {
    init();
  }
})();
