import * as vscode from "vscode";
import type { LanguageClient } from "vscode-languageclient/node";
import { createClient } from "./client";
import { registerCompiling } from "./tasks";

let client: LanguageClient | undefined;

async function startServer(context: vscode.ExtensionContext): Promise<void> {
  try {
    client ??= createClient(context);
    if (client.isRunning()) await client.restart();
    else await client.start();
  } catch (error) {
    // Highlighting and compiling work without the server, so activation goes on.
    const reason = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage(`Inno Setup language features are off. ${reason}`);
  }
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  registerCompiling(context);
  context.subscriptions.push(
    vscode.commands.registerCommand("innosetup.restartServer", () => startServer(context)),
  );
  await startServer(context);
}

export async function deactivate(): Promise<void> {
  await client?.stop();
}
