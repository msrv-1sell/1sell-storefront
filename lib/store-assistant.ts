import { z } from 'zod';

export const assistantStatusSchema = z.object({ enabled: z.boolean() });

const recommendationSchema = z.object({
  product_id: z.string().min(1),
  offer_id: z.string().min(1),
  title: z.string(),
  amount_kopecks: z.number().int().positive(),
  available_quantity: z.number().nonnegative(),
  color: z.string().nullish(),
  size: z.string().nullish(),
});

export const assistantResultSchema = z.object({ shopping: z.boolean(), items: z.array(recommendationSchema).max(4) });
export type AssistantResult = z.infer<typeof assistantResultSchema>;

const errorCodeSchema = z.object({ code: z.string() });
const upstreamErrorSchema = z.object({ error: errorCodeSchema.optional(), detail: errorCodeSchema.optional() });

export function publicAssistantError(status: number, body: unknown) {
  const parsed = upstreamErrorSchema.safeParse(body);
  const code = parsed.data?.error?.code ?? parsed.data?.detail?.code;
  if (status === 429 && code === 'ai_token_limit_reached') return code;
  if (status === 403 && code === 'ai_budget_unavailable') return 'assistant_unavailable';
  if (status === 404 && code === 'assistant_unavailable') return code;
  if (status === 429) return 'assistant_rate_limited';
  return `http_${status}`;
}
