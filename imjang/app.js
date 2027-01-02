/* 임장 기록 앱. 기록은 이 휴대폰 안에만 저장한다 (localStorage). */
(function () {
  'use strict';
  /* 화면 파일과 이 파일의 판이 잠깐 어긋나도(새로 올린 직후) 앱이 멈추지 않게, 없는 칸은 빈 칸으로 대신한다. */
  function $(id) { return document.getElementById(id) || document.createElement('div'); }
  var KEY = 'imjang.v1';
  var BKEY = 'imjang.buildings';
  var STATUS = ['공실', '영업 중', '공사 중', '거래완료', '모름'];
  var TAGS = ['즉시 입주', '1층 전면', '코너', '주차 편함', '덕트 있음', '배수 있음', '가스 있음', '기둥 있음', '단차 있음', '화장실 내부', '현수막 있음', '렌탈 있음'];
  var SRC = ['주인', '세입자', '관리실', '현수막', '다른 사무소 광고', '눈으로만 봄'];

  var st = load();
  var B = [];           // 건물 목록
  var me = null;        // {la, lo, acc, ts}
  var cur = st.cur || null;   // 지금 고른 곳 {bi|custom, name, dong, jibun, ho, since}
  var pick = { status: '', tags: {}, src: '' };
  var draft = null;     /* 적고 있는 기록. 어느 자리 것인지(at)를 함께 들고 있어 다른 호실로 섞이지 않는다. */
  var CAP = 180 * 60000;  /* 마지막 시작 뒤 3시간까지만 찍는 중으로 본다(PC 사진 정리와 같은 기준). */
  var map, layer, meMarker;
  var PH = [], idb = null, pinSrc = [];   /* PH: 사진 목록(사진 자체는 빼고 정보만). 사진은 휴대폰 안 저장소(IndexedDB)에 둔다. */
  /* 현장에서 모을 필요정보. 전화번호는 매물원장에 적히면 임장완료가 된다. */
  var NEED = [
    ['상태', function (m) { return !!m.status && m.status !== '모름'; }],
    ['시설', function (m) { return !!(m.tags && m.tags.length); }],
    ['조건', function (m) { return m.dep != null && m.rent != null; }],
    ['들은 곳', function (m) { return !!m.src; }],
    ['메모', function (m) { return !!m.memo; }],
    ['사진', function (m) { return !!(m.photo || m.cam); }]
  ];
  var cat = '';         // 분류 단추: '' 전체, r 월세, s 매매, y 예비, v 임장함, n 임장 전
  var hasCat = false;
  var VS = {}, catAuto = true;   /* VS: 건물별로 PC에 정리된 사진의 마지막 촬영일(건물 목록 파일의 vs). catAuto: 분류를 사장님이 고르지 않았다. */
  var sm = true, smN = 5;   /* sm: 단순한 첫 화면(1-2 사장님 「최대한 단순화」). 예전 화면은 「더 보기」 안에 있다. smN: 첫 화면에 보일 건물 수. */
  var PX = null;        /* 건물별 피난도·관리실 번호 사진 유무(건물 목록 파일의 px). 옛 파일에는 없다. */
  var CATS = [['', '전체'], ['f', '사진 필요'], ['t', '확보 대상'], ['r', '월세'], ['s', '매매'], ['y', '예비'], ['d', '임장완료'], ['p', '임장진행'], ['n', '임장필요'], ['x', '무임장']];

  function load() {
    try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.recs) return s; } catch (e) {}
    return { recs: [], marks: [], custom: [], cur: null, sentAt: 0 };
  }
  function persist() {
    st.cur = cur;
    try { localStorage.setItem(KEY, JSON.stringify(st)); return true; }
    catch (e) { toast('저장 공간이 부족합니다. 기록을 보낸 뒤 지워 주세요.'); return false; }
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hm(ts) { var d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function ymd(ts) { var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function toast(t) {
    var el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); el.textContent = t;
    document.body.appendChild(el); setTimeout(function () { el.remove(); }, 2600);
  }
  function dist(a, b, c, d) {
    var R = 6371000, x = (d - b) * Math.PI / 180 * Math.cos((a + c) * Math.PI / 360), y = (c - a) * Math.PI / 180;
    return Math.sqrt(x * x + y * y) * R;
  }
  function dtxt(m) { return m < 1000 ? Math.round(m / 10) * 10 + 'm' : (m / 1000).toFixed(1) + 'km'; }
  function bname(b) { return b.name || (b.dong + ' ' + b.jibun); }

  /* ---------- 건물 목록 ---------- */
  /* 건물 목록은 인터넷에 올려 두지 않는다. 받은 파일을 한 번 가져오면 이 휴대폰에 보관된다. */
  function setB(d) {
    B = d.b.map(function (x, i) { return { i: i, dong: x[0], la: x[1], lo: x[2], name: x[3], jibun: x[4], use: x[5], fl: x[6], r: x[7] || 0, s: x[8] || 0, y: x[9] || 0, hos: x[10] || [], vn: x[11] || 0, vt: x[12] || 0, on: x[13] || 0, onh: x[14] || [], tg: x[15] || [], t: (x[15] || []).length }; });
    PX = d.px || null; VS = d.vs || {};
    if (catAuto) cat = PX ? 'f' : '';   /* 열면 「사진 필요」부터 보인다(1-2 사장님 결정). */
    putShops();
    hasCat = d.b.some(function (x) { return x.length > 13; });
    $('oldfile').classList.toggle('hide', hasCat);
    $('imp').classList.add('hide');
    $('impinfo').textContent = '건물 ' + B.length + '곳 (' + (d.v || '') + ' 기준)';
    renderList(); renderMap(); renderHos();
  }
  /* 탕정 지웰 단지 상가의 동별 자리(12-28 사장님 요청). 한 지번에 여러 동이 있어 지번으로는 나뉘지 않으므로, 직접 등록한 건물처럼 저마다 고정된 id로 가른다.
     id는 기록과 사진에 남으니 바꾸지 말 것. 3단지(F~J)와 1단지는 건물 윤곽, 2단지(A~E)는 배치도를 겹쳐 잡은 자리라 몇 m 어긋날 수 있다.
     모두 다른 부동산이 광고한 적이 있는 동이라 임장필요로 시작한다(ad). */
  var DONG = [
    ['1A', '탕정지웰 1단지 단지내상가 A동', '1385', 36.785535, 127.081805], ['1B', '탕정지웰 1단지 단지내상가 B동', '1385', 36.786107, 127.083488],
    ['A', '탕정지웰시티몰 2단지 A동', '1386', 36.785074, 127.084778], ['B', '탕정지웰시티몰 2단지 B동', '1386', 36.786272, 127.084188],
    ['C', '탕정지웰시티몰 2단지 C동', '1386', 36.786787, 127.085407], ['D', '탕정지웰시티몰 2단지 D동', '1386', 36.786353, 127.085938],
    ['E', '탕정지웰시티몰 2단지 E동', '1386', 36.785622, 127.086277], ['F', '탕정지웰시티몰 3단지 F동', '1387', 36.785872, 127.086896],
    ['G', '탕정지웰시티몰 3단지 G동', '1387', 36.786596, 127.086416], ['H', '탕정지웰시티몰 3단지 H동', '1387', 36.78715, 127.086326],
    ['I', '탕정지웰시티몰 3단지 I동', '1387', 36.787396, 127.087026], ['J', '탕정지웰시티몰 3단지 J동', '1387', 36.787819, 127.08822]
  ].map(function (x) { return { dong: '탕정면 매곡리', la: x[3], lo: x[4], name: x[1], jibun: x[2], use: '단지 상가', fl: '', custom: 'jiwel-' + x[0], lab: x[0], ad: 1, alias: '지월단지내상가지웰시티몰' }; });
  /* 다른 단지 상가의 실제 자리(danji.js, 12-30 사장님 요청 「전체 다」). 위치를 확인한 상가만 들어 있고, 추정한 자리는 est로 가른다. */
  var DJ = (window.DANJI || []).map(function (x) { return { dong: x[2], la: x[4], lo: x[5], name: x[1], jibun: x[3], use: x[7] ? '단지 상가 (위치 추정)' : '단지 상가', fl: '', custom: x[0], lab: x[6], dj: 1, est: x[7], more: x[8], alias: '단지내상가' }; });
  /* 건물 목록에 이미 있는 단지는 점이 단지 한가운데 찍혀 있다. 상가가 하나뿐인 단지는 그 점을 상가 자리로 옮기고(번호와 기록은 그대로) 새 핀을 겹쳐 두지 않는다. 상가가 여럿이면 어느 동의 자료인지 모르므로 점은 그대로 둔다. */
  function putShops() {
    var by = {}, row = {};
    DJ.forEach(function (x) { var k = bkey(x.dong, x.jibun); (by[k] = by[k] || []).push(x); x.row = null; });
    B.forEach(function (b) { if (b.jibun) row[bkey(b.dong, b.jibun)] = b; });
    Object.keys(by).forEach(function (k) {
      var L = by[k], b = row[k]; if (L.length !== 1 || L[0].more) return;
      if (!b) b = B.filter(function (r) { return !r.jibun && r.la != null && /상가/.test(r.name) && dist(r.la, r.lo, L[0].la, L[0].lo) < 350 && L[0].name.replace(/[\s()]/g, '').indexOf(String(r.dong).replace(/\s+/g, '')) >= 0; })[0];
      if (!b) return;
      b.la = L[0].la; b.lo = L[0].lo; b.lab = L[0].lab; b.dj = 1; b.est = L[0].est; b.alias = L[0].name + '단지내상가'; if (!b.use) b.use = L[0].use;
      L[0].row = b;
    });
  }
  function shops() { return DJ.filter(function (x) { return !x.row || used('c:' + x.custom); }); }
  function used(id) { var has = function (x) { return x.bid === id; }; return (cur && cur.id === id) || st.marks.some(has) || st.recs.some(has) || PH.some(has) || Object.keys(st.notes || {}).some(function (k) { return has(st.notes[k]); }); }
  /* 건물 목록에 뭉뚱그려 들어 있던 지웰 상가 점(지번 없음). 동별 핀과 겹치므로, 이미 기록을 남긴 것이 아니면 감춘다. */
  function oldDong(b) {
    if (b.jibun || !/^지웰(시티몰)?$/.test(b.dong) || b.la == null || dist(b.la, b.lo, 36.7864, 127.0853) > 600) return false;
    var id = 'b:' + b.i, has = function (x) { return x.bid === id; };
    return !((cur && cur.id === id) || st.marks.some(has) || st.recs.some(has) || PH.some(has) || Object.keys(st.notes || {}).some(function (k) { return st.notes[k].dong === b.dong && !st.notes[k].jibun; }));
  }
  function allB() { return B.filter(function (b) { return !oldDong(b); }).concat(DONG, shops(), st.custom.map(function (c) { return { dong: c.dong || '새 건물', la: c.la, lo: c.lo, name: c.name, jibun: c.jibun || '', use: '직접 등록', fl: '', custom: c.id }; })); }
  function bkey(dong, jibun) { return String(dong || '').split(' ').pop() + '|' + String(jibun || '').replace(/\s+/g, ''); }
  /* 임장 기록이 있는 건물과 호실. 열쇠는 동|지번. */
  function visits() {
    var v = {};
    var notes = Object.keys(st.notes || {}).map(function (k) { return st.notes[k]; }).filter(function (n) { return n.ho && n.memo; }).map(function (n) { return { ts: 0, bid: n.bid || '', dong: n.dong, jibun: n.jibun, ho: n.ho, memo: n.memo }; });
    st.marks.concat(st.recs, phMarks(), notes).forEach(function (m) {
      if (m.end) return;
      var k = m.bid && m.bid.indexOf('c:') === 0 ? m.bid : bkey(m.dong, m.jibun);
      var e = v[k] || (v[k] = { last: 0, hos: {} });
      if (m.ts > e.last) e.last = m.ts;
      if (m.ho && m.ho !== COMMON) {
        var g = e.hos[m.ho] || (e.hos[m.ho] = {});
        NEED.forEach(function (n) { if (n[1](m)) g[n[0]] = 1; });
      }
    });
    return v;
  }
  function phMarks() { return PH.map(function (p) { return { ts: p.ts, bid: p.bid, dong: p.dong, jibun: p.jibun, ho: p.ho, photo: 1 }; }); }
  /* 필요정보 수집현황: 한 호실에 남긴 앱 기록을 모두 합쳐 본다. */
  function got(g) { return NEED.filter(function (n) { return g && g[n[0]]; }).length; }
  function miss(g) { return NEED.filter(function (n) { return !(g && g[n[0]]); }).map(function (n) { return n[0]; }); }
  function hoG(r, V) { var e = V[r.bid && r.bid.indexOf('c:') === 0 ? r.bid : bkey(r.dong, r.jibun)]; return e ? e.hos[r.ho] : null; }
  function vOf(b, V) { return V[b.custom ? 'c:' + b.custom : bkey(b.dong, b.jibun)] || null; }
  function md(ts) { var d = new Date(ts); return (d.getMonth() + 1) + '/' + d.getDate(); }
  /* 임장 단계(12-23 사장님 정의).
     d 임장완료: 전화번호를 확보했다(매물장에 주인이나 임차인 전화번호가 있다).
     p 임장진행: 실제 임장을 가서 진행이 시작됐다(앱에 기록이 있다). 필요정보 수집현황을 함께 보여 준다.
     n 임장필요: 아무것도 하지 않았고 온라인 임장만 된 상태(공부용 자료에 실려 사장님 눈에 한 번 이상 보였다. 매물장에 올린 줄도 본 것으로 친다), 또는 다른 부동산이 광고한 적이 있다(끝난 광고도 포함, 예비매물 수 y).
     x 무임장: 온라인 임장도 하지 않았고 건물 기초정보만 있다.
     건물은 매물장 줄이 모두 완료면 완료, 일부만 완료이거나 앱 기록이 있으면 진행, 아니면 필요. */
  /* 수첩에서 누르지 않았어도 PC에 정리된 사진이 있으면 다녀온 곳이다(1-2). */
  function shotDay(b) { return VS[clueKey(b)] || (b.custom && !/^jiwel-/.test(b.custom) && b.jibun && VS[bkey(b.dong, b.jibun)]) || ''; }
  function stage(b, V) {
    if (b.vt > 0 && b.vn >= b.vt) return 'd';
    if (b.vn > 0 || vOf(b, V) || shotDay(b)) return 'p';
    if (b.on || b.vt > 0 || b.y > 0 || b.ad) return 'n';
    return 'x';
  }
  /* ---------- 피난도와 관리실 번호 사진 ----------
     사장님 요청(12-30): 건물마다 두 사진이 있는지 보이고, 소유주 번호가 있으면 안 찍어도 된다. 소방·전기 같은 안전관리 표지도 관리실 번호 단서로 친다.
     PX[열쇠] = p 1 피난도 사진 있음 / o 1 관리실 번호 사진 있음, 2 추정 / n 1 관리실 번호가 매물원장에 있음 / a 1 건물 전체 주인 번호를 앎 / w 주인 번호를 아는 우리 매물 수 / m 주인 번호를 모르는 우리 매물 호실 / x 현장에서 찾아봐도 없던 것(p 피난도, o 관리실).
     전화번호는 들어 있지 않고, 이 자료는 휴대폰에만 둔다(공개 저장소에 올리지 말 것). st.clue는 현장에서 「찍었음」을 누른 표시. */
  function clueKey(b) { return b.custom ? 'c:' + b.custom : b.jibun ? bkey(b.dong, b.jibun) : 'b:' + b.i; }
  function clue(b) {
    var k = clueKey(b), x = PX && (PX[k] || (b.custom && b.jibun && PX[bkey(b.dong, b.jibun)])) || {}, l = (st.clue || {})[k] || {}, nk = b.custom ? 'c:' + b.custom : bkey(b.dong, b.jibun);
    var own = {}, any = false, whole = !!x.a, off = !!x.n, N = st.notes || {};
    if (b.custom || b.jibun) Object.keys(N).forEach(function (q) {
      if (q.slice(0, q.lastIndexOf('|')) !== nk) return;
      var t = N[q].tel || {}, ok = function (f) { return t[f] && !t[f].g && digits(t[f].t).length >= 8; };
      if (ok('office')) off = true;
      if (ok('owner')) { any = true; if (!N[q].ho || N[q].ho === COMMON) whole = true; (N[q].ho.match(/\d+/g) || []).forEach(function (h) { own[h] = 1; }); }
    });
    var miss = (x.m || []).filter(function (h) { return !(dig(h) && own[dig(h)]); });
    var no = String(x.x || '');   /* 현장에서 찾아봐도 없던 것 */
    return { k: k, p: x.p ? 1 : l.p ? 2 : no.indexOf('p') >= 0 ? 5 : 0, o: off ? 3 : x.o === 1 ? 1 : l.o ? 2 : no.indexOf('o') >= 0 ? 5 : x.o ? 4 : 0, w: (x.w || 0) + (x.m || []).length - miss.length, m: miss, skip: whole || ((x.w > 0 || any) && !miss.length && !b.t) };
  }
  var CO = ['없음', '사진 있음', '찍었음', '번호 있음', '사진 있음(추정)', '현장에 없음'];
  function clueTags(b) {
    if (!PX) return '';
    var c = clue(b);
    if (c.skip) return '<em class="t ok">주인 번호 있음 · 사진 안 찍어도 됨</em>';
    return '<em class="t ' + (c.p === 5 ? 'x' : c.p ? 'ok' : 'g') + '">피난도 ' + CO[c.p] + '</em><em class="t ' + (c.o === 5 ? 'x' : c.o ? 'ok' : 'g') + '">관리실 ' + CO[c.o] + '</em>' + (c.w && c.m.length ? '<em class="t">주인 번호 ' + c.w + '/' + (c.w + c.m.length) + '</em>' : '');
  }
  function clueNeed(b) { var c = clue(b); return c.skip ? '' : !c.p && !c.o ? '둘' : !c.p ? '피' : !c.o ? '관' : ''; }
  function renderClue() {
    var b = cur && !isSpot(cur.id) ? findB(cur.id) : null; $('cluebox').classList.toggle('hide', !b); if (!b) return;
    var c = clue(b), l = (st.clue || {})[c.k] || {};
    function row(f, name, v) {
      var can = !v || l[f];   /* 이미 있는 것은 누를 일이 없다. */
      return '<div class="clr"><span><b>' + name + '</b> <em class="t ' + (v === 5 ? 'x' : v ? 'ok' : 'g') + '">' + (!PX && !v ? '모름' : v === 3 ? '번호를 이미 앎' : CO[v]) + '</em></span>' + (can || v >= 4 ? '<button type="button" class="btn s' + (l[f] ? '' : ' o') + '" data-cl="' + f + '" aria-pressed="' + !!l[f] + '">' + (l[f] ? '✓ 찍었음' : '찍었음') + '</button>' : '') + '</div>';
    }
    $('cluebox').innerHTML = '<h2>이 건물에서 챙길 사진</h2>' + (c.skip ? '<p class="msg okm">주인 번호가 있어 두 사진은 안 찍어도 됩니다.</p>' : '') + row('p', '피난도', c.p) + row('o', '관리실 번호', c.o) +
      (c.skip ? '' : (c.m.length ? '<p class="msg">주인 번호를 모르는 우리 매물: ' + esc(c.m.join(', ')) + '</p>' : '') +
      '<p class="msg">관리실 번호는 관리실 안내판이나 소방·전기·승강기 안전관리 표지를 찍으시면 됩니다.</p>') +
      (PX ? '' : '<p class="msg warn">새 건물 목록을 가져와야 지금까지 있는 사진이 표시됩니다.</p>');
  }
  function clueTap(f) {
    var b = cur && findB(cur.id); if (!b) return;
    var k = clueKey(b), C = st.clue || (st.clue = {}), l = C[k] || (C[k] = { name: bname(b), dong: b.dong, jibun: b.jibun });
    if (l[f]) delete l[f]; else l[f] = Date.now();
    if (!l.p && !l.o) delete C[k];
    persist(); renderClue(); renderList(); autoSave();
  }
  function inCat(b, V) {
    if (!cat || (catAuto && $('q').value.trim())) return true;   /* 이름으로 찾을 때는 저절로 켜진 「사진 필요」가 건물을 가리지 않는다. */
    if (cat === 'f') return !!PX && stage(b, V) !== 'x' && !!clueNeed(b);
    if ('dpnx'.indexOf(cat) >= 0) return stage(b, V) === cat;
    return b[cat] > 0;
  }
  function renderCats(arr, V) {
    $('cats').innerHTML = CATS.map(function (c) {
      if (c[0] === 'f' && !PX) return '';
      if (!hasCat && 'rsy'.indexOf(c[0]) >= 0 && c[0]) return '';
      var n = c[0] ? arr.filter(function (b) { var k = cat, u = catAuto; cat = c[0]; catAuto = false; var ok = inCat(b, V); cat = k; catAuto = u; return ok; }).length : arr.length;
      return '<button type="button" data-c="' + c[0] + '" aria-pressed="' + ((catAuto && $('q').value.trim() ? '' : cat) === c[0]) + '">' + c[1] + ' ' + n + '</button>';
    }).join('');
  }
  function renderList() {
    var q = $('q').value.trim().replace(/\s+/g, '').toLowerCase();
    var arr = allB();
    if (q) arr = arr.filter(function (b) { return (b.name + b.dong + b.jibun + (b.alias || '')).replace(/\s+/g, '').toLowerCase().indexOf(q) >= 0; });
    var base = arr, pinAll = arr;
    if (me) { arr.forEach(function (b) { b.d = (b.la != null) ? dist(me.la, me.lo, b.la, b.lo) : 9e9; }); arr.sort(function (a, b) { return a.d - b.d; }); }
    else if (!q && !cat) arr = [];
    var V = visits();
    /* 분류 단추의 숫자는 내 위치에서 1km 안(위치가 없으면 찾은 것 전체)을 센다. */
    var near = me ? arr.filter(function (b) { return b.d <= 1000; }) : base;
    renderCats(near, V);
    arr = arr.filter(function (b) { return inCat(b, V); });
    pinSrc = pinAll.filter(function (b) { return inCat(b, V); });
    var top = arr.slice(0, q || cat ? 40 : 15);
    if (sm) { renderSm(arr, V); drawPins(null, V); return; }
    $('blist').innerHTML = top.map(function (b) {
      return '<li><button type="button" data-i="' + esc(b.custom ? 'c:' + b.custom : 'b:' + b.i) + '"><span><b>' + esc(bname(b)) + '</b><small>' +
        esc(b.dong + ' ' + b.jibun) + (b.fl ? ' · 지상 ' + esc(b.fl) + '층 건물' : '') + (b.use ? ' · ' + esc(b.use) : '') + '</small>' + tags(b, V) + '</span>' +
        (me && b.d < 9e8 ? '<i>' + dtxt(b.d) + '</i>' : '') + '</button></li>';
    }).join('') || (q ? '<li><p class="msg">찾는 건물이 없습니다. 아래에서 새로 등록할 수 있습니다.</p></li>' : '');
    drawPins(null, V);
  }
  /* 단순한 첫 화면: 가까운 건물 몇 곳의 이름, 거리, 없는 사진만 보인다. */
  var NW = { '둘': '피난도, 관리실 번호', '피': '피난도', '관': '관리실 번호' };
  function renderSm(arr, V) {
    var L = me ? arr.filter(function (b) { return b.d < 9e8; }) : [];
    $('smh').textContent = PX ? '가까운 찍을 곳' : '가까운 건물';
    $('blist').innerHTML = L.slice(0, smN).map(function (b) {
      var n = NW[PX ? clueNeed(b) : ''], sd = shotDay(b);
      return '<li><button type="button" data-i="' + esc(b.custom ? 'c:' + b.custom : 'b:' + b.i) + '"><span><b>' + esc(bname(b)) + '</b>' + (n ? '<em class="need">' + n + '</em>' : '') +
        (sd ? '<small>' + +sd.slice(4, 6) + '/' + +sd.slice(6, 8) + '에 다녀온 곳</small>' : '') + '</span><i>' + dtxt(b.d) + '</i></button></li>';
    }).join('') || (B.length ? '<li><p class="msg">' + (me ? '찍을 곳이 없습니다.' : '위치가 잡히면 가까운 곳부터 나옵니다.') + '</p></li>' : '');
    $('smore').classList.toggle('hide', L.length <= smN);
  }
  function setSm(on) {
    if (sm === on) return; sm = on; document.body.classList.toggle('sm', on);
    if (on) { $('q').value = ''; catAuto = true; cat = PX ? 'f' : ''; smN = 5; }
    renderNow();
  }
  function tags(b, V) {
    var t = [], v = vOf(b, V);
    if (b.t) t.push('<em class="t g">주인 연락처 확보 대상 ' + b.t + '</em>');
    if (b.r) t.push('<em class="t r">월세 ' + b.r + '</em>');
    if (b.s) t.push('<em class="t s">매매 ' + b.s + '</em>');
    if (b.y) t.push('<em class="t y">예비 ' + b.y + '</em>');
    var sg = stage(b, V);
    if (sg === 'd') t.push('<em class="t v">✓ 임장완료 ' + b.vn + '</em>');
    else if (sg === 'p') {
      var hs = v ? Object.keys(v.hos) : [], sum = hs.reduce(function (a, h) { return a + got(v.hos[h]); }, 0);
      t.push('<em class="t a">임장진행' + (b.vn ? ' · 완료 ' + b.vn + '/' + b.vt : '') + (hs.length ? ' · 수집 ' + sum + '/' + hs.length * NEED.length : '') + '</em>');
      var sd = shotDay(b); if (sd) t.push('<em class="t a">사진 ' + +sd.slice(4, 6) + '/' + +sd.slice(6, 8) + '</em>');
    }
    else if (sg === 'n') t.push('<em class="t n">임장필요</em>');
    else t.push('<em class="t x">무임장</em>');
    var ct = clueTags(b); if (ct) t.push(ct);
    return t.length ? '<span class="tg">' + t.join('') + '</span>' : '';
  }
  /* 핀은 가까운 목록 15곳만이 아니라, 지금 지도에 보이는 범위의 건물을 모두 그린다(많으면 300곳까지). */
  function drawPins(arr, V) {
    if (!map) return;
    V = V || visits();
    var bd = map.getBounds().pad(0.15);
    arr = pinSrc.filter(function (b) { return b.la != null && bd.contains([b.la, b.lo]); });
    if (arr.length > 300) {
      var rank = { p: 0, d: 1, n: 2, x: 3 };
      arr = arr.map(function (b) { return [b.lab && !b.dj ? -1 : b.dj && stage(b, V) === 'x' ? 16 : rank[stage(b, V)] * 10 - ((b.r || b.s) ? 5 : 0), b]; }).sort(function (a, b) { return a[0] - b[0]; }).slice(0, 300).map(function (x) { return x[1]; });
    }
    layer.clearLayers();
    arr.forEach(function (b) {
      if (b.la == null) return;
      var sg = stage(b, V), cls = (b.r || b.s) ? 'our' : (b.y ? 'yb' : 'no'), n = (b.r || 0) + (b.s || 0);
      var html = cat === 'f' && clueNeed(b) ? '<div class="pin nd">' + clueNeed(b) + '</div>' : '<div class="pin ' + (b.lab ? 'dg' : cls) + (b.est ? ' est' : '') + (b.t ? ' tg' : '') + (sg === 'd' ? ' vis' : sg === 'p' ? ' prog' : '') + '">' + ((b.dj && !b.custom && (sg === 'd' || n) ? '' : b.lab) || (sg === 'd' ? '✓' : (n || ''))) + '</div>';
      L.marker([b.la, b.lo], { title: bname(b) + (sg === 'd' ? ' (임장완료)' : sg === 'p' ? ' (임장진행)' : sg === 'n' ? ' (임장필요)' : ' (무임장)'), zIndexOffset: b.t ? 500 : b.lab ? 400 : sg === 'p' ? 300 : (n ? 200 : 0), icon: L.divIcon({ className: '', iconSize: [26, 26], html: html }) })
        .addTo(layer).on('click', function () { choose(b); });
    });
  }
  function findB(id) {
    var a = allB();
    for (var i = 0; i < a.length; i++) { if ((a[i].custom ? 'c:' + a[i].custom : 'b:' + a[i].i) === id) return a[i]; }
    return null;
  }
  function choose(b) {
    var id = b.custom ? 'c:' + b.custom : 'b:' + b.i, a = active();
    commit();
    if (a && a.bid === id) goMark(a);
    else {
      cur = { id: id, name: bname(b), dong: b.dong, jibun: b.jibun, ho: '', since: Date.now() };
      $('ho').value = '';
      /* 임장 중에 다른 건물을 고르면 그 건물에 온 것으로 보고 바로 건물 공용부터 시작한다. */
      if (a) startMark(COMMON);
    }
    persist(); renderNow(); renderHos(); show('rec');
  }

  /* 고른 건물의 호실 단추: 매물장에 있는 호실과 이미 임장한 호실 */
  function renderHos() {
    renderClue();
    var el = $('hos'); if (!cur) { el.innerHTML = ''; return; }
    var b = findB(cur.id), V = visits(), v = b ? vOf(b, V) : null, seen = v ? v.hos : {}, list = [], had = {};
    (b && b.hos || []).forEach(function (h) { list.push([h[0], h[1], h[2]]); had[h[0]] = 1; });
    Object.keys(seen).forEach(function (h) { if (!had[h]) list.push([h, '', 0]); });
    el.innerHTML = list.map(function (h) {
      var lab = (h[1].indexOf('r') >= 0 ? '월세' : '') + (h[1] === 'rs' ? '·' : '') + (h[1].indexOf('s') >= 0 ? '매매' : '');
      var sg = h[2] ? '임장완료' : (seen[h[0]] ? '임장진행 ' + got(seen[h[0]]) + '/' + NEED.length : '임장필요');
      lab += (lab ? ' · ' : '') + sg;
      return '<button type="button" data-h="' + esc(h[0]) + '" class="' + (h[2] ? 'vis' : (seen[h[0]] ? 'prog' : '')) + '">' + (h[2] ? '✓ ' : '') + esc(h[0]) + '<small>' + lab + '</small></button>';
    }).join('');
    $('tgbox').innerHTML = b && b.t ? '<b>주인 연락처 확보 대상</b> · 다른 부동산은 광고하는데 우리는 주인 연락처가 없는 자리입니다. 호실은 추정이고 값은 광고 기준입니다.<ul>' + b.tg.map(function (x) { return '<li>' + esc(x[0] + ' · ' + x[1] + ' · ' + x[2] + '평 · ' + won(x[3]) + '/' + won(x[4])) + '</li>'; }).join('') + '</ul>' : '';
    $('tgbox').classList.toggle('hide', !(b && b.t));
    $('hosmsg').textContent = list.length ? '임장완료는 전화번호를 확보한 호실, 임장진행은 현장 기록을 시작한 호실입니다. 숫자는 필요정보 ' + NEED.length + '가지 가운데 모은 수입니다.' : '';
  }

  /* ---------- 주차한 곳 ---------- */
  /* 층을 누르는 순간의 시각과 함께 이 휴대폰에만 둔다(보내기 파일에는 넣지 않는다). 지하는 위치가 안 잡혀 층은 사람이 누른다.
     누르기를 잊은 날 어제 층을 오늘 것으로 믿지 않도록, 날짜가 다르면 경고로 보여 준다. */
  var PFL = ['지상', '지하 1층', '지하 2층', '지하 3층'];
  function renderPark() {
    var p = st.park, old = p && ymd(p.ts) !== ymd(Date.now());
    $('pk-now').textContent = p ? p.fl + (p.spot ? ' · ' + p.spot : '') : '차를 세우고 층을 한 번 눌러 두세요.';
    $('pk-now').className = p ? 'pk' : 'pk off';
    $('pk-when').textContent = !p ? '' : (old ? md(p.ts) + ' ' : '오늘 ') + hm(p.ts) + '에 눌렀습니다.' + (old ? ' 오늘 누른 것이 아닙니다. 그 뒤에 차를 옮겼다면 다시 눌러 주세요.' : '');
    $('pk-when').className = 'msg' + (old ? ' warn' : '');
    $('pk-fl').innerHTML = PFL.map(function (f) { return '<button type="button" data-f="' + f + '" aria-pressed="' + !!(p && p.fl === f) + '">' + f + '</button>'; }).join('');
    $('pk-more').classList.toggle('hide', !p);
    if (document.activeElement !== $('pk-spot')) $('pk-spot').value = p && p.spot || '';
  }
  function parkAt(f) {
    st.park = { fl: f, spot: '', ts: Date.now() };
    $('pk-spot').value = '';
    if (persist()) toast('주차 ' + f + ' 기억했습니다.');
    renderPark();
  }
  /* ---------- 내 위치 ---------- */
  /* 수첩을 열거나 한참 뒤 다시 돌아오면 단추 없이도 내 위치를 찾는다(auto).
     저절로 찾을 때는 사장님이 그새 지도를 움직였거나 검색 중이면 지도를 옮기지 않는다. */
  var locSeq = 0, locTs = 0, mapTouched = false;
  function locate(auto) {
    auto = auto === true;
    if (!navigator.geolocation) { $('locmsg').textContent = '이 브라우저는 위치를 지원하지 않습니다. 이름으로 찾아 주세요.'; return; }
    var seq = ++locSeq; locTs = Date.now(); mapTouched = false;
    $('locmsg').textContent = '위치를 찾는 중입니다…'; $('locmsg').className = 'msg';
    navigator.geolocation.getCurrentPosition(function (p) {
      if (seq !== locSeq) return;   /* 나중에 다시 찾기 시작했으면 앞의 답은 버린다. */
      me = { la: p.coords.latitude, lo: p.coords.longitude, acc: Math.round(p.coords.accuracy), ts: Date.now(), auto: auto };
      $('locmsg').textContent = '내 위치를 잡았습니다 (오차 약 ' + me.acc + 'm). 가까운 순서입니다.';
      if (map) {
        if (!meMarker) meMarker = L.marker([me.la, me.lo], { icon: L.divIcon({ className: '', iconSize: [18, 18], html: '<div class="me"></div>' }), zIndexOffset: 1000, title: '내 위치' }).addTo(map);
        else meMarker.setLatLng([me.la, me.lo]);
        if (!auto || !(mapTouched || $('q').value.trim())) map.setView([me.la, me.lo], 17);
      }
      leftCheck(); renderList();
    }, function (e) {
      if (seq !== locSeq) return;
      $('locmsg').className = 'msg warn';
      $('locmsg').textContent = e.code === 1 ? '위치 권한이 꺼져 있습니다. 주소창 왼쪽 자물쇠에서 위치를 허용해 주세요.' : '위치를 찾지 못했습니다. 「내 위치」를 다시 누르거나 이름으로 찾아 주세요.';
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
  }
  /* 찍던 건물에서 멀어졌으면 그 자리를 끝낸다: 한 번 누르고 잊어도 다음 건물 사진이 앞 건물로 가지 않게(1-2).
     PC도 사진의 촬영 위치로 한 번 더 거른다. 위치가 흐리면 아무것도 하지 않는다. */
  var LEFT = 120;
  function leftCheck() {
    var a = active(); if (!a || !me || hereBusy || isSpot(a.bid) || me.acc > 50 || Date.now() - a.ts < 60000) return;
    var b = findB(a.bid), at = [];
    if (b && b.la != null) at.push([b.la, b.lo]);
    if (a.la != null && a.acc <= 100) at.push([a.la, a.lo]);
    if (!at.length || at.some(function (p) { return dist(me.la, me.lo, p[0], p[1]) <= LEFT + me.acc; })) return;
    commit();
    st.marks.push({ id: uid(), ts: Date.now(), end: 1, auto: 1, bid: '', name: '', dong: '', jibun: '', ho: '', la: null, lo: null, acc: null });
    persist(); renderNow(); renderHos(); renderRecs(); autoSave();
    toast(a.name + '에서 멀어져 그 자리를 끝냈습니다.');
  }
  /* 화면을 끄지 않고 다른 앱에 다녀온 경우: 건물 화면이 보이고 1분이 지났을 때만 다시 찾는다. */
  function relocate() {
    if ((active() || !$('v-pick').classList.contains('hide')) && Date.now() - locTs > 60000) locate(true);
  }

  /* ---------- 지금 고른 곳 ---------- */
  /* 매물지도(사장님 계정으로만 열림). 원장에 있는 호실이면 그 카드로(#c-), 아니면 그 건물의 카드로(#b-, 고른 호실이 있으면 층까지) 연다.
     카드 열쇠는 매물지도와 같은 '동지번|호수 숫자', 건물 열쇠는 '동지번'이고, 주소 끝 글자는 매물지도의 cid()와 같은 셈이다. */
  var MAP = 'https://claude.ai/artifact/LGGKYtzaeBvjC3UXgannqu';
  function cid(t) {
    var a = 0x811c9dc5, b = 0x9e3779b9;
    for (var i = 0; i < t.length; i++) { var c = t.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b); }
    return ('0000000' + (a >>> 0).toString(16)).slice(-8) + ('0000000' + (b >>> 0).toString(16)).slice(-8);
  }
  function dig(t) { return String(t || '').replace(/\D/g, ''); }
  function mapKey() {   /* 매물지도 검색에 붙여 넣을 말. 건물 이름은 두 화면이 달라서 동과 지번으로 찾는다. */
    if (!cur) return '';
    return cur.dong === '새 건물' ? (cur.jibun || cur.name) : String(cur.dong || '').split(' ').pop() + String(cur.jibun || '').replace(/\s+/g, '');
  }
  function bldHash(k, ho) {   /* 동과 지번이 다 있어야 건물을 가려낼 수 있다(매물지도 bldKey()와 같은 꼴) */
    var m = /([가-힣]+[동리가])\s*(산?\s*\d+(?:-\d+)?)/.exec(k);
    if (!m) return '';
    var fl = /^\s*\d{3,4}(?!\d)/.test(ho || '') ? Math.floor(parseInt(ho, 10) / 100) : 0;
    return '#b-' + cid((m[1] + m[2]).replace(/\s/g, '')) + (fl ? '-' + fl : '');
  }
  /* 지번이 없는 건물(직접 등록 따위)은 매물지도가 가려낼 수 없다. 저장된 위치에서 200m 안의 지번 있는 건물을 가까운 순으로 찾는다. */
  function nearB(b) {
    if (!b || b.la == null) return [];
    var had = {};
    return B.map(function (x) { return { b: x, k: String(x.dong || '').split(' ').pop() + String(x.jibun || '').replace(/\s+/g, ''), d: x.la == null ? 9e9 : dist(b.la, b.lo, x.la, x.lo) }; })
      .filter(function (x) { return x.d <= 200 && bldHash(x.k, ''); }).sort(function (x, y) { return x.d - y.d; })
      .filter(function (x) { if (had[x.k]) return false; had[x.k] = 1; return true; }).slice(0, 4);
  }
  /* 위치 없이 직접 등록한 건물: 지금 그 자리에서 찍는 중이면 위치를 한 번 받아 채운다. */
  var locTried = {};
  function fillLoc(b) {
    var a = active();
    if (!b || !b.custom || isSpot(cur.id) || b.la != null || !a || a.bid !== cur.id || locTried[cur.id] || !navigator.geolocation) return;
    locTried[cur.id] = 1;
    navigator.geolocation.getCurrentPosition(function (p) {
      var now = active();
      if (!now || now.bid !== 'c:' + b.custom || p.coords.accuracy > 150) return;   /* 그새 다른 건물로 옮겼거나 오차가 크면 두지 않는다. */
      st.custom.forEach(function (c) { if (c.id === b.custom && c.la == null) { c.la = p.coords.latitude; c.lo = p.coords.longitude; } });
      persist(); renderMap();
    }, function () {}, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
  }
  var goKey = '';
  function renderMap() {
    var k = mapKey(), b = cur ? findB(cur.id) : null, ho = cur ? dig(cur.ho) : '';
    var hit = !!(ho && b && (b.hos || []).some(function (h) { return dig(h[0]) === ho; })), bh = bldHash(k, cur ? cur.ho : '');
    var near = hit || bh ? [] : nearB(b), n = near[0];
    goKey = n ? n.k : k;
    $('gomap').href = MAP + (hit ? '#c-' + cid(k + '|' + ho) : n ? bldHash(n.k, '') : bh);
    $('gomap').textContent = hit ? '매물지도에서 ' + cur.ho + ' 보기' : n ? '매물지도에서 가장 가까운 건물 보기' : '매물지도에서 이 건물 보기';
    $('gomsg').textContent = !k ? '' : hit || bh ? '누르면 「' + k + '」를 복사합니다. 매물지도가 열리면 이 건물 카드가 바로 나옵니다. 안 나오면 검색 칸에 붙여 넣으세요.'
      : n ? '이 건물은 지번이 없어서 저장된 위치에서 가까운 건물로 엽니다: ' + bname(n.b) + ' (' + n.k + ', ' + dtxt(n.d) + '). 다른 건물이면 아래에서 고르세요.'
      : '이 건물은 지번이 없고 가까운 건물도 찾지 못해 매물지도 첫 화면으로 열립니다. 검색 칸에 동과 지번을 넣어 주세요.';
    $('gonear').innerHTML = near.slice(1).map(function (x) {
      return '<a class="btn o w" target="_blank" rel="noopener" style="text-decoration:none;margin-top:8px" href="' + MAP + bldHash(x.k, '') + '">' + esc(bname(x.b)) + ' · ' + esc(x.k) + ' · ' + dtxt(x.d) + '</a>';
    }).join('');
    if (!hit && !bh) fillLoc(b);
  }
  /* ---------- 메모와 번호 ---------- */
  /* 메모·주인·임차인 번호는 호실마다, 관리실 번호는 건물마다 하나. 적는 대로 이 휴대폰 안(localStorage)에 저장한다.
     번호는 보내기 기록 파일(payload)에 함께 넣는다(12-26 사장님 결정). 「글로 복사」에는 넣지 않는다. 사진에서 찾은 번호는 g(추정)로 표시하고 사장님이 확인하면 뗀다. */
  var COMMON = '건물 공용';
  var FN = { owner: '주인', tenant: '임차인', office: '관리실' }, shots = {}, scanN = 0, scanned = {};
  function noteBk(c) { return c.id && c.id.indexOf('c:') === 0 ? c.id : bkey(c.dong, c.jibun); }
  function hoNow() { return normHo($('ho').value) || (cur && cur.ho) || COMMON; }
  /* 402 → 402호, 201,202 → 201 202호(PC 폴더 이름과 같은 꼴), 공용 → 건물 공용 */
  function normHo(t) {
    t = String(t || '').trim(); if (!t) return '';
    if (/^(건물\s*)?공용$/.test(t)) return COMMON;
    if (/^\d+(\s*[,·\/ ]\s*\d+)*$/.test(t)) return t.split(/[^\d]+/).join(' ') + '호';
    return t;
  }
  function noteAt(c, ho, make) {
    var k = noteBk(c) + '|' + (ho || ''), N = st.notes || (st.notes = {});
    return N[k] || (make ? (N[k] = { bid: c.id && c.id.indexOf('c:') === 0 ? c.id : '', name: c.name, dong: c.dong, jibun: c.jibun, ho: ho || '', memo: '', tel: {} }) : { memo: '', tel: {} });
  }
  function telAt(c, ho, f, make) { return noteAt(c, f === 'office' ? '' : ho, make); }
  function digits(t) { return String(t || '').replace(/\D/g, ''); }
  function pretty(t) { var d = digits(t); return /^0\d{8,11}$/.test(d) && window.TELSCAN ? TELSCAN.fmt(d) : String(t || '').trim(); }
  function setTel(c, ho, f, tel, why, ph) {
    var n = telAt(c, ho, f, true);
    if (tel) n.tel[f] = { t: tel, ts: Date.now() }; else delete n.tel[f];
    if (tel && why) { n.tel[f].g = 1; n.tel[f].why = why; }
    if (tel && ph) n.tel[f].ph = ph;   /* 어느 사진에서 왔나. 직접 적은 번호에는 없다. */
    persist(); renderClue();
  }
  function renderNote(keep) {
    $('note').classList.toggle('hide', !cur); if (!cur) return;
    var ho = hoNow(), n = noteAt(cur, ho);
    var bm = ho === COMMON ? [''] : ['', COMMON];
    bm = bm.map(function (h) { return noteAt(cur, h).memo; }).filter(Boolean).join(' / ');
    $('n-where').textContent = '적는 곳: ' + cur.name + ' ' + ho + (bm ? ' · 건물 메모: ' + bm : '');
    if (keep !== 'memo') $('memo').value = n.memo || '';
    Object.keys(FN).forEach(function (f) {
      var x = telAt(cur, ho, f).tel[f], up = f !== 'office' ? noteAt(cur, '').tel[f] || (ho !== COMMON ? noteAt(cur, COMMON).tel[f] : null) : null, i = $('n-' + f);
      if (keep !== f) i.value = x ? x.t : '';
      i.placeholder = up ? '건물 전체: ' + up.t : '010-0000-0000';
      i.classList.toggle('gu', !!(x && x.g));
      var ok = x && digits(x.t).length >= 8;
      $('c-' + f).classList.toggle('hide', !ok); if (ok) $('c-' + f).href = 'tel:' + digits(x.t);
      $('g-' + f).innerHTML = x && x.g ? '<span>추정 · ' + esc(x.why) + '</span><button type="button" data-ok="' + f + '">맞음</button><button type="button" data-no="' + f + '">지우기</button>' : '';
    });
    renderCand();
  }
  function renderCand() {
    var ho = hoNow(), n = noteAt(cur, ho), L = n.cand || [], main = L.filter(function (c) { return c.kind !== 'x' && c.kind !== 'b'; }), rest = L.filter(function (c) { return c.kind === 'x' || c.kind === 'b'; });
    function row(c) {
      var at = Object.keys(FN).filter(function (f) { var x = telAt(cur, ho, f).tel[f]; return x && digits(x.t) === digits(c.tel); });
      return '<div class="cand">' + (shots[c.tel] ? '<img alt="사진에서 번호가 적힌 자리" src="' + shots[c.tel] + '">' : '') + '<b>' + esc(c.tel) + '</b>' +
        '<small>' + (at.length ? esc(at.map(function (f) { return FN[f]; }).join(', ')) + ' 번호 칸과 같음 · ' : c.kind === 'b' ? '부동산으로 보임 · ' : '') + esc(c.why) + (c.sure < 2 ? ' · 숫자를 사진과 견줘 보세요' : '') + '</small>' +
        '<div class="chips">' + Object.keys(FN).map(function (f) { return '<button type="button" data-t="' + esc(c.tel) + '" data-f="' + f + '" aria-pressed="' + (at.indexOf(f) >= 0) + '">' + FN[f] + '</button>'; }).join('') + '<button type="button" data-t="' + esc(c.tel) + '" data-f="">목록에서 빼기</button></div></div>';
    }
    $('n-cand').innerHTML = (main.length ? '<p class="msg">사진에서 찾은 번호입니다. 칸이 다르면 맞는 이름을 눌러 옮기세요.</p>' + main.map(row).join('') : '') +
      (rest.length ? '<details><summary class="msg">설비업체·부동산으로 보이는 번호 ' + rest.length + '개</summary>' + rest.map(row).join('') + '</details>' : '');
  }
  function noteInput(e) {
    if (!cur) return;
    var f = e.target.dataset.f;
    if (f) { setTel(cur, hoNow(), f, e.target.value.trim()); renderNote(f); }
    else { var nn = noteAt(cur, hoNow(), true); nn.memo = e.target.value; nn.mts = Date.now(); persist(); }
  }
  function noteClick(e) {
    var b = e.target.closest('button'); if (!b || !cur) return;
    var ho = hoNow(), f = b.dataset.f, t = b.dataset.t, d = b.dataset;
    if (d.ok) { var x = telAt(cur, ho, d.ok).tel[d.ok]; if (x) { delete x.g; x.ok = Date.now(); } persist(); renderClue(); }
    else if (d.no) setTel(cur, ho, d.no, '');
    else if (t) {
      var n = noteAt(cur, ho, true);
      /* 사진에서 온 번호는 한 칸에만 둔다: 다른 칸에 추정으로 들어가 있으면 옮긴다. */
      Object.keys(FN).forEach(function (k) { var x = telAt(cur, ho, k).tel[k]; if (x && digits(x.t) === digits(t) && (k !== f && (x.g || !f))) setTel(cur, ho, k, ''); });
      if (f) {
        var old = telAt(cur, ho, f).tel[f];
        if (old && !old.g && digits(old.t) !== digits(t) && d.sure !== '1') { d.sure = '1'; b.textContent = old.t + '를 바꿀까요? 한 번 더'; return; }
        var cd = (n.cand || []).filter(function (c) { return c.tel === t; })[0];
        setTel(cur, ho, f, t, '', cd && cd.ph || { ts: Date.now(), ho: ho, est: 1 }); telAt(cur, ho, f).tel[f].ok = Date.now(); toast(FN[f] + ' 번호에 넣었습니다.');
      } else n.cand = (n.cand || []).filter(function (c) { return c.tel !== t; });
      persist();
    } else return;
    renderNote();
  }
  /* 찍은 때: 사진 안에 적힌 촬영 시각(EXIF)을 쓰고, 없으면 앱에 담은 때를 쓴다. */
  function shotTime(blob, ts) {
    return blob.slice(0, 65536).arrayBuffer().then(function (b) {
      var a = new Uint8Array(b), t = ''; for (var i = 0; i < a.length; i++) t += String.fromCharCode(a[i]);
      var m = /(20\d\d):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(t), d = m ? new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime() : 0;
      return d && d <= Date.now() + 864e5 ? d : ts;
    }).catch(function () { return ts; });
  }
  /* 사진 한 장에서 찾은 번호를 그 사진의 호실에 붙인다. 이미 적힌 칸은 절대 덮어쓰지 않는다. */
  function match(c, found, ph) {
    var n = noteAt(c, c.ho, true), put = [], same = [];
    n.cand = n.cand || [];
    found.forEach(function (r) {
      shots[r.tel] = r.pic;
      var at = Object.keys(FN).filter(function (f) { var x = telAt(c, c.ho, f).tel[f]; return x && digits(x.t) === digits(r.tel); });
      if (at.length) same.push(FN[at[0]]);
      n.cand = n.cand.filter(function (x) { return x.tel !== r.tel; });
      n.cand.push({ tel: r.tel, kind: r.kind, why: r.why, sure: r.sure, ph: ph });
    });
    n.cand = n.cand.slice(-20);
    Object.keys(FN).forEach(function (f) {
      if (telAt(c, c.ho, f).tel[f] || f === 'tenant' && c.ho === '건물 공용') return;
      var best = found.filter(function (r) { return r.kind === f; }).sort(function (a, b) { return /소장/.test(b.why) - /소장/.test(a.why) || b.sure - a.sure; })[0];
      if (best) { setTel(c, c.ho, f, best.tel, best.why, ph); put.push(FN[f]); }
    });
    persist();
    return { put: put, same: same };
  }
  function scan(c, items) {   /* items: [{id, blob}] */
    if (!window.TELSCAN || !items.length) return;
    var all = 0, put = [], same = [], bad = 0, left = items.length;
    scanN += items.length; say();
    function say() { if (scanN) $('n-msg').textContent = '사진에서 전화번호를 찾는 중입니다. 남은 사진 ' + scanN + '장 (한 장에 십여 초에서 1분쯤 걸리고, 그동안 다른 칸을 적으셔도 됩니다)'; }
    items.forEach(function (it) {
      scanned[it.id] = 1;
      TELSCAN.read(it.blob).then(function (r) { all += r.length; return shotTime(it.blob, it.ts).then(function (t) { return match(c, r, { ts: t, ho: c.ho, fn: it.fn || '' }); }); }).then(function (m) { put = put.concat(m.put); same = same.concat(m.same); }, function () { bad++; delete scanned[it.id]; }).then(function () {
        scanN--; say();
        if (cur && noteBk(cur) === noteBk(c)) { var a = document.activeElement; renderNote(a && a.id === 'memo' ? 'memo' : a && a.dataset ? a.dataset.f : ''); }
        if (--left || scanN) return;
        $('n-msg').textContent = c.name + ' ' + c.ho + ': ' + (all ? '번호 ' + all + '개를 찾았습니다.' + (put.length ? ' ' + put.join(', ') + ' 칸에 추정으로 넣었습니다. 맞으면 「맞음」을 눌러 주세요.' : '') + (same.length ? ' ' + same.join(', ') + ' 번호와 같은 번호가 있습니다.' : '') : '사진에서 전화번호를 찾지 못했습니다. 번호가 크게 나오게 가까이서 찍으면 더 잘 읽습니다.') + (bad ? ' 읽지 못한 사진 ' + bad + '장이 있습니다. 인터넷이 되는 곳에서 다시 눌러 주세요.' : '');
      });
    });
  }
  function scanSaved() {
    if (!cur) return;
    var ho = hoNow(), L = PH.filter(function (p) { return p.bid === cur.id && (ho === COMMON || p.ho === ho) && !scanned[p.id]; }), by = {};
    if (!L.length) { $('n-msg').textContent = '새로 찾아볼 사진이 없습니다. 먼저 사진을 찍거나 앨범에서 골라 주세요.'; return; }
    dbOpen(function (d) {
      var s = d.transaction('ph').objectStore('ph'), n = 0;
      L.forEach(function (p) { var q = s.get(p.id); q.onsuccess = function () {
        if (q.result) (by[p.ho] = by[p.ho] || []).push({ id: p.id, blob: q.result.blob, ts: p.ts, fn: p.fn });
        if (++n === L.length) Object.keys(by).forEach(function (h) { scan({ id: L[0].bid, name: L[0].name, dong: L[0].dong, jibun: L[0].jibun, ho: h }, by[h]); });
      }; });
    });
  }

  function copyKey() {
    var k = goKey; if (!k) return;
    try { if (navigator.clipboard) navigator.clipboard.writeText(k).then(function () { toast('「' + k + '」 복사했습니다.'); }, function () {}); } catch (e) {}
  }
  /* 지금 찍고 있는 자리 = 마지막 시작. 「임장 끝」을 눌렀거나 3시간이 지났으면 없다. */
  function newest() { return st.marks.reduce(function (a, m) { return !a || m.ts >= a.ts ? m : a; }, null); }
  function active() { var m = newest(); return m && !m.end && Date.now() - m.ts < CAP ? m : null; }
  function goMark(m) { cur = { id: m.bid, name: m.name, dong: m.dong, jibun: m.jibun, ho: m.ho, since: m.ts }; $('ho').value = m.ho === COMMON ? '' : m.ho; }
  function here(m) { return !!(m && cur && m.bid === cur.id && m.ho === hoNow()); }
  function renderNow() {
    renderMap(); renderNote(); renderHere();
    var a = active();
    $('now').classList.toggle('on', !!a);
    $('now').classList.toggle('hide', !a && (sm || !cur));
    if (cur) { var cb = findB(cur.id); $('smname').textContent = cur.name; $('smaddr').textContent = [cur.dong, cur.jibun].filter(Boolean).join(' ') + (cb && me && cb.la != null ? ' · ' + dtxt(dist(me.la, me.lo, cb.la, cb.lo)) : ''); }
    $('nowname').textContent = a ? a.name + ' ' + a.ho : (cur ? cur.name : '');
    $('nowsince').textContent = a ? '찍는 중 · ' + hm(a.ts) + '부터 휴대폰으로 찍은 사진이 이 자리로 갑니다' : '사진 시작 전입니다. 호실이나 건물 공용을 누르면 시작합니다';
    $('nowcommon').classList.toggle('hide', sm || !!(a && a.ho === COMMON));
    $('nowend').classList.toggle('hide', !a);
    $('nowundo').classList.toggle('hide', !a || Date.now() - a.ts > 300000); $('nowundo').dataset.sure = ''; $('nowundo').textContent = '시작 취소';
    $('common').classList.toggle('on', !!(a && cur && a.bid === cur.id && a.ho === COMMON));
    $('mark').textContent = here(a) ? '✓ ' + a.ho + ' 찍는 중' : (normHo($('ho').value) ? normHo($('ho').value) + '로 시작' : '이 호실로 시작');
    renderPh(); if (!cur) return;
    renderWalk();
  }
  /* ---------- 도보 길찾기(카카오맵) ----------
     by/walk 주소는 출발과 도착이 둘 다 있어야 한다. 하나만 넣으면 카카오맵이 그것을 출발지로 읽는다.
     그래서 누를 때 지금 위치를 받아 출발지로 넣고, 위치를 못 잡으면 도착지만 넣는 link/to로 연다. */
  var KM = 'https://map.kakao.com/link/', walkBusy = false;
  function kpt(n, la, lo) { return encodeURIComponent(String(n || '').replace(/[,\/]/g, ' ').trim() || '목적지') + ',' + la + ',' + lo; }
  function renderWalk() {
    var b = findB(cur.id), has = !!(b && b.la != null);
    $('kmap').href = has ? KM + 'to/' + kpt(cur.name, b.la, b.lo)
      : KM + 'search/' + encodeURIComponent(((cur.dong === '새 건물' ? '' : cur.dong + ' ') + (cur.jibun || cur.name)).trim());
    $('kmsg').textContent = has ? '' : '이 건물은 저장된 위치가 없어서 「도보 길찾기」를 누르면 카카오맵 검색 화면이 열립니다.';
  }
  function goWalk(e) {
    var b = cur && findB(cur.id); if (!b || b.la == null) return;   /* 위치가 없으면 링크(검색) 그대로 */
    e.preventDefault(); if (walkBusy) return;
    var name = cur.name, to = kpt(name, b.la, b.lo), done = false;
    function open(from) {
      if (done) return; done = true; walkBusy = false; $('kmap').textContent = '도보 길찾기';
      if (!from) toast('지금 위치를 못 잡아 도착지만 넣었습니다. 카카오맵에서 도보를 골라 주세요.');
      var u = from ? KM + 'by/walk/' + kpt('내 위치', from.la, from.lo) + '/' + to : KM + 'to/' + to, w = window.open(u, '_blank');
      if (w) { try { w.opener = null; } catch (x) {} } else location.href = u;   /* 새 창이 막히면 이 창에서 연다. */
    }
    if (me && Date.now() - me.ts < 30000 && me.acc <= 100) { open(me); return; }
    if (!navigator.geolocation) { open(null); return; }
    walkBusy = true; $('kmap').textContent = '위치 찾는 중…';
    navigator.geolocation.getCurrentPosition(function (p) {
      open(p.coords.accuracy <= 500 ? { la: p.coords.latitude, lo: p.coords.longitude } : null);
    }, function () { open(null); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 });
    setTimeout(function () { open(null); }, 20000);   /* 권한 창을 그냥 두면 대답이 안 올 수 있다. */
  }
  function startMark(ho) {
    if (!cur) { toast('먼저 건물을 골라 주세요.'); show('pick'); return false; }
    ho = normHo(ho);
    if (!ho) { toast('호실을 적거나 건물 공용을 눌러 주세요.'); return false; }
    var a = active(), now = Date.now();
    if (draft && (draft.at.id !== cur.id || draft.at.ho !== ho)) commit();
    cur.ho = ho; $('ho').value = ho === COMMON ? '' : ho;
    if (a && a.bid === cur.id && a.ho === ho) { cur.since = a.ts; persist(); renderNow(); return true; }   /* 이미 이 자리를 찍는 중이면 시각을 바꾸지 않는다. */
    /* 방금(3초 안) 누른 시작은 지나가며 누른 것이라 새 시작으로 바꾼다. */
    if (a && now - a.ts < 3000 && !a.cam && !hasPh(a)) st.marks = st.marks.filter(function (m) { return m !== a; });
    cur.since = now;
    var fresh = me && now - me.ts < 180000;   /* 오래된 위치는 다른 건물 것이라 적지 않는다. */
    st.marks.push({ id: uid(), ts: now, bid: cur.id, name: cur.name, dong: cur.dong, jibun: cur.jibun, ho: ho, la: fresh ? me.la : null, lo: fresh ? me.lo : null, acc: fresh ? me.acc : null });
    persist(); renderNow(); renderHos(); renderRecs(); autoSave();
    toast(cur.name + ' ' + ho + ' 시작. 이제 휴대폰 카메라로 찍으세요.');
    return true;
  }
  /* ---------- 여기서 찍기 ----------
     누른 때를 먼저 적어 둔다(위치를 기다리는 사이 카메라로 넘어가도 사진이 앞 건물로 가지 않게). 그동안은 임시 자리(spot)이고,
     위치가 오면 가장 가까운 건물로 바꾼다. 위치가 없거나 오차가 크면 임시 자리로 두고 사장님이 고른다. */
  var hereBusy = false;
  function isSpot(bid) { return st.custom.some(function (c) { return c.spot && 'c:' + c.id === bid; }); }
  function bidOf(b) { return b.custom ? 'c:' + b.custom : 'b:' + b.i; }
  function hereMarks() { var h = st.here; return h ? st.marks.filter(function (m) { return !m.end && m.bid === h.bid && m.ts >= h.ts; }) : []; }
  /* 지금 찍는 자리가 이 단추로 시작한 곳이고, 아직 사진이나 글을 담지 않았을 때만 건물을 바꾼다(담은 것이 따로 떨어지지 않게). */
  function hereLive() { var a = active(), h = st.here; return !!(a && h && a.bid === h.bid && a.ts >= h.ts); }
  function hereFree() {
    var h = st.here; if (!hereLive()) return false;
    if (draft && draft.dirty && draft.at.id === h.bid) return false;
    if (PH.some(function (p) { return p.bid === h.bid && p.ts >= h.ts; }) || st.recs.some(function (x) { return x.bid === h.bid && x.ts >= h.ts; })) return false;
    return !Object.keys(st.notes || {}).some(function (k) {
      var n = st.notes[k]; if (n.bid !== h.bid) return false;
      return (n.mts || 0) >= h.ts || Object.keys(n.tel || {}).some(function (f) { return Math.max(n.tel[f].ts || 0, n.tel[f].ok || 0) >= h.ts; });
    });
  }
  function hereClean() {   /* 시작을 취소해 아무 데서도 쓰지 않는 임시 자리를 치운다. */
    st.custom = st.custom.filter(function (c) {
      var id = 'c:' + c.id, has = function (x) { return x.bid === id; };
      return !c.spot || (cur && cur.id === id) || st.marks.some(has) || st.recs.some(has) || PH.some(has) || Object.keys(st.notes || {}).some(function (k) { return has(st.notes[k]); });
    });
  }
  function hereNear(p) {
    return allB().filter(function (b) { return b.la != null && !isSpot(bidOf(b)); }).map(function (b) { return { b: b, d: dist(p.la, p.lo, b.la, b.lo) }; })
      .filter(function (x) { return x.d <= 150; }).sort(function (x, y) { return x.d - y.d; }).slice(0, 6);
  }
  function hereMove(b) {
    var h = st.here, id = bidOf(b), L = hereMarks(); if (!L.length || id === h.bid) return;
    L.forEach(function (m) { m.bid = id; m.name = bname(b); m.dong = b.dong; m.jibun = b.jibun; m.edited = Date.now(); });
    h.bid = id;
    /* 이미 이 건물을 건물 공용으로 찍던 중이면 시작이 겹치니 앞의 것을 그대로 쓴다. */
    var a = active(), before = st.marks.filter(function (m) { return m.ts < h.ts; }).reduce(function (x, m) { return !x || m.ts >= x.ts ? m : x; }, null);
    if (L.length === 1 && before && !before.end && before.bid === id && before.ho === L[0].ho && h.ts - before.ts < CAP) { st.marks = st.marks.filter(function (m) { return m !== L[0]; }); h.ts = before.ts; a = active(); }
    if (a) goMark(a);
    hereClean();
  }
  function hereDone() { hereBusy = false; persist(); renderNow(); renderHos(); renderRecs(); renderList(); autoSave(); }
  function hereStart() {
    if (hereBusy) return;
    commit(); hereClean();
    var now = Date.now(), a = active(), c = { id: uid(), name: '위치만 찍은 곳 ' + hm(now).replace(':', ''), dong: '', jibun: '', la: null, lo: null, ts: now, spot: 1 }, bid = 'c:' + c.id;
    if (a && now - a.ts < 3000 && !a.cam && !hasPh(a)) st.marks = st.marks.filter(function (m) { return m !== a; });
    var mk = { id: uid(), ts: now, bid: bid, name: c.name, dong: '새 건물', jibun: '', ho: COMMON, la: null, lo: null, acc: null };
    st.custom.push(c); st.marks.push(mk); st.here = { bid: bid, ts: now, acc: null, st: 'wait' };
    goMark(mk); hereBusy = true; persist(); renderNow(); renderHos(); show('rec');
    toast('시각을 적었습니다. 이제 카메라로 찍으셔도 됩니다.');
    var mine = function () { return st.here && st.here.ts === now; };
    var fail = function () { if (!mine()) { hereBusy = false; return; } st.here.st = 'fail'; hereDone(); };
    if (!navigator.geolocation) { fail(); return; }
    navigator.geolocation.getCurrentPosition(function (p) {
      if (!mine()) { hereBusy = false; return; }
      /* 카메라에 다녀온 뒤 늦게 온 위치는 다음 건물 것일 수 있어 쓰지 않는다. */
      if (Date.now() - now > 60000) { fail(); return; }
      var q = { la: p.coords.latitude, lo: p.coords.longitude, acc: Math.round(p.coords.accuracy) };
      me = { la: q.la, lo: q.lo, acc: q.acc, ts: Date.now() };
      c.la = q.la; c.lo = q.lo;
      hereMarks().forEach(function (m) { m.la = q.la; m.lo = q.lo; m.acc = q.acc; });
      var h = st.here, L = hereNear(q); h.la = q.la; h.lo = q.lo; h.acc = q.acc; h.st = !L.length ? 'none' : q.acc > 100 ? 'rough' : 'ok';
      if (h.st === 'ok') { if (hereFree()) hereMove(L[0].b); else h.st = 'rough'; }
      hereDone();
    }, fail, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
  }
  function renderHere() {
    var h = st.here, box = $('herebox'), on = hereLive(); box.classList.toggle('hide', !on); if (!on) return;
    var wait = h.st === 'wait' && hereBusy, L = h.la != null ? hereNear(h) : [], free = hereFree(), a = active(), rest = L.filter(function (x) { return bidOf(x.b) !== h.bid; }), spot = isSpot(h.bid);
    var acc = h.acc != null ? ' (위치 오차 약 ' + h.acc + 'm)' : '';
    var t = wait ? '위치를 찾는 중입니다. 기다리지 말고 찍으셔도 됩니다.'
      : !spot ? '가까운 건물 「' + a.name + '」로 시작했습니다' + acc + '.' + (free && rest.length ? ' 다른 건물이면 아래에서 고르세요.' : '')
      : rest.length && free ? '어느 건물인지 확실하지 않습니다' + acc + '. 아래에서 고르세요.'
      : h.la != null ? '시각과 위치를 적어 두었습니다' + acc + '. 건물은 나중에 정해도 됩니다. 간판이나 건물 이름을 한 장 찍어 주세요.'
      : '위치를 찾지 못해 시각만 적었습니다. 간판이나 건물 이름을 한 장 찍어 주세요. 위치 권한이 꺼져 있으면 주소창 왼쪽 단추에서 켤 수 있습니다.';
    box.innerHTML = '<p class="msg" style="margin:0" role="status">' + esc(t) + '</p>' + (free && !wait ? '<ul class="list">' + rest.slice(0, 4).map(function (x) {
      return '<li><button type="button" data-i="' + esc(bidOf(x.b)) + '"><span><b>' + esc(bname(x.b)) + '</b><small>' + esc((x.b.dong + ' ' + x.b.jibun).trim()) + '</small></span><i>' + dtxt(x.d) + '</i></button></li>';
    }).join('') + '</ul>' : '') + '<p class="msg" style="margin:8px 0 0">호실에서는 문의 호수 표시도 한 장 찍어 주세요. 순서는 상관없습니다.</p>';
  }
  function endTour() {
    commit();
    if (active()) st.marks.push({ id: uid(), ts: Date.now(), end: 1, bid: '', name: '', dong: '', jibun: '', ho: '', la: null, lo: null, acc: null });
    persist(); renderNow(); renderHos(); show(sm ? 'pick' : 'list');
    autoSave(true, function (ok) { toast(ok ? '임장을 끝냈습니다. 기록을 PC 폴더에 저장했습니다.' : '임장을 끝냈습니다. 「기록과 사진 보내기」로 기록 파일을 PC에 보내 주세요.'); });
  }

  /* 시작 기록: 지금 호실의 마지막 시작, 취소, 평소 카메라로 찍었다는 표시 */
  function lastMark() {
    if (!cur || !cur.ho) return null;
    return st.marks.filter(function (m) { return m.bid === cur.id && m.ho === cur.ho; }).reduce(function (a, m) { return !a || m.ts >= a.ts ? m : a; }, null);
  }
  function hasPh(m) { return PH.some(function (p) { return p.bid === m.bid && p.ho === m.ho && p.ts >= m.ts; }); }
  function delMark(id, b) {
    var m = st.marks.filter(function (x) { return x.id === id; })[0]; if (!m) return;
    if (b && b.dataset.sure !== '1') {
      var old = b.textContent; b.dataset.sure = '1'; b.textContent = hasPh(m) ? '담은 사진은 남습니다. 한 번 더 누르면 지웁니다' : '한 번 더 누르면 지웁니다';
      setTimeout(function () { if (b.isConnected && b.dataset.sure === '1') { b.dataset.sure = ''; b.textContent = old; } }, 3000);
      return;
    }
    if (b) b.dataset.sure = '';
    var was = active();
    st.marks = st.marks.filter(function (x) { return x.id !== id; });
    /* 지금 자리를 취소하면 그 앞에 찍던 자리로 돌아간다(PC도 그렇게 나눈다). */
    var a = active(); if (was && was.id === id) { commit(); if (a) goMark(a); else if (cur) { cur.ho = ''; $('ho').value = ''; } }
    persist(); renderNow(); renderHos(); renderRecs(); renderList(); autoSave();
    toast(m.end ? '임장 끝을 지웠습니다.' : m.name + ' ' + m.ho + ' 시작을 지웠습니다.' + (was && was.id === id && a ? ' 지금은 ' + a.name + ' ' + a.ho + '입니다.' : ''));
  }
  function toggleCam() {
    var m = lastMark(); if (!m) { toast('먼저 호실을 시작해 주세요.'); return; }
    if (m.cam) delete m.cam; else m.cam = 1;
    persist(); renderPh(); renderHos(); renderRecs(); renderList();
  }

  /* ---------- 기록 ---------- */
  function chips(el, items, multi, get, set) {
    el.innerHTML = items.map(function (t) { return '<button type="button" aria-pressed="' + (get(t) ? 'true' : 'false') + '">' + esc(t) + '</button>'; }).join('');
    el.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      touch(); set(b.textContent); chips(el, items, multi, get, set); keep();
    };
  }
  function renderChips() {
    chips($('c-status'), STATUS, false, function (t) { return pick.status === t; }, function (t) { pick.status = pick.status === t ? '' : t; });
    chips($('c-tags'), TAGS, true, function (t) { return !!pick.tags[t]; }, function (t) { if (pick.tags[t]) delete pick.tags[t]; else pick.tags[t] = 1; });
    chips($('c-src'), SRC, false, function (t) { return pick.src === t; }, function (t) { pick.src = pick.src === t ? '' : t; });
  }
  function num(id) { var v = String($(id).value || '').trim(); return v === '' ? null : Number(v); }
  var FF = ['f-dep', 'f-rent', 'f-prem', 'f-mng'];
  function clearForm() {
    pick = { status: '', tags: {}, src: '' }; draft = null; st.draft = null;
    FF.forEach(function (i) { $(i).value = ''; });
    $('save2').textContent = '저장'; renderChips();
  }
  /* 칸을 건드리면 지금 자리의 초안을 만들고, 바뀔 때마다 휴대폰에 남긴다(카메라에 다녀와 화면이 새로 열려도 남게). */
  function touch() {
    if (!cur) return;
    var ho = hoNow();
    if (draft && (draft.at.id !== cur.id || draft.at.ho !== ho)) commit();
    if (!draft) draft = { at: { id: cur.id, name: cur.name, dong: cur.dong, jibun: cur.jibun, ho: ho }, edit: null };
    draft.dirty = 1;
  }
  function keep() {
    if (!draft) return;
    draft.pick = pick; draft.f = FF.map(num); st.draft = draft; persist();
  }
  function restore() {
    var d = st.draft; if (!d || !d.at) return;
    draft = d; pick = d.pick || pick; (d.f || []).forEach(function (v, i) { $(FF[i]).value = v == null ? '' : v; });
    if (d.edit) $('save2').textContent = '고친 내용 저장';
    renderChips();
  }
  /* 적던 것을 그 자리의 기록으로 남긴다. 자리를 옮기거나 끝내거나 보낼 때 저절로 불린다. */
  function commit() {
    var d = draft; if (!d) return null;
    if (!d.dirty) { clearForm(); return null; }
    var v = FF.map(num), any = pick.status || pick.src || Object.keys(pick.tags).length || v.some(function (x) { return x != null; });
    var r = d.edit ? st.recs.filter(function (x) { return x.id === d.edit; })[0] : null;
    if (!r && !any) { clearForm(); return null; }
    var fresh = me && Date.now() - me.ts < 180000;
    if (!r) { r = { id: uid(), ts: Date.now(), bid: d.at.id, name: d.at.name, dong: d.at.dong, jibun: d.at.jibun, ho: d.at.ho, la: fresh ? me.la : null, lo: fresh ? me.lo : null, acc: fresh ? me.acc : null }; st.recs.push(r); }
    else r.edited = Date.now();
    r.status = pick.status; r.tags = Object.keys(pick.tags); r.src = pick.src;
    r.dep = v[0]; r.rent = v[1]; r.prem = v[2]; r.mng = v[3];
    r.memo = noteAt(d.at, d.at.ho).memo || '';
    clearForm(); persist(); renderRecs(); hdr();
    return r;
  }
  function save() {
    if (!cur) { toast('먼저 건물을 골라 주세요.'); show('pick'); return; }
    var ho = hoNow(), memo = $('memo').value.trim(), r = commit();
    if (!r && !memo) { toast('적은 내용이 없습니다. 사진만 찍으셔도 됩니다.'); return; }
    if (!r) { toast('메모를 저장했습니다.'); renderHos(); renderList(); return; }
    var left = miss(hoG(r, visits()));
    toast(r.name + ' ' + r.ho + ' 저장했습니다.' + (left.length ? ' 남은 필요정보: ' + left.join(', ') : ' 필요정보를 다 모았습니다.'));
    var a = active(); if (a && (r.bid !== a.bid || r.ho !== a.ho) && ho === r.ho) goMark(a);   /* 옛 기록을 고친 뒤에는 지금 찍는 자리로 돌아간다. */
    persist(); renderNow(); renderHos(); renderList(); autoSave();
  }
  function won(v) { return v == null ? '' : v.toLocaleString('ko-KR'); }
  function line(r) {
    var p = [];
    if (r.status) p.push(r.status);
    if (r.dep != null || r.rent != null) p.push('보증금 ' + (won(r.dep) || '?') + ' / 월세 ' + (won(r.rent) || '?'));
    if (r.prem != null) p.push('권리금 ' + won(r.prem));
    if (r.mng != null) p.push('관리비 ' + won(r.mng));
    if (r.src) p.push('들은 곳: ' + r.src);
    if (r.tags && r.tags.length) p.push(r.tags.join(', '));
    return p.join(' · ');
  }
  function renderRecs() {
    var recs = st.recs.slice().sort(function (a, b) { return b.ts - a.ts; }), V = visits();
    $('lh').textContent = '기록 ' + recs.length + '건';
    $('recs').innerHTML = recs.map(function (r) {
      return '<div class="rec"><b>' + esc(r.name + ' ' + r.ho) + '</b><p>' + esc(ymd(r.ts) + ' ' + hm(r.ts) + ' · ' + r.dong + ' ' + r.jibun) + '</p><p>' + esc(line(r)) + '</p>' +
        (r.memo ? '<p>' + esc(r.memo) + '</p>' : '') + needLine(hoG(r, V)) +
        '<div class="row"><button type="button" data-e="' + esc(r.id) + '">고치기</button><button type="button" data-d="' + esc(r.id) + '">지우기</button></div></div>';
    }).join('') || '<p class="msg" style="margin:0">아직 기록이 없습니다.</p>';
    var ms = st.marks.slice().sort(function (a, b) { return b.ts - a.ts; });
    if (!$('marks').querySelector('.mked')) $('marks').innerHTML = ms.slice(0, 60).map(function (m, i) {
      var to = i ? ms[i - 1].ts : 0, same = to && ymd(to) === ymd(m.ts) && to - m.ts < CAP;
      return '<div class="rec" data-k="' + esc(m.id) + '"><b>' + (m.end ? (m.auto ? '자리 끝 (멀어져서 저절로)' : '임장 끝') : esc(m.name + ' ' + m.ho)) + '</b><p>' + esc(ymd(m.ts) + ' ' + hm(m.ts) + (m.end ? '' : same ? ' ~ ' + hm(to) + ' 사진' : ' 시작')) + (m.cam ? ' · 평소 카메라로 찍음' : '') + '</p>' +
        '<div class="row">' + (m.end ? '' : '<button type="button" data-me="' + esc(m.id) + '">시각·호실 고치기</button><button type="button" data-ma="' + esc(m.id) + '">뒤에 하나 넣기</button>') + '<button type="button" data-m="' + esc(m.id) + '">지우기</button></div></div>';
    }).join('') || '<p class="msg" style="margin:0">아직 시작한 호실이 없습니다.</p>';
    $('mh').textContent = '사진 자리 ' + st.marks.filter(function (m) { return !m.end; }).length + '곳';
    var sa = st.sentAt || 0, n = st.recs.filter(function (r) { return r.ts > sa || (r.edited || 0) > sa; }).length + st.marks.filter(function (m) { return m.ts > sa || (m.edited || 0) > sa; }).length;
    Object.keys(st.notes || {}).forEach(function (k) { var x = st.notes[k]; if ((x.mts || 0) > sa) n++; Object.keys(x.tel || {}).forEach(function (f) { if (Math.max(x.tel[f].ts || 0, x.tel[f].ok || 0) > sa) n++; }); });
    $('sent').textContent = st.sentAt ? '마지막으로 보낸 때: ' + ymd(st.sentAt) + ' ' + hm(st.sentAt) + ' · 그 뒤 새로 적거나 시작한 것 ' + n + '건' : '';
  }
  /* 시작 시각과 호실 고치기: 시작을 늦게 누르거나 빠뜨린 것을 보내기 전에 바로잡는다. */
  function markEdit(id) {
    var m = st.marks.filter(function (x) { return x.id === id; })[0], box = $('marks').querySelector('[data-k="' + id + '"]'); if (!m || !box) return;
    var old = $('marks').querySelector('.mked'); if (old) { old.classList.remove('mked'); renderRecs(); box = $('marks').querySelector('[data-k="' + id + '"]'); }
    box.classList.add('mked');
    box.innerHTML = '<b>' + esc(m.name) + '</b><div class="grid"><div><label for="mk-t">시작 시각</label><input type="time" id="mk-t" value="' + hm(m.ts) + '"></div><div><label for="mk-h">호실</label><input type="text" id="mk-h" value="' + esc(m.ho) + '" autocomplete="off"></div></div>' +
      '<div class="row"><button type="button" data-ms="' + esc(id) + '">고친 내용 저장</button><button type="button" data-mx="1">그만두기</button></div>';
  }
  function markSave(id) {
    var m = st.marks.filter(function (x) { return x.id === id; })[0], t = /^(\d\d):(\d\d)/.exec($('mk-t').value), ho = normHo($('mk-h').value); if (!m) return;
    if (!t || !ho) { toast('시각과 호실을 적어 주세요.'); return; }
    var d = new Date(m.ts); if (hm(m.ts) !== t[1] + ':' + t[2]) d.setHours(+t[1], +t[2], 0, 0);
    if (d.getTime() > Date.now()) { toast('아직 오지 않은 시각입니다.'); return; }
    var was = active(); m.ts = d.getTime(); m.ho = ho; m.edited = Date.now();
    $('marks').innerHTML = ''; var a = active();
    if (a && was && (was.id === id || a.id !== was.id)) { commit(); goMark(a); }
    persist(); renderNow(); renderHos(); renderRecs(); renderList(); autoSave();
    toast('고쳤습니다. 이미 PC에서 정리가 끝난 사진은 옮겨지지 않습니다.');
  }
  function markAdd(id) {
    var ms = st.marks.slice().sort(function (a, b) { return a.ts - b.ts; }), i = ms.findIndex(function (x) { return x.id === id; }), m = ms[i]; if (!m) return;
    var to = Math.min(ms[i + 1] ? ms[i + 1].ts : Infinity, Date.now()), n = { id: uid(), ts: Math.floor((m.ts + Math.min(to, m.ts + 1200000)) / 2), bid: m.bid, name: m.name, dong: m.dong, jibun: m.jibun, ho: COMMON, la: null, lo: null, acc: null, edited: Date.now() };
    st.marks.push(n); var a = active(); if (a === n) { commit(); goMark(n); }
    $('marks').innerHTML = ''; persist(); renderNow(); renderHos(); renderRecs(); autoSave(); markEdit(n.id);
  }
  function needLine(g) {
    var m = miss(g);
    return '<p class="need">필요정보 ' + got(g) + '/' + NEED.length + (m.length ? ' · 남은 것: ' + esc(m.join(', ')) : ' · 다 모았습니다. 전화번호가 매물원장에 적히면 임장완료가 됩니다.') + '</p>';
  }
  function edit(id) {
    var r = st.recs.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    commit();
    cur = { id: r.bid, name: r.name, dong: r.dong, jibun: r.jibun, ho: r.ho, since: Date.now() };
    draft = { at: { id: r.bid, name: r.name, dong: r.dong, jibun: r.jibun, ho: r.ho }, edit: id }; pick = { status: r.status || '', tags: {}, src: r.src || '' };
    (r.tags || []).forEach(function (t) { pick.tags[t] = 1; });
    $('ho').value = r.ho === COMMON ? '' : r.ho; $('f-dep').value = r.dep == null ? '' : r.dep; $('f-rent').value = r.rent == null ? '' : r.rent;
    $('f-prem').value = r.prem == null ? '' : r.prem; $('f-mng').value = r.mng == null ? '' : r.mng;
    /* 호실에 적어 둔 메모와 옛 기록의 메모가 다르면 둘 다 남긴다. */
    var nt = noteAt(cur, r.ho, true), om = r.memo || ''; if (om && (nt.memo || '').indexOf(om) < 0) { nt.memo = nt.memo ? om + '\n' + nt.memo : om; }
    keep(); $('save2').textContent = '고친 내용 저장'; renderChips(); renderNow(); renderHos(); show('rec');
  }
  function del(id) {
    var r = st.recs.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    var b = document.querySelector('[data-d="' + id + '"]');
    if (b && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 지웁니다'; setTimeout(function () { if (b.isConnected) { b.dataset.sure = ''; b.textContent = '지우기'; } }, 3000); return; }
    st.recs = st.recs.filter(function (x) { return x.id !== id; }); if (draft && draft.edit === id) clearForm(); persist(); renderRecs(); hdr();
  }

  /* ---------- 보내기 ---------- */
  /* 메모와 번호. guess가 1이면 사진에서 읽은 뒤 아직 「맞음」을 누르지 않은 추정 번호, ok가 1이면 사진에서 와서 사장님이 확인한 번호,
     photo가 비어 있으면 직접 적은 번호다. 번호는 모두 출처와 함께 매물원장에
     새 줄로 옮기고, guess가 1이면 「추정」이라고 적는다(12-26 사장님 결정). */
  function noteOut() {
    return Object.keys(st.notes || {}).map(function (k) { return st.notes[k]; }).filter(function (n) { return n.memo || Object.keys(n.tel || {}).length; }).map(function (n) {
      var tel = {}; Object.keys(n.tel || {}).forEach(function (f) { var x = n.tel[f]; 
        /* 12-26 밤 판까지는 「맞음」을 누르면 사진 표시가 지워졌다. 사진에서 찾은 목록에 같은 번호가 있으면 사진에서 온 것으로 본다. */
        var c = !x.ph && !x.g ? Object.keys(st.notes).map(function (k) { return st.notes[k]; }).filter(function (m) { return m.dong === n.dong && m.jibun === n.jibun && (f === 'office' || m.ho === n.ho) && (m.cand || []).some(function (c) { return digits(c.tel) === digits(x.t); }); })[0] : null;
        var ph = x.ph || (c ? { ts: x.ts, ho: c.ho, est: 1 } : null);
        tel[f] = { no: x.t, guess: x.g ? 1 : 0, ok: x.g || !ph ? 0 : 1, why: x.why || '', ts: x.ts, photo: ph };
      });
      return { name: n.name, dong: n.dong, jibun: n.jibun, ho: n.ho, memo: n.memo, tel: tel };
    });
  }
  function payload() {
    return { app: 'imjang', v: 2, exportedAt: new Date().toISOString(), marks: st.marks, records: st.recs, newBuildings: st.custom, notes: noteOut(),
      clues: Object.keys(st.clue || {}).map(function (k) { return st.clue[k]; }),
      photos: PH.map(function (p) { return { file: p.fn, ts: p.ts, bid: p.bid, name: p.name, dong: p.dong, jibun: p.jibun, ho: p.ho, sent: p.sent || 0 }; }) };
  }
  function asText() {
    return st.recs.slice().sort(function (a, b) { return a.ts - b.ts; }).map(function (r) {
      return '[' + ymd(r.ts) + ' ' + hm(r.ts) + '] ' + r.dong + ' ' + r.jibun + ' ' + r.name + ' ' + r.ho + '\n' + line(r) + (r.memo ? '\n' + r.memo : '');
    }).join('\n\n');
  }
  function markSent() { st.sentAt = Date.now(); persist(); renderRecs(); }
  /* PC와 맞춰지는 휴대폰 폴더에 기록 파일을 바로 적는다(폴더는 사장님이 한 번 고른다). 하루에 파일 하나를 고쳐 쓴다.
     안 되는 휴대폰이거나 허락이 없으면 조용히 넘어가고, 「기록과 사진 보내기」를 그대로 쓴다. */
  var dir = null, dirQ = Promise.resolve();
  function dirDb(mode, fn) {
    return new Promise(function (ok, no) {
      var q = indexedDB.open('imjang-dir', 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('h'); };
      q.onerror = no; q.onsuccess = function () { var t = q.result.transaction('h', mode), r = fn(t.objectStore('h')); t.oncomplete = function () { q.result.close(); ok(r && r.result); }; t.onerror = no; };
    });
  }
  function dirLoad() {
    $('dirbox').classList.toggle('hide', !window.showDirectoryPicker); if (!window.showDirectoryPicker) return;
    dirDb('readonly', function (s) { return s.get('dir'); }).then(function (h) { dir = h || null; dirShow(); }, function () {});
  }
  function dirShow(t) {
    $('dirmsg').textContent = t || (dir ? '「' + dir.name + '」 폴더에 저장합니다.' + (st.dirAt ? ' 마지막 저장 ' + ymd(st.dirAt) + ' ' + hm(st.dirAt) : '') : '아직 정하지 않았습니다. 정하기 전에는 위의 「기록과 사진 보내기」를 써 주세요.');
    $('dirset').textContent = dir ? '폴더 바꾸기' : 'PC로 바로 저장할 폴더 정하기'; $('diroff').classList.toggle('hide', !dir);
  }
  function dirPick() {
    window.showDirectoryPicker({ id: 'imjang', mode: 'readwrite' }).then(function (h) {
      return dirDb('readwrite', function (s) { s.put(h, 'dir'); }).then(function () { dir = h; autoSave(true, function (ok) { if (ok) toast('이제 「임장 끝」을 누르면 이 폴더에 저장됩니다.'); }); });
    }).catch(function (e) { if (!e || e.name !== 'AbortError') dirShow('이 폴더에는 저장할 수 없습니다. 다른 폴더를 고르거나 「기록과 사진 보내기」를 써 주세요.'); });
  }
  function dirOff() { dir = null; dirDb('readwrite', function (s) { s.delete('dir'); }).catch(function () {}); dirShow(); }
  function autoSave(ask, cb) {
    cb = cb || function () {}; if (!dir || !st.marks.length) { cb(false); return; }
    var h = dir, o = { mode: 'readwrite' };
    (ask ? h.requestPermission(o) : h.queryPermission(o)).then(function (p) {
      if (p !== 'granted') { cb(false); return; }
      dirQ = dirQ.then(function () {
        return h.getFileHandle('임장기록_' + ymd(Date.now()).replace(/-/g, '') + '_수첩.txt', { create: true }).then(function (f) { return f.createWritable(); }).then(function (w) {
          return w.write(JSON.stringify(payload(), null, 1)).then(function () { return w.close(); });
        });
      }).then(function () { st.dirAt = Date.now(); persist(); dirShow(); cb(true); }, function () { dirShow('마지막 저장이 되지 않았습니다. 「기록과 사진 보내기」로 보내 주세요.'); cb(false); });
    }).catch(function () { cb(false); });
  }
  /* ---------- 건물 목록 폴더 ---------- */
  /* PC가 휴대폰의 폴더 하나에 buildings.json을 넣어 준다(싱크싱, 12-30 사장님 결정). 폴더는 한 번만 고르고, 열 때마다 새 판이면 바꾼다. 읽기만 한다.
     임장 기록이 건물을 차례 번호(b:번호)로 기억하므로, 지금 목록의 차례가 그대로인 파일만 받는다. */
  var ldir = null, lBusy = false;
  function sameOrder(a, b) { return b.length >= a.length && a.every(function (x, i) { var y = b[i]; return x[0] === y[0] && x[4] === y[4] && (x[3] === y[3] || (x[1] === y[1] && x[2] === y[2])); }); }
  function savedB() { try { return JSON.parse(localStorage.getItem(BKEY) || 'null'); } catch (e) { return null; } }
  function listShow(t) {
    $('listmsg').textContent = t || (ldir ? '「' + ldir.name + '」 폴더에서 새 목록을 가져옵니다.' + (st.listAt ? ' 마지막 확인 ' + ymd(st.listAt) + ' ' + hm(st.listAt) : '') : '폴더를 한 번 정해 두면 PC가 보낸 새 목록으로 저절로 바뀝니다.');
    $('listset').textContent = ldir ? '폴더 바꾸기' : '새 목록이 들어오는 폴더 정하기'; $('listoff').classList.toggle('hide', !ldir);
  }
  /* 휴대폰이 폴더 허락을 다시 물어야 하면 하루 한 번만 위쪽에 단추를 보인다. */
  function listAsk(on) { $('listask').classList.toggle('hide', !on || Date.now() - (st.listAt || 0) < 20 * 3600 * 1000); }
  function listCheck(ask) {
    if (!ldir || lBusy) return; lBusy = true;
    var h = ldir, o = { mode: 'read' };
    (ask ? h.requestPermission(o) : h.queryPermission(o)).then(function (p) {
      if (p !== 'granted') { listAsk(true); if (ask) listShow('폴더를 읽어도 된다는 허락이 없어 확인하지 못했습니다.'); return; }
      return h.getFileHandle('buildings.json').then(function (f) { return f.getFile(); }).then(function (f) { return f.text(); }).then(function (t) {
        var d = JSON.parse(t), old = savedB();
        if (!d || !d.v || !Array.isArray(d.b) || !d.b.length) throw new Error('shape');
        st.listAt = Date.now(); persist(); listAsk(false);
        if (old && old.b && String(d.v) <= String(old.v || '')) { listShow(); if (ask) toast('이미 새 목록입니다.'); return; }
        if (old && old.b && !sameOrder(old.b, d.b)) { listShow('새 목록의 건물 차례가 지금 목록과 달라 바꾸지 않았습니다. 지금 목록을 그대로 씁니다.'); return; }
        if (old && old.pv > String(d.v)) { d.px = old.px; d.vs = old.vs; d.pv = old.pv; }
        localStorage.setItem(BKEY, JSON.stringify(d)); setB(d); listShow(); toast('건물 목록이 새것으로 바뀌었습니다. ' + d.b.length + '곳');
      });
    }).catch(function (e) {
      listShow(e && e.name === 'NotFoundError' ? '이 폴더에 아직 건물 목록이 없습니다. PC에서 넘어오면 다시 확인합니다.' : '새 목록을 읽지 못해 지금 목록을 그대로 씁니다. 다음에 열 때 다시 확인합니다.');
    }).then(function () { lBusy = false; });
  }
  /* 사장님이 폴더를 정하지 않아도 되게, 사진 유무(px)와 다녀온 날(vs)만 담은 링크를 한 번 누르면 바뀐다.
     자료는 주소의 # 뒤에 있어 인터넷으로 나가지 않는다. 건물 목록(b)은 건드리지 않고, 더 새것일 때만 받는다. */
  function linkLoad() {
    var m = /^#px=([\w-]+)$/.exec(location.hash); if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    var old = savedB(); if (!old || !old.b) { toast('건물 목록이 아직 없어 바꾸지 못했습니다.'); return; }
    Promise.resolve().then(function () {
      var s = atob(m[1].replace(/-/g, '+').replace(/_/g, '/')), u = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      return new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).json();
    }).then(function (d) {
      var ob = function (x) { return x && typeof x === 'object' && !Array.isArray(x); };
      if (!ob(d) || !/^\d{4}-\d\d-\d\d[a-z]?$/.test(d.v) || d.v.slice(0, 10) > ymd(Date.now() + 864e5) || !ob(d.px) || !ob(d.vs) ||
        !Object.keys(d.px).every(function (k) { var x = d.px[k]; return ob(x) && (x.m === undefined || (Array.isArray(x.m) && x.m.every(function (h) { return typeof h === 'string'; }))); }) ||
        !Object.keys(d.vs).every(function (k) { return /^\d{8}$/.test(d.vs[k]); })) throw new Error('shape');
      if (d.v <= String(old.pv || old.v || '')) { toast('이미 새것입니다.'); return; }
      old.px = d.px; old.vs = d.vs; old.pv = d.v;
      localStorage.setItem(BKEY, JSON.stringify(old)); setB(old); toast('찍을 곳을 새것으로 바꿨습니다.');
    }).catch(function () { toast('링크를 읽지 못해 지금 것을 그대로 씁니다.'); });
  }
  function listLoad() {
    $('listbox').classList.toggle('hide', !window.showDirectoryPicker); if (!window.showDirectoryPicker) return;
    dirDb('readonly', function (s) { return s.get('list'); }).then(function (h) { ldir = h || null; listShow(); listCheck(); }, function () {});
  }
  function listPick() {
    window.showDirectoryPicker({ id: 'imjang-list', mode: 'read' }).then(function (h) {
      return dirDb('readwrite', function (s) { s.put(h, 'list'); }).then(function () { ldir = h; listShow(); listCheck(true); });
    }).catch(function (e) { if (!e || e.name !== 'AbortError') listShow('이 폴더는 쓸 수 없습니다. 다른 폴더를 고르거나 「새 목록으로 바꾸기」로 파일을 골라 주세요.'); });
  }
  function listOff() { ldir = null; dirDb('readwrite', function (s) { s.delete('list'); }).catch(function () {}); listAsk(false); listShow(); }
  /* ---------- 사진 ---------- */
  function dbOpen(cb) {
    if (idb) return cb(idb);
    var q; try { q = indexedDB.open('imjang', 1); } catch (e) { toast('이 브라우저에서는 사진을 저장할 수 없습니다.'); return; }
    q.onupgradeneeded = function () { q.result.createObjectStore('ph', { keyPath: 'id' }); };
    q.onsuccess = function () { idb = q.result; cb(idb); };
    q.onerror = function () { toast('사진 저장소를 열지 못했습니다.'); };
  }
  function phLoad() {
    dbOpen(function (d) {
      var out = [], c = d.transaction('ph').objectStore('ph').openCursor();
      c.onsuccess = function () {
        var k = c.result;
        if (k) { var p = k.value; out.push({ id: p.id, ts: p.ts, bid: p.bid, name: p.name, dong: p.dong, jibun: p.jibun, ho: p.ho, fn: p.fn, sent: p.sent || 0 }); k.continue(); }
        else { PH = out.sort(function (a, b) { return a.ts - b.ts; }); renderPh(); renderHos(); renderList(); renderRecs(); }
      };
    });
  }
  function shrink(f, cb) {
    var img = new Image(), u = URL.createObjectURL(f);
    img.onload = function () {
      var k = Math.min(1, 1600 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
      cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(u);
      cv.toBlob(function (b) { cb(b || f); }, 'image/jpeg', 0.82);
    };
    img.onerror = function () { URL.revokeObjectURL(u); cb(f); };
    img.src = u;
  }
  function safe(t) { return String(t || '').replace(/[\\/:*?"<>|\s]+/g, ' ').trim(); }
  /* 파일 이름은 PC 임장자료 폴더 이름과 같은 꼴: 청당동485_센타타워_402호_1223_1502_1.jpg */
  function phName(c, ts, n) {
    var ho = c.ho === COMMON ? '공용' : c.ho, dj = c.dong === '새 건물' ? safe(c.jibun).replace(/\s+(?=\d)/g, '') : safe(c.dong).split(' ').pop() + safe(c.jibun);
    return [dj, safe(c.name), safe(ho), ymd(ts).slice(5).replace('-', '') + '_' + hm(ts).replace(':', ''), n].filter(function (x) { return x !== ''; }).join('_') + '.jpg';
  }
  function addPhotos(files) {
    files = Array.prototype.slice.call(files || []); if (!files.length) return;
    if (!cur) { toast('먼저 건물을 골라 주세요.'); show('pick'); return; }
    if (!cur.ho || hoNow() !== cur.ho) startMark(hoNow());   /* 호실을 안 정했으면 건물 공용으로 담는다. 찍은 사진을 버리지 않는다. */
    var base = PH.filter(function (p) { return p.bid === cur.id && p.ho === cur.ho; }).length, done = 0, got_ = [], c = { id: cur.id, name: cur.name, dong: cur.dong, jibun: cur.jibun, ho: cur.ho };
    dbOpen(function (d) {
      files.forEach(function (f, i) {
        /* 원본 그대로 담는다. 웹 화면 카메라로 찍은 사진은 갤러리에 남지 않을 수 있어서 줄이면 원본이 사라진다. */
        (function (cb) { cb(f); })(function (b) {
          var ts = Date.now(), p = { id: uid(), ts: ts, bid: c.id, name: c.name, dong: c.dong, jibun: c.jibun, ho: c.ho, fn: phName(c, ts, base + i + 1), sent: 0, blob: b };
          var t = d.transaction('ph', 'readwrite'); t.objectStore('ph').put(p); got_.push({ id: p.id, blob: b, ts: ts, fn: p.fn });
          t.oncomplete = function () { if (++done === files.length) { toast('사진 ' + done + '장을 담았습니다.'); phLoad(); scan(c, got_); } };
          t.onerror = function () { toast('사진을 저장하지 못했습니다. 휴대폰 저장 공간을 확인해 주세요.'); };
        });
      });
    });
  }
  function renderPh() {
    var el = $('phmsg'); if (!el) return;
    var n = cur && cur.ho ? PH.filter(function (p) { return p.bid === cur.id && p.ho === cur.ho; }).length : 0;
    el.textContent = cur && cur.ho ? (n ? '수첩에 담은 이 자리 사진 ' + n + '장' : '') : '';
    var lm = lastMark();
    $('camok').classList.toggle('hide', !lm); $('camok').setAttribute('aria-pressed', lm && lm.cam ? 'true' : 'false');
    $('camok').textContent = lm && lm.cam ? '✓ 평소 카메라로 찍었음' : '평소 카메라로 찍었음';
    var left = PH.filter(function (p) { return !p.sent; }).length;
    $('phsent').textContent = '사진 ' + PH.length + '장 · 아직 안 보낸 사진 ' + left + '장 (사진은 한 번에 5장씩 나갑니다)';

  }
  function sharePhotos() {
    commit();
    var todo = PH.filter(function (p) { return !p.sent; }).slice(0, 5);
    var hasRec = st.recs.length || st.marks.length || noteOut().length;
    if (!todo.length && !hasRec) { toast('보낼 기록이나 사진이 없습니다.'); return; }
    /* 기록 파일(글)과 사진을 한 번에 보낸다. 기록 파일은 매번 전체를 새로 만들어 함께 넣는다. */
    var recFile = null;
    if (hasRec) { try { recFile = new File([JSON.stringify(payload(), null, 1)], '임장기록_' + ymd(Date.now()).replace(/-/g, '') + '_' + hm(Date.now()).replace(':', '') + '.txt', { type: 'text/plain' }); } catch (e) {} }
    if (!todo.length) { go(recFile ? [recFile] : []); return; }
    dbOpen(function (d) {
      var files = recFile ? [recFile] : [], st_ = d.transaction('ph').objectStore('ph'), n = 0;
      todo.forEach(function (p) {
        var q = st_.get(p.id);
        q.onsuccess = function () {
          if (q.result) files.push(new File([q.result.blob], p.fn, { type: 'image/jpeg' }));
          if (++n === todo.length) go(files);
        };
      });
    });
    function mark() {
      if (hasRec) markSent();
      if (!todo.length) { toast('기록을 보냈습니다.'); return; }
      dbOpen(function (d) {
        var t = d.transaction('ph', 'readwrite'), s2 = t.objectStore('ph');
        todo.forEach(function (p) { var q = s2.get(p.id); q.onsuccess = function () { if (q.result) { q.result.sent = Date.now(); s2.put(q.result); } }; });
        t.oncomplete = function () {
          phLoad(); var left = PH.filter(function (p) { return !p.sent; }).length - todo.length;
          toast(left > 0 ? '기록과 사진 ' + todo.length + '장을 보냈습니다. 남은 사진 ' + left + '장은 한 번 더 눌러 주세요.' : '기록과 사진을 모두 보냈습니다.');
        };
      });
    }
    function down(files) {
      files.forEach(function (f, i) { setTimeout(function () { var a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }, i * 300); });
      mark();
    }
    function go(files) {
      var ok = false; try { ok = !!(navigator.canShare && navigator.canShare({ files: files })); } catch (e) {}
      if (!ok) { down(files); return; }
      navigator.share({ files: files, title: '임장 기록과 사진' }).then(mark, function (e) {
        if (e && e.name === 'AbortError') { toast('보내기를 취소했습니다.'); return; }
        down(files);
      });
    }
  }
  function copy() {
    var t = asText(); if (!t) { toast('복사할 기록이 없습니다.'); return; }
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () { toast('복사했습니다.'); }, function () {
      var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('복사했습니다.'); } catch (e) { toast('복사하지 못했습니다.'); } ta.remove();
    });
  }

  /* ---------- 화면 ---------- */
  function show(v) {
    ['pick', 'rec', 'list', 'more'].forEach(function (k) { $('v-' + k).classList.toggle('hide', k !== v); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab button'), function (b) { if ((b.dataset.v === 'home') === (sm && v !== 'more' && v !== 'list')) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (v === 'pick') renderList();
    if (v === 'pick' && map) setTimeout(function () { map.invalidateSize(); }, 50);
    if (v === 'list') renderRecs();
    window.scrollTo(0, 0);
  }
  function hdr() {
    var today = ymd(Date.now());
    var n = st.recs.filter(function (r) { return ymd(r.ts) === today; }).length;
    $('hdr').textContent = '오늘 ' + n + '건' + (navigator.onLine ? '' : ' · 연결 끊김(기록은 저장됩니다)');
  }
  function newBuilding() {
    /* 저절로 잡은 위치는 사무실일 수 있어 새 건물에 붙이지 않는다. 「내 위치」를 직접 누른 지 3분 안일 때만 저장한다. */
    var at = me && !me.auto && Date.now() - me.ts < 180000 ? me : null;
    var box = document.createElement('section');
    box.innerHTML = '<h2>새 건물 등록</h2><label for="nb-n">건물 이름</label><input type="text" id="nb-n" autocomplete="off">' +
      '<label for="nb-j">동과 지번 (아는 만큼)</label><input type="text" id="nb-j" placeholder="예: 청당동 123-4" autocomplete="off">' +
      '<p class="msg">' + (at ? '지금 내 위치가 함께 저장됩니다.' : '내 위치를 먼저 누르면 위치도 함께 저장됩니다.') + '</p>' +
      '<div class="row" style="margin-top:10px"><button type="button" class="btn" id="nb-ok">등록</button><button type="button" class="btn o" id="nb-x">취소</button></div>';
    $('v-pick').appendChild(box); $('newb').disabled = true; $('nb-n').focus();
    $('nb-x').onclick = function () { box.remove(); $('newb').disabled = false; };
    $('nb-ok').onclick = function () {
      var n = $('nb-n').value.trim(), j = $('nb-j').value.trim();
      if (!n && !j) { toast('이름이나 지번 중 하나는 적어 주세요.'); return; }
      var c = { id: uid(), name: n || j, dong: '', jibun: j, la: at ? at.la : null, lo: at ? at.lo : null, ts: Date.now() };
      st.custom.push(c); persist(); box.remove(); $('newb').disabled = false;
      choose({ custom: c.id, name: c.name, dong: '새 건물', jibun: j });
    };
  }

  function init() {
    var a0 = active(); if (a0 && !(st.draft && st.draft.edit)) goMark(a0); else if (cur) $('ho').value = cur.ho && cur.ho !== COMMON ? cur.ho : '';
    renderChips(); restore(); renderNow(); hdr(); renderRecs();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});   /* 저장 공간이 모자라도 브라우저가 기록을 지우지 않게 부탁한다. */
    document.querySelector('.tab').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.v === 'home') { setSm(true); show('pick'); } else show('more'); };
    $('v-more').onclick = function (e) { var b = e.target.closest('button'); if (b) { setSm(false); show(b.dataset.go); } };
    $('smback').onclick = function () { show('pick'); }; $('smfull').onclick = function () { setSm(false); show('rec'); };
    $('smore').onclick = function () { smN += 15; renderList(); };
    $('loc').onclick = function () { locate(); };
    $('q').oninput = renderList;
    $('cats').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; cat = cat === b.dataset.c && !(catAuto && $('q').value.trim()) ? '' : b.dataset.c; catAuto = false; renderList(); };
    $('hos').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; startMark(b.dataset.h); };
    if (cur) renderHos();
    $('blist').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; var x = findB(b.dataset.i); if (x) choose(x); };
    $('newb').onclick = newBuilding;
    $('nowname').onclick = function () { var a = active(); if (a && !here(a)) { commit(); goMark(a); persist(); renderNow(); renderHos(); } show('rec'); };
    $('nowcommon').onclick = function () { var a = active(); if (a) { commit(); goMark(a); } startMark(COMMON); show('rec'); };
    $('nowend').onclick = endTour;
    $('here').onclick = $('nowhere').onclick = hereStart;
    $('pk-fl').onclick = function (e) { var b = e.target.closest('button'); if (b) parkAt(b.dataset.f); };
    $('pk-spot').oninput = function () { if (!st.park) return; st.park.spot = $('pk-spot').value.trim(); persist(); renderPark(); };
    $('pk-out').onclick = function () { delete st.park; $('pk-spot').value = ''; persist(); renderPark(); toast('주차 기록을 지웠습니다.'); };
    renderPark();
    $('herebox').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; var x = findB(b.dataset.i); if (!x || !hereFree()) { renderHere(); return; } hereMove(x); st.here.st = 'ok'; hereDone(); toast(bname(x) + '로 바꿨습니다.'); };
    $('common').onclick = function () { startMark(COMMON); };
    $('mark').onclick = function () { startMark(hoNow()); };
    $('save').onclick = $('save2').onclick = save;
    $('recs').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.e) edit(b.dataset.e); else if (b.dataset.d) del(b.dataset.d); };
    FF.forEach(function (i) { $(i).oninput = function () { touch(); keep(); }; });
    $('dirset').onclick = dirPick; $('diroff').onclick = dirOff; dirLoad();
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { renderNow(); hdr(); renderPark(); relocate(); listCheck(); } });
    $('marks').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; var d = b.dataset; if (d.m) delMark(d.m, b); else if (d.me) markEdit(d.me); else if (d.ma) markAdd(d.ma); else if (d.ms) markSave(d.ms); else if (d.mx) { $('marks').innerHTML = ''; renderRecs(); } };
    $('nowundo').onclick = function () { var m = active(); if (m) delMark(m.id, $('nowundo')); };
    $('camok').onclick = toggleCam;
    $('cluebox').onclick = function (e) { var b = e.target.closest('button'); if (b && b.dataset.cl) clueTap(b.dataset.cl); };
    $('gomap').onclick = copyKey;
    $('kmap').onclick = goWalk;
    $('note').oninput = noteInput; $('note').onclick = noteClick; $('n-scan').onclick = scanSaved;
    $('note').addEventListener('change', function (e) { var f = e.target.dataset.f; if (f && cur && e.target.value.trim()) { setTel(cur, hoNow(), f, pretty(e.target.value)); renderNote(); } });
    $('ho').oninput = function () { renderNow(); };
    $('ho').onfocus = function () { $('ho').select(); };
    /* 임장 중에 호실을 적고 칸을 떠나면 그 호실로 바로 시작한다. 임장 전(사무실에서 볼 때)에는 단추를 눌러야 시작한다. */
    $('ho').onchange = function () { var h = normHo($('ho').value); if (!h || !cur) return; if (active()) startMark(h); else { if (draft && draft.at.ho !== h) commit(); renderNow(); } };
    $('ho').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); startMark(hoNow()); $('ho').blur(); } };
    $('share').onclick = sharePhotos; $('copy').onclick = copy;
    $('cam').onchange = $('alb').onchange = function (e) { addPhotos(e.target.files); e.target.value = ''; };

    phLoad();
    window.addEventListener('online', hdr); window.addEventListener('offline', hdr);

    if (window.L) {
      map = L.map('map', { zoomControl: false, attributionControl: true }).setView([36.7845, 127.1535], 15);
      map.attributionControl.setPrefix(false);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
      layer = L.layerGroup().addTo(map);
      L.control.zoom({ position: 'bottomright' }).addTo(map);
      map.on('moveend', function () { drawPins(); });
      ['pointerdown', 'touchstart', 'wheel'].forEach(function (n) { $('map').addEventListener(n, function () { mapTouched = true; }, { passive: true }); });
    } else { $('map').classList.add('hide'); }

    $('bfile').onchange = function () {
      var f = $('bfile').files[0]; if (!f) return;
      f.text().then(function (t) {
        var d = JSON.parse(t);
        if (!d || !Array.isArray(d.b) || !d.b.length) throw new Error('shape');
        localStorage.setItem(BKEY, JSON.stringify(d));
        setB(d); toast('건물 ' + d.b.length + '곳을 가져왔습니다.');
      }).catch(function () { toast('건물 목록 파일이 아닙니다. 받은 파일을 다시 골라 주세요.'); });
      $('bfile').value = '';
    };
    try { var saved = JSON.parse(localStorage.getItem(BKEY) || 'null'); if (saved && saved.b) setB(saved); } catch (e) {}
    if (!B.length) $('imp').classList.remove('hide');
    $('listset').onclick = listPick; $('listoff').onclick = listOff; $('listask').onclick = function () { listCheck(true); }; listLoad();
    linkLoad(); window.addEventListener('hashchange', linkLoad);
    locate(true);

    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  }
  init();
})();
