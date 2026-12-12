import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { marketAPI } from '../../services/api';
import { useShopLang } from '../../context/ShopLanguageContext';
import { matchesQuery } from '../../utils/money';

export default function ShopBrowse() {
  const { t } = useShopLang();
  const [category, setCategory] = useState('FOOD');
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    marketAPI
      .stores(category)
      .then(({ data }) => setStores(data.data.stores))
      .catch((err) => setError(err.response?.data?.message || t('genericError')))
      .finally(() => setLoading(false));
  }, [category]);

  return (
    <div className="space-y-4">
      <div className="flex bg-white rounded-xl p-1 shadow-sm">
        {[{ value: 'FOOD', label: t('food') }, { value: 'GROCERY', label: t('grocery') }].map((c) => (
          <button
            key={c.value}
            onClick={() => setCategory(c.value)}
            className={`flex-1 py-2 rounded-lg font-bold text-sm ${category === c.value ? 'bg-primary text-accent' : 'text-gray-500'}`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <input className="input" placeholder={t('searchStores')} value={query} onChange={(e) => setQuery(e.target.value)} />

      {error && <p className="text-sm text-red-600">{error}</p>}

      {loading ? (
        <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-10 w-10 border-4 border-primary-600 border-t-transparent" /></div>
      ) : stores.filter((s) => matchesQuery(query, [s.storeName, s.description, s.subcity, s.city])).length === 0 ? (
        <p className="text-center text-gray-400 py-16">{query.trim() ? t('noMatches', { query }) : category === 'FOOD' ? t('noRestaurants') : t('noShops')}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {stores.filter((s) => matchesQuery(query, [s.storeName, s.description, s.subcity, s.city])).map((s) => (
            <Link key={s.id} to={`/shop/stores/${s.id}`} className="bg-white rounded-2xl p-5 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex items-center justify-between gap-2">
                <p className="font-black text-gray-900">{s.storeName}</p>
                <span className={`text-xs font-bold px-2 py-1 rounded-full ${s.isOpenNow ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}>
                  {s.isOpenNow ? t('open') : t('closed')}
                </span>
              </div>
              <p className="text-sm text-gray-500 mt-1">{[s.subcity, s.city].filter(Boolean).join(', ')}</p>
              {s.description && <p className="text-sm text-gray-600 mt-2 line-clamp-2">{s.description}</p>}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
