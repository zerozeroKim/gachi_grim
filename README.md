# Random Collab Draw

랜덤 유저나 친구와 같은 방에서 같이 그림을 그릴 수 있는 작은 협업 드로잉 앱입니다.

## Features

- 방 목록, 공개방, 비밀번호 방, 2인 랜덤 매칭
- 방당 최대 5명 입장
- 브러시, 마커, 연필, 스프레이, 리본, 페인트 버킷, 펜툴, 지우개
- 자유 색상 선택, 캔버스 라인 켜기/끄기
- 완료 상태 표시, 완료 확인 다이얼로그, 다른 유저 완료 알림
- 완료된 그림 갤러리
- 방을 나갔다 돌아와도 방이 유지되는 동안 진행 중인 그림 보존
- 방폭 기능

## Local Run

```bash
npm start
```

브라우저에서 `http://localhost:8000`을 열면 됩니다.

## Deploy

이 앱은 방 목록, 참여자, 진행 중인 캔버스, 갤러리 데이터를 현재 Node 서버의 메모리에 저장합니다. 그래서 서버가 계속 떠 있는 배포 환경이 잘 맞습니다.

추천:

- Render
- Railway
- Fly.io

Render 예시 설정:

- Runtime: Node
- Build Command: 비워두거나 `npm install`
- Start Command: `npm start`
- Port: 배포 서비스가 넣어주는 `PORT` 환경변수를 자동 사용

## Vercel Note

현재 구조 그대로는 Vercel 서버리스 함수와 잘 맞지 않습니다. Vercel에 안정적으로 올리려면 방/캔버스/갤러리 상태를 Redis, Supabase, Postgres 같은 외부 저장소로 옮기고 실시간 통신 구조도 별도 백엔드에 맞게 바꾸는 편이 좋습니다.

혼자 갖고 놀거나 친구와 테스트하려면 지금 버전은 Render/Railway 쪽이 훨씬 편합니다.

## Important Limit

서버 메모리에 저장하는 버전이라 서버가 재시작되면 방과 갤러리 데이터가 초기화됩니다.
