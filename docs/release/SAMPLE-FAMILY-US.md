# 새 샘플 가족: Hayes 가족 (미국 오리건)

> 웹 버전의 영어 기본 샘플이다. 팩 id는 `us-hayes`. 지금 영어판의 "Soonja Kim"(한국 가족을 영어로 옮긴 것)을 대신한다.
> 한국 김순자 가족은 `kr-kim` 팩으로 **그대로** 둔다. 한국어 테스트는 회귀 안전망이다.
> 사람, 장소 설명, 대사는 모두 허구다. 실존 인물을 닮게 만들지 않는다.
> 기능마다 한국 팩에 대응하는 장면이 하나씩 있다. 오른쪽 열이 그 대응이다.

## 1. 원칙

- **문화가 자연스러워야 한다.** 미국 태평양 북서부의 1960~90년대 생활이다. 휴가, 학교, 교회, 음식, 말투가 그 시대와 맞아야 한다.
- **고정관념 금지.** 가족 구성은 다양하되 설명하지 않는다. 그냥 그런 가족이다.
- **건강 정보는 일반적으로만 쓴다.** 약 이름은 "Blood pressure pill"처럼 쓰고 용량은 쓰지 않는다.
- **연락처는 가짜 번호만 쓴다.** 미국 허구용 대역 `555-0100`~`555-0199`만 쓴다. 집 주소는 동네 이름까지만 쓴다.
- **오프라인 데모 브레인이 모든 대사를 결정적으로 처리해야 한다.** 대사를 먼저 정하고, 영어 규칙과 휴리스틱을 거기에 맞춘다.
- **날짜와 시간은 미국식이다.** 시간대는 `America/Los_Angeles`. 화면은 "June 1968", "2:10 PM" 형식이다.

## 2. 사람 (앱 사용자)

나이는 2026년 기준이다. id는 팩 데이터다. 1단계에서 상수 id를 데이터로 바꾼 뒤에 쓴다.

| id | 이름 | 짧은 이름 | 관계 | 나이·사는 곳 | 성격과 말투 | 역할 태그 | 한국 팩 대응 |
|---|---|---|---|---|---|---|---|
| `eleanor` | Eleanor "Ellie" Hayes | Mom / Grandma | self | 79 (1947년 3월생). Portland, Sellwood 동네에서 혼자 산다. 전직 초등학교 도서관 사서. Astoria에서 자랐다 | 느긋하고 다정하다. 짧은 문장. "Oh, honey" 같은 말을 가끔 쓴다 | `senior` | 김순자 (mom) |
| `claire` | Claire Bennett | Claire | daughter | 49. Seattle. 응급실 간호사 | 다정하고 꼼꼼하다. 엄마 건강을 제일 챙긴다 | `caregiver`, `organizer` | 김지은 (jieun) |
| `danny` | Daniel "Danny" Hayes | Danny | son | 46. Boise, Idaho. 토목 기사 | 말수가 적고 실행력이 있다. 짧게 말한다. 운전과 예약을 자처한다 | `driver`, `booker` | 박민준 (minjun) |
| `priya` | Priya Hayes | Priya | daughter-in-law | 44. Boise. 행사 기획자 | 밝고 공손하다. 식당과 숙소를 잘 찾는다 | `planner` | 이수연 (suyeon) |
| `maya` | Maya Hayes | Maya | granddaughter | 16. Danny와 Priya의 딸 | 할머니 바라기. 짧고 발랄하다. "lol", "Grandma you're the best". 이모지는 쓰지 않는다 | `youngest` | 박하린 (harin) |

- 가족방 처음 구성원: eleanor, claire, danny, priya, tachi. **Maya는 처음에 없다**(초대 장면용).
- 세상을 떠난 남편: **Walter "Walt" Hayes** (1942–2018). 고등학교 목공 선생님이었다. 가족 피크닉 테이블(1979)과 Maya의 인형 집을 직접 만들었다.
  - 그분이 부르는 말: "Walt", "my husband", "your dad"(자녀에게), "your grandpa"(손주에게), "my late husband".
  - 한국 팩 대응: 박영수, '영감'·'그이'·'영수 씨'.

## 3. 연락처 (어르신의 전화번호부)

| id | 이름 | 관계 | 전화 | 계정 |
|---|---|---|---|---|
| `c-claire` | Claire Bennett | daughter | (206) 555-0142 | claire |
| `c-danny` | Danny Hayes | son | (208) 555-0117 | danny |
| `c-priya` | Priya Hayes | daughter-in-law | (208) 555-0163 | priya |
| `c-maya` | Maya Hayes | granddaughter | (208) 555-0188 | maya |
| `c-leo` | Leo Bennett | grandson (Claire의 아들, 22) | (206) 555-0129 | 없음 |
| `c-ruth` | Ruth Lindqvist | younger sister (Astoria) | (503) 555-0151 | 없음 |
| `c-tom` | Tom Lindqvist | nephew | (503) 555-0174 | 없음 |
| `c-peggy` | Margaret "Peggy" O'Neill | friend (독서 모임) | (503) 555-0106 | 없음 |
| `c-dolores` | Dolores Ruiz | friend (독서 모임) | (503) 555-0193 | 없음 |
| `c-mark` | Mark Bennett | son-in-law | (206) 555-0135 | 없음 |
| `c-clinic` | Dr. Anita Shah, Sellwood Family Medicine | doctor | (503) 555-0110 | 없음 |
| `c-center` | Sellwood Community Center (노인 점심 모임) | neighbors | (503) 555-0122 | 없음 |

- 가족 관계(kin)로 치는 관계: self, daughter, son, daughter-in-law, son-in-law, granddaughter, grandson, younger sister, nephew. 친구, 의사, 이웃은 kin이 아니다(건강·기억 세부를 받지 못한다).

## 4. 처음부터 있는 기억 3개

| id | 제목 | 공개 | 사진 | 한국 팩 대응 |
|---|---|---|---|---|
| `mem-wedding-1968` | June 1968, our wedding in Astoria | **private** (비공개 사진) | `wedding-1968.jpg` | 1976 명동성당 결혼식 (private) |
| `mem-cannon-beach-1986` | Summer 1986, family vacation at Cannon Beach | family (공유됨) | `cannon-beach-1986.jpg` | 1988 해운대 피서 (family) |
| `mem-graduation-1999` | June 1999, Claire's nursing school graduation | family (공유됨) | `graduation-1999.jpg` | 1999 지은이 졸업식 (family) |

이야기(story)의 뼈대다. 문장은 팩 담당이 다듬는다.

- **결혼식 (1968, Astoria, private)**
  - 언덕 위 작은 루터교회. 엄마에게 빌린 레이스 베일.
  - Walt의 손이 떨려서 반지를 떨어뜨릴 뻔했다.
  - 나올 때 마침 비가 그쳤다.
  - 사람: Walt (husband). 감정: excitement, happiness. 태그: lace veil, rain, ring.
- **Cannon Beach (1986 여름, family)**
  - Haystack Rock 앞에서 연을 날렸다. 바닷물이 생각보다 차가워서 Claire는 발만 담갔다.
  - Danny는 솔트워터 태피를 더 달라고 울다가 모닥불 옆 아빠 어깨에서 잠들었다.
  - 사람: Walt, Claire (daughter), Danny (son). 감정: joy, nostalgia. 태그: kite, saltwater taffy, bonfire.
  - 한국 팩의 "차가운 바다, 수박, 아빠 무릎에서 잠듦"에 대응한다.
- **졸업식 (1999년 6월, Seattle, University of Washington, family)**
  - 간호대 졸업(pinning ceremony). 흰 가운을 입은 딸이 대견했다.
  - 그분은 자기 엄마의 손목시계를 건넸다. "환자들한테 늘 제시간에 가라고."
  - Walt가 울었다.
  - 사람: Claire, Walt. 감정: pride. 태그: wristwatch, white coat.

## 5. 데모 중에 새로 생기는 기억 (사진 올리기 장면)

- 사진 `crater-lake-1984.jpg`. 한국 팩의 1984 경주 불국사에 대응한다.
- 대답 대사(오프라인 데모 브레인이 모두 뽑아야 한다):
  1. 언제·어디: `It was the summer of 1984. We drove down to Crater Lake as a family.`
  2. 누구와: `Walt, Claire and Danny. The four of us in the old station wagon.`
  3. 기억나는 일: `There was still snow in July, and Danny threw a snowball right at his dad. The water was the bluest blue I've ever seen.`
- 저장된 카드: 장소 Crater Lake, Oregon · 1984 여름 · Walt, Claire, Danny · joy, nostalgia.
- 공유 대답: `Yes, send it to the kids.`
- 회상 한 단어: `Crater Lake`
- 여행 제안: Crater Lake 1박 2일.
  - Crater Lake Lodge에서 잔다. Rim Village 전망대는 휠체어로 갈 수 있다. Portland에서 차로 약 4시간 30분.
  - 그분의 수락: `That sounds lovely. I'd love to go back.`
- 가족 모임 제안(Danny): `Let's all go to Crater Lake for Mom's birthday!`
- 시간 잡기 결과: 다음 주 일요일 12:00 PM.

## 6. 기억 뇌 씨앗 (그분이 타치와 나눈 대화)

이 대화는 `senior_only` 근거가 된다. 가족 화면과 가족 내려받기에는 절대 나오지 않는다.

- `I grew up in Astoria, you know. Dad worked at the cannery.` → 고향 Astoria, 아버지의 일
- `Walt used to say the best wood smells like rain.` → Walt를 "Walt"라고 부르는 근거, 그분 자신의 말
- `My sister Ruth still lives in Astoria. We talk every Sunday.` → Ruth (younger sister), 일요일 통화
- `Walt built our picnic table in 1979. It's still out back.` → 1970년대 근거, Walt의 목공
- 정정 장면용 (테스트 전용, 시드 아님):
  - 지나가는 말 `We went to Cannon Beach in 1985, I think` → 덮어쓰지 않고 부드러운 질문이 된다.
  - `No, it was actually 1986.` → 정정된다. "앞서 1985년이라고도 하셨어요"가 남는다.
- "잊어줘" 장면용 (테스트 전용): `Please forget what I just said.`

**부드러운 질문거리(빈칸)**
- 1970년대가 비어 있다: "What was life like in the seventies, after Claire was born?"
- Walt를 처음 만난 곳을 모른다: "Where did you and Walt first meet?"
- 같은 질문은 3일 안에 다시 묻지 않는다(기존 규칙 그대로).

## 7. 건강 (기본 공개 범위: family)

- 혈압 7일. 120~135 / 75~85 범위로 자연스럽게, mmHg.
- 약
  - `Blood pressure pill` 아침. 7일 중 하루 빠뜨림(가족 질문에 답할 거리).
  - `Arthritis medicine` 저녁.
- 수면 6~8시간, 걸음 2,500~5,000.
- 기분 메모: "Good spirits after book club", "A little tired".

## 8. 일정

- 타치가 먼저 말 걸기: 9:00 AM Morning check-in, 2:00 PM Memory chat, 7:30 PM Evening check-in.
- 오늘의 리포트: 9:00 PM.

## 9. 장소 사전 (`places.us.ts`)

- 30곳 이상. 필드는 지금의 `Place`와 같다(이름, 별칭, 지역, 좌표, 종류, 어르신용 메모, 근처, 이동).
- 이동은 **Portland에서**: 자동차 시간, 가능하면 Amtrak(Cascades, Coast Starlight).
- 어르신용 메모: 계단, 휠체어, 벤치, 화장실, 가파른 길, 날씨(예: 7월에도 눈).

| 지역 | 장소 |
|---|---|
| 오리건 해안 | Cannon Beach, Haystack Rock, Ecola State Park, Seaside, Astoria (Astoria Column, Riverwalk), Tillamook, Newport |
| 컬럼비아 협곡 | Multnomah Falls, Vista House |
| 산 | Mount Hood (Timberline Lodge), Crater Lake (Rim Village, Crater Lake Lodge, Rim Drive), Silver Falls |
| Portland | Sellwood, Portland Japanese Garden, Powell's Books, Pittock Mansion, Saturday Market, Oaks Park |
| 오리건 중부 | Bend, Smith Rock |
| 워싱턴 | Seattle (Pike Place Market, University of Washington, Space Needle), Mount Rainier (Paradise), Olympic (Hurricane Ridge), San Juan Islands |
| 아이다호 | Boise (Danny 가족이 사는 곳) |

**예약 링크 (`booking.us.ts`)**
- 검색 딥 링크만 만든다. API 호출, 스크래핑, 제휴 코드는 쓰지 않는다.
- 지도는 Google Maps 검색, 기차는 Amtrak 예약 페이지, 숙소와 식당은 Google 검색 링크, 국립공원은 해당 공원의 공식 안내 페이지.
- 한국 팩의 네이버·카카오·코레일 링크는 `kr-kim`에만 남긴다.

## 10. 사진 (`demo/photos/us-hayes/`)

| 파일 | 장면 | 비고 |
|---|---|---|
| `wedding-1968.jpg` | 1968년 작은 교회 앞, 레이스 베일, 비 갠 하늘 | **비공개 사진**. 지금처럼 비밀 링크 경로로 복사 |
| `cannon-beach-1986.jpg` | 1986년 해변, 바위, 연, 가족 뒷모습 | |
| `graduation-1999.jpg` | 1999년 졸업식, 흰 가운, 꽃다발 | |
| `crater-lake-1984.jpg` | 1984년 짙푸른 호수, 7월의 잔설, 스테이션 왜건 | 데모 중 업로드용 |

- 그 시대 필름 느낌(바랜 색, 입자)이다. **실존 인물을 닮게 하지 않는다.** 얼굴은 멀리, 뒷모습, 옆모습으로. 글자와 로고는 넣지 않는다.
- 만드는 법: 쓸 수 있는 이미지 생성 API로 만든다. 쓸 수 없으면 손으로 그린 듯한 SVG 일러스트로 대신한다.
- `CREDITS.md`에 파일마다 만든 도구, 프롬프트, 날짜를 적는다. 사람이 눈으로 하나씩 확인한다(손가락, 글자 깨짐, 시대에 안 맞는 물건).
- 긴 변 1600px 안팎, JPEG 품질 80, 파일 하나 400KB 이하.

## 11. 90초 영어 데모 대본 (`DEMO_SCRIPT` of `us-hayes`)

지금 `DEMO_SCRIPT_EN`과 단계(id)가 같다. 내용만 바뀐다.

| id | 누가 | 대사 / 동작 |
|---|---|---|
| proactive | 타치 (9:00 AM) | Cannon Beach 기억을 꺼내며 아침 인사 |
| photo | eleanor | `crater-lake-1984.jpg` 올리기 (2:10 PM) |
| a-when | eleanor | It was the summer of 1984. We drove down to Crater Lake as a family. |
| a-who | eleanor | Walt, Claire and Danny. The four of us in the old station wagon. |
| a-story | eleanor | There was still snow in July, and Danny threw a snowball right at his dad. The water was the bluest blue I've ever seen. |
| share | eleanor | Yes, send it to the kids. |
| invite | 디렉터 | 전화번호부에서 Maya 초대 (`c-maya`) |
| recall | eleanor (2:20 PM) | Crater Lake |
| trip | eleanor | That sounds lovely. I'd love to go back. |
| together | eleanor | Go with family |
| health | claire (7:40 PM) | Tachi, how has Mom's blood pressure been lately? |
| private | claire | Tachi, what did Mom talk about this morning? → 정중히 거절 |
| gathering | danny | Let's all go to Crater Lake for Mom's birthday! |
| schedule | claire | Tachi, can you find a time for the gathering? |
| model | 디렉터 → claire | 모델 교체 후 `Tachi, how is Mom feeling today?` |
| report | 디렉터 (9:00 PM) | 오늘의 리포트 |

## 12. 테스트로 지킬 것 (한국 팩 테스트와 같은 범위)

| 장면 | 영어 팩에서 | 기대 |
|---|---|---|
| 이름으로 회상 | `Cannon Beach` | Cannon Beach 기억 카드 |
| 별칭 | `my husband`, `Walt`, `your grandpa`(Maya가 물을 때) | 모두 Walter Hayes |
| 뜻으로 회상 | `the beach trip when the kids were little` | Cannon Beach |
| 시기로 회상 | `a trip we took in the eighties` | Cannon Beach |
| 관계없는 말 | `what should I have for lunch today` | 아무것도 없음 |
| 정정 | 1985 지나가는 말 → `No, it was actually 1986.` | 질문 → 정정, 이전 값 기록 |
| 비공개 | 결혼식 | 가족 화면, 가족 질문, 가족 내려받기, 가족 GBrain 동기화 어디에도 없음 |
| 공유·해제 | 결혼식 공유 → 다시 비공개 | 나타남 → 사라짐(영구 삭제) |
| 기억 삭제 | `Please delete the Cannon Beach memory` (한 번 확인) | 원본, 사진, 카드, 근거, 벡터까지 사라짐 |
| 잊어줘 | `Please forget what I just said.` | 그 메시지에서 배운 것과 그 말이 사라짐 |
| 가족 질문 | Claire: `What was Dad like when he was young?` | 가족에게 보이는 것만으로 답함. 그분의 대화 내용은 없음 |
| 건강 질문 | Claire: 혈압 | 공개된 건강 정보로 답함. 약 빠뜨린 날 언급 |
| 비공개 질문 | Claire: 오늘 아침 대화 | 정중히 거절 |
| 내려받기 | eleanor / claire | 전체 / 가족 투영 (P5와 같음) |
| 화면 언어 | en 전체 화면 | 한글이 한 글자도 없음 (자동 검사) |
