import type { Mock } from "jest-mock";

jest.mock("@sentry/nextjs", () => ({
  init: jest.fn(),
  captureEvent: jest.fn(),
}));

describe("monitoring", () => {
  let Sentry: { init: Mock; captureEvent: Mock };

  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    delete process.env.NEXT_PUBLIC_METRICS_ENDPOINT;
    delete process.env.NEXT_PUBLIC_APP_ENV;
    delete process.env.SENTRY_DSN;
    Sentry = require("@sentry/nextjs");
  });

  afterEach(() => {
    delete (global as Record<string, unknown>).fetch;
  });

  it("не инициализирует Sentry без DSN", async () => {
    const { initSentry } = await import("../../lib/monitoring");
    initSentry();
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it("инициализирует Sentry с указанным DSN", async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://example.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_APP_ENV = "production";
    const { initSentry } = await import("../../lib/monitoring");
    initSentry();
    expect(Sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: "https://example.ingest.sentry.io/1",
        environment: "production",
      }),
    );
  });

  it("отправляет web-vital в API и Sentry", async () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = "https://example.ingest.sentry.io/1";
    process.env.NEXT_PUBLIC_METRICS_ENDPOINT = "/api/metrics/webvitals";
    const fetchMock = jest.fn().mockResolvedValue({ ok: true });
    (global as unknown as { fetch: typeof fetch }).fetch = fetchMock;
    const { initSentry, sendWebVital } = await import("../../lib/monitoring");
    initSentry();
    const metric = { name: "CLS", value: 0.1, id: "metric-1", label: "web-vital", input: "private fixture", ctx: { url: "private fixture" } };
    await sendWebVital(metric);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/metrics/webvitals",
      expect.objectContaining({
        method: "POST",
        referrerPolicy: "no-referrer",
      }),
    );
    expect(Sentry.captureEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "web-vital",
        tags: expect.objectContaining({ name: "CLS" }),
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: "CLS", value: 0.1, id: "metric-1", label: "web-vital", ts: expect.any(Number) });
    const options = Sentry.init.mock.calls[0][0] as { beforeSend: (event: Record<string, unknown>) => unknown };
    expect(options).toMatchObject({ defaultIntegrations: false, sendDefaultPii: false, tracesSampleRate: 0 });
    const event = Sentry.captureEvent.mock.calls[0][0] as Record<string, unknown>;
    const prepared = options.beforeSend({ ...event, request: metric.ctx, extra: metric, user: { email: 'private fixture' } });
    expect(prepared).toEqual({ ...event, timestamp: expect.any(Number) });
    expect(options.beforeSend({ ...event, message: 'other event' })).toBeNull();
  });
});

