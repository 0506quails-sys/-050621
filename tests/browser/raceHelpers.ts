import { expect, type Page } from '@playwright/test'

export async function startPreparedRace(page: Page, advanceClock = false) {
  await page.getByRole('button', { name: '경쟁 시작', exact: true }).tap()
  if (advanceClock) {
    await expect(page.locator('.race-countdown-number')).toBeVisible()
    await page.clock.runFor(3000)
  }
  await expect(page.getByRole('heading', { name: '경쟁 중', exact: true })).toBeVisible()
}
