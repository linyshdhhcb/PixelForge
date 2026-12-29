import { test, expect } from "@playwright/test";
import { createdProjectId, mockStudioApi } from "./studio-fixture";
import { languageKey } from "../shared/i18n/locale";

const languages = [
  ["ja", "ホーム", "プロジェクトを作成"],
  ["ko", "홈", "프로젝트 만들기"],
  ["es", "Inicio", "Crear proyecto"],
  ["pt-BR", "Início", "Criar projeto"],
  ["ru", "Главная", "Создать проект"],
] as const;

test.beforeEach(async ({ page }) => {
  await mockStudioApi(page);
  await page.route("**/api/v1/generation/capabilities", route => route.fulfill({ json: { voxel: true } }));
});

test("在七种界面语言之间切换，保留草稿、焦点和设置", async ({ page, isMobile }, info) => {
  const writes: string[] = [];
  page.on("request", req => { if (req.method() === "POST") writes.push(req.url()); });
  await page.goto("/");
  const select = page.getByRole("combobox", { name: "切换语言" });
  await expect(select.locator("option")).toHaveText(["简体中文", "English", "日本語", "한국어", "Español", "Português (Brasil)", "Русский"]);
  const picker = page.locator(".pf-language-select");
  const brief = page.locator(".pf-brief textarea");
  const text = "宝箱 · My {0} chest · 蓝色";
  await brief.fill(text);
  await picker.focus();
  if (!isMobile) {
    await picker.press("ArrowDown");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(picker).toBeFocused();
  }
  for (const [tag, home, create] of languages) {
    await picker.selectOption(tag);
    await expect(page.locator("html")).toHaveAttribute("lang", tag);
    await expect(page.locator(".pf-navigation a").first()).toHaveText(home);
    await expect(page.locator(".pf-brief-submit")).toHaveText(create);
    await expect(brief).toHaveValue(text);
    await expect(picker).toHaveValue(tag);
    expect(await page.evaluate(key => localStorage.getItem(key), languageKey)).toBe(tag);
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(await page.locator(".pf-quick-actions button").evaluateAll(buttons =>
      buttons.filter(b => b.getBoundingClientRect().right > innerWidth + 1).map(b => b.textContent))).toEqual([]);
  }
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(brief).toHaveValue(text);
  await page.locator(".pf-theme").click();
  await page.screenshot({ path: info.outputPath("russian-light.png"), scale: "css" });
  await picker.selectOption("zh-CN");
  await expect(brief).toHaveValue(text);
  expect(writes).toEqual([]);
});

test.describe("浏览器语言偏好", () => {
  test.use({ locale: "pt-PT" });
  test("忽略无效的持久化值，存储受限时仍可切换", async ({ page }) => {
    await page.addInitScript(key => {
      localStorage.setItem(key, "__proto__");
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException("Disabled", "SecurityError");
        return original.call(this, name, value);
      };
    }, languageKey);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "pt-BR");
    await page.getByRole("combobox", { name: "Trocar idioma" }).selectOption("ja");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja");
    expect(await page.evaluate(key => localStorage.getItem(key), languageKey)).toBe("__proto__");
  });
});

test("新语言使用兼容的规划语言，保留原始输入并且不自动重发", async ({ page }) => {
  const orders: unknown[] = [];
  await page.route("**/release/intake", route => {
    orders.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { code: "validation_failed" } });
  });
  await page.goto("/studio/projects/" + createdProjectId + "/agent");
  const field = page.locator(".pf-studio-lab footer textarea");
  await page.locator(".pf-language-select").selectOption("ja");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  const prompt = "銀のランタンを一つ";
  await field.fill(prompt);
  await field.press("Enter");
  await expect.poll(() => orders.length).toBe(1);
  expect(orders[0]).toMatchObject({ locale: "en", prompt: "One static pixel asset. " + prompt });
  await page.locator(".pf-language-select").selectOption("ru");
  await expect(page.locator("html")).toHaveAttribute("lang", "ru");
  await expect(field).toHaveValue(prompt);
  expect(orders).toHaveLength(1);
});
