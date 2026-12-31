; Exercises most of the syntax the grammar knows. It is for trying out an editor
; extension, and the files it lists do not exist.

#define MyAppName "Sample App"
#define MyAppVersion "1.2.0"
#define Quote(str S) "'" + S + "'"

#ifndef Arch
  #define Arch "x64compatible"
#endif

[Setup]
AppId={{6E6A6F0B-0000-4000-8000-000000000000}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
DefaultDirName={autopf}\{#MyAppName}
ArchitecturesAllowed={#Arch}
WizardStyle=modern
SolidCompression=yes

[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"

[CustomMessages]
en.InstallCount=Installed %1 times on %2.

[Tasks]
Name: desktopicon; Description: "{cm:CreateDesktopIcon}"; Flags: unchecked

[Files]
Source: "bin\*.exe"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs; \
  Check: IsSupported('10.0') and not IsPortable

[Registry]
Root: HKA; Subkey: "Software\{#MyAppName}"; ValueType: dword; ValueName: "Installed"; ValueData: $1

[Run]
Filename: "{app}\sample.exe"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, '&', '&&')}}"; Flags: nowait postinstall

[Code]
const
  RetryLimit = 3;

type
  TInstallMode = (imNormal, imPortable);

var
  Mode: TInstallMode;

function GetTickCount: DWORD;
  external 'GetTickCount@kernel32.dll stdcall';

{ Called from the Check parameter in [Files]. }
function IsPortable: Boolean;
begin
  Result := Mode = imPortable;
end;

function IsSupported(const MinVersion: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to RetryLimit do begin
    try
      Log('It''s attempt ' + IntToStr(I) + #13#10 + ExpandConstant('{app}'));
      Result := GetTickCount > 0;
    except
      Log({#Quote(MyAppName)} + ': ' + GetExceptionMessage);
    end;
    if Result then
      Break
    else
      Sleep(100);
  end;
end;

<event('InitializeWizard')>
procedure SetDefaults;
begin
  case ExpandConstant('{param:mode|normal}') of
    'portable': Mode := imPortable;
  else
    Mode := imNormal;
  end;
end;
