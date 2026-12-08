const motion = /动画|动效|动态(?:的|图|版|素材|精灵)|可播放|逐帧|(?:^|[^\p{L}\p{N}])(?:animated|animations?|motion clips?|sprite sequences?|gif)(?=$|[^\p{L}\p{N}])/iu;
const negativeMotion = /(?:不要|无需|无须|不需要|不做|不制作|不生成|不交付|禁止|without\s+|no\s+|do not (?:make|generate|deliver|include)\s+)(?:单独|独立|任何|额外|一段|做|生成|交付|可播放(?:的)?|any\s+|an?\s+|extra\s+){0,3}(?:动画|动效|GIF|animated|animations?)/gi;
const stillOnly = /仅(?:需|要|交付)?\s*静态|只(?:要|需|交付)\s*静态|只做静态|静态(?:图|素材|帧)\s*(?:即可|就行)|\b(?:static|still)s?\s+only\b|\bonly\s+(?:a\s+)?(?:static|still)\b/i;
const appliesToAll = /每(?:个|种|项|件|款|只|位)|逐项|各自|全部|(?:均|都)(?:需|要|应|交付)|\b(?:each|every|all)\b/i;

function clauses(text: string) {
  return text.split(/[。！？；\r\n;!?]+|(?<=\.)\s+/).map(value => value.trim());
}

function requestsAnimation(clause: string) {
  return !stillOnly.test(clause) && motion.test(clause.replace(negativeMotion, ""));
}

export function animationRequirement(text: string, globalOnly = false) {
  const requested = clauses(text).filter(clause => requestsAnimation(clause) && (!globalOnly || appliesToAll.test(clause)));
  if (!requested.length) return undefined;
  // Explicitly quoted timelines are authoritative. Other descriptions remain in the art brief.
  const timeline = /[「“](.{1,900}?)[」”]/gu;
  const beats = [...text.matchAll(timeline)].map(match => match[1]!.split(/\s*(?:→|->)\s*/).map(beat => beat.trim()))
    .find(steps => steps.length >= 2 && steps.length <= 16 && steps.every(step => step.length > 0 && step.length <= 80));
  return { beats };
}

export function scopedAnimationRequirement(brief: string, shared: string) {
  const explicit = animationRequirement(brief);
  if (explicit) return explicit.beats ? explicit : { beats: animationRequirement(shared, true)?.beats };
  if (stillOnly.test(brief) || brief.search(negativeMotion) !== -1) return undefined;
  return animationRequirement(shared, true);
}

export function namedAnimationRequirement(prompt: string, name: string) {
  return animationRequirement(clauses(prompt).filter(clause => clause.toLowerCase().includes(name.toLowerCase())).join("\n"))
    ?? animationRequirement(prompt, true);
}
