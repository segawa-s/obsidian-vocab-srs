import esbuild from "esbuild";
import { builtinModules as builtins } from "node:module";
import { copyFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";

const prod = process.argv[2] === "production";
// 任意: VOCAB_INSTALL_DIR=<vault>/.obsidian/plugins/vocab-srs を指定するとビルド後にコピーする
const installDir = process.env.VOCAB_INSTALL_DIR;

const copyPlugin = {
  name: "copy-to-vault",
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length || !installDir) return;
      if (!existsSync(installDir)) mkdirSync(installDir, { recursive: true });
      for (const f of ["main.js", "manifest.json", "styles.css"]) copyFileSync(f, join(installDir, f));
      console.log(`copied to ${installDir}`);
    });
  },
};

const ctx = await esbuild.context({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*", ...builtins],
  format: "cjs",
  target: "es2020",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  minify: prod,
  outfile: "main.js",
  plugins: [copyPlugin],
});

if (prod) {
  await ctx.rebuild();
  process.exit(0);
} else {
  await ctx.watch();
}
