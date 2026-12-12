import React, { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { customerAPI, marketAPI } from '../../services/api';
import { FINAL_STATUSES, SHOP_STATUS_LABELS, formatETB, formatTime } from '../../utils/money';

export default function ShopOrderDetail() {
  const { orderId } = useParams();
  const [searchParams] = useSearchParams();
  const placed = searchParams.get('placed') === '1';
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);

  const load = () =>
    marketAPI
      .track(orderId)
      .then(({ data }) => {
        setOrder(data.data);
        setError('');
      })
      .catch((err) => setError(err.response?.data?.message || 'Could not load this order'))
      .finally(() => setLoading(false));

  useEffect(() => {
    load();
  }, [orderId]);

  // Refresh while the order is still moving.
  useEffect(() => {
    if (!order || FINAL_STATUSES.includes(order.status)) return undefined;
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [order?.status, orderId]);

  const sendReview = async () => {
    if (!rating) return;
    setSending(true);
    setError('');
    try {
      await customerAPI.reviewOrder(orderId, { rating, comment: comment.trim() });
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not send your rating');
    } finally {
      setSending(false);
    }
  };

  if (loading) return <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-10 w-10 border-4 border-primary-600 border-t-transparent" /></div>;
  if (!order) return <p className="text-red-600">{error || 'Order not found.'}</p>;

  const canReview = order.status === 'DELIVERED' && !order.customerReview;
  const active = !FINAL_STATUSES.includes(order.status);

  return (
    <div className="space-y-4">
      {placed && <p className="bg-primary text-accent rounded-xl p-4 font-bold text-center">Order placed! We've sent it to the store.</p>}

      <div className="bg-white rounded-xl p-5 shadow-sm">
        <p className="text-sm text-gray-500">Order #{order.orderNumber}</p>
        <p className="text-xl font-black text-gray-900 mt-1">{SHOP_STATUS_LABELS[order.status] || order.status}</p>
        {active && order.readyAt && <p className="text-sm font-semibold text-primary mt-2">Ready around {formatTime(order.readyAt)}</p>}
        {order.store?.storeName && <p className="text-sm text-gray-500 mt-2">From {order.store.storeName}</p>}
        {order.status === 'DECLINED' && order.declineReason && <p className="text-sm text-red-600 mt-2">Reason: {order.declineReason}</p>}
      </div>

      <div className="bg-white rounded-xl p-5 shadow-sm space-y-2">
        <h2 className="font-black text-primary">Items</h2>
        {(order.items || []).map((item, i) => (
          <div key={`${item.itemId}-${i}`} className="flex justify-between text-sm">
            <span>
              {item.quantity} × {item.name}
              {item.optionLabels?.length > 0 && <span className="block text-gray-500">{item.optionLabels.join(' · ')}</span>}
            </span>
            <span>{formatETB(item.lineTotal)}</span>
          </div>
        ))}
        <div className="border-t pt-2 text-sm flex justify-between"><span className="text-gray-500">Subtotal</span><span>{formatETB(order.subtotal)}</span></div>
        <div className="text-sm flex justify-between"><span className="text-gray-500">Delivery</span><span>{formatETB(order.totalAmount)}</span></div>
        <div className="flex justify-between font-black"><span>Total</span><span>{formatETB(order.grandTotal ?? order.totalAmount)}</span></div>
        <p className="text-xs text-gray-500">Paid on delivery · {order.paymentMethod}</p>
      </div>

      <div className="bg-white rounded-xl p-5 shadow-sm text-sm">
        <h2 className="font-black text-primary mb-1">Delivering to</h2>
        <p className="text-gray-700">{order.deliveryAddress}</p>
        {order.deliveryNotes && <p className="text-gray-500 mt-1">Note: {order.deliveryNotes}</p>}
      </div>

      {canReview && (
        <div className="bg-white rounded-xl p-5 shadow-sm space-y-3">
          <h2 className="font-black text-primary">How was your delivery?</h2>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" onClick={() => setRating(n)} className={`text-3xl ${n <= rating ? 'text-accent' : 'text-gray-300'}`} aria-label={`${n} stars`}>★</button>
            ))}
          </div>
          <textarea className="input" rows={2} maxLength={500} placeholder="Anything to add? (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
          <button onClick={sendReview} disabled={!rating || sending} className="btn-primary w-full py-2 disabled:opacity-50">
            {sending ? 'Sending…' : 'Submit rating'}
          </button>
        </div>
      )}

      {order.customerReview && <p className="text-sm text-gray-500">Thanks! You rated this delivery {order.customerReview.rating} ★</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <Link to="/customer" className="block text-center text-sm font-semibold text-primary">← All my orders</Link>
    </div>
  );
}
