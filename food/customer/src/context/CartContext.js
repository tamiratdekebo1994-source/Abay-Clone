import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { marketApi } from '../api/marketplace';

const CartContext = createContext(null);

// The cart lives on the server (priced there). This context keeps a copy for the UI.
export function CartProvider({ children }) {
  const [cart, setCart] = useState({ storeId: null, lines: [], subtotal: 0, problem: null });

  const refresh = useCallback(async () => {
    const { data } = await marketApi.getCart();
    setCart({ storeId: null, lines: [], subtotal: 0, problem: null, ...data.data });
    return data.data;
  }, []);

  // Replace the whole cart with `lines` for `storeId`. Each line: { itemId, quantity, options }.
  const replace = useCallback(async (storeId, lines) => {
    if (lines.length === 0) {
      await marketApi.clearCart();
      setCart({ storeId: null, lines: [], subtotal: 0, problem: null });
      return;
    }
    const { data } = await marketApi.setCart(storeId, lines);
    setCart({ problem: null, ...data.data });
  }, []);

  const clear = useCallback(async () => {
    await marketApi.clearCart();
    setCart({ storeId: null, lines: [], subtotal: 0, problem: null });
  }, []);

  const value = useMemo(() => ({ cart, refresh, replace, clear }), [cart, refresh, replace, clear]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);

// Cart lines are unique per item and option choice.
export const lineKey = (itemId, options) => `${itemId}|${JSON.stringify(options || {})}`;
