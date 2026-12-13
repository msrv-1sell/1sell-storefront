import type { NextApiRequest, NextApiResponse } from "next";
import { forwardWebVitalToSentry, initSentry } from "../../../lib/monitoring";
import { persistWebVital } from "../../../lib/server/metrics-store";

export const config = {
  api: { bodyParser: { sizeLimit: "2kb" } },
};

function isMetricText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength && value.trim().length > 0;
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  const payload = req.body;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return res.status(400).json({ error: "Некорректное тело запроса" });
  }

  const { name, value, id, label, ts } = payload as {
    name?: unknown;
    value?: unknown;
    id?: unknown;
    label?: unknown;
    ts?: unknown;
  };

  if (!isMetricText(name, 64) || !isMetricText(id, 128) || !isNonNegativeNumber(value) ||
      (label !== undefined && (typeof label !== "string" || label.length > 32)) ||
      (ts !== undefined && !isNonNegativeNumber(ts))) {
    return res.status(400).json({ error: "Некорректные поля метрики" });
  }

  const metric = { name, value, id, label, ts: ts ?? Date.now() };

  try {
    persistWebVital(metric);
    initSentry();
    forwardWebVitalToSentry(metric);
    return res.status(202).json({ status: "accepted" });
  } catch (error) {
    console.error("Не удалось сохранить web-vital", error);
    return res.status(500).json({ error: "Не удалось обработать метрику" });
  }
}

