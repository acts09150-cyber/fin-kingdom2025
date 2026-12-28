/*
 * 주식계산랩 — 공통 유틸리티
 * - 사이트 설정(런타임) · 숫자 포맷 · 입력 바인딩 · URL 파라미터 · 공유 · 최근 계산 · 광고 슬롯 초기화
 * - 모든 입력값은 브라우저 안에서만 처리됩니다 (서버 전송 없음).
 */
(function (root) {
  'use strict';

  /* ─────────────────────────────────────────────────────────────
   * 사이트 설정 (도메인·애드센스 ID는 scripts/set_config.py 로 한 번에 교체)
   * ───────────────────────────────────────────────────────────── */
  root.SITE_CONFIG = {
    brand: '주식계산랩',
    baseUrl: 'https://fin.kingdom2025.com',
    contactEmail: 'contact@example.com',
    adsense: {
      client: 'ca-pub-8675368228460145',
    },
    dividend: {
      defaultInvKrw: 100000000,
      defaultInvUsd: 100000,
      monthlyEstimateBase: 10000000,
    },
  };
  var SITE_CONFIG = root.SITE_CONFIG;

  /* ─────────────────────────────────────────────────────────────
   * 숫자 포맷
   * ───────────────────────────────────────────────────────────── */
  var NF0 = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 });
  var NF2 = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var NF1 = new Intl.NumberFormat('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  var NFU = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var NFU4 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

  function fmtInt(n) {
    if (!isFinite(n)) return '—';
    return NF0.format(Math.round(n));
  }
  function fmtKRW(n) {
    if (!isFinite(n)) return '—';
    return NF0.format(Math.round(n)) + '원';
  }
  function fmtUSD(n) {
    if (!isFinite(n)) return '—';
    return '$' + NFU.format(n);
  }
  function fmtMoney(n, market) {
    return market === 'us' ? fmtUSD(n) : fmtKRW(n);
  }
  function fmtPrice(n, market) {
    if (!isFinite(n)) return '—';
    if (market === 'us') return '$' + (Math.abs(n) >= 1 ? NFU.format(n) : NFU4.format(n));
    return NF0.format(Math.round(n)) + '원';
  }
  function fmtQty(q, market) {
    if (!isFinite(q)) return '—';
    if (market === 'us') return NFU4.format(q) + '주';
    return NF0.format(Math.round(q)) + '주';
  }
  function fmtPct(n, digits, signed) {
    if (!isFinite(n)) return '—';
    var d = digits == null ? 2 : digits;
    var s = n.toFixed(d);
    if (signed !== false && n > 0) s = '+' + s;
    return s + '%';
  }
  function fmtNum(n, digits) {
    if (!isFinite(n)) return '—';
    var d = digits == null ? 0 : digits;
    return new Intl.NumberFormat('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d }).format(n);
  }
  /** 1,000만 원 → "1,000만 원" 같은 한국식 금액 요약 */
  function fmtKoreanUnit(n) {
    if (!isFinite(n)) return '—';
    var abs = Math.abs(n);
    if (abs >= 100000000) {
      var eok = (n / 100000000).toFixed(abs >= 1000000000 ? 0 : 1);
      return groupDecimal(trimZero(eok)) + '억 원';
    }
    if (abs >= 10000) {
      var man = (n / 10000).toFixed(abs >= 1000000 ? 0 : 1);
      return groupDecimal(trimZero(man)) + '만 원';
    }
    return fmtKRW(n);
  }
  function groupDecimal(s) {
    var parts = String(s).split('.');
    var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.length > 1 ? intPart + '.' + parts[1] : intPart;
  }
  function trimZero(s) {
    return s.indexOf('.') >= 0 ? s.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1') : s;
  }

  /* ─────────────────────────────────────────────────────────────
   * 입력 파싱 · 실시간 콤마 포맷 (커서 위치 유지)
   * ───────────────────────────────────────────────────────────── */
  function parseNumber(str) {
    if (typeof str === 'number') return isFinite(str) ? str : NaN;
    if (str == null) return NaN;
    var cleaned = String(str).replace(/,/g, '').replace(/\s/g, '');
    if (cleaned === '' || cleaned === '-' || cleaned === '.' || cleaned === '-.') return NaN;
    var n = Number(cleaned);
    return isFinite(n) ? n : NaN;
  }

  function sanitizeNumberText(raw, decimals) {
    var s = String(raw == null ? '' : raw).replace(/[^\d.]/g, '');
    if (decimals === 0) {
      s = s.replace(/\./g, '');
      return s.replace(/^0+(?=\d)/, '');
    }
    var parts = s.split('.');
    var intPart = parts.shift() || '';
    var decPart = parts.join('').slice(0, decimals);
    intPart = intPart.replace(/^0+(?=\d)/, '');
    if (intPart === '' && s.indexOf('.') === 0) intPart = '0';
    return decPart.length ? intPart + '.' + decPart : intPart + (s.indexOf('.') >= 0 && parts.length === 0 ? '.' : '');
  }

  function formatWithCommas(text) {
    if (!text) return '';
    var parts = text.split('.');
    var intPart = parts[0] || '';
    var digits = intPart.replace(/\D/g, '');
    var grouped = digits ? NF0.format(Number(digits)) : '';
    if (parts.length > 1) return grouped + '.' + parts[1];
    if (text.charAt(text.length - 1) === '.') return grouped + '.';
    return grouped;
  }

  function countSigChars(str) {
    var m = str.match(/[\d.]/g);
    return m ? m.length : 0;
  }

  /**
   * 숫자 입력창 바인딩: 입력 중 콤마 포맷 + 커서 유지
   * opts: { decimals: 0, max: 1e15, onChange: fn, onEnter: fn }
   */
  function bindNumberInput(el, opts) {
    if (!el) return;
    var o = opts || {};
    var max = o.max || 1e15;
    function getDecimals() {
      var d = el.dataset.decimals;
      if (d !== undefined && d !== '') return parseInt(d, 10) || 0;
      return o.decimals || 0;
    }

    function handle() {
      var decimals = getDecimals();
      var raw = el.value;
      var caret = typeof el.selectionStart === 'number' ? el.selectionStart : raw.length;
      var beforeCaret = raw.slice(0, caret);
      var sigBefore = countSigChars(beforeCaret);

      var clean = sanitizeNumberText(raw, decimals);
      var formatted = formatWithCommas(clean);

      // 너무 큰 값은 안내만 하고 값은 유지 (계산 단계에서 오류 처리)
      if (el.value !== formatted) {
        el.value = formatted;
        if (document.activeElement === el) {
          var pos = 0;
          var seen = 0;
          while (pos < formatted.length && seen < sigBefore) {
            if (/[\d.]/.test(formatted.charAt(pos))) seen++;
            pos++;
          }
          try {
            el.setSelectionRange(pos, pos);
          } catch (e) {
            /* number 타입 등에서는 무시 */
          }
        }
      }
      el.dataset.overMax = parseNumber(el.value) > max ? '1' : '';
      if (o.onChange) o.onChange(parseNumber(el.value));
    }

    el.addEventListener('input', handle);
    el.addEventListener('blur', function () {
      var decimals = getDecimals();
      var v = el.value;
      if (v) {
        var clean = sanitizeNumberText(v, decimals).replace(/\.$/, '');
        el.value = formatWithCommas(clean);
      }
      if (o.onBlur) o.onBlur(parseNumber(el.value));
    });
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var form = el.form;
        if (o.onEnter) o.onEnter();
        else if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
      }
    });
    // 초기 표시값 포맷
    if (el.value) el.value = formatWithCommas(sanitizeNumberText(el.value, getDecimals()));
  }

  function setNumberValue(el, value) {
    if (!el) return;
    if (value == null || value === '' || isNaN(value)) {
      el.value = '';
      return;
    }
    var decimals = parseInt(el.dataset.decimals || '0', 10) || 0;
    el.value = formatWithCommas(sanitizeNumberText(String(value), decimals));
  }

  /* ─────────────────────────────────────────────────────────────
   * 세그먼트 토글 (국내/미국 등)
   * ───────────────────────────────────────────────────────────── */
  function bindSeg(container, onChange) {
    if (!container) return { get: function () { return ''; }, set: function () {} };
    var buttons = Array.prototype.slice.call(container.querySelectorAll('.seg-btn'));
    function get() {
      var active = container.querySelector('.seg-btn.is-active');
      return active ? active.dataset.value : '';
    }
    function set(value, silent) {
      buttons.forEach(function (b) {
        var on = b.dataset.value === value;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      if (!silent && onChange) onChange(value);
    }
    buttons.forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.classList.contains('is-active')) return;
        set(b.dataset.value);
      });
    });
    return { get: get, set: set };
  }

  /* ─────────────────────────────────────────────────────────────
   * URL 파라미터 · 공유 · 클립보드 · 토스트
   * ───────────────────────────────────────────────────────────── */
  function readParams() {
    try {
      return new URLSearchParams(root.location.search);
    } catch (e) {
      return new URLSearchParams('');
    }
  }
  function syncParams(obj) {
    try {
      var u = new URL(root.location.href);
      Object.keys(obj).forEach(function (k) {
        var v = obj[k];
        if (v === '' || v == null || (typeof v === 'number' && !isFinite(v))) u.searchParams.delete(k);
        else u.searchParams.set(k, String(v));
      });
      root.history.replaceState(null, '', u.pathname + (u.search ? u.search : '') + u.hash);
    } catch (e) {
      /* file:// 등에서는 무시 */
    }
  }
  function copyText(text) {
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
      return root.navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {
      /* 무시 */
    }
  }
  function shareResult(title, text) {
    var url = root.location.href;
    if (root.navigator && root.navigator.share) {
      return root.navigator
        .share({ title: title, text: text, url: url })
        .then(function () {
          return 'shared';
        })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return 'aborted';
          return copyText(text + '\n' + url).then(function () {
            return 'copied';
          });
        });
    }
    return copyText(text + '\n' + url).then(function () {
      return 'copied';
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var el = document.getElementById('ui-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ui-toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('is-show');
    }, 2400);
  }

  /* ─────────────────────────────────────────────────────────────
   * 최근 계산 (localStorage · 이 기기에만 저장)
   * ───────────────────────────────────────────────────────────── */
  function storageGet(key, fallback) {
    try {
      var raw = root.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function storageSet(key, value) {
    try {
      root.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* 사파리 프라이빗 모드 등에서 저장 실패 시 무시 */
    }
  }
  function storageRemove(key) {
    try {
      root.localStorage.removeItem(key);
    } catch (e) {
      /* 무시 */
    }
  }
  var recent = {
    get: function (key) {
      var list = storageGet(key, []);
      return Array.isArray(list) ? list : [];
    },
    push: function (key, item, max) {
      var limit = max || 3;
      var list = recent.get(key).filter(function (x) {
        return x && x.label !== item.label;
      });
      list.unshift(item);
      list = list.slice(0, limit);
      storageSet(key, list);
      return list;
    },
    clear: function (key) {
      storageRemove(key);
    },
  };

  /* ─────────────────────────────────────────────────────────────
   * 광고 슬롯 초기화 — 퍼블리셔 ID와 광고 단위 ID가 모두 실제 값일 때만 AdSense 요청
   * (광고 단위 ID가 아직 자리표시자(1111111111 등)이면 400 오류를 막기 위해 데모 박스로 표시)
   * ───────────────────────────────────────────────────────────── */
  function isRealAdsenseClient(client) {
    return /^ca-pub-(?!0{16})\d{16}$/.test(String(client || ''));
  }
  function isPlaceholderSlot(slotId) {
    var s = String(slotId || '').trim();
    return !/^\d{6,}$/.test(s) || /^(\d)\1+$/.test(s);
  }
  function initAds() {
    var client = SITE_CONFIG.adsense && SITE_CONFIG.adsense.client;
    var clientLive = isRealAdsenseClient(client);
    var slots = document.querySelectorAll('.ad-slot');
    Array.prototype.forEach.call(slots, function (slot) {
      var ins = slot.querySelector('ins.adsbygoogle');
      if (!ins) return;
      var live = clientLive && !isPlaceholderSlot(ins.getAttribute('data-ad-slot'));
      if (live) {
        ins.setAttribute('data-ad-client', client);
        slot.classList.add('is-live');
        try {
          (root.adsbygoogle = root.adsbygoogle || []).push({});
        } catch (e) {
          /* 광고 차단기 등에서는 무시 */
        }
      } else {
        slot.classList.add('is-demo');
        ins.style.display = 'none';
      }
    });
  }

  function debounce(fn, wait) {
    var t = null;
    return function () {
      var args = arguments;
      var self = this;
      if (t) clearTimeout(t);
      t = setTimeout(function () {
        fn.apply(self, args);
      }, wait == null ? 150 : wait);
    };
  }

  function escapeHTML(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  root.UI = {
    fmtInt: fmtInt,
    fmtKRW: fmtKRW,
    fmtUSD: fmtUSD,
    fmtMoney: fmtMoney,
    fmtPrice: fmtPrice,
    fmtQty: fmtQty,
    fmtPct: fmtPct,
    fmtNum: fmtNum,
    fmtKoreanUnit: fmtKoreanUnit,
    parseNumber: parseNumber,
    bindNumberInput: bindNumberInput,
    setNumberValue: setNumberValue,
    bindSeg: bindSeg,
    readParams: readParams,
    syncParams: syncParams,
    copyText: copyText,
    shareResult: shareResult,
    toast: toast,
    recent: recent,
    initAds: initAds,
    isRealAdsenseClient: isRealAdsenseClient,
    debounce: debounce,
    escapeHTML: escapeHTML,
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', initAds);
    } else {
      initAds();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
