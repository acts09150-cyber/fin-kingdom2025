# 주식계산랩 — 배포 가이드 (가비아 CNAME + Cloudflare Pages + GitHub Actions)

> 대상 도메인 예시: **`fin.example.com`** (서브도메인 호스트명 `fin` — 내부 링크는 전부 루트 기준 상대경로(`/dividend/`, `/average-down/` 등)라서 어떤 서브도메인에 붙여도 그대로 동작합니다.)
> 자리 표시자: `example.com`(도메인), `ca-pub-0000000000000000`(애드센스 퍼블리셔 ID), `1111111111`~`4444444444`(광고 슬롯 ID) — 아래 2단계에서 **한 번에** 교체합니다.

---

## 0. 구성

```
stock-calc-site/
├─ index.html                   허브 (배당금·물타기 최상단, 인기 배당주 TOP 5)
├─ dividend/index.html          배당금·월배당 세후 계산기 (인기 배당주 프리셋·순위·정렬)
├─ average-down/index.html      물타기·목표 평단가 계산기
├─ capital-gains-tax/index.html 해외주식 양도소득세 계산기
├─ compound/index.html          적립식 복리 계산기
├─ about/ privacy/ disclaimer/ contact/index.html
├─ robots.txt · sitemap.xml · _headers · _redirects
├─ site.config.json             도메인·애드센스 ID 설정 (단일 출처)
├─ assets/
│   ├─ css/style.css            공통 스타일 (모바일 우선, 다크모드)
│   ├─ js/rates.js              2026년 세율·상수 (단일 출처)
│   ├─ js/common.js             공통 유틸 · 사이트 런타임 설정 · 광고 슬롯 초기화
│   ├─ js/calculators.js        계산기 4종 (순수 계산 함수 + 페이지 컨트롤러)
│   ├─ og-image.png · favicon.svg
├─ data/dividends.json          한국·미국 인기 배당주 14종 (매일 자동 갱신)
├─ scripts/update_dividends.py  Yahoo Finance Chart API → dividends.json 갱신
├─ scripts/set_config.py        도메인·애드센스 ID 일괄 치환
├─ tests/verify_vectors.mjs     기획서 부록 C 테스트 벡터 20개
└─ .github/workflows/update-dividends.yml   매일 07:00 KST 자동 갱신·커밋·푸시
```

- **루트 도메인의 `ads.txt` 하나가 하위 도메인까지 커버**하므로 이 사이트에는 `ads.txt`를 만들지 않습니다(같은 퍼블리셔 ID인 경우).
- 배당 데이터는 `data/dividends.json` 한 파일이며, 페이지는 이를 `fetch('/data/dividends.json')` 로 읽습니다.

---

## 1. 로컬 미리보기

```bash
cd stock-calc-site
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080/ 확인 후 Ctrl+C 로 종료
```

- `file://` 로 열면 `/data/dividends.json`·`/assets/...` 절대경로가 동작하지 않으니 반드시 로컬 서버로 확인하세요.
- 수식 검증 테스트 (Node.js 18+):

```bash
node tests/verify_vectors.mjs     # 20/20 통과 확인
```

---

## 2. 도메인·애드센스 ID 한 번에 바꾸기

`site.config.json`의 값이 도메인·퍼블리셔 ID·광고 슬롯 ID·문의 이메일의 단일 출처입니다. 아래 명령 **한 번**으로 모든 HTML( canonical · OG · JSON-LD · 애드센스 코드), `robots.txt`, `sitemap.xml`, `common.js`가 일괄 갱신됩니다.

```bash
# 예: 도메인 mydomain.com, 서브도메인 fin, 퍼블리셔 ID ca-pub-1234567890123456
python3 scripts/set_config.py \
  --base-url https://fin.mydomain.com \
  --adsense-client ca-pub-1234567890123456 \
  --slot-top 1111111111 \
  --slot-result-bottom 2222222222 \
  --slot-in-article 3333333333 \
  --slot-bottom-multiplex 4444444444 \
  --contact-email contact@mydomain.com
```

- 광고 슬롯 ID는 애드센스 → **광고 → 광고 단위별**에서 만든 실제 값으로 바꿔 주세요. 자리 표시자(`1111111111` 등)를 그대로 두면 광고는 게재되지 않고, 페이지에는 "광고 게재 영역" 안내만 표시됩니다.
- `--dry-run` 을 붙이면 파일을 쓰지 않고 바뀔 파일 목록만 확인할 수 있습니다.
- `site.config.json`을 직접 수정한 뒤 인자 없이 `python3 scripts/set_config.py` 를 실행해도 됩니다.
- 애드센스 ID가 실제 값(`ca-pub-` + 숫자 16자리)으로 바뀌면 `common.js` 가 자동으로 각 `<ins class="adsbygoogle">` 에 대해 `adsbygoogle.push({})` 를 1회 실행합니다.

---

## 3. 가비아 DNS — CNAME 추가 (호스트 `fin`)

1. 가비아 로그인 → **My가비아 → 도메인 → 도메인 관리 → DNS 관리** 로 이동합니다. (내 도메인 선택 → **DNS 정보 → DNS 설정 → 레코드 추가**)
2. 아래 레코드를 추가합니다.

| 타입 | 호스트(Host) | 값(Value) | TTL |
|---|---|---|---|
| CNAME | `fin` | `<Cloudflare 프로젝트 이름>.pages.dev` (5단계에서 생성) | 300초(또는 자동) |

3. 루트 도메인(`@`)의 기존 A/CNAME 레코드와 `www` 레코드는 **그대로 둡니다**. 루트의 `https://내도메인.com/ads.txt` 가 애드센스에 계속 필요합니다.
4. 전파 확인 (보통 몇 분~1시간):

```bash
nslookup -type=CNAME fin.mydomain.com      # 또는 dig CNAME fin.mydomain.com
```

> Cloudflare Pages 프로젝트를 만들기 전에 CNAME 값을 미리 알 수 없다면, 5단계에서 프로젝트를 먼저 만든 뒤 이 레코드를 추가해도 됩니다. (Cloudflare가 "CNAME 레코드가 아직 없음"이라고 안내하면 여기서 추가한 뒤 **Check DNS** 를 누릅니다.)

---

## 4. GitHub 저장소 만들기

```bash
cd stock-calc-site
git init -b main
git add -A
git commit -m "feat: 주식계산랩 정적 사이트 초기 배포"
# GitHub에 stock-calc 저장소를 만든 뒤:
git remote add origin https://github.com/<깃허브계정>/stock-calc.git
git push -u origin main
```

- `.github/workflows/update-dividends.yml` 이 함께 푸시됩니다. (숨김 폴더 `.github` 포함)
- 저장소 **Settings → Actions → General → Workflow permissions** 에서 **Read and write permissions** 를 선택해야 봇이 `data/dividends.json` 을 커밋·푸시할 수 있습니다.

---

## 5. Cloudflare Pages 연결

1. Cloudflare 대시보드 → **Workers & Pages → Create → Pages → Connect to Git** → `stock-calc` 저장소 선택 → **Begin setup**.
2. 빌드 설정:
   - **Framework preset**: `None`
   - **Build command**: 비워 둠
   - **Build output directory**: `/` (또는 `.`)
   - Node/Python 빌드 불필요 — 정적 파일을 그대로 배포합니다.
3. **Save and Deploy** → `https://<프로젝트 이름>.pages.dev` 가 200으로 열리는지 확인합니다.
4. **Custom domains → Set up a custom domain** → `fin.mydomain.com` 입력 → 3단계의 CNAME 레코드가 연결됩니다. Cloudflare가 자동으로 SSL 인증서(Universal SSL)를 발급합니다.
5. 프로젝트 **Settings → Domains & Routes** 에서 `Always Use HTTPS` 를 켜고, **Speed → Optimization → Rocket Loader 는 OFF** 로 둡니다(애드센스 스크립트와 충돌 방지).
6. `_headers`(캐시·보안 헤더)와 `_redirects`(`/dividend/index.html → /dividend/`)는 저장소 루트에 있으므로 Cloudflare Pages가 자동 적용합니다.

배포 확인:

```bash
curl -sI https://fin.mydomain.com/ | head -n 3                       # HTTP/2 200
curl -s  https://fin.mydomain.com/ | grep -o '<title>[^<]*'          # <title>주식 계산기 모음 ...
curl -sI https://fin.mydomain.com/robots.txt | head -n 1             # HTTP/2 200
curl -s  https://fin.mydomain.com/sitemap.xml | head -n 5
curl -s  https://fin.mydomain.com/data/dividends.json | head -c 200  # updated_at 확인
curl -sI https://fin.mydomain.com/dividend/ | grep -i cache-control  # must-revalidate 확인
```

---

## 6. GitHub Actions — 매일 배당 데이터 자동 갱신

- 워크플로: `.github/workflows/update-dividends.yml`
  - 실행 시각: 매일 **07:00 KST** (`cron: "0 22 * * *"`, UTC 22:00) + **수동 실행**(Actions → Update dividend data → **Run workflow**)
  - 동작: `python3 scripts/update_dividends.py` → (가드) `node tests/verify_vectors.mjs` → `data/dividends.json` 이 바뀐 경우에만 커밋·푸시
  - 푸시가 Cloudflare Pages 의 자동 배포를 트리거해 사이트의 인기 배당주 TOP 5·프리셋이 매일 갱신됩니다.
- 첫 수동 실행으로 확인: GitHub 저장소 **Actions → Update dividend data (daily) → Run workflow** → 로그에 `[ok] SCHD ...` 와 `저장 완료` / `변경 없음` 이 보이면 정상입니다.
- 스크립트 특징
  - Python 표준 라이브러리만 사용(별도 설치 불필요).
  - 종목 하나가 실패해도 그 종목은 기존 JSON의 유효값을 유지(`status: "stale"`)하고 나머지를 갱신합니다. 전 종목 실패 시 기존 파일을 덮어쓰지 않고 종료 코드 1로 종료합니다.
  - 원자적 쓰기(임시 파일 → `os.replace`)로 파일이 깨지지 않습니다.
- 로컬에서 미리 실행:

```bash
python3 scripts/update_dividends.py --dry-run          # 콘솔 출력만
python3 scripts/update_dividends.py                    # data/dividends.json 갱신
python3 scripts/update_dividends.py --only SCHD,O      # 특정 종목만
```

- 종목 목록·한국어 이름은 `scripts/update_dividends.py` 의 `TICKERS` 배열에서 수정합니다(배열 순서가 인기순 `popularity_rank`).
- 데이터 스키마(항목별): `symbol`, `name`, `name_ko`, `market`, `market_label`, `category`, `popularity_rank`, `currency`, `price`, `price_date`, `dividend_yield`, `annual_dividend`, `payouts_ttm`, `frequency`, `frequency_label`, `last_ex_date`, `last_dividend`, `status`, `fetched_at`.

---

## 7. 애드센스 점검 체크리스트

- [ ] 루트 도메인이 애드센스 **사이트** 목록에서 `준비됨` 상태인지 확인 (하위 도메인은 별도 추가·승인 대상이 아니며 루트 승인에 자동 포함됩니다)
- [ ] `https://내도메인.com/ads.txt` 가 200 OK + `google.com, pub-<ID>, DIRECT, f08c47fec0942fa0` 한 줄 포함 (루트 호스팅에 업로드 후 애드센스 → `ads.txt 상태` → **업데이트 확인**)
- [ ] `fin.mydomain.com/ads.txt` 파일은 **만들지 않음** (루트 하나가 하위 도메인 전체를 커버)
- [ ] 2단계에서 `--adsense-client` 를 실제 ID로 변경 → 페이지 소스에 `ca-pub-<실제ID>` 확인
- [ ] 광고 단위 4개를 만들고 `--slot-*` 값 4개를 실제 ID로 변경 (또는 `site.config.json` 수정 후 `set_config.py`)
- [ ] 배포 후 몇 시간~며칠 내 광고 노출 시작 여부 확인 (신규 하위 도메인은 크롤링·게재에 시간이 걸릴 수 있음)
- [ ] **게재 확인 전 본인 광고 클릭 금지** — 애드센스 "광고 설정 미리보기"만 사용
- [ ] 개인정보 보호 및 메시지(동의 배너)를 루트 도메인에 게시 (하위 도메인 자동 적용) — EEA·영국·스위스 유입이 생기면 GDPR 메시지 ON
- [ ] 자동광고 도입 시 계산기 카드·결과 카드·버튼 영역(`.ad-exclude`)을 **제외 영역**에 CSS 선택자 `.ad-exclude` 로 등록

---

## 8. 검색 등록

1. **Google Search Console**
   - 루트가 **도메인 속성(DNS)** 으로 등록돼 있으면 하위 도메인이 같은 속성에 포함됩니다 → 그 속성에서 `https://fin.mydomain.com/sitemap.xml` 제출.
   - 루트가 **URL 접두어 속성**뿐이라면 `https://fin.mydomain.com/` URL 접두어 속성을 새로 추가하고 HTML 태그 인증 → 각 페이지 `<head>` 의 주석 처리된 `<meta name="google-site-verification" content="">` 에 발급값을 넣고 배포합니다.
   - URL 검사로 `/`, `/dividend/`, `/average-down/`, `/capital-gains-tax/`, `/compound/` 색인 요청.
2. **네이버 서치어드바이저** — 사이트 `https://fin.mydomain.com/` 추가 → 소유 확인(HTML meta `naver-site-verification` 또는 HTML 파일 업로드) → `robots.txt` 확인 → `sitemap.xml` 제출 → 주요 5개 URL 수집 요청.
3. **다음 검색 등록**(선택) — 카카오 검색등록 또는 다음 검색등록.

---

## 9. 세법·데이터 갱신 시

- 세율·상수는 `assets/js/rates.js` 한 곳만 수정하고 `updatedAt`·`taxYearLabel`을 갱신합니다. (모든 페이지 상단·하단의 "세법 기준" 표기는 `2026-12-28` 로 적혀 있으므로, 기준일 변경 시 HTML의 `세법 기준 2026-12-28` / `최종 수정 2026-12-28` 문구도 함께 바꿔 주세요.)
- 계산 로직 변경 시 `node tests/verify_vectors.mjs` 로 회귀 검증합니다.
- 스포크(종목별·주제별) 페이지는 충분한 실제 데이터·본문 없이 자동 생성하지 않습니다.

---

## 10. 알려진 한계 (의도된 범위)

- 해외주식 종목별 입력은 원화 금액 기준입니다(환율 환산은 사용자가 결제일 기준환율로 계산해 입력).
- 2026년 한시 RIA(국내시장복귀계좌) 특례·고배당기업 분리과세 선택 옵션은 계산 로직에 넣지 않고 안내 문구로만 다룹니다(기획서 3장·부록 A 기준).
- 배당 프리셋은 참고 데이터이며 종목 추천이 아닙니다.
