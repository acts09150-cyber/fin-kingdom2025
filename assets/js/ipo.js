/*
 * 주식계산랩 — 공모주 청약 · 상장 일정 보드 & 증거금/수익 계산기 (/ipo/)
 * - data/ipo.json (38커뮤니케이션 공개 자료, 매일 07:00 KST 자동 갱신)을 읽어 일정 카드를 렌더링합니다.
 * - 공모가·청약 주수·증거금률·수익률을 입력하면 필요 청약 증거금과 상장일 예상 매도금액·순수익을 계산합니다.
 * - 모든 입력값은 브라우저 안에서만 처리됩니다 (서버 전송 없음).
 */
(function (root) {
  'use strict';

  var UI = root.UI;
  var DATA_URL = '/data/ipo.json';

  /* 2026년 기준 추정 매도 비용 —
   * 증권거래세 0.20%(코스피·코스닥 공통, 2026-01-02 결제분부터) + 온라인 매도 수수료 약 0.015% 가정 */
  var TAX_RATE = 0.2 / 100;
  var FEE_RATE = 0.015 / 100;
  var COST_RATE = TAX_RATE + FEE_RATE;

  /* 상장일 가격제한폭: 공모가의 60%~400% → 공모가 대비 -40%~+400% (2023-06-26 시행) */
  var RET_MIN = -40;
  var RET_MAX = 400;
  var SCENARIOS = [-40, 0, 30, 60, 100, 200, 300, 400];
  var RECENT_DAYS = 45;

  var STATUS_PILL = {
    청약중: 'pill-pos',
    청약예정: 'pill-warn',
    상장예정: 'pill-neutral',
    마감: 'pill-neutral'
  };

  /* ─────────────────────────────────────────────
   * 날짜 유틸
   * ───────────────────────────────────────────── */
  function parseDate(s) {
    if (!s) return null;
    var p = String(s).split('-');
    if (p.length < 3) return null;
    var d = new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    return isNaN(d.getTime()) ? null : d;
  }
  function todayLocal() {
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  function daysBetween(a, b) {
    if (!a || !b) return NaN;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }
  function fmtDate(s) {
    if (!s) return '미정';
    var p = String(s).split('-');
    if (p.length < 3) return s;
    return p[0] + '.' + p[1] + '.' + p[2];
  }
  function fmtDateShort(s) {
    if (!s) return '미정';
    var p = String(s).split('-');
    if (p.length < 3) return s;
    return p[1] + '.' + p[2];
  }
  function fmtRange(start, end) {
    if (!start && !end) return '미정';
    if (start && end && start !== end) return fmtDate(start) + ' ~ ' + fmtDateShort(end);
    return fmtDate(start || end);
  }
  function fmtStamp(iso) {
    if (!iso) return '';
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return iso;
    return m[1] + '.' + m[2] + '.' + m[3] + ' ' + m[4] + ':' + m[5];
  }

  /* ─────────────────────────────────────────────
   * 숫자 포맷 (금액이 커지면 만·억 단위로 줄여 표시)
   * ───────────────────────────────────────────── */
  function fmtWon(n) {
    if (!isFinite(n)) return '—';
    var sign = n < 0 ? '-' : '';
    var v = Math.abs(Math.round(n));
    var fmt = new Intl.NumberFormat('ko-KR');
    if (v >= 100000000) {
      var eok = v / 100000000;
      var txt = eok >= 100 ? fmt.format(Math.round(eok)) : (Math.round(eok * 10) / 10).toString();
      return sign + txt + '억 원';
    }
    if (v >= 1000000) {
      var man = Math.round(v / 10000);
      return sign + fmt.format(man) + '만 원';
    }
    return sign + fmt.format(v) + '원';
  }
  function fmtWonFull(n) {
    if (!isFinite(n)) return '—';
    return Math.round(n).toLocaleString('ko-KR') + '원';
  }
  function fmtSignedWon(n) {
    if (!isFinite(n)) return '—';
    var r = Math.round(n);
    return (r > 0 ? '+' : r < 0 ? '-' : '') + Math.abs(r).toLocaleString('ko-KR') + '원';
  }
  function fmtPct(n, digits) {
    if (!isFinite(n)) return '—';
    var d = digits == null ? 1 : digits;
    var s = n.toFixed(d);
    if (Number(s) > 0) s = '+' + s;
    return s + '%';
  }

  /* ─────────────────────────────────────────────
   * 공모주 상태 · D-day
   * ───────────────────────────────────────────── */
  function computeStatus(item, today) {
    var s = parseDate(item.subscription_start);
    var e = parseDate(item.subscription_end);
    var l = parseDate(item.listing_date);
    if (s && today < s) return '청약예정';
    if (s && today >= s && (!e || today <= e)) return '청약중';
    if (e && today <= e) return '청약중';
    if (item.listed && l && today >= l) return '마감';
    if (e && today > e) {
      if (l && today <= l) return '상장예정';
      if (l && today > l) return '마감';
      if (!l && daysBetween(e, today) <= 30) return '상장예정';
      return '마감';
    }
    if (l) return today <= l ? '상장예정' : '마감';
    return '마감';
  }

  function ddayText(item, status, today) {
    if (status === '청약예정') {
      var s = parseDate(item.subscription_start);
      var d = daysBetween(today, s);
      return d === 0 ? '오늘 시작' : 'D-' + d;
    }
    if (status === '청약중') {
      var e = parseDate(item.subscription_end);
      var left = daysBetween(today, e);
      if (left === 0) return '오늘 마감';
      return 'D-' + left + ' 남음';
    }
    if (status === '상장예정') {
      var l = parseDate(item.listing_date);
      if (l) {
        var dl = daysBetween(today, l);
        return dl === 0 ? '오늘 상장' : '상장 D-' + dl;
      }
      return '상장 대기';
    }
    return '';
  }

  function lastActivity(item) {
    var l = parseDate(item.listing_date);
    var e = parseDate(item.subscription_end);
    if (l && e) return l > e ? l : e;
    return l || e || null;
  }

  function matchesFilter(item, filter, today) {
    if (filter === 'upcoming') return item.status === '청약중' || item.status === '청약예정';
    if (filter === 'listed') {
      if (item.status === '상장예정') return true;
      if (item.status === '마감') {
        var d = lastActivity(item);
        return d ? daysBetween(d, today) <= RECENT_DAYS : false;
      }
      return false;
    }
    return true;
  }

  /* ─────────────────────────────────────────────
   * 일정 보드 렌더링
   * ───────────────────────────────────────────── */
  var state = {
    doc: null,
    items: [],
    filter: 'all',
    today: todayLocal(),
  };

  function priceText(item) {
    if (item.offer_price) return { text: '확정 ' + fmtWonFull(item.offer_price), strong: true, kind: 'confirmed' };
    if (item.hope_low && item.hope_high) {
      var t = item.hope_low === item.hope_high ? fmtWonFull(item.hope_low) : fmtWonFull(item.hope_low) + ' ~ ' + fmtWonFull(item.hope_high);
      return { text: '희망 ' + t, strong: false, kind: 'hope' };
    }
    return { text: '미정', strong: false, kind: 'none' };
  }

  function performanceHTML(item) {
    if (!item.listed) return '';
    if (item.vs_offer_pct == null && item.current_price == null) return '';
    var pct = item.vs_offer_pct;
    var cls = pct == null ? 'neut' : pct > 0 ? 'pos' : pct < 0 ? 'neg' : 'neut';
    var bits = [];
    if (pct != null) bits.push('<strong>' + fmtPct(pct, 2) + '</strong>');
    if (item.current_price != null) bits.push('현재가 ' + fmtWonFull(item.current_price));
    var first = '';
    if (item.first_close != null) {
      var fv = item.offer_price ? ((item.first_close - item.offer_price) / item.offer_price) * 100 : null;
      first = '첫날 종가 ' + fmtWonFull(item.first_close) + (fv != null ? ' (' + fmtPct(fv, 1) + ')' : '');
    }
    return (
      '<div class="ipo-perf is-' + cls + '">' +
      '<span class="ipo-perf-k">공모가 대비</span>' +
      '<span class="ipo-perf-v">' + bits.join(' · ') + '</span>' +
      (first ? '<span class="ipo-perf-sub">' + first + '</span>' : '') +
      '</div>'
    );
  }

  function cardHTML(item) {
    var today = state.today;
    var st = computeStatus(item, today);
    var dd = ddayText(item, st, today);
    var pillCls = STATUS_PILL[st] || 'pill-neutral';
    var price = priceText(item);
    var usePrice = item.offer_price || item.hope_low || null;
    var useLabel = item.offer_price ? '확정공모가' : '희망공모가 하한';
    var esc = UI.escapeHTML;

    var kv = [];
    kv.push(rowKV('청약일', fmtRange(item.subscription_start, item.subscription_end), 'is-strong'));
    if (item.demand_start) kv.push(rowKV('수요예측', fmtRange(item.demand_start, item.demand_end), ''));
    kv.push(rowKV('환불일', item.refund_date ? fmtDate(item.refund_date) : '미정', ''));
    kv.push(rowKV('상장일', item.listing_date ? fmtDate(item.listing_date) : '미정', ''));
    kv.push(rowKV('공모가', price.text, price.strong ? 'is-strong' : ''));
    kv.push(rowKV('주관사', item.underwriters || '미정', 'is-wrap'));
    if (item.competition_rate) kv.push(rowKV('청약 경쟁률', item.competition_rate, 'is-wrap'));

    var ddayBadge = dd ? '<span class="ipo-dday">' + esc(dd) + '</span>' : '';
    var buttons = '';
    if (usePrice) {
      buttons +=
        '<button type="button" class="btn btn-sm ipo-use" data-offer="' + usePrice + '" data-name="' + esc(item.name) + '" data-label="' + useLabel + '">' +
        '이 종목으로 계산 →</button>';
    }
    if (item.detail_url) {
      buttons +=
        '<a class="ipo-src" href="' + esc(item.detail_url) + '" target="_blank" rel="nofollow noopener">38커뮤니케이션 원문 ↗</a>';
    }

    return (
      '<article class="ipo-card is-' + st + '" data-status="' + st + '" data-name="' + esc(item.name) + '">' +
      '<div class="ipo-card-head">' +
      '<h3>' + esc(item.name) + '</h3>' +
      '<span class="pill ' + pillCls + '">' + st + '</span>' +
      '</div>' +
      (ddayBadge ? '<p class="ipo-dday-line">' + ddayBadge + '</p>' : '') +
      '<dl class="ipo-kv">' + kv.join('') + '</dl>' +
      performanceHTML(item) +
      '<div class="ipo-card-foot">' + buttons + '</div>' +
      '</article>'
    );
  }

  function rowKV(k, v, cls) {
    return '<div class="ipo-kv-row' + (cls ? ' ' + cls : '') + '"><dt>' + k + '</dt><dd>' + UI.escapeHTML(v) + '</dd></div>';
  }

  function renderBoard() {
    var wrap = document.getElementById('ipo-cards');
    if (!wrap) return;
    var today = state.today;
    var items = state.items.map(function (it) {
      return Object.assign({}, it, { status: computeStatus(it, today) });
    });
    state.items = items;

    var allCount = items.length;
    var upCount = items.filter(function (it) { return matchesFilter(it, 'upcoming', today); }).length;
    var liCount = items.filter(function (it) { return matchesFilter(it, 'listed', today); }).length;
    setCount('ipo-n-all', allCount);
    setCount('ipo-n-upcoming', upCount);
    setCount('ipo-n-listed', liCount);

    var shown = items.filter(function (it) { return matchesFilter(it, state.filter, today); });
    if (!shown.length) {
      var msg = state.filter === 'upcoming'
        ? '지금 청약 중이거나 청약 예정인 공모주가 없습니다. 잠시 후 자동 갱신되면 다시 표시됩니다.'
        : state.filter === 'listed'
          ? '최근 45일 내 상장했거나 상장을 앞둔 공모주가 없습니다.'
          : '표시할 공모주 일정이 없습니다.';
      wrap.innerHTML = '<p class="note note-info ipo-empty">' + msg + '</p>';
      return;
    }
    wrap.innerHTML = shown.map(cardHTML).join('');

    /* "이 종목으로 계산" 버튼 */
    Array.prototype.forEach.call(wrap.querySelectorAll('.ipo-use'), function (btn) {
      btn.addEventListener('click', function () {
        applyOffer(Number(btn.dataset.offer), btn.dataset.name, btn.dataset.label);
      });
    });
  }

  function setCount(id, n) {
    var el = document.getElementById(id);
    if (el) el.textContent = String(n);
  }

  function renderSummary() {
    var doc = state.doc || {};
    var stamp = fmtStamp(doc.updated_at) || '—';
    var items = state.items;
    var counts = { 청약중: 0, 청약예정: 0, 상장예정: 0, 마감: 0 };
    items.forEach(function (it) { counts[it.status] = (counts[it.status] || 0) + 1; });

    var badge = document.getElementById('ipo-updated');
    if (badge) badge.textContent = '일정 기준 ' + stamp;
    var sub = document.getElementById('ipo-board-sub');
    if (sub) {
      var parts = ['총 ' + items.length + '건'];
      if (counts['청약중']) parts.push('청약중 ' + counts['청약중']);
      parts.push('청약예정 ' + counts['청약예정']);
      if (counts['상장예정']) parts.push('상장예정 ' + counts['상장예정']);
      parts.push('최근 마감 ' + counts['마감']);
      sub.textContent = parts.join(' · ') + ' · 매일 07:00(KST) 자동 갱신';
    }
    var note = document.getElementById('ipo-board-note');
    if (note) {
      note.textContent =
        '일정 기준 ' + stamp + ' KST · 출처: 38커뮤니케이션(공모주 청약일정·신규상장·종목 상세). 청약 일정·공모가는 증권신고서 정정 등으로 변경될 수 있으므로 청약 전 주관사 공시를 확인하세요.';
    }
  }

  function loadData() {
    var wrap = document.getElementById('ipo-cards');
    return fetch(DATA_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (doc) {
        state.doc = doc;
        state.items = Array.isArray(doc.items) ? doc.items : [];
        renderBoard();
        renderSummary();
      })
      .catch(function (err) {
        if (wrap) {
          wrap.innerHTML =
            '<p class="note note-error ipo-empty">공모주 일정 데이터를 불러오지 못했습니다. 잠시 후 새로고침해 주세요. (' +
            UI.escapeHTML(String(err && err.message ? err.message : err)) + ')</p>';
        }
        var sub = document.getElementById('ipo-board-sub');
        if (sub) sub.textContent = '데이터를 불러오지 못했습니다.';
      });
  }

  /* ─────────────────────────────────────────────
   * 계산기
   * ───────────────────────────────────────────── */
  var calc = {
    offer: 10000,
    shares: 10,
    marginRate: 50,
    ret: 60,
    picked: null,
  };

  function compute(o) {
    var amount = o.offer * o.shares;
    var deposit = amount * (o.marginRate / 100);
    var sell = amount * (1 + o.ret / 100);
    var profit = sell - amount;
    var cost = Math.round(sell * COST_RATE);
    var net = sell - amount - cost;
    return {
      amount: amount,
      deposit: deposit,
      sell: sell,
      profit: profit,
      cost: cost,
      net: net,
      netRate: amount > 0 ? (net / amount) * 100 : NaN,
      depositRate: deposit > 0 ? (net / deposit) * 100 : NaN,
      price: o.offer * (1 + o.ret / 100),
    };
  }

  function sumRow(label, value, cls) {
    return '<div class="sum-row' + (cls ? ' ' + cls : '') + '"><dt>' + label + '</dt><dd>' + value + '</dd></div>';
  }

  function renderCalc() {
    var resCard = document.getElementById('ipo-result');
    if (!resCard) return;
    var offer = calc.offer;
    var shares = calc.shares;
    var marginRate = calc.marginRate;
    var ret = calc.ret;
    var valid = isFinite(offer) && offer > 0 && isFinite(shares) && shares > 0 && isFinite(ret);

    var resMain = document.getElementById('ipo-res-main');
    var resLabel = document.getElementById('ipo-res-label');
    var resPill = document.getElementById('ipo-res-pill');
    var resDesc = document.getElementById('ipo-res-desc');
    var summary = document.getElementById('ipo-summary');
    var scen = document.getElementById('ipo-scenarios');

    if (!valid) {
      resCard.classList.add('is-empty');
      if (resLabel) resLabel.textContent = '필요 청약 증거금';
      if (resMain) resMain.textContent = '공모가와 청약 주수를 입력하면 자동으로 계산됩니다';
      if (resPill) resPill.hidden = true;
      if (resDesc) resDesc.textContent = '';
      if (summary) { summary.innerHTML = ''; summary.hidden = true; }
      if (scen) scen.innerHTML = '';
      return;
    }

    var r = compute({ offer: offer, shares: shares, marginRate: marginRate, ret: ret });
    resCard.classList.remove('is-empty');
    if (resLabel) resLabel.textContent = '필요 청약 증거금 (' + marginRate + '% 기준)';
    if (resMain) resMain.textContent = fmtWonFull(r.deposit);
    if (resPill) {
      resPill.hidden = false;
      resPill.className = 'pill ' + (r.netRate > 0 ? 'pill-pos' : r.netRate < 0 ? 'pill-neg' : 'pill-neutral');
      resPill.textContent = '순수익률 ' + fmtPct(r.netRate, 1);
    }
    if (resDesc) {
      resDesc.textContent =
        '공모가 ' + fmtWonFull(offer) + ' × ' + shares.toLocaleString('ko-KR') + '주 = 청약금액 ' + fmtWonFull(r.amount) +
        '의 ' + marginRate + '% · 선택 수익률 ' + fmtPct(ret, 1);
    }

    if (summary) {
      summary.hidden = false;
      summary.innerHTML =
        sumRow('청약금액 (공모가 × 주수)', fmtWonFull(r.amount)) +
        sumRow('필요 청약 증거금 (' + marginRate + '%)', fmtWonFull(r.deposit), 'is-strong') +
        sumRow('상장일 예상 주가 (' + fmtPct(ret, 1) + ')', fmtWonFull(r.price)) +
        sumRow('예상 매도금액', fmtWonFull(r.sell)) +
        sumRow('예상 차익 (비용 전)', fmtSignedWon(r.profit), r.profit > 0 ? 'is-pos' : r.profit < 0 ? 'is-neg' : '') +
        sumRow('예상 매도비용 <small>거래세 0.20% + 수수료 약 0.015%</small>', fmtWonFull(r.cost)) +
        sumRow('순수익 (비용 차감 후)', fmtSignedWon(r.net), 'is-strong ' + (r.net > 0 ? 'is-pos' : r.net < 0 ? 'is-neg' : '')) +
        sumRow('증거금 대비 수익률', fmtPct(r.depositRate, 1), r.depositRate > 0 ? 'is-pos' : r.depositRate < 0 ? 'is-neg' : '');
    }

    if (scen) {
      var activeRet = Math.round(ret * 10) / 10;
      var rows = SCENARIOS.map(function (s) {
        var sr = compute({ offer: offer, shares: shares, marginRate: marginRate, ret: s });
        var on = Math.abs(s - activeRet) < 0.05 ? ' is-active' : '';
        return (
          '<button type="button" class="ipo-scen-row' + on + '" data-ret="' + s + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
          '<span class="scen-rate">' + fmtPct(s, 0) + '</span>' +
          '<span class="scen-px">' + fmtWon(sr.price) + '</span>' +
          '<span class="scen-sell">' + fmtWon(sr.sell) + '</span>' +
          '<span class="scen-net ' + (sr.net >= 0 ? 'is-pos' : 'is-neg') + '">' + fmtSignedWon(sr.net) + '</span>' +
          '</button>'
        );
      }).join('');
      scen.innerHTML =
        '<div class="ipo-scen-row ipo-scen-head" aria-hidden="true">' +
        '<span class="scen-rate">수익률</span><span class="scen-px">주가</span><span class="scen-sell">매도금액</span><span class="scen-net">순수익</span>' +
        '</div>' + rows;
      Array.prototype.forEach.call(scen.querySelectorAll('button.ipo-scen-row'), function (b) {
        b.addEventListener('click', function () {
          calc.ret = Number(b.dataset.ret);
          setRetInput(calc.ret);
          renderCalc();
        });
      });
    }
  }

  function setRetInput(v) {
    var el = document.getElementById('ipo-ret');
    if (el) el.value = String(v);
  }

  function applyOffer(price, name, label) {
    if (!isFinite(price) || price <= 0) return;
    calc.offer = price;
    UI.setNumberValue(document.getElementById('ipo-offer'), price);
    calc.picked = { name: name, label: label || '공모가' };
    var p = document.getElementById('ipo-picked');
    if (p) {
      p.hidden = false;
      p.innerHTML = '<strong>' + UI.escapeHTML(name) + '</strong> · ' + UI.escapeHTML(label || '공모가') + ' ' + fmtWonFull(price) + ' 자동 입력됨';
    }
    renderCalc();
    var target = document.getElementById('calc');
    if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    UI.toast(name + ' · ' + (label || '공모가') + ' ' + fmtWonFull(price) + ' 입력');
  }

  function initCalc() {
    var form = document.getElementById('ipo-form');
    if (!form) return;
    var offerEl = document.getElementById('ipo-offer');
    var sharesEl = document.getElementById('ipo-shares');
    var retEl = document.getElementById('ipo-ret');

    UI.bindNumberInput(offerEl, {
      onChange: function (v) { calc.offer = v; renderCalc(); },
    });
    UI.bindNumberInput(sharesEl, {
      onChange: function (v) { calc.shares = v; renderCalc(); },
    });

    /* 수익률 입력: 음수(-40% 하한)와 소수 한 자리 허용 */
    function sanitizeRet(raw) {
      var s = String(raw == null ? '' : raw).replace(/[^\d.\-]/g, '');
      var neg = s.charAt(0) === '-';
      s = s.replace(/-/g, '');
      var parts = s.split('.');
      var intPart = (parts.shift() || '').replace(/^0+(?=\d)/, '');
      var dec = parts.join('').slice(0, 1);
      var out = (neg ? '-' : '') + intPart + (s.indexOf('.') >= 0 ? '.' + dec : '');
      return out;
    }
    function handleRet() {
      var raw = retEl.value;
      var caretEnd = document.activeElement === retEl && typeof retEl.selectionStart === 'number' && retEl.selectionStart === raw.length;
      var cleaned = sanitizeRet(raw);
      if (cleaned !== raw) {
        retEl.value = cleaned;
        if (caretEnd) {
          try { retEl.setSelectionRange(cleaned.length, cleaned.length); } catch (e) { /* ignore */ }
        }
      }
      var v = parseFloat(cleaned);
      if (isFinite(v)) {
        if (v < RET_MIN) v = RET_MIN;
        if (v > RET_MAX) v = RET_MAX;
        calc.ret = v;
      } else {
        calc.ret = NaN;
      }
      renderCalc();
    }
    retEl.addEventListener('input', handleRet);
    retEl.addEventListener('blur', function () {
      var v = parseFloat(sanitizeRet(retEl.value));
      if (!isFinite(v)) v = 60;
      if (v < RET_MIN) v = RET_MIN;
      if (v > RET_MAX) v = RET_MAX;
      retEl.value = String(v);
      calc.ret = v;
      renderCalc();
    });
    retEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); retEl.blur(); }
    });

    /* 수익률 칩 */
    Array.prototype.forEach.call(form.querySelectorAll('[data-ipo-ret]'), function (btn) {
      btn.addEventListener('click', function () {
        calc.ret = Number(btn.dataset.ipoRet);
        setRetInput(calc.ret);
        renderCalc();
      });
    });

    /* 주수 칩 */
    Array.prototype.forEach.call(form.querySelectorAll('[data-ipo-shares]'), function (btn) {
      btn.addEventListener('click', function () {
        calc.shares = Number(btn.dataset.ipoShares);
        UI.setNumberValue(sharesEl, calc.shares);
        renderCalc();
      });
    });

    /* 증거금률 세그먼트 (50% / 100%) */
    var marginSeg = document.getElementById('ipo-margin');
    if (marginSeg) {
      UI.bindSeg(marginSeg, function (v) {
        calc.marginRate = Number(v) || 50;
        renderCalc();
      });
    }

    /* 초기값 */
    calc.offer = UI.parseNumber(offerEl.value);
    calc.shares = UI.parseNumber(sharesEl.value);
    calc.ret = parseFloat(retEl.value);
    if (!isFinite(calc.ret)) { calc.ret = 60; retEl.value = '60'; }
    if (marginSeg) {
      var act = marginSeg.querySelector('.seg-btn.is-active');
      calc.marginRate = act ? Number(act.dataset.value) : 50;
    }
    renderCalc();

    /* 결과 복사 · 공유 · 초기화 */
    var copyBtn = document.getElementById('ipo-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        if (!isFinite(calc.offer) || !isFinite(calc.shares)) return;
        var r = compute({ offer: calc.offer, shares: calc.shares, marginRate: calc.marginRate, ret: calc.ret });
        var text =
          '[주식계산랩 공모주 계산기] ' + (calc.picked ? calc.picked.name + ' · ' : '') +
          '공모가 ' + fmtWonFull(calc.offer) + ' × ' + calc.shares + '주 (' + calc.marginRate + '%)\n' +
          '필요 청약 증거금 ' + fmtWonFull(r.deposit) + ' · 수익률 ' + fmtPct(calc.ret, 1) + '\n' +
          '예상 매도금액 ' + fmtWonFull(r.sell) + ' · 순수익 ' + fmtSignedWon(r.net) + ' (' + fmtPct(r.netRate, 1) + ')';
        UI.copyText(text).then(function () { UI.toast('결과를 복사했습니다'); });
      });
    }
    var shareBtn = document.getElementById('ipo-share');
    if (shareBtn) {
      shareBtn.addEventListener('click', function () {
        if (!isFinite(calc.offer) || !isFinite(calc.shares)) return;
        var r = compute({ offer: calc.offer, shares: calc.shares, marginRate: calc.marginRate, ret: calc.ret });
        var text =
          '공모가 ' + fmtWonFull(calc.offer) + ' × ' + calc.shares + '주 → 필요 증거금 ' + fmtWonFull(r.deposit) +
          ', 수익률 ' + fmtPct(calc.ret, 1) + ' 기준 순수익 ' + fmtSignedWon(r.net);
        UI.shareResult('공모주 증거금·수익 계산 결과 | 주식계산랩', text).then(function (res) {
          if (res === 'copied') UI.toast('결과 링크를 복사했습니다');
        });
      });
    }
    var resetBtn = document.getElementById('ipo-reset');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        calc.offer = 10000;
        calc.shares = 10;
        calc.marginRate = 50;
        calc.ret = 60;
        calc.picked = null;
        UI.setNumberValue(offerEl, 10000);
        UI.setNumberValue(sharesEl, 10);
        setRetInput(60);
        if (marginSeg) {
          // 증거금률 50% 버튼을 활성 상태로 되돌린다
          Array.prototype.forEach.call(marginSeg.querySelectorAll('.seg-btn'), function (b) {
            var on = b.dataset.value === '50';
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
        }
        var p = document.getElementById('ipo-picked');
        if (p) p.hidden = true;
        renderCalc();
        UI.toast('초기화했습니다');
      });
    }
  }

  /* ─────────────────────────────────────────────
   * 부트스트랩
   * ───────────────────────────────────────────── */
  function boot() {
    var filterEl = document.getElementById('ipo-filter');
    if (filterEl) {
      UI.bindSeg(filterEl, function (v) {
        state.filter = v || 'all';
        renderBoard();
      });
    }
    initCalc();
    loadData();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
