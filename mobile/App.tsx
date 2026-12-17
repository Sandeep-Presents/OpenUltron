import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NO_AI, type Ai } from './src/brain';
import { Talk } from './src/screens/Talk';
import { DEFAULTS, loadAi, loadSettings, saveAi, saveSettings, type Settings } from './src/storage';
import { C } from './src/theme';

export default function App() {
  const [loaded, setLoaded] = useState(false);
  const [ai, setAi] = useState<Ai>(NO_AI);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);

  useEffect(() => {
    void Promise.all([loadAi(), loadSettings()]).then(([a, s]) => {
      setAi(a);
      setSettings(s);
      setLoaded(true);
    });
  }, []);

  const changeAi = useCallback((a: Ai) => {
    setAi(a);
    void saveAi(a);
  }, []);

  const change = useCallback((s: Settings) => {
    setSettings(s);
    void saveSettings(s);
  }, []);

  return (
    <SafeAreaProvider style={{ backgroundColor: C.bg }}>
      <StatusBar style="light" />
      {loaded ? <Talk ai={ai} settings={settings} onAi={changeAi} onSettings={change} /> : <View style={{ flex: 1, backgroundColor: C.bg }} />}
    </SafeAreaProvider>
  );
}
