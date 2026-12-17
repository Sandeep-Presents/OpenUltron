import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, KeyboardAvoidingView, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SERVICES, problem, type Ai } from '../brain';
import { Orb } from '../Orb';
import { canUseApps, canWake, care, setWake } from '../phone/care';
import type { Settings } from '../storage';
import { C, MONO } from '../theme';
import { Button, IconButton } from '../ui';
import { useUltron } from '../useUltron';
import { Care } from './Care';
import { ReachSheet, useReach } from './Reach';
import { SettingsSheet } from './Settings';

/** The pages of Phone care that an answer can open. */
const PAGES = { care: 'clean', built_in: 'built', speed: 'speed' } as const;

type Props = { ai: Ai; settings: Settings; onAi: (a: Ai) => void; onSettings: (s: Settings) => void };

export function Talk({ ai, settings, onAi, onSettings }: Props) {
  const [draft, setDraft] = useState('');
  const [sheet, setSheet] = useState<keyof typeof PAGES | 'settings' | 'reach' | null>(null);
  const u = useUltron(ai, settings, onSettings, setSheet);
  const reach = useReach();
  const [calls, setCalls] = useState(true); // it hears "Hey Ultron"
  const [typing, setTyping] = useState(false);
  const log = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (canWake && !sheet) void care!.wake().then((w) => setCalls(w.on), () => undefined);
  }, [sheet]);

  const asking = u.question !== null;
  useEffect(() => {
    if (asking) Keyboard.dismiss();
  }, [asking]);

  // The screen stays on while Ultron is listening, thinking or talking.
  const busy = u.phase !== 'idle';
  useEffect(() => {
    if (!busy) return;
    activateKeepAwakeAsync('ultron').catch(() => undefined);
    return () => void deactivateKeepAwake('ultron').catch(() => undefined);
  }, [busy]);

  const smart = !problem(ai);
  const hint = {
    idle: canWake && calls && reach === 'on' && settings.access.screen ? 'Tap, or say “Hey Ultron”' : 'Tap to talk',
    listening: u.heard || 'Listening. Tap when you’re done',
    thinking: u.question ? 'Waiting for your answer' : u.working ? `${u.working}…` : 'Thinking…',
    speaking: 'Tap to stop',
  }[u.phase];

  const submit = () => {
    if (!draft.trim()) return;
    u.send(draft);
    setDraft('');
  };

  return (
    <SafeAreaView style={s.page}>
      <View style={s.head}>
        <View style={{ flex: 1 }}>
          <Text style={s.brand} accessibilityRole="header">
            ULTRON
          </Text>
          <View style={s.link}>
            <View style={[s.dot, { backgroundColor: smart ? C.ok : C.muted }]} />
            <Text style={s.linkText} numberOfLines={1}>
              {smart ? SERVICES[ai.service].name === 'Other' ? ai.model : SERVICES[ai.service].name : 'Phone commands only'}
            </Text>
          </View>
        </View>
        {u.lines.length > 0 && <IconButton icon="edit" label="New conversation" onPress={u.clear} />}
        {care && <IconButton icon="smartphone" label="Phone care" onPress={() => setSheet('care')} />}
        <IconButton icon="sliders" label="Settings" onPress={() => setSheet('settings')} />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <Pressable
          style={typing ? s.orbSmall : u.lines.length ? s.orb : s.orbAlone}
          onPress={u.tap}
          accessibilityRole="button"
          accessibilityLabel={hint}
        >
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <Orb inputs={u.orb} />
          </View>
        </Pressable>
        <Text style={s.hint} accessibilityLiveRegion="polite">
          {hint}
        </Text>

        {!typing && u.lines.length === 0 && (
          <View style={s.start}>
            {!smart ? (
              <>
                <Text style={s.startText}>Try “play Lonely by Akon”, “set a timer for 10 minutes” or “open WhatsApp”. For questions and whole tasks, add a free AI model.</Text>
                <Button title="Add an AI model" quiet onPress={() => setSheet('settings')} />
              </>
            ) : canUseApps && settings.access.screen && reach !== 'on' ? (
              <>
                <Text style={s.startText}>Let Ultron do whole tasks in your apps, and talk to it from any app.</Text>
                <Button title="Switch it on" onPress={() => setSheet('reach')} />
              </>
            ) : canWake && settings.access.screen && !calls ? (
              <>
                <Text style={s.startText}>Call Ultron from any app by saying “Hey Ultron”, also when it is closed.</Text>
                <Button title="Switch on “Hey Ultron”" onPress={() => void setWake(true, true).then(setCalls, () => undefined)} />
              </>
            ) : (
              <Text style={s.startText}>{canUseApps && settings.access.screen ? 'Try “find the cheapest running shoes on Amazon” or “read my newest message and write a reply”.' : 'Try “play Lonely by Akon” or “wake me at 7”.'}</Text>
            )}
          </View>
        )}

        {u.lines.length > 0 && (
          <ScrollView
            ref={log}
            style={{ flex: 1 }}
            contentContainerStyle={s.log}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={() => log.current?.scrollToEnd({ animated: true })}
          >
            {u.lines.map((l) =>
              l.text ? (
                <Text key={l.id} style={s[l.role]} selectable>
                  {l.text}
                </Text>
              ) : null,
            )}
          </ScrollView>
        )}
        {u.question && (
          // What is asked, and the two answers, are always in sight. Only the details scroll.
          <View style={[s.ask, u.question.danger && { borderColor: C.accent }]} accessibilityLiveRegion="assertive">
            <Text style={s.askTitle} accessibilityRole="header">
              {u.question.title}
            </Text>
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }}>
              {u.question.lines.map((x, i) => (
                <Text key={i} style={s.askLine}>
                  {x}
                </Text>
              ))}
            </ScrollView>
            <View style={[s.confirm, { marginTop: 12 }]}>
              <View style={{ flex: 1 }}>
                <Button title={u.question.yes} onPress={() => u.question?.answer(true)} />
              </View>
              {u.question.always && (
                <View style={{ flex: 1 }}>
                  <Button title={u.question.always} quiet onPress={() => u.question?.answer('always')} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Button title="Cancel" quiet onPress={() => u.question?.answer(false)} />
              </View>
            </View>
          </View>
        )}

        <View style={s.bar}>
          <TextInput
            style={s.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Message Ultron"
            placeholderTextColor={C.muted}
            accessibilityLabel="Message Ultron"
            returnKeyType="send"
            submitBehavior="submit"
            onSubmitEditing={submit}
          />
          {busy && !draft.trim() ? (
            <IconButton icon="square" label="Stop" filled onPress={u.stop} />
          ) : (
            <IconButton icon="arrow-up" label="Send" filled disabled={!draft.trim()} onPress={submit} />
          )}
        </View>
      </KeyboardAvoidingView>

      {care && <Care open={!!sheet && sheet in PAGES} first={sheet && sheet in PAGES ? PAGES[sheet as keyof typeof PAGES] : 'clean'} onClose={() => setSheet(null)} />}
      {canUseApps && <ReachSheet open={sheet === 'reach'} state={reach} onClose={() => setSheet(null)} />}
      <SettingsSheet
        reach={reach}
        onReach={() => setSheet('reach')}
        open={sheet === 'settings'}
        onClose={() => setSheet(null)}
        settings={settings}
        onChange={onSettings}
        ai={ai}
        onAi={onAi}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  head: { flexDirection: 'row', alignItems: 'center', paddingLeft: 20, paddingRight: 8, paddingVertical: 6 },
  brand: { color: C.text, fontSize: 18, fontWeight: '800', letterSpacing: 5 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 3 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  linkText: { color: C.muted, fontSize: 13, flexShrink: 1 },
  orbAlone: { flex: 1 },
  orb: { height: '42%' },
  orbSmall: { height: 110 },
  hint: { color: C.muted, fontFamily: MONO, fontSize: 14, textAlign: 'center', paddingHorizontal: 20, paddingVertical: 10 },
  start: { paddingHorizontal: 24, paddingBottom: 20, gap: 14, width: '100%', maxWidth: 480, alignSelf: 'center' },
  startText: { color: C.muted, fontSize: 16, lineHeight: 23, textAlign: 'center' },
  log: { paddingHorizontal: 20, paddingVertical: 8, gap: 14, width: '100%', maxWidth: 640, alignSelf: 'center' },
  user: { alignSelf: 'flex-end', maxWidth: '85%', color: C.text, fontSize: 16, lineHeight: 22, backgroundColor: C.line, borderRadius: 16, borderBottomRightRadius: 4, paddingHorizontal: 14, paddingVertical: 9, overflow: 'hidden' },
  ultron: { color: C.text, fontSize: 18, lineHeight: 27 },
  note: { color: C.warn, fontSize: 14, lineHeight: 20 },
  ask: { borderWidth: 1, borderColor: C.line, backgroundColor: C.panel, borderRadius: 16, padding: 16, gap: 4, width: '90%', maxWidth: 600, maxHeight: '75%', alignSelf: 'center' },
  askTitle: { color: C.text, fontSize: 18, fontWeight: '700', marginBottom: 4 },
  askLine: { color: C.text, fontSize: 16, lineHeight: 22 },
  confirm: { flexDirection: 'row', gap: 10 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 6, margin: 12, padding: 5, paddingLeft: 16, borderRadius: 19, borderWidth: 1, borderColor: C.line, backgroundColor: C.panel },
  input: { flex: 1, minWidth: 0, height: 48, color: C.text, fontSize: 16 },
});
