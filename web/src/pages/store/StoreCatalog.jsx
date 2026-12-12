import React, { useEffect, useState } from 'react';
import { storeAPI } from '../../services/api';
import ImportCatalogModal from '../../components/store/ImportCatalogModal';

const EMPTY_FORM = { name: '', description: '', price: '', label: '', available: true, options: [] };
const EMPTY_OPTION = { name: '', required: false, choices: [{ name: '', priceDelta: 0 }] };

const errorMessage = (err) => err.response?.data?.message || err.message || 'Something went wrong';

export default function StoreCatalog() {
  const [items, setItems] = useState([]);
  const [category, setCategory] = useState('GROCERY');
  const [isLoading, setIsLoading] = useState(true);
  const [editor, setEditor] = useState(null); // { id: string|null, form }
  const [saving, setSaving] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [error, setError] = useState('');

  const isFood = category === 'FOOD';
  const noun = isFood ? 'Menu item' : 'Product';

  const load = async () => {
    setIsLoading(true);
    try {
      const { data } = await storeAPI.getCatalog();
      setItems(data.data.items);
      setCategory(data.data.category);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openNew = () => setEditor({ id: null, form: { ...EMPTY_FORM, options: [] } });

  const openEdit = (item) => setEditor({
    id: item.id,
    form: {
      name: item.name,
      description: item.description || '',
      price: String(item.price),
      label: item.label || '',
      available: item.available !== false,
      options: (item.options || []).map((o) => ({
        name: o.name,
        required: !!o.required,
        choices: o.choices.map((c) => ({ name: c.name, priceDelta: c.priceDelta })),
      })),
    },
  });

  const setField = (key, value) => setEditor((e) => ({ ...e, form: { ...e.form, [key]: value } }));

  const updateOptions = (update) => setEditor((e) => ({ ...e, form: { ...e.form, options: update(e.form.options) } }));
  const setOption = (oi, patch) => updateOptions((opts) => opts.map((o, i) => (i === oi ? { ...o, ...patch } : o)));
  const addOption = () => updateOptions((opts) => [...opts, { ...EMPTY_OPTION, choices: [{ name: '', priceDelta: 0 }] }]);
  const removeOption = (oi) => updateOptions((opts) => opts.filter((_, i) => i !== oi));
  const setChoice = (oi, ci, patch) => updateOptions((opts) => opts.map((o, i) => (
    i === oi ? { ...o, choices: o.choices.map((c, j) => (j === ci ? { ...c, ...patch } : c)) } : o
  )));
  const addChoice = (oi) => updateOptions((opts) => opts.map((o, i) => (
    i === oi ? { ...o, choices: [...o.choices, { name: '', priceDelta: 0 }] } : o
  )));
  const removeChoice = (oi, ci) => updateOptions((opts) => opts.map((o, i) => (
    i === oi ? { ...o, choices: o.choices.filter((_, j) => j !== ci) } : o
  )));

  const save = async (e) => {
    e.preventDefault();
    const { form } = editor;
    const payload = {
      name: form.name.trim(),
      description: form.description.trim(),
      price: Number(form.price),
      label: form.label.trim(),
      available: form.available,
      options: form.options
        .filter((o) => o.name.trim())
        .map((o) => ({
          name: o.name.trim(),
          required: o.required,
          choices: o.choices
            .filter((c) => c.name.trim())
            .map((c) => ({ name: c.name.trim(), priceDelta: Number(c.priceDelta) || 0 })),
        })),
    };

    setSaving(true);
    setError('');
    try {
      if (editor.id) await storeAPI.updateItem(editor.id, payload);
      else await storeAPI.createItem(payload);
      setEditor(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleAvailable = async (item) => {
    try {
      await storeAPI.updateItem(item.id, { available: !item.available });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Delete "${item.name}"?`)) return;
    try {
      await storeAPI.deleteItem(item.id);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-black text-gray-900">{isFood ? 'Menu' : 'Products'}</h1>
          <p className="text-gray-500 text-sm mt-1">
            {isFood
              ? 'Dishes customers can order. Options let them choose size, extras and so on.'
              : 'Products customers can add to their basket.'}
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setShowImport(true)} className="border border-primary-600 text-primary-700 rounded-lg px-4 py-2 font-bold text-sm">Import spreadsheet</button>
          <button onClick={openNew} className="btn-primary">+ Add {noun.toLowerCase()}</button>
        </div>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700">⚠ {error}</div>}

      <div className="card p-0 overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-16">
            <div className="animate-spin rounded-full h-8 w-8 border-4 border-primary-600 border-t-transparent" />
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <p>No {isFood ? 'menu items' : 'products'} yet. Add your first one.</p>
          </div>
        ) : (
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr className="text-left text-xs font-semibold text-gray-500 uppercase">
                <th className="px-6 py-4">Name</th>
                <th className="px-6 py-4">Section</th>
                <th className="px-6 py-4">Price</th>
                <th className="px-6 py-4">Available</th>
                <th className="px-6 py-4"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map((item) => (
                <tr key={item.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4">
                    <div className="text-sm font-semibold">{item.name}</div>
                    {item.options?.length > 0 && (
                      <div className="text-xs text-gray-400">{item.options.length} option{item.options.length > 1 ? 's' : ''}</div>
                    )}
                  </td>
                  <td className="px-6 py-4 text-sm text-gray-600">{item.label || '—'}</td>
                  <td className="px-6 py-4 text-sm font-bold">ETB {Number(item.price).toFixed(2)}</td>
                  <td className="px-6 py-4">
                    <button
                      onClick={() => toggleAvailable(item)}
                      className={`text-xs font-bold px-3 py-1 rounded-full ${item.available ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-600'}`}
                    >
                      {item.available ? 'On' : 'Off'}
                    </button>
                  </td>
                  <td className="px-6 py-4 text-right space-x-3">
                    <button onClick={() => openEdit(item)} className="text-xs font-semibold text-primary-700 hover:underline">Edit</button>
                    <button onClick={() => remove(item)} className="text-xs font-semibold text-red-600 hover:underline">Delete</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {showImport && <ImportCatalogModal onClose={() => setShowImport(false)} onImported={load} />}

      {editor && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form onSubmit={save} className="bg-white rounded-2xl p-6 w-full max-w-lg max-h-[90vh] overflow-y-auto space-y-4">
            <h2 className="text-lg font-black text-primary-900">{editor.id ? `Edit ${noun.toLowerCase()}` : `New ${noun.toLowerCase()}`}</h2>

            <div>
              <label className="label">Name *</label>
              <input className="input" value={editor.form.name} onChange={(e) => setField('name', e.target.value)} required />
            </div>

            <div>
              <label className="label">Description</label>
              <textarea className="input" rows={2} value={editor.form.description} onChange={(e) => setField('description', e.target.value)} />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Price (ETB) *</label>
                <input className="input" type="number" min="0.01" step="0.01" value={editor.form.price} onChange={(e) => setField('price', e.target.value)} required />
              </div>
              <div>
                <label className="label">Section</label>
                <input className="input" value={editor.form.label} onChange={(e) => setField('label', e.target.value)} placeholder={isFood ? 'e.g. Burgers' : 'e.g. Dairy'} />
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={editor.form.available} onChange={(e) => setField('available', e.target.checked)} />
              Available to order
            </label>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-700">Options</h3>
                <button type="button" onClick={addOption} className="text-xs font-semibold text-primary-700 hover:underline">+ Add option</button>
              </div>
              <p className="text-xs text-gray-400">For example Size (Small, Large +50 ETB) or Extras (Cheese +20 ETB).</p>

              {editor.form.options.map((opt, oi) => (
                <div key={oi} className="border border-gray-200 rounded-xl p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input className="input flex-1" placeholder="Option name (e.g. Size)" value={opt.name} onChange={(e) => setOption(oi, { name: e.target.value })} />
                    <label className="text-xs flex items-center gap-1 whitespace-nowrap">
                      <input type="checkbox" checked={opt.required} onChange={(e) => setOption(oi, { required: e.target.checked })} />
                      Required
                    </label>
                    <button type="button" onClick={() => removeOption(oi)} className="text-xs text-red-600 hover:underline">Remove</button>
                  </div>

                  {opt.choices.map((c, ci) => (
                    <div key={ci} className="flex items-center gap-2">
                      <input className="input flex-1" placeholder="Choice (e.g. Large)" value={c.name} onChange={(e) => setChoice(oi, ci, { name: e.target.value })} />
                      <input className="input w-28" type="number" step="0.01" placeholder="+ ETB" value={c.priceDelta} onChange={(e) => setChoice(oi, ci, { priceDelta: e.target.value })} />
                      <button type="button" onClick={() => removeChoice(oi, ci)} className="text-xs text-gray-400 hover:text-red-600">✕</button>
                    </div>
                  ))}
                  <button type="button" onClick={() => addChoice(oi)} className="text-xs font-semibold text-primary-700 hover:underline">+ Add choice</button>
                </div>
              ))}
            </div>

            <div className="flex gap-3 pt-2">
              <button type="button" onClick={() => setEditor(null)} className="flex-1 border border-gray-200 rounded-xl py-2 font-semibold text-gray-600">Cancel</button>
              <button type="submit" disabled={saving} className="flex-1 btn-primary py-2 disabled:opacity-50">{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
