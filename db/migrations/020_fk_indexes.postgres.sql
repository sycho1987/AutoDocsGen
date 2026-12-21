-- 외래 키 칸 인덱스(2026-12-21, 개선 지시문 A-2).
--   cd server && npm run migrate   (한 트랜잭션으로 적용하고 schema_migrations에 적는다, 적용 전에 백업)
-- 외래 키 65개 중 37개가 앞자리 인덱스가 없었다. WHERE·JOIN에 쓰이거나 부모 행 삭제(CASCADE/SET NULL)가 훑는 14개만 넣는다.
-- 넣지 않은 것과 이유:
--   users를 가리키는 칸(users.org_id, content_block_revisions.author_id, section_tailoring_records.actor_id,
--     requirement_baselines.created_by): 사용자는 지우지 않고 비활성화하며, 이 칸으로 찾는 질의가 없다.
--   document_type_templates·section_templates를 가리키는 칸(document_type_templates.mergeable_into,
--     section_templates.document_type_code·parent_section_id, project_documents.document_type_code,
--     section_tailoring_records.template_section_id): 서식 카탈로그는 실행 중에 지우지 않고, 서식 절 조회는
--     (manual_version, document_type_code, chapter_no) 유일 인덱스를 쓴다.
--   요구사항·설계·시험·추적의 device_id·software_unit_id, requirement_items.device_id·software_unit_id,
--     traceability_links.source_file_id, devices.parent_device_id, use_cases.device_id, requirement_use_cases.use_case_id,
--     project_documents.merged_into_document_id: 조회는 프로젝트(project_id 인덱스)로 좁힌 뒤에 하고,
--     부모(장비·구성 단위·파일·유스케이스) 삭제는 드물며 프로젝트 하나의 행 수가 적다.
-- 이름은 idx_<표>_<칸>(끝의 _id는 뺀다). 여러 번 실행해도 안전하다.
CREATE INDEX IF NOT EXISTS idx_section_block_bindings_block ON section_block_bindings(block_id); -- 블록 → 프로젝트 접근 검사(access.ts)·블록 삭제
CREATE INDEX IF NOT EXISTS idx_document_version_snapshots_block ON document_version_snapshots(block_id); -- 확정본에 든 블록인지(blocks.ts)
CREATE INDEX IF NOT EXISTS idx_document_version_snapshots_block_revision ON document_version_snapshots(block_revision_id); -- 확정본에 든 리비전인지(documentSeeding.ts)
CREATE INDEX IF NOT EXISTS idx_document_version_snapshots_section ON document_version_snapshots(section_id); -- 절 삭제 시 CASCADE·확정본에 든 절인지
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id); -- 내 프로젝트 목록
CREATE INDEX IF NOT EXISTS idx_software_units_device ON software_units(device_id); -- CSCI별 구성 조회(가장 많음)·장비 삭제 CASCADE
CREATE INDEX IF NOT EXISTS idx_software_units_parent_unit ON software_units(parent_unit_id); -- 하위 CSU 조회·CASCADE
CREATE INDEX IF NOT EXISTS idx_project_documents_device ON project_documents(device_id); -- 장비별 문서·장비 삭제 CASCADE
CREATE INDEX IF NOT EXISTS idx_document_sections_parent_section ON document_sections(parent_section_id); -- 하위 절 조회·CASCADE
CREATE INDEX IF NOT EXISTS idx_document_sections_generated_unit ON document_sections(generated_unit_id); -- 구성 단위로 만든 절 찾기(unitSections.ts)·SET NULL
CREATE INDEX IF NOT EXISTS idx_document_sections_template_section ON document_sections(template_section_id); -- 서식 절로 문서 절 찾기(templateUpgrade·테일러링)
CREATE INDEX IF NOT EXISTS idx_requirement_items_parent_requirement ON requirement_items(parent_requirement_id); -- 하위 요구사항 조회·SET NULL
CREATE INDEX IF NOT EXISTS idx_requirement_parents_parent_requirement ON requirement_parents(parent_requirement_id); -- 상위 요구사항으로 하위 찾기·CASCADE
CREATE INDEX IF NOT EXISTS idx_external_library_devices_device ON external_library_devices(device_id); -- 장비별 외부 라이브러리·CASCADE
