import { expect, test } from '@playwright/test'

test('report refresh preserves zoom and clusters, with local detail only on zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 })
  await page.goto('/')
  await expect(page.getByText('383 shelters')).toBeVisible({ timeout: 15000 })
  const overview = page.locator('img.city-overview')
  const detail = page.locator('.map img[src="/delhi-city.webp"]')
  await expect(detail).toHaveCount(0)
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(detail).toBeVisible()
  const width = await overview.evaluate((img) => img.style.width)
  const cluster = await page.locator('.directory-cluster').first().elementHandle()
  await page.getByLabel('Refresh report').click()
  await expect(page.getByLabel('Refresh report')).toBeEnabled()
  await expect(page.getByText(/Checking for a newer report/)).toHaveCount(0)
  expect(await overview.evaluate((img) => img.style.width)).toBe(width)
  expect(await cluster.evaluate((node) => node.isConnected)).toBe(true)
  await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  await expect(detail).toHaveCount(0)
})

test('the directory and handoff use separate datasets', async ({ page }) => {
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'Delhi directory 383' }).click()
  await expect(page.locator('.directory-summary')).toContainText('172 mapped · 211 list only')
  await expect(page.locator('.planner-open')).toHaveCount(0)
  const count = await page
    .locator('.directory-city')
    .evaluate((el) =>
      Array.from(el.querySelectorAll('.directory-cluster')).reduce(
        (total, node) => total + Number(node.textContent),
        el.querySelectorAll('.directory-dot').length,
      ),
    )
  expect(count).toBe(172)
  const search = page.getByLabel('Search Delhi shelters')
  await search.fill('nehru place')
  await expect(page.locator('.directory-summary h2')).toHaveText('8 records')
  await page.getByLabel('Filter by district').selectOption('South')
  await page.locator('.record-card').filter({ hasText: 'NS 128' }).click()
  await expect(page.locator('.record-detail')).toContainText('50 listed places')
  await expect(page.locator('.history .row').filter({ hasText: '17 Dec' }).locator('strong')).toHaveText('67')
  await expect(page.locator('.history .row').last()).toContainText('No report')
  await expect(page.locator('.quality')).toContainText('reversed')
  await expect(page.locator('.record-tip')).toContainText('NS 128')
  await expect(page.getByText('Request space')).toHaveCount(0)
  await page.getByText('All results').click()
  await expect(search).toHaveValue('nehru place')
  await page.getByRole('button', { name: 'Demo shelters 10' }).click()
  await expect(page.getByText('Request space')).toBeVisible()
})

test('list-only records remain searchable without the map image', async ({ page }) => {
  await page.route('**/delhi-city.webp', (route) => route.abort())
  await page.route('**/delhi-overview*.webp', (route) => route.abort())
  await page.goto('/?view=directory')
  const search = page.getByLabel('Search Delhi shelters')
  await search.fill('NS 254')
  await expect(page.locator('.directory-summary')).toContainText('0 mapped · 1 list only')
  await page.locator('.record-card').click()
  await expect(page.locator('.quality')).toContainText('did not supply coordinates')
  await expect(page.locator('.directory-dot')).toHaveCount(0)
  await page.getByText('All results').click()
  await search.fill('831')
  await expect(page.locator('.record-card')).toContainText('Capacity unknown')
  await search.fill('unknown location abc')
  await page.getByText('Clear search and district').click()
  await expect(page.locator('.record-card')).toHaveCount(40)
  for (let i = 0; i < 9; i++) await page.getByText(/Show \d+ more records/).click()
  await expect(page.locator('.record-card')).toHaveCount(383)
})

test('phone search, landmark ranking, clusters and marker selection', async ({ browser, baseURL }) => {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 360, height: 740 },
    hasTouch: true,
    isMobile: true,
  })
  await page.goto('/?view=directory')
  await page.getByLabel('Sort by distance from landmark').selectOption('AIIMS')
  await expect(page.locator('.record-card').first()).toContainText('AIIMS')
  await expect(page.locator('.record-card').first()).toContainText('km')
  await page.getByLabel('Sort by distance from landmark').selectOption('')
  await page.getByLabel('Search Delhi shelters').fill('Nehru Place')
  await page.locator('.mobile-switch').tap()
  const cluster = page.locator('.directory-cluster').first()
  await expect(cluster).toBeVisible()
  await cluster.tap()
  await expect(page.locator('.directory-dot').first()).toBeVisible()
  await page.locator('.directory-dot').first().tap()
  await expect(page.locator('.record-detail')).toBeVisible()
  await expect(page.locator('.history .row')).toHaveCount(7)
  await page.locator('.mobile-switch').tap()
  await expect(page.locator('.record-tip')).toBeVisible()
  await page.getByText('Details', { exact: true }).tap()
  await page.getByText('All results').tap()
  await expect(page.getByLabel('Search Delhi shelters')).toHaveValue('Nehru Place')
  await page.close()
})
