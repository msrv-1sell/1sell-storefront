# Seller preview and storefront verification

The appearance editor previews the seller's draft. Opening the storefront shows the published edition. In SaaS, use a verified hostname returned for the selected shop by `GET /api/v1/seller/shops/{tenant_id}/domains`, which requires `domains.manage`. Open the HTTPS address without appending seller credentials. In a self-hosted installation, use the storefront address set by the operator.

To inspect a particular variant, open `/product/{id}?offer={offer_id}` on the same store. If the variant is no longer available, the buyer selects an alternative before adding it. Opening a product, cart or checkout does not submit an order. For an order rehearsal, use an isolated shop and a local test payment provider. Compare the returned order ID, offer, quantity and total with the seller order detail. The ordinary checkout API has no dry-run mode.

## Templates and independent storefronts

A managed appearance template uses the shop's existing draft, publication and restoration workflow. Restoring an earlier publication affects that shop's main storefront. An independently hosted application such as Forma produces a static catalog snapshot on separate hosting. It links buyers back to the main storefront for purchase.

The operator of that separate host stages a fresh snapshot and switches the public site to it. To withdraw it, remove access to the snapshot at the origin and purge cached HTML, assets and older deployment URLs under the operator's control. Verify that every supported entry point is gone or returns an explicit withdrawal status. Changes to main-store settings and the registry cannot recall an already generated copy from a third-party host, browser cache or mirror.

Product reviews require a verified source configured as described in [Published product reviews](../README.md#published-product-reviews). Standard Core 0.1.45 has no review source.

## Русский

Черновик смотрят в редакторе «Оформление». Проверенный домен выбранного SaaS-магазина берут из `GET /api/v1/seller/shops/{tenant_id}/domains` с правом `domains.manage`. На автономной установке используют адрес, заданный оператором. На витрине видна опубликованная редакция. Ссылка `/product/{id}?offer={offer_id}` открывает вариант. Если он недоступен, покупатель выбирает замену вручную.

На рабочем магазине проверку заканчивают на форме checkout. Для пробного заказа используют изолированный магазин, синтетические данные и локальный тестовый платёжный профиль. Затем сверяют номер, вариант, количество и сумму в кабинете. Обычный checkout создаёт заказ при отправке формы.

Forma публикуется отдельным оператором на отдельном хостинге. Для снятия оператор закрывает выдачу на origin, очищает CDN и проверяет старые URL, страницы и ресурсы. Откат оформления и снятие карточки из реестра действуют в своих контурах. Уже скопированные сторонними хостами страницы удаляет их оператор. Для отзывов нужен подключённый совместимый источник. [Настройка отзывов](../README.ru.md#опубликованные-отзывы-о-товарах)
