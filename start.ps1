# 한 번에 실행 (Windows/PowerShell용 — start.sh 대응): 필요하면 의존성 설치·빌드를 하고 서버를 띄운다.
#   .\start.ps1                      PostgreSQL(server\.env의 DATABASE_URL)로 실행
#   $env:DB="sqlite"; .\start.ps1    SQLite로 실행(별도 설치 불필요)
#   .\start.ps1 -Rebuild             소스가 바뀌지 않았어도 다시 빌드
#   $env:PORT="3005"; .\start.ps1    다른 포트
param([switch]$Rebuild)
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

# 콘솔 코드페이지가 UTF-8이 아니면(한국어 Windows 기본값은 CP949) npm/node의 한글 출력이 깨지므로 맞춰 준다.
try {
  chcp 65001 > $null
  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
  $OutputEncoding = [System.Text.Encoding]::UTF8
} catch {}

foreach ($dir in @("server", "web")) {
  if (-not (Test-Path "$dir\node_modules")) {
    Write-Host "[$dir] 의존성 설치..."
    Push-Location $dir
    npm install --no-audit --no-fund
    Pop-Location
  }
}

# $Out이 없거나, $Sources 아래 파일 중 $Out보다 새로 바뀐 것이 있으면(또는 -Rebuild면) 다시 빌드해야 한다.
function Test-NeedsBuild {
  param([string]$Dir, [string]$Out, [string[]]$Sources)
  if ($Rebuild) { return $true }
  $outPath = Join-Path $Dir $Out
  if (-not (Test-Path $outPath)) { return $true }
  $outTime = (Get-Item $outPath).LastWriteTime
  foreach ($src in $Sources) {
    $srcPath = Join-Path $Dir $src
    if (-not (Test-Path $srcPath)) { continue }
    $newer = Get-ChildItem $srcPath -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.LastWriteTime -gt $outTime } | Select-Object -First 1
    if ($newer) { return $true }
  }
  return $false
}

if (Test-NeedsBuild -Dir "server" -Out "dist\app.js" -Sources @("src", "package.json")) {
  Write-Host "[server] 빌드..."
  Push-Location server; npm run build; Pop-Location
}
if (Test-NeedsBuild -Dir "web" -Out "dist\index.html" -Sources @("src", "public", "index.html", "package.json")) {
  Write-Host "[web] 빌드..."
  Push-Location web; npm run build; Pop-Location
}

$Port = if ($env:PORT) { $env:PORT } else { "3001" }

# Get-NetTCPConnection(CIM 기반)은 실행 환경에 따라 보이지 않을 때가 있어, 실제로 TCP 연결을 시도해 확인한다.
function Test-PortOpen {
  param([int]$Port)
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $task = $client.ConnectAsync("127.0.0.1", $Port)
    $ok = $task.Wait(500) -and $client.Connected
    $client.Close()
    return $ok
  } catch { return $false }
}

if (Test-PortOpen -Port $Port) {
  Write-Host "이미 포트 $Port 에서 실행 중입니다: http://localhost:$Port"
  Write-Host "다시 시작하려면 그 프로세스를 끄고 실행하세요(작업 관리자 또는 'Get-NetTCPConnection -LocalPort $Port -State Listen | Select OwningProcess')."
  exit 0
}

& "$PSScriptRoot\run-dev.ps1"
