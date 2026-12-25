/* 사진 속 전화번호 읽기. 글자 읽는 프로그램(ocr/ 폴더, Tesseract.js)을 이 휴대폰 안에서 돌린다.
   사진도, 읽은 글자와 번호도 휴대폰 밖으로 나가지 않는다. */
(function () {
  'use strict';
  var worker = null, idle = 0, chain = Promise.resolve();
  var OFFICE = /관리소장|관리사무[소실]|관리[소실인]|시설관리|관리자|관리단|경비실|방재실|관리소/;
  var VENDOR = /전기|소방|승강기|엘리베이터|엘레베이터|엘리비이터|가스|수도|기계식|주차설비|미화|청소|방역|보안|정화조|통신|인터넷|고장신고|콜센터|콜센타|소방서|경찰|구청|시청/;
  var OWNER = /임대인|건물주|소유주|소유자|주인|임대문의|직접임대|임대/;
  var TENANT = /임차인|세입자|양도|양수|권리금|점주|사장|대표|예약|영업|배달|매장/;
  var BROKER = /부동산|공인중개|중개사/;
  var SHORT = /^(15|16|18)\d\d/;

  function script(src) {
    return new Promise(function (ok, no) {
      if (window.Tesseract) return ok();
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { s.remove(); no(new Error('load')); }; document.head.appendChild(s);
    });
  }
  function start() {
    clearTimeout(idle);
    if (worker) return worker;
    var at = function (p) { return new URL(p, document.baseURI).href; };
    worker = script('ocr/tesseract.min.js').then(function () {
      return window.Tesseract.createWorker('kor+eng', 1, { workerPath: at('ocr/worker.min.js'), corePath: at('ocr/tesseract-core-simd-lstm.wasm.js'), langPath: at('ocr'), workerBlobURL: false });
    });
    worker.catch(function () { worker = null; });
    return worker;
  }
  /* 다 쓴 뒤 1분이 지나면 끄고 메모리를 돌려준다. */
  function rest() {
    clearTimeout(idle);
    idle = setTimeout(function () { var w = worker; worker = null; if (w) w.then(function (x) { x.terminate(); }, function () {}); }, 60000);
  }
  function picture(blob) {
    if (window.createImageBitmap) return createImageBitmap(blob, { imageOrientation: 'from-image' }).catch(function () { return viaImg(blob); });
    return viaImg(blob);
  }
  function viaImg(blob) {
    return new Promise(function (ok, no) {
      var i = new Image(), u = URL.createObjectURL(blob);
      i.onload = function () { URL.revokeObjectURL(u); ok(i); }; i.onerror = function () { URL.revokeObjectURL(u); no(new Error('image')); }; i.src = u;
    });
  }
  function draw(im, side) {
    var k = Math.min(1.6, side / Math.max(im.width, im.height)), c = document.createElement('canvas');
    c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return { c: c, k: k };
  }
  function fmt(d) {
    if (SHORT.test(d) && d.length === 8) return d.slice(0, 4) + '-' + d.slice(4);
    var a = d.slice(0, 2) === '02' ? 2 : /^050/.test(d) ? 4 : 3;
    return d.slice(0, a) + '-' + d.slice(a, -4) + '-' + d.slice(-4);
  }
  /* 한 줄에서 전화번호를 찾는다. 0을 O로 읽는 것 같은 흔한 잘못은 숫자 옆에서만 바로잡는다. */
  function numbers(t) {
    t = t.replace(/[–—−_~]/g, '-').replace(/[OoQ]/g, function (c, i, s) { return /[\d\-]/.test(s[i - 1] || '') || /[\d\-]/.test(s[i + 1] || '') ? '0' : c; })
      .replace(/[lI|]/g, function (c, i, s) { return /\d/.test(s[i - 1] || '') && /[\d\-]/.test(s[i + 1] || '') ? '1' : c; });
    var out = [], m, used = t;
    var full = /(^|[^\d])(0(?:1[016789]|2|3[1-3]|4[1-4]|5[1-5]|6[1-4]|70|80|50\d))\s?[)\-.\s]{0,3}\s?(\d{3,4})\s?[\-.\s]{0,3}\s?(\d{4})(?!\d)/g;
    while ((m = full.exec(t))) {
      if (m[2] === '010' && m[3].length !== 4) continue;
      out.push({ d: m[2] + m[3] + m[4], fax: /(fax|팩스|f\s?[.:]?)\s*[:.)]?\s*$/i.test(t.slice(0, m.index + m[1].length)) });
      used = used.replace(m[0], ' ');
    }
    var s = /(^|[^\d\-])((?:15|16|18)\d\d)\s?-\s?(\d{4})(?!\d)/g;
    while ((m = s.exec(used))) out.push({ d: m[2] + m[3] });
    /* 지역번호 없이 적힌 간판(573-0489)은 천안·아산 지역번호 041을 붙인다. */
    var loc = /(^|[^\d\-])([2-9]\d{2})\s?-\s?(\d{4})(?![\d\-])/g;
    while ((m = loc.exec(used))) out.push({ d: '041' + m[2] + m[3], area: 1, fax: /(fax|팩스|f\s?[.:]?|£)\s*[:.)]?\s*$/i.test(used.slice(0, m.index + m[1].length)) });
    return out.filter(function (x) { return !x.fax; });
  }
  function lines(data, k) {
    var out = [];
    (data.blocks || []).forEach(function (b) { b.paragraphs.forEach(function (p) { p.lines.forEach(function (l) {
      var ws = l.words.map(function (w) { return { t: w.text, c: w.confidence, x0: w.bbox.x0 / k, x1: w.bbox.x1 / k, y0: w.bbox.y0 / k, y1: w.bbox.y1 / k }; });
      if (ws.length) out.push(ws);
    }); }); });
    return out;
  }
  function box(ws) {
    return { x0: Math.min.apply(null, ws.map(function (w) { return w.x0; })), x1: Math.max.apply(null, ws.map(function (w) { return w.x1; })), y0: Math.min.apply(null, ws.map(function (w) { return w.y0; })), y1: Math.max.apply(null, ws.map(function (w) { return w.y1; })) };
  }
  function kindOf(t) {
    if (BROKER.test(t)) return 'b';
    if (VENDOR.test(t)) return 'x';
    if (OFFICE.test(t)) return 'office';
    if (OWNER.test(t)) return 'owner';
    if (TENANT.test(t)) return 'tenant';
    return '';
  }
  /* 줄을 훑어 번호와, 말뜻이 있는 낱말 묶음의 자리를 모은다. */
  function harvest(ls) {
    var tel = [], key = [];
    ls.forEach(function (ws) {
      var txt = ws.map(function (w) { return w.t; }).join(' ');
      numbers(txt).forEach(function (n) {
        var tail = n.d.slice(-4), i = -1, j;
        for (j = 0; j < ws.length; j++) if (ws[j].t.replace(/\D/g, '').slice(0, 99).indexOf(tail) >= 0) i = j;
        if (i < 0) i = ws.length - 1;
        var a = i; while (a > 0 && ws[i].t.replace(/\D/g, '').length < 9 && /\d/.test(ws[a - 1].t) && !/[가-힣]/.test(ws[a - 1].t) && i - a < 2) a--;
        var part = ws.slice(a, i + 1), b = box(part);
        tel.push({ d: n.d, area: n.area, b: b, c: part.reduce(function (s, w) { return s + w.c; }, 0) / part.length });
      });
      /* 표에서는 한 줄에 칸이 여럿이라, 띄엄띄엄한 낱말은 따로 묶는다. */
      var g = [];
      ws.forEach(function (w) {
        var p = g[g.length - 1];
        if (p && w.x0 - p[p.length - 1].x1 < (w.y1 - w.y0) * 1.2) p.push(w); else g.push([w]);
      });
      g.forEach(function (p) { var t = p.map(function (w) { return w.t; }).join('').replace(/\s/g, ''), kd = kindOf(t); if (kd) key.push({ k: kd, soft: kd === 'tenant' && /대표|사장/.test(t) && !/임차인|세입자|양도|양수|권리금|점주/.test(t), t: t.replace(/[^가-힣]/g, '').slice(0, 14), b: box(p) }); });
    });
    return { tel: tel, key: key };
  }
  /* 번호와 같은 줄(왼쪽)이거나 바로 위아래에 있는 말 가운데 가장 가까운 것 */
  function near(t, keys) {
    var h = Math.max(8, t.b.y1 - t.b.y0), cy = (t.b.y0 + t.b.y1) / 2, best = null;
    keys.forEach(function (k) {
      var ky = (k.b.y0 + k.b.y1) / 2, dx = Math.max(0, t.b.x0 - k.b.x1, k.b.x0 - t.b.x1), dy = Math.abs(ky - cy), over = dx === 0;
      if (dy > h * (over ? 3.2 : 1.7) + dx * 0.04 || dx > h * 40) return;
      var s = dy / h * 2 + dx / h * 0.06 + (k.k === 'x' ? 0.2 : 0);
      if (!best || s < best.s) best = { s: s, k: k };
    });
    return best && best.k;
  }
  function ham(a, b) { if (a.length !== b.length) return 9; var n = 0; for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; }
  function snip(im, b) {
    var h = b.y1 - b.y0, x = Math.max(0, b.x0 - h), y = Math.max(0, b.y0 - h * 0.6), w = Math.min(im.width - x, b.x1 - b.x0 + h * 2), hh = Math.min(im.height - y, h * 2.2), k = Math.min(2, 360 / w), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hh * k)); c.getContext('2d').drawImage(im, x, y, w, hh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }
  function judge(all, im) {
    var tels = [], keys = [], text = '';
    all.forEach(function (h) { keys = keys.concat(h.key); });
    all.forEach(function (h) { h.tel.forEach(function (t) {
      var same = tels.filter(function (x) { return x.d === t.d; })[0];
      if (same) { same.n++; if (t.c > same.c) { same.c = t.c; same.b = t.b; } } else { t.n = 1; tels.push(t); }
    }); });
    /* 같은 자리를 두 번 읽어 한두 글자만 다르면 더 잘 읽힌 쪽만 남긴다. */
    tels.sort(function (a, b) { return b.n - a.n || b.c - a.c; });
    tels = tels.filter(function (t, i) {
      return !tels.slice(0, i).some(function (o) { return Math.abs((o.b.y0 + o.b.y1) / 2 - (t.b.y0 + t.b.y1) / 2) < (o.b.y1 - o.b.y0) && (ham(o.d, t.d) <= 3 || (o.area || t.area) && Math.min(o.b.x1, t.b.x1) > Math.max(o.b.x0, t.b.x0)) ? (o.alt = 1) : 0; });
    });
    var has = {}; keys.forEach(function (k) { has[k.k] = has[k.k] || k.t; });
    return tels.map(function (t) {
      var k = near(t, keys), r = { tel: fmt(t.d), kind: '', why: '', sure: t.n > 1 && !t.alt && !t.area ? 2 : 1, pic: snip(im, t.b), area: t.area || 0 };
      if (SHORT.test(t.d) || /^080/.test(t.d)) { r.kind = 'x'; r.why = '대표번호'; }
      else if (k && k.soft && has.x) { r.kind = 'x'; r.why = '업체 여러 곳이 적힌 표에 있음'; }
      else if (k) { r.kind = k.k; r.why = '사진에서 번호 옆에 「' + k.t + '」'; }
      else if (has.b) { r.kind = 'b'; r.why = '사진에 부동산 표시가 있음'; }
      else if (has.owner) { r.kind = 'owner'; r.why = '사진에 「' + has.owner + '」가 있음'; r.sure = 1; }
      else if (has.x) { r.kind = ''; r.why = '여러 업체 번호가 함께 있는 사진'; }
      else if (has.office) { r.kind = 'office'; r.why = '사진에 「' + has.office + '」가 있음'; r.sure = 1; }
      else { r.kind = 'tenant'; r.why = '가게 간판이나 안내문 번호로 보임'; r.sure = 1; }
      if (r.kind === 'x' && r.why.indexOf('번호 옆') > 0) r.why += ' (설비업체나 기관)';
      if (r.area) r.why += ' · 지역번호 041은 붙인 것';
      return r;
    });
  }
  function read(blob) {
    var im;
    return Promise.all([start(), picture(blob)]).then(function (a) {
      var w = a[0]; im = a[1];
      function pass(side, psm) {
        var d = draw(im, side);
        return w.setParameters({ tessedit_pageseg_mode: String(psm) }).then(function () { return w.recognize(d.c, {}, { text: false, blocks: true }); }).then(function (r) { return harvest(lines(r.data, d.k)); });
      }
      /* 안내문 표는 넓게(3), 흩어진 간판 글씨는 낱낱이(11). 둘을 합쳐 본다. */
      return pass(4000, 3).then(function (h1) { return pass(3000, 11).then(function (h2) { return judge([h1, h2], im); }); });
    });
  }
  window.TELSCAN = {
    read: function (blob) { var p = chain.then(function () { return read(blob); }); chain = p.catch(function () {}).then(rest); return p; },
    numbers: numbers, fmt: fmt
  };
})();
