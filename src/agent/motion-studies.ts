import type { AssetSpec } from "@/contracts/asset-plan";
import studies from "../../resources/pixelbolt-art/motion-studies.json";

export type MotionStudy = typeof studies[keyof typeof studies];
const actions = [
  ["flap", /\b(flap(?:ping)?|wingbeats?)\b|拍翅|振翅|扇翅|扑翼/iu],
  ["blink", /\b(blink(?:ing)?|wink(?:ing)?)\b|眨眼/iu],
  ["wave", /\b(wav(?:e|ing)|salut(?:e|ing))\b|挥手|招手|敬礼/iu],
  ["walk", /\b(walk(?:ing)?|run(?:ning)?|trot(?:ting)?|stride)\b|步行|行走|走路|小跑|奔跑/iu],
  ["swing", /\b(swing(?:ing)?|slash(?:ing)?|strike|melee)\b|挥剑|挥刀|劈砍/iu],
  ["idle", /\b(idle|breathe|breathing)\b|待机|呼吸/iu],
] as const;

export function selectMotionStudy(spec: AssetSpec): MotionStudy | undefined {
  if (spec.form !== "clip") return;
  if (spec.production === "water-loop") return studies.water;
  if (spec.profile === "effect") return studies.effect;
  if (spec.profile === "character") {
    for (const text of [spec.variant.action ?? "", spec.name + " " + spec.description]) {
      const match = actions.find(([, pattern]) => pattern.test(text.replace(/[_-]/g, " ")));
      if (match) {
        const study = studies[match[0]];
        if (match[0] === "walk" && spec.production === "creature") return { ...study, source: "upstream/examples/fox.poses.json" };
        return study;
      }
    }
  }
  return studies.other;
}

export function isMotionPart(name: string, study: MotionStudy) {
  return name.toLowerCase().split(/[^a-z0-9]+/).some(word => study.parts.includes(word));
}
