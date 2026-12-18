# MASHCORE 매장 리포트

홈페이지 상단 주요 안내 또는 하단 전체 사이트 메뉴에서 매장 리포트를 엽니다. 로그인 화면과 보호된 API는 하나의 Netlify Function이 제공합니다. 정적 빌드와 공개 자산 목록은 기존 방식을 유지합니다. 운영 설정이 빠져 있거나 요청 호스트가 다르면 리포트 경로는 503을 반환합니다. 브랜치의 메뉴는 고정된 운영 주소로 연결하므로 기능 확인은 별도로 승인한 테스트 주소에서 직접 진행합니다.

## 배포 전 확인

1. Node.js 22.14 이상에서 아래 검사를 실행합니다. 운영 시트나 계정 없이 로컬 테스트를 실행할 수 있습니다.
2. 테스트 도메인용 OAuth 앱과 전용 테스트 시트를 준비합니다. Google 웹 클라이언트와 네이버 웹 로그인 앱마다 정확한 반환 주소를 등록합니다. Google에는 openid만 요청합니다. 네이버는 사용자 구분에 필요한 고유 ID만 사용합니다.
3. Google Sheets API를 활성화하고 전용 서비스 계정에 대상 문서만 편집할 권한을 줍니다. 대표에게 원장 편집 권한을 주지 않습니다. 운영 전 표의 관리자와 보관 기간, 계정 변경 및 파기 절차, 로그인 안내와 동의 화면을 검토합니다.
4. Netlify의 Functions 범위에 환경 변수를 등록합니다. 운영 비밀값을 빌드, 브랜치 또는 PR 환경에 상속하지 않습니다. 배포 대상으로 승인한 환경에서만 OWNER_ENABLED를 true로 둡니다. 동일 호스트에서 세션과 메일 주소를 수집하는 다른 스크립트를 추가하지 않습니다.
5. 로그인 취소, 신규 계정, 연결, 권한 해제, 의견 저장과 답변 확인, 권한이 없는 다른 매장 접근 차단을 실제 테스트 계정으로 재확인합니다. 코드 병합이나 배포를 수행하는 스크립트는 포함하지 않았습니다.

~~~sh
node --test test/owner.test.mjs
python3 scripts/prepare_public.py --context branch-deploy
python3 scripts/check_release.py --context branch-deploy
~~~

| 환경 변수 | 설정 |
| --- | --- |
| OWNER_ENABLED | true일 때만 작동 |
| OWNER_ORIGIN | 슬래시로 끝나지 않는 HTTPS 원점 |
| OWNER_COOKIE_KEY | 임의의 32바이트를 소문자 16진수 64자로 표현 |
| OWNER_ACCOUNT_KEY | 별도 32바이트 키. 교체 시 모든 계정의 연결 코드가 달라지므로 이관 계획 필요 |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET | Google 웹 애플리케이션 |
| NAVER_CLIENT_ID, NAVER_CLIENT_SECRET | 네이버 웹 로그인 애플리케이션 |
| OWNER_SHEET_ID | 전용 문서 ID |
| SHEETS_SERVICE_EMAIL, SHEETS_PRIVATE_KEY | 전용 서비스 계정과 PEM 개인 키. 실제 줄바꿈 또는 백슬래시 n 허용 |

콜백 경로는 /owner/auth/google/callback 과 /owner/auth/naver/callback 입니다. 이 경로 앞에 OWNER_ORIGIN 값을 붙입니다. OAuth 공급자의 실제 반환 주소, 로고 및 동의 화면 검토는 운영 전 별도 확인합니다. 원본 로그인 ID, 이메일, 액세스 토큰은 시트에 쓰지 않습니다. 브라우저 세션은 30분간 유지하며 추가 요청마다 매장 권한을 다시 확인합니다. 로그아웃 시 이 브라우저의 쿠키를 만료시킵니다. 다른 기기를 포함해 즉시 차단하려면 권한을 중지합니다. 특정 세션의 서버 측 강제 만료 목록은 없습니다.

## 시트 운영

시트 5행 B열부터 netlify/owner/report.mjs의 columns와 정확히 같은 제목을 두고 6행부터 데이터를 입력합니다. 날짜는 YYYY-MM-DD 일반 텍스트, 건수·금액은 숫자로 넣습니다. 매장 ID, 보고서 ID, 버전은 영문·숫자·밑줄·하이픈으로 구분합니다. 판매액의 기준과 업종이 호환되는 경우에만 같은 템플릿을 씁니다.

- 권한 탭에서 담당자가 기존 연락 경로로 신원을 확인하고 로그인 화면의 계정 코드와 매장 ID를 연결합니다. 상태는 활성 또는 중지, 역할은 열람 또는 의견입니다. 만료일은 한국 날짜 기준으로 해당 일까지 포함합니다. 중복된 연결은 허용하지 않습니다. 두 로그인 계정은 개별 확인합니다.
- 발행 탭에서 초안으로 시작합니다. 입실 탭에 8~52개 완전한 주를 이어서 입력합니다. 유입은 월~일, 작업은 공개할 요약만 사용합니다. 날짜 누락 또는 중복, 검수 후 자료 변동은 본문과 의견 등록을 차단합니다. 검수값은 변경 감지를 위한 SHA-256으로 운영자의 권한 확인을 대신하지 않습니다.
- 담당자가 검수 후 발행 탭의 K열에 검수값을 넣고 E열을 발행으로 바꿉니다. 이전 내용을 고칠 때는 새 버전을 만들고 필요시 이전 버전을 회수합니다. 같은 버전으로 다시 발행하면 그 버전의 과거 의견도 유지됩니다.
- 의견 탭은 계정별로 분리합니다. B~H열은 서버가 기록합니다. I열은 접수, 확인 중, 답변 완료, 보류 중 하나입니다. J열의 답변은 K열이 전달일 때만 원 작성자에게 보입니다. 담당자 메모나 다른 고객 정보는 넣지 마세요. 필터는 전체 행 단위로 적용합니다. 발송이나 알림은 자동으로 이뤄지지 않습니다.
- 의견은 수식을 해석하지 않는 문자열로 기록합니다. 재시도는 같은 식별자를 사용합니다. 중복 저장을 막기 위한 DESK_ 이름 범위를 임의로 지우지 않습니다. 계정별 분당 5회는 보조 제한입니다. 다수의 매장을 운영하기 전에 접근 로그, 요청량 제어, 백업, 시트 API 할당량과 데이터 분리를 재검토합니다.

## ALFRED와 DESK에 다시 열기

운영자 도구는 데이터를 읽기만 합니다. 자료 교환 파일은 저장소 바깥의 비공개 위치에 새 이름으로 만듭니다. 아래 예시의 매장과 보고서 키는 임의 값입니다. 운영 환경 변수 중 시트 관련 세 개만 사용합니다. 개발 중 OWNER_LOCAL_SNAPSHOT을 지정하면 해당 로컬 복사본만 읽습니다.

~~~sh
node tools/owner-desk.mjs review demo.summary.v1
node tools/owner-desk.mjs desk demo.summary.v1 ../private/desk.json
node tools/owner-desk.mjs alfred demo.summary.v1 ../private/alfred.json
~~~

DESK Decisions는 업무와 대표 의견을 초안 기록으로 가져옵니다. 의견은 합의 또는 성과로 바뀌지 않습니다. 답변을 보내는 곳은 시트입니다. ALFRED R04의 기존 숙박 어댑터가 지원하는 매장만 ALFRED_STORE_ID와 ALFRED_LODGING_KIND로 지정합니다. 다른 업종을 같은 라벨로 내보내지 않습니다. 전달한 파일은 갱신되지 않는 시점별 사본입니다.

## 구현 참고

- [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect)
- [네이버 로그인 API](https://developers.naver.com/docs/login/api/api.md)
- [Google Sheets 일괄 처리](https://developers.google.com/workspace/sheets/api/guides/batch)
- [Netlify Functions](https://docs.netlify.com/build/functions/get-started/)
