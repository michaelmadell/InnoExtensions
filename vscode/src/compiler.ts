import { existsSync } from "node:fs";
import * as path from "node:path";

/** What the search for ISCC needs to know about the machine. Tests pass their own. */
export interface Machine {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  exists: (file: string) => boolean;
}

const thisMachine: Machine = { platform: process.platform, env: process.env, exists: existsSync };

/** Newest first. */
const VERSIONS = ["7", "6", "5"];

/**
 * Finds the command-line compiler: on the PATH first, then where the Inno Setup
 * installer puts it for all users or for the current user.
 */
export function findCompiler(machine: Machine = thisMachine): string | undefined {
  const { platform, env, exists } = machine;
  const windows = platform === "win32";
  const { join, delimiter } = windows ? path.win32 : path.posix;

  const names = windows ? ["ISCC.exe"] : ["iscc", "ISCC"];
  // The variable is called "Path" on Windows, and a copied environment is case-sensitive.
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH");
  const onPath = ((pathKey && env[pathKey]) || "")
    .split(delimiter)
    .map((folder) => folder.replace(/^"|"$/g, ""))
    .filter((folder) => folder !== "")
    .flatMap((folder) => names.map((name) => join(folder, name)));

  const roots = windows
    ? [
        env["ProgramFiles"],
        env["ProgramFiles(x86)"],
        env["LOCALAPPDATA"] && join(env["LOCALAPPDATA"], "Programs"),
      ].filter((root) => root !== undefined && root !== "")
    : [];
  const installed = VERSIONS.flatMap((version) =>
    roots.map((root) => join(String(root), `Inno Setup ${version}`, "ISCC.exe")),
  );

  return [...onPath, ...installed].find(exists);
}
