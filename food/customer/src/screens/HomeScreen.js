import React, { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useLang } from '../context/LanguageContext';
import { COLORS } from '../config';
import { matchesQuery } from '../utils/format';

export default function HomeScreen({ navigation }) {
  const { t } = useLang();
  const [category, setCategory] = useState('FOOD');
  const [stores, setStores] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  const categories = [
    { value: 'FOOD', label: t('food') },
    { value: 'GROCERY', label: t('grocery') },
  ];

  const load = async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const { data } = await marketApi.stores(category);
      setStores(data.data.stores);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    load();
  }, [category]);

  return (
    <View style={styles.container}>
      <View style={styles.segment}>
        {categories.map((c) => (
          <Pressable key={c.value} onPress={() => setCategory(c.value)} style={[styles.segmentItem, category === c.value && styles.segmentActive]}>
            <Text style={[styles.segmentText, category === c.value && styles.segmentTextActive]}>{c.label}</Text>
          </Pressable>
        ))}
      </View>

      <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder={t('searchStores')} />

      {error ? <Text style={styles.error}>{error}</Text> : null}

      {loading ? (
        <ActivityIndicator style={styles.loader} color={COLORS.primary} />
      ) : (
        <FlatList keyboardShouldPersistTaps="handled"
          data={stores.filter((s) => matchesQuery(query, [s.storeName, s.description, s.subcity, s.city]))}
          keyExtractor={(s) => s.id}
          contentContainerStyle={styles.list}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} />}
          ListEmptyComponent={<Text style={styles.empty}>{query.trim() ? t('noMatches', { query }) : category === 'FOOD' ? t('noRestaurants') : t('noShops')}</Text>}
          renderItem={({ item }) => (
            <Pressable style={styles.card} onPress={() => navigation.navigate('Store', { storeId: item.id, storeName: item.storeName })}>
              <View style={styles.nameRow}>
                <Text style={styles.storeName}>{item.storeName}</Text>
                <Text style={[styles.openBadge, !item.isOpenNow && styles.closedBadge]}>{item.isOpenNow ? t('open') : t('closed')}</Text>
              </View>
              <Text style={styles.storeMeta}>{[item.subcity, item.city].filter(Boolean).join(', ')}</Text>
              {item.description ? <Text style={styles.storeDesc} numberOfLines={2}>{item.description}</Text> : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  segment: { flexDirection: 'row', margin: 16, backgroundColor: COLORS.white, borderRadius: 12, padding: 4 },
  segmentItem: { flex: 1, padding: 10, borderRadius: 10, alignItems: 'center' },
  segmentActive: { backgroundColor: COLORS.primary },
  segmentText: { fontWeight: '700', color: COLORS.muted },
  segmentTextActive: { color: COLORS.accent },
  list: { paddingHorizontal: 16, paddingBottom: 24 },
  search: { backgroundColor: COLORS.white, borderRadius: 12, padding: 12, marginHorizontal: 16, marginBottom: 12, fontSize: 15 },
  card: { backgroundColor: COLORS.white, borderRadius: 14, padding: 16, marginBottom: 12 },
  nameRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  storeName: { fontSize: 17, fontWeight: '800', color: COLORS.text },
  openBadge: { fontSize: 12, fontWeight: '700', color: '#166534', backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  closedBadge: { color: COLORS.muted, backgroundColor: COLORS.border },
  storeMeta: { color: COLORS.muted, marginTop: 4 },
  storeDesc: { color: COLORS.text, marginTop: 6 },
  loader: { marginTop: 40 },
  empty: { textAlign: 'center', color: COLORS.muted, marginTop: 40 },
  error: { color: COLORS.danger, textAlign: 'center', margin: 16 },
});
