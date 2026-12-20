import { closeDiagramRenderer, renderMermaid, svgToPng } from "../services/diagramRender";
import { chapterIn, MANUAL_2022, MANUAL_2024, ManualVersion } from "../services/manualVersions";

// 시연용 샘플 프로젝트 "해안감시체계 시연"을 적용 규정(매뉴얼 판)마다 하나씩 만든다: "(2024-6호)"와 "(2022-6호)".
// 두 프로젝트는 같은 사업 흐름·자료이고, 서식(장 번호)과 문서 구성만 판을 따른다(2022-6호는 시험 문서가 STP·STD·STR 3종).
// 장비 id·식별자는 서버 전체에서 유일해야 하므로 2022 데모는 장비 id 앞에 CSS22-, 장비 약어 뒤에 22를 붙인다(R-SRV22-SFR-101).
// 검토회의(마일스톤) 흐름대로 진행된 사업을 흉내 낸다: 착수 → SRR → SFR → SSR → PDR을 마쳤고 지금은 CDR을 준비하는 중이다.
//  - 회의마다 그때 확정하는 문서를 Ver 1.0으로 확정하고(SDP·SSRS·SSDD·SRS·SDD·IDD), 요구사항 기준선(SRR·SSR·PDR)을 남긴다.
//  - PDR 뒤의 변경(CSU 등록과 CSU 할당, 요구사항 1건 수정·1건 추가)은 기준선 비교와 "작성 중" 문서로 보인다.
//  - 검토회의 준비도는 일부러 회의마다 다르게 둔다: SRR·PDR 준비됨, SFR·SSR 경고(하드웨어만 해당하는 체계 요구사항),
//    CDR 경고(CSC에만 할당된 요구사항 2건), TRR 미비(시험이 없는 요구사항, 절차를 아직 적지 않은 시험).
//  - 산출물은 실제로 고르는 범위로 테일러링한다(DBDD는 SDD에 포함, 운용 단계 문서는 제외). SPS·SIP·SIG는 작성 전이다.
//  - 데모 사용자 4명(작성 1, 보기 3)을 참여자로 등록하고, 문서마다 작성자·검토자·승인자 명단을 이들의 프로필로 채운다.
//    체계 문서(SSRS·SSDD)와 SW 문서는 검토자를 다르게 둔다(문서마다 명단이 다를 수 있음을 보인다).
//  - HTTP로 서버 API를 호출하므로 서버의 모든 규칙(식별자 자동 부여, 자동 생성 절·표·도식, 점검)을 그대로 거친다.
//  - 다시 실행하면 같은 이름의 프로젝트를 지우고 새로 만든다. 확정·기준선의 날짜는 실행한 날이다(일정표의 회의 날짜와 다르다).

export const DEMO_VERSIONS: ManualVersion[] = [MANUAL_2024, MANUAL_2022];
/** 적용 규정별 데모 프로젝트 이름 */
export const demoProjectName = (version: ManualVersion) => `해안감시체계 시연(${version === MANUAL_2022 ? "2022-6호" : "2024-6호"})`;
/** 판을 나누기 전의 데모 이름(다시 만들 때 함께 지운다 — 장비 id가 2024 데모와 같다) */
const LEGACY_DEMO_NAME = "해안감시체계 시연";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface DemoApi {
  get(path: string): Promise<any>;
  post(path: string, body?: unknown): Promise<any>;
  put(path: string, body?: unknown): Promise<any>;
  patch(path: string, body?: unknown): Promise<any>;
  delete(path: string): Promise<any>;
  upload(path: string, filename: string, data: Buffer, mime: string): Promise<any>;
}

export interface DemoOptions {
  log?: (message: string) => void;
  /** 적용 규정(기본 2024-6호) */
  manualVersion?: ManualVersion;
}

export interface DemoResult {
  projectId: string;
  documents: number;
  devices: number;
  units: number;
  requirements: number;
  tests: number;
  filledBlocks: number;
  /** 프로젝트 참여자 수(실행한 관리자 포함) */
  members: number;
  /** 이번에 새로 만든 데모 사용자 수(이미 있으면 다시 만들지 않는다) */
  createdUsers: number;
}

/** 데모 사용자의 초기 비밀번호(개발·시연 전용 — 첫 로그인 뒤 바꾸도록 안내된다). */
export const DEMO_USER_PASSWORD = "demo-pass-1234";

// 역할별 데모 사용자. 소속·부서·직책/직급은 서명란(작성자·검토자·승인자)에 그대로 쓰인다.
interface DemoUser {
  email: string;
  name: string;
  /** 작성(AUTHOR) 또는 보기(REVIEWER) — 역할별 권한은 이 둘뿐이다(permissions.ts) */
  role: "AUTHOR" | "REVIEWER";
  affiliation: string;
  department: string;
  jobTitle: string;
  /** 문서 명단에 넣을 역할(없으면 넣지 않는다). docs가 있으면 그 문서들에만 넣는다 */
  signs?: "AUTHOR" | "REVIEWER" | "APPROVER";
  docs?: readonly string[];
}
export const DEMO_USERS: DemoUser[] = [
  { email: "css.author@example.com", name: "윤작성", role: "AUTHOR", affiliation: "(주)가상시스템", department: "체계SW팀", jobTitle: "책임연구원", signs: "AUTHOR" },
  { email: "css.reviewer1@example.com", name: "서검토", role: "REVIEWER", affiliation: "(주)가상시스템", department: "품질경영팀", jobTitle: "선임연구원", signs: "REVIEWER", docs: ["SDP", "SRS", "SDD", "IDD", "STP", "STD", "STR", "SCS", "SPS", "SIP", "SIG"] },
  { email: "css.reviewer2@example.com", name: "오검토", role: "REVIEWER", affiliation: "방위사업청", department: "감시정찰사업팀", jobTitle: "사무관", signs: "REVIEWER", docs: ["SSRS", "SSDD", "SDP"] },
  { email: "css.approver@example.com", name: "강승인", role: "REVIEWER", affiliation: "방위사업청", department: "감시정찰사업팀", jobTitle: "팀장", signs: "APPROVER" },
];

// ---------------- 가상 체계 ----------------
const SYSTEM = {
  modelNo: "CSS-200",
  deviceAbbr: "CSS(Coastal Surveillance System)",
  systemVersion: "Version 1.00",
  managingOrg: "방위사업청 감시정찰사업팀",
};

/** CSCI(장비)와 CSC. CSU는 PDR 뒤(상세 설계)에 등록한다. */
export const DEMO_CSCIS = [
  {
    id: "CSS-SRV", code: "SRV", name: "감시정보 처리 서버", parent: null as string | null,
    cscs: [
      ["표적 처리 CSC", ["센서 자료 수신 CSU", "표적 융합 CSU", "궤적 관리 CSU"]],
      ["위협 판단 CSC", ["위협도 산출 CSU", "경보 판단 CSU"]],
      ["자료 관리 CSC", ["이력 저장 CSU", "자료 백업 CSU"]],
    ],
  },
  {
    id: "CSS-CON", code: "CON", name: "운용 콘솔", parent: "CSS-SRV",
    cscs: [
      ["상황 표시 CSC", ["지도 표시 CSU", "표적 심볼 CSU", "경보 표시 CSU"]],
      ["운용 통제 CSC", ["명령 입력 CSU", "권한 확인 CSU"]],
    ],
  },
] as const;

/** 적용 규정의 CSCI(2022 데모는 장비 id·약어를 바꾼다) */
export function demoCscis(version: ManualVersion) {
  if (version !== MANUAL_2022) return DEMO_CSCIS;
  return DEMO_CSCIS.map((c) => ({ ...c, id: deviceIdFor(version, c.id), code: `${c.code}22`, parent: c.parent ? deviceIdFor(version, c.parent) : null }));
}
const deviceIdFor = (version: ManualVersion, id: string) => (version === MANUAL_2022 ? id.replace(/^CSS-/, "CSS22-") : id);

// 탑재 SW 목록(CDR 준비 중에 SCS 4장과 함께 적는다): 디바이스 정보와 외부 라이브러리. 산출 파일 목록은 제품 단계(SPS)라 아직 없다.
const DEVICE_INFO: Record<string, { purpose: string; drawingNo: string; partNo: string }> = {
  "CSS-SRV": { purpose: "센서 자료 융합·위협 판단·자료 관리", drawingNo: "CSS-D-1001", partNo: "CSS-P-1001" },
  "CSS-CON": { purpose: "상황 표시·운용 통제", drawingNo: "CSS-D-2001", partNo: "CSS-P-2001" },
};
const EXTERNAL_LIBRARIES = [
  { name: "실시간 운영체제", version: "7.1", libraryType: "COMMERCIAL", origin: "FOREIGN", swKind: "OS", manufacturer: "가상OS사", language: "C", supplier: "(주)가상유통", supplyForm: "바이너리", deviceIds: ["CSS-SRV", "CSS-CON"] },
  { name: "자료 저장 DBMS", version: "15", libraryType: "OPEN_SOURCE", origin: "FOREIGN", swKind: "DBMS", language: "C", license: "PostgreSQL License", supplyForm: "소스", deviceIds: ["CSS-SRV"] },
  { name: "전자지도 엔진", version: "3.2", libraryType: "GOVERNMENT_FURNISHED", origin: "DOMESTIC", swKind: "LIBRARY", language: "C++", supplier: "관급", supplyForm: "바이너리", deviceIds: ["CSS-CON"] },
] as const;

type Method = "DEMO" | "TEST" | "ANALYSIS" | "INSPECTION";

// 체계 요구사항(SSRS, 담당 CSCI 없음): [열쇠, 기능구분, 세부 구분, 제목, 본문, 출처 항목, 검증 방법]
// 출처는 시연용 가상의 "제안요청서" 조항이다. "체계 포장"은 하드웨어에만 해당해 SW 요구사항에 할당하지 않는다(SFR·SSR 경고 시연).
export const SYSTEM_REQUIREMENTS: [string, "SFR" | "SSR" | "ETR", string | null, string, string, string, Method[]][] = [
  ["SYS-1", "SFR", null, "해상 표적 탐지·추적", "체계는 해안 감시 레이다와 열상 감시 장비의 정보를 융합하여 해상 표적을 탐지·추적하여야 한다.", "3.2.1", ["TEST", "DEMO"]],
  ["SYS-2", "SFR", null, "접근 위협 경보", "체계는 경계 구역에 접근하는 표적의 위협을 판단하여 운용자에게 경보하여야 한다.", "3.2.2", ["TEST"]],
  ["SYS-3", "SFR", null, "상황 보고", "체계는 탐지한 표적 정보를 상급 지휘통제체계에 보고하여야 한다.", "3.2.3", ["TEST", "DEMO"]],
  ["SYS-4", "SSR", "SECURITY", "운용 자료 보호", "체계는 운용자 권한을 확인하고 저장한 운용 자료를 보호하여야 한다.", "3.8.1", ["INSPECTION", "ANALYSIS"]],
  ["SYS-5", "ETR", "PACKAGING", "체계 포장", "체계 구성품은 운반 중 충격과 습기로부터 보호되도록 포장되어야 한다.", "3.15", ["INSPECTION"]],
];

// SW 요구사항(SSR에서 확정). 담당은 CSC 이름(식별자 백자리를 정한다). 할당은 PDR(CSC)과 CDR 준비(CSU)에서 따로 한다.
interface SwReq {
  key: string;
  csc: string;
  category: "SFR" | "IEIR" | "IDR" | "SSR" | "SQR";
  title: string;
  text: string;
  parents: string[];
  methods: Method[];
  /** PDR에서 정하는 설계 결정사항 */
  overview?: string;
  decisions?: string[];
  /** CDR 준비에서 할당하는 CSU. 없으면 CSC 할당만 남는다(CDR 경고) */
  csus?: string[];
  /** 시험 케이스(STD). 없으면 시험이 없다(TRR 미비) */
  test?: string;
}
export const SW_REQUIREMENTS: SwReq[] = [
  { key: "R1", csc: "표적 처리 CSC", category: "IEIR", title: "레이다 표적 정보 수신", text: "해안 감시 레이다로부터 표적 정보를 TCP/IP로 수신하여야 한다.", parents: ["SYS-1"], methods: ["TEST"],
    overview: "레이다와 TCP/IP 소켓으로 접속해 표적 메시지를 받고 형식을 검사한다.", decisions: ["메시지 형식은 인터페이스설계기술서를 따른다", "접속이 끊기면 5초마다 다시 접속한다"], csus: ["센서 자료 수신 CSU"], test: "레이다 표적 수신 시험" },
  { key: "R2", csc: "표적 처리 CSC", category: "SFR", title: "표적 정보 융합", text: "레이다와 열상 감시 장비의 표적 보고를 융합하여 하나의 궤적으로 관리하여야 한다.", parents: ["SYS-1"], methods: ["TEST"],
    overview: "센서별 표적 보고를 시각·위치 기준으로 연관시켜 하나의 궤적으로 합친다.", decisions: ["연관 판단은 거리·속도 창(gate) 방식으로 한다", "궤적은 30초 동안 갱신이 없으면 소멸 처리한다"], csus: ["표적 융합 CSU", "궤적 관리 CSU"], test: "표적 융합 시험" },
  { key: "R3", csc: "표적 처리 CSC", category: "SQR", title: "표적 갱신 처리 지연", text: "표적 갱신 처리 지연은 1초 이내여야 한다.", parents: ["SYS-1"], methods: ["TEST", "ANALYSIS"], test: "표적 갱신 지연 시험" },
  { key: "R4", csc: "위협 판단 CSC", category: "SFR", title: "위협도 산출", text: "표적의 거리·속도·접근 방향으로 위협도를 산출하여야 한다.", parents: ["SYS-2"], methods: ["TEST"],
    overview: "경계 구역까지의 거리와 접근 속도로 위협도를 계산한다.", decisions: ["가중치는 운용 설정 파일에서 읽는다"], csus: ["위협도 산출 CSU"], test: "위협도 산출 시험" },
  { key: "R5", csc: "위협 판단 CSC", category: "SFR", title: "경보 대상 판단", text: "위협도가 기준을 넘는 표적을 경보 대상으로 판단하여야 한다.", parents: ["SYS-2"], methods: ["TEST"],
    overview: "위협도와 경계 구역 진입 여부로 경보 대상을 정한다.", decisions: ["경보 기준값은 운용자가 바꿀 수 있다"], csus: ["경보 판단 CSU"] },
  { key: "R6", csc: "자료 관리 CSC", category: "IDR", title: "표적 이력 보관", text: "표적 이력을 90일간 보관하여야 한다.", parents: ["SYS-4"], methods: ["INSPECTION", "TEST"],
    overview: "표적 이력을 데이터베이스에 저장하고 90일이 지난 자료는 지운다.", decisions: ["삭제는 하루 한 번 일괄 처리한다"], csus: ["이력 저장 CSU"] },
  { key: "R7", csc: "자료 관리 CSC", category: "IEIR", title: "상급 체계 보고", text: "탐지한 표적 정보를 상급 지휘통제체계로 전송하여야 한다.", parents: ["SYS-3"], methods: ["TEST", "DEMO"],
    overview: "표적 정보를 전술 메시지로 바꾸어 상급 지휘통제체계에 보낸다.", decisions: ["전송 주기는 5초로 한다"], test: "상급 체계 보고 시험" },
  { key: "R8", csc: "상황 표시 CSC", category: "SFR", title: "상황도 표시", text: "표적과 경계 구역을 전자지도 위에 표시하여야 한다.", parents: ["SYS-1", "SYS-3"], methods: ["TEST", "DEMO"],
    overview: "전자지도 위에 표적 심볼과 경계 구역을 겹쳐 그린다.", decisions: ["지도는 국방 표준 전자지도를 쓴다"], csus: ["지도 표시 CSU", "표적 심볼 CSU"], test: "상황도 표시 시험" },
  { key: "R9", csc: "상황 표시 CSC", category: "SFR", title: "경보 표시", text: "경보를 화면과 음향으로 알리고 운용자가 확인할 때까지 유지하여야 한다.", parents: ["SYS-2"], methods: ["TEST"],
    overview: "경보 창을 띄우고 음향을 울리며, 확인 버튼을 누르면 해제한다.", decisions: ["경보는 운용자가 확인할 때까지 유지한다"], csus: ["경보 표시 CSU"], test: "경보 표시 시험" },
  { key: "R10", csc: "운용 통제 CSC", category: "SFR", title: "운용자 명령 처리", text: "운용자가 입력한 명령을 권한에 따라 검증하여 처리하여야 한다.", parents: ["SYS-2"], methods: ["TEST"],
    overview: "명령을 받을 때 운용자의 권한 등급을 확인한 뒤 처리한다.", decisions: ["거부한 명령은 이력에 남긴다"], csus: ["명령 입력 CSU", "권한 확인 CSU"], test: "운용자 명령 처리 시험" },
  { key: "R11", csc: "운용 통제 CSC", category: "SSR", title: "운용자 권한 확인", text: "로그인한 운용자의 권한 등급을 확인하여 기능 사용을 제한하여야 한다.", parents: ["SYS-4"], methods: ["TEST", "INSPECTION"],
    overview: "권한 등급(운용자·감독자·관리자)마다 쓸 수 있는 기능 목록을 둔다.", decisions: ["권한 등급은 3단계로 둔다"], csus: ["권한 확인 CSU"], test: "권한 확인 시험" },
];
// PDR 뒤에 더한 요구사항(기준선 비교에서 "추가"로 보인다)
const ADDED_AFTER_PDR: SwReq = {
  key: "R12", csc: "상황 표시 CSC", category: "SFR", title: "경보 이력 조회", text: "운용자는 지난 경보 이력을 시간 순으로 조회할 수 있어야 한다.", parents: ["SYS-2"], methods: ["DEMO"],
  overview: "경보 이력을 시간 순 목록으로 보여 주고 날짜로 거른다.", decisions: ["조회 범위는 최근 30일로 한다"], csus: ["경보 표시 CSU"],
};
// PDR 뒤의 요구사항 수정(설계 변경 협의 결과, 기준선 비교에서 "변경"으로 보인다)
const CHANGED_AFTER_PDR = { key: "R3", text: "표적 갱신 처리 지연은 0.5초 이내여야 한다." };
// 시험 절차를 아직 적지 않은 시험(TRR 미비 시연)
const TEST_WITHOUT_STEPS = "권한 확인 시험";

// Use Case(SRS 부록A 목록): [이름, 기능구분, 관련 요구사항 열쇠]
const USE_CASES: [string, "SFR", string[]][] = [["해상 상황 감시", "SFR", ["R2", "R8"]], ["접근 경보 확인", "SFR", ["R5", "R9"]]];

const TEST_STEPS: [string, string][] = [
  ["시험 환경을 구성하고 소프트웨어를 실행한다.", "초기 화면 표시"],
  ["모의 표적 자료를 입력한다.", "입력 수신 표시"],
  ["처리 결과를 화면과 기록으로 확인한다.", "요구사항에 맞는 결과"],
];

const GLOSSARY: string[][] = [
  ["CSS", "해안감시체계(Coastal Surveillance System)"],
  ["CSCI", "컴퓨터 소프트웨어 형상항목(Computer Software Configuration Item)"],
  ["CSC", "소프트웨어 구성요소(Computer Software Component)"],
  ["CSU", "소프트웨어 단위(Computer Software Unit)"],
  ["SRR", "체계요구사항검토회의(System Requirements Review)"],
  ["SSR", "소프트웨어요구사항검토회의(Software Specification Review)"],
  ["PDR", "기본설계검토회의(Preliminary Design Review)"],
  ["CDR", "상세설계검토회의(Critical Design Review)"],
  ["TRR", "시험준비검토회의(Test Readiness Review)"],
  ["열상 감시 장비", "적외선 열 영상으로 표적을 탐지하는 장비"],
];

// [종류, 이름, 시작, 종료, 구분]. 검토회의는 이름에 약어를 넣어 준비도에 날짜가 붙게 한다. 지금(2026-11)은 상세 설계 중이다.
const SCHEDULE: [kind: "TASK" | "MILESTONE", name: string, start: string, end: string, group: string][] = [
  ["TASK", "체계 요구사항 분석", "2026-03-02", "2026-04-17", "체계"],
  ["TASK", "체계 설계", "2026-04-20", "2026-05-22", "체계"],
  ["TASK", "SW 요구사항 분석", "2026-05-25", "2026-06-19", "빌드1"],
  ["TASK", "SW 구조 설계", "2026-06-22", "2026-08-21", "빌드1"],
  ["TASK", "SW 상세 설계", "2026-08-24", "2026-12-04", "빌드1"],
  ["TASK", "구현·단위시험", "2026-12-14", "2027-03-05", "빌드2"],
  ["TASK", "SW 통합시험", "2027-03-22", "2027-05-28", "빌드2"],
  ["MILESTONE", "착수회의", "2026-03-02", "", ""],
  ["MILESTONE", "SRR(체계요구사항검토회의)", "2026-04-17", "", ""],
  ["MILESTONE", "SFR(체계기능검토회의)", "2026-05-22", "", ""],
  ["MILESTONE", "SSR(소프트웨어요구사항검토회의)", "2026-06-19", "", ""],
  ["MILESTONE", "PDR(기본설계검토회의)", "2026-08-21", "", ""],
  ["MILESTONE", "CDR(상세설계검토회의)", "2026-12-10", "", ""],
  ["MILESTONE", "TRR(시험준비검토회의)", "2027-03-19", "", ""],
];

// 산출물 선택(테일러링). 나머지 문서 종류는 고르지 않는다(목록에 없음).
// 2022-6호는 시험 문서가 3종이고 SVD가 필수 규격화 대상이라 빼지 않고 SPS에 포함한다.
type Tailoring = { documentTypeCode: string; status: "PLANNED" | "TAILORED_OUT"; tailoringNote?: string; mergedIntoDocumentTypeCode?: string };
/** 통합시험 문서: 2024 STD, 2022 STP·STD·STR */
const testDocs = (version: ManualVersion) => (version === MANUAL_2022 ? ["STP", "STD", "STR"] : ["STD"]);
function tailoringOf(version: ManualVersion): Tailoring[] {
  return [
    ...["SSRS", "SDP", "SSDD", "SRS", "SDD", "IDD", ...testDocs(version), "SPS", "SIP", "SIG", "SCS"].map((documentTypeCode) => ({ documentTypeCode, status: "PLANNED" as const })),
    { documentTypeCode: "DBDD", status: "TAILORED_OUT", tailoringNote: "저장 자료가 표적 이력 하나뿐이라 SDD에 포함한다", mergedIntoDocumentTypeCode: "SDD" },
    version === MANUAL_2022
      ? { documentTypeCode: "SVD", status: "TAILORED_OUT", tailoringNote: "버전 정보는 SPS에 적는다", mergedIntoDocumentTypeCode: "SPS" }
      : { documentTypeCode: "SVD", status: "TAILORED_OUT", tailoringNote: "버전 정보는 SPS에 적는다" },
  ];
}

// ---------------- 양식 예시의 자리표시자 채우기 ----------------
const CSCI_ABBR = "SRV";
const LABEL_VALUES: Record<string, string> = {
  "내용": "시연용 내용", "xxx호": "제0000호", "CSU명": String(DEMO_CSCIS[0].cscs[0][1][0]), "법률번호": "법률 제17000호", "훈령번호": "국방부훈령 제0000호", "규격서번호": "CSS-200-SPEC", "ICD 번호": "ICD-CSS-001",
  "문서번호": "DOC-CSS-001", "체계개발동의서 등": "체계개발동의서", "연동 대상": "해안 감시 레이다", "도구명": "시연용 도구",
  "보안등급": "대외비", "버전": "Ver 1.0", "Ver x.y": "Ver 1.0", "Ver": "Ver 1.0", "용도": "해상 표적 융합 및 접근 위협 경보", "제조사": "(주)가상시스템",
  "자료명": "시연용 참고자료", "기능 설명": "해상 표적 정보를 융합하여 위협을 판단하고 운용자에게 표시한다.", "개정일자": "2026.03.02", "개발업체": "(주)가상시스템",
  "요구사항: 기능 요약": "표적 융합 및 접근 위협 경보", "업무내용": "해당 업무를 수행하고 결과를 보고한다.", "DBMS 종류": "PostgreSQL 18", "크기": "2.4MB",
  "업무명": "해상 표적 관리", "부록 내용": "시연용 부록 내용입니다.", "설계결정사항": "표준 프로토콜을 사용하고 모듈 간 결합도를 낮춘다.", "통신방법": "TCP/IP",
  "프로토콜": "TCP", "데이터요소": "표적 위치·속도·식별정보", "테이블명": "TB_TRACK", "명칭": "표적 처리", "값": "1", "도면번호": "DWG-CSS-001", "부품번호": "PN-CSS-001",
  "담당자": "윤작성", "수행기관": "(주)가상시스템", "활용방안": "기존 라이브러리를 재사용한다.", "용량": "8GB", "전화번호": "02-0000-0000", "이메일": "dev@example.com",
  "파일명": "css_main.c", "디바이스": "CSS-SRV", "첵섬": "A1B2C3D4", "담당부서": "체계SW팀", "발행처": "방위사업청", "담당조직": "체계SW팀",
  "객체지향방법론/구조적방법론": "객체지향방법론", "체계개발실행계획서 3.xx": "체계개발실행계획서 3.2", "n": "1", "N": "1",
  "상위체계": "상급 지휘통제체계", "연동 장비/부체계": "해안 감시 레이다", "운용 목적": "해안 경계 구역의 해상 표적을 감시하여 지휘관의 상황 판단을 지원하기", "정부투자연구개발/업체주관연구개발": "업체주관연구개발",
  "수행주체": "(주)가상시스템", "기관명": "방위사업청", "개발업체명": "(주)가상시스템", "조직명": "체계SW팀", "역할 및 책임": "해당 업무 수행 및 결과 보고", "개발실": "개발실",
  "연동대상체계": "해안 감시 레이다, 열상 감시 장비, 상급 지휘통제체계", "인터페이스명": "표적정보 수신", "대상체계": "해안 감시 레이다", "연동관련항목": "표적 위치 정보", "사용자": "운용자", "참조문서": "ICD-CSS-001",
  "데이터명": "표적 정보", "송신처": "해안 감시 레이다", "수신처": "감시정보 처리 서버", "발생주기": "1Hz", "데이터길이": "128Byte", "통신구분명": "표적정보 연동", "프로토콜명": "TCP/IP",
  "통신매체": "UTP", "연동Type": "실시간 전송", "연동망": "레이다 ↔ 서버", "치수, 허용오차, 플러그 호환성 등 기타 특성": "표준 RJ-45 커넥터를 쓴다.", "체계 또는 장비": "운용 콘솔", "인터페이스 방법": "상황 표시 화면",
};

/** 자리표시자 한 개의 값을 정한다. 사전에 없으면 날짜·번호·이름 같은 꼴을 보고 정하고, 그래도 모르면 대괄호만 벗긴다. */
function valueFor(label: string): string {
  const key = label.trim();
  if (LABEL_VALUES[key] !== undefined) return LABEL_VALUES[key];
  if (/YYYY\.MM\.DD/.test(key)) return "2026.03.02";
  if (/YYYY\.MM/.test(key)) return "2026.03";
  if (/YYYY년\s*MM월/.test(key)) return "2026년 3월";
  const csc = key.match(/^(?:CSC|CSU)-?0?(\d)\s*명칭/);
  if (csc) return String(DEMO_CSCIS[0].cscs[Math.min(2, Number(csc[1]) - 1)][0]);
  if (/식별자|ID$/i.test(key)) return `${CSCI_ABBR}-001`;
  if (/일자|날짜|일정/.test(key)) return "2026.03.02";
  if (/번호/.test(key)) return "001";
  if (/명$|이름/.test(key)) return key.replace(/명$/, "") + " 예시";
  return key; // 대괄호만 벗긴다
}

/** 문자열 안의 [자리표시자]를 채운다. 숫자만 든 대괄호([1])와 실제 마크다운 링크 [텍스트](http…|/…|#…)는 그대로 둔다.
 *  양식의 "[도구명](버전)"처럼 뒤에 괄호가 붙은 자리표시자는 링크가 아니므로 채운다. */
export function fillPlaceholders(text: string): string {
  return text.replace(/\[([^\[\]\n]{1,60})\](?!\((?:https?:|\/|#))/g, (m, label: string) => (/^\d+$/.test(label.trim()) ? m : valueFor(label)));
}

function fillDeep(value: unknown): unknown {
  if (typeof value === "string") return fillPlaceholders(value);
  if (Array.isArray(value)) return value.map(fillDeep);
  return value;
}

/** 표 칸의 양식 예시 값: 숫자만 든 대괄호([3])는 그 숫자로, 식별자 예시의 기능구분 자리(…-XXX-001)는 SFR로 채운다.
 *  본문(마크다운)의 [1]은 참고문헌 번호일 수 있어 그대로 둔다(fillPlaceholders). */
export function fillTableCell(text: string): string {
  return fillPlaceholders(text)
    .replace(/^\[(\d+)\]$/, "$1")
    .replace(/([-–])XXX([-–]\d)/g, "$1SFR$2");
}

function fillRows(value: unknown): unknown {
  if (typeof value === "string") return fillTableCell(value);
  if (Array.isArray(value)) return value.map(fillRows);
  return value;
}

// ---------------- 본 작업 ----------------
export async function createDemoProject(api: DemoApi, options: DemoOptions = {}): Promise<DemoResult> {
  const log = options.log ?? (() => {});
  const version = options.manualVersion ?? MANUAL_2024;
  const name = demoProjectName(version);
  const cscis = demoCscis(version);
  const devId = (id: string) => deviceIdFor(version, id);
  /** 2024 서식 기준 장절번호를 이 판의 문서(code) 번호로 */
  const at = (code: string, canonicalDoc: string, chapterNo: string) => chapterIn(version, code, canonicalDoc, chapterNo) ?? chapterNo;
  // 2024 STD의 계획 부분(참가조직·시험 일정)은 2022에서 STP에 쓴다.
  const planDoc = version === MANUAL_2022 ? "STP" : "STD";

  // 같은 이름이 있으면 지운다(장비 식별자는 전체에서 유일해야 하므로 먼저 지워야 다시 만들 수 있다). 판을 나누기 전 이름의 데모도 지운다.
  for (const old of (await api.get("/projects")) as { id: string; name: string }[]) {
    if (old.name === name || (version === MANUAL_2024 && old.name === LEGACY_DEMO_NAME)) {
      await api.delete(`/projects/${old.id}`);
      log(`기존 '${old.name}' 프로젝트를 지웠습니다.`);
    }
  }

  const project = await api.post("/projects", { name, ...SYSTEM, manualVersion: version });
  const P = project.id as string;
  log(`프로젝트 생성: ${P}`);

  // 참여자: 이미 있는 데모 사용자는 다시 만들지 않고 그대로 쓴다.
  const existingUsers = (await api.get("/users")) as { id: string; email: string }[];
  let createdUsers = 0;
  for (const u of DEMO_USERS) {
    let id = existingUsers.find((e) => e.email === u.email)?.id;
    if (!id) {
      id = (await api.post("/users", { name: u.name, email: u.email, role: u.role, password: DEMO_USER_PASSWORD, affiliation: u.affiliation, department: u.department, jobTitle: u.jobTitle })).id as string;
      createdUsers += 1;
    }
    await api.post(`/projects/${P}/members`, { userId: id });
  }
  log(`참여자: 데모 사용자 ${DEMO_USERS.length}명(새로 만든 ${createdUsers}명)`);

  // 일정(SDP 6장 간트·일정 표가 여기서 만들어진다)과 산출물 선택
  for (const [kind, name, start, end, group] of SCHEDULE) {
    await api.post(`/projects/${P}/schedule`, kind === "TASK" ? { kind, name, startDate: start, endDate: end, groupName: group } : { kind, name, startDate: start });
  }
  await api.put(`/projects/${P}/documents`, tailoringOf(version));
  const docs = (await api.get(`/projects/${P}/documents`)) as { id: string; documentTypeCode: string; status: string }[];
  const docOf = (code: string) => docs.find((d) => d.documentTypeCode === code)!;
  const detailOf = async (docId: string) => (await api.get(`/projects/${P}/documents/${docId}`)) as { sections: any[] };

  // 공유 블록: 용어집(모든 문서의 용어/약어 절), 개념도(표지·SDP 1.2)
  const glossary = await api.post(`/projects/${P}/blocks`, { blockType: "TABLE" });
  await api.post(`/blocks/${glossary.id}/revisions`, { payload: { caption: "용어 및 약어", columns: ["용어/약어", "설명"], rows: GLOSSARY } });
  const concept = await api.post(`/projects/${P}/blocks`, { blockType: "IMAGE" });
  const conceptSvg = (
    await renderMermaid(
      [
        "flowchart LR",
        '  RADAR["해안 감시 레이다"] -->|표적 정보| SRV["감시정보 처리 서버"]',
        '  EO["열상 감시 장비"] -->|표적 영상| SRV',
        '  SRV -->|상황·경보| CON["운용 콘솔"]',
        '  CON -->|운용 명령| SRV',
        '  SRV -->|상황 보고| HQ["상급 지휘통제체계"]',
      ].join("\n")
    )
  ).svg;
  await api.upload(`/blocks/${concept.id}/revisions/image`, "concept.png", (await svgToPng(conceptSvg)).png, "image/png");
  for (const doc of docs.filter((d) => d.status !== "TAILORED_OUT")) {
    const sec = (await detailOf(doc.id)).sections.find((s) => /용어\/약어/.test(s.title));
    if (!sec) continue;
    for (const b of sec.blocks.filter((x: any) => x.blockType === "TABLE" && x.scope === "LOCAL")) await api.delete(`/sections/${sec.id}/blocks/${b.id}`);
    await api.post(`/sections/${sec.id}/blocks`, { existingBlockId: glossary.id, orderIndex: 0 });
  }

  // 문서 채우기: 양식 예시의 자리표시자를 맥락 값으로 채우고(자동 생성·공유 블록은 건드리지 않는다),
  // 작성 규칙 점검이 "필수 절에 내용 없음"으로 보는 절에는 시연 문구를 넣는다(양식 예시가 없는 절, 표준 목차만 있는 문서).
  let filled = 0;
  const fillDoc = async (code: string) => {
    const doc = docOf(code);
    const detail = await detailOf(doc.id);
    for (const sec of detail.sections) {
      if (sec.contentLock === "FIXED" || sec.contentLock === "NO_CONTENT") continue;
      for (const block of sec.blocks) {
        if (block.scope === "SHARED") continue;
        let payload = block.latestRevision?.payload as Record<string, any> | undefined;
        if (!payload || payload.generator) continue;
        // 자동 생성 절(2022 SDD의 인터페이스 절)의 예시는 자리표시자가 〔…〕다
        if (sec.autoGenerated && !payload.mermaidSource) payload = JSON.parse(JSON.stringify(payload).replace(/〔/g, "[").replace(/〕/g, "]")) as Record<string, any>;
        let next: Record<string, any> | null = null;
        if (typeof payload.markdown === "string" && /\[[^\]\d]/.test(payload.markdown)) next = { ...payload, markdown: fillPlaceholders(payload.markdown) };
        else if (Array.isArray(payload.rows)) next = { ...payload, rows: fillRows(payload.rows), columns: fillDeep(payload.columns) };
        else if (typeof payload.mermaidSource === "string" && /\[\s*"?\[/.test(payload.mermaidSource)) {
          const { svg: _svg, renderer: _renderer, ...rest } = payload;
          next = { ...rest, mermaidSource: payload.mermaidSource.replace(/"\[([^\]"]{1,40})\]"/g, (_m: string, l: string) => `"${valueFor(l)}"`) };
        }
        if (next && JSON.stringify(next) !== JSON.stringify(payload)) {
          await api.post(`/blocks/${block.id}/revisions`, { payload: next });
          filled += 1;
        }
      }
    }
    const checks = (await api.get(`/projects/${P}/documents/${doc.id}/checks`)) as { findings: { code: string; chapterNo?: string }[] };
    const empty = new Set(checks.findings.filter((f) => f.code === "REQUIRED_SECTION_EMPTY").map((f) => f.chapterNo));
    for (const sec of detail.sections.filter((s: any) => empty.has(s.chapterNo))) {
      const block = await api.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 0 });
      await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown: `○ ${SYSTEM.deviceAbbr}의 ${String(sec.title).replace(/[[\]]/g, "")}에 대한 시연 문구입니다. 실제 사업에서는 이 절의 안내에 따라 내용을 작성합니다.` } });
      filled += 1;
    }
  };
  const saveTable = async (code: string, chapterNo: string, caption: string, columns: string[], rows: string[][]) => {
    const sec = (await detailOf(docOf(code).id)).sections.find((s) => s.chapterNo === chapterNo);
    if (!sec) return;
    let block = sec.blocks.find((b: any) => b.blockType === "TABLE" && !b.latestRevision?.payload?.generator);
    if (!block) block = await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 90 });
    await api.post(`/blocks/${block.id}/revisions`, { payload: { caption, columns, rows } });
  };
  // 문서마다 작성자·검토자·승인자 명단(데모 사용자 프로필). 확정하면 그 버전에 고정된다.
  const signersOf = async (code: string) => {
    for (const u of DEMO_USERS.filter((x) => x.signs && (!x.docs || x.docs.includes(code)))) {
      await api.post(`/documents/${docOf(code).id}/signers`, { role: u.signs, org: u.affiliation, dept: u.department, title: u.jobTitle, name: u.name });
    }
  };
  for (const d of docs.filter((x) => x.status !== "TAILORED_OUT")) await signersOf(d.documentTypeCode);
  // 검토회의에서 문서를 확정한다(Ver 1.0)
  const confirm = async (code: string, changeSummary: string) => {
    await api.post(`/documents/${docOf(code).id}/versions`, { changeSummary });
  };

  // 1) 착수: SDP 확정
  await fillDoc("SDP");
  await confirm("SDP", "착수회의 결과 반영, 신규 제정");
  log("착수: SDP Ver 1.0 승인");

  // 2) SRR: 체계 요구사항 → SSRS 확정 → 기준선
  const reqId = new Map<string, string>();
  for (const [key, category, subcategory, title, description, sourceRef, verificationMethods] of SYSTEM_REQUIREMENTS) {
    const created = await api.post(`/projects/${P}/requirements`, { category, subcategory: subcategory ?? undefined, title, description, source: "제안요청서", sourceRef, verificationMethods });
    reqId.set(key, created.id);
  }
  await fillDoc("SSRS");
  await confirm("SSRS", "SRR 결과 반영, 신규 제정");
  await api.post(`/projects/${P}/requirement-baselines`, { milestone: "SRR", note: "SRR에서 확정한 체계 요구사항" });
  log(`SRR: 체계 요구사항 ${SYSTEM_REQUIREMENTS.length}, SSRS Ver 1.0, 기준선`);

  // 3) SFR: CSCI(장비 계층)와 CSC 식별 → SSDD 확정
  const cscId = new Map<string, string>(); // CSC 이름 → id
  const cscDevice = new Map<string, string>();
  let unitCount = 0;
  for (const csci of cscis) {
    await api.post(`/projects/${P}/devices`, { id: csci.id, name: csci.name, idCode: csci.code, ...(csci.parent ? { parentDeviceId: csci.parent } : {}) });
  }
  for (const csci of cscis) {
    for (const [name] of csci.cscs) {
      const csc = await api.post(`/projects/${P}/devices/${csci.id}/units`, { level: "CSC", name });
      cscId.set(name, csc.id);
      cscDevice.set(name, csci.id);
      unitCount += 1;
    }
  }
  await fillDoc("SSDD");
  await confirm("SSDD", "SFR 결과 반영, 신규 제정");
  log(`SFR: CSCI ${cscis.length}, CSC ${cscId.size}, SSDD Ver 1.0`);

  // 4) SSR: Use Case, SW 요구사항(상위 체계 요구사항·검증 방법) → SRS 확정 → 기준선
  const useCaseOf = new Map<string, string[]>();
  for (const [name, category, keys] of USE_CASES) {
    const owner = SW_REQUIREMENTS.find((r) => r.key === keys[0])!;
    const uc = await api.post(`/projects/${P}/use-cases`, { name, category, deviceId: cscDevice.get(owner.csc) });
    for (const k of keys) useCaseOf.set(k, [...(useCaseOf.get(k) ?? []), uc.id]);
  }
  const createSw = async (r: SwReq) => {
    const created = await api.post(`/projects/${P}/requirements`, {
      category: r.category, title: r.title, description: r.text, source: "SSDD 3장 체계 기능", verificationMethods: r.methods,
      parentRequirementIds: r.parents.map((k) => reqId.get(k)!), softwareUnitId: cscId.get(r.csc),
      ...(useCaseOf.has(r.key) ? { useCaseIds: useCaseOf.get(r.key) } : {}),
    });
    reqId.set(r.key, created.id);
  };
  for (const r of SW_REQUIREMENTS) await createSw(r);
  await saveTable("SRS", at("SRS", "SRS", "2.3.1"), "외부 인터페이스 요구목록", ["식별자명(식별자)", "대상체계 체계명", "연동관련항목", "사용자", "버전", "참조문서"], [
    [`레이다 표적 정보 수신(${reqId.get("R1")})`, "해안 감시 레이다", "표적 위치·속도", "운용자", "1.0", "ICD-RDR-001"],
    [`상급 체계 보고(${reqId.get("R7")})`, "상급 지휘통제체계", "표적 정보", "운용자", "1.0", "ICD-C2-001"],
  ]);
  await fillDoc("SRS");
  await confirm("SRS", "SSR 결과 반영, 신규 제정");
  await api.post(`/projects/${P}/requirement-baselines`, { milestone: "SSR", note: "SSR에서 확정한 SW 요구사항" });
  log(`SSR: SW 요구사항 ${SW_REQUIREMENTS.length}, Use Case ${USE_CASES.length}, SRS Ver 1.0, 기준선`);

  // 5) PDR: 설계 결정사항과 CSC 할당 → SDD·IDD 확정 → 기준선
  for (const r of SW_REQUIREMENTS) {
    await api.patch(`/projects/${P}/requirements/${encodeURIComponent(reqId.get(r.key)!)}`, {
      ...(r.overview ? { designOverview: r.overview } : {}), ...(r.decisions ? { designDecisions: r.decisions.join("\n") } : {}),
      allocatedUnitIds: [cscId.get(r.csc)!],
    });
  }
  await saveTable("IDD", at("IDD", "IDD", "3.1.1.1.2"), "외부 인터페이스 목록", ["식별자", "연동기능", "연동대상", "통신방법", "상호운용성수준", "프로토콜", "데이터요소"], [
    ["CSS-IEIR-001", "표적정보 수신", "해안 감시 레이다", "TCP/IP", "Level 2", "TCP", "표적 위치·속도"],
    ["CSS-IEIR-002", "영상표적 수신", "열상 감시 장비", "TCP/IP", "Level 2", "UDP", "표적 영상·방위"],
    ["CSS-IEIR-003", "상황 보고", "상급 지휘통제체계", "전술데이터링크", "Level 3", "Link-K", "전술 메시지"],
  ]);
  await saveTable("IDD", at("IDD", "IDD", "3.1.1.2.2"), "내부 인터페이스 목록", ["식별자", "연동기능", "연동대상", "통신방법", "프로토콜", "데이터요소"], [
    ["CSS-IIR-001", "궤적 전달", "위협 판단 CSC", "프로세스 간 통신", "내부 API", "융합 궤적"],
    ["CSS-IIR-002", "상황·경보 전달", "상황 표시 CSC", "TCP/IP", "TCP", "표적·경보 정보"],
    ["CSS-IIR-003", "운용 명령 전달", "운용 통제 CSC", "TCP/IP", "TCP", "운용 명령"],
  ]);
  await fillDoc("IDD");
  await fillDoc("SDD");
  await confirm("IDD", "PDR 결과 반영, 신규 제정");
  await confirm("SDD", "PDR 결과 반영(기본 설계), 신규 제정");
  await api.post(`/projects/${P}/requirement-baselines`, { milestone: "PDR", note: "PDR에서 확정한 설계 결정사항과 CSC 할당" });
  log("PDR: 설계 결정사항·CSC 할당, SDD·IDD Ver 1.0, 기준선");

  // 6) 지금 — CDR 준비: CSU 등록, CSU 할당(2건은 아직 CSC에만), 요구사항 1건 수정·1건 추가. SDD는 다시 작성 중이다.
  const csuId = new Map<string, string>();
  for (const csci of cscis) {
    for (const [cscName, csus] of csci.cscs) {
      for (const name of csus as readonly string[]) {
        const unit = await api.post(`/projects/${P}/devices/${csci.id}/units`, { level: "CSU", name, parentUnitId: cscId.get(cscName) });
        csuId.set(name, unit.id);
        unitCount += 1;
      }
    }
  }
  for (const r of SW_REQUIREMENTS.filter((x) => x.csus)) {
    await api.patch(`/projects/${P}/requirements/${encodeURIComponent(reqId.get(r.key)!)}`, { allocatedUnitIds: r.csus!.map((n) => csuId.get(n)!) });
  }
  await api.patch(`/projects/${P}/requirements/${encodeURIComponent(reqId.get(CHANGED_AFTER_PDR.key)!)}`, { description: CHANGED_AFTER_PDR.text });
  await createSw(ADDED_AFTER_PDR);
  await api.patch(`/projects/${P}/requirements/${encodeURIComponent(reqId.get(ADDED_AFTER_PDR.key)!)}`, {
    designOverview: ADDED_AFTER_PDR.overview, designDecisions: ADDED_AFTER_PDR.decisions!.join("\n"), allocatedUnitIds: ADDED_AFTER_PDR.csus!.map((n) => csuId.get(n)!),
  });
  for (const [id, info] of Object.entries(DEVICE_INFO)) await api.patch(`/projects/${P}/devices/${devId(id)}`, info);
  for (const lib of EXTERNAL_LIBRARIES) await api.post(`/projects/${P}/external-libraries`, { ...lib, deviceIds: lib.deviceIds.map(devId) });
  await fillDoc("SCS");
  log(`CDR 준비: CSU ${csuId.size}, CSU 할당, 요구사항 수정 1·추가 1`);

  // 7) TRR 준비: 시험 케이스(시험 전)와 시험 문서 작성 중(2022는 계획서·절차서, 결과서는 작성 전)
  let testCount = 0;
  for (const r of SW_REQUIREMENTS.filter((x) => x.test)) {
    const withSteps = r.test !== TEST_WITHOUT_STEPS;
    const test = await api.post(`/projects/${P}/test-cases`, {
      category: r.category, description: r.test, purpose: `${r.title} 요구사항이 정한 대로 동작하는지 확인한다.`, softwareUnitId: cscId.get(r.csc),
      spec: withSteps
        ? {
            preconditions: [{ condition: "시험용 설정 파일", content: "모의 표적 자료를 적재한 상태" }],
            expected: ["요구사항에 명시한 결과가 화면과 기록에 나타난다"],
            steps: TEST_STEPS.map(([procedure, expected]) => ({ procedure, expected, result: "", note: "" })),
            haltActions: "화면과 기록을 저장한다\n시험 지원 소프트웨어를 정지한다",
          }
        : { expected: ["권한이 없는 기능은 메뉴에 보이지 않는다"] },
    });
    await api.post("/traceability-links", { requirementId: reqId.get(r.key), testId: test.id, deviceId: cscDevice.get(r.csc) });
    testCount += 1;
  }
  await saveTable(planDoc, at(planDoc, "STD", "3.5.1"), "참가조직", ["구분", "참가조직", "주요 역할 및 책임"], [
    ["시험준비", "체계SW팀", "시험환경 구축, 시험자료 준비"], ["시험실시", "SW시험팀", "시험 수행 및 결과 기록"],
    ["시험실시", "해군 운용요원", "운용자 관점 시험 참관"], ["결과확인", "품질경영팀", "결과 검토 및 확인"],
  ]);
  await saveTable(planDoc, at(planDoc, "STD", "5.2"), "시험 세부일정 및 장소", ["구분", "일정", "시험장소", "시작날짜", "완료날짜"], [
    ["소프트웨어 통합시험", "시험환경 구축", "개발실", "2027.03.22", "2027.03.26"], ["소프트웨어 통합시험", "통합시험 수행", "개발실", "2027.03.29", "2027.04.30"],
    ["신뢰성/보안성 시험", "신뢰성 시험", "시험실", "2027.05.03", "2027.05.14"], ["신뢰성/보안성 시험", "보안성 시험", "시험실", "2027.05.17", "2027.05.28"],
  ]);
  const drafting = version === MANUAL_2022 ? ["STP", "STD"] : ["STD"];
  for (const code of drafting) await fillDoc(code);
  // 확정한 뒤 다시 고치고 있는 SDD와 처음 쓰는 시험 문서·SCS는 작성 중, SPS·SIP·SIG(2022는 STR도)는 작성 전(계획)이다.
  await api.put(`/projects/${P}/documents`, ["SDD", ...drafting, "SCS"].map((documentTypeCode) => ({ documentTypeCode, status: "DRAFTING" })));
  log(`TRR 준비: 시험 ${testCount}(시험 전), ${drafting.join("·")} 작성 중`);

  await closeDiagramRenderer();
  const members = ((await api.get(`/projects/${P}/members`)) as unknown[]).length;
  return {
    projectId: P, documents: docs.length, devices: cscis.length, units: unitCount,
    requirements: SYSTEM_REQUIREMENTS.length + SW_REQUIREMENTS.length + 1, tests: testCount, filledBlocks: filled, members, createdUsers,
  };
}
