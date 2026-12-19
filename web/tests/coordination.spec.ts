import { test, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test('independent team accounts coordinate a handoff and keep their roles after sign-in', async ({
  page,
  browser,
  baseURL,
}) => {
  test.skip(new URL(baseURL!).hostname !== '127.0.0.1', 'Only create test accounts on loopback.')
  test.setTimeout(55000)
  const desk = await browser.newPage({ baseURL, viewport: { width: 360, height: 740 } })
  const team = 'test-' + randomUUID().slice(0, 10)
  const password = randomUUID()
  async function submit(p: Page, username: string, action: string, role?: string) {
    const form = p.locator('dialog form')
    await form.getByLabel('Team name').fill(team)
    await form.getByLabel('Username').fill(username)
    await form.getByLabel('Password').fill(password)
    if (role) await form.getByLabel('Requested role').selectOption(role)
    await form.getByRole('button', { name: action }).click()
  }
  try {
    await Promise.all([page.goto('/?lab=1'), desk.goto('/?lab=1')])
    await page.getByRole('button', { name: 'Team accounts' }).click()
    await page.locator('.team-tabs').getByText('Create team').click()
    await submit(page, 'field', 'Create team')
    await expect(page.getByText(/No caretaker assigned yet/)).toBeVisible()
    await page.getByRole('button', { name: `Team ${team}` }).click()
    await desk.getByRole('button', { name: 'Team accounts' }).click()
    await desk.getByRole('button', { name: 'Join team' }).click()
    await submit(desk, 'nightdesk', 'Request access', 'B')
    await expect(desk.getByRole('status')).toContainText('Access requested')
    await expect(page.locator('.team-member')).toContainText('Garden Hall')
    await page.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(page.locator('.team-member')).toContainText('active')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('heading', { name: '1 shelter nearby' })).toBeVisible()
    await submit(desk, 'nightdesk', 'Sign in')
    await expect(desk.getByRole('heading', { name: 'Shelter desk' })).toBeVisible()
    await page.getByRole('button', { name: 'Request space' }).click()
    await page.getByRole('button', { name: 'Send request' }).click()
    await expect(page.getByText('Open caretaker view')).toHaveCount(0)
    await desk.locator('.case-row').first().click()
    await expect(desk.getByText('Volunteer · field')).toBeVisible()
    await desk.getByRole('button', { name: 'Confirm 3 places' }).click()
    await expect(desk.getByLabel('Arrival code')).toBeVisible()
    const code = (await page.locator('.code button').innerText()).trim()
    await page.getByRole('button', { name: 'Voice assistance' }).click()
    await expect(page.locator('.voice-form')).toContainText('Places held')
    await expect(page.locator('.voice-form')).not.toContainText(code)
    await page.keyboard.press('Escape')
    await desk.getByLabel('Arrival code').fill(code)
    await desk.getByRole('button', { name: 'Confirm arrival' }).click()
    await expect(page.locator('.success')).toContainText('3 people received')
    await desk.getByRole('button', { name: `Team ${team}` }).click()
    await desk.getByRole('button', { name: 'Sign out' }).click()
    await desk.getByRole('button', { name: 'Team accounts' }).click()
    await submit(desk, 'nightdesk', 'Sign in')
    await expect(desk.locator('.case-row')).toContainText('Received')
    await desk.goto('/?role=volunteer')
    await expect(desk.getByRole('heading', { name: 'Shelter desk' })).toBeVisible()
    await page.getByRole('button', { name: `Team ${team}` }).click()
    await page.getByRole('button', { name: 'Suspend' }).click()
    await expect(desk.getByRole('button', { name: 'Team accounts' })).toBeVisible()
    await page.getByRole('button', { name: 'Start another shift' }).click()
    await page.getByRole('button', { name: 'Confirm new shift' }).click()
    await page.getByRole('button', { name: 'Team accounts' }).click()
    await submit(page, 'field', 'Sign in')
    await expect(page.getByText(/No caretaker assigned yet/)).toBeVisible()
    await page.getByRole('button', { name: 'My requests' }).click()
    await expect(page.getByText('No active requests')).toBeVisible()
    await expect(page.locator('.case-row')).toHaveCount(0)
  } finally {
    await desk.close()
  }
})

test('Hindi speech fills an editable draft, reads the summary and never submits a request', async ({
  page,
}) => {
  const actions: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/commands')) actions.push(r.url())
  })
  await page.addInitScript(() => {
    class Recognition {
      lang = ''
      onresult!: (event: unknown) => void
      onend!: () => void
      start() {
        document.documentElement.dataset.listen = this.lang
        this.onresult({ results: [[{ transcript: 'एम्स से चार लोग परिवार व्हीलचेयर' }]] })
        this.onend()
      }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition })
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [],
        cancel() {},
        speak(utterance: SpeechSynthesisUtterance) {
          document.documentElement.dataset.spoken = utterance.lang + ':' + utterance.text
          utterance.onend?.call(utterance, {} as SpeechSynthesisEvent)
        },
      },
    })
  })
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'Family', exact: true }).click()
  await page.getByRole('button', { name: 'Step-free', exact: true }).click()
  await page.getByRole('button', { name: 'Voice assistance' }).click()
  await page.getByRole('button', { name: 'हिन्दी' }).click()
  await page.getByRole('button', { name: 'माइक चालू करें' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-listen', 'hi-IN')
  const size = page.getByRole('combobox', { name: 'लोग', exact: true })
  await expect(size).toHaveValue('4')
  await expect(page.getByRole('checkbox', { name: 'परिवार' })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: 'बिना सीढ़ियों के' })).toBeChecked()
  await size.selectOption('5')
  await page.getByRole('button', { name: 'सुनें' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-spoken', /hi-IN:.*एम्स से 5/)
  await page.getByRole('button', { name: /विकल्प देखें/ }).click()
  await expect(page.locator('.location')).toContainText('AIIMS')
  await expect(page.locator('.chips')).toContainText('5 people')
  expect(actions).toEqual([])
})

test('English typing works without recognition and the user can correct ambiguous speech', async ({
  page,
}) => {
  await page.addInitScript(() => {
    for (const key of ['SpeechRecognition', 'webkitSpeechRecognition', 'speechSynthesis'])
      Object.defineProperty(window, key, { value: undefined })
  })
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'Voice assistance' }).click()
  await expect(page.getByText(/Speech recognition unavailable/)).toBeVisible()
  await page.getByLabel('Speak or type').fill('India Gate 7 people')
  await expect(page.getByRole('combobox', { name: 'People' })).toHaveValue('7')
  await page.getByLabel('Speak or type').fill('21 people at India Gate')
  await expect(page.getByRole('status')).toContainText('unclear size')
  await page.getByLabel('Speak or type').fill('six people at Khan Market')
  await page.getByRole('button', { name: 'Read aloud' }).click()
  await expect(page.getByRole('status')).toContainText('No matching voice')
  await page.getByRole('button', { name: /Show matches/ }).click()
  await expect(page.locator('.location')).toContainText('Khan Market')
  await expect(page.locator('.chips')).toContainText('6 people')
})

test('microphone denial falls back to typing and closing stops a second listening session', async ({
  page,
}) => {
  await page.addInitScript(() => {
    let attempts = 0
    class Recognition {
      lang = ''
      onerror!: () => void
      start() {
        document.documentElement.dataset.listen = this.lang
        if (++attempts === 1) this.onerror()
      }
      abort() {
        document.documentElement.dataset.stopped = 'yes'
      }
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition })
  })
  await page.goto('/?lab=1')
  await page.getByRole('button', { name: 'Voice assistance' }).click()
  await page.getByRole('button', { name: 'Start microphone' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-listen', 'en-IN')
  await expect(page.getByRole('status')).toContainText('Check microphone access')
  await page.getByLabel('Speak or type').fill('JLN Stadium Gate 1, two people')
  await expect(page.getByRole('combobox', { name: 'People' })).toHaveValue('2')
  await page.getByRole('button', { name: 'Start microphone' }).click()
  await expect(page.getByRole('button', { name: 'Stop listening' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('html')).toHaveAttribute('data-stopped', 'yes')
  await expect(page.locator('.chips')).toContainText('3 people')
})
