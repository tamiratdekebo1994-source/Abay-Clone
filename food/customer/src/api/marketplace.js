import { api } from './client';

export const authApi = {
  requestOtp: (phone, purpose) => api.post('/auth/otp/request', { phone, purpose }),
  verifyLogin: (phone, code) => api.post('/auth/otp/verify-login', { phone, code }),
  verifyRegister: (phone, code) => api.post('/auth/otp/verify-register', { phone, code }),
  completeRegister: (body) => api.post('/auth/register/complete', body),
  me: () => api.get('/auth/me'),
};

export const marketApi = {
  stores: (category) => api.get('/marketplace/stores', { params: { category } }),
  catalog: (storeId) => api.get(`/marketplace/stores/${storeId}/catalog`),
  getCart: () => api.get('/cart'),
  setCart: (storeId, lines) => api.put('/cart', { storeId, lines }),
  clearCart: () => api.delete('/cart'),
  paymentMethods: () => api.get('/payment-methods'),
  checkout: (body) => api.post('/customer/checkout', body),
  orders: () => api.get('/customer/orders'),
  track: (orderId) => api.get(`/track/${orderId}`),
  review: (orderId, body) => api.post(`/customer/orders/${orderId}/review`, body),
  reorder: (orderId) => api.post(`/customer/orders/${orderId}/reorder`),
  cancel: (orderId) => api.post(`/customer/orders/${orderId}/cancel`),
};
