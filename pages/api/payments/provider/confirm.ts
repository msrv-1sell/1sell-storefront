import { sendProxyResponse } from '../../../../lib/server/proxy-response'
import type { NextApiRequest, NextApiResponse } from "next";

type ProviderConfirmPayload = Record<string, unknown> & {
  status?: string;
  error?: string;
  error_code?: string;
  error_message?: string;
};

// Проксируем подтверждение платежа к Core API: POST /payments/provider/confirm
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  res.setHeader("Cache-Control", "no-store");

  const tokenRaw = req.body?.token;
  const token = tokenRaw != null ? String(tokenRaw) : "";
  if (!token) {
    return res.status(400).json({ error: "token_required", message: "token обязателен" });
  }

  try {
    const base = process.env.CORE_API_BASE_URL || process.env.NEXT_PUBLIC_CORE_API_BASE_URL || "http://localhost:8080/";
    const coreBase = base.endsWith("/") ? base : `${base}/`;
    const url = new URL("payments/provider/confirm", coreBase);
    const upstream = await fetch(url.toString(), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ token }),
    });

    const text = await upstream.text();
    const contentType = upstream.headers.get("content-type") || "application/json";
    res.setHeader("content-type", contentType);

    if (!upstream.ok) {
      return sendProxyResponse(res, upstream.status, text);
    }

    let data: ProviderConfirmPayload | null = null;
    if (text) {
      try {
        data = JSON.parse(text) as ProviderConfirmPayload;
      } catch {
        // Если провайдер прислал невалидный JSON, возвращаем ответ как есть.
        return res.status(502).json({ error: "upstream_failed" });
      }
    }

    const status = typeof data?.status === "string" ? data.status : undefined;
    let httpStatus = upstream.status;
    if (status) {
      if (status === "requires_action" || status === "pending" || status === "processing") {
        httpStatus = 202;
      } else if (status === "failed" || status === "canceled" || status === "cancelled" || status === "declined") {
        httpStatus = 400;
      } else {
        httpStatus = 200;
      }
    }

    const payload: ProviderConfirmPayload = { ...(data ?? {}) };
    if (httpStatus >= 400) {
      const errorCode = payload.error || payload.error_code || "payment_failed";
      payload.error = errorCode;
      if (payload.error_message && !payload.message) {
        payload.message = payload.error_message;
      }
    }

    return res.status(httpStatus).json(payload);
  } catch {
    console.error('payments.provider_confirm.upstream_failed');
    return res.status(502).json({ error: 'upstream_failed' });
  }
}


