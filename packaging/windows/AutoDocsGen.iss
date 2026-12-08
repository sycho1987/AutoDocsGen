; AutoDocsGen Windows 설치 스크립트(Inno Setup 6).
; build.mjs가 /DAppVersion=… /DStageDir=… 로 컴파일한다. 직접 컴파일할 때도 두 값을 넘긴다.
; - 현재 사용자만 설치(관리자 권한 불필요): %LOCALAPPDATA%\Programs\AutoDocsGen
; - 데이터(DB·업로드·설정·로그)는 %LOCALAPPDATA%\AutoDocsGen에 두고, 제거·업데이트해도 지우지 않는다.

#ifndef AppVersion
  #define AppVersion "0.0.0.0"
#endif
#ifndef StageDir
  #error StageDir를 지정하세요(/DStageDir=packaging\windows\out\stage\app)
#endif
#define AppName "AutoDocsGen"
#define NodeExe "{app}\node\node.exe"
#define Launcher "{app}\launcher\launcher.js"
; 아이콘: 국방과학연구소 엠블럼(packaging/windows/make_icon.py가 만든 assets/AutoDocsGen.ico, build.mjs가 스테이징 맨 위에 둔다)
#define AppIcon "{app}\AutoDocsGen.ico"

[Setup]
; AppId는 바꾸지 않는다(업데이트·제거가 같은 프로그램으로 인식하는 기준).
AppId={{6F3C2A51-8E0B-4C7A-9B6E-3D2A9C1F7E44}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=AutoDocsGen
VersionInfoVersion={#AppVersion}
DefaultDirName={localappdata}\Programs\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=AutoDocsGen-Setup-{#AppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName={#AppName}
SetupIconFile={#StageDir}\AutoDocsGen.ico
UninstallDisplayIcon={#AppIcon}
; 실행 중인 서버는 [Code]에서 런처로 끈다.
CloseApplications=no

[Languages]
#if FileExists(CompilerPath + "Languages\Korean.isl")
Name: "korean"; MessagesFile: "compiler:Languages\Korean.isl"
#else
Name: "english"; MessagesFile: "compiler:Default.isl"
#endif

[Tasks]
Name: "desktopicon"; Description: "바탕 화면에 바로가기 만들기"; GroupDescription: "추가 작업:"

[Files]
Source: "{#StageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

; 이전 버전의 파일이 남지 않도록 프로그램 폴더의 서버·웹·데모는 설치 전에 지운다(사용자 데이터는 다른 폴더라 영향 없음).
[InstallDelete]
Type: filesandordirs; Name: "{app}\server"
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\demo"

[Icons]
Name: "{group}\AutoDocsGen 시작"; Filename: "{#NodeExe}"; Parameters: """{#Launcher}"" start"; WorkingDir: "{app}"; IconFilename: "{#AppIcon}"; Flags: runminimized; Comment: "서버를 띄우고 브라우저를 엽니다"
Name: "{group}\AutoDocsGen 종료"; Filename: "{#NodeExe}"; Parameters: """{#Launcher}"" stop"; WorkingDir: "{app}"; IconFilename: "{#AppIcon}"; Flags: runminimized
Name: "{group}\데모 데이터로 되돌리기"; Filename: "{#NodeExe}"; Parameters: """{#Launcher}"" reset-demo"; WorkingDir: "{app}"; IconFilename: "{#AppIcon}"; Comment: "지금 데이터를 backup 폴더로 옮기고 설치 때의 데모 데이터로 되돌립니다"
Name: "{group}\데이터 폴더 열기"; Filename: "{localappdata}\{#AppName}"
Name: "{group}\AutoDocsGen 제거"; Filename: "{uninstallexe}"
Name: "{userdesktop}\AutoDocsGen"; Filename: "{#NodeExe}"; Parameters: """{#Launcher}"" start"; WorkingDir: "{app}"; IconFilename: "{#AppIcon}"; Flags: runminimized; Tasks: desktopicon

[Run]
Filename: "{#NodeExe}"; Parameters: """{#Launcher}"" start"; WorkingDir: "{app}"; Description: "AutoDocsGen 실행(처음 로그인: dev@autodocsgen.local / dev1234 — 로그인 후 비밀번호를 바꾸세요)"; Flags: postinstall nowait skipifsilent runminimized

[UninstallRun]
Filename: "{#NodeExe}"; Parameters: """{#Launcher}"" stop"; WorkingDir: "{app}"; Flags: runhidden; RunOnceId: "StopServer"

[Code]
// 업데이트할 때 이전 버전 서버가 떠 있으면 파일을 바꿀 수 없으므로 먼저 끈다.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
  OldNode, OldLauncher: String;
begin
  OldNode := ExpandConstant('{app}\node\node.exe');
  OldLauncher := ExpandConstant('{app}\launcher\launcher.js');
  if FileExists(OldNode) and FileExists(OldLauncher) then
    Exec(OldNode, '"' + OldLauncher + '" stop', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Result := '';
end;
