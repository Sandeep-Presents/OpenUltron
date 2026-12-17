import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { AccessibilityInfo, AppState, PixelRatio, StyleSheet } from 'react-native';
import { ORB_PARAMS, PARAM_NAMES, resolveOrbState, type OrbInputs, type ParamName } from './orbStates';

/**
 * Ultron's neural orb for phones: the desktop HUD's dust cloud (same states,
 * same folding and ring motion as frontend/src/lib/neuralOrb.ts) drawn in one
 * additive pass with fewer grains, without the HUD's blur and synapse passes.
 */

const GRAINS = 16000;

const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 dir;
layout(location=1) in vec4 rnd;
uniform float uT, uPhi, uYaw, uRingAng, uSize, uAspect;
uniform float uMorph, uRing, uRipple, uBright, uHeat, uEnergy, uFlush, uScatter, uAmp, uGlitch, uPulse, uFire;
out vec3 vC;
const float TAU = 6.28318530718;

float sstep(float x) { x = clamp(x, 0.0, 1.0); return x * x * x * (x * (6.0 * x - 15.0) + 10.0); }

vec3 rot(vec3 p, float yaw, float pitch) {
  float x = p.x * cos(yaw) + p.z * sin(yaw);
  float z = -p.x * sin(yaw) + p.z * cos(yaw);
  return vec3(x, p.y * cos(pitch) - z * sin(pitch), p.y * sin(pitch) + z * cos(pitch));
}

// fold: flatten into a sail, twist, curl, sweep
vec3 warp(vec3 p, float phi, float T, float th) {
  float ax = cos(th * 2.0 + 0.6), az = sin(th * 2.0 + 0.6);
  float d = (p.x * ax + p.z * az) * 0.5 * T;
  p -= vec3(d * ax, 0.0, d * az);
  float a = T * (2.6 * p.y + 1.1 * sin(phi + 1.8 * p.x));
  p.xz = vec2(p.x * cos(a) + p.z * sin(a), -p.x * sin(a) + p.z * cos(a));
  float b = T * (1.5 * sin(phi + 1.4 * p.y) + 0.9 * p.x);
  p.xy = vec2(p.x * cos(b) - p.y * sin(b), p.x * sin(b) + p.y * cos(b));
  p.x += T * 0.42 * sin(1.3 * p.y + phi + 0.7 * p.z);
  p.y += T * 0.22 * sin(1.1 * p.z - phi + p.x);
  p.z += T * 0.42 * sin(1.2 * p.x + phi * 2.0 + 0.5);
  return p;
}

void main() {
  float th = uT * 0.26;
  // Most grains form the skin; the rest fill the core.
  float core = step(0.86, rnd.w);
  float depth0 = mix(0.16 * rnd.x * rnd.x, 0.45 + 0.5 * rnd.x, core);
  float bump = 0.10 * sin(2.1 * dir.x + 1.3 * dir.y + th * 3.0) * cos(1.7 * dir.z - th * 6.0)
    + 0.065 * sin(3.3 * dir.y - 2.2 * dir.z + th * 8.0 + 1.0)
    + 0.045 * sin(4.1 * dir.z + 2.7 * dir.x - th * 9.0)
    + uRipple * 0.07 * sin(6.0 * dir.y + 4.0 * dir.x + uT * 9.0)
    + uRipple * 0.04 * sin(8.0 * dir.z - 5.0 * dir.y - uT * 12.0);
  vec3 p = dir * 0.80 * (1.0 + bump + 0.10 * uAmp) * (1.0 - depth0);
  p = warp(p, uPhi - rnd.y * (0.12 + 0.55 * uMorph), uMorph * (0.85 + 0.3 * rnd.z), th);
  p += uScatter * (0.1 + 0.2 * rnd.z) * vec3(
    sin(3.1 * p.y + 1.7 * p.z + uPhi), sin(2.7 * p.z + 2.3 * p.x - uPhi), sin(3.3 * p.x + 1.9 * p.y));

  // A tool runs: two counter-rotating rings.
  float side = rnd.z > 0.5 ? 1.0 : -1.0;
  float ang = TAU * rnd.y + uRingAng * side;
  float rr = 0.98 + 0.05 * (rnd.x - 0.5);
  float off = 0.05 * (rnd.w - 0.5);
  vec3 g = side > 0.0 ? vec3(rr * cos(ang), off, rr * sin(ang)) : vec3(rr * cos(ang), rr * sin(ang), off);
  float ri = sstep(uRing * 1.5 - rnd.x * 0.5) * (1.0 - core);
  p = mix(p, g, ri);

  vec3 P = rot(p, uYaw, 0.35);
  vec3 n = rot(dir, uYaw, 0.35);
  float lit = clamp(-0.55 * n.x + 0.5 * n.y + 0.67 * n.z, 0.0, 1.0);
  float edge = pow(1.0 - abs(n.z), 3.0);
  float near = clamp((P.z + 1.2) / 2.4, 0.0, 1.0);
  float r = length(P.xy);

  float w = (0.10 + 0.75 * lit * lit * (1.0 - 0.6 * uMorph) + 0.4 * near * near * uMorph) * (0.4 + 0.6 * rnd.x);
  vec3 c = mix(vec3(0.62, 0.02, 0.04), vec3(1.0, 0.20, 0.12), lit) * w;
  c += vec3(0.60, 0.03, 0.12) * edge * 0.45 * (1.0 - ri) * (1.0 + uRipple);
  c += vec3(0.9, 0.22, 0.12) * ri * 0.5;
  // Firing synapses: bright sparks that come and go through the core.
  float spark = step(1.0 - 0.30 * uFire, fract(rnd.x * 17.0 + floor(uT * (1.0 + uPulse) + rnd.y * 7.0) * 0.618)) * core;
  c += vec3(1.0, 0.72, 0.55) * spark * 1.3;
  // Amber energy winding through the middle; a flush over the whole surface.
  float arms = 0.5 + 0.5 * cos(2.0 * atan(P.y, P.x) + 5.5 * r - uT * 1.6);
  c += vec3(1.0, 0.55, 0.16) * (uEnergy * exp(-r * r * 4.0) * arms * arms + uFlush * (0.2 + 0.6 * lit)) * (0.4 + 0.6 * rnd.z) * 0.9;
  c += vec3(1.0, 0.45, 0.25) * uHeat * exp(-r * r * 5.0) * 0.6;
  c *= uBright * (1.0 + 0.7 * uAmp);
  // Failure: the light greys out and the picture tears.
  c = mix(c, vec3(dot(c, vec3(0.33))) * vec3(1.0, 0.5, 0.55), uGlitch * 0.6);
  P.x += uGlitch * 0.12 * step(0.7, sin(P.y * 9.0 + floor(uT * 12.0) * 2.3));

  float persp = 3.4 / (3.4 - P.z);
  vec2 s = P.xy * persp * 0.70;
  gl_Position = vec4(uAspect > 1.0 ? vec2(s.x / uAspect, s.y) : vec2(s.x, s.y * uAspect), 0.0, 1.0);
  gl_PointSize = uSize * persp * (1.0 + 1.2 * spark);
  vC = c * 0.55;
}`;

const FS = `#version 300 es
precision mediump float;
in vec3 vC;
out vec4 o;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  o = vec4(vC * max(0.0, 1.0 - dot(d, d)), 1.0);
}`;

function grains(): Float32Array {
  const out = new Float32Array(GRAINS * 7);
  for (let i = 0; i < GRAINS; i++) {
    const z = Math.random() * 2 - 1; // even over the sphere
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - z * z);
    out.set([r * Math.cos(a), r * Math.sin(a), z, Math.random(), Math.random(), Math.random(), Math.random()], i * 7);
  }
  return out;
}

function program(gl: ExpoWebGLRenderingContext) {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`orb shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`orb program: ${gl.getProgramInfoLog(p)}`);
  return p;
}

const at = Object.fromEntries(PARAM_NAMES.map((n, i) => [n, i])) as Record<ParamName, number>;
const FROM_PARAMS: [string, ParamName][] = [
  ['uMorph', 'morph'], ['uRing', 'ring'], ['uBright', 'bright'], ['uHeat', 'heat'], ['uEnergy', 'energy'],
  ['uFlush', 'flush'], ['uScatter', 'scatter'], ['uGlitch', 'glitch'], ['uPulse', 'pulse'], ['uFire', 'fire'],
];

/** A made-up voice envelope, so the orb moves with speech without sampling it. */
const talk = (t: number) => Math.abs(Math.sin(10.4 * t)) * (0.6 + 0.4 * Math.sin(8.2 * t + 1));

export function Orb({ inputs }: { inputs: RefObject<OrbInputs> }) {
  const frame = useRef(0);
  const alive = useRef(true);
  const calm = useRef(false); // "reduce motion" is on

  useEffect(() => {
    alive.current = true;
    const set = (on: boolean) => {
      calm.current = on;
    };
    AccessibilityInfo.isReduceMotionEnabled().then(set, () => undefined);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', set);
    return () => {
      alive.current = false;
      cancelAnimationFrame(frame.current);
      sub.remove();
    };
  }, []);

  const start = useCallback(
    (gl: ExpoWebGLRenderingContext) => {
      let prog: WebGLProgram;
      try {
        prog = program(gl);
      } catch (e) {
        console.warn(e); // the button around the orb still works without it
        return;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, grains(), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      const loc: Record<string, WebGLUniformLocation | null> = {};
      const set = (name: string, v: number) => {
        if (!(name in loc)) loc[name] = gl.getUniformLocation(prog, name);
        gl.uniform1f(loc[name], v);
      };

      const v = Float32Array.from(ORB_PARAMS.idle);
      let t = 0, phi = 0, yaw = 0, ringAng = 0, level = 0, amp = 0;
      let last = Date.now();
      const draw = () => {
        if (!alive.current) return;
        frame.current = requestAnimationFrame(draw);
        const now = Date.now();
        const dt = Math.min(0.1, (now - last) / 1000);
        last = now;
        if (AppState.currentState === 'background') return; // iOS ends apps that draw there
        const i = inputs.current;
        const target = ORB_PARAMS[resolveOrbState(i, now)];
        const ease = 1 - Math.exp(-dt / 0.32);
        for (let j = 0; j < v.length; j++) v[j] += (target[j] - v[j]) * ease;
        const pace = calm.current ? 0.25 : 1;
        t += dt * pace;
        phi += dt * v[at.flow] * 2.2 * pace;
        yaw += dt * v[at.spin] * 0.55 * pace;
        ringAng += dt * 2.4 * pace;
        level += (i.level - level) * (1 - Math.exp(-dt / 0.08));
        amp += ((i.phase === 'speaking' ? talk(t) * pace : 0) - amp) * (1 - Math.exp(-dt / 0.06));

        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        gl.viewport(0, 0, w, h);
        gl.clearColor(7 / 255, 2 / 255, 3 / 255, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        for (const [name, param] of FROM_PARAMS) set(name, v[at[param]]);
        set('uRipple', v[at.ripple] * (0.2 + 1.3 * level) * pace);
        set('uT', t);
        set('uPhi', phi);
        set('uYaw', yaw);
        set('uRingAng', ringAng);
        set('uAmp', amp);
        set('uAspect', w / h);
        set('uSize', Math.max(1.5, (Math.min(w, h) / 420) * Math.min(2, PixelRatio.get())));
        gl.drawArrays(gl.POINTS, 0, GRAINS);
        gl.endFrameEXP();
      };
      draw();
    },
    [inputs],
  );

  return <GLView style={StyleSheet.absoluteFill} msaaSamples={0} onContextCreate={start} />;
}
