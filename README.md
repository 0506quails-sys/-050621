# 풀이 노트

외부 GPT 프로젝트에서 받은 문제 메타데이터를 등록하고, 직접 정한 풀이 시간을 브라우저에 보관하는 개인용 앱입니다.

## 실행

Node.js 22.13 이상인 22.x 또는 Node.js 24 이상과 npm을 사용합니다.

```sh
npm ci
npm run dev
npm run typecheck
npm test
npm run build
```

`npm run dev`가 출력한 주소를 브라우저에서 엽니다. 프로덕션 파일은 `dist/`에 생성됩니다. 정적 서버에서 저장소 이름의 하위 경로를 사용하려면 `dist/`의 내용을 그 경로 아래에 두고 끝에 슬래시를 붙여 접속합니다. Vite의 상대 경로 설정과 문서 내 화면 전환으로 서버의 경로 재작성은 필요 없습니다.

## 확인 순서

1. **새 문제 세트**에서 [예시 JSON](examples/algebra.json)을 붙여넣고 **입력 검증**을 누르거나 해당 파일을 선택합니다.
2. 번호 `1`, `01`, `3-1`과 하·중·상 각 1개가 표시되는지 확인합니다.
3. 8분 12초를 입력하고 저장합니다. 목록에서 제목을 눌러 상세를 확인합니다.
4. 같은 브라우저 프로필과 사이트 주소에서 새로고침한 뒤 상세를 다시 확인합니다. 저장 데이터는 사이트 출처(프로토콜·호스트·포트)와 브라우저 프로필별로 보관됩니다.
5. **백업 내보내기**로 다운로드를 요청하고 브라우저의 다운로드 목록을 확인합니다. 예시의 입력 시간은 백업에 `defaultExpectedSeconds: 492`로 표시됩니다.

## 브라우저 테스트

```sh
npx playwright install chromium
npm run test:browser
```

이미 설치한 Chromium을 사용하려면 실행 파일 경로를 `STUDY_PACE_CHROMIUM`에 지정할 수 있습니다. 테스트는 격리된 브라우저 프로필과 820×1180 터치 뷰포트를 사용합니다. 프로덕션 빌드를 `/study-pace/`에서 열고 실제 IndexedDB 저장, 새로고침, JSON 다운로드, 외부 HTTP 요청 유무를 확인합니다.

## 문서

- [앱 명세](docs/spec.md)
- [결정 기록](docs/decisions.md)
- [데이터 계약](docs/data-contract.md)
- [개발 단계와 검증](docs/progress.md)
- [외부 GPT 분석 프롬프트](docs/external-gpt-prompt.md)

## GitHub Pages

저장소의 **Settings → Pages → Build and deployment → Source**에서 **GitHub Actions**를 선택합니다. `main`에 반영하면 Pages 워크플로가 잠금 파일로 의존성을 설치하고 테스트와 프로덕션 빌드를 실행한 뒤 `dist/`를 배포합니다. 배포 주소는 워크플로의 `github-pages` 환경에서 확인할 수 있습니다.

앱은 브라우저 프로필과 출처에 연결된 IndexedDB에 학습 데이터를 저장합니다. Pages 주소는 개발 미리보기 주소와 다른 출처이므로 별도의 저장 공간을 사용합니다.
