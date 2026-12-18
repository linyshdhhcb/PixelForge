import {expect,test} from "bun:test";
import {requiresStill,animationRequirement,namedAnimationRequirement} from "./animation-requirements";

test("negated lists do not force motion or swallow a following animated request",()=>{
  expect(requiresStill("只画一个 32×32 像素的静态游戏道具。单张，不要场景、动画或额外变体。")).toBe(true);
  expect(requiresStill("Static icon. No scenery, shadows, or animation.")).toBe(true);
  expect(requiresStill("静态图标。风铃需要播放动画。","风铃")).toBe(false);
  expect(requiresStill("不要静态，必须是动画。")).toBe(false);
  expect(requiresStill("固定相机，静态背景，角色行走动画。")).toBe(false);
  expect(animationRequirement("静态道具。单张，不要场景、动画或额外变体。")).toBeUndefined();
  expect(animationRequirement("图标无需背景、场景和动效。")).toBeUndefined();
  expect(animationRequirement("No scenery, shadows, or animation.")).toBeUndefined();
  expect(animationRequirement("不要背景、文字，另做循环动画。")).toMatchObject({playback:"loop"});
  expect(animationRequirement("No background, make an animated sprite.")).toBeDefined();
  expect(namedAnimationRequirement("每件都需要循环动画。徽章不要特效、动画。","徽章")).toBeUndefined();
});
