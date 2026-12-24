import argparse
from pathlib import Path
import subprocess
import tarfile
import tempfile
from urllib.parse import unquote, urlsplit

import yaml


VERSION = "0.1.47"
MEMBER = "contracts/http/core.openapi.yaml"
ROOT = Path(__file__).resolve().parents[1]
GENERATED = ROOT / "lib/generated/core.d.ts"
SELLER = "/seller/shops/{tenant_id}"
SELLER_PROVIDERS = SELLER + "/checkout-providers"
SELLER_PROVIDER = SELLER_PROVIDERS + "/{provider}"
SELLER_SHIPMENT = SELLER + "/orders/shipment"
STOREFRONT_CATALOG = SELLER + "/appearance/storefronts"
SELLER_HOSTING = SELLER + "/hosting"
PACK_RECEIPT = "/internal/v1/billing/tenants/{tenant_id}/ai-pack-invoices/{invoice_id}/receipt"
RETRIES = SELLER + "/assistant/sync-retries"
MARKETPLACE_CHANNELS = {"ozon", "ozon-sandbox", "wildberries", "wildberries-sandbox",
                        "yandex-market", "yandex-market-test"}
OPERATIONS = {
    "/agent-checkout/grants": ("post",),
    "/agent-checkout/grants/{grant_id}/revoke": ("post",),
    "/agent-checkout/quotes/{quote_id}": ("get",),
    "/agent-checkout/quotes/{quote_id}/confirm": ("post",),
    "/agent-checkout/quotes/{quote_id}/purchase": ("get", "post"),
    "/account/orders": ("get",),
    "/checkout/providers": ("get",),
    "/meta/appearance": ("get",),
    STOREFRONT_CATALOG: ("get",),
    "/checkout/shipping/quote": ("post",),
    "/orders": ("post",),
    "/integrations/orders": ("get",),
    "/orders/export": ("get",),
    "/orders/{order_id}": ("get",),
    "/guest-orders/{order_id}": ("get",),
    "/orders/{order_id}/cancel": ("post",),
    "/orders/{order_id}/checkout/payment": ("get", "post"),
    "/orders/statuses:batch": ("patch",),
    "/orders/marketplace-statuses:batch": ("patch",),
    "/payments/intents/{id}": ("post",),
    "/payments/refunds": ("post",),
    "/payments/refunds/{id}": ("get",),
    "/cart": ("get", "delete"),
    SELLER + "/orders/detail": ("get",),
    SELLER_PROVIDERS: ("get",),
    SELLER_PROVIDER: ("get", "put"),
    SELLER_PROVIDER + "/check": ("post",),
    SELLER_PROVIDER + "/disable": ("post",),
    SELLER_SHIPMENT: ("get", "post"),
    SELLER_SHIPMENT + "/sync": ("post",),
    SELLER_SHIPMENT + "/cancel": ("post",),
    SELLER_SHIPMENT + "/label": ("get", "post"),
    SELLER + "/synchronizations/detail": ("get",),
    SELLER + "/assistant/report/sync": ("post",),
    SELLER + "/payment-discrepancies": ("get",),
    SELLER_HOSTING: ("get",),
    SELLER_HOSTING + "/invoices": ("post",),
    SELLER_HOSTING + "/ai-pack-invoices": ("post",),
    PACK_RECEIPT: ("post",),
    RETRIES: ("get",),
    RETRIES + "/preview": ("post",),
    RETRIES + "/{id}/confirm": ("post",),
    "/internal/v1/billing/tenants/{tenant_id}/ai-usage": ("get",),
}


def unpack_contract(path: Path, directory: Path) -> Path:
    with tarfile.open(path, "r:gz") as archive:
        members = {member.name: member for member in archive.getmembers() if member.isfile()}
        prefix = "contracts/" if MEMBER in members else ""
        entry = "http/core.openapi.yaml"
        if prefix + entry not in members:
            raise ValueError(f"{path} lacks {MEMBER}")
        for name, member in members.items():
            relative = Path(name.removeprefix(prefix))
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError(f"Invalid archive member {name}")
            if not name.startswith(prefix) or relative.parts[:1] not in (("http",), ("schemas",)):
                continue
            target = directory / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as source:
                target.write_bytes(source.read())
    return directory / entry


def references(value):
    if isinstance(value, dict):
        if "$ref" in value:
            yield value["$ref"]
        for item in value.values():
            yield from references(item)
    if isinstance(value, list):
        for item in value:
            yield from references(item)


def json_pointer(document, fragment):
    if not fragment:
        return document
    if not fragment.startswith("/"):
        raise ValueError(f"Expected a JSON pointer, got {fragment!r}")
    for token in fragment[1:].split("/"):
        key = token.replace("~1", "/").replace("~0", "~")
        document = document[int(key)] if isinstance(document, list) else document[key]
    return document


def validate_references(source, document):
    root = source.parent.parent if source.parent.name == "http" else source.parent
    documents = {source: document}
    pending = [source]
    while pending:
        path = pending.pop()
        for reference in references(documents[path]):
            uri = urlsplit(reference)
            relative = Path(unquote(uri.path))
            target = (path.parent / relative).resolve() if uri.path else path
            if (uri.scheme or uri.netloc or uri.query or relative.is_absolute()
                    or not target.is_relative_to(root) or not target.is_file()):
                raise ValueError(f"Non-local or missing reference {reference!r} in {path}")
            if target not in documents:
                documents[target] = yaml.safe_load(target.read_bytes())
                pending.append(target)
            try:
                json_pointer(documents[target], unquote(uri.fragment))
            except (KeyError, IndexError, TypeError, ValueError) as error:
                raise ValueError(f"Invalid reference {reference!r} in {path}") from error
    return len(documents)


def expect(condition, message):
    if not condition:
        raise ValueError(message)


def constraints(node, label, **expected):
    for key, value in expected.items():
        expect(node.get(key) == value, f"{label} requires {key}={value!r}")


def responses(operation, label, *statuses):
    for status in statuses:
        expect(status in operation.get("responses", {}), f"{label} must describe HTTP {status}")
    return operation["responses"]


def json_schema(container):
    return container["content"]["application/json"]["schema"]


def validate_operations(document):
    paths = document["paths"]
    for route, methods in OPERATIONS.items():
        for method in methods:
            expect(method in paths.get(route, {}), f"Missing operation {method.upper()} {route}")

    def internal(schema):
        ref = schema.get("$ref")
        return json_pointer(document, ref[1:]) if ref and ref.startswith("#") else schema

    def parts(schema):
        value = internal(schema)
        yield value
        for part in value.get("allOf", []):
            yield from parts(part)

    def response(path, method="get", status="200"):
        target = responses(paths[path][method], f"{method.upper()} {path}", status)[status]
        return json_schema(internal(target))

    def schema_fields(schema):
        fields = {}
        required = set()
        for part in parts(schema):
            fields.update(part.get("properties", {}))
            required.update(part.get("required", []))
        return fields, required

    def parameters(path, method, location):
        items = paths[path].get("parameters", []) + paths[path][method].get("parameters", [])
        return {detail["name"]: detail for item in items if (detail := internal(item)).get("in") == location}

    layout_values = ["standard", "editorial"]
    public_appearance_path = "/meta/appearance"
    constraints(paths[public_appearance_path]["get"], "Public appearance", security=[])
    appearance, required = schema_fields(response(public_appearance_path))
    expect(set(appearance) == required == {"version", "settings", "layout"}, "Invalid public appearance shape")
    constraints(appearance["layout"], "Published layout", type="string", enum=layout_values)
    constraints(appearance["version"], "Appearance revision", type="string", nullable=True)
    settings_model = internal(appearance["settings"])
    constraints(settings_model, "Appearance settings", type="object", nullable=True)
    settings, required = schema_fields(settings_model)
    expect("layout" not in settings, "Layout must be derived by Core outside the appearance settings")
    template = {"storefront_id", "storefront_version"}
    expect(template <= settings.keys() and template.isdisjoint(required), "Legacy settings must allow no template pair")
    for field in template:
        constraints(settings[field], field, type="string", nullable=True)

    catalog_operation = paths[STOREFRONT_CATALOG]["get"]
    constraints(catalog_operation, "Seller storefront catalog", security=[{"buyerBearer": []}])
    responses(catalog_operation, "Seller storefront catalog", "200", "401", "403", "503")
    catalog_model = internal(response(STOREFRONT_CATALOG))
    constraints(catalog_model, "Storefront catalog", additionalProperties=False)
    catalog, required = schema_fields(catalog_model)
    expect(set(catalog) == required == {"schema_version", "items"}, "Invalid storefront catalog shape")
    constraints(catalog["schema_version"], "Storefront catalog version", type="integer", enum=[1])
    card_model = internal(catalog["items"]["items"])
    constraints(card_model, "Storefront card", additionalProperties=False)
    card, required = schema_fields(card_model)
    expect(required == {
        "id", "version", "publisher", "name", "description", "countries", "languages", "license",
        "kind", "distribution", "compatibility", "preset",
    }, "Invalid storefront card shape")
    expect(set(card) == required | {"selectable"}, "Storefront selectable must be optional")
    constraints(card["selectable"], "Storefront selectable", type="boolean")
    expect(not card["selectable"].get("nullable"), "Storefront selectable cannot be null")
    constraints(card["kind"], "Storefront kind", enum=["template", "standalone"])
    constraints(card["distribution"], "Storefront distribution", enum=["builtin", "community", "commercial"])
    constraints(card["preset"], "Storefront preset", nullable=True, additionalProperties=False)
    preset, required = schema_fields(card["preset"])
    expect(set(preset) == required == {"theme", "accent", "layout"}, "Invalid storefront preset shape")
    constraints(preset["layout"], "Preset layout", type="string", enum=layout_values)

    providers_path = "/checkout/providers"
    quote_path = "/checkout/shipping/quote"
    seller_providers_path = SELLER_PROVIDERS
    for path, method in ((providers_path, "get"), (quote_path, "post"), (seller_providers_path, "get")):
        operation = paths[path][method]
        security = [{"buyerBearer": []}] if path == seller_providers_path else []
        constraints(operation, f"{method.upper()} {path}", security=security)
        success = responses(operation, path, "200")["200"]
        constraints(success["headers"]["Cache-Control"]["schema"], f"{path} Cache-Control", enum=["no-store"])

    def exact_fields(schema, label, *names, optional=()):
        fields, required = schema_fields(schema)
        expect(required == set(names) and set(fields) == required | set(optional), f"{label} public fields changed")
        constraints(internal(schema), label, additionalProperties=False)
        return fields

    public = exact_fields(response(providers_path), "Checkout providers", "payment", "shipping")
    constraints(public["payment"], "Checkout payment", nullable=True, enum=["yookassa-test", None])
    carrier = exact_fields(public["shipping"]["items"], "Checkout carrier", "id", "cities",
                           optional=("delivery_mode",))
    constraints(carrier["id"], "Checkout carrier id", enum=["cdek"])
    delivery_modes = ["pickup_point", "door"]
    constraints(carrier["delivery_mode"], "Checkout carrier delivery mode", type="string", enum=delivery_modes)
    city = exact_fields(carrier["cities"]["items"], "Checkout city", "code", "name")
    constraints(city["code"], "Checkout city code", type="integer", minimum=1)
    constraints(city["name"], "Checkout city name", type="string")

    quote_operation = paths[quote_path]["post"]
    responses(quote_operation, quote_path, "200", "422", "429", "503")
    quote_body = exact_fields(json_schema(quote_operation["requestBody"]),
                              "Quote request", "provider", "city_code", "items")
    constraints(quote_body["provider"], "Quote provider", enum=["cdek"])
    constraints(quote_body["city_code"], "Quote city", type="integer", minimum=1)
    constraints(quote_body["items"], "Quote items", minItems=1, maxItems=100)
    item = exact_fields(quote_body["items"]["items"], "Quote item", "offer_id", "qty")
    constraints(item["offer_id"], "Quote offer", type="string", minLength=1, maxLength=64)
    constraints(item["qty"], "Quote quantity", type="number", multipleOf=1, minimum=1, maximum=100)
    quote = exact_fields(response(quote_path, "post"), "Quote response",
                         "provider", "quote_id", "expires_at", "fee", "currency", "min_days", "max_days", "points",
                         optional=("delivery_mode",))
    constraints(quote["provider"], "Quote response provider", enum=["cdek"])
    constraints(quote["delivery_mode"], "Quote delivery mode", type="string", enum=delivery_modes)
    constraints(quote["quote_id"], "Quote ID", type="string")
    constraints(quote["currency"], "Quote currency", enum=["RUB"])
    constraints(quote["fee"], "Quote fee", type="string", pattern=r"^[0-9]+\.[0-9]{2}$")
    constraints(quote["expires_at"], "Quote expiry", type="string", format="date-time")
    for days in ("min_days", "max_days"):
        constraints(quote[days], f"Quote {days}", type="integer", minimum=0)
    point = exact_fields(quote["points"]["items"], "Quote pickup point", "code", "address")
    expect(quote["points"].get("minItems", 0) == 0, "Door quotes must support an empty array of pickup points")
    constraints(point["code"], "Pickup code", type="string", minLength=1, maxLength=64)
    constraints(point["address"], "Pickup address", type="string", minLength=1, maxLength=512)

    order_operation = paths["/orders"]["post"]
    responses(order_operation, "Create order", "201", "409", "422")
    order_fields, required = schema_fields(json_schema(order_operation["requestBody"]))
    expect(required == {"items"}, "Carrier fields must stay optional for other fulfillment methods")
    expect({"shipping", "shipping_address_id", "shipping_quote_id", "pickup_point_code"} <= order_fields.keys(),
           "Existing addresses and carrier pickup fields must coexist")
    constraints(order_fields["fulfillment_method"], "Order fulfillment", enum=["delivery", "pickup", "carrier"])
    constraints(order_fields["shipping_quote_id"], "Order quote ID", type="string", minLength=1)
    constraints(order_fields["pickup_point_code"], "Order pickup code", type="string", minLength=1, maxLength=64)
    for field in ("recipient_name", "recipient_address"):
        constraints(order_fields[field], f"Order {field}", type="string", minLength=1, maxLength=255, writeOnly=True)
    constraints(order_fields["recipient_phone"], "Order recipient phone", type="string",
                pattern=r"^\+[1-9][0-9]{7,14}$", writeOnly=True)
    seller_checkout = exact_fields(response(seller_providers_path), "Seller providers", "providers")
    provider = exact_fields(seller_checkout["providers"]["items"], "Seller provider", "id", "status")
    constraints(provider["id"], "Seller provider id", enum=["yookassa", "cdek"])
    constraints(provider["status"], "Seller provider status", enum=["disabled", "test", "misconfigured"])
    responses(paths[seller_providers_path]["get"], seller_providers_path, "401", "403")

    seller_get = internal(response(SELLER_PROVIDER))
    for path, method in ((SELLER_PROVIDER, "get"), (SELLER_PROVIDER, "put"),
                         (SELLER_PROVIDER + "/check", "post"), (SELLER_PROVIDER + "/disable", "post")):
        operation = paths[path][method]
        label = f"{method.upper()} {path}"
        constraints(operation, label, security=[{"buyerBearer": []}])
        success = internal(responses(operation, label, "200", "401", "403", "422")["200"])
        constraints(success["headers"]["Cache-Control"]["schema"], f"{label} Cache-Control", enum=["no-store"])
        provider_parameter = parameters(path, method, "path")["provider"]
        constraints(provider_parameter, label, required=True)
        constraints(provider_parameter["schema"], label, enum=["yookassa", "cdek"])
        if method != "get":
            responses(operation, label, "409", "503")

    fields, required = schema_fields(seller_get)
    expect(set(fields) == required == {"provider", "status", "source", "version", "can_manage", "settings"},
           "Seller provider response must contain only public settings and state")
    constraints(fields["provider"], "Seller provider", enum=["yookassa", "cdek"])
    constraints(fields["status"], "Seller provider status", enum=["disabled", "test", "misconfigured"])
    constraints(fields["source"], "Seller provider source", enum=["none", "operator", "seller"])
    constraints(fields["can_manage"], "Seller provider can_manage", type="boolean")
    version = {"type": "string", "nullable": True, "format": "uuid"}
    constraints(fields["version"], "Seller provider version", **version)
    constraints(fields["settings"], "Seller provider settings", nullable=True)
    settings_variants = fields["settings"]["anyOf"]
    expect(len(settings_variants) == 3, "Seller settings must describe both providers and null")
    cdek_settings = exact_fields(settings_variants[1], "CDEK public settings",
                                 "origin_city_code", "tariff_code", "cities", "packages",
                                 optional=("shipment_point", "origin_address"))
    constraints(cdek_settings["tariff_code"], "CDEK tariff", type="integer", enum=[136, 137, 138, 139])
    constraints(cdek_settings["shipment_point"], "CDEK origin point", type="string", pattern=r"^[a-zA-Z0-9_-]{1,64}$")
    constraints(cdek_settings["origin_address"], "CDEK origin address", type="string", minLength=1, maxLength=255)
    yookassa_fields, yookassa_required = schema_fields(settings_variants[0])
    expect(set(yookassa_fields) == {"shop_id", "receipt"} and yookassa_required == {"shop_id"},
           "YooKassa settings must leave return URL and credentials under server control")
    constraints(settings_variants[2], "Disabled seller settings", enum=[None])

    put = paths[SELLER_PROVIDER]["put"]["requestBody"]
    check = paths[SELLER_PROVIDER + "/check"]["post"]["requestBody"]
    disable = paths[SELLER_PROVIDER + "/disable"]["post"]["requestBody"]
    expect(put.get("required") is True and disable.get("required") is True and not check.get("required"),
           "PUT and disable require a body, check supports the saved profile without a body")
    write = internal(json_schema(put))
    expect(write == internal(json_schema(check)), "PUT and check must accept the same provider settings")
    expect(len(write["oneOf"]) == 2, "Seller provider write requires both provider shapes")
    for variant, settings, credentials in zip(write["oneOf"], settings_variants,
                                              (("secret_key",), ("client_id", "client_secret"))):
        body = exact_fields(variant, "Seller provider write", "expected_version", "settings", "credentials")
        constraints(body["expected_version"], "Seller provider expected_version", **version)
        expect(internal(body["settings"]) == internal(settings), "Provider settings must agree on reads and writes")
        secrets = exact_fields(body["credentials"], "Provider write credentials", *credentials)
        for secret in secrets.values():
            constraints(secret, "Provider credentials", type="string", writeOnly=True)
    body = exact_fields(json_schema(disable), "Seller provider disable", "expected_version")
    constraints(body["expected_version"], "Seller provider disable version", **version)

    expect(seller_get == internal(response(SELLER_PROVIDER, "put"))
           == internal(response(SELLER_PROVIDER + "/disable", "post")), "Provider changes must return current settings")
    check_fields, check_required = schema_fields(response(SELLER_PROVIDER + "/check", "post"))
    expect(set(check_fields) == check_required == set(fields) | {"check"},
           "Provider check must include the settings and a safe result")
    result = exact_fields(check_fields["check"], "Provider check result", "status")
    constraints(result["status"], "Provider check status", enum=["verified", "format_only", "rejected", "unavailable"])

    shipping = internal(response(SELLER + "/orders/detail"))["properties"]["shipping"]["properties"]
    constraints(shipping["method"], "Seller shipping", enum=["delivery", "pickup", "carrier", None])
    constraints(shipping["provider"], "Seller shipping provider", enum=["cdek"])
    expect({"address", "fee", "pickup_point_code"} <= shipping.keys(), "Carrier detail fields are missing")
    constraints(shipping["pickup_point_code"], "Seller pickup point for door", nullable=True)

    label_path = SELLER_SHIPMENT + "/label"
    for path in (SELLER_SHIPMENT, SELLER_SHIPMENT + "/sync", SELLER_SHIPMENT + "/cancel", label_path):
        for method in OPERATIONS[path]:
            operation = paths[path][method]
            label = f"{method.upper()} {path}"
            constraints(operation, label, security=[{"bearerAuth": []}])
            constraints(parameters(path, method, "query")["order_id"], label, required=True)
            responses(operation, label, "401", "403", "404", "422")
            expect("requestBody" not in operation, f"{label} takes only the order selector")
    for path, method in ((SELLER_SHIPMENT, "get"), (SELLER_SHIPMENT, "post"),
                         (SELLER_SHIPMENT + "/sync", "post"), (SELLER_SHIPMENT + "/cancel", "post")):
        shipment = exact_fields(response(path, method), "Shipment snapshot",
                                "status", "cdek_number", "cancel_requested", "label_requested",
                                optional=("refund_review_required",))
        constraints(shipment["cdek_number"], "CDEK number", type="string", nullable=True)
        constraints(shipment["refund_review_required"], "Shipment refund flag", type="boolean")
    for method in ("get", "post"):
        pending = responses(paths[label_path][method], label_path, "202")["202"]
        constraints(pending["headers"]["Retry-After"]["schema"], "Label retry time", type="integer", minimum=1)
    pdf = responses(paths[label_path]["get"], label_path, "200")["200"]
    constraints(pdf["content"]["application/pdf"]["schema"], "Label PDF", type="string", format="binary")
    constraints(pdf["headers"]["Cache-Control"]["schema"], "Label cache header", example="private, no-store")

    integrations = "/integrations/orders"
    operation = paths[integrations]["get"]
    expect(operation.get("security") == [{"bearerAuth": []}], f"GET {integrations} requires Bearer authentication")
    success = responses(operation, f"GET {integrations}", "200", "400", "401", "403", "422", "503")["200"]
    constraints(internal(success["headers"]["Cache-Control"])["schema"], "IntegrationOrders cache header", type="string")
    query = parameters(integrations, "get", "query")
    expect(set(query) == {"updated_since", "limit", "cursor"}, f"GET {integrations} has unexpected parameters")
    constraints(query["updated_since"]["schema"], f"{integrations} updated_since", type="string", format="date-time")
    constraints(query["limit"]["schema"], f"{integrations} limit", type="integer", minimum=1, maximum=1000, default=100)
    constraints(query["cursor"]["schema"], f"{integrations} cursor", type="string", maxLength=1024)
    page = internal(response(integrations))
    constraints(page, "IntegrationOrdersPage", type="object", additionalProperties=False)
    expect(set(page["required"]) == set(page["properties"]) == {"orders", "next_cursor", "watermark"},
           "IntegrationOrdersPage must describe orders, cursor and watermark")
    page_fields = page["properties"]
    constraints(page_fields["next_cursor"], "IntegrationOrdersPage.next_cursor", type="string", nullable=True, maxLength=1024)
    constraints(page_fields["watermark"], "IntegrationOrdersPage.watermark", type="string", format="date-time")
    constraints(page_fields["orders"], "IntegrationOrdersPage.orders", type="array", maxItems=1000)
    order = internal(page_fields["orders"]["items"])
    item = internal(order["properties"]["items"]["items"])
    for label, model, names in (
        ("IntegrationOrder", order, {"id", "updated_at", "status", "channel", "total", "currency", "items"}),
        ("IntegrationOrderItem", item, {"offer_id", "qty", "price"}),
    ):
        constraints(model, label, type="object", additionalProperties=False)
        optional = {"shipping_fee"} if model is order else set()
        expect(set(model["required"]) == names and set(model["properties"]) == names | optional,
               f"{label} has unexpected fields")
    money = r"^-?[0-9]+\.[0-9]{2}$"
    constraints(order["properties"]["updated_at"], "IntegrationOrder.updated_at", type="string", format="date-time")
    constraints(order["properties"]["total"], "IntegrationOrder.total", type="string", nullable=True, pattern=money)
    constraints(order["properties"]["shipping_fee"], "IntegrationOrder.shipping_fee", type="string", nullable=True,
                pattern=r"^[0-9]+\.[0-9]{2}$")
    constraints(order["properties"]["currency"], "IntegrationOrder.currency", type="string", nullable=True,
                pattern=r"^[A-Z]{3}$")
    constraints(item["properties"]["price"], "IntegrationOrderItem.price", type="string", nullable=True, pattern=money)
    constraints(item["properties"]["qty"], "IntegrationOrderItem.qty", type="string", pattern=r"^-?[0-9]+\.[0-9]{3}$")

    batch = "/orders/statuses:batch"
    expect("post" not in paths[batch], f"{batch} must describe the implemented PATCH method")
    responses(paths[batch]["patch"], f"PATCH {batch}", "200", "422")
    updates = json_schema(paths[batch]["patch"]["requestBody"])
    constraints(updates, f"PATCH {batch}", type="array")
    update_fields, update_required = schema_fields(updates["items"])
    expect({"id", "status"} <= update_required, f"PATCH {batch} requires id and status")
    expect("expected_updated_at" not in update_required, "Order update must allow clients without an expected version")
    constraints(update_fields["expected_updated_at"], "Order update expected version", type="string", format="date-time",
                pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?(?:Z|\+00:00)$")
    for name in ("id", "status"):
        constraints(update_fields[name], f"PATCH {batch} {name}", type="string")
    result_fields, result_required = schema_fields(response(batch, "patch"))
    expect({"succeeded", "failed"} <= result_required, f"PATCH {batch} must report both totals")
    for name in ("succeeded", "failed"):
        constraints(result_fields[name], f"PATCH {batch} {name}", type="integer", minimum=0)
    errors = internal(result_fields["errors"])
    constraints(errors, f"PATCH {batch} errors", type="array", nullable=True)
    _, error_required = schema_fields(errors["items"])
    expect({"index", "code", "message"} <= error_required, f"PATCH {batch} must describe indexed errors")

    purchase = "/agent-checkout/quotes/{quote_id}/purchase"
    payment = "/orders/{order_id}/checkout/payment"
    guest_order = "/guest-orders/{order_id}"
    responses(paths[guest_order]["get"], guest_order, "200", "401", "403", "404", "422", "429")
    token = parameters(guest_order, "get", "query")["token"]
    constraints(token, "Guest order token", required=True)
    constraints(token["schema"], "Guest order token", type="string")
    for path in ("/orders/{order_id}", guest_order, payment):
        headers = paths[path]["get"]["responses"]["200"]["headers"]
        constraints(internal(headers["X-Sale-Terms-Version"])["schema"], path, type="string")
        constraints(internal(headers["Cache-Control"])["schema"], path, type="string", enum=["private, no-store"])

    for path, method in ((payment, "get"), (payment, "post"), (purchase, "get"), (purchase, "post"),
                         ("/orders/{order_id}", "get"), (SELLER + "/orders/detail", "get")):
        label = f"{method.upper()} {path} refund_summary"
        fields, required = schema_fields(response(path, method))
        expect("refund_summary" in fields and "refund_summary" not in required, f"{label} must be optional")
        summary = internal(fields["refund_summary"])
        constraints(summary, label, type="object", nullable=True)
        expect(set(summary["required"]) == {"currency", "refunded_amount", "pending_amount"},
               f"{label} has an unexpected set of required fields")
        for name in summary["required"]:
            constraints(summary["properties"][name], f"{label}.{name}", type="string")

    cart = "/cart"
    etag = responses(paths[cart]["get"], "GET /cart", "200")["200"].get("headers", {}).get("ETag", {})
    constraints(internal(etag).get("schema", {}), "GET /cart ETag", type="string")
    delete = paths[cart]["delete"]
    if_match = parameters(cart, "delete", "header").get("If-Match", {})
    constraints(if_match, "DELETE /cart If-Match", required=True)
    constraints(if_match.get("schema", {}), "DELETE /cart If-Match", type="string")
    empty = responses(delete, "DELETE /cart", "204", "409", "428")["204"]
    expect("content" not in internal(empty) and "requestBody" not in delete, "DELETE /cart must use empty bodies")
    expect("cart_id" not in parameters(cart, "delete", "query"), "DELETE /cart must use the current session")

    detail_path = SELLER + "/synchronizations/detail"
    filters = parameters(detail_path, "get", "query")
    report_path = SELLER + "/assistant/report/sync"
    report = paths[report_path]["post"]
    report_queries = [internal(item) for item in json_schema(report["requestBody"])["oneOf"]]
    detail_queries = [item for item in report_queries if "order_id" in item.get("properties", {})]
    expect(len(detail_queries) == 1, "POST sync must have one detail request schema")
    detail_query = detail_queries[0]
    report_fields = detail_query["properties"]
    selector_names = {"order_id", "sku"}
    for name, length in (("order_id", 64), ("sku", 128)):
        bounds = {"type": "string", "minLength": 1, "maxLength": length, "pattern": r"\S"}
        constraints(filters[name]["schema"], f"GET sync {name}", **bounds)
        constraints(report_fields[name], f"POST sync {name}", **bounds)
        branches = [item for item in detail_query["oneOf"] if item.get("required") == [name]]
        expect(len(branches) == 1, f"POST sync requires an exclusive {name} filter")
        branch = branches[0]
        other, = selector_names - {name}
        constraints(branch["properties"][other], f"POST sync {other} with {name}", nullable=True, enum=[None])
    for label, limit in (("GET sync", filters["limit"]["schema"]), ("POST sync", report_fields["limit"])):
        constraints(limit, label, minimum=1, maximum=20, default=10)
    for label, channel in (("GET sync", filters["channel"]["schema"]), ("POST sync", report_fields["channel"])):
        expect(MARKETPLACE_CHANNELS <= set(internal(channel).get("enum", [])),
               f"{label} must include the supported marketplace channels")
    expect(any(not item.get("required") and selector_names.isdisjoint(item.get("properties", {}))
               for item in report_queries), "POST sync must keep the original summary request")
    detail = internal(response(detail_path))
    report_results = [internal(item) for item in response(report_path, "post")["oneOf"]]
    expect(detail in report_results and any("one_c_configured" in item.get("properties", {}) for item in report_results),
           "POST sync must support both detail and the original summary response")
    constraints(detail["properties"]["detail"], "Sync detail marker", enum=[True])
    observations = detail["properties"]["records"]["items"]
    expect({"order_id", "sku", "channel", "status", "observed_status", "observed_at", "outcome"}
           <= set(observations["required"]), "Sync detail must describe each observation")
    for name in ("sku", "observed_status", "observed_at", "outcome"):
        constraints(observations["properties"][name], f"Sync detail {name}", nullable=True)
    constraints(observations["properties"]["outcome"], "Sync detail outcome", enum=["updated", "unchanged", "stale", None])
    constraints(detail["properties"]["has_more"], "Sync detail has_more", type="boolean")

    discrepancies = SELLER + "/payment-discrepancies"
    expect(not {"post", "put", "patch", "delete"}.intersection(paths[discrepancies]),
           "The payment discrepancy journal must be read-only")
    journal_query = parameters(discrepancies, "get", "query")
    constraints(journal_query["state"]["schema"], "Discrepancy state", enum=["open", "resolved"], default="open")
    constraints(journal_query["limit"]["schema"], "Discrepancy limit", minimum=1, maximum=50, default=20)
    constraints(journal_query["order_id"]["schema"], "Discrepancy order_id", type="string", minLength=1, maxLength=64)
    journal = internal(response(discrepancies))["properties"]
    constraints(journal["has_more"], "Discrepancy has_more", type="boolean")
    entry = journal["records"]["items"]
    expect(set(entry["required"]) == {"order_id", "operation", "reason", "first_seen_at", "last_seen_at", "resolved_at"},
           "Discrepancy response must describe the public journal fields")
    constraints(entry, "Discrepancy record", additionalProperties=False)
    constraints(entry["properties"]["operation"], "Discrepancy operation", enum=["payment", "refund"])
    constraints(entry["properties"]["reason"], "Discrepancy reason", enum=["invalid_response"])
    constraints(entry["properties"]["resolved_at"], "Discrepancy resolved_at", nullable=True, format="date-time")

    preview = RETRIES + "/preview"
    confirm = RETRIES + "/{id}/confirm"
    preview_body = json_schema(paths[preview]["post"]["requestBody"])
    constraints(preview_body, "Retry preview", required=["channel"])
    expect(MARKETPLACE_CHANNELS <= set(internal(preview_body["properties"]["channel"]).get("enum", [])),
           "Retry preview must include the supported marketplace channels")
    confirmation = paths[confirm]["post"]
    responses(confirmation, "Retry confirmation", "200", "403", "404", "409")
    expect("requestBody" not in confirmation, "Retry confirmation must not require a body")
    retry = internal(response(preview, "post"))
    retry_list = internal(response(RETRIES))["properties"]["records"]
    constraints(retry_list, "Retry list", maxItems=20)
    expect(retry == internal(response(confirm, "post")) == internal(retry_list["items"]),
           "Retry preview, confirmation, and list must share the proposal schema")
    constraints(retry["properties"]["state"], "Retry state", enum=["pending", "expired", "stale", "queued"])
    constraints(retry["properties"]["source"], "Retry source", enum=["cabinet", "mcp"])
    constraints(retry["properties"]["confirmed_at"], "Retry confirmed_at", nullable=True, format="date-time")

    hosting, hosting_required = schema_fields(response(SELLER_HOSTING))
    old_hosting_fields = {"pro_quote", "assistant_budget", "ai_usage"}
    expect(old_hosting_fields <= hosting_required, "Hosting summary must keep the original tariff and budget fields")
    additions = {"pro_annual_quote", "assistant_details", "ai_pack_offers", "ai_pack_invoices"}
    expect(additions <= hosting.keys() and additions.isdisjoint(hosting_required),
           "New hosting fields must permit responses from older Core versions")
    expect(internal(hosting["pro_quote"]) == internal(hosting["pro_annual_quote"]),
           "Monthly and annual quotes must have the same shape")
    constraints(internal(hosting["pro_annual_quote"]), "Annual Pro quote", nullable=True)
    details, details_required = schema_fields(hosting["assistant_details"])
    expect(details_required == {
        "included_limit", "included_remaining", "pack_remaining", "reservation_tokens", "estimate_tokens", "estimated_requests",
    }, "Assistant details must separate included tokens, package tokens and request estimates")
    for field in details_required:
        constraints(internal(details[field]), field, type="string", pattern="^[0-9]+$")

    for suffix in ("/invoices", "/ai-pack-invoices"):
        operation = paths[SELLER_HOSTING + suffix]["post"]
        constraints(operation, f"Seller hosting {suffix}", security=[{"buyerBearer": []}])
        responses(operation, suffix, "201", "401", "403", "409", "422")
    pack_path = SELLER_HOSTING + "/ai-pack-invoices"
    pack_request = json_schema(paths[pack_path]["post"]["requestBody"])
    pack_fields, pack_required = schema_fields(pack_request)
    expect(pack_required == {"request_id", "code", "tokens", "amount_kopecks"}, "Pack order must use the exact quote")
    constraints(pack_fields["request_id"], "Pack request id", type="string", format="uuid")
    constraints(pack_fields["tokens"], "Package tokens", type="string")
    constraints(pack_fields["amount_kopecks"], "Package price", type="string")
    pack_invoice = internal(response(pack_path, "post", "201"))
    expect(pack_invoice == internal(hosting["ai_pack_invoices"]["items"]) == internal(response(PACK_RECEIPT, "post")),
           "Pack invoices must have the same shape in hosting, creation and accounting")
    constraints(paths[PACK_RECEIPT]["post"], "Operator receipt", security=[{"billingAdminBearer": []}])
    constraints(pack_invoice["properties"]["status"], "Pack invoice status", enum=["issued", "paid"])
    constraints(pack_invoice["properties"]["paid_at"], "Pack payment date", type="string", format="date-time", nullable=True)

    operator = response("/internal/v1/billing/tenants/{tenant_id}/ai-usage")
    for label, schema in (("Seller hosting", hosting["ai_usage"]), ("Operator AI usage", operator)):
        fields, required = schema_fields(schema)
        for name in ("tokens", "cost_microrubles", "gitsell_credits", "unpriced_events"):
            expect(name in required, f"{label} must include {name}")
            constraints(fields[name], f"{label} {name}", type="string", pattern="^[0-9]+$")


def validate_public_gallery(contract, document):
    paths = document["paths"]
    product_path = "/catalog/products/{id}"
    offers_path = "/catalog/offers"
    product = paths[product_path]["get"]
    offers = paths[offers_path]["get"]
    constraints(product, "Public product detail", security=[])
    constraints(offers, "Public product offers", security=[])
    constraints(json_schema(product["responses"]["200"]), "Product detail model",
                **{"$ref": "#/components/schemas/ProductDetail"})
    constraints(json_schema(offers["responses"]["200"])["items"], "Product offers model",
                **{"$ref": "#/components/schemas/OfferPublic"})

    models = document["components"]["schemas"]
    product_fields = next(part["properties"] for part in models["ProductDetail"]["allOf"] if "properties" in part)
    expect({"description_html", "description_md", "specifications", "images", "gallery"} <= product_fields.keys(),
           "Public detail must keep published descriptions and legacy catalog fields")
    dto_path = (contract.parent / models["OfferPublic"]["$ref"]).resolve()
    offer = yaml.safe_load(dto_path.read_bytes())
    offer_gallery_ref = offer["properties"]["gallery"]["items"]["$ref"]
    product_gallery_ref = product_fields["gallery"]["items"]["$ref"]
    gallery_path = (contract.parent / product_gallery_ref).resolve()
    expect(gallery_path == (dto_path.parent / offer_gallery_ref).resolve(),
           "Product and variant galleries must have the same schema")
    gallery = yaml.safe_load(gallery_path.read_bytes())
    expect(set(gallery["required"]) == {"kind", "url"}, "Public gallery alt must remain optional")
    expect(set(gallery["properties"]) == {"kind", "url", "alt"}, "Unexpected public gallery fields")
    alt = gallery["properties"]["alt"]
    constraints(alt, "Published photo caption", type="string", maxLength=300)

    assistant = SELLER + "/catalog/assistant"
    for suffix, method in (("", "get"), ("/drafts", "post"), ("/drafts/{draft_id}/apply", "post")):
        operation = paths[assistant + suffix][method]
        constraints(operation, f"Seller catalog assistant {suffix}", security=[{"buyerBearer": []}])
        responses(operation, f"Seller catalog assistant {suffix}", "200", "401", "403")


def main() -> None:
    parser = argparse.ArgumentParser(description="Check the storefront's pinned Core OpenAPI contract")
    parser.add_argument("source", nargs="?", type=Path, help="local OpenAPI YAML or contracts .tar.gz")
    args = parser.parse_args()
    source = args.source or ROOT / MEMBER

    with tempfile.TemporaryDirectory() as temporary:
        directory = Path(temporary)
        contract = unpack_contract(source, directory) if source.name.endswith(".tar.gz") else source.resolve()
        document = yaml.safe_load(contract.read_bytes())
        if not isinstance(document, dict):
            raise ValueError(f"Expected an OpenAPI document in {source}")
        if document.get("openapi") != "3.0.3" or document.get("info", {}).get("version") != VERSION:
            raise ValueError(f"Expected Core OpenAPI {VERSION} (OpenAPI 3.0.3) in {source}")
        documents = validate_references(contract, document)
        validate_operations(document)
        validate_public_gallery(contract, document)

        output = directory / "core.d.ts"
        subprocess.run(
            ["node", str(ROOT / "node_modules/openapi-typescript/bin/cli.js"), str(contract),
             "-o", str(output)],
            cwd=ROOT,
            check=True,
        )
        if contract == (ROOT / MEMBER).resolve():
            expect(output.read_bytes() == GENERATED.read_bytes(),
                   "Generated Core types differ. Run npm run gen:types to update the pinned types.")
        print(f"Core OpenAPI {VERSION} verified from {source} ({documents} referenced documents)")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError) as error:
        raise SystemExit(f"Invalid Core contract: {error}") from None
