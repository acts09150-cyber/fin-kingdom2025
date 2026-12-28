#!/usr/bin/env node
/*
 * 주식계산랩 — 기획서 부록 C 수식 검증 테스트 벡터 20개
 * 실행:  node tests/verify_vectors.mjs
 *
 * 실제 사이트에서 쓰는 assets/js/rates.js · assets/js/calculators.js 를 그대로 불러와
 * 순수 계산 함수만 검증합니다(브라우저 불필요).
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const sandbox = {
  console,
  Intl,
  Math,
  Number,
  String,
  Object,
  Array,
  JSON,
  Date,
  isFinite,
  isNaN,
  parseFloat,
  parseInt,
};
vm.createContext(sandbox);
for (const file of ['assets/js/rates.js', 'assets/js/calculators.js']) {
  const code = fs.readFileSync(path.join(rootDir, file), 'utf8');
  vm.runInContext(code, sandbox, { filename: file });
}
const Calc = sandbox.Calc;
if (!Calc || !Calc.calcAverageDown || !Calc.calcDividend || !Calc.calcCapitalGains || !Calc.calcCompound) {
  console.error('계산 함수를 불러오지 못했습니다:', Object.keys(sandbox));
  process.exit(1);
}

const results = [];
function check(id, name, fn) {
  try {
    fn();
    results.push({ id, name, pass: true });
    console.log(`PASS  ${id.padEnd(4)} ${name}`);
  } catch (err) {
    results.push({ id, name, pass: false, message: err.message });
    console.log(`FAIL  ${id.padEnd(4)} ${name}  → ${err.message}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function near(actual, expected, tol, label) {
  assert(
    typeof actual === 'number' && isFinite(actual) && Math.abs(actual - expected) <= tol,
    `${label}: expected ${expected} (±${tol}) but got ${actual}`
  );
}
function eq(actual, expected, label) {
  assert(actual === expected, `${label}: expected ${expected} but got ${actual}`);
}

const BASE = { market: 'kr', q0: 100, p0: 75000, q1: 100, p1: 60000, feePct: 0.015, includeFee: true, fx: 1400 };

/* ── T1 ~ T5 : 물타기 ───────────────────────────────────────── */
check('T1', '물타기 — 새 평단가 67,504.5 / 총원금 13,500,900 / −9.994%', () => {
  const r = Calc.calcAverageDown({ ...BASE });
  assert(r.ok, 'ok=false: ' + JSON.stringify(r.errors));
  near(r.P_new, 67504.5, 1e-6, 'P_new');
  near(r.T, 13500900, 1e-6, '총 투자원금');
  near(r.deltaPct, -9.994, 1e-6, '평단 변화율');
  near(r.Q, 200, 1e-9, '총 보유 수량');
  near(r.C, 900, 1e-9, '수수료');
});

check('T2', '물타기(f=0) — 새 평단가 67,500', () => {
  const r = Calc.calcAverageDown({ ...BASE, feePct: 0 });
  assert(r.ok, 'ok=false');
  near(r.P_new, 67500, 1e-9, 'P_new');
});

check('T3', '물타기 역산(pt=65,000) — 201주 / 12,061,809원 / 실제 평단 64,989.4', () => {
  const r = Calc.calcAverageDown({ ...BASE, pt: 65000 });
  assert(r.ok, 'ok=false');
  assert(r.target && r.target.valid, 'target invalid: ' + (r.target && r.target.error));
  near(r.target.q1star, 200.3606, 0.001, 'q1*');
  eq(r.target.reqQty, 201, '필요 추가 수량(올림)');
  near(r.target.reqTotal, 12061809, 1, '필요 금액(수수료 포함)');
  near(r.target.actualAvg, 64989.3987, 0.01, '매수 후 실제 평단');
});

check('T4', '물타기 역산(금액) — A* 12,021,639원', () => {
  const r = Calc.calcAverageDown({ ...BASE, pt: 65000 });
  assert(r.target && r.target.valid, 'target invalid');
  near(r.target.amountOnly, 12021638.95, 0.01, 'A*');
  eq(Math.round(r.target.amountOnly), 12021639, 'A* 반올림');
});

check('T5', '물타기 본전(pc=62,000) — 수익률 −17.33%→−8.15% / 본전 20.97%→8.88%', () => {
  const r = Calc.calcAverageDown({ ...BASE, pc: 62000 });
  assert(r.ok && r.current, 'current 없음');
  near(r.current.retBeforePct, -17.3333, 0.01, '수익률 전');
  near(r.current.retAfterPct, -8.1543, 0.01, '수익률 후');
  near(r.current.beBeforePct, 20.9677, 0.01, '본전 상승률 전');
  near(r.current.beAfterPct, 8.8782, 0.01, '본전 상승률 후');
  near(r.current.pnlBefore, -1300000, 1e-6, '평가손익 전');
  near(r.current.pnlAfter, -1100900, 1e-6, '평가손익 후');
});

/* ── T6 ~ T8 : 배당금 ───────────────────────────────────────── */
check('T6', '배당(국내) — 세전 3,500,000 / 세금 539,000 / 세후 2,961,000 / 월 246,750', () => {
  const r = Calc.calcDividend({ market: 'kr', inv: 100000000, yPct: 3.5, cyc: 4 });
  assert(r.ok, 'ok=false');
  near(r.D_pre, 3500000, 1e-4, '세전');
  near(r.tax, 539000, 1e-4, '세금');
  near(r.D_net, 2961000, 1e-4, '세후');
  near(r.monthly, 246750, 1e-6, '월 세후');
});

check('T7', '배당(미국) — 세금 525,000 / 세후 2,975,000 / 월 247,916.67', () => {
  const r = Calc.calcDividend({ market: 'us', inv: 100000000, yPct: 3.5, cyc: 4 });
  assert(r.ok, 'ok=false');
  near(r.tax, 525000, 1e-4, '세금');
  near(r.D_net, 2975000, 1e-4, '세후');
  near(r.monthly, 247916.6667, 0.01, '월 세후');
});

check('T8', '배당 역산(목표 월 100만, 3.5%) — 국내 405,268,490 / 미국 403,361,345', () => {
  const kr = Calc.calcDividend({ market: 'kr', inv: 100000000, yPct: 3.5, cyc: 4, goal: 1000000 });
  const us = Calc.calcDividend({ market: 'us', inv: 100000000, yPct: 3.5, cyc: 4, goal: 1000000 });
  assert(kr.goal && kr.goal.valid, '국내 goal invalid');
  assert(us.goal && us.goal.valid, '미국 goal invalid');
  eq(Math.round(kr.goal.requiredInvestment), 405268490, '국내 필요자금');
  eq(Math.round(us.goal.requiredInvestment), 403361345, '미국 필요자금');
});

/* ── T9 ~ T12 : 양도소득세 ──────────────────────────────────── */
check('T9', '양도세(이익 1,000만·손실 500만) — 양도소득금액 500만 / 과표 250만 / 세액 550,000', () => {
  const r = Calc.calcCapitalGains({ mode: 'simple', gains: 10000000, losses: 5000000 });
  assert(r.ok, 'ok=false');
  near(r.G, 5000000, 1e-6, '양도소득금액');
  near(r.B, 2500000, 1e-6, '과세표준');
  near(r.totalTax, 550000, 1e-6, '총 세액');
  near(r.incomeTax, 500000, 1e-6, '소득세');
  near(r.localTax, 50000, 1e-6, '지방소득세');
});

check('T10', '양도세(이익 1,000만·손실 0) — 과표 750만 / 세액 1,650,000', () => {
  const r = Calc.calcCapitalGains({ mode: 'simple', gains: 10000000, losses: 0 });
  near(r.B, 7500000, 1e-6, '과세표준');
  near(r.totalTax, 1650000, 1e-6, '총 세액');
});

check('T11', '양도세 손절(이익 2,000만·손절 800만) — 3,850,000 → 2,090,000 / 절감 1,760,000', () => {
  const r = Calc.calcCapitalGains({ mode: 'simple', gains: 20000000, losses: 0, cut: 8000000 });
  near(r.cut.beforeTax, 3850000, 1e-6, '손절 전 세액');
  near(r.cut.taxAfter, 2090000, 1e-6, '손절 후 세액');
  near(r.cut.saved, 1760000, 1e-6, '절감 세액');
});

check('T12', '양도세(손실만) — 과표 0 / 세액 0 / "확정신고 대상" 안내', () => {
  const r = Calc.calcCapitalGains({ mode: 'simple', gains: 0, losses: 5000000 });
  near(r.G, 0, 1e-9, '양도소득금액');
  near(r.B, 0, 1e-9, '과세표준');
  near(r.totalTax, 0, 1e-9, '세액');
  assert(r.info.join(' ').includes('확정신고 대상'), '신고 의무 안내 없음: ' + r.info.join(' '));
});

/* ── T13 ~ T16 : 적립식 복리 ────────────────────────────────── */
check('T13', '복리(월말, 월 50만·7%·10년) — FV 85,525,865.63 / 원금 60,000,000 / 수익 25,525,865.63', () => {
  const r = Calc.calcCompound({ p0: 0, pmt: 500000, rPct: 7, years: 10, timing: 'end' });
  assert(r.ok, 'ok=false');
  near(r.FV, 85525865.63, 0.05, 'FV');
  near(r.principal, 60000000, 1e-6, '원금');
  near(r.profit, 25525865.63, 0.05, '수익');
});

check('T14', '복리(월초, 동일 조건) — FV 86,009,441.31', () => {
  const r = Calc.calcCompound({ p0: 0, pmt: 500000, rPct: 7, years: 10, timing: 'begin' });
  near(r.FV, 86009441.31, 0.05, 'FV');
});

check('T15', '복리 역산(목표 1억, 7%, 10년, 월말) — 월 584,618.46원', () => {
  const r = Calc.calcCompound({ p0: 0, pmt: 500000, rPct: 7, years: 10, timing: 'end', goal: 100000000 });
  assert(r.goal && !r.goal.alreadyReached, 'goal invalid');
  near(r.goal.monthly, 584618.46, 0.05, 'pmt*');
});

check('T16', '복리(r=0, 월 50만·10년) — FV 60,000,000', () => {
  const r = Calc.calcCompound({ p0: 0, pmt: 500000, rPct: 0, years: 10, timing: 'end' });
  near(r.FV, 60000000, 1e-6, 'FV');
});

/* ── T17 ~ T20 : 예외 처리 ──────────────────────────────────── */
check('T17', '물타기 예외(p1 ≥ p0) — 계산 진행 + "평단가가 오릅니다" 경고', () => {
  const r = Calc.calcAverageDown({ market: 'kr', q0: 100, p0: 60000, q1: 100, p1: 65000, feePct: 0.015, includeFee: true });
  assert(r.ok, 'ok=false');
  assert(r.P_new > 60000, 'P_new가 상승하지 않음: ' + r.P_new);
  assert(r.warnings.join(' ').includes('평단가가 오릅니다'), '경고 없음: ' + JSON.stringify(r.warnings));
});

check('T18', '물타기 예외(pt ≥ p0 또는 pt ≤ p1) — 역산 불가 메시지, 결과 숨김(valid=false)', () => {
  const hi = Calc.calcAverageDown({ ...BASE, pt: 80000 });
  assert(hi.ok && hi.target && hi.target.valid === false, 'pt=80,000: valid=false 여야 함');
  assert(hi.target.error.includes('현재 평단가보다 낮아야'), '메시지: ' + hi.target.error);
  const lo = Calc.calcAverageDown({ ...BASE, pt: 50000 });
  assert(lo.ok && lo.target && lo.target.valid === false, 'pt=50,000: valid=false 여야 함');
  assert(lo.target.error.includes('추가 매수가보다 높은'), '메시지: ' + lo.target.error);
});

check('T19', '공통 예외(q0=0) — 신규 매수 기준 평단 = p1×(1+f) = 60,009', () => {
  const r = Calc.calcAverageDown({ market: 'kr', q0: 0, p0: 75000, q1: 100, p1: 60000, feePct: 0.015, includeFee: true });
  assert(r.ok, 'ok=false: ' + JSON.stringify(r.errors));
  eq(r.mode, 'new', 'mode');
  near(r.P_new, 60009, 1e-6, '신규 매수 평단가');
});

check('T20', '공통 예외(음수·문자·빈값) — 인라인 오류 반환(계산 중단)', () => {
  const neg = Calc.calcAverageDown({ ...BASE, q0: -5 });
  assert(!neg.ok && !!neg.errors.q0, '음수 q0 오류 없음');
  const empty = Calc.calcAverageDown({ ...BASE, q0: NaN });
  assert(!empty.ok && !!empty.errors.q0, '빈 q0 오류 없음');
  const text = Calc.calcAverageDown({ ...BASE, p1: Number('abc') });
  assert(!text.ok && !!text.errors.p1, '문자 p1 오류 없음');
  const emptyP0 = Calc.calcAverageDown({ ...BASE, p0: NaN });
  assert(!emptyP0.ok && !!emptyP0.errors.p0, '빈 p0 오류 없음');
  const badTax = Calc.calcDividend({ market: 'kr', inv: 1000000, yPct: 3, cyc: 4, taxPct: 100 });
  assert(!badTax.ok && !!badTax.errors.tax, '세율 100% 오류 없음');
  const badRate = Calc.calcCompound({ p0: 0, pmt: 100000, rPct: 60, years: 10, timing: 'end' });
  assert(!badRate.ok && !!badRate.errors.r, '수익률 범위 오류 없음');
  const badUsed = Calc.calcCapitalGains({ mode: 'simple', gains: 1000000, losses: 0, used: 3000000 });
  assert(!badUsed.ok && !!badUsed.errors.used, '기본공제 초과 오류 없음');
  const badFx = Calc.calcAverageDown({ ...BASE, market: 'us', fx: 0 });
  assert(!badFx.ok && !!badFx.errors.fx, '환율 0 오류 없음');
});

const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} 통과`);
if (passed !== results.length) {
  console.log('실패 목록:', results.filter((r) => !r.pass).map((r) => `${r.id} (${r.message})`).join(' | '));
  process.exit(1);
}
