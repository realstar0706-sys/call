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
  var editId = null;
  var map, layer, meMarker;
  var PH = [], idb = null, pinSrc = [];   /* PH: 사진 목록(사진 자체는 빼고 정보만). 사진은 휴대폰 안 저장소(IndexedDB)에 둔다. */
  /* 현장에서 모을 필요정보. 전화번호는 앱에 적지 않고 매물장에 적으며, 적히면 임장완료가 된다. */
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
  var CATS = [['', '전체'], ['t', '확보 대상'], ['r', '월세'], ['s', '매매'], ['y', '예비'], ['d', '임장완료'], ['p', '임장진행'], ['n', '임장필요'], ['x', '무임장']];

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
    hasCat = d.b.some(function (x) { return x.length > 13; });
    $('oldfile').classList.toggle('hide', hasCat);
    $('imp').classList.add('hide');
    $('impinfo').textContent = '건물 ' + B.length + '곳 (' + (d.v || '') + ' 기준)';
    renderList(); renderMap(); renderHos();
  }
  function allB() { return B.concat(st.custom.map(function (c) { return { dong: c.dong || '새 건물', la: c.la, lo: c.lo, name: c.name, jibun: c.jibun || '', use: '직접 등록', fl: '', custom: c.id }; })); }
  function bkey(dong, jibun) { return String(dong || '').split(' ').pop() + '|' + String(jibun || '').replace(/\s+/g, ''); }
  /* 임장 기록이 있는 건물과 호실. 열쇠는 동|지번. */
  function visits() {
    var v = {};
    var notes = Object.keys(st.notes || {}).map(function (k) { return st.notes[k]; }).filter(function (n) { return n.ho && n.memo; }).map(function (n) { return { ts: 0, bid: n.bid || '', dong: n.dong, jibun: n.jibun, ho: n.ho, memo: n.memo }; });
    st.marks.concat(st.recs, phMarks(), notes).forEach(function (m) {
      var k = m.bid && m.bid.indexOf('c:') === 0 ? m.bid : bkey(m.dong, m.jibun);
      var e = v[k] || (v[k] = { last: 0, hos: {} });
      if (m.ts > e.last) e.last = m.ts;
      if (m.ho) {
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
  function stage(b, V) {
    if (b.vt > 0 && b.vn >= b.vt) return 'd';
    if (b.vn > 0 || vOf(b, V)) return 'p';
    if (b.on || b.vt > 0 || b.y > 0) return 'n';
    return 'x';
  }
  function inCat(b, V) {
    if (!cat) return true;
    if ('dpnx'.indexOf(cat) >= 0) return stage(b, V) === cat;
    return b[cat] > 0;
  }
  function renderCats(arr, V) {
    $('cats').innerHTML = CATS.map(function (c) {
      if (!hasCat && 'rsy'.indexOf(c[0]) >= 0 && c[0]) return '';
      var n = c[0] ? arr.filter(function (b) { var k = cat; cat = c[0]; var ok = inCat(b, V); cat = k; return ok; }).length : arr.length;
      return '<button type="button" data-c="' + c[0] + '" aria-pressed="' + (cat === c[0]) + '">' + c[1] + ' ' + n + '</button>';
    }).join('');
  }
  function renderList() {
    var q = $('q').value.trim().replace(/\s+/g, '').toLowerCase();
    var arr = allB();
    if (q) arr = arr.filter(function (b) { return (b.name + b.dong + b.jibun).replace(/\s+/g, '').toLowerCase().indexOf(q) >= 0; });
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
    $('blist').innerHTML = top.map(function (b) {
      return '<li><button type="button" data-i="' + esc(b.custom ? 'c:' + b.custom : 'b:' + b.i) + '"><span><b>' + esc(bname(b)) + '</b><small>' +
        esc(b.dong + ' ' + b.jibun) + (b.fl ? ' · 지상 ' + esc(b.fl) + '층 건물' : '') + (b.use ? ' · ' + esc(b.use) : '') + '</small>' + tags(b, V) + '</span>' +
        (me && b.d < 9e8 ? '<i>' + dtxt(b.d) + '</i>' : '') + '</button></li>';
    }).join('') || (q ? '<li><p class="msg">찾는 건물이 없습니다. 아래에서 새로 등록할 수 있습니다.</p></li>' : '');
    drawPins(null, V);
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
    }
    else if (sg === 'n') t.push('<em class="t n">임장필요</em>');
    else t.push('<em class="t x">무임장</em>');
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
      arr = arr.map(function (b) { return [rank[stage(b, V)] * 10 - ((b.r || b.s) ? 5 : 0), b]; }).sort(function (a, b) { return a[0] - b[0]; }).slice(0, 300).map(function (x) { return x[1]; });
    }
    layer.clearLayers();
    arr.forEach(function (b) {
      if (b.la == null) return;
      var sg = stage(b, V), cls = (b.r || b.s) ? 'our' : (b.y ? 'yb' : 'no'), n = (b.r || 0) + (b.s || 0);
      var html = '<div class="pin ' + cls + (b.t ? ' tg' : '') + (sg === 'd' ? ' vis' : sg === 'p' ? ' prog' : '') + '">' + (sg === 'd' ? '✓' : (n || '')) + '</div>';
      L.marker([b.la, b.lo], { title: bname(b) + (sg === 'd' ? ' (임장완료)' : sg === 'p' ? ' (임장진행)' : sg === 'n' ? ' (임장필요)' : ' (무임장)'), zIndexOffset: b.t ? 500 : sg === 'p' ? 300 : (n ? 200 : 0), icon: L.divIcon({ className: '', iconSize: [26, 26], html: html }) })
        .addTo(layer).on('click', function () { choose(b); });
    });
  }
  function findB(id) {
    var a = allB();
    for (var i = 0; i < a.length; i++) { if ((a[i].custom ? 'c:' + a[i].custom : 'b:' + a[i].i) === id) return a[i]; }
    return null;
  }
  function choose(b) {
    cur = { id: b.custom ? 'c:' + b.custom : 'b:' + b.i, name: bname(b), dong: b.dong, jibun: b.jibun, ho: '', since: Date.now() };
    $('ho').value = '';
    persist(); renderNow(); renderHos(); show('rec');
  }

  /* 고른 건물의 호실 단추: 매물장에 있는 호실과 이미 임장한 호실 */
  function renderHos() {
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

  /* ---------- 내 위치 ---------- */
  function locate() {
    if (!navigator.geolocation) { $('locmsg').textContent = '이 브라우저는 위치를 지원하지 않습니다. 이름으로 찾아 주세요.'; return; }
    $('locmsg').textContent = '위치를 찾는 중입니다…'; $('locmsg').className = 'msg';
    navigator.geolocation.getCurrentPosition(function (p) {
      me = { la: p.coords.latitude, lo: p.coords.longitude, acc: Math.round(p.coords.accuracy), ts: Date.now() };
      $('locmsg').textContent = '내 위치를 잡았습니다 (오차 약 ' + me.acc + 'm). 가까운 순서입니다.';
      if (map) {
        if (!meMarker) meMarker = L.marker([me.la, me.lo], { icon: L.divIcon({ className: '', iconSize: [18, 18], html: '<div class="me"></div>' }), zIndexOffset: 1000, title: '내 위치' }).addTo(map);
        else meMarker.setLatLng([me.la, me.lo]);
        map.setView([me.la, me.lo], 17);
      }
      renderList();
    }, function (e) {
      $('locmsg').className = 'msg warn';
      $('locmsg').textContent = e.code === 1 ? '위치 권한이 꺼져 있습니다. 주소창 왼쪽 자물쇠에서 위치를 허용해 주세요.' : '위치를 찾지 못했습니다. 다시 누르거나 이름으로 찾아 주세요.';
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 });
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
  function renderMap() {
    var k = mapKey(), b = cur ? findB(cur.id) : null, ho = cur ? dig(cur.ho) : '';
    var hit = !!(ho && b && (b.hos || []).some(function (h) { return dig(h[0]) === ho; }));
    $('gomap').href = MAP + (hit ? '#c-' + cid(k + '|' + ho) : bldHash(k, cur ? cur.ho : ''));
    $('gomap').textContent = hit ? '매물지도에서 ' + cur.ho + ' 보기' : '매물지도에서 이 건물 보기';
    $('gomsg').textContent = k ? '누르면 「' + k + '」를 복사합니다. 매물지도가 열리면 이 건물 카드가 바로 나옵니다. 안 나오면 검색 칸에 붙여 넣으세요.' : '';
  }
  /* ---------- 메모와 번호 ---------- */
  /* 메모·주인·임차인 번호는 호실마다, 관리실 번호는 건물마다 하나. 적는 대로 이 휴대폰 안(localStorage)에 저장한다.
     번호는 보내기 기록 파일(payload)에 함께 넣는다(12-26 사장님 결정). 「글로 복사」에는 넣지 않는다. 사진에서 찾은 번호는 g(추정)로 표시하고 사장님이 확인하면 뗀다. */
  var FN = { owner: '주인', tenant: '임차인', office: '관리실' }, shots = {}, scanN = 0, scanned = {};
  function noteBk(c) { return c.id && c.id.indexOf('c:') === 0 ? c.id : bkey(c.dong, c.jibun); }
  function hoNow() { var h = $('ho').value.trim(); return (/^\d+$/.test(h) ? h + '호' : h) || (cur && cur.ho) || ''; }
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
    persist();
  }
  function renderNote(keep) {
    $('note').classList.toggle('hide', !cur); if (!cur) return;
    var ho = hoNow(), n = noteAt(cur, ho);
    $('n-where').textContent = '적는 곳: ' + cur.name + ' ' + (ho || '건물 전체 (호실을 적으면 그 호실 것이 됩니다)');
    if (keep !== 'memo') $('memo').value = n.memo || '';
    Object.keys(FN).forEach(function (f) {
      var x = telAt(cur, ho, f).tel[f], up = ho && f !== 'office' ? noteAt(cur, '').tel[f] : null, i = $('n-' + f);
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
    else { noteAt(cur, hoNow(), true).memo = e.target.value; persist(); }
  }
  function noteClick(e) {
    var b = e.target.closest('button'); if (!b || !cur) return;
    var ho = hoNow(), f = b.dataset.f, t = b.dataset.t, d = b.dataset;
    if (d.ok) { var x = telAt(cur, ho, d.ok).tel[d.ok]; if (x) { delete x.g; x.ok = Date.now(); } persist(); }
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
    var ho = hoNow(), L = PH.filter(function (p) { return p.bid === cur.id && (!ho || p.ho === ho) && !scanned[p.id]; }), by = {};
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
    var k = mapKey(); if (!k) return;
    try { if (navigator.clipboard) navigator.clipboard.writeText(k).then(function () { toast('「' + k + '」 복사했습니다.'); }, function () {}); } catch (e) {}
  }
  function renderNow() {
    renderMap(); renderNote();
    if (!cur) { $('now').classList.add('hide'); renderPh(); return; }
    $('nowundo').classList.toggle('hide', !lastMark()); $('nowundo').dataset.sure = ''; $('nowundo').textContent = '시작 취소';
    $('now').classList.remove('hide');
    $('nowname').textContent = cur.name + (cur.ho ? ' ' + cur.ho : '');
    /* 카카오맵 도보 길찾기(출발은 카카오맵이 현재 위치로 잡는다): 좌표가 있으면 그 자리로, 없으면 주소 검색으로 연다. */
    var kb = findB(cur.id), kn = (cur.name || '').replace(/[,\/]/g, ' ').trim() || '목적지';
    $('kmap').href = kb && kb.la != null ? 'https://map.kakao.com/link/by/walk/' + encodeURIComponent(kn) + ',' + kb.la + ',' + kb.lo
      : 'https://map.kakao.com/link/search/' + encodeURIComponent(((cur.dong === '새 건물' ? '' : cur.dong + ' ') + (cur.jibun || cur.name)).trim());
    renderPh();
    $('nowsince').textContent = cur.ho ? hm(cur.since) + '부터 찍은 사진이 이 호실 것입니다' : '호실을 정해 주세요';
  }
  function startMark(ho) {
    if (!cur) { toast('먼저 건물을 골라 주세요.'); show('pick'); return false; }
    ho = (ho || '').trim();
    if (!ho) { toast('호실을 적거나 건물 공용을 눌러 주세요.'); return false; }
    if (/^\d+$/.test(ho)) ho += '호';
    cur.ho = ho; cur.since = Date.now();
    st.marks.push({ id: uid(), ts: cur.since, bid: cur.id, name: cur.name, dong: cur.dong, jibun: cur.jibun, ho: ho, la: me ? me.la : null, lo: me ? me.lo : null, acc: me ? me.acc : null });
    persist(); renderNow(); renderHos(); renderPh();
    toast(cur.name + ' ' + ho + ' 시작');
    return true;
  }

  /* 시작 기록: 지금 호실의 마지막 시작, 취소, 평소 카메라로 찍었다는 표시 */
  function lastMark() {
    if (!cur || !cur.ho) return null;
    for (var i = st.marks.length - 1; i >= 0; i--) { var m = st.marks[i]; if (m.bid === cur.id && m.ho === cur.ho) return m; }
    return null;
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
    var here = lastMark();
    st.marks = st.marks.filter(function (x) { return x.id !== id; });
    if (here && here.id === id) { cur.ho = ''; $('ho').value = ''; }
    persist(); renderNow(); renderHos(); renderRecs(); renderList();
    toast(m.name + ' ' + m.ho + ' 시작을 지웠습니다.');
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
      set(b.textContent); chips(el, items, multi, get, set);
    };
  }
  function renderChips() {
    chips($('c-status'), STATUS, false, function (t) { return pick.status === t; }, function (t) { pick.status = pick.status === t ? '' : t; });
    chips($('c-tags'), TAGS, true, function (t) { return !!pick.tags[t]; }, function (t) { if (pick.tags[t]) delete pick.tags[t]; else pick.tags[t] = 1; });
    chips($('c-src'), SRC, false, function (t) { return pick.src === t; }, function (t) { pick.src = pick.src === t ? '' : t; });
  }
  function num(id) { var v = $(id).value.trim(); return v === '' ? null : Number(v); }
  function clearForm() {
    pick = { status: '', tags: {}, src: '' }; editId = null;
    ['f-dep', 'f-rent', 'f-prem', 'f-mng'].forEach(function (i) { $(i).value = ''; });
    $('save2').textContent = '저장'; renderChips();
  }
  function save() {
    if (!cur) { toast('먼저 건물을 골라 주세요.'); show('pick'); return; }
    if (!cur.ho || hoNow() !== cur.ho) { if (!startMark($('ho').value)) return; }
    var hasCond = ['f-dep', 'f-rent', 'f-prem', 'f-mng'].some(function (i) { return $(i).value.trim() !== ''; });
    if (!pick.status) { toast('상태를 하나 골라 주세요.'); return; }
    if (hasCond && !pick.src) { toast('금액을 어디서 들었는지 골라 주세요.'); return; }
    var r = editId ? st.recs.filter(function (x) { return x.id === editId; })[0] : null;
    if (!r) { r = { id: uid(), ts: Date.now(), bid: cur.id, name: cur.name, dong: cur.dong, jibun: cur.jibun, ho: cur.ho, la: me ? me.la : null, lo: me ? me.lo : null, acc: me ? me.acc : null }; st.recs.push(r); }
    else r.edited = Date.now();
    r.status = pick.status; r.tags = Object.keys(pick.tags); r.src = pick.src;
    r.dep = num('f-dep'); r.rent = num('f-rent'); r.prem = num('f-prem'); r.mng = num('f-mng');
    r.memo = $('memo').value.trim(); noteAt(cur, cur.ho, true).memo = r.memo;
    if (!persist()) return;
    var left = miss(hoG(r, visits()));
    toast(left.length ? '저장했습니다. 남은 필요정보: ' + left.join(', ') : '저장했습니다. 필요정보를 다 모았습니다.');
    clearForm(); $('ho').value = ''; cur.ho = ''; persist(); renderNow(); renderHos(); renderRecs(); renderList(); hdr();
    window.scrollTo(0, 0);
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
    $('marks').innerHTML = st.marks.slice().sort(function (a, b) { return b.ts - a.ts; }).slice(0, 60).map(function (m) {
      return '<div class="rec"><b>' + esc(m.name + ' ' + m.ho) + '</b><p>' + esc(ymd(m.ts) + ' ' + hm(m.ts) + ' 시작') + (m.cam ? ' · 평소 카메라로 찍음' : '') + '</p>' +
        '<div class="row"><button type="button" data-m="' + esc(m.id) + '">지우기</button></div></div>';
    }).join('') || '<p class="msg" style="margin:0">아직 시작한 호실이 없습니다.</p>';
    $('mh').textContent = '호실 시작 ' + st.marks.length + '건';
    var n = st.recs.filter(function (r) { return r.ts > (st.sentAt || 0) || (r.edited || 0) > (st.sentAt || 0); }).length;
    $('sent').textContent = st.sentAt ? '마지막으로 보낸 때: ' + ymd(st.sentAt) + ' ' + hm(st.sentAt) + ' · 그 뒤 새 기록 ' + n + '건' : '';
  }
  function needLine(g) {
    var m = miss(g);
    return '<p class="need">필요정보 ' + got(g) + '/' + NEED.length + (m.length ? ' · 남은 것: ' + esc(m.join(', ')) : ' · 다 모았습니다. 전화번호를 매물장에 적으면 임장완료가 됩니다.') + '</p>';
  }
  function edit(id) {
    var r = st.recs.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    cur = { id: r.bid, name: r.name, dong: r.dong, jibun: r.jibun, ho: r.ho, since: Date.now() };
    editId = id; pick = { status: r.status || '', tags: {}, src: r.src || '' };
    (r.tags || []).forEach(function (t) { pick.tags[t] = 1; });
    $('ho').value = r.ho; $('f-dep').value = r.dep == null ? '' : r.dep; $('f-rent').value = r.rent == null ? '' : r.rent;
    $('f-prem').value = r.prem == null ? '' : r.prem; $('f-mng').value = r.mng == null ? '' : r.mng;
    /* 호실에 적어 둔 메모와 옛 기록의 메모가 다르면 둘 다 남긴다. */
    var nt = noteAt(cur, r.ho, true), om = r.memo || ''; if (om && (nt.memo || '').indexOf(om) < 0) { nt.memo = nt.memo ? om + '\n' + nt.memo : om; }
    $('save2').textContent = '고친 내용 저장'; renderChips(); renderNow(); show('rec');
  }
  function del(id) {
    var r = st.recs.filter(function (x) { return x.id === id; })[0]; if (!r) return;
    var b = document.querySelector('[data-d="' + id + '"]');
    if (b && b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = '한 번 더 누르면 지웁니다'; setTimeout(function () { if (b.isConnected) { b.dataset.sure = ''; b.textContent = '지우기'; } }, 3000); return; }
    st.recs = st.recs.filter(function (x) { return x.id !== id; }); persist(); renderRecs(); hdr();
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
      photos: PH.map(function (p) { return { file: p.fn, ts: p.ts, bid: p.bid, name: p.name, dong: p.dong, jibun: p.jibun, ho: p.ho, sent: p.sent || 0 }; }) };
  }
  function asText() {
    return st.recs.slice().sort(function (a, b) { return a.ts - b.ts; }).map(function (r) {
      return '[' + ymd(r.ts) + ' ' + hm(r.ts) + '] ' + r.dong + ' ' + r.jibun + ' ' + r.name + ' ' + r.ho + '\n' + line(r) + (r.memo ? '\n' + r.memo : '');
    }).join('\n\n');
  }
  function markSent() { st.sentAt = Date.now(); persist(); renderRecs(); }
  function share() {
    if (!st.recs.length && !st.marks.length && !noteOut().length) { toast('보낼 기록이 없습니다.'); return; }
    /* 안드로이드 크롬은 .json 파일 공유를 받아 주지 않아 글 파일(.txt)로 보낸다. 내용은 그대로 JSON이다. */
    var name = '임장기록_' + ymd(Date.now()).replace(/-/g, '') + '_' + hm(Date.now()).replace(':', '') + '.txt';
    var blob = new Blob([JSON.stringify(payload(), null, 1)], { type: 'text/plain' });
    function down() {
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      markSent(); toast('기록 파일을 휴대폰 다운로드 폴더에 저장했습니다.');
    }
    var file; try { file = new File([blob], name, { type: 'text/plain' }); } catch (e) {}
    var ok = false; try { ok = !!(file && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) {}
    if (!ok) { down(); return; }
    navigator.share({ files: [file], title: name }).then(function () { markSent(); toast('보냈습니다.'); }, function (e) {
      if (e && e.name === 'AbortError') { toast('보내기를 취소했습니다.'); return; }
      down();
    });
  }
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
    var ho = c.ho === '건물 공용' ? '공용' : c.ho;
    return [safe(c.dong).split(' ').pop() + safe(c.jibun), safe(c.name), safe(ho), ymd(ts).slice(5).replace('-', '') + '_' + hm(ts).replace(':', ''), n].filter(function (x) { return x !== ''; }).join('_') + '.jpg';
  }
  function addPhotos(files) {
    files = Array.prototype.slice.call(files || []); if (!files.length) return;
    if (!cur) { toast('먼저 건물을 골라 주세요.'); show('pick'); return; }
    if (!cur.ho || hoNow() !== cur.ho) { if (!startMark($('ho').value)) return; }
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
    el.textContent = cur && cur.ho ? (n ? '이 호실 사진 ' + n + '장을 담았습니다.' : '아직 담은 사진이 없습니다.') : '호실을 시작하면 사진이 그 호실에 묶입니다.';
    var lm = lastMark();
    $('camok').classList.toggle('hide', !lm); $('camok').setAttribute('aria-pressed', lm && lm.cam ? 'true' : 'false');
    $('camok').textContent = lm && lm.cam ? '✓ 평소 카메라로 찍었음' : '평소 카메라로 찍었음';
    var left = PH.filter(function (p) { return !p.sent; }).length;
    $('phsent').textContent = '사진 ' + PH.length + '장 · 아직 안 보낸 사진 ' + left + '장 (사진은 한 번에 5장씩 나갑니다)';

  }
  function sharePhotos() {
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
    ['pick', 'rec', 'list'].forEach(function (k) { $('v-' + k).classList.toggle('hide', k !== v); });
    Array.prototype.forEach.call(document.querySelectorAll('.tab button'), function (b) { if (b.dataset.v === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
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
    var box = document.createElement('section');
    box.innerHTML = '<h2>새 건물 등록</h2><label for="nb-n">건물 이름</label><input type="text" id="nb-n" autocomplete="off">' +
      '<label for="nb-j">동과 지번 (아는 만큼)</label><input type="text" id="nb-j" placeholder="예: 청당동 123-4" autocomplete="off">' +
      '<p class="msg">' + (me ? '지금 내 위치가 함께 저장됩니다.' : '내 위치를 먼저 누르면 위치도 함께 저장됩니다.') + '</p>' +
      '<div class="row" style="margin-top:10px"><button type="button" class="btn" id="nb-ok">등록</button><button type="button" class="btn o" id="nb-x">취소</button></div>';
    $('v-pick').appendChild(box); $('newb').disabled = true; $('nb-n').focus();
    $('nb-x').onclick = function () { box.remove(); $('newb').disabled = false; };
    $('nb-ok').onclick = function () {
      var n = $('nb-n').value.trim(), j = $('nb-j').value.trim();
      if (!n && !j) { toast('이름이나 지번 중 하나는 적어 주세요.'); return; }
      var c = { id: uid(), name: n || j, dong: '', jibun: j, la: me ? me.la : null, lo: me ? me.lo : null, ts: Date.now() };
      st.custom.push(c); persist(); box.remove(); $('newb').disabled = false;
      choose({ custom: c.id, name: c.name, dong: '새 건물', jibun: j });
    };
  }

  function init() {
    renderChips(); renderNow(); hdr(); renderRecs();
    if (cur && cur.ho) $('ho').value = cur.ho;
    document.querySelector('.tab').onclick = function (e) { var b = e.target.closest('button'); if (b) show(b.dataset.v); };
    $('loc').onclick = locate;
    $('q').oninput = renderList;
    $('cats').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; cat = cat === b.dataset.c ? '' : b.dataset.c; renderList(); };
    $('hos').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; $('ho').value = b.dataset.h; startMark(b.dataset.h); };
    if (cur) renderHos();
    $('blist').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; var x = findB(b.dataset.i); if (x) choose(x); };
    $('newb').onclick = newBuilding;
    $('nowclear').onclick = function () { show('pick'); };
    $('common').onclick = function () { $('ho').value = '건물 공용'; startMark('건물 공용'); };
    $('mark').onclick = function () { startMark($('ho').value); };
    $('save').onclick = $('save2').onclick = save;
    $('recs').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; if (b.dataset.e) edit(b.dataset.e); else if (b.dataset.d) del(b.dataset.d); };
    $('marks').onclick = function (e) { var b = e.target.closest('button'); if (b && b.dataset.m) delMark(b.dataset.m, b); };
    $('nowundo').onclick = function () { var m = lastMark(); if (m) delMark(m.id, $('nowundo')); };
    $('camok').onclick = toggleCam;
    $('gomap').onclick = copyKey;
    $('note').oninput = noteInput; $('note').onclick = noteClick; $('n-scan').onclick = scanSaved;
    $('note').addEventListener('change', function (e) { var f = e.target.dataset.f; if (f && cur && e.target.value.trim()) { setTel(cur, hoNow(), f, pretty(e.target.value)); renderNote(); } });
    $('ho').oninput = function () { renderNote(); };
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

    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () {});
  }
  init();
})();
