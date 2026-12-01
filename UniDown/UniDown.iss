; ==================================================
; UniDown Installer
; ==================================================

#define MyAppName "UniDown"
#define MyAppVersion "1.1.0"
#define MyAppPublisher "Giosho"
#define MyAppExeName "UniDown.exe"
#define MyMutexName "UniDownMutex"
#define PublishDir "bin\Release\net8.0-windows\win-x64\publish"

[Setup]
AppId={{9C6E8F6D-6E9B-4F67-A7C7-0000UNIDOWN1}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName=UniDown {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\UniDown
DefaultGroupName=UniDown
OutputDir=Installer
OutputBaseFilename=UniDown-Setup
SetupIconFile=Assets\UniDownDesc.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
PrivilegesRequired=admin
Compression=lzma2
SolidCompression=yes
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "bulgarian"; MessagesFile: "compiler:Languages\Bulgarian.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

; The publish is self-contained (.NET runtime included), so nothing else needs installing.
; Its Tools folder ships yt-dlp / ffmpeg / aria2c.
[Files]
Source: "{#PublishDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

; UniDown updates yt-dlp by itself while running as a normal user, so Tools must be writable.
[Dirs]
Name: "{app}\Tools"; Permissions: users-modify

[Icons]
Name: "{group}\UniDown"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall UniDown"; Filename: "{uninstallexe}"
Name: "{autodesktop}\UniDown"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch UniDown"; Flags: nowait postinstall skipifsilent

; Also removes yt-dlp builds the auto-updater dropped in after install.
[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
function InitializeSetup(): Boolean;
begin
  CreateMutex('UniDownMutex');
  Result := True;
end;
