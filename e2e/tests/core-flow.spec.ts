import { readFileSync } from 'node:fs'
import { test, expect } from '@playwright/test'

const fixture = JSON.parse(readFileSync(new URL('../fixtures/generated.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''))

test('실제 API: 로그인 → 그룹 → 사진 → 지도·지갑 → 건물 구매', async ({ page }) => {
  const loginId = `e2e${Date.now().toString(36)}`
  const groupName = `검증${Date.now().toString(36)}`
  const password = 'e2ePassword1234'

  await page.goto('/signup')
  await page.getByLabel('닉네임', { exact: true }).fill('통합검증')
  await page.getByLabel('아이디', { exact: true }).fill(loginId)
  await page.getByLabel('비밀번호', { exact: true }).fill(password)
  await page.getByRole('button', { name: '가입하고 시작하기' }).click()
  await expect(page).toHaveURL(/\/groups$/)
  await page.getByRole('button', { name: '로그아웃', exact: true }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('아이디', { exact: true }).fill(loginId)
  await page.getByLabel('비밀번호', { exact: true }).fill(password)
  const loginResponse = page.waitForResponse(r => r.url().endsWith('/api/auth/login') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '출발하기' }).click()
  expect((await loginResponse).status()).toBe(200)
  await expect(page).toHaveURL(/\/groups$/)

  await page.getByRole('button', { name: '새 그룹 만들기', exact: true }).click()
  await page.getByLabel('그룹 이름', { exact: false }).fill(groupName)
  const groupResponse = page.waitForResponse(r => r.url().endsWith('/api/groups') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '그룹 만들기', exact: true }).click()
  const created = await groupResponse
  expect(created.status()).toBe(201)
  const groupId = (await created.json()).group.id
  await page.getByRole('button', { name: '먼저 지도 둘러보기' }).click()
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible()

  await page.getByRole('button', { name: '사진 올리기', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'synthetic-visit.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(fixture.photoBase64, 'base64'),
  })
  const uploadResponse = page.waitForResponse(r => r.url().endsWith('/api/photos') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '1장 올리기', exact: true }).click()
  const uploaded = await uploadResponse
  expect(uploaded.status()).toBe(201)
  const photo = await uploaded.json()
  expect(photo.photo.rewardEligible).toBe(true)
  expect(photo.visit.regionCode).toBe(fixture.regionCode)
  expect(photo.settlement).toMatchObject({ reward: 100, balance: 100 })
  await page.getByRole('button', { name: '건물 구매하러 가기', exact: true }).click()
  await expect(page).toHaveURL(/\/map$/)
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible()
  await expect(page.getByRole('button', { name: /그룹 지갑 100코인/ })).toBeVisible()
  const visitsResponse = await page.request.get(`/api/visits/map?groupId=${groupId}`)
  expect(visitsResponse.status()).toBe(200)
  expect((await visitsResponse.json()).regions).toContainEqual({ regionCode: fixture.regionCode, visitCount: 1, level: 1 })

  await page.getByRole('button', { name: /^건물 구매\s*100$/ }).click()
  const purchaseResponse = page.waitForResponse(r => r.url().endsWith('/api/game/buildings/purchase') && r.request().method() === 'POST')
  await page.getByRole('button', { name: '구매', exact: true }).click()
  const purchase = await purchaseResponse
  expect(purchase.status()).toBe(201)
  expect(await purchase.json()).toMatchObject({ walletBalance: 0, property: { ownerGroupId: groupId, level: 'building' } })
  const walletResponse = await page.request.get(`/api/groups/${groupId}/wallet`)
  expect(walletResponse.status()).toBe(200)
  expect(await walletResponse.json()).toMatchObject({ balance: 0, transactions: [{ type: 'purchase', amount: -100 }, { type: 'first_visit', amount: 100 }] })

  // 새로고침 후에도 실제 DB의 소유권과 잔액을 다시 조회해야 한다.
  await page.reload()
  await expect(page.getByRole('button', { name: /그룹 지갑 0코인/ })).toBeVisible()
  await expect(page.getByRole('button', { name: new RegExp(`${fixture.regionName}.*우리 그룹 건물`) })).toBeVisible()
})
