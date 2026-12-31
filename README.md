# InnoSupport

Editor support for Inno Setup script files (`.iss` and `.isl`).

An Inno Setup script holds three languages: sections made of settings and entries, Pascal Script in `[Code]`, and preprocessor directives such as `#define` and `{#MyAppName}`. One Tree-sitter grammar in this repository parses all three. The language server uses that grammar to provide completion, documentation and warnings, and each editor has a small extension on top.

| Component | Language | What it is |
|---|---|---|
| `tree-sitter-innosetup/` | JavaScript, C | The grammar and its hand-written scanner |
| `language-server/` | TypeScript | The language server, shared by all editors |
| `zed/` | Rust, TOML, Tree-sitter queries | The Zed extension |
| `vscode/` | TypeScript | The VS Code extension, described in [its own README](vscode/README.md) |

## Features

These come from the language server:

- **Completion** for section names, directives and their values, parameters, flags, `{constants}`, preprocessor names, Pascal Script functions, types and members, and the names that your script declares. Snippets cover a new script, common entries, code blocks and the event functions.
- **Hover documentation** from the Inno Setup 7.1.1 help, with a link to the online help.
- **Signature help** for functions and macros.
- **Go to definition, references, document symbols and folding.** Definitions are also found in files named by `#include "file.iss"`.
- **Warnings** for unknown sections, directives, parameters, flags, constants and names, duplicate or missing parameters, and `yes`/`no` directives with another value. Obsolete names are marked. Where the preprocessor or an included file could change the meaning, the server reports nothing. It does not check Pascal Script or replace the compiler.

The Zed extension adds highlighting, the outline, bracket matching and auto-closing, indentation, comment toggling and Vim text objects. Comment toggling uses `;` in sections and `//` in `[Code]`.

## Requirements

- For the language server: Node.js 22.18 or later and `pnpm`. The built server also runs on the Node.js that Zed and VS Code supply.
- For the Zed extension: Zed, Git on the `PATH`, and Rust installed with [rustup](https://rustup.rs). On Windows, Rust also needs the C++ tools from the Visual Studio Build Tools. Zed downloads the C compiler for the grammar.
- To change the grammar: Node.js, `pnpm` and a C compiler.

## Build the language server

```bash
cd language-server
pnpm install
pnpm build
```

This checks the types, runs the tests and writes `language-server/dist/`. The result is a JavaScript bundle with its data files rather than a standalone program, because both editors run it on their own Node.js. Keep the files in `dist/` together. To start it yourself, run `node dist/server.js --stdio`.

## Install in Zed for development

1. Build the language server.
2. In Zed, run `zed: install dev extension` from the command palette and choose the `zed` folder.
3. Run `zed: open settings file` and tell Zed where your build is, with the full path of your clone:

   ```json
   {
     "lsp": {
       "innosetup-language-server": {
         "binary": {
           "arguments": ["C:/path/to/InnoSupport/language-server/dist/server.js", "--stdio"]
         }
       }
     }
   }
   ```

4. Open `examples/sample.iss`.

If the installation fails, run `zed: open log` to see why. For problems with completion or hover, run `dev: open language server logs`. After rebuilding the server, run `editor: restart language server`. After changing a file in `zed/`, rebuild the extension from the Extensions page.

Zed builds the grammar from the commit named by `rev` in `zed/extension.toml`. After changing the grammar, commit and push it, update `rev`, and rebuild.

### How Zed finds the server

The extension uses the first of these that applies:

1. `binary` in the settings above. With only `arguments`, Zed's own Node.js runs them. With `path`, that program runs.
2. `innosetup-language-server` on the `PATH`.
3. The file `innosetup-language-server-<version>.tar.gz` in the GitHub release `language-server-v<version>`. The version is `SERVER_VERSION` in `zed/src/lib.rs`.

To make the file for a release, run `pnpm run package` in `language-server/`. It lands in `language-server/release/`.

## Configuration

| Setting | Default | What it does |
|---|---|---|
| `diagnostics.enable` | `true` | Shows warnings while you edit. |

In Zed, it goes under `lsp`:

```json
{
  "lsp": {
    "innosetup-language-server": {
      "settings": { "diagnostics": { "enable": false } }
    }
  }
}
```

In VS Code, set `innosetup.diagnostics.enable`. Other editors can send the same object as initialization options or as the configuration section `innosetup`.

## Update the documentation data

`language-server/data/innosetup.json` is generated from the Inno Setup source code. To update it for a new version, clone the tag of that version and run the generator:

```bash
git clone --depth 1 --branch is-7_1_1 https://github.com/jrsoftware/issrc.git
cd InnoSupport/language-server
pnpm run generate-data ../../issrc
```

## Work on the grammar

```bash
cd tree-sitter-innosetup
pnpm install
pnpm run generate
pnpm test
```

`pnpm run generate` writes `src/parser.c` from `grammar.js`. Commit both, because Zed compiles the generated file. The order of `externals` in `grammar.js` must match `enum TokenType` in `src/scanner.c`.

The language server has its own compiled copy of the grammar. Update it with `pnpm run build-grammar` in `language-server/`.

## Testing

- Grammar: `pnpm test` in `tree-sitter-innosetup/` runs the cases in `test/corpus/`. To check a real script, run `pnpm exec tree-sitter parse -q path/to/script.iss`, which prints the file only if it has syntax errors.
- Language server: `pnpm test` in `language-server/`. `pnpm build` also runs the protocol test on the built server.

Known gaps in the grammar:

- `#pragma inlinestart`, `#pragma inlineend` and `#pragma spansymbol` do not change how the rest of the file is parsed.
- Preprocessor strings are read in Pascal style, so `\"` does not escape a quote after `#pragma parseroption -p-`.
- Real numbers without decimals after the point, such as `1.`, are reported as errors.

## Project layout

```
examples/sample.iss            Script for trying an editor extension
tree-sitter-innosetup/
  grammar.js                   Grammar rules
  src/scanner.c                Tokens that depend on the line or section
  src/parser.c                 Generated from grammar.js
  test/corpus/                 Grammar tests
language-server/
  src/                         The server
  data/                        Generated documentation data and compiled grammar
  scripts/                     Build script and data generators
  test/                        Tests
zed/
  extension.toml               Extension manifest and grammar revision
  src/lib.rs                   Finds and starts the language server
  languages/innosetup/         Editor settings and queries
vscode/                        VS Code extension
```

## Licence

The code in this repository is under the MIT licence. See [LICENSE](LICENSE).

The MIT licence does not cover the Inno Setup documentation in `language-server/data/innosetup.json`. That file is a modified version of the Inno Setup help, converted to Markdown and shortened. It is Copyright (C) 1997-2026 Jordan Russell, Portions Copyright (C) 2000-2026 Martijn Laan, and is under the [Inno Setup licence](language-server/data/LICENSE-InnoSetup.txt). Keep that licence with the file when you redistribute it.

This project is not affiliated with Inno Setup.
