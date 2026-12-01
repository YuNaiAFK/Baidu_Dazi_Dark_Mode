/* dumate-dark · 入口 HTML 引用的独立脚本（v4）
 *
 * 为什么有 v4：
 *   v1~v3 都在靠「写死的 CSS 颜色」猜，结果是整页被 filter:invert(1) 反色后，
 *   原本的白/亮色文字变成黑色看不见；而写进 CSS 的亮色又被反转成黑，越改越黑。
 *   客户端界面没有设计令牌层（--var 全无，颜色 372 处硬编码 #fff），
 *   靠选择器逐个点名既不可维护，也覆盖不到运行时才渲染出来的未知 DOM。
 *
 * v4 的做法：不再猜「怎么才能看清」，改成运行时测量 + 自动纠正：
 *   1) 继续用 body 级 invert 反色把整套浅色 UI 变深（背景/图片/阴影一次到位）；
 *   2) 新增扫描器：对每个有文字的节点，算出「反色之后屏幕上真正的渲染色」
 *      （含 hue-rotate 矩阵、颜色 alpha、祖先链 opacity 累积），用 WCAG 公式
 *      算对比度；低于 3:1 就地把前景改成正确极性。
 *      注意：CSS 里写的是「原始色」，所以要让屏幕上变亮，代码里反而要设深色。
 *   3) 背景是图片/渐变（无法测量）时，只对大字号标题兜底：当前已经渲染成
 *      暗字压暗底的，直接改成亮字。
 *   4) 定时 + MutationObserver 增量复测，覆盖 SPA 异步渲染的内容。
 *   5) 切到浅色时把注入的 inline 样式全部还原，不留痕迹。
 */
(function () {
  var KEY = 'dumate-dark';
  var FIX_ATTR = 'data-dm-fix';

  var CSS = [
    'html.dm-dark{background:#101216!important;color-scheme:dark}',
    /* body 底色必须是「反色后=纯黑」的白色：html 那层不在滤镜里，负责窗口底色；
       body 这层在滤镜里，写 #fff 才会被反转成 #000。之前写 #101216，反转成
       #efede9 浅色，视觉上页面底层发白，更糟的是让下方的对比度测量把
       「页面底层」当成浅色，于是把压在深色大图上的黑字判定为「可读」而跳过修正。 */
    'html.dm-dark body{background:#ffffff!important;min-height:100vh;',
    'filter:invert(1) hue-rotate(180deg) contrast(.98) brightness(.99)}',

    /* 位图/视频/画布/内嵌页再反一次：负负得正，照片保持原色；SVG 豁免 */
    'html.dm-dark img:not([src*=".svg"]):not([src^="data:image/svg"]),',
    'html.dm-dark video,html.dm-dark canvas,html.dm-dark iframe',
    '{filter:invert(1) hue-rotate(180deg)}',

    /* 透明底 + 深色字形的图片/画布（首页那两行大字很可能就是这种素材）：
       二次反转会把黑字原样保护回黑色，压在深色底上就看不见。
       判定为文字型素材的，取消二次反转、让它跟随整体反转，黑字才会变亮。 */
    'html.dm-dark img[data-dm-follow],html.dm-dark canvas[data-dm-follow]{filter:none!important}',

    /* 切换按钮本身处在反色层里，反回来保持深色胶囊外观 */
    'html.dm-dark #dumate-dark-toggle{filter:invert(1) hue-rotate(180deg)}'
  ].join('');

  if (window.__dumateDarkReady) return;
  window.__dumateDarkReady = true;

  /* ------------------------------------------------------------------ *
   * 1. 颜色与滤镜数学：把「原始声明色」换算成屏幕上的真实渲染色
   * ------------------------------------------------------------------ */

  function parseColor(str) {
    if (!str) return null;
    var s = String(str).trim();
    if (!s) return null;
    if (s === 'transparent') return [0, 0, 0, 0];
    var m = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (!m) return null;
    var p = m[1].split(/[\s,\/]+/);
    if (p.length < 3) return null;
    var r = parseFloat(p[0]), g = parseFloat(p[1]), b = parseFloat(p[2]);
    var a = p.length > 3 ? parseFloat(p[3]) : 1;
    if (isNaN(r) || isNaN(g) || isNaN(b)) return null;
    if (isNaN(a)) a = 1;
    return [r, g, b, a];
  }

  function clamp(v) { return v < 0 ? 0 : (v > 255 ? 255 : v); }

  /* hue-rotate(180deg) 的 CSS filter 矩阵 */
  var HUE_COS = Math.cos(Math.PI);
  var HUE_SIN = Math.sin(Math.PI);
  var HUE = [
    [0.213 + HUE_COS * 0.787 - HUE_SIN * 0.213, 0.715 - HUE_COS * 0.715 - HUE_SIN * 0.715, 0.072 - HUE_COS * 0.072 + HUE_SIN * 0.928],
    [0.213 - HUE_COS * 0.213 + HUE_SIN * 0.143, 0.715 + HUE_COS * 0.285 + HUE_SIN * 0.140, 0.072 - HUE_COS * 0.072 - HUE_SIN * 0.283],
    [0.213 - HUE_COS * 0.213 - HUE_SIN * 0.787, 0.715 - HUE_COS * 0.715 + HUE_SIN * 0.715, 0.072 + HUE_COS * 0.928 + HUE_SIN * 0.072]
  ];

  /* invert(1) 之后再过 hue-rotate(180deg)，即屏幕实际渲染色 */
  function render(c) {
    var r = 255 - c[0], g = 255 - c[1], b = 255 - c[2];
    return [
      clamp(HUE[0][0] * r + HUE[0][1] * g + HUE[0][2] * b),
      clamp(HUE[1][0] * r + HUE[1][1] * g + HUE[1][2] * b),
      clamp(HUE[2][0] * r + HUE[2][1] * g + HUE[2][2] * b)
    ];
  }

  function relLum(c) {
    var v = [c[0] / 255, c[1] / 255, c[2] / 255];
    for (var i = 0; i < 3; i++) {
      v[i] = v[i] <= 0.03928 ? v[i] / 12.92 : Math.pow((v[i] + 0.055) / 1.055, 2.4);
    }
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }

  function contrastRatio(a, b) {
    var l1 = relLum(a), l2 = relLum(b);
    if (l1 < l2) { var t = l1; l1 = l2; l2 = t; }
    return (l1 + 0.05) / (l2 + 0.05);
  }

  function over(fg, bg, alpha) {
    var a = alpha < 0 ? 0 : (alpha > 1 ? 1 : alpha);
    return [
      bg[0] * (1 - a) + fg[0] * a,
      bg[1] * (1 - a) + fg[1] * a,
      bg[2] * (1 - a) + fg[2] * a
    ];
  }

  function css(c) {
    return 'rgb(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ')';
  }

  /* 按「实际反转层数」把原始色换算成屏幕色。
     body 上是 1 层（invert + hue-rotate(180)），祖先再有我们自己的二次反转就变 2 层，
     两层等于没反转（hue 也转了 360），所以偶数层直接返回原色。 */
  function screenColor(c, depth) {
    if (depth % 2 === 0) return [clamp(c[0]), clamp(c[1]), clamp(c[2])];
    return render(c);
  }

  /* ------------------------------------------------------------------ *
   * 2. 背景 / 透明度回溯
   * ------------------------------------------------------------------ */

  var bgCache = null; /* 每轮重建：Map<Element, {rgb, solid}> */

  function bgInfoOf(el) {
    if (bgCache && bgCache.has(el)) return bgCache.get(el);

    var layers = [];
    var node = el;
    var solid = false;
    var imageBg = false;
    var jump = 0; /* 最近的不透明底色层离元素几层：<=2 认为「底就是它自己/紧贴的父层」 */
    while (node && node.nodeType === 1) {
      var cs;
      try { cs = getComputedStyle(node); } catch (e) { break; }
      /* 祖先有 background-image / 渐变时，真实底色无法用颜色值推断，
         后面的层都不再可信，标记为非固底处理后交给兜底分支 */
      var bi = cs.backgroundImage;
      if (bi && bi !== 'none' && (bi.indexOf('url(') >= 0 || bi.indexOf('gradient') >= 0)) {
        imageBg = true;
        break;
      }
      var bc = parseColor(cs.backgroundColor);
      if (bc && bc[3] > 0.001) {
        layers.push(bc);
        if (bc[3] >= 0.999) { solid = true; break; }
      }
      node = node.parentElement;
      jump++;
    }

    /* 从最外层往内 over 合成；没有不透明层时按页面默认浅底处理 */
    var base = [255, 255, 255];
    for (var i = layers.length - 1; i >= 0; i--) {
      base = over(layers[i], base, layers[i][3]);
    }

    /* 存「原始合成色」，由调用方按该元素的实际反转层数换算成屏幕色 */
    var info = { base: base, solid: solid, imageBg: imageBg, jump: jump };
    if (bgCache) bgCache.set(el, info);
    return info;
  }

  /* 文字浮在一张大图上（首页大标题就是这种）：祖先链上摸不到任何底色，
     只能摸到 body，于是会被误判成「浅底可读」。这里补一层结构判断。 */
  function coveredByMedia(el) {
    var box = el.parentElement;
    var hops = 0;
    while (box && hops < 2) {
      var kids = box.children;
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k === el) continue;
        var t = k.tagName;
        if (t !== 'IMG' && t !== 'VIDEO' && t !== 'CANVAS' && t !== 'PICTURE') continue;
        var cs;
        try { cs = getComputedStyle(k); } catch (e) { continue; }
        var pos = cs.position;
        if (pos === 'absolute' || pos === 'fixed' || pos === 'sticky') return true;
      }
      box = box.parentElement;
      hops++;
    }
    return false;
  }

  /* ------------------------------------------------------------------ *
   * 2.5 图片/画布分类：透明底 + 深色字形 ≠ 照片
   * ------------------------------------------------------------------ */

  var mediaCache = null;
  var diagRows = [];

  /* 祖先链上如果有我们自己的二次反转（图片/画布/内嵌页），里面的文字屏幕极性是反的：
     写「亮」反而变暗。诊断与修正都必须知道这件事。 */
  /* 反转层数：body 的全局反色算 1 层，祖先再带 filter:invert 就加一层 */
  function invertDepth(el) {
    var d = 1;
    var node = el.parentElement;
    var hops = 0;
    while (node && hops < 12) {
      if (node === document.body || node === document.documentElement) break;
      var cs;
      try { cs = getComputedStyle(node); } catch (e) { break; }
      var f = cs.filter;
      if (f && f !== 'none' && String(f).indexOf('invert') >= 0) d++;
      node = node.parentElement;
      hops++;
    }
    return d;
  }

  function invertedAncestor(el) {
    var node = el.parentElement;
    var hops = 0;
    while (node && hops < 10) {
      if (node === document.body || node === document.documentElement) return null;
      var cs;
      try { cs = getComputedStyle(node); } catch (e) { return null; }
      var f = cs.filter;
      if (f && f !== 'none' && String(f).indexOf('invert') >= 0) return node;
      node = node.parentElement;
      hops++;
    }
    return null;
  }

  function diag(kind, el, extra) {
    if (diagRows.length >= 160) return;
    var cs = null;
    try { cs = getComputedStyle(el); } catch (e) {}
    var cls = typeof el.className === 'string' ? el.className : '';
    var txt = '';
    var rect = null;
    var inv = '';
    try {
      txt = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 26);
      var rc = el.getBoundingClientRect();
      rect = [Math.round(rc.left), Math.round(rc.top), Math.round(rc.width), Math.round(rc.height)];
      var anc = invertedAncestor(el);
      if (anc) inv = anc.tagName + '.' + (typeof anc.className === 'string' ? anc.className : '').slice(0, 30);
    } catch (e) {}
    diagRows.push({
      k: kind,
      t: el.tagName + (el.id ? '#' + el.id : ''),
      c: cls.slice(0, 70),
      fs: cs ? cs.fontSize : '',
      col: cs ? cs.color : '',
      bgc: cs ? cs.backgroundColor : '',
      bgi: cs ? String(cs.backgroundImage).slice(0, 46) : '',
      x: extra || '',
      tx: txt,
      r: rect,
      inv: inv,
      d: invertDepth(el),
      ifr: (window.top !== window) ? 1 : 0
    });
  }

  /* 诊断必须小片写：localStorage 里超过约 4KB 的值会被 snappy 压缩，
     外部读不出来。每 5 条一片，key 固定 dm-dg0…dm-dg15。 */
  function flushDiag() {
    try {
      for (var s = 0; s < 40; s++) localStorage.removeItem('dm-dg' + s);
      var chunk = 4;
      for (var c = 0; c * chunk < diagRows.length; c++) {
        localStorage.setItem('dm-dg' + c, JSON.stringify(diagRows.slice(c * chunk, c * chunk + chunk)));
      }
    } catch (e) {}
  }

  function classifyMedia(el) {
    var tag = el.tagName;
    if (tag !== 'IMG' && tag !== 'CANVAS') return;
    if (el.hasAttribute('data-dm-follow')) return;
    if (mediaCache && mediaCache.has(el)) return;

    var follow = false;
    var sampled = false;
    try {
      var w = tag === 'IMG' ? (el.naturalWidth || 0) : (el.width || 0);
      var h = tag === 'IMG' ? (el.naturalHeight || 0) : (el.height || 0);
      if (w >= 8 && h >= 8) {
        var sw = Math.min(w, 140);
        var sh = Math.max(1, Math.round(sw * h / w));
        var cv = document.createElement('canvas');
        cv.width = sw;
        cv.height = sh;
        var cx = cv.getContext('2d');
        cx.drawImage(el, 0, 0, sw, sh);
        var px = cx.getImageData(0, 0, sw, sh).data;
        var tot = 0, trans = 0, lumSum = 0, lumCnt = 0;
        for (var i = 0; i < px.length; i += 4) {
          tot++;
          if (px[i + 3] < 24) { trans++; continue; }
          lumSum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          lumCnt++;
        }
        if (tot && lumCnt) {
          sampled = true;
          /* 四分之一以上透明 + 前景偏深 = 文字/线性图标，不是照片 */
          if (trans / tot > 0.25 && (lumSum / lumCnt / 255) < 0.5) follow = true;
        }
      }
    } catch (e) {
      sampled = false;
    }

    if (!sampled) {
      /* file:// 图片会污染画布，采样拿不到时用形状兜底：
         宽而矮（≥2.2:1 且高 ≤220）的素材按文字条幅处理；内联小图同理。 */
      var cw = el.clientWidth || el.width || 0;
      var ch = el.clientHeight || el.height || 0;
      var src = '';
      try { src = el.getAttribute('src') || ''; } catch (e) {}
      if (cw >= 160 && ch > 0 && ch <= 220 && (cw / ch) >= 2.2) follow = true;
      if (!follow && src.indexOf('data:image') === 0 && cw >= 120 && ch > 0 && (cw / ch) >= 1.8) follow = true;
    }

    if (mediaCache) mediaCache.set(el, follow);
    if (follow) {
      el.setAttribute('data-dm-follow', '1');
      diag('media', el, 'follow=1 sampled=' + sampled + ' ' + (el.clientWidth || 0) + 'x' + (el.clientHeight || 0));
    }
  }

  function opacityChain(el) {
    var a = 1, node = el;
    while (node && node.nodeType === 1) {
      var cs;
      try { cs = getComputedStyle(node); } catch (e) { break; }
      var o = parseFloat(cs.opacity);
      if (!isNaN(o) && o < 1) a *= o;
      if (a < 0.05) return 0.05;
      node = node.parentElement;
    }
    return a;
  }

  function hasOwnText(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim()) return true;
    }
    return false;
  }

  /* 渐变文字（background-clip:text）改 color 无效，跳过 */
  function isGradientText(cs) {
    var tf;
    try { tf = cs.webkitTextFillColor || cs.getPropertyValue('-webkit-text-fill-color'); } catch (e) { return false; }
    var c = parseColor(tf);
    return !!c && c[3] < 0.2;
  }

  /* ------------------------------------------------------------------ *
   * 3. 就地修正
   * ------------------------------------------------------------------ */

  var SKIP_TAGS = /^(script|style|noscript|title|svg|path|g|circle|rect|line|polygon|polyline|use|defs|clippath|stop|filter|lineargradient|radialgradient|text|tspan)$/i;

  function rememberStyle(el) {
    if (el.__dmPrev) return el.__dmPrev;
    var prev = {
      color: el.style.getPropertyValue('color'),
      colorPrio: el.style.getPropertyPriority('color'),
      tf: el.style.getPropertyValue('-webkit-text-fill-color'),
      tfPrio: el.style.getPropertyPriority('-webkit-text-fill-color'),
      sh: el.style.getPropertyValue('text-shadow'),
      shPrio: el.style.getPropertyPriority('text-shadow')
    };
    try { Object.defineProperty(el, '__dmPrev', { value: prev, configurable: true, writable: true }); }
    catch (e) { el.__dmPrev = prev; }
    return prev;
  }

  function setTextColor(el, rgb, halo, flipped) {
    rememberStyle(el);
    var v = css(rgb);
    el.style.setProperty('color', v, 'important');
    el.style.setProperty('-webkit-text-fill-color', v, 'important');
    /* 底是图片/渐变时测不出颜色，光靠换色可能还是糊：给字加一圈「屏幕上为深色」
       的光晕。CSS 里要写浅色，经过反色才是深色；偶数层反转（屏幕=原色）时反过来。 */
    if (halo) {
      var h = flipped ? 'rgba(0,0,0,.85)' : 'rgba(255,255,255,.9)';
      el.style.setProperty('text-shadow', '0 0 3px ' + h + ', 0 0 9px ' + h, 'important');
    }
    el.setAttribute(FIX_ATTR, '1');
  }

  function restoreAll() {
    var list = document.querySelectorAll('[' + FIX_ATTR + ']');
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      var prev = el.__dmPrev;
      if (prev) {
        if (prev.color) el.style.setProperty('color', prev.color, prev.colorPrio);
        else el.style.removeProperty('color');
        if (prev.tf) el.style.setProperty('-webkit-text-fill-color', prev.tf, prev.tfPrio);
        else el.style.removeProperty('-webkit-text-fill-color');
        if (prev.sh) el.style.setProperty('text-shadow', prev.sh, prev.shPrio);
        else el.style.removeProperty('text-shadow');
      } else {
        el.style.removeProperty('color');
        el.style.removeProperty('-webkit-text-fill-color');
        el.style.removeProperty('text-shadow');
      }
      el.removeAttribute(FIX_ATTR);
    }
  }

  /* 屏幕上要亮字 → 原始色写深；屏幕上要深字 → 原始色写浅 */
  var INK_DARK = [14, 17, 22];
  var INK_LIGHT = [242, 244, 247];

  /* 统一出口：wantLightOnScreen = 屏幕上希望是亮字。
     处在二次反转容器里时极性要翻过来，否则越写越暗。 */
  var painted = 0, retried = 0, gaveup = 0;

  function paint(el, wantLightOnScreen, depth, halo, lum) {
    var d = depth || invertDepth(el);
    var flipped = (d % 2 === 0); /* 偶数层反转 = 屏幕上是原色，极性要翻 */
    var target = flipped
      ? (wantLightOnScreen ? INK_LIGHT : INK_DARK)
      : (wantLightOnScreen ? INK_DARK : INK_LIGHT);
    setTextColor(el, target, halo, flipped);
    el.setAttribute('data-dm-ink', (target === INK_DARK) ? 'dark' : 'light');
    el.setAttribute('data-dm-try', '1');
    painted++;
    diag('paint', el, (wantLightOnScreen ? 'want-light' : 'want-dark') + ' flipped=' + flipped
      + ' depth=' + d + ' lum=' + (typeof lum === 'number' ? lum.toFixed(2) : '-')
      + (halo ? ' halo=1' : ''));
  }

  /* 修过但仍不达标的元素：翻转一次极性再写（最多 3 次），靠实测收敛，
     不依赖对滤镜层数的推断。 */
  function applyFix(el, wantLight, depth, halo, lum) {
    if (!el.hasAttribute(FIX_ATTR)) { paint(el, wantLight, depth, halo, lum); return; }
    var tried = parseInt(el.getAttribute('data-dm-try') || '1', 10);
    if (!(tried >= 1)) tried = 1;
    if (tried >= 3) {
      gaveup++;
      diag('giveup', el, 'n=' + tried + ' lum=' + (lum || 0).toFixed(2));
      return;
    }
    var lastInk = el.getAttribute('data-dm-ink') || 'dark';
    var flipTo = (lastInk === 'dark') ? INK_LIGHT : INK_DARK;
    var fd = depth || invertDepth(el);
    setTextColor(el, flipTo, true, (fd % 2 === 0));
    el.setAttribute('data-dm-ink', (lastInk === 'dark') ? 'light' : 'dark');
    el.setAttribute('data-dm-try', String(tried + 1));
    retried++;
    diag('retry', el, 'n=' + tried + ' from=' + lastInk + ' lum=' + (lum || 0).toFixed(2) + ' depth=' + depth);
  }

  function inspect(el) {
    var tag = el.tagName;
    if (tag === 'IMG' || tag === 'CANVAS') { classifyMedia(el); return; }
    if (SKIP_TAGS.test(tag)) return;
    if (el.namespaceURI && el.namespaceURI.indexOf('svg') >= 0) return;
    if (!hasOwnText(el)) return;

    var cs;
    try { cs = getComputedStyle(el); } catch (e) { return; }
    if (cs.visibility === 'hidden' || cs.display === 'none') return;
    if (isGradientText(cs)) return;

    var fg = parseColor(cs.color);
    if (!fg) return;

    var fs = parseFloat(cs.fontSize) || 14;
    var depth = invertDepth(el);
    var bg = bgInfoOf(el);
    var bgr = screenColor(bg.base, depth);
    var aEff = fg[3] * opacityChain(el);
    var fgMix = over(screenColor(fg, depth), bgr, aEff);
    var ratio = contrastRatio(fgMix, bgr);
    var fgLum = relLum(fgMix);
    var bgLum = relLum(bgr);

    /* 判据：暗底看「字本身够不够亮」（≥0.55，黑底约 10:1），亮底看对比度。
       之前 0.18 这种中灰字被算成 4.67:1「可读」而跳过，屏幕上就是灰蒙蒙一片——
       用户说的「不亮」正是这一类。只提亮、不变暗。 */
    var FLOOR = 0.55;

    /* 底色可不可信：不仅要「摸到不透明层」，还要它紧贴元素（jump<=2）。
       只能一路摸到 body 时，中间可能有绝对定位的图片/浮层盖着。 */
    var trustBg = bg.solid && bg.jump <= 2 && !bg.imageBg && !coveredByMedia(el);

    if (el.hasAttribute(FIX_ATTR)) {
      var okFixed = trustBg
        ? (bgLum < 0.18 ? (fgLum >= FLOOR && ratio >= 3) : (ratio >= 3))
        : (fgLum >= FLOOR || fgLum <= 0.22);
      if (okFixed) return;
      applyFix(el, bgLum < 0.18, depth, !trustBg, fgLum);
      return;
    }

    if (trustBg) {
      var needLight = bgLum < 0.18;   /* 屏幕底够暗才写成亮字 */
      var ok = needLight ? (fgLum >= FLOOR && ratio >= 3) : (ratio >= 3);
      if (ok) return;
      paint(el, needLight, depth, false, fgLum);
      return;
    }

    /* 底测不出来（图片/渐变/浮层盖住）：大标题、中灰字一律写成亮字 + 反向光晕，
       无论底图深浅都看得见；已经很暗（在浅景图上）或已经够亮的不动。 */
    if (fs >= 28) { paint(el, true, depth, true, fgLum); return; }
    if (fgLum >= 0.22 && fgLum < FLOOR) paint(el, true, depth, true, fgLum);
  }

  /* ------------------------------------------------------------------ *
   * 4. 调度：分片扫描，不卡界面
   * ------------------------------------------------------------------ */

  var timer = null;
  var running = false;

  /* 收集节点：连 Shadow DOM 一起走（组件库把内容放进影子根时 querySelectorAll 看不到） */
  function collectAll(root, out) {
    var list = root.querySelectorAll('*');
    for (var i = 0; i < list.length; i++) {
      var n = list[i];
      out.push(n);
      if (n.shadowRoot) collectAll(n.shadowRoot, out);
      if (out.length >= 20000) return out;
    }
    return out;
  }

  function runPass() {
    if (running) return;
    if (!document.documentElement.classList.contains('dm-dark')) return;
    if (!document.body) return;

    bgCache = new Map();
    mediaCache = new Map();
    diagRows = [];
    painted = 0; retried = 0; gaveup = 0;
    var els = collectAll(document.body, []);
    if (!els || !els.length) { bgCache = null; mediaCache = null; return; }

    running = true;
    var i = 0;
    var CHUNK = 260;

    function step() {
      var end = Math.min(i + CHUNK, els.length);
      for (; i < end; i++) {
        try { inspect(els[i]); } catch (e) { /* 单节点异常不影响整轮 */ }
      }
      if (i < els.length) {
        /* 用 setTimeout 而不是 requestAnimationFrame：rAF 在窗口不在前台、
           被遮挡或最小化时会挂起，整轮扫描会停在中途，一个字都不修。 */
        setTimeout(step, 0);
      } else {
        running = false;
        bgCache = null;
        mediaCache = null;
        /* 文档级统计：扫描面有多大、有没有需要另行处理的内嵌文档 */
        try {
          diag('doc', document.body, 'paint=' + painted + ' retry=' + retried + ' giveup=' + gaveup
            + ' els=' + els.length
            + ' iframes=' + document.querySelectorAll('iframe').length
            + ' webviews=' + document.querySelectorAll('webview').length
            + ' canvases=' + document.querySelectorAll('canvas').length
            + ' imgs=' + document.querySelectorAll('img').length);
          var frames = document.querySelectorAll('iframe,webview');
          for (var q = 0; q < frames.length && q < 4; q++) {
            diag('frame', frames[q], String(frames[q].getAttribute('src') || '').slice(0, 90));
          }
        } catch (e) {}
        flushDiag();
      }
    }
    setTimeout(step, 0);
  }

  function queue(delay) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () { timer = null; runPass(); }, delay || 300);
  }

  /* ------------------------------------------------------------------ *
   * 5. 开关 / 注入
   * ------------------------------------------------------------------ */

  function readMode() {
    try { return localStorage.getItem(KEY) || 'dark'; } catch (e) { return 'dark'; }
  }

  function ensureStyle() {
    var s = document.getElementById('dumate-dark-cover');
    if (!s) {
      s = document.createElement('style');
      s.id = 'dumate-dark-cover';
      (document.head || document.documentElement).appendChild(s);
    }
    if (s.textContent !== CSS) s.textContent = CSS;
  }

  var btn = null;
  var observer = null;

  function apply() {
    var on = readMode() !== 'light';
    document.documentElement.classList.toggle('dm-dark', on);
    ensureStyle();
    if (btn) {
      btn.textContent = on ? '\u2600' : '\u263e';
      btn.title = on ? '当前：深色（点击切浅色）' : '当前：浅色（点击切深色）';
    }
    if (on) {
      queue(60);
      setTimeout(function () { queue(0); }, 400);
      setTimeout(function () { queue(0); }, 1200);
      setTimeout(function () { queue(0); }, 2600);
    } else {
      restoreAll();
    }
  }

  function watch() {
    if (!document.body || observer || !window.MutationObserver) return;
    observer = new MutationObserver(function (records) {
      if (!document.documentElement.classList.contains('dm-dark')) return;
      for (var i = 0; i < records.length; i++) {
        var t = records[i].target;
        if (t && t.nodeType === 1 && t.closest && t.closest('#dumate-dark-toggle')) continue;
        queue(320);
        return;
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden']
    });
  }

  function boot() {
    apply();
    if (!document.body) return;

    btn = document.createElement('button');
    btn.id = 'dumate-dark-toggle';
    btn.type = 'button';
    btn.setAttribute('aria-label', '切换深色模式');
    btn.textContent = '\u2600';
    btn.style.cssText = [
      'position:fixed', 'right:14px', 'bottom:14px', 'z-index:2147483647',
      'width:34px', 'height:34px', 'border-radius:50%', 'padding:0',
      'border:1px solid rgba(255,255,255,.2)',
      'background:rgba(24,26,32,.72)', 'color:#e6e6ee',
      'font-size:14px', 'line-height:1', 'cursor:pointer',
      'box-shadow:0 4px 14px rgba(0,0,0,.35)'
    ].join(';');
    btn.onclick = function () {
      var on = document.documentElement.classList.contains('dm-dark');
      try { localStorage.setItem(KEY, on ? 'light' : 'dark'); } catch (e) {}
      apply();
    };
    document.body.appendChild(btn);
    apply();
    watch();
    /* 一启动就落一条探针：用来区分「脚本没加载」和「加载了但扫描没跑完」 */
    try {
      diagRows = [];
      diag('boot', document.body, 'v10 ' + (new Date()).toTimeString().slice(0, 8)
        + ' root=' + document.documentElement.className
        + ' bodyFilter=' + String(getComputedStyle(document.body).filter || '').slice(0, 24));
      flushDiag();
    } catch (e) {}
    window.addEventListener('load', function () { queue(200); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();