import { defineConfig } from "vitest/config";

export default defineConfig({
  // test/editor/ runs inside VS Code instead, see "pnpm run test:editor".
  test: { include: ["test/*.test.ts"] },
});
