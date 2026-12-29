// Hand-authored articles. Only the validated repository URL and relative paths vary by deployment.
function article({ en, root, source }, { title, description, image, alt, content }) {
  const t = (zh, english) => en ? english : zh;
  return {
    title, description, image, alt,
    html: (tags, section) => `<!doctype html>
<html lang="${en ? "en" : "zh-CN"}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#101422">
${tags}
<link rel="icon" href="${root}home/mark.svg">
<style>
:root{color-scheme:dark}
body{margin:0;background:#101422;color:#e6ebfc;font:17px/1.7 system-ui,sans-serif}
main{max-width:850px;margin:auto;padding:20px 5% 60px;overflow-wrap:anywhere}
nav,figcaption,footer{display:flex;flex-wrap:wrap;gap:6px 20px;align-items:center}
nav,figcaption{justify-content:space-between}
nav a:first-child{font-weight:800;font-size:22px;text-decoration:none}
a{color:#86eddd;text-underline-offset:4px}
a:focus-visible{outline:2px solid currentColor;outline-offset:4px}
h1,h2{color:#f5f6fc;text-wrap:balance;line-height:1.25;scroll-margin-top:20px}
h1{font-size:clamp(28px,4vw,44px);letter-spacing:-.025em}
h2{margin-top:1.5em;font-size:23px}
img{display:block;width:100%;height:auto;border-radius:12px}
figure{margin:26px 0}
figure img{image-rendering:pixelated;background:#1c2437}
figcaption{margin-top:8px}
figcaption a{display:inline-block;padding:6px 0}
figcaption a+a{margin-left:18px}
blockquote{margin:16px 0;padding:16px 20px;background:#20283e;border-left:4px solid #86eddd}
footer{border-top:1px solid #46516a;margin-top:32px;padding-top:20px}
</style></head><body><main>
<nav><a href="${root}">PixelForge</a>
<a lang="${en ? "zh-CN" : "en"}" href="${root}${en ? "" : "en/"}${section}/">${en ? "简体中文" : "English"}</a></nav>
<h1>${title}</h1><p>${description}</p>
${content}
<footer>
<a href="${root}library/">${t("浏览示例素材", "Sample library")}</a>
<a href="${root}starter/">${t("Godot 4.3 示例工程", "Godot 4.3 project")}</a>
<a href="${source}">${t("GitHub 源码", "Source on GitHub")}</a>
<a href="${source}/blob/main/LICENSE">${t("MIT 许可证", "MIT license")}</a>
</footer>
</main></body></html>\n`,
  };
}

export function guide(options) {
  const { en, root, source } = options;
  const t = (zh, english) => en ? english : zh;
  const image = "previews/yimu-xiantian-assets.png";
  const alt = t("一亩仙田的角色动作、种子和道具", "Character poses, seeds and items from Yimu Xiantian");
  return article(options, {
    title: t("如何生成透明背景的像素游戏素材", "How to generate pixel art sprites with transparent backgrounds"),
    description: t("PixelForge 是一款开源 AI 像素画生成器。用自己的 Chat 模型绘制一瓶 32 × 32 的治疗药水，下载透明 PNG，再用同一套风格制作法力药水。",
      "PixelForge is an open-source AI pixel art generator. Use your Chat model to draw a 32 × 32 healing potion, save a transparent PNG and make a matching mana potion."),
    image, alt,
    content: `<img src="${root}${image}" width="1600" height="560" alt="${alt}">
<h2 id="model">1. ${t("连接 Chat 模型", "Connect your Chat model")}</h2>
<p>${t(`打开<a href="${root}settings/">模型与 Agent</a>，填写可信服务的 HTTPS Base URL、模型 ID 和限额 API Key，点击「测试并保存」。服务需兼容 OpenAI Chat Completions 并允许浏览器跨域请求。`,
    `Open <a href="${root}settings/">Models and Agent</a>. Enter a trusted HTTPS base URL, model ID and restricted API key. Choose “Test and save”. Your endpoint must support OpenAI-compatible Chat Completions and browser requests via CORS.`)}</p>
<p>${t("浏览器会把密钥和提示词直接发给所选服务。测试和生成可能计费。刷新页面会清除密钥。",
    "Your browser sends the key and prompt directly to the selected service. Your provider may charge for tests and generation. Reloading clears your key.")}</p>
<h2 id="prompt">2. ${t("在项目中绘制药水瓶", "Draw a potion in a project")}</h2>
<p>${t("保存后在同一标签页点击「进入项目」。输入项目名，选择 32 × 32，粘贴下方需求。",
    "After saving, select “Open projects” in the same tab. Enter a project name, select 32 × 32 and paste this prompt.")}</p>
<blockquote>${t("绘制一瓶红色治疗药水。正面视角，圆形玻璃瓶，软木塞，深紫色单像素描边，左上角白色高光。背景透明，四周留两像素。",
    "Draw one red healing potion, front view. Round glass bottle, cork stopper, one-pixel dark purple outline, white highlight at the top left. Transparent background with two pixels of padding.")}</blockquote>
<p>${t("点击「创建项目并生成」。Chat 模型返回绘图指令，PixelBolt 在浏览器中将它们绘制为像素图。每批支持 1–4 张静态图。",
    "Select “Create and generate”. The Chat model returns drawing instructions and PixelBolt renders them in your browser. Each batch produces one to four static sprites.")}</p>
<h2 id="download">3. ${t("下载与追加素材", "Download and expand your set")}</h2>
<p>${t("点击预览图下载透明 PNG。保留项目名和原来的形状、描边与光源描述，把红色治疗药水改成蓝色法力药水，点击「追加素材」。项目保存在当前浏览器的 IndexedDB 中，清除站点数据会删除项目。",
    "Click the preview to download the PNG. Keep the project name, shape, outline and lighting. Change the red healing potion to a blue mana potion and choose “Add assets”. Projects live in IndexedDB in this browser. Clearing site data deletes them.")}</p>
<h2 id="no-key">${t("没有 API 密钥可以做什么？", "What can I do without an API key?")}</h2>
<p>${t(`直接<a href="${root}library/">下载示例素材</a>、<a href="${root}#games">试玩三款游戏</a>，或打开<a href="${root}starter/">深渊魔剑示例</a>，在 Godot 4.3 中查看角色和法术效果。`,
    `<a href="${root}library/">Download sample sprites</a>, <a href="${root}#games">play three games</a> or open the <a href="${root}starter/">Abyss Blade project</a> in Godot 4.3 to inspect character sprites and spell effects.`)}</p>
<h2 id="local">${t("如何制作动画或 3D 模型？", "How do I create animations or 3D models?")}</h2>
<p>${t(`在线版可预览示例动画。制作角色动画、瓦片地图或导出自己的 Godot 场景，请使用<a href="${source}/blob/main/README.zh-CN.md">本地工作台</a>。也可以先下载<a href="../voxel/">体素模型和八向图集</a>，对照 VOX、GLB 和 PNG 的用途。`,
    `The browser demo previews sample animations. Use the <a href="${source}/blob/main/README.md">local workspace</a> to animate characters, build tilemaps or export your own Godot scene. Explore <a href="../voxel/">voxel models and sprite sheets</a> to compare VOX, GLB and PNG files.`)}</p>`,
  });
}

export function voxel(options) {
  const { en, root, source } = options;
  const t = (zh, english) => en ? english : zh;
  const examples = [
    ["roadster", t("红色跑车", "Red sports car")],
    ["fighter", t("双发战机", "Twin-engine fighter")],
    ["cottage", t("青顶木屋", "Teal-roof cottage")],
  ];
  const figures = examples.map(([slug, name], i) => {
    const path = root + "voxel/" + slug;
    return `<figure><img src="${path}.png" width="1024" height="128" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} alt="${name}${t("的八方向像素图", " in eight directions")}">
<figcaption><strong>${name}</strong><span>
<a href="${path}.mp4" aria-label="${name} · ${t("观看制作录像", "Watch creation video")}">${t("制作录像", "Watch video")}</a>
<a href="${path}.zip" download aria-label="${name} · ${t("下载 ZIP", "Download ZIP")}">${t("下载 ZIP", "Download ZIP")}</a>
</span></figcaption></figure>`;
  }).join("\n");
  return article(options, {
    title: t("3D 体素模型与八向像素图集下载", "Download 3D voxel models and eight-view sprite sheets"),
    description: t("下载 PixelForge 制作的跑车、战机和木屋。每个示例包包含 VOX、GLB 和透明 PNG 八向图集，无需 API 密钥。制作新模型需使用本地版。",
      "Download a sports car, fighter or cottage made with PixelForge. Each ZIP includes VOX, GLB and a transparent eight-view PNG sprite sheet. No API key is needed for downloads. Create new models in the local app."),
    image: "voxel/preview.png", alt: t("跑车、战机和木屋的八向像素图集", "Eight pixel art views each of a car, fighter and cottage"),
    content: `${figures}
<h2 id="formats">${t("解压后该用哪个文件？", "Which file should I use?")}</h2>
<ul>
<li><code>model.vox</code> · ${t("在支持 VOX 的编辑器中修改体素和颜色。", "Edit individual voxels and colors in a VOX editor.")}</li>
<li><code>model.glb</code> · ${t("将静态模型导入支持 glTF 的 3D 工具。", "Import the static model into a 3D tool that supports glTF.")}</li>
<li><code>views.png</code> · ${t("用于 2D 游戏。按 8 列、1 行切分，每格 128 × 128 像素。对应方向和坐标见 views.json。", "For 2D games, split the sheet into eight columns and one row of 128 × 128 sprites. See views.json for directions and coordinates.")}</li>
<li><code>slices.png</code> · ${t("从底到顶横向排列的模型切片。", "Inspect the layers of the model, arranged from bottom to top across the strip.")}</li>
</ul>
<h2 id="create">${t("如何生成自己的体素模型？", "How do I make my own voxel model?")}</h2>
<p>${t(`使用<a href="${source}/releases/latest">Windows 桌面版</a>，或按<a href="${source}/blob/main/README.zh-CN.md#实验性-3d-体素">源码运行说明</a>启用实验性 3D 体素功能。配置 Chat/Coding 模型或本地 ACP Agent，每次描述一个主体。模型调用可能计费。`,
    `Install the <a href="${source}/releases/latest">Windows app</a> or <a href="${source}/blob/main/README.md#experimental-3d-voxels">enable experimental voxels from source</a>. Configure a Chat/Coding model or a local ACP agent. Describe one subject per run. Model calls may incur charges.`)}</p>
<p>${t("在资产库检查正面、背面和两侧，确认车轮、机翼或屋檐没有缺失。下载单个模型的体素 ZIP，整项目 ZIP 只包含封面。当前仅支持静态模型。",
    "Check the front, back and side views in the library for missing wheels, wings or eaves. Download the individual voxel ZIP. The project ZIP includes only the cover. Models are static.")}</p>
<p><a href="../guide/">${t("用文字生成透明 PNG 像素精灵", "Generate a transparent PNG sprite from text")}</a></p>`,
  });
}
