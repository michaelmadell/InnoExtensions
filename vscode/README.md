# Inno Setup Support for VS Code

Language support for Inno Setup scripts (`.iss`) and message files (`.isl`).

- **Highlighting** for all three languages in a script: sections, Pascal Script in `[Code]`, and preprocessor code such as `#define` and `{#MyAppName}`.
- **Completion, snippets, hover help, signature help, go to definition, find references, the outline and folding**, from the language server in this repository.
- **Problems while you type**, such as unknown directives, parameters and flags.
- **Editing**: comment toggling uses `;` in sections and `//` in `[Code]`. Pascal blocks and entries continued with `\` are indented as you type.
- **Compiling** with the Inno Setup command-line compiler. Errors appear in the Problems panel.

If you have another Inno Setup extension, disable it while you use this one. Both would handle the same files.

## Compile a script

Run **Inno Setup: Compile Script** from the command palette, press `Ctrl+F9`, or use the play button in the editor's title bar. Changed scripts are saved first. **Run Build Task** (`Ctrl+Shift+B`) offers the open script too.

The compiler, `ISCC.exe`, comes with Inno Setup. The extension looks for it on the `PATH` and in the usual installation folders of versions 7, 6 and 5.

To pass arguments to the compiler, add a task to `.vscode/tasks.json`:

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "type": "innosetup",
      "label": "Build installer",
      "script": "setup/main.iss",
      "args": ["/DMyAppVersion=1.2.0", "/Qp"],
      "problemMatcher": ["$innosetup", "$innosetup-code"],
      "group": { "kind": "build", "isDefault": true }
    }
  ]
}
```

Compiling is off in Restricted Mode, because a script can run programs while it is compiled.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `innosetup.diagnostics.enable` | `true` | Shows problems while you edit. |
| `innosetup.compilerPath` | empty | Path of `ISCC.exe`. When empty, the extension looks for it. |
| `innosetup.mainScript` | empty | Script to compile, relative to the workspace folder. When empty, it is the script in the active editor. |
| `innosetup.trace.server` | `off` | Logs the messages exchanged with the language server. |

If completion or hover help stops working, run **Inno Setup: Restart Language Server**.

## Build it

You need Node.js 22.18 or later and `pnpm`. The extension includes the language server, so build that first.

```bash
cd language-server
pnpm install
pnpm build

cd ../vscode
pnpm install
pnpm run package
```

This type-checks, runs the unit tests and writes `vscode/dist/inno-setup-support-<version>.vsix`. Install that file with **Extensions: Install from VSIX** or with `code --install-extension <file>`.

## Test it

- `pnpm test` runs the unit tests: highlighting, the search for the compiler, and the patterns that read its errors.
- `pnpm run test:editor` starts VS Code and checks typing, comment toggling, the language server and compiling in it. It downloads VS Code the first time. To use an installed one, set `VSCODE_EXECUTABLE` to its path.

Highlighting has one known gap: `#pragma inlinestart`, `#pragma inlineend` and `#pragma spansymbol` do not change how the rest of the file is coloured.

## Licence

The extension is under the MIT licence, in `LICENSE`. The help text that the language server shows comes from Inno Setup's own documentation and stays under the Inno Setup licence, in `dist/server/LICENSE-InnoSetup.txt`. Notices for the bundled packages are in `dist/ThirdPartyNotices.txt` and `dist/server/THIRD-PARTY-NOTICES.txt`.
