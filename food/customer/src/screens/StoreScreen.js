import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { lineKey, useCart } from '../context/CartContext';
import ItemSheet from '../components/ItemSheet';
import { COLORS } from '../config';
import { formatETB } from '../utils/format';

export default function StoreScreen({ route, navigation }) {
  const { storeId, storeName } = route.params;
  const { cart, refresh, replace } = useCart();
  const [items, setItems] = useState([]);
  const [category, setCategory] = useState('GROCERY');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);

  useEffect(() => {
    navigation.setOptions({ title: storeName });
    (async () => {
      try {
        const { data } = await marketApi.catalog(storeId);
        setItems(data.data.items);
        setCategory(data.data.store.category);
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
    items.filter((i) => i.available).forEach((item) => {
      const title = item.label || (category === 'FOOD' ? 'Menu' : 'Products');
      if (!groups[title]) groups[title] = [];
      groups[title].push(item);
    });
    return Object.entries(groups).map(([title, data]) => ({ title, data }));
  }, [items, category]);

  // The basket belongs to one store. Lines from another store are dropped only after the customer agrees.
  const otherStoreInBasket = cart.storeId && cart.storeId !== storeId && cart.lines.length > 0;
  const basketLines = cart.storeId === storeId ? cart.lines : [];
  const basketCount = basketLines.reduce((n, l) => n + l.quantity, 0);

  const save = async (lines) => {
    try {
      await replace(storeId, lines);
    } catch (err) {
      Alert.alert('Could not update your basket', errorMessage(err));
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
      Alert.alert('Start a new basket?', `Your basket has items from another store. Replace it with items from ${storeName}?`, [
        { text: 'Keep current basket', style: 'cancel' },
        { text: 'Replace', onPress: () => save(lines) },
      ]);
    } else {
      save(lines);
    }
  };

  if (loading) return <ActivityIndicator style={styles.loader} color={COLORS.primary} />;
  if (error) return <Text style={styles.error}>{error}</Text>;

  return (
    <View style={styles.container}>
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        renderSectionHeader={({ section }) => <Text style={styles.section}>{section.title}</Text>}
        ListEmptyComponent={<Text style={styles.empty}>Nothing available right now.</Text>}
        renderItem={({ item }) => (
          <Pressable style={styles.item} onPress={() => setSelected(item)}>
            <View style={styles.itemText}>
              <Text style={styles.itemName}>{item.name}</Text>
              {item.description ? <Text style={styles.itemDesc} numberOfLines={2}>{item.description}</Text> : null}
              {item.options?.length ? <Text style={styles.itemHint}>Customise</Text> : null}
            </View>
            <Text style={styles.itemPrice}>{formatETB(item.price)}</Text>
          </Pressable>
        )}
      />

      {basketCount > 0 && (
        <Pressable style={styles.basketBar} onPress={() => navigation.navigate('Cart')}>
          <Text style={styles.basketText}>View basket · {basketCount} item{basketCount > 1 ? 's' : ''}</Text>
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
  list: { padding: 16, paddingBottom: 100 },
  section: { fontSize: 15, fontWeight: '800', color: COLORS.primary, marginTop: 12, marginBottom: 8 },
  item: { flexDirection: 'row', backgroundColor: COLORS.white, borderRadius: 12, padding: 14, marginBottom: 10, alignItems: 'center' },
  itemText: { flex: 1, paddingRight: 12 },
  itemName: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  itemDesc: { color: COLORS.muted, marginTop: 2 },
  itemHint: { color: COLORS.primary, marginTop: 4, fontSize: 12, fontWeight: '700' },
  itemPrice: { fontWeight: '800', color: COLORS.text },
  empty: { textAlign: 'center', color: COLORS.muted, marginTop: 40 },
  basketBar: { position: 'absolute', left: 16, right: 16, bottom: 24, backgroundColor: COLORS.primary, borderRadius: 14, padding: 16, flexDirection: 'row', justifyContent: 'space-between' },
  basketText: { color: COLORS.accent, fontWeight: '800' },
});
