export type Address = {
  id: string;
  display: string;
  country: string;
  postal_code?: string | null;
  region?: string | null;
  city?: string | null;
  street?: string | null;
  house?: string | null;
  block?: string | null;
  apartment?: string | null;
  meta?: Record<string, any> | null;
  is_default?: boolean;
};
export type PaymentMethod = { id: string; type: 'card'; last4: string; isDefault?: boolean };

type State = { addresses: Address[]; methods: PaymentMethod[] };

function read(): State { return { addresses: [], methods: [] }; }
function write(_state: State) { /* Legacy route has no persistence. */ }

export function listAddresses(): Address[] { return (read().addresses || []).slice(); }
export function listMethods(): PaymentMethod[] { return (read().methods || []).slice(); }
export function addAddress(a: Omit<Address,'id'>): Address {
  const cur = read();
  const id = `adr_${Math.random().toString(36).slice(2)}`;
  const addr: Address = { id, ...a };
  if (a.is_default) cur.addresses.forEach(x => x.is_default = false);
  cur.addresses.push(addr); write(cur); return addr;
}
export function addMethod(m: Omit<PaymentMethod,'id'>): PaymentMethod {
  const cur = read();
  const id = `pm_${Math.random().toString(36).slice(2)}`;
  const pm: PaymentMethod = { id, ...m };
  if (m.isDefault) cur.methods.forEach(x => x.isDefault = false);
  cur.methods.push(pm); write(cur); return pm;
}
export function removeAddress(id: string) { const cur = read(); cur.addresses = cur.addresses.filter(a => a.id !== id); write(cur); }
export function removeMethod(id: string) { const cur = read(); cur.methods = cur.methods.filter(m => m.id !== id); write(cur); }
export function setDefaultAddress(id: string) { const cur = read(); cur.addresses.forEach(a => a.is_default = a.id === id); write(cur); }
export function setDefaultMethod(id: string) { const cur = read(); cur.methods.forEach(m => m.isDefault = m.id === id); write(cur); }


