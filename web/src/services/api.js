import axios from 'axios';
import { auth } from './firebase';

const API_ORIGIN = import.meta.env.VITE_API_BASE_URL || 'https://europe-west1-abay-clone-project-36721.cloudfunctions.net/api';

export const SOCKET_URL = API_ORIGIN || '/';

// Use direct Cloud Function URL
const baseURL = API_ORIGIN;

console.log('API Base URL:', baseURL);

const api = axios.create({
  baseURL,
  timeout: 60000, // Increased timeout to 60 seconds
  headers: { 'Content-Type': 'application/json' },
});

// Firebase sessions (admin and store) get a fresh ID token on every request.
// Phone-code sessions (customers, new sign-ups) use the token saved at sign-in.
export async function getAuthToken() {
  if (auth.currentUser) return auth.currentUser.getIdToken();
  return localStorage.getItem('accessToken');
}

api.interceptors.request.use(async (config) => {
  const token = await getAuthToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('accessToken');
      localStorage.removeItem('userId');
      window.location.href = '/login';
    }
    return Promise.reject(error);
  }
);

export const authAPI = {
  me: () => api.get('/auth/me'),
  register: (data) => api.post('/register', data),
  requestOtp: (phone, purpose) => api.post('/auth/otp/request', { phone, purpose }),
  verifyOtpRegister: (phone, code) => api.post('/auth/otp/verify-register', { phone, code }),
  verifyOtpLogin: (phone, code) => api.post('/auth/otp/verify-login', { phone, code }),
  completeRegistration: (data) => api.post('/auth/register/complete', data),
};

export const customerAPI = {
  getOrders: () => api.get('/customer/orders'),
  reviewOrder: (orderId, data) => api.post(`/customer/orders/${orderId}/review`, data),
};

export const driverAPI = {
  list: () => api.get('/drivers'),
  create: (data) => api.post('/drivers', data),
};

export const storeAPI = {
  register: (data) => api.post('/store/register', data),
  getDashboard: () => api.get('/store/dashboard'),
  getProfile: () => api.get('/store/profile'),
  updateProfile: (data) => api.patch('/store/profile', data),
  getCatalog: () => api.get('/store/catalog'),
  importItems: (rows) => api.post('/store/catalog/import', { rows }),
  createItem: (data) => api.post('/store/catalog', data),
  updateItem: (itemId, data) => api.patch(`/store/catalog/${itemId}`, data),
  deleteItem: (itemId) => api.delete(`/store/catalog/${itemId}`),
  acceptOrder: (orderId, prepMinutes) => api.post(`/store/orders/${orderId}/accept`, { prepMinutes }),
  declineOrder: (orderId, reason) => api.post(`/store/orders/${orderId}/decline`, { reason }),
  updatePrepTime: (orderId, prepMinutes) => api.patch(`/store/orders/${orderId}/prep-time`, { prepMinutes }),
};

export const orderAPI = {
  create: (data) => api.post('/orders', data),
  estimate: (data) => api.post('/orders/estimate', data),
  getMyOrders: (params) => api.get('/orders', { params }),
  getOrder: (id) => api.get(`/orders/${id}`),
};

export const adminAPI = {
  getDashboard: () => api.get('/admin/dashboard'),
  getAnalytics: (period) => api.get('/admin/analytics', { params: { period } }),
  getDrivers: (params) => api.get('/admin/drivers', { params }),
  approveDriver: (driverId, action) => api.post(`/admin/drivers/${driverId}/action`, { action }),
  getDriverEarnings: (params) => api.get('/admin/drivers/earnings', { params }),
  getAllOrders: (params) => api.get('/admin/orders', { params }),
  getStores: (params) => api.get('/admin/stores', { params }),
  updateStoreStatus: (storeId, action) => api.patch(`/admin/stores/${storeId}/status`, { action }),
  getCustomers: (params) => api.get('/admin/customers', { params }),
  blockCustomer: (id, reason) => api.patch(`/admin/customers/${id}/block`, { reason }),
  unblockCustomer: (id) => api.patch(`/admin/customers/${id}/unblock`),
  getPromoCodes: (params) => api.get('/admin/promo-codes', { params }),
  createPromoCode: (data) => api.post('/admin/promo-codes', data),
  deactivatePromoCode: (id) => api.patch(`/admin/promo-codes/${id}/deactivate`),
  getSurge: () => api.get('/admin/surge'),
  setSurge: (city, multiplier) => api.post('/admin/surge', { city, multiplier }),
  getFinancialReport: (period) => api.get('/admin/financial-reports', { params: { period } }),
  getAuditLogs: (params) => api.get('/admin/audit-logs', { params }),
  getFraudFlags: (params) => api.get('/admin/fraud-flags', { params }),
  createFraudFlag: (data) => api.post('/admin/fraud-flags', data),
  resolveFraudFlag: (id, data) => api.patch(`/admin/fraud-flags/${id}/resolve`, data),
  getCommissionSettings: () => api.get('/admin/settings/commission'),
  updateCommissionSettings: (data) => api.patch('/admin/settings/commission', data),
};

export const chatAPI = {
  getMessages: (orderId) => api.get(`/chat/order/${orderId}`),
  sendMessage: (orderId, message) => api.post(`/chat/order/${orderId}`, { message }),
};

export const walletAPI = {
  getPendingWithdrawals: (status) => api.get('/wallet/pending', { params: { status } }),
  processWithdrawal: (id, data) => api.patch(`/wallet/${id}/process`, data),
};

export const notificationAPI = {
  list: (params) => api.get('/notifications', { params }),
  markAllRead: () => api.patch('/notifications/read-all'),
  markRead: (id) => api.patch(`/notifications/${id}/read`),
};

export async function downloadCSV(path, filename) {
  const token = await getAuthToken();
  const res = await fetch(`${API_ORIGIN}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) throw new Error(`Export failed: ${res.status}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export default api;

// Customer ordering (ET Spark shop). Same endpoints the customer mobile app uses.
export const marketAPI = {
  stores: (category) => api.get('/marketplace/stores', { params: { category } }),
  catalog: (storeId) => api.get(`/marketplace/stores/${storeId}/catalog`),
  getCart: () => api.get('/cart'),
  setCart: (storeId, lines) => api.put('/cart', { storeId, lines }),
  clearCart: () => api.delete('/cart'),
  paymentMethods: () => api.get('/payment-methods'),
  checkout: (data) => api.post('/customer/checkout', data),
  track: (orderId) => api.get(`/track/${orderId}`),
  reorder: (orderId) => api.post(`/customer/orders/${orderId}/reorder`),
  cancel: (orderId) => api.post(`/customer/orders/${orderId}/cancel`),
};
