// Starts VS Code with this extension and runs suite.ts inside it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import * as path from "node:path";
import { runTests } from "@vscode/test-electron";

async function main(): Promise<void> {
  const root = path.resolve(__dirname, "..");
  // The default profile folder can have too long a path for VS Code's socket.
  const profile = mkdtempSync(path.join(tmpdir(), "iss-"));
  const workspace = mkdtempSync(path.join(tmpdir(), "iss-files-"));
  try {
    await runTests({
      extensionDevelopmentPath: root,
      extensionTestsPath: path.join(root, "dist-test", "suite.cjs"),
      // Downloads VS Code unless this names an installed one.
      vscodeExecutablePath: process.env["VSCODE_EXECUTABLE"] || undefined,
      launchArgs: [
        workspace,
        "--disable-extensions",
        "--disable-workspace-trust",
        "--user-data-dir",
        profile,
        ...(process.env["CI_NO_SANDBOX"] ? ["--no-sandbox", "--disable-gpu"] : []),
      ],
    });
  } finally {
    for (const folder of [profile, workspace]) {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
