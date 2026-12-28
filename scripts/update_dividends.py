#!/usr/bin/env python3
"""
주식계산랩 — 배당 데이터 자동 갱신 스크립트
================================================
Yahoo Finance 공개 Chart API(v8)에서 최신 종가와 최근 2년 배당 지급 이력을 가져와
`data/dividends.json`을 원자적(atomic)으로 갱신합니다.

특징
- TTM(최근 12개월) 합산은 365일 창에 15일 유예를 둔 380일 범위에서 회차를 모으되,
  연간 예상 지급 횟수(분기 4회·반기 2회 등)를 넘으면 오래된 회차부터 제외한다.
  → 연말·연초에 1~15일 차이로 직전 연도 회차가 빠지는 누락과, 같은 회차가 이미
    올해 들어온 상태에서 과거 회차까지 더해지는 중복 합산을 함께 막는다.
- 표준 라이브러리만 사용 (urllib) → GitHub Actions에서 별도 설치 불필요.
- 종목 하나가 실패해도 전체를 망가뜨리지 않음: 실패한 종목은 기존 JSON의 유효값을 그대로 유지.
- 모든 종목이 실패하면(네트워크 장애 등) 기존 파일을 덮어쓰지 않고 종료 코드 1로 종료.
- 같은 내용이면 파일을 다시 쓰지 않습니다(같은 초에 재실행한 경우 등).
- 매 실행마다 `updated_at`과 종목별 `fetched_at`이 갱신됩니다.

사용법
  python3 scripts/update_dividends.py            # 갱신 후 data/dividends.json 저장
  python3 scripts/update_dividends.py --dry-run  # 콘솔 출력만 (파일 미변경)
  python3 scripts/update_dividends.py --only SCHD,O
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import statistics
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")
ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data" / "dividends.json"

API_PRIMARY = "https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=2y&interval=1d&events=div%7Csplit"
API_FALLBACK = "https://query2.finance.yahoo.com/v8/finance/chart/{symbol}?range=2y&interval=1d&events=div%7Csplit"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)

# 인기순(popularity_rank = 1 이 가장 인기) — 배열 순서를 그대로 인기순으로 사용한다.
TICKERS = [
    # 미국 (US)
    {"symbol": "SCHD", "name": "Schwab U.S. Dividend Equity ETF", "name_ko": "슈왑 미국 배당주 ETF", "market": "US", "category": "미국 배당성장 ETF"},
    {"symbol": "O", "name": "Realty Income Corporation", "name_ko": "리얼티인컴", "market": "US", "category": "월배당 리츠"},
    {"symbol": "JEPI", "name": "JPMorgan Equity Premium Income ETF", "name_ko": "JP모건 에퀴티 프리미엄 인컴 ETF", "market": "US", "category": "커버드콜 ETF"},
    {"symbol": "JEPQ", "name": "JPMorgan Nasdaq Equity Premium Income ETF", "name_ko": "JP모건 나스닥 에퀴티 프리미엄 인컴 ETF", "market": "US", "category": "커버드콜 ETF"},
    {"symbol": "TLT", "name": "iShares 20+ Year Treasury Bond ETF", "name_ko": "아이셰어즈 20년+ 미국채 ETF", "market": "US", "category": "장기 국채 ETF"},
    {"symbol": "KO", "name": "The Coca-Cola Company", "name_ko": "코카콜라", "market": "US", "category": "미국 배당주"},
    # 국내 (KR)
    {"symbol": "005930.KS", "name": "Samsung Electronics Co., Ltd.", "name_ko": "삼성전자", "market": "KR", "category": "국내 대형주"},
    {"symbol": "105560.KS", "name": "KB Financial Group Inc.", "name_ko": "KB금융", "market": "KR", "category": "금융지주"},
    {"symbol": "086790.KS", "name": "Hana Financial Group Inc.", "name_ko": "하나금융지주", "market": "KR", "category": "금융지주"},
    {"symbol": "055550.KS", "name": "Shinhan Financial Group Co., Ltd.", "name_ko": "신한지주", "market": "KR", "category": "금융지주"},
    {"symbol": "316140.KS", "name": "Woori Financial Group Inc.", "name_ko": "우리금융지주", "market": "KR", "category": "금융지주"},
    {"symbol": "017670.KS", "name": "SK Telecom Co., Ltd.", "name_ko": "SK텔레콤", "market": "KR", "category": "통신"},
    {"symbol": "032640.KS", "name": "LG Uplus Corp.", "name_ko": "LG유플러스", "market": "KR", "category": "통신"},
    {"symbol": "088980.KS", "name": "Macquarie Korea Infrastructure Fund", "name_ko": "맥쿼리인프라", "market": "KR", "category": "인프라 펀드"},
]

# TTM 창(365일) 경계 보정용 유예 일수 — 연말·연초 휴장·주말·윤년으로 지급일이 1~15일 밀린 경우를 포함
TTM_GRACE_DAYS = 15

FREQ_LABEL = {
    12: "월배당",
    6: "격월배당",
    4: "분기배당",
    3: "연 3회",
    2: "반기배당",
    1: "연배당",
}


class FetchError(RuntimeError):
    pass


def fetch_json(url: str, timeout: int = 20, retries: int = 2) -> dict:
    last_err: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": UA, "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                if resp.status != 200:
                    raise FetchError(f"HTTP {resp.status}")
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 — 실패 원인을 그대로 기록
            last_err = exc
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
    raise FetchError(str(last_err))


def frequency_from_dates(dates: list[dt.date]) -> int:
    """최근 배당락일 간격의 중앙값으로 연간 지급 횟수를 추정한다."""
    if len(dates) < 2:
        return 1
    ordered = sorted(dates)
    intervals = [(b - a).days for a, b in zip(ordered, ordered[1:]) if (b - a).days > 10]
    if not intervals:
        return 1
    recent = intervals[-5:]
    median_days = statistics.median(recent)
    if median_days <= 0:
        return 1
    freq = int(round(365.25 / median_days))
    return max(1, min(12, freq))


def parse_symbol(symbol: str, payload: dict, now_kst: dt.datetime) -> dict:
    chart = payload.get("chart") or {}
    if chart.get("error"):
        raise FetchError(f"API error: {chart['error']}")
    results = chart.get("result") or []
    if not results:
        raise FetchError("empty chart result")
    result = results[0]
    meta = result.get("meta") or {}

    price = meta.get("regularMarketPrice")
    if price is None:
        # 장 마감 직후 등 regularMarketPrice가 비어 있으면 일봉 종가에서 가져온다.
        quotes = (result.get("indicators") or {}).get("quote") or []
        closes = [c for c in (quotes[0].get("close") if quotes else []) or [] if c is not None]
        price = closes[-1] if closes else None
    if price is None or float(price) <= 0:
        raise FetchError("no valid price")
    price = float(price)

    tz_name = meta.get("exchangeTimezoneName") or "UTC"
    try:
        tz = ZoneInfo(tz_name)
    except Exception:  # noqa: BLE001
        tz = dt.timezone.utc

    dividends_raw = (result.get("events") or {}).get("dividends") or {}
    events: list[tuple[dt.date, float]] = []
    for v in dividends_raw.values():
        ts = v.get("date")
        amt = v.get("amount")
        if ts is None or amt is None:
            continue
        events.append((dt.datetime.fromtimestamp(ts, tz).date(), float(amt)))
    events.sort(key=lambda x: x[0])

    today = now_kst.astimezone(tz).date()
    window_start = today - dt.timedelta(days=365)
    # 365일 창만 쓰면 "작년 같은 날" 지급분이 경계에서 잘린다.
    # 예: 2026-12-29 기준(창 시작 2025-12-29)에서 2025-12-29 배당이 제외되어 연말·연초에
    # 배당률이 반토막 난다(삼성전자 566원·맥쿼리인프라 380원 누락).
    # → 창을 15일 넓힌 380일 범위에서 회차를 모으고, 연간 예상 지급 횟수(freq_est)를
    #   넘으면 가장 오래된 회차부터 버린다. 같은 회차가 이미 올해 들어온 경우(예: 작년 12/29와
    #   올해 12/28이 둘 다 380일 안에 있는 경우)에는 오래된 쪽이 빠져 중복 합산되지 않는다.
    horizon = window_start - dt.timedelta(days=TTM_GRACE_DAYS)
    eligible = [e for e in events if horizon <= e[0] <= today]
    freq_est = frequency_from_dates(
        [d for d, _ in eligible]
        if len(eligible) >= 2
        else [d for d, _ in events if d <= today][-6:]
    )
    ttm = eligible[-freq_est:] if len(eligible) > freq_est else eligible
    if not ttm and events:
        # 배당 지급 간격이 길어 최근 1년 내 지급이 없는 경우: 최근 2회 이벤트로 연환산
        # (예: 연 1회 배당인데 아직 이번 회차 배당락 전인 경우)
        last_year = [e for e in events if today - dt.timedelta(days=550) < e[0] <= today]
        if last_year:
            span_days = max(1, (last_year[-1][0] - last_year[0][0]).days)
            if len(last_year) >= 2 and span_days > 0:
                annual = sum(a for _, a in last_year) * (365.25 / span_days)
                ttm_dates = [d for d, _ in last_year]
                payouts_ttm = len(last_year)
            else:
                annual = last_year[-1][1]
                ttm_dates = [last_year[-1][0]]
                payouts_ttm = 1
        else:
            raise FetchError("no dividend events in past 1.5 years")
    else:
        annual = sum(a for _, a in ttm)
        ttm_dates = [d for d, _ in ttm]
        payouts_ttm = len(ttm)

    annual = float(annual)
    dividend_yield = round(annual / price * 100.0, 2)
    freq = frequency_from_dates(
        ttm_dates if len(ttm_dates) >= 2 else [d for d, _ in events if d <= today][-6:]
    )
    last_ex = events[-1][0].isoformat() if events else None
    last_amount = round(events[-1][1], 4) if events else None
    price_ts = meta.get("regularMarketTime")
    price_date = (
        dt.datetime.fromtimestamp(price_ts, tz).date().isoformat()
        if price_ts
        else today.isoformat()
    )

    currency = (meta.get("currency") or ("KRW" if symbol.endswith((".KS", ".KQ")) else "USD")).upper()
    return {
        "price": round(price, 4 if currency != "KRW" else 2),
        "price_date": price_date,
        "currency": currency,
        "dividend_yield": dividend_yield,
        "annual_dividend": round(annual, 4),
        "payouts_ttm": payouts_ttm,
        "frequency": freq,
        "frequency_label": FREQ_LABEL.get(freq, f"연 {freq}회"),
        "last_ex_date": last_ex,
        "last_dividend": last_amount,
        "name_api": meta.get("longName") or meta.get("shortName") or "",
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName") or "",
        "status": "ok",
        "stale_reason": None,
        "fetched_at": now_kst.isoformat(timespec="seconds"),
    }


def load_existing(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as exc:  # noqa: BLE001
        print(f"[warn] 기존 JSON을 읽지 못했습니다 ({exc}). 새로 생성합니다.", file=sys.stderr)
        return {}


def main() -> int:
    parser = argparse.ArgumentParser(description="배당 데이터(data/dividends.json) 자동 갱신")
    parser.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    parser.add_argument("--only", default="", help="쉼표로 구분한 심볼만 갱신 (예: SCHD,O)")
    parser.add_argument("--out", default=str(DATA_FILE), help=argparse.SUPPRESS)
    args = parser.parse_args()

    out_path = Path(args.out)
    now_kst = dt.datetime.now(KST)
    existing = load_existing(out_path)
    existing_items = {it.get("symbol"): it for it in existing.get("items", []) if isinstance(it, dict)}

    only = {s.strip().upper() for s in args.only.split(",") if s.strip()}
    tickers = [t for t in TICKERS if not only or t["symbol"].upper() in only]
    if not tickers:
        print(f"[error] 대상 종목이 없습니다: --only {args.only}", file=sys.stderr)
        return 2

    items: list[dict] = []
    updated = kept = 0
    failed: list[str] = []

    for rank, meta in enumerate(TICKERS, start=1):
        sym = meta["symbol"]
        base = {
            "symbol": sym,
            "name": meta["name"],
            "name_ko": meta["name_ko"],
            "market": meta["market"],
            "market_label": "미국" if meta["market"] == "US" else "국내",
            "category": meta["category"],
            "popularity_rank": rank,
        }
        if only and sym.upper() not in only:
            # --only 모드에서는 기존 값을 그대로 유지
            if sym in existing_items:
                items.append(existing_items[sym])
            continue

        prev = existing_items.get(sym, {})
        payload = None
        err_msg = None
        for api in (API_PRIMARY, API_FALLBACK):
            try:
                payload = fetch_json(api.format(symbol=urllib.request.quote(sym)))
                break
            except Exception as exc:  # noqa: BLE001
                err_msg = str(exc)
        if payload is None:
            failed.append(sym)
            if prev:
                merged = {**base, **{k: v for k, v in prev.items() if k not in base}}
                merged["status"] = "stale"
                merged["stale_reason"] = (err_msg or "fetch failed")[:200]
                items.append(merged)
                kept += 1
                print(f"[stale] {sym:11s} 기존 값 유지 ({err_msg})")
            else:
                print(f"[fail ] {sym:11s} 신규 실패, 값 없음 ({err_msg})")
            continue

        try:
            fresh = parse_symbol(sym, payload, now_kst)
        except Exception as exc:  # noqa: BLE001
            failed.append(sym)
            err_msg = str(exc)
            if prev:
                merged = {**base, **{k: v for k, v in prev.items() if k not in base}}
                merged["status"] = "stale"
                merged["stale_reason"] = err_msg[:200]
                items.append(merged)
                kept += 1
                print(f"[stale] {sym:11s} 기존 값 유지 ({err_msg})")
            else:
                print(f"[fail ] {sym:11s} 파싱 실패 ({err_msg})")
            continue

        # API 이름은 참고용으로만, 표시 이름은 한국어 이름(name_ko)을 우선 사용한다.
        item = {**base, **fresh}
        items.append(item)
        updated += 1
        print(
            f"[ok   ] {sym:11s} {item['currency']} {item['price']:>10,.2f} | "
            f"배당률 {item['dividend_yield']:>5.2f}% | {item['frequency_label']} | "
            f"DPS {item['annual_dividend']:.2f} | 배당락 {item['last_ex_date']}"
        )

    if updated == 0 and kept == 0:
        print("[error] 모든 종목 갱신 실패 — 기존 파일을 유지합니다.", file=sys.stderr)
        return 1

    doc = {
        "schema_version": 1,
        "updated_at": now_kst.isoformat(timespec="seconds"),
        "updated_date": now_kst.date().isoformat(),
        "source": "Yahoo Finance Chart API (v8) — 최신 종가 · 최근 12개월 배당 지급 이력",
        "yield_basis": "최근 12개월 주당 배당금 합계 ÷ 최신 종가 × 100 (세전, 기준일 현재)",
        "monthly_estimate_basis": "1,000만 원 투자 시 예상 월배당(세후) = 10,000,000 × 배당수익률 × (1 − 세율) ÷ 12, 국내 15.4% / 미국 15% 원천징수 가정",
        "disclaimer": "종목 추천이 아닌 계산기 프리셋용 참고 데이터입니다. 실제 배당률·지급일은 운용사·거래소 공시와 증권사 지급 내역을 확인하세요.",
        "summary": {
            "total": len(items),
            "updated": updated,
            "kept_previous": kept,
            "failed": failed,
        },
        "items": items,
    }

    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    if args.dry_run:
        print("\n--- dry-run ---")
        print(text[:2500] + ("\n..." if len(text) > 2500 else ""))
        return 0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    old_text = out_path.read_text(encoding="utf-8") if out_path.exists() else ""
    # 변경이 없으면 파일을 다시 쓰지 않는다 (GitHub Actions 불필요 커밋 방지)
    if old_text == text:
        print(f"\n변경 없음 — {out_path} 유지 (updated={updated}, kept={kept}, failed={failed})")
        return 0

    fd, tmp_name = tempfile.mkstemp(prefix=".dividends-", suffix=".tmp", dir=str(out_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, out_path)  # 원자적 교체
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)

    print(f"\n저장 완료: {out_path} (updated={updated}, kept={kept}, failed={failed})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
