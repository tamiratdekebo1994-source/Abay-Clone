import React, { useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useSelector, useDispatch } from 'react-redux';
import { loadUser } from './store/authSlice';

// Pages
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import StoreDashboard from './pages/store/StoreDashboard';
import CreateOrder from './pages/store/CreateOrder';
import StoreOrders from './pages/store/StoreOrders';
import OrderTracking from './pages/store/OrderTracking';
import AdminDashboard from './pages/admin/AdminDashboard';
import AdminDrivers from './pages/admin/AdminDrivers';
import AdminStores from './pages/admin/AdminStores';
import AdminOrders from './pages/admin/AdminOrders';
import AdminWithdrawals from './pages/admin/AdminWithdrawals';
import AdminSurge from './pages/admin/AdminSurge';
import AdminEarningsPage from './pages/admin/AdminEarningsPage';
import AdminFinancialPage from './pages/admin/AdminFinancialPage';
import AdminCustomersPage from './pages/admin/AdminCustomersPage';
import AdminPromoCodesPage from './pages/admin/AdminPromoCodesPage';
import AdminAuditLogsPage from './pages/admin/AdminAuditLogsPage';
import AdminFraudPage from './pages/admin/AdminFraudPage';
import AdminSettingsPage from './pages/admin/AdminSettingsPage';
import StoreProfile from './pages/store/StoreProfile';
import StoreCatalog from './pages/store/StoreCatalog';
import PaymentResult from './pages/store/PaymentResult';
import CustomerAuthPage from './pages/customer/CustomerAuthPage';
import CustomerOrdersPage from './pages/customer/CustomerOrdersPage';
import ShopLayout from './components/shop/ShopLayout';
import ShopBrowse from './pages/shop/ShopBrowse';
import ShopStore from './pages/shop/ShopStore';
import ShopCart from './pages/shop/ShopCart';
import ShopCheckout from './pages/shop/ShopCheckout';
import ShopOrderDetail from './pages/shop/ShopOrderDetail';
import Layout from './components/Layout';
import TrackingPage from './pages/TrackingPage';

function PrivateRoute({ children, roles }) {
  const { isAuthenticated, user, isLoading } = useSelector((s) => s.auth);
  if (isLoading) return <div className="flex items-center justify-center min-h-screen"><div className="animate-spin rounded-full h-12 w-12 border-4 border-primary-600 border-t-transparent" /></div>;
  if (!isAuthenticated) return <Navigate to={roles?.includes('CUSTOMER') ? '/customer/login' : '/login'} replace />;
  if (roles && !roles.includes(user?.role)) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  const dispatch = useDispatch();
  const { user } = useSelector((s) => s.auth);

  useEffect(() => {
    dispatch(loadUser());
  }, []);

  return (
    <Routes>
      {/* Public routes — no auth required */}
      <Route path="/track/:orderId" element={<TrackingPage />} />

      <Route path="/login" element={<LoginPage />} />
      <Route path="/store/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />

      {/* Customer Routes — phone OTP sign-in, own page (no sidebar layout) */}
      <Route path="/customer/login" element={<CustomerAuthPage />} />
      <Route path="/customer" element={<PrivateRoute roles={['CUSTOMER']}><CustomerOrdersPage /></PrivateRoute>} />

      {/* Customer ordering: browse, basket, checkout, order tracking */}
      <Route path="/shop" element={<PrivateRoute roles={['CUSTOMER']}><ShopLayout /></PrivateRoute>}>
        <Route index element={<ShopBrowse />} />
        <Route path="stores/:storeId" element={<ShopStore />} />
        <Route path="cart" element={<ShopCart />} />
        <Route path="checkout" element={<ShopCheckout />} />
        <Route path="orders/:orderId" element={<ShopOrderDetail />} />
      </Route>

      {/* Store Routes */}
      <Route path="/store" element={<PrivateRoute roles={['STORE']}><Layout /></PrivateRoute>}>
        <Route index element={<StoreDashboard />} />
        <Route path="orders" element={<StoreOrders />} />
        <Route path="catalog" element={<StoreCatalog />} />
        <Route path="orders/new" element={<CreateOrder />} />
        <Route path="orders/:orderId/track" element={<OrderTracking />} />
        <Route path="orders/:orderId/payment-result" element={<PaymentResult />} />
        <Route path="profile" element={<StoreProfile />} />
      </Route>

      {/* Admin Routes */}
      <Route path="/admin" element={<PrivateRoute roles={['ADMIN']}><Layout /></PrivateRoute>}>
        <Route index element={<AdminDashboard />} />
        <Route path="drivers" element={<AdminDrivers />} />
        <Route path="drivers/earnings" element={<AdminEarningsPage />} />
        <Route path="stores" element={<AdminStores />} />
        <Route path="orders" element={<AdminOrders />} />
        <Route path="withdrawals" element={<AdminWithdrawals />} />
        <Route path="surge" element={<AdminSurge />} />
        <Route path="reports/financial" element={<AdminFinancialPage />} />
        <Route path="customers" element={<AdminCustomersPage />} />
        <Route path="promo-codes" element={<AdminPromoCodesPage />} />
        <Route path="audit-logs" element={<AdminAuditLogsPage />} />
        <Route path="fraud" element={<AdminFraudPage />} />
        <Route path="settings" element={<AdminSettingsPage />} />
      </Route>

      {/* Default redirect based on role */}
      <Route path="/" element={
        <PrivateRoute>
          {user?.role === 'ADMIN' ? <Navigate to="/admin" replace /> :
           user?.role === 'STORE' ? <Navigate to="/store" replace /> :
           user?.role === 'CUSTOMER' ? <Navigate to="/customer" replace /> :
           <Navigate to="/login" replace />}
        </PrivateRoute>
      } />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
