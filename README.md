English · [Русский](README.ru.md)

# 1sell Storefront

1sell Storefront is the open-source, buyer-facing Next.js application for 1sell. It provides the catalog, product pages, cart and checkout. Run it alongside Core for a self-hosted shop, or use it as a starting point for your own storefront.

[Run locally](#run-locally) · [Configuration](#configuration) · [Checks and tests](#checks-and-tests) · [Deployment](#deployment) · [License and scope](#license-and-scope)

## How the components fit together

| Repository | Role |
| --- | --- |
| [1sell Storefront](https://github.com/msrv-1sell/1sell-storefront) | Buyer-facing pages and browser-facing API routes |
| [1sell Core](https://github.com/msrv-1sell/1sell-core) | Catalog, buyer authentication, carts, orders, payment state and the underlying database |
| [1sell Admin](https://github.com/msrv-1sell/1sell-admin) | Seller dashboard for managing shops and their settings |

The storefront uses Next.js 16 with the Pages Router, React, TypeScript and SWR. Its [API routes](pages/api) act as a backend for the frontend (BFF). The browser calls the storefront on the same origin. The storefront validates and forwards requests to Core, which owns the commerce data and enforces access to it.

The storefront has no separate commerce database. It keeps browser-side state for features such as the buyer session and language preference. Guest cart and checkout flows can use scoped cookies. Keep authorization checks and business rules in Core when adapting the frontend.

These browser-facing routes use the storefront origin and the buyer's session where applicable.

| Storefront route | Purpose |
| --- | --- |
| `GET /api/meta/auth-config` | Read the shop's enabled authentication methods |
| `GET /api/catalog/products` | List or search products |
| `GET /api/cart` | Read the current session's cart |
| `POST /api/orders` | Submit an order with the applicable checkout data |
| `GET /api/orders/{order_id}/checkout/payment` | Read the authorized SaaS payment state |

## Run locally

You need Git, Node.js 24, npm and a running Core instance. Use the exact Node.js version in [`.nvmrc`](.nvmrc) when reproducing CI. Use a development catalog with synthetic data.

### Start Core

If you already have a compatible test instance, use its API address in the next step. For a fresh Core, use Docker with Compose v2 on a trusted development machine. The supplied Core stack publishes ports 8000, 5432 and 6379 on the host. [Core local setup](https://github.com/msrv-1sell/1sell-core#run-locally)

```bash
git clone https://github.com/msrv-1sell/1sell-core.git
cd 1sell-core
cp .env.example .env
docker compose up -d --build app
docker compose exec -T app alembic upgrade head
curl --fail --retry 20 --retry-connrefused --retry-delay 1 http://localhost:8000/readyz
curl --fail http://localhost:8000/healthz
```

Load Core's sample catalog into the local development database if you want to try product browsing and variants right away.

```bash
docker compose exec -T app python scripts/seed_clothing_store.py
```

For background-job development, start the worker and scheduler after the migration.

```bash
docker compose up -d --build celery-worker celery-beat
```

### Start the storefront

Once Core is listening on port 8000, clone the storefront and install its dependencies in a separate terminal.

```bash
git clone https://github.com/msrv-1sell/1sell-storefront.git
cd 1sell-storefront
nvm install
nvm use
npm ci --include=dev
```

If you manage Node.js without `nvm`, use the version in `.nvmrc` and skip the two `nvm` commands. Set the local Core address in an untracked `.env.local` in the storefront directory.

```dotenv
CORE_API_BASE_URL=http://localhost:8000/api/v1/
```

```bash
npm run dev
```

Open `http://localhost:3000`. Verify that the storefront can reach Core from another terminal.

```bash
curl --fail http://localhost:3000/api/catalog/products
```

The catalog can be empty in a fresh Core database. Load the sample data or add a test product and an offer before trying search, variant selection or checkout. Leave the SaaS domain and admission variables unset for single-shop development. The storefront's local tenant defaults to `default`.

### Start the seller dashboard (optional)

Run Admin alongside the storefront if you need to manage a local shop. In a separate terminal with Node.js 24 active, clone Admin and start its development server.

```bash
git clone https://github.com/msrv-1sell/1sell-admin.git
cd 1sell-admin
npm ci
CORE_BASE_URL=http://localhost:8000 npm run dev
```

Admin uses the Core origin without the `/api/v1` suffix. Its default address is `http://localhost:4000`. [1sell Admin](https://github.com/msrv-1sell/1sell-admin)

## Configuration

### Server and browser settings

| Setting | Purpose |
| --- | --- |
| `CORE_API_BASE_URL` | Server-side URL of Core's API, including `/api/v1/`. The storefront process must be able to reach it. |
| `CORE_TENANT_ID` | Tenant for supported single-shop routes. Defaults to `default`. |
| `NEXT_PUBLIC_APP_ENV` | Optional environment label used by storefront monitoring. |
| `NEXT_PUBLIC_METRICS_ENDPOINT` | Optional browser metrics endpoint. Defaults to the storefront's `/api/metrics/webvitals`. |
| `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` | Optional server and client monitoring settings. Leave them unset to run without Sentry. |
| `NEXT_PUBLIC_STANDALONE_PWA_ORIGIN` | Optional exact HTTPS origin for standalone service-worker registration. Set it at build time only if your standalone host serves the required resources. Leave it unset for SaaS. |

Core supplies the enabled authentication methods, including password or one-time-code sign-in where configured. Configure any OAuth provider in Core. Keep provider credentials and integration keys on the server. Next.js exposes `NEXT_PUBLIC_*` values to the browser.

### Store domains and SaaS admission

In a hosted multi-shop deployment, configure `SAAS_VERIFIED_DOMAINS` with verified hostnames mapped to tenant IDs. Use lowercase hostnames without ports or trailing dots. Use the same mapping in Core and preserve the validated incoming `Host` at the reverse proxy. Where self-service domains are configured, the storefront also uses Core's verified-domain lookup. Unknown storefront hosts return HTTP 404. Include the hostname in any shared public cache key and honor `Vary: Host` where present.

In `SAAS_LEGAL_MODE=required`, the storefront requires an approved privacy notice for the verified shop before collecting new buyer data. Standard and agent-assisted checkout also require the seller's published terms of sale. The storefront checks the current state at the BFF, including when a buyer submits an already-open form. Existing order details, cancellation and SaaS payment return continue to use their existing authorization. The buyer assistant, optional telemetry and the legacy guest access link are disabled in this mode. An unset mode or `pilot` selects the compatibility flow. Unknown mode values block new collection.

Use `STORE_PRIVACY_NOTICES` and `STORE_COMPLAINT_CONTACTS` to configure the approved public privacy and contact links for each tenant. A privacy entry has `approvedBySeller`, `version` and `url`. A contact entry has `approvedBySeller` and `url`. URLs must use HTTPS without embedded credentials. Only a valid entry for the verified tenant supplies links. The browser opens them when the buyer selects them, without sending order details.

Core's published sale settings contain seller details and the four documents for the offer, payment, delivery and returns. Where the legacy `STORE_SALE_TERMS` configuration is used, its tenant, edition and offer URL must match Core. The accepted sale-terms edition comes from Core and is separate from the current privacy notice. A privacy link does not record acceptance. The [Russian reference](README.ru.md) retains the full configuration examples for these settings.

### Published product reviews

Reviews are off by default. The standard Core 0.1.45 release has no review source. If your configured self-hosted Core serves published reviews, set the server-side Next.js variable `STORE_PUBLISHED_REVIEWS` to `{"onPrem":true}`. For SaaS, use verified tenant IDs in a map such as `{"shops":{"demo-1":true}}`. The SaaS shop needs an approved privacy notice, and `required` also needs a positive admission response from Core.

The configured Core must allow the storefront's server-side GET on `/api/v1/catalog/products/{id}/reviews` and return only published reviews. The 0.1.45 contract inherits bearer authentication. The storefront sends no credentials for this read and forwards no buyer token. Enable the feature only where your Core deployment provides compatible, authorized access through the existing Core connection. Product pages show the section after a successful nonempty first page. The storefront exposes no review submission endpoint.

### Payment return and regional integrations

For a configured SaaS payment profile, use an HTTPS storefront URL ending in `/checkout/return` as the return URL in Core. Core adds the order ID. The storefront reads the authorized payment state from Core on return, and a guest needs the same browser session used for checkout.

Provider-specific options depend on the Core configuration and the shop. The included test paths for YooKassa payments and CDEK delivery target the Russian market. Provider availability, currencies, delivery coverage, credentials and seller documents depend on your deployment.

## Interface languages and customization

The buyer UI includes Russian and English translations for shared navigation and catalog labels. Russian is the default, and the language control remembers the visitor's choice in the browser. Seller-authored content and some checkout, account and legal messages may still be in Russian or in the seller's original language. Changing the README language does not alter the application locale or test fixtures.

You can adapt the presentation in [`components/`](components), [`pages/`](pages) and [`styles/`](styles). Keep the BFF request shapes and Core authorization constraints in mind when changing buyer flows. Review the [Core OpenAPI snapshot](contracts/http/core.openapi.yaml) before adding or changing an API integration.

## Checks and tests

Run these checks from the storefront directory with Node.js, npm and Python 3.12. Install the Python requirements in your development environment, then validate the vendored OpenAPI document and generated types, run Jest and TypeScript, and build the application.

```bash
python3 -m pip install -r requirements.txt
python3 scripts/validate_openapi.py
npm test
npm exec --no -- tsc --project tsconfig.app.json --noEmit --incremental false
npm run build
```

The validator checks the pinned [Core OpenAPI 0.1.45](contracts/http/core.openapi.yaml), its [local DTO references](contracts/schemas/dto) and the [generated TypeScript types](lib/generated/core.d.ts). CI reads the vendored files from a single storefront checkout. For a deliberate contract update, take the YAML and DTOs from the same Core revision, update the pinned version in the [validator](scripts/validate_openapi.py), run `npm run gen:types`, and validate again.

Run the production browser suites after building.

```bash
npm run e2e:install
npm run test:agent-checkout
npm exec --no -- playwright test --config playwright-order-payment.config.ts
npm exec --no -- playwright test --config playwright-checkout-providers.config.ts
npm exec --no -- playwright test --config playwright-store-legal.config.ts
```

The browser setup installs Chromium and may need system package permissions. The production suites use local test responses for Core and payment providers. The admission suite also uses OpenSSL to create a temporary certificate for its local TLS test. These are the suites in the [CI workflow](.github/workflows/ci.yml). The [separate live-backend checks](e2e/README.md) require a running local storefront and a seeded test catalog.

## Deployment

For a self-hosted Node.js deployment, build with `npm run build` and serve with `npm start`. This runs the production storefront on port 3000. You can also build a container with the supplied [Dockerfile](Dockerfile). Configure the Core API URL from the storefront process or container's network. In a container, `localhost` refers to that container.

Use HTTPS on the public origin. Keep server secrets, environment files and buyer data out of source control and build artifacts. Preserve the verified hostname when proxying traffic. Deploy compatible versions of Core and the storefront, and test the authorization boundary for any direct Core or MCP routes exposed at your ingress. Troubleshooting can start with the Core health endpoint, the storefront's public catalog API, and the host and base URL configuration.

For reproducible bugs, use the [public issue tracker](https://github.com/msrv-1sell/1sell-storefront/issues) with versions, steps and synthetic examples. Keep credentials, cookies, buyer details and sensitive security findings out of public reports.

## License and scope

The software in this repository is available under the [MIT license](LICENSE). You can run and adapt it on your own infrastructure with Core. A managed SaaS service, commercial plans, and access to third-party providers depend on separate arrangements and configuration.
