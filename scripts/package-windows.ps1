<#
AutoDocsGen - Windows 포터블 데모 패키징 스크립트 (완전 폐쇄망 대상 PC 전제)

무엇을 만드는가:
  dist-portable/ 아래에 포터블 Node.js + 포터블 Python(lxml·openpyxl 포함) + 서버(dist+src+전체
  node_modules+assets) + 웹 빌드 결과 + 미리 채운 SQLite(기본 시드 + 검증용 데모 프로젝트)를 모아
  run-demo.bat/reset-demo.bat/tools/*.bat와 함께 AutoDocsGen-Demo.zip으로 묶는다.
  대상 PC에는 Chrome 또는 Edge만 있으면 되고, 그 외에는 아무것도 설치할 필요가 없다
  (docs/windows-standalone.md 참고 — 패키징 전제·미정 사항·결정 내역).

전제: 이 스크립트를 실행하는 PC(빌드 머신)는 인터넷이 되어야 한다(Node/Python 런타임,
  pip 패키지를 내려받음). 실제로 데모를 실행할 PC는 인터넷이 필요 없다.

사용법:
  pwsh scripts/package-windows.ps1
  pwsh scripts/package-windows.ps1 -SkipTests        # 서버 테스트(npm test)를 건너뛴다(빠른 재패키징용)
  pwsh scripts/package-windows.ps1 -NodeVersion 24.21.0 -PythonVersion 3.12.7

출력: <repo>/AutoDocsGen-Demo.zip, 작업 폴더 <repo>/dist-portable/ (재실행 시 삭제 후 재생성)
#>
param(
  [string]$NodeVersion = "24.21.0",
  [string]$PythonVersion = "3.12.7",
  [switch]$SkipTests
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $root "dist-portable"
$zipPath = Join-Path $root "AutoDocsGen-Demo.zip"

function Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }

# ---- 0. 서버/웹 설치·빌드·시험 ----
Step "서버 의존성 설치 (better-sqlite3는 --ignore-scripts로: node-gyp 소스 빌드 대신 번들된 prebuild 사용)"
Push-Location (Join-Path $root "server")
if (Test-Path node_modules) { Remove-Item -Recurse -Force node_modules }
npm install --ignore-scripts
if ($LASTEXITCODE -ne 0) { throw "server npm install 실패" }

if (-not $SkipTests) {
  Step "서버 테스트 (npm test) — 실패는 숨기지 않고 그대로 보고한다"
  npm test
  if ($LASTEXITCODE -ne 0) { Write-Warning "서버 테스트 실패가 있었습니다. 위 출력을 확인하세요(패키징은 계속 진행)." }
}

Step "서버 빌드 (tsc)"
npm run build
if ($LASTEXITCODE -ne 0) { throw "서버 빌드 실패" }
Pop-Location

Step "웹 의존성 설치·빌드"
Push-Location (Join-Path $root "web")
if (-not (Test-Path node_modules)) { npm install --no-audit --no-fund }
npm run build
if ($LASTEXITCODE -ne 0) { throw "웹 빌드 실패" }
Pop-Location

# ---- 1. 작업 폴더 준비 ----
Step "작업 폴더 준비: $dest"
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Force $dest | Out-Null

# ---- 2. 포터블 Node.js ----
Step "포터블 Node.js v$NodeVersion 다운로드"
New-Item -ItemType Directory -Force "$dest\node" | Out-Null
$nodeZip = "$dest\node.zip"
Invoke-WebRequest -Uri "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-x64.zip" -OutFile $nodeZip -UseBasicParsing
Expand-Archive -Path $nodeZip -DestinationPath "$dest\node_extracted" -Force
Remove-Item $nodeZip
$inner = Get-ChildItem "$dest\node_extracted" | Select-Object -First 1
Move-Item "$($inner.FullName)\*" "$dest\node"
Remove-Item -Recurse -Force "$dest\node_extracted"

# ---- 3. 포터블 Python (lxml, openpyxl 설치) ----
Step "포터블 Python v$PythonVersion 다운로드 (+ pip, lxml, openpyxl)"
New-Item -ItemType Directory -Force "$dest\python" | Out-Null
$pyZip = "$dest\python.zip"
Invoke-WebRequest -Uri "https://www.python.org/ftp/python/$PythonVersion/python-$PythonVersion-embed-amd64.zip" -OutFile $pyZip -UseBasicParsing
Expand-Archive -Path $pyZip -DestinationPath "$dest\python" -Force
Remove-Item $pyZip
# embeddable 배포본은 기본적으로 site-packages를 안 읽으므로 ._pth에서 "import site"를 켜야 pip가 동작한다.
$pthFile = Get-ChildItem "$dest\python\python3*._pth" | Select-Object -First 1
(Get-Content $pthFile.FullName) -replace '^#\s*import site', 'import site' | Set-Content $pthFile.FullName
Invoke-WebRequest -Uri "https://bootstrap.pypa.io/get-pip.py" -OutFile "$dest\python\get-pip.py" -UseBasicParsing
& "$dest\python\python.exe" "$dest\python\get-pip.py" --no-warn-script-location
& "$dest\python\python.exe" -m pip install --no-warn-script-location lxml openpyxl
Remove-Item "$dest\python\get-pip.py"

# ---- 4. 서버 산출물(전체 node_modules + dist + src + assets + scripts) ----
Step "서버 산출물 복사 (node_modules는 devDependencies 포함 — 완전 폐쇄망에서 ts-node/typescript로 재빌드·재시드 가능하게)"
$srv = "$dest\server"
New-Item -ItemType Directory -Force $srv | Out-Null
Copy-Item (Join-Path $root "server\dist") "$srv\dist" -Recurse
Copy-Item (Join-Path $root "server\src") "$srv\src" -Recurse
Copy-Item (Join-Path $root "server\assets") "$srv\assets" -Recurse
Copy-Item (Join-Path $root "server\scripts") "$srv\scripts" -Recurse
Copy-Item (Join-Path $root "server\node_modules") "$srv\node_modules" -Recurse
Copy-Item (Join-Path $root "server\package.json") "$srv\package.json"
Copy-Item (Join-Path $root "server\package-lock.json") "$srv\package-lock.json"
Copy-Item (Join-Path $root "server\tsconfig.json") "$srv\tsconfig.json"
New-Item -ItemType Directory -Force "$srv\uploads" | Out-Null

Step "웹 빌드 결과 복사"
Copy-Item (Join-Path $root "web\dist") "$dest\web" -Recurse

Step "DB 스키마 복사(참고용)"
New-Item -ItemType Directory -Force "$dest\db" | Out-Null
Copy-Item (Join-Path $root "db\schema.sqlite.sql") "$dest\db\schema.sqlite.sql"
Copy-Item (Join-Path $root "db\schema.sql") "$dest\db\schema.sql"

# ---- 5. SQLite DB: 기본 시드 + 검증용 데모 프로젝트까지 미리 채움 ----
Step "SQLite DB 초기화 + 기본 시드"
$nodeExe = "$dest\node\node.exe"
$sqlitePath = "$srv\autodocsgen.sqlite3"
& $nodeExe "$srv\scripts\init_sqlite.js" $sqlitePath
if ($LASTEXITCODE -ne 0) { throw "SQLite 초기화 실패" }
$env:DB_DRIVER = "sqlite"; $env:SQLITE_PATH = $sqlitePath
& $nodeExe "$srv\dist\seed.js"
if ($LASTEXITCODE -ne 0) { throw "기본 시드 실패" }

Step "검증용 데모 프로젝트 시드 (seed:demo, 임시 서버를 띄워서 API로 채움)"
$seedPort = 39123
$env:PORT = $seedPort; $env:JWT_SECRET = "package-build-temp"; $env:WEB_DIST_DIR = ""
$proc = Start-Process -FilePath $nodeExe -ArgumentList "$srv\dist\app.js" -WorkingDirectory $srv -PassThru `
  -RedirectStandardOutput "$dest\_seed_server.log" -RedirectStandardError "$dest\_seed_server.err"
Start-Sleep -Seconds 2
try {
  $env:API_BASE = "http://localhost:$seedPort"
  & $nodeExe "$srv\node_modules\ts-node\dist\bin.js" --transpile-only "$srv\scripts\seed_demo_project.ts"
  if ($LASTEXITCODE -ne 0) { throw "seed:demo 실패" }
} finally {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  Remove-Item "$dest\_seed_server.log", "$dest\_seed_server.err" -ErrorAction SilentlyContinue
}
Remove-Item "$srv\autodocsgen.sqlite3-wal", "$srv\autodocsgen.sqlite3-shm" -ErrorAction SilentlyContinue
Copy-Item $sqlitePath "$srv\autodocsgen.seed.sqlite3"

# ---- 6. 실행 스크립트(run-demo.bat 등)·README는 저장소에 보관된 템플릿을 그대로 복사 ----
# .bat 파일은 반드시 순수 ASCII로 유지한다 — 한글 바이트가 섞이면 일부 Windows 환경에서 cmd.exe
# 배치 파서 자체가 깨진다(디버깅 경위는 docs/windows-standalone.md 참고). 모든 한글 안내 문구는
# messages.js(노드가 출력)를 거치고, .bat는 ASCII 인자만 넘긴다.
Step "실행 스크립트·README 복사"
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\run-demo.bat") "$dest\run-demo.bat"
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\reset-demo.bat") "$dest\reset-demo.bat"
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\messages.js") "$dest\messages.js"
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\gen-secret.js") "$dest\gen-secret.js"
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\README.txt") "$dest\README.txt"
New-Item -ItemType Directory -Force "$dest\tools" | Out-Null
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\tools\smoke-test.bat") "$dest\tools\smoke-test.bat"
Copy-Item (Join-Path $PSScriptRoot "windows-demo-templates\tools\rebuild.bat") "$dest\tools\rebuild.bat"

foreach ($batFile in @("$dest\run-demo.bat", "$dest\reset-demo.bat", "$dest\tools\smoke-test.bat", "$dest\tools\rebuild.bat")) {
  $nonAscii = [System.IO.File]::ReadAllBytes($batFile) | Where-Object { $_ -gt 127 }
  if ($nonAscii.Count -gt 0) { throw "$batFile 에 비-ASCII 바이트가 있습니다($($nonAscii.Count)개) — cmd.exe 파싱이 깨질 수 있어 중단합니다." }
}

# ---- 7. 검증: 포터블 Node로 better-sqlite3 로드, 서버 기동, health 확인 ----
Step "검증: 포터블 런타임으로 better-sqlite3 로드"
& $nodeExe -e "const D=require('$($srv -replace '\\','/')/node_modules/better-sqlite3'); new D(':memory:').prepare('select 1').get(); console.log('better-sqlite3 OK')"
if ($LASTEXITCODE -ne 0) { throw "better-sqlite3가 포터블 Node에서 로드되지 않습니다" }

Step "검증: 패키지 그대로 기동해 /health 확인"
$verifyPort = 39124
$env:PORT = $verifyPort; $env:WEB_DIST_DIR = "$dest\web"; $env:DB_DRIVER = "sqlite"; $env:SQLITE_PATH = $sqlitePath
$env:CORS_ORIGIN = "http://localhost:$verifyPort"
$env:JWT_SECRET = & $nodeExe -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
$vproc = Start-Process -FilePath $nodeExe -ArgumentList "$srv\dist\app.js" -WorkingDirectory $dest -PassThru `
  -RedirectStandardOutput "$dest\_verify.log" -RedirectStandardError "$dest\_verify.err"
Start-Sleep -Seconds 2
try {
  $health = Invoke-RestMethod "http://localhost:$verifyPort/health"
  if ($health.status -ne "ok") { throw "health 응답 이상: $($health | ConvertTo-Json)" }
  Write-Host "health OK" -ForegroundColor Green
} finally {
  Stop-Process -Id $vproc.Id -Force -ErrorAction SilentlyContinue
  Remove-Item "$dest\_verify.log", "$dest\_verify.err" -ErrorAction SilentlyContinue
}

# 위 검증은 node.exe를 직접 띄워서 서버 코드만 확인한다 — run-demo.bat 자체(배치 파싱, chcp,
# JWT_SECRET 생성, 메시지 출력)는 거치지 않으므로 별도로 실제 run-demo.bat을 실행해 확인한다.
Step "검증: run-demo.bat을 실제로 실행해 끝까지(배너+health) 확인"
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $nodeExe } | Stop-Process -Force -ErrorAction SilentlyContinue
$batLog = "$dest\_batverify.log"
$bproc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c", "`"$dest\run-demo.bat`"" -WorkingDirectory $dest -PassThru `
  -RedirectStandardOutput $batLog -RedirectStandardError "$dest\_batverify.err"
try {
  Start-Sleep -Seconds 5
  $health2 = Invoke-RestMethod "http://localhost:3001/health" -TimeoutSec 5
  if ($health2.status -ne "ok") { throw "run-demo.bat 기동 후 health 응답 이상" }
  $log = Get-Content $batLog -Raw
  if ($log -notmatch "AutoDocsGen 데모를 시작합니다") { throw "run-demo.bat 배너 출력이 깨졌거나 없습니다:`n$log" }
  if ($log -match "not recognized|EADDRINUSE|JWT_SECRET이 없어") { throw "run-demo.bat 출력에 오류 징후가 있습니다:`n$log" }
  Write-Host "run-demo.bat 실제 실행 확인 OK" -ForegroundColor Green
} finally {
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $nodeExe } | Stop-Process -Force -ErrorAction SilentlyContinue
  Stop-Process -Id $bproc.Id -Force -ErrorAction SilentlyContinue
  Remove-Item "$dest\_batverify.log", "$dest\_batverify.err" -ErrorAction SilentlyContinue
}
Remove-Item "$srv\autodocsgen.sqlite3-wal", "$srv\autodocsgen.sqlite3-shm" -ErrorAction SilentlyContinue
Copy-Item $sqlitePath "$srv\autodocsgen.seed.sqlite3" -Force

# ---- 8. 압축 ----
Step "압축: $zipPath"
if (Test-Path $zipPath) { Remove-Item $zipPath }
Compress-Archive -Path "$dest\*" -DestinationPath $zipPath -CompressionLevel Optimal
$sizeMB = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
Write-Host "`n완료: $zipPath ($sizeMB MB)" -ForegroundColor Green
Write-Host "대상 PC에서: 압축을 풀고 run-demo.bat 더블클릭. 로그인 dev@autodocsgen.local / dev1234"
