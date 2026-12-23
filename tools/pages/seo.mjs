import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const repo = process.env.GITHUB_REPOSITORY || "linyshdhhcb/PixelForge";
const [owner, name] = repo.split("/");
if (!/^[\w-]+$/.test(owner) || !/^[\w.-]+$/.test(name)) throw Error("Invalid repository");
const site = `https://${owner.toLowerCase()}.github.io/${name}/`;
const source = "https://github.com/" + repo;
const banner = site + "previews/banner.png";
const { counts } = JSON.parse(readFileSync("starter/manifest.json", "utf8"));
const routes = {
  "": ["PixelForge 开源 AI 像素画生成器与游戏素材库",
    "输入文字，用自己的 Chat 模型和 PixelBolt 生成透明 PNG 像素精灵。浏览游戏素材、试玩三款像素游戏，或下载 Godot 示例工程。"],
  library: ["像素游戏素材库 · 角色、地图、动画与特效 | PixelForge",
    `浏览 ${counts.projects} 个示例项目中的 ${counts.assets} 项像素素材，按项目和类型筛选，逐帧预览动画，下载图片与配方。`],
  starter: ["深渊魔剑试玩场景与 Godot 4.3 示例工程 | PixelForge",
    "在遗忘地窖移动魔剑士、施法并开启传送门。查看场景素材和动画配方，下载可在 Godot 4.3 中运行的示例工程。"],
};
const games = {
  "yimu-xiantian": ["一亩仙田", "修仙种田 RPG", "开垦灵田、种植灵药、炼丹和渡劫。用 WASD 移动，点击田地操作，进入洞府修行。"],
  "gangtie-yujin": ["钢铁余烬", "机甲射击与炮台防守", "驾驶机甲抵御虫潮，拾取零件建造炮台，守住核心。用 WASD 移动，鼠标瞄准射击，空格冲刺。"],
  "shenyuan-mojian": ["深渊魔剑", "十层地牢动作 RPG", "操控魔剑士挑战十层地下城的守护者。用 WASD 移动，左键挥剑，右键格挡，空格翻滚。"],
};

function schema(type, title, description, url, image) {
  return JSON.stringify({
    "@context": "https://schema.org", "@type": type, name: title, description, url, image,
    ...(type === "WebApplication" ? { applicationCategory: "DesignApplication", operatingSystem: "Web browser",
      license: source + "/blob/main/LICENSE" } : {}),
    ...(type === "VideoGame" ? { gamePlatform: "Web browser", inLanguage: "zh-CN" } : {}),
  }).replaceAll("<", "\\u003c");
}

// Use Next metadata so client-side navigation also updates the document head.
export function prepareMetadata(stage) {
  for (const [route, [title, description]] of Object.entries({
    ...routes, settings: ["模型与 Agent | PixelForge"], studio: ["浏览器项目 | PixelForge"],
    integrations: ["MCP 接入 | PixelForge"],
  })) {
    const url = site + (route ? route + "/" : "");
    const image = route === "library" ? site + "previews/library.png" :
      route === "starter" ? site + "home/games/shenyuan-mojian.jpg" : banner;
    const metadata = description ? {
      title, description, alternates: { canonical: url },
      openGraph: { title, description, url, type: "website", siteName: "PixelForge", images: [image] },
      twitter: { card: "summary_large_image", title, description, images: [image] },
    } : { title, robots: { index: false, follow: true } };
    const verification = process.env.GOOGLE_SITE_VERIFICATION;
    if (!route && verification) {
      if (!/^[A-Za-z0-9_-]+$/.test(verification)) throw Error("Expected Google verification content only");
      metadata.verification = { google: verification };
    }
    const code = "\nexport const metadata = " + JSON.stringify(metadata) + ";\n";
    if (route) {
      writeFileSync(join(stage,"app",route,"layout.tsx"), code +
        "export default function Layout({children}: {children: React.ReactNode}) { return children; }\n");
    } else {
      const file = join(stage,"app","page.tsx");
      const json = schema("WebApplication", "PixelForge", description, url, image);
      const content = readFileSync(file,"utf8").replace("<HomeDashboard />",
        `<><script type="application/ld+json" dangerouslySetInnerHTML={{__html: ${JSON.stringify(json)}}} /><HomeDashboard /></>`);
      writeFileSync(file, content + code);
    }
  }
}

function head(title, description, url, image) {
  return `<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta name="twitter:card" content="summary_large_image">`;
}

export function publishMetadata(out) {
  const paths = ["", "library/", "starter/", "guide/", "en/guide/"];
  for (const key of ["banner", "library", ...Object.keys(games).map(k=>k+"-assets")]) {
    cpSync("docs/media/"+key+".png",join(out,"previews",key+".png"));
  }
  for (const [slug,[name,genre,description]] of Object.entries(games)) {
    const path = "games/"+slug+"/", url = site+path, image = site+"home/games/"+slug+".jpg";
    const file = join(out,path,"index.html");
    const title = name+" · "+genre+"在线试玩 | PixelForge";
    const tags = head(title,description,url,image) +
      '<script type="application/ld+json">'+schema("VideoGame",name,description,url,image)+'</script>';
    writeFileSync(file,readFileSync(file,"utf8").replace(/<title>.*?<\/title>/,()=>tags)
      .replace(/(<canvas\b[^>]*>)<\/canvas>/, "$1"+name+" · "+description+"</canvas>"));
    paths.push(path);
  }
  for (const en of [false,true]) {
    const path = en ? "en/guide/" : "guide/";
    const dir = join(out,path);
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,"index.html"),guide(en,site+path));
  }
  writeFileSync(join(out,"sitemap.xml"),`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map(path=>"<url><loc>"+site+path+"</loc></url>").join("\n")}
</urlset>\n`);
}

function guide(en,url) {
  const t = (zh,english) => en ? english : zh;
  const title = t("如何生成透明背景的像素游戏素材", "How to generate pixel art sprites with transparent backgrounds");
  const description = t("用 PixelForge 和自己的 Chat 模型制作一瓶 32×32 像素药水，导出透明 PNG，了解如何追加素材和复用 Godot 示例。",
    "Create a 32×32 potion sprite in PixelForge with your Chat model, save a transparent PNG, and explore animation recipes and a Godot sample project.");
  const art = site+"previews/yimu-xiantian-assets.png";
  return `<!doctype html><html lang="${en?"en":"zh-CN"}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${head(title+" | PixelForge",description,url,art)}
<link rel="alternate" hreflang="zh-CN" href="${site}guide/">
<link rel="alternate" hreflang="en" href="${site}en/guide/">
<link rel="icon" href="${site}home/mark.svg">
<style>
body{margin:0;background:#111422;color:#e6ebfc;font:17px/1.7 system-ui,sans-serif}
main{max-width:850px;margin:auto;padding:24px 5% 60px}
nav{display:flex;justify-content:space-between;align-items:center}
nav a:first-child{font-weight:800;font-size:22px;text-decoration:none}
a{color:#79eddb;text-underline-offset:4px}
h1{font-size:clamp(28px,4vw,44px);line-height:1.2;text-wrap:balance}
h2{margin-top:1.4em;font-size:23px}
img{display:block;width:100%;height:auto;border-radius:14px;margin:20px 0}
blockquote{margin:16px 0;padding:16px 20px;background:#20283e;border-left:4px solid #79eddb}
</style></head><body><main>
<nav><a href="${site}">PixelForge</a><a lang="${en?"zh-CN":"en"}" href="${site}${en?"":"en/"}guide/">${en?"简体中文":"English"}</a></nav>
<h1>${title}</h1><p>${description}</p>
<img src="${art}" width="1600" height="560" alt="${t("一亩仙田的角色动作、种子和道具","Character poses, seeds and items from Yimu Xiantian")}">
<h2>1. ${t("连接 Chat 模型","Connect your Chat model")}</h2>
<p>${t('打开「模型与 Agent」，填写可信服务的 HTTPS Base URL、模型 ID 和限额 API Key，点击「测试并保存」。服务需兼容 OpenAI Chat Completions 并允许浏览器跨域请求。测试和生成可能计费。','In Models and Agent, enter a trusted HTTPS base URL, model ID and restricted API key. Select Test and save. Your endpoint must support OpenAI-compatible Chat Completions and browser requests via CORS. Your provider may charge for tests and generation.')}</p>
<h2>2. ${t("在项目中绘制药水瓶","Draw a potion in a project")}</h2>
<p>${t("保存后在同一标签页进入「项目」，输入项目名，选 32 × 32，粘贴下方需求。","After saving, open Projects in the same tab. Enter a project name, select 32 × 32 and paste this prompt.")}</p>
<blockquote>${t("绘制一瓶红色治疗药水。正面视角，圆形玻璃瓶，软木塞，深紫色单像素描边，左上角白色高光。背景透明，四周留两像素。","Draw one red healing potion, front view. Round glass bottle, cork stopper, one-pixel dark purple outline, white highlight at the top left. Transparent background with two pixels of padding.")}</blockquote>
<p>${t("点击「创建项目并生成」。Chat 模型返回绘图指令，PixelBolt 在浏览器中将它们绘制为像素图。每批支持 1–4 张静态图。","Select Create and generate. The Chat model returns drawing instructions and PixelBolt renders them in your browser. Each batch produces one to four static sprites.")}</p>
<h2>3. ${t("下载与追加素材","Download and expand your set")}</h2>
<p>${t("点击预览图下载透明 PNG。同一项目下把红色改为蓝色，追加一瓶法力药水。项目保存在浏览器的 IndexedDB 中，清除站点数据会删除项目。刷新页面后需重新输入密钥。","Click the preview to download a transparent PNG. Change red to blue and add a mana potion under the same project name. Projects live in IndexedDB. Clearing site data removes them. Refreshing clears your key.")}</p>
<p><a href="${site}settings/">${t("配置模型","Configure model")}</a> · <a href="${site}library/">${t("浏览示例素材","Browse sample sprites")}</a> · <a href="${site}starter/">${t("下载 Godot 示例","Get the Godot demo")}</a> · <a href="${source}">${t("本地版与源码","Local app and source")}</a></p>
</main></body></html>`;
}
