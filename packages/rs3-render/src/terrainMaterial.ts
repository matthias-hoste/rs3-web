import * as THREE from "three";
import { releaseAfterUpload } from "./batchMesh.ts";
import type { GpuMaterials } from "./gpuMaterials.ts";
import type { BoundTerrain } from "./terrainLayers.ts";
import { lightingGlsl, type EnvUniforms } from "./lighting.ts";
import { materialGlsl } from "./materialGlsl.ts";
import { roofGlsl, type RoofMask } from "./roofMask.ts";
import { wholeGlsl, wholeNumbers } from "./wholeNumbers.ts";

/**
 * Terrain (docs/formats/terrain.md §7.2). Every triangle blends three cache materials (aSlots, the same on its
 * vertices) by the one-hot vertex weights. Each layer is its texel x the vertex colour, which the material pulls to
 * grey 148/255 and brightens first; a layer without a texture is the plain vertex colour. Textures repeat every
 * aPeriods tiles of the world. Lit with the older materials' highlight, the widest of the layers.
 */
const vertexShader = /* glsl */ `
  ${wholeGlsl}
  in vec4 aSlots;
  in vec4 aPeriods;
  in vec4 aWeights;
  in vec4 aTint;
  out vec3 vColor;
  out vec3 vTint;
  out vec3 vNormal;
  out vec3 vWorldPos;
  out vec3 vWeights;
  flat out vec3 vSlots;
  flat out vec3 vPeriods;
  flat out float vFloor; // in the map files
  void main() {
    vColor = color; vTint = aTint.rgb; vFloor = floor(aTint.a * 255.0 + 0.5); vWeights = aWeights.xyz; vSlots = whole(aSlots.xyz); vPeriods = aPeriods.xyz;
    vNormal = mat3(modelMatrix) * normal; // world space, like uSunDir
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  precision highp float;
  layout(location = 0) out highp vec4 pc_fragColor;
  #define gl_FragColor pc_fragColor
  layout(location = 1) out highp vec4 outAmbient;
  layout(location = 2) out highp vec4 outNormal;
  ${materialGlsl}
  ${lightingGlsl}
  ${roofGlsl}
  in vec3 vColor;
  in vec3 vTint;
  in vec3 vNormal;
  in vec3 vWorldPos;
  in vec3 vWeights;
  flat in vec3 vSlots;
  flat in vec3 vPeriods;
  flat in float vFloor;

  void addLayer(int i, vec2 world, vec2 dx, vec2 dy, inout vec3 albedo, inout vec3 bump, inout float exponent) {
    float w = vWeights[i];
    if (vSlots[i] > NO_MATERIAL) { albedo += vColor * vColor * w; bump.z += w; return; }
    // only what ground uses of the material (readMaterial has the layout): maps, glow, exponent, grey and brightness
    int slot = int(vSlots[i]);
    vec4 r0 = texelFetch(uMaterials, ivec2(0, slot), 0), r1 = texelFetch(uMaterials, ivec2(1, slot), 0);
    float mExponent = texelFetch(uMaterials, ivec2(3, slot), 0).x, glowScale = texelFetch(uMaterials, ivec2(4, slot), 0).z;
    vec2 greyBrightness = texelFetch(uMaterials, ivec2(6, slot), 0).xy;
    float grey = floor(greyBrightness.x * 16.0) * 16.0 / 255.0;
    vec3 tint = mix(vColor, vec3(148.0 / 255.0), grey) * (1.0 + floor(greyBrightness.y * 16.0) / 15.0);
    vec3 layer = tint * tint;
    vec2 at = world / vPeriods[i];
    dx /= vPeriods[i]; dy /= vPeriods[i];
    if (r0.x >= 0.0) layer *= sampleMap(r0.xyz, at, dx, dy).rgb;
    vec3 n = vec3(0.0, 0.0, 1.0);
    if (r1.x >= 0.0) {
      vec4 t = sampleMap(r1.xyz, at, dx, dy);
      n = unpackNormal(t, r1.w);
      layer *= 1.0 + t.r * glowScale;
    }
    if (uMapLight > 0.5) { vec3 flatter = mix(tint, sqrt(layer / max(tint, 0.004)), grey); layer = flatter * flatter; }
    albedo += layer * w;
    bump += n * w;
    exponent = max(exponent, min(mExponent, 32.0));
  }

  void main() {
    cutRoof(vWorldPos, vec2(0.0));
    vec2 world = vec2(vWorldPos.x, -vWorldPos.z), dx = dFdx(world), dy = dFdy(world);
    vec3 albedo = vec3(0.0), bump = vec3(0.0), n = normalize(vNormal);
    float exponent = 5.0;
    for (int i = 0; i < 3; i++) if (vWeights[i] > 0.0) addLayer(i, world, dx, dy, albedo, bump, exponent);
    vec3 east = normalize(vec3(1.0, 0.0, 0.0) - n * n.x), north = cross(n, east);
    Surface s = matte(albedo * vTint, normalize(mat3(east, north, n) * bump));
    s.exponent = exponent;
    vec3 ambient, lit = shade(s, vWorldPos, ivec3(floor(world), vFloor), ambient);
    gl_FragColor = vec4(fogged(lit, ambient, vWorldPos), 1.0);
    outAmbient = vec4(ambient, 1.0);
    outNormal = vec4(n * 0.5 + 0.5, 1.0);
    #include <colorspace_fragment>
  }`;

export function createTerrainMaterial(shared: GpuMaterials, env: EnvUniforms, floor?: ReturnType<RoofMask["of"]>) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexColors: true, defines: { ...floor?.defines }, uniforms: { ...shared.uniforms, ...env, ...floor?.uniforms }, vertexShader, fragmentShader });
}

export function terrainGeometry(t: BoundTerrain) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(t.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(t.normals, 3, true));
  g.setAttribute("color", new THREE.BufferAttribute(t.colors, 3, true));
  g.setAttribute("aSlots", wholeNumbers(t.slots, 4));
  g.setAttribute("aPeriods", new THREE.BufferAttribute(t.periods, 4));
  g.setAttribute("aWeights", new THREE.BufferAttribute(t.weights, 4, true));
  g.setAttribute("aTint", new THREE.BufferAttribute(t.tints, 4, true));
  g.setIndex(new THREE.BufferAttribute(t.indices, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  releaseAfterUpload(g, ["position", "index"]); // the ones that finding the tile under the mouse reads (pickTile)
  return g;
}
