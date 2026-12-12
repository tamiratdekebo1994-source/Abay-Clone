import React, { createContext, useContext, useMemo, useState } from 'react';
import { makeT } from '../i18n';

const ShopLanguageContext = createContext(null);

// The customer's language choice, remembered in this browser.
export function ShopLanguageProvider({ children }) {
  const [lang, setLangState] = useState(() => {
    try {
      return localStorage.getItem('shopLang') === 'am' ? 'am' : 'en';
    } catch {
      return 'en';
    }
  });

  const setLang = (next) => {
    setLangState(next);
    try {
      localStorage.setItem('shopLang', next);
    } catch {
      // Private browsing can block storage; the choice still applies for this visit.
    }
  };

  const value = useMemo(() => ({ lang, setLang, t: makeT(lang) }), [lang]);
  return <ShopLanguageContext.Provider value={value}>{children}</ShopLanguageContext.Provider>;
}

export const useShopLang = () => useContext(ShopLanguageContext);
