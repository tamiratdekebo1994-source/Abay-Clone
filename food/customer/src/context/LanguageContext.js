import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { makeT } from '../i18n';

const LanguageContext = createContext(null);

// The customer's language choice, remembered on the device.
export function LanguageProvider({ children }) {
  const [lang, setLangState] = useState('en');

  useEffect(() => {
    SecureStore.getItemAsync('language')
      .then((saved) => {
        if (saved === 'en' || saved === 'am') setLangState(saved);
      })
      .catch(() => {});
  }, []);

  const setLang = useCallback(async (next) => {
    setLangState(next);
    await SecureStore.setItemAsync('language', next).catch(() => {});
  }, []);

  const value = useMemo(() => ({ lang, setLang, t: makeT(lang) }), [lang, setLang]);
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export const useLang = () => useContext(LanguageContext);
