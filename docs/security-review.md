# 보안 점검 (2026-10-04, 2026-10-13 재점검 추가)

사용자·권한 체계, 이미지/내보내기, KRDS 도움 패널까지 진행한 뒤 코드를 점검한 결과입니다. OWASP 항목별 점검표와 침투성 시험은 [owasp-review.md](owasp-review.md)에 있고, **남은 위험과 운영 전 권고는 이 문서 3장 한 곳에서 관리합니다.** 점검은 개발자가 직접 한 것이며 **공식 보안성 검토(소프트웨어 개발보안 진단)를 대체하지 않습니다.** 운영에 들어가기 전에 기관 절차에 따른 진단을 받으세요.

## 1. 점검 범위와 방법
- 인증·세션, 접근 통제(모든 API 라우트), 입력 검증, 파일 업로드·다운로드, 출력 처리(XSS), 오류 처리·정보 노출, 로그, 설정·헤더, 의존성.
- 코드 읽기 + 자동 테스트(`server/test/security.test.ts`, `access.test.ts`, `users.test.ts`) + 기능을 일부러 끄고 테스트가 실패하는지 확인하는 변형 검사 + `npm audit`.

## 2. 점검 결과와 조치

| # | 영역 | 발견 | 조치 | 시험 |
|---|---|---|---|---|
| 1 | 접근 통제 | 업로드 이미지·내보낸 PDF가 `/uploads`로 **로그인 없이** 공개되어 있었다(프로젝트 접근 통제를 우회) | 공개 정적 경로 제거. 이미지는 `GET /assets/:name`(로그인 + 그 이미지가 쓰인 프로젝트 참여자/관리자만), PDF는 `GET /exports/:id/file`(요청한 본인/관리자만, 24시간 뒤 삭제). 문서 HTML에는 이미지를 data URI로 직접 넣음 | security.test |
| 2 | 파일 업로드 | 형식 검증이 없었다(확장자·MIME 미확인, SVG·HTML 업로드 가능, 엑셀 임시 파일이 uploads에 영구 보관) | 파일 **내용(시그니처)** 으로 PNG/JPEG/GIF/WEBP만 허용, 무작위 이름으로 저장, 엑셀은 zip 확인 후 처리 즉시 삭제, 이미지 응답에 `nosniff`·`CSP: default-src 'none'; sandbox` | security.test, e2e |
| 3 | 입력 검증 | `payload.assetUrl`에 임의의 값을 저장할 수 있었고, 렌더링 시 HTML 속성에 그대로 들어갔다(스크립트 주입·내부망 요청 가능성) | 저장 시 우리가 발급한 형식만 허용(그 외 422), 렌더링은 검증된 이름만 읽어 data URI로 변환 | security.test |
| 4 | 서버측 요청 위조(SSRF) | 문서 본문의 마크다운 이미지(`![](http://내부주소)`)를 PDF를 만드는 Chrome이 가져갈 수 있었다 | 문서 HTML에 CSP(`default-src 'none'; img-src data:`) 추가 | security.test |
| 5 | 오류 처리 | 서버 내부 오류(500)의 원문(SQL·경로 등)이 사용자에게 내려갔다 | 5xx는 일반 문구만 응답하고 원문은 서버 로그에만 남김 | security.test |
| 6 | 인증 | 존재하지 않는 이메일은 해시 계산을 건너뛰어 응답 시간으로 계정 존재 여부를 추측할 수 있었다. IP 기준 시도 제한 없음 | 더미 해시 비교로 시간 동일화, IP별 로그인 시도 제한(5분 30회, `LOGIN_RATE_MAX`) | security.test |
| 7 | 접근 통제 | 추적 연결에 다른 프로젝트의 설계·시험·장비 id를 끼워 넣을 수 있었다 | 요구사항과 같은 프로젝트의 것인지 확인(422) | security.test |
| 8 | 응답 헤더 | 보안 헤더 없음, `X-Powered-By` 노출 | `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, COOP, 화면(HTML)에 CSP(외부 스크립트·연결 차단), `X-Powered-By` 제거 | security.test, e2e(CSP 위반 없음) |
| 9 | 출력 처리 | 문서 미리보기 iframe에 샌드박스가 없었다 | `sandbox=""`(스크립트·폼·팝업 전면 차단) | e2e |
| 10 | 외부 의존 | `index.html`이 외부 CDN(jsdelivr)에서 서체를 받고 있었다(폐쇄망에서 실패, 외부 요청 발생) | KRDS 표준 서체를 로컬에 내장, CDN 제거 | e2e |
| 11 | 의존성 | `npm audit`: mermaid 12.0.0의 하위 패키지(lodash-es 등) 고위험 | mermaid 12.1.0으로 서버·웹 함께 올림(둘의 버전이 같아야 한다는 테스트 유지). 이후 12.2.0(재점검 #15) | diagram/pdf 테스트 |
| 12 | 파일 생성 | 한글·Word 내보내기가 새 라우트·새 파서(zip 생성, XML 처리)를 도입 | 읽기 권한 규칙표에 분류(없으면 테스트가 실패), 내용은 서버가 만든 문서 모델과 저장소에 포함된 서식 조각만 사용(사용자가 올린 XML·서식은 읽지 않음), 모든 글자는 XML 이스케이프, 이미지는 기존 검증 경로(`readAsset`)만 통과, 오류 원문 비노출 | officeExport.test, access.test |
| 13 | 외부 연동 | 도식 AI 초안: 문서 내용(CSCI/CSC/CSU 이름, 사용자 설명)을 LLM에 보낸다. LLM 출력이 코드·SVG에 들어간다 | 로컬 Ollama(127.0.0.1)만 허용(다른 주소는 명시 설정 필요), 외부 API 없음. LLM은 JSON 구조만 만들고 zod 검증 후 서버가 Mermaid 코드를 만들며 라벨은 이스케이프(스크립트·문법 주입 차단), 렌더러는 `securityLevel: strict`. 저장 시 `ai` 표시는 정해진 모양만 허용, 생성은 편집 권한·감사 기록, 한 번에 하나씩 처리 | diagramLlm.test |
| 14 | 프로젝트 일정 | 새 라우트 `/projects/:id/schedule`(작업·마일스톤 CRUD)와 SDP 6장 자동 생성 | `/projects/:id/…` 규칙으로 분류(조회 READ, 변경 EDIT), 이름·날짜(YYYY-MM-DD, 실존 날짜)·종료일≥시작일을 zod와 서버에서 검증, 다른 프로젝트의 항목은 404, 변경은 감사 로그(`SCHEDULE_CHANGED`), 도식 라벨은 간트 문법 문자(: ; # ,)를 제거 | schedule.test, access.test |
| 15 | 재점검(2026-10-13) | OWASP Top 10:2025·API Top 10:2023 기준으로 다시 점검하고 침투성 시험 30개를 추가했다. 발견: JWT 알고리즘 미고정, 감사 로그 잘못된 날짜 500, 업로드 크기 초과 500, 접근 통제 시험의 라우터 목록 누락(일정·진도·이미지), openapi 12개 경로 누락, 내보내기·AI 한도 없음, HSTS·프록시 설정 없음, lodash-es·katex 취약점 | 모두 조치(상세·시험은 [owasp-review.md](owasp-review.md) 1장) | owasp.test, access.test |
| 16 | 도식 내보내기(2026-10-16) | 새 라우트 `/blocks/:id/diagram-image`, `/projects/:id/diagrams(/export)`와 zip 생성 | 읽기 권한(READ)으로 분류(블록 → 프로젝트 역추적), 다른 프로젝트·uuid가 아닌 문서 id는 404, SVG는 서버가 그린 것만 내보내고 `Content-Security-Policy: sandbox`·attachment로 내려보냄, 파일 이름은 Windows 금지 문자 치환·코드 포인트 단위로 자름(서로게이트 쌍을 자르면 인코딩 500), zip은 서버가 만든 SVG·PNG만 담고 300개 제한. 검토(security-reviewer)에서 나온 것도 조치: ① 렌더링 페이지 서버 전체 동시 실행 한도(`DIAGRAM_RENDER_CONCURRENCY`, 기본 3), 일괄은 사용자마다 한 번에 하나(429)·연결이 끊기면 중단, PNG 세로 10,000px 상한 ② Mermaid 이미지 노드의 http 주소로 서버 Chrome이 접속하던 것(저장·내보내기 모두): 렌더링 페이지에서 data: 외 요청 차단, 내보내는 SVG에서 외부 href 제거 ③ 목록.txt에 서버 오류 원문 대신 고정 문구. 일괄은 사용자별 한도(HEAVY_RATE_MAX)·PNG 한 장은 5분 120회, 일괄 내보내기는 감사 로그 | diagramExport.test(차단 시험은 차단을 끄면 실패하는 것을 확인), access.test, owasp(API9) |

이미 갖추고 있던 것: 비밀번호 bcrypt 해시, 역할·프로젝트 참여자 기반 접근 통제와 "분류 없는 경로는 거절" 원칙, 모든 입력 zod 검증, SQL은 파라미터 바인딩(동적 SQL은 고정 문자열·검증된 숫자만 결합), 계정 잠금·토큰 무효화, 감사 로그, 마크다운 HTML 비활성(`html:false`), 서버가 만든 SVG만 저장(클라이언트 SVG 폐기), 비밀 정보 저장소 제외(`.env`).

## 3. 남은 위험과 권고 (운영 전 결정 필요)

| 위험 | 설명 | 권고 |
|---|---|---|
| 전송 구간 암호화 | 이 서버는 HTTP로 동작한다. 로그인·임시 비밀번호·문서가 평문으로 오간다 | **운영은 반드시 HTTPS(리버스 프록시 TLS) 뒤에 둔다.** 프록시 뒤라면 `TRUST_PROXY` 환경 변수(예: `1`)를 설정해야 IP 제한·감사 로그 IP가 정확하고, 그러면 HTTPS 응답에 HSTS가 붙는다 |
| JWT 비밀키·개발 계정 | 개발용 기본 비밀키와 `dev1234` 계정 | 운영은 `NODE_ENV=production` + 32자 이상 `JWT_SECRET`(없거나 짧으면 서버가 시작하지 않음), 개발 계정 비밀번호 변경·삭제 |
| 토큰 저장 | 로그인 토큰을 브라우저 localStorage에 둔다(XSS가 있으면 탈취 가능) | CSP·샌드박스로 XSS 가능성을 낮췄다. 더 높은 수준이 필요하면 HttpOnly 쿠키 + CSRF 방어로 전환 |
| 로그아웃 | 로그아웃은 브라우저에서 토큰을 지우는 것뿐이다(서버에서 토큰을 폐기하지 않음, 최대 8시간 유효) | 필요하면 로그아웃 시 `token_version` 증가 |
| 잠금 악용 | 남의 이메일로 5회 실패시켜 계정을 잠글 수 있다(15분) | 관리자 잠금 해제, IP 제한으로 완화. 필요하면 점진적 지연 방식으로 변경 |
| 비밀번호 정책 | 8자 이상만 확인한다(복잡도·이력·만료 없음). 다중 인증 없음 | 기관 보안 규정에 맞춰 정책 추가. bcrypt 비용(현재 10) 상향도 운영 전 결정 |
| 감사 로그 변조 | 앱에는 수정·삭제 API가 없지만, DB 관리자는 직접 고칠 수 있다 | DB 계정 분리, 로그 별도 보관(외부 전송), 보관 기간 정책 |
| 의존성(남은 `npm audit`, 2026-10-13 기준 서버 운영 의존성 4건·웹 0건) | `exceljs → uuid`(버퍼 인자 사용 시 범위 검사 누락), `pptxgenjs → image-size`(JXL/HEIF/ICNS 파서 무한 루프) | 이 앱에서는 해당 경로를 쓰지 않는다(uuid 버퍼 인자 미사용, 이미지는 PNG/JPEG/GIF/WEBP만 허용). 상위 패키지가 갱신되면 올린다 |
| 보관 중인 옛 업로드 | `server/uploads/_unreferenced/`에 사람이 올렸을 수 있는 이미지 16개가 남아 있다(정리 경위는 [history.md](history.md) 3.3) | 확인 후 폴더째 삭제 |
| `unsafe-inline` 스타일 | CSP가 스타일 인라인을 허용한다(React `style` 속성, 문서 미리보기 `<style>`) | 스크립트는 허용하지 않으므로 영향이 낮다. 인라인 스타일을 클래스로 바꾸면 제거 가능 |
| 서명자와 계정 | 서명자 명단은 계정과 연결되어 있지 않아, 작성자 권한이 있으면 아무 이름이나 서명자로 등록·서명시킬 수 있다 | 보류했던 C 항목(승인자가 본인 계정으로 서명)을 진행하면 해소 |
| 경보 없음 | 잠김·권한 거부 급증을 알리는 장치가 없고 5xx는 표준 출력에만 남는다 | 로그 외부 보관과 경보 규칙 |
| 프로세스 중단 | 처리되지 않은 Promise 거부에 대한 프로세스 수준 처리기가 없다(기본 동작은 종료) | 프로세스 관리자의 자동 재시작 |
| 요청 한도 | 로그인·내보내기·AI 한도가 메모리 기반이라 서버 한 대를 전제한다 | 전체 IP 한도는 프록시에서 |
| 도식의 외부 이미지 주소 | Mermaid 이미지 노드(`A@{ img: "http://…" }`)를 저장할 수 있고 저장된 SVG에 그 주소가 남는다. 화면(CSP img-src self)·PDF(img-src data:)·서버 렌더링(요청 차단)·내보내는 SVG(href 제거)에서는 막힌다 | 필요하면 저장할 때 http 이미지 노드를 거부 |
| 공급망 | 개발 도구 의존성(vitest·tinypool 등)의 취약점, CI·SBOM·빌드 서명 없음 | 개발 의존성 주 버전 갱신, 배포 전 SBOM |

## 4. 재점검 방법
```
cd server && npm test                       # 접근 통제·보안·권한·OWASP 침투성 시험 포함
cd server && npx vitest run test/owasp.test.ts   # 침투성 시험만
cd web && npm run test:e2e                  # CSP 위반·이미지·내보내기 등 화면 흐름
cd server && npm audit --omit=dev           # 의존성
cd web && npm audit --omit=dev
```
새 라우트를 만들면 `routes/index.ts`의 `API_ROUTERS`, `access.ts`의 `RULES`, `api/openapi.yaml`에 모두 넣고(빠지면 시험이 실패한다), 파일을 받는 기능은 `services/uploads.ts`의 검증을 거치게 한다.
