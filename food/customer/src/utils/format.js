export const formatETB = (amount) => `ETB ${Number(amount || 0).toFixed(2)}`;

export const statusLabel = (status) => ({
  PENDING_STORE: 'Waiting for the store',
  PREPARING: 'Being prepared',
  SEARCHING_DRIVER: 'Finding a driver',
  DRIVER_ASSIGNED: 'Driver on the way to the store',
  DRIVER_AT_STORE: 'Driver at the store',
  PICKED_UP: 'Picked up',
  IN_TRANSIT: 'On the way to you',
  DELIVERED: 'Delivered',
  DECLINED: 'Declined by the store',
  CANCELLED: 'Cancelled',
}[status] || status);

export const formatTime = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');
