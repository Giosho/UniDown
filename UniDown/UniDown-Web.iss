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

#define RuntimeUrl "https://builds.dotnet.microsoft.com/dotnet/WindowsDesktop/8.0.32/windowsdesktop-runtime-8.0.32-win-x64.exe"
#define RuntimeSha256 "0F45815F9F032095910AF092405C9C6D3844B7FE57252F854D65ED9379B45598"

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

[Run]
Filename: "{tmp}\windowsdesktop-runtime.exe"; Parameters: "/install /quiet /norestart"; \
  StatusMsg: "Installing .NET 8 Desktop Runtime..."; Flags: waituntilterminated; Check: RuntimeMissing
Filename: "{app}\{#MyAppExeName}"; Description: "Launch UniDown"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: filesandordirs; Name: "{app}"

[Code]
var
  DownloadPage: TDownloadWizardPage;

function IsRuntime8Installed(): Boolean;
var
  Names: TArrayOfString;
  I: Integer;
begin
  Result := False;
  if RegGetValueNames(HKLM64,
       'SOFTWARE\dotnet\Setup\InstalledVersions\x64\sharedfx\Microsoft.WindowsDesktop.App', Names) then
    for I := 0 to GetArrayLength(Names) - 1 do
      if Copy(Names[I], 1, 2) = '8.' then
      begin
        Result := True;
        Exit;
      end;
end;

function RuntimeMissing(): Boolean;
begin
  Result := not IsRuntime8Installed();
end;

function InitializeSetup(): Boolean;
begin
  CreateMutex('{#MyMutexName}');
  Result := True;
end;

procedure InitializeWizard();
begin
  DownloadPage := CreateDownloadPage(SetupMessage(msgWizardPreparing), SetupMessage(msgPreparingDesc), nil);
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if (CurPageID = wpReady) and RuntimeMissing() then
  begin
    DownloadPage.Clear;
    DownloadPage.Add('{#RuntimeUrl}', 'windowsdesktop-runtime.exe', '{#RuntimeSha256}');
    DownloadPage.Show;
    try
      try
        DownloadPage.Download;
      except
        if DownloadPage.AbortedByUser then
          Log('Runtime download aborted by user.')
        else
          SuppressibleMsgBox(
            'Could not download the .NET 8 Desktop Runtime:' + #13#10 + GetExceptionMessage + #13#10#13#10 +
            'Check your internet connection and run the installer again.',
            mbCriticalError, MB_OK, IDOK);
        Result := False;
      end;
    finally
      DownloadPage.Hide;
    end;
  end;
end;
