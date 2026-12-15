English · [Русский](README.ru.md)

# Local catalog browser checks

This directory contains exploratory Playwright checks for catalog facets, Cyrillic search and filtering, and product detail pages. These checks use a running storefront and a seeded Core catalog. The production suites that run in CI use separate local fixtures. [Main testing guide](../README.md#checks-and-tests)

## Run against a local shop

Start the storefront and Core using the [local setup](../README.md#run-locally). Use a synthetic catalog with Cyrillic product and variant attributes. Some product-detail cases refer to fixed fixture IDs in the spec. The checks expect the default Russian UI, so use a fresh Playwright browser profile.

Run the checks from the repository root.

```bash
npm run e2e:install
npm exec --no -- playwright test --config playwright-test.config.ts
```

The [test configuration](../playwright-test.config.ts) defaults to `http://localhost:3000`. Use `E2E_BASE_URL` for another local test origin. Pass the spec name to run a single suite.

```bash
npm exec --no -- playwright test --config playwright-test.config.ts facets-cyrillic.spec.ts
```

- [Basic facets](basic-facets.spec.ts) covers catalog controls and category navigation.
- [Cyrillic facets](facets-cyrillic.spec.ts) covers labels, search, URLs and active filters.
- [Product details](pdp.spec.ts) covers product attributes, variants and missing products.
