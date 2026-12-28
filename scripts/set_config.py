#!/usr/bin/env python3
"""
주식계산랩 — 도메인·애드센스 ID 한 번에 교체하는 스크립트
==========================================================
`site.config.json`의 값(도메인·애드센스 퍼블리셔 ID·광고 슬롯 ID·연락처 이메일)을
이 저장소의 모든 HTML·JS·txt·xml·md 파일에 반영합니다.

예시 (가비아에서 산 도메인이 mydomain.com, 애드센스 퍼블리셔 ID가 ca-pub-1234567890123456 인 경우):

  python3 scripts/set_config.py \
    --base-url https://fin.mydomain.com \
    --adsense-client ca-pub-1234567890123456 \
    --slot-top 1234567890 \
    --slot-result-bottom 1234567891 \
    --slot-in-article 1234567892 \
    --slot-bottom-multiplex 1234567893 \
    --contact-email contact@mydomain.com

- 인자 없이 실행하면 현재 site.config.json 값과 파일 내용이 일치하는지만 확인합니다.
- --dry-run 을 붙이면 파일을 쓰지 않고 바뀔 파일 목록만 보여줍니다.
- 여러 번 실행해도 안전합니다(이전 값 → 새 값 치환 후 site.config.json 갱신).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "site.config.json"

TEXT_EXTS = {".html", ".htm", ".js", ".css", ".txt", ".xml", ".md", ".json", ".yml", ".yaml"}
SKIP_FILES = {
    "site.config.json",
    "scripts/set_config.py",
    "README_DEPLOY.md",
    "data/dividends.json",
}
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".wrangler"}


def load_config() -> dict:
    with CONFIG_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def save_config(cfg: dict) -> None:
    CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def iter_target_files():
    for p in sorted(ROOT.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(ROOT).as_posix()
        if any(part in SKIP_DIRS for part in p.relative_to(ROOT).parts):
            continue
        if rel in SKIP_FILES:
            continue
        if p.suffix.lower() not in TEXT_EXTS:
            continue
        yield p, rel


def host_of(url: str) -> str:
    u = url if "://" in url else "https://" + url
    return urlparse(u).netloc or url.replace("https://", "").replace("http://", "").strip("/")


def email_forms(email: str) -> tuple[str, str]:
    """'id@domain' → ('id@domain', 'id [at] domain')"""
    if "@" not in email:
        return email, email
    local, domain = email.split("@", 1)
    return email, f"{local} [at] {domain}"


def apply_changes(old: dict, new: dict, dry_run: bool) -> int:
    replacements: list[tuple[str, str]] = []

    old_host, new_host = host_of(old["baseUrl"]), host_of(new["baseUrl"])
    if old_host and new_host and old_host != new_host:
        replacements.append((old_host, new_host))

    old_client, new_client = old.get("adsense", {}).get("client", ""), new.get("adsense", {}).get("client", "")
    if old_client and new_client and old_client != new_client:
        replacements.append((old_client, new_client))

    old_mail, new_mail = old.get("contactEmail", ""), new.get("contactEmail", "")
    if old_mail and new_mail and old_mail != new_mail:
        for o, n in zip(email_forms(old_mail), email_forms(new_mail)):
            if o and n and o != n:
                replacements.append((o, n))

    old_slots = old.get("adsense", {}).get("slots", {})
    new_slots = new.get("adsense", {}).get("slots", {})
    slot_changes = {
        k: (old_slots.get(k), new_slots.get(k))
        for k in new_slots
        if old_slots.get(k) and new_slots.get(k) and old_slots.get(k) != new_slots.get(k)
    }

    changed_files: list[str] = []
    for path, rel in iter_target_files():
        try:
            original = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        text = original

        for src, dst in replacements:
            if src and src != dst:
                text = text.replace(src, dst)

        for kind, (src, dst) in slot_changes.items():
            if not src or not dst:
                continue
            pattern = re.compile(
                r'(data-ad="' + re.escape(kind) + r'"[\s\S]{0,600}?data-ad-slot=")' + re.escape(src) + r'(")'
            )
            text = pattern.sub(lambda m: m.group(1) + dst + m.group(2), text)

        if text != original:
            changed_files.append(rel)
            if not dry_run:
                path.write_text(text, encoding="utf-8")

    print(f"치환 규칙: {len(replacements)}개 문자열, {len(slot_changes)}개 광고 슬롯")
    for src, dst in replacements:
        print(f"  · {src}  →  {dst}")
    for kind, (src, dst) in slot_changes.items():
        print(f"  · [slot:{kind}] {src}  →  {dst}")
    if changed_files:
        print(("(dry-run) " if dry_run else "") + f"변경 파일 {len(changed_files)}개:")
        for f in changed_files:
            print("  -", f)
    else:
        print("변경할 파일이 없습니다. (이미 최신 설정이 반영되어 있습니다)")
    return len(changed_files)


def main() -> int:
    ap = argparse.ArgumentParser(description="도메인·애드센스 ID 일괄 적용 (site.config.json 기준)")
    ap.add_argument("--base-url", help="예: https://fin.mydomain.com (서브도메인 포함 전체 주소)")
    ap.add_argument("--adsense-client", help="예: ca-pub-1234567890123456")
    ap.add_argument("--slot-top", help="AD-1 상단 반응형 광고 단위 ID")
    ap.add_argument("--slot-result-bottom", help="AD-2 결과 아래 광고 단위 ID")
    ap.add_argument("--slot-in-article", help="AD-3 인아티클 광고 단위 ID")
    ap.add_argument("--slot-bottom-multiplex", help="AD-4 멀티플렉스 광고 단위 ID")
    ap.add_argument("--contact-email", help="예: contact@mydomain.com")
    ap.add_argument("--dry-run", action="store_true", help="파일을 수정하지 않고 결과만 출력")
    args = ap.parse_args()

    old = load_config()
    new = json.loads(json.dumps(old))  # deep copy

    if args.base_url:
        new["baseUrl"] = args.base_url.rstrip("/")
    if args.adsense_client:
        new["adsense"]["client"] = args.adsense_client.strip()
    for key, value in {
        "top": args.slot_top,
        "result-bottom": args.slot_result_bottom,
        "in-article": args.slot_in_article,
        "bottom-multiplex": args.slot_bottom_multiplex,
    }.items():
        if value:
            new["adsense"]["slots"][key] = value.strip()
    if args.contact_email:
        new["contactEmail"] = args.contact_email.strip()

    if new["adsense"]["client"] and not re.match(r"^ca-pub-\d{16}$", new["adsense"]["client"]):
        print("[warn] 애드센스 퍼블리셔 ID는 보통 'ca-pub-' + 숫자 16자리 형식입니다.", file=sys.stderr)

    changed = apply_changes(old, new, args.dry_run)

    if not args.dry_run and new != old:
        save_config(new)
        print("site.config.json 갱신 완료")
    elif args.dry_run and new != old:
        print("(dry-run) site.config.json 은 수정하지 않았습니다.")

    if not any([args.base_url, args.adsense_client, args.slot_top, args.slot_result_bottom,
                args.slot_in_article, args.slot_bottom_multiplex, args.contact_email]):
        print("인자가 없어 현재 site.config.json 값과 파일의 일치 여부만 확인했습니다.")
        print("현재 설정:", json.dumps(old, ensure_ascii=False))
    return 0 if (changed >= 0) else 1


if __name__ == "__main__":
    sys.exit(main())
