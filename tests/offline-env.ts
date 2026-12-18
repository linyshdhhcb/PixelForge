// Keep test planning independent of developer credentials. Tests that need a
// model session supply their own fixture server or replace the planner.
process.env.OPENAI_MODEL = "offline-fixture";
process.env.OPENAI_BASE_URL = "http://127.0.0.1:9";
delete process.env.OPENAI_API_KEY;
