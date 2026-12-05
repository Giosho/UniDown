; ==================================================
; UniDown - small web installer (hosted on the website)
; The app itself is ~1 MB. Missing pieces are downloaded:
;   - .NET 8 Desktop Runtime: here, pinned and SHA-256 verified
;   - yt-dlp / ffmpeg / aria2c: by UniDown itself on first launch
; Build the app first:
;   dotnet publish UniDown.csproj -c Release -r win-x64 --self-contained false -p:SlimTools=true -o bin\slim-publish
; ==================================================

#define MyAppName "UniDown"
#define MyAppVersion "1.1.0"
#define MyAppPublisher "Giosho"
#define MyAppExeName "UniDown.exe"
#define MyMutexName "UniDownMutex"
#define PublishDir "bin\slim-publish"

[Setup]
AppId={{9C6E8F6D-6E9B-4F67-A7C7-0000UNIDOWN1}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName=UniDown {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\UniDown
DefaultGroupName=UniDown
OutputDir=Installer-web
OutputBaseFilename=UniDown-Setup
SetupIconFile=Assets\UniDownDesc.ico
UninstallDisplayIcon={app}\{#MyAppExeName}
PrivilegesRequired=admin
Compression=lzma2/ultra
SolidCompression=yes
DisableProgramGroupPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
AppMutex={#MyMutexName}

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"
Name: "bulgarian"; MessagesFile: "compiler:Languages\Bulgarian.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#PublishDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion; Excludes: "*.pdb"

; UniDown downloads and updates yt-dlp / ffmpeg / aria2c by itself while running as a normal user.
[Dirs]
Name: "{app}\Tools"; Permissions: users-modify

[Icons]
Name: "{group}\UniDown"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall UniDown"; Filename: "{uninstallexe}"
Name: "{autodesktop}\UniDown"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

#include "DotNet8Runtime.iss"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch UniDown"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
