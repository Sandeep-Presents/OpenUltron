import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { care, type ReachState } from '../phone/care';
import { C } from '../theme';
import { Button, Sheet } from '../ui';

/** Whether Android lets Ultron into other apps. Looked up again after every visit to the settings. */
export function useReach(): ReachState {
  const [state, setState] = useState<ReachState>('on');
  useEffect(() => {
    if (!care) return;
    const look = () => void care!.reach().then(setState, () => undefined);
    look();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && look());
    const change = care.addListener('onReach', look);
    return () => {
      sub.remove();
      change.remove();
    };
  }, []);
  return state;
}

/** What the switch does, how to flip it, and what to do when Android refuses. */
export function ReachSheet({ open, state, onClose }: { open: boolean; state: ReachState; onClose: () => void }) {
  const on = state === 'on';
  return (
    <Sheet title="Work in my apps" open={open} onClose={onClose}>
      <ScrollView contentContainerStyle={s.body}>
        {on ? (
          <Text style={s.big}>It’s on. Open any app and tap the red button there to talk to Ultron.</Text>
        ) : (
          <>
            <Text style={s.big}>One switch lets Ultron do whole tasks in your apps, and puts its button on top of them.</Text>
            <View style={s.part}>
              <Step n={1} text="Tap the button below. Android’s Accessibility page opens." />
              <Step n={2} text="Tap “Ultron”. On some phones it is under “Installed apps” or “Downloaded apps”." />
              <Step n={3} text="Switch it on, read what Android says, and tap “Allow”." />
            </View>
            {state === 'starting' && <Text style={s.warn}>It is switched on, but your phone hasn’t started it. Switch it off and on again.</Text>}
            <Button title="Open the page" onPress={() => void care!.openReach().catch(() => Linking.openSettings())} />
            {Number(Platform.Version) >= 33 && (
              <View style={s.part}>
                <Text style={s.title}>It says “Restricted setting”?</Text>
                <Text style={s.text}>Android does that once for apps that don’t come from a store. Try the switch first, then open Ultron’s page here, tap the three dots at the top, and choose “Allow restricted settings”.</Text>
                <Button title="Open Ultron’s page" quiet onPress={() => void Linking.openSettings()} />
              </View>
            )}
          </>
        )}
        <View style={s.part}>
          <Text style={s.title}>What it can see</Text>
          <Text style={s.text}>Ultron reads the screen only while it works on something you asked for. What it reads for that goes to the AI service you chose.</Text>
          <Text style={s.text}>It asks before it uses an app, and before it sends, buys or deletes anything. It stays out of banking, payment and password apps.</Text>
          <Text style={s.text}>You can switch it off on the same page at any time. Some banking apps don’t open while it is on.</Text>
        </View>
      </ScrollView>
    </Sheet>
  );
}

const Step = ({ n, text }: { n: number; text: string }) => (
  <View style={s.step}>
    <Text style={s.number}>{n}</Text>
    <Text style={[s.text, { flex: 1 }]}>{text}</Text>
  </View>
);

const s = StyleSheet.create({
  body: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40, gap: 20 },
  big: { color: C.text, fontSize: 18, lineHeight: 26 },
  part: { gap: 10 },
  title: { color: C.text, fontSize: 17, fontWeight: '700' },
  text: { color: C.text, fontSize: 16, lineHeight: 23 },
  warn: { color: C.warn, fontSize: 16, lineHeight: 23 },
  step: { flexDirection: 'row', gap: 12 },
  number: { color: C.accent, fontSize: 18, fontWeight: '800', width: 18 },
});
