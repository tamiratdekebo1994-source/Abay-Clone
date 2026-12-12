import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useShopCart } from '../../context/ShopCartContext';
import { useShopLang } from '../../context/ShopLanguageContext';
import { formatETB } from '../../utils/money';

export default function ShopCart() {
  const { cart, replace } = useShopCart();
  const { t } = useShopLang();
  const navigate = useNavigate();
  const location = useLocation();
  const skipped = location.state?.skipped || [];
  const [error, setError] = useState('');

  const changeQuantity = async (index, quantity) => {
    const next = cart.lines
      .map((l, i) => (i === index ? { ...l, quantity } : l))
      .filter((l) => l.quantity > 0)
      .map((l) => ({ itemId: l.itemId, quantity: l.quantity, options: l.options || {} }));
    setError('');
    try {
      await replace(cart.storeId, next);
    } catch (err) {
      setError(err.response?.data?.message || t('couldNotUpdateBasket'));
    }
  };

  if (cart.lines.length === 0) {
    return (
      <div className="text-center py-16 space-y-4">
        <p className="text-xl font-black text-gray-900">{t('basketEmpty')}</p>
        <p className="text-gray-500">{t('addSomething')}</p>
        <Link to="/shop" className="btn-primary inline-block">{t('browseStores')}</Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-black text-gray-900">{t('yourBasket')}</h1>

      {skipped.length > 0 && <p className="bg-yellow-50 border border-yellow-200 text-yellow-800 rounded-xl p-3 text-sm">{t('reorderSkipped', { items: skipped.join(', ') })}</p>}
      {cart.problem && <p className="bg-red-50 border border-red-200 text-red-700 rounded-xl p-3 text-sm">{cart.problem}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="space-y-2">
        {cart.lines.map((line, index) => (
          <div key={`${line.itemId}-${index}`} className="bg-white rounded-xl p-4 shadow-sm flex items-center justify-between">
            <div>
              <p className="font-bold text-gray-900">{line.name}</p>
              {line.optionLabels?.length > 0 && <p className="text-sm text-gray-500">{line.optionLabels.join(' · ')}</p>}
              <p className="text-sm font-black text-primary mt-1">{formatETB(line.lineTotal)}</p>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={() => changeQuantity(index, line.quantity - 1)} className="w-8 h-8 rounded-full bg-gray-100 font-bold">−</button>
              <span className="w-6 text-center font-bold">{line.quantity}</span>
              <button onClick={() => changeQuantity(index, line.quantity + 1)} className="w-8 h-8 rounded-full bg-gray-100 font-bold">+</button>
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl p-4 shadow-sm flex justify-between font-black">
        <span>{t('subtotal')}</span>
        <span>{formatETB(cart.subtotal)}</span>
      </div>
      <p className="text-xs text-gray-400">{t('deliveryAtCheckout')}</p>

      <button onClick={() => navigate('/shop/checkout')} disabled={!!cart.problem} className="btn-primary w-full py-3 disabled:opacity-50">
        {t('checkout')}
      </button>
    </div>
  );
}
