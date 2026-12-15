import type { NextApiRequest, NextApiResponse } from "next";
import { listMethods, addMethod, removeMethod, setDefaultMethod } from "../../../lib/account_store";
import { legacyPaymentMethodsAllowed } from "../../../lib/server/store-legal";

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store');
  if (!legacyPaymentMethodsAllowed()) return res.status(403).json({ error: 'store_legal_unavailable' });
  if (req.method === 'GET') return res.status(200).json(listMethods());
  if (req.method === 'POST') return res.status(201).json(addMethod(req.body));
  if (req.method === 'DELETE') { removeMethod(String(req.query.id || '')); return res.status(204).end(); }
  if (req.method === 'PATCH') { setDefaultMethod(String(req.query.id || '')); return res.status(204).end(); }
  res.setHeader('Allow', 'GET,POST,DELETE,PATCH');
  return res.status(405).json({ error: 'Method Not Allowed' });
}


