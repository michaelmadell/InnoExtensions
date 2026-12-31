import { existsSync } from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { findCompiler } from "./compiler";

const TASK_TYPE = "innosetup";
const MATCHERS = ["$innosetup", "$innosetup-code"];

interface CompileDefinition extends vscode.TaskDefinition {
  script: string;
  args?: string[];
}

function isCompileDefinition(definition: vscode.TaskDefinition): definition is CompileDefinition {
  const { script, args } = definition as Partial<Record<string, unknown>>;
  return (
    typeof script === "string" &&
    (args === undefined || (Array.isArray(args) && args.every((arg) => typeof arg === "string")))
  );
}

function compilerFor(scope: vscode.ConfigurationScope | undefined): string | undefined {
  const configured = vscode.workspace
    .getConfiguration("innosetup", scope)
    .get<string>("compilerPath", "")
    .trim();
  return configured || findCompiler();
}

function createTask(
  definition: CompileDefinition,
  scope: vscode.WorkspaceFolder | vscode.TaskScope.Workspace,
  name: string,
): vscode.Task {
  const folder = typeof scope === "object" ? scope : undefined;
  // Without a compiler the task still runs, and the shell reports that ISCC is missing.
  const compiler = compilerFor(folder?.uri) ?? "ISCC.exe";
  // The compiler repeats the path in its messages, and the problem matcher wants it absolute.
  const absolute =
    folder && !path.isAbsolute(definition.script) && !definition.script.startsWith("${")
      ? path.join(folder.uri.fsPath, definition.script)
      : definition.script;
  const task = new vscode.Task(
    definition,
    scope,
    name,
    "Inno Setup",
    new vscode.ProcessExecution(compiler, [...(definition.args ?? []), absolute]),
    MATCHERS,
  );
  task.group = vscode.TaskGroup.Build;
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, clear: true };
  return task;
}

/** The script that the compile command works on: the configured one, or the active editor's. */
function scriptToCompile(): vscode.Uri | undefined {
  const active = vscode.window.activeTextEditor?.document;
  const folder = active
    ? vscode.workspace.getWorkspaceFolder(active.uri)
    : vscode.workspace.workspaceFolders?.[0];
  const main = vscode.workspace
    .getConfiguration("innosetup", folder?.uri)
    .get<string>("mainScript", "")
    .trim();
  if (main !== "") {
    if (path.isAbsolute(main)) return vscode.Uri.file(main);
    if (folder) return vscode.Uri.joinPath(folder.uri, main);
  }
  return active?.languageId === "innosetup" ? active.uri : undefined;
}

async function askForCompiler(): Promise<void> {
  const openSettings = "Open Settings";
  const answer = await vscode.window.showErrorMessage(
    "The Inno Setup compiler (ISCC.exe) was not found. Install Inno Setup, or set the path of ISCC.exe in the settings.",
    openSettings,
  );
  if (answer === openSettings) {
    await vscode.commands.executeCommand(
      "workbench.action.openSettings",
      "innosetup.compilerPath",
    );
  }
}

async function compile(): Promise<vscode.TaskExecution | undefined> {
  const script = scriptToCompile();
  if (!script) {
    void vscode.window.showErrorMessage("Open an Inno Setup script (.iss) to compile it.");
    return undefined;
  }
  if (script.scheme !== "file") {
    void vscode.window.showErrorMessage("Save the script to disk before compiling it.");
    return undefined;
  }
  const compiler = compilerFor(script);
  if (!compiler || (path.isAbsolute(compiler) && !existsSync(compiler))) {
    // Not awaited: the command is done, and the message may stay open.
    void askForCompiler();
    return undefined;
  }

  // Included files count too, so everything with unsaved changes is written.
  const unsaved = vscode.workspace.textDocuments.filter(
    (document) => document.isDirty && document.languageId === "innosetup" && !document.isUntitled,
  );
  const saved = await Promise.all(unsaved.map((document) => document.save()));
  if (saved.includes(false)) {
    void vscode.window.showErrorMessage("The script was not compiled because it could not be saved.");
    return undefined;
  }

  const task = createTask(
    { type: TASK_TYPE, script: script.fsPath },
    vscode.workspace.getWorkspaceFolder(script) ?? vscode.TaskScope.Workspace,
    `Compile ${path.basename(script.fsPath)}`,
  );
  return vscode.tasks.executeTask(task);
}

export function registerCompiling(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("innosetup.compile", compile),
    vscode.tasks.registerTaskProvider(TASK_TYPE, {
      // Offers the open script under "Run Build Task".
      provideTasks() {
        const script = scriptToCompile();
        if (script?.scheme !== "file" || !vscode.workspace.isTrusted) return [];
        const folder = vscode.workspace.getWorkspaceFolder(script);
        if (!folder) return [];
        const relative = path.relative(folder.uri.fsPath, script.fsPath);
        return [createTask({ type: TASK_TYPE, script: relative }, folder, `Compile ${relative}`)];
      },
      resolveTask(task) {
        if (!isCompileDefinition(task.definition)) return undefined;
        const scope =
          typeof task.scope === "object" ? task.scope : vscode.TaskScope.Workspace;
        return createTask(task.definition, scope, task.name);
      },
    }),
  );
}
