import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../config';
import { useLang } from '../context/LanguageContext';
import { formatETB } from '../utils/format';

// Bottom sheet for choosing options and quantity before adding an item to the basket.
export default function ItemSheet({ item, onClose, onAdd }) {
  const { t } = useLang();
  const [choices, setChoices] = useState({});
  const [quantity, setQuantity] = useState(1);
  const [error, setError] = useState('');

  const unitPrice = useMemo(() => {
    let price = item.price;
    for (const opt of item.options || []) {
      const picked = opt.choices.find((c) => c.name === choices[opt.name]);
      if (picked) price += picked.priceDelta;
    }
    return price;
  }, [item, choices]);

  const pick = (optionName, choiceName) => setChoices((prev) => ({ ...prev, [optionName]: choiceName }));

  const add = () => {
    const missing = (item.options || []).find((o) => o.required && !choices[o.name]);
    if (missing) {
      setError(t('chooseOption', { name: missing.name }));
      return;
    }
    // Only send options the customer actually picked.
    const picked = Object.fromEntries(Object.entries(choices).filter(([, v]) => v));
    onAdd(picked, quantity);
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <ScrollView keyboardShouldPersistTaps="handled">
          <Text style={styles.name}>{item.name}</Text>
          {item.description ? <Text style={styles.description}>{item.description}</Text> : null}

          {(item.options || []).map((opt) => (
            <View key={opt.name} style={styles.optionBlock}>
              <Text style={styles.optionName}>
                {opt.name} · {opt.required ? t('required') : t('optional')}
              </Text>
              {opt.choices.map((c) => {
                const selected = choices[opt.name] === c.name;
                return (
                  <Pressable key={c.name} style={[styles.choice, selected && styles.choiceSelected]} onPress={() => pick(opt.name, selected ? null : c.name)}>
                    <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>{c.name}</Text>
                    <Text style={[styles.choiceText, selected && styles.choiceTextSelected]}>
                      {c.priceDelta ? `+${Number(c.priceDelta).toFixed(0)}` : t('free')}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}

          <View style={styles.quantityRow}>
            <Pressable style={styles.stepper} onPress={() => setQuantity((q) => Math.max(1, q - 1))}>
              <Text style={styles.stepperText}>−</Text>
            </Pressable>
            <Text style={styles.quantity}>{quantity}</Text>
            <Pressable style={styles.stepper} onPress={() => setQuantity((q) => Math.min(50, q + 1))}>
              <Text style={styles.stepperText}>+</Text>
            </Pressable>
          </View>

          {error ? <Text style={styles.error}>{error}</Text> : null}

          <Pressable style={styles.addButton} onPress={add}>
            <Text style={styles.addText}>{t('addToBasket', { price: formatETB(unitPrice * quantity) })}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: COLORS.white, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, maxHeight: '80%' },
  name: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  description: { color: COLORS.muted, marginTop: 4 },
  optionBlock: { marginTop: 18 },
  optionName: { fontWeight: '700', color: COLORS.text, marginBottom: 8 },
  choice: { flexDirection: 'row', justifyContent: 'space-between', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: COLORS.border, marginBottom: 8 },
  choiceSelected: { borderColor: COLORS.primary, backgroundColor: COLORS.primary },
  choiceText: { color: COLORS.text, fontWeight: '600' },
  choiceTextSelected: { color: COLORS.accent },
  quantityRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 20 },
  stepper: { width: 44, height: 44, borderRadius: 22, backgroundColor: COLORS.background, alignItems: 'center', justifyContent: 'center' },
  stepperText: { fontSize: 22, fontWeight: '700', color: COLORS.primary },
  quantity: { fontSize: 20, fontWeight: '800', marginHorizontal: 20, color: COLORS.text },
  error: { color: COLORS.danger, textAlign: 'center', marginTop: 12 },
  addButton: { backgroundColor: COLORS.accent, borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 20, marginBottom: 8 },
  addText: { color: COLORS.primary, fontWeight: '800', fontSize: 16 },
});
