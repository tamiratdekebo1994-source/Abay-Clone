import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { marketAPI } from '../services/api';

const ShopCartContext = createContext(null);

// The basket lives on the server, where it is priced. This keeps a copy for the screens.
export function ShopCartProvider({ children }) {
  const [cart, setCart] = useState({ storeId: null, lines: [], subtotal: 0, problem: null });

  const refresh = useCallback(async () => {
    const { data } = await marketAPI.getCart();
    setCart({ storeId: null, lines: [], subtotal: 0, problem: null, ...data.data });
    return data.data;
  }, []);

  // Replaces the whole basket for `storeId`. Each line: { itemId, quantity, options }.
  const replace = useCallback(async (storeId, lines) => {
    if (lines.length === 0) {
      await marketAPI.clearCart();
      setCart({ storeId: null, lines: [], subtotal: 0, problem: null });
      return;
    }
    const { data } = await marketAPI.setCart(storeId, lines);
    setCart({ problem: null, ...data.data });
  }, []);

  useEffect(() => {
    refresh().catch(() => {});
  }, [refresh]);

  const value = useMemo(() => ({ cart, refresh, replace }), [cart, refresh, replace]);
  return <ShopCartContext.Provider value={value}>{children}</ShopCartContext.Provider>;
}

export const useShopCart = () => useContext(ShopCartContext);

// Basket lines are unique per item and option choice.
export const lineKey = (itemId, options) => `${itemId}|${JSON.stringify(options || {})}`;
