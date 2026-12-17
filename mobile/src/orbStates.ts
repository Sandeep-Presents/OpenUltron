/**
 * What the orb shows. The states and their numbers are the desktop HUD's
 * (frontend/src/lib/orbStates.ts); keep the two in step.
 */

export type OrbState =
  | 'idle' | 'wake' | 'listen' | 'easy' | 'normal' | 'hard' | 'tool' | 'speak' | 'success' | 'error';
export type Effort = 'easy' | 'normal' | 'hard';
export type Phase = 'idle' | 'listening' | 'thinking' | 'speaking';

export const PARAM_NAMES = [
  'morph', 'ring', 'spin', 'flow', 'fire', 'pulse', 'heat', 'ember',
  'ripple', 'glitch', 'bright', 'core', 'effort', 'energy', 'flush', 'scatter',
] as const;
export type ParamName = (typeof PARAM_NAMES)[number];

//                  morph ring spin  flow  fire  pulse heat  ember ripple glitch bright core effort energy flush scatter
export const ORB_PARAMS: Record<OrbState, readonly number[]> = {
  idle:    [0.00, 0.0, 0.35, 0.10, 0.10, 0.5, 0.00, 0.00, 0.0, 0, 0.85, 0.15, 0, 0.05, 0.00, 0.00],
  wake:    [0.04, 0.0, 0.70, 0.20, 0.35, 1.0, 0.15, 0.00, 0.3, 0, 1.15, 0.45, 0, 0.60, 1.00, 0.00],
  listen:  [0.08, 0.0, 0.45, 0.20, 0.20, 0.8, 0.05, 0.00, 1.0, 0, 1.00, 0.30, 0, 0.20, 0.00, 0.12],
  easy:    [0.40, 0.0, 0.60, 0.35, 0.25, 1.0, 0.12, 0.00, 0.0, 0, 1.00, 0.35, 1, 0.30, 0.00, 0.00],
  normal:  [0.70, 0.0, 1.00, 0.60, 0.50, 1.6, 0.35, 0.15, 0.0, 0, 1.10, 0.50, 2, 0.55, 0.00, 0.00],
  hard:    [1.00, 0.0, 2.00, 1.10, 0.97, 2.8, 0.95, 1.00, 0.0, 0, 1.30, 1.00, 3, 0.80, 0.00, 0.00],
  tool:    [0.35, 0.9, 1.20, 0.80, 0.45, 2.0, 0.35, 0.00, 0.0, 0, 1.10, 0.55, 0, 0.45, 0.00, 0.00],
  speak:   [0.62, 0.0, 0.80, 0.50, 0.60, 1.6, 0.30, 0.10, 0.0, 0, 1.15, 0.60, 0, 0.60, 0.00, 0.00],
  success: [0.04, 0.0, 0.60, 0.30, 0.30, 1.0, 0.20, 0.00, 0.0, 0, 1.30, 0.70, 0, 0.80, 0.60, 0.00],
  error:   [0.20, 0.0, 0.20, 0.10, 0.05, 0.3, 0.00, 0.00, 0.0, 1, 0.70, 0.10, 0, 0.00, 0.00, 1.00],
};

export const WAKE_MS = 700;
export const DONE_MS = 1800;
export const ERROR_MS = 2600;

/** What the orb follows; the conversation writes it, the render loop reads it. */
export type OrbInputs = {
  phase: Phase;
  effort: Effort;
  tools: number;
  /** Date.now() of the last mic start / finished reply / failure. */
  wakeAt: number;
  doneAt: number;
  errorAt: number;
  /** Microphone loudness while listening, 0..1. */
  level: number;
};

export const newOrbInputs = (): OrbInputs => ({
  phase: 'idle', effort: 'easy', tools: 0, wakeAt: 0, doneAt: 0, errorAt: 0, level: 0,
});

/** A failure wins, then the wake beat, then the work in hand. */
export function resolveOrbState(i: OrbInputs, now: number): OrbState {
  if (now - i.errorAt < ERROR_MS) return 'error';
  if (now - i.wakeAt < WAKE_MS) return 'wake';
  if (i.phase === 'thinking') return i.tools > 0 ? 'tool' : i.effort;
  if (i.phase === 'speaking') return 'speak';
  if (now - i.doneAt < DONE_MS) return 'success';
  return i.phase === 'listening' ? 'listen' : 'idle';
}
