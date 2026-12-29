import { base, prepareMetadata, publishMetadata } from "./seo.mjs";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative } from "node:path";
import sharp from "sharp";

// Export from a disposable sibling so dev caches, API routes and .env files stay local.
const stage = mkdtempSync(".pages-build-");
try {
  for (const dir of ["app", "features", "shared", "public", "package.json", "tsconfig.json"]) {
    cpSync(join("web", dir), join(stage, dir), {
      recursive: true,
      filter: (src) =>
        !/^(?:app\/(api|PixelForge|settings|studio|integrations|library\/import)|public\/samples)$/.test(
          relative("web", src).replaceAll("\\", "/"),
        ),
    });
  }
  const routes = ["studio", "integrations", "settings"];
  for (const route of routes) {
    const dir = join(stage, "app", route);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "page.tsx"), `
      import { PublicWorkspace } from "../../features/home/public-workspace";
      import "../../features/home/home.css";
      export default function Page() { return <PublicWorkspace route="${route}" />; }
    `);
  }
  prepareMetadata(stage);
  symlinkSync(realpathSync("web/node_modules"), join(stage, "node_modules"), "junction");
  // Next prefixes Link and router navigation. Plain public URLs need the same prefix.
  for (const name of readdirSync(stage, { recursive: true })) {
    if (!/\.(tsx?|css)$/.test(name) || name.startsWith("node_modules")) continue;
    const file = join(stage, name);
    const text = readFileSync(file, "utf8");
    writeFileSync(
      file,
      text
        .replace(/(["'`(])\/(home|icons|fonts)\//g, "$1" + base + "/$2/")
        .replace(/url\((["']?)\/studio\//g, "url($1" + base + "/studio/"),
    );
  }
  writeFileSync(
    join(stage, "next.config.mjs"),
    `export default { output:"export", trailingSlash:true, basePath:${JSON.stringify(base)}, images:{unoptimized:true} };`,
  );
  execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build", "--webpack"], {
    cwd: stage,
    stdio: "inherit",
    env: { ...process.env, NEXT_PUBLIC_PAGES_BASE: base, NEXT_TELEMETRY_DISABLED: "1" },
  });
  const output = join(stage, "out");
  const models = ["roadster", "fighter", "cottage"];
  for (const slug of models) {
    for (const ext of ["mp4", "zip", "png"]) {
      const file = slug + "." + ext;
      cpSync(join("docs", "media", "voxel", file), join(output, "voxel", file));
    }
  }
  // Show all three complete sprite sheets in a 2:1 link preview.
  await sharp({ create: { width: 1024, height: 512, channels: 3, background: "#101422" } })
    .composite(models.map((slug, i) => ({ input: join(output, "voxel", slug + ".png"), left: 0, top: 32 + i * 160 })))
    .png().toFile(join(output, "voxel", "preview.png"));
  cpSync(join("node_modules", "pixelbolt", "LICENSE"), join(output, "pixelbolt-LICENSE.txt"));
  // Static hosts cannot rewrite flattened segment requests to nested Next payloads.
  for (const route of ["library", "starter", ...routes]) {
    const prefix = join(output, route, "__next." + route);
    const nested = join(prefix, "__PAGE__.txt");
    if (existsSync(nested)) cpSync(nested, prefix + ".__PAGE__.txt");
  }
  execFileSync("bun", ["tools/pages/catalog.ts", join(output, "samples")], { stdio: "inherit" });
  // Publish only the game runtime. Design files and local QA scripts stay out of Pages.
  for (const [source, slug] of [
    ["yimu-xiantian", "yimu-xiantian"],
    ["gangtie-yujin", "gangtie-yujin"],
    ["demo-03", "shenyuan-mojian"],
  ]) {
    const game = join("demos", source);
    const dest = join(output, "games", slug);
    cpSync(join(game, "index.html"), join(dest, "index.html"));
    cpSync(join("docs", "media", slug + ".mp4"), join(dest, "gameplay.mp4"));
    if (source === "yimu-xiantian") {
      cpSync(join(game,"assets/turns-v7.png"),join(dest,"assets/turns-v7.png"));
    } else {
      for (const part of ["assets", "src"]) cpSync(join(game, part), join(dest, part), { recursive: true });
    }
  }
  publishMetadata(output);
  rmSync("pages-dist", { recursive: true, force: true });
  cpSync(output, "pages-dist", { recursive: true });
} finally {
  rmSync(stage, { recursive: true, force: true });
}
