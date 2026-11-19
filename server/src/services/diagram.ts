// 문서에 넣는 다이어그램의 유형 목록과 유형별 시작 코드(뼈대).
// NOTE: 로컬 LLM 연동 전 플레이스홀더. prompt를 그대로 다이어그램으로 바꾸지 않고, 사람이 다시 채울 수 있는 뼈대만 생성한다.
// 실제 생성기(docs/design/diagrams-guide.md 5절)로 교체할 때도 이 유형 목록(id)은 그대로 쓴다.

export interface DiagramTypeInfo {
  id: string;
  label: string;
  /** 양식에서 이 유형이 쓰이는 곳(사용자 안내용) */
  usedIn: string;
  /** Mermaid가 이 유형을 직접 지원하지 않아 다른 표현으로 근사할 때의 안내. 없으면 직접 지원. */
  approximation?: string;
}

export const DIAGRAM_TYPES: DiagramTypeInfo[] = [
  { id: "flowchart", label: "순서도 · 절차도", usedIn: "SDD 3.2, SIP 3.5, SIG 2.1.x, SPS 3.1.2, SCS 4" },
  { id: "activity", label: "액티비티 (구성요소별 스윔레인)", usedIn: "SDD 3.2 장비 실행 개념도" },
  { id: "sequence", label: "시퀀스", usedIn: "SDD 3.2 장비 실행 개념도, CSC·CSU 실행개념" },
  { id: "class", label: "클래스", usedIn: "SDD 3.2.2, 4.1 CSC 상세 Class Diagram" },
  { id: "state", label: "상태 · 모드", usedIn: "SRS 2.1 상태 및 모드 개념도" },
  { id: "er", label: "ERD", usedIn: "SDD 3.4.1, DBDD 3.1.1" },
  { id: "gantt", label: "일정 (간트)", usedIn: "STD 5.1 시험일정" },
  { id: "tree", label: "구성도 · 트리", usedIn: "SDD 3.1, SPS 2.2, SCS 3.1~3.3, 조직도" },
  {
    id: "usecase",
    label: "유스케이스",
    usedIn: "SRS 2.2 Use Case Diagram",
    approximation: "Mermaid는 Use Case 도식을 직접 지원하지 않아 순서도(flowchart)로 근사합니다. 양식의 UML 표기와 모양이 다릅니다.",
  },
];

export const DIAGRAM_TYPE_IDS = DIAGRAM_TYPES.map((t) => t.id) as [string, ...string[]];

export function stubMermaidFor(diagramType: string, prompt: string): string {
  const note = prompt.replace(/["\n\r]/g, "'").slice(0, 80);
  switch (diagramType) {
    case "sequence":
      return `sequenceDiagram\n  participant A as "참여자 A"\n  participant B as "참여자 B"\n  Note over A,B: ${note}\n  A->>B: 요청\n  B-->>A: 응답`;
    case "class":
      return `classDiagram\n  class Placeholder {\n    +note: "${note}"\n    +Run()\n  }`;
    case "activity":
      return `flowchart LR\n  subgraph LaneA["구성요소 A"]\n    a1["${note}"] --> a2["처리"]\n  end\n  subgraph LaneB["구성요소 B"]\n    b1["응답"]\n  end\n  a2 --> b1`;
    case "state":
      return `stateDiagram-v2\n  [*] --> 준비\n  준비 --> 작전 : 모드 선택\n  작전 --> 준비 : 종료\n  note right of 준비 : ${note}`;
    case "er":
      return `erDiagram\n  ENTITY_A ||--o{ ENTITY_B : has\n  ENTITY_A {\n    string id PK\n    string name\n  }\n  ENTITY_B {\n    string id PK\n    string entity_a_id FK\n  }`;
    case "gantt":
      return `gantt\n  title ${note || "일정"}\n  dateFormat YYYY-MM-DD\n  section 준비\n  작업 1 :t1, 2026-01-05, 3d\n  section 수행\n  작업 2 :t2, after t1, 5d`;
    case "tree":
      return `flowchart TD\n  ROOT["체계"] --> C1["CSCI 1"]\n  ROOT --> C2["CSCI 2"]\n  C1 --> S1["CSC A1"]\n  C1 --> S2["CSC A2"]\n  C2 --> S3["CSC B1"]`;
    case "usecase":
      return `flowchart LR\n  Actor(("사용자")) --> UC1["${note}"]\n  Actor --> UC2(["유스케이스 2"])`;
    default: // flowchart
      return `flowchart TD\n  S(["시작"]) --> P1["${note}"]\n  P1 --> D{"조건?"}\n  D -- 예 --> P2["처리"]\n  D -- 아니오 --> E(["종료"])\n  P2 --> E`;
  }
}
