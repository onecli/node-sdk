import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const { version } = JSON.parse(readFileSync("./package.json", "utf8")) as { version: string };

export default defineConfig({
  entry: ["src/index.ts"],
  outDir: "lib",
  format: ["cjs", "esm"],
  // The session that `agentSessions.create` answers has `[Symbol.asyncDispose]`. This
  // line makes that name known in a project whose own `lib` is older, so the
  // package's types check there too. The bundler drops the same line from
  // the source file, so it is added back here.
  dts: { banner: '/// <reference lib="esnext.disposable" />' },
  clean: true,
  splitting: false,
  sourcemap: true,
  tsconfig: "tsconfig.json",
  define: { __SDK_VERSION__: JSON.stringify(version) },
});
