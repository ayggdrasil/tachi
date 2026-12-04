# 타치 Tachi

**어르신의 기억을 지키고, 가족을 다시 잇는 AI 동반자.**
An AI companion that turns a senior's old photos and stories into a living memory graph — and brings the family back around those memories.

## 타치 메신저 · Tachi Messenger (세 칸 화면, 큰 글씨)

<http://localhost:4100/m>에서 열려요. 넓은 화면은 **대화 목록 | 대화 | 정보** 세 칸이고, 휴대폰은 한 칸에서 화면이 옆으로 밀려 들어와요. 글씨는 처음부터 커요(메시지 18px, 어머님은 21px). 버튼은 꼭 필요한 것만 남겼어요. 세 사람이 동시에 대화하는 데모는 [/m/stage](http://localhost:4100/m/stage)예요.

- **세 가지 대화**
  - **노인:타치**: 어머님과 타치의 1:1
  - **그룹:타치(여럿)**: 가족방이에요. 타치의 메시지에 답장하면 타치가 대답해요
  - **그룹원:타치**: 가족 한 명마다 따로 있는 타치 방이에요. 어머님 소식(공개된 것만), 가족방 요약, `/전달` 대신 전하기, 알림을 도와줘요
- **텔레그램처럼**
  - 보내면 바로 말풍선이 떠요 (🕓 → ✓ → ✓✓)
  - 기기 캐시로 앱을 바로 열어요
  - 긴 대화는 위로 올리면 이전 메시지를 이어서 불러와요
  - 답장, 수정, 삭제, 반응(❤️), 검색(목록 전체, 대화 안), 입력 중·접속 상태, 고정, 단축키(⌘K, Alt+↑↓)
- **정보 칸**: 헤더의 이름을 누르면 열려요. 대화 설명, 멤버와 접속 상태, 주고받은 사진, 맨 위에 고정
- **메뉴 하나**: ☰ 안에 글씨 크기(크게 / 아주 크게)와 새 대화가 있어요. 대화는 목록에서 ⌘/Shift+클릭하면 새 창으로 떠요
- **측정** (로컬 Chromium)

| 측정 | 결과 |
|---|---|
| 보내기 → 서버 확인 | p95 3 ms |
| Enter → 말풍선 | 18 ms |
| 대화 전환 | 14 ms |
| 300개짜리 대화 열기 | 6 ms |
| 캐시로 다시 열기 | 334 ms |

설계와 텔레그램 비교표는 [docs/messenger/DESIGN.md](docs/messenger/DESIGN.md)에 있어요. 화면 디자인 v2(사람별 색, 타치의 답 키보드와 카드 버튼, 대화 안 검색, 추억 낙서 벽지)는 [docs/messenger/UI-V2.md](docs/messenger/UI-V2.md)에 있어요. 화면 구조 v3(세 칸, 큰 글씨, 줄인 버튼)는 [docs/messenger/UI-V3.md](docs/messenger/UI-V3.md)에 있어요. 화면 배치는 Telegram Web A를 참고만 했고, 코드는 모두 새로 써서 MIT 그대로예요.

## 기억 뇌 · Memory Brain (GBrain 구조)

<http://localhost:4100/brain>에서 열려요. 어머님 삶의 사람·장소·시절·일·기억이 한 장씩 페이지가 돼요. 구조는 [GBrain](https://github.com/garrytan/gbrain)을 따라요.

- **한 페이지, 두 부분**: 위는 근거가 들어올 때마다 **다시 쓰는 요약**이에요(줄마다 근거 번호). 아래는 **추가만 되는 근거 기록**이에요(`- **날짜** | 출처 — 요약 “어머님 말”`).
- **타치가 기억하는 방식**
  - 어머님 메시지마다 사람·장소·연도·주장·정정을 찾아요.
  - 새로 만들기 전에 뇌에서 먼저 찾아요. '영감'·'그이'·'영수 씨'는 모두 박영수예요.
  - 근거를 쌓고 요약을 다시 써요. 타치는 답하기 전에 이 뇌를 봐요.
- **바뀐 말**
  - 지나가는 말("1987년이었나")은 덮어쓰지 않고 부드러운 질문이 돼요.
  - "아니, 그게 1986년이었어"라고 하시면 기억 자체가 고쳐지고, "앞서 1988년이라고도 하셨어요"가 남아요.
- **부드러운 질문 하나**: 빈 시기·장소·관계는 6시간에 한 번까지, 같은 질문은 3일 안에 다시 묻지 않아요.
- **밤마다 정리**: 중복을 합치고, 놓친 연결과 반복 주제를 찾고, 보고서 페이지를 써요.
- **가족**
  - 어머님이 공유한 기억만으로 다시 만든 화면을 봐요.
  - 어머님과 타치의 대화, 비공개 기억, 건강은 들어가지 않아요.
  - "아빠는 어떤 분이었어?"도 이 화면 기준으로 답해요.
- **측정**: 메시지 반영 p50 15 ms, 열린 화면 갱신 27 ms.

설계는 [docs/memory/DESIGN.md](docs/memory/DESIGN.md)에 있어요.

## 타치 추억책: 첫 시장 · Memory Book (the bootstrapping product)

타치의 첫 시장은 **부모님의 칠순·팔순을 앞둔 40~50대 자녀**예요.

- **어떻게 만드나요.** 타치가 6주 동안 부모님께 질문을 하나씩 드리고, 부모님은 말로 대답해요. 형제자매는 질문·사진·편지를 보태요. 가족이 원고를 확정하면 하드커버 책으로 기념일 전에 보내 드려요.
- **가격.** 14.9만 / 24.9만 / 34.9만 원.
- **문서.** 왜 이 시장인지, 90일 계획과 지표는 [docs/market/BEACHHEAD.md](docs/market/BEACHHEAD.md)에, 워크플로우 상세 설계(상태 기계, 일정, 인터뷰 엔진, 사실 검증, 알림, 결제, 보안, 운영 런북)는 [docs/market/DESIGN.md](docs/market/DESIGN.md)에 있어요.

Tachi's first market is Korean adult children (40–50s) buying a parent's 70th/80th-birthday life-story book. The family room, senior interview app, print-ready book, payments, scheduler and ops console are all in this repo, and the docs above are in Korean.

```bash
npm run demo
```

| 화면 | 주소 |
|---|---|
| 랜딩 · 주문 | <http://localhost:4100/book> |
| 가족 추억책 방 | `/b/<링크>`: 주문하면 받아요 |
| 부모님 인터뷰 | `/s/<링크>`: 추억책 방에서 보내요 |
| 운영 콘솔 | `/ops?key=<키>`: 키는 터미널에 나와요. `TACHI_BOOK_OPS_KEY`로 고정할 수 있어요 |

- 계좌이체 정보는 `TACHI_BOOK_BANK="은행|계좌|예금주"`로 설정해요.
- 카드 결제는 `TOSS_CLIENT_KEY`와 `TOSS_SECRET_KEY`를 넣으면 열려요.
- 알림은 기본이 수동(운영 콘솔에서 복사해 보내기)이고, `TACHI_BOOK_NOTIFY=webhook`과 `TACHI_BOOK_WEBHOOK_URL`로 자동 발송할 수 있어요.
- 고객 데이터는 `data/book.db`에 따로 저장돼요. 데모 초기화가 건드리지 않아요.
- 화면 캡처는 `npm run qa:book`으로 다시 찍을 수 있어요 (예시: [docs/market/shots](docs/market/shots)).

<a id="for-judges"></a>
## 심사위원 안내 · For judges

### 한국어: 내 API 키로 실제 LLM 써 보기 (3분)

준비물: [Node.js](https://nodejs.org) 20.12 이상. Gemini(기본), Anthropic, OpenAI 중 하나의 API 키가 있으면 실제 LLM으로, 없으면 오프라인 데모로 동작합니다.

```bash
git clone https://github.com/ayggdrasil/tachi.git && cd tachi
```

```bash
npm install
```

```bash
npm run demo
```

1. 브라우저에서 <http://localhost:4100> 을 엽니다.
2. 맨 위 **AI 모델** 카드에서 **Google Gemini**, **Anthropic (Claude)**, **OpenAI (ChatGPT)** 중 하나를 고릅니다. API 키를 붙여넣고 **연결**을 누르세요. 키가 `AIza`로 시작하면 Gemini가, `sk-ant-`로 시작하면 Anthropic이 자동으로 선택돼요.
3. 타치가 아주 짧은 시험 요청을 한 번 보냅니다. 성공하면 카드에 **✓ 모델 이름 · 응답 시간**이 뜨고, 그 뒤 모든 대화는 실제 LLM이 답해요. 키가 틀렸거나, 크레딧이 없거나, 계정이 모델을 쓸 수 없으면 그 자리에서 이유를 알려주고 원래 상태를 그대로 둬요.
4. 써 보기: **어머니 김순자**로 들어가 말을 걸거나 옛 사진을 올려 보세요. 가족 쪽 화면은 **딸 김지은**, 90초 데모 시나리오는 **디렉터**에서 볼 수 있어요.

- **한국어로 바꾸기:** 앱은 영어가 기본이에요. 첫 화면에서 **Soonja Kim**(어머니)으로 들어가 아래 탭 **Settings → Language → 한국어**를 누르세요. 디렉터 화면의 **Language**로도 바꿀 수 있어요. 바꾸면 데모 데이터가 한국어로 다시 시작되고, 타치도 한국어로 대화해요. 주소 뒤에 붙이는 `?lang=ko`는 첫 화면 글자만 바꿔요.
- **이 컴퓨터에 기억하기**(기본으로 켜짐): 키를 프로젝트 폴더의 `.env`에 저장해서 서버를 재시작해도 유지돼요. `.env`는 git에 올라가지 않고 본인 계정만 읽을 수 있어요. 키는 고른 제공사로만 전송돼요. **연결 해제**를 누르면 지워져요.
- 키가 없으면 오프라인 **데모 브레인**으로 모든 화면이 동작해요. 정해진 답만 하고, 답변에 ‘기본 응답’ 표시가 붙어요. 키 발급: [console.anthropic.com](https://console.anthropic.com/settings/keys) · [platform.openai.com](https://platform.openai.com/api-keys)
- 키 카드는 서버를 실행한 컴퓨터의 브라우저에서만 보여요. 같은 Wi-Fi의 휴대폰, 터널, 다른 웹사이트에서는 키를 보거나 바꿀 수 없어요.
- 파일로 넣고 싶다면 프로젝트 폴더에 `.env` 파일을 만들어 `ANTHROPIC_API_KEY=...` 또는 `OPENAI_API_KEY=...` 를 적고 `npm run demo`를 다시 실행해도 돼요.

### English: use a real LLM with your own API key (3 minutes)

Needs [Node.js](https://nodejs.org) 20.12 or newer. With a Gemini (default), Anthropic or OpenAI API key Tachi runs on a real LLM; without one it runs the offline demo.

Run the same three commands as above (`git clone …`, `npm install`, `npm run demo`), then:

1. Open <http://localhost:4100>. The first card is **AI model**.
2. Pick **Google Gemini**, **Anthropic (Claude)** or **OpenAI (ChatGPT)**, paste your API key, press **Connect**. A key starting with `AIza` picks Gemini automatically, and `sk-ant-` picks Anthropic.
3. Tachi sends one tiny test request. On success the card shows **✓ model · latency**, and every chat after that is answered by the real model. A wrong key, an account without credit or a model the account can't use is reported right there, and the app stays on what was working.
4. Try it: sign in as **Mom** (the senior app) and chat or share an old photo. The family side is the **daughter**; the 90-second scripted demo runs in **Director**.

- **Korean:** the app speaks English by default. Switch in the senior app (**Settings → Language → 한국어**) or the Director console; the demo re-seeds in Korean.
- **Remember on this computer** (on by default) saves the key to `.env` in the project folder, so it survives restarts. `.env` is git-ignored and owner-only, and the key is only ever sent to the provider you picked. **Disconnect** removes it again.
- No key? Everything still runs on the offline **demo brain** (scripted replies, marked “Basic reply”). Get a key at [console.anthropic.com](https://console.anthropic.com/settings/keys) or [platform.openai.com](https://platform.openai.com/api-keys).
- The key card only appears in a browser on the machine running the server. Phones on the same Wi-Fi, tunnels and other websites can't read or change the key.
- Prefer a file? Create `.env` in the project folder with `ANTHROPIC_API_KEY=...` or `OPENAI_API_KEY=...` and run `npm run demo` again.

- 📷 → 💬 → 🕸 **Photo interview → memory graph.** The senior shares an old photo; Tachi asks short, warm questions (언제? 어디? 누구와? 기억나는 일?) and stores place, era, people, event, emotions and keywords in the **memory brain**; the memory graph is drawn from it (one node per person, place and era, her nicknames folded in).
- 🔎 **Keyword recall.** Later, one word (“불국사”) is enough — Tachi walks the graph and brings the memory back with the photo and the matching path (the brain page and link that answered are shown).
- 🔒 **Privacy by category.** 건강 / 추억 / 일상 / 기분 / 여행 — each 가족 공개 or 나만 보기, enforced in server code (not just the prompt).
- ☀️ **Proactive check-ins.** Tachi starts conversations a few times a day (09:00, 14:00, 19:30) from past memories or asks for a new photo, and **reports to the family room** when and what they talked about (private topics masked).
- 💌 **Share to family.** After a memory is saved: “가족에게 공유할까요?” → an emotional summary card lands in the family room.
- 🧳 **Memory-based trips.** Tachi suggests a nearby trip tied to the memory; on “좋아” it builds a senior-friendly itinerary.
- 👨‍👩‍👧 **Family rooms.** Create rooms, invite from a (virtual) phonebook, ask Tachi about mom's public health info, turn a gathering idea into a **collaborative artifact**, and let Tachi **coordinate the date in side chats** with each member.
- 🔁 **Swappable LLMs.** Claude Sonnet 5.5 · Claude Haiku 5.5 · ChatGPT Terra · ChatGPT Luna — switch live; an offline **demo brain** keeps everything working without keys.
- 🤖 **Demo-ready.** AI family bots chime in with 1–2 lines; a Director console runs the 90-second script; real phones can join over LAN.
- 🧠 **LLM-driven 1:1 with the senior.** With a live model, the senior's own chat is a real conversation: Tachi answers questions about memories it doesn't have yet, asks one gentle question at a time, and **pushes the new memory into the DB + graph once the story is complete** (never on the first sentence; private until she agrees to share).
- 🌏 **English by default, Korean on demand.** Switch in the senior app (**Settings → Language**) or the Director console; the demo re-seeds in that language. (`?lang=ko` only translates the landing page.)
- 🗂 **Room switcher + 1:1 chats.** Jump between rooms from a menu; tap any family member (or their name in a chat) to open a person-to-person side chat. AI-bot relatives answer in character.
- 🗺 **Trip story cards.** When the senior shares a trip, the family room gets a travel-story card (the memory it grew from, highlights and the date); the day-by-day plan unfolds on tap.

**Live demo:** <https://sb-4ytb6h9dessx.vercel.run> (Director console: `/demo?key=…`, ask the team for the key).

## Quick start

```bash
npm install
```

```bash
npm run demo
```

Open <http://localhost:4100/demo> for the Director console (or <http://localhost:4100/> to pick a role).
Development with hot reload: `npm run dev` → <http://localhost:5173>.

### Database

Nothing to install: Tachi runs an embedded PostgreSQL (PGLite) under `data/pg`. For production, point it at a managed Postgres (14+, with the `pg_trgm` extension):

```bash
DATABASE_URL=postgres://user:pass@host:5432/tachi   # default: PGLite under data/pg
TACHI_HOUSEHOLD_ID=kim-family                       # the household this process owns (default: default)
TACHI_PG_POOL=8                                     # connection pool size
```

Migrations run at boot. A second process for the same household is refused (Postgres advisory lock). `Ctrl-C` / `SIGTERM` saves every pending write before exiting.

### Meaning search and the LLM passes (with a Gemini key)

- **Recall by meaning.** Memories and brain pages are embedded in the background (`gemini-embedding-001`, 768 dims, int8 in Postgres, searched in memory). Recall fuses names, the pages her sentence resolves to, time phrases and meaning; the embedding call is made only when names do not settle it. “차가운 바다 기억나?” finds the 해운대 summer.
- **After the reply** Gemini Flash adds what the rules missed in her message (kept only when its quote is her exact words) and writes a short telling of each changed page (every sentence cites its evidence; family get one written from family-visible evidence only). Health sentences are never sent.
- Off without a key, on the demo brain, or with `TACHI_EMBEDDINGS=off`. See [docs/memory/ARCHITECTURE.md §10.3](docs/memory/ARCHITECTURE.md).

### Privacy enforced by the database

- Every piece of evidence, link and vector carries a scope (`senior_only`, `memory:<id>`, `household`). Row-level security keeps each household's rows to itself; the server runs as `tachi_app`, and everything the family sees is read as `tachi_family`, a role that can read four projection views and no table at all.
- **Real deletion.** “이 기억 지우기” in her album, or “해운대 기억 지워줘” (asked once): the record, photo, cards, report rows, session logs, brain evidence, pages only it knew, narrative sentences citing it, vectors and the mirror page all go. “그 얘기는 잊어줘” forgets what her last message taught, and her words. `/api/audit?key=<director key>` lists who deleted what, with ids and counts only. See [§10.4](docs/memory/ARCHITECTURE.md).

### Real LLMs (optional)

**Gemini is the default model.** With `GEMINI_API_KEY` set, Tachi runs on **Gemini Flash** (Gemini Pro is one click away in the Director console). Easiest: paste a key in the **AI model** card on <http://localhost:4100> (see [For judges](#for-judges)). Or copy `.env.example` to `.env` (gitignored) and fill it in:

```bash
GEMINI_API_KEY=AIza...                   # https://aistudio.google.com/apikey
ANTHROPIC_API_KEY=sk-ant-...             # optional
OPENAI_API_KEY=sk-...                    # optional
# optional overrides
TACHI_DEFAULT_MODEL=gemini-flash         # gemini-flash | gemini-pro | claude-sonnet | claude-haiku | gpt-terra | gpt-luna | demo
TACHI_MODEL_GEMINI_FLASH=gemini-flash-latest
TACHI_MODEL_GEMINI_PRO=gemini-pro-latest
TACHI_MODEL_CLAUDE_SONNET=claude-sonnet-5-5
TACHI_MODEL_CLAUDE_HAIKU=claude-haiku-5-5
TACHI_MODEL_GPT_TERRA=gpt-6.1-terra
TACHI_MODEL_GPT_LUNA=gpt-6-luna
```

Gemini goes through Google's OpenAI-compatible endpoint (`generativelanguage.googleapis.com/v1beta/openai`, `Authorization: Bearer <key>`):

- **Thinking.** Flash runs with `reasoning_effort: "none"`. Pro, which only runs with thinking, uses `"low"`.
- **Tool calls.** Tool-calling turns echo Gemini's thought signatures back unchanged.
- **Timing.** A two-sentence Korean reply takes about 5 s, so the per-call deadline is 15 s for Gemini. Measured over the whole Director script: p50 5.6 s, p90 8.5 s, and no reply fell back to the demo brain.

Claude requests use `output_config.effort: "low"` for short, fast replies (Sonnet 5.5 also opts into server-side refusal fallback); OpenAI requests use `reasoning_effort: "low"`.

**Behind an HTTPS proxy?** Node's built-in `fetch` ignores `HTTPS_PROXY` unless `NODE_USE_ENV_PROXY=1`. `npm start`, `npm run demo` and `npm run dev` set it. If you start `server/index.ts` some other way, set it yourself; the server warns at boot when it is missing.

**No `.env` access (e.g. the hosted demo)?** Open the Director console → **Model → API key**, choose Gemini, OpenAI or Anthropic, paste a key and press **Connect**. The key is tested first; a rejected key never replaces a working one. By default it is kept in server memory only (never logged or sent to other clients) and disappears on restart. Tick **Save on this server (.env)** to keep it across restarts. **Remove** forgets it (memory and `.env`) and switches back to the demo brain.

Without keys Tachi runs on the deterministic **demo brain** (the UI marks those replies as “Basic reply” (기본 응답)). If a live call fails or times out mid-demo, that single reply falls back automatically.

### GBrain memory mirror (optional)

[GBrain](https://github.com/garrytan/gbrain) can sit next to Tachi as a **second memory store with deep recall**. The memory brain stays the source of truth (live graph, recall proof, every demo step); GBrain gets a write-through copy and answers only when the graph finds nothing by name:

- **Write-through.** Every saved memory becomes a page `tachi/memories/<id>`; people, places, eras, events, emotions and topics become pages under `tachi/people/`, `tachi/places/`, …, joined by typed links (`attended` for people in a memory, `mentions` + the Tachi relation as context for the rest, `relates_to` for family). Writes are queued in the background and never slow down or fail a Tachi flow.
- **Deep recall.** “차가운 바다 기억나?” has no graph node by that name, so Tachi asks GBrain (`query`, memory pages only), maps the hit back to its own memory and shows the usual recall card, marked **GBrain 깊은 회상** with the GBrain query in place of the brain lookup. With a live model, the LLM senior agent gets the same fallback when it gathers candidate memories for a turn.
- **Reset.** Demo reset soft-deletes everything under `tachi/` (restorable for 72 h in GBrain) and the re-seed is mirrored again.
- **Memory brain pages.** With the [memory brain](docs/memory/DESIGN.md) on, the same slugs hold its richer pages in GBrain's own format (frontmatter, compiled truth, `---`, an append-only timeline), with typed links mapped to declared types (`partner_of` for her husband, `attended`, `discusses`, `supersedes`, `redirects_to`). These pages include her own words from conversation (never health), so keep the brain local and dedicated to Tachi.

GBrain needs [Bun](https://bun.sh) ≥ 1.4.4 and runs as its own process. Use a **dedicated brain** for Tachi (not the one your coding agent uses), and create the token before starting the server (a running PGLite server locks the brain):

```bash
bun install -g github:garrytan/gbrain#stable
```

```bash
GBRAIN_HOME=~/tachi-brain gbrain init --pglite --no-embedding
```

```bash
GBRAIN_HOME=~/tachi-brain gbrain auth create tachi --scopes read,write
```

```bash
GBRAIN_HOME=~/tachi-brain gbrain serve --http --port 3131
```

Then add to `.env`:

```bash
TACHI_GBRAIN_URL=http://127.0.0.1:3131/mcp
TACHI_GBRAIN_TOKEN=gbrain_...           # from `gbrain auth create`
# optional
TACHI_GBRAIN_PREFIX=tachi               # page subtree Tachi owns (reset deletes only this)
TACHI_GBRAIN_TIMEOUT_MS=3000            # deep-recall deadline; on any error recall just says it hasn't heard that story
```

`npm run gbrain:check` verifies a running brain end to end (mirror, typed links, graph recall vs. GBrain recall, cleanup) under a throwaway prefix. `/api/status` reports `memoryMirror` health (state + queued writes; error details only in the server log). If an existing database is started with GBrain for the first time, its memories are copied over once.

Things to know:

- **Privacy stays in Tachi.** GBrain has no notion of 가족 공개 / 나만 보기, so Tachi never hands it the decision: only the server holds the token, pages carry no visibility flag and no photo URL (uploaded photos are capability URLs), health data is never mirrored, and every GBrain hit is re-checked against Tachi's own memories before it is shown. Deep recall is used only in the senior's own room.
- **Data leaving the machine.** A keyless brain (`--no-embedding`) keeps everything local. If you configure embedding, reranking or synthesis providers in GBrain, they receive memory text.
- **Korean search.** Without embeddings GBrain matches Korean by keyword (its CJK path; no particle stemming), so it adds recall over summaries and full story text. Real meaning-based recall (“바닷가” → 해운대) needs an embedding provider in GBrain.

## The 90-second demo

Start the server (`npm run demo`) — the banner prints the **Director URL with its key** (e.g. `http://localhost:4100/demo?key=x7Kp2a`). The key is generated at boot unless you set `TACHI_DIRECTOR_KEY`; opening `/` on the presenter laptop also offers the Director link. The stage shows two phones (어머니 · 시니어 앱, 딸 지은 · 가족방) and a third slot that switches automatically between the memory-graph proof panel and 민준's side chat.

Press **처음부터 재생** (resets the demo), then **자동 진행** — or step manually with **→ / Space**. Each step waits for its real result before advancing; offline the whole script takes ≈ 65–70 s.

| # | Step | What to point out |
|---|---|---|
| 1 | 타치가 먼저 말 걸기 (09:00) | Proactive greeting from a past memory (해운대 1988) |
| 2 | 옛 사진 올리기 (14:10) | Photo → interview starts |
| 3–5 | 답: 언제·어디 / 누구와 / 기억나는 일 | One question at a time → memory card + new graph nodes |
| 6 | 가족에게 공유 | Consent first — emotional summary lands in the family room; bots react |
| 7 | 가족: 하린 초대 | Invite from the virtual phonebook; 하린 joins and greets |
| 8 | 키워드로 회상 (14:20) | “불국사” alone brings the memory back (graph path + brain lookup in the proof panel) |
| 9 | 여행 제안 수락 | Trip from the memory → senior-friendly itinerary |
| 10 | 가족: 건강 질문 (19:40) | Answers only from what mom made public |
| 11 | 가족: 비공개 질문 | Private daily talk is politely refused |
| 12 | 가족: 모임 제안 | Gathering artifact everyone can edit |
| 13 | 가족: 시간 잡기 | Side chats with each member → date confirmed |
| 14 | 모델 교체 → 다시 질문 | Live switch to another available model (skipped honestly without keys) |
| 15 | 오늘의 리포트 (21:00) | “오늘 09:00, 14:10, 14:20에 어머님과 대화했어요” |

Rail extras: model switch with live health check (✓ latency / ✕), 먼저 말 걸기 (아침/추억/저녁/사진 요청), 리포트 보내기, 일정 확정하기, 가족 봇 on/off, stage theme (light by default), 데모 시각, 처음부터 재생.

### Running on stage — checklist

- `npm install` and `npm run demo` **before** you go on stage (first build ~10 s). Restart after every `git pull`.
- Keys in `.env` (Node ≥ 20.12 loads it natively; older Node uses a built-in parser with a warning).
- Rehearse once with the real model you'll present on; the Director's model row shows ✓ + latency after a health check.
- Slow venue Wi-Fi? `TACHI_LLM_TIMEOUT_MS=5000` (default 7000) — any reply that misses the deadline is answered by the offline brain and labelled “Basic reply”; after two failures the provider is skipped for a minute.
- Optional access control: `TACHI_DIRECTOR_KEY=...` (fixed Director key), `TACHI_SENIOR_KEY=...` (open the senior app with `?key=`). Without a senior key the persona picker is open — fine for a demo, not for real users.
- `TACHI_LOG_TIMING=1` prints one line per Tachi reply (`model`, `source`, `ms`) for rehearsal timing.

### Multiple devices (type it yourself)

The server listens on your LAN. The Director rail and the landing page show a **QR code**; scan it on any phone on the same Wi‑Fi, choose a role (어머니 / 지은 / 민준 / 수연 / 하린) and type live. A persona claimed by a real device stops being a bot. Not on the same network? Tunnel port 4100 (e.g. `cloudflared tunnel --url http://localhost:4100`).

Replace `demo/photos/*.jpg` with your own family's old photos for the most moving demo (keep the file names, or pick any photo from the senior app).

## Tool-calling loop (도구 호출 루프)

With a live key, tool-shaped requests run an agent loop (`server/brain/toolLoop.ts`; main's senior LLM agent lives in `server/brain/agent.ts`): the model plans, calls tools, sees the results, then a final self-check turn verifies the answer against the goal before Tachi replies. Max 6 model turns, per-call and total deadlines (`TACHI_AGENT_STEP_TIMEOUT_MS`, default 12000; `TACHI_AGENT_DEADLINE_MS`, default 25000). `TACHI_LOG_AGENT=1` prints every step.

- **Tools** (`server/tools/`): `graph_search` (memory graph; family calls see shared memories only), `transit_route` / `map_search` (gazetteer + haversine, senior-paced estimates, no network), `reminder_create` / `reminder_list` (delivered in mom's chat by the proactive ticker on the demo clock). Inputs are schema-validated; privacy is enforced inside each tool.
- **Routing** (`server/orchestrator/agentic.ts`): senior reminders / routes / places and family route / place / reminder / memory questions. With a live model, the tool loop runs first for tool-shaped senior requests and otherwise falls through to the senior LLM agent (`seniorAgent.ts`). Health and mood questions keep the existing privacy-checked answer.
- **Safety net**: any failure, timeout, refusal, invalid output, or an answer naming private data falls back to the existing state machine unchanged. The offline demo brain only handles a few deterministic shapes (e.g. "내일 아침 8시에 혈압약 먹으라고 알려줘", "불국사 가는 길 알려줘", "불국사 근처에 가볼 만한 곳 있어?"); the 90-second script is unaffected. Answers show a small "타치가 확인한 것" line.

## Architecture

```
web (Vite + React 19)                     server (Node + tsx)
 /senior  senior app (large type)  ◀──▶  Socket.IO  ── orchestrator (flows: interview, share, recall,
 /family  family rooms + artifact          REST        trip, family Q&A, gathering, scheduling,
 /demo    director console                             proactive + report, bots, rooms, privacy)
 /        role picker + LAN QR                           │            │
                                                         ▼            ▼
                                             brain (LLM providers   memory brain + graph
                                             + demo heuristics)     (pages, evidence, links)
                                                         │
                                                  PostgreSQL (PGLite locally): users, rooms,
                                                  messages, memories, memory brain, health…
```

- `shared/types.ts` — single contract for domain types and socket events.
- `server/brain/` — Gemini (OpenAI-compatible endpoint), Anthropic Messages API & OpenAI Chat Completions via `fetch`, runtime model switching, Korean prompts, offline heuristics with identical return types.
- `server/db/` — PostgreSQL store: PGLite (embedded, `data/pg`) by default, a managed Postgres with `DATABASE_URL`. One process owns a household (advisory lock) and serves reads from its in-memory working set; writes go to Postgres in order through a write-behind queue and are flushed on shutdown. An old `data/tachi.db` is imported once. See [docs/memory/ARCHITECTURE.md §10.1](docs/memory/ARCHITECTURE.md).
- `server/memory/graph.ts` — the memory graph as a view of the memory brain: one node per brain page (`Memory, Person, Place, Era, Event, Topic` + `Emotion` facets), edges `APPEARS_IN, TAKEN_AT, IN_ERA, ABOUT, EVOKES, MENTIONS` from each saved memory and `FAMILY_OF` from the brain. Nothing is stored, so it never drifts from the record. See [docs/memory/ARCHITECTURE.md §10.2](docs/memory/ARCHITECTURE.md).
- `server/graph/mirror.ts` — the optional GBrain mirror (`ctx.mirror`).
- `server/graph/gbrain.ts` — optional GBrain mirror: MCP client for `gbrain serve --http`, Memory → pages + typed links, background write queue, deep recall (see [GBrain memory mirror](#gbrain-memory-mirror-optional)).
- Privacy is enforced where context is assembled (family Q&A, reports, bootstrap, socket fan-out).

## Scripts

| Command | What it does |
|---|---|
| `npm run demo` | Build the web app and serve everything on :4100 |
| `npm run dev` | Server (watch) + Vite dev server |
| `npm run reset` | Reset the household (Postgres) and graph to the demo seed |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit tests (brain, graph, providers) + flow, security, P0 and end-to-end smoke suites |
| `npx tsx server/scripts/smoke.ts` | End-to-end socket smoke test of the whole demo |
| `npm run gbrain:check` | Live check of the optional GBrain mirror against a running `gbrain serve --http` (needs `TACHI_GBRAIN_URL` / `TACHI_GBRAIN_TOKEN`) |
| `npm run qa:capture` | Rehearse the whole script against a running server (`BASE`, `TACHI_DIRECTOR_KEY`), print per-step seconds, capture phone screenshots, assert primary actions are above the fold (needs `playwright`) |
| `npm run qa:review` | Send source + screenshots to GPT‑6.1 Sol (reasoning `xhigh`, background mode) for a structured review → `docs/reviews/` |
| `npm run design:detect` | impeccable anti-pattern detector over the web source |

Design: achromatic “graphite ink on warm paper” system (see `docs/design-reference.md`), adapted for seniors (20px body, 56px controls).
