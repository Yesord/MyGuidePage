import React, { useEffect, useRef, useState } from 'react';
import type { PortalArtworkConfig } from '../data/portals';
import { AdaptiveFramePacer, dampLerp } from '../utils/framePacer';

interface LivingPaintingWebGLProps {
  artwork: PortalArtworkConfig;
  isCharged: boolean;
  approachRef: React.MutableRefObject<number>;
  warpProgressRef: React.MutableRefObject<number>;
  pointerRef: React.MutableRefObject<{ x: number; y: number }>;
  onScreenPortalUpdate?: (coords: { x: number; y: number; radiusPx: number }) => void;
}

/**
 * Module-level decoded 2K painting cache so returning from Worldlines -> Portal
 * binds the WebGL 2K texture SYNCHRONOUSLY on Frame 0 with ZERO flash or async stutter!
 */
const DECODED_IMAGE_CACHE = new Map<string, HTMLImageElement>();

const VERTEX_SHADER_SRC = `
  attribute vec2 aPosition;
  varying vec2 vUv;
  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

/**
 * High-performance 60fps GLSL shader tuned for 2K super-resolved oil paintings:
 * - 1 single texture2D fetch at rest (instead of 15-tap sharpen*3) -> ~8x faster GPU throughput!
 * - Fast 5-tap GPU radial zoom blur ONLY when uWarp > 0.015 (with zero-extra-fetch chromatic fringe)
 * - Fast 2-octave procedural flow noise strictly guarded behind active zones
 */
const FRAGMENT_SHADER_SRC = `
  precision mediump float;

  varying vec2 vUv;

  uniform sampler2D uTexture;
  uniform vec2 uResolution;
  uniform vec2 uImageSize;
  uniform vec2 uPortalCenter;
  uniform float uPortalRadius;
  uniform vec3 uPrimaryColor;
  uniform vec3 uSecondaryColor;
  uniform float uTime;
  uniform float uCharged;
  uniform float uApproach;
  uniform float uWarp;
  uniform vec2 uPointer;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm2(vec2 p) {
    return noise(p) * 0.66 + noise(p * 2.07 + vec2(11.3, 7.9)) * 0.34;
  }

  vec2 toCoverUv(vec2 screenUv, float screenAspect, float imgAspect) {
    vec2 uv = screenUv;
    if (screenAspect > imgAspect) {
      float scale = imgAspect / screenAspect;
      uv.y = (uv.y - 0.5) * scale + 0.5;
    } else {
      float scale = screenAspect / imgAspect;
      uv.x = (uv.x - 0.5) * scale + 0.5;
    }
    return uv;
  }

  // Fast 5-tap GPU radial zoom motion blur with lightweight prismatic edge dispersion
  vec3 sampleFastRadialBlur(vec2 uv, vec2 radialDir, float blurAmount, float chromaAmount) {
    vec3 c0 = texture2D(uTexture, uv).rgb;
    vec3 c1 = texture2D(uTexture, clamp(uv + radialDir * (blurAmount * 0.5), 0.002, 0.998)).rgb;
    vec3 c2 = texture2D(uTexture, clamp(uv - radialDir * (blurAmount * 0.5), 0.002, 0.998)).rgb;
    vec3 c3 = texture2D(uTexture, clamp(uv + radialDir * (blurAmount + chromaAmount), 0.002, 0.998)).rgb;
    vec3 c4 = texture2D(uTexture, clamp(uv - radialDir * (blurAmount + chromaAmount), 0.002, 0.998)).rgb;
    vec3 avg = c0 * 0.30 + (c1 + c2) * 0.22 + (c3 + c4) * 0.13;
    // Subtle prismatic R/B shift reusing the outer taps (zero extra texture reads!)
    return vec3(mix(avg.r, c3.r, 0.24), avg.g, mix(avg.b, c4.b, 0.24));
  }

  void main() {
    vec2 screenUv = vec2(vUv.x, 1.0 - vUv.y);
    float screenAspect = uResolution.x / max(uResolution.y, 1.0);
    float imgAspect = uImageSize.x / max(uImageSize.y, 1.0);

    vec2 coverUv = toCoverUv(screenUv, screenAspect, imgAspect);

    float appEase = uApproach * uApproach * (3.0 - 2.0 * uApproach);
    float farFactor = 1.0 - appEase;
    float portraitFactor = smoothstep(1.05, 0.58, screenAspect);
    float breath = 1.0 + 0.013 * sin(uTime * 0.42) * uCharged;
    float approachZoom = mix(1.02, mix(1.44, 1.22, portraitFactor), appEase);
    float warpZoom = 1.0 + pow(uWarp, 1.9) * 3.15;
    float totalZoom = breath * approachZoom * warpZoom;

    vec2 fromPortal = coverUv - uPortalCenter;
    vec2 aspectDelta = vec2(fromPortal.x * imgAspect, fromPortal.y);
    float dist = length(aspectDelta);
    float rn = dist / max(uPortalRadius, 0.05);

    float barrelPull = 1.0 - uWarp * 0.14 * smoothstep(1.35, 0.1, rn);
    float depthFactor = smoothstep(0.15, 0.95, rn);
    vec2 parallaxOffset = uPointer * (0.009 + 0.011 * depthFactor) * (1.0 - uWarp);

    vec2 zoomedUv = uPortalCenter + (fromPortal * barrelPull) / totalZoom + parallaxOffset;

    vec2 zDelta = zoomedUv - uPortalCenter;
    vec2 zAspect = vec2(zDelta.x * imgAspect, zDelta.y);
    float zDist = length(zAspect);
    float zRn = zDist / max(uPortalRadius, 0.05);

    float coreMask = smoothstep(1.16, 0.05, zRn);
    float innerVortexMask = smoothstep(0.92, 0.0, zRn);

    // Only compute fluid noise where it visibly affects the portal vortex or rays
    float flowNoise = 0.5;
    if (zRn < 1.65 && (uCharged > 0.5 || uWarp > 0.01)) {
      flowNoise = fbm2(zAspect * 6.5 - vec2(uTime * 0.24, -uTime * 0.17));
    }

    float warpSin = sin(uWarp * 3.14159);
    float swirlStrength =
      (0.14 * sin(uTime * 0.56 - zRn * 3.8) + (flowNoise - 0.5) * 0.24) *
        innerVortexMask * uCharged +
      warpSin * 0.58 * smoothstep(1.5, 0.0, zRn);

    float cs = cos(swirlStrength);
    float sn = sin(swirlStrength);
    vec2 rotated = mat2(cs, -sn, sn, cs) * zAspect;

    float ripple = sin(zRn * 14.5 - uTime * 2.5) * 0.004 * innerVortexMask * uCharged;
    vec2 dirNorm = zDist > 0.0001 ? zAspect / zDist : vec2(0.0);
    vec2 finalAspect = rotated + dirNorm * ripple;
    vec2 safeUv = clamp(uPortalCenter + vec2(finalAspect.x / imgAspect, finalAspect.y), 0.002, 0.998);

    vec3 col;
    if (uWarp > 0.015) {
      vec2 uvDir = vec2(dirNorm.x / imgAspect, dirNorm.y);
      float blurAmt = pow(uWarp, 1.3) * 0.052 * smoothstep(0.05, 0.78, rn);
      float chromaAmt = pow(uWarp, 1.15) * 0.014 * smoothstep(0.1, 0.85, rn);
      col = sampleFastRadialBlur(safeUv, uvDir, blurAmt, chromaAmt);
    } else {
      col = texture2D(uTexture, safeUv).rgb;
    }

    // Volumetric rotating God-Rays & core singularity pulse
    float ang = atan(zAspect.y, zAspect.x);
    float rayField =
      pow(0.5 + 0.5 * sin(ang * 6.0 + uTime * 0.52 + flowNoise * 3.2), 3.0) * 0.65 +
      pow(0.5 + 0.5 * sin(ang * 11.0 - uTime * 0.82), 4.0) * 0.35;
    float rayFalloff = smoothstep(1.72, 0.12, zRn) * smoothstep(0.0, 0.24, zRn);
    float pulse = 0.78 + 0.22 * sin(uTime * 1.65);

    vec3 aetherGlow = mix(uPrimaryColor, uSecondaryColor, smoothstep(0.2, 1.1, zRn));
    float nearBoost = 0.58 + 0.42 * appEase;
    col += aetherGlow * rayField * rayFalloff * (0.25 * nearBoost * pulse * uCharged + warpSin * 0.46);

    float coreEnergy = smoothstep(0.75, 0.0, zRn);
    col += uPrimaryColor * pow(coreEnergy, 2.2) * (0.21 * nearBoost * pulse * uCharged + warpSin * 0.48);

    // Subtle burnished copper painterly sheen
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    float sheenWave = sin((screenUv.x * 2.2 - screenUv.y * 1.4) + uTime * 0.38) * 0.5 + 0.5;
    col += vec3(0.88, 0.58, 0.31) * smoothstep(0.18, 0.55, luma) * (1.0 - coreMask) * sheenWave * 0.036 * uCharged;

    // Far-shot atmospheric planar mist (skipped completely once standing at the door!)
    if (farFactor > 0.015 && uWarp < 0.85) {
      float mistDrift = noise(screenUv * vec2(2.8, 2.2) + vec2(uTime * 0.035, -uTime * 0.018));
      vec3 vaultMist = mix(vec3(0.035, 0.045, 0.105), uPrimaryColor * 0.22, mistDrift * 0.45);
      float outerDepth = smoothstep(0.18, 1.18, rn);
      float bottomFog = smoothstep(0.28, 1.0, screenUv.y) * (0.45 + 0.55 * mistDrift);
      float mistMix = farFactor * (outerDepth * 0.38 + bottomFog * 0.24) * (1.0 - uWarp);
      col = mix(col, vaultMist, clamp(mistMix, 0.0, 0.56));
    }

    // Cinematic edge vignette
    vec2 vigVec = (screenUv - vec2(0.5, 0.5)) * vec2(1.05, 1.08);
    float vig = smoothstep(1.24, 0.46, length(vigVec));
    float vigFloor = mix(0.42, 0.22, farFactor);
    col = mix(col * vigFloor, col, 0.34 + 0.66 * vig);

    // Fast path when idle (uWarp <= 0.22): skip dimensional aperture math completely!
    if (uWarp <= 0.22) {
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      return;
    }

    // ==================== DIMENSIONAL LIQUID APERTURE REVEAL ====================
    float openT = smoothstep(0.24, 0.98, uWarp);
    float openCurve = pow(openT, 1.38);
    float apertureRadius = openCurve * 1.95;

    vec2 portalScreenPos = uPortalCenter;
    if (screenAspect > imgAspect) {
      float scale = imgAspect / screenAspect;
      portalScreenPos.y = (uPortalCenter.y - 0.5) / scale + 0.5;
    } else {
      float scale = screenAspect / imgAspect;
      portalScreenPos.x = (uPortalCenter.x - 0.5) / scale + 0.5;
    }
    vec2 sDelta = screenUv - portalScreenPos;
    float sDist = length(vec2(sDelta.x * screenAspect, sDelta.y));

    float rimNoise = (noise(vec2(ang * 2.4, uTime * 0.9 - openT * 3.0)) - 0.5) * 0.07 * sin(openT * 3.14159);
    float edgeFeather = 0.065 + openCurve * 0.14;
    float distToEdge = (sDist + rimNoise) - apertureRadius;

    float apertureAlpha = smoothstep(-edgeFeather, edgeFeather, distToEdge);
    float tailFade = 1.0 - smoothstep(0.86, 1.0, uWarp);
    float baseAlpha = apertureAlpha * tailFade;

    float rimActive = sin(openT * 3.14159) * smoothstep(0.0, 0.14, openT);
    float innerRim = exp(-pow(distToEdge / 0.036, 2.0));
    float outerHalo = exp(-pow((distToEdge - 0.025) / 0.125, 2.0));
    vec3 goldRim = vec3(1.0, 0.93, 0.76);
    vec3 rimCol = goldRim * innerRim * 1.25 + mix(uPrimaryColor, uSecondaryColor, 0.35) * outerHalo * 0.78;

    col += rimCol * rimActive;
    float finalAlpha = clamp(baseAlpha + (innerRim * 0.78 + outerHalo * 0.22) * rimActive * tailFade, 0.0, 1.0);

    gl_FragColor = vec4(clamp(col, 0.0, 1.0) * finalAlpha, finalAlpha);
  }
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function uploadTexture(gl: WebGLRenderingContext, texture: WebGLTexture, img: HTMLImageElement) {
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}

export const LivingPaintingWebGL: React.FC<LivingPaintingWebGLProps> = ({
  artwork,
  isCharged,
  approachRef,
  warpProgressRef,
  pointerRef,
  onScreenPortalUpdate,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const propsRef = useRef({ artwork, isCharged });
  useEffect(() => {
    propsRef.current = { artwork, isCharged };
  }, [artwork, isCharged]);

  const imageSizeRef = useRef<[number, number]>([2460, 1796]);
  const glRef = useRef<WebGLRenderingContext | null>(null);
  const textureRef = useRef<WebGLTexture | null>(null);

  const emitPortalCoords = useRef(onScreenPortalUpdate);
  emitPortalCoords.current = onScreenPortalUpdate;

  useEffect(() => {
    const gl = glRef.current;
    const texture = textureRef.current;
    if (!gl || !texture) return;

    const cached = DECODED_IMAGE_CACHE.get(artwork.imageSrc);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      imageSizeRef.current = [cached.naturalWidth, cached.naturalHeight];
      uploadTexture(gl, texture, cached);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = artwork.imageSrc;
    img.onload = () => {
      DECODED_IMAGE_CACHE.set(artwork.imageSrc, img);
      imageSizeRef.current = [img.naturalWidth || 2460, img.naturalHeight || 1796];
      if (!glRef.current || !textureRef.current) return;
      uploadTexture(glRef.current, textureRef.current, img);
    };
  }, [artwork.imageSrc]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl =
      (canvas.getContext('webgl', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
      }) as WebGLRenderingContext | null) ||
      (canvas.getContext('experimental-webgl', {
        alpha: true,
        premultipliedAlpha: true,
      }) as WebGLRenderingContext | null);

    if (!gl) {
      setWebglFailed(true);
      return;
    }

    glRef.current = gl;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) {
      setWebglFailed(true);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      setWebglFailed(true);
      return;
    }

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setWebglFailed(true);
      return;
    }

    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, 'aPosition');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const texture = gl.createTexture();
    if (!texture) {
      setWebglFailed(true);
      return;
    }
    textureRef.current = texture;

    const initSrc = propsRef.current.artwork.imageSrc;
    const cachedInit = DECODED_IMAGE_CACHE.get(initSrc);
    if (cachedInit && cachedInit.complete && cachedInit.naturalWidth > 0) {
      imageSizeRef.current = [cachedInit.naturalWidth, cachedInit.naturalHeight];
      uploadTexture(gl, texture, cachedInit);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        1,
        1,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        new Uint8Array([8, 8, 18, 255])
      );
      const initialImg = new Image();
      initialImg.src = initSrc;
      initialImg.onload = () => {
        DECODED_IMAGE_CACHE.set(initSrc, initialImg);
        imageSizeRef.current = [initialImg.naturalWidth || 2460, initialImg.naturalHeight || 1796];
        if (!glRef.current || !textureRef.current) return;
        uploadTexture(glRef.current, textureRef.current, initialImg);
      };
    }

    const uResolution = gl.getUniformLocation(program, 'uResolution');
    const uImageSize = gl.getUniformLocation(program, 'uImageSize');
    const uPortalCenter = gl.getUniformLocation(program, 'uPortalCenter');
    const uPortalRadius = gl.getUniformLocation(program, 'uPortalRadius');
    const uPrimaryColor = gl.getUniformLocation(program, 'uPrimaryColor');
    const uSecondaryColor = gl.getUniformLocation(program, 'uSecondaryColor');
    const uTime = gl.getUniformLocation(program, 'uTime');
    const uCharged = gl.getUniformLocation(program, 'uCharged');
    const uApproach = gl.getUniformLocation(program, 'uApproach');
    const uWarp = gl.getUniformLocation(program, 'uWarp');
    const uPointer = gl.getUniformLocation(program, 'uPointer');

    let viewW = window.innerWidth;
    let viewH = window.innerHeight;

    const syncSize = () => {
      viewW = window.innerWidth;
      viewH = window.innerHeight;
      // Cap WebGL backing DPR at 1.2 on mobile / 1.35 on desktop: crisp 2K detail while cutting GPU fill-rate on 3x Retina phones!
      const dprCap = viewW <= 768 ? 1.2 : 1.35;
      const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      const w = Math.floor(viewW * dpr);
      const h = Math.floor(viewH * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    syncSize();
    window.addEventListener('resize', syncSize);

    let rafId = 0;
    const startTime = performance.now();
    const pacer = new AdaptiveFramePacer(startTime);
    let smoothPointerX = 0;
    let smoothPointerY = 0;
    let prevApproach = approachRef.current;
    let lastEmitKey = '';

    const renderLoop = (now: number) => {
      rafId = window.requestAnimationFrame(renderLoop);

      const approach = approachRef.current;
      const warp = warpProgressRef.current;
      const isActive =
        warp > 0.001 ||
        Math.abs(approach - prevApproach) > 0.0006 ||
        Math.abs(pointerRef.current.x - smoothPointerX) > 0.004 ||
        Math.abs(pointerRef.current.y - smoothPointerY) > 0.004;

      const { shouldDraw, dtScale } = pacer.step(now, isActive);
      if (!shouldDraw) return;

      prevApproach = approach;
      const { artwork: art, isCharged: charged } = propsRef.current;
      const elapsed = (now - startTime) * 0.001;
      const appEase = approach * approach * (3 - 2 * approach);
      const screenAspect = viewW / Math.max(viewH, 1);
      const pRaw = Math.max(0, Math.min(1, (1.05 - screenAspect) / (1.05 - 0.58)));
      const portraitFactor = pRaw * pRaw * (3 - 2 * pRaw);
      const maxApproachZoom = 1.44 + (1.22 - 1.44) * portraitFactor;
      const approachZoom = 1.02 + (maxApproachZoom - 1.02) * appEase;

      const pLerp = dampLerp(0.06, dtScale);
      smoothPointerX += (pointerRef.current.x - smoothPointerX) * pLerp;
      smoothPointerY += (pointerRef.current.y - smoothPointerY) * pLerp;

      const [iw, ih] = imageSizeRef.current;
      const emitKey = `${art.id}|${viewW}|${viewH}|${approachZoom.toFixed(3)}`;
      if (emitKey !== lastEmitKey) {
        lastEmitKey = emitKey;
        const imgAspect = iw / Math.max(ih, 1);

        let screenPx = art.portalCenter[0];
        let screenPy = art.portalCenter[1];
        let radiusPx = art.portalRadius * viewH;

        if (screenAspect > imgAspect) {
          const scale = imgAspect / screenAspect;
          screenPy = (art.portalCenter[1] - 0.5) / scale + 0.5;
          radiusPx = art.portalRadius * (viewW / imgAspect);
        } else {
          const scale = screenAspect / imgAspect;
          screenPx = (art.portalCenter[0] - 0.5) / scale + 0.5;
          radiusPx = art.portalRadius * viewH;
        }

        const scaledRadius = radiusPx * approachZoom;
        const framedRadius =
          screenAspect < 0.9 ? Math.min(scaledRadius, viewW * 0.41) : scaledRadius;

        emitPortalCoords.current?.({
          x: screenPx * viewW,
          y: screenPy * viewH,
          radiusPx: framedRadius,
        });
      }

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniform2f(uResolution, canvas.width, canvas.height);
      gl.uniform2f(uImageSize, iw, ih);
      gl.uniform2f(uPortalCenter, art.portalCenter[0], art.portalCenter[1]);
      gl.uniform1f(uPortalRadius, art.portalRadius);
      gl.uniform3f(
        uPrimaryColor,
        art.primaryRgb[0] / 255,
        art.primaryRgb[1] / 255,
        art.primaryRgb[2] / 255
      );
      gl.uniform3f(
        uSecondaryColor,
        art.secondaryRgb[0] / 255,
        art.secondaryRgb[1] / 255,
        art.secondaryRgb[2] / 255
      );
      gl.uniform1f(uTime, elapsed);
      gl.uniform1f(uCharged, charged ? 1.0 : 0.0);
      gl.uniform1f(uApproach, approach);
      gl.uniform1f(uWarp, warp);
      gl.uniform2f(uPointer, smoothPointerX, smoothPointerY);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    rafId = window.requestAnimationFrame(renderLoop);

    return () => {
      window.removeEventListener('resize', syncSize);
      window.cancelAnimationFrame(rafId);
      glRef.current = null;
      textureRef.current = null;
      gl.deleteTexture(texture);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [approachRef, pointerRef, warpProgressRef]);

  if (webglFailed) {
    return (
      <div
        className="portal-fallback-painting"
        style={{ backgroundImage: `url(${artwork.imageSrc})` }}
        aria-hidden="true"
      />
    );
  }

  return <canvas ref={canvasRef} className="portal-webgl-canvas" aria-hidden="true" />;
};
