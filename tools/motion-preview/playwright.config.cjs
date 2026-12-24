const { projects } = require("../../web/playwright.config.ts").default;
module.exports = { projects, workers: 1, expect: { timeout: 15000 }, testDir: __dirname, testMatch: "motion.e2e.cjs",
  outputDir: "../../artifacts/qa/motion-tests", use: { offline: true } };
