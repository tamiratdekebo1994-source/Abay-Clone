import React, { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useLang } from '../context/LanguageContext';
import { COLORS } from '../config';
import { formatETB } from '../utils/format';

export default function OrdersScreen({ navigation }) {
  const { t } = useLang();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    setError('');
    try {
      const { data } = await marketApi.orders();
      setOrders(data.data.orders);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Reload whenever the tab comes back into view, so new order statuses show up.
  useFocusEffect(useCallback(() => {
    load();
  }, []));

  if (loading) return <ActivityIndicator style={styles.loader} color={COLORS.primary} />;

  return (
    <View style={styles.container}>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <FlatList keyboardShouldPersistTaps="handled"
        data={orders}
        keyExtractor={(o) => o.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
        ListEmptyComponent={<Text style={styles.empty}>{t('noOrders')}</Text>}
        renderItem={({ item }) => (
          <Pressable style={styles.card} onPress={() => navigation.navigate('OrderDetail', { orderId: item.id })}>
            <View style={styles.row}>
              <Text style={styles.orderNumber}>#{item.orderNumber}</Text>
              <Text style={styles.total}>{formatETB(item.grandTotal ?? item.totalAmount)}</Text>
            </View>
            <Text style={styles.status}>{t(`status.${item.status}`)}</Text>
            <Text style={styles.address} numberOfLines={1}>{item.deliveryAddress}</Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  loader: { flex: 1, marginTop: 40 },
  list: { padding: 16 },
  card: { backgroundColor: COLORS.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between' },
  orderNumber: { fontWeight: '800', color: COLORS.primary, fontSize: 16 },
  total: { fontWeight: '700', color: COLORS.text },
  status: { color: COLORS.text, marginTop: 6, fontWeight: '600' },
  address: { color: COLORS.muted, marginTop: 4 },
  empty: { textAlign: 'center', color: COLORS.muted, marginTop: 60, paddingHorizontal: 24 },
  error: { color: COLORS.danger, textAlign: 'center', margin: 16 },
});
