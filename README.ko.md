<!-- Generated from tools/readme/template.md.in and tools/readme/translations.json with bun run docs:write -->
[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md)

[문서](docs/README.md) · [테스트 범위 및 제한 사항](docs/architecture/capabilities.md) · [변경 내역](CHANGELOG.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge" />
</p>

<h1 align="center">PixelForge</h1>

**PixelForge**는 **ACP**를 통해 PC에 있는 **Codex, Claude Code, OpenCode**에 게임 에셋 제작을 요청할 수 있습니다. 2D 스프라이트, 캐릭터 애니메이션, 스킬 효과, 3D 복셀 모델 등 원하는 것을 설명하세요. 직접 LLM API를 연결하거나 오픈 소스 픽셀 편집기에서 손으로 그려도 됩니다.

![농장, 메카, 던전 기사가 등장하는 PixelForge 픽셀 아트 대장간](docs/media/banner.png)

<p align="center">
  <a href="#acp로-로컬-에이전트-연결하기">ACP 연결</a> · <a href="https://linyshdhhcb.github.io/PixelForge/">온라인으로 PixelForge 체험하기</a> · <a href="https://linyshdhhcb.github.io/PixelForge/en/guide/">픽셀 아트 튜토리얼</a> · <a href="https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe">Windows x64용 다운로드</a> · <a href="#빠른-시작">소스에서 실행하기</a> · <a href="#기능">버전별 기능 비교</a>
</p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

## ACP로 로컬 에이전트 연결하기

**Windows 앱**을 사용하거나 [소스에서 실행](#빠른-시작)하세요. 온라인 데모에서는 PC의 프로그램을 실행할 수 없습니다. PixelForge는 [ACP (Agent Client Protocol)](https://agentclientprotocol.com/get-started/introduction)로 요청을 전달하고 에이전트의 그리기 명령으로 게임 에셋을 만듭니다.

사용할 에이전트에 로그인한 뒤 질문에 답하는지 확인하세요. 아래에서 **하나만** 선택하면 됩니다.

| Agent | 설치할 항목 | 실행 파일 | 실행 인수 |
| --- | --- | --- | --- |
| Codex | [Codex용 ACP 어댑터](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` | 비워 두기 |
| Claude Code | [Claude용 ACP 어댑터](https://github.com/agentclientprotocol/claude-agent-acp) | `claude-agent-acp` | 비워 두기 |
| OpenCode | [OpenCode CLI에 ACP 내장](https://opencode.ai/docs/acp/) | `opencode` | `acp` |

1. **모델 및 에이전트** → **로컬 에이전트** → **설치된 에이전트 찾기**를 열고 원하는 에이전트 옆의 **사용**을 누르세요.
2. **목록에 없나요?** **ACP 레지스트리 열기**에서 어댑터를 검색하고 사용 가능하면 **설치**를 누르세요. 내 계정 권한으로 실행되므로 신뢰하는 프로그램만 설치하세요.
3. **ACP 연결 테스트**를 누르고 성공하면 **에이전트 저장**을 누르세요. 에이전트 계정을 사용하므로 Chat API 키를 따로 입력할 필요가 없습니다. 테스트와 생성에 사용량이 차감되거나 요금이 부과될 수 있습니다.
4. 홈에서 “투명 배경에 금색 자물쇠가 달린 32×32 픽셀 보물 상자를 그려 줘”라고 입력하고 **프로젝트 만들기**를 누르세요. 작업대에서 “자물쇠 색은 유지하고 뚜껑을 열어 줘”라고 요청한 뒤 두 버전을 비교하고 채택하세요.

**ACP와 MCP 중 무엇을 쓰나요?** PixelForge에서 에이전트에 작업을 맡기려면 ACP를, 에이전트에서 PixelForge 도구를 호출하려면 MCP를 사용하세요.

**수동 설정.** **사용자 지정 명령 입력**에서 이름을 정하고 위 표를 참고하세요. OpenCode는 명령에 `opencode`, 인수에 `acp`를 한 줄로 입력합니다. Windows에서는 `.exe` 전체 경로를 사용하세요. JS 어댑터라면 명령은 `node`, 첫 번째 인수는 스크립트 경로입니다. 실패하면 로그인 상태와 ACP v1 및 도구 호출 지원을 확인하세요.

**직접 API를 쓰려면** **내장 에이전트**를 선택하고 **에이전트 저장**을 누르세요. **Chat / Coding 모델**에서 제공업체, Base URL, Model ID, API 키를 입력하고 **연결 테스트** 후 **모델 저장**을 누르세요. 직접 그리려면 홈에서 **자유 창작**을 선택하세요.

## 예제 및 언어

**예제 프로젝트 8개와 다운로드 가능한 에셋 979개를 제공합니다. 에셋은 애니메이션 510개와 정적 이미지 469개로 구성됩니다.** 라이브러리에서는 같은 스킬의 여러 단계를 한데 묶어 총 911개의 카드로 표시합니다. [스타터 매니페스트](starter/manifest.json)의 전체 에셋 수에는 단계별 에셋 68개가 포함되며, 중복을 제외한 미디어 항목은 1969개입니다.

**화면 언어** · 웹 버전, Windows 데스크톱 앱(v0.3.6), 소스에서 실행한 로컬 작업 공간에서 도구 모음을 통해 중국어 간체, 영어, 일본어, 한국어, 스페인어, 브라질 포르투갈어, 러시아어를 선택할 수 있습니다. 처음에는 브라우저 언어를 따릅니다. 브라우저는 사이트별로 선택한 언어를 저장합니다. Windows 앱을 다시 시작하면 언어를 다시 선택해야 할 수 있습니다. 입력한 내용은 그대로 유지됩니다. 새로 추가된 다섯 언어에서는 영어 설정으로 생성 계획을 세웁니다.

## API 키 없이 그리기와 애니메이션 만들기

홈에서 **자유 창작**을 누르면 32 × 32 투명 캔버스가 열립니다. 16, 64, 128px 정사각형으로 바꿀 수 있습니다. 크기별 초안은 현재 브라우저에 보관되며 사이트 데이터를 지우면 삭제됩니다.

레이어를 나눠 그린 뒤 프레임을 복제하세요. 어니언 스킨으로 이전 프레임을 보며 동작을 조정하고 프레임 시간을 설정한 후 PNG, 애니메이션 PNG(APNG) 또는 스프라이트 시트로 내보낼 수 있습니다.

**Windows 및 소스 버전에서 프로젝트 편집.** 에셋 보정 화면에서 프로젝트를 저장하면 레이어와 프레임이 로컬 서버에 보관됩니다. 효과 단계의 이름과 순서를 변경하고 단계 사이에서 프레임을 옮기거나 이벤트 발생 프레임을 지정할 수 있습니다. 후보를 저장하고 채택하면 라이브러리에서 전체 또는 각 단계를 재생하고 편집을 이어 갈 수 있습니다.

## API 키가 필요한가요?

API 키 없이도 [예제 에셋 둘러보기 및 다운로드](https://linyshdhhcb.github.io/PixelForge/library/), [게임 세 편 플레이](#게임-플레이), [Godot 4.3 데모 다운로드](https://linyshdhhcb.github.io/PixelForge/starter/)가 모두 가능합니다.

- **브라우저에서 생성** · OpenAI 호환 Chat 서비스에서 발급받은 API 키를 사용하세요. 모델이 그리기 명령을 작성하면 PixelBolt가 브라우저에서 배치당 정적 PNG 1–4장을 렌더링합니다. [브라우저 버전 설정 및 배포](docs/pages.md)
- **로컬에서 생성** · [Windows 앱](desktop/README.md)을 설치하거나 [PixelForge를 직접 호스팅](#빠른-시작)하세요. Chat 또는 Coding 모델을 설정하거나 로그인한 로컬 ACP 에이전트를 사용하세요. 이미지 모델은 선택 사항입니다.

## 요청 작성부터 버전 비교까지

- **생성 전** · 로컬 작업 공간에서 에셋 유형, 예상 비용, 3D 사용 가능 여부를 확인한 후 실행을 확정하세요.
- **실행이 중단된 경우** · 로컬에서 연결이 끊기면 같은 탭을 새로 고쳐 기존 작업을 확인한 뒤 다시 시도하세요. 온라인 버전에서는 탭을 닫거나 새로 고치지 마세요. 완성된 이미지를 다운로드한 뒤 실패 목록의 항목만 다시 시도할 수 있습니다.
- **내보내기 전** · 라이브러리에서 두 버전을 비교하고 변경된 픽셀을 강조 표시해 원하는 영역을 원본 해상도로 살펴보세요. 3D 에셋의 VOX 및 GLB 파일은 모델 패키지에 들어 있습니다.

## 3D 복셀 작품

[복셀 모델을 다운로드하고 2D 및 3D 게임에 적합한 파일 알아보기](https://linyshdhhcb.github.io/PixelForge/en/voxel/)

새 로컬 작업 공간에서 **Library → 3D 体素 · 造物工坊**을 여세요. 모델을 선택하면 회전하거나 단면을 살펴볼 수 있습니다. GLB와 VOX 파일, 여덟 방향의 이미지가 모두 담긴 ZIP도 다운로드할 수 있습니다. 아래 영상은 브라우저에서 작업하는 과정을 OBS로 소리 없이 녹화한 것으로, 대기 시간을 줄였습니다.

| 빨간 스포츠카 | 쌍발 전투기 | 청록색 지붕의 오두막 |
| :---: | :---: | :---: |
| ![빨간 스포츠카 · 360°](docs/media/voxel/roadster.gif) | ![쌍발 전투기 · 360°](docs/media/voxel/fighter.gif) | ![청록색 지붕의 오두막 · 360°](docs/media/voxel/cottage.gif) |
| [생성 과정 보기](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.mp4) · [ZIP 다운로드](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.zip) | [생성 과정 보기](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.mp4) · [ZIP 다운로드](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.zip) | [생성 과정 보기](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.mp4) · [ZIP 다운로드](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.zip) |

<details>
<summary>여덟 방향의 스프라이트 시트</summary>

**빨간 스포츠카**

![빨간 스포츠카](docs/media/voxel/roadster.png)

**쌍발 전투기**

![쌍발 전투기](docs/media/voxel/fighter.png)

**청록색 지붕의 오두막**

![청록색 지붕의 오두막](docs/media/voxel/cottage.png)

</details>

## 게임 플레이

여기서 1분 분량의 영상을 보거나 키보드와 마우스로 직접 플레이해 보세요. 일부 전투 장면을 골라 스크립트로 조작하는 모습을 OBS로 소리 없이 녹화했습니다.

### Yimu Xiantian

농사를 짓고 영약을 만들며 도를 닦으세요 · [**플레이**](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/) · [원본 MP4](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/gameplay.mp4)

![Yimu Xiantian의 스프라이트, 작물, 농기구](docs/media/yimu-xiantian-assets.png)

https://github.com/user-attachments/assets/3d12730e-0b06-4972-8602-a385bac27fb4

### Steel Embers

포탑을 세우고 몰려드는 곤충 떼를 막으세요 · [**플레이**](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/) · [원본 MP4](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/gameplay.mp4)

![Steel Embers의 메카, 적, 무기](docs/media/gangtie-yujin-assets.png)

https://github.com/user-attachments/assets/5d3ad41c-4d8d-4361-b5e4-aeee84b23995

### Abyss Blade

10층 던전을 돌파하세요 · [**플레이**](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/) · [원본 MP4](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/gameplay.mp4)

![Abyss Blade의 주인공, 수호자, 장비](docs/media/shenyuan-mojian-assets.png)

https://github.com/user-attachments/assets/c5522e49-b1a3-49d1-b951-5b43f518eb0f

## PixelForge 작업 공간

| 홈 | 모델 설정(예시 값) |
|:---:|:---:|
| [![설명이나 템플릿으로 프로젝트 만들기](docs/media/home.png)](docs/media/home.png) | [![모델 설정(예시 값)](docs/media/models.png)](docs/media/models.png) |

| 프로젝트 개요 | 에이전트 작업대 |
|:---:|:---:|
| [![프로젝트 개요](docs/media/workbench.png)](docs/media/workbench.png) | [![에이전트 작업대](docs/media/agent.png)](docs/media/agent.png) |

| 에셋 라이브러리 | 에셋 상세 정보와 애니메이션 프레임 |
|:---:|:---:|
| [![에셋 라이브러리](docs/media/library.png)](docs/media/library.png) | [![에셋 상세 정보와 애니메이션 프레임](docs/media/detail.png)](docs/media/detail.png) |

## 기능

| 기능 | 브라우저 | 로컬 작업 공간 |
| --- | --- | --- |
| 자유 창작 | 레이어, 프레임 애니메이션, PNG, APNG, 스프라이트 시트 | 레이어, 프레임 애니메이션, PNG, APNG, 스프라이트 시트 |
| 게임 | API 키 없이 데모 세 편 모두 플레이 | 로컬 파일로 같은 게임 실행 |
| 예제 체험 | 로컬 전용 | 모델 제공업체를 설정하지 않고도 스프라이트 편집, 애니메이션 재생, 복셀 모델 회전 가능 |
| 에셋 라이브러리 | 예제 검색, 애니메이션 미리 보기, 에셋 다운로드 | 생성한 에셋 관리와 버전 검토도 가능 |
| 모델 | 직접 발급받은 OpenAI 호환 Chat API 키 사용 | Chat 및 Coding 모델, Image 모델(선택 사항), 로컬 ACP 에이전트 |
| PixelBolt 생성 | 배치당 정적 PNG 1–4장, 크기는 16 × 16부터 64 × 64까지 | 스프라이트, 애니메이션 프레임, 오토타일 |
| 3D 복셀(실험적 기능) | 로컬 작업 공간에서 사용 가능 | 픽셀 단면 쌓기, 모델 회전, GLB·VOX·PNG 내보내기 |
| 프로젝트 | 프로젝트 생성, 에셋 추가, 배치 삭제 | 배치 계획, 품질 검사, 작업 재시도, 버전 비교 |
| 에이전트 작업대 | 로컬 전용 | 캔버스에서 스프라이트, 애니메이션, 복셀 에셋을 만드세요. Workflow tools를 열면 프로젝트 화면 여섯 개를 이용할 수 있고, Agent workbench를 선택하면 작업대로 돌아옵니다. 수정한 복셀은 검증을 통과한 후 직접 승인해야 다운로드할 수 있습니다. |
| 캔버스와 보정 | 로컬 작업 공간 | 캔버스에 에셋을 배치하고 레이어, 프레임, 효과 단계와 이벤트를 편집하세요. 프로젝트를 저장하거나 후보를 제출할 수 있습니다. |
| 고급 도구 | 기존 애니메이션과 이펙트 미리 보기 | Aseprite 레이어, 스켈레탈 애니메이션, 이펙트, 타일맵 |
| 내보내기 및 재사용 | 생성한 PNG 저장, 예제 레시피와 Godot 데모 다운로드 | 레시피 가져오기, 승인한 버전 패키징, 지원되는 씬을 Godot로 내보내기 |
| 저장소 | 현재 브라우저의 IndexedDB | 로컬 SQLite 데이터베이스와 에셋 파일 |
| 개발자 도구 | 로컬 서비스 필요 | MCP, CLI 및 SDK |

**온라인 생성** · [Chat 설정](https://linyshdhhcb.github.io/PixelForge/settings/)을 저장한 다음 같은 탭에서 **Open projects**를 선택하세요. 프로젝트 이름을 입력하고 원하는 스프라이트를 설명한 후 생성을 시작하세요. 미리 보기 이미지를 클릭하면 PNG를 다운로드할 수 있습니다.

브라우저는 API 키와 프롬프트를 선택한 서비스로 직접 전송합니다. 권한이 제한된 키와 CORS를 지원하는 신뢰할 수 있는 HTTPS 엔드포인트를 사용하세요. 테스트와 생성 시 비용이 발생할 수 있습니다. 페이지를 새로 고치면 키가 지워집니다. 사이트 데이터를 삭제하면 [브라우저에 저장한 프로젝트](https://linyshdhhcb.github.io/PixelForge/studio/)도 지워지므로 에셋을 먼저 다운로드하세요.

## 빠른 시작

Git, Node.js 20.9+, Bun 1.4.5+를 설치한 다음 새 터미널을 여세요.

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

[홈](http://127.0.0.1:3001/) · [라이브러리](http://127.0.0.1:3001/library) · [데모 플레이](http://127.0.0.1:3001/starter)

로컬 작업 공간의 Home이나 비어 있는 Agent workbench에서 **Try a sample**을 선택하세요. 모델 없이도 *Yimu Xiantian*의 32 × 32 물뿌리개를 편집할 수 있습니다. 한 번의 클릭으로 따뜻한 주황색이나 시원한 하늘색으로 바꾸거나 픽셀을 하나씩 그려 보세요. 실행 취소, 다시 실행, 원본 복원도 가능합니다.

- **Animation**을 선택하면 네 프레임으로 구성된 대기 애니메이션이 반복 재생됩니다. 한 프레임씩 살펴보거나 전체 스트립을 다운로드하거나 프레임 하나를 복사해 편집할 수 있습니다. 원본 스트립은 그대로 유지됩니다.
- **3D voxel**을 선택하면 여덟 방향에서 본 오두막이 표시됩니다. **3D model**을 선택하면 WebGL 2로 모델을 회전하거나 확대·축소할 수 있습니다. WebGL 2를 지원하지 않는 환경에서는 여덟 방향의 이미지를 보거나 VOX와 GLB 파일이 포함된 원본 ZIP을 다운로드하세요.

다른 예제로 전환하거나 창을 닫기 전에 편집한 PNG를 다운로드하세요. 예제에서 작업한 내용은 프로젝트에 저장되지 않습니다.

예제를 둘러보거나 플레이하거나 다운로드할 때는 키가 필요하지 않습니다. 설치 시 예제 데이터는 새 작업 공간에만 추가됩니다. 빈 작업 공간으로 시작하려면 처음 실행하기 전에 `PIXELFORGE_STARTER_DATA=0`을 설정하세요.

화면 상단에서 언어를 바꿀 수 있습니다. 문 앞으로 걸어가면 포털이 활성화되고 스페이스바를 누르면 주문을 시전합니다. 모바일에서는 터치로 조작하세요. Godot 4.3에서 실행하려면 예제의 압축을 풀고 `project.godot`을 연 다음 F5를 누르세요.

![실제 속도로 재생되는 던전 포털](docs/media/desktop-chime.gif) **64 × 64 · 6프레임 · 0.6 s**

[모바일](docs/media/mobile-scene.png) · [Godot 프로젝트](starter/godot.zip) · [오프라인 갤러리(로컬에서 열기)](docs/media/index.html)

## 첫 에셋 만들기

1. Models & Agents에서 OpenAI 호환 Chat 또는 Coding 모델을 설정하거나 로그인한 로컬 ACP 에이전트를 선택하세요. Image 제공업체 설정은 선택 사항입니다.
2. Home에서 **Start with a template**을 선택하거나 아래 설명을 입력하세요. 템플릿을 선택하면 편집기에 내용만 채워집니다. 사용량 안내를 확인한 후 **Create project**를 클릭하세요. 그리기 전에 변형안을 살펴보려면 **Options**에서 **Review plan first**를 선택하세요. 계획을 세우는 단계에서도 비용이 발생할 수 있습니다.

   > 탑다운 판타지 게임에 쓸 32×32 황동 랜턴을 그려 주세요. 배경은 투명하게 하고 빛은 왼쪽 위에서 비추게 해 주세요. 손잡이 윤곽은 뚜렷하게, 랜턴 중심부는 따뜻한 호박색으로 표현해 주세요.

3. 작업대에서 에이전트가 계획을 세우고 렌더링한 뒤 결과를 검사하는 과정을 지켜보세요. “받침대에 녹청을 더하고 손잡이는 그대로 둬 주세요.”라고 요청해 보세요. 후보를 채택하기 전에 버전별로 비교하세요.
4. Review에서 결과를 검토하세요. Delivery에서 채택한 버전을 개별 파일이나 패키지로 다운로드할 수 있습니다. Godot로 내보낼 수 있는 씬은 내보내기 전에 배치를 확인하세요.

로컬 작업 공간의 Delivery 페이지에서 포터블 ZIP을 미리 보고 파일 크기, 런타임 의존성, 누락된 파일을 확인하세요. 기본 캐릭터 이미지, 애니메이션 클립, 아이템이 필요하면 **Godot characters and items**를 선택하고, 승인한 씬이 필요하면 **Playable Godot project**를 선택하세요. Windows에서는 경로가 짧은 폴더에 압축을 푼 다음 프로젝트를 여세요. VOX 및 GLB 파일은 에셋별 복셀 ZIP에서 받을 수 있습니다. 포터블 ZIP에는 복셀 에셋의 대표 이미지만 포함됩니다.

2D를 선택한 상태에서 복셀 모델을 요청했다면 **Switch to 3D**를 누르세요. 입력한 내용은 유지되며 아직 생성은 시작되지 않습니다. **Options**에서 격자와 프레임 크기를 조정하거나 기본값을 유지한 뒤 **Create project**를 누르세요. 작업대에서 **Export**를 열면 전체 복셀 ZIP이 기본으로 선택됩니다. 평면 그림이 필요하면 2D 복셀 스타일 스프라이트를 요청하세요.

전송하기 전에 프롬프트 옆에서 요청한 결과물과 모델 사용량을 확인하세요. Quick edits를 선택하면 초안만 채워집니다. 수정할 버전을 확인한 뒤 Edit를 선택해 요청을 보내세요. Details에서 승인한 버전 사이를 전환하며 원하는 파일을 미리 보거나 다운로드할 수 있습니다. 후보를 내보내려면 먼저 승인하세요.

로컬 작업 공간에서 승인된 64 × 64 크기의 서 있는 캐릭터 스프라이트를 열고 **Make idle animation**을 선택하세요. 모바일에서는 먼저 **Details**를 여세요. 턱이나 투구 아래쪽을 눌러 기준선을 맞추고 방향, 주로 쓰는 손, 특징을 확인한 뒤 디자인을 승인하세요. 다시 확인하면 호흡 동작을 반복하는 4프레임 애니메이션을 만듭니다. 승인 후 바로 GIF 또는 PNG 시트를 다운로드할 수 있습니다. 모델 호출 없이 기기에서 처리됩니다. 배경은 투명하게 하고 머리 위에 한 줄 이상 비워 두세요.

로컬 Agent 모드에서 `PIXELFORGE_VOXEL=1`을 설정한 뒤 승인한 PNG 한 장을 선택하고 **Make a static voxel model**을 누르세요. 스프라이트는 배경이 투명하고 형태가 하나로 이어져 있어야 하며 색상이 두 가지 이상이어야 합니다. 두께와 가장자리, 뒷면 색상을 조정하세요. 이 도구는 이미지를 모델에 전송하지 않고 기기에서 정면 실루엣을 바탕으로 보이지 않는 면을 추정합니다. 여덟 방향의 이미지를 확인하고 후보 모델을 회전해 보세요. 모델을 승인하면 단면을 편집하거나 복셀 ZIP을 다운로드할 수 있습니다. 완성된 모델은 리그와 애니메이션이 없는 정적 오브젝트입니다.

애니메이션이나 복셀 모델을 캔버스에 추가하기 전에 프레임이나 각도를 선택하세요. Retouch를 닫으면 선택했던 레이어와 확대 배율, 실행 취소 기록이 복원됩니다. 수정본을 승인해도 기존 레이어는 원래 버전을 유지합니다. 내보낸 투명 PNG에는 참조용 배경이 포함되지 않습니다.

작업대에서 요청 접수 여부를 확인할 수 없다면 다시 시도하기 전에 작업 기록을 살펴보세요. 브라우저에서 세션 저장소를 사용할 수 있는 경우 같은 탭을 새로 고치면 접수가 확인되지 않은 해당 프로젝트의 생성 요청 내용이 복원됩니다. 요청을 자동으로 다시 보내지는 않습니다.

## 실험적 3D 복셀 기능

소품, 무기, 식물, 건물, 캐릭터 중 하나를 정적 모델로 생성합니다. Windows 데스크톱 버전에는 Python이 포함되어 있고 3D 기능이 기본으로 켜져 있습니다. 소스에서 실행하려면 Python 3.10+가 PATH에 등록되어 있어야 합니다. Chat 또는 Coding 모델이나 로컬 ACP 에이전트를 설정하세요. Image 모델이나 GPU 추론은 필요하지 않습니다. 모델 호출 및 재시도 시 비용이 발생할 수 있습니다.

소스에서 설치한 경우에만 아래 명령을 같은 PowerShell 창에서 실행하세요.

```powershell
$env:PIXELFORGE_VOXEL = "1"
node scripts/pixelforge.mjs restart
```

Home이나 작업대에서 3D voxel을 선택하고 대상 하나를 설명하세요. 라이브러리에서 여덟 방향에서 살펴보고 Explore slices를 펼쳐 모델을 회전하거나 단면 간격을 조절하세요. 복셀 ZIP을 다운로드하면 VOX, GLB, 아래쪽 단면부터 순서대로 나열한 PNG 스트립, 아틀라스, 대표 이미지, 레시피, 메타데이터를 받을 수 있습니다. 프로젝트 ZIP에는 대표 이미지만 포함됩니다. Agent에서 편집 가능한 승인 모델을 골라 Slices를 열고 한 번에 한 레이어씩 그리거나 지우세요. 여덟 방향 모두 미리 본 후 새 버전을 승인하세요. 이전 버전의 원본 파일은 그대로 유지됩니다.

출시 전에 비율과 세부 묘사를 확인하세요. 자동 검사는 파일 무결성과 복셀 구조의 연결 상태를 확인합니다. 애니메이션, 일괄 생성, 씬 내보내기는 아직 지원하지 않습니다. [작업 과정과 테스트 기록](docs/development/voxel/README.md)

## 주요 기술

- **계획 수립** · 변형 컴파일러는 방향, 동작, 단계, 의존성을 확인합니다. 긴 목록은 자동으로 여러 배치로 나뉩니다. 독립적인 작업은 병렬로 실행됩니다. 의존성이 있는 작업은 선행 작업이 검사를 통과할 때까지 기다립니다.
- **복구** · 워커는 임대 방식으로 작업을 할당받고 체크포인트를 사용합니다. 각 계획에는 재시도 시 사용할 엔진 버전이 고정됩니다. 문제가 발생한 부분만 다시 실행할 수 있고, 추적 ID로 API 로그와 워커 로그를 함께 조회할 수 있습니다.
- **버전 관리** · 이전 결과를 보존하면서 후보를 비교하고, 승인한 버전들을 일관된 구성으로 묶어 전달할 수 있습니다. 라이브러리에서는 스킬 애니메이션 전체를 재생하고 상세 화면에서 각 단계를 따로 볼 수 있습니다.
- **레시피 재사용** · 에셋의 레시피를 확인하고 Home에서 ZIP을 별도 프로젝트로 가져오세요. 패키지에는 색상 인덱스로 표현한 픽셀 데이터, 팔레트, 프레임별 사각 영역, 타이밍, 의존성, PNG 미리 보기가 포함됩니다. 엔진 내부용 명령은 제외됩니다. 같은 레시피를 다시 가져오면 기존 사본을 재사용합니다.

[포털 레시피 다운로드](docs/media/desktop-recipe.zip)

![레시피 상세 정보](docs/media/desktop-recipe.png)

## 생성 엔진

| 엔진 | 역할 |
| --- | --- |
| [Pixelbolt](src/server/generation/engines/registry.ts) | 에이전트가 만든 도형과 키프레임을 래스터화해 스프라이트, 애니메이션, 오토타일을 생성합니다. |
| Aseprite | 필요에 따라 Aseprite 기본 레이어와 편집 가능한 원본 파일을 제공합니다. |
| [OpenBone](src/server/generation/engines/animation/agent-rig.ts) | 리그, 레이어, 타임라인을 검증하고 미리 보기용 프레임을 추출합니다. |
| [PixelFX](src/server/generation/engines/pixelfx/pixelfx.ts) | Pixelbolt로 렌더링한 각 단계를 하나의 완성된 이펙트로 묶습니다. |
| [PixelForge Tilemap](src/server/generation/engines/map/agent-map.ts) | 그리드, 도로, 타일, 배치된 오브젝트를 조합해 맵을 만듭니다. |
| [Image Provider](src/server/generation/engines/image-engine.ts) | 별도의 이미지 모델이 생성한 정적 이미지를 정규화합니다. |
| [PPAE](src/server/generation/engines/ppae/ppae-raster.ts) | 애니메이션 시트를 구성합니다. 이전 PPAE 캐릭터와 WFC 레이아웃은 레거시 테스트 픽스처로 남아 있습니다. |

### Aseprite

워커를 실행하는 컴퓨터에 Aseprite를 설치하세요. 실행 파일이 있는 폴더를 PATH에 추가하거나 `PIXELFORGE_ASEPRITE_PATH`를 설정한 뒤 재시작하세요. Home에서 Aseprite를 선택하거나 Scope에서 다음 계획에 사용할 기본 엔진을 지정하세요. 헤드리스 모드에서 파일 저장 테스트를 통과하면 32×32 및 64×64 크기의 정적 소품, 아이콘, 일반 소품 애니메이션을 만들 수 있습니다. Library나 Delivery에서 해당 버전의 `.aseprite` 파일을 다운로드하세요.

선택 사항인 시각적 검토에는 로그인된 Codex를 사용합니다. 실행 파일은 PATH나 `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH`로 지정합니다. 계획 단계에서는 항목당 생성 한 번과 검토 한 번을 기준으로 예산을 잡습니다. 워커는 검증을 통과한 초안을 저장한 후 키프레임을 검토합니다. 로컬 수정 사항은 Aseprite 자체 검사를 통과해야 합니다. 검토가 중단되면 저장한 초안으로 돌아갈 수 있습니다.

### DeepSeek + Pixelbolt

DeepSeek가 그리기 명령을 작성합니다. `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true`를 `.env`에 추가하고 재시작하면 로컬 레시피를 검색하고 작업할 캔버스에 예제 소품을 그려 보거나 캐릭터 동작에서 움직이는 부분을 확인할 수 있습니다. 예제 설정에서는 이 기능이 켜져 있고 변수를 생략하면 꺼집니다.

[참고 자료](resources/pixelbolt-art/README.md) · [라이브러리](resources/pixelbolt-art/library/README.md)

## 기술 스택

| 계층 | 구성 요소 |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript 6, Radix UI |
| API | Bun, Fastify 5, Zod 4 |
| Agent | Pi Coding Agent SDK, ACP, PixelForge Asset Harness |
| 저장소 및 작업 | SQLite, SHA-256 CAS, Worker |
| 미디어 | Sharp, fast-png, PNG, GIF, WebP, JPEG, SVG |
| 테스트 | Bun Test, Playwright (Chromium, WebKit) |

### MCP, CLI & SDK

MCP 페이지에서 Codex 또는 Claude Code용 로컬 stdio 설정을 복사하세요. CLI와 SDK는 웹과 동일한 프로덕션 API를 사용합니다. `prj_PROJECT`를 자신의 프로젝트 ID로 바꾸세요. [TypeScript SDK](src/client/index.ts)

```sh
bun run cli prj_local starter.info
bun run cli prj_PROJECT project.describe
```

## 저장소 구조

```text
PixelForge/
├─ web/         app/  features/  shared/  public/  e2e/
├─ src/
│  ├─ agent/    계획 수립 및 세션 관리
│  ├─ client/   CLI, MCP, SDK
│  ├─ contracts/
│  ├─ domain/   변형 컴파일러
│  ├─ server/   api/  catalog/  db/  generation/  jobs/  release/  storage/
│  └─ worker/
├─ schemas/     JSON Schema
├─ starter/     초기 데이터용 SQL, 미디어, 예제 씬
├─ resources/   그리기 참고 자료
├─ vendor/      서드 파티 구성 요소
├─ scripts/     서비스 및 마이그레이션
├─ tests/       benchmarks/  fixtures/  integration/
├─ tools/       design/  readme/
└─ docs/        architecture/  development/  guides/  media/
```

## 운영 및 문제 해결

```sh
node scripts/pixelforge.mjs doctor
node scripts/pixelforge.mjs start
node scripts/pixelforge.mjs status
node scripts/pixelforge.mjs restart
node scripts/pixelforge.mjs stop
```

- `PIXELFORGE_API_ORIGIN`의 포트를 `PORT` 값과 일치시키세요(API 기본값 3000). 웹은 `PIXELFORGE_WEB_PORT`를 사용합니다(기본값 3001). [상태 확인](http://127.0.0.1:3000/api/v1/health)
- API와 워커는 `PIXELFORGE_DATA_DIR`(`data/`)을 공유합니다. `PIXELFORGE_GENERATION_CONCURRENCY`로 동시 작업 수를 설정하고 `PIXELFORGE_BUN`으로 Bun 실행 경로를 지정하세요.
- `.pixelforge/launcher.log`와 `logs/yyyy-mm-dd/local-*.log`를 확인하세요. 로그 디렉터리를 변경하려면 `PIXELFORGE_LOG_DIR`을 설정하세요.

[환경 변수](.env.example) · [업그레이드 및 롤백](docs/guides/operations.md)

## 기여하기

문제 신고 시 재현에 필요한 프롬프트와 작업 상태, 민감한 정보를 가린 오류 메시지를 첨부해 주세요. 공통 템플릿을 수정한 후 지원하는 모든 언어의 문서를 다시 생성하세요. 스타터 패키지를 교체할 때는 고정된 해시값을 갱신하고 빈 데이터베이스에서 처음 실행할 때와 재시작할 때 모두 정상적으로 작동하는지 확인하세요.

```sh
bun run docs:write
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
bun run --cwd web test:hmr
```

[Issues](https://github.com/linyshdhhcb/PixelForge/issues) · [기여 가이드](CONTRIBUTING.md) · [테스트](docs/development/testing.md) · [스타터 매니페스트](starter/manifest.json) · [보안](SECURITY.md)

## 라이선스

[MIT](LICENSE) · [서드 파티 구성 요소 및 예제 이용 약관](THIRD_PARTY_NOTICES.md)
