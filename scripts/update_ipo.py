#!/usr/bin/env python3
"""
주식계산랩 — 공모주 청약·상장 일정 자동 갱신 스크립트
=====================================================
38커뮤니케이션(www.38.co.kr) 공개 페이지에서 공모주 청약 일정과 최근 신규상장 정보를
가져와 `data/ipo.json`을 원자적(atomic)으로 갱신합니다.

수집 소스
- 공모주 청약일정: https://www.38.co.kr/html/fund/index.htm?o=k
    종목명 · 청약일정 · 확정공모가 · 희망공모가 · 청약경쟁률 · 주간사
- 신규상장:       https://www.38.co.kr/html/fund/index.htm?o=nw
    기업명 · 신규상장일 · 현재가 · 공모가 · 공모가대비 등락률 · 시초가 · 첫날종가
- 종목별 상세:    https://www.38.co.kr/html/fund/?o=v&no={번호}
    수요예측일 · 공모청약일 · 환불일 · 상장일 · 일반청약자 청약증거금율

특징
- 표준 라이브러리만 사용 (urllib) → GitHub Actions에서 별도 설치 불필요.
- 38.co.kr의 오래된 TLS 설정(DH 키 길이) 때문에 기본 보안 수준에서 연결이 거부될 수 있어
  해당 호스트에 한해 SECLEVEL=1 컨텍스트로 재시도한다.
- 목록 파싱에 실패하면(네트워크 장애·사이트 개편 등) 기존 data/ipo.json을 그대로 보존하고
  종료 코드 1로 종료한다(kept_previous).
- 종목 상세 페이지 하나가 실패하면 목록 값으로 채우고, 이전 JSON에 있던 상세 필드는 유지한다.
- 상태(청약중 / 청약예정 / 상장예정 / 마감)는 실행 시점(KST) 기준으로 계산한다.

사용법
  python3 scripts/update_ipo.py             # 갱신 후 data/ipo.json 저장
  python3 scripts/update_ipo.py --dry-run   # 콘솔 출력만 (파일 미변경)
  python3 scripts/update_ipo.py --no-detail # 상세 페이지 생략 (목록+신규상장만)
"""
from __future__ import annotations

import argparse
import datetime as dt
import html as html_lib
import json
import os
import re
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

KST = ZoneInfo("Asia/Seoul")
ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "data" / "ipo.json"

BASE = "https://www.38.co.kr"
LIST_URL = BASE + "/html/fund/index.htm?o=k"
NEW_URL = BASE + "/html/fund/index.htm?o=nw"
DETAIL_URL = BASE + "/html/fund/?o=v&no={no}"

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)

# 최근 상장 성과(신규상장 목록)에서 상세 페이지를 추가로 확인할 종목 수
DETAIL_RECENT_LISTED = 12
# 종목 상세 요청 사이 대기(초) — 사이트 부하 방지
DETAIL_DELAY = 0.35
# 상태 판정: 청약 마감 후 상장일이 아직 없을 때 '상장예정'으로 유지할 최대 일수
PENDING_LISTING_MAX_DAYS = 30


class FetchError(RuntimeError):
    pass


# ──────────────────────────────────────────────────────────────
# HTTP · 인코딩
# ──────────────────────────────────────────────────────────────
def _ssl_contexts() -> list[ssl.SSLContext]:
    contexts: list[ssl.SSLContext] = []
    try:
        ctx = ssl.create_default_context()
        ctx.set_ciphers("DEFAULT:@SECLEVEL=1")
        contexts.append(ctx)
    except Exception:  # noqa: BLE001
        pass
    try:
        contexts.append(ssl.create_default_context())
    except Exception:  # noqa: BLE001
        pass
    return contexts


def fetch_text(url: str, timeout: int = 25, retries: int = 2) -> str:
    """38.co.kr 페이지를 가져와 EUC-KR(cp949) 기준으로 디코딩한 HTML 문자열을 반환한다."""
    last_err: Exception | None = None
    headers = {
        "User-Agent": UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.6",
    }
    for attempt in range(retries + 1):
        for ctx in _ssl_contexts():
            try:
                req = urllib.request.Request(url, headers=headers)
                with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                    if resp.status != 200:
                        raise FetchError(f"HTTP {resp.status}")
                    raw = resp.read()
                    charset = resp.headers.get_content_charset() or ""
                    break
            except Exception as exc:  # noqa: BLE001 — 실패 원인을 그대로 기록
                last_err = exc
                raw = b""
                charset = ""
        else:
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
            continue
        if raw:
            for enc in (charset.lower(), "cp949", "euc-kr", "utf-8"):
                if not enc:
                    continue
                try:
                    return raw.decode(enc)
                except Exception:  # noqa: BLE001
                    continue
            return raw.decode("cp949", errors="ignore")
        if attempt < retries:
            time.sleep(1.5 * (attempt + 1))
    raise FetchError(str(last_err))


# ──────────────────────────────────────────────────────────────
# HTML 파싱 헬퍼
# ──────────────────────────────────────────────────────────────
TAG_RE = re.compile(r"<[^>]+>")
TR_RE = re.compile(r"<tr\b[^>]*>(.*?)</tr>", re.I | re.S)
CELL_RE = re.compile(r"<t[dh]\b[^>]*>(.*?)</t[dh]>", re.I | re.S)


def clean_text(fragment: str) -> str:
    text = TAG_RE.sub(" ", fragment or "")
    text = html_lib.unescape(text)
    text = text.replace("\xa0", " ").replace("\u00b7", "·")
    return re.sub(r"\s+", " ", text).strip()


def find_table(html: str, summary_keyword: str) -> str:
    """summary 속성에 지정 키워드가 들어간 <table> ... </table> 본문을 반환한다."""
    for m in re.finditer(r"<table\b[^>]*>", html, re.I):
        if summary_keyword in m.group(0):
            start = m.end()
            end = html.find("</table>", start)
            if end > start:
                return html[start:end]
    # summary 속성이 없는 개편에 대비한 대체 탐색: 키워드가 포함된 표
    return ""


def table_rows(table_html: str) -> list[list[str]]:
    rows: list[list[str]] = []
    for rm in TR_RE.finditer(table_html):
        cells = [clean_text(c) for c in CELL_RE.findall(rm.group(1))]
        if cells:
            rows.append(cells)
    return rows


def parse_int(text: str | None) -> int | None:
    if not text:
        return None
    t = str(text).replace(",", "").replace("원", "").replace("주", "").strip()
    if t in ("", "-", "–", "—"):
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", t)
    if not m:
        return None
    val = float(m.group(0))
    return int(round(val)) if "백만" not in t else int(round(val * 1_000_000))


def parse_float(text: str | None) -> float | None:
    if not text:
        return None
    t = str(text).replace(",", "").replace("%", "").strip()
    if t in ("", "-", "–", "—"):
        return None
    m = re.search(r"-?\d+(?:\.\d+)?", t)
    if not m:
        return None
    return float(m.group(0))


def parse_range_prices(text: str | None) -> tuple[int | None, int | None]:
    if not text:
        return None, None
    t = str(text).replace(",", "").replace("원", "")
    nums = re.findall(r"\d+", t)
    if len(nums) >= 2:
        return int(nums[0]), int(nums[1])
    if len(nums) == 1:
        v = int(nums[0])
        return v, v
    return None, None


DATE_FULL_RE = re.compile(r"(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})")
DATE_MD_RE = re.compile(r"(?<!\d)(\d{1,2})[.\-/](\d{1,2})(?!\d)")


def _mk_date(y: int, m: int, d: int) -> str | None:
    try:
        return dt.date(y, m, d).isoformat()
    except ValueError:
        return None


def parse_date_range(text: str | None) -> tuple[str | None, str | None]:
    """'2027.02.02~02.03', '2027.01.25 ~ 2027.01.29', '2026/12/24' 등에서 시작·종료일을 뽑는다."""
    if not text:
        return None, None
    t = str(text).replace("\xa0", " ").strip()
    if not t or t in ("-", "–"):
        return None, None
    full = DATE_FULL_RE.findall(t)
    if len(full) >= 2:
        s = _mk_date(int(full[0][0]), int(full[0][1]), int(full[0][2]))
        e = _mk_date(int(full[1][0]), int(full[1][1]), int(full[1][2]))
        return s, e
    if len(full) == 1:
        y, m, d = int(full[0][0]), int(full[0][1]), int(full[0][2])
        s = _mk_date(y, m, d)
        # 같은 해의 월·일만 있는 두 번째 날짜(예: 2027.02.02~02.03)
        first_match = DATE_FULL_RE.search(t)
        tail = t[first_match.end():] if first_match else ""
        md = DATE_MD_RE.search(tail)
        if md:
            e = _mk_date(y, int(md.group(1)), int(md.group(2)))
            if e and s and e < s:
                e = _mk_date(y + 1, int(md.group(1)), int(md.group(2)))
            return s, e
        return s, s
    return None, None


def parse_single_date(text: str | None) -> str | None:
    s, _ = parse_date_range(text)
    return s


# ──────────────────────────────────────────────────────────────
# 목록 페이지 파싱
# ──────────────────────────────────────────────────────────────
def extract_no(cell_html: str) -> str | None:
    m = re.search(r"no=(\d+)", cell_html)
    return m.group(1) if m else None


def parse_schedule_list(html: str) -> list[dict]:
    """공모주 청약일정(o=k) 표를 파싱한다."""
    table = find_table(html, "공모주 청약일정")
    if not table:
        return []
    rows = table_rows(table)
    items: list[dict] = []
    for cells in rows:
        if len(cells) < 6:
            continue
        if "종목명" in cells[0] or cells[0] == "":
            continue
        name = cells[0].strip()
        if not name:
            continue
        sub_start, sub_end = parse_date_range(cells[1])
        if not sub_start and not sub_end:
            # 본문 행이 아니거나 일정이 비어 있음
            continue
        confirmed = parse_int(cells[2])
        hope_low, hope_high = parse_range_prices(cells[3])
        competition = cells[4].strip() or None
        underwriters = cells[5].strip() or None
        items.append(
            {
                "name": name,
                "subscription_start": sub_start,
                "subscription_end": sub_end,
                "offer_price": confirmed,
                "hope_low": hope_low,
                "hope_high": hope_high,
                "competition_rate": competition,
                "underwriters": underwriters,
            }
        )
    return items


def attach_detail_links(html: str, items: list[dict]) -> None:
    """일정 표의 종목 링크에서 상세 번호(no=)를 뽑아 연결한다."""
    table = find_table(html, "공모주 청약일정")
    if not table:
        return
    by_name = {it["name"]: it for it in items}
    for rm in TR_RE.finditer(table):
        row_html = rm.group(1)
        cells_html = CELL_RE.findall(row_html)
        if not cells_html:
            continue
        name = clean_text(cells_html[0])
        it = by_name.get(name)
        if not it:
            continue
        no = extract_no(cells_html[0]) or extract_no(row_html)
        if no:
            it["id"] = no
            it["detail_url"] = DETAIL_URL.format(no=no)


def parse_new_listings(html: str) -> list[dict]:
    """신규상장(o=nw) 표를 파싱한다."""
    table = find_table(html, "신규상장종목")
    if not table:
        return []
    rows = table_rows(table)
    items: list[dict] = []
    for cells in rows:
        if len(cells) < 9:
            continue
        if "기업명" in cells[0] or not cells[0]:
            continue
        name = cells[0].strip()
        listing_date = parse_single_date(cells[1])
        if not listing_date:
            continue
        items.append(
            {
                "name": name,
                "listing_date": listing_date,
                "current_price": parse_int(cells[2]),
                "prev_day_pct": parse_float(cells[3]),
                "offer_price": parse_int(cells[4]),
                "vs_offer_pct": parse_float(cells[5]),
                "open_price": parse_int(cells[6]),
                "open_vs_offer_pct": parse_float(cells[7]),
                "first_close": parse_int(cells[8]),
            }
        )
    return items


def attach_new_listing_links(html: str, items: list[dict]) -> None:
    table = find_table(html, "신규상장종목")
    if not table:
        return
    by_name = {it["name"]: it for it in items}
    for rm in TR_RE.finditer(table):
        row_html = rm.group(1)
        cells_html = CELL_RE.findall(row_html)
        if not cells_html:
            continue
        name = clean_text(cells_html[0])
        it = by_name.get(name)
        if not it:
            continue
        no = extract_no(cells_html[0]) or extract_no(row_html)
        if no:
            it["id"] = no
            it.setdefault("detail_url", DETAIL_URL.format(no=no))


# ──────────────────────────────────────────────────────────────
# 종목 상세 페이지 파싱
# ──────────────────────────────────────────────────────────────
DETAIL_KEYS = {
    "희망공모가액",
    "확정공모가",
    "청약경쟁률",
    "주간사",
    "총공모주식수",
    "수요예측일",
    "공모청약일",
    "배정공고일(신문)",
    "납입일",
    "환불일",
    "상장일",
}


def parse_detail(html: str) -> dict:
    out: dict = {}
    # 1) 라벨-값 표 행
    kv: dict[str, str] = {}
    for rm in TR_RE.finditer(html):
        cells_html = CELL_RE.findall(rm.group(1))
        cells = [clean_text(c) for c in cells_html]
        if len(cells) < 2:
            continue
        for i in range(len(cells) - 1):
            label = cells[i].replace(" ", "")
            if label in DETAIL_KEYS and label not in kv:
                kv[label] = cells[i + 1].strip()

    if "희망공모가액" in kv:
        lo, hi = parse_range_prices(kv["희망공모가액"])
        out["hope_low"], out["hope_high"] = lo, hi
    if "확정공모가" in kv:
        out["offer_price"] = parse_int(kv["확정공모가"])
    if "청약경쟁률" in kv:
        v = kv["청약경쟁률"].strip()
        out["competition_rate"] = v if v and v not in ("-",) else None
    if "주간사" in kv:
        v = kv["주간사"].strip()
        out["underwriters"] = v if v and v != "-" else None
    if "수요예측일" in kv:
        s, e = parse_date_range(kv["수요예측일"])
        out["demand_start"], out["demand_end"] = s, e
    if "공모청약일" in kv:
        s, e = parse_date_range(kv["공모청약일"])
        out["subscription_start"], out["subscription_end"] = s, e
    if "환불일" in kv:
        out["refund_date"] = parse_single_date(kv["환불일"])
    if "상장일" in kv:
        out["listing_date"] = parse_single_date(kv["상장일"])
    if "납입일" in kv:
        out["payment_date"] = parse_single_date(kv["납입일"])

    # 2) 일반청약자 청약증거금율 (예: 50%)
    text = clean_text(html)
    idx = text.find("일반청약자")
    if idx >= 0:
        m = re.search(r"청약증거금율\s*:\s*(\d+(?:\.\d+)?)\s*%", text[idx : idx + 400])
        if m:
            try:
                out["margin_rate"] = float(m.group(1))
            except ValueError:
                pass
    if "margin_rate" not in out:
        rates = re.findall(r"청약증거금율\s*:\s*(\d+(?:\.\d+)?)\s*%", text)
        if rates:
            try:
                out["margin_rate"] = float(rates[-1])
            except ValueError:
                pass
    # 3) 청약한도 (예: 청약한도: 18,000~22,000 주)
    m = re.search(r"청약한도\s*:\s*([\d,]+)\s*~\s*([\d,]+)\s*주", text)
    if not m:
        m = re.search(r"청약한도\s*:\s*([\d,]+)\s*주", text)
    if m:
        out["limit_min"] = parse_int(m.group(1))
        out["limit_max"] = parse_int(m.group(2) if m.lastindex and m.lastindex >= 2 else m.group(1))
    return out


# ──────────────────────────────────────────────────────────────
# 상태 판정 · 병합
# ──────────────────────────────────────────────────────────────
def compute_status(item: dict, today: dt.date) -> str:
    listed = bool(item.get("listed"))
    listing_date = item.get("listing_date")
    sub_start = item.get("subscription_start")
    sub_end = item.get("subscription_end")
    try:
        d_start = dt.date.fromisoformat(sub_start) if sub_start else None
        d_end = dt.date.fromisoformat(sub_end) if sub_end else None
        d_list = dt.date.fromisoformat(listing_date) if listing_date else None
    except ValueError:
        d_start = d_end = d_list = None

    if d_start and today < d_start:
        return "청약예정"
    if d_start and (d_end or d_start) >= today >= d_start:
        return "청약중"
    if d_end and today <= d_end:
        return "청약중"
    if listed and d_list and d_list <= today:
        return "마감"
    if d_end and today > d_end:
        if d_list and today <= d_list:
            return "상장예정"
        if d_list and today > d_list:
            return "마감"
        if not d_list and (today - d_end).days <= PENDING_LISTING_MAX_DAYS:
            return "상장예정"
        return "마감"
    if d_list and today <= d_list:
        return "상장예정"
    return "마감"


def sort_key(item: dict) -> tuple:
    status = item.get("status")
    order = {"청약중": 0, "청약예정": 1, "상장예정": 2, "마감": 3}
    s = order.get(status, 9)
    sub_start = item.get("subscription_start") or "9999-99-99"
    sub_end = item.get("subscription_end") or "9999-99-99"
    listing = item.get("listing_date") or "9999-99-99"
    if status in ("청약중", "청약예정"):
        return (s, sub_start, sub_end, item.get("name") or "")
    if status == "상장예정":
        return (s, listing, sub_end, item.get("name") or "")
    # 마감: 최근 상장/청약이 위로
    recent = max(listing if listing != "9999-99-99" else "", sub_end if sub_end != "9999-99-99" else "")
    inv = "".join(chr(0x10FFFF - ord(c)) if ord(c) < 0x10FFFF else c for c in recent)
    return (s, inv, item.get("name") or "")


def load_existing(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        with path.open("r", encoding="utf-8") as f:
            data = json.load(f)
            return data if isinstance(data, dict) else {}
    except Exception as exc:  # noqa: BLE001
        print(f"[warn] 기존 JSON을 읽지 못했습니다 ({exc}). 새로 생성합니다.", file=sys.stderr)
        return {}


def main() -> int:
    parser = argparse.ArgumentParser(description="공모주 청약·상장 일정(data/ipo.json) 자동 갱신")
    parser.add_argument("--dry-run", action="store_true", help="파일을 쓰지 않고 결과만 출력")
    parser.add_argument("--no-detail", action="store_true", help="종목 상세 페이지 요청 생략")
    parser.add_argument("--out", default=str(DATA_FILE), help=argparse.SUPPRESS)
    parser.add_argument("--max-detail", type=int, default=40, help="상세 페이지 최대 요청 수")
    args = parser.parse_args()

    out_path = Path(args.out)
    now_kst = dt.datetime.now(KST)
    today = now_kst.date()
    existing = load_existing(out_path)
    prev_items = {
        str(it.get("id")): it for it in existing.get("items", []) if isinstance(it, dict) and it.get("id")
    }
    prev_by_name = {
        it.get("name"): it for it in existing.get("items", []) if isinstance(it, dict) and it.get("name")
    }

    # 1) 공모주 청약일정 (필수)
    try:
        list_html = fetch_text(LIST_URL)
    except Exception as exc:  # noqa: BLE001
        print(f"[error] 공모주 청약일정 페이지를 가져오지 못했습니다: {exc}", file=sys.stderr)
        print("[kept_previous] 기존 data/ipo.json을 그대로 보존합니다.", file=sys.stderr)
        return 1
    schedule_items = parse_schedule_list(list_html)
    attach_detail_links(list_html, schedule_items)
    if not schedule_items:
        print("[error] 공모주 청약일정 표를 파싱하지 못했습니다(사이트 개편 가능성).", file=sys.stderr)
        print("[kept_previous] 기존 data/ipo.json을 그대로 보존합니다.", file=sys.stderr)
        return 1

    # 2) 신규상장 (선택 — 실패해도 일정은 갱신)
    new_items: list[dict] = []
    try:
        new_html = fetch_text(NEW_URL)
        new_items = parse_new_listings(new_html)
        attach_new_listing_links(new_html, new_items)
    except Exception as exc:  # noqa: BLE001
        print(f"[warn] 신규상장 페이지를 가져오지 못했습니다: {exc}")

    # 3) 병합: id 기준
    merged: dict[str, dict] = {}

    def ensure(no: str, name: str) -> dict:
        it = merged.get(no)
        if not it:
            it = {"id": no, "name": name}
            merged[no] = it
        return it

    for s in schedule_items:
        no = s.get("id") or f"name:{s['name']}"
        it = ensure(no, s["name"])
        for k, v in s.items():
            if k in ("id", "name"):
                continue
            if v is not None:
                it[k] = v
            else:
                it.setdefault(k, None)

    for n in new_items:
        no = n.get("id") or f"name:{n['name']}"
        it = ensure(no, n["name"])
        it["listed"] = True
        for k, v in n.items():
            if k in ("id", "name"):
                continue
            if v is not None:
                it[k] = v
        it.setdefault("detail_url", n.get("detail_url"))

    # 이전 JSON에 있던 상세 값 유지용(상세 요청 실패 시)
    def prev_for(no: str, name: str) -> dict:
        return prev_items.get(no) or prev_by_name.get(name) or {}

    # 4) 종목 상세 페이지 보강
    detail_ok = 0
    detail_failed: list[str] = []
    detail_requests = 0
    if not args.no_detail:
        # 우선순위: 일정 목록(청약 예정·최근) → 최근 상장 상위
        ordered_ids = [it["id"] for it in merged.values() if it.get("id") and it.get("subscription_start")]
        listed_ids = [it["id"] for it in merged.values() if it.get("id") and it.get("listed")]
        for no in listed_ids[:DETAIL_RECENT_LISTED]:
            if no not in ordered_ids:
                ordered_ids.append(no)
        for no in ordered_ids:
            if detail_requests >= args.max_detail:
                break
            it = merged[no]
            if not it.get("detail_url"):
                it["detail_url"] = DETAIL_URL.format(no=no)
            detail_requests += 1
            try:
                detail_html = fetch_text(it["detail_url"])
                detail = parse_detail(detail_html)
                detail_ok += 1
                it["detail_status"] = "ok"
                # 목록 값보다 상세 값 우선(비어 있지 않은 값만)
                for k, v in detail.items():
                    if v is not None and v != "":
                        it[k] = v
                    else:
                        it.setdefault(k, None)
            except Exception as exc:  # noqa: BLE001
                detail_failed.append(it.get("name") or no)
                it["detail_status"] = "failed"
                print(f"[warn] 상세 실패 {it.get('name')} ({exc})")
                prev = prev_for(no, it.get("name") or "")
                for k in (
                    "refund_date",
                    "listing_date",
                    "demand_start",
                    "demand_end",
                    "payment_date",
                    "margin_rate",
                    "limit_min",
                    "limit_max",
                    "competition_rate",
                    "underwriters",
                ):
                    if it.get(k) is None and prev.get(k) is not None:
                        it[k] = prev.get(k)
            if detail_requests < len(ordered_ids):
                time.sleep(DETAIL_DELAY)

    # 5) 이전 값 보완 + 상태 계산
    final_items: list[dict] = []
    for it in merged.values():
        prev = prev_for(it.get("id") or "", it.get("name") or "")
        # 신규상장 목록에 없지만 이전에 listed 였고 오늘 상장일이 지났다면 listed 유지
        if not it.get("listed") and prev.get("listed") and it.get("listing_date"):
            try:
                if dt.date.fromisoformat(it["listing_date"]) <= today:
                    it["listed"] = True
            except ValueError:
                pass
        for k in ("refund_date", "listing_date", "demand_start", "demand_end"):
            if it.get(k) is None and prev.get(k) is not None and it.get("detail_status") != "ok":
                it[k] = prev.get(k)
        it["status"] = compute_status(it, today)
        it["source"] = "38커뮤니케이션"
        it["fetched_at"] = now_kst.isoformat(timespec="seconds")

        # 일관된 필드 순서/기본값
        record = {
            "id": it.get("id"),
            "name": it.get("name"),
            "status": it["status"],
            "market": "KR",
            "offer_price": it.get("offer_price"),
            "hope_low": it.get("hope_low"),
            "hope_high": it.get("hope_high"),
            "hope_text": (
                f"{it.get('hope_low'):,}~{it.get('hope_high'):,}"
                if it.get("hope_low") and it.get("hope_high")
                else None
            ),
            "subscription_start": it.get("subscription_start"),
            "subscription_end": it.get("subscription_end"),
            "demand_start": it.get("demand_start"),
            "demand_end": it.get("demand_end"),
            "payment_date": it.get("payment_date"),
            "refund_date": it.get("refund_date"),
            "listing_date": it.get("listing_date"),
            "underwriters": it.get("underwriters"),
            "competition_rate": it.get("competition_rate"),
            "margin_rate": it.get("margin_rate") if it.get("margin_rate") is not None else 50,
            "limit_min": it.get("limit_min"),
            "limit_max": it.get("limit_max"),
            "listed": bool(it.get("listed")),
            "current_price": it.get("current_price"),
            "prev_day_pct": it.get("prev_day_pct"),
            "open_price": it.get("open_price"),
            "open_vs_offer_pct": it.get("open_vs_offer_pct"),
            "first_close": it.get("first_close"),
            "vs_offer_pct": it.get("vs_offer_pct"),
            "source": it["source"],
            "detail_url": it.get("detail_url"),
            "detail_status": it.get("detail_status", "list_only"),
            "fetched_at": it["fetched_at"],
        }
        final_items.append(record)

    final_items.sort(key=sort_key)

    counts = {
        "청약중": 0,
        "청약예정": 0,
        "상장예정": 0,
        "마감": 0,
    }
    for it in final_items:
        counts[it["status"]] = counts.get(it["status"], 0) + 1

    doc = {
        "schema_version": 1,
        "updated_at": now_kst.isoformat(timespec="seconds"),
        "updated_date": today.isoformat(),
        "source": "38커뮤니케이션 공개 페이지 — 공모주 청약일정(o=k) · 신규상장(o=nw) · 종목 상세",
        "source_url": LIST_URL,
        "new_listing_url": NEW_URL,
        "status_basis": "KST 실행일 기준 — 청약예정(청약 시작 전) / 청약중(청약 기간) / 상장예정(청약 마감 후 상장 전) / 마감(상장 완료 또는 청약 종료)",
        "disclaimer": "공모주 청약·상장 일정은 증권신고서 수리·정정 및 주관사 사정에 따라 변경될 수 있습니다. 투자 판단 전 주관사 공시·증권신고서와 38커뮤니케이션 원문을 확인하세요. 종목 추천이 아닌 참고 정보입니다.",
        "summary": {
            "total": len(final_items),
            "updated": detail_ok if not args.no_detail else len(final_items),
            "kept_previous": 0,
            "failed": detail_failed,
            "by_status": counts,
            "detail_ok": detail_ok,
            "detail_failed": len(detail_failed),
        },
        "items": final_items,
    }

    for it in final_items:
        price = (
            f"확정 {it['offer_price']:,}원"
            if it.get("offer_price")
            else (f"희망 {it['hope_text']}원" if it.get("hope_text") else "공모가 미정")
        )
        print(
            f"[{it['status']:4s}] {it['name'][:18]:18s} 청약 {it.get('subscription_start') or '-':10s}~{it.get('subscription_end') or '-':10s} "
            f"| {price} | 상장 {it.get('listing_date') or '-':10s} | {it.get('underwriters') or '-'}"
        )

    text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    if args.dry_run:
        print("\n--- dry-run ---")
        print(f"총 {len(final_items)}건 · 상태별 {counts} · 상세 성공 {detail_ok} / 실패 {len(detail_failed)}")
        return 0

    out_path.parent.mkdir(parents=True, exist_ok=True)
    old_text = out_path.read_text(encoding="utf-8") if out_path.exists() else ""
    if old_text == text:
        print(f"\n변경 없음 — {out_path} 유지")
        return 0

    fd, tmp_name = tempfile.mkstemp(prefix=".ipo-", suffix=".tmp", dir=str(out_path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_name, out_path)  # 원자적 교체
    finally:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)

    print(f"\n저장 완료: {out_path} (총 {len(final_items)}건, 상세 성공 {detail_ok}, 실패 {len(detail_failed)})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
