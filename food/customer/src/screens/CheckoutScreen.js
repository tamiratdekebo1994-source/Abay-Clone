import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Location from 'expo-location';
import { marketApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useCart } from '../context/CartContext';
import { COLORS } from '../config';
import { formatETB } from '../utils/format';

export default function CheckoutScreen({ navigation }) {
  const { cart, refresh } = useCart();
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
        setError('Location permission is needed so the driver can find you.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    } catch (err) {
      setError('Could not get your location. Please try again.');
    } finally {
      setLocating(false);
    }
  };

  const placeOrder = async () => {
    setError('');
    if (!address.trim()) return setError('Enter your delivery address.');
    if (!coords) return setError('Tap "Use my location" so the driver can find you.');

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

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.section}>Delivery address</Text>
      <TextInput style={styles.input} value={address} onChangeText={setAddress} placeholder="Street, building, landmark" multiline />
      <TextInput style={styles.input} value={notes} onChangeText={setNotes} placeholder="Notes for the driver (optional)" />

      <Pressable style={styles.secondary} onPress={useMyLocation} disabled={locating}>
        {locating ? <ActivityIndicator color={COLORS.primary} /> : <Text style={styles.secondaryText}>{coords ? '✓ Location set — tap to update' : 'Use my location'}</Text>}
      </Pressable>

      <Text style={styles.section}>Payment</Text>
      {methods.map((m) => {
        const selected = method === m.code;
        return (
          <Pressable
            key={m.code}
            disabled={!m.available}
            onPress={() => setMethod(m.code)}
            style={[styles.method, selected && styles.methodSelected, !m.available && styles.methodDisabled]}
          >
            <Text style={[styles.methodText, selected && styles.methodTextSelected]}>{m.label}</Text>
            {m.available ? (
              <Text style={[styles.methodText, selected && styles.methodTextSelected]}>{selected ? '●' : '○'}</Text>
            ) : (
              <Text style={styles.comingSoon}>Coming soon</Text>
            )}
          </Pressable>
        );
      })}

      <Text style={styles.section}>Summary</Text>
      <View style={styles.summary}>
        <Text style={styles.summaryRow}>{cart.lines.length} item{cart.lines.length === 1 ? '' : 's'}</Text>
        <View style={styles.totalRow}>
          <Text style={styles.totalLabel}>Subtotal</Text>
          <Text style={styles.totalValue}>{formatETB(cart.subtotal)}</Text>
        </View>
        <Text style={styles.note}>Delivery fee is added when the order is placed, based on distance.</Text>
      </View>

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable style={[styles.button, busy && styles.disabled]} onPress={placeOrder} disabled={busy}>
        {busy ? <ActivityIndicator color={COLORS.accent} /> : <Text style={styles.buttonText}>Place order</Text>}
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
