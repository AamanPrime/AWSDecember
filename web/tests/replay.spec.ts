import { expect, test, type Page } from '@playwright/test'

async function advance(page: Page, step: number) {
  await page.getByRole('button', { name: step === 1 ? 'Start replay' : 'Next event' }).click()
  await expect(page.locator('.replay-log')).toContainText(`${step} of 9`)
}

test('midnight replay keeps both arrivals separate from the volunteer shift', async ({ page }) => {
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'Request space' }).click()
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Awaiting reply', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.locator('.replay-clock')).toContainText('23:58:00')
  await expect(page.locator('.planner-open')).toHaveCount(0)
  await expect(page.locator('.evidence-strip')).toContainText('67 (NS 128) and 16 (NS 129)')
  for (let step = 1; step <= 3; step++) await advance(page, step)
  await expect(page.locator('.replay-log .blocked')).toContainText('403')
  await expect(page.locator('.site-B')).toContainText('3 free · 0 held')
  await advance(page, 4)
  await advance(page, 5)
  await expect(page.locator('.site-B')).toContainText('0 free · 3 held')
  await expect(page.locator('.replay-log .blocked').last()).toContainText('409')
  await expect(page.locator('.families')).toContainText('Needs a backup')
  await page.reload()
  await expect(page.locator('.replay-log')).toContainText('5 of 9')
  await advance(page, 6)
  await expect(page.locator('.replay-clock')).toContainText('00:00:10')
  await expect(page.locator('.families')).toContainText('PN-002 · River House')
  for (let step = 7; step <= 9; step++) await advance(page, step)
  await expect(page.locator('.event-focus')).toContainText('6 people')
  await expect(page.locator('.families .ADMITTED')).toHaveCount(2)
  await expect(page.locator('.site-B')).toContainText('0 free · 0 held')
  await expect(page.locator('.site-C')).toContainText('3 free · 0 held')
  await page.getByRole('button', { name: 'Restart' }).click()
  await expect(page.locator('.replay-log')).toContainText('0 of 9')
  await page.getByRole('button', { name: 'My requests' }).click()
  await expect(page.locator('.case-row')).toHaveCount(1)
  await expect(page.locator('.case-row')).toContainText('Awaiting reply')
})

test('mobile replay can recover a committed step after a lost response', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto('/?view=replay')
  await advance(page, 1)
  await page.route(
    '**/api/v1/replay',
    async (route) => {
      const response = await route.fetch()
      expect(response.ok()).toBeTruthy()
      await route.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Next event' }).click()
  await expect(page.getByRole('alert')).toContainText('Retry')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('.replay-log')).toContainText('2 of 9')
  await expect(page.locator('.log-caption')).toContainText('revision 3')
  for (let step = 3; step <= 9; step++) await advance(page, step)
  await expect(page.locator('.families .ADMITTED')).toHaveCount(2)
  expect(
    await page
      .locator('header,nav,.replay,.families,.replay-log')
      .evaluateAll((nodes) =>
        nodes.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.className),
      ),
  ).toEqual([])
  const map = await page.locator('.night-map').boundingBox()
  for (const label of await page.locator('.night-site div,.start-point span').all()) {
    const rect = await label.boundingBox()
    expect(rect!.x).toBeGreaterThan(map!.x)
    expect(rect!.x + rect!.width).toBeLessThan(map!.x + map!.width)
  }
  await page.route('**/api/v1/replay', (route) => route.abort(), { times: 1 })
  await page.getByRole('button', { name: 'Restart' }).click()
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.locator('.replay-log')).toContainText('0 of 9')
  await page.goto('/?role=B&view=replay')
  await expect(page.getByRole('button', { name: 'Shelter desk' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Replay' })).toHaveCount(0)
})
