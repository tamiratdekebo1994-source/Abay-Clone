import React from 'react';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { logout } from '../../store/authSlice';
import { ShopCartProvider, useShopCart } from '../../context/ShopCartContext';

function ShopHeader() {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { cart } = useShopCart();
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0);

  const signOut = async () => {
    await dispatch(logout());
    navigate('/customer/login', { replace: true });
  };

  return (
    <header className="bg-primary text-white">
      <div className="max-w-3xl mx-auto px-4 py-3 flex items-center justify-between">
        <Link to="/shop" className="text-xl font-black text-accent">ET SPARK</Link>
        <nav className="flex items-center gap-4 text-sm font-semibold">
          <Link to="/shop" className="hover:text-accent">Shop</Link>
          <Link to="/customer" className="hover:text-accent">Orders</Link>
          <Link to="/shop/cart" className="hover:text-accent">Basket{count > 0 ? ` (${count})` : ''}</Link>
          <button onClick={signOut} className="underline">Sign out</button>
        </nav>
      </div>
    </header>
  );
}

// Layout for every customer shopping page. Provides the basket to all of them.
export default function ShopLayout() {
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
