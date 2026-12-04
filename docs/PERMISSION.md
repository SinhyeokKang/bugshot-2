# PERMISSION.md

BugShot이 사용자로부터 취득하는 Chrome 권한, 각 권한을 사용하는 기능, 만료·거부 시 동작, 재취득 흐름을 정리한다.

> 선언 위치: `manifest.config.ts`

---

## 목차

1. [권한 전체 목록](#1-권한-전체-목록)
2. [activeTab](#2-activetab)
3. [scripting](#3-scripting)
4. [tabCapture](#4-tabcapture)
5. [sidePanel](#5-sidepanel)
6. [storage](#6-storage)
7. [identity](#7-identity)
8. [commands](#8-commands)
9. [contextMenus](#9-contextmenus)
10. [webNavigation](#10-webnavigation)
11. [host_permissions (고정)](#11-host_permissions-고정)
12. [광역 host 권한 (`<all_urls>`, required) 사용처](#12-광역-host-권한-all_urls-required-사용처)
13. [권한 라이프사이클 다이어그램](#13-권한-라이프사이클-다이어그램)

---

## 1. 권한 전체 목록

### permissions (설치 시 부여)

| 권한 | 목적 |
|---|---|
| `sidePanel` | 사이드 패널 등록·열기·닫기 |
| `activeTab` | 현재 탭 캡처·URL 읽기·스크립트 주입 (user gesture 필요) |
| `scripting` | content script 프로그래매틱 주입 |
| `storage` | `chrome.storage.session` / `chrome.storage.local` 사용 |
| `commands` | 키보드 단축키 1개 등록 (`_execute_action` 사이드 패널 토글) |
| `contextMenus` | 우클릭 컨텍스트 메뉴 등록 |
| `identity` | `chrome.identity.launchWebAuthFlow()` 플랫폼 OAuth·OpenRouter 키 발급 인증 팝업 |
| `tabCapture` | 탭 미디어 스트림 획득 (수동 영상 녹화) |
| `webNavigation` | 네비게이션 이벤트 감지 (로그 꼬리 보존 + 커밋된 iframe에 로그 sentinel 재발행) |

### host_permissions (설치 시 부여)

```
<all_urls>   — 유일 항목. 모든 페이지 picker·로그 레코더 주입 + captureVisibleTab(영역·화면·페이지 전체·요소 캡처 + 30s Replay) + BYOK LLM·GitLab self-managed 임의 origin fetch + cross-origin stylesheet 원문 fetch(스타일 보강, SSRF 가드) + 8개 플랫폼 REST/OAuth host + OAuth proxy origin fetch까지 전부 커버
```

`<all_urls>`가 상위집합이라 플랫폼별 REST/OAuth host(`*.atlassian.net`·`api.github.com`·`github.com`(에셋 업로드 정책)+GitHub 발급 S3 업로드 URL·`api.linear.app`·`api.notion.com`·`gitlab.com`·`app.asana.com`·`api.clickup.com`·`api.atlassian.com`·`slack.com`)와 OAuth proxy origin(`VITE_OAUTH_PROXY_URL`)을 **manifest에 따로 나열하지 않는다** — 전부 `<all_urls>`로 동작한다. OAuth authorize endpoint(`auth.atlassian.com`·`app.clickup.com`·`slack.com/oauth/v2/authorize` 등)는 `launchWebAuthFlow`가 Chrome 관리 팝업에서 처리하므로 host_permission 자체가 불요. 어느 플랫폼·proxy로 트래픽이 나가는지(데이터 전송 대상)는 §11과 docs/privacy.ko.md의 전송 표 참조.

`<all_urls>`가 required인 이유: `captureVisibleTab`은 일반 host 패턴(`https://*/*`)을 캡처 권한으로 인정하지 않고 `<all_urls>` 또는 activeTab만 받는다. 30s Replay가 cross-origin 이동 후에도 캡처하려면 `<all_urls>`가 필요한데, activeTab은 다른 origin으로 이동하면 회수돼 프로그램적 재취득이 불가하므로 광역 host 권한을 **설치 시 상시 보유**(required)한다. BYOK LLM·GitLab self-managed·**Jira API Key 모드(Server/DC)**의 임의 origin fetch도 이 권한으로 커버된다 — 셋 다 base URL이 사용자 자유 입력이고, `assertCredentialSafeBase`는 https(+loopback 예외)만 강제할 뿐 호스트를 좁히지 않는다.

요소 캡처 작성 화면의 **요소 추가**는 원래 페이지와 일치하는지 확인한 뒤 기존 picker 주입·`captureVisibleTab` 관문을 다시 사용한다. 추가 권한이나 새 호스트는 요청하지 않으며, 취소·주입/캡처 실패 시 기존 편집 자료를 보존한다.

### web_accessible_resources (빌드가 자동 주입 — manifest.config.ts에 없음)

`manifest.config.ts`에는 이 키가 없지만 **crxjs가 배포 산출물에 넣는다**. `dist/manifest.json`을 열면 content script 엔트리와 의존 공유 청크가 `matches: ["<all_urls>"]`·`use_dynamic_url: false`로 등재돼 있다. 청크 이름·개수는 빌드 결과에 따라 달라진다.

의미는 **임의 웹페이지가 고정 URL로 이 리소스를 fetch할 수 있다**는 것 — 즉 BugShot 설치 여부가 페이지에서 탐지 가능하다(fingerprinting 표면). `use_dynamic_url: true`면 URL이 세션마다 바뀌어 이를 막지만, content script가 동적 import로 그 청크를 로드하는 구조라 현재는 고정 URL이 필요하다.

**개발자가 쓴 선언이 아니라 빌드 툴 생성물이라 manifest diff 트라이아지에 안 걸린다** — 권한 심사·프라이버시 검토 때는 `manifest.config.ts`가 아니라 `dist/manifest.json`을 봐야 한다.

> **과거 모델(폐기)**: `<all_urls>`는 한때 `optional_host_permissions`에 있었고 30s Replay·BYOK·GitLab 연결 시 `chrome.permissions.request()`로 런타임 획득했다. required로 승격하며 설치 시 "모든 사이트의 데이터 읽기/변경" 경고가 상시 노출되고 런타임 권한 프롬프트는 사라졌다. BYOK/GitLab의 `requestHostPermission` 호출은 코드에 남아있으나 이미 보유라 즉시 grant(프롬프트 없음). `chrome.permissions.contains`/`BROAD_HOST_ORIGINS`는 코드에서 제거됐다.

---

## 2. activeTab

**가장 핵심적인 권한.** 사용자의 명시적 제스처(아이콘 클릭·단축키·컨텍스트 메뉴)로 부여되며, 탭 네비게이션 시 만료된다.

### 부여 시점

| 트리거 | 코드 위치 |
|---|---|
| 툴바 아이콘 클릭 | `tab-bindings.ts:setupTabBindings` — `chrome.action.onClicked → activateTab()`(정의는 `:270`) |
| `Cmd+Shift+E` 단축키 | `_execute_action` → 아이콘 클릭과 동일하게 `action.onClicked` 발화 |
| 컨텍스트 메뉴 "BugShot" 클릭 | `background/index.ts:73` — `contextMenus.onClicked → activateTab()` |

### 의존 API

| API | 용도 | 사용 위치 |
|---|---|---|
| `chrome.tabs.captureVisibleTab()` | 요소·영역·**화면(뷰포트)**·**페이지 전체(스크롤 타일 N장)**·인라인 이미지·30s Replay 스크린샷 | `background/messages.ts:handleMessage`의 `captureVisibleTab` 분기 (bg handler — 방어는 3겹이다. ① 큐 진입 **전에** `sender.origin !== chrome-extension://<runtime.id>`면 throw(같은 분기의 sender origin 가드) — content script의 origin은 페이지 origin이라, 이게 없으면 주입된 content script가 페이로드 tabId로 **남의 탭 화면**을 받아갈 수 있고 아래 활성 탭 확인만으론 안 걸러진다. ② 모든 호출이 `capture-throttle` 직렬 큐 경유. ③ 큐를 통과한 뒤 `captureOwnedTab`이 `tabs.get(tabId)`로 **소유권을 다시 확인**하고 `tab.active`가 아니면 throw한다 — 큐 대기가 최대 ~2.6s라 그동안 사용자가 탭을 바꿨으면 남의 페이지를 찍게 된다). 호출처: `sidepanel/capture.ts:captureElementSnapshot`(요소), `usePickerMessages.ts`(영역·인라인), `sidepanel/scroll-capture.ts`(페이지 전체 타일 루프), `30s-replay/use-30s-replay.ts`(폴링 프레임) |
| `chrome.tabCapture.getMediaStreamId()` | 수동 영상 녹화 스트림 (실패 시 `getDisplayMedia` 폴백) | `video-recorder.ts:startTabStream` |
| `chrome.tabs.get() → tab.url` | 탭 URL 읽기(일반 페이지는 `<all_urls>`로 보이지만 **자기 확장 페이지 탭의 `url`·`pendingUrl`·`title`은 `tabs` 권한이 없어 빠진다** — 패널 탭 판정은 `runtime.getContexts`) | `tab-bindings.ts`, `picker-control.ts`(`pageKeyOf` 등), `video-capture.ts`, `video-recorder.ts`, `30s-replay/use-30s-replay.ts`, `hooks/useTabSupport.ts`(지원/만료 판정 — 아래 만료 감지 1단계의 URL 판독부), `hooks/useBackgroundRecorder.ts`, `sidepanel/scroll-capture.ts`, `background/capture-throttle.ts`(캡처 직전 소유권 확인), `background/index.ts`, `sidepanel/tab-mode.ts`(탭 모드 — 자기 패널 탭·대상 탭의 `active`/`windowId` 판정), `components/TabTargetPicker.tsx`(탭 모드 대상 선택 — 자기 탭의 `windowId`) |
| `chrome.scripting.executeScript()` | content script 재주입(picker·recorder-bridge는 `allFrames:true`)·뷰포트 측정 | `picker-control.ts` (`ensureMainWorldRecorders`·`getTopViewport` 등) |
| `chrome.tabs.create()` / `chrome.tabs.remove()` | ① GitHub 업로드용 비활성 탭 생성·정리(`background/github-upload.ts`) ② 외부 링크 열기 — 등록된 이슈 URL·가이드·스토어 리뷰·플랫폼 토큰 발급 페이지(`IssueTab`·`SettingsFooter`·`SubmitSuccessView`·`IssueRow`) | 권한 불요(확장 기본 제공) |
| `chrome.tabs.query({})` | **전 창 전 탭 열거** — ① pending 로그 GC가 "살아있는 탭"을 계산하는 유일한 경로(fail-closed: 조회 실패 시 prune 전체 스킵) ② 탭 모드 대상 선택 — 지원 URL 탭을 후보로 걸러 **각 탭의 url(hostname)·title을 화면에 표시**하고 `tabs.onCreated`/`onRemoved`/`onUpdated`(url·title 변경)로 목록을 갱신 | ① `lib/pending-log-prune.ts:getActiveTabIds` — 응답에 URL이 실려 오지만 `tab.id`만 소비한다 ② `components/TabTargetPicker.tsx` + `sidepanel/lib/tab-mode.ts:listTargetCandidates`. 다른 탭의 url·title이 보이는 건 `activeTab`이 아니라 `<all_urls>` 덕분이다 |
| `chrome.tabs.getCurrent()` / `chrome.tabs.update({ active: true })` / `chrome.tabs.onActivated` | **탭 모드**(패널 문서를 일반 탭으로 연 경우) — 캡처·picking 동안 대상 탭을 앞으로 가져왔다가 끝나면 패널 탭으로 복귀(단일 refcount hold). 전환 확정은 `update` 반환값 또는 `onActivated`. 사이드패널에서는 `getCurrent()`가 undefined라 전부 no-op. 캡처 관문 `captureOwnedTab`의 `tab.active` 재확인은 그대로 유지된다 | `sidepanel/tab-mode.ts`(`getSelfTab`·`focusTab`·`activateAndConfirm`). 권한 불요(확장 기본 제공) |
| `chrome.runtime.getContexts({contextTypes:["TAB"]})` | 탭으로 열린 **자기 확장 패널 문서**의 `tabId`·`documentUrl`(`?tabId=` 쿼리 포함) 조회 — 탭 전환 시 "대상 ↔ 자기 패널 탭" 정지 예외 판정. 권한 불요, 자기 확장 컨텍스트만 돌려준다. `tabs.get(panelTabId).url`은 `tabs` 권한이 없어 확장 페이지 URL도 가려지므로 이 API가 유일한 경로다 | `background/tab-bindings.ts:stopRecordersOnSwitch` |
| `chrome.runtime.onConnect` (port disconnect) | 사이드패널이 닫히면 port가 끊기는 것을 세션 teardown 신호로 사용 — 레코더 정지(`stopRecorders`) | `background/index.ts` |
| `chrome.windows.onRemoved` | 닫힌 창의 직전 활성 탭 캐시(`prevActiveTabByWindow`) 제거. 탭 활성화·세션·pending 정리는 `tabs.onRemoved`가 담당 | `background/tab-bindings.ts` |
| `chrome.i18n.getMessage()` | `public/_locales/<code>/messages.json`을 읽는 **두 소비자 중 런타임 쪽**(SW가 컨텍스트 메뉴 타이틀을 조립 — `setupContextMenu`). 다른 하나는 manifest의 `__MSG_*` 치환(확장 이름·설명·단축키 라벨)이고 둘은 같은 사전을 본다 — 한쪽만 보고 스캐너를 짜면 무음 누락이 생긴다(POSTMORTEM 2026-08-11). 그물: `src/i18n/__tests__/manifest-locales.test.ts` | `background/index.ts` |

### 만료 조건

- 탭이 **다른 origin**으로 네비게이션
- 탭을 닫음

같은 origin 내 이동은 grant를 유지한다([Chrome activeTab 문서](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)).

### 권한 실패 감지 (정지 캡처 가드와 영상 폴백)

#### 1단계: URL 읽기 실패 (진입 가드)

`tab.url`이 `undefined`/빈 문자열 → activeTab grant 만료 신호.

```
url-support.ts:classifyTabSupport()
├── tab.url 있음 → isSupportedUrl() → "supported" | "unsupported"
└── tab.url 없음 → content script에 location.href 질의
    ├── 지원 URL → "permission-expired"
    └── 미지원/응답 없음 → "unsupported"
```

- `picker-control.ts:ensureSupportedTab()` — picker·area·inline·freeform 진입 가드. 영상은 `video-capture.ts`의 동기 미지원 상태 검사와 스트림 획득 후 `isSupportedUrl(tab.url)` 검사로 별도 처리
- `tab-bindings.ts:185` — `deactivatePanelIfCrossOrigin()`: URL 판독 불가 시 cross-origin으로 간주하고, 닫을지 유지할지는 **출발지 URL**로 가른다(§ 패널 종료/유지 정책)

#### 2단계: 캡처 시점 에러 매칭 (런타임 가드)

진입 가드를 통과했지만 캡처 직전에 grant가 풀린 경우.

```
capture-error.ts:isActiveTabPermissionError()
├── "activetab" 포함
├── "all_urls" 포함
└── "extension has not been invoked" 포함
```

- `picker-control.ts:204` — `maybeSurfacePermissionExpired()`: captureVisibleTab 실패 시 호출
- `capture.ts:captureWithPrep` — 요소 스냅샷 실패
- `usePickerMessages.ts:captureAndCrop`·`captureAndInsertInline` — 영역 캡처·인라인 캡처 실패 분기

#### 3단계: tabCapture 에러 매칭 (영상 녹화)

```
video-capture.ts:isTabCaptureUnavailable()
├── "extension has not been invoked"
├── "chrome pages cannot be captured"
└── "activetab"
```

- `video-capture.ts:isTabCaptureUnavailable()` — `startTabStream` 실패가 매칭되면 user activation이 살아 있는 동안 `startScreenCapture(tabId, { preferTab: true })`로 전환해 탭 우선 화면 공유 선택기를 연다. 이 분기는 만료 다이얼로그로 직행하지 않는다

### 만료 시 동작

`<all_urls>`가 required라 광역 host 권한은 **항상 보유**한다. 새 URL이 커버 범위(http/https 지원 URL)면 cross-origin도 same-origin처럼 패널 유지 — `<all_urls>`가 captureVisibleTab 캡처 권한을 실제로 주므로 만료 자체가 발생하지 않는다. 아래 경로는 **`file:` 등 비커버 URL로의 이동에만** 적용된다(미지원 URL은 이제 패널을 유지하고 안내를 그린다 — § 패널 종료/유지 정책)(`<all_urls>`는 file:을 포함하지만 캡처는 별도 "파일 URL 액세스" 토글을 요구 — `isBroadCoveredUrl`이 `chrome.extension.isAllowedFileSchemeAccess()` 실측값을 받아 **토글 ON일 때만** file:을 커버로 친다. 즉 토글 OFF인 file:만 이 경로를 탄다).

**즉시 경로 (비보존 상태)**:

- cross-origin 네비게이션 → bg `deactivatePanelIfCrossOrigin`이 패널 비활성화 + 세션 제거. 사용자가 아이콘 재클릭으로 복구.
- 캡처 시도 시 실패 → `onPickerPermissionExpired.fire()` → AlertDialog ("권한이 만료되었습니다") → `window.close()`

**지연 경로 (보존 상태 — drafting/previewing/done/video)**:

1. cross-origin 네비게이션 감지 → bg가 `activeTabExpiredDeferred` 메시지 전송 (패널은 유지)
2. `usePickerMessages`가 플래그 세팅, phase가 idle로 전환될 때 `onPickerPermissionExpired.fire()`
3. AlertDialog → `window.close()`
4. idle 복귀 전 정지 캡처·freeform 진입의 권한 실패는 만료 다이얼로그를 띄운다. 탭 녹화의 스트림 권한 실패는 화면 공유 선택기로 폴백한다

### 재취득 흐름

```
사이드 패널 닫힘 (window.close)
      ↓
사용자가 아이콘 클릭 / Cmd+Shift+E / 컨텍스트 메뉴
      ↓ (user gesture → 새 activeTab grant)
activateTab() → sidePanel.setOptions({enabled:true}) → sidePanel.open()
      ↓
새 사이드 패널 인스턴스 로드
```

activeTab은 프로그래매틱 재취득이 불가능하다. 반드시 사용자 제스처가 필요.

---

## 3. scripting

content script를 프로그래매틱으로 주입하는 데 사용. SW 하이버네이션이나 네비게이션 후 content script가 사라졌을 때 재주입한다.

### 사용처

| 모드 | world | 코드 위치 | 설명 |
|---|---|---|---|
| Picker 재주입 | ISOLATED | `picker-control.ts:38` | `ping` 실패 시 `manifest.content_scripts[0].js`를 `allFrames:true`(top+iframe)로 재주입 (`ensureContentScript` — iframe picker 자가복구) |
| Recorder bridge 재주입 | ISOLATED | `picker-control.ts:70` | `recorder-bridge.ts` (sentinel 수신·중계)를 `allFrames:true`로 재주입 |
| Recorder entry 재주입 | MAIN | `picker-control.ts:ensureMainWorldRecorders` | `recorders-entry.ts` (network/console/action 후크) 재주입 (MAIN world). **정적 엔트리는 `all_frames: true`로 전 프레임 주입**이고, 여기 프로그래매틱 재주입만 `allFrames` 미지정이라 top 한정이다 |
| 뷰포트 측정 | ISOLATED | `picker-control.ts` | Freeform 진입·iframe 요소 선택 시 top 프레임 `innerWidth/Height` 읽기 (`getTopViewport` — world 미지정 → 기본 ISOLATED) |
| GitHub 업로드 | MAIN | `background/github-upload.ts:uploadGithubFiles` | GitHub 페이지 세션으로 에셋 업로드 (self-contained 함수). 업로드마다 **전용 비활성 탭을 새로 열고 끝나면 닫는다** — 기존 github.com 탭에 붙으면 다른 확장의 MAIN world 후크가 base64 미디어와 `asset_upload_authenticity_token`을 가져갈 수 있다. 사용자가 연 탭이 아니라 `activeTab`이 아닌 `<all_urls>`에 의존 |

### 주입 실패 시

- `PickerUnavailableError` → `onPickerUnavailable.fire()` → "이 페이지에서는 사용할 수 없습니다" 다이얼로그
- MAIN world 주입은 `catch {}` 로 조용히 실패 (host permission 부족 시 recorder 없이 진행)

### 주의사항

- MAIN world에서 `chrome.scripting.executeScript({ func })` 사용 시 함수는 직렬화·재평가됨 — **클로저 참조 불가**, 헬퍼는 함수 내부에 inline 정의 필수 (`github-upload.ts:pageBatchUploadFn` 참고)
- 주입 차단 호스트: `chromewebstore.google.com` 전체, `chrome.google.com/webstore/*` (`url-support.ts:8-16`)

---

## 4. tabCapture

탭의 오디오·비디오 미디어 스트림을 획득한다. **탭 녹화**에만 사용. (화면 전체 녹화는 `tabCapture`를 안 쓰고 웹 표준 `getDisplayMedia`로 처리 — 아래 "영상 캡처 3종" 참고.)

### 사용 흐름

```
video-capture.ts:startVideoCapture(tabId)
  → video-recorder.ts:startTabStream(tabId)
    → chrome.tabCapture.getMediaStreamId({ targetTabId })
    → navigator.mediaDevices.getUserMedia({ audio: false, video: { chromeMediaSource: "tab",
                                                              maxWidth: 1280, maxHeight: 720, maxFrameRate: 12 } })
    → MediaRecorder 생성 (1Mbps, 1초 chunk, 최대 120초)
    → recorder.onstop → Blob 조립 → 썸네일 생성 → editor store 저장
```

### 스틸 캡처 3종 (영역 / 화면 / 페이지 전체)

스크린샷 모드(`capturing` phase)의 하단 툴바에서 고르는 세 방식. **API는 셋 다 `captureVisibleTab`**(background 단일 관문 → `capture-throttle` 2회/초 게이트)이고, 갈리는 건 호출 횟수와 페이지 부작용이다.

| | 영역 캡처 | 화면 캡처 | 페이지 전체 캡처 |
|---|---|---|---|
| 캡처 범위 | 드래그한 사각형 | 뷰포트 1장 | 문서 전체 (스크롤 타일 스티칭) |
| 호출 횟수 | 1 | 1 | N (타일 수 — bg 큐가 500ms 간격 직렬화) |
| 페이지 부작용 | 없음 | 없음 | **자동 스크롤** + 반복되는 `fixed`·이미 붙은 `sticky` 요소 임시 `visibility:hidden !important` 후 복원 + blocker로 클릭·휠 차단 |
| 상한 | — | — | 20타일 / 캔버스 32000px / 출력 4M 픽셀 (초과 시 잘라내고 안내 toast) |
| 진입 | `picker.startAreaSelect` 드래그 | `picker.selectFullViewport` | `picker.beginScrollCapture` → `scrollCaptureTo` × N → `endScrollCapture` |

주입 경로: 셋 다 **기존 picker content script**(manifest `content_scripts[0]`)에 메시지로 위임 — `chrome.scripting` 신규 사용처 없음. 페이지 전체 캡처는 캡처 중 추가되거나 `class`/`style` 변경으로 positioned 상태가 된 후보도 추적하며, 스크롤·요소 변형은 `finally`의 `endScrollCapture` + picker port disconnect 자가 복원으로 항상 원복된다(`src/content/scroll-capture.ts`). 이 표가 `docs/privacy.{ko,en}.md` §1의 "페이지 전체 캡처" 문단의 근거다.

### 영상 캡처 3종 (탭 녹화 / 화면 녹화 / 30s Replay)

세 경로가 권한 모델이 다르다.

- **탭 녹화**: `tabCapture.getMediaStreamId` → 현재 탭 뷰포트만. `tabCapture` 권한 + activeTab 필요.
- **화면 녹화**: `video-capture.ts:startScreenCapture` → `navigator.mediaDevices.getDisplayMedia({video:{displaySurface:"monitor", ≤1920×1080, frameRate:12}})`. **웹 표준 API라 추가 manifest 권한이 없다** — Chrome 화면 공유 picker가 사용자 동의를 직접 받고, 사용자가 [전체 화면/창/탭]을 고른다. transient user activation만 요구(버튼 onClick 첫 await로 호출). 사용자가 "공유 중지"(track `ended`) 또는 120초 상한 시 종료. tabCapture/activeTab/`<all_urls>` 어느 것도 불요.
- **30s Replay**: `tabCapture` 미사용. `captureVisibleTab` 폴링(600ms)으로 JPEG 프레임 수집 → WebCodecs `VideoEncoder`+`mp4-muxer` H.264 MP4.

| | 탭 녹화 | 화면 녹화 | 30s Replay |
|---|---|---|---|
| API | `tabCapture.getMediaStreamId` | `getDisplayMedia` (웹 표준) | `captureVisibleTab` 폴링 |
| 캡처 범위 | 현재 탭 뷰포트 | 사용자 선택 화면/창/탭 (탭 밖 포함) | 현재 탭 |
| 오디오 | 없음 (`audio: false`) | 없음 (`audio: false`) | 없음 |
| 최대 길이 | 120초 | 120초 | 30초 (링 버퍼) |
| 출력 | WebM/MP4 (MediaRecorder) | WebM/MP4 (MediaRecorder) | H.264 MP4 (WebCodecs) |
| 추가 권한 | `tabCapture` + activeTab | 없음 (user gesture만) | `<all_urls>` (설치 시 부여, required) |

### 실패 시 동작 — 만료 다이얼로그가 아니라 **화면 공유 폴백**

`video-capture.ts:startVideoCapture` — `startTabStream`이 reject하고 `isTabCaptureUnavailable(err)`이면(activeTab 만료·chrome 페이지 등) **`startScreenCapture(tabId, { preferTab: true })`로 자동 폴백**한다. `getDisplayMedia({ displaySurface: "browser" })`라 Chrome 화면 공유 picker가 탭을 우선 제시하고, 사용자가 대상을 직접 고른다. **추가 권한 없이 살아있는 user activation만** 쓰므로 스트림 획득(`getMediaStreamId`)을 핸들러의 **첫 await**로 빼는 게 전제다(그래야 실패 시점에 activation이 남아 곧장 picker를 띄운다 — POSTMORTEM 참조). 사용자가 picker를 취소(`NotAllowedError`)하면 조용히 no-op.

즉 **"탭 녹화"를 눌러도 결과 소스가 `screen`이 될 수 있다** — 아래 3종 표는 진입 경로 기준이고, 탭 녹화는 실패 시 화면 녹화 경로로 전이한다.

---

## 5. sidePanel

### 전역 비활성화 패턴

```
background/index.ts:25 — disableGlobalSidePanel()
├── chrome.runtime.onInstalled → 호출
└── chrome.runtime.onStartup  → 호출
```

설치/시작 시 전역 패널을 비활성화. 이후 **탭별로** `setOptions({ tabId, enabled: true })` 해야만 열린다.

### 탭별 활성화/비활성화

| 함수 | 위치 | 동작 |
|---|---|---|
| `activateTab()` | `tab-bindings.ts:270` | user gesture → `setOptions({enabled:true})` + `sidePanel.open()` + 활성화 URL 저장(`sidePanel:url:{tabId}`, `tab.url`을 읽을 수 있을 때만). **URL 지원 여부를 보지 않는다** — 미지원 페이지에서도 열고 패널이 안내를 그린다 |
| `apply()` | `tab-bindings.ts:45` | 탭 전환·URL 변경 시 — **activated면** path 재등록, 아니면 비활성화. 지원 여부는 보지 않는다(보면 방금 연 패널을 다음 `onActivated`가 닫는다) |
| `deactivatePanelIfCrossOrigin()` | `tab-bindings.ts` | origin 비교 → same-origin 유지, cross-origin은 커버 URL(http/https, 파일 접근 토글 ON인 file:)이면 유지·판독된 미지원 URL이면 유지(세션만 제거)·비커버 지원 URL(토글 OFF인 file:)이면 닫기/deferred |

### sidePanel.open() 호출 조건

`sidePanel.open()`은 user gesture 컨텍스트에서만 호출 가능. 코드베이스에서 **단 한 곳**에서만 호출:

```
tab-bindings.ts:281 — activateTab() 내부
```

트리거: `action.onClicked` (아이콘 클릭 / `_execute_action` 단축키) 또는 `contextMenus.onClicked`. 둘 다 동기 이벤트 핸들러에서 즉시 호출 → user gesture 유지.

### 패널 종료/유지 정책

`deactivatePanelIfCrossOrigin()`이 `tabs.onUpdated` `status:loading` 시점에 호출되어 패널을 닫을지 유지할지 결정한다.

**기준 URL 결정**: 에디터 세션의 `target.url` → 없으면 `activateTab()`에서 저장하고 패널을 유지하는 이동마다 갱신한 최근 URL(`sidePanel:url:{tabId}`) → 둘 다 없으면 비교 불가로 패널 유지.

**분기표** (`<all_urls>`가 required라 광역 권한은 항상 보유 → 호출부가 `broadGranted=true` 고정, cross-origin 행은 **새 URL의 커버 여부** 기준):

| 네비게이션 | 세션 상태 | 동작 |
|---|---|---|
| same-origin | 보존/비보존 무관 | 패널 유지. 비보존이고 page key 변경 시 stale 세션만 제거 |
| cross-origin + 커버 URL(http/https 지원 URL, 또는 파일 접근 토글 ON인 `file:`) | 보존/비보존 무관 | same-origin과 동일 취급 — 패널 유지, 비보존이면 stale 세션만 제거. deferred 미발생 |
| cross-origin + 비커버 + **판독된 미지원 URL**(`chrome://`·웹스토어) | 비보존 | **패널 유지** + 세션만 제거 — 패널이 "캡처할 수 없습니다" 안내를 그린다 |
| cross-origin + 비커버 + **판독된 지원 URL**(`file:`, 파일 접근 토글 OFF) | 비보존 (idle 포함) | 패널 닫기 + `setActivated(false)` + 세션 제거 |
| cross-origin + 비커버 | 보존 (drafting/previewing/done/video) | 패널 유지, `activeTabExpiredDeferred` 메시지 전송 → idle 복귀 시 만료 다이얼로그 |
| **URL 판별 불가** | 비보존 | 출발지로 가른다 — 이전 URL이 지원이면 닫기(`file:` 보호), 이미 미지원이면 패널 유지 |

`chrome.permissions.contains` 조회는 제거됐다(`broadGranted=true` 고정). `file:`은 지원 URL이고 광역 커버 여부는 Chrome '파일 URL 액세스' 토글에 달렸다 — `deactivatePanelIfCrossOrigin`이 `chrome.extension.isAllowedFileSchemeAccess()`를 실측(실패 시 false 폴백)해 넘긴다(토글 ON이면 커버·유지, OFF면 닫힘/만료 분기). 미보유 분기는 프로덕션 도달 불가 — `resolveNavigationAction` 순수함수 테스트의 회귀 자산으로만 남는다.

### 세션 보존 규칙

`shouldPreserveSession()` (`tab-bindings.ts:86`): 네비게이션 중에도 패널을 유지할 captureMode/phase 조합.

| captureMode | phase | 보존 여부 |
|---|---|---|
| `video` | 모든 phase | O — 녹화 중단 방지 |
| `screenshot` | `drafting` / `previewing` / `done` | O |
| `element` | `drafting` / `previewing` / `done` | O |
| `freeform` | `drafting` / `previewing` / `done` | O |
| 그 외 | | X — 비보존 |

### Deferred 권한 만료 (보존 상태 전용)

보존 상태에서 cross-origin 네비게이션이 감지되면:

```
tab-bindings.ts → cross-origin + preserved
  → chrome.runtime.sendMessage({ type: "activeTabExpiredDeferred", tabId })

usePickerMessages.ts
  → 메시지 수신 → setActiveTabExpiryDeferred(true) (sidepanel/lib/capture-error.ts — 이 사이 캡처 실패 토스트는 억제)
  → useEditorStore.subscribe로 phase 감시
  → phase === "idle" 전환 시 → onPickerPermissionExpired.fire()
  → 만료 다이얼로그 → window.close()
```

idle 복귀 전 정지 캡처·freeform 진입에서 권한 실패가 감지되면 만료 다이얼로그를 띄운다. 탭 녹화의 스트림 권한 실패는 `startScreenCapture(..., { preferTab: true })`로 폴백한다.

---

## 6. storage

### chrome.storage.session (브라우저 재시작 시 소멸)

| 키 | 데이터 | 사용처 |
|---|---|---|
| `sidePanel:activated` | `number[]` (tab ID 목록) | `tab-bindings.ts:13` — 패널 활성화 탭 추적. **미지원 탭도 들어온다**(`activateTab`이 URL을 보지 않으므로). `onRemoved`가 무조건 정리 |
| `sidePanel:url:{tabId}` | `string` (활성화 시 저장하고 패널 유지 이동마다 갱신하는 최근 URL) | `tab-bindings.ts:14` — idle 상태 origin 비교 fallback. `chrome://` 등 `tab.url`을 못 읽는 탭에서는 **기록되지 않고**, 그 부재가 `deactivatePanelIfCrossOrigin`의 조기 return으로 이어져 패널이 유지된다 |
| `editor:{tabId}` | `EditorSnapshot` 전체 에디터 상태 | `useEditorSessionSync.ts` — 300ms 디바운스 저장·수화 |
| `pendingPrunedAt` | `number` (timestamp) | `pending-log-prune.ts:89` — 브라우저 세션당 1회 정리 가드 |

### chrome.storage.local (브라우저 재시작 후에도 유지)

| 키 | 데이터 | 사용처 |
|---|---|---|
| `bugshot-settings` | 플랫폼 계정·OAuth 토큰·submit 기본값·titlePrefix·Webhook URL/시크릿/요청 헤더/전송 형식/JSON 템플릿 | `settings-store.ts` (Zustand persist), `settings-storage.ts` (bg 직접 접근) |
| `bugshot-issues` | `IssueRecord[]` 이슈 기록 | `issues-store.ts` (Zustand persist + 레코드 단위 `merge`), `sidepanel/lib/issues-sync.ts` (`storage.onChanged` 구독 — 다른 사이드패널 인스턴스의 write를 읽어 rehydrate) |
| `bugshot-app-settings` | 테마·언어(UI/AI 출력/이슈 본문 3축)·이슈 섹션 구성·LLM 설정(**BYOK·무료 연결 API 키 포함** — `app-settings-adapter`가 Web Lock 안에서 최신 설정에 변경 의도를 병합하고 API 키를 난독화해 넣는다. 평문은 아니지만 **암호화도 아니다**)·replay 활성화·**파일 첨부 활성화**(`attachmentsEnabled`, 기본 off)·**재현 과정 AI 자동 채움**(`autoReproPrefill`, 기본 on)·녹화 모드(tab/screen)·스타일 편집 뷰 | `settings-ui-store.ts` + `app-settings-adapter.ts` |
| `bugshot:install-id` | 익명 설치 ID (UUID, 최초 1회 생성) | `background/analytics.ts` — PostHog `distinct_id` |

### IndexedDB (Chrome 권한 불요 — 저장 데이터 레퍼런스)

스크린샷·영상·사용자 첨부 **blob**, network/console/action 로그, 본문 inline 이미지와 어노테이션 전 원본은 `chrome.storage`가 아니라 IndexedDB(`src/store/blob-db.ts`)에 저장된다. `storage` 권한과 무관하지만(웹 표준 API), 정리(prune) 시 위 `chrome.storage.session`/`local`의 레코드를 역참조해 고아 blob을 지운다. `submissionRecovery` 저장소에는 제출 복구 기록과 제출용 생성 파일도 저장한다. 만료된 복구 파일은 `expireSubmissionRecovery`가 정리한다. privacy 문서의 "저장하는 정보"와 대조할 때 이 경로를 빠뜨리지 말 것.

### 페이지 sessionStorage (Chrome 권한 불요 — 저장 데이터 레퍼런스)

pre-arm 게이트 플래그 `__bugshot_recorder_active__`=`"1"`을 **방문 페이지의** sessionStorage에 쓴다(`content/recorder-prearm.ts`). `setSentinel` 시 기록하고 clear하지 않으며 탭 종료 시 소멸한다 — 다음 로드의 레코더가 document_start에 **동기로** 읽어야 해서 `chrome.storage.session`(비동기)으로 대체할 수 없다. same-origin 페이지가 읽고 쓸 수 있는 값이라 위조 가능하고, 그 오염 창은 `PREARM_GRACE_MS`(60초) 유예 타이머로 유한화한다(ARCHITECTURE.md "활성 게이트"). privacy 문서 §2의 동명 항목과 대조할 것.

### 클립보드 (Chrome 권한 불요 — 전송 데이터 레퍼런스)

`navigator.clipboard.write`로 **스크린샷 blob과 이슈 본문 HTML이 OS 클립보드로 나간다**(`sidepanel/tabs/PreviewPanel.tsx`의 이미지·본문 복사, `components/NetworkLogContent.tsx`의 Copy as cURL, `sidepanel/lib/codeCollapseShell.ts`의 미리보기 코드블록 원문 복사(로그·본문 일부가 담길 수 있다), `log-viewer/App.tsx` — 여기는 확장 밖 웹 페이지 컨텍스트). `clipboardWrite` 권한 없이 동작하는 건 전부 user gesture 경유라서다. 확장이 통제하지 못하는 표면으로 데이터가 나가는 경로이므로 privacy 문서와 대조할 것.

### 로컬 다운로드 (Chrome 권한 불요 — 저장 데이터 레퍼런스)

스크린샷·영상·로그·사용자 첨부·복구 파일은 Blob URL과 `<a download>`로 내려받는다(`downloadCapture.ts`·`downloadAttachment.ts`·`attachmentRecovery.ts`·`buildEditorCapture.ts`). 독립 log-viewer의 JSON·HAR 다운로드도 같은 방식이다. `chrome.downloads` API나 `downloads` 권한은 사용하지 않는다.

### navigator.userAgent (Chrome 권한 불요 — 전송 데이터 레퍼런스)

`navigator.userAgent`/`userAgentData`로 브라우저·OS 버전을 읽어 **재현 환경 표에 실어 8개 플랫폼 또는 Custom Webhook으로 제출**한다(`sidepanel/lib/buildEditorCapture.ts`, `sidepanel/lib/osInfo.ts`). 권한은 불요지만 이슈 본문에 실제로 나가는 값이다.

### 쓰기 패턴 특이사항

- **session quota 초과 대응** (`useEditorSessionSync.ts`): 이미지 필드를 제거한 "lite" 스냅샷으로 폴백. 3연속 실패 시 저장 중단 + `onSessionSaveExhausted` 발화
- **bg ↔ sidepanel 동기화** (`sidepanel/lib/settings-sync.ts:installSettingsSync` — `main.tsx`에서 설치): bg가 OAuth 토큰을 `chrome.storage.local`에 직접 쓰면 `onChanged` 리스너가 Zustand 재수화 트리거
- **세션 외부 삭제 감지** (`useEditorSessionSync`의 `storage.onChanged`): `session` area의 editor 키가 null이 되면(bg에서 `remove` 호출) 세션 만료/리셋 처리

---

## 7. identity

`chrome.identity.launchWebAuthFlow()`로 OAuth 인증 팝업을 띄운다. `chrome.identity.getRedirectURL()`로 extension의 redirect URI를 생성한다.

### Chrome 내장 AI 모델 준비

`LanguageModel.availability()`는 설치 상태를 조회하고, AI 설정의 명시적 **모델 준비** 클릭에서 `LanguageModel.create({ monitor })`를 호출하면 Chrome이 모델 다운로드를 관리한다. 확장의 `chrome.downloads` API·`downloads` 권한은 쓰지 않으며 캡처 데이터를 외부로 보내지 않는다. Chrome 지원 환경과 사용자 activation이 필요하고, 상태 조회·자동 재현 생성에서는 모델 다운로드를 시작하지 않는다.

### 무료 AI 연결

OpenRouter는 사이드패널의 `openrouter-auth.ts` → `free-llm.ts`에서 `chrome.identity.launchWebAuthFlow()`를 사용한다. `getRedirectURL()`로 받은 콜백 주소와 PKCE S256·state를 인증 페이지에 보내고, 인가 코드·verifier를 `https://openrouter.ai/api/v1/auth/keys`로 직접 교환한다. client secret·OAuth 프록시를 사용하지 않는다. 모델 목록 조회와 선택 모델 확인(`ping`, `max_tokens: 16`)도 필수 `<all_urls>`로 커버되며 사용자 콘텐츠를 보내지 않는다. 발급 키는 모델 선택 전까지 메모리에만 두고 창을 닫으면 폐기한다. 선택 확정 후에는 `bugshot-app-settings`에 난독화 저장하며, 연결 해제는 로컬 설정만 지우고 OpenRouter 계정의 키를 폐기하지 않는다.

Gemini는 `chrome.windows.create({ type: "popup", width: 520, height: 760 })`로 AI Studio 키 발급 페이지를 연다. 위치는 Chrome 기본값을 사용한다. `windows.create` 자체에는 별도 `windows` 권한이 필요하지 않으므로 manifest 권한 추가는 없다. 붙여넣은 키는 공용 `connectProvider`의 모델 목록 조회로 검증한다.

### 플랫폼별 OAuth 흐름

| 플랫폼 | 인증 URL | 토큰 교환 | PKCE | Proxy 필요 | Refresh | 요청 scope |
|---|---|---|---|---|---|---|
| Jira | `auth.atlassian.com/authorize` | `${PROXY}/token` | X | O | `${PROXY}/token` (refresh_token) | `read:jira-user` `read:jira-work` `write:jira-work` + granular 3종 `read:board-scope:jira-software` `read:project:jira` `read:sprint:jira-software` + `offline_access` (`oauth.ts:SCOPES`) |
| GitHub | `github.com/login/oauth/authorize` | `${PROXY}/github/token` | X | O | `${PROXY}/github/refresh` | `repo` `user:email` (`github-oauth.ts:15`) |
| Linear | `linear.app/oauth/authorize` | `api.linear.app/oauth/token` | O (S256) | X | `api.linear.app/oauth/token` | `read` `write` `issues:create` (쉼표 구분 — `linear-oauth.ts:16`) |
| Notion | `api.notion.com/v1/oauth/authorize` | `${PROXY}/notion/token` | X | O | 없음 (토큰 무기한) | — (scope 파라미터 없음. `owner=user`만 보내고 권한은 integration 설정이 정한다) |
| GitLab | `gitlab.com/oauth/authorize` | `gitlab.com/oauth/token` | O (S256) | X | `gitlab.com/oauth/token` | `api` (`gitlab-oauth.ts:17`) |
| Asana | `app.asana.com/-/oauth_authorize` | `${PROXY}/asana/token` | X | O | `${PROXY}/asana/refresh` (refresh_token 비회전) | `default` (`asana-oauth.ts:SCOPES`) |
| ClickUp | `app.clickup.com/api` | `${PROXY}/clickup/token` | X | O | 없음 (토큰 만료 없음) | — (scope 파라미터 없음. 앱 설정이 정한다) |
| Slack | `slack.com/oauth/v2/authorize` | `${PROXY}/slack/token` (oauth.v2.access) | X | O | 없음 (user token 만료 없음) | **user_scope** `chat:write` `channels:read` `groups:read` `im:read` `mpim:read` `files:write` `users:read` (`slack-oauth.ts:12` — bot token이 아니라 user token이라 `user_scope` 파라미터) |

**scope 확대는 기존 토큰에 소급되지 않는다.** access token의 scope는 동의 시점에 고정되고 refresh 요청은 `scope`를 싣지 않으므로(`refreshOAuthToken`), scope를 늘려도 **이미 연결한 사용자는 재연동 전까지 새 권한을 못 받는다**. 그 사용자에겐 새 기능이 빈 결과로 degrade되고(Jira 스프린트 목록이 그 사례) 강제 재동의는 하지 않는다. 반대로 필요한 scope 하나가 빠지면 관련 호출이 전부 같은 401 `scope does not match`로 떨어져 "추가했는데도 안 된다"로 보인다 — Jira agile은 `read:board-scope:jira-software`만으로는 부족하고 `read:project:jira`까지 있어야 `GET /board`가 200을 준다.

### 토큰 저장

플랫폼 OAuth/PAT 토큰은 `chrome.storage.local`의 `bugshot-settings` 키 아래 `accounts.{platform}.auth`에 저장. Custom Webhook URL·시크릿·요청 헤더·전송 형식·JSON 템플릿도 `accounts.webhook`에 평문으로 저장한다. **BYOK·무료 연결 LLM API 키는 여기가 아니다** — `bugshot-app-settings`의 `llm.apiKey`에 난독화 상태로 들어간다(위 §6).

bg service worker에서 직접 읽기/쓰기:
- `settings-storage.ts` — `readStoredAuth()`, `writeStoredOAuthTokens()` 등

저장 계정 요청은 같은 grant의 인증만 사용한다. 다섯 회전형 제공자의 `grantId`는 연결마다 발급하고 회전 중 유지하며, 기존 인증은 최초 사용 시 원 토큰을 대조해 승격한다. 연결 후보의 프로필 조회·refresh는 기존 저장 계정과 분리하고 최종 연결 때 갱신된 후보를 저장한다. 패널 설정·migration·토큰 갱신은 동일 Web Lock의 최신 봉투 transaction을 공유한다. 계정 교체·해제 및 저장 실패는 현재 계정의 만료 안내로 처리하지 않는다.

### 토큰 갱신 (Pre-refresh + 401 재시도)

| 플랫폼 | Pre-refresh 임계값 | 401 재시도 | 갱신 중복 방지 |
|---|---|---|---|
| Jira | 60초 (`jira-api.ts:TOKEN_REFRESH_THRESHOLD_MS`) | O (`authedFetch`) — **단 4경로는 제외** — agile 3경로(`jiraFetch(…, retryOn401=false)`: board 목록·보드별 sprint·sprint 단건)와 **agile이 아닌 `jira.sprintFieldMeta`**(`messages.ts` 핸들러가 `getSprintFieldMeta(…, false)`. 같은 함수라도 제출 경로(`createIssue`)는 `true`라 호출부가 선택을 강제받는다). 가르는 축은 엔드포인트가 아니라 **"만료 안내를 띄워도 되는 호출인가"**다 — scope 미비 401은 refresh로 안 풀리는 영구 조건이라 재시도가 회전형 refresh token만 소모하고 전역 재인증 안내를 오발화한다 | `authContext.ts:createGrantRefresh`의 grant·문맥별 Promise 공유 |
| GitHub | 60초 (`github-api.ts:97` → `background/lib/createRefreshRunner.ts`) | O (`authedFetch`) | `authContext.ts:createGrantRefresh`의 grant·문맥별 Promise 공유 |
| Linear | 60초 (`linear-api.ts:52`) | O (`authedGraphQL`) | `authContext.ts:createGrantRefresh`의 grant·문맥별 Promise 공유 |
| Notion | — | 401 시 `OAuthError` throw → 재인증 안내 | — |
| GitLab | 60초 (`gitlab-api.ts`) | O (`authedFetch`, OAuth 한정) | `authContext.ts:createGrantRefresh`의 grant·문맥별 Promise 공유 |
| Asana | 60초 (`asana-api.ts:90` → `background/lib/createRefreshRunner.ts`) | O (`authedFetch`, OAuth 한정) | `authContext.ts:createGrantRefresh`의 grant·문맥별 Promise 공유 |
| ClickUp | 없음 (토큰 만료 없음) | X | 없음 — 401은 곧 권한 박탈 → 재연결 (`clickup-api.ts`) |
| Slack | 없음 (user token 만료 없음) | X | 없음 — `ok:false`(`token_revoked`/`invalid_auth`)는 곧 권한 박탈 → 재연결 (`slack-api.ts`) |

### OAuth 에러 처리

- `OAuthError` (`oauth/errors.ts` — `oauth.ts`가 re-export): `cancelled`, `platform`, `notConfigured`, `launchFailed`, `refreshFailed`, `reason` 필드 포함
- bg의 `background/oauth.ts:serializeOAuthError`가 취소는 상태 코드 없이 `oauthCancelled`, 설정 누락은 400 + `oauthNotConfigured`, 인증 창 실행 실패는 400 + `oauthLaunchFailed`, refresh 실패만 401 + `oauthRefreshFailed`로 직렬화한다. 일반 최초 연결 실패는 400이다. `lib/connectLane.ts`의 `inConnectLane`·`inRefreshLane`이 연결과 갱신을 구분하며, `launchOAuthWebFlow`가 팝업·로드·동시 실행 실패를 분류한다
- `notConfigured`(env 미설정)는 401이 아니라 **400 + `oauthNotConfigured`**로 직렬화한다 — 401로 내면 연동한 적도 없는 사용자에게 재로그인 프롬프트가 뜬다
- `onOAuthExpired` 이벤트 (`lib/app-events.ts`): refresh 실패 시 `lib/bg-client.ts`의 `sendBg`가 reject **이전에** 발화 → 재인증 UI 표시
- 사용자 취소 코드: `access_denied` (전 플랫폼), `user_cancelled_login`/`user_cancelled_authorize` (Jira), `user_denied` (Notion)

### Env 가드

구성 판정은 `oauth/config.ts`의 `OAUTH_CONFIG` 테이블 + `isConfigured()` 단일 경로 — `messages.ts`의 `*.oauth.available` 핸들러가 이 판정으로 OAuth UI 노출을 결정한다.

| 플랫폼 | 필요 env |
|---|---|
| Jira | `VITE_ATLASSIAN_CLIENT_ID` + `VITE_OAUTH_PROXY_URL` |
| GitHub | `VITE_GITHUB_CLIENT_ID` + `VITE_OAUTH_PROXY_URL` |
| Linear | `VITE_LINEAR_CLIENT_ID` |
| Notion | `VITE_NOTION_CLIENT_ID` + `VITE_OAUTH_PROXY_URL` |
| GitLab | `VITE_GITLAB_CLIENT_ID` |
| Asana | `VITE_ASANA_CLIENT_ID` + `VITE_OAUTH_PROXY_URL` |
| ClickUp | `VITE_CLICKUP_CLIENT_ID` + `VITE_OAUTH_PROXY_URL` |
| Slack | `VITE_SLACK_CLIENT_ID` + `VITE_OAUTH_PROXY_URL` |

env 누락 시 해당 플랫폼의 OAuth 버튼이 UI에서 자동 비활성화. (GitLab·Asana·ClickUp은 OAuth 미구성이어도 PAT/토큰 연결은 가능. Slack은 OAuth 전용이라 env 누락 시 연결 자체가 불가.)

### 이중 인증 모드

**Slack을 제외한** 모든 플랫폼은 OAuth 외에 API Key/PAT 인증도 지원. discriminated union의 `kind` 필드로 구분(Slack은 `SlackAuth = SlackOAuthAuth` 단일 — BYOK 없음):

| 플랫폼 | OAuth 타입 | 대안 타입 |
|---|---|---|
| Jira | `JiraOAuthAuth` | `JiraApiKeyAuth` (email + API token + baseUrl) |
| GitHub | `GithubOAuthAuth` | `GithubPatAuth` (PAT) |
| Linear | `LinearOAuthAuth` | `LinearApiKeyAuth` |
| Notion | `NotionOAuthAuth` | `NotionApiKeyAuth` (Internal Integration Token) |
| GitLab | `GitlabOAuthAuth` (baseUrl 포함) | `GitlabPatAuth` (PAT + self-managed baseUrl) |
| Asana | `AsanaOAuthAuth` | `AsanaPatAuth` (PAT) |
| ClickUp | `ClickupOAuthAuth` (만료·refresh 없음) | `ClickupPatAuth` (`pk_` 토큰) |
| Slack | `SlackOAuthAuth` (user token, 만료·refresh 없음) | ❌ 없음 (OAuth 전용) |

API Key/PAT 모드는 OAuth 인프라(refresh, proxy, identity API)를 일절 거치지 않는다. (GitLab self-managed 호스트도 필수 `<all_urls>`로 커버된다. `requestHostPermission` 호출은 남아 있지만 이미 보유한 권한이다.)

---

## 8. commands

1개 단축키만 등록.

| 커맨드 | 기본 키 (Mac) | 동작 |
|---|---|---|
| `_execute_action` | `Cmd+Shift+E` | 사이드 패널 토글 (`action.onClicked` 발화) |

`_execute_action`은 Chrome이 내부 처리해 `action.onClicked`를 발화하므로 별도 `onCommand` 리스너가 필요 없다. `background/index.ts:getActionShortcut()`이 `chrome.commands.getAll()`로 현재 할당 키를 조회해 context menu 타이틀에 표기한다.

### 마이그레이션 (캡처 단축키 제거 — 무손실)

이전 버전의 캡처 단축키 3개(`capture-element`/`capture-screenshot`/`capture-video`)는 제거됐다. 단축키는 manifest `commands`로만 관리되고 chrome.storage/zustand에 영속값이 없으므로 마이그레이션 코드가 불필요하다. 업데이트 시 Chrome이 사라진 command의 키바인딩만 자동 정리하고, **`_execute_action`(사용자 재할당 키 포함)과 모든 영속 설정은 보존**된다. 캡처는 진입 화면 버튼으로 동일하게 가능.

---

## 9. contextMenus

### 설정

```
background/index.ts:42 — setupContextMenu()
├── runtime.onInstalled → 호출
├── runtime.onStartup  → 호출
└── 직렬화 Promise 체인으로 중복 ID 방지
```

단일 메뉴 항목: `bugshot-activate` — "BugShot — ⌘⇧E" (단축키 있으면 표시).

### 클릭 핸들러

```
background/index.ts:73 — contextMenus.onClicked
  → activateTab(tab) — 사이드 패널 활성화 (user gesture 제공)
```

---

## 10. webNavigation

### 리스너 2개

#### onBeforeNavigate — 로그 꼬리 보존

```
background/index.ts:116 — webNavigation.onBeforeNavigate
├── frameId !== 0 → 무시 (메인 프레임만)
├── 현재 tab.url을 navUrlPromise Map에 저장 (onCommitted에서 사용 — 세션 검사보다 먼저, 무조건)
├── editor:{tabId} 세션 없음 → 무시 (패널 미바인딩 탭)
└── networkRecorder.sync + consoleRecorder.sync + actionRecorder.sync 메시지 전송
```

**목적**: 페이지 떠나기 직전에 MAIN world의 네트워크/콘솔/액션 로그 버퍼를 사이드패널 누적기로 flush. 이 타이밍에 기존 페이지의 content script는 아직 살아있어 메시지 수신 가능. (정상 흐름에서는 레코더가 ~200ms trailing throttle로 이미 stream 중이라 이 sync는 마지막 꼬리 보강.)

#### onCommitted — frame commit 통지 + 로그 초기화 판정

```
background/index.ts:137 — webNavigation.onCommitted
├── frameId !== 0 (iframe) → 활성 세션 있으면 frameCommitted 메시지 전송
│   └── 사이드패널이 보유 sentinel을 그 프레임에 재발행
│       (broadcast 이후 커밋된 cross-origin iframe을 로그 캡처에 합류)
├── (메인 프레임) frameCommitted(frameId:0) 무조건 전송 — 세션 검사 없이,
│   storage 조회보다 먼저 (commit 순서대로 알려야 이전 document에서 큐잉된
│   picker lifecycle을 documentId gate로 막을 수 있다)
│   └── 수신부 usePickerMessages: sentinel 재발행 + currentFrameDocuments 갱신
│       + phase === "picking"이면 restartPickerInFrame
├── (메인 프레임) navUrlPromise에서 이전 URL 꺼냄
├── shouldClearLogs(prevUrl, newUrl, transitionType)
│   ├── cross-origin → true (다른 사이트 로그 무관)
│   ├── reload → true (DevTools UX — 새로고침 시 리셋)
│   └── same-origin 내부 이동 → false (멀티페이지 디버깅용 보존)
├── editor:{tabId} 세션 없음 → 무시
└── logClear 메시지 전송 → 사이드패널 clearNetworkLog/clearConsoleLog/clearActionLog
    (`shouldPreserveBackgroundLogs` 구간 — recording + drafting/previewing/done — 에서는 무시)
    (frozen phase에서는 무시)
```

`shouldClearLogs()` 위치: `src/lib/navigation-clear.ts`.

---

## 11. host_permissions (고정)

설치 시 부여되는 `host_permissions`는 **`<all_urls>` 단일 항목**이다. 아래 표는 manifest 권한 목록이 아니라 **그 광역 권한으로 실제 어디에 트래픽이 나가는지(기능 ↔ 호스트 매핑)**다 — 각 행의 호스트는 별도 권한이 아니라 `<all_urls>`로 커버된다. (과거엔 이 호스트들을 `host_permissions`에 개별 나열했으나 전부 중복이라 제거 — §1 참조.)

| 호스트 (트래픽 대상) | 사용 기능 | API 호출 위치 |
|---|---|---|
| 모든 페이지 | picker·로그 레코더 주입 + `captureVisibleTab`(화면·페이지 전체 캡처 + 30s Replay) + BYOK LLM 동봉 프리셋 8종(OpenAI·Anthropic·Gemini·Mistral·Groq·Together·OpenRouter·Ollama(localhost))·사용자 임의 baseUrl·GitLab self-managed 임의 origin fetch + 무료 Gemini 모델 조회·OpenRouter 키 교환/모델 조회/선택 모델 확인 + cross-origin stylesheet 원문 fetch(스타일 보강) | `picker.ts`, `recorder-bridge.ts`, `recorders-entry.ts`, `background/messages.ts`(captureVisibleTab·fetchCssSheets), `ai-provider.ts`, `free-llm.ts`(OpenRouter 키 교환·모델 조회·선택 모델 확인) |
| `*.atlassian.net` | Jira REST API (API Key 모드). **`*.atlassian.net` 한정이 아니다** — `baseUrl`이 사용자 자유 입력이라 Jira Server/DC 자체호스팅 origin도 대상이고, `assertCredentialSafeBase`가 https(+loopback)만 강제한다 | `jira-api.ts` — `${baseUrl}/rest/api/3/*` + `${baseUrl}/rest/agile/1.0/*`(board·sprint 조회) |
| `api.atlassian.com` | Jira OAuth API + accessible-resources | `jira-api.ts` — `/ex/jira/{cloudId}/rest/{api/3,agile/1.0}/*`, `oauth.ts` — `/oauth/token/accessible-resources` |
| Jira 발급 media/CDN URL | 첨부 업로드 후 redirect를 따라 byte-range GET/HEAD로 media ID 판별(고정 host 아님) | `jira-api.ts` — `getMediaFileId` |
| `auth.atlassian.com` | Jira OAuth authorize (launchWebAuthFlow — host_permission 불요) | `oauth.ts` — `launchWebAuthFlow` URL |
| `api.github.com` | GitHub REST API | `github-api.ts` — repos, issues, users |
| `github.com` | GitHub 파일 업로드 page injection + 에셋 업로드 정책(`github.com/upload/policies/assets`) | `github-upload.ts` — 전용 비활성 탭을 열어 `executeScript({world:"MAIN"})` |
| GitHub 발급 S3 업로드 URL | 정책 응답의 동적 `policy.upload_url`로 실제 바이트 multipart POST (고정 host 아님) | `github-upload.ts` — `policy.upload_url` |
| `api.linear.app` | Linear GraphQL + OAuth token | `linear-api.ts`, `linear-oauth.ts` |
| `linear.app` | Linear OAuth authorize (launchWebAuthFlow라 host_permission 불요) | `linear-oauth.ts` |
| Linear 발급 업로드 URL | `requestFileUpload`가 반환하는 pre-signed URL로 첨부 바이트 PUT (고정 host 아님) | `linear-api.ts` — `uploadUrl` |
| `api.notion.com` | Notion REST + OAuth authorize (token 교환은 proxy) | `notion-api.ts`, `notion-oauth.ts` |
| Notion 발급 업로드 URL | `/file_uploads` 응답의 동적 `upload_url`로 스크린샷·영상·logs.html·사용자 첨부 multipart POST. Bearer 토큰을 싣기 전에 `https://api.notion.com/v1/file_uploads/{id}/send` 형태(https·host·userinfo 없음·경로)인지 확인하고 아니면 요청 없이 거부 | `notion-api.ts` — `sendFileUpload` |
| `gitlab.com` | GitLab REST + OAuth token (gitlab.com 한정) | `gitlab-api.ts`, `gitlab-oauth.ts` |
| `app.asana.com` | Asana REST + OAuth authorize (token 교환은 proxy) | `asana-api.ts`, `asana-oauth.ts` |
| `api.clickup.com` | ClickUp REST (task 생성·첨부 업로드·본문 갱신) | `clickup-api.ts` |
| `app.clickup.com` | ClickUp OAuth authorize (`launchWebAuthFlow`라 host_permission 불요. token 교환은 proxy) | `clickup-oauth.ts` |
| `slack.com` | Slack Web API (메시지 전송·채널/DM·멤버 조회·files 2-step 업로드) + OAuth authorize. files 업로드 2단계의 multipart POST는 Slack이 런타임 반환하는 `upload_url`(`*.slack.com` 등)로 나가고 이것도 `<all_urls>` 커버 | `slack-api.ts`, `slack-oauth.ts` |
| `in.bug-shot.com` (`VITE_POSTHOG_HOST` — PostHog 관리형 리버스 프록시, CNAME으로 PostHog Cloud 직결. `vite.config.ts`가 define으로 값을 박고, env가 비어도 `resolvePostHogHost` 폴백이 같은 프록시라 **PostHog Cloud로 직행하는 경로가 없다**) | 익명 분석 — 이슈 제출·**플랫폼 연결 시도**(`platform_connect`, 플랫폼·성공/취소/실패 + 사유 분류 동봉)·**AI 연결**(`llm_connect`, 프로바이더 프리셋 ID 또는 custom·경로 free/byok·결과 success/cancelled/failed 동봉 — `sidepanel/lib/track-llm.ts`가 bg 경유로 발화)·연동 해제·설치(`extension_installed`, 확장 버전 동봉)·패널 열기(`sidepanel_opened`, `page_supported` 동봉) 집계. 패널 열기·이슈 제출에만 `ui_locale`·`report_locale_setting`·`report_locale` 동봉(AI 언어 제외)(`$ip:"0.0.0.0"`·geoip 비활성·person profile 미생성) | `background/analytics.ts` — `/capture/` fetch |
| 플랫폼 아바타·아이콘 CDN | **`fetch`가 아니라 `<img src>` 서브리소스** — GitHub·GitLab(+`secure.gravatar.com`)·Jira·Notion의 사용자 아바타와 Jira 이슈타입 아이콘. 권한은 불요지만 사용자 IP가 그 CDN으로 나간다 | `*/AssigneeCombobox.tsx`·`CcCombobox.tsx`·`jiraFields/{AssigneeField,IssueTypeCombobox}.tsx`·`connect/JiraConnectForm.tsx` |
| 사용자 지정 Webhook origin | 사용자 지정 주소로 리포트·첨부 직접 전송. HTTPS 기본, 사설망 HTTP 예외 허용. 브라우저 쿠키 미전송(`credentials:omit`), 리다이렉트 거부 | `background/webhook-api.ts`, `lib/webhook-url-policy.ts` |
| OAuth proxy origin | OAuth proxy (client_secret 은닉) | `oauth.ts`, `github-oauth.ts`, `notion-oauth.ts`, `asana-oauth.ts`, `clickup-oauth.ts`, `slack-oauth.ts` |

### OAuth Proxy 엔드포인트

| 엔드포인트 | 플랫폼 |
|---|---|
| `${PROXY}/token` | Jira (auth code 교환 + refresh) |
| `${PROXY}/github/token` | GitHub (auth code 교환) |
| `${PROXY}/github/refresh` | GitHub (token refresh) |
| `${PROXY}/notion/token` | Notion (auth code 교환) |
| `${PROXY}/asana/token` | Asana (auth code 교환) |
| `${PROXY}/asana/refresh` | Asana (token refresh, refresh_token 비회전) |
| `${PROXY}/clickup/token` | ClickUp (auth code 교환, refresh 없음) |
| `${PROXY}/slack/token` | Slack (auth code 교환 → user token, refresh 없음) |

Linear·GitLab은 PKCE 지원으로 proxy 불필요 — 각각 `api.linear.app/oauth/token`·`gitlab.com/oauth/token`으로 직접 교환.

---

## 12. 광역 host 권한 (`<all_urls>`, required) 사용처

`<all_urls>`는 `host_permissions`에 required로 선언돼 **설치 시 부여**된다(과거 optional + 런타임 요청 모델은 폐기 — §1 참조). 따라서 `chrome.permissions.contains`/`remove` 기반의 확인·철회 흐름은 코드에서 제거됐고(`chrome.permissions.request`는 BYOK/GitLab의 `requestHostPermission`으로 **잔존** — 이미 보유라 즉시 grant, 아래 §requestHostPermission 잔존 호출 참조), `BROAD_HOST_ORIGINS` 상수(`src/lib/broad-host-origins.ts`)도 삭제됐다.

### 사용처

Custom Webhook의 사용자 지정 origin도 `<all_urls>`로 커버된다. `background/webhook-api.ts`가 URL 정책 검사 후 쿠키 없이 직접 전송하며 리다이렉트를 따르지 않는다.

| 위치 | 용도 |
|---|---|
| `picker.ts` / `recorder-bridge.ts` / `recorders-entry.ts` | 모든 페이지에 picker·로그 레코더 content script 주입 (manifest `content_scripts` 3개 — bridge는 ISOLATED에서 sentinel 수신·데이터 중계, entry는 MAIN에서 console/network/action 후크) |
| `background/messages.ts` (`captureVisibleTab`) | 30s Replay + 스틸 캡처(영역·화면·페이지 전체·요소, 작성 중 추가 요소 캡처 포함) — cross-origin 네비게이션 후에도 캡처 유지(activeTab은 회수되므로 광역 권한이 필요) |
| `tab-bindings.ts` (`deactivatePanelIfCrossOrigin`) | cross-origin 커버 URL(http/https) 이동 시 패널 유지 — `broadGranted=true` 고정(§ 패널 종료/유지 정책 분기표) |
| `LlmConnectDialog.tsx`·`FreeLlmConnectDialog.tsx` (`ai-provider.ts:requestHostPermission` 경유) | BYOK LLM·무료 Gemini 연결 — 임의 baseUrl origin 요청이 `<all_urls>`에 포섭돼 **즉시 grant**(프롬프트 없음) |
| `GitlabConnectForm.tsx` | GitLab self-managed 인스턴스 PAT 연결 — `requestHostPermission` 공유, 동일하게 즉시 grant |
| `content/css-source-cache.ts` | **content(페이지 컨텍스트) stylesheet fetch** — **same-origin 한정**으로 `<link rel=stylesheet>` 원문을 `fetch(href, {credentials:"omit"})`로 직접 읽는다(cross-origin href는 fetch 전에 origin 대조로 스킵하고 아래 background 경로에 위임한다 — CORS가 허용된 cross-origin이라도 이 경로로는 안 읽는다). **`isFetchableSheetUrl` SSRF 가드는 아래 background 경로 전용이라 여기엔 안 걸린다** — 페이지 자신의 권한으로 나가는 요청이라 확장 권한 상승이 없고(브라우저 CORS가 경계), background 경로는 그 경계를 우회하므로 가드가 거기 붙는다 |
| `background/messages.ts` (`fetchCssSheets`) | cross-origin stylesheet 원문 fetch — content가 보낸 page-controlled href를 CORS 우회로 읽어 스타일 specified 값 보강. http(s) 공개 호스트 한정(SSRF 가드 `lib/ssrf-guard.ts` `isFetchableSheetUrl` — loopback·사설·link-local 차단), `credentials:omit` · `redirect:manual` · CSS content-type(빈 content-type도 거부) · 2MB 캡 · 요청당 시트 50개 캡 |

### requestHostPermission 잔존 호출

`ai-provider.ts`의 `requestHostPermission(baseUrl)`는 코드에 남아있다(BYOK·GitLab self-managed). `<all_urls>`를 required로 보유하므로 하위 origin 요청은 프롬프트 없이 통과하는 것으로 **관측**된다 — 다만 이건 테스트가 없는 런타임 동작이고(`optional_host_permissions` 미선언 상태에서 Chrome이 어떻게 resolve하는지는 코드로 확정 불가), 두 호출부 모두 `!granted` → toast로 방어하므로 어느 쪽이든 안전하다. 함수 제거는 별도 정리 사항.

### 권한 범위 좁히기 (사용자 측)

required 권한이라 설치 시 "모든 사이트의 데이터 읽기/변경"에 동의해야 한다. 사용자가 Chrome 확장 설정에서 site access를 "특정 사이트"·"클릭 시"로 좁히면 광역 동작이 제한될 수 있으나, 코드에는 optional revoke 모델(`permissions.contains` 재확인·자동 비활성화) 분기가 더 이상 없다.

---

## 13. 권한 라이프사이클 다이어그램

### activeTab 라이프사이클

```
[설치]
  ↓
[대기]
  │ 사용자 제스처 (아이콘/단축키/메뉴)
  ↓
[activeTab 부여]
  │ activateTab() → sidePanel.open() + URL 저장
  ↓
[패널 활성] → captureVisibleTab / tabCapture / tabs.get / scripting.executeScript
  │ 네비게이션 발생
  ↓
[origin 비교] (target.url → 없으면 저장된 최근 URL)
  ├─ same-origin → [패널 유지]
  ├─ cross-origin + 커버 URL(http/https 또는 파일 액세스 ON인 file:)
  │   → [패널 유지] (deferred 미발생)
  ├─ cross-origin + 미지원 URL + 비보존
  │   → [패널 유지 + 세션 제거 + 캡처 불가 안내]
  ├─ cross-origin + 파일 액세스 OFF인 file: + 비보존
  │   → [패널 닫기]
  └─ cross-origin + 비커버 + 보존
      → [패널 유지 + deferred 플래그]
         ├─ 정지 캡처·freeform 권한 실패 → [만료 다이얼로그]
         ├─ 탭 스트림 권한 실패 → [화면 공유 선택기로 폴백]
         └─ phase → idle 전환 → [만료 다이얼로그] → OK → close()
```

### 광역 host 권한 (`<all_urls>`, required) 라이프사이클

```
[설치]
  │
  │ "모든 사이트의 데이터 읽기/변경" 동의 (required — 거부 시 확장 미동작)
  ▼
[상시 부여]
  │
  ├─ 30s Replay 토글 ON → captureVisibleTab 폴링 시작 (권한 확인 없음)
  ├─ cross-origin 커버 URL 이동 → 패널 유지 (broadGranted=true 고정)
  ├─ BYOK/GitLab self-managed 연결 → requestHostPermission 즉시 grant (프롬프트 없음)
  └─ 모든 페이지 picker·로그 레코더 주입
```

> 런타임 요청·철회·자동 비활성화 흐름은 없다(required 모델). 사용자가 Chrome 설정에서 site access를 좁히는 것만 가능.

### OAuth 토큰 라이프사이클

```
[미연결]
  │
  │ Connect 버튼 / OAuth 버튼
  ▼
[identity.launchWebAuthFlow()]
  │
  ├─ 사용자 취소 → [무시, 미연결 유지]
  ├─ 에러 → [토스트 에러]
  └─ 성공 → auth code
  │
  ▼
[토큰 교환] (proxy 경유 or 직접)
  │
  ▼
[연결됨] ── API 호출 시 토큰 사용
  │
  ├─ 만료 60초 전 → pre-refresh (자동)
  ├─ 401 응답 → refresh 재시도 (자동)
  ├─ refresh 실패 → onOAuthExpired → 재인증 안내
  ├─ Notion: refresh 없음, 401 시 재인증 안내
  └─ Jira agile(board/sprint): 401 재시도 안 함 — scope 미비는 영구 조건이라
     재시도가 refresh token만 태우고 위 재인증 안내를 오발화한다
  │
  │ 연결 해제 버튼
  ▼
[removeAccount()] → storage에서 삭제 → [미연결]
```


### Internal Jira build storage boundary

The internal profile restricts `chrome.storage.local` to `TRUSTED_CONTEXTS` and validates the sender for Jira background messages. It retains the existing `<all_urls>` capture permission because replay and cross-origin recording depend on it; a locked Jira site is enforced by the Jira API client, not by narrowing capture hosts. See [INTERNAL-JIRA.md](INTERNAL-JIRA.md).
