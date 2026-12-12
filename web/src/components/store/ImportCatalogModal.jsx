import React, { useState } from 'react';
import { storeAPI } from '../../services/api';
import { CATALOG_TEMPLATE, parseCatalogCsv } from '../../utils/csv';

// Upload a spreadsheet of products. Rows with a known sku update that product.
export default function ImportCatalogModal({ onClose, onImported }) {
  const [parsed, setParsed] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsed({ ...parseCatalogCsv(await file.text()), fileName: file.name });
    setResult(null);
    setError('');
  };

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob([CATALOG_TEMPLATE], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'catalog-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const upload = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await storeAPI.importItems(parsed.rows);
      setResult(data.data);
      onImported();
    } catch (err) {
      setError(err.response?.data?.message || 'Import failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-2xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-black text-primary-900">Import products from a spreadsheet</h2>
          <button onClick={onClose} className="text-gray-400 text-xl">✕</button>
        </div>

        <p className="text-sm text-gray-600">
          Use a CSV file with these columns: <b>name</b> and <b>price</b> (required), and <b>sku</b>, <b>section</b>, <b>description</b>, <b>available</b> (yes/no).
          A product with a known sku is updated; its options are kept.
        </p>
        <button onClick={downloadTemplate} className="text-sm font-semibold text-primary-700 underline">Download a template</button>

        <input type="file" accept=".csv,text/csv" onChange={onFile} className="block w-full text-sm" />

        {parsed && (
          <div className="space-y-3">
            <p className="text-sm">
              <b>{parsed.fileName}</b>: {parsed.rows.length} product{parsed.rows.length === 1 ? '' : 's'} ready
              {parsed.errors.length > 0 && <span className="text-red-600"> · {parsed.errors.length} row{parsed.errors.length === 1 ? '' : 's'} skipped</span>}
            </p>

            {parsed.rows.length > 0 && (
              <div className="overflow-x-auto border rounded-lg">
                <table className="w-full text-xs">
                  <thead className="bg-gray-50"><tr><th className="p-2 text-left">Name</th><th className="p-2 text-left">Price</th><th className="p-2 text-left">Section</th><th className="p-2 text-left">Sku</th></tr></thead>
                  <tbody>
                    {parsed.rows.slice(0, 5).map((r, i) => (
                      <tr key={i} className="border-t"><td className="p-2">{r.name}</td><td className="p-2">{r.price}</td><td className="p-2">{r.section || '—'}</td><td className="p-2">{r.sku || '—'}</td></tr>
                    ))}
                  </tbody>
                </table>
                {parsed.rows.length > 5 && <p className="text-xs text-gray-400 p-2">and {parsed.rows.length - 5} more…</p>}
              </div>
            )}

            {parsed.errors.length > 0 && (
              <ul className="text-sm text-red-700 list-disc pl-5">
                {parsed.errors.slice(0, 10).map((e, i) => <li key={i}>Line {e.line}: {e.message}</li>)}
              </ul>
            )}
          </div>
        )}

        {result && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm space-y-1">
            <p className="font-bold text-green-800">Import finished: {result.created} added, {result.updated} updated.</p>
            {result.errors.length > 0 && (
              <ul className="text-red-700 list-disc pl-5">{result.errors.map((e, i) => <li key={i}>Row {e.row}: {e.message}</li>)}</ul>
            )}
          </div>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex gap-3 pt-2">
          <button onClick={onClose} className="flex-1 border border-gray-200 rounded-xl py-2 font-semibold text-gray-600">Close</button>
          <button onClick={upload} disabled={busy || !parsed || parsed.rows.length === 0} className="flex-1 btn-primary py-2 disabled:opacity-50">
            {busy ? 'Importing…' : `Import ${parsed?.rows.length || 0} products`}
          </button>
        </div>
      </div>
    </div>
  );
}
