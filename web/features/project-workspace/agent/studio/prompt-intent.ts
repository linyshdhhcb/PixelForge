import { animationRequirement, requiresStill } from "../../../../../src/agent/animation-requirements";
import { requestsVoxelOutput } from "../../../../../src/domain/voxel-intent";

type Translate = (zh: string, en: string) => string;
export type Rejection = { code: string; details?: { reason?: string } };

// Reproduce the original bytes on retries. The submission key is derived from the full brief.
export function studioPrompt(kind: number, text: string, locale: "zh-CN" | "en", legacy: boolean) {
  const zh = locale === "zh-CN";
  if (kind === 0) return text.trim();
  const hint = kind === 2
    ? zh ? "单件逐帧动画精灵。" : legacy ? "One animated sprite clip." : "One animation clip. "
    : legacy ? zh ? "单件静态二维精灵。" : "One static 2D sprite."
    : zh ? "一张静态精灵。" : "One static pixel asset. ";
  return hint + text.trim();
}

// Check the user's words before adding the planning hint. Leave free-form lists and ambiguous
// action poses to intake and the planner. A numbered animation timeline is not an asset list.
export function modeConflict(kind: number, text: string): { reason: string; target?: number } | undefined {
  if (!text.trim()) return;
  if (text.includes("\n") && /[|｜]/.test(text)) {
    let rows = 0;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*[0-9０-９]+[.．、)）]\s*[^|｜\s][^|｜]*[|｜]\s*\S/.test(line) && ++rows === 2) {
        return { reason: "inventory" };
      }
    }
  }
  const model = requestsVoxelOutput(text);
  const motion = animationRequirement(text);
  if (model && motion) return { reason: "voxel_animated" };
  if (kind !== 0 && model) return { reason: "voxel_opt_in", target: 0 };
  if (kind !== 2 && motion) return { reason: kind === 0 ? "voxel_animated" : "motion", target: 2 };
  if (kind === 2 && requiresStill(text)) return { reason: "still", target: 1 };
}

export function creationGuidance(reason: string, t: Translate) {
  switch (reason) {
    case "voxel_opt_in":
      return t("需要可编辑模型，请选 3D 体素。只要平面效果，可写「2D 体素风」。",
        "Choose 3D voxel for a model. For a flat image, describe a 2D voxel-style sprite.");
    case "voxel_animated":
      return t("3D 体素只支持静态模型。需要动作，请改为 2D 动画。",
        "3D voxels are static. For motion, request a 2D animation.");
    case "motion":
      return t("需求包含动画，请切到动画或删去动作要求。", "Choose Animation or remove the motion request.");
    case "still":
      return t("需求指定了静态图，请切到 2D 精灵或修改描述。", "Choose 2D sprite for a still image or revise the prompt.");
    case "inventory":
      return t("这里每次制作一件。请在首页用 2D 自动生成提交清单。",
        "Create one asset here. Submit lists from Home with automatic 2D generation.");
    case "voxel_multiple":
    case "voxel_delivery":
      return t("每次只做一个静态体素角色、道具或场景物件，请拆分清单或移除动画。",
        "Request one static voxel character, prop or scenery object. Remove lists and animation.");
    case "voxel_unsupported":
      return t("请描述单个物件，使用所选体素规格，交付 VOX、GLB 和八向图。",
        "Describe one asset using the selected grid for VOX, GLB and eight views.");
    case "voxel_style":
      return t("体素需要至少两种可用颜色，请核对项目调色板和风格锁定项。",
        "Voxels need at least two colors. Check the project palette and style locks.");
    case "voxel_budget":
      return t("体素输出预算至少需要 4 MiB，请检查项目限制。", "Voxel output requires a budget of at least 4 MiB.");
  }
}

export function rejectionMessage(error: Rejection, t: Translate) {
  const specific = creationGuidance(error.details?.reason ?? "", t);
  if (specific) return specific;
  switch (error.code) {
    case "validation_failed":
    case "coverage_incomplete":
      return t("请核对素材类型并描述单件需求。多件清单请在首页提交。",
        "Check the type and describe one asset. Submit lists from Home.");
    case "capability_missing":
      return t("本机暂不支持这项生成，请检查服务配置或更换素材类型。",
        "Generation unavailable. Check local settings or choose another type.");
    case "idempotency_conflict":
      return t("此提交编号已关联其他需求，请先查看任务记录。",
        "This submission ID belongs to another request. Check job history first.");
    case "project_busy":
      return t("项目已有任务在运行，请在完成后重试。", "A project task is running. Try again when it finishes.");
    case "submission_uncertain":
      return t("请先核对原任务记录，避免重复提交。", "Check the original job before submitting again.");
    case "budget_exceeded":
      return t("需求超出生成预算，请缩减范围。", "This exceeds the generation budget. Reduce the scope.");
  }
}
