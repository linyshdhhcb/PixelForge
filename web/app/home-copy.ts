export const themes = ["farm", "fantasy", "dungeon", "island"] as const;
export type Theme = typeof themes[number];

export const homeCopy = {
  "zh-CN": {
    title: "一句话生成", titleAccent: "整套游戏素材",
    lead: "PixelForge 帮你规划、生成、质检并交付高质量的像素游戏资产。", brief: "描述你的游戏素材需求",
    start: "创建项目", genres: "游戏类型", recent: "最近项目", examples: "示例项目",
    planning: "Agent 正在规划资产规格和变体…", briefLoading: "正在读取项目需求…",
    editing: "正在修改", stopEditing: "取消修改", updatePlan: "更新资产计划",
    allProjects: "查看全部项目", backRecent: "查看最近项目", count: "个资产",
    openProject: "打开项目", templates: "推荐模板",
    useTemplate: "使用模板", noMatches: "未找到匹配的项目或模板。", backendUnavailable: "暂时无法读取项目，请检查本地服务。", projectsLoading: "正在读取项目…",
    agentSubtitle: "规划、生成、质检与交付", agentPanel: "PixelForge Agent 能力",
    features: [
      ["自动规划资产", "理解游戏玩法与需求，提取资产规格、变体和生产顺序。"],
      ["自动生成角色动画", "生成待机、行走等动作，预览多方向精灵与帧时序。"],
      ["自动生成场景素材", "生成地形、地图、建筑和植被，组合可用的像素场景。"],
      ["自动质量检测", "核对透明度、尺寸与覆盖度，调整后重跑指定变体。"],
      ["预览和下载产物", "下载 PNG、WebP、JPEG、SVG 和素材数据。"],
    ],
    cards: {
      farm: { name: "像素农场物语", title: "农场经营 RPG 模板", tag: "经营", detail: "农场地图 · 植被 · 角色",
        prompt: "生成一个 14 列 × 12 行的俯视像素农场地图，每格 16 像素。东边有水岸，南边入口通过土路连到农舍，周围散布几棵橡树。另做一个 64 像素的农夫 NPC，四个方向分别有待机与行走。整体是清爽的 16 位像素画风。" },
      fantasy: { name: "勇者传说 RPG", title: "经典像素 RPG 模板", tag: "经典", detail: "角色 · 宝箱 · 技能特效",
        prompt: "制作经典像素 RPG 的三项素材。一个 64×64 旅法师 NPC，朝东和朝南各做待机与行走；一个 32 像素的铜边宝箱，分打开与关闭；一个 64 像素的冰霜新星技能特效。各素材采用协调的蓝紫色系。" },
      dungeon: { name: "森林地牢冒险", title: "2D 动作冒险模板", tag: "动作", detail: "动画 · 命中特效 · 地形",
        prompt: "生成一个 64 像素森林巡林者的南向行走、一个朝东的单次火属性命中火花和一张 32 像素无缝岩石地形贴图。整体为冷青色森林冒险游戏的 16 位像素风。" },
      island: { name: "海岛生存建造", title: "海岛生存模板", tag: "生存", detail: "水面动画 · 道具 · 地形",
        prompt: "生成海岛生存像素游戏的资产。一个 32 像素热带浅水循环动画、一张 32 像素无缝沙滩地形贴图，以及一枚 32 像素的海蓝色指南针库存图标，整体使用明亮的海蓝与沙金配色。" },
    },
    other: [
      { name: "休闲解谜", prompt: "生成一枚 32 像素蓝色钥匙和一个绿色像素游戏按钮。按钮需要普通、悬停和禁用三种状态。" },
      { name: "竞速游戏", prompt: "生成一个俯视 32 像素青色赛车轮胎部件和一枚 32 像素黄色加速技能图标，采用统一的像素风。" },
    ],
  },
  en: {
    title: "One prompt. ", titleAccent: "A full game asset set.",
    lead: "PixelForge plans, generates, checks, and delivers pixel art for your game.", brief: "Describe your game assets",
    start: "Create project", genres: "Game genres", recent: "Recent projects", examples: "Example projects",
    planning: "The Agent is planning assets and variants…", briefLoading: "Loading project brief…",
    editing: "Editing", stopEditing: "Cancel editing", updatePlan: "Update asset plan",
    allProjects: "View all projects", backRecent: "View recent projects", count: "assets",
    openProject: "Open project", templates: "Recommended templates",
    useTemplate: "Use template", noMatches: "No matching projects or templates.", backendUnavailable: "Projects are unavailable. Check the local service.", projectsLoading: "Loading projects…",
    agentSubtitle: "Plan, generate, check, and deliver", agentPanel: "PixelForge Agent capabilities",
    features: [
      ["Plan assets automatically", "Turn gameplay needs into asset specifications, variants, and a production plan."],
      ["Generate character animation", "Preview directional sprites, idle and walk cycles, and frame timing."],
      ["Generate environment assets", "Build terrain, maps, structures, and vegetation into a pixel art scene."],
      ["Check asset quality", "Check transparency, dimensions, and coverage, then rerun selected variants."],
      ["Preview and download", "Download PNG, WebP, JPEG, SVG, and asset data."],
    ],
    cards: {
      farm: { name: "Pixel Farm Story", title: "Farming RPG template", tag: "Simulation", detail: "Farm map · Vegetation · Characters",
        prompt: "Generate a top-down pixel farm map, 14 columns by 12 rows at 16 pixels per cell. Put a shore on the east, a dirt road from the south entrance to a farmhouse, and oak trees around it. Add a 64-pixel farmer NPC with idle and walk variants in four directions. Use a bright 16-bit pixel art style." },
      fantasy: { name: "Hero's Legend RPG", title: "Classic pixel RPG template", tag: "Classic", detail: "Characters · Chests · Effects",
        prompt: "Generate three assets for a classic pixel RPG. A 64px wandering mage with idle and walk facing east and south, a 32px copper treasure chest in open and closed states, and a 64px frost nova skill effect. Use a shared blue-purple palette." },
      dungeon: { name: "Forest Dungeon", title: "2D action adventure template", tag: "Action", detail: "Animation · Hit effects · Terrain",
        prompt: "Generate a 64px forest ranger walking south, an east-facing one-shot fire hit spark, and a seamless 32px rocky terrain texture for a deep teal 16-bit adventure game." },
      island: { name: "Island Survival", title: "Island survival template", tag: "Survival", detail: "Water animation · Props · Terrain",
        prompt: "Generate three island survival assets. A 32px tropical shallow water loop, a 32px seamless sandy beach texture, and a 32px turquoise compass inventory icon. Use ocean blue and warm sand colors." },
    },
    other: [
      { name: "Puzzle", prompt: "Create a 32-pixel blue key and a green game button with normal, hover, and disabled states." },
      { name: "Racing", prompt: "Create a top-down 32-pixel teal racer tire part and a 32-pixel yellow speed boost icon in a consistent pixel style." },
    ],
  },
} as const;
