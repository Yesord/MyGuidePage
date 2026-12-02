import React, { useEffect, useImperativeHandle, useRef } from 'react';
import { AdaptiveFramePacer } from '../utils/framePacer';

export interface LusionOilBackdropHandle {
  /** Feed live pointer movement (viewport pixels) into the fluid oil-paint velocity & pigment field */
  splatPointer: (clientX: number, clientY: number, dx: number, dy: number, hexColor?: string) => void;
  /** Emit a delicate radial oil-pigment bloom around a bright star when hovered or clicked */
  bloomAtStar: (screenX: number, screenY: number, hexColor: string, strength?: number) => void;
  /** Sync smooth visibility 0..1 directly from the 3D Worldline Tree camera ascent (zero React re-renders!) */
  setVisibility: (alpha: number) => void;
}

interface LusionOilBackdropProps {
  isCharged: boolean;
}

interface FluidFBO {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
  attach: (id: number) => number;
}

interface DoubleFBO {
  width: number;
  height: number;
  read: FluidFBO;
  write: FluidFBO;
  swap: () => void;
}

interface PendingSplat {
  nx: number;
  ny: number;
  vx: number;
  vy: number;
  r: number;
  g: number;
  b: number;
  radius: number;
}

function hexToRgb01(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.42, 0.88, 1.0];
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

// Iridescent Lusion-inspired painterly palette (icy cyan, periwinkle-violet, warm Vermeer gold, pearlescent rose)
const OIL_PALETTE: Array<[number, number, number]> = [
  [0.34, 0.84, 1.0],  // Luminous cyan
  [0.64, 0.52, 1.0],  // Periwinkle lavender
  [0.98, 0.74, 0.45], // Warm Vermeer amber-gold
  [0.88, 0.56, 0.86], // Pearlescent rose-lilac
  [0.45, 0.92, 0.88], // Sea-glass aqua
];

const BASE_VERTEX = `
precision highp float;
attribute vec2 aPosition;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform vec2 texelSize;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

const SPLAT_FRAGMENT = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D uTarget;
uniform float aspectRatio;
uniform vec3 color;
uniform vec2 point;
uniform float radius;
void main () {
  vec2 p = vUv - point;
  p.x *= aspectRatio;
  vec3 splat = exp(-dot(p, p) / radius) * color;
  vec3 base = texture2D(uTarget, vUv).xyz;
  gl_FragColor = vec4(base + splat, 1.0);
}
`;

const ADVECTION_FRAGMENT = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
uniform sampler2D uVelocity;
uniform sampler2D uSource;
uniform vec2 texelSize;
uniform float dt;
uniform float dissipation;
void main () {
  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
  vec4 result = texture2D(uSource, coord);
  float decay = 1.0 + dissipation * dt;
  gl_FragColor = result / decay;
}
`;

const DIVERGENCE_FRAGMENT = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uVelocity, vL).x;
  float R = texture2D(uVelocity, vR).x;
  float T = texture2D(uVelocity, vT).y;
  float B = texture2D(uVelocity, vB).y;
  vec2 C = texture2D(uVelocity, vUv).xy;
  if (vL.x < 0.0) { L = -C.x; }
  if (vR.x > 1.0) { R = -C.x; }
  if (vT.y > 1.0) { T = -C.y; }
  if (vB.y < 0.0) { B = -C.y; }
  float div = 0.5 * (R - L + T - B);
  gl_FragColor = vec4(div, 0.0, 0.0, 1.0);
}
`;

const CURL_FRAGMENT = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uVelocity, vL).y;
  float R = texture2D(uVelocity, vR).y;
  float T = texture2D(uVelocity, vT).x;
  float B = texture2D(uVelocity, vB).x;
  float vorticity = R - L - T + B;
  gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);
}
`;

const VORTICITY_FRAGMENT = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uVelocity;
uniform sampler2D uCurl;
uniform float curl;
uniform float dt;
void main () {
  float L = texture2D(uCurl, vL).x;
  float R = texture2D(uCurl, vR).x;
  float T = texture2D(uCurl, vT).x;
  float B = texture2D(uCurl, vB).x;
  float C = texture2D(uCurl, vUv).x;
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(L) - abs(R));
  force /= length(force) + 0.0001;
  force *= curl * C;
  force.y *= -1.0;
  vec2 vel = texture2D(uVelocity, vUv).xy;
  vel += force * dt;
  vel = clamp(vel, -1000.0, 1000.0);
  gl_FragColor = vec4(vel, 0.0, 1.0);
}
`;

const PRESSURE_FRAGMENT = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uDivergence;
void main () {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  float divergence = texture2D(uDivergence, vUv).x;
  float pressure = (L + R + B + T - divergence) * 0.25;
  gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);
}
`;

const GRADIENT_SUBTRACT_FRAGMENT = `
precision mediump float;
precision mediump sampler2D;
varying highp vec2 vUv;
varying highp vec2 vL;
varying highp vec2 vR;
varying highp vec2 vT;
varying highp vec2 vB;
uniform sampler2D uPressure;
uniform sampler2D uVelocity;
void main () {
  float L = texture2D(uPressure, vL).x;
  float R = texture2D(uPressure, vR).x;
  float T = texture2D(uPressure, vT).x;
  float B = texture2D(uPressure, vB).x;
  vec2 velocity = texture2D(uVelocity, vUv).xy;
  velocity.xy -= vec2(R - L, T - B);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}
`;

/**
 * Lusion-inspired Velvety Oil-Painting Fluid Display Shader:
 * - Rich nocturnal oil-canvas ground (deep velvet indigo, Prussian blue, twilight violet, muted teal, warm Vermeer gold)
 * - Smooth Navier-Stokes curled oil-paint ribbons with delicate single-sweep pearlescent thin-film highlights (ZERO zebra banding!)
 * - Soft impasto brushstroke lighting & subtle anti-banding film dither (ZERO sine-grid moiré!)
 */
const DISPLAY_OIL_FRAGMENT = `
precision highp float;
precision highp sampler2D;
varying vec2 vUv;
varying vec2 vL;
varying vec2 vR;
varying vec2 vT;
varying vec2 vB;
uniform sampler2D uDye;
uniform sampler2D uVelocity;
uniform float uTime;
uniform float uAspect;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += a * noise(p);
    p = rot * p * 2.02 + vec2(13.1, 7.4);
    a *= 0.5;
  }
  return v;
}

// Gentle pastel pearlescent sheen (never wraps into harsh rainbow zebra stripes!)
vec3 pearlSheen(float t) {
  vec3 icyCyan = vec3(0.58, 0.88, 1.00);
  vec3 periwinkle = vec3(0.72, 0.66, 1.00);
  vec3 warmGold = vec3(0.98, 0.80, 0.58);
  vec3 softRose = vec3(0.90, 0.68, 0.88);
  float w = fract(t);
  if (w < 0.33) return mix(icyCyan, periwinkle, w * 3.0);
  if (w < 0.66) return mix(periwinkle, warmGold, (w - 0.33) * 3.0);
  return mix(warmGold, softRose, (w - 0.66) * 3.0);
}

void main () {
  vec2 uv = vUv;
  vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);

  // Sample fluid velocity & gently compress dye energy so rapid sweeps stay velvety creamy oil-paint
  vec2 vel = texture2D(uVelocity, uv).xy;
  vec2 disp = clamp(vel * 0.0012, -0.02, 0.02);

  vec3 rawC = vec3(
    texture2D(uDye, uv + disp * 0.85).r,
    texture2D(uDye, uv).g,
    texture2D(uDye, uv - disp * 0.85).b
  );
  vec3 dyeC = rawC / (1.0 + length(rawC) * 0.85);
  vec3 dyeL = texture2D(uDye, vL).rgb;
  vec3 dyeR = texture2D(uDye, vR).rgb;
  vec3 dyeT = texture2D(uDye, vT).rgb;
  vec3 dyeB = texture2D(uDye, vB).rgb;

  // Domain-warped nocturnal oil-painting ground (flows organically & warps gently under fluid velocity!)
  float t = uTime * 0.085;
  vec2 qUv = p * 1.52 + disp * 5.8;
  vec2 q = vec2(
    fbm(qUv + vec2(t * 0.65, -t * 0.35)),
    fbm(qUv + vec2(-t * 0.45, t * 0.55) + vec2(5.2, 1.3))
  );
  vec2 r = vec2(
    fbm(qUv + 2.45 * q + vec2(1.7, 9.2) + t * 0.32),
    fbm(qUv + 2.45 * q + vec2(8.3, 2.8) - t * 0.24)
  );
  float paintField = fbm(qUv + 2.25 * r);

  // Museum nocturnal oil-painting palette (deep cerulean, amethyst glaze, muted aqua, warm ochre-gold highlights)
  vec3 colVoid    = vec3(0.030, 0.035, 0.082);
  vec3 colPruss   = vec3(0.068, 0.155, 0.305);
  vec3 colAmeth   = vec3(0.185, 0.105, 0.335);
  vec3 colAqua    = vec3(0.095, 0.295, 0.385);
  vec3 colGold    = vec3(0.365, 0.235, 0.135);

  vec3 oilGround = mix(colVoid, colPruss, smoothstep(0.14, 0.72, paintField));
  oilGround = mix(oilGround, colAmeth, smoothstep(0.24, 0.76, q.x) * 0.72);
  oilGround = mix(oilGround, colAqua, smoothstep(0.42, 0.86, r.y) * 0.46);
  oilGround = mix(oilGround, colGold, smoothstep(0.56, 0.90, r.x * paintField * 1.62) * 0.54);

  // Soft impasto oil brushstroke relief lighting on the ambient painting
  float brushDx = paintField - fbm(qUv + 2.25 * r + vec2(0.016, 0.0));
  float brushDy = paintField - fbm(qUv + 2.25 * r + vec2(0.0, 0.016));
  vec3 brushNorm = normalize(vec3(brushDx * 11.0, brushDy * 11.0, 1.0));
  float brushLight = pow(max(0.0, dot(brushNorm, normalize(vec3(-0.42, 0.64, 0.86)))), 7.0);
  oilGround += vec3(0.16, 0.19, 0.31) * brushLight * 0.42;

  // Smooth compressed fluid heightfield for silky oil-ribbon bevels & Lusion pearlescent rim glow
  float hL = length(dyeL) / (1.0 + length(dyeL) * 0.85);
  float hR = length(dyeR) / (1.0 + length(dyeR) * 0.85);
  float hT = length(dyeT) / (1.0 + length(dyeT) * 0.85);
  float hB = length(dyeB) / (1.0 + length(dyeB) * 0.85);
  float hC = length(dyeC);

  vec2 grad = vec2(hR - hL, hT - hB);
  float gradMag = length(grad);
  float ribbonRim = smoothstep(0.018, 0.19, gradMag);

  vec3 fluidNorm = normalize(vec3(-grad.x * 4.2, -grad.y * 4.2, 1.0));
  vec3 lightDir = normalize(vec3(-0.35, 0.62, 0.92));
  float diff = clamp(dot(fluidNorm, lightDir), 0.0, 1.0);
  float spec = pow(max(0.0, dot(reflect(-lightDir, fluidNorm), vec3(0.0, 0.0, 1.0))), 14.0);

  // Single-sweep gentle pearlescent glaze (smooth color shift across flow, ZERO concentric rings!)
  float smoothPhase = q.x * 0.48 + r.y * 0.36 + hC * 0.16 + uTime * 0.035;
  vec3 pearl = pearlSheen(smoothPhase);

  // Creamy painted pigment cloud + soft silky pearlescent ribbon rim
  vec3 pigmentCloud = mix(dyeC, pearl * max(0.28, hC), 0.36) * (0.58 + 0.42 * diff);
  vec3 silkEdge = mix(pearl, vec3(0.96, 0.97, 1.0), 0.45) * (ribbonRim * 0.42 + spec * 0.34);

  vec3 color = oilGround + pigmentCloud * 0.56 + silkEdge * smoothstep(0.02, 0.25, hC);

  // Gentle depth vignette framing the glowing Worldline Tree & bottom Nixie meter
  float centerDist = length(p * vec2(0.84, 1.02));
  float vig = 1.0 - smoothstep(0.48, 1.28, centerDist) * 0.32;
  color *= vig;

  // Subtle organic blue-noise-style film dither (eliminates 8-bit dark-sky banding with ZERO moiré!)
  float grain = (hash21(gl_FragCoord.xy + fract(uTime) * 17.0) - 0.5) * 0.014;
  color += grain;

  // Velvety filmic shoulder
  color = color / (1.0 + color * 0.26);

  gl_FragColor = vec4(color, 1.0);
}
`;

export const LusionOilBackdrop = React.forwardRef<LusionOilBackdropHandle, LusionOilBackdropProps>(
  ({ isCharged }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const visibilityRef = useRef(0);
    const isChargedRef = useRef(isCharged);
    const pendingSplatsRef = useRef<PendingSplat[]>([]);
    const paletteIdxRef = useRef(0);

    useEffect(() => {
      isChargedRef.current = isCharged;
    }, [isCharged]);

    useImperativeHandle(
      ref,
      () => ({
        splatPointer: (clientX, clientY, dx, dy, hexColor) => {
          if (visibilityRef.current < 0.03) return;
          const w = Math.max(1, window.innerWidth);
          const h = Math.max(1, window.innerHeight);
          const speed = Math.hypot(dx, dy);
          if (speed < 0.6) return;

          let rgb: [number, number, number];
          if (hexColor) {
            rgb = hexToRgb01(hexColor);
          } else {
            paletteIdxRef.current = (paletteIdxRef.current + 0.045) % OIL_PALETTE.length;
            const i0 = Math.floor(paletteIdxRef.current);
            const i1 = (i0 + 1) % OIL_PALETTE.length;
            const f = paletteIdxRef.current - i0;
            const c0 = OIL_PALETTE[i0];
            const c1 = OIL_PALETTE[i1];
            rgb = [
              c0[0] + (c1[0] - c0[0]) * f,
              c0[1] + (c1[1] - c0[1]) * f,
              c0[2] + (c1[2] - c0[2]) * f,
            ];
          }

          const gain = Math.min(0.86, 0.28 + speed * 0.018);
          pendingSplatsRef.current.push({
            nx: clientX / w,
            ny: 1 - clientY / h,
            vx: Math.max(-44, Math.min(44, (dx / w) * 760)),
            vy: Math.max(-44, Math.min(44, (-dy / h) * 760)),
            r: rgb[0] * gain,
            g: rgb[1] * gain,
            b: rgb[2] * gain,
            radius: 0.0048 + Math.min(0.0042, speed * 0.00009),
          });
          if (pendingSplatsRef.current.length > 18) {
            pendingSplatsRef.current.splice(0, pendingSplatsRef.current.length - 18);
          }
        },

        bloomAtStar: (screenX, screenY, hexColor, strength = 1) => {
          if (visibilityRef.current < 0.05) return;
          const w = Math.max(1, window.innerWidth);
          const h = Math.max(1, window.innerHeight);
          const [r, g, b] = hexToRgb01(hexColor);
          const nx = screenX / w;
          const ny = 1 - screenY / h;
          const ang = performance.now() * 0.0018;
          // 2 silky counter-curling painterly wisps behind the bright star (zero bullseye rings)
          for (let k = 0; k < 2; k++) {
            const dir = k === 0 ? 1 : -1;
            pendingSplatsRef.current.push({
              nx,
              ny,
              vx: Math.cos(ang + k * Math.PI) * 16 * dir * strength,
              vy: Math.sin(ang + k * Math.PI) * 16 * strength,
              r: r * 0.32 * strength,
              g: g * 0.32 * strength,
              b: b * 0.32 * strength,
              radius: 0.0082,
            });
          }
        },

        setVisibility: (alpha: number) => {
          const clamped = Math.max(0, Math.min(1, alpha));
          visibilityRef.current = clamped;
          if (wrapRef.current) {
            wrapRef.current.style.opacity = clamped.toFixed(4);
          }
        },
      }),
      []
    );

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const glOpts: WebGLContextAttributes = {
        alpha: false,
        depth: false,
        stencil: false,
        antialias: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance',
      };

      const gl2 = canvas.getContext('webgl2', glOpts) as WebGL2RenderingContext | null;
      const gl: WebGLRenderingContext | WebGL2RenderingContext | null =
        gl2 ?? (canvas.getContext('webgl', glOpts) as WebGLRenderingContext | null);

      const initWebGLFluid = () => {
        if (!gl) return null;

        let halfFloatTexType: number;
        let internalFormat: number;
        const format = gl.RGBA;
        let linearFilter: number = gl.LINEAR;

        if (gl2) {
          const extColorFloat = gl2.getExtension('EXT_color_buffer_float');
          gl2.getExtension('OES_texture_float_linear');
          if (!extColorFloat) return null;
          halfFloatTexType = gl2.HALF_FLOAT;
          internalFormat = gl2.RGBA16F;
        } else {
          const halfFloat = gl.getExtension('OES_texture_half_float');
          const halfFloatLinear = gl.getExtension('OES_texture_half_float_linear');
          if (!halfFloat) return null;
          halfFloatTexType = halfFloat.HALF_FLOAT_OES;
          internalFormat = gl.RGBA;
          linearFilter = halfFloatLinear ? gl.LINEAR : gl.NEAREST;
        }

        const compile = (type: number, source: string) => {
          const shader = gl.createShader(type);
          if (!shader) return null;
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            gl.deleteShader(shader);
            return null;
          }
          return shader;
        };

        const createProgram = (fragSrc: string) => {
          const vs = compile(gl.VERTEX_SHADER, BASE_VERTEX);
          const fs = compile(gl.FRAGMENT_SHADER, fragSrc);
          if (!vs || !fs) return null;
          const prog = gl.createProgram();
          if (!prog) return null;
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.bindAttribLocation(prog, 0, 'aPosition');
          gl.linkProgram(prog);
          if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.deleteProgram(prog);
            return null;
          }
          const uniforms: Record<string, WebGLUniformLocation | null> = {};
          const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
          for (let i = 0; i < count; i++) {
            const info = gl.getActiveUniform(prog, i);
            if (info) uniforms[info.name] = gl.getUniformLocation(prog, info.name);
          }
          return { program: prog, uniforms };
        };

        const splatProg = createProgram(SPLAT_FRAGMENT);
        const advectionProg = createProgram(ADVECTION_FRAGMENT);
        const divergenceProg = createProgram(DIVERGENCE_FRAGMENT);
        const curlProg = createProgram(CURL_FRAGMENT);
        const vorticityProg = createProgram(VORTICITY_FRAGMENT);
        const pressureProg = createProgram(PRESSURE_FRAGMENT);
        const gradSubProg = createProgram(GRADIENT_SUBTRACT_FRAGMENT);
        const displayProg = createProgram(DISPLAY_OIL_FRAGMENT);

        if (
          !splatProg ||
          !advectionProg ||
          !divergenceProg ||
          !curlProg ||
          !vorticityProg ||
          !pressureProg ||
          !gradSubProg ||
          !displayProg
        ) {
          return null;
        }

        const createFBO = (w: number, h: number, filter: number): FluidFBO | null => {
          gl.activeTexture(gl.TEXTURE0);
          const texture = gl.createTexture();
          const fbo = gl.createFramebuffer();
          if (!texture || !fbo) return null;
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, halfFloatTexType, null);

          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
          const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
          if (status !== gl.FRAMEBUFFER_COMPLETE) {
            gl.deleteFramebuffer(fbo);
            gl.deleteTexture(texture);
            return null;
          }
          gl.viewport(0, 0, w, h);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          return {
            texture,
            fbo,
            width: w,
            height: h,
            attach: (id: number) => {
              gl.activeTexture(gl.TEXTURE0 + id);
              gl.bindTexture(gl.TEXTURE_2D, texture);
              return id;
            },
          };
        };

        const createDoubleFBO = (w: number, h: number, filter: number): DoubleFBO | null => {
          const f1 = createFBO(w, h, filter);
          const f2 = createFBO(w, h, filter);
          if (!f1 || !f2) return null;
          return {
            width: w,
            height: h,
            read: f1,
            write: f2,
            swap() {
              const tmp = this.read;
              this.read = this.write;
              this.write = tmp;
            },
          };
        };

        const simW = 128;
        const simH = 128;
        const dyeW = 256;
        const dyeH = 256;

        const velocity = createDoubleFBO(simW, simH, linearFilter);
        const dye = createDoubleFBO(dyeW, dyeH, linearFilter);
        const divergence = createFBO(simW, simH, gl.NEAREST);
        const curl = createFBO(simW, simH, gl.NEAREST);
        const pressure = createDoubleFBO(simW, simH, gl.NEAREST);

        if (!velocity || !dye || !divergence || !curl || !pressure) {
          return null;
        }

        // Fullscreen quad buffer
        const quadBuf = gl.createBuffer();
        const idxBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
        gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.enableVertexAttribArray(0);

        const blit = (target: FluidFBO | null) => {
          if (target) {
            gl.viewport(0, 0, target.width, target.height);
            gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
          } else {
            gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          }
          gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
        };

        const applySplat = (s: PendingSplat, aspect: number) => {
          gl.useProgram(splatProg.program);
          gl.uniform1f(splatProg.uniforms.aspectRatio, aspect);
          gl.uniform2f(splatProg.uniforms.point, s.nx, s.ny);
          gl.uniform1f(splatProg.uniforms.radius, s.radius);

          gl.uniform1i(splatProg.uniforms.uTarget, velocity.read.attach(0));
          gl.uniform3f(splatProg.uniforms.color, s.vx, s.vy, 0.0);
          blit(velocity.write);
          velocity.swap();

          gl.uniform1i(splatProg.uniforms.uTarget, dye.read.attach(0));
          gl.uniform3f(splatProg.uniforms.color, s.r, s.g, s.b);
          blit(dye.write);
          dye.swap();
        };

        const resize = () => {
          // Render oil background at crisp 0.72× viewport scale (soft painterly smoothness & ultra-light GPU load!)
          const dpr = Math.min(window.devicePixelRatio || 1, 1.25) * 0.72;
          canvas.width = Math.max(320, Math.floor(window.innerWidth * dpr));
          canvas.height = Math.max(240, Math.floor(window.innerHeight * dpr));
        };
        resize();
        window.addEventListener('resize', resize);

        // Seed 3 lush initial oil-paint swirls so the Worldline Tree immediately opens onto a living canvas
        const seedInitialSwirls = (aspect: number) => {
          applySplat(
            { nx: 0.28, ny: 0.62, vx: 22, vy: 12, r: 0.34, g: 0.78, b: 0.96, radius: 0.012 },
            aspect
          );
          applySplat(
            { nx: 0.72, ny: 0.56, vx: -20, vy: 14, r: 0.68, g: 0.48, b: 0.98, radius: 0.012 },
            aspect
          );
          applySplat(
            { nx: 0.5, ny: 0.24, vx: 14, vy: 24, r: 0.96, g: 0.72, b: 0.44, radius: 0.01 },
            aspect
          );
        };
        seedInitialSwirls(window.innerWidth / Math.max(1, window.innerHeight));

        const pacer = new AdaptiveFramePacer(performance.now());
        let rafId = 0;
        let simTime = 0;
        let lastAmbientSplat = 0;
        let activeGraceUntil = 0;

        const render = (now: number) => {
          rafId = window.requestAnimationFrame(render);

          // ZERO GPU/CPU work while user is in the portal screen or tunnel mode!
          const vis = visibilityRef.current;
          if (vis < 0.015) return;

          if (pendingSplatsRef.current.length > 0) {
            activeGraceUntil = now + 950;
          }
          const isFluidActive = now < activeGraceUntil || (vis > 0.02 && vis < 0.98);
          const { shouldDraw, dtScale } = pacer.step(now, isFluidActive);
          if (!shouldDraw) return;

          const dt = Math.min(0.028, 0.0155 * dtScale);
          const charged = isChargedRef.current;
          simTime += charged ? dt : dt * 0.15;
          const aspect = window.innerWidth / Math.max(1, window.innerHeight);

          // Apply all queued cursor & star pigment splats
          while (pendingSplatsRef.current.length > 0) {
            const s = pendingSplatsRef.current.shift()!;
            applySplat(s, aspect);
          }

          // Gentle ambient oil-paint currents drifting sparsely behind the tree canopy
          if (charged && now - lastAmbientSplat > 1150) {
            lastAmbientSplat = now;
            const a = simTime * 0.42;
            const nx = 0.5 + Math.cos(a) * 0.34;
            const ny = 0.52 + Math.sin(a * 1.35) * 0.28;
            const c = OIL_PALETTE[Math.floor((simTime * 0.28) % OIL_PALETTE.length)];
            applySplat(
              {
                nx,
                ny,
                vx: -Math.sin(a) * 9.0,
                vy: Math.cos(a * 1.35) * 9.0,
                r: c[0] * 0.18,
                g: c[1] * 0.18,
                b: c[2] * 0.18,
                radius: 0.0078,
              },
              aspect
            );
          }

          // 1. Curl
          gl.useProgram(curlProg.program);
          gl.uniform2f(curlProg.uniforms.texelSize, 1 / simW, 1 / simH);
          gl.uniform1i(curlProg.uniforms.uVelocity, velocity.read.attach(0));
          blit(curl);

          // 2. Vorticity confinement (signature swirling Lusion fluid curls!)
          gl.useProgram(vorticityProg.program);
          gl.uniform2f(vorticityProg.uniforms.texelSize, 1 / simW, 1 / simH);
          gl.uniform1i(vorticityProg.uniforms.uVelocity, velocity.read.attach(0));
          gl.uniform1i(vorticityProg.uniforms.uCurl, curl.attach(1));
          gl.uniform1f(vorticityProg.uniforms.curl, 24.0);
          gl.uniform1f(vorticityProg.uniforms.dt, dt);
          blit(velocity.write);
          velocity.swap();

          // 3. Divergence
          gl.useProgram(divergenceProg.program);
          gl.uniform2f(divergenceProg.uniforms.texelSize, 1 / simW, 1 / simH);
          gl.uniform1i(divergenceProg.uniforms.uVelocity, velocity.read.attach(0));
          blit(divergence);

          // 4. Pressure Jacobi solve (8 light GPU passes)
          gl.useProgram(pressureProg.program);
          gl.uniform2f(pressureProg.uniforms.texelSize, 1 / simW, 1 / simH);
          gl.uniform1i(pressureProg.uniforms.uDivergence, divergence.attach(0));
          for (let i = 0; i < 8; i++) {
            gl.uniform1i(pressureProg.uniforms.uPressure, pressure.read.attach(1));
            blit(pressure.write);
            pressure.swap();
          }

          // 5. Gradient subtract
          gl.useProgram(gradSubProg.program);
          gl.uniform2f(gradSubProg.uniforms.texelSize, 1 / simW, 1 / simH);
          gl.uniform1i(gradSubProg.uniforms.uPressure, pressure.read.attach(0));
          gl.uniform1i(gradSubProg.uniforms.uVelocity, velocity.read.attach(1));
          blit(velocity.write);
          velocity.swap();

          // 6. Advect velocity (snappy fluid settle ~1.1s)
          gl.useProgram(advectionProg.program);
          gl.uniform2f(advectionProg.uniforms.texelSize, 1 / simW, 1 / simH);
          gl.uniform1i(advectionProg.uniforms.uVelocity, velocity.read.attach(0));
          gl.uniform1i(advectionProg.uniforms.uSource, velocity.read.attach(0));
          gl.uniform1f(advectionProg.uniforms.dt, dt);
          gl.uniform1f(advectionProg.uniforms.dissipation, 1.75);
          blit(velocity.write);
          velocity.swap();

          // 7. Advect oil-paint dye (crisp Lusion ~0.85s smooth dissipation!)
          gl.uniform2f(advectionProg.uniforms.texelSize, 1 / dyeW, 1 / dyeH);
          gl.uniform1i(advectionProg.uniforms.uVelocity, velocity.read.attach(0));
          gl.uniform1i(advectionProg.uniforms.uSource, dye.read.attach(1));
          gl.uniform1f(advectionProg.uniforms.dissipation, 2.65);
          blit(dye.write);
          dye.swap();

          // 8. Display iridescent oil-painting composite to screen
          gl.useProgram(displayProg.program);
          gl.uniform2f(displayProg.uniforms.texelSize, 1 / dyeW, 1 / dyeH);
          gl.uniform1i(displayProg.uniforms.uDye, dye.read.attach(0));
          gl.uniform1i(displayProg.uniforms.uVelocity, velocity.read.attach(1));
          gl.uniform1f(displayProg.uniforms.uTime, simTime);
          gl.uniform1f(displayProg.uniforms.uAspect, aspect);
          blit(null);
        };

        rafId = window.requestAnimationFrame(render);

        return () => {
          window.removeEventListener('resize', resize);
          window.cancelAnimationFrame(rafId);
        };
      };

      const cleanup = initWebGLFluid();
      if (cleanup) return cleanup;

      // Single-pass WebGL painterly oil-painting fallback (works without float FBO extensions!)
      if (gl) {
        const simpleFrag = `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uAspect;
uniform vec2 uPointer;
float hash21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash21(i),hash21(i+vec2(1.,0.)),f.x),mix(hash21(i+vec2(0.,1.)),hash21(i+vec2(1.,1.)),f.x),f.y);}
float fbm(vec2 p){float v=0.0;float a=0.5;mat2 m=mat2(0.8,0.6,-0.6,0.8);for(int i=0;i<4;i++){v+=a*noise(p);p=m*p*2.02+vec2(13.1,7.4);a*=0.5;}return v;}
void main(){
  vec2 p=(vUv-0.5)*vec2(uAspect,1.0);
  float t=uTime*0.11;
  float md=exp(-length(vUv-uPointer)*3.4);
  vec2 q=vec2(fbm(p*1.7+vec2(t,-t*0.5)+md*0.35),fbm(p*1.7+vec2(-t*0.6,t*0.7)+vec2(5.2,1.3)));
  vec2 r=vec2(fbm(p*1.7+2.4*q+vec2(1.7,9.2)+t*0.3),fbm(p*1.7+2.4*q+vec2(8.3,2.8)-t*0.25));
  float f=fbm(p*1.7+2.2*r);
  vec3 c=mix(vec3(0.032,0.036,0.088),vec3(0.075,0.16,0.31),smoothstep(0.15,0.75,f));
  c=mix(c,vec3(0.19,0.11,0.36),smoothstep(0.28,0.8,q.x)*0.72);
  c=mix(c,vec3(0.36,0.23,0.14),smoothstep(0.58,0.92,r.x*f*1.5)*0.52);
  vec3 irid=0.55+0.45*cos(6.28318*(f*1.4+q.y+t+vec3(0.0,0.24,0.58)));
  c+=irid*md*0.24;
  gl_FragColor=vec4(c,1.0);
}`;
        const vs = gl.createShader(gl.VERTEX_SHADER);
        const fs = gl.createShader(gl.FRAGMENT_SHADER);
        const prog = gl.createProgram();
        if (vs && fs && prog) {
          gl.shaderSource(vs, BASE_VERTEX);
          gl.compileShader(vs);
          gl.shaderSource(fs, simpleFrag);
          gl.compileShader(fs);
          gl.attachShader(prog, vs);
          gl.attachShader(prog, fs);
          gl.bindAttribLocation(prog, 0, 'aPosition');
          gl.linkProgram(prog);
          if (gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            const qb = gl.createBuffer();
            const ib = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, qb);
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
            gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
            gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
            gl.enableVertexAttribArray(0);

            const uTimeLoc = gl.getUniformLocation(prog, 'uTime');
            const uAspectLoc = gl.getUniformLocation(prog, 'uAspect');
            const uPtrLoc = gl.getUniformLocation(prog, 'uPointer');
            const ptrSmooth = { x: 0.5, y: 0.5 };
            const resizeFallback = () => {
              const dpr = Math.min(window.devicePixelRatio || 1, 1.25) * 0.68;
              canvas.width = Math.max(320, Math.floor(window.innerWidth * dpr));
              canvas.height = Math.max(240, Math.floor(window.innerHeight * dpr));
            };
            resizeFallback();
            window.addEventListener('resize', resizeFallback);

            const pacerFb = new AdaptiveFramePacer(performance.now());
            let rafFb = 0;
            let tFb = 0;
            const drawFb = (now: number) => {
              rafFb = window.requestAnimationFrame(drawFb);
              if (visibilityRef.current < 0.015) return;
              const { shouldDraw, dtScale } = pacerFb.step(now, pendingSplatsRef.current.length > 0);
              if (!shouldDraw) return;
              tFb += 0.016 * dtScale;
              if (pendingSplatsRef.current.length > 0) {
                const last = pendingSplatsRef.current[pendingSplatsRef.current.length - 1];
                ptrSmooth.x += (last.nx - ptrSmooth.x) * 0.2;
                ptrSmooth.y += (last.ny - ptrSmooth.y) * 0.2;
                pendingSplatsRef.current.length = 0;
              }
              gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
              gl.bindFramebuffer(gl.FRAMEBUFFER, null);
              gl.useProgram(prog);
              gl.uniform1f(uTimeLoc, tFb);
              gl.uniform1f(uAspectLoc, window.innerWidth / Math.max(1, window.innerHeight));
              gl.uniform2f(uPtrLoc, ptrSmooth.x, ptrSmooth.y);
              gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
            };
            rafFb = window.requestAnimationFrame(drawFb);
            return () => {
              window.removeEventListener('resize', resizeFallback);
              window.cancelAnimationFrame(rafFb);
            };
          }
        }
      }

      // 2D canvas fallback if WebGL is completely unavailable
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) return;

      const resize2d = () => {
        canvas.width = Math.max(320, Math.floor(window.innerWidth * 0.5));
        canvas.height = Math.max(240, Math.floor(window.innerHeight * 0.5));
      };
      resize2d();
      window.addEventListener('resize', resize2d);

      const blobs: Array<{ x: number; y: number; vx: number; vy: number; r: number; color: string; life: number }> = [];
      const pacer2d = new AdaptiveFramePacer(performance.now());
      let raf2d = 0;
      let t2d = 0;

      const render2d = (now: number) => {
        raf2d = window.requestAnimationFrame(render2d);
        if (visibilityRef.current < 0.015) return;
        const { shouldDraw, dtScale } = pacer2d.step(now, pendingSplatsRef.current.length > 0);
        if (!shouldDraw) return;
        t2d += 0.012 * dtScale;

        const w = canvas.width;
        const h = canvas.height;
        while (pendingSplatsRef.current.length > 0) {
          const s = pendingSplatsRef.current.shift()!;
          blobs.push({
            x: s.nx * w,
            y: (1 - s.ny) * h,
            vx: s.vx * 0.12,
            vy: -s.vy * 0.12,
            r: Math.min(w, h) * 0.14,
            color: `rgb(${Math.min(255, Math.round(s.r * 255))},${Math.min(255, Math.round(s.g * 255))},${Math.min(255, Math.round(s.b * 255))})`,
            life: 1,
          });
        }

        ctx2d.fillStyle = '#080917';
        ctx2d.fillRect(0, 0, w, h);
        ctx2d.globalCompositeOperation = 'lighter';
        for (let i = blobs.length - 1; i >= 0; i--) {
          const b = blobs[i];
          b.x += b.vx * dtScale;
          b.y += b.vy * dtScale;
          b.vx *= 0.96;
          b.vy *= 0.96;
          b.r += 0.65 * dtScale;
          b.life -= 0.036 * dtScale;
          if (b.life <= 0) {
            blobs.splice(i, 1);
            continue;
          }
          const g = ctx2d.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
          g.addColorStop(0, b.color.replace('rgb', 'rgba').replace(')', `, ${b.life * 0.22})`));
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx2d.fillStyle = g;
          ctx2d.beginPath();
          ctx2d.arc(b.x, b.y, b.r, 0, Math.PI * 2);
          ctx2d.fill();
        }
        ctx2d.globalCompositeOperation = 'source-over';
      };

      raf2d = window.requestAnimationFrame(render2d);
      return () => {
        window.removeEventListener('resize', resize2d);
        window.cancelAnimationFrame(raf2d);
      };
    }, []);

    return (
      <div
        ref={wrapRef}
        className="wl3d-oil-backdrop"
        style={{ opacity: 0 }}
        aria-hidden="true"
      >
        <canvas ref={canvasRef} className="wl3d-oil-canvas" />
      </div>
    );
  }
);

LusionOilBackdrop.displayName = 'LusionOilBackdrop';
