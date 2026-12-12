import React, { useMemo, useState } from 'react';
import { formatETB } from '../../utils/money';
import { useShopLang } from '../../context/ShopLanguageContext';

// Choose options and quantity, then add the item to the basket.
export default function ItemOptionsModal({ item, onClose, onAdd }) {
  const { t } = useShopLang();
  const [choices, setChoices] = useState({});
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState('');

  const unitPrice = useMemo(() => {
    let price = item.price;
    for (const opt of item.options || []) {
      const picked = opt.choices.find((c) => c.name === choices[opt.name]);
      if (picked) price += picked.priceDelta;
    }
    return price;
  }, [item, choices]);

  const pick = (optionName, choiceName) => setChoices((prev) => ({ ...prev, [optionName]: choiceName }));

  const submit = (e) => {
    e.preventDefault();
    const missing = (item.options || []).find((o) => o.required && !choices[o.name]);
    if (missing) {
      setError(t('chooseOption', { name: missing.name }));
      return;
    }
    const picked = Object.fromEntries(Object.entries(choices).filter(([, v]) => v));
    onAdd(picked, quantity);
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-end sm:items-center justify-center z-50" onClick={onClose}>
      <form onSubmit={submit} onClick={(e) => e.stopPropagation()} className="bg-white rounded-t-2xl sm:rounded-2xl p-6 w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4">
        <div>
          <h2 className="text-xl font-black text-primary-900">{item.name}</h2>
          {item.description && <p className="text-sm text-gray-500 mt-1">{item.description}</p>}
        </div>

        {(item.options || []).map((opt) => (
          <div key={opt.name}>
            <p className="text-sm font-bold text-gray-700 mb-2">
              {opt.name} <span className="font-normal text-gray-400">· {opt.required ? t('required') : t('optional')}</span>
            </p>
            <div className="space-y-2">
              {opt.choices.map((c) => {
                const selected = choices[opt.name] === c.name;
                return (
                  <button
                    key={c.name}
                    type="button"
                    onClick={() => pick(opt.name, selected ? null : c.name)}
                    className={`w-full flex justify-between px-3 py-2 rounded-lg border text-sm ${selected ? 'border-primary bg-primary text-accent font-bold' : 'border-gray-200 text-gray-700'}`}
                  >
                    <span>{c.name}</span>
                    <span>{c.priceDelta ? `+${Number(c.priceDelta).toFixed(0)}` : t('free')}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}

        <div className="flex items-center justify-center gap-5">
          <button type="button" onClick={() => setQuantity((q) => Math.max(1, q - 1))} className="w-10 h-10 rounded-full bg-gray-100 text-xl font-bold">−</button>
          <span className="text-lg font-black w-8 text-center">{quantity}</span>
          <button type="button" onClick={() => setQuantity((q) => Math.min(50, q + 1))} className="w-10 h-10 rounded-full bg-gray-100 text-xl font-bold">+</button>
        </div>

        {error && <p className="text-sm text-red-600 text-center">{error}</p>}

        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 border border-gray-200 rounded-xl py-3 font-semibold text-gray-600">{t('cancel')}</button>
          <button type="submit" className="flex-1 btn-primary py-3">{t('addToBasket', { price: formatETB(unitPrice * quantity) })}</button>
        </div>
      </form>
    </div>
  );
}
