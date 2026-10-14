# Windows(PowerShell)용 로컬 실행 스크립트 — run-dev.sh 대응 (웹 빌드 결과를 서버가 함께 서빙)
#   .\run-dev.ps1                     PostgreSQL (server\.env의 DATABASE_URL)
#   $env:DB="sqlite"; .\run-dev.ps1   SQLite (server\autodocsgen.sqlite3, 별도 설치 불필요)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# 콘솔 코드페이지가 UTF-8이 아니면(한국어 Windows 기본값은 CP949) node의 한글 출력이 깨지므로 맞춰 준다.
try {
  chcp 65001 > $null
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

$Port = if ($env:PORT) { $env:PORT } else { "3001" }
$env:WEB_DIST_DIR = Join-Path $PSScriptRoot "web\dist"
$env:PORT = $Port
if (-not $env:JWT_SECRET) { $env:JWT_SECRET = "autodocsgen-local-dev" }
$env:CORS_ORIGIN = "http://localhost:$Port"

$Db = if ($env:DB) { $env:DB } else { "pg" }
if ($Db -eq "sqlite") {
  $env:DB_DRIVER = "sqlite"
  $sqlitePath = Join-Path $PSScriptRoot "server\autodocsgen.sqlite3"
  $env:SQLITE_PATH = $sqlitePath
  if (-not (Test-Path $sqlitePath)) {
    Write-Host "SQLite DB 초기화..."
    Push-Location server
    node scripts\init_sqlite.js
    npm run seed
    Pop-Location
  }
} else {
  Remove-Item Env:\DB_DRIVER -ErrorAction SilentlyContinue
  $pgReady = $false
  if (Get-Command pg_isready -ErrorAction SilentlyContinue) {
    pg_isready -q | Out-Null
    $pgReady = ($LASTEXITCODE -eq 0)
  } else {
    # pg_isready(PostgreSQL 클라이언트 도구)가 없으면 포트가 열려 있는지로만 간단히 확인한다.
    $pgReady = [bool](Test-NetConnection -ComputerName localhost -Port 5432 -InformationLevel Quiet -WarningAction SilentlyContinue)
  }
  if (-not $pgReady) {
    Write-Host "PostgreSQL이 실행 중이 아닙니다(또는 5432 포트를 확인할 수 없습니다)."
    exit 1
  }
}

Write-Host "AutoDocsGen: http://localhost:$Port [$Db]  (dev@autodocsgen.local / dev1234)"
Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile", "-Command", "Start-Sleep -Seconds 2; Start-Process 'http://localhost:$Port'"

Set-Location server
node dist\app.js
