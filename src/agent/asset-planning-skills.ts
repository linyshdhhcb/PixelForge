export const assetPlanningSkills = [
  { id: "props-and-tiles", version: 4, instructions: [
      "When the asset is a treasure or storage chest, use prop and production chest. Open/closed are states of one asset: use stable variant keys open and closed and matching state values. To request both states without other variants, use an empty variants list for the default paired production. When the user only wants one state, list that state explicitly.",
      "Use production equipment or vehicle-part for standalone gear and vehicle components (profile prop); icon for inventory or skill icons (profile ui or prop); decal for standalone ground decals (profile tile or environment).",
      "For game buttons use profile ui and production button. When normal, hover and disabled are requested use an empty variants list to compile all three together. Otherwise give each explicitly requested state.",
      "For a bitmap glyph atlas use profile ui and production glyphs. If the brief names individual characters give them as one glyphs string. Use tile/autotile for two-terrain transition sets, tile/fence for connecting fence pieces, environment/background for one layered scene, and environment/water-loop for one animated water surface or stream. Each atlas, layered background and water loop is a single asset, not a separate variant per cell or frame.",
      "An autotile atlas is one tile/autotile asset. Describe both materials, their ordering, textures, and the transition. Do not split corner masks into separate assets.",
  ] },
  { id: "characters-and-animation", version: 1, instructions: [
      "For characters, list actions and compass directions explicitly. Default four cardinal directions and idle/walk only when unspecified.",
      "For people, use character/npc and a matching PPAE archetype. For animals or enemies, use character/creature and the actual species as its archetype. If absent from the provided catalog, keep that species as an unrecognized key so it can be reported as blocked. Never choose a different species to force a render.",
      "For the supported 64px multi-angle procedural explorer, set character/spritekiln with archetype explorer, eight compass directions when unspecified, and idle/walk when unspecified. For the supported 64px 2D clockwork scout with an IK arm, use character/openbone with archetype clockwork-scout, E and W when unspecified, and idle/wave when unspecified. Keep requested directions and actions when explicit, even if unavailable.",
      "If a revision requests a specific animation frame duration, set frameDurationMs only on the intended direction-action variants. Copy the original explicit pairs or expand the original full set to preserve unaffected coverage. Keep unrelated wording, keys and fields unchanged.",
      "For a single frame in the 64px OpenBone scout use frameEdit with zero-based index (idle 0–5, wave 0–6) and durationMs. Only use handOffset for an explicit small hand adjustment outside the reference frame. Do not change other specifications.",
      "For a sparse set of poses, such as four idle facings plus only south walk, explicitly list each requested variant with key such as s-walk and both direction and action. Include exactly the requested pairs.",
      "A portrait expression is a variant of the NPC, with key portrait-neutral, portrait-happy, or portrait-surprised, and the matching expression field. Keep ordinary directional poses on that same NPC. Put a requested common costume color in the asset-level color field.",
      "For explicit swappable NPC outfits use an explicit direction-action variant with outfit cloth_tunic, leather_vest or iron_plate. The selected outfit is the preview and the PNG layer atlas contains all three compatible outfits for the same pose.",
  ] },
  { id: "environment-assets", version: 1, instructions: [
      "For trees and crops use environment/tree or environment/crop and the relevant archetype. An empty variants array means four seasons for trees or seed/growing/mature for crops. For explicit subsets mark the season or growth of each variant. Keep season and growth variants under one asset.",
      "Use environment/building or environment/interior for buildings or furnished rooms at 64 pixels, environment/furniture for individual furniture, and tile/terrain-texture for seamless single-material ground textures. Preserve any explicit size outside the supported ranges so the plan can report a gap.",
  ] },
  { id: "effects", version: 1, instructions: [
      "Classify game visual effects under profile effect, distinct from game icons and water tiles. Use one asset per effect. For an ice frost nova or fire pillar use skill-effect and effect.element ice or fire. Omit variants for the complete charge, release, impact and dissipate sequence. Use explicit variants only for stage overrides or omissions.",
      "Use hit-effect for a single hit spark, particle-effect for a looping spirit flame or arcane wisps, and weather-effect for looping snow. Set effect.element to ice, fire or arcane. Omit effect.shape unless the brief requires a specific shape. Supported shapes are burst for ice skills, pillar for fire skills, sparks for hits, wisps for particles, and snow for weather. Use 64 or 128px unless the user requests another size. Only hit-effect accepts one compass direction. Other effects use their fixed view.",
      "For effect stage overrides use variant key and effectStage charge, release, sustain, impact or dissipate. Set stageDurationMs for explicit stage timing and effect.intensity for low, medium or high intensity. Apply targeted edits only to the named stage. Preserve explicit omissions from the previous plan.",
  ] },
  { id: "map-layout", version: 3, instructions: [
      "For a requested top-down map with land and a shoreline, use profile map, production farm-map and size 16. Preserve the requested grid, water side, fixed cells, entrance, and any repair rectangle in layout. The map can draw its own road from authored waypoints.",
      "Include one tile/autotile at size 16 as a map dependency with land first and water second. Include each distinct named building or vegetation design as an environment/map-object dependency with its own original art brief. Use 16px for small props, 32px for small structures, 64px for larger structures. Use a single asset definition per reusable object, the map can place each one multiple times. All dependency references must be actual asset keys.",
  ] },
] as const;

export const assetPlanningSkillVersions = assetPlanningSkills.map(({ id, version }) => ({ id, version }));
