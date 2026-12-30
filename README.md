# MP3Player PWA (다크톤 · 독립 실행 웹앱)

Swift Playgrounds **v28 `MP3Player.swiftpm`(ContentView.swift)** 의 기능을 그대로 옮긴 **정적 HTML/CSS/JS PWA**입니다.
iPad/iPhone **Safari에서 "홈 화면에 추가"** 후 홈 화면 아이콘으로 실행하면, 사파리 탭이 아닌 **주소창 없는 독립 앱(standalone)** 처럼 전체화면으로 열립니다. 기본 색상은 다크톤(`#09090b` / `#141417` / 포인트 `#ec4899`)이고, 설정에서 시스템·라이트·다크 테마를 바꿀 수 있습니다.

- 빌드 도구 없음 — 파일만 올리면 바로 동작(GitHub Pages, Netlify Drop, Cloudflare Pages, 사내 웹서버 등)
- 외부 라이브러리 없음 — YouTube만 **공식 IFrame Player API**(`https://www.youtube.com/iframe_api`) 사용, 다운로드·추출 등 비공식 기능은 일절 없음
- MP3 원본은 **이 기기의 브라우저 IndexedDB에만** 저장되며 어디에도 업로드되지 않습니다

---

## 1. 파일 구성

```
mp3player-pwa/
├── index.html              # 앱 셸(모든 화면 마크업 + SVG 아이콘 스프라이트)
├── styles.css              # 다크/라이트 테마 변수, safe-area, 반응형 스타일
├── app.js                  # 재생 엔진(로컬 <audio> + YouTube IFrame API), 저장, UI 렌더링
├── manifest.json           # PWA 매니페스트 (display: standalone)
├── sw.js                   # Service Worker — 앱 셸 캐시 전용, 외부 도메인은 그대로 통과
├── icons/
│   ├── icon-192.png            # 192×192 (any)
│   ├── icon-512.png            # 512×512 (any)
│   ├── icon-maskable-512.png   # 512×512 (maskable, Android 적응형 아이콘)
│   ├── apple-touch-icon.png    # 180×180 (iOS 홈 화면 아이콘)
│   └── favicon-32.png          # 32×32
└── README.md
```

## 2. 내 컴퓨터에서 미리 보기

```bash
cd mp3player-pwa
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080/ 열기
```

> `index.html`을 파일로 직접 두 번 클릭(`file://`)해도 화면과 로컬 MP3 재생은 되지만,
> **Service Worker(오프라인 캐시) 등록과 홈 화면 추가는 HTTPS(또는 localhost)에서만** 동작합니다.

## 3. 호스팅하기 (HTTPS 필수)

정적 파일만 올리면 되며, **HTTPS**여야 홈 화면 단독 실행·Service Worker가 동작합니다.

| 방법 | 절차 |
|---|---|
| **GitHub Pages** | 새 저장소(또는 기존 Pages 저장소)에 `mp3player-pwa/` 폴더 안의 파일을 올리고 Settings → Pages → Branch를 `main`(루트)으로 지정. 주소: `https://<아이디>.github.io/<저장소>/` |
| **Netlify Drop** | <https://app.netlify.com/drop> 에 `mp3player-pwa` 폴더를 끌어다 놓으면 즉시 HTTPS 주소가 생깁니다. |
| **Cloudflare Pages** | 대시보드 → Workers & Pages → Create → Pages → Upload assets(direct upload)로 폴더 업로드. |
| **직접 운영하는 웹서버** | `mp3player-pwa` 폴더를 HTTPS 사이트의 하위 경로(예: `/mp3player/`)에 복사. 모든 경로가 상대 경로(`./`)라 하위 폴더에서도 그대로 동작합니다. |

> **중요:** 저장된 곡·플레이리스트·진도는 **사이트 주소(origin)별로 저장**됩니다. 주소를 바꾸면 기존 데이터는 새 주소에서 보이지 않습니다. 한 번 정한 주소를 계속 쓰세요.

### 업데이트할 때
`sw.js`의 `CACHE_NAME`(예: `mp3player-shell-v1.0.1`)을 올려서 배포하면 다음 실행 때 새 버전으로 교체됩니다.

## 4. iPad / iPhone 홈 화면에 추가 (독립 앱 실행)

1. **Safari**에서 위 HTTPS 주소를 엽니다. (Chrome·카카오톡 인앱 브라우저에서는 홈 화면 추가가 제한됩니다)
2. 하단(또는 iPad 상단) **공유 버튼**(□↑)을 탭합니다.
3. **"홈 화면에 추가"** 를 선택합니다.
4. 오른쪽 위 **"추가"** 를 탭하면 홈 화면에 핑크 파형 아이콘의 **MP3Player**가 생깁니다.
5. 앞으로는 **사파리 탭이 아니라 홈 화면의 MP3Player 아이콘으로 실행**하세요. 주소창·탭 없이 전체화면으로 열리고, 최근 앱 전환 화면에서도 독립 앱으로 표시됩니다.

- standalone(홈 화면 아이콘) 실행 중에는 상단의 안내 배너가 자동으로 사라집니다.
- 일반 Safari 탭에서 열었을 때만 "홈 화면에 추가하면 단독 앱으로 실행" 안내 배너가 보입니다(닫기 가능, 설정 → 앱 → 홈 화면에 추가하는 방법에서 다시 확인).
- Android Chrome은 메뉴(⋮) → **"앱 설치"** / **"홈 화면에 추가"** 를 사용하세요.

## 5. 주요 기능 (Swift v28 기능 이식)

| 영역 | 내용 |
|---|---|
| **로컬 MP3** | `추가 → MP3 파일 선택`으로 여러 파일 동시 선택. 원본 파일을 IndexedDB에 저장해 앱을 껐다 켜도 다시 고를 필요 없음. ID3 태그에서 제목·아티스트·앨범아트를 읽고, 없으면 파일명을 정리(트랙 번호·`_` 제거)해 제목으로 사용. 길이 자동 측정. |
| **YouTube** | `추가 → 유튜브 오디오 추가`에 링크(`youtube.com/watch?v=…`, `youtu.be/…`, `shorts/…`, `live/…`, 11자 영상 ID)를 붙여넣으면 공식 IFrame Player로 소리만 재생합니다. oEmbed로 제목·아티스트·썸네일 표시(실패 시 플레이어 메타데이터 사용). 재생 화면의 **"영상 보기"** 버튼으로 영상 화면을 켜고 끌 수 있습니다. |
| **재생** | 미니 플레이어 + 지금 재생 중(전체 화면) 시트, 재생/일시정지, 이전/다음 곡, ±15초, 타임라인 드래그 시크, 셔플, 반복(OFF → ALL → ONE), 배속 0.5x~2.0x(0.05 단위, 기본값은 설정에서 지정) |
| **A-B 구간 반복** | A 지정 / B 지정 / A-B 반복 켜기·끄기 / 초기화. 구간은 **트랙별로 저장**(`TrackABRegions_v1`)되며 다음에 열어도 A·B 핀이 남아 있습니다. |
| **플레이리스트** | 만들기 / 이름 변경 / 삭제 / 곡 담기·빼기, 곡 메뉴(⋯)에서 "플레이리스트에 담기" |
| **이어듣기** | 로컬은 **폴더별** 마지막 재생 위치(`FolderProgress_v1`, 마지막 곡 기억), YouTube는 **영상별** 위치를 저장해 다시 재생하면 그 지점부터 시작. 첫 실행 시 기본 목록 "발라드" 생성. |
| **최근 재생** | 최근 들은 곡을 최신순으로 1000곡까지 기록, 홈 탭에서 최대 30곡씩 더 보기 |
| **검색** | 곡명·아티스트·폴더명·YouTube 제목 실시간 필터 |
| **홈 탭** | 최근 재생 기록 + 폴더별 진도 카드("이어듣기") |
| **미디어 세션** | 잠금화면/제어센터에 곡 제목·아티스트·앨범아트·재생/일시정지/이전/다음/±15초/시크(로컬 오디오는 iOS 잠금화면 제어도 동작) |
| **설정** | 테마(시스템/라이트/다크), 기본 재생속도(슬라이더 + 빠른 선택), 저장공간 확인(사용량/허용 용량/곡·목록 수, 다시 확인), 전체 초기화(커스텀 확인 모달) |
| **iOS 대응** | `viewport-fit=cover` + `env(safe-area-inset-*)` 패딩, `apple-mobile-web-app-capable`, `apple-mobile-web-app-status-bar-style=black-translucent`, `apple-touch-icon`, `theme-color`(다크 `#09090b` / 라이트 `#f4f4f5`), 44px 이상 터치 타깃, `tabular-nums`, 가로/세로·아이패드·320px 폭 대응 |

## 6. 저장 구조 (v28과 동일한 키)

### localStorage
| 키 | 내용 |
|---|---|
| `SavedTracks_v1` | 트랙 메타데이터 배열 (`id, relativePath, folder, title, artist, duration, artworkFile, youtubeVideoID, addedAt, size`) |
| `SavedPlaylists_v1` | `[{ id, name, trackIDs, updatedAt }]` |
| `ActiveQueueIDs_v1` | 현재 재생 큐(트랙 ID 배열) |
| `RecentTrackIDs_v1` | 최근 재생(최신순, 최대 1000) |
| `CurrentTrackID_v1` | 마지막으로 선택한 곡 ID |
| `PlaybackRate_v1` | 재생속도(0.5~2.0) |
| `FolderProgress_v1` | `{ "<폴더>": { time, duration, updatedAt, trackID }, "YouTube/<영상ID>": { … } }` |
| `TrackABRegions_v1` | `{ "<폴더>/<파일명>" 또는 "YouTube/<영상ID>": { start, end } }` |
| `Theme_v1` *(PWA 추가)* | `system` \| `light` \| `dark` |
| `InstallBannerDismissed_v1` *(PWA 추가)* | 안내 배너 닫음 여부 |
| `LastUpdated_v1` *(PWA 추가)* | 보관함 마지막 업데이트 시각 |
| `WindowSize_v1` *(v1.0.7)* | 마지막 창 크기 `{ w, h }` (데스크톱 브라우저/팝업에서 재실행 시 `resizeTo` 시도) |
| `PlaybackSession_v1` *(v1.0.8)* | 재생 중 약 1초마다 갱신되는 세션 스냅샷(곡, 위치, 재생 여부, 저장 시각). 다시 열면 백그라운드에서 흐른 시간만큼 위치를 이어 붙입니다. |
| `PlaybackClaim_v1` *(v1.0.8)* | 지금 재생을 소유한 화면 ID. 다른 화면이 재생을 이어받으면 이전 화면은 소리를 멈춥니다. |
| `MP3PlayerSyncState_v1` *(v1.0.7)* | `BroadcastChannel('mp3player-sync')` 미지원/백그라운드 컨텍스트용 재생 상태 미러(fallback) |

### IndexedDB
- DB `mp3player-pwa-db` → 오브젝트 스토어 `blobs` (키 = 트랙 ID)
- 값: `{ blob: MP3/오디오 원본 File, artwork: 앨범아트 Blob | null, addedAt }`

### Service Worker (`sw.js`)
- `mp3player-shell-v1.0.8`: 앱 셸(HTML/CSS/JS/manifest/아이콘)만 프리캐시
- 같은 출처 정적 자산: 캐시 우선 + 백그라운드 갱신 / 페이지 이동: 네트워크 우선 → 실패 시 캐시
- **`youtube.com`, `youtube-nocookie.com`, `googlevideo.com`, `ytimg.com` 등 모든 외부 도메인 요청은 가로채지 않고 그대로 네트워크로 통과**시킵니다.

## 7. 한계와 주의사항

- **YouTube 백그라운드 재생:** iOS Safari는 화면이 꺼지거나 다른 앱으로 전환되면 웹페이지 안의 YouTube 재생을 유지하지 않습니다(iOS 정책). 앱으로 돌아오면 재생 상태를 복구하려 한 번 시도하고, 시작되지 않으면 일시정지 상태로 정직하게 표시합니다(과도한 재로드 루프 없음). YouTube 소리를 백그라운드에서 계속 들으려면 YouTube 앱/유튜브 뮤직을 사용하세요. **로컬 MP3는 화면을 꺼도 계속 재생**됩니다.
- **임베드 차단 영상:** 업로더가 외부 앱 재생을 막은 영상(오류 100/101/150/152)은 재생할 수 없으며, 모달에서 "YouTube에서 열기"를 제공합니다.
- **자동재생·네트워크 지연:** YouTube가 재생을 시작하지 못하고 버퍼링에 머무르면(약 9초) 토스트로 알리고 일시정지 상태로 되돌립니다. 다시 재생을 누르거나 "YouTube에서 열기"를 탭하세요.
- **YouTube 이용약관:** 공식 IFrame Player만 사용하며 영상 파일을 내려받거나 추출하지 않습니다. 영상 소유자가 지역·연령·임베드 제한을 걸면 재생되지 않을 수 있습니다.
- **저장공간:** MP3 원본은 브라우저 저장소(IndexedDB) 용량을 사용합니다. 기기 저장공간이 부족하면 추가가 실패하고 토스트로 안내합니다. Safari의 "방문 기록 및 웹사이트 데이터 지우기" 또는 홈 화면 아이콘 삭제 시 저장된 곡·기록이 함께 삭제됩니다(서버에 사본이 없으므로 복구 불가).
- **주소(origin) 고정:** 다른 도메인/경로로 옮기면 기존 데이터가 보이지 않습니다.
- **iOS의 저장 데이터 정리 정책:** 홈 화면에 추가한(설치된) 웹 앱은 Safari가 7일 미사용 시 저장 데이터를 비우는 대상에서 제외됩니다. 일반 탭으로만 오래 쓰지 않으면 데이터가 보존됩니다.
- **HTTPS 필수:** Service Worker·PWA 설치·홈 화면 단독 실행·미디어 세션은 HTTPS(또는 localhost)에서만 동작합니다.
- **다른 기기와 동기화 없음:** 모든 데이터는 이 기기의 브라우저에만 저장됩니다. 단, 같은 기기·같은 주소의 여러 탭/창 사이에서는 `BroadcastChannel('mp3player-sync')`(+ `localStorage` fallback)으로 재생 상태를 공유해 새로 연 창이 재생 중인 곡과 연동됩니다(제어 명령은 실제 재생 중인 창으로 전달).
- **창 크기 기억(v1.0.7):** 데스크톱 브라우저/팝업에서는 마지막 창 크기를 `resizeTo`로 복원하지만, **iPadOS Safari·홈 화면 단독 PWA(Stage Manager 포함)에서는 OS 정책상 웹 JS의 `window.resizeTo()`가 무시되어 창 크기를 강제로 복원할 수 없습니다.**
- **백그라운드 복귀(v1.0.8):** 앱을 나갔다 다시 열면 곡 이름만이 아니라 재생 위치·재생/일시정지·타임라인이 실제 소리와 다시 붙습니다. 같은 화면이 살아 있으면 `<audio>` 위치를 다시 읽고, 화면이 새로 열렸으면 저장된 세션으로 위치를 맞춘 뒤 재생을 이어갑니다. 다른 창이 아직 재생 중이면 그 창의 실시간 상태를 따라가고, 조작은 실제 재생 중인 창으로 전달됩니다. 브라우저가 자동 재생을 막으면 위치는 맞춰 두고, 재생 버튼을 누르면 그 지점부터 이어집니다.
- **실제 기기 검증:** 데스크톱 Chromium(iPhone/iPad 뷰포트 에뮬레이션)에서 자동 테스트로 검증했으며, 실제 iPad/iPhone Safari의 홈 화면 standalone 실행·화면 방향 전환·잠금화면 미디어 컨트롤은 실제 기기에서 한 번 확인하는 것을 권장합니다.

## 8. 개인정보 / 네트워크

- MP3와 앨범아트: 기기 밖으로 나가지 않음(업로드 없음)
- 외부 요청은 YouTube 이용에 필요한 것만: `www.youtube.com/iframe_api`, `www.youtube-nocookie.com/embed/…`, `www.youtube.com/oembed`(제목 조회, 실패 시 `noembed.com` 폴백), `i.ytimg.com`(썸네일)

## 9. 검증 요약 (제작 시 수행)

- `node --check app.js`, `node --check sw.js` — 문법 오류 없음
- `manifest.json` JSON 파싱, 아이콘 5종 실제 존재·해상도 확인(192/512/512 maskable/180/32)
- HTML 필수 메타태그(viewpoint, apple-mobile-web-app-*, theme-color 2종, manifest, apple-touch-icon) 및 `env(safe-area-inset-*)` 사용 확인
- jsdom+모킹 스모크 테스트 124항목 + 재시작 복원/YouTube 종료·오류 테스트 21항목 통과
- 실제 Chromium(Playwright, iPhone 390×844 · iPad 820×1180/1180×820 · iPhone SE 320×568) QA 46항목 통과: IndexedDB 저장·ID3 파싱·재생·시크·A-B 반복·배속·플레이리스트·검색·YouTube IFrame 실제 재생·새로고침 복원·오프라인 캐시·standalone 배너 숨김·가로 오버플로 없음
