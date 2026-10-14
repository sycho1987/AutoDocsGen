// 배치 파일(cmd.exe)이 한글 바이트를 직접 파싱하면 특정 Windows 환경에서 스크립트 파싱 자체가
// 깨지는 문제가 있어(완전 재현 조건 미확인), 모든 한글 안내 문구는 이 스크립트를 거쳐서만 출력한다.
// .bat 파일에는 ASCII 인자(예: "run")만 전달하고, 실제 한글 문자열은 이 파일 안에서만 다룬다.
const MESSAGES = {
  run: [
    "AutoDocsGen 데모를 시작합니다...",
    "준비되면 브라우저가 자동으로 열립니다.",
    "  로그인: dev@autodocsgen.local / dev1234",
    "  검증용 프로젝트 데모 계정(비밀번호 demo-pass-1234):",
    "    demo.author@example.com (작성자) · demo.reviewer1@example.com / demo.reviewer2@example.com (검토자)",
    "    demo.approver@example.com (승인자) · demo.committee@example.com (위원) · demo.requester@example.com (요청자)",
    "이 창을 닫으면 서버가 종료됩니다.",
    "",
  ],
  "run-ended": ["", "서버가 종료되었습니다."],
  "reset-confirm": [
    "데모 데이터를 초기(검증용 프로젝트 포함) 상태로 되돌립니다.",
    "지금까지 이 PC에서 입력한 내용은 사라집니다.",
    "",
  ],
  "reset-done": ["", "초기화 완료. run-demo.bat으로 다시 실행하세요."],
  smoke: [
    "run-demo.bat으로 데모 서버가 이미 켜져 있어야 합니다(다른 창에서).",
    "스모크 테스트는 자체 프로젝트를 만들어 검증한 뒤 그 프로젝트만 지웁니다(기존 데모 데이터는 건드리지 않음).",
    "",
  ],
  "rebuild-building": ["server\\src 코드를 다시 컴파일합니다(수정한 내용이 있을 때)..."],
  "rebuild-seeding": [
    "",
    "문서 종류·절 규칙(server\\src\\seed-data)을 지금 DB에 다시 반영합니다(기존 프로젝트 데이터는 지우지 않음)...",
  ],
  "rebuild-done": ["", "다시 빌드·반영 완료. run-demo.bat으로 실행하세요."],
};

const key = process.argv[2];
const lines = MESSAGES[key];
if (!lines) {
  console.error(`unknown message key: ${key}`);
  process.exit(1);
}
for (const line of lines) console.log(line);
