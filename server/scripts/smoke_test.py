"""
AutoDocsGen 백엔드 End-to-End 스모크 테스트.

전제조건:
  - 서버가 http://localhost:3001 에서 실행 중 (npm run dev)
  - npm run seed 로 시드 데이터(dev@autodocsgen.local / dev1234, SDP/SRS 문서종류) 적재 완료
  - pip install openpyxl

실행: python scripts/smoke_test.py
전체 흐름(인증 -> 프로젝트/테일러링 -> 블록 4종 -> 버전/스냅샷 -> 검토워크플로우 ->
서명 -> 추적성 -> 형상관리 기준선 게이트 -> CR -> 산출물 -> 내보내기)이 실제 DB에 대해
정상 동작하는지 확인한다. 실패 시 AssertionError로 즉시 중단된다.
"""

import io
import json
import time
import urllib.error
import urllib.request
import uuid

import openpyxl

import os

# 대상 서버와 계정은 환경변수로 바꿀 수 있다(개발 계정의 비밀번호를 바꿨다면 SMOKE_PASSWORD로 지정).
BASE = os.environ.get("SMOKE_BASE", "http://localhost:3001")
EMAIL = os.environ.get("SMOKE_EMAIL", "dev@autodocsgen.local")
PASSWORD = os.environ.get("SMOKE_PASSWORD", "dev1234")
TOKEN = None


def call(method, path, body=None, files=None, expect=None):
    headers = {}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"

    if files:
        boundary = uuid.uuid4().hex
        parts = []
        for field_name, (filename, content, content_type) in files.items():
            parts.append(f"--{boundary}\r\n".encode())
            parts.append(
                f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'.encode()
            )
            parts.append(f"Content-Type: {content_type}\r\n\r\n".encode())
            parts.append(content)
            parts.append(b"\r\n")
        parts.append(f"--{boundary}--\r\n".encode())
        data = b"".join(parts)
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    elif body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    else:
        data = None

    req = urllib.request.Request(f"{BASE}{path}", data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req) as resp:
            status, payload = resp.status, resp.read()
    except urllib.error.HTTPError as e:
        status, payload = e.code, e.read()

    parsed = json.loads(payload.decode("utf-8")) if payload else None
    if expect is not None and status != expect:
        raise AssertionError(f"{method} {path} -> expected {expect}, got {status}: {parsed}")
    return parsed


def section(title):
    print(f"\n=== {title} ===")


def main():
    global TOKEN

    section("Auth")
    login = call("POST", "/api/v1/auth/login", {"email": EMAIL, "password": PASSWORD}, expect=200)
    TOKEN = login["accessToken"]
    me = call("GET", "/api/v1/auth/me", expect=200)
    print("logged in as", me["email"], me["role"])
    TOKEN = "garbage"
    call("GET", "/api/v1/auth/me", expect=401)
    TOKEN = login["accessToken"]
    print("invalid token correctly rejected with 401")

    section("Project + tailoring")
    project = call("POST", "/api/v1/projects", {"name": "스모크 테스트 프로젝트"}, expect=201)
    project_id = project["id"]
    docs = call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SDP", "status": "DRAFTING"}], expect=200)
    document_id = docs[0]["id"]
    # 필수 규격화 대상(SRS)은 제외할 수 없고(409), 기본 작성 대상(SDP)은 사유가 있어야 제외할 수 있다(422), 선택 문서(SVD)는 자유롭게 제외된다.
    call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SRS", "status": "TAILORED_OUT"}], expect=409)
    call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SDP", "status": "TAILORED_OUT"}], expect=422)
    tailored = call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SVD", "status": "TAILORED_OUT"}], expect=200)
    assert tailored[0]["status"] == "TAILORED_OUT"
    call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SRS", "status": "PLANNED"}], expect=200)
    print("테일러링 규칙 확인: 필수 규격화 대상 제외 409 / 기본 작성 대상 사유 없이 제외 422 / 선택 문서 제외 200")

    detail = call("GET", f"/api/v1/projects/{project_id}/documents/{document_id}", expect=200)
    # 블록을 넣을 수 있는 절: 내용 제한(표준 문안 FIXED·구분용 NO_CONTENT 등)이 없는 앞쪽 절 두 개.
    # (예전에는 1.1·1.2였는데, 1.1은 표준 문안 절이라 블록을 추가할 수 없다 — 마이그레이션 008)
    free = [s for s in detail["sections"] if s.get("contentLock") in (None, "NONE") and "." in s["chapterNo"]]
    section_11, section_12 = free[0], free[1]
    print("sections:", [s["chapterNo"] for s in detail["sections"]])

    section("TEXT / TABLE / IMAGE / DIAGRAM blocks")
    text_block = call("POST", f"/api/v1/sections/{section_11['id']}/blocks", {"blockType": "TEXT", "scope": "LOCAL", "orderIndex": 0}, expect=201)
    call("POST", f"/api/v1/blocks/{text_block['id']}/revisions", {"payload": {"markdown": "적용범위 본문"}}, expect=201)

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.append(["항목", "값"])
    ws.append(["체계명", "K-두루미"])
    buf = io.BytesIO()
    wb.save(buf)
    table_block = call("POST", f"/api/v1/sections/{section_12['id']}/blocks", {"blockType": "TABLE", "scope": "LOCAL", "orderIndex": 0}, expect=201)
    table_rev = call(
        "POST", f"/api/v1/blocks/{table_block['id']}/revisions/table-import",
        files={"file": ("test.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        expect=201,
    )
    assert table_rev["payload"]["rows"] == [["체계명", "K-두루미"]]

    png_1x1 = bytes.fromhex(
        "89504e470d0a1a0a0000000d49484452000000010000000108020000009077"
        "3df40000000a49444154789c6300010000050001"
        "0d0a2db40000000049454e44ae426082"
    )
    image_block = call("POST", f"/api/v1/sections/{section_11['id']}/blocks", {"blockType": "IMAGE", "scope": "LOCAL", "orderIndex": 1}, expect=201)
    call("POST", f"/api/v1/blocks/{image_block['id']}/revisions/image", files={"file": ("dot.png", png_1x1, "image/png")}, expect=201)

    diagram = call("POST", f"/api/v1/blocks/{text_block['id']}/diagram-preview", {"diagramType": "usecase", "prompt": "로그인"}, expect=200)
    assert "mermaidSource" in diagram
    print("blocks OK (TEXT, TABLE, IMAGE, DIAGRAM preview)")

    section("Document version + snapshot")
    version = call(
        "POST",
        f"/api/v1/documents/{document_id}/versions",
        {"changeSummary": "최초 작성"},
        expect=201,
    )
    version_id = version["id"]
    assert "changeSummary" in version and "authorSigner" not in version
    version_detail = call("GET", f"/api/v1/document-versions/{version_id}", expect=200)
    # 테일러링 시 절마다 예시 블록(문장/표/다이어그램, 절당 0~여러 개)이 자동으로 채워지고, 여기에 이 테스트가 직접
    # 추가한 3개(TEXT/TABLE/IMAGE)가 더해진다. `detail`은 테스트가 블록을 추가하기 전에 조회한 것이므로, 그 안의
    # blocks 개수 합이 곧 자동 채움 블록 총 개수다(절당 몇 개가 채워지든 동적으로 정확히 계산됨).
    auto_filled_count = sum(len(s["blocks"]) for s in detail["sections"])
    assert len(version_detail["snapshot"]) == auto_filled_count + 3
    doc_after_version = call("GET", f"/api/v1/projects/{project_id}/documents/{document_id}", expect=200)
    assert doc_after_version["status"] == "REVIEW"
    print("version", version["versionNo"], "snapshot rows:", len(version_detail["snapshot"]))

    section("Review workflow (prototype: DRAFTING -> APPROVED only)")
    wf = call("GET", f"/api/v1/document-versions/{version_id}/workflow", expect=200)
    assert wf["state"] == "DRAFTING"
    call("POST", f"/api/v1/document-versions/{version_id}/workflow", {"toState": "DRAFTING"}, expect=409)
    call("POST", f"/api/v1/document-versions/{version_id}/workflow", {"toState": "APPROVED", "overrideReason": "스모크 테스트: 점검 오류 예외 승인"}, expect=201)
    doc_final = call("GET", f"/api/v1/projects/{project_id}/documents/{document_id}", expect=200)
    assert doc_final["status"] == "APPROVED"
    print("workflow reached APPROVED, project_documents.status synced")

    section("Flexible signers")
    author = call(
        "POST",
        f"/api/v1/document-versions/{version_id}/signers",
        {"role": "AUTHOR", "org": "국방과학연구소", "dept": "SW개발팀", "title": "책임연구원", "name": "홍길동"},
        expect=201,
    )
    reviewer1 = call("POST", f"/api/v1/document-versions/{version_id}/signers", {"role": "REVIEWER", "name": "검토자1"}, expect=201)
    reviewer2 = call("POST", f"/api/v1/document-versions/{version_id}/signers", {"role": "REVIEWER", "name": "검토자2"}, expect=201)
    call("POST", f"/api/v1/document-versions/{version_id}/signers", {"role": "APPROVER", "name": "승인자"}, expect=201)
    signers = call("GET", f"/api/v1/document-versions/{version_id}/signers", expect=200)
    reviewer_rows = [s for s in signers if s["role"] == "REVIEWER"]
    assert len(reviewer_rows) == 2 and reviewer_rows[0]["orderIndex"] < reviewer_rows[1]["orderIndex"]
    print("registered 1 author + 2 reviewers + 1 approver (flexible cardinality)")

    call("PATCH", f"/api/v1/signers/{reviewer2['id']}", {"name": "검토자2(수정)"}, expect=200)
    call("POST", f"/api/v1/signers/{author['id']}/sign", expect=201)
    call("POST", f"/api/v1/signers/{author['id']}/sign", expect=409)
    print("duplicate sign correctly rejected")
    call("DELETE", f"/api/v1/signers/{reviewer1['id']}", expect=204)
    signers_after_delete = call("GET", f"/api/v1/document-versions/{version_id}/signers", expect=200)
    assert len([s for s in signers_after_delete if s["role"] == "REVIEWER"]) == 1
    print("signer delete OK")

    section("Traceability")
    suffix = uuid.uuid4().hex[:6].upper()
    req1, req2, des1, tc1 = f"R-SMK-{suffix}-001", f"R-SMK-{suffix}-002", f"D-SMK-{suffix}", f"T-SMK-{suffix}"
    call("POST", f"/api/v1/projects/{project_id}/requirements", {"id": req1, "category": "SFR"}, expect=201)
    call("POST", f"/api/v1/projects/{project_id}/requirements", {"id": req2, "category": "SFR"}, expect=201)
    call("POST", f"/api/v1/projects/{project_id}/design-items", {"id": des1, "type": "STRUCTURE"}, expect=201)
    call("POST", f"/api/v1/projects/{project_id}/test-cases", {"id": tc1, "status": "PASS"}, expect=201)
    call("POST", "/api/v1/traceability-links", {"requirementId": req1, "designId": des1, "testId": tc1}, expect=201)
    matrix = call("GET", f"/api/v1/projects/{project_id}/traceability-matrix", expect=200)
    gap_row = next(r for r in matrix if r["requirement"]["id"] == req2)
    linked_row = next(r for r in matrix if r["requirement"]["id"] == req1)
    assert gap_row["hasCoverageGap"] is True and linked_row["hasCoverageGap"] is False
    gap_only = call("GET", f"/api/v1/projects/{project_id}/traceability-matrix?coverage=gap", expect=200)
    assert len(gap_only) == 1
    print("coverage gap detection OK")

    section("Baseline (gate: APPROVED versions only)")
    call("POST", f"/api/v1/projects/{project_id}/baselines", {"baselineType": "DEVELOPMENT", "documentVersionIds": [version_id]}, expect=201)
    draft_version = call("POST", f"/api/v1/documents/{document_id}/versions", {"changeSummary": "두 번째 초안"}, expect=201)
    err = call("POST", f"/api/v1/projects/{project_id}/baselines", {"baselineType": "FUNCTIONAL", "documentVersionIds": [draft_version["id"]]}, expect=409)
    print("baseline gate correctly rejects non-APPROVED version:", err["detail"])

    section("Change Requests")
    cr = call("POST", f"/api/v1/projects/{project_id}/change-requests", {"controlClass": "CLASS2_TECHNICAL", "priority": "NORMAL", "title": "일정 수정"}, expect=201)
    cr_no = cr["crNo"]
    call("POST", f"/api/v1/change-requests/{cr_no}/detail-items", {"targetDocumentId": document_id, "sectionRef": "1.1", "beforeContent": "구", "afterContent": "신"}, expect=201)
    call("PUT", f"/api/v1/change-requests/{cr_no}/impact-analysis", {"scheduleImpact": "1개월 지연"}, expect=200)
    decision = call("POST", f"/api/v1/change-requests/{cr_no}/decisions", {"decision": "APPROVED"}, expect=201)
    call("POST", f"/api/v1/decisions/{decision['id']}/opinions", {"memberId": me["id"], "opinion": "동의", "signed": True}, expect=201)
    cr_after = call("GET", f"/api/v1/change-requests/{cr_no}", expect=200)
    assert cr_after["status"] == "APPROVED"
    print("CR", cr_no, "flow OK, status:", cr_after["status"])

    section("Artifacts")
    device_id = f"HDEV-SMK-{uuid.uuid4().hex[:6]}"
    call("POST", f"/api/v1/projects/{project_id}/devices", {"id": device_id, "name": "테스트 디바이스", "drawingNo": "DWG-001"}, expect=201)
    devices = call("GET", f"/api/v1/projects/{project_id}/devices", expect=200)
    print("devices:", len(devices))

    section("소프트웨어 구성품 (CSC/CSU)")
    csc = call(
        "POST",
        f"/api/v1/projects/{project_id}/devices/{device_id}/units",
        {"level": "CSC", "name": "제어 CSC", "designIdentifier": "CSC-001"},
        expect=201,
    )
    assert csc["parentUnitId"] is None
    call(
        "POST",
        f"/api/v1/projects/{project_id}/devices/{device_id}/units",
        {"level": "CSU", "name": "입력처리 CSU", "parentUnitId": csc["id"]},
        expect=201,
    )
    call(
        "POST",
        f"/api/v1/projects/{project_id}/devices/{device_id}/units",
        {"level": "CSU", "name": "출력처리 CSU", "parentUnitId": csc["id"]},
        expect=201,
    )
    # CSU는 상위 CSC가 필수
    call(
        "POST",
        f"/api/v1/projects/{project_id}/devices/{device_id}/units",
        {"level": "CSU", "name": "잘못된 CSU"},
        expect=422,
    )
    units = call("GET", f"/api/v1/projects/{project_id}/devices/{device_id}/units", expect=200)
    assert len(units) == 3, units
    print("CSC 1개 + CSU 2개 등록 확인")
    csu_id = next(u["id"] for u in units if u["level"] == "CSU")

    section("요구사항 추적성 (CSU 확장) 자동 반영")
    tr_suffix = uuid.uuid4().hex[:6].upper()
    sys_req, csci_req = f"R-SMK-{tr_suffix}-SYS", f"R-SMK-{tr_suffix}-001"
    iface_design, csu_test = f"D-SMK-{tr_suffix}-IF", f"T-SMK-{tr_suffix}"
    call("POST", f"/api/v1/projects/{project_id}/requirements", {"id": sys_req, "category": "SFR"}, expect=201)
    call(
        "POST",
        f"/api/v1/projects/{project_id}/requirements",
        # 0.8부터 CSCI별 SRS에는 담당 CSCI가 그 CSCI인 요구사항만 들어간다
        {"id": csci_req, "category": "SFR", "parentRequirementId": sys_req, "deviceId": device_id},
        expect=201,
    )
    call("POST", f"/api/v1/projects/{project_id}/design-items", {"id": iface_design, "type": "INTERFACE"}, expect=201)
    call("POST", f"/api/v1/projects/{project_id}/test-cases", {"id": csu_test, "status": "PASS", "deviceId": device_id}, expect=201)

    # 시험/인터페이스 링크는 deviceId로, CSU 링크는 softwareUnitId만 줘서 deviceId가 자동 채워지는지도 확인.
    call(
        "POST", "/api/v1/traceability-links",
        {"requirementId": csci_req, "testId": csu_test, "deviceId": device_id}, expect=201,
    )
    call(
        "POST", "/api/v1/traceability-links",
        {"requirementId": csci_req, "designId": iface_design, "deviceId": device_id}, expect=201,
    )
    unit_link = call(
        "POST", "/api/v1/traceability-links",
        {"requirementId": csci_req, "softwareUnitId": csu_id}, expect=201,
    )
    assert unit_link["deviceId"] == device_id, "softwareUnitId만 줘도 deviceId가 자동으로 채워져야 한다"

    call("PUT", f"/api/v1/projects/{project_id}/documents", [
        {"documentTypeCode": "SRS", "status": "PLANNED"},
        {"documentTypeCode": "IDD", "status": "PLANNED"},
        {"documentTypeCode": "DBDD", "status": "PLANNED"},
        {"documentTypeCode": "STD", "status": "PLANNED"},
    ], expect=200)

    def csci_doc_table(doc_type, chapter_no):
        doc = call(
            "POST", f"/api/v1/projects/{project_id}/documents/instances",
            {"documentTypeCode": doc_type, "deviceId": device_id}, expect=201,
        )
        detail = call("GET", f"/api/v1/projects/{project_id}/documents/{doc['id']}", expect=200)
        section_ = next(s for s in detail["sections"] if s["chapterNo"] == chapter_no)
        # 요구사항 자료에서 만든 표(0.8부터 SRS 3장은 generator "req-trace")가 있으면 그것을, 없으면 첫 표를 본다
        tables = [b for b in section_["blocks"] if b["blockType"] == "TABLE"]
        generated = [b for b in tables if (b["latestRevision"]["payload"].get("generator") or {}).get("kind") == "req-trace"]
        return (generated or tables)[0]["latestRevision"]["payload"]["rows"]

    srs_rows = csci_doc_table("SRS", "3")
    # SRS 3장: [SW 요구사항, 체계 요구사항(상위), SW 설계 식별자, SW 시험 식별자]
    assert any(r[:2] == [csci_req, sys_req] for r in srs_rows), srs_rows
    print("SRS 3장 자동 반영 확인(상위요구사항 포함):", srs_rows)

    idd_rows = csci_doc_table("IDD", "4")
    assert [iface_design, csci_req] in idd_rows, idd_rows
    print("IDD 4장 자동 반영 확인:", idd_rows)

    dbdd_rows = csci_doc_table("DBDD", "5")
    assert any(r[0] == csci_req for r in dbdd_rows), dbdd_rows
    print("DBDD 5장 자동 반영 확인(CSU 단위):", dbdd_rows)

    std_rows = csci_doc_table("STD", "9")
    # STD 9장: [SW 시험 식별자, SW 요구사항 식별자, SW 설계 식별자]
    assert any(r[:2] == [csu_test, csci_req] for r in std_rows), std_rows
    print("STD 9장 자동 반영 확인:", std_rows)

    section("CSCI별 문서 인스턴스")
    # 프로젝트 공통 SDD와 별개로, 같은 문서종류(SDD)를 이 device(CSCI) 전용으로 하나 더 만들 수 있어야 한다.
    call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SDD", "status": "PLANNED"}], expect=200)
    csci_doc = call(
        "POST",
        f"/api/v1/projects/{project_id}/documents/instances",
        {"documentTypeCode": "SDD", "deviceId": device_id},
        expect=201,
    )
    assert csci_doc["deviceId"] == device_id
    assert csci_doc["deviceName"] == "테스트 디바이스"
    csci_doc_detail = call("GET", f"/api/v1/projects/{project_id}/documents/{csci_doc['id']}", expect=200)
    assert len(csci_doc_detail["sections"]) > 0, "CSCI 문서 인스턴스에도 표준 장/절 트리가 시딩되어야 한다"
    print("CSCI 문서 인스턴스에 장/절 트리 시딩 확인:", len(csci_doc_detail["sections"]), "개 절")

    section_31 = next(s for s in csci_doc_detail["sections"] if s["chapterNo"] == "3.1")
    table_block = next(b for b in section_31["blocks"] if b["blockType"] == "TABLE")
    table_rows = table_block["latestRevision"]["payload"]["rows"]
    assert len(table_rows) == 3, table_rows  # CSC 1 + CSU 2
    print("SDD 3.1에 CSC/CSU 구조표 자동 생성 확인:", table_rows)

    docs_after = call("GET", f"/api/v1/projects/{project_id}/documents", expect=200)
    sdd_rows = [d for d in docs_after if d["documentTypeCode"] == "SDD"]
    assert len(sdd_rows) == 2, sdd_rows
    print("SDD 문서 2건(공통 1 + CSCI 1) 확인:", [(d["deviceId"], d["deviceName"]) for d in sdd_rows])

    # 같은 (문서종류, CSCI) 조합 재생성은 충돌(409)이어야 한다.
    call(
        "POST",
        f"/api/v1/projects/{project_id}/documents/instances",
        {"documentTypeCode": "SDD", "deviceId": device_id},
        expect=409,
    )
    print("중복 CSCI 문서 생성 409 거부 확인")

    # 프로젝트 공통 문서는 이 DELETE로 못 지워야 한다(테일러링 PUT으로만 관리).
    call("DELETE", f"/api/v1/projects/{project_id}/documents/{document_id}", expect=404)
    call("DELETE", f"/api/v1/projects/{project_id}/documents/{csci_doc['id']}", expect=204)
    docs_after_delete = call("GET", f"/api/v1/projects/{project_id}/documents", expect=200)
    assert len([d for d in docs_after_delete if d["documentTypeCode"] == "SDD"]) == 1
    print("CSCI 전용 문서 삭제 OK, 공통 문서는 삭제 API로 보호됨")

    section("SCS 소프트웨어 개발 형상항목 구조도 자동 생성")
    scs_docs = call("PUT", f"/api/v1/projects/{project_id}/documents", [{"documentTypeCode": "SCS", "status": "PLANNED"}], expect=200)
    scs_doc = scs_docs[0]
    scs_detail = call("GET", f"/api/v1/projects/{project_id}/documents/{scs_doc['id']}", expect=200)
    section_32 = next(s for s in scs_detail["sections"] if s["chapterNo"] == "3.2")
    diagram_block = next(b for b in section_32["blocks"] if b["blockType"] == "DIAGRAM")
    payload = diagram_block["latestRevision"]["payload"]
    assert device_id in payload["mermaidSource"] and "입력처리 CSU" in payload["mermaidSource"], payload["mermaidSource"]
    assert payload["generator"]["kind"] == "csci-structure" and "<svg" in payload["svg"]
    print("SCS 3.2에 CSCI→CSC→CSU 구조도 자동 생성(SVG 포함) 확인")

    section("Project clone")
    glossary_block = call("POST", f"/api/v1/projects/{project_id}/blocks", {"blockType": "TABLE"}, expect=201)
    call(
        "POST",
        f"/api/v1/blocks/{glossary_block['id']}/revisions",
        {"payload": {"columns": ["용어/약어", "설명"], "rows": [["SMK", "스모크 테스트"]]}},
        expect=201,
    )
    cloned = call("POST", f"/api/v1/projects/{project_id}/clone", {"name": "스모크 테스트 프로젝트 (복제)"}, expect=201)
    assert cloned["id"] != project_id
    assert cloned["name"] == "스모크 테스트 프로젝트 (복제)"

    cloned_docs = call("GET", f"/api/v1/projects/{cloned['id']}/documents", expect=200)
    # 원본에서 공통(device_id NULL)으로 테일러링한 문서들만 복제되고,
    # device_id가 있던 CSCI 전용 문서는 복제되지 않아야 한다.
    assert {d["documentTypeCode"] for d in cloned_docs if d["status"] != "TAILORED_OUT"} == {"SDP", "SRS", "SDD", "SCS", "IDD", "DBDD", "STD"}, cloned_docs
    assert all(d["deviceId"] is None for d in cloned_docs)
    sdp_clone = next(d for d in cloned_docs if d["documentTypeCode"] == "SDP")
    assert sdp_clone["status"] != "TAILORED_OUT"
    sdp_clone_detail = call("GET", f"/api/v1/projects/{cloned['id']}/documents/{sdp_clone['id']}", expect=200)
    assert len(sdp_clone_detail["sections"]) > 0, "복제된 문서에도 장/절 트리가 시딩되어야 한다"
    print("복제된 프로젝트의 산출물 선택·장/절 트리 확인:", [(d["documentTypeCode"], d["status"]) for d in cloned_docs])

    cloned_blocks = call("GET", f"/api/v1/projects/{cloned['id']}/blocks", expect=200)
    cloned_glossary = next((b for b in cloned_blocks if b["blockType"] == "TABLE"), None)
    assert cloned_glossary is not None and cloned_glossary["latestRevision"]["payload"]["rows"] == [["SMK", "스모크 테스트"]]
    print("공유 블록(용어집) 복제 확인")

    call("DELETE", f"/api/v1/projects/{cloned['id']}", expect=204)
    print("복제 프로젝트 정리 완료")

    section("Export")
    job = call("POST", f"/api/v1/document-versions/{version_id}/exports", expect=202)
    # 장(chapter) 단위로 별도 PDF를 렌더링해 병합하는 방식이라, 예시 콘텐츠가 채워진 문서는 장 수만큼 인쇄 작업이 늘어
    # 내보내기 시간이 길어질 수 있다. 넉넉하게 최대 30초 대기한다.
    for _ in range(60):
        job = call("GET", f"/api/v1/exports/{job['id']}", expect=200)
        if job["status"] in ("DONE", "FAILED"):
            break
        time.sleep(0.5)
    assert job["status"] == "DONE", job
    print("export job DONE:", job["downloadUrl"])

    section("Project deletion (cascade)")
    # CR 흐름에서 change_detail_items가 project_documents를 참조하므로, 이 시점의 프로젝트 삭제가
    # 그 하위 데이터까지 정상적으로 cascade 삭제되는지 확인한다(과거 FK 누락으로 500이 나던 경로).
    call("DELETE", f"/api/v1/projects/{project_id}", expect=204)
    call("GET", f"/api/v1/projects/{project_id}", expect=404)
    print("project delete cascaded OK (change_detail_items, merged_into_document_id 등 포함)")

    print("\nALL CHECKS PASSED")


if __name__ == "__main__":
    main()
