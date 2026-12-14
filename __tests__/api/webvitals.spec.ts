import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "../../__mocks__/node-mocks-http";
import type { Mock } from "jest-mock";

jest.mock("@sentry/nextjs", () => ({
  init: jest.fn(),
  captureEvent: jest.fn(),
}));

describe("/api/metrics/webvitals", () => {
  let handler: (req: NextApiRequest, res: NextApiResponse) => Promise<void>;
  let Sentry: { init: Mock; captureEvent: Mock };
  let store: typeof import("../../lib/server/metrics-store");
  const validMetric = { name: "LCP", value: 1234, id: "metric-2", label: "web-vital" };

  beforeEach(async () => {
    jest.resetModules();
    jest.clearAllMocks();
    process.env.NEXT_PUBLIC_APP_ENV = "staging";
    process.env.SENTRY_DSN = "https://example.ingest.sentry.io/server";
    const module = await import("../../pages/api/metrics/webvitals");
    handler = module.default;
    Sentry = require("@sentry/nextjs");
    store = await import("../../lib/server/metrics-store");
    store.resetWebVitalsStorage();
  });

  afterEach(() => {
    store.resetWebVitalsStorage();
    delete process.env.NEXT_PUBLIC_APP_ENV;
    delete process.env.SENTRY_DSN;
  });

  it("сохраняет и пересылает только поля измерения", async () => {
    const ts = 1797148800000;
    const { req, res } = createMocks({
      method: "POST",
      body: { ...validMetric, ts, attribution: { url: "synthetic-extra" }, token: "synthetic-extra" },
    });

    await handler(req, res);

    expect(res._getStatusCode()).toBe(202);
    expect(res._getJSONData()).toEqual({ status: "accepted" });

    expect(store.listPersistedWebVitals()).toEqual([{ ...validMetric, ts }]);
    expect(Sentry.init).toHaveBeenCalled();
    expect(Sentry.captureEvent).toHaveBeenCalledWith({
      message: "web-vital",
      level: "info",
      tags: { name: validMetric.name, id: validMetric.id, label: validMetric.label },
      contexts: { metric: { value: validMetric.value, ts } },
      timestamp: expect.any(Number),
    });
  });

  it("принимает штатные измерения Next и необязательные поля", async () => {
    const metrics = [
      { name: "CLS", value: 0, id: "v5-1797148800000-1585766689417" },
      { name: "Next.js-hydration", value: 2.5, id: "1797148800000-1585766689418", label: "custom" },
      { name: "a".repeat(64), value: 1, id: "b".repeat(128), label: "c".repeat(32) },
    ];
    for (const body of metrics) {
      const { req, res } = createMocks({ method: "POST", body });
      await handler(req, res);
      expect(res._getStatusCode()).toBe(202);
    }

    expect(store.listPersistedWebVitals()).toEqual(
      [
        ...metrics.slice(0, 2).map(metric => ({ ...metric, ts: expect.any(Number) })),
        { name: 'unknown', id: 'unknown', value: 1, ts: expect.any(Number) },
      ],
    );
  });

  it("при переполнении сохраняет только последние измерения в порядке приёма", async () => {
    const metrics = Array.from({ length: store.WEB_VITALS_CAPACITY + 5 }, (_, value) => ({
      ...validMetric,
      id: `metric-${value}`,
      value,
      ts: value,
    }));
    for (const body of metrics) {
      const { req, res } = createMocks({ method: "POST", body });
      await handler(req, res);
      expect(res._getStatusCode()).toBe(202);
    }
    expect(store.listPersistedWebVitals()).toEqual(metrics.slice(5));
  });

  it.each([
    ["пустой запрос", null],
    ["массив", [validMetric]],
    ["необъектное тело", "metric"],
    ["пустое имя", { ...validMetric, name: " " }],
    ["длинное имя", { ...validMetric, name: "a".repeat(65) }],
    ["пустой ID", { ...validMetric, id: "" }],
    ["длинный ID", { ...validMetric, id: "a".repeat(129) }],
    ["длинная метка", { ...validMetric, label: "a".repeat(33) }],
    ["метка-объект", { ...validMetric, label: {} }],
    ["строковое значение", { ...validMetric, value: "1" }],
    ["бесконечность", { ...validMetric, value: Infinity }],
    ["отрицательное значение", { ...validMetric, value: -1 }],
    ["некорректное время", { ...validMetric, ts: NaN }],
    ["строковое время", { ...validMetric, ts: "1" }],
  ])("возвращает 400 и ничего не сохраняет для случая %s", async (_case, body) => {
    const { req, res } = createMocks({ method: "POST", body });
    await handler(req, res);

    expect(res._getStatusCode()).toBe(400);
    expect(store.listPersistedWebVitals()).toEqual([]);
    expect(Sentry.captureEvent).not.toHaveBeenCalled();
  });

  it("отклоняет неверный метод", async () => {
    const { req, res } = createMocks({ method: "GET" });
    await handler(req, res);
    expect(res._getStatusCode()).toBe(405);
    expect(res.getHeader("allow")).toBe("POST");
    expect(res._getJSONData()).toEqual({ error: "Method Not Allowed" });
  });
});

