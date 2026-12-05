; ==================================================
; UniPlayer installer
; The app is small. Missing pieces are downloaded:
;   - .NET 8 Desktop Runtime: here, pinned and SHA-256 verified (shared with UniDown)
;   - yt-dlp / ffmpeg: by UniPlayer itself, the first time you search or save
; Build the app first:
;   dotnet publish UniPlayer.csproj -c Release -r win-x64 --self-contained false -o bin\publish
; ==================================================

#define MyAppName "UniPlayer"
#define MyAppVersion "0.1.0"
#define MyAppPublisher "Giosho"
#define MyAppExeName "UniPlayer.exe"
#define MyMutexName "UniPlayerMutex"
#define PublishDir "bin\publish"

[Setup]
AppId={{2C8F6471-F518-4D13-955C-46BA8E7CBDE7}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName=UniPlayer {#MyAppVersion}
AppPublisher={#MyAppPublisher}
DefaultDirName={autopf}\UniPlayer
DefaultGroupName=UniPlayer
OutputDir=Installer
OutputBaseFilename=UniPlayer-Setup
SetupIconFile=..\UniDown\Assets\UniDownDesc.ico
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

; UniPlayer downloads and updates yt-dlp / ffmpeg by itself while running as a normal user.
[Dirs]
Name: "{app}\Tools"; Permissions: users-modify

[Icons]
Name: "{group}\UniPlayer"; Filename: "{app}\{#MyAppExeName}"
Name: "{group}\Uninstall UniPlayer"; Filename: "{uninstallexe}"
Name: "{autodesktop}\UniPlayer"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon

#include "..\UniDown\DotNet8Runtime.iss"

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch UniPlayer"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"
