import { sendProxyResponse } from '../../../../lib/server/proxy-response'
import type { NextApiRequest, NextApiResponse } from "next";

// Проксируем создание платежа к Core API: POST /payments/provider/create
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  res.setHeader("Cache-Control", "no-store");

  const amountRaw = req.body?.amount;
  const returnUrlRaw = req.body?.return_url;
  const amount = typeof amountRaw === "number" ? amountRaw : Number(amountRaw);
  const return_url = returnUrlRaw != null ? String(returnUrlRaw) : undefined;

  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: "invalid_amount", message: "amount должен быть положительным числом" });
  }
  if (!return_url) {
    return res.status(400).json({ error: "invalid_return_url", message: "return_url обязателен" });
  }

  try {
    const base = process.env.CORE_API_BASE_URL || process.env.NEXT_PUBLIC_CORE_API_BASE_URL || "http://localhost:8080/";
    const coreBase = base.endsWith("/") ? base : `${base}/`;
    const url = new URL("payments/provider/create", coreBase);
    const upstream = await fetch(url.toString(), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ amount, return_url }),
    });
    const text = await upstream.text();
    const contentType = upstream.headers.get("content-type") || "application/json";
    res.setHeader("content-type", contentType);
    if (!upstream.ok) {
      return sendProxyResponse(res, upstream.status, text);
    }
    try {
      const data = text ? JSON.parse(text) : null;
      return res.status(upstream.status).json(data);
    } catch {
      // На всякий случай возвращаем как есть, если провайдер прислал не-JSON.
      return res.status(502).json({ error: "upstream_failed" });
    }
  } catch {
    console.error('payments.provider_create.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
}


