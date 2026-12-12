import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useCart } from '../context/CartContext';
import { useLang } from '../context/LanguageContext';
import { COLORS } from '../config';
import { formatETB } from '../utils/format';

// Payment method names are translated here; the backend's labels are English only.
const METHOD_KEYS = { CASH: 'cashOnDelivery', TELEBIRR: 'telebirr', CBE_BIRR: 'cbeBirr', CHAPA: 'chapa', CARD: 'card' };

export default function CheckoutScreen({ navigation }) {
  const { cart, refresh } = useCart();
  const { t } = useLang();
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [coords, setCoords] = useState(null);
  const [locating, setLocating] = useState(false);
  const [methods, setMethods] = useState([]);
  const [method, setMethod] = useState('CASH');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    marketApi
      .paymentMethods()
      .then(({ data }) => setMethods(data.data.methods))
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const useMyLocation = async () => {
    setLocating(true);
    setError('');
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setError(t('errLocationPermission'));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch (err) {
      setError(t('errLocationFailed'));
    } finally {
      setLocating(false);
    }
  };

  const placeOrder = async () => {
    setError('');
    if (!address.trim()) return setError(t('errAddress'));
    if (!coords) return setError(t('errLocation'));

    setBusy(true);
    try {
      const { data } = await marketApi.checkout({
        deliveryAddress: address.trim(),
        deliveryNotes: notes.trim() || undefined,
        deliveryLat: coords.lat,
        deliveryLng: coords.lng,
        paymentMethod: method,
      });
      await refresh();
      navigation.replace('OrderDetail', { orderId: data.data.id, placed: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const itemCount = cart.lines.reduce((n, l) => n + l.quantity, 0);

  return (
    <ScrollView keyboardShouldPersistTaps="handled" style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.section}>{t('deliveryAddress')}</Text>
      <TextInput style={styles.input} value={address} onChangeText={setAddress} placeholder={t('addressPlaceholder')} multiline />
      <TextInput style={styles.input} value={notes} onChangeText={setNotes} placeholder={t('notesPlaceholder')} />

      <Pressable style={styles.secondary} onPress={useMyLocation} disabled={locating}>
        {locating ? <ActivityIndicator color={COLORS.primary} /> : <Text style={styles.secondaryText}>{coords ? `✓ ${t('locationSet')}` : t('useMyLocation')}</Text>}
      </Pressable>

      <Text style={styles.section}>{t('payment')}</Text>
      {methods.map((m) => {
        const selected = method === m.code;
        const label = METHOD_KEYS[m.code] ? t(METHOD_KEYS[m.code]) : m.label;
        return (
          <Pressable
            key={m.code}
            disabled={!m.available}
            onPress={() => setMethod(m.code)}
            style={[styles.method, selected && styles.methodSelected, !m.available && styles.methodDisabled]}
          >
            <Text style={[styles.methodText, selected && styles.methodTextSelected]}>{label}</Text>
            {m.available ? (
              <Text style={[styles.methodText, selected && styles.methodTextSelected]}>{selected ? '●' : '○'}</Text>
            ) : (
              <Text style={styles.comingSoon}>{t('comingSoon')}</Text>
            )}
          </Pressable>
        );
      })}

      <Text style={styles.section}>{t('summary')}</Text>
      <View style={styles.summary}>
        <Text style={styles.summaryRow}>{t('items')}: {itemCount}</Text>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>{t('subtotal')}</Text>
          <Text style={styles.totalValue}>{formatETB(cart.subtotal)}</Text>
        </View>
        <Text style={styles.note}>{t('deliveryFeeNote')}</Text>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable style={[styles.button, busy && styles.disabled]} onPress={placeOrder} disabled={busy}>
        {busy ? <ActivityIndicator color={COLORS.accent} /> : <Text style={styles.buttonText}>{t('placeOrder')}</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: 16, paddingBottom: 40 },
  section: { fontSize: 15, fontWeight: '800', color: COLORS.primary, marginTop: 16, marginBottom: 8 },
  input: { backgroundColor: COLORS.white, borderRadius: 12, padding: 14, fontSize: 15, marginBottom: 10, borderWidth: 1, borderColor: COLORS.border },
  secondary: { backgroundColor: COLORS.white, borderRadius: 12, padding: 14, alignItems: 'center', borderWidth: 1, borderColor: COLORS.primary },
  secondaryText: { color: COLORS.primary, fontWeight: '700' },
  method: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: COLORS.white, borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: COLORS.border },
  methodSelected: { borderColor: COLORS.primary, backgroundColor: COLORS.primary },
  methodDisabled: { opacity: 0.55 },
  methodText: { fontWeight: '700', color: COLORS.text },
  methodTextSelected: { color: COLORS.accent },
  comingSoon: { color: COLORS.muted, fontStyle: 'italic' },
  summary: { backgroundColor: COLORS.white, borderRadius: 12, padding: 14 },
  summaryRow: { color: COLORS.muted, marginBottom: 6 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between' },
  totalLabel: { color: COLORS.text, fontWeight: '700' },
  totalValue: { color: COLORS.text, fontWeight: '800' },
  note: { color: COLORS.muted, fontSize: 12, marginTop: 8 },
  error: { color: COLORS.danger, textAlign: 'center', marginTop: 16 },
  button: { backgroundColor: COLORS.primary, borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 20 },
  buttonText: { color: COLORS.accent, fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.6 },
});
