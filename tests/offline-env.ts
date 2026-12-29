// Keep test planning independent of developer credentials. Tests that need a
// model session supply their own fixture server or replace the planner.
process.env.OPENAI_MODEL = "offline-fixture";
process.env.OPENAI_BASE_URL = "http://127.0.0.1:9";
delete process.env.OPENAI_API_KEY;

// Default fixtures use the baseline engine versions and budget. Tests for
// optional renderers and visual review set their own flags and local doubles.
delete process.env.PIXELFORGE_STRUCTURED_STILLS;
delete process.env.PIXELFORGE_DIRECTED_MOTION;
delete process.env.PIXELFORGE_CHARACTER_IDENTITY;
delete process.env.PIXELFORGE_VISUAL_REVIEW_ENGINES;
delete process.env.PIXELFORGE_VISUAL_REVIEW_CODEX_PATH;
delete process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH;
