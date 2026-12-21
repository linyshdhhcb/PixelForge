const path = require('node:path')
const web = require('../../../web/playwright.config.ts').default
const baseURL = 'http://127.0.0.1:7317'
module.exports = {
  projects: web.projects,
  testDir: __dirname,
  testMatch: 'game.spec.cjs',
  outputDir: path.join(__dirname, 'test-results'),
  use: { baseURL, locale: 'zh-CN' },
  webServer: {
    command: 'python -m http.server 7317 --bind 127.0.0.1',
    cwd: path.resolve(__dirname, '..'),
    url: baseURL,
  },
}
