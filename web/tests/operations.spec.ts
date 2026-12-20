import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('saved report waits for the latest response without a false failure warning', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText(/Latest published counts/)).toBeVisible({ timeout: 15000 })
  let release!: () => void
  const paused = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/shelters', async (route) => {
    await paused
    await route.continue()
  })
  await page.reload()
  await expect(page.getByText(/Checking for a newer report/)).toBeVisible()
  await expect(page.getByLabel('Refresh report')).toBeDisabled()
  await expect(page.getByText(/Refresh unavailable|Earlier report|Update failed/)).toHaveCount(0)
  release()
  await expect(page.getByText(/Latest published counts/)).toBeVisible({ timeout: 15000 })
})

test('phone finder keeps results visible, exposes filters and toggles map and weather', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  await expect(page.locator('.shelter-row').first()).toBeInViewport({ ratio: 0.8, timeout: 15000 })
  await page.getByRole('button', { name: 'Hide map' }).click()
  await expect(page.locator('.directory-city')).toBeHidden()
  await page.getByRole('button', { name: 'Show map' }).click()
  await expect(page.locator('.directory-city')).toBeVisible()
  await page.locator('.weather-button').click()
  await expect(page.getByRole('dialog')).toContainText('IMD warnings')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await page.getByLabel('People').selectOption('3')
  await page.getByText('Show suitable').click()
  await expect(page.getByLabel('Suitable only')).toBeChecked()
  await page.getByRole('button', { name: 'Filters (1)' }).click()
  await page.getByText('Reset filters').click()
  await expect(page.getByLabel('People')).toHaveValue('1')
  await expect(page.getByLabel('Suitable only')).not.toBeChecked()
})

test('emergency shortlist, weather, travel consent and history', async ({ page }) => {
  let requests = 0
  await page.route('**/api/v1/weather', (route) =>
    route.fulfill({
      json: { time: Math.floor(Date.now() / 1000), temperature_2m: 4, weather_code: 45, visibility: 230 },
    }),
  )
  await page.route('**/api/v1/road', (route) => {
    requests++
    expect(route.request().postDataJSON().mode).toBe('walking')
    return route.fulfill({ json: { distance: 2300, duration: 1201 } })
  })
  await page.goto('/')
  await page.getByLabel('Starting point').selectOption('AIIMS')
  await page.getByText(/Winter emergency/).click()
  await expect(page.getByText(/Cold or fog risk/)).toBeVisible()
  await page.getByLabel('Travel mode').selectOption('walking')
  const links = page.getByRole('link', { name: 'Directions', exact: true })
  await expect(links).toHaveCount(3)
  await expect(links.first()).toHaveAttribute('href', /travelmode=walking/)
  await page.getByLabel('Step-free required').check()
  await expect(links).toHaveCount(0)
  await page.getByLabel('Step-free required').uncheck()
  await page.locator('.rescue-option button').first().click()
  await page.getByText(/Night history/).click()
  await expect(page.getByText(/below half/)).toBeVisible()
  expect(requests).toBe(0)
  await page.getByText(/Share origin with routing/).click()
  await expect(page.getByText(/2.3 km · 21 min/)).toBeVisible()
  expect(requests).toBe(1)
})

test('offline Hindi reload preserves the map, directory and tab journey without caching API calls', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/')
  await expect(page.getByText('383 shelters')).toBeVisible({ timeout: 15000 })
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.getByLabel('Suitable only').check()
  await page.locator('.shelter-row').first().click()
  await page.getByRole('button', { name: /Plan arrival/ }).click()
  await expect(page.getByText('planned', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Find', exact: true }).click()
  await page.getByLabel('Language').selectOption('hi-IN')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('383 आश्रय')).toBeVisible()
  await expect(page.getByText(/ऑफ़लाइन/)).toBeVisible()
  await expect(page.locator('img[src="/delhi-city.webp"]')).toHaveJSProperty('complete', true)
  await page.getByRole('button', { name: 'यात्राएँ' }).click()
  await expect(page.getByText('योजना बनी', { exact: true })).toBeVisible()
  await expect(page.getByText('रास्ते में दर्ज करें')).toBeDisabled()
  expect(await page.evaluate(async () => !!(await caches.match('/api/v1/shelters')))).toBe(false)
  expect(await page.locator('.field-panel').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await context.setOffline(false)
  await expect(page.getByText('रास्ते में दर्ज करें')).toBeEnabled()
})

test('DUSIB geography, typed Hindi and area-only safeguards on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  await expect(page.getByText('383 shelters')).toBeVisible({ timeout: 15000 })
  await expect(page.getByText('Reset demo shift')).toHaveCount(0)
  await expect(page.getByText('Request space')).toHaveCount(0)
  const q = page.getByLabel('Search shelters')
  await q.fill('एम्स')
  await expect(page.locator('.shelter-row').first()).toContainText(/AIIMS/i)
  await q.fill('NS ८१३')
  await page.locator('.shelter-row').click()
  await expect(page.getByText(/Approximate area only/)).toBeVisible()
  await expect(page.getByText('Google Maps directions')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Plan arrival/ })).toBeDisabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('GPS and Hindi group needs, comparison, exclusion, scenario isolation', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 28.61, longitude: 77.21 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Use GPS' }).click()
  await expect(page.getByLabel('Starting point')).toHaveValue('GPS')
  await page.getByLabel('Search shelters').fill('एम्स से चार लोग परिवार')
  await page.getByText('Apply request').click()
  await expect(page.getByLabel('People')).toHaveValue('4')
  await expect(page.getByLabel('Purpose')).toHaveValue('Families')
  await expect(page.getByLabel('Starting point')).toHaveValue('AIIMS')
  await page.getByText('Add to plan').click()
  await page.getByText(/Add group/).click()
  await page.getByText('Compare routes').click()
  await expect(page.getByText(/Proposed · 8 people/)).toBeVisible()
  await page
    .getByText(/Exclude NS/)
    .first()
    .click()
  await expect(page.getByText(/Restore excluded/)).toBeVisible()
  await expect(page.getByText(/Proposed · 8 people/)).toBeVisible()
  await page.getByLabel('Explore overflow scenario').check()
  await page.getByText('Compare routes').click()
  await expect(page.getByText(/Scenario · 8 people/)).toBeVisible()
  await expect(page.getByText('Plan arrival')).toHaveCount(0)
})

test('volunteer outcomes survive sign-out and stay separate from the lab', async ({ page, baseURL }) => {
  test.skip(new URL(baseURL!).hostname !== '127.0.0.1', 'Local accounts only')
  const name = 'ops-' + randomUUID().slice(0, 10)
  const password = randomUUID()
  async function account(create = false) {
    await page.getByLabel('Team accounts').click()
    if (create) await page.getByText('Create team', { exact: true }).click()
    const form = page.locator('dialog form')
    await form.getByLabel('Team name').fill(name)
    await form.getByLabel('Username').fill('field')
    await form.getByLabel('Password').fill(password)
    await form.getByRole('button').click()
    await expect(page.getByRole('button', { name: 'Team accounts' })).toContainText('field')
  }
  await page.goto('/')
  await account(true)
  await page.getByLabel('Suitable only').check()
  await page.locator('.shelter-row').first().click()
  await expect(page.getByText('Google Maps directions')).toHaveAttribute(
    'href',
    /^https:\/\/www.google.com\/maps\/dir/,
  )
  await page.getByRole('button', { name: /Plan arrival/ }).click()
  for (const state of ['travelling', 'arrived', 'admitted']) await page.getByText('Mark ' + state).click()
  await expect(page.getByText('admitted', { exact: true })).toBeVisible()
  await page.getByLabel('Team accounts').click()
  await page.getByText('Sign out').click()
  await expect(page.getByRole('button', { name: 'Team accounts' })).toHaveText('Team')
  await page.getByRole('button', { name: 'Journeys' }).click()
  await expect(page.getByText('admitted', { exact: true })).toHaveCount(0)
  await account()
  await page.getByRole('button', { name: 'Insights' }).click()
  await expect(page.getByText(/1 people admitted/)).toBeVisible()
  await page.getByRole('link', { name: 'Simulation Lab' }).click()
  await expect(page.getByText('My requests')).toBeVisible()
  await page.getByText('My requests').click()
  await expect(page.getByText('No active requests')).toBeVisible()
})
