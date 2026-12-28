/*
 * 주식계산랩 — 계산기 4종 (순수 계산 함수 + 페이지 컨트롤러)
 *  ① 물타기·목표 평단가  (calcAverageDown)
 *  ② 배당금·월배당 세후   (calcDividend)
 *  ③ 해외주식 양도소득세   (calcCapitalGains)
 *  ④ 적립식 복리          (calcCompound)
 * 순수 함수는 tests/verify_vectors.mjs 에서 그대로 불러 검증합니다.
 */
(function (root) {
  'use strict';

  var RATES = root.RATES;

  /* ═══════════════════════════════════════════════════════════════
   *  ① 물타기 · 목표 평단가 계산기 — 순수 계산
   * ═══════════════════════════════════════════════════════════════ */
  function calcAverageDown(inp) {
    var market = inp.market === 'us' ? 'us' : 'kr';
    var errors = {};
    var warnings = [];
    var info = [];
    var MAX = 1e15;

    var q0 = inp.q0;
    var p0 = inp.p0;
    var q1 = isFinite(inp.q1) ? inp.q1 : 0;
    var p1 = inp.p1;
    var feePct = isFinite(inp.feePct)
      ? inp.feePct
      : (market === 'us' ? RATES.usStock.defaultFeeRate : RATES.domesticStock.defaultFeeRate) * 100;
    var includeFee = inp.includeFee !== false;
    var fx = isFinite(inp.fx) ? inp.fx : RATES.usStock.fxDefault;
    var pc = inp.pc;
    var pt = inp.pt;

    if (!isFinite(q0) || q0 < 0) errors.q0 = '보유 수량은 0 이상의 숫자로 입력하세요.';
    else if (q0 > MAX) errors.q0 = '값이 너무 큽니다.';
    else if (market === 'kr' && Math.floor(q0) !== q0) errors.q0 = '국내주식 보유 수량은 정수로 입력하세요.';

    if (q0 > 0 && (!isFinite(p0) || p0 <= 0)) errors.p0 = '보유 평단가는 0보다 커야 합니다.';
    else if (isFinite(p0) && p0 > MAX) errors.p0 = '값이 너무 큽니다.';

    if (q1 < 0) errors.q1 = '추가 매수 수량은 0 이상이어야 합니다.';
    else if (q1 > MAX) errors.q1 = '값이 너무 큽니다.';
    else if (market === 'kr' && Math.floor(q1) !== q1) errors.q1 = '국내주식 수량은 정수로 입력하세요.';

    var needP1 = q1 > 0 || (isFinite(pt) && pt > 0);
    if (needP1 && (!isFinite(p1) || p1 <= 0)) errors.p1 = '추가 매수가는 0보다 커야 합니다.';
    else if (isFinite(p1) && p1 > MAX) errors.p1 = '값이 너무 큽니다.';

    if (!isFinite(feePct) || feePct < 0 || feePct > 1) errors.fee = '수수료율은 0~1% 범위에서 입력하세요.';

    if (market === 'us' && (!isFinite(fx) || fx <= 0)) errors.fx = '환율은 0보다 커야 합니다.';

    if (Object.keys(errors).length) {
      return { ok: false, errors: errors, warnings: warnings, info: info, market: market };
    }

    var f = feePct / 100;
    var feeMul = includeFee ? 1 + f : 1;
    var A = q1 * p1;
    var C = includeFee ? A * f : 0;
    var Q = q0 + q1;
    var T = q0 * p0 + A + C;

    if (!isFinite(T) || T > MAX) {
      return { ok: false, errors: { _general: '값이 너무 큽니다.' }, warnings: warnings, info: info, market: market };
    }

    var mode = q0 === 0 ? 'new' : q1 === 0 ? 'none' : 'add';
    if (Q <= 0) {
      return { ok: true, mode: 'empty', errors: {}, warnings: [], info: ['보유 수량이나 추가 매수 수량을 입력하세요.'], market: market };
    }

    var P_new = T / Q;
    var deltaPct = q0 > 0 ? ((P_new - p0) / p0) * 100 : null;
    var drop = q0 > 0 ? p0 - P_new : null;

    if (q0 > 0 && q1 > 0 && isFinite(p1) && p1 >= p0) {
      warnings.push('추가 매수가가 평단가보다 높아 평단가가 오릅니다.');
    }
    if (mode === 'none') {
      info.push('추가 매수 수량을 입력하면 새 평단가를 계산합니다.');
    }

    var current = null;
    if (isFinite(pc) && pc > 0 && q0 > 0 && P_new > 0) {
      var pnlBefore = (pc - p0) * q0;
      var pnlAfter = (pc - P_new) * Q;
      var retBeforePct = ((pc - p0) / p0) * 100;
      var retAfterPct = ((pc - P_new) / P_new) * 100;
      var beBeforePct = pc < p0 ? ((p0 - pc) / pc) * 100 : 0;
      var beAfterPct = pc < P_new ? ((P_new - pc) / pc) * 100 : 0;
      current = {
        pc: pc,
        pnlBefore: pnlBefore,
        pnlAfter: pnlAfter,
        retBeforePct: retBeforePct,
        retAfterPct: retAfterPct,
        beBeforePct: beBeforePct,
        beAfterPct: beAfterPct,
        improvePp: beBeforePct - beAfterPct,
      };
    }

    var breakevenSell = null;
    if (market === 'kr' && Q > 0) {
      var sellCostRate = f + RATES.domesticStock.transactionTax.kosdaq; // 매도 수수료 + 증권거래세·농특세 0.20%
      breakevenSell = { rate: sellCostRate, price: T / (Q * (1 - sellCostRate)) };
    }

    var target = null;
    if (isFinite(pt) && pt > 0) {
      target = { pt: pt, valid: false, error: null };
      if (q0 <= 0) {
        target.error = '목표 평단가 역산은 보유 수량이 있을 때 사용할 수 있습니다.';
      } else if (pt >= p0) {
        target.error = '목표 평단가는 현재 평단가보다 낮아야 합니다.';
      } else if (!isFinite(p1) || pt <= p1 * feeMul) {
        target.error = '추가 매수가보다 높은 목표 평단가를 입력하세요.';
      } else {
        var q1star = (q0 * (p0 - pt)) / (pt - p1 * feeMul);
        var reqQty = market === 'kr' ? Math.ceil(q1star - 1e-9) : Math.ceil(q1star * 1e4 - 1e-9) / 1e4;
        var reqAmountOnly = reqQty * p1; // 수수료 전
        var reqTotal = reqQty * p1 * feeMul; // 수수료 포함
        var actualAvg = (q0 * p0 + reqTotal) / (q0 + reqQty);
        var amountOnly = (q0 * (pt - p0) * p1) / (p1 * feeMul - pt); // A* (금액 직접 산정)
        target = {
          pt: pt,
          valid: true,
          error: null,
          q1star: q1star,
          reqQty: reqQty,
          reqAmountOnly: reqAmountOnly,
          reqTotal: reqTotal,
          actualAvg: actualAvg,
          amountOnly: amountOnly,
        };
      }
    }

    return {
      ok: true,
      errors: {},
      warnings: warnings,
      info: info,
      market: market,
      mode: mode,
      includeFee: includeFee,
      feePct: feePct,
      feeMul: feeMul,
      fx: fx,
      A: A,
      C: C,
      Q: Q,
      T: T,
      P_new: P_new,
      deltaPct: deltaPct,
      drop: drop,
      q0: q0,
      q1: q1,
      p0: p0,
      p1: p1,
      current: current,
      breakevenSell: breakevenSell,
      target: target,
    };
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ② 배당금 · 월배당 세후 계산기 — 순수 계산
   * ═══════════════════════════════════════════════════════════════ */
  function calcDividend(inp) {
    var market = inp.market === 'us' ? 'us' : 'kr';
    var errors = {};
    var warnings = [];
    var info = [];

    var inv = inp.inv;
    var qty = isFinite(inp.qty) && inp.qty > 0 ? inp.qty : NaN;
    var price = isFinite(inp.price) && inp.price > 0 ? inp.price : NaN;
    var annualDps = isFinite(inp.annualDps) && inp.annualDps > 0 ? inp.annualDps : NaN;
    var yIn = inp.yPct;
    var taxIn = inp.taxPct;
    var goal = isFinite(inp.goal) && inp.goal > 0 ? inp.goal : NaN;
    var cyc = isFinite(inp.cyc) && inp.cyc > 0 ? inp.cyc : 4;

    var t = RATES.dividend[market].taxRate;
    if (isFinite(taxIn)) {
      if (taxIn < 0 || taxIn >= 100) errors.tax = '세율은 0% 이상 100% 미만이어야 합니다.';
      else t = taxIn / 100;
    }
    if (isFinite(yIn) && yIn < 0) errors.y = '배당률은 0 이상이어야 합니다.';
    if (isFinite(annualDps) && annualDps < 0) errors.dps = '주당 배당금은 0 이상이어야 합니다.';
    if (isFinite(price) && price < 0) errors.price = '주가는 0보다 커야 합니다.';
    if (isFinite(inv) && inv < 0) errors.inv = '투자금은 0 이상이어야 합니다.';

    if (Object.keys(errors).length) {
      return { ok: false, errors: errors, warnings: warnings, info: info, market: market };
    }

    var sharesMode = isFinite(qty);
    var invAmt;
    var shares = NaN;
    if (sharesMode) {
      shares = qty;
      invAmt = isFinite(price) ? qty * price : (isFinite(inv) ? inv : 0);
    } else {
      invAmt = isFinite(inv) ? inv : 0;
      if (isFinite(price) && invAmt > 0) shares = invAmt / price;
    }

    var effYPct;
    var D_pre;
    if (isFinite(annualDps)) {
      if (isFinite(shares)) {
        D_pre = annualDps * shares;
        effYPct = isFinite(price) ? (annualDps / price) * 100 : (isFinite(yIn) ? yIn : 0);
      } else {
        effYPct = isFinite(yIn) ? yIn : 0;
        D_pre = invAmt > 0 ? (invAmt * effYPct) / 100 : 0;
        info.push('주당 배당금만으로 계산하려면 주가(또는 보유 수량)를 함께 입력하세요. 배당률로 계산했습니다.');
      }
    } else {
      effYPct = isFinite(yIn) ? yIn : 0;
      D_pre = invAmt > 0 ? (invAmt * effYPct) / 100 : 0;
    }

    if (effYPct > 30) {
      warnings.push('일반적인 배당률 범위(0~30%)를 넘었습니다. 배당률이 아닌 수익률을 입력하셨나요?');
    }
    if (effYPct <= 0 || invAmt <= 0) {
      info.push('투자금과 배당률을 입력하세요.');
    }

    var tax = D_pre * t;
    var D_net = D_pre * (1 - t);
    var monthly = D_net / 12;
    var perCycle = D_net / cyc;
    var netYieldPct = invAmt > 0 ? (D_net / invAmt) * 100 : NaN;
    var dripNext = D_pre * (1 + (effYPct / 100) * (1 - t));

    var goalOut = null;
    if (isFinite(goal)) {
      goalOut = { goal: goal, valid: false, error: null };
      if (effYPct <= 0) {
        goalOut.error = '배당률을 입력하면 목표 월배당에 필요한 투자금을 계산할 수 있습니다.';
      } else {
        var goalInv = (goal * 12) / ((effYPct / 100) * (1 - t));
        if (!isFinite(goalInv) || goalInv > 1e15) {
          goalOut.error = '목표 금액이 너무 큽니다.';
        } else {
          goalOut.valid = true;
          goalOut.requiredInvestment = goalInv;
          goalOut.requiredShares = isFinite(annualDps) ? (goal * 12) / (annualDps * (1 - t)) : (isFinite(price) ? goalInv / price : NaN);
          goalOut.goalPreAnnual = goalInv * (effYPct / 100);
          goalOut.goalMonthly = goal;
        }
      }
    }

    return {
      ok: true,
      errors: {},
      warnings: warnings,
      info: info,
      market: market,
      cyc: cyc,
      taxRate: t,
      taxPct: t * 100,
      effYPct: effYPct,
      invAmt: invAmt,
      shares: shares,
      sharesMode: sharesMode,
      annualDps: annualDps,
      price: price,
      D_pre: D_pre,
      tax: tax,
      D_net: D_net,
      monthly: monthly,
      perCycle: perCycle,
      netYieldPct: netYieldPct,
      dripNext: dripNext,
      goal: goalOut,
    };
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ③ 해외주식 양도소득세 · 손익통산 — 순수 계산
   * ═══════════════════════════════════════════════════════════════ */
  function calcCapitalGains(inp) {
    var R = RATES.capitalGains;
    var errors = {};
    var warnings = [];
    var info = [];
    var mode = inp.mode === 'rows' ? 'rows' : 'simple';

    var dom = isFinite(inp.dom) ? inp.dom : 0;
    var used = isFinite(inp.used) ? inp.used : 0;
    var cut = isFinite(inp.cut) ? inp.cut : 0;

    if (used < 0 || used > R.basicDeduction) errors.used = '이미 사용한 기본공제는 0~250만 원 범위에서 입력하세요.';
    if (cut < 0) errors.cut = '손절 금액은 0 이상으로 입력하세요.';
    if (dom < 0 && Math.abs(dom) > 1e15) errors.dom = '값이 너무 큽니다.';

    var gains = 0;
    var losses = 0;
    var rowsOut = null;
    var sumGains = 0;

    if (mode === 'rows') {
      rowsOut = [];
      var rows = Array.isArray(inp.rows) ? inp.rows : [];
      rows.forEach(function (r, idx) {
        var name = (r && r.name) || '종목 ' + (idx + 1);
        var buy = r && isFinite(r.buy) ? r.buy : 0;
        var sell = r && isFinite(r.sell) ? r.sell : 0;
        var fee = r && isFinite(r.fee) ? r.fee : 0;
        if ((r && r.buy != null && !isFinite(r.buy)) || buy < 0 || sell < 0 || fee < 0) {
          errors['row' + idx] = '금액은 0 이상의 숫자로 입력하세요.';
        }
        var gain = sell - buy - fee;
        sumGains += gain;
        rowsOut.push({ name: name, buy: buy, sell: sell, fee: fee, gain: gain });
      });
    } else {
      gains = isFinite(inp.gains) ? inp.gains : 0;
      losses = isFinite(inp.losses) ? inp.losses : 0;
      if (gains < 0) errors.gains = '이익 합계는 0 이상으로 입력하세요. (손실은 손실 합계에 입력)';
      if (losses < 0) errors.losses = '손실 합계는 0 이상의 금액(절댓값)으로 입력하세요.';
      sumGains = gains - losses;
    }

    if (Object.keys(errors).length) {
      return { ok: false, errors: errors, warnings: warnings, info: info, mode: mode };
    }

    var total = sumGains + dom;
    var G = Math.max(0, total);
    var remaining = R.basicDeduction - used;
    var deduction = Math.min(remaining, G);
    var B = Math.max(0, G - remaining);
    var incomeTax = B * R.incomeTaxRate;
    var localTax = B * R.localTaxRate;
    var totalTax = incomeTax + localTax;
    var effectivePct = G > 0 ? (totalTax / G) * 100 : 0;

    var G_after = Math.max(0, G - cut);
    var B_after = Math.max(0, G_after - remaining);
    var taxAfter = B_after * R.rate;
    var saved = totalTax - taxAfter;

    if (G <= 0) {
      info.push('손익통산 결과 양도소득금액이 0원입니다. 낼 세금은 없지만 확정신고 대상입니다(과세표준 0이어도 신고 의무).');
      if (mode === 'simple' && losses > 0) info.push('손실은 다음 해로 이월되지 않습니다.');
    }
    if (cut > 0) {
      if (cut >= G || saved <= 0) info.push('손실 확정 후에도 과세표준이 0이 되어 추가 절세 효과는 없습니다.');
      else if (cut > B) info.push('손절 금액 중 일부는 기본공제·비과세 구간에 해당해 절감액이 ' + Math.round(cut * R.rate).toLocaleString('ko-KR') + '원보다 작습니다.');
    }
    if (dom !== 0) {
      warnings.push('국내 과세대상 주식(대주주 상장주식·비상장주식 등)과 해외주식은 손익통산이 가능하지만, 일반 계좌에서 거래한 국내 상장주식(소액주주)의 손익은 통산할 수 없습니다.');
    }

    return {
      ok: true,
      errors: {},
      warnings: warnings,
      info: info,
      mode: mode,
      gains: gains,
      losses: losses,
      rows: rowsOut,
      sumGains: sumGains,
      dom: dom,
      total: total,
      G: G,
      remaining: remaining,
      deduction: deduction,
      B: B,
      incomeTax: incomeTax,
      localTax: localTax,
      totalTax: totalTax,
      effectivePct: effectivePct,
      cut: {
        amount: cut,
        G_after: G_after,
        B_after: B_after,
        taxAfter: taxAfter,
        saved: saved,
        beforeTax: totalTax,
      },
    };
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ④ 적립식(DCA) · 복리 투자 시뮬레이터 — 순수 계산
   * ═══════════════════════════════════════════════════════════════ */
  function calcCompound(inp) {
    var R = RATES.compound;
    var errors = {};
    var warnings = [];
    var info = [];

    var p0 = isFinite(inp.p0) ? inp.p0 : 0;
    var pmt = isFinite(inp.pmt) ? inp.pmt : 0;
    var rPct = inp.rPct;
    var years = inp.years;
    var timing = inp.timing === 'begin' ? 'begin' : 'end';
    var infPct = isFinite(inp.infPct) ? inp.infPct : 0;
    var goal = isFinite(inp.goal) && inp.goal > 0 ? inp.goal : NaN;

    if (p0 < 0) errors.p0 = '초기 투자금은 0 이상이어야 합니다.';
    if (pmt < 0) errors.pmt = '월 적립액은 0 이상이어야 합니다.';
    if (p0 === 0 && pmt === 0) errors.pmt = '초기 투자금이나 월 적립액 중 하나는 입력하세요.';
    if (!isFinite(rPct) || rPct <= -100 || rPct > 50) errors.r = '수익률은 −99% ~ 50% 범위에서 입력하세요.';
    if (!isFinite(years) || years < R.minYears || years > R.maxYears || Math.floor(years) !== years) {
      errors.years = '투자 기간은 1~50년 사이의 정수로 입력하세요.';
    }
    if (infPct < 0) errors.inf = '물가상승률은 0% 이상만 입력하세요.';

    if (Object.keys(errors).length) {
      return { ok: false, errors: errors, warnings: warnings, info: info };
    }

    if (rPct > 15) warnings.push('높은 수익률 가정입니다. 과거 수익률이 미래를 보장하지 않습니다.');
    if (rPct === 0) info.push('수익률 0% 가정 — 적립 원금만 합산합니다.');

    var i = rPct === 0 ? 0 : Math.pow(1 + rPct / 100, 1 / 12) - 1;
    var N = years * 12;
    var beginMul = timing === 'begin' ? 1 + i : 1;

    function fvAt(p0v, pmtv, n) {
      if (i === 0) return p0v + pmtv * n;
      var f = Math.pow(1 + i, n);
      return p0v * f + (pmtv * (f - 1) / i) * beginMul;
    }

    var FV = fvAt(p0, pmt, N);
    if (!isFinite(FV) || FV > 1e18) {
      errors._general = '기간이나 금액을 줄여 주세요.';
      return { ok: false, errors: errors, warnings: warnings, info: info };
    }

    var principal = p0 + pmt * N;
    var profit = FV - principal;
    var returnPct = principal > 0 ? (profit / principal) * 100 : NaN;

    var schedule = [];
    for (var k = 1; k <= years; k++) {
      var n = k * 12;
      var value = fvAt(p0, pmt, n);
      var prin = p0 + pmt * n;
      schedule.push({
        year: k,
        value: value,
        principal: prin,
        profit: value - prin,
        returnPct: prin > 0 ? ((value - prin) / prin) * 100 : NaN,
        realValue: infPct > 0 ? value / Math.pow(1 + infPct / 100, k) : null,
      });
    }

    var scenarios = [4, 7, 10].map(function (r) {
      var ii = Math.pow(1 + r / 100, 1 / 12) - 1;
      var f = Math.pow(1 + ii, N);
      var mul = timing === 'begin' ? 1 + ii : 1;
      var v = p0 * f + (pmt * (f - 1) / ii) * mul;
      return { rate: r, label: r === 4 ? '보수 4%' : r === 7 ? '기본 7%' : '낙관 10%', value: v, profit: v - principal };
    });

    var goalOut = null;
    if (isFinite(goal)) {
      var fvFromP0 = i === 0 ? p0 : p0 * Math.pow(1 + i, N);
      if (goal <= fvFromP0) {
        goalOut = { goal: goal, alreadyReached: true, fvFromP0: fvFromP0, monthly: 0, achieveYear: 0, withinPeriod: true };
      } else {
        var monthly = i === 0
          ? (goal - p0) / N
          : ((goal - fvFromP0) * i) / ((Math.pow(1 + i, N) - 1) * beginMul);
        var achieveYear = null;
        for (var s = 0; s < schedule.length; s++) {
          if (schedule[s].value >= goal) {
            achieveYear = schedule[s].year;
            break;
          }
        }
        goalOut = {
          goal: goal,
          alreadyReached: false,
          fvFromP0: fvFromP0,
          monthly: monthly,
          achieveYear: achieveYear,
          withinPeriod: achieveYear !== null,
        };
      }
    }

    return {
      ok: true,
      errors: {},
      warnings: warnings,
      info: info,
      p0: p0,
      pmt: pmt,
      rPct: rPct,
      years: years,
      timing: timing,
      infPct: infPct,
      i: i,
      N: N,
      FV: FV,
      principal: principal,
      profit: profit,
      returnPct: returnPct,
      schedule: schedule,
      scenarios: scenarios,
      goal: goalOut,
    };
  }

  root.Calc = {
    calcAverageDown: calcAverageDown,
    calcDividend: calcDividend,
    calcCapitalGains: calcCapitalGains,
    calcCompound: calcCompound,
  };

  /* ═══════════════════════════════════════════════════════════════
   *  페이지 컨트롤러 (브라우저에서만 실행)
   * ═══════════════════════════════════════════════════════════════ */
  if (typeof document === 'undefined' || !RATES) return;

  var UI = root.UI;

  /* ───────────── 공통 렌더 도우미 ───────────── */
  function el(id) {
    return document.getElementById(id);
  }
  function esc(s) {
    return UI.escapeHTML(s);
  }
  function renderSummary(container, rows) {
    if (!container) return;
    container.innerHTML = rows
      .map(function (r) {
        var plain = String(r.value).replace(/<[^>]*>/g, '');
        var wrap = r.wrap === true || plain.length > 24 ? ' is-wrap' : '';
        return (
          '<div class="sum-row' + (r.cls ? ' ' + r.cls : '') + wrap + '">' +
          '<dt>' + r.label + '</dt>' +
          '<dd>' + r.value + '</dd>' +
          '</div>'
        );
      })
      .join('');
  }
  function renderBars(container, items) {
    if (!container) return;
    var max = 0;
    items.forEach(function (it) {
      if (isFinite(it.value)) max = Math.max(max, Math.abs(it.value));
    });
    if (max <= 0) max = 1;
    container.innerHTML = items
      .map(function (it) {
        var w = Math.max(2, Math.min(100, (Math.abs(it.value) / max) * 100));
        return (
          '<div class="bar-row' + (it.tone ? ' is-' + it.tone : '') + '">' +
          '<div class="bar-head"><span>' + it.label + '</span><strong>' + it.display + '</strong></div>' +
          '<div class="bar-track"><span class="bar-fill" style="width:' + w.toFixed(1) + '%"></span></div>' +
          '</div>'
        );
      })
      .join('');
  }
  function setFieldError(form, key, msg) {
    var node = form.querySelector('[data-err="' + key + '"]');
    if (!node) return;
    if (msg) {
      node.textContent = msg;
      node.hidden = false;
    } else {
      node.textContent = '';
      node.hidden = true;
    }
  }
  function clearFieldErrors(form) {
    Array.prototype.forEach.call(form.querySelectorAll('[data-err]'), function (n) {
      n.textContent = '';
      n.hidden = true;
    });
  }
  function setMsg(container, messages, kind) {
    if (!container) return;
    if (!messages || !messages.length) {
      container.innerHTML = '';
      container.hidden = true;
      return;
    }
    container.hidden = false;
    container.innerHTML = messages
      .map(function (m) {
        return '<p class="note note-' + (kind || 'info') + '">' + m + '</p>';
      })
      .join('');
  }
  function renderRecent(listEl, clearBtn, key, onPick, labelKey) {
    var list = UI.recent.get(key);
    if (!listEl) return;
    var wrap = listEl.closest('.recent');
    if (!list.length) {
      if (wrap) wrap.hidden = true;
      return;
    }
    if (wrap) wrap.hidden = false;
    listEl.innerHTML = list
      .map(function (item, idx) {
        return '<button type="button" class="chip chip-recent" data-idx="' + idx + '">' + esc(item.label) + '</button>';
      })
      .join('');
    Array.prototype.forEach.call(listEl.querySelectorAll('.chip-recent'), function (btn) {
      btn.addEventListener('click', function () {
        var item = UI.recent.get(key)[Number(btn.dataset.idx)];
        if (item) onPick(item);
      });
    });
    if (clearBtn && !clearBtn.dataset.bound) {
      clearBtn.dataset.bound = '1';
      clearBtn.addEventListener('click', function () {
        UI.recent.clear(key);
        renderRecent(listEl, clearBtn, key, onPick);
      });
    }
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ① 물타기 계산기 페이지
   * ═══════════════════════════════════════════════════════════════ */
  function initAverageDown() {
    var form = el('ad-form');
    if (!form) return;
    var RECENT_KEY = 'stockcalc.avgdown.recent';
    var marketSeg = null;
    var state = { market: 'kr', shared: false, lastResult: null, lastInputs: null };

    var els = {
      q0: el('ad-q0'), p0: el('ad-p0'), q1: el('ad-q1'), p1: el('ad-p1'),
      fee: el('ad-fee'), incfee: el('ad-incfee'), fx: el('ad-fx'), pc: el('ad-pc'), pt: el('ad-pt'),
      fxField: el('ad-fx-field'),
      result: el('ad-result'), label: el('ad-res-label'), main: el('ad-res-main'), pill: el('ad-res-pill'),
      desc: el('ad-res-desc'), summary: el('ad-summary'), bars: el('ad-bars'),
      current: el('ad-current'), currentBody: el('ad-current-body'),
      target: el('ad-target'), targetBody: el('ad-target-body'), targetMsg: el('ad-target-msg'),
      msg: el('ad-msg'), recent: el('ad-recent-list'), recentClear: el('ad-recent-clear'),
      copy: el('ad-copy'), share: el('ad-share'), reset: el('ad-reset'),
    };

    var schedule = UI.debounce(function () { recalc(false); }, 150);

    UI.bindNumberInput(els.q0, { onChange: schedule });
    UI.bindNumberInput(els.p0, { onChange: schedule });
    UI.bindNumberInput(els.q1, { onChange: schedule });
    UI.bindNumberInput(els.p1, { onChange: schedule });
    UI.bindNumberInput(els.fee, { onChange: schedule });
    UI.bindNumberInput(els.fx, { onChange: schedule });
    UI.bindNumberInput(els.pc, { onChange: schedule });
    UI.bindNumberInput(els.pt, { onChange: schedule });
    els.incfee.addEventListener('change', function () { recalc(false); });

    marketSeg = UI.bindSeg(el('ad-market'), function (v) {
      var prev = state.market;
      state.market = v;
      applyMarket(prev);
      recalc(false);
    });

    function applyMarket(prev) {
      var isUs = state.market === 'us';
      els.fxField.hidden = !isUs;
      Array.prototype.forEach.call(document.querySelectorAll('#ad-form .js-ccy'), function (n) {
        n.textContent = isUs ? '$' : '원';
      });
      els.q0.dataset.decimals = isUs ? '4' : '0';
      els.q1.dataset.decimals = isUs ? '4' : '0';
      els.p0.dataset.decimals = isUs ? '2' : '0';
      els.p1.dataset.decimals = isUs ? '2' : '0';
      els.pc.dataset.decimals = isUs ? '2' : '0';
      els.pt.dataset.decimals = isUs ? '2' : '0';
      // 수수료 기본값: 이전 시장 기본값을 그대로 쓰던 경우에만 새 기본값으로 교체
      var prevDefault = prev === 'us' ? 0 : 0.015;
      var curFee = UI.parseNumber(els.fee.value);
      if (!isFinite(curFee) || Math.abs(curFee - prevDefault) < 1e-9) {
        UI.setNumberValue(els.fee, isUs ? 0 : 0.015);
      }
      if (isUs && !els.fx.value) UI.setNumberValue(els.fx, RATES.usStock.fxDefault);
    }

    function readInputs() {
      return {
        market: state.market,
        q0: UI.parseNumber(els.q0.value),
        p0: UI.parseNumber(els.p0.value),
        q1: UI.parseNumber(els.q1.value),
        p1: UI.parseNumber(els.p1.value),
        feePct: UI.parseNumber(els.fee.value),
        includeFee: els.incfee.checked,
        fx: state.market === 'us' ? UI.parseNumber(els.fx.value) : RATES.usStock.fxDefault,
        pc: UI.parseNumber(els.pc.value),
        pt: UI.parseNumber(els.pt.value),
      };
    }

    function recalc(saveRecent) {
      var inp = readInputs();
      state.lastInputs = inp;
      var res = calcAverageDown(inp);
      clearFieldErrors(form);

      if (!res.ok) {
        Object.keys(res.errors).forEach(function (k) {
          setFieldError(form, k, res.errors[k]);
        });
        renderEmpty(res.errors._general || '입력값을 확인해 주세요.');
        setMsg(els.msg, Object.keys(res.errors).filter(function (k) { return k !== '_general'; }).map(function (k) { return res.errors[k]; }), 'error');
        state.lastResult = null;
        return;
      }
      if (res.mode === 'empty') {
        renderEmpty('보유 수량이나 추가 매수 수량을 입력하세요.');
        setMsg(els.msg, res.info, 'info');
        state.lastResult = null;
        return;
      }

      renderResult(res);
      if (saveRecent) {
        saveRecentItem(res, inp);
      }
    }

    function renderEmpty(msg) {
      els.result.classList.add('is-empty');
      els.label.textContent = '새 평단가';
      els.main.textContent = msg;
      els.pill.hidden = true;
      els.desc.textContent = '';
      els.summary.hidden = true;
      els.summary.innerHTML = '';
      els.bars.hidden = true;
      els.bars.innerHTML = '';
      els.current.hidden = true;
      els.target.hidden = true;
      els.targetMsg.hidden = true;
      els.targetBody.hidden = true;
    }

    function renderResult(res) {
      var m = res.market;
      els.result.classList.remove('is-empty');

      /* 메인 */
      if (res.mode === 'new') {
        els.label.textContent = '새 평단가 · 신규 매수 기준';
        els.main.textContent = UI.fmtMoney(res.P_new, m);
        els.pill.hidden = false;
        els.pill.textContent = '신규 매수';
        els.pill.className = 'pill pill-neutral';
        els.desc.textContent = '신규 매수 기준 평단가는 ' + UI.fmtPrice(res.P_new, m) + '입니다.';
      } else {
        els.label.textContent = '새 평단가';
        els.main.textContent = UI.fmtMoney(res.P_new, m);
        if (res.deltaPct == null || Math.abs(res.deltaPct) < 1e-9) {
          els.pill.hidden = true;
        } else {
          var down = res.deltaPct < 0;
          els.pill.hidden = false;
          els.pill.textContent = (down ? '▼ ' : '▲ ') + Math.abs(res.deltaPct).toFixed(2) + '%';
          els.pill.className = 'pill ' + (down ? 'pill-pos' : 'pill-warn');
        }
        var sentence = '평단가가 ' + UI.fmtPrice(res.p0, m) + '에서 ' + UI.fmtPrice(res.P_new, m) + '으로 ' +
          Math.abs(res.deltaPct).toFixed(2) + '% ' + (res.deltaPct < 0 ? '내려갑니다.' : res.deltaPct > 0 ? '올라갑니다.' : '유지됩니다.');
        if (res.current) {
          sentence += res.current.beAfterPct > 0
            ? ' 현재가 ' + UI.fmtPrice(res.current.pc, m) + '이라면 본전까지 ' + res.current.beAfterPct.toFixed(2) + '%만 오르면 됩니다.'
            : ' 현재가 ' + UI.fmtPrice(res.current.pc, m) + '은 이미 새 평단가 이상입니다.';
        }
        els.desc.textContent = sentence;
      }

      /* 요약 */
      var rows = [];
      rows.push({ label: '총 보유 수량', value: UI.fmtQty(res.Q, m) });
      rows.push({ label: '추가 매수 금액' + (res.includeFee ? ' (수수료 포함)' : ''), value: UI.fmtMoney(res.q1 * res.p1 + res.C, m) });
      rows.push({ label: '총 투자원금', value: UI.fmtMoney(res.T, m) });
      if (res.drop != null) {
        rows.push({ label: res.drop >= 0 ? '평단 하락폭' : '평단 상승폭', value: UI.fmtMoney(Math.abs(res.drop), m), cls: res.drop >= 0 ? 'is-pos' : 'is-warn' });
      }
      if (m === 'kr' && res.breakevenSell) {
        rows.push({ label: '본전 매도가 (수수료·거래세 0.20% 반영)', value: UI.fmtKRW(res.breakevenSell.price) });
      }
      if (m === 'us' && isFinite(res.fx)) {
        rows.push({ label: '원화 환산 투자원금 (환율 ' + UI.fmtInt(res.fx) + '원)', value: UI.fmtKRW(res.T * res.fx) });
      }
      if (res.q1 === 0) {
        rows.push({ label: '안내', value: '추가 매수 수량을 입력하세요' });
      }
      renderSummary(els.summary, rows);
      els.summary.hidden = false;

      /* 막대 비교 */
      var barItems = [{ label: '기존 평단가', value: res.p0, display: UI.fmtPrice(res.p0, m), tone: 'muted' }];
      barItems.push({ label: '새 평단가', value: res.P_new, display: UI.fmtPrice(res.P_new, m), tone: res.P_new <= res.p0 ? 'brand' : 'warn' });
      if (res.current) barItems.push({ label: '현재가', value: res.current.pc, display: UI.fmtPrice(res.current.pc, m), tone: 'neutral' });
      renderBars(els.bars, barItems);
      els.bars.hidden = false;

      /* 현재가 블록 */
      if (res.current) {
        var c = res.current;
        renderSummary(els.currentBody, [
          { label: '평가손익 (전 → 후)', value: UI.fmtMoney(c.pnlBefore, m) + ' → ' + UI.fmtMoney(c.pnlAfter, m) },
          { label: '수익률 (전 → 후)', value: UI.fmtPct(c.retBeforePct) + ' → ' + UI.fmtPct(c.retAfterPct), cls: c.retAfterPct >= 0 ? 'is-pos' : 'is-neg' },
          { label: '본전까지 상승률 (전 → 후)', value: c.beBeforePct.toFixed(2) + '% → ' + c.beAfterPct.toFixed(2) + '%' },
          { label: '개선폭', value: c.improvePp > 0 ? '−' + c.improvePp.toFixed(2) + '%p' : '0.00%p', cls: c.improvePp > 0 ? 'is-pos' : '' },
        ]);
        els.current.hidden = false;
      } else {
        els.current.hidden = true;
      }

      /* 목표 평단가 블록 */
      if (res.target) {
        els.target.hidden = false;
        if (!res.target.valid) {
          els.targetMsg.textContent = res.target.error;
          els.targetMsg.hidden = false;
          els.targetBody.hidden = true;
          els.targetBody.innerHTML = '';
        } else {
          var t = res.target;
          els.targetMsg.hidden = true;
          renderSummary(els.targetBody, [
            { label: '필요 추가 수량', value: UI.fmtQty(t.reqQty, m), cls: 'is-strong' },
            { label: '필요 추가 금액' + (res.includeFee ? ' (수수료 포함)' : ''), value: UI.fmtMoney(t.reqTotal, m), cls: 'is-strong' },
            { label: '추가 매수 금액 (수수료 전)', value: UI.fmtMoney(t.reqAmountOnly, m) },
            { label: '매수 후 실제 평단가', value: m === 'us' ? UI.fmtUSD(t.actualAvg) : UI.fmtNum(t.actualAvg, 1) + '원' },
            { label: '참고 · 금액만 정할 때', value: UI.fmtMoney(t.amountOnly, m) + ' (수수료 전)' },
          ]);
          els.targetBody.hidden = false;
        }
      } else {
        els.target.hidden = true;
      }

      /* 메시지 */
      setMsg(els.msg, res.warnings.concat(res.info), res.warnings.length ? 'warn' : 'info');

      /* URL 파라미터 동기화 */
      var inp = state.lastInputs;
      UI.syncParams({
        m: res.market,
        q0: inp.q0,
        p0: inp.p0,
        q1: inp.q1,
        p1: inp.p1,
        f: inp.feePct,
        fx: res.market === 'us' ? inp.fx : null,
        pc: isFinite(inp.pc) && inp.pc > 0 ? inp.pc : null,
        pt: isFinite(inp.pt) && inp.pt > 0 ? inp.pt : null,
        fee: inp.includeFee ? null : 0,
      });

      state.lastResult = buildCopyText(res);
    }

    function buildCopyText(res) {
      var m = res.market;
      var lines = [];
      if (res.mode === 'new') {
        lines.push('[물타기 계산] 신규 매수 기준 평단가 ' + UI.fmtPrice(res.P_new, m));
      } else {
        lines.push('[물타기 계산] 새 평단가 ' + UI.fmtPrice(res.P_new, m) + ' (기존 ' + UI.fmtPrice(res.p0, m) + ' → ' + Math.abs(res.deltaPct).toFixed(2) + '% ' + (res.deltaPct < 0 ? '하향' : '상향') + ')');
      }
      if (res.q1 > 0) lines.push('추가 매수 ' + UI.fmtQty(res.q1, m) + ' @' + UI.fmtPrice(res.p1, m) + (res.includeFee ? ' (수수료 포함 ' + UI.fmtMoney(res.q1 * res.p1 + res.C, m) + ')' : ''));
      lines.push('총 보유 ' + UI.fmtQty(res.Q, m) + ' · 총 투자원금 ' + UI.fmtMoney(res.T, m));
      if (res.current) lines.push('현재가 ' + UI.fmtPrice(res.current.pc, m) + ' → 본전까지 ' + res.current.beAfterPct.toFixed(2) + '% 상승 필요');
      if (res.target && res.target.valid) lines.push('목표 평단 ' + UI.fmtPrice(res.target.pt, m) + ' → ' + UI.fmtQty(res.target.reqQty, m) + ' 추가, ' + UI.fmtMoney(res.target.reqTotal, m) + ' 필요');
      lines.push('— 주식계산랩');
      return lines.join('\n');
    }

    function saveRecentItem(res, inp) {
      var label = res.mode === 'new'
        ? '신규 ' + UI.fmtQty(res.q1, res.market) + ' @' + UI.fmtPrice(res.p1, res.market)
        : UI.fmtQty(res.q0, res.market) + ' @' + UI.fmtPrice(res.p0, res.market) + ' · 새 평단 ' + UI.fmtPrice(res.P_new, res.market);
      UI.recent.push(RECENT_KEY, { label: label, params: collectParams(inp) }, 3);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) {
        applyParams(item.params);
      });
    }
    function collectParams(inp) {
      return {
        m: inp.market, q0: inp.q0, p0: inp.p0, q1: inp.q1, p1: inp.p1, f: inp.feePct,
        fx: inp.fx, pc: inp.pc, pt: inp.pt, fee: inp.includeFee ? 1 : 0,
      };
    }
    function applyParams(p) {
      p = p || {};
      var mk = p.m === 'us' ? 'us' : 'kr';
      var prev = state.market;
      state.market = mk;
      marketSeg.set(mk, true);
      applyMarket(prev);
      UI.setNumberValue(els.q0, num(p.q0));
      UI.setNumberValue(els.p0, num(p.p0));
      UI.setNumberValue(els.q1, num(p.q1));
      UI.setNumberValue(els.p1, num(p.p1));
      UI.setNumberValue(els.fee, num(p.f));
      UI.setNumberValue(els.fx, num(p.fx));
      UI.setNumberValue(els.pc, num(p.pc));
      UI.setNumberValue(els.pt, num(p.pt));
      els.incfee.checked = p.fee === 0 || p.fee === '0' ? false : true;
      recalc(false);
    }
    function num(v) {
      if (v === null || v === undefined || v === '') return NaN;
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }

    /* 버튼 */
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      recalc(true);
    });
    els.copy.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.copyText(state.lastResult).then(function () { UI.toast('결과를 복사했습니다.'); });
    });
    els.share.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.shareResult('물타기 계산기 · 주식계산랩', state.lastResult).then(function (r) {
        if (r === 'copied') UI.toast('공유 링크를 복사했습니다.');
      });
    });
    els.reset.addEventListener('click', function () {
      UI.recent.clear(RECENT_KEY);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
      state.market = 'kr';
      marketSeg.set('kr', true);
      applyMarket('us');
      UI.setNumberValue(els.q0, 100);
      UI.setNumberValue(els.p0, 75000);
      UI.setNumberValue(els.q1, 100);
      UI.setNumberValue(els.p1, 60000);
      UI.setNumberValue(els.fee, 0.015);
      UI.setNumberValue(els.fx, RATES.usStock.fxDefault);
      UI.setNumberValue(els.pc, NaN);
      UI.setNumberValue(els.pt, NaN);
      els.incfee.checked = true;
      try { history.replaceState(null, '', location.pathname); } catch (err) { /* ignore */ }
      recalc(false);
    });

    /* 프리셋 칩 */
    Array.prototype.forEach.call(form.querySelectorAll('[data-ad-chip]'), function (btn) {
      btn.addEventListener('click', function () {
        var chip = btn.dataset.adChip;
        var p0v = UI.parseNumber(els.p0.value);
        var p1v = UI.parseNumber(els.p1.value);
        var q0v = UI.parseNumber(els.q0.value);
        if (!isFinite(p0v) || p0v <= 0) return UI.toast('보유 평단가를 먼저 입력하세요.');
        var isUs = state.market === 'us';
        if (chip === '-10' || chip === '-20' || chip === '-30') {
          var pct = Math.abs(Number(chip)) / 100;
          var v = p0v * (1 - pct);
          UI.setNumberValue(els.p1, isUs ? Math.round(v * 100) / 100 : Math.round(v));
        } else if (chip === 'same-amount') {
          if (!isFinite(p1v) || p1v <= 0) return UI.toast('추가 매수가를 먼저 입력하세요.');
          var q = (q0v * p0v) / p1v;
          UI.setNumberValue(els.q1, isUs ? Math.round(q * 1e4) / 1e4 : Math.round(q));
        } else if (chip === 'same-qty') {
          UI.setNumberValue(els.q1, q0v);
        }
        recalc(false);
      });
    });

    /* URL 파라미터 복원 */
    (function initFromParams() {
      var qp = UI.readParams();
      var hasAny = ['m', 'q0', 'p0', 'q1', 'p1', 'f', 'fx', 'pc', 'pt'].some(function (k) { return qp.has(k); });
      if (hasAny) {
        applyParams({
          m: qp.get('m') || 'kr',
          q0: qp.has('q0') ? qp.get('q0') : 100,
          p0: qp.has('p0') ? qp.get('p0') : 75000,
          q1: qp.has('q1') ? qp.get('q1') : 100,
          p1: qp.has('p1') ? qp.get('p1') : 60000,
          f: qp.has('f') ? qp.get('f') : 0.015,
          fx: qp.has('fx') ? qp.get('fx') : RATES.usStock.fxDefault,
          pc: qp.has('pc') ? qp.get('pc') : NaN,
          pt: qp.has('pt') ? qp.get('pt') : NaN,
          fee: qp.has('fee') ? Number(qp.get('fee')) : 1,
        });
        if (qp.has('q0') || qp.has('p0')) UI.toast('공유된 계산 결과를 불러왔습니다.');
      } else {
        applyMarket('us');
        recalc(false);
      }
    })();

    renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
  }

  /* ═══════════════════════════════════════════════════════════════
   *  배당 데이터 공통 도우미 (허브 TOP 5 · 배당 페이지 프리셋)
   * ═══════════════════════════════════════════════════════════════ */
  var APP = (root.SITE_CONFIG && root.SITE_CONFIG.dividend) || { monthlyEstimateBase: 10000000 };
  var dividendCache = null;

  function monthlyEstimate(item) {
    var t = item.market === 'US' ? RATES.dividend.us.taxRate : RATES.dividend.kr.taxRate;
    return (APP.monthlyEstimateBase * (item.dividend_yield / 100) * (1 - t)) / 12;
  }
  function fetchDividendData() {
    if (dividendCache) return Promise.resolve(dividendCache);
    return fetch('/data/dividends.json', { cache: 'no-cache' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        dividendCache = data;
        return data;
      });
  }
  function fmtDateKr(iso) {
    if (!iso) return '—';
    var parts = String(iso).slice(0, 10).split('-');
    if (parts.length !== 3) return iso;
    return parts[0] + '.' + parts[1] + '.' + parts[2];
  }
  function dividendItemsSorted(data, sort) {
    var items = (data.items || []).slice();
    if (sort === 'yield') {
      items.sort(function (a, b) {
        return b.dividend_yield - a.dividend_yield || a.popularity_rank - b.popularity_rank;
      });
    } else {
      items.sort(function (a, b) {
        return a.popularity_rank - b.popularity_rank;
      });
    }
    return items;
  }

  /* ───────────── 허브: 히어로 오늘의 배당률 요약 보드 ───────────── */
  var HERO_BOARD_SYMBOLS = ['JEPQ', 'JEPI', '088980.KS', 'SCHD'];

  function fmtMonthDayKr(iso) {
    var s = String(iso || '').slice(5, 10);
    return /^\d{2}-\d{2}$/.test(s) ? s.replace('-', '.') : '';
  }

  function initHeroBoard() {
    var box = el('hero-board');
    if (!box) return;
    fetchDividendData()
      .then(function (data) {
        var map = {};
        (data.items || []).forEach(function (it) {
          if (it && it.symbol) map[String(it.symbol).toUpperCase()] = it;
        });
        var picked = HERO_BOARD_SYMBOLS.map(function (sym) {
          return map[String(sym).toUpperCase()];
        }).filter(Boolean);
        if (!picked.length) throw new Error('empty hero board');
        var updated = data.updated_date || data.updated_at || '';
        box.innerHTML = picked
          .map(function (it) {
            var market = it.market === 'US' ? 'us' : 'kr';
            var primary = it.market === 'KR' ? it.name_ko || it.symbol : it.symbol;
            var secondary = it.market === 'KR'
              ? String(it.symbol).replace(/\.(KS|KQ)$/i, '') + ' · ' + (it.market_label || '국내')
              : it.name_ko || it.name || it.category || '';
            var basis = fmtMonthDayKr(it.price_date || updated);
            var yld = isFinite(it.dividend_yield) ? Number(it.dividend_yield).toFixed(2) + '%' : '—';
            return (
              '<a class="hb-row" href="/dividend/?ticker=' + encodeURIComponent(it.symbol) + '" aria-label="' + esc(primary + ' ' + yld + ' 배당금 계산기로 이동') + '">' +
              '<span class="hb-name"><strong>' + esc(primary) + '</strong><span>' + esc(secondary) + '</span></span>' +
              '<span class="hb-price"><strong>' + esc(UI.fmtPrice(it.price, market)) + '</strong><span>' + (basis ? esc(basis + ' 기준') : '') + '</span></span>' +
              '<span class="hb-yield"><strong>' + yld + '</strong><span>' + esc(it.frequency_label || '배당') + '</span></span>' +
              '</a>'
            );
          })
          .join('');
        var dateEl = el('hero-board-date');
        if (dateEl) dateEl.textContent = fmtDateKr(updated) + ' 기준';
        var noteEl = el('hero-board-note');
        if (noteEl) noteEl.textContent = fmtDateKr(updated) + ' 갱신 · 최근 12개월 지급 기준 · 세전';
      })
      .catch(function () {
        box.innerHTML = '<p class="hb-empty">배당 데이터를 불러오지 못했습니다. <a href="/dividend/">배당금 계산기</a>에서 직접 입력해 계산할 수 있습니다.</p>';
        var noteEl = el('hero-board-note');
        if (noteEl) noteEl.textContent = '데이터 일시 연결 불가';
      });
  }

  /* ───────────── 허브: 배당금 바로 계산 (간이 2단 프레임) ───────────── */
  function initHubQuick() {
    var card = el('hq-card');
    if (!card) return;
    var invEl = el('hq-inv');
    var yEl = el('hq-y');
    var mainEl = el('hq-res-main');
    if (!invEl || !yEl || !mainEl) return;
    var labelEl = el('hq-res-label');
    var subEl = el('hq-res-sub');
    var grossEl = el('hq-kpi-gross');
    var netEl = el('hq-kpi-net');
    var marketSeg = UI.bindSeg(el('hq-market'), function () { recalc(); });
    var schedule = UI.debounce(function () { recalc(); }, 120);

    function recalc() {
      var market = marketSeg.get() === 'us' ? 'us' : 'kr';
      var inv = UI.parseNumber(invEl.value);
      var y = UI.parseNumber(yEl.value);
      var res = calcDividend({ market: market, inv: inv, yPct: y, cyc: 4 });
      if (labelEl) {
        labelEl.textContent = '예상 세후 월배당 · ' + (market === 'us' ? '미국 원천징수 15% 반영' : '국내 배당소득세 15.4% 반영');
      }
      if (!res.ok || !(res.invAmt > 0) || !(res.effYPct > 0)) {
        mainEl.textContent = '—';
        if (subEl) subEl.textContent = '투자금과 배당률을 입력하면 바로 계산됩니다.';
        if (grossEl) grossEl.textContent = '—';
        if (netEl) netEl.textContent = '—';
        return;
      }
      mainEl.textContent = UI.fmtKRW(res.monthly);
      if (subEl) {
        subEl.textContent = UI.fmtKoreanUnit(res.invAmt) + ' · 연 ' + UI.fmtNum(res.effYPct, 2) + '% 기준 · 세후 수익률 ' + UI.fmtNum(res.netYieldPct, 2) + '%';
      }
      if (grossEl) grossEl.textContent = UI.fmtKRW(res.D_pre);
      if (netEl) netEl.textContent = UI.fmtKRW(res.D_net);
    }

    UI.bindNumberInput(invEl, { onChange: schedule });
    UI.bindNumberInput(yEl, { onChange: schedule });
    recalc();
  }

  /* ───────────── 허브: 오늘의 인기 배당주 TOP 5 ───────────── */
  function initHub() {
    var box = el('hub-top5');
    if (!box) return;
    fetchDividendData()
      .then(function (data) {
        var items = dividendItemsSorted(data, 'yield').slice(0, 5);
        box.innerHTML = items
          .map(function (it, idx) {
            return (
              '<a class="rank-row" href="/dividend/?ticker=' + encodeURIComponent(it.symbol) + '" aria-label="' + esc(it.name_ko + ' ' + it.symbol + ' 배당 계산기로 이동') + '">' +
              '<span class="rank-no">' + (idx + 1) + '</span>' +
              '<span class="rank-name"><strong>' + esc(it.name_ko) + '</strong><span>' + esc(it.symbol) + ' · ' + esc(it.market_label) + ' · ' + esc(it.category || '') + '</span></span>' +
              '<span class="rank-metric"><span class="k">배당수익률</span><strong>' + it.dividend_yield.toFixed(2) + '%</strong></span>' +
              '<span class="rank-metric"><span class="k">월배당 (1,000만 원)</span><strong>' + UI.fmtKRW(monthlyEstimate(it)) + '</strong></span>' +
              '<span class="rank-go">계산<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>' +
              '</a>'
            );
          })
          .join('');
        var upd = el('hub-top5-updated');
        if (upd) upd.textContent = fmtDateKr(data.updated_date || data.updated_at) + ' 종가 기준 · 매일 자동 갱신';
      })
      .catch(function () {
        box.innerHTML = '<p class="note note-info">배당 데이터를 불러오지 못했습니다. 잠시 후 새로고침하거나 <a href="/dividend/">배당금 계산기</a>에서 직접 입력해 계산할 수 있습니다.</p>';
      });
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ② 배당금 계산기 페이지
   * ═══════════════════════════════════════════════════════════════ */
  function initDividend() {
    var form = el('dv-form');
    if (!form) return;
    var RECENT_KEY = 'stockcalc.dividend.recent';
    var state = { market: 'kr', mode: 'amount', sort: 'popular', preset: null, lastResult: null, lastInputs: null, data: null };

    var els = {
      inv: el('dv-inv'), qty: el('dv-qty'), price: el('dv-price'), y: el('dv-y'), dps: el('dv-dps'),
      cyc: el('dv-cyc'), tax: el('dv-tax'), goal: el('dv-goal'),
      invField: el('dv-inv-field'), qtyField: el('dv-qty-field'), priceField: el('dv-price-field'),
      result: el('dv-result'), label: el('dv-res-label'), main: el('dv-res-main'), pill: el('dv-res-pill'),
      desc: el('dv-res-desc'), summary: el('dv-summary'), bars: el('dv-bars'),
      goalBlock: el('dv-goal-block'), goalBody: el('dv-goal-body'), goalMsg: el('dv-goal-msg'),
      msg: el('dv-msg'), recent: el('dv-recent-list'), recentClear: el('dv-recent-clear'),
      copy: el('dv-copy'), share: el('dv-share'), reset: el('dv-reset'),
      presets: el('dv-presets'), presetTable: el('dv-preset-table'), updated: el('dv-updated'),
      sortSeg: el('dv-sort'), presetStatus: el('dv-preset-status'), presetName: el('dv-preset-name'), presetClear: el('dv-preset-clear'),
      presetsWrap: el('dv-presets-wrap'),
    };

    var schedule = UI.debounce(function () { recalc(false); }, 150);

    UI.bindNumberInput(els.inv, { onChange: schedule });
    UI.bindNumberInput(els.qty, { onChange: schedule });
    UI.bindNumberInput(els.price, { onChange: schedule });
    UI.bindNumberInput(els.y, { onChange: schedule });
    UI.bindNumberInput(els.dps, { onChange: schedule });
    UI.bindNumberInput(els.tax, { onChange: schedule });
    UI.bindNumberInput(els.goal, { onChange: schedule });
    els.cyc.addEventListener('change', function () { recalc(false); });

    var marketSeg = UI.bindSeg(el('dv-market'), function (v) {
      var prev = state.market;
      state.market = v;
      applyMarket(prev);
      recalc(false);
    });
    var modeSeg = UI.bindSeg(el('dv-mode'), function (v) {
      state.mode = v;
      applyMode();
      recalc(false);
    });
    var sortSeg = UI.bindSeg(els.sortSeg, function (v) {
      state.sort = v;
      if (state.data) renderPresets(state.data);
    });

    function applyMarket(prev) {
      var isUs = state.market === 'us';
      Array.prototype.forEach.call(document.querySelectorAll('#dv-form .js-ccy'), function (n) {
        n.textContent = isUs ? '$' : '원';
      });
      Array.prototype.forEach.call(document.querySelectorAll('#dv-form .js-ccy-label'), function (n) {
        n.textContent = isUs ? '달러' : '원';
      });
      els.tax.placeholder = isUs ? '기본 15' : '기본 15.4';
      // 투자금 기본값: 이전 시장 기본값을 그대로 쓰던 경우에만 새 기본값으로 교체
      var prevDefault = prev === 'us' ? APP.defaultInvUsd : APP.defaultInvKrw;
      var curInv = UI.parseNumber(els.inv.value);
      if (!isFinite(curInv) || curInv === 0 || Math.abs(curInv - prevDefault) < 1e-9) {
        UI.setNumberValue(els.inv, isUs ? APP.defaultInvUsd : APP.defaultInvKrw);
      }
      els.price.dataset.decimals = isUs ? '2' : '0';
      els.dps.dataset.decimals = isUs ? '4' : '2';
    }
    function applyMode() {
      var shares = state.mode === 'shares';
      els.invField.hidden = shares;
      els.qtyField.hidden = !shares;
      // 주가는 DPS 입력 시 필요하므로 두 모드 모두 표시
    }

    function readInputs() {
      return {
        market: state.market,
        mode: state.mode,
        inv: UI.parseNumber(els.inv.value),
        qty: state.mode === 'shares' ? UI.parseNumber(els.qty.value) : NaN,
        price: UI.parseNumber(els.price.value),
        yPct: UI.parseNumber(els.y.value),
        annualDps: UI.parseNumber(els.dps.value),
        cyc: Number(els.cyc.value) || 4,
        taxPct: els.tax.value.trim() === '' ? NaN : UI.parseNumber(els.tax.value),
        goal: UI.parseNumber(els.goal.value),
      };
    }

    function recalc(saveRecent) {
      var inp = readInputs();
      state.lastInputs = inp;
      var res = calcDividend(inp);
      clearFieldErrors(form);

      if (!res.ok) {
        Object.keys(res.errors).forEach(function (k) { setFieldError(form, k, res.errors[k]); });
        renderEmpty('입력값을 확인해 주세요.');
        setMsg(els.msg, Object.keys(res.errors).map(function (k) { return res.errors[k]; }), 'error');
        state.lastResult = null;
        return;
      }
      renderResult(res, inp);
      if (saveRecent) saveRecentItem(res, inp);
    }

    function renderEmpty(msg) {
      els.result.classList.add('is-empty');
      els.label.textContent = '월 세후 배당금';
      els.main.textContent = msg;
      els.pill.hidden = true;
      els.desc.textContent = '';
      els.summary.hidden = true;
      els.summary.innerHTML = '';
      els.bars.hidden = true;
      els.bars.innerHTML = '';
      els.goalBlock.hidden = true;
    }

    function cycLabel(cyc) {
      return { 1: '연 1회', 2: '반기', 4: '분기', 12: '매월' }[cyc] || ('연 ' + cyc + '회');
    }

    function renderResult(res, inp) {
      var m = res.market;
      els.result.classList.remove('is-empty');
      els.label.textContent = '월 세후 배당금 (평균)';
      els.main.textContent = UI.fmtMoney(res.monthly, m);
      els.pill.hidden = false;
      els.pill.className = 'pill pill-neutral';
      els.pill.textContent = '실효세율 ' + (res.taxRate * 100).toFixed(1) + '%';

      var desc = (m === 'kr' ? '국내 배당소득세 15.4%' : '미국 현지 원천징수 15%') + ' 반영 후 월 ' + UI.fmtMoney(res.monthly, m) + ' · 연 ' + UI.fmtMoney(res.D_net, m) + '입니다.';
      if (state.preset) desc += ' ' + state.preset.name_ko + '(' + state.preset.symbol + ') 프리셋 기준입니다.';
      els.desc.textContent = desc;

      var rows = [];
      rows.push({ label: '연 세전 배당금', value: UI.fmtMoney(res.D_pre, m) });
      rows.push({ label: '세금 (연)', value: '−' + UI.fmtMoney(res.tax, m), cls: 'is-neg' });
      rows.push({ label: '연 세후 배당금', value: UI.fmtMoney(res.D_net, m), cls: 'is-pos' });
      rows.push({ label: cycLabel(res.cyc) + ' 지급 시 세후 금액', value: UI.fmtMoney(res.perCycle, m) });
      if (isFinite(res.netYieldPct)) rows.push({ label: '투자금 대비 세후 배당률', value: res.netYieldPct.toFixed(2) + '%' });
      if (isFinite(res.shares)) rows.push({ label: '보유 수량 (추정)', value: UI.fmtQty(res.shares, m) + (isFinite(res.annualDps) ? ' · 주당 연 ' + (m === 'us' ? '$' + res.annualDps.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : UI.fmtPrice(res.annualDps, m)) : '') });
      rows.push({ label: '다음 해 예상 배당 (재투자 가정)', value: UI.fmtMoney(res.dripNext, m) });
      renderSummary(els.summary, rows);
      els.summary.hidden = false;

      renderBars(els.bars, [
        { label: '세전 연 배당금', value: res.D_pre, display: UI.fmtMoney(res.D_pre, m), tone: 'muted' },
        { label: '세후 연 배당금', value: res.D_net, display: UI.fmtMoney(res.D_net, m), tone: 'brand' },
      ]);
      els.bars.hidden = false;

      if (res.goal) {
        els.goalBlock.hidden = false;
        if (!res.goal.valid) {
          els.goalMsg.textContent = res.goal.error;
          els.goalMsg.hidden = false;
          els.goalBody.hidden = true;
          els.goalBody.innerHTML = '';
        } else {
          els.goalMsg.hidden = true;
          var g = res.goal;
          renderSummary(els.goalBody, [
            { label: '목표 월배당 (세후)', value: UI.fmtMoney(g.goal, m) },
            { label: '필요 투자금', value: UI.fmtMoney(g.requiredInvestment, m), cls: 'is-strong' },
            { label: '필요 주식 수 (주가 기준)', value: isFinite(g.requiredShares) ? UI.fmtQty(g.requiredShares, m) : '주가를 입력하면 계산' },
            { label: '목표 달성 시 세전 연 배당', value: UI.fmtMoney(g.goalPreAnnual, m) },
          ]);
          els.goalBody.hidden = false;
        }
      } else {
        els.goalBlock.hidden = true;
      }

      var msgs = res.warnings.concat(res.info);
      if (m === 'us') msgs.push('미국 현지 15% 원천징수 반영 · 국내 추가 원천징수 없음 (한미 조세조약)');
      setMsg(els.msg, msgs, res.warnings.length ? 'warn' : 'info');

      UI.syncParams({
        m: res.market,
        mode: state.mode === 'shares' ? 'shares' : null,
        inv: state.mode === 'shares' ? null : (isFinite(inp.inv) ? inp.inv : null),
        qty: state.mode === 'shares' && isFinite(inp.qty) ? inp.qty : null,
        y: isFinite(inp.yPct) ? inp.yPct : null,
        n: isFinite(inp.annualDps) ? inp.annualDps : null,
        p: isFinite(inp.price) ? inp.price : null,
        cyc: inp.cyc,
        goal: isFinite(inp.goal) ? inp.goal : null,
        tax: isFinite(inp.taxPct) ? inp.taxPct : null,
        ticker: state.preset ? state.preset.symbol : null,
      });

      state.lastResult = buildCopyText(res);
    }

    function buildCopyText(res) {
      var m = res.market;
      var lines = [];
      lines.push('[배당금 계산] 월 세후 배당금 ' + UI.fmtMoney(res.monthly, m) + ' · 연 세후 ' + UI.fmtMoney(res.D_net, m));
      lines.push('연 세전 ' + UI.fmtMoney(res.D_pre, m) + ' · 세금 ' + UI.fmtMoney(res.tax, m) + ' (실효 ' + (res.taxRate * 100).toFixed(1) + '%)');
      if (isFinite(res.invAmt) && res.invAmt > 0) lines.push('투자금 ' + UI.fmtMoney(res.invAmt, m) + ' · 배당률 ' + res.effYPct.toFixed(2) + '%');
      if (res.goal && res.goal.valid) lines.push('목표 월 ' + UI.fmtMoney(res.goal.goal, m) + ' → 필요 투자금 ' + UI.fmtMoney(res.goal.requiredInvestment, m));
      if (state.preset) lines.push('프리셋: ' + state.preset.name_ko + ' (' + state.preset.symbol + ')');
      lines.push('— 주식계산랩');
      return lines.join('\n');
    }

    function saveRecentItem(res) {
      var label = UI.fmtMoney(res.monthly, res.market) + '/월 · ' + UI.fmtMoney(res.invAmt, res.market);
      UI.recent.push(RECENT_KEY, { label: label, params: collectParams(state.lastInputs) }, 3);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
    }
    function collectParams(inp) {
      return {
        m: inp.market, mode: inp.mode, inv: inp.inv, qty: inp.qty, price: inp.price, y: inp.yPct,
        n: inp.annualDps, cyc: inp.cyc, tax: inp.taxPct, goal: inp.goal,
        ticker: state.preset ? state.preset.symbol : null,
      };
    }
    function num(v) {
      if (v === null || v === undefined || v === '') return NaN;
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }
    function applyParams(p) {
      p = p || {};
      var mk = p.m === 'us' ? 'us' : 'kr';
      var prev = state.market;
      state.market = mk;
      marketSeg.set(mk, true);
      applyMarket(prev);
      state.mode = p.mode === 'shares' ? 'shares' : 'amount';
      modeSeg.set(state.mode, true);
      applyMode();
      UI.setNumberValue(els.inv, num(p.inv));
      if (!isFinite(num(p.inv))) UI.setNumberValue(els.inv, mk === 'us' ? APP.defaultInvUsd : APP.defaultInvKrw);
      UI.setNumberValue(els.qty, num(p.qty));
      UI.setNumberValue(els.price, num(p.price));
      UI.setNumberValue(els.y, num(p.y));
      UI.setNumberValue(els.dps, num(p.n));
      UI.setNumberValue(els.tax, num(p.tax));
      UI.setNumberValue(els.goal, num(p.goal));
      setCyc(p.cyc ? Number(p.cyc) : 4);
      if (p.ticker && state.data) {
        var item = (state.data.items || []).filter(function (x) { return x.symbol === p.ticker; })[0];
        if (item) { applyPreset(item, true); return; }
      }
      state.preset = null;
      updatePresetStatus();
      recalc(false);
    }
    function setCyc(cyc) {
      var val = String(cyc);
      var exists = Array.prototype.some.call(els.cyc.options, function (o) { return o.value === val; });
      if (!exists) {
        var opt = document.createElement('option');
        opt.value = val;
        opt.textContent = '연 ' + val + '회';
        els.cyc.appendChild(opt);
      }
      els.cyc.value = val;
    }

    /* 프리셋 렌더링 */
    function renderPresets(data) {
      state.data = data;
      var items = dividendItemsSorted(data, state.sort);
      if (els.updated) {
        els.updated.textContent = fmtDateKr(data.updated_date || data.updated_at) + ' 종가 기준 · 매일 자동 갱신 (Yahoo Finance)';
      }
      if (els.presets) {
        els.presets.innerHTML = items
          .map(function (it, idx) {
            return (
              '<button type="button" class="preset-chip' + (state.preset && state.preset.symbol === it.symbol ? ' is-active' : '') + '" data-ticker="' + esc(it.symbol) + '" aria-label="' + esc(it.name_ko + ' ' + it.symbol + ' 프리셋 적용') + '">' +
              '<span class="preset-rank">' + (idx + 1) + '위</span>' +
              '<span class="preset-ticker">' + esc(it.symbol.replace(/\.(KS|KQ)$/i, '')) + '</span>' +
              '<span class="preset-yield">' + it.dividend_yield.toFixed(2) + '%</span>' +
              '</button>'
            );
          })
          .join('');
      }
      if (els.presetTable) {
        els.presetTable.innerHTML = items
          .map(function (it, idx) {
            var tick = it.symbol.replace(/\.(KS|KQ)$/i, '');
            return (
              '<tr' + (state.preset && state.preset.symbol === it.symbol ? ' class="is-active"' : '') + '>' +
              '<td class="num rank-cell"><span class="rank-badge">' + (idx + 1) + '위</span></td>' +
              '<td><button type="button" class="linklike preset-pick" data-ticker="' + esc(it.symbol) + '"><strong>' + esc(it.name_ko) + '</strong></button>' +
              '<div class="cell-sub">' + esc(tick) + ' · ' + esc(it.market_label) + ' · ' + esc(it.category || '') + '</div></td>' +
              '<td class="num">' + UI.fmtPrice(it.price, it.market === 'US' ? 'us' : 'kr') + '</td>' +
              '<td class="num strong">' + it.dividend_yield.toFixed(2) + '%</td>' +
              '<td class="num">' + UI.fmtKRW(monthlyEstimate(it)) + '</td>' +
              '<td class="nowrap">' + esc(it.frequency_label) + '</td>' +
              '<td class="num nowrap">' + fmtDateKr(it.last_ex_date) + '</td>' +
              '</tr>'
            );
          })
          .join('');
      }
      Array.prototype.forEach.call(document.querySelectorAll('.preset-chip, .preset-pick'), function (btn) {
        if (btn.dataset.bound) return;
        btn.dataset.bound = '1';
        btn.addEventListener('click', function () {
          if (!state.data) return;
          var sym = btn.dataset.ticker;
          var item = (state.data.items || []).filter(function (x) { return x.symbol === sym; })[0];
          if (item) {
            applyPreset(item, false);
            var target = els.result && els.result.scrollIntoView ? els.result : null;
            if (target && window.innerWidth < 900) {
              // 결과 카드가 화면 밖이면 부드럽게 이동하지 않고(=오클릭 방지), 상단 계산기 카드만 보이도록 두지 않음
            }
          }
        });
      });
      updatePresetStatus();
    }

    function updatePresetStatus() {
      if (!els.presetStatus) return;
      if (state.preset) {
        els.presetStatus.hidden = false;
        if (els.presetName) {
          els.presetName.innerHTML = '<strong>' + esc(state.preset.name_ko) + ' (' + esc(state.preset.symbol) + ')</strong> · 배당률 ' + state.preset.dividend_yield.toFixed(2) + '% · ' + esc(state.preset.frequency_label) + ' · ' + fmtDateKr(state.preset.price_date || state.preset.last_ex_date) + ' 종가 기준';
        }
      } else {
        els.presetStatus.hidden = true;
        if (els.presetName) els.presetName.textContent = '';
      }
    }

    function applyPreset(item, silent) {
      var newMarket = item.market === 'US' ? 'us' : 'kr';
      var prev = state.market;
      state.market = newMarket;
      marketSeg.set(newMarket, true);
      applyMarket(prev);
      // 투자금이 비어 있거나 기본값이면 해당 시장 기본값 유지
      var curInv = UI.parseNumber(els.inv.value);
      if (!isFinite(curInv) || curInv === 0) UI.setNumberValue(els.inv, newMarket === 'us' ? APP.defaultInvUsd : APP.defaultInvKrw);
      state.mode = 'amount';
      modeSeg.set('amount', true);
      applyMode();
      UI.setNumberValue(els.y, item.dividend_yield);
      UI.setNumberValue(els.dps, item.annual_dividend);
      UI.setNumberValue(els.price, item.price);
      UI.setNumberValue(els.tax, NaN);
      setCyc(item.frequency || 4);
      state.preset = item;
      updatePresetStatus();
      if (state.data) renderPresets(state.data);
      recalc(false);
      if (!silent) UI.toast(item.name_ko + ' 프리셋을 적용했습니다.');
    }

    /* 버튼 */
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      recalc(true);
    });
    els.copy.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.copyText(state.lastResult).then(function () { UI.toast('결과를 복사했습니다.'); });
    });
    els.share.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.shareResult('배당금 계산기 · 주식계산랩', state.lastResult).then(function (r) {
        if (r === 'copied') UI.toast('공유 링크를 복사했습니다.');
      });
    });
    els.reset.addEventListener('click', function () {
      UI.recent.clear(RECENT_KEY);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
      state.preset = null;
      state.market = 'kr';
      marketSeg.set('kr', true);
      applyMarket('us');
      state.mode = 'amount';
      modeSeg.set('amount', true);
      applyMode();
      UI.setNumberValue(els.inv, APP.defaultInvKrw);
      UI.setNumberValue(els.qty, NaN);
      UI.setNumberValue(els.price, NaN);
      UI.setNumberValue(els.y, 3.5);
      UI.setNumberValue(els.dps, NaN);
      UI.setNumberValue(els.tax, NaN);
      UI.setNumberValue(els.goal, NaN);
      setCyc(4);
      try { history.replaceState(null, '', location.pathname); } catch (err) { /* ignore */ }
      updatePresetStatus();
      if (state.data) renderPresets(state.data);
      recalc(false);
    });
    if (els.presetClear) {
      els.presetClear.addEventListener('click', function () {
        state.preset = null;
        UI.setNumberValue(els.dps, NaN);
        UI.setNumberValue(els.price, NaN);
        updatePresetStatus();
        if (state.data) renderPresets(state.data);
        recalc(false);
      });
    }

    /* 목표 월배당 · 배당률 프리셋 칩 */
    Array.prototype.forEach.call(form.querySelectorAll('[data-dv-chip]'), function (btn) {
      btn.addEventListener('click', function () {
        var chip = btn.dataset.dvChip;
        if (chip.indexOf('goal-') === 0) {
          UI.setNumberValue(els.goal, Number(chip.slice(5)));
        } else if (chip.indexOf('yield-') === 0) {
          UI.setNumberValue(els.y, Number(chip.slice(6)));
        }
        recalc(false);
      });
    });

    /* 초기화: 데이터 로드 + URL 파라미터 복원 */
    applyMarket('us');
    applyMode();
    fetchDividendData()
      .then(function (data) {
        state.data = data;
        renderPresets(data);
        var qp = UI.readParams();
        var hasAny = ['m', 'inv', 'y', 'n', 'p', 'cyc', 'goal', 'tax', 'mode', 'qty', 'ticker'].some(function (k) { return qp.has(k); });
        if (qp.has('ticker')) {
          var item = (data.items || []).filter(function (x) { return x.symbol.toUpperCase() === qp.get('ticker').toUpperCase(); })[0];
          if (item) {
            applyPreset(item, true);
            return;
          }
        }
        if (hasAny) {
          applyParams({
            m: qp.get('m') || 'kr',
            mode: qp.get('mode'),
            inv: qp.get('inv'),
            qty: qp.get('qty'),
            y: qp.get('y'),
            n: qp.get('n'),
            p: qp.get('p'),
            cyc: qp.get('cyc'),
            goal: qp.get('goal'),
            tax: qp.get('tax'),
          });
        } else {
          UI.setNumberValue(els.inv, APP.defaultInvKrw);
          UI.setNumberValue(els.y, 3.5);
          setCyc(4);
          recalc(false);
        }
      })
      .catch(function () {
        if (els.updated) els.updated.textContent = '배당 데이터를 불러오지 못했습니다. 직접 입력 모드로 계산할 수 있습니다.';
        if (els.presetsWrap) els.presetsWrap.hidden = true;
        recalc(false);
      });

    renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ③ 해외주식 양도소득세 계산기 페이지
   * ═══════════════════════════════════════════════════════════════ */
  function initTax() {
    var form = el('tx-form');
    if (!form) return;
    var RECENT_KEY = 'stockcalc.tax.recent';
    var state = { mode: 'simple', lastResult: null, lastInputs: null };

    var els = {
      g: el('tx-g'), l: el('tx-l'), dom: el('tx-dom'), used: el('tx-used'), cut: el('tx-cut'),
      simpleBlock: el('tx-simple-block'), rowsWrap: el('tx-rows-wrap'), rowsBody: el('tx-rows-body'),
      addRow: el('tx-add-row'), rowTpl: el('tx-row-tpl'),
      result: el('tx-result'), label: el('tx-res-label'), main: el('tx-res-main'), pill: el('tx-res-pill'),
      desc: el('tx-res-desc'), summary: el('tx-summary'), cutBlock: el('tx-cut-block'), cutBody: el('tx-cut-body'),
      rowResult: el('tx-rows-result'), msg: el('tx-msg'),
      recent: el('tx-recent-list'), recentClear: el('tx-recent-clear'),
      copy: el('tx-copy'), share: el('tx-share'), reset: el('tx-reset'),
    };

    var schedule = UI.debounce(function () { recalc(false); }, 150);
    UI.bindNumberInput(els.g, { onChange: schedule });
    UI.bindNumberInput(els.l, { onChange: schedule });
    UI.bindNumberInput(els.dom, { onChange: schedule });
    UI.bindNumberInput(els.used, { onChange: schedule });
    UI.bindNumberInput(els.cut, { onChange: schedule });

    var modeSeg = UI.bindSeg(el('tx-mode'), function (v) {
      state.mode = v;
      applyMode();
      if (v === 'rows' && els.rowsBody.children.length === 0) addRow();
      recalc(false);
    });

    function applyMode() {
      var rows = state.mode === 'rows';
      els.simpleBlock.hidden = rows;
      els.rowsWrap.hidden = !rows;
    }

    function addRow(data) {
      if (els.rowsBody.children.length >= 20) {
        UI.toast('종목은 최대 20행까지 추가할 수 있습니다.');
        return;
      }
      var tpl = els.rowTpl;
      var frag = tpl.content.cloneNode(true);
      var row = frag.querySelector('tr');
      els.rowsBody.appendChild(frag);
      var nameI = row.querySelector('.tx-row-name');
      var buyI = row.querySelector('.tx-row-buy');
      var sellI = row.querySelector('.tx-row-sell');
      var feeI = row.querySelector('.tx-row-fee');
      if (data) {
        nameI.value = data.name || '';
        UI.setNumberValue(buyI, num(data.buy));
        UI.setNumberValue(sellI, num(data.sell));
        UI.setNumberValue(feeI, num(data.fee));
      }
      [buyI, sellI, feeI].forEach(function (inp) {
        UI.bindNumberInput(inp, { onChange: schedule });
      });
      row.querySelector('.tx-row-del').addEventListener('click', function () {
        row.remove();
        if (els.rowsBody.children.length === 0) addRow();
        recalc(false);
      });
      nameI.addEventListener('input', schedule);
    }
    function num(v) {
      if (v === null || v === undefined || v === '') return NaN;
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }
    function readRows() {
      return Array.prototype.map.call(els.rowsBody.children, function (row) {
        return {
          name: row.querySelector('.tx-row-name').value.trim(),
          buy: UI.parseNumber(row.querySelector('.tx-row-buy').value),
          sell: UI.parseNumber(row.querySelector('.tx-row-sell').value),
          fee: UI.parseNumber(row.querySelector('.tx-row-fee').value),
        };
      });
    }
    function readInputs() {
      return {
        mode: state.mode,
        gains: UI.parseNumber(els.g.value),
        losses: UI.parseNumber(els.l.value),
        dom: UI.parseNumber(els.dom.value),
        used: UI.parseNumber(els.used.value),
        cut: UI.parseNumber(els.cut.value),
        rows: state.mode === 'rows' ? readRows() : [],
      };
    }

    function recalc(saveRecent) {
      var inp = readInputs();
      state.lastInputs = inp;
      var res = calcCapitalGains(inp);
      clearFieldErrors(form);
      if (!res.ok) {
        Object.keys(res.errors).forEach(function (k) {
          if (k.indexOf('row') === 0) return;
          setFieldError(form, k, res.errors[k]);
        });
        renderEmpty('입력값을 확인해 주세요.');
        setMsg(els.msg, Object.keys(res.errors).map(function (k) { return res.errors[k]; }), 'error');
        state.lastResult = null;
        return;
      }
      renderResult(res, inp);
      if (saveRecent) saveRecentItem(res, inp);
    }

    function renderEmpty(msg) {
      els.result.classList.add('is-empty');
      els.label.textContent = '총 납부 세액 (소득세 + 지방소득세)';
      els.main.textContent = msg;
      els.pill.hidden = true;
      els.desc.textContent = '';
      els.summary.hidden = true;
      els.summary.innerHTML = '';
      els.cutBlock.hidden = true;
      els.rowResult.hidden = true;
    }

    function renderResult(res, inp) {
      els.result.classList.remove('is-empty');
      els.label.textContent = '총 납부 세액 (소득세 + 지방소득세)';
      els.main.textContent = UI.fmtKRW(res.totalTax);
      if (res.totalTax > 0) {
        els.pill.hidden = false;
        els.pill.className = 'pill pill-neutral';
        els.pill.textContent = '실효세율 ' + res.effectivePct.toFixed(2) + '%';
      } else {
        els.pill.hidden = true;
      }
      if (res.G <= 0) {
        els.desc.textContent = '손익통산 결과 양도소득금액이 0원입니다. 낼 세금은 없지만 확정신고 대상입니다(과세표준 0이어도 신고 의무).';
      } else {
        els.desc.textContent = '양도소득금액 ' + UI.fmtKRW(res.G) + '에서 기본공제 ' + UI.fmtKRW(res.deduction) +
          '을 적용한 과세표준 ' + UI.fmtKRW(res.B) + '에 22%(소득세 20% + 지방소득세 2%)를 적용했습니다.';
      }

      renderSummary(els.summary, [
        { label: '양도소득금액 (손익통산 후)', value: UI.fmtKRW(res.G) },
        { label: '기본공제 적용액', value: UI.fmtKRW(res.deduction) + ' (한도 ' + UI.fmtKRW(res.remaining) + ')' },
        { label: '과세표준', value: UI.fmtKRW(res.B), cls: 'is-strong' },
        { label: '소득세 (20%)', value: UI.fmtKRW(res.incomeTax) },
        { label: '지방소득세 (2%)', value: UI.fmtKRW(res.localTax) },
        { label: '실효세율 (양도소득금액 대비)', value: res.effectivePct.toFixed(2) + '%' },
      ]);
      els.summary.hidden = false;

      /* 손절 시뮬레이션 */
      if (res.cut.amount > 0) {
        els.cutBlock.hidden = false;
        renderSummary(els.cutBody, [
          { label: '손절 전 세액', value: UI.fmtKRW(res.cut.beforeTax) },
          { label: '손절 후 양도소득금액', value: UI.fmtKRW(res.cut.G_after) },
          { label: '손절 후 과세표준', value: UI.fmtKRW(res.cut.B_after) },
          { label: '손절 후 세액', value: UI.fmtKRW(res.cut.taxAfter), cls: 'is-strong' },
          { label: '절감 세액', value: '−' + UI.fmtKRW(res.cut.saved), cls: res.cut.saved > 0 ? 'is-pos' : '' },
        ]);
      } else {
        els.cutBlock.hidden = true;
      }

      /* 종목별 결과 */
      if (res.mode === 'rows' && res.rows) {
        els.rowResult.hidden = false;
        els.rowResult.innerHTML =
          '<div class="table-wrap"><table class="data-table"><thead><tr><th>종목</th><th class="num">매수금액</th><th class="num">매도금액</th><th class="num">수수료</th><th class="num">손익</th></tr></thead><tbody>' +
          res.rows.map(function (r) {
            return '<tr><td>' + esc(r.name) + '</td><td class="num">' + UI.fmtKRW(r.buy) + '</td><td class="num">' + UI.fmtKRW(r.sell) + '</td><td class="num">' + UI.fmtKRW(r.fee) + '</td><td class="num ' + (r.gain >= 0 ? 'pos' : 'neg') + '">' + (r.gain > 0 ? '+' : '') + UI.fmtKRW(r.gain) + '</td></tr>';
          }).join('') +
          '<tr class="total-row"><td>합계</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td class="num ' + (res.sumGains >= 0 ? 'pos' : 'neg') + '">' + (res.sumGains > 0 ? '+' : '') + UI.fmtKRW(res.sumGains) + '</td></tr>' +
          '</tbody></table></div>';
      } else {
        els.rowResult.hidden = true;
      }

      var msgs = res.warnings.concat(res.info);
      msgs.push('신고 기간: 매도한 해의 다음 해 5월 1일~31일 · 홈택스 (과세표준 0·손실이어도 확정신고 의무)');
      setMsg(els.msg, msgs, res.warnings.length ? 'warn' : 'info');

      UI.syncParams({
        g: state.mode === 'simple' && isFinite(inp.gains) ? inp.gains : null,
        l: state.mode === 'simple' && isFinite(inp.losses) ? inp.losses : null,
        dom: isFinite(inp.dom) && inp.dom !== 0 ? inp.dom : null,
        used: isFinite(inp.used) && inp.used > 0 ? inp.used : null,
        cut: isFinite(inp.cut) && inp.cut > 0 ? inp.cut : null,
      });

      state.lastResult = buildCopyText(res);
    }

    function buildCopyText(res) {
      var lines = [];
      lines.push('[해외주식 양도소득세] 총 납부 세액 ' + UI.fmtKRW(res.totalTax) + ' (소득세 ' + UI.fmtKRW(res.incomeTax) + ' + 지방소득세 ' + UI.fmtKRW(res.localTax) + ')');
      lines.push('양도소득금액 ' + UI.fmtKRW(res.G) + ' · 기본공제 ' + UI.fmtKRW(res.deduction) + ' · 과세표준 ' + UI.fmtKRW(res.B));
      if (res.cut.amount > 0) lines.push('손절 ' + UI.fmtKRW(res.cut.amount) + ' 확정 시 세액 ' + UI.fmtKRW(res.cut.taxAfter) + ' · 절감 ' + UI.fmtKRW(res.cut.saved));
      lines.push('— 주식계산랩');
      return lines.join('\n');
    }
    function collectParams(inp) {
      return {
        mode: inp.mode, g: inp.gains, l: inp.losses, dom: inp.dom, used: inp.used, cut: inp.cut,
        rows: inp.rows,
      };
    }
    function saveRecentItem(res, inp) {
      var label = '세액 ' + UI.fmtKRW(res.totalTax) + ' · 양도소득금액 ' + UI.fmtKRW(res.G);
      UI.recent.push(RECENT_KEY, { label: label, params: collectParams(inp) }, 3);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
    }
    function applyParams(p) {
      p = p || {};
      state.mode = p.mode === 'rows' ? 'rows' : 'simple';
      modeSeg.set(state.mode, true);
      applyMode();
      UI.setNumberValue(els.g, num(p.g));
      UI.setNumberValue(els.l, num(p.l));
      UI.setNumberValue(els.dom, num(p.dom));
      UI.setNumberValue(els.used, num(p.used));
      UI.setNumberValue(els.cut, num(p.cut));
      if (state.mode === 'rows') {
        els.rowsBody.innerHTML = '';
        var rows = Array.isArray(p.rows) && p.rows.length ? p.rows : [{}];
        rows.forEach(function (r) { addRow({ name: r.name, buy: r.buy, sell: r.sell, fee: r.fee }); });
      }
      recalc(false);
    }

    /* 버튼 */
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      recalc(true);
    });
    els.addRow.addEventListener('click', function () { addRow(); });
    els.copy.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.copyText(state.lastResult).then(function () { UI.toast('결과를 복사했습니다.'); });
    });
    els.share.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.shareResult('해외주식 양도소득세 계산기 · 주식계산랩', state.lastResult).then(function (r) {
        if (r === 'copied') UI.toast('공유 링크를 복사했습니다.');
      });
    });
    els.reset.addEventListener('click', function () {
      UI.recent.clear(RECENT_KEY);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
      state.mode = 'simple';
      modeSeg.set('simple', true);
      applyMode();
      els.rowsBody.innerHTML = '';
      UI.setNumberValue(els.g, 10000000);
      UI.setNumberValue(els.l, 0);
      UI.setNumberValue(els.dom, NaN);
      UI.setNumberValue(els.used, NaN);
      UI.setNumberValue(els.cut, NaN);
      try { history.replaceState(null, '', location.pathname); } catch (err) { /* ignore */ }
      recalc(false);
    });

    /* 프리셋 칩 */
    Array.prototype.forEach.call(form.querySelectorAll('[data-tx-chip]'), function (btn) {
      btn.addEventListener('click', function () {
        var chip = btn.dataset.txChip;
        if (state.mode === 'rows') {
          state.mode = 'simple';
          modeSeg.set('simple', true);
          applyMode();
        }
        if (chip === 'g1000') {
          UI.setNumberValue(els.g, 10000000); UI.setNumberValue(els.l, 0); UI.setNumberValue(els.cut, NaN);
        } else if (chip === 'g1000l500') {
          UI.setNumberValue(els.g, 10000000); UI.setNumberValue(els.l, 5000000); UI.setNumberValue(els.cut, NaN);
        } else if (chip === 'g2000cut800') {
          UI.setNumberValue(els.g, 20000000); UI.setNumberValue(els.l, 0); UI.setNumberValue(els.cut, 8000000);
        } else if (chip === 'loss500') {
          UI.setNumberValue(els.g, 0); UI.setNumberValue(els.l, 5000000); UI.setNumberValue(els.cut, NaN);
        }
        recalc(false);
      });
    });

    /* URL 파라미터 복원 */
    (function initFromParams() {
      var qp = UI.readParams();
      var hasAny = ['g', 'l', 'dom', 'used', 'cut'].some(function (k) { return qp.has(k); });
      if (hasAny) {
        applyParams({
          mode: 'simple',
          g: qp.has('g') ? qp.get('g') : 10000000,
          l: qp.has('l') ? qp.get('l') : 0,
          dom: qp.has('dom') ? qp.get('dom') : NaN,
          used: qp.has('used') ? qp.get('used') : NaN,
          cut: qp.has('cut') ? qp.get('cut') : NaN,
        });
      } else {
        recalc(false);
      }
    })();

    renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
  }

  /* ═══════════════════════════════════════════════════════════════
   *  ④ 적립식 복리 계산기 페이지
   * ═══════════════════════════════════════════════════════════════ */
  function initCompound() {
    var form = el('cp-form');
    if (!form) return;
    var RECENT_KEY = 'stockcalc.compound.recent';
    var state = { timing: 'end', lastResult: null, lastInputs: null };

    var els = {
      p0: el('cp-p0'), pmt: el('cp-pmt'), r: el('cp-r'), years: el('cp-y'), inf: el('cp-inf'), goal: el('cp-goal'),
      timingSeg: el('cp-t'),
      result: el('cp-result'), fv: el('cp-res-fv'), principal: el('cp-res-principal'), profit: el('cp-res-profit'), ret: el('cp-res-return'),
      desc: el('cp-res-desc'), banner: el('cp-banner'), chart: el('cp-chart'), chartWrap: el('cp-chart-wrap'), chartTip: el('cp-chart-tip'),
      goalBlock: el('cp-goal-block'), goalBody: el('cp-goal-body'), goalMsg: el('cp-goal-msg'),
      scenario: el('cp-scenario'), schedule: el('cp-schedule'), scheduleHead: el('cp-schedule-head'),
      msg: el('cp-msg'), recent: el('cp-recent-list'), recentClear: el('cp-recent-clear'),
      copy: el('cp-copy'), share: el('cp-share'), reset: el('cp-reset'),
    };

    var schedule = UI.debounce(function () { recalc(false); }, 150);
    UI.bindNumberInput(els.p0, { onChange: schedule });
    UI.bindNumberInput(els.pmt, { onChange: schedule });
    UI.bindNumberInput(els.r, { onChange: schedule });
    UI.bindNumberInput(els.years, { onChange: schedule });
    UI.bindNumberInput(els.inf, { onChange: schedule });
    UI.bindNumberInput(els.goal, { onChange: schedule });

    UI.bindSeg(els.timingSeg, function (v) {
      state.timing = v === 'begin' ? 'begin' : 'end';
      recalc(false);
    });

    function readInputs() {
      return {
        p0: UI.parseNumber(els.p0.value),
        pmt: UI.parseNumber(els.pmt.value),
        rPct: UI.parseNumber(els.r.value),
        years: UI.parseNumber(els.years.value),
        timing: state.timing,
        infPct: UI.parseNumber(els.inf.value),
        goal: UI.parseNumber(els.goal.value),
      };
    }

    function recalc(saveRecent) {
      var inp = readInputs();
      state.lastInputs = inp;
      var res = calcCompound(inp);
      clearFieldErrors(form);
      if (!res.ok) {
        Object.keys(res.errors).forEach(function (k) {
          if (k === '_general') return;
          setFieldError(form, k, res.errors[k]);
        });
        renderEmpty(res.errors._general || '입력값을 확인해 주세요.');
        setMsg(els.msg, Object.keys(res.errors).map(function (k) { return res.errors[k]; }), 'error');
        if (els.banner) els.banner.hidden = true;
        state.lastResult = null;
        return;
      }
      renderResult(res);
      if (saveRecent) saveRecentItem(res);
    }

    function renderEmpty(msg) {
      els.result.classList.add('is-empty');
      els.fv.textContent = msg;
      els.principal.textContent = '—';
      els.profit.textContent = '—';
      els.ret.textContent = '';
      els.desc.textContent = '';
      els.chartWrap.hidden = true;
      els.goalBlock.hidden = true;
      els.scenario.innerHTML = '';
      els.schedule.innerHTML = '';
    }

    function shortMoney(v) {
      var abs = Math.abs(v);
      if (abs >= 1e8) return trimNum((v / 1e8).toFixed(abs >= 1e10 ? 0 : 1)) + '억';
      if (abs >= 1e4) return Math.round(v / 1e4).toLocaleString('ko-KR') + '만';
      return UI.fmtInt(v);
    }
    function trimNum(s) {
      return s.indexOf('.') >= 0 ? s.replace(/\.0+$/, '') : s;
    }

    function renderChart(res) {
      var pts = [{ year: 0, value: res.p0, principal: res.p0 }].concat(res.schedule);
      var W = 640, H = 280;
      var padL = 58, padR = 18, padT = 18, padB = 32;
      var plotW = W - padL - padR;
      var plotH = H - padT - padB;
      var maxV = 0;
      pts.forEach(function (p) { maxV = Math.max(maxV, p.value, p.principal); });
      if (res.goal && res.goal.goal > maxV) maxV = res.goal.goal;
      // 보기 좋은 축 상한
      var mag = Math.pow(10, Math.floor(Math.log10(maxV || 1)));
      var nice = maxV / mag;
      var top = nice <= 1 ? 1 : nice <= 2 ? 2 : nice <= 2.5 ? 2.5 : nice <= 5 ? 5 : 10;
      maxV = top * mag;

      function x(i) { return padL + (plotW * i) / (pts.length - 1); }
      function y(v) { return padT + plotH * (1 - v / maxV); }

      var grid = '';
      for (var g = 0; g <= 4; g++) {
        var gv = (maxV * g) / 4;
        var gy = y(gv);
        grid += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) + '" class="chart-grid"/>';
        grid += '<text x="' + (padL - 8) + '" y="' + (gy + 4).toFixed(1) + '" class="chart-ylabel" text-anchor="end">' + shortMoney(gv) + '</text>';
      }

      var principalLine = pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(p.principal).toFixed(1); }).join(' ');
      var valueLine = pts.map(function (p, i) { return (i === 0 ? 'M' : 'L') + x(i).toFixed(1) + ' ' + y(p.value).toFixed(1); }).join(' ');
      var area = valueLine + ' L' + x(pts.length - 1).toFixed(1) + ' ' + y(0).toFixed(1) + ' L' + x(0).toFixed(1) + ' ' + y(0).toFixed(1) + ' Z';

      var xLabels = '';
      var step = res.years <= 12 ? 1 : res.years <= 25 ? 5 : 10;
      pts.forEach(function (p, i) {
        if (p.year === 0) return;
        if (p.year % step === 0 || p.year === res.years) {
          xLabels += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 10) + '" class="chart-xlabel" text-anchor="middle">' + p.year + '년</text>';
        }
      });

      var last = pts[pts.length - 1];
      var lastDot = '<circle cx="' + x(pts.length - 1).toFixed(1) + '" cy="' + y(last.value).toFixed(1) + '" r="4.5" class="chart-dot"/>';
      var goalLine = '';
      if (res.goal && !res.goal.alreadyReached && res.goal.goal <= maxV) {
        goalLine = '<line x1="' + padL + '" y1="' + y(res.goal.goal).toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y(res.goal.goal).toFixed(1) + '" class="chart-goal"/>' +
          '<text x="' + (W - padR) + '" y="' + (y(res.goal.goal) - 6).toFixed(1) + '" class="chart-goallabel" text-anchor="end">목표 ' + shortMoney(res.goal.goal) + '</text>';
      }

      var svg =
        '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' +
        esc('연차별 평가액과 원금 그래프. ' + res.years + '년 후 평가액 ' + UI.fmtInt(res.FV) + ', 총 원금 ' + UI.fmtInt(res.principal)) + '">' +
        grid +
        '<path d="' + area + '" class="chart-area"/>' +
        '<path d="' + principalLine + '" class="chart-principal"/>' +
        '<path d="' + valueLine + '" class="chart-value"/>' +
        goalLine + lastDot + xLabels +
        '</svg>';

      els.chart.innerHTML = svg;
      els.chartWrap.hidden = false;
      // 호버/터치 툴팁
      var svgEl = els.chart.querySelector('svg');
      function showTip(clientX) {
        var rect = svgEl.getBoundingClientRect();
        if (!rect.width) return;
        var rel = (clientX - rect.left) / rect.width;
        var plotStart = padL / W, plotEnd = (W - padR) / W;
        var ratio = Math.max(0, Math.min(1, (rel - plotStart) / (plotEnd - plotStart)));
        var idx = Math.round(ratio * (pts.length - 1));
        var p = pts[idx];
        if (!els.chartTip) return;
        els.chartTip.innerHTML = '<strong>' + p.year + '년차</strong> 평가액 ' + UI.fmtInt(p.value) + ' · 원금 ' + UI.fmtInt(p.principal) + ' · 수익 ' + UI.fmtInt(p.value - p.principal);
        els.chartTip.hidden = false;
        var tipX = Math.max(8, Math.min(rect.width - 8, rel * rect.width));
        els.chartTip.style.left = Math.min(tipX, rect.width - 150) + 'px';
      }
      svgEl.addEventListener('pointermove', function (ev) { showTip(ev.clientX); });
      svgEl.addEventListener('pointerdown', function (ev) { showTip(ev.clientX); });
      svgEl.addEventListener('pointerleave', function () { if (els.chartTip) els.chartTip.hidden = true; });
    }

    function renderResult(res) {
      els.result.classList.remove('is-empty');
      els.fv.textContent = UI.fmtKRW(res.FV);
      els.principal.textContent = UI.fmtKRW(res.principal);
      els.profit.textContent = (res.profit > 0 ? '+' : '') + UI.fmtKRW(res.profit);
      els.ret.textContent = isFinite(res.returnPct) ? '원금 대비 ' + UI.fmtPct(res.returnPct) : '';

      var tp = res.timing === 'begin' ? '월초' : '월말';
      els.desc.textContent = '월 ' + UI.fmtInt(res.pmt) + '원씩 ' + res.years + '년 적립(연 ' + res.rPct + '% 가정, ' + tp + ') → ' +
        UI.fmtKoreanUnit(res.FV) + ', 원금 ' + UI.fmtKoreanUnit(res.principal) + ', 수익 ' + UI.fmtKoreanUnit(res.profit) + '.';

      if (els.banner) {
        if (res.warnings.length) {
          els.banner.hidden = false;
          els.banner.textContent = res.warnings.join(' ');
        } else {
          els.banner.hidden = true;
        }
      }

      renderChart(res);

      /* 목표 역산 */
      if (res.goal) {
        els.goalBlock.hidden = false;
        if (res.goal.alreadyReached) {
          els.goalMsg.hidden = true;
          renderSummary(els.goalBody, [
            { label: '목표 금액', value: UI.fmtKRW(res.goal.goal) },
            { label: '안내', value: '초기 투자금만으로 이미 목표 금액에 도달합니다.' },
          ]);
          els.goalBody.hidden = false;
        } else {
          els.goalMsg.hidden = true;
          var rows = [
            { label: '목표 금액', value: UI.fmtKRW(res.goal.goal) },
            { label: '필요 월 적립액', value: UI.fmtKRW(res.goal.monthly), cls: 'is-strong' },
            { label: '목표 달성 시점', value: res.goal.withinPeriod ? res.goal.achieveYear + '년차' : res.years + '년 내 미달성 (증액·기간 연장 필요)' },
          ];
          renderSummary(els.goalBody, rows);
          els.goalBody.hidden = false;
        }
      } else {
        els.goalBlock.hidden = true;
      }

      /* 시나리오 표 */
      els.scenario.innerHTML = res.scenarios
        .map(function (s) {
          var on = Math.abs(s.rate - res.rPct) < 1e-9;
          return '<tr' + (on ? ' class="is-active"' : '') + '><td>' + s.label + '</td><td class="num">' + s.rate + '%</td><td class="num strong">' + UI.fmtKRW(s.value) + '</td><td class="num">' + (s.profit > 0 ? '+' : '') + UI.fmtKRW(s.profit) + '</td></tr>';
        })
        .join('');

      /* 연도별 표 */
      var infOn = res.infPct > 0;
      els.schedule.innerHTML = res.schedule
        .map(function (row) {
          var cls = row.year === res.years ? ' class="is-last"' : row.year === 1 ? ' class="is-first"' : '';
          return (
            '<tr' + cls + '><td class="num">' + row.year + '년</td>' +
            '<td class="num">' + UI.fmtInt(row.principal) + '</td>' +
            '<td class="num strong">' + UI.fmtInt(row.value) + '</td>' +
            '<td class="num ' + (row.profit >= 0 ? 'pos' : 'neg') + '">' + (row.profit > 0 ? '+' : '') + UI.fmtInt(row.profit) + '</td>' +
            '<td class="num">' + (isFinite(row.returnPct) ? row.returnPct.toFixed(1) + '%' : '—') + '</td>' +
            (infOn ? '<td class="num">' + UI.fmtInt(row.realValue) + '</td>' : '') +
            '</tr>'
          );
        })
        .join('');
      if (els.scheduleHead) {
        els.scheduleHead.innerHTML = '<tr><th class="num">연차</th><th class="num">원금</th><th class="num">평가액</th><th class="num">수익</th><th class="num">수익률</th>' + (infOn ? '<th class="num">실질가치</th>' : '') + '</tr>';
      }

      var msgs = res.warnings.concat(res.info);
      msgs.push('세금·수수료 미반영 · 계좌 유형(ISA·연금저축·일반계좌)별 과세는 다를 수 있습니다.');
      setMsg(els.msg, msgs, res.warnings.length ? 'warn' : 'info');

      UI.syncParams({
        p0: isFinite(state.lastInputs.p0) ? state.lastInputs.p0 : null,
        pmt: isFinite(state.lastInputs.pmt) ? state.lastInputs.pmt : null,
        r: res.rPct,
        y: res.years,
        t: res.timing === 'begin' ? 'begin' : null,
        goal: isFinite(state.lastInputs.goal) ? state.lastInputs.goal : null,
        inf: res.infPct > 0 ? res.infPct : null,
      });

      state.lastResult = buildCopyText(res);
    }

    function buildCopyText(res) {
      var tp = res.timing === 'begin' ? '월초' : '월말';
      var lines = [];
      lines.push('[적립식 복리] 최종 평가액 ' + UI.fmtKRW(res.FV) + ' (원금 ' + UI.fmtKRW(res.principal) + ', 수익 ' + UI.fmtKRW(res.profit) + ')');
      lines.push('월 ' + UI.fmtInt(res.pmt) + '원 × ' + res.years + '년 · 연 ' + res.rPct + '% 가정 · ' + tp + ' 적립');
      if (res.goal && !res.goal.alreadyReached) lines.push('목표 ' + UI.fmtKRW(res.goal.goal) + ' → 필요 월 적립액 ' + UI.fmtKRW(res.goal.monthly));
      lines.push('— 주식계산랩');
      return lines.join('\n');
    }
    function collectParams(inp) {
      return { p0: inp.p0, pmt: inp.pmt, r: inp.rPct, y: inp.years, t: inp.timing, inf: inp.infPct, goal: inp.goal };
    }
    function saveRecentItem(res) {
      var label = '월 ' + UI.fmtKoreanUnit(res.pmt) + ' · ' + res.rPct + '% · ' + res.years + '년 → ' + UI.fmtKoreanUnit(res.FV);
      UI.recent.push(RECENT_KEY, { label: label, params: collectParams(state.lastInputs) }, 3);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
    }
    function num(v) {
      if (v === null || v === undefined || v === '') return NaN;
      var n = Number(v);
      return isFinite(n) ? n : NaN;
    }
    function applyParams(p) {
      p = p || {};
      state.timing = p.t === 'begin' ? 'begin' : 'end';
      Array.prototype.forEach.call(els.timingSeg.querySelectorAll('.seg-btn'), function (b) {
        var on = b.dataset.value === state.timing;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      UI.setNumberValue(els.p0, num(p.p0));
      UI.setNumberValue(els.pmt, num(p.pmt));
      UI.setNumberValue(els.r, num(p.r));
      UI.setNumberValue(els.years, num(p.y));
      UI.setNumberValue(els.inf, num(p.inf));
      UI.setNumberValue(els.goal, num(p.goal));
      recalc(false);
    }

    /* 버튼 */
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      recalc(true);
    });
    els.copy.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.copyText(state.lastResult).then(function () { UI.toast('결과를 복사했습니다.'); });
    });
    els.share.addEventListener('click', function () {
      if (!state.lastResult) return UI.toast('계산할 값을 먼저 입력하세요.');
      UI.shareResult('적립식 복리 계산기 · 주식계산랩', state.lastResult).then(function (r) {
        if (r === 'copied') UI.toast('공유 링크를 복사했습니다.');
      });
    });
    els.reset.addEventListener('click', function () {
      UI.recent.clear(RECENT_KEY);
      renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
      state.timing = 'end';
      Array.prototype.forEach.call(els.timingSeg.querySelectorAll('.seg-btn'), function (b) {
        var on = b.dataset.value === 'end';
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      UI.setNumberValue(els.p0, 0);
      UI.setNumberValue(els.pmt, 500000);
      UI.setNumberValue(els.r, 7);
      UI.setNumberValue(els.years, 10);
      UI.setNumberValue(els.inf, NaN);
      UI.setNumberValue(els.goal, NaN);
      try { history.replaceState(null, '', location.pathname); } catch (err) { /* ignore */ }
      recalc(false);
    });

    /* 프리셋 칩 */
    Array.prototype.forEach.call(form.querySelectorAll('[data-cp-chip]'), function (btn) {
      btn.addEventListener('click', function () {
        var chip = btn.dataset.cpChip;
        if (chip === '30-7-10') { UI.setNumberValue(els.pmt, 300000); UI.setNumberValue(els.r, 7); UI.setNumberValue(els.years, 10); }
        else if (chip === '50-7-10') { UI.setNumberValue(els.pmt, 500000); UI.setNumberValue(els.r, 7); UI.setNumberValue(els.years, 10); }
        else if (chip === '100-7-20') { UI.setNumberValue(els.pmt, 1000000); UI.setNumberValue(els.r, 7); UI.setNumberValue(els.years, 20); }
        else if (chip === 'goal-100m') { UI.setNumberValue(els.pmt, 500000); UI.setNumberValue(els.r, 7); UI.setNumberValue(els.years, 10); UI.setNumberValue(els.goal, 100000000); }
        recalc(false);
      });
    });

    /* URL 파라미터 복원 */
    (function initFromParams() {
      var qp = UI.readParams();
      var hasAny = ['p0', 'pmt', 'r', 'y', 't', 'goal', 'inf'].some(function (k) { return qp.has(k); });
      if (hasAny) {
        applyParams({
          p0: qp.has('p0') ? qp.get('p0') : 0,
          pmt: qp.has('pmt') ? qp.get('pmt') : 500000,
          r: qp.has('r') ? qp.get('r') : 7,
          y: qp.has('y') ? qp.get('y') : 10,
          t: qp.get('t') || 'end',
          inf: qp.has('inf') ? qp.get('inf') : NaN,
          goal: qp.has('goal') ? qp.get('goal') : NaN,
        });
      } else {
        recalc(false);
      }
    })();

    renderRecent(els.recent, els.recentClear, RECENT_KEY, function (item) { applyParams(item.params); });
  }

  /* ───────────── 부트스트랩 ───────────── */
  function boot() {
    var page = document.body && document.body.dataset ? document.body.dataset.page : '';
    try {
      if (page === 'hub') {
        initHeroBoard();
        initHubQuick();
        initHub();
      }
      else if (page === 'avgdown') initAverageDown();
      else if (page === 'dividend') initDividend();
      else if (page === 'tax') initTax();
      else if (page === 'compound') initCompound();
    } catch (e) {
      if (root.console && console.error) console.error('[stockcalc] init error', e);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof window !== 'undefined' ? window : globalThis);
