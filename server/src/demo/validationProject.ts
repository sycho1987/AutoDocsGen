import { closeDiagramRenderer, renderMermaid, svgToPng } from "../services/diagramRender";

// 기능 검증·시연용 샘플 프로젝트 "산출물 검증용"을 만든다.
//  - 기술문서 목록 22종(별첨1-2)을 모두 작성 대상으로 선택하고 CSCI별 SDD·SRS도 만든다. 개별 서식이 있는 11종은 Ver 1.0을 확정·서명하고,
//    표준 목차만 있는 새 11종(SSRS·SSDD·ICD·SUM·SCOM·STrP·OTESP·OTESR·SIR·COM·CPM)은 일부러 **확정하지 않은 작성 중** 상태로 둔다
//    (검토·승인 없이 미리보기·내보내기가 되는 것을 보여 주기 위해). 새 11종의 빈 절에는 데모 문구를 채운다.
//  - CSCI 3개 × CSC 3개 × CSU 3개를 만들고, 요구사항·설계·시험·추적 연결, 용어집, 개념도, 인터페이스·조직·일정 표를 채운다.
//  - 역할별 데모 사용자(작성자·검토자 2·승인자·위원·요청자)를 만들고 프로젝트 참여자로 등록한다. 서명자는 이들의 소속·부서·직책 프로필로 채운다.
//  - 나머지 양식 예시의 [자리표시자]는 가상 체계의 맥락에 맞는 값으로 채운다(fillPlaceholders).
//  - HTTP로 서버 API를 호출하는 방식이라 서버의 모든 규칙(자동 생성 도식, 추적표 등)을 그대로 거친다.
//  - 다시 실행하면 같은 이름의 프로젝트를 지우고 새로 만든다.

export const DEMO_PROJECT_NAME = "산출물 검증용";

/* eslint-disable @typescript-eslint/no-explicit-any */
export interface DemoApi {
  get(path: string): Promise<any>;
  post(path: string, body?: unknown): Promise<any>;
  put(path: string, body?: unknown): Promise<any>;
  delete(path: string): Promise<any>;
  upload(path: string, filename: string, data: Buffer, mime: string): Promise<any>;
}

/** 표준 목차만 있는 문서(개별 서식 없음). 데모에서는 확정하지 않고 작성 중으로 둔다. */
export const DRAFT_DEMO_DOCS = ["SSRS", "SSDD", "ICD", "SUM", "SCOM", "STrP", "OTESP", "OTESR", "SIR", "COM", "CPM"];

export interface DemoOptions {
  /** 모든 문서의 Ver 1.0을 확정하고 서명까지 마친다(미리보기·PDF·PPT 시연에 필요). 기본 true */
  confirmVersions?: boolean;
  log?: (message: string) => void;
}

export interface DemoResult {
  projectId: string;
  documents: number;
  devices: number;
  units: number;
  filledBlocks: number;
  /** 프로젝트 참여자 수(관리자 포함) */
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
  role: "AUTHOR" | "REVIEWER" | "APPROVER" | "COMMITTEE_MEMBER" | "REQUESTER";
  affiliation: string;
  department: string;
  jobTitle: string;
  /** 서명자로 등록할 역할(없으면 서명하지 않는다) */
  signs?: "AUTHOR" | "REVIEWER" | "APPROVER";
}
export const DEMO_USERS: DemoUser[] = [
  { email: "demo.author@example.com", name: "김작성", role: "AUTHOR", affiliation: "(주)가상전자", department: "체계개발팀", jobTitle: "책임연구원", signs: "AUTHOR" },
  { email: "demo.reviewer1@example.com", name: "이검토", role: "REVIEWER", affiliation: "(주)가상전자", department: "품질보증팀", jobTitle: "선임연구원", signs: "REVIEWER" },
  { email: "demo.reviewer2@example.com", name: "한검토", role: "REVIEWER", affiliation: "방위사업청", department: "사업관리팀", jobTitle: "사무관", signs: "REVIEWER" },
  { email: "demo.approver@example.com", name: "박승인", role: "APPROVER", affiliation: "방위사업청", department: "사업관리팀", jobTitle: "팀장", signs: "APPROVER" },
  { email: "demo.committee@example.com", name: "최위원", role: "COMMITTEE_MEMBER", affiliation: "국방과학연구소", department: "소프트웨어연구부", jobTitle: "책임연구원" },
  { email: "demo.requester@example.com", name: "정요청", role: "REQUESTER", affiliation: "합동참모본부", department: "지휘통제체계과", jobTitle: "중령" },
];

// ---------------- 가상 체계 구성 ----------------
const SYSTEM = {
  modelNo: "VCS-100",
  deviceAbbr: "VCS(Validation C2 System)",
  systemVersion: "Version 1.00",
  managingOrg: "방위사업청 검증사업팀",
};

const CSCIS = [
  {
    id: "VAL-HW-001", code: "SRV", name: "감시정보 처리 서버", parent: null as string | null,
    cscs: [
      ["표적 융합 CSC", ["센서 입력 정합 CSU", "표적 상관 CSU", "융합 궤적 생성 CSU"]],
      ["위협 평가 CSC", ["위협도 산출 CSU", "우선순위 결정 CSU", "경보 판단 CSU"]],
      ["데이터 관리 CSC", ["표적 DB 관리 CSU", "이력 저장 CSU", "백업 복구 CSU"]],
    ],
  },
  {
    id: "VAL-HW-002", code: "CON", name: "지휘통제 콘솔", parent: "VAL-HW-001",
    cscs: [
      ["상황도 표시 CSC", ["지도 렌더링 CSU", "표적 심볼 표시 CSU", "경보 팝업 CSU"]],
      ["운용자 입력 CSC", ["명령 입력 CSU", "권한 확인 CSU", "입력 검증 CSU"]],
      ["보고서 CSC", ["상황 보고서 생성 CSU", "출력 변환 CSU", "보고서 이력 CSU"]],
    ],
  },
  {
    id: "VAL-HW-003", code: "RLY", name: "통신 중계 장치", parent: "VAL-HW-001",
    cscs: [
      ["메시지 송수신 CSC", ["메시지 인코딩 CSU", "메시지 디코딩 CSU", "송수신 큐 관리 CSU"]],
      ["링크 관리 CSC", ["링크 상태 감시 CSU", "재접속 처리 CSU", "대역폭 제어 CSU"]],
      ["보안 통신 CSC", ["암호화 CSU", "무결성 검증 CSU", "키 관리 CSU"]],
    ],
  },
] as const;

const REQUIREMENTS: [string, "SFR" | "IEIR" | "IDR" | "SSR" | "SQR" | "ETR", string][] = [
  ["R-VCS-SFR-001", "SFR", "센서에서 수신한 표적 정보를 융합하여 단일 궤적으로 관리하여야 한다."],
  ["R-VCS-SFR-002", "SFR", "표적별 위협도를 산출하고 우선순위를 결정하여야 한다."],
  ["R-VCS-SFR-003", "SFR", "위협도가 기준을 초과하면 운용자에게 경보를 표시하여야 한다."],
  ["R-VCS-SFR-004", "SFR", "운용자가 입력한 명령을 권한에 따라 검증하여 처리하여야 한다."],
  ["R-VCS-SFR-005", "SFR", "상황 보고서를 생성하고 이력을 보관하여야 한다."],
  ["R-VCS-IEIR-001", "IEIR", "탐지 레이다로부터 표적 정보를 TCP/IP로 수신하여야 한다."],
  ["R-VCS-IEIR-002", "IEIR", "사격통제 장비로 교전 명령을 전송하여야 한다."],
  ["R-VCS-IDR-001", "IDR", "표적 이력은 90일간 보관하여야 한다."],
  ["R-VCS-SSR-001", "SSR", "장비 간 통신은 암호화하고 무결성을 검증하여야 한다."],
  ["R-VCS-SQR-001", "SQR", "표적 갱신 처리 지연은 1초 이내여야 한다."],
  ["R-VCS-ETR-001", "ETR", "링크 단절 시 3회까지 자동 재접속을 시도하여야 한다."], // 일부러 설계·시험 연결을 비워 둔다(갭 시연)
];

// 체계 요구사항(담당 CSCI 없음, SSRS 3·4·5장): [열쇠, 기능구분, 세부 구분, 제목, 본문, 출처 항목, 검증 방법, 할당할 SW 요구사항 열쇠]
// 출처는 시연용 가상의 "제안요청서" 조항이다. 체계 포장은 하드웨어에만 해당해 SW 요구사항에 할당하지 않는다(준비도 "확인" 시연).
const SYSTEM_REQUIREMENTS: [string, "SFR" | "SSR" | "ETR", string | null, string, string, string, string[], string[]][] = [
  ["SYS-1", "SFR", null, "표적 탐지·추적", "체계는 센서 정보를 융합하여 표적을 탐지·추적하여야 한다.", "3.2.1", ["TEST", "DEMO"], ["R-VCS-SFR-001", "R-VCS-SFR-002", "R-VCS-IEIR-001", "R-VCS-SQR-001"]],
  ["SYS-2", "SFR", null, "위협 대응 지원", "체계는 위협을 경보하고 운용자의 교전 명령을 사격통제 장비에 전달하여야 한다.", "3.2.2", ["TEST"], ["R-VCS-SFR-003", "R-VCS-SFR-004", "R-VCS-IEIR-002", "R-VCS-ETR-001"]],
  ["SYS-3", "SSR", "SECURITY", "자료 보호", "체계는 장비 간 통신과 저장 자료를 보호하여야 한다.", "3.8.1", ["INSPECTION", "ANALYSIS"], ["R-VCS-SSR-001", "R-VCS-IDR-001", "R-VCS-SFR-005"]],
  ["SYS-4", "ETR", "PACKAGING", "체계 포장", "체계 구성품은 운반 중 충격으로부터 보호되도록 포장되어야 한다.", "3.15", ["INSPECTION"], []],
];
// SW 요구사항의 검증 방법(SSRS 4장과 같은 이름: 데모·시험·분석·검사). 기타 요구사항은 일부러 비워 둔다(준비도 "미비" 시연).
const VERIFICATION: Record<string, string[]> = { SFR: ["TEST"], IEIR: ["TEST"], IDR: ["INSPECTION", "TEST"], SSR: ["TEST", "ANALYSIS"], SQR: ["TEST", "ANALYSIS"] };

// 요구사항 명세의 제목과 설계 결정사항(요구사항 연계 시연). 품질·기타 요구사항은 SDD에 설계 결정사항 칸이 없어 비워 둔다.
const REQUIREMENT_DETAILS: Record<string, { title: string; overview?: string; decisions?: string[] }> = {
  "R-VCS-SFR-001": { title: "표적 정보 융합", overview: "센서별 표적 보고를 시각·위치 기준으로 연관시켜 하나의 궤적으로 합친다.", decisions: ["연관 판단은 거리·속도 창(gate) 방식으로 한다", "융합 주기는 1초로 한다"] },
  "R-VCS-SFR-002": { title: "위협도 산출", overview: "표적의 거리·속도·접근각으로 위협도를 계산해 우선순위를 정한다.", decisions: ["가중치는 운용 설정 파일에서 읽는다"] },
  "R-VCS-SFR-003": { title: "위협 경보 표시", overview: "위협도가 기준을 넘으면 운용 화면에 경보를 띄우고 음향으로 알린다.", decisions: ["경보는 운용자가 확인할 때까지 유지한다"] },
  "R-VCS-SFR-004": { title: "운용자 명령 검증", overview: "명령을 받을 때 운용자의 권한 등급을 확인한 뒤 처리한다.", decisions: ["권한 등급은 3단계로 둔다", "거부한 명령은 이력에 남긴다"] },
  "R-VCS-SFR-005": { title: "상황 보고서 생성", overview: "정해진 서식으로 상황 보고서를 만들고 이력 저장소에 보관한다." },
  "R-VCS-IEIR-001": { title: "레이다 표적 정보 수신", overview: "탐지 레이다와 TCP/IP 소켓으로 접속해 표적 메시지를 받는다.", decisions: ["메시지 형식은 인터페이스설계기술서를 따른다"] },
  "R-VCS-IEIR-002": { title: "교전 명령 전송", overview: "사격통제 장비로 교전 명령 메시지를 보내고 응답을 확인한다." },
  "R-VCS-IDR-001": { title: "표적 이력 보관", overview: "표적 이력을 데이터베이스에 저장하고 90일이 지난 자료는 지운다.", decisions: ["삭제는 하루 한 번 일괄 처리한다"] },
  "R-VCS-SSR-001": { title: "통신 암호화", overview: "장비 간 메시지를 암호화하고 무결성 값을 붙여 검증한다.", decisions: ["암호 모듈은 검증필 제품을 쓴다"] },
  "R-VCS-SQR-001": { title: "표적 갱신 처리 지연" },
  "R-VCS-ETR-001": { title: "링크 자동 재접속" },
};
// 시험 명세(절차와 결과). 결과는 TESTS의 상태에 맞춘다.
const TEST_STEPS: [string, string][] = [["시험 환경을 구성하고 소프트웨어를 실행한다.", "초기 화면 표시"], ["시험 입력을 인가한다.", "입력 수신 표시"], ["처리 결과를 화면과 기록으로 확인한다.", "요구사항에 맞는 결과"]];
// Use Case(SRS 부록A 목록). [이름, 기능구분, 관련 요구사항 열쇠]
const USE_CASES: [string, "SFR" | "IEIR", string[]][] = [["표적 정보 조회", "SFR", ["R-VCS-SFR-001", "R-VCS-SFR-002"]], ["위협 경보 확인", "SFR", ["R-VCS-SFR-003"]]];

// 아래 R-VCS-…·T-VCS-… 는 데모 데이터 안의 열쇠일 뿐이다. 실제 식별자는 서버가 식별자 규칙(CSCI 약어·CSC 순번)대로 부여한다.
// 설계 식별자 = CSU(27개)의 설계식별자(구성을 등록하면 자동 부여). 요구사항 → CSU 연결 계획: [요구사항, [CSU 이름 조각...], 시험]
const LINKS: [string, string[], string | null][] = [
  ["R-VCS-SFR-001", ["센서 입력 정합", "표적 상관", "융합 궤적 생성"], "T-VCS-001"],
  ["R-VCS-SFR-002", ["위협도 산출", "우선순위 결정"], "T-VCS-002"],
  ["R-VCS-SFR-003", ["경보 판단", "경보 팝업"], "T-VCS-003"],
  ["R-VCS-SFR-004", ["명령 입력", "권한 확인", "입력 검증"], "T-VCS-004"],
  ["R-VCS-SFR-005", ["상황 보고서 생성", "보고서 이력"], null], // 설계만 있고 시험이 없다
  ["R-VCS-IEIR-001", ["메시지 디코딩", "송수신 큐 관리"], "T-VCS-005"],
  ["R-VCS-IEIR-002", ["메시지 인코딩"], "T-VCS-006"],
  ["R-VCS-IDR-001", ["표적 DB 관리", "이력 저장"], "T-VCS-007"],
  ["R-VCS-SSR-001", ["암호화", "무결성 검증", "키 관리"], "T-VCS-008"],
  ["R-VCS-SQR-001", ["표적 상관"], "T-VCS-009"],
];
const TESTS: [string, "PASS" | "FAIL" | "NOT_STARTED" | "BLOCKED", string][] = [
  ["T-VCS-001", "PASS", "표적 융합 시험"], ["T-VCS-002", "PASS", "위협 평가 시험"], ["T-VCS-003", "PASS", "경보 표시 시험"],
  ["T-VCS-004", "FAIL", "명령 권한 검증 시험"], ["T-VCS-005", "PASS", "레이다 수신 시험"], ["T-VCS-006", "NOT_STARTED", "교전 명령 전송 시험"],
  ["T-VCS-007", "PASS", "이력 보관 시험"], ["T-VCS-008", "BLOCKED", "보안 통신 시험"], ["T-VCS-009", "NOT_STARTED", "처리 지연 시험"],
];

const GLOSSARY: string[][] = [
  ["CSCI", "컴퓨터 소프트웨어 형상항목(Computer Software Configuration Item)"],
  ["CSC", "소프트웨어 구성요소(Computer Software Component)"],
  ["CSU", "소프트웨어 단위(Computer Software Unit)"],
  ["VCS", "검증용 지휘통제체계(Validation Command & Control System)"],
  ["SDP", "소프트웨어개발계획서(Software Development Plan)"],
  ["SRS", "소프트웨어요구사항명세서(Software Requirements Specification)"],
  ["SDD", "소프트웨어설계기술서(Software Design Description)"],
  ["IDD", "인터페이스설계기술서(Interface Design Description)"],
  ["STD", "소프트웨어통합시험서(Software Test Description)"],
  ["TCP/IP", "전송 제어 프로토콜/인터넷 프로토콜"],
];

// ---------------- 양식 예시의 자리표시자 채우기 ----------------
const CSCI_ABBR = "VCS";
const LABEL_VALUES: Record<string, string> = {
  "내용": "검증용 샘플 내용", "법률번호": "법률 제17000호", "훈령번호": "국방부훈령 제0000호", "규격서번호": "VCS-100-SPEC", "ICD 번호": "ICD-VCS-001",
  "문서번호": "DOC-VCS-001", "체계개발동의서 등": "체계개발동의서", "연동 대상": "탐지 레이다", "도구명": "검증용 도구",
  "보안등급": "대외비", "버전": "Ver 1.0", "Ver x.y": "Ver 1.0", "Ver": "Ver 1.0", "용도": "표적 정보 융합 및 위협 평가", "제조사": "(주)가상전자",
  "자료명": "검증용 참고자료", "기능 설명": "표적 정보를 융합하여 위협도를 산출하고 운용자에게 표시한다.", "개정일자": "2026.03.02", "개발업체": "(주)가상전자",
  "요구사항: 기능 요약": "표적 융합 및 위협 평가", "업무내용": "해당 업무를 수행하고 결과를 보고한다.", "DBMS 종류": "PostgreSQL 18", "크기": "2.4MB",
  "업무명": "표적 정보 관리", "부록 내용": "검증용 부록 내용입니다.", "설계결정사항": "표준 프로토콜을 사용하고 모듈 간 결합도를 낮춘다.", "통신방법": "TCP/IP",
  "프로토콜": "TCP", "데이터요소": "표적 위치·속도·식별정보", "테이블명": "TB_TRACK", "명칭": "표적 융합", "값": "1", "도면번호": "DWG-VAL-001", "부품번호": "PN-VAL-001",
  "담당자": "홍길동", "수행기관": "(주)가상전자", "활용방안": "기존 라이브러리를 재사용한다.", "용량": "8GB", "전화번호": "02-0000-0000", "이메일": "dev@example.com",
  "파일명": "vcs_main.c", "디바이스": "VAL-HW-001", "첵섬": "A1B2C3D4", "담당부서": "체계개발팀", "발행처": "방위사업청", "담당조직": "체계개발팀",
  "객체지향방법론/구조적방법론": "객체지향방법론", "체계개발실행계획서 3.xx": "체계개발실행계획서 3.2", "n": "1", "N": "1",
  "상위체계": "지휘통제 상위체계", "연동 장비/부체계": "탐지 레이다", "운용 목적": "감시·정찰 정보를 통합하여 지휘관의 의사결정을 지원하기", "정부투자연구개발/업체주관연구개발": "정부투자연구개발",
  "수행주체": "(주)가상전자", "기관명": "방위사업청", "개발업체명": "(주)가상전자", "조직명": "체계개발팀", "역할 및 책임": "해당 업무 수행 및 결과 보고", "개발실": "개발실",
  "연동대상체계": "탐지 레이다, 사격통제 장비", "인터페이스명": "표적정보 수신", "대상체계": "탐지 레이다", "연동관련항목": "표적 위치 정보", "사용자": "운용자", "참조문서": "ICD-VCS-001",
};

/** 자리표시자 한 개의 값을 정한다. 사전에 없으면 날짜·번호·이름 같은 꼴을 보고 정하고, 그래도 모르면 대괄호만 벗긴다. */
function valueFor(label: string): string {
  const key = label.trim();
  if (LABEL_VALUES[key] !== undefined) return LABEL_VALUES[key];
  if (/YYYY\.MM\.DD/.test(key)) return "2026.03.02";
  if (/YYYY\.MM/.test(key)) return "2026.03";
  if (/YYYY년\s*MM월/.test(key)) return "2026년 3월";
  const csc = key.match(/^(?:CSC|CSU)-?0?(\d)\s*명칭/);
  if (csc) return String(CSCIS[0].cscs[Math.min(2, Number(csc[1]) - 1)][0]);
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

// ---------------- 본 작업 ----------------
// [종류, 이름, 시작(날짜), 종료, 구분]
const SCHEDULE: [kind: "TASK" | "MILESTONE", name: string, start: string, end: string, group: string][] = [
  ["TASK", "착수·요구사항 분석", "2026-03-02", "2026-04-30", "빌드1"],
  ["TASK", "설계", "2026-05-01", "2026-06-30", "빌드1"],
  ["TASK", "구현·단위시험", "2026-07-01", "2026-09-30", "빌드2"],
  ["TASK", "통합시험", "2026-10-01", "2026-11-30", "빌드3"],
  // 검토회의는 이름에 약어를 넣어 요구사항 공학 화면의 준비도에 날짜가 붙게 한다
  ["MILESTONE", "착수회의", "2026-03-02", "", ""],
  ["MILESTONE", "SRR(체계요구사항검토회의)", "2026-03-27", "", ""],
  ["MILESTONE", "SSR(소프트웨어요구사항검토회의)", "2026-04-28", "", ""],
  ["MILESTONE", "PDR(기본설계검토회의)", "2026-05-29", "", ""],
  ["MILESTONE", "CDR(상세설계검토회의)", "2026-06-25", "", ""],
  ["MILESTONE", "TRR(시험준비검토회의)", "2026-09-25", "", ""],
  ["MILESTONE", "최종 보고회", "2026-12-10", "", ""],
];

export async function createValidationProject(api: DemoApi, options: DemoOptions = {}): Promise<DemoResult> {
  const log = options.log ?? (() => {});
  const confirmVersions = options.confirmVersions ?? true;

  // 같은 이름이 있으면 지운다(장비 식별자는 전체에서 유일해야 하므로 먼저 지워야 다시 만들 수 있다).
  for (const old of (await api.get("/projects")) as { id: string; name: string }[]) {
    if (old.name === DEMO_PROJECT_NAME) {
      await api.delete(`/projects/${old.id}`);
      log(`기존 '${DEMO_PROJECT_NAME}' 프로젝트를 지웠습니다.`);
    }
  }

  const project = await api.post("/projects", { name: DEMO_PROJECT_NAME, ...SYSTEM });
  const P = project.id as string;
  log(`프로젝트 생성: ${P}`);

  // 0) 역할별 데모 사용자와 프로젝트 참여자 — 이미 있는 사용자는 다시 만들지 않고 그대로 쓴다.
  const existingUsers = (await api.get("/users")) as { id: string; email: string }[];
  const userIds = new Map<string, string>();
  let createdUsers = 0;
  for (const u of DEMO_USERS) {
    const found = existingUsers.find((e) => e.email === u.email);
    if (found) userIds.set(u.email, found.id);
    else {
      const created = await api.post("/users", { name: u.name, email: u.email, role: u.role, password: DEMO_USER_PASSWORD, affiliation: u.affiliation, department: u.department, jobTitle: u.jobTitle });
      userIds.set(u.email, created.id);
      createdUsers += 1;
    }
    await api.post(`/projects/${P}/members`, { userId: userIds.get(u.email) });
  }
  log(`참여자: 데모 사용자 ${DEMO_USERS.length}명(새로 만든 ${createdUsers}명)`);

  // 1) 구성: CSCI(식별자용 약어 포함) → CSC → CSU. 설계식별자는 서버가 규칙대로 붙인다(CSC = k00, CSU = k00+j)
  const csuIds = new Map<string, string>(); // CSU 이름 → 설계식별자(서버가 부여)
  const csuInfo = new Map<string, { unitId: string; deviceId: string; cscId: string }>();
  let unitCount = 0;
  for (const csci of CSCIS) {
    await api.post(`/projects/${P}/devices`, { id: csci.id, name: csci.name, idCode: csci.code, ...(csci.parent ? { parentDeviceId: csci.parent } : {}) });
  }
  for (const csci of CSCIS) {
    for (const [cscName, csus] of csci.cscs) {
      const csc = await api.post(`/projects/${P}/devices/${csci.id}/units`, { level: "CSC", name: cscName });
      unitCount += 1;
      for (const csuName of csus as readonly string[]) {
        const unit = await api.post(`/projects/${P}/devices/${csci.id}/units`, { level: "CSU", name: csuName, parentUnitId: csc.id });
        csuIds.set(csuName, unit.designIdentifier);
        csuInfo.set(csuName, { unitId: unit.id, deviceId: csci.id, cscId: csc.id });
        unitCount += 1;
      }
    }
  }
  log(`구성: CSCI ${CSCIS.length}, CSC/CSU ${unitCount}(설계식별자 자동 부여)`);

  // 2) 요구사항·시험(식별자 자동 부여, 첫 연결 CSU의 CSC를 담당으로 지정)·추적 연결 (문서보다 먼저 만들어야 문서 뒤의 추적표에 반영된다)
  const firstCsu = (reqKey: string) => {
    const parts = LINKS.find((l) => l[0] === reqKey)?.[1] ?? [];
    const name = parts.map((p) => [...csuIds.keys()].find((n) => n.startsWith(p))).find((n): n is string => Boolean(n));
    return name ? csuInfo.get(name) : undefined;
  };
  // Use Case: 첫 관련 요구사항의 CSCI에 두고, 아래에서 요구사항을 만들 때 연결한다(SRS "관련 Use Case" 칸과 부록A 목록)
  const useCaseOf = new Map<string, string[]>();
  for (const [name, category, reqKeys] of USE_CASES) {
    const uc = await api.post(`/projects/${P}/use-cases`, { name, category, deviceId: firstCsu(reqKeys[0])?.deviceId });
    for (const k of reqKeys) useCaseOf.set(k, [...(useCaseOf.get(k) ?? []), uc.id]);
  }
  // 체계 요구사항(SSRS): 담당 CSCI 없이 만들고, 아래 SW 요구사항이 상위로 가리킨다
  const systemId = new Map<string, string>();
  for (const [key, category, subcategory, title, description, sourceRef, verificationMethods] of SYSTEM_REQUIREMENTS) {
    const created = await api.post(`/projects/${P}/requirements`, { category, subcategory: subcategory ?? undefined, title, description, source: "제안요청서", sourceRef, verificationMethods });
    systemId.set(key, created.id);
  }
  const parentsOf = (key: string) => SYSTEM_REQUIREMENTS.filter((s) => s[7].includes(key)).map((s) => systemId.get(s[0])!);
  const reqId = new Map<string, string>();
  for (const [key, category, description] of REQUIREMENTS) {
    const at = firstCsu(key);
    // 연결 계획이 없는 요구사항은 세 번째 CSCI(통신 중계 장치) 직속으로 둔다(구성 연결은 선택이라는 것을 보여 준다)
    const detail = REQUIREMENT_DETAILS[key];
    const created = await api.post(`/projects/${P}/requirements`, {
      category, title: detail?.title, description, source: "체계개발실행계획서 표 3. 소프트웨어 목표성능",
      ...(detail?.overview ? { designOverview: detail.overview } : {}), ...(detail?.decisions ? { designDecisions: detail.decisions.join("\n") } : {}),
      ...(useCaseOf.has(key) ? { useCaseIds: useCaseOf.get(key) } : {}),
      ...(VERIFICATION[category] ? { verificationMethods: VERIFICATION[category] } : {}),
      ...(parentsOf(key).length ? { parentRequirementIds: parentsOf(key) } : {}),
      ...(at ? { softwareUnitId: at.cscId } : { deviceId: CSCIS[2].id }),
    });
    reqId.set(key, created.id);
  }
  // SSR을 마친 시점의 요구사항 기준선. 이후의 설계 할당·시험 연결이 "기준선 후 변경"으로 보인다.
  await api.post(`/projects/${P}/requirement-baselines`, { milestone: "SSR", note: "SSR 회의 결과 반영(시연)" });
  const testId = new Map<string, string>();
  for (const [key, status, description] of TESTS) {
    const owner = LINKS.find((l) => l[2] === key);
    const at = owner ? firstCsu(owner[0]) : undefined;
    const category = owner ? REQUIREMENTS.find((r) => r[0] === owner[0])![1] : "SFR";
    // 시험 명세: 절차 3단계. 결과는 상태에 맞춘다(양호 = 모두 양호, 불량 = 마지막 단계 불량, 시험 전·보류 = 결과 없음)
    const result = (i: number) => (status === "PASS" ? "PASS" : status === "FAIL" ? (i === TEST_STEPS.length - 1 ? "FAIL" : "PASS") : "");
    const done = status === "PASS" || status === "FAIL";
    const created = await api.post(`/projects/${P}/test-cases`, {
      category, description, purpose: `${description.replace(/ 시험$/, "")} 기능이 요구사항대로 동작하는지 확인한다.`,
      spec: {
        preconditions: [{ condition: "시험용 설정 파일", content: "초기 자료를 적재한 상태" }],
        expected: ["요구사항에 명시한 결과가 화면과 기록에 나타난다"],
        steps: TEST_STEPS.map(([procedure, expected], i) => ({ procedure, expected, result: result(i), note: result(i) === "FAIL" ? "기대한 결과와 다름" : "" })),
        haltActions: "화면과 기록을 저장한다\n시험 지원 소프트웨어를 정지한다",
      },
      ...(done ? { testDate: "2026-10-20", testPlace: "체계통합시험실", tester: "데모 작성자", witness: "데모 검토자", resultSummary: status === "PASS" ? "절차대로 수행하여 모든 단계가 양호하였다." : "마지막 단계에서 기대한 결과와 달랐다." } : {}),
      ...(status === "BLOCKED" ? { status: "BLOCKED" } : {}),
      ...(at ? { softwareUnitId: at.cscId } : {}),
    });
    testId.set(key, created.id);
  }
  for (const [reqKey, parts, tKey] of LINKS) {
    const csus = parts.map((p) => [...csuIds.keys()].find((n) => n.startsWith(p))).filter((n): n is string => Boolean(n));
    for (const [i, name] of csus.entries()) {
      const info = csuInfo.get(name)!;
      await api.post("/traceability-links", { requirementId: reqId.get(reqKey), designId: csuIds.get(name), ...(i === 0 && tKey ? { testId: testId.get(tKey) } : {}), deviceId: info.deviceId, softwareUnitId: info.unitId });
    }
  }
  log(`추적성: 체계 요구사항 ${SYSTEM_REQUIREMENTS.length}, SW 요구사항 ${REQUIREMENTS.length}, 설계 ${csuIds.size}, 시험 ${TESTS.length}, Use Case ${USE_CASES.length}, 기준선 1(SSR)`);

  // 3) 산출물: 모든 문서를 작성 대상으로 + CSCI별 SDD·SRS
  const ALL_DOCS = ((await api.get("/document-types")) as { code: string }[]).map((t) => t.code);
  await api.put(`/projects/${P}/documents`, ALL_DOCS.map((documentTypeCode) => ({ documentTypeCode, status: "PLANNED" })));
  for (const csci of CSCIS) for (const code of ["SDD", "SRS"]) await api.post(`/projects/${P}/documents/instances`, { documentTypeCode: code, deviceId: csci.id });

  // 프로젝트 일정(작업 + 마일스톤 회의): SDP 6장의 간트·일정 표가 여기서 자동으로 만들어진다.
  for (const [kind, name, start, end, group] of SCHEDULE) {
    await api.post(`/projects/${P}/schedule`, kind === "TASK" ? { kind, name, startDate: start, endDate: end, groupName: group } : { kind, name, startDate: start });
  }
  const docs = (await api.get(`/projects/${P}/documents`)) as { id: string; documentTypeCode: string; deviceId: string | null }[];
  const docOf = (code: string, deviceId: string | null = null) => docs.find((d) => d.documentTypeCode === code && (d.deviceId ?? null) === deviceId)!;
  log(`산출물: ${docs.length}개`);

  // 4) 공유 블록: 용어집, 개념도
  const glossary = await api.post(`/projects/${P}/blocks`, { blockType: "TABLE" });
  await api.post(`/blocks/${glossary.id}/revisions`, { payload: { caption: "용어 및 약어", columns: ["용어/약어", "설명"], rows: GLOSSARY } });
  const concept = await api.post(`/projects/${P}/blocks`, { blockType: "IMAGE" });
  const conceptSvg = (
    await renderMermaid(
      [
        "flowchart LR",
        '  RADAR["탐지 레이다"] -->|표적 정보| SRV["감시정보 처리 서버"]',
        '  SRV -->|상황 정보| CON["지휘통제 콘솔"]',
        '  CON -->|교전 명령| SRV',
        '  SRV -->|교전 명령| COMM["통신 중계 장치"]',
        '  COMM -->|명령 전송| FC["사격통제 장비"]',
        '  HQ["지휘통제 상위체계"] <-->|보고/지시| COMM',
      ].join("\n")
    )
  ).svg;
  const png = await svgToPng(conceptSvg);
  await api.upload(`/blocks/${concept.id}/revisions/image`, "concept.png", png.png, "image/png");
  log("공유 블록: 용어집, 개념도");

  // 5) 표 원천 데이터(인터페이스·조직·일정)
  const detailOf = async (docId: string) => (await api.get(`/projects/${P}/documents/${docId}`)) as { sections: any[] };
  const saveTable = async (doc: { id: string }, chapterNo: string, caption: string, columns: string[], rows: string[][]) => {
    const sec = (await detailOf(doc.id)).sections.find((s) => s.chapterNo === chapterNo);
    if (!sec) return;
    let block = sec.blocks.find((b: any) => b.blockType === "TABLE");
    if (!block) block = await api.post(`/sections/${sec.id}/blocks`, { blockType: "TABLE", scope: "LOCAL", orderIndex: 90 });
    await api.post(`/blocks/${block.id}/revisions`, { payload: { caption, columns, rows } });
  };
  await saveTable(docOf("IDD"), "3.1.1.1.2", "외부 인터페이스 목록", ["식별자", "연동기능", "연동대상", "통신방법", "상호운용성수준", "프로토콜", "데이터요소"], [
    ["VCS-IEIR-001", "표적정보 수신", "탐지 레이다", "TCP/IP", "Level 2", "TCP", "표적 위치·속도"],
    ["VCS-IEIR-002", "교전명령 전송", "사격통제 장비", "TCP/IP", "Level 2", "TCP", "교전 명령"],
    ["VCS-IEIR-003", "상황 공유", "사격통제 장비", "TCP/IP", "Level 3", "UDP", "전술 상황"],
    ["VCS-IEIR-004", "보고/지시", "지휘통제 상위체계", "전술데이터링크", "Level 3", "Link-K", "전술 메시지"],
  ]);
  await saveTable(docOf("IDD"), "3.1.1.2.2", "내부 인터페이스 목록", ["식별자", "연동기능", "연동대상", "통신방법", "프로토콜", "데이터요소"], [
    ["VCS-IIR-001", "융합 궤적 전달", "위협 평가 CSC", "프로세스 간 통신", "내부 API", "융합 궤적"],
    ["VCS-IIR-002", "경보 전달", "상황도 표시 CSC", "TCP/IP", "TCP", "경보 정보"],
    ["VCS-IIR-003", "명령 전달", "메시지 송수신 CSC", "TCP/IP", "TCP", "교전 명령"],
  ]);
  await saveTable(docOf("SRS"), "2.3.1", "외부 인터페이스 요구목록", ["식별자명(식별자)", "대상체계 체계명", "연동관련항목", "사용자", "버전", "참조문서"], [
    [`표적정보 수신(${reqId.get("R-VCS-IEIR-001")})`, "탐지 레이다", "표적 위치·속도", "운용자", "1.0", "ICD-RDR-001"],
    [`교전명령 전송(${reqId.get("R-VCS-IEIR-002")})`, "사격통제 장비", "교전 명령", "운용자", "1.0", "ICD-FCS-001"],
  ]);
  await saveTable(docOf("STD"), "3.5.1", "참가조직", ["구분", "참가조직", "주요 역할 및 책임"], [
    ["시험준비", "체계개발팀", "시험환경 구축, 시험데이터 준비"], ["시험실시", "소프트웨어시험팀", "시험 수행 및 결과 기록"],
    ["시험실시", "체계운용팀", "운용자 관점 시험 참관"], ["결과확인", "품질보증팀", "결과 검토 및 확인"],
  ]);
  await saveTable(docOf("STD"), "5.2", "시험 세부일정 및 장소", ["구분", "일정", "시험장소", "시작날짜", "완료날짜"], [
    ["소프트웨어 통합시험", "시험환경 구축", "개발실", "2026.03.02", "2026.03.06"], ["소프트웨어 통합시험", "통합시험 수행", "개발실", "2026.03.09", "2026.03.20"],
    ["신뢰성/보안성 시험", "신뢰성 시험", "시험실", "2026.03.23", "2026.04.03"], ["신뢰성/보안성 시험", "보안성 시험", "시험실", "2026.04.06", "2026.04.17"],
  ]);

  // 6) 용어집을 각 문서의 "용어/약어 설명" 절에 공유 블록으로 연결한다(예시 표는 대체).
  for (const doc of docs) {
    const sec = (await detailOf(doc.id)).sections.find((s) => /용어\/약어/.test(s.title));
    if (!sec) continue;
    for (const b of sec.blocks.filter((x: any) => x.blockType === "TABLE" && x.scope === "LOCAL")) await api.delete(`/sections/${sec.id}/blocks/${b.id}`);
    await api.post(`/sections/${sec.id}/blocks`, { existingBlockId: glossary.id, orderIndex: 0 });
  }

  // 7) 남은 양식 예시의 자리표시자를 맥락에 맞게 채운다(자동 생성 블록·공유 블록은 건드리지 않는다).
  let filled = 0;
  for (const doc of docs) {
    const detail = await detailOf(doc.id);
    for (const sec of detail.sections) {
      if (sec.contentLock === "FIXED" || sec.contentLock === "NO_CONTENT") continue; // 표준 문안·고정 형식은 고칠 수 없다(자리표시자가 없다)
      for (const block of sec.blocks) {
        if (block.scope === "SHARED") continue;
        const payload = block.latestRevision?.payload as Record<string, any> | undefined;
        if (!payload || payload.generator) continue;
        let next: Record<string, any> | null = null;
        if (typeof payload.markdown === "string" && /\[[^\]\d]/.test(payload.markdown)) next = { ...payload, markdown: fillPlaceholders(payload.markdown) };
        else if (Array.isArray(payload.rows) && JSON.stringify(payload.rows).includes("[")) next = { ...payload, rows: fillDeep(payload.rows), columns: fillDeep(payload.columns) };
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
  }
  log(`양식 예시 채움: ${filled}개 블록`);

  // 7b) 표준 목차만 있는 새 문서: 내용이 없는 하위 절에 데모 문구를 채운다(양식 예시가 없으므로).
  for (const doc of docs.filter((d) => DRAFT_DEMO_DOCS.includes(d.documentTypeCode))) {
    const detail = await detailOf(doc.id);
    const nos = detail.sections.map((x: any) => x.chapterNo as string);
    for (const sec of detail.sections) {
      const isLeaf = !nos.some((n) => n.startsWith(`${sec.chapterNo}.`));
      if (!isLeaf || sec.locked || sec.blocks.length > 0 || sec.contentLock === "FIXED" || sec.contentLock === "NO_CONTENT") continue;
      const block = await api.post(`/sections/${sec.id}/blocks`, { blockType: "TEXT", scope: "LOCAL", orderIndex: 0 });
      await api.post(`/blocks/${block.id}/revisions`, { payload: { markdown: `○ ${DEMO_PROJECT_NAME}(${SYSTEM.deviceAbbr})의 ${String(sec.title).replace(/[[\]]/g, "")}에 대한 데모 문구입니다. 실제 사업에서는 이 절의 안내에 따라 내용을 작성합니다.` } });
      filled += 1;
    }
  }

  // 8) 버전 확정과 서명(미리보기·PDF·발표자료 시연용). 표준 목차만 있는 새 문서는 확정하지 않고 작성 중으로 둔다.
  if (confirmVersions) {
    for (const doc of docs.filter((d) => !DRAFT_DEMO_DOCS.includes(d.documentTypeCode))) {
      const version = await api.post(`/documents/${doc.id}/versions`, { changeSummary: "검증용 신규 제정" });
      // 서명자는 데모 사용자의 프로필(소속·부서·직책/직급)을 그대로 쓴다.
      for (const u of DEMO_USERS.filter((x) => x.signs)) {
        const signer = await api.post(`/document-versions/${version.id}/signers`, { role: u.signs, org: u.affiliation, dept: u.department, title: u.jobTitle, name: u.name });
        await api.post(`/signers/${signer.id}/sign`);
      }
    }
    log(`버전 확정: ${docs.filter((d) => !DRAFT_DEMO_DOCS.includes(d.documentTypeCode)).length}개 문서(나머지 ${DRAFT_DEMO_DOCS.length}개는 작성 중)`);
  }

  await closeDiagramRenderer();
  const members = ((await api.get(`/projects/${P}/members`)) as unknown[]).length;
  return { projectId: P, documents: docs.length, devices: CSCIS.length, units: unitCount, filledBlocks: filled, members, createdUsers };
}
