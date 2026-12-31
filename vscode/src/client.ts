import { existsSync } from "node:fs";
import * as vscode from "vscode";
import {
  LanguageClient,
  type LanguageClientOptions,
  type ServerOptions,
  TransportKind,
} from "vscode-languageclient/node";

export function createClient(context: vscode.ExtensionContext): LanguageClient {
  // The build copies the shared server from ../language-server/dist.
  const server = context.asAbsolutePath("dist/server/server.js");
  if (!existsSync(server)) {
    throw new Error(`The language server is missing from the extension: ${server}`);
  }

  const serverOptions: ServerOptions = {
    run: { module: server, transport: TransportKind.stdio },
    debug: {
      module: server,
      transport: TransportKind.stdio,
      options: { execArgv: ["--nolazy", "--inspect=6019"] },
    },
  };
  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ language: "innosetup" }],
    initializationOptions: {
      diagnostics: {
        enable: vscode.workspace.getConfiguration("innosetup").get("diagnostics.enable", true),
      },
    },
    synchronize: { configurationSection: "innosetup" },
  };
  // The id is also the prefix of the "innosetup.trace.server" setting.
  return new LanguageClient("innosetup", "Inno Setup", serverOptions, clientOptions);
}
