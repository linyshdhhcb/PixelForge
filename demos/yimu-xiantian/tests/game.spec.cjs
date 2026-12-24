const { createRequire } = require('node:module')
const { test, expect } = createRequire(require.resolve('../../../web/package.json'))('@playwright/test')

test('仙田启动、存档、试炼隔离和渡劫入口', async ({ page, isMobile }, info) => {
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const button = name => page.getByRole('button', { name })
  const hit = target => isMobile ? target.tap() : target.click()
  await page.goto('/')
  await expect(page.locator('#clock')).toContainText('第 1 日')
  await expect.poll(() => page.locator('article canvas').evaluate(canvas =>
    canvas.getContext('2d').getImageData(300, 150, 1, 1).data[3])).toBe(255)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('game.png') })
  await hit(button(/赤炎果/))
  await page.reload()
  await expect(button(/赤炎果/)).toHaveAttribute('aria-pressed', 'true')
  await hit(button(/背包/))
  await expect(page.getByRole('dialog')).toContainText('随身药材 0 株')
  await hit(button('关闭'))
  await hit(button('丹炉'))
  await expect(button('点火开炉')).toBeDisabled()
  await page.goto('/?trial=1')
  await hit(button(/背包/))
  await expect(page.getByRole('dialog')).toContainText('随身药材 9 株')
  await page.goto('/?dao=1')
  await expect(button('引动天雷')).toBeEnabled()
  await page.goto('/')
  await expect(button(/赤炎果/)).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
})

test('四向动画在斜行、转向、寻路和停步时保持稳定', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => document.querySelector('#clock').textContent.includes('第 1 日'))
  const result = await page.evaluate(() => {
    function trace(input, frames) {
      x = 294; y = 250; heading = 'down'; stride = 0; keys = input; path = []
      const turns = []
      for (let i = 0; i < frames; i++) {
        movement((16 + Math.sin(i * 1.5) * 2) / 1000)
        if (turns.at(-1) !== heading) turns.push(heading)
      }
      return turns
    }
    const diagonals = [{w:1,d:1},{w:1,a:1},{s:1,d:1},{s:1,a:1}].map(k => trace(k,35))
    const turns = ['a','w','d','s'].map(key => trace({[key]:1},10)[0])
    keys = {}; movement(.016)
    const stopped = !walking && heading === 'down' && stride === 0
    x = 294; y = 250
    go(-1,530,300)
    const faces = new Set()
    for (let i=0; i<180 && path.length; i++) {
      movement(1/60)
      faces.add(heading)
    }
    return { diagonals, turns, stopped, faces:[...faces], distance:Math.hypot(x-530,y-300) }
  })
  expect(result.diagonals.map(trace => trace.length)).toEqual([1,1,1,1])
  expect(result.turns).toEqual(['left','up','right','down'])
  expect(result.stopped).toBe(true)
  expect(result.faces).toEqual(['right'])
  expect(result.distance).toBeLessThan(3)
})
