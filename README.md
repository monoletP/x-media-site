# X 미디어 저장소 (React + GitHub Pages + Cloudflare Workers)

공개 X(Twitter) 게시물의 분할 이미지를 브라우저 `<canvas>`로 한 장의 PNG로 합치거나, 동영상을 MP4 / GIF / WebP로 변환해 저장(아이폰 공유하기 지원)하는 정적 웹앱입니다.

## 아키텍처
- **프론트엔드 (GitHub Pages / React + Vite)**
  - `src/lib/panorama.js`: HTML5 `<canvas>`로 원본 해상도(`?name=orig`) 사진 병합
  - `src/lib/videoConverter.js`: `@ffmpeg/ffmpeg` (WebAssembly)로 브라우저 내에서 MP4 → 30fps GIF / WebP 변환
- **경량 프록시 (`worker/` / Cloudflare Workers 무료 플랜)**
  - `/api/post`: X Syndication API 우선 조회 및 FxTwitter / VxTwitter 폴백
  - `/api/proxy`: CORS가 닫혀 있는 `video.twimg.com` 스트림 중계

---

## 1. 로컬 실행 방법

로컬 개발 시에는 `wrangler dev`를 따로 띄울 필요 없이 Vite 개발 서버가 `worker/src/index.js`를 내장 실행합니다.

```bash
npm install
npm run dev
```
터미널에 출력되는 `http://localhost:5173` 주소로 바로 접속해 테스트하세요.

---

## 2. 배포 방법 (완전 무료 구성)

### ① Cloudflare Worker 배포
1. `worker/wrangler.toml`의 `ALLOWED_ORIGINS`를 본인 GitHub Pages 도메인으로 변경합니다.
   ```toml
   [vars]
   ALLOWED_ORIGINS = "https://<본인GitHub아이디>.github.io"
   ```
2. 로그인 및 배포를 실행합니다:
   ```bash
   cd worker
   npx wrangler login
   npx wrangler deploy
   ```
3. 출력된 Worker URL(예: `https://x-media-proxy.<서브도메인>.workers.dev`)을 복사합니다.

### ② GitHub Pages 배포
1. 이 폴더를 GitHub 저장소에 Push합니다 (`main` 브랜치).
2. GitHub 저장소의 **Settings → Pages → Build and deployment**에서 **Source**를 **GitHub Actions**로 변경합니다.
3. **Settings → Secrets and variables → Actions → Variables** 탭에서 **New repository variable**을 눌러 아래 변수를 추가합니다:
   - Name: `VITE_WORKER_URL`
   - Value: `https://x-media-proxy.<서브도메인>.workers.dev`
4. **Actions** 탭에서 `Deploy to GitHub Pages` 워크플로를 실행(또는 코드 Push)하면 자동 빌드 및 배포가 완료됩니다.
