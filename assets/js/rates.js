/*
 * 주식계산랩 — 세율·상수 단일 출처 (Single Source of Truth)
 * 기준일: 2026-12-28 (대한민국 2026년 세법)
 * 근거: 소득세법 §129, §103, §104 / 지방세법 §103조의3 / 조세특례제한법 §104의27 /
 *       한미 조세조약 제12조 / 2026년 증권거래세 개정.
 * 세법이 바뀌면 이 파일 하나만 고치고 `updatedAt`을 갱신합니다.
 */
(function (root) {
  'use strict';
  root.RATES = {
    updatedAt: '2026-12-28',
    taxYearLabel: '2026년 세법 기준',
    dividend: {
      kr: { taxRate: 0.154, label: '국내 배당소득세 15.4% (소득세 14% + 지방소득세 1.4%)' },
      us: { taxRate: 0.15, label: '미국 원천징수 15% (한미 조세조약 · 국내 추가 원천징수 없음)' },
      comprehensiveThreshold: 20000000, // 금융소득 종합과세 기준 (이자+배당, 세전)
    },
    capitalGains: {
      rate: 0.22, // 양도소득세 20% + 개인지방소득세 2%
      incomeTaxRate: 0.20,
      localTaxRate: 0.02,
      basicDeduction: 2500000, // 연 250만 원
      filingPeriodLabel: '매도한 해의 다음 해 5월 1일~31일 (홈택스)',
      latePenaltyRate: 0.00022, // 납부지연 가산세 1일 0.022%
      noFilingPenaltyRate: 0.2, // 무신고 가산세 일반 20%
    },
    domesticStock: {
      // 2026-01-01 이후 양도분(2025-12-29 결제분부터): 코스피·코스닥 0.20%
      transactionTax: { kospi: 0.0020, kosdaq: 0.0020, konex: 0.0010, otc: 0.0035 },
      defaultFeeRate: 0.00015, // 0.015% (비대면 온라인 계좌 예시, 사용자 수정 가능)
    },
    usStock: { defaultFeeRate: 0.0, fxDefault: 1400 },
    compound: { defaultReturnPct: 7, defaultYears: 10, maxYears: 50, minYears: 1 },
  };
})(typeof window !== 'undefined' ? window : globalThis);
