import fetch, { Response } from "cross-fetch";
import { createOrder } from "../lib/api";

jest.mock("cross-fetch", () => ({ __esModule: true, default: jest.fn(), Response: jest.requireActual("cross-fetch").Response }));

const send = jest.mocked(fetch);
const payload = { items: [{ offer_id: "fixture-offer", qty: 1 }] };

beforeEach(() => send.mockReset());

it("returns a created order", async () => {
  send.mockResolvedValue(new Response(JSON.stringify({ id: "fixture-order", total: 1250.5 }), { status: 201 }));
  await expect(createOrder(payload)).resolves.toEqual({ id: "fixture-order", total: 1250.5 });
  expect(send).toHaveBeenCalledTimes(1);
});

it("reports a rate-limited order without sending it again", async () => {
  send.mockResolvedValue(new Response(null, { status: 429, headers: { "retry-after": "1" } }));
  await expect(createOrder(payload)).rejects.toMatchObject({ status: 429 });
  expect(send).toHaveBeenCalledTimes(1);
});

it("reports an unreadable order response without exposing its contents", async () => {
  send.mockResolvedValue(new Response("synthetic-secret is not JSON", { status: 201 }));
  await expect(createOrder(payload)).rejects.toThrow(/^Не удалось прочитать ответ о создании заказа$/);
  expect(send).toHaveBeenCalledTimes(1);
});
