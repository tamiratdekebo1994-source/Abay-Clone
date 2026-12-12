import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { marketAPI } from '../../services/api';
import { useShopCart } from '../../context/ShopCartContext';
import { formatETB } from '../../utils/money';

export default function ShopCheckout() {
  const { cart, refresh } = useShopCart();
  const navigate = useNavigate();
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [coords, setCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [methods, setMethods] = useState([]);
  const [method, setMethod] = useState('CASH');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    marketAPI
      .paymentMethods()
      .then(({ data }) => setMethods(data.data.methods))
      .catch((err) => setError(err.response?.data?.message || 'Could not load payment options'));
  }, []);

  const useMyLocation = () => {
    setError('');
    if (!navigator.geolocation) {
      setError('Location is not available on this device. Enter your address and mark it on a map later.');
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      () => {
        setError('Allow location access so the driver can find you.');
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 15000 }
    );
  };

  const placeOrder = async (e) => {
    e.preventDefault();
    setError('');
    if (!address.trim()) return setError('Enter your delivery address.');
    if (!coords) return setError('Tap "Use my location" so the driver can find you.');

    setBusy(true);
    try {
      const { data } = await marketAPI.checkout({
        deliveryAddress: address.trim(),
        deliveryNotes: notes.trim() || undefined,
        deliveryLat: coords.lat,
        deliveryLng: coords.lng,
        paymentMethod: method,
      });
      await refresh();
      navigate(`/shop/orders/${data.data.id}?placed=1`, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || 'Could not place your order');
    } finally {
      setBusy(false);
    }
  };

  if (cart.lines.length === 0) {
    return <p className="text-center text-gray-500 py-16">Your basket is empty.</p>;
  }

  return (
    <form onSubmit={placeOrder} className="space-y-5">
      <h1 className="text-2xl font-black text-gray-900">Checkout</h1>

      <section className="bg-white rounded-xl p-4 shadow-sm space-y-3">
        <h2 className="font-black text-primary">Delivery</h2>
        <textarea
          className="input"
          rows={2}
          placeholder="Street, building, landmark"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <input className="input" placeholder="Notes for the driver (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <button type="button" onClick={useMyLocation} disabled={locating} className="w-full border border-primary text-primary rounded-lg py-2 font-bold text-sm">
          {locating ? 'Getting your location…' : coords ? '✓ Location set — tap to update' : 'Use my location'}
        </button>
      </section>

      <section className="bg-white rounded-xl p-4 shadow-sm space-y-2">
        <h2 className="font-black text-primary">Payment</h2>
        {methods.map((m) => (
          <label
            key={m.code}
            className={`flex items-center justify-between rounded-lg border p-3 ${m.available ? 'cursor-pointer' : 'opacity-60'} ${method === m.code ? 'border-primary bg-primary-50' : 'border-gray-200'}`}
          >
            <span className="flex items-center gap-2 font-semibold">
              <input type="radio" name="payment" value={m.code} disabled={!m.available} checked={method === m.code} onChange={() => setMethod(m.code)} />
              {m.label}
            </span>
            {!m.available && <span className="text-xs italic text-gray-500">Coming soon</span>}
          </label>
        ))}
      </section>

      <section className="bg-white rounded-xl p-4 shadow-sm space-y-1 text-sm">
        <div className="flex justify-between"><span className="text-gray-500">Items</span><span>{cart.lines.reduce((n, l) => n + l.quantity, 0)}</span></div>
        <div className="flex justify-between font-black"><span>Subtotal</span><span>{formatETB(cart.subtotal)}</span></div>
        <p className="text-xs text-gray-400 pt-1">The delivery fee is added when you place the order.</p>
      </section>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button type="submit" disabled={busy} className="btn-primary w-full py-3 disabled:opacity-50">
        {busy ? 'Placing order…' : 'Place order'}
      </button>
    </form>
  );
}
