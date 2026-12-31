// Bundles the extension into dist/ and copies the shared language server next to it.
//   --watch       rebuild when a source file changes
//   --production  minify, without source maps
//   --tests       also build the tests that run inside VS Code
import { existsSync } from "node:fs";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));

const flags = new Set(process.argv.slice(2));
const production = flags.has("--production");
const serverBuild = "../language-server/dist";

if (!existsSync(`${serverBuild}/server.js`)) {
  console.error("The language server is not built. Run this first:");
  console.error("  cd ../language-server && pnpm install && pnpm build");
  process.exit(1);
}

await rm("dist", { recursive: true, force: true });
await cp(serverBuild, "dist/server", { recursive: true });

/**
 * Writes the licences of the packages that ended up in the bundle, as their terms require.
 * @param {esbuild.Metafile} metafile
 */
async function writeNotices(metafile) {
  const folders = new Set(
    Object.keys(metafile.inputs)
      .map((file) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)?.[0])
      .filter((folder) => folder !== undefined),
  );
  const notices = [];
  for (const folder of [...folders].sort()) {
    const { name, version } = JSON.parse(await readFile(`${folder}/package.json`, "utf8"));
    const licence = (await readdir(folder)).find((file) => /^licen[cs]e/i.test(file));
    if (!licence) throw new Error(`${name} has no licence file`);
    notices.push(`${name} ${version}\n\n${(await readFile(`${folder}/${licence}`, "utf8")).trim()}\n`);
  }
  await writeFile("dist/ThirdPartyNotices.txt", notices.join(`\n${"-".repeat(80)}\n\n`));
}

/** @type {esbuild.BuildOptions} */
const common = {
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  logLevel: "info",
};

const context = await esbuild.context({
  ...common,
  entryPoints: ["src/extension.ts"],
  outfile: "dist/extension.js",
  external: ["vscode"],
  metafile: true,
  minify: production,
  sourcemap: production ? false : "linked",
});
if (flags.has("--watch")) {
  await context.watch();
} else {
  const { metafile } = await context.rebuild();
  await writeNotices(metafile);
  await context.dispose();
}

if (flags.has("--tests")) {
  await rm("dist-test", { recursive: true, force: true });
  await esbuild.build({
    ...common,
    entryPoints: { runEditorTests: "test/editor/run.ts", suite: "test/editor/suite.ts" },
    outdir: "dist-test",
    outExtension: { ".js": ".cjs" },
    external: ["vscode"],
  });
}
