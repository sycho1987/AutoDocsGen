import { describe, expect, it } from "vitest";
import { substituteProjectTokens } from "../src/services/documentSeeding";

describe("양식 예시의 프로젝트 토큰 치환 (순수 함수)", () => {
  const tokens = { PROJECT: "시험체계(TS-1)", MODEL_NO: "TS-1", DEVICE_ABBR: "CSS(Coastal Surveillance System)", SYSTEM_VERSION: null };

  it("장비약어는 표에는 그대로, 식별자 예시 안에는 실제 식별자와 같은 장비명(괄호 앞)만 넣는다", () => {
    expect(substituteProjectTokens("{{DEVICE_ABBR}}", tokens)).toBe("CSS(Coastal Surveillance System)");
    expect(substituteProjectTokens("D-{{DEVICE_ABBR}}-XXX-001", tokens)).toBe("D-CSS-XXX-001");
    expect(substituteProjectTokens("R–{{DEVICE_ABBR}}–XXX-001, UC-{{DEVICE_ABBR}}-XXX-001", tokens)).toBe("R–CSS–XXX-001, UC-CSS-XXX-001");
    expect(substituteProjectTokens("D-{{DEVICE_ABBR}}-XXX-001", { ...tokens, DEVICE_ABBR: "CSS" })).toBe("D-CSS-XXX-001");
    expect(substituteProjectTokens(["{{PROJECT}} 장비", ["{{SYSTEM_VERSION}}"]], tokens)).toEqual(["시험체계(TS-1) 장비", ["[버전번호]"]]);
  });
});
