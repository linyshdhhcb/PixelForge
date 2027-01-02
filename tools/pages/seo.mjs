import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { guide, voxel } from "./guides.mjs";

const repo = process.env.GITHUB_REPOSITORY || "linyshdhhcb/PixelForge";
if (!/^[\w-]+\/[\w.-]+$/.test(repo) || /\/\.{1,2}$/.test(repo)) throw Error("Invalid repository");
const [owner, name] = repo.split("/");
export const base = "/" + name;
const site = `https://${owner.toLowerCase()}.github.io${base}/`;
const source = "https://github.com/" + repo;
const { counts } = JSON.parse(readFileSync("starter/manifest.json", "utf8"));
const app = { "@type": "WebApplication", "@id": site + "#app", name: "PixelForge", url: site };
const routes = {
  "": {
    title: "PixelForge 开源像素画编辑器、AI 游戏素材生成器与素材库",
    description: "在线手绘像素画、制作分层动画，或用自己的 Chat API 生成透明 PNG。桌面版可通过 ACP 调用本机 Codex、Claude Code、OpenCode 等 Agent 制作游戏素材。",
    image: site + "previews/banner.png", alt: "PixelForge 像素工坊、农场、机甲和地牢骑士",
    schema: { ...app, applicationCategory: "DesignApplication", operatingSystem: "Web browser",
      inLanguage: ["zh-CN", "en", "ja", "ko", "es", "pt-BR", "ru"], license: source + "/blob/main/LICENSE", sameAs: source,
      softwareHelp: site + "guide/", featureList: ["自由绘制像素画", "分层逐帧动画", "APNG 和精灵图集导出", "文字生成透明 PNG", "像素动画预览", "示例素材下载"] },
  },
  library: {
    title: "像素游戏素材库 · 角色、地图、动画与特效 | PixelForge",
    description: `免费浏览 ${counts.projects} 个示例项目中的 ${counts.assets} 项像素素材，含 ${counts.animated} 项动画。按项目和类型筛选，逐帧预览动画，下载图片与配方。`,
    image: site + "previews/library.png", alt: "PixelForge 资产库中的角色、场景和动画预览",
    schema: { "@type": "CollectionPage", about: app, isAccessibleForFree: true },
  },
  starter: {
    title: "Godot 4.3 像素游戏示例工程下载与试玩 · 深渊魔剑 | PixelForge",
    description: "在遗忘地窖移动魔剑士、施法并开启传送门。查看场景素材和动画配方，下载可在 Godot 4.3 中运行的示例工程。",
    image: site + "home/games/shenyuan-mojian.jpg", alt: "深渊魔剑的像素地牢场景",
    schema: { "@type": "WebPage", about: app, mainEntity: { "@type": "SoftwareSourceCode",
      name: "深渊魔剑 · 遗忘地窖", runtimePlatform: "Godot 4.3", url: site + "samples/godot.zip",
      license: source + "/blob/main/LICENSE" } },
  },
};
const games = {
  "yimu-xiantian": ["一亩仙田", "修仙种田 RPG", "开垦灵田、种植灵药、炼丹和渡劫。用 WASD 移动，点击田地操作，进入洞府修行。"],
  "gangtie-yujin": ["钢铁余烬", "机甲射击与炮台防守", "驾驶机甲抵御虫潮，拾取零件建造炮台，守住核心。用 WASD 移动，鼠标瞄准射击，空格冲刺。"],
  "shenyuan-mojian": ["深渊魔剑", "十层地牢动作 RPG", "操控魔剑士挑战十层地下城的守护者。用 WASD 移动，左键挥剑，右键格挡，空格翻滚。"],
};

function structuredData({ title, description, image, schema }, url, lang = "zh-CN") {
  return JSON.stringify({
    "@context": "https://schema.org", name: title, url, description, image, inLanguage: lang,
    isPartOf: { "@type": "WebSite", "@id": site + "#site", name: "PixelForge", url: site },
    ...schema,
  }).replaceAll("<", "\\u003c");
}

// Keep route metadata and structured data together on client-side navigation, too.
export function prepareMetadata(stage) {
  const verification = process.env.GOOGLE_SITE_VERIFICATION;
  if (verification && !/^[A-Za-z0-9_-]+$/.test(verification)) throw Error("Expected Google verification content only");
  const pages = { ...routes, settings: { title: "模型与 Agent | PixelForge" },
    studio: { title: "浏览器项目 | PixelForge" }, integrations: { title: "MCP 接入 | PixelForge" } };
  for (const [route, page] of Object.entries(pages)) {
    const { title, description, image, alt } = page;
    const url = site + (route ? route + "/" : "");
    const images = [{ url: image, alt }];
    const metadata = description ? {
      title, description, alternates: { canonical: url }, robots: { "max-image-preview": "large" },
      openGraph: { title, description, url, type: "website", locale: "zh_CN", siteName: "PixelForge", images },
      twitter: { card: "summary_large_image", title, description, images },
    } : { title, robots: { index: false, follow: true } };
    if (!route && verification) metadata.verification = { google: verification };
    const code = "\nexport const metadata = " + JSON.stringify(metadata) + ";\n";
    const script = description
      ? `<script type="application/ld+json" dangerouslySetInnerHTML={{__html: ${JSON.stringify(structuredData(page, url))}}} />`
      : "";
    if (route) {
      writeFileSync(join(stage, "app", route, "layout.tsx"), code +
        `export default function Layout({children}: {children: React.ReactNode}) { return <>${script}{children}</>; }\n`);
    } else {
      const file = join(stage, "app", "page.tsx");
      const content = readFileSync(file, "utf8");
      if (!content.includes("<HomeDashboard />")) throw Error("Missing home dashboard");
      writeFileSync(file, content.replace("<HomeDashboard />", () => `<>${script}<HomeDashboard /></>`) + code);
    }
  }
}

function head(page, path, lang = "zh-CN") {
  const { title, description, image, alt } = page;
  const url = site + path;
  return `<title>${title}</title>
<meta name="description" content="${description}">
<meta name="robots" content="max-image-preview:large">
<link rel="canonical" href="${url}">
<meta property="og:site_name" content="PixelForge">
<meta property="og:locale" content="${lang === "en" ? "en_US" : "zh_CN"}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="${page.schema["@type"] === "TechArticle" ? "article" : "website"}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:alt" content="${alt}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${image}">
<meta name="twitter:image:alt" content="${alt}">
<script type="application/ld+json">${structuredData(page, url, lang)}</script>`;
}

function publishGame(out, slug, path) {
  const [name, genre, description] = games[slug];
  const page = {
    title: name + " · " + genre + "在线试玩 | PixelForge", description,
    image: site + "home/games/" + slug + ".jpg", alt: name + "游戏画面",
    schema: { "@type": "VideoGame", name, genre, gamePlatform: "Web browser", isAccessibleForFree: true },
  };
  const file = join(out, path, "index.html");
  const fallback = `<body><noscript>
<style>body{height:auto;min-height:100vh}body>main,body>canvas,body>.github{display:none}
noscript{max-width:48rem;padding:24px;color:#f5f6fc;font:17px/1.7 system-ui,sans-serif}
noscript img{width:100%;height:auto}noscript a{color:#86eddd}noscript p{margin:1em 0}</style>
<h1>${name} · ${genre}</h1><p>${description}</p>
<img src="../../previews/${slug}-assets.png" width="1600" height="560" alt="${name}像素游戏素材">
<p>启用 JavaScript 即可试玩，也可以<a href="gameplay.mp4">观看游戏录像</a>。</p>
<a href="../../library/">浏览游戏素材</a> · <a href="../../">返回 PixelForge</a>
</noscript>`;
  const html = readFileSync(file, "utf8").replace(/<title>.*?<\/title>/, () => head(page, path))
    .replace("</style>", () => "</style>" + fallback);
  writeFileSync(file, html);
}

function directory() {
  return `# PixelForge

> Open-source pixel art editor and AI game asset generator. Draw layered sprites and export PNG, APNG or sprite sheets without an API key. PixelForge 是开源像素画编辑器与 AI 游戏素材生成器。

The browser demo uses a user-supplied OpenAI-compatible Chat service and PixelBolt to draw 1–4 static PNG sprites per batch. Provider fees may apply. Samples, games and demo downloads need no key. Animation authoring, tilemaps, experimental voxel creation and MCP require the local workspace.

## Browser demo and examples

- [PixelForge](${site}): Generate transparent PNGs from text.
- [Pixel art guide](${site}en/guide/): Create a 32 × 32 potion sprite.
- [像素画入门](${site}guide/): 模型配置、提示词和透明 PNG 下载。
- [Sample library](${site}library/): ${counts.assets} assets across ${counts.projects} projects, including ${counts.animated} animations.
- [Godot 4.3 demo](${site}starter/): Play the scene or download the example project.
- [Voxel models](${site}en/voxel/): VOX, GLB and eight-view sprite sheet downloads.
- [体素模型下载](${site}voxel/): 三个示例包和本地制作说明。

## Source and documentation

- [GitHub repository](${source})
- [Local setup and feature comparison](${source}/blob/main/README.md)
- [中文说明](${source}/blob/main/README.zh-CN.md)
- [Sample inventory](${source}/blob/main/starter/manifest.json)
- [MIT license](${source}/blob/main/LICENSE)
- [Third-party notices](${source}/blob/main/THIRD_PARTY_NOTICES.md)
`;
}

export function publishMetadata(out) {
  const paths = Object.keys(routes).map(route => route ? route + "/" : "");
  for (const key of ["banner", "library", ...Object.keys(games).map(k => k + "-assets")]) {
    cpSync("docs/media/" + key + ".png", join(out, "previews", key + ".png"));
  }
  for (const slug of Object.keys(games)) {
    const path = "games/" + slug + "/";
    publishGame(out, slug, path);
    paths.push(path);
  }
  for (const [section, render] of Object.entries({ guide, voxel })) {
    for (const en of [false, true]) {
      const path = (en ? "en/" : "") + section + "/";
      const lang = en ? "en" : "zh-CN";
      const root = en ? "../../" : "../";
      const article = render({ en, root, source });
      const page = { ...article, title: article.title + " | PixelForge", image: site + article.image,
        schema: { "@type": "TechArticle", headline: article.title, about: app } };
      const tags = head(page, path, lang) + `
<link rel="alternate" hreflang="zh-CN" href="${site}${section}/">
<link rel="alternate" hreflang="en" href="${site}en/${section}/">
<link rel="alternate" hreflang="x-default" href="${site}en/${section}/">`;
      mkdirSync(join(out, path), { recursive: true });
      writeFileSync(join(out, path, "index.html"), article.html(tags, section));
      paths.push(path);
    }
  }
  writeFileSync(join(out, "llms.txt"), directory());
  writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map(path => "<url><loc>" + site + path + "</loc></url>").join("\n")}
</urlset>\n`);
}
