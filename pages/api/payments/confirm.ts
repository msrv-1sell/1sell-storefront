import { sendProxyResponse } from '../../../lib/server/proxy-response'
import type { NextApiRequest, NextApiResponse } from "next";

// Proxy to Core API: POST /payments/confirm
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }
  res.setHeader("Cache-Control", "no-store");
  try {
    const base = process.env.CORE_API_BASE_URL || process.env.NEXT_PUBLIC_CORE_API_BASE_URL || "http://localhost:8080/";
    const coreBase = base.endsWith("/") ? base : base + "/";
    const url = new URL("payments/confirm", coreBase);
    const upstream = await fetch(url.toString(), {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(req.body || {}),
    });
    const text = await upstream.text();
    if (upstream.status >= 400) return sendProxyResponse(res, upstream.status, text)
    res.status(upstream.status);
    res.setHeader("content-type", upstream.headers.get("content-type") || "application/json");
    res.send(text);
  } catch {
    console.error('payments.confirm.upstream_failed');
    res.status(502).json({ error: 'upstream_failed' });
  }
}


