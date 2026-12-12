import React from 'react';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { logout } from '../../store/authSlice';
import { ShopCartProvider, useShopCart } from '../../context/ShopCartContext';
import { ShopLanguageProvider, useShopLang } from '../../context/ShopLanguageContext';
import { LANGUAGES } from '../../i18n';

function ShopHeader() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { cart } = useShopCart();
  const { t, lang, setLang } = useShopLang();
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0);

  const signOut = async () => {
    await dispatch(logout());
    navigate('/customer/login', { replace: true });
  };

  return (
    <header className="bg-primary text-white">
      <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
        <Link to="/shop" className="text-xl font-black text-accent">ET SPARK</Link>
        <nav className="flex items-center gap-4 text-sm font-semibold flex-wrap">
          <Link to="/shop" className="hover:text-accent">{t('shop')}</Link>
          <Link to="/customer" className="hover:text-accent">{t('myOrders')}</Link>
          <Link to="/shop/cart" className="hover:text-accent">{t('basket')}{count > 0 ? ` (${count})` : ''}</Link>
          <div className="flex rounded-lg bg-primary-700 p-0.5">
            {LANGUAGES.map((l) => (
              <button key={l.code} onClick={() => setLang(l.code)} className={`px-2 py-0.5 rounded-md text-xs ${lang === l.code ? 'bg-accent text-primary font-bold' : 'text-white'}`}>
                {l.label}
              </button>
            ))}
          </div>
          <button onClick={signOut} className="underline">{t('signOut')}</button>
        </nav>
      </div>
    </header>
  );
}

function ShopShell() {
  return (
    <ShopCartProvider>
      <div className="min-h-screen bg-gray-50">
        <ShopHeader />
        <main className="max-w-3xl mx-auto p-4 pb-24">
          <Outlet />
        </main>
      </div>
    </ShopCartProvider>
  );
}

// Layout for every customer shopping page. Provides the basket and the language to all of them.
export default function ShopLayout() {
  return (
    <ShopLanguageProvider>
      <ShopShell />
    </ShopLanguageProvider>
  );
}
