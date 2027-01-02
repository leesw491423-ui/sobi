# 소비

한국 원화 기준 개인용 소비관리 앱입니다. iPhone·iPad의 Scriptable에서 실행합니다.

지출 기록은 이 저장소에 올라오지 않습니다. 기기의 iCloud Drive(`Scriptable/sobi-data`)에만 저장됩니다.

## 화면 구성

| 화면 | 내용 |
| --- | --- |
| 홈 | 이번 주 쓸 수 있는 돈, 주 예산 막대, 이번 달 남은 돈, 살까 말까, 80%·100% 경고, 확인 필요, 최근 내역 |
| 빠른 추가(+) | 한 줄 입력("점심 9500원 카드") 또는 숫자판 + 분류 후 등록. 지출·수입, 결제수단, 날짜 |
| 내역 | 월 이동, 분류별 보기, 날짜별 합계, 눌러서 수정, 왼쪽으로 밀어서 삭제 |
| 리포트 | 지난달 같은 날까지와 비교, 카테고리 비중, 기타 상세, 고정비·구독료, 절약 시나리오 |
| 설정 | 총예산·카테고리 예산, 고정비, CSV·JSON 내보내기와 가져오기, 알림 기록, 업데이트 |

## 단축어에서 금액 넘기기

단축어의 URL 열기로 값을 넘기면 저장하고 결과를 보여줍니다. 한글은 URL 인코딩이 필요합니다.

- `scriptable:///run/소비?amount=9500&title=스타벅스&category=카페`
- `scriptable:///run/소비?text=점심 9500원 카드`

## 위젯

Scriptable 위젯을 추가하고 스크립트로 소비를 고릅니다. 홈 화면(작은·중간·큰)과 잠금 화면(직사각형·원형·한 줄)을 지원합니다. 새로 고치는 시각은 iOS가 정합니다.

## 데이터 구조

기기마다 자기 파일(`sobi-iPhone.json`, `sobi-iPad.json`)에만 쓰고, 읽을 때 합칩니다. 같은 ID는 `updatedAt`이 큰 쪽을 씁니다.

```json
{
  "v": 2,
  "entries": {
    "<id>": {
      "id": "string", "at": 1798781220000, "updatedAt": 1798781220000,
      "kind": "pay | cancel | income",
      "amount": 9500,
      "cat": "식비 | 카페/간식 | 배달 | 쇼핑 | 구독 | 교통 | 주거/공과금 | 의료 | 기타 | 수입 | null",
      "merchant": "가게", "memo": "메모", "card": "카드 이름",
      "method": "토스 | 국민 | 현금 | 이체 | 카드 | 페이 | 빈 값",
      "status": "ok | pending | dup",
      "auto": false, "fixedId": "선택", "refunded": "선택", "deleted": "선택"
    }
  },
  "fixed": { "<id>": { "id": "string", "name": "넷플릭스", "amount": 13500, "day": 15, "cat": "구독", "skip": "건너뛴 기간의 시작 시각(선택)", "updatedAt": 0 } },
  "wishes": { "<id>": { "id": "string", "name": "운동화", "amount": 59000, "at": 0, "due": 0, "status": "wait | skip | buy", "doneAt": "선택", "updatedAt": 0 } },
  "rules": { "<가게나 내용>": { "cat": "쇼핑", "updatedAt": 0 } },
  "settings": { "budget": 100000, "startDay": 1, "catBudgets": { "배달": 30000 }, "updatedAt": 0 },
  "log": [{ "at": 0, "text": "잔액을 가린 알림", "result": "기록: 쇼핑" }]
}
```

나중에 DB로 옮긴다면 같은 구조를 이렇게 나눌 수 있습니다. 앱은 지금 SQL을 쓰지 않습니다.

```sql
CREATE TABLE entries (
  id TEXT PRIMARY KEY, at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pay','cancel','income')),
  amount INTEGER NOT NULL, cat TEXT, merchant TEXT, memo TEXT, card TEXT, method TEXT,
  status TEXT NOT NULL CHECK (status IN ('ok','pending','dup')),
  auto INTEGER NOT NULL DEFAULT 0, fixed_id TEXT REFERENCES fixed(id),
  refunded INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX entries_at ON entries(at);
CREATE TABLE fixed (id TEXT PRIMARY KEY, name TEXT NOT NULL, amount INTEGER NOT NULL, day INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31), cat TEXT NOT NULL, skip INTEGER, deleted INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL);
CREATE TABLE rules (key TEXT PRIMARY KEY, cat TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), budget INTEGER NOT NULL, start_day INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE cat_budgets (cat TEXT PRIMARY KEY, amount INTEGER NOT NULL);
```

카드번호·계좌번호·전화번호처럼 생긴 숫자는 저장하기 전에 지웁니다. 알림의 잔액도 저장하지 않습니다.

## 코드 구조

- `src/core.js`: 계산만 하는 부분. 문장 해석(`say`), 분류(`guess`), 예산(`summary`), 리포트(`report`, `scenarios`), 알림 해석(`ingest`), CSV·JSON(`toCSV`, `toJSON`, `importText`)
- `src/page.html`: 화면. `V.home`, `V.list`, `V.report`, `V.set`이 상태를 받아 그립니다.
- `src/native.js`: iCloud 저장, 알림 자동 입력, 공유 창, 자동 업데이트
- `sobi.js`: 위 셋을 합친 실행 파일. `python3 build.py`로 만듭니다.

상태는 두 가지입니다. 저장되는 데이터 `S`와 저장하지 않는 화면 상태 `ui`(탭, 월, 필터)·`ed`(입력 중인 값)입니다. 저장되는 변경은 모두 `send([작업])`을 거칩니다.

```
누르기 → 작업(put·fixed·rule·settings) → S에 적용하고 다시 그리기
       → sobi:// 신호 → native가 작업을 받아 파일에 저장 → 합친 데이터를 화면으로
```

## 테스트

`TZ=Asia/Seoul node test/core.test.js`
