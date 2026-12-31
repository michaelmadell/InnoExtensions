import * as assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? "";
let fileCount = 0;

/** Opens a script from a file of its own in the workspace folder. */
async function open(content: string): Promise<vscode.TextEditor> {
  const file = path.join(folder, `test${++fileCount}.iss`);
  writeFileSync(file, content);
  return vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
}

function moveTo(editor: vscode.TextEditor, line: number, character: number): void {
  editor.selection = new vscode.Selection(line, character, line, character);
}

/** Types one character at a time, so that Enter and typing rules apply as they do for a person. */
async function type(text: string): Promise<void> {
  for (const character of text) {
    // VS Code leaves the indentation alone while the lines above are not tokenized yet. That
    // happens between key presses.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await vscode.commands.executeCommand("type", { text: character });
  }
}

async function waitFor<T>(what: string, get: () => T | undefined | Promise<T | undefined>): Promise<T> {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const value = await get();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function diagnostics(uri: vscode.Uri, source?: string): vscode.Diagnostic[] | undefined {
  const found = vscode.languages
    .getDiagnostics(uri)
    .filter((diagnostic) => source === undefined || diagnostic.source === source);
  return found.length > 0 ? found : undefined;
}

const tests: Record<string, () => Promise<void>> = {
  async "opens .iss files as Inno Setup and activates"() {
    const { document } = await open("[Setup]\n");
    assert.equal(document.languageId, "innosetup");
    const extension = vscode.extensions.getExtension("michaelmadell.inno-setup-support");
    await waitFor("activation", () => extension?.isActive || undefined);
  },

  async "toggles ; in sections and // in [Code]"() {
    const editor = await open("[Setup]\nAppName=x\n[Code]\nvar X: Integer;\n");
    moveTo(editor, 1, 0);
    await vscode.commands.executeCommand("editor.action.commentLine");
    moveTo(editor, 3, 0);
    await vscode.commands.executeCommand("editor.action.commentLine");
    assert.equal(editor.document.getText(), "[Setup]\n; AppName=x\n[Code]\n// var X: Integer;\n");
  },

  async "indents Pascal code while typing"() {
    const lines = [
      "procedure P;",
      "var",
      "I: Integer;",
      "begin",
      "if A then",
      "B;",
      "for I := 1 to 3 do",
      "begin",
      "try",
      "C;",
      "except",
      "D;",
      "end;",
      "end;",
      "case I of",
      "1: E;",
      "end;",
      "end;",
    ];
    const editor = await open("[Code]\n");
    moveTo(editor, 1, 0);
    await type(lines.join("\n"));
    assert.deepEqual(editor.document.getText().split("\n").slice(1), [
      "procedure P;",
      "var",
      "  I: Integer;",
      "begin",
      "  if A then",
      "    B;",
      "  for I := 1 to 3 do",
      "  begin",
      "    try",
      "      C;",
      "    except",
      "      D;",
      "    end;",
      "  end;",
      "  case I of",
      "    1: E;",
      "  end;",
      "end;",
    ]);
  },

  async "indents continued entries once"() {
    const editor = await open("[Files]\n");
    moveTo(editor, 1, 0);
    await type("Source: a; \\\nFlags: b \\\nc\nSource: d");
    assert.equal(
      editor.document.getText(),
      "[Files]\nSource: a; \\\n  Flags: b \\\n  c\nSource: d",
    );
  },

  async "shows hover help from the language server"() {
    const { document } = await open("[Setup]\nAppName=x\n[Code]\nbegin\n  Log('a');\nend.\n");
    for (const position of [new vscode.Position(1, 2), new vscode.Position(4, 3)]) {
      const hovers = await waitFor("hover help", async () => {
        const found = await vscode.commands.executeCommand<vscode.Hover[]>(
          "vscode.executeHoverProvider",
          document.uri,
          position,
        );
        return found.length > 0 ? found : undefined;
      });
      const text = hovers.flatMap(({ contents }) =>
        contents.map((content) => (typeof content === "string" ? content : content.value)),
      );
      const word = document.getText(document.getWordRangeAtPosition(position));
      assert.ok(text.join("\n").includes(word), `${word}: ${text.join("\n")}`);
    }
  },

  async "reports an unknown directive, unless problems are turned off"() {
    const { document } = await open("[Setup]\nAppName=x\nNoSuchDirective=1\n");
    const problems = await waitFor("problems", () => diagnostics(document.uri));
    assert.ok(problems.some(({ range }) => range.start.line === 2));

    const settings = vscode.workspace.getConfiguration("innosetup");
    await settings.update("diagnostics.enable", false, vscode.ConfigurationTarget.Global);
    try {
      await waitFor("no problems", () => (diagnostics(document.uri) ? undefined : true));
    } finally {
      await settings.update("diagnostics.enable", undefined, vscode.ConfigurationTarget.Global);
    }
  },

  async "completes while typing, next to brackets that the editor closes"() {
    // [before the cursor, typed, expected start of the line]
    const cases: [string, string, RegExp][] = [
      ["[Setup]\n", "AppNa", /^AppName=/],
      ["", "[Fil", /^\[Files\]$/],
      ["[Files]\n", 'Source: "a"; DestDir: "{ap', /^Source: "a"; DestDir: "\{app\}"$/],
      ["[Files]\n", 'Source: "a"; Flags: ignorev', /^Source: "a"; Flags: ignoreversion$/],
      ["", "#defi", /^#define\b/],
      ["#define MyApp 1\n[Setup]\n", "AppName={#MyA", /^AppName=\{#MyApp\}$/],
      ["[Code]\nbegin\n", "  ExpandCons", /^\s*ExpandConstant\b/],
    ];
    const wrong: string[] = [];
    for (const [before, typed, expected] of cases) {
      const editor = await open(before);
      const line = before.split("\n").length - 1;
      moveTo(editor, line, 0);
      await type(typed);
      // The widget has no event, so accepting is tried until it changes the text.
      const start = editor.document.lineAt(line).text;
      await vscode.commands.executeCommand("editor.action.triggerSuggest");
      const accepted = await waitFor("a completion", async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        await vscode.commands.executeCommand("acceptSelectedSuggestion");
        const { text } = editor.document.lineAt(line);
        return text === start ? undefined : text;
      }).catch(() => start);
      if (!expected.test(accepted)) wrong.push(`${typed} became ${accepted}`);
    }
    assert.deepEqual(wrong, []);
  },

  async "compiles a script and reports the compiler's errors"() {
    // The stand-in for ISCC is a shell script.
    if (process.platform === "win32") return;
    const editor = await open("[Setup]\nFoo=1\n[Code]\nbar\n");
    const { uri } = editor.document;
    const compiler = path.join(folder, "iscc");
    writeFileSync(
      compiler,
      '#!/bin/sh\necho "Error on line 2 in $1: Unrecognized directive." >&2\n' +
        "printf 'Error on line 4 in %s: Column 3:\\r\\nUnknown identifier\\r\\n' \"$1\" >&2\nexit 2\n",
    );
    chmodSync(compiler, 0o755);
    await vscode.workspace
      .getConfiguration("innosetup")
      .update("compilerPath", compiler, vscode.ConfigurationTarget.Global);

    moveTo(editor, 1, 5);
    await type("0");
    await vscode.commands.executeCommand("innosetup.compile");
    const problems = await waitFor("compiler errors", () => {
      const found = diagnostics(uri, "ISCC");
      return found?.length === 2 ? found : undefined;
    });
    assert.equal(editor.document.isDirty, false, "the script is saved first");
    assert.deepEqual(
      problems.map(({ message, range }) => [range.start.line, message]).sort(),
      [
        [1, "Unrecognized directive."],
        [3, "Unknown identifier"],
      ],
    );
  },
};

export async function run(): Promise<void> {
  assert.notEqual(folder, "", "a folder is open");
  const failed: string[] = [];
  for (const [name, test] of Object.entries(tests)) {
    try {
      await test();
      console.log(`  ok    ${name}`);
    } catch (error) {
      failed.push(name);
      console.log(`  FAIL  ${name}`);
      console.log(error);
    }
  }
  if (failed.length > 0) throw new Error(`${failed.length} editor tests failed`);
}
