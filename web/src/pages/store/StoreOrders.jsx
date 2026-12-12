import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { orderAPI, storeAPI } from '../../services/api';
import { whatsappShareUrl, smsShareUrl } from '../../utils/shareLinks';

const FRONTEND_URL = window.location.origin;

const STATUS_CONFIG = {
  PENDING: { label: 'Pending', class: 'badge-gray' },
  PENDING_STORE: { label: 'New — answer now', class: 'badge-yellow' },
  PREPARING: { label: 'Preparing', class: 'badge-blue' },
  DECLINED: { label: 'Declined', class: 'badge-red' },
  SEARCHING_DRIVER: { label: 'Finding Driver', class: 'badge-yellow' },
  DRIVER_ASSIGNED: { label: 'Driver Assigned', class: 'badge-blue' },
  DRIVER_AT_STORE: { label: 'At Pickup', class: 'badge-blue' },
  PICKED_UP: { label: 'Picked Up', class: 'badge-blue' },
  IN_TRANSIT: { label: 'In Transit', class: 'badge-blue' },
  DELIVERED: { label: 'Delivered', class: 'badge-green' },
  CANCELLED: { label: 'Cancelled', class: 'badge-red' },
  FAILED: { label: 'Failed', class: 'badge-red' },
};

// Firestore timestamps arrive as { _seconds } over JSON.
const toMillis = (ts) => (ts?._seconds ? ts._seconds * 1000 : ts ? new Date(ts).getTime() : null);

// Store decisions on marketplace orders: accept or decline new orders, and extend prep time for food.
function StoreOrderActions({ order, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [prep, setPrep] = useState(order.orderType === 'FOOD' ? 20 : 0);
  const [error, setError] = useState('');

  const run = async (action) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await onChanged();
    } catch (err) {
      setError(err.response?.data?.message || err.message);
    } finally {
      setBusy(false);
    }
  };

  if (order.status === 'PENDING_STORE') {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        {order.orderType === 'FOOD' && (
          <label className="text-xs flex items-center gap-1">
            Ready in
            <input
              type="number"
              min="0"
              max="180"
              className="input w-16 py-1"
              value={prep}
              onChange={(e) => setPrep(e.target.value)}
            />
            min
          </label>
        )}
        <button
          disabled={busy}
          onClick={() => run(() => storeAPI.acceptOrder(order.id, Number(prep) || 0))}
          className="text-xs font-bold bg-green-600 text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
        >
          Accept
        </button>
        <button
          disabled={busy}
          onClick={() => {
            const reason = window.prompt('Reason for declining (optional):');
            if (reason === null) return;
            run(() => storeAPI.declineOrder(order.id, reason));
          }}
          className="text-xs font-bold text-red-600 border border-red-200 px-3 py-1.5 rounded-lg disabled:opacity-50"
        >
          Decline
        </button>
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
    );
  }

  if (order.status === 'PREPARING') {
    const readyMs = toMillis(order.readyAt);
    const minutesLeft = readyMs ? Math.max(0, Math.ceil((readyMs - Date.now()) / 60000)) : 0;
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-gray-500">
          {readyMs ? `Ready ~${new Date(readyMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Preparing'}
        </span>
        <button
          disabled={busy}
          onClick={() => run(() => storeAPI.updatePrepTime(order.id, Math.min(180, minutesLeft + 10)))}
          className="text-xs font-bold text-primary-700 border border-primary-200 px-3 py-1.5 rounded-lg disabled:opacity-50"
        >
          +10 min
        </button>
        {error && <span className="text-xs text-red-600">{error}</span>}
      </div>
    );
  }

  return null;
}

export default function StoreOrders() {
  const [orders, setOrders] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState(null);
  const [copiedId, setCopiedId] = useState(null);

  useEffect(() => {
    loadOrders();
  }, [statusFilter, page]);

  const copyTrackingLink = (orderId) => {
    const url = `${FRONTEND_URL}/track/${orderId}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedId(orderId);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const loadOrders = async () => {
    setIsLoading(true);
    try {
      const { data } = await orderAPI.getMyOrders({ status: statusFilter || undefined, page, limit: 15 });
      setOrders(data.data.orders);
      setPagination(data.data.pagination);
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-black text-gray-900">My Orders</h1>
          <p className="text-gray-500 text-sm mt-1">የእኔ ትዕዛዞች</p>
        </div>
        <Link to="/store/orders/new" className="btn-primary flex items-center gap-2">
          <span>➕</span> New Order
        </Link>
      </div>

      {/* Filters */}
      <div className="card p-4">
        <div className="flex flex-wrap gap-2">
          {['', 'SEARCHING_DRIVER', 'IN_TRANSIT', 'DELIVERED', 'CANCELLED'].map((s) => (
            <button
              key={s}
              onClick={() => { setStatusFilter(s); setPage(1); }}
              className={`px-4 py-2 text-sm rounded-lg font-medium transition-colors ${
                statusFilter === s
                  ? 'bg-accent text-primary'
                  : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {s === '' ? 'All Orders' : STATUS_CONFIG[s]?.label || s}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="card p-0 overflow-hidden">
        {isLoading ? (
          <div className="flex items-center justify-center h-40">
            <div className="animate-spin rounded-full h-8 w-8 border-4 border-primary-600 border-t-transparent" />
          </div>
        ) : orders.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <div className="text-5xl mb-4">📭</div>
            <p className="font-medium">No orders found</p>
            <p className="text-sm mt-1">ምንም ትዕዛዝ አልተገኘም</p>
          </div>
        ) : (
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr className="text-left text-xs font-semibold text-gray-500 uppercase">
                <th className="px-6 py-4">Order #</th>
                <th className="px-6 py-4">Recipient</th>
                <th className="px-6 py-4">Destination</th>
                <th className="px-6 py-4">Amount</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4">Date</th>
                <th className="px-6 py-4">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {orders.map((order) => {
                const status = STATUS_CONFIG[order.status] || { label: order.status, class: 'badge-gray' };
                const isActive = ['DRIVER_ASSIGNED', 'DRIVER_AT_STORE', 'PICKED_UP', 'IN_TRANSIT'].includes(order.status);
                return (
                  <tr key={order.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4">
                      <span className="font-bold text-primary-700 text-sm">#{order.orderNumber}</span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-sm font-medium">{order.recipientName}</div>
                      <div className="text-xs text-gray-400">{order.recipientPhone}</div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-sm text-gray-700 max-w-xs truncate">{order.deliveryAddress}</div>
                      <div className="text-xs text-gray-400">{order.distanceKm?.toFixed(1)} km</div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-sm font-bold">ETB {order.totalAmount?.toFixed(2)}</div>
                    </td>
                    <td className="px-6 py-4">
                      <span className={status.class}>{status.label}</span>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-xs text-gray-500">
                        {new Date(order.createdAt).toLocaleDateString('en-ET', { day: 'numeric', month: 'short' })}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <StoreOrderActions order={order} onChanged={loadOrders} />
                        {isActive && (
                          <Link to={`/store/orders/${order.id}/track`} className="text-xs text-primary-600 hover:underline font-semibold">
                            Track →
                          </Link>
                        )}
                        {(isActive || order.status === 'DELIVERED') && (
                          <button
                            onClick={() => copyTrackingLink(order.id)}
                            className="text-xs text-gray-400 hover:text-gray-700 transition-colors"
                            title="Copy tracking link for customer"
                          >
                            {copiedId === order.id ? '✓ Copied' : '🔗'}
                          </button>
                        )}
                        {(isActive || order.status === 'DELIVERED') && order.recipientPhone && (
                          <>
                            <a
                              href={whatsappShareUrl({ phone: order.recipientPhone, orderNumber: order.orderNumber, orderId: order.id })}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-green-700 hover:underline font-semibold"
                              title="Send tracking link on WhatsApp"
                            >
                              WhatsApp
                            </a>
                            <a
                              href={smsShareUrl({ phone: order.recipientPhone, orderNumber: order.orderNumber, orderId: order.id })}
                              className="text-xs text-primary-600 hover:underline font-semibold"
                              title="Send tracking link by SMS"
                            >
                              SMS
                            </a>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* Pagination */}
        {pagination && pagination.pages > 1 && (
          <div className="flex items-center justify-between px-6 py-4 border-t border-gray-200">
            <p className="text-sm text-gray-500">
              Showing {orders.length} of {pagination.total} orders
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="btn-secondary text-sm py-1.5 px-3 disabled:opacity-40"
              >
                ← Prev
              </button>
              <span className="text-sm text-gray-600 flex items-center px-3">
                {page} / {pagination.pages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(pagination.pages, p + 1))}
                disabled={page === pagination.pages}
                className="btn-secondary text-sm py-1.5 px-3 disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
