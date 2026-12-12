import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { COLORS } from '../config';

export default function AccountScreen() {
  const { user, signOut } = useAuth();
  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.name}>{user?.fullName || 'Customer'}</Text>
        <Text style={styles.meta}>{user?.phone || ''}</Text>
      </View>
      <Pressable style={styles.button} onPress={signOut}>
        <Text style={styles.buttonText}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background, padding: 16 },
  card: { backgroundColor: COLORS.white, borderRadius: 14, padding: 18, marginBottom: 16 },
  name: { fontSize: 20, fontWeight: '800', color: COLORS.text },
  meta: { color: COLORS.muted, marginTop: 4 },
  button: { backgroundColor: COLORS.primary, borderRadius: 12, padding: 16, alignItems: 'center' },
  buttonText: { color: COLORS.accent, fontWeight: '800' },
});
