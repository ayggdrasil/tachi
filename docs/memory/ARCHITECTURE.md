# 타치 기억 공간: 본 제품 최종 설계

> **결론**
> - 저장소는 **PostgreSQL 하나**(pgvector 포함)로 하고, 지식 구조는 **GBrain 모델**을 그대로 쓴다.
> - 지금의 Kùzu 그래프, SQLite, GBrain 미러를 걷어낸다. (**P1 완료**: SQLite → PostgreSQL, 10.1. **P2 완료**: Kùzu 제거, 그래프는 기억 뇌의 view, 10.2)
> - 기억의 원본·근거·페이지·연결·임베딩을 한 데이터베이스, 한 트랜잭션 안에서 다룬다.
> - GBrain 서버는 저장소로 쓰지 않는다. 대신 GBrain 형식 그대로 **내보내기/동기화**한다.
>
> 데모와 테스트 제약은 고려하지 않았다. 수많은 가족이 몇 년씩 쓰는 실제 서비스가 기준이다.

## 1. 설계 목표 (우선순위 순)

| # | 목표 | 기준 |
|---|---|---|
| 1 | **개인정보와 동의** | 가족은 공유된 것만 본다. 건강은 기억과 섞이지 않는다. 지우면 즉시, 파생된 것까지 진짜로 지워진다 |
| 2 | **정확함** | 모든 사실에 근거(누가, 언제, 어떤 말로)가 있다. 정정은 이기고, 지나가는 말은 질문이 된다 |
| 3 | **잘 떠올리기** | 별칭("영감" → 박영수), 시간("젊었을 때"), 관계("남편이랑 간 곳"), **뜻**("바닷가" → 해운대) |
| 4 | **답하기 전에 빠르게** | 에이전트가 쓸 기억 맥락을 p95 100ms 안에 만든다 |
| 5 | **많은 가족을 운영** | 가족(가구) 단위 격리, 백업, 스키마 이전, 관측 |
| 6 | **다시 만들 수 있음** | 파생 층(페이지·연결·임베딩)은 원본과 근거만 있으면 언제든 다시 만든다 |

## 2. 전체 구조

```mermaid
flowchart LR
  subgraph Clients["어머님 · 가족 · 디렉터"]
    M[메신저 /m] --- B[기억 뇌 /brain] --- K[추억책]
  end
  Clients -->|socket / REST| API[타치 서버<br/>에이전트 · 권한]
  API --> MS[Memory Service<br/>ingest · context · view · forget]
  MS <--> PG[(PostgreSQL + pgvector<br/>원본 · 근거 · 페이지 · 연결 · 임베딩 · outbox)]
  API --> OBJ[(객체 저장소<br/>사진 · 서명 URL)]
  MS -. 비동기 작업 .-> W[워커<br/>추출 · 임베딩 · 다시 쓰기 · 밤 정리]
  W <--> PG
  W --> LLM[Gemini Flash / Pro<br/>gemini-embedding]
  API --> LLM
  PG -->|outbox| RT[실시간 푸시<br/>brain:update · memory:upsert]
  MS -. 선택 .-> EXP[GBrain 형식 내보내기 / 가족 소유 GBrain 동기화]
  HEALTH[(health 스키마<br/>별도 키 · 조인 없음)] --- API
```

**서비스는 하나다.** 메모리 서비스는 타치 서버 안의 모듈로 시작하고, 부하가 커지면 떼어 낸다. 무거운 일은 워커가 비동기로 한다(LLM 추출, 임베딩, 페이지 다시 쓰기, 밤 정리).

## 3. 저장 모델: 한 데이터베이스 안의 다섯 층

모든 표에 `household_id`가 있고, 행 수준 보안(RLS)으로 가구끼리 완전히 격리한다. 근거와 임베딩은 `household_id` 해시로 파티션을 나눈다.

### 3.1 원본 (앱의 원장)

`households`, `people`(어르신, 가족, 연락처), `memories`(이야기·연도·장소·공개 여부·상태), `memory_media`(사진은 객체 저장소에 두고 서명 URL만), `messages`, `rooms`가 여기 있다. 공유 상태, 카드 버튼 상태, 여행과 모임이 가리키는 기억도 모두 여기다. **앱 상태의 진실은 이 층 하나뿐이다.**

**건강**(`health.*`)은 별도 스키마에 둔다.
- 컬럼은 다른 키로 암호화한다.
- 기억 층과 외래키나 조인이 **없다**.
- 신호 감지 단계에서 건강 문장은 버린다. 그래서 기억 층으로 들어갈 경로 자체가 없다.

### 3.2 근거 (GBrain의 타임라인, 추가만 함)

```sql
create table evidence (
  id            bigint generated always as identity,
  household_id  uuid not null,
  page_id       uuid not null,                 -- 어느 페이지의 근거인가
  source_type   text not null,                 -- memory | chat | family | seed | maintenance
  source_id     text not null,                 -- 기억 id / 메시지 id / 사용자 id
  said_by       uuid,                          -- 누가 말했나
  told_at       timestamptz not null,          -- 타치가 알게 된 때
  summary       text not null,
  quote         text,                          -- 그분의 말 그대로
  claim_key     text, claim_value text,        -- 고향=경주, 연도=1986 …
  life_year     int, life_era text, life_season text,   -- 그 일이 있었던 때
  corrects      boolean not null default false,          -- 정정·답변: 이전 값을 이긴다
  scope         text not null,                 -- senior_only | memory:<id> | household  (공개 범위의 근원)
  memory_id     uuid references memories(id) on delete cascade,
  message_id    uuid references messages(id) on delete cascade,
  fingerprint   bytea not null,                -- 멱등성: 같은 출처·같은 내용은 한 번만
  primary key (household_id, id),
  unique (household_id, page_id, source_type, source_id, fingerprint)
) partition by hash (household_id);
```

- **수정과 삭제 API가 없다.** 정정은 새 근거로 들어온다.
- 예외는 원본이 지워질 때뿐이다. 그때는 `cascade`로 근거도 진짜 지워진다(6장).

### 3.3 페이지 (GBrain의 compiled truth)

```sql
create table pages (
  id uuid primary key, household_id uuid not null,
  slug text not null,                            -- people/박영수, memories/<id>, self/me …
  type text not null,                            -- self | person | place | era | event | memory | topic | emotion | source
  title text not null, aliases text[] not null default '{}', relation text,
  merged_into uuid references pages(id),         -- 합쳐진 페이지는 넘겨준다 (supersedes)
  compiled jsonb not null,                       -- {summary, sections:[{heading, lines:[{text, cites:[evidence ids], ref}]}]}
  threads jsonb not null,                        -- 아직 여쭤볼 것 (안정 id, askedAt)
  compiled_at timestamptz, last_evidence_at timestamptz, stale boolean not null default true,
  unique (household_id, slug)
);
create table page_views (                        -- 가족용 투영을 미리 써 둔 것
  page_id uuid references pages(id) on delete cascade, audience text,   -- 'household'
  compiled jsonb not null, visible boolean not null, built_at timestamptz,
  primary key (page_id, audience)
);
create table page_versions (page_id uuid, version int, compiled jsonb, at timestamptz, primary key (page_id, version));
```

- 요약은 **결정적 섹션**과 **LLM이 쓴 서술 요약**으로 이루어진다.
  - 결정적 섹션: 관계, 사실, 함께한 기억, 이어지는 기억, 그분의 말
  - LLM 서술 요약: 쓰는 원칙과 검증은 4장
- 모든 줄에 근거 id가 붙는다.
- 이전 판(`page_versions`)을 남기기 때문에 "예전엔 이렇게 알고 있었어요"를 보여 줄 수 있다.

### 3.4 연결 (그래프)

```sql
create table links (
  household_id uuid not null, from_page uuid not null, to_page uuid not null,
  type text not null,               -- appears_in | took_place_at | in_era | about | evokes | family_of | knows | mentions | supersedes
  context text, evidence_ids bigint[] not null,   -- 이 연결을 만든 근거들 → 공개 범위가 여기서 나온다
  primary key (household_id, from_page, to_page, type)
);
```

- 한 가족의 그래프는 수백~수천 개 노드라 **그래프 DB가 필요 없다.**
- 한두 단계 탐색은 인덱스 탄 조인이나 재귀 CTE로 수 ms 안에 끝난다.
- 회상 카드의 "증거"는 Cypher 대신 연결 경로로 보여 준다(박영수 → 나온 기억 → 1984년 불국사).

### 3.5 임베딩 (뜻으로 찾기)

```sql
create table embeddings (
  household_id uuid not null, owner_kind text not null,   -- memory | page | evidence
  owner_id text not null, scope text not null,
  model text not null,                                     -- gemini-embedding-001 @768
  vec halfvec(768) not null, content_hash bytea not null,
  primary key (household_id, owner_kind, owner_id)
) partition by hash (household_id);
create index on embeddings using hnsw (vec halfvec_cosine_ops);
```

- **모델: `gemini-embedding-001`.** 768차원으로 잘라 쓰고 `halfvec`로 저장해 한 건에 1.5KB다.
  - 이 환경에서 쟀다: "영감이랑 해운대 갔던 여름" ↔ "부산 바닷가 가족 피서" 코사인 유사도 0.75, 호출당 212ms. 키워드로는 못 잇는 회상이다.
- **임베딩 대상:** 기억 본문, 페이지 요약, 이야기 성격의 근거 인용이다. 잡담 메시지 전체는 넣지 않는다. 한 가구의 5년치가 약 2만 건, 30MB다.
- **검색:** 가구 필터와 함께 쓴다. pgvector 반복 인덱스 스캔이나 파티션별 인덱스를 쓴다.

### 3.6 outbox

페이지가 바뀌면 같은 트랜잭션 안에서 `outbox`에 기록한다. 화면 푸시(`brain:update`), 추억책 갱신, 내보내기 동기화는 이것만 보고 움직인다. **"저장은 됐는데 알림이 안 갔다" 같은 불일치가 구조적으로 없다.**

## 4. 쓰기 흐름 (에이전트 루프)

| 시점 | 하는 일 | 목표 시간 |
|---|---|---|
| **답하기 전 (동기)** | ① 규칙 기반 신호 감지(사람·장소·연도·주장·정정, 건강과 인사말은 버림) ② 별칭·관계 해석(뇌 먼저) ③ 근거 기록 ④ **정정이면 원본 기억을 즉시 고침**(제목·이야기의 연도 포함) ⑤ 대상 페이지를 `stale`로 표시 | < 30 ms |
| **답한 뒤 (비동기)** | ⑥ **LLM 추출**(Gemini Flash, JSON) ⑦ 임베딩 ⑧ 페이지 다시 쓰기(결정적 섹션과 LLM 서술 요약) ⑨ 가족용 투영 다시 쓰기 ⑩ outbox → 화면 | 수 초 |
| **밤 (가구별 작업)** | 중복 합치기, 놓친 상호 참조, 반복 주제, 모순 찾기(LLM 보조), 오래된 질문 다시 열기, 요약 다시 쓰기, 정리 보고서 페이지 | 가구당 < 1분 |

**LLM 추출 원칙: 근거 없는 사실은 없다.**
- 추출한 주장마다 원문 인용 범위(`quote`)를 함께 받는다.
- 인용이 실제 메시지에 그대로 없으면 그 주장은 버린다.
- 규칙 감지 결과는 바닥선이고, LLM은 그 위에 더하기만 한다. 뺄 때는 규칙의 판단을 따른다.

**LLM 서술 요약 원칙**
- 근거 id를 달고 쓴다.
- 서버가 각 문장의 근거가 실제로 그 페이지에 있는지 확인하고, 없으면 그 문장을 뺀다.

**멱등성:** 같은 출처에서 같은 내용이 다시 들어오면 `(source_type, source_id, fingerprint)` 유일 제약에 걸려 무시된다. 재시도나 다시 만들기가 안전하다.

## 5. 읽기 흐름 (뇌 먼저 찾기)

`context(query, viewer)`는 에이전트가 답하기 전에 부른다.

1. **개체 해석**
   - 별칭: 영감 → 박영수
   - 묻는 사람 기준 관계: 따님의 "아빠" → 남편
   - 시간 표현: "젊었을 때" → 1960~70년대
2. **하이브리드 검색**: 세 결과를 RRF로 합친다.
   - 키워드: 한국어 2-gram 인덱스(`pg_bigm`)
   - 벡터: 임베딩 검색
   - 연결 확장: 해석된 페이지에서 1~2단계
   - 시간 필터와 최근성 가중치를 함께 쓴다.
3. **투영**: 보는 사람에게 허용된 scope의 근거, 연결, 임베딩만 남긴다(6장).
4. **조립**: 토큰 예산 안에서 다음을 담는다.
   - 어머님 페이지 요약
   - 관련 페이지의 compiled truth
   - 근거 인용 상위 k개
   - 여쭤볼 질문 하나(6시간에 한 번, 같은 질문은 3일 안에 다시 안 함)

**목표 시간:** 개체 해석 5ms, 검색 30~50ms, 조립 10ms로 합계 p95 100ms 이하. 임베딩 호출(약 200ms)은 질의마다 하지 않는다. 별칭이나 키워드로 충분하면 건너뛰고, 필요할 때만 병렬로 부른다.

## 6. 개인정보: 규칙이 아니라 구조로 지킨다

| 장치 | 방식 |
|---|---|
| **근거마다 공개 범위** | `scope`는 셋 중 하나다.<br/>· `senior_only`: 어머님과 타치의 대화<br/>· `memory:<id>`: 그 기억이 공유 중일 때만 보임<br/>· `household`: 가족 관계 같은 가족 사실<br/>연결과 임베딩도 자기를 만든 근거의 scope를 물려받는다 |
| **가족용 투영** | 같은 컴파일러를 **허용된 근거만** 넣고 돌린 결과다. `page_views`에 미리 써 두고, 공유 상태가 바뀌면 outbox로 그 기억에 걸린 페이지만 다시 쓴다 |
| **행 수준 보안** | 가구 격리는 RLS가 맡는다. 가족 역할은 원본 근거 표를 직접 못 읽고, 투영 뷰(security barrier)만 읽는다. 앱 코드에 버그가 있어도 DB가 막는다 |
| **대화는 가족에게 신호도 없다** | `senior_only` 근거만 바뀐 페이지는 가족에게 푸시 자체를 보내지 않는다 |
| **진짜 삭제** | 기억을 지우면 근거·연결·임베딩까지 `cascade`로 지워지고, 영향받은 페이지는 다시 쓴다. 소프트 삭제나 72시간 보관이 없다 |
| **"그 얘기는 잊어줘"** | 어머님이 말로 지울 수 있다. 해당 메시지에서 나온 근거를 지우고 다시 쓴다. 감사 로그에는 지운 id와 시각만 남는다 |
| **LLM에 보내는 것** | 투영된 맥락만 보낸다. 건강은 보내지 않는다. 제공사와 데이터 처리 계약을 맺고 국외 이전 동의를 받는다 |
| **데이터 이동권** | 가족이 원하면 전체 기억 뇌를 GBrain 형식 마크다운 묶음으로 내려받는다 |

## 7. GBrain과의 관계: 왜 GBrain 서버를 저장소로 쓰지 않나

GBrain 자체가 Postgres + pgvector 위에 마크다운 페이지, 타임라인, 연결, 하이브리드 검색을 올린 구조다. 이 **모델은 타치 기억에 정확히 맞아서 그대로 쓴다.** 다만 서버를 저장소로 쓰면 본 제품에서 다음 문제가 생긴다.

| 요구 | GBrain 서버를 저장소로 쓸 때 | 타치 저장소 (GBrain 모델) |
|---|---|---|
| 가구 단위 격리와 역할별 권한 | 한 사람용 뇌다. 권한은 토큰 단위(read/write)다 | RLS, 역할별 투영 뷰 |
| 공개 여부와 가족 투영 | 개념이 없다. 타치가 마크다운을 다시 읽어 판단해야 한다 | 근거마다 `scope` 컬럼 |
| 원본과의 일관성 | 저장소가 둘이라 동기화가 필요하다(지금의 미러 문제) | 한 트랜잭션 |
| 즉시 삭제 | 소프트 삭제 후 보관 | `cascade` 진짜 삭제 |
| 운영 | 가구마다 뇌, 또는 별도 서비스를 하나 더 운영 | DB 하나 |
| 지식 모델(compiled truth, 타임라인, 연결, 밤 정리) | ✓ | ✓ 그대로 |

**GBrain을 쓰는 방식**
- 표현 형식(마크다운 페이지와 타임라인 줄)을 그대로 지킨다.
- 내보내기와, 원하는 가족을 위한 **가족 소유 GBrain으로의 단방향 동기화**를 지원한다. 동기화 대상은 투영된 내용뿐이다.

## 8. 걷어내는 것

| 지금 | 최종 | 이유 |
|---|---|---|
| Kùzu 그래프 DB (+ 메모리 그래프 대체 모드) | 기억 뇌의 view (**P2 완료**, 10.2) | 그래프가 작다. 기억 뇌가 같은 관계를 더 풍부하게(별칭, 근거, 공개 범위) 갖고 있다 |
| SQLite `tachi.db`, `mb_*` 표 | PostgreSQL. 로컬 개발은 **PGLite**(같은 SQL, 내장형) | 운영 DB는 다수 가구, 백업, RLS, pgvector가 필요하다 |
| GBrain 미러(쓰기 대기열, backfill, 페이지 덮어쓰기) | 내보내기 / 가족 소유 GBrain 동기화(선택) | 진실이 둘이면 언젠가 어긋난다 |
| 키워드만 쓰는 회상 | 키워드 + 벡터 + 연결 확장 | "바닷가"로 해운대를 찾는다 |
| 규칙만 쓰는 추출 | 규칙(바닥선) + LLM(근거 검증) | 모음으로 끝나는 이름, 복잡한 문장, 사람 이름 정정 |

## 9. 규모 추정 (가구 하나, 5년)

| 항목 | 양 | 크기 |
|---|---|---|
| 기억 | ~1,000 | 작음 |
| 메시지 | ~100,000 | ~50MB |
| 근거 | ~200,000 | ~80MB |
| 페이지 / 연결 | ~3,000 / ~15,000 | 작음 |
| 임베딩 (768 halfvec) | ~20,000 | ~30MB |

- 10만 가구면 수 TB 규모이고, 해시 파티션과 오래된 메시지 보관 계층으로 감당한다.
- 맥락 만들기는 가구 하나의 작은 집합 안에서 도는 질의라 가구 수가 늘어도 지연이 거의 그대로다.

## 10. 지금 코드에서 옮겨 가는 순서

| 단계 | 내용 | 끝나면 |
|---|---|---|
| **P1 저장소** ✅ | Postgres 스키마(로컬은 PGLite)와 `MemoryStore` 포트. `BrainStore`와 원본 표를 옮긴다 | SQLite 제거 (완료, 아래 10.1) |
| **P2 그래프 일원화** ✅ | Kùzu를 쓰던 곳(`search`, `subgraph`, `nodeNames`, `upsertMemory`, `linkFamily`, `stats` 등 서버 9곳, 화면 2곳)을 기억 뇌 질의로 바꾼다. 그래프 그림도 기억 뇌에서 그린다 | Kùzu 제거 (완료, 아래 10.2) |
| **P3 뜻으로 찾기·LLM 추출** | 임베딩 워커, 하이브리드 검색, 근거 검증을 거치는 LLM 추출과 서술 요약 | 회상 품질 상승 |
| **P4 개인정보 구조화** | `scope` 컬럼, `page_views` 투영, RLS, 진짜 삭제와 "잊어줘", 감사 로그 | 동의·삭제를 DB가 보장 |
| **P5 GBrain 관계 정리** | 미러 제거, GBrain 형식 내보내기와 단방향 동기화 | 진실은 하나 |

### 10.1 P1 구현 기록 (완료)

**한 일.** 기억 공간의 SQLite(`tachi.db`, `mb_*` 표)를 PostgreSQL로 옮겼다. 앱 코드의 저장소 호출(약 430곳)은 그대로 둔다.

| 파일 | 역할 |
|---|---|
| `server/db/sql.ts` | `DATABASE_URL`이 있으면 node-postgres 풀, 없으면 **PGLite**(`<dataDir>/pg`). 같은 SQL, 같은 인터페이스 |
| `server/db/schema.ts` | 버전 있는 전진 전용 마이그레이션(`schema_version`). 모든 표에 `household_id`. 원본 표 + `messages` + `kv` + `brain_pages` / `brain_evidence` / `brain_links` |
| `server/db/queue.ts` | 순서를 지키는 쓰기 대기열. 한 틱의 쓰기를 한 트랜잭션으로 커밋 |
| `server/db/cols.ts` | 타입 컬럼·jsonb 값 정리(잘못된 시각, 소수 연도, NUL 문자) |
| `server/db/index.ts` | 저장소 포트(`Db`): 원본 표 `Doc<T>`, `MessageRepo`, `KV`, `brain` + `flush` / `close` / `wipe`. 옛 SQLite 한 번 가져오기 |
| `server/memory/store.ts` | 기억 뇌 저장(`BrainStore`): 페이지, 추가만 하는 근거, 연결 |

**운영 모델: 가구 작업 집합 + 쓰기 대기열**
- 한 가구는 **한 프로세스만** 맡는다. Postgres advisory lock(`pg_try_advisory_lock(hashtext('tachi:household:<id>'))`)으로 보장한다. 두 번째 프로세스는 시작할 때 거절된다.
- 그 프로세스는 가구의 행을 메모리에 올려 두고 **동기적으로** 읽는다. 그래서 에이전트 맥락 만들기는 지금처럼 빠르다.
- 쓰기는 메모리에 바로 반영하고, 같은 순서로 Postgres에 넣는다. 한 틱 안의 쓰기는 한 트랜잭션이다.
  - 연결 문제(08·53·57P0·40001·40P01, ECONNRESET 등)는 같은 묶음을 순서 그대로 다시 시도한다(100ms → 5s).
  - 절대 성공할 수 없는 문장은 하나씩 떼어 내 그것만 버리고 크게 기록한다(`writeStats().dropped`). 값 정리(`cols.ts`) 덕분에 실제로 생길 일은 거의 없다.
- 종료 신호(SIGINT/SIGTERM)를 받으면 연결을 닫고 **대기 중인 쓰기를 모두 커밋한 뒤** 끝낸다. 15초 안에 못 끝내면 강제 종료한다.
- 읽는 쪽은 언제나 **복사본**을 받는다. 돌려받은 객체를 고쳐도 다시 `put`하기 전에는 저장소가 바뀌지 않는다(옛 SQLite와 같은 약속).

**감수한 것(의도한 절충).** 응답은 메모리 반영 직후에 나가고, Postgres 커밋은 같은 틱 끝에 일어난다(측정 p50 0.2~0.4ms). 프로세스가 **강제로 죽는** 순간에는 마지막 한 틱의 쓰기를 잃을 수 있다. 정상 종료와 재배포에서는 잃지 않는다. 메시지 원문처럼 잃으면 안 되는 쓰기를 커밋 후 응답하도록 바꾸는 일, 그리고 검색·과거 기록·회상을 SQL 질의로 옮기는 일은 다음 단계에서 경로별로 한다.

**옛 데이터.** `<dataDir>/tachi.db`가 있고 가구가 비어 있으면 처음 부팅할 때 한 번 가져온다(원본 표, 메시지, kv, `mb_*` → `brain_*`, 근거 번호 유지). 파일은 지우지 않고, `kv['legacy-sqlite-imported']`에 기록을 남긴다. SQLite는 이제 이 가져오기(읽기 전용)와 추억책(`book.db`, 별도 제품)에만 남는다.

**설정**

| 변수 | 기본값 | 뜻 |
|---|---|---|
| `DATABASE_URL` | 없음 → PGLite `<dataDir>/pg` | 운영 Postgres |
| `TACHI_HOUSEHOLD_ID` | `default` | 이 프로세스가 맡는 가구 |
| `TACHI_PG_POOL` | 8 | node-postgres 풀 크기 |

**검증**
- `server/db/store.test.ts`(9개): 재시작 후 순서 그대로 남음, 메시지 창·커서·검색·수정 위치, 복사본, wipe와 근거 번호 재시작, 가구 분리, 옛 SQLite 가져오기, Postgres가 거부할 값, 한 가구 한 프로세스(Postgres), 대기열의 재시도와 격리.
- 같은 테스트를 **실제 PostgreSQL 16**에서도 돌렸다(9/9). 앱 전체 시나리오(smoke, flows, messenger, memory, privacy3: 162개 확인)도 Postgres 16에서 통과했다.
- 실제 서버를 띄우고 시드 직후 SIGTERM → 다시 띄움: 사용자·메시지·기억·페이지·근거·연결 수가 그대로다.

**측정 (이 환경, 메시지 2만 건)**

| | PGLite | PostgreSQL 16 |
|---|---|---|
| 부팅(열기 + 마이그레이션 + 적재) | 2.4s | 0.09s |
| 쓰기 2만 건(메모리 반영) | 95ms | 108ms |
| 쓰기 한 건이 커밋될 때까지 p50 / p95 | 0.2 / 0.3ms | 0.4 / 0.9ms |
| 2만 건 일괄 커밋 | 3.6s | 3.1s |
| 재시작 적재 | 0.4s | 0.09s |
| 과거 기록 200건 + 검색(메모리) | 13ms | 12ms |

**설계에서 아직 안 한 것(뒤 단계로).** RLS와 `scope`(P4), pgvector와 임베딩(P3), 해시 파티션(가구 수가 커질 때), outbox(P2~P3에서 화면 푸시와 함께), 객체 저장소(사진).

### 10.2 P2 구현 기록 (완료)

**한 일.** Kùzu 그래프 DB(와 메모리 그래프 대체 모드, `graph.json`)를 없앴다. 그래프는 이제 **저장하지 않는다.** 기억 뇌와 원본에서 그때그때 계산하는 view다(`server/memory/graph.ts`). `kuzu` 패키지(542MB 네이티브 모듈)도 뺐다.

**그래프의 정의**
- **노드 = 기억 뇌의 페이지.** 사람, 장소, 시기, 일, 주제, 기억마다 하나다. 별칭과 밤 정리의 합치기가 이미 반영돼 있다. 어머님이 "영감"이라고 한 기억과 "박영수"라고 한 기억은 같은 노드에 붙는다. 감정은 기억의 속성 노드다.
- **기억의 연결 = 원본 기록이 말하는 것.** 사람·장소·시기·일·주제·감정을 기억 뇌의 페이지로 풀어 잇는다.
- **가족 연결 = 기억 뇌의 `family_of`.** 가족과 기억 속 사람들이 어머님 노드로 이어진다.
- **시기 노드는 연대**("1980년대")다. 기억 뇌의 시기 페이지와 같다. 정확한 연도는 카드에 그대로 나온다. 연도마다 노드를 만들면 기억이 많아질수록 서로 이어지지 않는 잎만 늘어난다.

**설계에서 바꾼 점: `links` 표를 그대로 그리지 않는다.** 기억 뇌의 연결은 추가만 하는 기록이라, 어머님이 장소를 고치면 옛 장소 연결도 남는다(정정의 근거로 남겨야 한다). 그래서 **어떤 실체가 기억에 붙는지는 원본이 정하고, 그 실체가 무엇인지(이름, 별칭, 합치기, 관계)는 기억 뇌가 정한다.** 정정하면 그래프의 연결은 바로 옮겨 간다. 그래프를 따로 저장하지 않으니 원본이나 기억 뇌와 어긋날 수 없다.

**개인정보**
- 가족에게 가는 그래프는 공유된 기억과 그 실체뿐이다. 어머님 노드와 가족 연결은 어머님과 디렉터의 전체 그래프에만 있다(예전과 같다).
- 노드 이름은 기억 뇌의 가족용 보기와 같은 규칙을 따른다. 페이지 제목은 보여 주고, 대화에서 나온 별칭은 보여 주지 않는다.
- **검색:** 어머님과 디렉터는 대화에서 나온 별칭으로도 찾는다("우리 강아지" → 김지은). 가족 쪽 도구(`graph_search`, `level: 'kin'`)는 그 별칭으로 찾지 못한다.
- 별칭은 **말한 문장 안에 통째로 있어야** 맞는다. "우리"라는 말만으로 "우리 양반"(남편)이 잡히지 않는다. 구현 중 발견해 고쳤고 테스트로 묶었다.

**회상의 "증거".** Cypher 문자열 대신 실제로 찾은 경로를 보여 준다. 예: `memories/mem-haeundae-1988 ─took_place_at→ brain_pages[places/busan-haeundae] title = '부산 해운대'`, 별칭으로 찾았으면 `(as '영감')`. 필드 이름도 `cypher`에서 `query`로 바꿨다.

**GBrain 미러.** 그래프 저장소 안에 끼어 있던 미러를 `ctx.mirror`로 떼어 냈다(`server/graph/mirror.ts`). 동작은 같다. 저장된 기억과 가족 연결을 복사하고, 기억 뇌 페이지로 덮어쓰고, 이름으로 못 찾을 때 깊은 회상을 한다. 깊은 회상 결과는 그래프 대신 원본 기억에 맞춰 확인한다. 미러를 없애는 일은 P5다.

**측정 (기억 1,000개, 사람 200명, 장소 120곳, 페이지 1,329개)**

| | 시간 |
|---|---|
| 전체 그래프(노드 1,381, 연결 7,880) | 23ms (기억 뇌가 바뀐 직후 첫 계산 47ms) |
| 가족용 그래프(공유된 기억만) | 17ms |
| 기억 하나 저장/정정 시 화면에 보낼 변화 | 1ms 미만 |
| 키워드 회상 | 24~29ms |

**같이 고친 성능 문제 (P1에서 들어온 것).** 기억 뇌 저장소가 읽을 때마다 모든 페이지를 깊이 복사했다. 기억 1,000개에서 어머님 메시지 하나를 처리하는 데 438ms, 기억 하나 저장에 484ms, 처음부터 다시 만들기에 38초가 걸렸다. 다음처럼 바꿨다.
- 저장된 객체는 동결한다.
- 페이지는 얕은 복사로 돌려준다(별칭 배열만 새로).
- 근거와 연결은 동결된 원본을 그대로 돌려준다. 중첩된 값을 제자리에서 고치려 하면 조용히 어긋나지 않고 바로 오류가 난다.
- 정렬된 페이지 목록과 합치기 색인을 버전별로 캐시한다.

결과는 메시지 하나 98ms, 기억 저장 80~100ms, 다시 만들기 7.4초다. 남은 시간은 대부분 **답하기 전에 페이지를 다시 쓰는 일**이다. 설계(4장)대로 이 일을 답한 뒤 비동기로 옮기는 것은 P3에서 한다. 목표는 답하기 전 30ms 미만이다.

**검증**
- `server/graph/graph.test.ts`(8개):
  - 페이지 단위 노드, 별칭과 관계만 있던 사람의 합치기
  - 정정 시 연결 이동
  - 가족 그래프의 범위
  - 검색(장소·사람·별칭·본문·조사·초안 제외)
  - 가족 검색의 별칭 차단, 부분 단어 오탐
  - 기억 뇌가 비었을 때도 원본으로 동작
  - 영어
- `server/graph/gbrain.test.ts`(8개): 떼어 낸 미러가 가짜 GBrain 서버에서 전과 같이 동작한다.
- `npm test` 전체 통과: 단위 141개, 건너뜀 1개, 시나리오 확인 588개.
- 실제 브라우저 확인(`scripts/qa/graph-capture.ts`, 화면은 `docs/memory/shots-graph/`):
  - 디렉터 그래프: 노드 30, 연결 32. 어머님 노드와 가족 연결 5개.
  - 어머님 앨범 그래프.
  - 가족 패널: 공유된 기억 2개만. 어머님 노드도 가족 연결도 없다.
  - "영감이랑 해운대 갔던 거 기억나?": 박영수와 부산 해운대로 회상한다.

## 11. 남은 결정

1. **Postgres 호스팅**: Supabase, Cloud SQL, Neon 중에서 고른다. 기준은 한국 리전, pgvector, `pg_bigm` 지원 여부다.
2. **임베딩**: `gemini-embedding-001`을 768차원으로 쓸지(측정함), `gemini-embedding-2`로 갈지 정한다. 모델을 바꾸면 전체를 다시 임베딩해야 하므로 `model` 컬럼으로 판을 관리한다.
3. **LLM 데이터 범위**: 어르신과 가족의 국외 이전 동의를 어떤 문구와 화면으로 받을지 정한다.
