; ==================================================
; Shared by UniDown-Web.iss and UniPlayer.iss: installs the .NET 8 Desktop Runtime
; (pinned and SHA-256 verified) when it is missing. The including script must
; #define MyMutexName and include this file before its own [Run] section.
; ==================================================

#define RuntimeUrl "https://builds.dotnet.microsoft.com/dotnet/WindowsDesktop/8.0.32/windowsdesktop-runtime-8.0.32-win-x64.exe"
#define RuntimeSha256 "0F45815F9F032095910AF092405C9C6D3844B7FE57252F854D65ED9379B45598"

[Run]
Filename: "{tmp}\windowsdesktop-runtime.exe"; Parameters: "/install /quiet /norestart"; \
  StatusMsg: "Installing .NET 8 Desktop Runtime..."; Flags: waituntilterminated; Check: RuntimeMissing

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
  // Setup's own name: holding the app's name would make UniPlayer, launched at the end, think it's already running.
  CreateMutex('{#MyMutexName}Setup');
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
