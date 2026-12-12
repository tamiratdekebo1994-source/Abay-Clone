import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { lineKey, useCart } from '../context/CartContext';
import { useLang } from '../context/LanguageContext';
import ItemSheet from '../components/ItemSheet';
import { COLORS } from '../config';
import { matchesQuery } from '../utils/format';
import { formatETB } from '../utils/format';

export default function StoreScreen({ route, navigation }) {
  const { storeId, storeName } = route.params;
  const { cart, refresh, replace } = useCart();
  const { t } = useLang();
  const [items, setItems] = useState([]);
  const [category, setCategory] = useState('GROCERY');
  const [isOpen, setIsOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    navigation.setOptions({ title: storeName });
    (async () => {
      try {
        const { data } = await marketApi.catalog(storeId);
        setItems(data.data.items);
        setCategory(data.data.store.category);
        setIsOpen(data.data.store.isOpenNow !== false);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
    refresh().catch(() => {});
  }, [storeId]);

  const sections = useMemo(() => {
    const groups = {};
    items.filter((i) => i.available && matchesQuery(query, [i.name, i.description, i.label])).forEach((item) => {
      const title = item.label || (category === 'FOOD' ? t('menu') : t('products'));
      if (!groups[title]) groups[title] = [];
      groups[title].push(item);
    });
    return Object.entries(groups).map(([title, data]) => ({ title, data }));
  }, [items, category, t, query]);

  // The basket belongs to one store. Lines from another store are dropped only after the customer agrees.
  const otherStoreInBasket = cart.storeId && cart.storeId !== storeId && cart.lines.length > 0;
  const basketLines = cart.storeId === storeId ? cart.lines : [];
  const basketCount = basketLines.reduce((n, l) => n + l.quantity, 0);

  const save = async (lines) => {
    try {
      await replace(storeId, lines);
    } catch (err) {
      Alert.alert(t('couldNotUpdateBasket'), errorMessage(err));
    }
  };

  const addToBasket = (item, options, quantity) => {
    const base = otherStoreInBasket ? [] : basketLines.map((l) => ({ itemId: l.itemId, quantity: l.quantity, options: l.options || {} }));
    const key = lineKey(item.id, options);
    const existing = base.find((l) => lineKey(l.itemId, l.options) === key);
    const lines = existing
      ? base.map((l) => (l === existing ? { ...l, quantity: l.quantity + quantity } : l))
      : [...base, { itemId: item.id, quantity, options }];

    setSelected(null);
    if (otherStoreInBasket) {
      Alert.alert(t('replaceBasketTitle'), t('replaceBasketBody', { store: storeName }), [
        { text: t('keepBasket'), style: 'cancel' },
        { text: t('replace'), onPress: () => save(lines) },
      ]);
    } else {
      save(lines);
    }
  };

  if (loading) return <ActivityIndicator style={styles.loader} color={COLORS.primary} />;
  if (error) return <Text style={styles.error}>{error}</Text>;

  return (
    <View style={styles.container}>
      {!isOpen && <Text style={styles.closed}>{t('storeClosedNotice')}</Text>}

      <TextInput style={styles.search} value={query} onChangeText={setQuery} placeholder={t('searchItems')} />

      <SectionList keyboardShouldPersistTaps="handled"
        sections={sections}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
        ListEmptyComponent={<Text style={styles.empty}>{query.trim() ? t('noMatches', { query }) : t('nothingAvailable')}</Text>}
        renderItem={({ item }) => (
          <Pressable style={[styles.item, !isOpen && styles.itemDisabled]} onPress={() => isOpen && setSelected(item)} disabled={!isOpen}>
            <View style={styles.itemText}>
              <Text style={styles.itemName}>{item.name}</Text>
              {item.description ? <Text style={styles.itemDesc} numberOfLines={2}>{item.description}</Text> : null}
              {item.options?.length ? <Text style={styles.itemHint}>{t('customise')}</Text> : null}
            </View>
            <Text style={styles.itemPrice}>{formatETB(item.price)}</Text>
          </Pressable>
        )}
      />

      {basketCount > 0 && (
        <Pressable style={styles.basketBar} onPress={() => navigation.navigate('Cart')}>
          <Text style={styles.basketText}>{t('viewBasket')} · {t('itemCount', { count: basketCount })}</Text>
          <Text style={styles.basketText}>{formatETB(cart.subtotal)}</Text>
        </Pressable>
      )}

      {selected && <ItemSheet item={selected} onClose={() => setSelected(null)} onAdd={(options, quantity) => addToBasket(selected, options, quantity)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  loader: { flex: 1, marginTop: 40 },
  error: { color: COLORS.danger, textAlign: 'center', margin: 16 },
  closed: { backgroundColor: COLORS.border, color: COLORS.text, padding: 12, margin: 16, marginBottom: 0, borderRadius: 10, textAlign: 'center' },
  list: { padding: 16, paddingBottom: 100 },
  search: { backgroundColor: COLORS.white, borderRadius: 12, padding: 12, marginHorizontal: 16, marginTop: 12, fontSize: 15 },
  section: { fontSize: 15, fontWeight: '800', color: COLORS.primary, marginTop: 12, marginBottom: 8 },
  item: { flexDirection: 'row', backgroundColor: COLORS.white, borderRadius: 12, padding: 14, marginBottom: 10, alignItems: 'center' },
  itemDisabled: { opacity: 0.5 },
  itemText: { flex: 1, paddingRight: 12 },
  itemName: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  itemDesc: { color: COLORS.muted, marginTop: 2 },
  itemHint: { color: COLORS.primary, marginTop: 4, fontSize: 12, fontWeight: '700' },
  itemPrice: { fontWeight: '800', color: COLORS.text },
  empty: { textAlign: 'center', color: COLORS.muted, marginTop: 40 },
  basketBar: { position: 'absolute', left: 16, right: 16, bottom: 24, backgroundColor: COLORS.primary, borderRadius: 14, padding: 16, flexDirection: 'row', justifyContent: 'space-between' },
  basketText: { color: COLORS.accent, fontWeight: '800' },
});
