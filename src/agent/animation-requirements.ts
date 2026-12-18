const motion = /动画|动效|动态(?:的|图|版|素材|精灵|技能|特效|角色|道具)|可播放|逐帧|(?:^|[^\p{L}\p{N}])(?:animated|animations?|motion clips?|sprite sequences?|gif)(?=$|[^\p{L}\p{N}])/iu;
const negativeMotion = /(?:不要|无需|无须|不需要|不做|不制作|不生成|不交付|禁止|without\s+|no\s+|do not (?:make|generate|deliver|include)\s+)(?:单独|独立|任何|额外|一段|做|生成|交付|可播放的?|(?:无缝)?循环的?|any\s+|an?\s+|extra\s+|(?:seamless\s+)?looping\s+){0,3}(?:动画|动效|动态|GIF|animated|animations?)/gi;
// Consume only noun lists inside the negation. A new request after a comma must survive.
const excludedList = /(?:不要|无需|无须|不需要|不做|不制作|不生成|不交付|禁止)\s*(?:[^和或以、，。！？；,;\r\n\s]{1,16}\s*(?:、|或|以及|和)\s*){1,8}(?:额外的?|独立的?|任何|循环的?|无缝循环的?)?(?:动画|动效|动态(?:图|素材)?|GIF)|\b(?:without|no|do not (?:make|generate|deliver|include))\s+(?:(?:(?!(?:and|or|make|create|draw|generate)\b)[a-z-]+\s+){0,2}[a-z-]+(?:\s*,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+)){1,6}(?:any |extra |looping )?(?:animated\b|animations?\b|motion clips?\b|gifs?\b)/giu;
const stillOnly = /仅(?:需|要|交付)?\s*静态|只(?:要|需|交付)\s*静态|只做静态|静态(?:图|素材|帧)\s*(?:即可|就行)|\b(?:static|still)s?\s+only\b|\bonly\s+(?:a\s+)?(?:static|still)\b/i;
const appliesToAll = /每(?:个|种|项|件|款|只|位)|逐项|各自|全部|(?:均|都)(?:需|要|应|交付)|[0-9０-９]{1,4}\s*[个种项]\s*(?:独立的?\s*)?(?:动态|循环|无缝循环)|\b(?:each|every|all)\b|[0-9０-９]{1,4}\s+(?:(?:distinct|independent|seamless(?:ly)?)\s+){0,3}(?:animated|looping)\b/i;
const loop = /(?:无缝|持续|待机|行走|动画|动效|特效|动作)循环|循环(?:播放|的?动[画效])|\b(?:seamless(?:ly)?[- ]loop(?:s|ing)?|loop(?:ing)? (?:seamlessly|continuously|forever)|looping (?:animations?|effects?|sprites?|clips?)|on (?:a )?loop)\b/i;
const once = /(?:单次|一次性)播放|(?:播放|播)一[次遍]|\b(?:play(?:s|ed)? (?:only )?once|one[- ]shot (?:animation|effect|clip))\b/i;
const noLoop = /(?:不需要|不要|无需|禁止|不)\s*(?:无缝)?循环|\b(?:no|without|do not|don't|non[- ]?)\s*loop(?:ing)?\b/gi;

function clauses(text: string) {
  return text.split(/[。！？；\r\n;!?]+|(?<=\.)\s+/).map(value => value.trim());
}

export function animationRequirement(text: string, globalOnly = false) {
  let animated = false, repeat = false, single = false;
  for (const clause of clauses(text)) {
    if (stillOnly.test(clause) || (globalOnly && !appliesToAll.test(clause))) continue;
    const positive = clause.replace(excludedList, "").replace(negativeMotion, "");
    const cleaned = positive.replace(noLoop, "");
    repeat ||= loop.test(cleaned);
    const playOnce = once.test(cleaned);
    single ||= playOnce || positive !== cleaned;
    animated ||= motion.test(cleaned) || repeat || playOnce;
  }
  if (!animated) return undefined;
  // A mixed timeline can request a one-shot intro and a looping body. Keep both in the brief.
  const playback: "loop" | "once" | undefined = repeat === single ? undefined : repeat ? "loop" : "once";
  // Explicitly quoted timelines are authoritative. Other descriptions remain in the art brief.
  const timeline = /[「“](.{1,900}?)[」”]/gu;
  const beats = [...text.matchAll(timeline)].map(match => match[1]!.split(/\s*(?:→|->)\s*/).map(beat => beat.trim()))
    .find(steps => steps.length >= 2 && steps.length <= 16 && steps.every(step => step.length > 0 && step.length <= 80));
  return { beats, playback };
}

export function scopedAnimationRequirement(brief: string, shared: string) {
  const explicit = animationRequirement(brief);
  if (!explicit && (stillOnly.test(brief) || brief.search(excludedList) !== -1 || brief.search(negativeMotion) !== -1)) return undefined;
  const common = animationRequirement(shared, true);
  if (!explicit && !common) return undefined;
  return { beats: explicit?.beats ?? common?.beats,
    playback: explicit?.playback ?? (brief.search(noLoop) !== -1 ? "once" as const : common?.playback) };
}

// Explicit still deliveries are independent from the lack of a motion request.
export function requiresStill(text:string, name?:string){
  const local=name?clauses(text).filter(c=>c.toLowerCase().includes(name.toLowerCase())).join("\n"):text;
  const plain=local.replace(excludedList,"").replace(negativeMotion,"");
  if (!plain || /(?:非|不要|无需|并非|不做|不是)\s*静态|\b(?:not|no)\s+(?:a\s+)?(?:static|still)\b/i.test(plain))return false;
  if (animationRequirement(local))return false;
  return stillOnly.test(local)||/静态(?:的|图|游戏|素材|道具|角色|物品|图标|精灵|建筑|场景|资源|像素|[，。；,;\s]|$)|\b(?:static|still)\s+(?:pixel|game|asset|image|sprite|icon|prop)\b/i.test(plain);
}

export function namedAnimationRequirement(prompt: string, name: string) {
  const local = clauses(prompt).filter(clause => clause.toLowerCase().includes(name.toLowerCase())).join("\n");
  return scopedAnimationRequirement(local, prompt);
}
