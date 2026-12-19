import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('city simulation compares equal demand, exports the ledger and leaves the shift untouched', async ({
  page,
}) => {
  const commands: string[] = []
  page.on('request', (req) => {
    if (req.url().endsWith('/commands')) commands.push(req.postData()!)
  })
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'Impact' }).click()
  await expect(page.locator('.impact-hero')).toContainText('37 more people matched')
  await expect(page.locator('.impact-hero')).toContainText('22 groups gained a match, 27 lost one')
  const table = page.getByRole('table').first()
  await expect(table.getByRole('row', { name: /People matched/ })).toContainText('2,459 / 2,971')
  await expect(table.getByRole('row', { name: /Groups matched/ })).toContainText('503 / 600')
  await expect(page.locator('.hour-chart button')).toHaveCount(10)
  await page.locator('.hour-chart button').first().click()
  await expect(page.locator('.group-study')).toContainText('60 groups · 19:00 IST')
  await page.getByRole('button', { name: 'All hours' }).click()
  await page.getByLabel('Filter outcomes').selectOption('lost')
  await expect(page.locator('.group-study')).toContainText('27 groups')
  await page.getByRole('button', { name: 'Show more groups' }).click()
  await expect(page.locator('.group-study tbody tr')).toHaveCount(27)
  const file = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export JSON' }).click()
  const raw = await readFile(await (await file).path(), 'utf8')
  const data = JSON.parse(raw)
  expect(Object.keys(data.sites)).toHaveLength(172)
  expect(data.rows).toHaveLength(600)
  expect(data.totals.nearest.people).toBe(2422)
  expect(data.totals.joint.people).toBe(2459)
  expect(raw).not.toContain('"advice"')
  await page.getByLabel('Groups', { exact: true }).fill('1000')
  await expect(page.locator('.impact-hero')).toHaveCount(0)
  await page.getByLabel('Places per site').fill('25')
  await page.getByLabel('Close one site').selectOption('NS128')
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await expect(page.locator('.impact-hero')).toContainText('4,963 people')
  await expect(page.locator('.site-study')).toContainText('0 / 0')
  await page.getByRole('button', { name: 'My requests' }).click()
  await expect(page.locator('.case-row')).toHaveCount(0)
  expect(commands).toEqual([])
})

test('all shelters map shows both datasets, routes only a fictional request and restores the selected pin', async ({
  page,
}) => {
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'All 393' }).click()
  await expect(page.locator('.directory-summary')).toContainText('182 mapped · 211 list only')
  await expect(page.locator('.legend')).toContainText('172 historical')
  await expect(page.locator('.legend')).toContainText('10 demo')
  const search = page.getByLabel('Search Delhi shelters')
  await search.fill('NS 254')
  await page.locator('.record-card').click()
  await expect(page.getByText('Simulate a night here')).toHaveCount(0)
  await page.getByText('All results').click()
  await search.fill('garden hall')
  await page.locator('.demo-dot').click()
  await expect(page.locator('.record-detail')).toContainText('Demo · Fictional shelter')
  await expect(page).toHaveURL(/shelter=B/)
  await page.reload()
  await expect(page.locator('.record-detail h1')).toHaveText('Garden Hall')
  await page.getByRole('button', { name: 'Request space' }).click()
  const sent = page.waitForRequest('**/commands')
  await page.getByRole('button', { name: 'Send request' }).click()
  expect((await sent).postDataJSON()).toMatchObject({ site: 'B', action: 'ask', size: 3 })
  await expect(page.getByText('Awaiting reply', { exact: true })).toBeVisible()
})

test('on mobile a historical pin opens an isolated local night and a mapped group trip', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/?view=directory&shelter=NS128')
  await expect(page.locator('.history .row')).toHaveCount(7)
  await expect(page.getByText('Request space')).toHaveCount(0)
  await page.getByRole('button', { name: 'Simulate a night here' }).click()
  await expect(page.locator('.impact-hero')).toContainText('4 fewer people matched')
  await expect(page.getByLabel('Inspect simulated site')).toHaveValue('NS128')
  await page.locator('.group-study tbody .link').first().click()
  await expect(page.locator('.site-study .origin i')).toBeVisible()
  await expect(page.locator('.site-study path[stroke-dasharray]')).toBeVisible()
  await expect(page.locator('.site-study .legend')).toContainText('Simulation')
  await page.getByRole('button', { name: 'Edit scenario' }).click()
  await page.getByLabel('Study area').selectOption('demo')
  await page.getByLabel('Step-free probability').press('End')
  await page.getByLabel('Close one site').selectOption('B')
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await expect(page.locator('.impact-hero')).toContainText('10 sites · 162 places')
  await expect(page.getByLabel('Inspect simulated site')).toHaveValue('B')
  expect(
    await page
      .locator('header,nav,.impact,.plan-card,.impact-hero')
      .evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth + 1)),
  ).toBe(true)
  await page.getByRole('button', { name: 'Back to NS 128' }).click()
  await page.locator('.nearby-demo button').first().click()
  await expect(page.locator('.record-detail h1')).toHaveText('River House')
  await expect(page.getByRole('button', { name: 'Request space' })).toBeEnabled()
})

test('editing during a run invalidates its response and failed runs can retry', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let requests = 0
  await page.route('**/impact', async (route) => {
    requests++
    if (requests === 1) {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    } else if (requests === 2) {
      await route.fulfill({ status: 503, json: { message: 'Simulation unavailable' } })
    } else await route.continue()
  })
  const request = page.waitForRequest('**/impact')
  await page.goto('/?view=impact')
  await request
  await page.getByLabel('Random seed').fill('31')
  const response = page.waitForResponse('**/impact')
  release()
  await response
  await expect(page.getByText('Settings changed')).toBeVisible()
  await page.getByRole('button', { name: 'Run simulation' }).click()
  await expect(page.getByRole('alert')).toContainText('Simulation unavailable')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.locator('.impact-hero')).toContainText('Seed 31')
})
