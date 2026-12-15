type VitalEvent = {
  message: 'web-vital';
  level: 'info';
  tags: { name: string; id: string; label: string };
  contexts: { metric: { value: number; ts: number } };
  timestamp: number;
  event_id?: string;
};

type SentryModule = {
  init: (options: {
    dsn: string;
    environment?: string;
    tracesSampleRate?: number;
    defaultIntegrations: false;
    sendDefaultPii: false;
    beforeSend: (event: Partial<VitalEvent>) => VitalEvent | null;
  }) => void;
  captureEvent: (event: VitalEvent) => void;
};

const APP_ENV = (process.env.NEXT_PUBLIC_APP_ENV ?? process.env.APP_ENV ?? process.env.NODE_ENV ?? "development").toLowerCase();
const IS_BROWSER = typeof window !== "undefined";

function resolveEnv(keys: string[]): string | undefined {
  for (const key of keys) {
    const value = process.env[key as keyof NodeJS.ProcessEnv];
    if (value) {
      return value;
    }
  }
  return undefined;
}

const sentryDsn = resolveEnv(
  IS_BROWSER
    ? [
        `NEXT_PUBLIC_SENTRY_DSN_${APP_ENV.toUpperCase()}`,
        "NEXT_PUBLIC_SENTRY_DSN",
      ]
    : [
        `SENTRY_DSN_${APP_ENV.toUpperCase()}`,
        "SENTRY_DSN",
        `NEXT_PUBLIC_SENTRY_DSN_${APP_ENV.toUpperCase()}`,
        "NEXT_PUBLIC_SENTRY_DSN",
      ],
);

export const monitoringConfig = {
  environment: APP_ENV,
  sentryDsn,
  metricsEndpoint: process.env.NEXT_PUBLIC_METRICS_ENDPOINT ?? "/api/metrics/webvitals",
};

let sentryInstance: SentryModule | null | undefined;
let sentryInitialized = false;
let browserMonitoringAllowed = false;

export function setBrowserMonitoringAllowed(allowed: boolean) {
  browserMonitoringAllowed = allowed;
  if (allowed) initSentry();
}

function loadSentry(): SentryModule | null {
  if (sentryInstance !== undefined) {
    return sentryInstance;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const module = require("@sentry/nextjs") as SentryModule;
    sentryInstance = module;
  } catch {
    if (process.env.NODE_ENV === "development") {
      console.warn("web_vitals.sentry_unavailable");
    }
    sentryInstance = null;
  }
  return sentryInstance;
}

// Инициализируем Sentry только один раз и только при наличии DSN
export function initSentry() {
  if (sentryInitialized) {
    return;
  }
  if (!monitoringConfig.sentryDsn) {
    return;
  }
  const sentry = loadSentry();
  if (!sentry) {
    return;
  }
  sentry.init({
    dsn: monitoringConfig.sentryDsn,
    environment: monitoringConfig.environment,
    tracesSampleRate: 0,
    defaultIntegrations: false,
    sendDefaultPii: false,
    beforeSend: event => {
      const metric = event.contexts?.metric;
      const tags = event.tags;
      if (event.message !== 'web-vital' || !metric || !tags || !Number.isFinite(metric.value)) return null;
      const clean = vitalEvent(projectWebVital({ ...tags, value: metric.value, ts: metric.ts }));
      if (event.event_id && /^[0-9a-f]{32}$/.test(event.event_id)) clean.event_id = event.event_id;
      return clean;
    },
  });
  sentryInitialized = true;
}

export type WebVital = {
  name: string;
  value: number;
  id: string;
  label?: string;
  ts?: number;
};

const metricNames = new Set([
  'CLS', 'FCP', 'FID', 'INP', 'LCP', 'TTFB',
  'Next.js-hydration', 'Next.js-before-hydration', 'Next.js-route-change-to-render', 'Next.js-render',
]);

export function projectWebVital(metric: WebVital): WebVital & { ts: number } {
  return {
    name: metricNames.has(metric.name) ? metric.name : 'unknown',
    id: /^(?:(?:v\d{1,2}-)?\d{1,16}-\d{1,16}|metric-\d{1,16})$/.test(metric.id) ? metric.id : 'unknown',
    label: metric.label === 'web-vital' || metric.label === 'custom' ? metric.label : undefined,
    value: metric.value,
    ts: metric.ts ?? Date.now(),
  };
}

function vitalEvent(metric: ReturnType<typeof projectWebVital>): VitalEvent {
  return {
    message: 'web-vital', level: 'info',
    tags: { name: metric.name, id: metric.id, label: metric.label ?? '' },
    contexts: { metric: { value: metric.value, ts: metric.ts } },
    timestamp: Date.now() / 1000,
  };
}

export function forwardWebVitalToSentry(metric: WebVital) {
  if (!monitoringConfig.sentryDsn) {
    return;
  }
  const sentry = loadSentry();
  if (!sentry || !sentryInitialized) {
    return;
  }
  try {
    sentry.captureEvent(vitalEvent(projectWebVital(metric)));
  } catch {
    if (process.env.NODE_ENV === "development") {
      console.warn("web_vitals.sentry_failed");
    }
  }
}

export async function sendWebVital(metric: WebVital) {
  if (IS_BROWSER && !browserMonitoringAllowed) return;
  const payload = projectWebVital(metric);
  forwardWebVitalToSentry(payload);
  try {
    const endpoint = monitoringConfig.metricsEndpoint;
    if (!endpoint) {
      return;
    }
    const options: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      referrerPolicy: 'no-referrer',
    };
    await fetch(endpoint, options);
  } catch {
    if (process.env.NODE_ENV === "development") {
      console.warn("web_vitals.delivery_failed");
    }
  }
}

