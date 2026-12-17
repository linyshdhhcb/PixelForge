export const assetPlanningSkills = [
  { id: "props-and-tiles", version: 5, instructions: [
      "When the asset is a treasure or storage chest, use prop and production chest. Open/closed are states of one asset: use stable variant keys open and closed and matching state values. To request both states without other variants, use an empty variants list for the default paired production. When the user only wants one state, list that state explicitly.",
      "For each prop describe the dominant contour, orientation, distinctive structure, base material and strongest accent as specified in the prompt. Preserve those details in the asset description. Prefer one focal detail on a 16px sprite.",
      "Use production equipment or vehicle-part for standalone gear and vehicle components (profile prop); icon for inventory or skill icons (profile ui or prop); decal for standalone ground decals (profile tile or environment).",
      "For game buttons use profile ui and production button. When normal, hover and disabled are requested use an empty variants list to compile all three together. Otherwise give each explicitly requested state.",
      "For a bitmap glyph atlas use profile ui and production glyphs. Supply the exact printable characters in glyphs as one string; spaces are handled by font metrics. Use tile/autotile for two-terrain transition sets, tile/fence for connecting fence pieces, environment/background for one layered scene, and environment/water-loop for one animated water surface or stream. Each atlas, layered background and water loop is a single asset, not a separate variant per cell or frame.",
      "An autotile atlas is one tile/autotile asset. Describe both materials, their ordering, textures, and the transition. Do not split corner masks into separate assets.",
  ] },
  { id: "characters-and-animation", version: 5, instructions: [
      "For characters, list actions and compass directions explicitly. Use a single S idle for one still unless the brief requests another pose. Use character/portrait with no actions or directions for a standalone portrait, with animation.playback for a moving portrait. Never use the retired spritekiln production.",
      "For people, use character/npc. For animals or enemies, use character/creature and the actual species as its archetype. Describe body proportions, outfit or markings, and the exact requested motions. Use the general character route for original multi-direction clips.",
      "If a revision requests a specific animation frame duration, set frameDurationMs only on the intended direction-action variants. Copy the original explicit pairs or expand the original full set to preserve unaffected coverage. Keep unrelated wording, keys and fields unchanged.",
      "For any editable 2D rig, use character/openbone and specify the requested action and direction. Describe pivot, articulated parts and motion. For a revision use frameEdit with the requested zero-based index and durationMs, and handOffset only for an explicit grip adjustment. Do not substitute a catalog character.",
      "For a sparse set of poses, such as four idle facings plus only south walk, explicitly list each requested variant with key such as s-walk and both direction and action. Include exactly the requested pairs.",
      "A portrait expression is a variant of the NPC, with key portrait-neutral, portrait-happy, or portrait-surprised, and the matching expression field. Keep ordinary directional poses on that same NPC. Put a requested common costume color in the asset-level color field.",
      "Describe clothing and equipment in the brief. A single costume is ordinary sprite art. Only mark an outfit field for a mandatory swappable layer set, which has no current renderer.",
  ] },
  { id: "environment-assets", version: 3, instructions: [
      "For trees and crops use environment/tree or environment/crop and the relevant archetype. For one static view use one explicit variant with the requested state. For a collection an empty variants array means four seasons for trees or seed/growing/mature for crops. For a requested continuous lifecycle, set animation and leave variants empty for one clip; keep any explicit seasonal variants only if the user requests separate clips.",
      "Use environment/building or environment/interior for buildings or furnished rooms at 64 pixels, environment/furniture for individual furniture, and tile/terrain-texture for seamless single-material ground textures. Preserve any explicit size outside the supported ranges so the plan can report a gap.",
  ] },
  { id: "effects", version: 3, instructions: [
      "Classify game visual effects under profile effect, distinct from game icons and water tiles. Use one asset per effect. For an ice frost nova or fire pillar use skill-effect and effect.element ice or fire. Omit variants for the complete charge, release, impact and dissipate sequence. Use explicit variants only for stage overrides or omissions.",
      "Use hit-effect for an impact, shield or explosion, particle-effect for a particle loop, and weather-effect for a weather loop. Choose the closest structured element and shape and keep the exact visual intention in the description, including motion, palette, stages and focal point. Use 64px unless explicitly requested otherwise. Only hit-effect accepts one compass direction.",
      "For effect stage overrides use variant key and effectStage charge, release, sustain, impact or dissipate. Set stageDurationMs for explicit stage timing and effect.intensity for low, medium or high intensity. Apply targeted edits only to the named stage. Preserve explicit omissions from the previous plan.",
  ] },
  { id: "map-layout", version: 3, instructions: [
      "For a requested top-down map with land and a shoreline, use profile map, production farm-map and size 16. Preserve the requested grid, water side, fixed cells, entrance, and any repair rectangle in layout. The map can draw its own road from authored waypoints.",
      "Include one tile/autotile at size 16 as a map dependency with land first and water second. Include each distinct named building or vegetation design as an environment/map-object dependency with its own original art brief. Use 16px for small props, 32px for small structures, 64px for larger structures. Use a single asset definition per reusable object, the map can place each one multiple times. All dependency references must be actual asset keys.",
  ] },
] as const;

export const assetPlanningSkillVersions = assetPlanningSkills.map(({ id, version }) => ({ id, version }));
