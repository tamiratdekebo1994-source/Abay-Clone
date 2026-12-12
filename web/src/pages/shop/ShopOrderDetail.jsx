import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { customerAPI, marketAPI } from '../../services/api';
import { useShopLang } from '../../context/ShopLanguageContext';
import { useShopCart } from '../../context/ShopCartContext';
import { FINAL_STATUSES, formatETB, formatTime } from '../../utils/money';

export default function ShopOrderDetail() {
  const { orderId } = useParams();
  const { t } = useShopLang();
  const [searchParams] = useSearchParams();
  const placed = searchParams.get('placed') === '1';
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [reordering, setReordering] = useState(false);
  const { cart, refresh } = useShopCart();
  const navigate = useNavigate();

  const load = () =>
    marketAPI
      .track(orderId)
      .then(({ data }) => {
        setOrder(data.data);
        setError('');
      })
      .catch((err) => setError(err.response?.data?.message || t('orderNotFound')))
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
      setError(err.response?.data?.message || t('genericError'));
    } finally {
      setSending(false);
    }
  };

  if (loading) return <div className="flex justify-center py-16"><div className="animate-spin rounded-full h-10 w-10 border-4 border-primary-600 border-t-transparent" /></div>;
  if (!order) return <p className="text-red-600">{error || t('orderNotFound')}</p>;

  const orderAgain = async () => {
    const otherStore = cart.storeId && cart.storeId !== order.storeDocId && cart.lines.length > 0;
    if (otherStore && !window.confirm(t('replaceBasketBody', { store: order.store?.storeName || '' }))) return;
    setReordering(true);
    setError('');
    try {
      const { data } = await marketAPI.reorder(orderId);
      await refresh();
      navigate('/shop/cart', { state: { skipped: (data.data.skipped || []).map((s) => s.name) } });
    } catch (err) {
      setError(err.response?.data?.data?.skipped ? t('reorderNone') : err.response?.data?.message || t('genericError'));
    } finally {
      setReordering(false);
    }
  };

  const cancelOrder = async () => {
    if (!window.confirm(t('cancelConfirm'))) return;
    setError('');
    try {
      await marketAPI.cancel(orderId);
      await load();
    } catch (err) {
      setError(err.response?.data?.code === 'CANNOT_CANCEL' ? t('cannotCancelNow') : err.response?.data?.message || t('genericError'));
    }
  };

  const canReview = order.status === 'DELIVERED' && !order.customerReview;
  const active = !FINAL_STATUSES.includes(order.status);

  return (
    <div className="space-y-4">
      {placed && <p className="bg-primary text-accent rounded-xl p-4 font-bold text-center">{t('orderPlaced')}</p>}

      <div className="bg-white rounded-xl p-5 shadow-sm">
        <p className="text-sm text-gray-500">{t('orderNumber', { number: order.orderNumber })}</p>
        <p className="text-xl font-black text-gray-900 mt-1">{t(`status.${order.status}`)}</p>
        {active && order.readyAt && <p className="text-sm font-semibold text-primary mt-2">{t('readyAround', { time: formatTime(order.readyAt) })}</p>}
        {order.store?.storeName && <p className="text-sm text-gray-500 mt-2">{t('fromStore', { store: order.store.storeName })}</p>}
        {order.status === 'DECLINED' && order.declineReason && <p className="text-sm text-red-600 mt-2">{t('declinedReason', { reason: order.declineReason })}</p>}
      </div>

      <div className="bg-white rounded-xl p-5 shadow-sm space-y-2">
        <h2 className="font-black text-primary">{t('items')}</h2>
        {(order.items || []).map((item, i) => (
          <div key={`${item.itemId}-${i}`} className="flex justify-between text-sm">
            <span>
              {item.quantity} × {item.name}
              {item.optionLabels?.length > 0 && <span className="block text-gray-500">{item.optionLabels.join(' · ')}</span>}
            </span>
            <span>{formatETB(item.lineTotal)}</span>
          </div>
        ))}
        <div className="border-t pt-2 text-sm flex justify-between"><span className="text-gray-500">{t('subtotal')}</span><span>{formatETB(order.subtotal)}</span></div>
        <div className="text-sm flex justify-between"><span className="text-gray-500">{t('delivery')}</span><span>{formatETB(order.totalAmount)}</span></div>
        <div className="flex justify-between font-black"><span>{t('total')}</span><span>{formatETB(order.grandTotal ?? order.totalAmount)}</span></div>
        <p className="text-xs text-gray-500">{t('paidOnDelivery', { method: order.paymentMethod })}</p>
      </div>

      <div className="bg-white rounded-xl p-5 shadow-sm text-sm">
        <h2 className="font-black text-primary mb-1">{t('deliveringTo')}</h2>
        <p className="text-gray-700">{order.deliveryAddress}</p>
        {order.deliveryNotes && <p className="text-gray-500 mt-1">{t('note', { note: order.deliveryNotes })}</p>}
      </div>

      {order.status === 'PENDING_STORE' && (
        <button onClick={cancelOrder} className="w-full border border-red-300 text-red-700 rounded-xl py-3 font-bold">
          {t('cancelOrder')}
        </button>
      )}

      {FINAL_STATUSES.includes(order.status) && (
        <button onClick={orderAgain} disabled={reordering} className="btn-primary w-full py-3 disabled:opacity-50">
          {t('orderAgain')}
        </button>
      )}

      {canReview && (
        <div className="bg-white rounded-xl p-5 shadow-sm space-y-3">
          <h2 className="font-black text-primary">{t('rateTitle')}</h2>
          <div className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" onClick={() => setRating(n)} className={`text-3xl ${n <= rating ? 'text-accent' : 'text-gray-300'}`} aria-label={`${n} stars`}>★</button>
            ))}
          </div>
          <textarea className="input" rows={2} maxLength={500} placeholder={t('addComment')} value={comment} onChange={(e) => setComment(e.target.value)} />
          <button onClick={sendReview} disabled={!rating || sending} className="btn-primary w-full py-2 disabled:opacity-50">
            {sending ? t('sending') : t('submitRating')}
          </button>
        </div>
      )}

      {order.customerReview && <p className="text-sm text-gray-500">{t('thanksRated', { stars: order.customerReview.rating })}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <Link to="/customer" className="block text-center text-sm font-semibold text-primary">{t('myOrders')} →</Link>
    </div>
  );
}
