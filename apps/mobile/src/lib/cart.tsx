import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AppProductDto } from '@tsm/shared';

/**
 * The cart lives on the phone, so it survives closing the app and works signed out.
 * Prices shown here are a snapshot; the server prices the order again when it is placed.
 */
export interface CartLine {
  sku: string;
  name: string;
  unit: string;
  price: string;
  currency: string;
  image: string | null;
  quantity: number;
}

const CART_KEY = 'tsm.cart.v1';
const SAVED_KEY = 'tsm.saved.v1';
export const MAX_QTY = 9999;

interface CartState {
  lines: CartLine[];
  count: number;
  subtotal: number;
  add: (p: AppProductDto, quantity?: number) => void;
  setQuantity: (sku: string, quantity: number) => void;
  remove: (sku: string) => void;
  clear: () => void;
  /** Updates names, prices and photos from the latest catalogue. */
  refresh: (products: AppProductDto[]) => void;
  saved: string[];
  toggleSaved: (sku: string) => void;
}

const CartContext = createContext<CartState | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [lines, setLines] = useState<CartLine[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [c, s] = await Promise.all([AsyncStorage.getItem(CART_KEY), AsyncStorage.getItem(SAVED_KEY)]);
        if (c) setLines(JSON.parse(c) as CartLine[]);
        if (s) setSaved(JSON.parse(s) as string[]);
      } finally {
        setLoaded(true);
      }
    })();
  }, []);
  useEffect(() => {
    if (loaded) void AsyncStorage.setItem(CART_KEY, JSON.stringify(lines));
  }, [lines, loaded]);
  useEffect(() => {
    if (loaded) void AsyncStorage.setItem(SAVED_KEY, JSON.stringify(saved));
  }, [saved, loaded]);

  const value = useMemo<CartState>(
    () => ({
      lines,
      saved,
      count: lines.reduce((n, l) => n + l.quantity, 0),
      subtotal: lines.reduce((t, l) => t + Number(l.price) * l.quantity, 0),
      add: (p, quantity = 1) =>
        setLines((prev) => {
          const existing = prev.find((l) => l.sku === p.sku);
          if (existing) return prev.map((l) => (l.sku === p.sku ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + quantity) } : l));
          return [...prev, { sku: p.sku, name: p.name, unit: p.unit, price: p.price, currency: p.currency, image: p.images[0] ?? null, quantity }];
        }),
      setQuantity: (sku, quantity) =>
        setLines((prev) => (quantity <= 0 ? prev.filter((l) => l.sku !== sku) : prev.map((l) => (l.sku === sku ? { ...l, quantity: Math.min(MAX_QTY, quantity) } : l)))),
      remove: (sku) => setLines((prev) => prev.filter((l) => l.sku !== sku)),
      clear: () => setLines([]),
      refresh: (products) =>
        setLines((prev) => {
          let changed = false;
          const next = prev.map((l) => {
            const p = products.find((x) => x.sku === l.sku);
            if (!p) return l;
            const image = p.images[0] ?? null;
            if (p.price === l.price && p.name === l.name && image === l.image) return l;
            changed = true;
            return { ...l, name: p.name, price: p.price, image, unit: p.unit, currency: p.currency };
          });
          return changed ? next : prev;
        }),
      toggleSaved: (sku) => setSaved((prev) => (prev.includes(sku) ? prev.filter((s) => s !== sku) : [sku, ...prev])),
    }),
    [lines, saved],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart outside CartProvider');
  return ctx;
}
