import * as THREE from "three";
import type { GpuMaterials } from "./gpuMaterials.ts";
import type { WaterType, WaveLayer } from "./mapWater.ts";
import { SAME_HEIGHT } from "./waterLight.ts";
import type { WaterBuffers } from "./waterMesh.ts";
import { lightingGlsl, type EnvUniforms } from "./lighting.ts";
import { materialGlsl } from "./materialGlsl.ts";

/** What water shows through and mirrors, for all of it (waterView.ts). */
export interface WaterScene {
  /** the picture without water: its colour, how much of that is ambient light, its depth, and the way from the screen back to the world */
  uBed: { value: THREE.Texture | null }; uBedAmbient: { value: THREE.Texture | null }; uBedDepth: { value: THREE.Texture | null };
  uUnproject: { value: THREE.Matrix4 };
  /** the world upside down, as wide as the screen */
  uMirror: { value: THREE.Texture | null };
  /** 1 for maps: plain colour */
  uFlat: { value: number };
}

/** The numbers of a water type for the shader. `waves` and `foam` of `type` are slots here, NO_MATERIAL for none. */
function typeUniforms(type: WaterType) {
  const layers = [...type.detail, ...type.broad], turn = (degrees: number) => [Math.cos(THREE.MathUtils.degToRad(degrees)), Math.sin(THREE.MathUtils.degToRad(degrees))];
  const each = (numbers: (l: WaveLayer) => number[]) => ({ value: layers.map((l) => new THREE.Vector4(...numbers(l))) });
  return {
    uWaves: { value: new THREE.Vector4(...type.waves, 1 / type.scales[0], 1 / type.scales[1]) },
    uLayer: each((l) => [l.on ? l.weight : 0, l.distortion, l.speed, 0]),
    uLayerPlace: each((l) => [...l.scale, ...l.offset]),
    uLayerTurn: each((l) => [...turn(l.rotation), ...turn(l.flowRotation)]),
    uStill: { value: new THREE.Vector2(type.still, type.flowNoise) },
    uFoam: { value: new THREE.Vector3(type.foam, type.foamScale, type.foamDepth) },
    uMirrorStrength: { value: type.reflection },
    uGlint: { value: new THREE.Vector3(type.glint, type.glintPower, type.glintExtra) },
    uExtinction: { value: new THREE.Vector3(...type.extinction) },
    uOpaque: { value: new THREE.Vector4(...type.opaque, type.visibility) },
    uThrown: { value: new THREE.Vector2(type.light.strength / 1000, type.light.bend) },
    uThrownFade: { value: new THREE.Vector4(...type.light.fade) },
  };
}

/**
 * Water (docs/formats/terrain.md §5.1), after the client's shader: the bed seen through waves and swallowed with the
 * depth, and over it the mirrored world, more of it the flatter one looks. Directions are (east, up, north) here.
 * `throws`: what each place of it does with the light instead, for waterLight.ts.
 */
export function createWaterMaterial(shared: GpuMaterials, env: EnvUniforms, scene: WaterScene, type: WaterType, throws = false) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true, // after everything solid
    blending: THREE.NoBlending,
    defines: throws ? { THROWS: 1 } : {},
    uniforms: { ...shared.uniforms, ...env, ...scene, ...typeUniforms(type) },
    vertexShader: /* glsl */ `
      in vec4 aColour;
      in float aDepth, aCorner;
      in vec4 aFlow01, aStray01;
      in vec2 aFlow2, aStray2;
      out vec4 vColour;
      out float vDepth;
      out vec3 vWorldPos, vCorner;
      flat out vec2 vFlow[3], vStray[3];
      uniform vec2 uStill;
      void main() {
        vColour = aColour; vDepth = aDepth;
        vCorner = vec3(equal(ivec3(round(aCorner * 255.0)), ivec3(0, 1, 2)));
        // the client packs flow as x 2047 and reads it as / 4095, against the way the pictures move
        const float FLOW = -2047.0 / 4095.0;
        vFlow[0] = aFlow01.xy * FLOW; vFlow[1] = aFlow01.zw * FLOW; vFlow[2] = aFlow2 * FLOW;
        vStray[0] = aStray01.xy * uStill.y; vStray[1] = aStray01.zw * uStill.y; vStray[2] = aStray2 * uStill.y;
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      layout(location = 0) out highp vec4 pc_fragColor;
      #define gl_FragColor pc_fragColor
      layout(location = 1) out highp vec4 outAmbient;
      layout(location = 2) out highp vec4 outNormal;
      ${materialGlsl}
      ${lightingGlsl}
      uniform highp sampler2D uBed, uBedAmbient, uBedDepth, uMirror;
      uniform mat4 uUnproject;
      uniform float uFlat, uMirrorStrength;
      uniform vec2 uStill;
      uniform vec3 uFoam, uGlint, uExtinction;
      uniform vec4 uWaves, uOpaque, uLayer[4], uLayerPlace[4], uLayerTurn[4];
      in vec4 vColour;
      in float vDepth;
      in vec3 vWorldPos, vCorner;
      flat in vec2 vFlow[3], vStray[3];

      const float METRES = 0.002, UNITS = 512.0; // of a fine unit, per tile

      vec2 turned(vec2 v, vec2 cosSin) { return vec2(cosSin.x * v.x + cosSin.y * v.y, cosSin.x * v.y - cosSin.y * v.x); }
      vec2 placed(int i, vec2 uv) { return uv * uLayerPlace[i].xy + uLayerPlace[i].zw; }

      /** uv of a layer that runs along the flow */
      vec2 alongFlow(int i, vec2 uv, vec2 flow, vec2 stray) {
        float way = uLayer[i].z * uTime * 0.5;
        flow = turned(flow, uLayerTurn[i].zw);
        vec2 ahead = dot(flow, flow) < 1e-6 ? vec2(0.0, 1.0) : normalize(flow);
        vec2 p = vec2(ahead.y * uv.x - ahead.x * uv.y, dot(ahead, uv) + length(flow) * abs(way));
        return placed(i, turned(p, uLayerTurn[i].xy) + stray * way);
      }
      /** adds a layer to (tilt, slope) */
      void addWave(inout vec4 sum, int i, float slot, vec2 uv, float strength) {
        if (slot > NO_MATERIAL || uLayer[i].x <= 0.0) return;
        vec4 t = sampleMap(texelFetch(uMaterials, ivec2(0, int(slot)), 0).xyz, uv, dFdx(uv), dFdy(uv));
        t.g = t.g <= 0.0031308 ? t.g * 12.92 : 1.055 * pow(t.g, 1.0 / 2.4) - 0.055; // the arrays decode colours, which the y of a normal map is not
        vec3 n = unpackNormal(t, 1.0);
        sum += vec4(n.xy, n.xy / max(n.z, 0.01) * strength) * uLayer[i].x;
      }
      /** two layers, the second pushed about by the first */
      vec3 wavesOf(int first, vec2 uv0, vec2 uv1, vec2 flow, float push) {
        vec4 sum = vec4(0.0);
        float strength = clamp(length(flow) * 6.0 + uStill.x, 0.0, 1.0);
        addWave(sum, first, uWaves.x, uv0, strength);
        addWave(sum, first + 1, uWaves.y, uv1 + sum.xy * uLayer[first + 1].y * push, strength);
        return normalize(vec3(sum.zw, 1.0));
      }
      /** x east, y north, z up */
      vec3 broadWaves(vec2 uv0, vec2 uv1) {
        const vec2 DRIFT = vec2(0.025, -0.0325);
        vec2 uv[2] = vec2[2](uv0 * 0.1, uv1 * 0.1);
        for (int k = 0; k < 2; k++) {
          vec2 way = DRIFT * uLayer[2 + k].z;
          uv[k] = placed(2 + k, turned(uv[k] + turned(way, uLayerTurn[2 + k].zw) * uTime * 0.5, uLayerTurn[2 + k].xy));
        }
        return wavesOf(2, uv[0], uv[1], DRIFT, 0.1);
      }
      /** the waves as one corner's flow would make them */
      vec3 cornerWaves(vec2 flow, vec2 stray, vec2 uv0, vec2 uv1, vec3 broad) {
        vec2 a = alongFlow(0, uv0, flow, stray) + broad.xy * 0.5 * uLayer[0].y, b = alongFlow(1, uv1, flow, -stray) + broad.xy * 0.5 * uLayer[1].y;
        return wavesOf(0, a, b, flow + stray, 0.8) + broad;
      }
      vec3 waves(vec2 east_north) {
        vec2 uv0 = east_north * uWaves.z, uv1 = east_north * uWaves.w;
        vec3 broad = broadWaves(uv0, uv1), n = vec3(0.0);
        // the corners of most triangles flow alike: then once is enough, as their shares add up to 1.
        // vFlow and vStray are flat, so this branch is the same for every pixel of a triangle; nothing per pixel may
        // skip a corner, as the waves take derivatives (dFdx/dFdy), which need every pixel nearby on the same path
        bool alike = vFlow[0] == vFlow[1] && vFlow[0] == vFlow[2] && vStray[0] == vStray[1] && vStray[0] == vStray[2];
        if (alike) return normalize(cornerWaves(vFlow[0], vStray[0], uv0, uv1, broad)).xzy;
        for (int k = 0; k < 3; k++) n += cornerWaves(vFlow[k], vStray[k], uv0, uv1, broad) * vCorner[k];
        return normalize(n).xzy;
      }

      float corner(ivec2 p, vec2 from) { // a slope of its own at every whole point
        uint h = uint(p.x) * 1597334677u ^ uint(p.y) * 3812015801u;
        float turn = float((h * 1597334677u) >> 16) / 65536.0 * 6.2831853;
        return dot(vec2(cos(turn), sin(turn)), from);
      }
      float noise(vec2 p) {
        ivec2 i = ivec2(floor(p));
        vec2 f = fract(p), s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        return mix(mix(corner(i, f), corner(i + ivec2(1, 0), f - vec2(1, 0)), s.x), mix(corner(i + ivec2(0, 1), f - vec2(0, 1)), corner(i + ivec2(1), f - vec2(1)), s.x), s.y);
      }
      /** foam comes and goes over the shallows, where the water hardly flows */
      vec3 foamed(vec3 colour, vec2 east_north) {
        if (uFoam.x > NO_MATERIAL || uFoam.z <= 0.0) return colour;
        float shallow = clamp(1.0 - min(vDepth / uFoam.z, 1.0), 0.0, 1.0), stray = clamp(noise(east_north) * 0.125, 0.0, 1.0);
        float t = uTime + (east_north.x + east_north.y) * UNITS * 1e-4, d = abs(vDepth) * 0.005;
        float in_ = pow(max(0.0, cos(d + t + stray * 4.0)), 8.0), out_ = pow(max(0.0, cos(d - t + stray * 8.0)), 4.0);
        vec2 flow = mat3x2(vFlow[0] + vStray[0], vFlow[1] + vStray[1], vFlow[2] + vStray[2]) * vCorner;
        float much = min(1.0, in_ + out_ * shallow) * max(0.2 - length(flow), 0.0);
        vec2 uv = east_north * uWaves.z;
        vec4 foam = sampleMap(texelFetch(uMaterials, ivec2(0, int(uFoam.x)), 0).xyz, uv, dFdx(uv), dFdy(uv)) * uFoam.y;
        return mix(colour, foam.rgb * foam.a, much * shallow);
      }

      #ifdef THROWS
      uniform vec2 uThrown;
      uniform vec4 uThrownFade;
      /** how far across the map the light of this place goes, and how much it is */
      void main() {
        // what the client leaves out at once gets less over the last step of height, as the map glides from one water to another
        float near = 1.0 - smoothstep(${(SAME_HEIGHT * 0.875).toFixed(4)}, ${SAME_HEIGHT.toFixed(4)}, abs(vWorldPos.y - uWaterLightPlace.x));
        if (near <= 0.0) discard;
        // the client has a map of 4096 pixels of water and counts them in one of 2048
        const float PIXELS = 4096.0, PER_TEXEL = 4.0;
        // its map has east at the top, so the light goes a quarter turn from where the waves face
        vec2 bent = waves(vec2(vWorldPos.x, -vWorldPos.z)).xz * vDepth * uThrown.y * 2.0 / PIXELS;
        float light = smoothstep(uThrownFade.z, uThrownFade.w, vDepth) * min(uThrownFade.x / max(vDepth, 1.0), 7.0) * uThrownFade.y;
        gl_FragColor = vec4(bent * 2.0, light * near * uThrown.x * PER_TEXEL, 1.0);
      }
      #else
      void main() {
        if (uFlat > 0.5) {
          if (vColour.a < 0.5) discard;
          // without sun or sky the client's shader gives twice the colour, and its map shows that as it is; the map's target encodes what it gets
          gl_FragColor = vec4(pow(vColour.rgb * 2.0, vec3(2.2)), 1.0);
          return;
        }
        vec2 east_north = vec2(vWorldPos.x, -vWorldPos.z);
        vec3 wave = waves(east_north), n = vec3(wave.xy, -wave.z), toEye = normalize(cameraPosition - vWorldPos);
        vec3 colour = foamed(vColour.rgb, east_north);
        float visible = uOpaque.w, shore = clamp(vDepth * (0.004 + METRES / visible), 0.0, 1.0);
        float mirror = clamp(0.28 + 0.72 * pow(1.0 - clamp(dot(n, toEye), 0.0, 1.0), 5.0), 0.0, 0.6);
        float white = clamp(mirror + uGlint.z, 0.0, 0.6);
        vec2 size = vec2(textureSize(uBed, 0));

        float sun = shadowAtten(vWorldPos, vec3(0.0, 1.0, 0.0), 1.0);
        vec2 rippled = (gl_FragCoord.xy + wave.xz * min(vDepth, 32.0)) / size;
        vec3 over = textureLod(uMirror, vec2(1.0 - rippled.x, rippled.y), 0.0).rgb * mix(colour, vec3(1.0), white) * uMirrorStrength;
        over += uSunColour * uSunColour * white * clamp(uSunDir.y, 0.0, 1.0) * pow(max(dot(normalize(uSunDir + toEye), n), 1e-6), uGlint.y * 0.25)
          * (uGlint.x * 1.8 + 0.2) * clamp(uGlint.x - 0.05, 0.0, 1.0) * 25.0 * sun;
        vec3 none = vec3(0.0);
        over = fogged(over, none, vWorldPos);
        float fog = (1.0 - clamp((uFogParams.y - distance(cameraPosition, vWorldPos)) * uFogParams.x, 0.0, 1.0)) * uFogAmount;

        // the bed, bent by the waves unless something in front of the water would show
        vec2 uv = (gl_FragCoord.xy + wave.xz * min(sqrt(max(vDepth, 0.0)) * shore * 2.0, 128.0) * mirror * 2.0) / size;
        float depth = textureLod(uBedDepth, uv, 0.0).r;
        if (depth < gl_FragCoord.z || depth >= 1.0) { uv = gl_FragCoord.xy / size; depth = textureLod(uBedDepth, uv, 0.0).r; }
        vec3 bed = textureLod(uBed, uv, 0.0).rgb;
        vec4 at = uUnproject * vec4(vec3(uv, depth) * 2.0 - 1.0, 1.0);
        vec3 down = (at.xyz / at.w - vWorldPos) * UNITS * METRES;
        float way = length(down);
        // what is swallowed: towards the opaque colour with the way seen through, and each colour with way and depth
        vec3 tint = colour / max(max(max(colour.r, colour.g), colour.b), 1e-4);
        vec3 opaque = uOpaque.rgb * uSunColour * (dot(n, uSunDir) * 0.5 + 0.5) * (1.0 - mirror) * sun * tint;
        float murk = pow(clamp(way / visible, 0.0, 1.0), mix(0.04, 1.0, clamp(visible, 0.0, 1.0)));
        vec3 reach = max(uExtinction * tint, 1e-4);
        vec3 left = 1.0 - pow(clamp(abs(down.y) / reach, 0.0, 1.0), vec3(0.25)) * pow(clamp(way / reach, 0.0, 1.0), vec3(0.25));
        vec3 through = mix(vec3(1.0), (1.0 - murk) * left, shore);
        float share = mix(shore * mirror, 1.0, fog);
        gl_FragColor = vec4(mix(bed * through + opaque * murk * left * shore, over, share), 1.0);
        outAmbient = vec4(textureLod(uBedAmbient, uv, 0.0).rgb * through * (1.0 - share), 1.0);
        outNormal = vec4(0.5, 1.0, 0.5, 1.0);
        #include <colorspace_fragment>
      }
      #endif`,
  });
}

export function waterGeometry(w: WaterBuffers) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(w.positions, 3));
  g.setAttribute("aColour", new THREE.BufferAttribute(w.colors, 4, true));
  g.setAttribute("aDepth", new THREE.BufferAttribute(w.depths, 1));
  g.setAttribute("aCorner", new THREE.BufferAttribute(w.corners, 1, true));
  for (const [name, data] of [["aFlow", w.flows], ["aStray", w.strays]] as const) {
    const six = new THREE.InterleavedBuffer(data, 6);
    g.setAttribute(`${name}01`, new THREE.InterleavedBufferAttribute(six, 4, 0));
    g.setAttribute(`${name}2`, new THREE.InterleavedBufferAttribute(six, 2, 4));
  }
  return g;
}
