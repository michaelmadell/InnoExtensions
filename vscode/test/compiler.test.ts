import { describe, expect, it } from "vitest";
import { findCompiler, type Machine } from "../src/compiler";
import manifest from "../package.json" with { type: "json" };

function windows(files: string[], env: Machine["env"] = {}): Machine {
  return {
    platform: "win32",
    env: {
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
      ...env,
    },
    exists: (file) => files.includes(file),
  };
}

describe("findCompiler", () => {
  const six = "C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe";
  const seven = "C:\\Program Files\\Inno Setup 7\\ISCC.exe";
  const user = "C:\\Users\\me\\AppData\\Local\\Programs\\Inno Setup 6\\ISCC.exe";

  it("prefers the newest installed version", () => {
    expect(findCompiler(windows([six, seven]))).toBe(seven);
    expect(findCompiler(windows([user]))).toBe(user);
  });

  it("prefers the PATH to the usual folders", () => {
    const machine = windows([seven, "D:\\inno\\ISCC.exe"], { Path: 'C:\\x;"D:\\inno";' });
    expect(findCompiler(machine)).toBe("D:\\inno\\ISCC.exe");
  });

  it("returns undefined when there is no compiler", () => {
    expect(findCompiler(windows([]))).toBeUndefined();
    expect(findCompiler({ platform: "linux", env: {}, exists: () => true })).toBeUndefined();
  });
});

// The messages are the ones ISCC.dpr and Compiler.ScriptCompiler.pas write.
describe("problem matchers", () => {
  const [simple, code] = manifest.contributes.problemMatchers.map(({ pattern }) =>
    (Array.isArray(pattern) ? pattern : [pattern]).map(({ regexp }) => new RegExp(regexp)),
  );

  it("reads errors outside [Code]", () => {
    const line = 'Error on line 12 in C:\\a b\\x.iss: Unrecognized [Setup] section directive "Foo".';
    expect(simple?.[0]?.exec(line)?.slice(1)).toEqual([
      "12",
      "C:\\a b\\x.iss",
      'Unrecognized [Setup] section directive "Foo".',
    ]);
    expect(code?.[0]?.test(line)).toBe(false);
  });

  it("reads errors in [Code], which take two lines", () => {
    const line = "Error on line 20 in C:\\x.iss: Column 3:";
    expect(simple?.[0]?.test(line)).toBe(false);
    expect(code?.[0]?.exec(line)?.slice(1)).toEqual(["20", "C:\\x.iss", "3"]);
    expect(code?.[1]?.exec("Unknown identifier 'Foo'")?.[1]).toBe("Unknown identifier 'Foo'");
  });
});
