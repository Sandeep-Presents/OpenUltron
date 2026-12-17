import Feather from '@expo/vector-icons/Feather';
import type { ComponentProps, ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, type PressableProps } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { C } from './theme';

type IconName = ComponentProps<typeof Feather>['name'];

/** A 48pt icon button; *label* is what a screen reader says. */
export function IconButton({ icon, label, filled, ...rest }: PressableProps & { icon: IconName; label: string; filled?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      {...rest}
      style={({ pressed }) => [s.icon, filled && s.iconFilled, (pressed || rest.disabled) && s.dim]}
    >
      <Feather name={icon} size={20} color={filled ? C.onAccent : C.text} />
    </Pressable>
  );
}

export function Button({ title, quiet, ...rest }: PressableProps & { title: string; quiet?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      {...rest}
      style={({ pressed }) => [s.button, quiet && s.buttonQuiet, (pressed || rest.disabled) && s.dim]}
    >
      <Text style={[s.buttonText, quiet && { color: C.text }]}>{title}</Text>
    </Pressable>
  );
}

/** Pages of a sheet; they scroll sideways when the phone is too narrow for all of them. */
export function Tabs<T extends string>({ tabs, value, onPick }: { tabs: [T, string][]; value: T; onPick: (t: T) => void }) {
  return (
    <View style={s.tabs}>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabRow} accessibilityRole="tablist">
        {tabs.map(([id, name]) => (
          <Pressable key={id} onPress={() => onPick(id)} accessibilityRole="tab" accessibilityState={{ selected: id === value }} style={[s.tab, id === value && s.tabOn]}>
            <Text style={[s.tabText, id === value && { color: C.text }]}>{name}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

/** A full-height sheet with a title and a close button. */
export function Sheet({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Modal visible={open} animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet">
      <SafeAreaView style={s.sheet} edges={['top', 'bottom']}>
        <View style={s.sheetHead}>
          <Text style={s.sheetTitle} accessibilityRole="header">
            {title}
          </Text>
          <IconButton icon="x" label="Close" onPress={onClose} />
        </View>
        {children}
      </SafeAreaView>
    </Modal>
  );
}

const s = StyleSheet.create({
  icon: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  iconFilled: { backgroundColor: C.accent },
  dim: { opacity: 0.45 },
  button: { minHeight: 52, borderRadius: 14, paddingHorizontal: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: C.accent },
  buttonQuiet: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
  buttonText: { color: C.onAccent, fontSize: 16, fontWeight: '700' },
  tabs: { borderBottomWidth: 1, borderColor: C.line },
  tabRow: { flexGrow: 1, paddingHorizontal: 10 },
  tab: { flexGrow: 1, minHeight: 48, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 3, borderColor: 'transparent' },
  tabOn: { borderColor: C.accent },
  tabText: { color: C.muted, fontSize: 15, fontWeight: '600' },
  sheet: { flex: 1, backgroundColor: C.bg },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 20, paddingRight: 8, paddingVertical: 8 },
  sheetTitle: { color: C.text, fontSize: 22, fontWeight: '700' },
});
