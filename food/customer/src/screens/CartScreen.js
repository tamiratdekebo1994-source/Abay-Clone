import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { errorMessage } from '../api/client';
import { useCart } from '../context/CartContext';
import { useLang } from '../context/LanguageContext';
import { COLORS } from '../config';
import { formatETB } from '../utils/format';

export default function CartScreen({ navigation, route }) {
  const { cart, replace } = useCart();
  const { t } = useLang();
  const lines = cart.lines || [];
  const skipped = route?.params?.skipped || [];

  const changeQuantity = async (index, quantity) => {
    const next = lines
      .map((l, i) => (i === index ? { ...l, quantity } : l))
      .filter((l) => l.quantity > 0)
      .map((l) => ({ itemId: l.itemId, quantity: l.quantity, options: l.options || {} }));
    try {
      await replace(cart.storeId, next);
    } catch (err) {
      Alert.alert(t('couldNotUpdateBasket'), errorMessage(err));
    }
  };

  if (lines.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyTitle}>{t('basketEmpty')}</Text>
        <Text style={styles.emptySub}>{t('addSomething')}</Text>
        <Pressable style={styles.button} onPress={() => navigation.goBack()}>
          <Text style={styles.buttonText}>{t('browseStores')}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
        {skipped.length > 0 ? <Text style={styles.skipped}>{t('reorderSkipped', { items: skipped.join(', ') })}</Text> : null}
        {cart.problem ? <Text style={styles.problem}>{cart.problem}</Text> : null}

        {lines.map((line, index) => (
          <View key={`${line.itemId}-${index}`} style={styles.line}>
            <View style={styles.lineText}>
              <Text style={styles.lineName}>{line.name}</Text>
              {line.optionLabels?.length ? <Text style={styles.lineOptions}>{line.optionLabels.join(' · ')}</Text> : null}
              <Text style={styles.linePrice}>{formatETB(line.lineTotal)}</Text>
            </View>
            <View style={styles.stepperRow}>
              <Pressable style={styles.stepper} onPress={() => changeQuantity(index, line.quantity - 1)}>
                <Text style={styles.stepperText}>−</Text>
              </Pressable>
              <Text style={styles.quantity}>{line.quantity}</Text>
              <Pressable style={styles.stepper} onPress={() => changeQuantity(index, line.quantity + 1)}>
                <Text style={styles.stepperText}>+</Text>
              </Pressable>
            </View>
          </View>
        ))}

        <Text style={styles.note}>{t('deliveryAtCheckout')}</Text>
      </ScrollView>

      <View style={styles.footer}>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>{t('subtotal')}</Text>
          <Text style={styles.totalValue}>{formatETB(cart.subtotal)}</Text>
        </View>
        <Pressable style={[styles.button, cart.problem && styles.disabled]} disabled={!!cart.problem} onPress={() => navigation.navigate('Checkout')}>
          <Text style={styles.buttonText}>{t('checkout')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  list: { padding: 16 },
  problem: { backgroundColor: '#FEE2E2', color: COLORS.danger, padding: 12, borderRadius: 10, marginBottom: 12 },
  skipped: { backgroundColor: '#FEF9C3', color: '#713F12', padding: 12, borderRadius: 10, marginBottom: 12 },
  line: { flexDirection: 'row', backgroundColor: COLORS.white, borderRadius: 12, padding: 14, marginBottom: 10, alignItems: 'center' },
  lineText: { flex: 1 },
  lineName: { fontWeight: '700', color: COLORS.text, fontSize: 16 },
  lineOptions: { color: COLORS.muted, marginTop: 2 },
  linePrice: { fontWeight: '800', color: COLORS.primary, marginTop: 6 },
  stepperRow: { flexDirection: 'row', alignItems: 'center' },
  stepper: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.background, alignItems: 'center', justifyContent: 'center' },
  stepperText: { fontSize: 18, fontWeight: '700', color: COLORS.primary },
  quantity: { minWidth: 28, textAlign: 'center', fontWeight: '800', color: COLORS.text },
  note: { color: COLORS.muted, textAlign: 'center', marginTop: 8, fontSize: 13 },
  footer: { backgroundColor: COLORS.white, padding: 16, borderTopWidth: 1, borderTopColor: COLORS.border },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
  totalLabel: { color: COLORS.muted, fontWeight: '600' },
  totalValue: { fontWeight: '800', color: COLORS.text, fontSize: 16 },
  button: { backgroundColor: COLORS.primary, borderRadius: 12, padding: 16, alignItems: 'center' },
  buttonText: { color: COLORS.accent, fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.5 },
  empty: { flex: 1, backgroundColor: COLORS.background, alignItems: 'center', justifyContent: 'center', padding: 24 },
  emptyTitle: { fontSize: 20, fontWeight: '800', color: COLORS.text },
  emptySub: { color: COLORS.muted, marginTop: 6, marginBottom: 20, textAlign: 'center' },
});
