/** Templates in the snippet syntax of the language server protocol. */
export interface Snippet {
  label: string;
  /** What the user types to find it. */
  filter: string;
  description: string;
  body: string;
}

const snippet = (label: string, description: string, ...lines: string[]): Snippet =>
  ({ label, filter: label, description, body: lines.join('\n') });

/** Offered at the start of a line outside [Code]. */
export const SECTION_SNIPPETS: readonly Snippet[] = [
  {
    label: 'new script', filter: 'new script', description: 'A complete script for a simple application',
    body: [
      '#define MyAppName "${1:My Program}"',
      '#define MyAppVersion "${2:1.0.0}"',
      '#define MyAppPublisher "${3:My Company}"',
      '#define MyAppExeName "${4:MyProg.exe}"',
      '',
      '[Setup]',
      '; Generate a new AppId for each application. Keep it the same for all its versions.',
      'AppId={{${5:00000000-0000-0000-0000-000000000000\\}}',
      'AppName={#MyAppName\\}',
      'AppVersion={#MyAppVersion\\}',
      'AppPublisher={#MyAppPublisher\\}',
      'DefaultDirName={autopf\\}\\\\{#MyAppName\\}',
      'DefaultGroupName={#MyAppName\\}',
      'UninstallDisplayIcon={app\\}\\\\{#MyAppExeName\\}',
      'OutputBaseFilename=${6:setup}',
      'SolidCompression=yes',
      'WizardStyle=modern',
      '',
      '[Languages]',
      'Name: "english"; MessagesFile: "compiler:Default.isl"',
      '',
      '[Tasks]',
      'Name: "desktopicon"; Description: "{cm:CreateDesktopIcon\\}"; GroupDescription: "{cm:AdditionalIcons\\}"; Flags: unchecked',
      '',
      '[Files]',
      'Source: "${7:bin}\\\\*"; DestDir: "{app\\}"; Flags: ignoreversion recursesubdirs createallsubdirs',
      '',
      '[Icons]',
      'Name: "{group\\}\\\\{#MyAppName\\}"; Filename: "{app\\}\\\\{#MyAppExeName\\}"',
      'Name: "{autodesktop\\}\\\\{#MyAppName\\}"; Filename: "{app\\}\\\\{#MyAppExeName\\}"; Tasks: desktopicon',
      '',
      '[Run]',
      'Filename: "{app\\}\\\\{#MyAppExeName\\}"; Description: "{cm:LaunchProgram,{#StringChange(MyAppName, \'&\', \'&&\')\\}\\}"; Flags: nowait postinstall skipifsilent',
      '$0',
    ].join('\n'),
  },
];

/** Whole entries, by section. */
export const ENTRY_SNIPPETS: Readonly<Record<string, readonly Snippet[]>> = {
  files: [
    snippet('file entry', 'Install one file', 'Source: "${1:MyProg.exe}"; DestDir: "{app\\}"; Flags: ignoreversion$0'),
    snippet('folder entry', 'Install a folder and everything in it',
      'Source: "${1:bin}\\\\*"; DestDir: "{app\\}"; Flags: ignoreversion recursesubdirs createallsubdirs$0'),
  ],
  dirs: [snippet('dir entry', 'Create a folder', 'Name: "{app\\}\\\\${1:data}"$0')],
  icons: [
    snippet('start menu entry', 'Shortcut in the Start menu', 'Name: "{autoprograms\\}\\\\${1:My Program}"; Filename: "{app\\}\\\\${2:MyProg.exe}"$0'),
    snippet('desktop entry', 'Shortcut on the desktop', 'Name: "{autodesktop\\}\\\\${1:My Program}"; Filename: "{app\\}\\\\${2:MyProg.exe}"; Tasks: ${3:desktopicon}$0'),
  ],
  tasks: [snippet('task entry', 'Choice on the Select Additional Tasks page',
    'Name: "${1:desktopicon}"; Description: "${2:{cm:CreateDesktopIcon\\}}"; GroupDescription: "${3:{cm:AdditionalIcons\\}}"$0')],
  components: [snippet('component entry', 'Component the user can select', 'Name: "${1:main}"; Description: "${2:Main files}"; Types: ${3:full compact custom}$0')],
  types: [snippet('type entry', 'Setup type', 'Name: "${1:full}"; Description: "${2:Full installation}"$0')],
  languages: [snippet('language entry', 'Language of the installer', 'Name: "${1:english}"; MessagesFile: "compiler:${2:Default.isl}"$0')],
  registry: [
    snippet('string value entry', 'Registry value of type string',
      'Root: ${1:HKA}; Subkey: "Software\\\\${2:My Company}"; ValueType: string; ValueName: "${3:InstallPath}"; ValueData: "${4:{app\\}}"; Flags: ${5:uninsdeletevalue}$0'),
    snippet('dword value entry', 'Registry value of type dword',
      'Root: ${1:HKA}; Subkey: "Software\\\\${2:My Company}"; ValueType: dword; ValueName: "${3:Installed}"; ValueData: ${4:1}; Flags: ${5:uninsdeletevalue}$0'),
  ],
  ini: [snippet('ini entry', 'Value in an INI file', 'Filename: "{app\\}\\\\${1:MyProg.ini}"; Section: "${2:Settings}"; Key: "${3:Key}"; String: "${4:Value}"$0')],
  run: [
    snippet('launch entry', 'Offer to start the program when Setup is done',
      'Filename: "{app\\}\\\\${1:MyProg.exe}"; Description: "{cm:LaunchProgram,${2:My Program}\\}"; Flags: nowait postinstall skipifsilent$0'),
    snippet('command entry', 'Run a command during installation',
      'Filename: "${1:{cmd\\}}"; Parameters: "${2:/C echo}"; StatusMsg: "${3:Working...}"; Flags: runhidden$0'),
  ],
  uninstallrun: [snippet('command entry', 'Run a command during uninstallation',
    'Filename: "{app\\}\\\\${1:MyProg.exe}"; Parameters: "${2:/cleanup}"; RunOnceId: "${3:Cleanup}"; Flags: runhidden$0')],
  installdelete: [snippet('delete entry', 'Delete files before installation', 'Type: ${1:files}; Name: "{app\\}\\\\${2:old.dll}"$0')],
  uninstalldelete: [snippet('delete entry', 'Delete files during uninstallation', 'Type: ${1:filesandordirs}; Name: "{app\\}\\\\${2:logs}"$0')],
};

/** Offered between routines in [Code]. */
export const DECLARATION_SNIPPETS: readonly Snippet[] = [
  snippet('function', 'Function', 'function ${1:Name}(${2:const Value: String}): ${3:Boolean};', 'begin', '  ${0:Result := True;}', 'end;'),
  snippet('procedure', 'Procedure', 'procedure ${1:Name}(${2:const Value: String});', 'begin', '  $0', 'end;'),
  snippet('external', 'Function in a DLL',
    'function ${1:Name}(${2:hWnd: HWND}): ${3:Integer};', "  external '${4:$1@${5:user32.dll} stdcall}';", '$0'),
];

/** Offered at the start of a statement in [Code]. */
export const STATEMENT_SNIPPETS: readonly Snippet[] = [
  snippet('begin', 'Block', 'begin', '  $0', 'end;'),
  snippet('if', 'If', 'if ${1:Condition} then', 'begin', '  $0', 'end;'),
  snippet('ifelse', 'If and else', 'if ${1:Condition} then', 'begin', '  $2', 'end', 'else', 'begin', '  $0', 'end;'),
  snippet('for', 'Counting loop', 'for ${1:I} := ${2:0} to ${3:Count - 1} do', 'begin', '  $0', 'end;'),
  snippet('while', 'While loop', 'while ${1:Condition} do', 'begin', '  $0', 'end;'),
  snippet('repeat', 'Repeat loop', 'repeat', '  $0', 'until ${1:Condition};'),
  snippet('case', 'Case', 'case ${1:Value} of', '  ${2:1}: $0;', 'end;'),
  snippet('tryexcept', 'Handle an exception', 'try', '  $1', 'except', '  ${0:Log(GetExceptionMessage);}', 'end;'),
  snippet('tryfinally', 'Always clean up', 'try', '  $1', 'finally', '  $0', 'end;'),
];

/** Directives that need more than their name. */
export const PREPROCESSOR_SNIPPETS: Readonly<Record<string, string>> = {
  define: 'define ${1:Name} ${0:"Value"}',
  include: 'include "${1:file.iss}"$0',
  if: 'if ${1:Condition}\n  $0\n#endif',
  ifdef: 'ifdef ${1:Name}\n  $0\n#endif',
  ifndef: 'ifndef ${1:Name}\n  $0\n#endif',
  ifexist: 'ifexist "${1:file}"\n  $0\n#endif',
  ifnexist: 'ifnexist "${1:file}"\n  $0\n#endif',
  sub: 'sub ${1:Name}\n  $0\n#endsub',
  error: 'error ${0:Message}',
};
