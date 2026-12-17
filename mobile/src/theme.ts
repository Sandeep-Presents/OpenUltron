import { Platform } from 'react-native';

/** The desktop HUD's palette: near-black red, warm white, Ultron red. */
export const C = {
  bg: '#070203',
  panel: '#160608',
  line: '#4a1512',
  text: '#ffe8e4',
  muted: '#c49a95',
  accent: '#ff2a1f',
  onAccent: '#1a0302',
  ok: '#3dffa8',
  warn: '#ffc247',
};

export const MONO = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'Consolas, monospace' });
