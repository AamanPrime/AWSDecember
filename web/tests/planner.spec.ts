import { expect, test, type Page } from '@playwright/test'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function openPlanner(page: Page) {
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: /^Plan groups/ }).click()
  await button(page, 'Load example').click()
}

async function adjust(page: Page, id: string, name: string, value: number) {
  const desk = await page.context().newPage()
  await desk.goto(`/?role=${id}`)
  await expect(button(desk, 'Update availability')).toBeVisible()
  await expect(desk.getByRole('button', { name: /^Plan groups/ })).toHaveCount(0)
  await button(desk, 'Update availability').click()
  await desk.getByLabel(`Free places at ${name}`).fill(String(value))
  await button(desk, 'Confirm availability').click()
  await expect(desk.getByText(`${value} free · 0 held`)).toBeVisible()
  await desk.close()
  await page.bringToFront()
}

test('editing while a comparison is in flight discards its response', async ({ page }) => {
  await openPlanner(page)
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(
    '**/api/v1/advice',
    async (route) => {
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    },
    { times: 1 },
  )
  const done = page.waitForResponse('**/api/v1/advice')
  await button(page, 'Compare plans').click()
  await button(page, 'Remove group 3').click()
  release()
  await (await done).finished()
  await button(page, 'Compare plans').click()
  await expect(page.locator('.plan-total.joint')).toContainText('11 / 11 people')
  await expect(page.locator('.plan-match')).toHaveCount(2)
})

test('preview mode and time-limited comparisons never offer a send action', async ({ page }) => {
  await openPlanner(page)
  await page.route(
    '**/api/v1/advice',
    async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, json: { ...(await response.json()), status: 'FEASIBLE_LIMIT' } })
    },
    { times: 1 },
  )
  await button(page, 'Compare plans').click()
  await expect(page.getByText(/Time limit reached/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Review/ })).toHaveCount(0)
  let mode = 'preview'
  await page.route('**/api/v1/shift', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), adviceMode: mode } })
  })
  await page.reload()
  await button(page, 'Load example').click()
  await button(page, 'Compare plans').click()
  await expect(page.getByText(/Preview only/)).toBeVisible()
  await expect(page.getByRole('button', { name: /^Review/ })).toHaveCount(0)
  mode = 'off'
  await page.reload()
  await expect(page.getByText('Find shelter', { exact: true })).toBeVisible()
  await expect(page.locator('.planner-open, .planner')).toHaveCount(0)
})

test('the planner calls out lost matches before a volunteer sends another group', async ({ page }) => {
  await openPlanner(page)
  await button(page, 'Edit group 1').click()
  await page.getByLabel('Group size').selectOption('8')
  await button(page, 'Save group').click()
  await button(page, 'Compare plans').click()
  await expect(page.locator('.plan-total.nearest')).toContainText('16 / 25 people')
  await expect(page.locator('.plan-total.joint')).toContainText('17 / 25 people')
  await expect(page.getByText(/Group 1 loses its/)).toBeVisible()
  await button(page, 'Review group 2').click()
  await expect(page.getByRole('dialog')).toContainText('Group 1 loses its')
})

test('compare without a write, review the non-nearest suggestion and verify arrival', async ({ page }) => {
  const commands: string[] = []
  page.on('request', (req) => {
    if (req.url().endsWith('/commands')) commands.push(req.postDataJSON().action)
  })
  await openPlanner(page)
  await button(page, 'Compare plans').click()
  await expect(page.locator('.plan-total.nearest')).toContainText('11 / 20 people')
  await expect(page.locator('.plan-total.joint')).toContainText('20 / 20 people')
  await expect(page.locator('.plan-total.joint')).toContainText('Longest trip: 2,267 m')
  await expect(page.locator('.plan-match').first()).toContainText('952 m farther')
  await button(page, 'Review group 1').click()
  await expect(page.getByRole('dialog')).toContainText('Shanti Hall')
  await expect(page.getByRole('dialog')).toContainText('952 m farther')
  expect(commands).toEqual([])
  await button(page, 'Send request').click()
  await expect(page.getByRole('heading', { name: 'PN-001' })).toBeVisible()
  expect(commands).toEqual(['askSuggested'])
  const tab = page.context().waitForEvent('page')
  await page.getByRole('link', { name: 'Open caretaker view' }).click()
  const desk = await tab
  await button(desk, 'Confirm 3 places').click()
  await expect(desk.getByLabel('Arrival code')).toBeVisible()
  await page.bringToFront()
  const code = await page.locator('.code button').innerText()
  await desk.bringToFront()
  await desk.getByLabel('Arrival code').fill(code.trim())
  await button(desk, 'Confirm arrival').click()
  await expect(desk.locator('.success')).toContainText('3 people received')
  await page.bringToFront()
  await expect(page.locator('.success')).toContainText('3 people received')
  await button(page, 'Shelter map').click()
  await page.getByRole('button', { name: /Plan groups.*2 unsent/ }).click()
  await button(page, 'Compare plans').click()
  await expect(page.locator('.plan-total.joint')).toContainText('17 / 17 people')
})

test('capacity change invalidates review, then replan explicitly changes the destination', async ({
  page,
}) => {
  await openPlanner(page)
  await adjust(page, 'J', 'Shanti Hall', 9)
  await expect(page.locator('.planner-inventory').getByText(/9 free/)).toHaveCount(2)
  await button(page, 'Compare plans').click()
  await button(page, 'Review group 1').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Garden Hall')
  await adjust(page, 'B', 'Garden Hall', 2)
  await expect(dialog.getByRole('alert')).toContainText('Availability changed')
  await expect(button(page, 'Send request')).toBeDisabled()
  await dialog.getByRole('button', { name: 'Replan' }).click()
  await expect(page.getByText('Replanned: Garden Hall → River House')).toBeVisible()
  await expect(page.locator('.plan-total.joint')).toContainText('20 / 20 people')
  await button(page, 'Review group 1').click()
  await expect(dialog).toContainText('River House')
  await button(page, 'Send request').click()
  await expect(page.getByText('Awaiting reply', { exact: true })).toBeVisible()
})

test('lost response is retried with the same signed suggestion and key', async ({ page }) => {
  await openPlanner(page)
  const attempts: string[] = []
  await page.route('**/api/v1/commands', async (route) => {
    attempts.push(route.request().headers()['idempotency-key'] + route.request().postData())
    if (attempts.length > 1) return route.continue()
    expect((await route.fetch()).ok()).toBeTruthy()
    await route.abort()
  })
  await button(page, 'Compare plans').click()
  await button(page, 'Review group 2').click()
  await button(page, 'Send request').click()
  await expect(page.getByText(/Connection interrupted/)).toBeVisible()
  await button(page, 'Retry safely').click()
  await expect(page.getByRole('heading', { name: 'PN-001' })).toBeVisible()
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toEqual(attempts[0])
  await button(page, 'All requests').click()
  await expect(page.locator('.case-row')).toHaveCount(1)
  await button(page, 'Shelter map').click()
  await page.getByRole('button', { name: /Plan groups.*2 unsent/ }).click()
  await expect(button(page, 'Compare plans')).toBeDisabled()
  await expect(button(page, 'View PN-001')).toBeVisible()
})

test('small screen, keyboard, draft edits and deliberate follow-up for an unmatched group', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openPlanner(page)
  await button(page, 'Compare plans').click()
  await expect(button(page, 'Review group 1')).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollTop)).toBe(0)
  expect(await page.locator('.planner').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await button(page, 'Review group 1').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(button(page, 'Review group 1')).toBeFocused()
  await button(page, 'Remove group 3').click()
  await expect(page.locator('.plan-match')).toHaveCount(0)
  await button(page, 'Remove group 2').click()
  await button(page, 'Edit group 1').click()
  await page.getByLabel('Group size').selectOption('20')
  await button(page, 'Save group').click()
  await button(page, 'Compare plans').click()
  await expect(page.locator('.plan-total.joint')).toContainText('0 / 20 people')
  await page.locator('summary').click()
  await expect(page.getByText('Garden Hall · Too few places')).toBeVisible()
  await button(page, 'Review follow-up').click()
  await button(page, 'Flag for follow-up').click()
  await expect(page.getByText('Needs follow-up', { exact: true })).toBeVisible()
})

test('failed previews, offline transitions and deadlines require a fresh comparison', async ({
  page,
  context,
}) => {
  await page.clock.install()
  await page.goto('/?view=planner')
  await button(page, 'Add group').click()
  await page.getByLabel('Landmark').selectOption('ina')
  await button(page, 'Add to plan').click()
  await page.route('**/api/v1/advice', (r) => r.abort(), { times: 1 })
  await button(page, 'Compare plans').click()
  await expect(page.getByRole('alert')).toContainText('Comparison interrupted')
  await button(page, 'Retry comparison').click()
  await button(page, 'Review group 1').click()
  await context.setOffline(true)
  await expect(button(page, 'Send request')).toBeDisabled()
  await context.setOffline(false)
  await page.getByRole('dialog').getByRole('button', { name: 'Replan' }).click()
  await button(page, 'Review group 1').click()
  await page.clock.fastForward(31000)
  await expect(button(page, 'Send request')).toBeDisabled()
  await expect(page.getByRole('dialog')).toContainText('Comparison expired')
})
