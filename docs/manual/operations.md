# AutoDocsGen 운영 안내

서버를 설치·갱신·백업하는 관리자를 위한 안내다.
화면 사용법은 [사용자 매뉴얼](manual.md), 보안 설정과 남은 위험은 [security-review.md](../security/security-review.md)에 있다.
명령은 모두 저장소의 `server/` 폴더에서 실행한다(`cd server`).

## 1. 처음 설치 (PostgreSQL)

```bash
psql postgres -f ../db/bootstrap.sql   # 앱 계정과 DB 만들기(비밀번호는 운영에서 바꾼다)
cp .env.example .env                   # DATABASE_URL을 앱 계정으로 맞춘다
npm run migrate                        # 빈 DB에 스키마를 만들고 마이그레이션을 모두 적용한 것으로 적는다
npm run seed                           # 문서 양식·규칙
npm run build && npm start
```

- 표는 앱 계정이 소유해야 한다.
  관리자 계정으로 마이그레이션·복구를 해야 하면 `MIGRATE_DATABASE_URL`에 그 연결을 둔다.
  이때 마이그레이션은 앱 계정 권한으로 바꿔(`SET ROLE`) 적용하고 복구는 `pg_restore --role`로 되살려, 새로 생긴 표도 앱 계정 소유가 된다.
  `MIGRATE_DATABASE_URL`과 `DATABASE_URL`은 같은 DB를 가리켜야 한다(다르면 명령이 거절한다).
  명령은 시작할 때 대상(`사용자@호스트:포트/DB`)을 보여 준다.
- SQLite(Windows 설치판)는 마이그레이션을 쓰지 않는다.
  서버가 파일을 열 때 빠진 표·칸을 스스로 더한다.

## 2. 새 버전으로 올리기

1. 서버를 멈춘다.
2. 새 코드를 받고 의존성·빌드를 다시 한다(`./start.sh --rebuild`가 필요할 때만 한다).
3. `npm run migrate`를 실행한다.
   남은 마이그레이션이 있으면 먼저 백업하고(4장) 번호 순으로 하나씩 한 트랜잭션으로 적용한다.
   하나가 실패하면 그 파일은 되돌리고 멈춘다(앞의 것은 적용된 채로 남는다).
4. `npm run seed`를 실행한다.
   문서 양식·규칙을 새 버전으로 맞추고, 목차를 고친 문서의 기존 절을 정리한다(사람이 쓴 내용은 지우지 않는다).
5. 서버를 시작한다.

서버는 시작할 때 적용하지 않은 마이그레이션이 있으면 안내를 남기고 시작하지 않는다(스키마가 맞지 않은 채로 동작하지 않게).
지금 상태는 `npm run migrate -- --status`로 본다.
적용 기록은 DB의 `schema_migrations` 표에 있다.

### 적용 기록이 없는 기존 DB
이 기능이 생기기 전(0.10.1까지)에 손으로 마이그레이션을 적용한 DB에는 적용 기록이 없어 서버가 시작하지 않는다.
마지막으로 적용한 마이그레이션을 확인한 뒤 기록을 만든다.

```bash
npm run migrate -- --baseline 016_remove_classification   # 001~016을 적용한 것으로 적는다
npm run migrate                                            # 남은 것이 있으면 적용
```

## 3. 저장하지 않은 입력

화면에서 고친 내용을 저장하지 않은 채 다른 화면·탭으로 가면 확인 창이 뜨고, 창을 닫거나 새로 고치면 브라우저가 묻는다.
서버를 멈추거나 다시 시작하면 작성 중이던 사람의 저장하지 않은 입력은 사라지므로, 갱신은 미리 알리고 한다.

## 4. 백업과 복구

DB와 업로드 폴더(이미지·내보낸 파일)를 한 폴더에 함께 담는다.
둘이 같은 시점이어야 문서의 이미지가 맞는다.

```bash
npm run backup              # BACKUP_DIR(기본 저장소의 backups/)/날짜-시각/ 에 담는다
npm run backup -- --list    # 백업 목록
```

- 백업 폴더: `manifest.json`(만든 시각·DB 종류·앱 버전·이유), `db.dump`(PostgreSQL, `pg_dump` 사용자 지정 형식) 또는 `db.sqlite3`, `uploads/`(assets·exports).
- PostgreSQL은 `pg_dump`·`pg_restore`가 PATH에 있어야 한다.
  서버를 멈추지 않고 백업할 수 있다.
- 백업에는 문서 내용·비밀번호 해시·감사 기록이 들어 있어 소유자만 읽을 수 있게 만든다(폴더 700, 파일 600).
  다른 매체·장소에 보관할 때는 기관의 자료 반출·보관 절차를 따른다.
  저장소에는 올리지 않는다(`.gitignore`).
- 업로드 폴더를 담을 때 심볼릭 링크는 건너뛴다.

### 정기 백업
운영 서버의 예약 작업으로 `npm run backup`을 돌린다.
예(Linux·macOS의 crontab, 매일 새벽 2시):

```
0 2 * * * cd /경로/AutoDocsGen/server && npm run backup >> /경로/backup.log 2>&1
```

오래된 백업은 자동으로 지우지 않는다.
보관 기간을 정해 지운다.

### 복구
이 설치가 만든 신뢰된 백업만 되살린다(덤프 안의 SQL을 연결한 계정 권한으로 실행한다).
다른 기관·서버로 옮기는 것은 백업이 아니라 프로젝트 이전 파일로 한다(매뉴얼 2.7).

1. 서버를 멈춘다.
   PostgreSQL은 대상 DB에 다른 연결이 있으면 복구를 거절한다.
   SQLite는 실행 중인지 알 수 없으므로 반드시 먼저 멈춘다(열린 파일을 바꾸면 깨질 수 있다).
2. 무엇을 어디에 되살리는지 확인한다: `npm run restore -- <백업 폴더>`
3. 되살린다: `npm run restore -- <백업 폴더> --yes`
   - 먼저 지금 상태를 같은 백업 폴더 옆에 백업한다(이유 `before-restore`). 잘못 골랐으면 이것으로 다시 되살린다.
   - PostgreSQL은 `public` 스키마를 비운 뒤 한 트랜잭션으로 되살린다(백업 뒤에 마이그레이션이 더한 표도 지워진다).
   - SQLite는 원본이 열리는지 확인하고 임시 파일에 복사한 뒤 바꿔 끼운다.
   - 지금 업로드 폴더는 지우지 않고 `uploads.before-restore-<시각>`으로 옮겨 둔다.
4. 서버를 시작한다.
   백업이 옛 버전이면 서버가 적용할 마이그레이션을 알려 주므로 `npm run migrate`로 맞춘다.

## 5. 서버가 멈췄을 때 (자동 다시 시작)

- 요청 처리 중 처리하지 못한 Promise 거부는 기록만 하고 서버는 계속 동작한다.
- 잡히지 않은 예외는 서버 상태를 믿을 수 없으므로 기록을 남기고 끝낸다.
  운영에서는 서비스 관리자가 다시 띄우도록 등록한다.
  이때 응답을 보낸 뒤에 쓰는 감사 기록 중 아직 쓰지 못한 것은 빠질 수 있다.

예(Linux systemd, `/etc/systemd/system/autodocsgen.service`):

```
[Unit]
Description=AutoDocsGen
After=network.target postgresql.service

[Service]
WorkingDirectory=/경로/AutoDocsGen/server
ExecStart=/usr/bin/node dist/app.js
Restart=on-failure
RestartSec=5
EnvironmentFile=/경로/AutoDocsGen/server/.env

[Install]
WantedBy=multi-user.target
```

macOS는 launchd(`KeepAlive`), Windows는 서비스 등록 도구나 작업 스케줄러로 같은 일을 한다.
서버가 마이그레이션 때문에 시작하지 않을 때도 끝나므로, 다시 시작이 되풀이되면 로그에서 "서버를 시작하지 않습니다"를 찾는다.

## 6. 로그

서버 로그는 한 줄에 JSON 하나다(`time`·`level`·`reqId`·`msg`와 필드, 오류는 `err`).
경고·오류는 표준 오류, 나머지는 표준 출력으로 나간다.
`LOG_LEVEL`(`debug`·`info`·`warn`·`error`, 기본 `info`)로 남길 수준을, `LOG_FORMAT=text`로 사람이 읽는 글 형식을 고른다.

모든 응답에는 `X-Request-Id` 머리글이 있고, 그 요청에서 남긴 로그의 `reqId`와 같다.
사용자가 오류를 알려 오면 브라우저 개발자 도구(네트워크)에서 이 값을 받아 로그에서 찾는다(예: `grep '"reqId":"…"'`).
5xx 오류는 `"msg":"요청 처리 중 오류"`로 남고 스택이 들어 있다.

비밀번호·토큰·API 키는 필드 이름으로 가려(`[redacted]`) 로그에 남지 않는다.

## 7. 일반보고서 서식 넣기 (선택)
일반보고서 내보내기(매뉴얼 8.4)는 「보고서 작성 및 관리요령」의 별지 제1호 서식이 서버에 있어야 쓸 수 있습니다.
서식은 기관 내부 자료이므로 저장소에 올리거나 밖으로 보내지 않습니다.

1. 규정 한글 파일을 `reference/format/report/`에 둡니다(저장소에 올라가지 않는 폴더).
2. `python3 -I server/scripts/build_report_form.py`를 실행합니다.
   Python의 Pillow가 있으면 로고를 PNG로 바꿔 넣습니다.
   `.hwp`는 rhwp가 있어야 읽습니다(`server/scripts/install_rhwp.sh`). 없으면 한글에서 `.hwpx`로 저장한 파일을 둡니다.
3. `server/report-form/`이 생기면 화면을 새로 고칩니다(서버를 다시 켤 필요가 없습니다).

- 다른 컴퓨터에는 만들어진 `report-form` 폴더를 통째로 `server/` 아래에 복사합니다.
- Windows 설치판은 시작 메뉴의 데이터 폴더 열기로 나오는 폴더(`%LOCALAPPDATA%\AutoDocsGen`)에 `report-form` 폴더로 복사합니다(설치 폴더는 업데이트할 때 지워집니다).
- 다른 위치에 두려면 환경 변수 `REPORT_FORM_DIR`에 폴더를 적습니다.
- 규정이 바뀌면 새 파일로 2번을 다시 합니다. 서식의 구성이 달라 뽑지 못하면 무엇이 없는지 알려 주고 멈춥니다.
