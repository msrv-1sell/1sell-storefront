import { expect, test } from '@playwright/test'

for (const width of [390, 1440]) {
  test(`поиск каталога показывает квадратное фото целиком на ${width}px`, async ({ page }) => {
    const photo = '/media/catalog-square.svg'
    const product = { id: 'catalog-square', title: 'Городской рюкзак', primary_image_url: photo }
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
    await page.route('**/api/catalog/products?**', route => route.fulfill({ json: { items: [product], total: 1 } }))
    await page.route('**' + photo, route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960"><rect width="960" height="960" fill="#204060"/><path d="M0 4h960M0 956h960" stroke="#fbbf24" stroke-width="8"/></svg>',
    }))
    await page.goto('/catalog?' + new URLSearchParams({ q: product.title }))
    const card = page.getByRole('link', { name: product.title, exact: true })
    const frame = card.locator('.catalog-product-media')
    const image = frame.locator('img')
    await expect.poll(() => image.evaluate(node => (node as HTMLImageElement).naturalWidth)).toBe(960)
    await expect(image).toHaveCSS('object-fit', 'contain')
    expect(await image.boundingBox()).toEqual(await frame.boundingBox())
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  })
}

test('выбор варианта сохраняет доступный SKU, если у первого SKU закончился остаток', async ({ page }) => {
  const product = { id: 'grouped-product', title: 'Тестовый товар с вариантами' }
  const attributes = { color: 'Синий', size: 'M' }
  const makeOffer = (sku: string, quantity: number, amount: number) => ({
    id: sku, sku, product_id: product.id, attributes,
    in_stock: quantity > 0, available_quantity: quantity,
    price: { offer_id: sku, price_type: 'regular', amount, currency: 'RUB' },
  })
  const soldOut = makeOffer('sold-out-sku', 0, 399)
  const available = makeOffer('available-sku', 3, 479)
  const items: { offer_id: string; qty: number; price: number }[] = []

  await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
  await page.route(`**/api/catalog/products/${product.id}`, route => route.fulfill({ json: product }))
  await page.route(`**/api/catalog/offers?product_id=${product.id}`, route => route.fulfill({ json: [soldOut, available] }))
  await page.route(`**/api/catalog/offers?product_id=${available.id}`, route => route.fulfill({
    json: [{ ...makeOffer('another-product-sku', 10, 899), product_id: available.id }],
  }))
  await page.route(/\/api\/cart(?:\?.*)?$/, route => route.fulfill({ json: { id: 'synthetic-cart', items } }))
  await page.route(/\/api\/cart\/items(?:\?.*)?$/, async route => {
    items.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, json: { id: 'synthetic-cart', items } })
  })

  await page.goto(`/product/${product.id}`)
  const add = page.getByRole('button', { name: 'В корзину', exact: true })
  await expect(add).toBeEnabled()

  const variant = page.getByRole('button', { name: /Размер.*Цвет/ })
  await variant.click()
  await expect(add).toBeEnabled()
  await expect(variant).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByText('479 RUB', { exact: true })).toHaveCount(2)
  await add.click()
  await expect.poll(() => items).toMatchObject([{ offer_id: 'available-sku', qty: 1, price: 479 }])
})

for (const width of [390, 1440]) {
  test(`недоступная ссылка на SKU требует явного выбора на ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const productId = 'launch-product'
    const offer = { id: 'alternate-sku', sku: 'ALTERNATE', product_id: productId, in_stock: true,
      available_quantity: 3, price: { offer_id: 'alternate-sku', price_type: 'regular', amount: 479, currency: 'RUB' } }
    const items: unknown[] = []
    await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
    await page.route(`**/api/catalog/products/${productId}`, route => route.fulfill({ json: { id: productId, title: 'Вариант запуска' } }))
    await page.route(`**/api/catalog/offers?product_id=${productId}`, route => route.fulfill({ json: [offer] }))
    await page.route(/\/api\/cart(?:\?.*)?$/, route => route.fulfill({ json: { id: 'launch-cart', items } }))
    await page.route(/\/api\/cart\/items(?:\?.*)?$/, async route => {
      items.push(route.request().postDataJSON())
      await route.fulfill({ status: 201, json: { id: 'launch-cart', items } })
    })

    await page.goto(`/product/${productId}?offer=removed-sku`)
    await expect(page.getByText('Вариант по ссылке недоступен. Выберите другой вариант.')).toBeVisible()
    const add = page.getByRole('button', { name: 'В корзину', exact: true })
    await expect(add).toHaveCount(0)
    expect(items).toEqual([])

    const alternative = page.getByRole('button', { name: /ALTERNATE/ })
    await alternative.focus()
    await alternative.press('Enter')
    await expect(alternative).toBeFocused()
    await expect(alternative).toHaveAttribute('aria-pressed', 'true')
    await expect(add).toBeEnabled()
    await add.click()
    await expect.poll(() => items).toMatchObject([{ offer_id: offer.id, qty: 1 }])

    await page.goto(`/product/${productId}?offer=${offer.id}`)
    await expect(add).toBeEnabled()
    await expect(page.getByText(/Вариант по ссылке недоступен/)).toHaveCount(0)
  })
}

for (const width of [320, 390, 768, 1280, 1479, 1724]) {
  test(`варианты и соседние страницы помещаются при ширине ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    const photo = '/media/variant-test.svg'
    const product = { id: 'variant-layout-product', title: 'Городской рюкзак', primary_image_url: photo }
    const longSku = 'SKU-' + 'EXTRALONG'.repeat(10)
    const longColor = 'Синий' + 'насыщенный'.repeat(8)
    const longVolume = 'ТРАНСПОРТИРОВОЧНЫЙ'.repeat(6)
    const offer = (id: string, sku: string, attributes = {}) => ({
      id, sku, product_id: product.id, attributes, available_quantity: 3, in_stock: true,
      price: { offer_id: id, price_type: 'regular', amount: 123456.78, currency: 'RUB' },
    })
    const regular = offer('standard', longSku)
    const blue = offer('blue', 'BLUE', { color: longColor, 'Объём': longVolume })
    const items: { offer_id: string; qty: number; title: string; variant_label: string; price: number }[] = []
    const placed = { offer_id: blue.id, qty: 1, title: product.title, variant_label: 'Цвет Синий · Объём 18 л', price: 123456.78 }

    await page.route('**/api/**', route => route.fulfill({ status: 404, json: {} }))
    await page.route('**/api/meta/sale-terms', route => route.fulfill({ json: { required: false, terms: null } }))
    await page.route('**/api/catalog/products?**', route => route.fulfill({ json: { items: [product], total: 1 } }))
    await page.route(`**/api/catalog/products/${product.id}`, route => route.fulfill({ json: product }))
    await page.route(`**/api/catalog/offers?product_id=${product.id}`, route => route.fulfill({ json: [regular, blue] }))
    await page.route(`**${photo}`, route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960"><rect width="960" height="960" fill="navy"/></svg>',
    }))
    await page.route(/\/api\/cart(?:\?.*)?$/, route => route.fulfill({ json: { id: 'guest-cart', items } }))
    await page.route('**/api/cart/items', async route => {
      expect(route.request().postDataJSON()).toMatchObject({ offer_id: blue.id, qty: 1 })
      items.push(placed)
      await route.fulfill({ status: 201, json: { id: 'guest-cart', items } })
    })

    const noHorizontalScroll = async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await page.goto(`/product/${product.id}`)
    const plainCard = page.getByRole('button', { name: /EXTRALONG/ })
    const blueCard = page.getByRole('button', { name: /Синий.*Объём/i })
    const add = page.getByRole('button', { name: 'В корзину', exact: true })
    await expect(plainCard).toHaveAttribute('aria-pressed', 'true')
    await blueCard.hover()
    for (const card of [blueCard, plainCard]) {
      const geometry = await card.evaluate(button => {
        const bounds = button.getBoundingClientRect()
        const textNodes = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
        const fragments = []
        while (textNodes.nextNode()) {
          const node = textNodes.currentNode
          if (!node.textContent?.trim()) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          const price = /\sRUB$/.test(node.parentElement?.textContent?.trim() ?? '')
          fragments.push(...Array.from(range.getClientRects()).filter(rect => rect.width && rect.height)
            .map(rect => ({ rect, price, text: node.textContent!.trim() })))
        }
        const escapes = fragments.filter(({ rect }) => rect.left < bounds.left + 1 || rect.top < bounds.top + 1 ||
          rect.right > bounds.right - 1 || rect.bottom > bounds.bottom - 1).length
        const intersections = fragments.filter(({ rect: a }, index) => fragments.slice(index + 1).some(({ rect: b }) =>
          Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
          Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1)).length
        const prices = fragments.filter(fragment => fragment.price)
        const labels = fragments.filter(({ price, text }) => !price && text !== '✓')
        const priceGap = Math.min(...prices.map(({ rect }) => rect.left)) - Math.max(...labels.map(({ rect }) => rect.right))
        const shadows = [...button.querySelectorAll('*')].filter(el => getComputedStyle(el).boxShadow !== 'none').length
        return { escapes, intersections, shadows, priceGap }
      })
      expect(geometry, 'текст и знак выбора целиком внутри карточки и без наложений').toMatchObject({
        escapes: 0, intersections: 0, shadows: 0,
      })
      expect(geometry.priceGap).toBeGreaterThanOrEqual(8)
    }

    await noHorizontalScroll()
    const image = page.getByRole('img', { name: /изображение 1/ })
    await image.evaluate((img: HTMLImageElement) => img.decode())
    await expect(image).toHaveCSS('object-fit', 'contain')
    expect((await image.boundingBox())!.width).toBeLessThanOrEqual(width - 32)

    const search = page.getByPlaceholder('Поиск по сайту')
    const searchIcon = page.locator('header button[type="submit"]')
    const inputBox = (await search.boundingBox())!
    const iconBox = (await searchIcon.boundingBox())!
    const reserved = Number.parseFloat(await search.evaluate(el => getComputedStyle(el).paddingRight))
    expect(inputBox.x + inputBox.width - reserved).toBeLessThan(iconBox.x)

    await plainCard.focus()
    await page.keyboard.press('Tab')
    await expect(blueCard).toBeFocused()
    await page.keyboard.press('Space')
    await expect(blueCard).toHaveAttribute('aria-pressed', 'true')
    await expect(plainCard).toHaveAttribute('aria-pressed', 'false')
    await plainCard.click({ position: { x: 6, y: 6 } })
    await expect(plainCard).toHaveAttribute('aria-pressed', 'true')
    await blueCard.press('Enter')
    await expect(blueCard).toHaveAttribute('aria-pressed', 'true')
    await expect(add).toBeEnabled()
    await add.scrollIntoViewIfNeeded()
    const language = page.getByRole('button', { name: /^(RU|EN)$/ })
    for (const offset of [-120, 0, 120]) {
      await page.evaluate(delta => window.scrollBy(0, delta), offset)
      const button = (await add.boundingBox())!
      const control = (await language.boundingBox())!
      const overlap = button.x < control.x + control.width && button.x + button.width > control.x &&
        button.y < control.y + control.height && button.y + button.height > control.y
      expect(overlap).toBe(false)
    }
    await add.click()
    await expect.poll(() => items).toEqual([placed])
    await page.goto('/cart')
    await expect(page.getByText(placed.variant_label)).toBeVisible()
    await noHorizontalScroll()
    await page.getByRole('link', { name: 'Перейти к оформлению' }).click()
    await expect(page.getByText(placed.variant_label)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Создать заказ' })).toBeVisible()
    await noHorizontalScroll()
    await page.goto('/catalog')
    await expect(page.getByRole('link', { name: product.title })).toBeVisible()
    await noHorizontalScroll()
  })
}
