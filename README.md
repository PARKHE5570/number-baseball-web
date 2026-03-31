# 웹 숫자 야구 멀티 (2~4인)

기존 `number_baseball_gui.py`는 그대로 두고, 웹 링크로 접속 가능한 버전입니다.

## 기능
- 호스트/참가자 시작 화면 분리
- 방 코드 생성/입장
- 2~4인 플레이
- 각자 1~9 중복 없는 4자리 비밀 숫자 설정
- 턴 규칙: 1번 -> 2번 -> 3번 -> ... -> 1번 (순환 타겟)
- 자동 `S/B` 판정
- 첫 정답자 우승 표시, 이후 모두가 맞출 때까지 계속 진행

## 로컬 실행
```bash
cd number_baseball_web
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python app.py
```

브라우저에서 `http://localhost:5000` 접속

## 친구와 링크로 접속 (간단 방법)
### 방법 A: ngrok
1. 위 로컬 실행으로 서버 시작
2. 별도 터미널에서:
```bash
ngrok http 5000
```
3. 생성된 `https://...` 링크를 친구에게 공유

### 방법 B: Render 배포 (권장)
1. 이 폴더를 GitHub 저장소에 push
2. Render에서 **New + > Web Service** 생성 후 저장소 연결
3. 아래 설정(이미 파일에 반영됨)
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `gunicorn --worker-class eventlet -w 1 app:app`
4. 배포 완료 후 생성된 `https://...onrender.com` 링크를 친구에게 공유

`render.yaml`과 `Procfile`이 포함되어 있어 Blueprint 배포도 가능합니다.

## 주의사항
- 동시에 최대 4명까지만 입장 가능
- 게임 시작 후에는 신규 입장 불가
- 입력 숫자는 `1~9`, `4자리`, `중복 없음`만 허용
