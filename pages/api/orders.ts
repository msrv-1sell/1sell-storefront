import { legacyBindingHeader, legacyCheckoutBindingAvailable } from '../../lib/server/on-prem-guest-result'
import { sendProxyResponse } from '../../lib/server/proxy-response'
import { onPremCheckoutConnection, submitOnPremCheckout } from '../../lib/server/on-prem-checkout'
import { guestOrderSessionHeader, readGuestOrderSession, saveGuestOrderSession, validOrderId } from '../../lib/server/guest-order-session'
import { withStore } from '../../lib/server/store-api'
import { acceptsTerms, storeSaleTerms } from "../../lib/server/sale-terms";
import { legalMode } from "../../lib/server/store-legal";
import { isInsufficientStockResponse, isQuoteAddressChangedResponse, isQuotePriceChangedResponse, quoteAddressChanged, quotePriceChanged } from '../../lib/checkout-errors'

export default withStore(async (req, res, store) => {
  const onPremCheckout = onPremCheckoutConnection(store);
  const legacyBinding = req.headers[legacyBindingHeader] === '1';
  if (legacyBinding && (store.hostname || onPremCheckout !== undefined || req.method !== 'POST')) {
    return res.status(409).json({ error: 'order_checkout_changed' });
  }
  if (onPremCheckout !== undefined) {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).end();
    }
    if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end();
    if (!onPremCheckout) return res.status(503).json({ error: 'order_checkout_unavailable' });
  }
  const policy = req.method === "POST" ? await storeSaleTerms(store) : null;
  if (req.method === "POST" && legalMode() !== "pilot" && !policy?.terms) {
    return res.status(403).json({ error: "store_legal_unavailable" });
  }
  const base = store.coreBase(policy?.required || legacyBinding ? "http://localhost:8080/api/v1/" : "http://localhost:8080/", !legacyBinding);
  const coreBase = base.endsWith("/") ? base : base + "/";
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (store.hostname && req.headers.authorization) headers.authorization = req.headers.authorization;
  const protectedCarrierOrder = req.method === "POST" && req.body && (
    (store.hostname && req.body.fulfillment_method === 'carrier' && typeof req.body.shipping_quote_id === 'string') ||
    ["recipient_name", "recipient_phone", "recipient_address"].some(field => Object.prototype.hasOwnProperty.call(req.body, field))
  );
  let body = req.body;
  if (req.method === "POST") {
    const { sale_terms_acceptance: acceptance, payment_method, payment_settings_version, ...order } = req.body || {};
    body = onPremCheckout ? { ...order, payment_method, payment_settings_version } : order;
    if (typeof order.id === "string" && order.id && order.id.length <= 64) {
      headers["idempotency-key"] = order.id;
    }
    if (legacyBinding) {
      if (req.headers['x-requested-with'] !== 'storefront') return res.status(403).end();
      if (!(await legacyCheckoutBindingAvailable(store, order.id))) {
        return res.status(409).json({ error: 'order_checkout_changed' });
      }
      const { id, ...generated } = body;
      body = generated;
      if (req.headers.authorization) headers.authorization = req.headers.authorization;
      else if (!readGuestOrderSession(req, store, id)) {
        return res.status(403).json({ error: 'order_guest_session_required' });
      }
    }
    if ((store.hostname || legacyBinding) && !req.headers.authorization && validOrderId(order.id)) {
      const session = readGuestOrderSession(req, store, order.id);
      if (session) headers[guestOrderSessionHeader] = session;
    }
    if (req.method === "POST" && legalMode() === "required" && store.hostname &&
        !req.headers.authorization && !headers[guestOrderSessionHeader]) {
      return res.status(403).json({ error: "order_guest_session_required" });
    }
    if (policy?.required) {
      res.setHeader("Cache-Control", "no-store");
      const version = acceptance?.version;
      const managed = policy.terms?.shipping && typeof version === "string" && version.length > 0 && version.length <= 100 &&
        (acceptance.tenantId === undefined || acceptance.tenantId === policy.terms.tenantId);
      if ((!managed && !acceptsTerms(policy.terms, acceptance)) || typeof order.id !== "string" || !order.id || order.id.length > 64) {
        return res.status(409).json({ error: "Подтвердите действующую версию условий продажи" });
      }
      // Core can validate the original acceptance when this request replays an existing order.
      body = { ...body, sale_terms_acceptance: { version } };
      if (!store.hostname) headers["x-tenant-id"] = store.tenantId;
      if (req.headers.authorization) headers.authorization = req.headers.authorization;
    }
  }
  if (onPremCheckout) return submitOnPremCheckout(req, res, store, onPremCheckout, body);
  try {
    const url = new URL("orders", coreBase);
    const upstream = await store.fetchCore(url.toString(), {
      method: req.method, cache: 'no-store', redirect: 'error',
      headers,
      body: req.method === "POST" ? JSON.stringify(body || {}) : undefined,
    });
    if (protectedCarrierOrder && !upstream.ok) {
      const failure = [409, 422].includes(upstream.status) ? await upstream.json().catch(() => null) : null;
      const error = isInsufficientStockResponse(failure) ? 'insufficient_stock'
        : upstream.status === 409 && isQuotePriceChangedResponse(failure) ? quotePriceChanged
        : upstream.status === 409 && isQuoteAddressChangedResponse(failure) ? quoteAddressChanged : 'order_create_rejected';
      return res.status(upstream.status).json({ error });
    }
    const text = await upstream.text();
    if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, text)
    if (req.method === 'POST' && upstream.ok) {
      const { id, status, channel, total, currency, created_at } = JSON.parse(text);
      if (!validOrderId(id)) return res.status(502).json({ error: 'order_create_unavailable' });
      if (store.hostname || legacyBinding) {
        const guestSession = upstream.headers.get(guestOrderSessionHeader);
        if (req.headers.authorization) saveGuestOrderSession(res, store, id, null);
        else if (guestSession && (!legacyBinding || guestSession === headers[guestOrderSessionHeader])) {
          saveGuestOrderSession(res, store, id, guestSession);
        }
      }
      const acceptedVersion = upstream.headers.get('X-Sale-Terms-Version');
      if (acceptedVersion) res.setHeader('X-Sale-Terms-Version', acceptedVersion);
      return res.status(upstream.status).json({ id, status, channel, total, currency, created_at });
    }
    res.status(upstream.status);
    res.setHeader("content-type", upstream.headers.get("content-type") || "application/json");
    const acceptedVersion = upstream.headers.get("X-Sale-Terms-Version");
    if (upstream.ok && acceptedVersion) res.setHeader("X-Sale-Terms-Version", acceptedVersion);
    const watermark = upstream.headers.get("x-next-updated-since");
    if (watermark) res.setHeader("x-next-updated-since", watermark);
    res.send(text);
  } catch {
    console.error('orders.upstream_failed');
    if (protectedCarrierOrder) return res.status(502).json({ error: "order_create_unavailable" });
    res.status(502).json({ error: 'upstream_failed' });
  }
}, { buyerSession: true })
