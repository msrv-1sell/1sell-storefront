export type CartItem = {
  productId: string;
  title: string;
  variantLabel?: string;
  qty: number;
  price?: number;
};

export type Cart = {
  items: CartItem[];
  total?: number;
};

const STORAGE_KEY = "sf_cart_v1";

export function readCart(): Cart {
  if (typeof window === "undefined") return { items: [] };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { items: [] };
    const parsed = JSON.parse(raw) as Cart;
    if (!parsed || !Array.isArray(parsed.items)) return { items: [] };
    return recalc({ items: parsed.items.filter((i) => i && i.productId) });
  } catch {
    return { items: [] };
  }
}

export function writeCart(cart: Cart): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
}

export function addToCart(cart: Cart, item: CartItem): Cart {
  const normalizedQty = Number.isFinite(item.qty) && item.qty > 0 ? Math.floor(item.qty) : 1;
  const existing = cart.items.find((i) => i.productId === item.productId);
  if (existing) {
    existing.qty = Math.min(existing.qty + normalizedQty, 999);
    return recalc({ items: [...cart.items] });
  }
  return recalc({ items: [...cart.items, { ...item, qty: normalizedQty }] });
}

export function removeFromCart(cart: Cart, productId: string): Cart {
  return { items: cart.items.filter((i) => i.productId !== productId) };
}

export function setQty(cart: Cart, productId: string, qty: number): Cart {
  const normalized = Number.isFinite(qty) && qty > 0 ? Math.floor(qty) : 1;
  return recalc({
    items: cart.items.map((i) => (i.productId === productId ? { ...i, qty: normalized } : i)),
  });
}

export function clearCart(): void {
  writeCart({ items: [], total: 0 });
}

export function recalc(cart: Cart): Cart {
  const total = cart.items.reduce((sum, i) => sum + (i.price || 0) * i.qty, 0);
  return { ...cart, total };
}


