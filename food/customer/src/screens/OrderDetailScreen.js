import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useLang } from '../context/LanguageContext';
import { useCart } from '../context/CartContext';
import { COLORS } from '../config';
import { formatETB, formatTime } from '../utils/format';

const FINAL_STATUSES = ['DELIVERED', 'DECLINED', 'CANCELLED'];

export default function OrderDetailScreen({ route, navigation }) {
  const { orderId, placed } = route.params;
  const { t } = useLang();
  const { cart, refresh, replace } = useCart();
  const [reordering, setReordering] = useState(false);
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);

  const load = async () => {
    try {
      const { data } = await marketApi.track(orderId);
      setOrder(data.data);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  // Keep the status fresh while the order is still moving.
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (order && FINAL_STATUSES.includes(order.status)) return;
      load();
    }, 15000);
    return () => clearInterval(timer);
  }, [orderId, order?.status]);

  const sendReview = async () => {
    if (!rating) return;
    setSending(true);
    try {
      await marketApi.review(orderId, { rating, comment: comment.trim() });
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  };

  if (loading && !order) return <ActivityIndicator style={styles.loader} color={COLORS.primary} />;
  if (!order) return <Text style={styles.error}>{error || t('orderNotFound')}</Text>;

  const reorderNow = async () => {
    setReordering(true);
    try {
      const { data } = await marketApi.reorder(orderId);
      await refresh();
      navigation.navigate('Cart', { skipped: (data.data.skipped || []).map((s) => s.name) });
    } catch (err) {
      Alert.alert(t('couldNotUpdateBasket'), err.response?.data?.data?.skipped ? t('reorderNone') : errorMessage(err));
    } finally {
      setReordering(false);
    }
  };

  const orderAgain = () => {
    const otherStore = cart.storeId && cart.storeId !== order.storeDocId && cart.lines.length > 0;
    if (otherStore) {
      Alert.alert(t('replaceBasketTitle'), t('replaceBasketBody', { store: order.store?.storeName || '' }), [
        { text: t('keepBasket'), style: 'cancel' },
        { text: t('replace'), onPress: reorderNow },
      ]);
    } else {
      reorderNow();
    }
  };

  const cancelNow = async () => {
    try {
      await marketApi.cancel(orderId);
      await load();
    } catch (err) {
      Alert.alert(t('cancelOrder'), err.response?.data?.code === 'CANNOT_CANCEL' ? t('cannotCancelNow') : errorMessage(err));
    }
  };

  const cancelOrder = () => {
    Alert.alert(t('cancelOrder'), t('cancelConfirm'), [
      { text: t('cancel'), style: 'cancel' },
      { text: t('cancelOrder'), style: 'destructive', onPress: cancelNow },
    ]);
  };

  const canReview = order.status === 'DELIVERED' && !order.customerReview;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.container} contentContainerStyle={styles.content}>
      {placed ? <Text style={styles.placed}>{t('orderPlaced')}</Text> : null}

      <View style={styles.card}>
        <Text style={styles.orderNumber}>{t('orderNumber', { number: order.orderNumber })}</Text>
        <Text style={styles.status}>{t(`status.${order.status}`)}</Text>
        {order.readyAt && !FINAL_STATUSES.includes(order.status) ? (
          <Text style={styles.ready}>{t('readyAround', { time: formatTime(order.readyAt) })}</Text>
        ) : null}
        {order.store?.storeName ? <Text style={styles.meta}>{t('fromStore', { store: order.store.storeName })}</Text> : null}
        {order.status === 'DECLINED' && order.declineReason ? <Text style={styles.meta}>{t('declinedReason', { reason: order.declineReason })}</Text> : null}
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>{t('items')}</Text>
        {(order.items || []).map((item, i) => (
          <View key={`${item.itemId}-${i}`} style={styles.itemRow}>
            <Text style={styles.itemText}>
              {item.quantity} × {item.name}
              {item.optionLabels?.length ? `\n${item.optionLabels.join(' · ')}` : ''}
            </Text>
            <Text style={styles.itemText}>{formatETB(item.lineTotal)}</Text>
          </View>
        ))}
        <View style={styles.totalRow}>
          <Text style={styles.meta}>{t('subtotal')}</Text>
          <Text style={styles.meta}>{formatETB(order.subtotal)}</Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.meta}>{t('delivery')}</Text>
          <Text style={styles.meta}>{formatETB(order.totalAmount)}</Text>
        </View>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>{t('total')}</Text>
          <Text style={styles.totalLabel}>{formatETB(order.grandTotal ?? order.totalAmount)}</Text>
        </View>
        <Text style={styles.meta}>{t('paidOnDelivery', { method: order.paymentMethod })}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.section}>{t('deliveringTo')}</Text>
        <Text style={styles.meta}>{order.deliveryAddress}</Text>
        {order.deliveryNotes ? <Text style={styles.meta}>{t('note', { note: order.deliveryNotes })}</Text> : null}
      </View>

      {order.status === 'PENDING_STORE' && (
        <Pressable style={styles.cancelButton} onPress={cancelOrder}>
          <Text style={styles.cancelText}>{t('cancelOrder')}</Text>
        </Pressable>
      )}

      {FINAL_STATUSES.includes(order.status) && (
        <Pressable style={[styles.button, reordering && styles.disabled]} onPress={orderAgain} disabled={reordering}>
          <Text style={styles.buttonText}>{t('orderAgain')}</Text>
        </Pressable>
      )}

      {canReview && (
        <View style={styles.card}>
          <Text style={styles.section}>{t('rateTitle')}</Text>
          <View style={styles.stars}>
            {[1, 2, 3, 4, 5].map((n) => (
              <Pressable key={n} onPress={() => setRating(n)}>
                <Text style={[styles.star, n <= rating && styles.starOn]}>★</Text>
              </Pressable>
            ))}
          </View>
          <TextInput style={styles.input} value={comment} onChangeText={setComment} placeholder={t('addComment')} maxLength={500} />
          <Pressable style={[styles.button, (!rating || sending) && styles.disabled]} onPress={sendReview} disabled={!rating || sending}>
            <Text style={styles.buttonText}>{sending ? t('sending') : t('submitRating')}</Text>
          </Pressable>
        </View>
      )}

      {order.customerReview && <Text style={styles.meta}>{t('thanksRated', { stars: order.customerReview.rating })}</Text>}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 16, paddingBottom: 40 },
  loader: { flex: 1, marginTop: 40 },
  placed: { backgroundColor: COLORS.primary, color: COLORS.accent, padding: 14, borderRadius: 12, fontWeight: '700', textAlign: 'center', marginBottom: 12 },
  card: { backgroundColor: COLORS.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  orderNumber: { fontSize: 18, fontWeight: '800', color: COLORS.primary },
  status: { fontSize: 16, fontWeight: '700', color: COLORS.text, marginTop: 4 },
  ready: { color: COLORS.primary, marginTop: 4, fontWeight: '600' },
  section: { fontWeight: '800', color: COLORS.primary, marginBottom: 8 },
  meta: { color: COLORS.muted, marginTop: 4 },
  itemRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  itemText: { color: COLORS.text, flexShrink: 1 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  totalLabel: { fontWeight: '800', color: COLORS.text },
  stars: { flexDirection: 'row', justifyContent: 'center', marginBottom: 10 },
  star: { fontSize: 36, color: COLORS.border, marginHorizontal: 4 },
  starOn: { color: COLORS.accent },
  input: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 12, marginBottom: 10 },
  button: { backgroundColor: COLORS.primary, borderRadius: 12, padding: 14, alignItems: 'center' },
  buttonText: { color: COLORS.accent, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  cancelButton: { borderWidth: 1, borderColor: COLORS.danger, borderRadius: 12, padding: 14, alignItems: 'center', marginBottom: 12 },
  cancelText: { color: COLORS.danger, fontWeight: '800' },
  error: { color: COLORS.danger, textAlign: 'center', marginTop: 12 },
});
