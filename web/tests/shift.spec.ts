import { test, expect, type Page } from '@playwright/test'

async function request(page: Page) {
  await page.getByRole('button', { name: 'Request space' }).click()
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByText('Awaiting reply', { exact: true })).toBeVisible()
}
async function caretaker(page: Page) {
  const newTab = page.context().waitForEvent('page')
  await page.getByRole('link', { name: 'Open caretaker view' }).click()
  const desk = await newTab
  await expect(desk.getByText('Awaiting reply', { exact: true })).toBeVisible()
  await desk.getByRole('button', { name: 'Confirm 3 places' }).click()
  await expect(desk.getByLabel('Arrival code')).toBeVisible()
  await page.bringToFront()
  await expect(page.locator('.code button')).toBeVisible()
  return desk
}
test('caretaker accepts, verifies the code and closes the handoff', async ({ page }) => {
  await page.goto('/?lab=1')
  await request(page)
  const desk = await caretaker(page)
  const code = (await page.locator('.code button').innerText()).trim()
  await desk.bringToFront()
  await desk.getByLabel('Arrival code').fill(code === '111111' ? '333333' : '111111')
  await desk.getByRole('button', { name: 'Confirm arrival' }).click()
  await expect(desk.getByRole('alert')).toContainText('Incorrect')
  await desk.getByLabel('Arrival code').fill(code)
  await desk.getByRole('button', { name: 'Confirm arrival' }).click()
  await expect(desk.locator('.success')).toContainText('3 people received')
  await page.bringToFront()
  await expect(page.locator('.success')).toContainText('3 people received')
  await page.reload()
  await page.getByRole('button', { name: 'My requests' }).click()
  await expect(page.locator('.case-row')).toContainText('Received')
})

test('reloading each role restores an authorized handoff without replaying a command', async ({
  page,
  context,
}) => {
  const actions: string[] = []
  context.on('request', (req) => {
    if (req.url().endsWith('/commands')) actions.push(req.postDataJSON().action)
  })
  await page.goto('/?lab=1')
  await request(page)
  await expect(page).toHaveURL(/case=PN-001/)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'PN-001' })).toBeVisible()
  const other = await context.newPage()
  await other.goto('/?role=C&case=PN-001')
  await expect(other.getByText('No active requests')).toBeVisible()
  await expect(other).toHaveURL(/\/\?role=C$/)
  await other.close()

  const desk = await caretaker(page)
  const code = (await page.locator('.code button').innerText()).trim()
  await Promise.all([page.reload(), desk.reload()])
  await expect(page.locator('.code button')).toHaveText(code)
  await expect(desk.getByRole('heading', { name: 'PN-001' })).toBeVisible()
  await expect(desk.getByLabel('Arrival code')).toHaveValue('')
  expect(page.url()).not.toContain(code)
  expect(desk.url()).not.toContain(code)
  expect(actions).toEqual(['ask', 'accept'])
  await desk.getByLabel('Arrival code').fill(code)
  await desk.getByRole('button', { name: 'Confirm arrival' }).click()
  await expect(desk.locator('.success')).toContainText('3 people received')
  await page.bringToFront()
  await expect(page.locator('.success')).toContainText('3 people received')
  await page.getByRole('button', { name: 'All requests' }).click()
  await expect(page).toHaveURL(/\/\?lab=1&view=requests$/)
  await page.reload()
  await expect(page.locator('.case-row')).toHaveCount(1)
  expect(actions).toEqual(['ask', 'accept', 'arrive'])
})

test('demo credits include the browser dependency notices and the map sources', async ({ page }) => {
  await page.goto('/?lab=1')
  await expect(page.locator('.credit')).toContainText('© OpenMapTiles')
  await expect(page.locator('.credit')).toContainText('© OpenStreetMap')
  await page.getByRole('button', { name: 'Demo mode' }).click()
  const link = page.getByRole('link', { name: 'Third-party licenses' })
  const href = await link.getAttribute('href')
  expect(new URL(href!).origin).toBe(new URL(page.url()).origin)
  const response = await page.request.get(href!)
  expect(response.ok()).toBeTruthy()
  const text = await response.text()
  for (const notice of [
    'The Inter Project Authors',
    'David Leaver',
    'Lucide Contributors',
    'Meta Platforms',
    'Tailwind Labs',
  ]) {
    expect(text).toContain(notice)
  }
})

test('withdrawal opens a backup; cancel and reset', async ({ page }) => {
  await page.goto('/?lab=1')
  await request(page)
  const desk = await caretaker(page)
  await desk.bringToFront()
  await desk.getByText('Withdraw offer').click()
  await desk.getByRole('dialog').getByText('Withdraw offer', { exact: true }).click()
  await page.bringToFront()
  await page.getByText('Choose backup').click()
  await expect(page.locator('.picked')).not.toContainText('Garden Hall')
  await expect(page.locator('.planner-open')).toHaveCount(0)
  await request(page)
  await expect(page.getByRole('heading', { name: 'PN-001' })).toBeVisible()
  await page.getByText('Cancel request').click()
  await page.getByRole('dialog').getByText('Cancel request', { exact: true }).click()
  await expect(page.locator('.case-row')).toContainText('Cancelled')
  await page.getByText('Demo mode').click()
  await page.getByText('Reset demo shift').click()
  await page.getByText('Start new shift', { exact: true }).click()
  await expect(page.getByText('Find shelter', { exact: true })).toBeVisible()
  await page.getByText('Activity', { exact: true }).click()
  await expect(page.getByText('No activity yet')).toBeVisible()
})

test('mobile map, group size, requirements and landmark', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/?lab=1')
  await page.getByText('Map', { exact: true }).click()
  await expect(page.locator('.map-preview')).toContainText('Garden Hall')
  await page.getByText('List', { exact: true }).click()
  await page.getByText('3 people').click()
  await page.getByLabel('One more person').click()
  await page.getByText('Show matches').click()
  await expect(page.locator('.list')).not.toContainText('Garden Hall')
  await page.getByText('Step-free', { exact: true }).click()
  await page.getByText('JLN Stadium, Gate 1').first().click()
  await page.getByRole('dialog').getByText('AIIMS, Gate 4').click()
  await expect(page.locator('.location')).toContainText('AIIMS, Gate 4')
  await expect(page.locator('.list')).toContainText('Lodhi Shelter')
  expect(await page.locator('body').evaluate((e) => e.scrollWidth <= innerWidth)).toBeTruthy()
})

test('a lost response can be retried without creating a second request', async ({ page }) => {
  await page.goto('/?lab=1')
  await page.route(
    '**/api/v1/commands',
    async (route) => {
      const response = await route.fetch()
      expect(response.ok()).toBeTruthy()
      await route.abort()
    },
    { times: 1 },
  )
  await page.getByRole('button', { name: 'Request space' }).click()
  await page.getByRole('button', { name: 'Send request' }).click()
  await expect(page.getByRole('alert')).toContainText('Connection interrupted')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Retry safely' }).click()
  await expect(page.getByRole('heading', { name: 'PN-001' })).toBeVisible()
  await page.getByRole('button', { name: 'All requests' }).click()
  await expect(page.locator('.case-row')).toHaveCount(1)
})

test('a group without a match can stay together in the follow-up queue', async ({ page }) => {
  await page.route('**/delhi.webp', (route) => route.abort())
  await page.goto('/?lab=1')
  await page.getByText('3 people').click()
  for (let i = 3; i < 17; i++) await page.getByLabel('One more person').click()
  await page.getByText('Show matches (0)').click()
  await page.getByRole('button', { name: 'Flag for follow-up' }).click()
  await expect(page.getByText('Needs follow-up', { exact: true })).toBeVisible()
  await expect(page.getByText('17 people')).toBeVisible()
  await page.getByText('Activity', { exact: true }).click()
  await expect(page.locator('.timeline')).toContainText('Unassigned')
  await page.locator('.timeline button').click()
  await page.getByRole('button', { name: 'Check for matches' }).click()
  await expect(page.getByText('No matching shelters')).toBeVisible()
})

test('two caretaker tabs cannot overwrite a newer count with an old form', async ({ page, context }) => {
  await page.goto('/?role=B')
  await page.getByText('Update availability').click()
  const second = await context.newPage()
  await second.goto('/?role=B')
  await second.getByText('Update availability').click()
  await second.getByLabel('Free places at Garden Hall').fill('1')
  await second.getByText('Confirm availability').click()
  await expect(second.getByText('1 free · 0 held')).toBeVisible()
  await page.bringToFront()
  await expect(page.getByText('Confirm availability')).toBeDisabled()
  await expect(page.getByRole('alert')).toContainText('Availability changed')
})
