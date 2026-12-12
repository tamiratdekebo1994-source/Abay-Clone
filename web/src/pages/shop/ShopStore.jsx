import React, { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { marketAPI } from '../../services/api';
import { lineKey, useShopCart } from '../../context/ShopCartContext';
import { useShopLang } from '../../context/ShopLanguageContext';
import ItemOptionsModal from '../../components/shop/ItemOptionsModal';
import { formatETB, matchesQuery } from '../../utils/money';

export default function ShopStore() {
  const { storeId } = useParams();
  const { cart, replace } = useShopCart();
  const { t } = useShopLang();
  const [store, setStore] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setLoading(true);
    marketAPI
      .catalog(storeId)
      .then(({ data }) => {
        setStore(data.data.store);
        setItems(data.data.items);
      })
      .catch((err) => setError(err.response?.data?.message || t('genericError')))
      .finally(() => setLoading(false));
  }, [storeId]);

  const isFood = store?.category === 'FOOD';

  const sections = useMemo(() => {
    const groups = {};
    items.filter((i) => i.available && matchesQuery(query, [i.name, i.description, i.label])).forEach((item) => {
      const title = item.label || (isFood ? t('menu') : t('products'));
      (groups[title] = groups[title] || []).push(item);
    });
    return Object.entries(groups);
  }, [items, store, t, query]);

  const otherStoreInBasket = cart.storeId && cart.storeId !== storeId && cart.lines.length > 0;
  const basketLines = cart.storeId === storeId ? cart.lines : [];
  const basketCount = basketLines.reduce((n, l) => n + l.quantity, 0);
  const closed = store?.isOpenNow === false;

  const addToBasket = async (item, options, quantity) => {
    if (otherStoreInBasket && !window.confirm(t('replaceBasketBody', { store: store?.storeName || '' }))) {
      setSelected(null);
      return;
    }
    const base = otherStoreInBasket ? [] : basketLines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, options: l.options || {} }));
    const key = lineKey(item.id, options);
    const existing = base.find((l) => lineKey(l.itemId, l.options) === key);
    const lines = existing
      ? base.map((l) => (l === existing ? { ...l, quantity: l.quantity + quantity } : l))
      : [...base, { itemId: item.id, quantity, options }];

    setSaving(true);
    try {
      await replace(storeId, lines);
      setSelected(null);
    } catch (err) {
      setError(err.response?.data?.message || t('couldNotUpdateBasket'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-10 w-10 border-4 border-primary-600 border-t-transparent" /></div>;
  if (error && !store) return <p className="text-red-600">{error}</p>;

  return (
    <div className="space-y-6">
      <div>
        <Link to="/shop" className="text-sm text-gray-500 hover:text-primary">{t('backToStores', { kind: isFood ? t('restaurants') : t('shops') })}</Link>
        <h1 className="text-2xl font-black text-gray-900 mt-1">{store?.storeName}</h1>
        {closed && <p className="mt-2 bg-gray-100 text-gray-700 rounded-lg p-3 text-sm">{t('closedBanner')}</p>}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <input className="input" placeholder={t('searchItems')} value={query} onChange={(e) => setQuery(e.target.value)} />

      {sections.length === 0 && <p className="text-gray-400 text-center py-10">{query.trim() ? t('noMatches', { query }) : t('nothingAvailable')}</p>}

      {sections.map(([title, list]) => (
        <section key={title}>
          <h2 className="text-sm font-black text-primary uppercase tracking-wide mb-2">{title}</h2>
          <div className="space-y-2">
            {list.map((item) => (
              <button
                key={item.id}
                onClick={() => setSelected(item)}
                disabled={saving || closed}
                className="w-full bg-white rounded-xl p-4 shadow-sm flex items-center justify-between text-left hover:shadow-md disabled:opacity-50"
              >
                <div className="pr-4">
                  <p className="font-bold text-gray-900">{item.name}</p>
                  {item.description && <p className="text-sm text-gray-500 line-clamp-2">{item.description}</p>}
                  {item.options?.length > 0 && <p className="text-xs font-bold text-primary mt-1">{t('customise')}</p>}
                </div>
                <span className="font-black text-gray-800 whitespace-nowrap">{formatETB(item.price)}</span>
              </button>
            ))}
          </div>
        </section>
      ))}

      {basketCount > 0 && (
        <Link to="/shop/cart" className="fixed bottom-4 left-4 right-4 max-w-3xl mx-auto bg-primary text-accent rounded-2xl p-4 flex justify-between font-black shadow-lg">
          <span>{t('viewBasket')} · {t('itemCount', { count: basketCount })}</span>
          <span>{formatETB(cart.subtotal)}</span>
        </Link>
      )}

      {selected && <ItemOptionsModal item={selected} onClose={() => setSelected(null)} onAdd={(options, quantity) => addToBasket(selected, options, quantity)} />}
    </div>
  );
}
