import { defineCopy } from "../../shared/i18n/locale";
export const settingsCopy = defineCopy({
  "zh-CN": {
    title: "模型与 Agent 设置", intro: "选择 PixelForge 如何理解需求、绘制素材和调用生图服务。设置应用于此后创建的计划。",
    agent: "任务执行 Agent", builtin: "内置 Agent", local: "本地 Agent",
    agentHelp: "内置 Agent 使用下方的 Chat 模型。需要生成静态位图时，可配置 Image 模型。",
    localAgentHelp: "本地 Agent 沿用自己的账户和登录状态。",
    acpHint: "先在电脑上登录 Agent。Codex 和 Claude Code 需要 ACP 适配器，可在下方的 ACP Registry 查找。OpenCode 自带 ACP。测试和生成可能消耗额度。",
    backToCreate: "回首页创作",
    installed: "检测本机 Agent", registry: "打开 ACP Registry", manual: "手动添加命令",
    installedEmpty: "未找到可直接启动的 ACP Agent。可以从注册表安装，或手动输入命令。",
    registrySearch: "搜索注册表", registryEmpty: "没有匹配的 Agent。", unavailable: "当前平台或安装方式暂不可用",
    install: "安装", use: "使用", trust: "只添加你信任的程序。ACP Agent 以本机账户权限启动。",
    name: "Agent 名称", command: "可执行文件路径或命令", args: "启动参数（每行一个）",
    commandHint: "Windows 请选用 .exe，或使用 node 并将脚本路径作为参数。",
    selected: "待使用", saveAgent: "保存 Agent", verifyAgent: "测试 ACP 连接",
    chat: "Chat / Coding 模型", chatHelp: "为内置 Agent 提供需求理解、规格规划和结构化绘制能力。",
    image: "Image 模型", imageHelp: "使用 OpenAI Images 兼容接口生成静态位图。测试会生成一张图像，可能产生费用。",
    provider: "供应商", url: "Base URL", model: "Model ID", key: "API Key", keySaved: "已配置，输入可替换",
    keyEmpty: "输入 API Key", clearKey: "清除当前密钥", undoClear: "保留当前密钥",
    environment: "来自环境变量", savedSource: "已保存", unconfigured: "待配置",
    discover: "获取模型列表", chooseModel: "从列表选择", noModels: "供应商未返回模型列表。可直接填写 Model ID。",
    verify: "测试连接", verified: "连接成功", acpOk: "ACP v1 与结构化工具验证通过", save: "保存模型",
    reset: "恢复环境默认值", saving: "正在处理…", saved: "已保存", loading: "正在读取设置…",
    error: "操作失败，请检查服务或配置后重试。", auth: "供应商拒绝认证，请检查 API Key。",
    invalid: "配置信息无效。请检查地址、模型 ID 或命令参数。", conflict: "设置已更新，请刷新页面后重试。",
    localOnly: "设置仅在本地工作区可用。", rejected: "服务未返回预期结果，请检查模型、登录状态或兼容性。",
    connection: "请确认模型服务可访问，或本机 Agent 已登录并允许 MCP 工具。",
  },
  en: {
    title: "Models and Agent settings", intro: "Choose how PixelForge interprets briefs, draws assets, and generates images. Changes apply to new plans.",
    agent: "Task executor", builtin: "Built-in Agent", local: "Local Agent",
    agentHelp: "The built-in Agent uses the Chat model below. Configure an Image model to generate still bitmaps.",
    localAgentHelp: "The local Agent uses its existing account and login.",
    acpHint: "Sign in to your Agent first. Look for the Codex or Claude Code adapter in the ACP Registry below. OpenCode includes ACP. Tests and generation may use your quota.",
    backToCreate: "Back to creating",
    installed: "Find installed Agents", registry: "Open ACP Registry", manual: "Enter a custom command",
    installedEmpty: "No ready-to-use ACP launchers found. Install one from the Registry or enter a command.",
    registrySearch: "Search the Registry", registryEmpty: "No matching Agents.", unavailable: "Unavailable for this platform or installer",
    install: "Install", use: "Use", trust: "Add software you trust. ACP Agents launch with the local user's permissions.",
    name: "Agent name", command: "Executable path or command", args: "Launch arguments, one per line",
    commandHint: "On Windows, select an .exe, or use node with the script path as an argument.",
    selected: "Selected to use", saveAgent: "Save Agent", verifyAgent: "Test ACP connection",
    chat: "Chat / Coding model", chatHelp: "The built-in Agent uses this model for planning, asset specifications, and structured drawings.",
    image: "Image model", imageHelp: "Uses an OpenAI Images-compatible endpoint for still bitmaps. A connection test generates one image and may incur a charge.",
    provider: "Provider", url: "Base URL", model: "Model ID", key: "API key", keySaved: "Configured. Enter a value to replace it.",
    keyEmpty: "Enter an API key", clearKey: "Clear saved key", undoClear: "Keep current key",
    environment: "From environment", savedSource: "Saved", unconfigured: "Not configured",
    discover: "Load models", chooseModel: "Choose a listed model", noModels: "The provider returned no models. Enter a model ID directly.",
    verify: "Test connection", verified: "Connection verified", acpOk: "ACP v1 and structured tool verified", save: "Save model",
    reset: "Use environment defaults", saving: "Working…", saved: "Saved", loading: "Loading settings…",
    error: "The request failed. Check the service and try again.", auth: "The provider refused authentication. Check the API key.",
    invalid: "Check the URL, model ID, or command arguments.", conflict: "Settings changed. Reload this page and try again.",
    localOnly: "Settings are available in the local workspace.", rejected: "Unexpected result. Check the model, login, or compatibility.",
    connection: "Check that the model service is reachable, or that the local Agent is signed in and permits MCP tools.",
  },
});
export type SettingsCopy = (typeof settingsCopy)[keyof typeof settingsCopy];

export function settingsError(error: unknown, t: SettingsCopy) {
  const code = error instanceof Error ? error.message : "";
  if (code === "provider_auth") return t.auth;
  if (code === "revision_conflict") return t.conflict;
  if (code === "validation_failed") return t.invalid;
  if (code === "provider_rejected") return t.rejected;
  if (code === "provider_unavailable" || code === "capability_missing") return t.connection;
  return t.error;
}
