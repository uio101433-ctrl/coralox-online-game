# 산호록스 온라인 친구 방

## 들어 있는 기능
- 서버에 접속 중인 플레이어마다 4자리 친구 코드 발급
- 친구 코드로 온라인 초대 및 수락/거절
- 2인 실시간 대기실, 참여자 목록, 채팅
- 한 명이 게임 시작을 누르면 상대 화면에서도 같은 게임 화면을 열도록 시작 신호 전달
- `/health` 상태 확인 주소

## Render 배포
1. ZIP을 풀고 안의 `index.html`, `server.js`, `package.json`, `render.yaml` 파일을 GitHub 저장소의 최상위(root)에 올립니다.
2. Render에 로그인하고 **New → Blueprint**를 선택합니다.
3. 방금 올린 GitHub 저장소를 연결하고 `render.yaml`을 확인한 뒤 **Deploy Blueprint**를 누릅니다.
4. 배포가 끝나면 Render가 제공하는 `https://...onrender.com` 주소를 엽니다.
5. 친구도 같은 주소를 열고, 각자 **내 기록 → 실시간 친구 방**에서 서로의 4자리 코드를 입력해 초대합니다.

Blueprint가 아닌 직접 생성 방식이면 Render에서 **New → Web Service**를 선택하고 저장소를 연결한 다음 다음 값을 사용합니다.
- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/health`

## 로컬 테스트
Node.js 18 이상에서 폴더 안에서 실행합니다.

```bash
npm install
npm start
```

브라우저에서 `http://localhost:3000`을 엽니다.

## 현재 멀티플레이 범위
현재 온라인 기능은 친구 코드, 초대, 2인 대기실, 채팅, 동시에 게임 화면을 여는 기능입니다. 각 게임의 캐릭터 위치·공격·점수·승패 상태를 서버에서 하나로 동기화하는 네트워크 게임 엔진은 아직 연결되지 않았습니다. 따라서 게임 화면은 양쪽에서 열리지만 실제 대전 결과가 서로 공유되지는 않습니다. 또한 서버 재시작 시 온라인 친구 코드와 방은 초기화됩니다.

Render 무료 웹 서비스는 일정 시간 요청이 없으면 잠들 수 있어, 첫 접속 때 서버가 다시 켜질 때까지 기다려야 할 수 있습니다.
