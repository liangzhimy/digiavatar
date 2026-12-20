import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

// ============================================================================
// GNM Offline 3D Renderer (Plan 2 Core)
// - Zero-GPU pure TypeScript CPU software rasterizer for GNM 17,821-vertex meshes
// - Fast mtime-cached Wavefront .obj parser
// - Binary Offline Expression Rig (.f32 / .u32) loader & writer
// - Right-handed YXZ head rotation + perspective projection matching Mitsuba
// - Smooth studio 3-point matte clay shading (#7E8085 bg) + 36..225 depth map (#000000 bg)
// ============================================================================

export interface ParsedObjMesh {
  vertices: Float32Array;
  faces: Uint32Array;
  vertexCount: number;
  faceCount: number;
}

export interface OfflineExpressionRigManifest {
  version: 1;
  vertexCount: number;
  faceCount: number;
  expressions: string[];
  builtAt: string;
  sourceUrl?: string;
}

export interface OfflineExpressionRig {
  manifest: OfflineExpressionRigManifest;
  neutralVertices: Float32Array;
  faces: Uint32Array;
  deltas: Map<string, Float32Array>;
  dir: string;
}

export interface RenderOfflineGnmPriorParams {
  baseVertices: Float32Array;
  faces: Uint32Array;
  expressionDelta?: Float32Array | null;
  expressionIntensity?: number;
  secondaryDelta?: Float32Array | null;
  secondaryIntensity?: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  width?: number;
  height?: number;
}

export interface RenderOfflineGnmPriorResult {
  clayPng: Buffer;
  depthPng: Buffer;
  timingMs: number;
  vertexCount: number;
  faceCount: number;
}

const MAX_OBJ_CACHE_ENTRIES = 16;
const objMeshCache = new Map<string, { mtimeMs: number; size: number; mesh: ParsedObjMesh }>();

const rigCache = new Map<string, { mtimeMs: number; rig: OfflineExpressionRig }>();

/**
 * Returns true if a parsed mesh contains real 3D geometry (not a 1-vertex mock stub).
 */
export function isRenderableGnmMesh(mesh: ParsedObjMesh | null | undefined): boolean {
  return Boolean(mesh && mesh.vertexCount >= 100 && mesh.faceCount >= 100);
}

/**
 * Fast Wavefront .obj parser supporting `v x y z` and triangle/polygon `f` records.
 */
export function parseObjText(objText: string): ParsedObjMesh {
  const verts: number[] = [];
  const faces: number[] = [];
  const lines = objText.split(/\r?\n/);

  for (let li = 0; li < lines.length; li += 1) {
    const line = lines[li]!;
    if (line.length < 5) continue;
    const c0 = line.charCodeAt(0);
    const c1 = line.charCodeAt(1);

    // 'v '
    if (c0 === 118 && c1 === 32) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 4) {
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const z = Number(parts[3]);
        if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
          verts.push(x, y, z);
        }
      }
      continue;
    }

    // 'f '
    if (c0 === 102 && c1 === 32) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 4) {
        const vCount = verts.length / 3;
        const parseIdx = (token: string): number => {
          const slash = token.indexOf('/');
          const raw = slash >= 0 ? token.slice(0, slash) : token;
          const idx = parseInt(raw, 10);
          if (!Number.isFinite(idx) || idx === 0) return -1;
          return idx > 0 ? idx - 1 : vCount + idx;
        };
        const i0 = parseIdx(parts[1]!);
        if (i0 < 0) continue;
        for (let k = 2; k + 1 < parts.length; k += 1) {
          const i1 = parseIdx(parts[k]!);
          const i2 = parseIdx(parts[k + 1]!);
          if (i1 >= 0 && i2 >= 0) {
            faces.push(i0, i1, i2);
          }
        }
      }
    }
  }

  return {
    vertices: Float32Array.from(verts),
    faces: Uint32Array.from(faces),
    vertexCount: Math.floor(verts.length / 3),
    faceCount: Math.floor(faces.length / 3),
  };
}

/**
 * Reads and parses an .obj file with an mtime-based in-memory LRU cache.
 */
export function parseObjFile(filePath: string): ParsedObjMesh {
  const abs = path.resolve(filePath);
  const stat = fs.statSync(abs);
  const cached = objMeshCache.get(abs);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    // Refresh LRU order
    objMeshCache.delete(abs);
    objMeshCache.set(abs, cached);
    return cached.mesh;
  }

  const raw = fs.readFileSync(abs, 'utf8');
  const mesh = parseObjText(raw);

  if (objMeshCache.size >= MAX_OBJ_CACHE_ENTRIES) {
    const oldest = objMeshCache.keys().next().value;
    if (oldest) objMeshCache.delete(oldest);
  }
  objMeshCache.set(abs, { mtimeMs: stat.mtimeMs, size: stat.size, mesh });
  return mesh;
}

export function getOfflineRigDir(labDir: string): string {
  return path.join(labDir, 'offline-rig');
}

/**
 * Computes per-vertex expression delta: V(preset) - V(NEUTRAL).
 */
export function computeExpressionDelta(
  neutralVerts: Float32Array,
  exprVerts: Float32Array
): Float32Array {
  if (neutralVerts.length !== exprVerts.length) {
    throw new Error(
      `顶点数不一致，无法计算表情 Delta（neutral=${neutralVerts.length / 3}, expr=${exprVerts.length / 3}）`
    );
  }
  const delta = new Float32Array(neutralVerts.length);
  for (let i = 0; i < neutralVerts.length; i += 1) {
    delta[i] = exprVerts[i]! - neutralVerts[i]!;
  }
  return delta;
}

function writeTypedArrayFile(filePath: string, arr: ArrayBufferView): void {
  const tmp = `${filePath}.tmp`;
  const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, filePath);
}

function readFloat32File(filePath: string): Float32Array {
  const buf = fs.readFileSync(filePath);
  const aligned = new ArrayBuffer(buf.byteLength);
  new Uint8Array(aligned).set(buf);
  return new Float32Array(aligned);
}

function readUint32File(filePath: string): Uint32Array {
  const buf = fs.readFileSync(filePath);
  const aligned = new ArrayBuffer(buf.byteLength);
  new Uint8Array(aligned).set(buf);
  return new Uint32Array(aligned);
}

/**
 * Saves the binary Offline Expression Rig under `<labDir>/offline-rig/`.
 */
export function saveOfflineExpressionRig(params: {
  labDir: string;
  neutralVertices: Float32Array;
  faces: Uint32Array;
  deltas: Record<string, Float32Array> | Map<string, Float32Array>;
  sourceUrl?: string;
}): OfflineExpressionRigManifest {
  const rigDir = getOfflineRigDir(params.labDir);
  const deltasDir = path.join(rigDir, 'deltas');
  fs.mkdirSync(deltasDir, { recursive: true });

  const vertexCount = Math.floor(params.neutralVertices.length / 3);
  const faceCount = Math.floor(params.faces.length / 3);

  writeTypedArrayFile(path.join(rigDir, 'neutral.f32'), params.neutralVertices);
  writeTypedArrayFile(path.join(rigDir, 'faces.u32'), params.faces);

  const entries: Array<[string, Float32Array]> =
    params.deltas instanceof Map
      ? Array.from(params.deltas.entries())
      : Object.entries(params.deltas);

  const expressions: string[] = [];
  for (const [rawKey, delta] of entries) {
    const key = rawKey.trim().toUpperCase();
    if (!key || delta.length !== params.neutralVertices.length) continue;
    writeTypedArrayFile(path.join(deltasDir, `${key}.f32`), delta);
    expressions.push(key);
  }
  expressions.sort();

  const manifest: OfflineExpressionRigManifest = {
    version: 1,
    vertexCount,
    faceCount,
    expressions,
    builtAt: new Date().toISOString(),
    ...(params.sourceUrl ? { sourceUrl: params.sourceUrl } : {}),
  };

  const manifestPath = path.join(rigDir, 'manifest.json');
  const tmpManifest = `${manifestPath}.tmp`;
  fs.writeFileSync(tmpManifest, JSON.stringify(manifest, null, 2), 'utf8');
  fs.renameSync(tmpManifest, manifestPath);

  rigCache.delete(path.resolve(rigDir));
  return manifest;
}

/**
 * Loads the binary Offline Expression Rig from `<labDir>/offline-rig/` (cached by manifest mtime).
 */
export function loadOfflineExpressionRig(labDir: string): OfflineExpressionRig | null {
  const rigDir = path.resolve(getOfflineRigDir(labDir));
  const manifestPath = path.join(rigDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;

  try {
    const stat = fs.statSync(manifestPath);
    const cached = rigCache.get(rigDir);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cached.rig;
    }

    const manifest = JSON.parse(
      fs.readFileSync(manifestPath, 'utf8')
    ) as OfflineExpressionRigManifest;
    if (
      !manifest ||
      manifest.version !== 1 ||
      typeof manifest.vertexCount !== 'number' ||
      manifest.vertexCount < 3
    ) {
      return null;
    }

    const neutralPath = path.join(rigDir, 'neutral.f32');
    const facesPath = path.join(rigDir, 'faces.u32');
    if (!fs.existsSync(neutralPath) || !fs.existsSync(facesPath)) return null;

    const neutralVertices = readFloat32File(neutralPath);
    const faces = readUint32File(facesPath);
    const expectedFloats = manifest.vertexCount * 3;
    if (neutralVertices.length !== expectedFloats) return null;

    const deltas = new Map<string, Float32Array>();
    const deltasDir = path.join(rigDir, 'deltas');
    const exprList = Array.isArray(manifest.expressions) ? manifest.expressions : [];
    for (const rawName of exprList) {
      const key = String(rawName || '').trim().toUpperCase();
      if (!key) continue;
      const fp = path.join(deltasDir, `${key}.f32`);
      if (!fs.existsSync(fp)) continue;
      const arr = readFloat32File(fp);
      if (arr.length === expectedFloats) {
        deltas.set(key, arr);
      }
    }

    const rig: OfflineExpressionRig = {
      manifest: {
        ...manifest,
        expressions: Array.from(deltas.keys()).sort(),
      },
      neutralVertices,
      faces,
      deltas,
      dir: rigDir,
    };
    rigCache.set(rigDir, { mtimeMs: stat.mtimeMs, rig });
    return rig;
  } catch {
    return null;
  }
}

/**
 * Pure TypeScript CPU 3D Software Rasterizer:
 * Renders a GNM 3D head mesh with optional blendshape expression deltas and arbitrary
 * (yawDeg, pitchDeg, rollDeg) head rotation into studio matte clay + linear depth PNGs.
 */
export async function renderOfflineGnmPrior(
  params: RenderOfflineGnmPriorParams
): Promise<RenderOfflineGnmPriorResult> {
  const t0 = performance.now();
  const width = Math.max(64, Math.min(1024, Math.round(params.width ?? 512)));
  const height = Math.max(64, Math.min(1024, Math.round(params.height ?? 640)));

  const base = params.baseVertices;
  const faces = params.faces;
  const vertexCount = Math.floor(base.length / 3);
  const faceCount = Math.floor(faces.length / 3);

  const delta1 =
    params.expressionDelta && params.expressionDelta.length === base.length
      ? params.expressionDelta
      : null;
  const intensity1 = Number.isFinite(params.expressionIntensity)
    ? (params.expressionIntensity as number)
    : 1.0;

  const delta2 =
    params.secondaryDelta && params.secondaryDelta.length === base.length
      ? params.secondaryDelta
      : null;
  const intensity2 = Number.isFinite(params.secondaryIntensity)
    ? (params.secondaryIntensity as number)
    : 0.0;

  // Detect whether vertices are in canonical GNM head coordinates (y in ~[0.04, 0.42])
  // or a custom centered mesh so framing works accurately for both real GNM and synthetic meshes.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < base.length; i += 3) {
    const x = base[i]!;
    const y = base[i + 1]!;
    const z = base[i + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const isCanonicalGnmSpace = minY > 0.0 && maxY > 0.25 && maxY < 0.65 && maxX - minX < 0.5;
  const pivotX = isCanonicalGnmSpace ? 0.0 : (minX + maxX) * 0.5;
  const pivotY = isCanonicalGnmSpace ? 0.235 : (minY + maxY) * 0.5;
  const pivotZ = isCanonicalGnmSpace ? 0.02 : (minZ + maxZ) * 0.5;

  const centerX = isCanonicalGnmSpace ? 0.0 : (minX + maxX) * 0.5;
  const centerY = isCanonicalGnmSpace ? 0.228 : (minY + maxY) * 0.5;
  const centerZ = isCanonicalGnmSpace ? 0.02 : (minZ + maxZ) * 0.5;

  // Right-handed Euler rotation matching GNM Mitsuba: R = Rz(roll) * Rx(pitch) * Ry(yaw)
  // yawDeg < 0 turns head toward viewer's LEFT; pitchDeg > 0 tilts chin DOWN
  const degToRad = Math.PI / 180;
  const yaw = (Number.isFinite(params.yawDeg) ? params.yawDeg : 0) * degToRad;
  const pitch = (Number.isFinite(params.pitchDeg) ? params.pitchDeg : 0) * degToRad;
  const roll = (Number.isFinite(params.rollDeg) ? params.rollDeg : 0) * degToRad;

  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);

  // Precompute combined 3x3 rotation matrix R = Rz * Rx * Ry
  const m00 = cr * cy - sr * sp * sy;
  const m01 = -sr * cp;
  const m02 = cr * sy + sr * sp * cy;

  const m10 = sr * cy + cr * sp * sy;
  const m11 = cr * cp;
  const m12 = sr * sy - cr * sp * cy;

  const m20 = -cp * sy;
  const m21 = sp;
  const m22 = cp * cy;

  // 1. Deform + Rotate vertices
  const verts = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    let vx = base[i3]!;
    let vy = base[i3 + 1]!;
    let vz = base[i3 + 2]!;
    if (delta1) {
      vx += intensity1 * delta1[i3]!;
      vy += intensity1 * delta1[i3 + 1]!;
      vz += intensity1 * delta1[i3 + 2]!;
    }
    if (delta2 && intensity2 !== 0) {
      vx += intensity2 * delta2[i3]!;
      vy += intensity2 * delta2[i3 + 1]!;
      vz += intensity2 * delta2[i3 + 2]!;
    }

    const dx = vx - pivotX;
    const dy = vy - pivotY;
    const dz = vz - pivotZ;

    verts[i3] = m00 * dx + m01 * dy + m02 * dz + pivotX;
    verts[i3 + 1] = m10 * dx + m11 * dy + m12 * dz + pivotY;
    verts[i3 + 2] = m20 * dx + m21 * dy + m22 * dz + pivotZ;
  }

  // 2. Compute smooth area-weighted per-vertex normals
  const normals = new Float32Array(vertexCount * 3);
  for (let f = 0; f < faceCount; f += 1) {
    const f3 = f * 3;
    const ia = faces[f3]!;
    const ib = faces[f3 + 1]!;
    const ic = faces[f3 + 2]!;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;

    const a3 = ia * 3;
    const b3 = ib * 3;
    const c3 = ic * 3;

    const ax = verts[a3]!;
    const ay = verts[a3 + 1]!;
    const az = verts[a3 + 2]!;
    const ux = verts[b3]! - ax;
    const uy = verts[b3 + 1]! - ay;
    const uz = verts[b3 + 2]! - az;
    const vx = verts[c3]! - ax;
    const vy = verts[c3 + 1]! - ay;
    const vz = verts[c3 + 2]! - az;

    // Area-weighted cross product (B-A) x (C-A)
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;

    normals[a3] = normals[a3]! + nx;
    normals[a3 + 1] = normals[a3 + 1]! + ny;
    normals[a3 + 2] = normals[a3 + 2]! + nz;

    normals[b3] = normals[b3]! + nx;
    normals[b3 + 1] = normals[b3 + 1]! + ny;
    normals[b3 + 2] = normals[b3 + 2]! + nz;

    normals[c3] = normals[c3]! + nx;
    normals[c3 + 1] = normals[c3 + 1]! + ny;
    normals[c3 + 2] = normals[c3 + 2]! + nz;
  }

  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    const nx = normals[i3]!;
    const ny = normals[i3 + 1]!;
    const nz = normals[i3 + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const inv = 1 / len;
      normals[i3] = nx * inv;
      normals[i3 + 1] = ny * inv;
      normals[i3 + 2] = nz * inv;
    } else {
      normals[i3] = 0;
      normals[i3 + 1] = 0;
      normals[i3 + 2] = 1;
    }
  }

  // 3. Perspective projection (exact Mitsuba-matched framing: crown ~11% from top, bust ~9% from bottom)
  // Camera positioned at (centerX, centerY, cameraZ) looking toward -Z.
  // For canonical GNM (~0.352m bust height), cameraZ=0.92 with focalPx=height*1.90 gives ~12% top/bottom margin
  // matching Mitsuba's 32° fov @ z=0.66; we scale proportionally if height differs.
  const meshExtentY = Math.max(0.05, maxY - minY);
  const cameraZ = isCanonicalGnmSpace ? 0.92 : centerZ + meshExtentY * 2.55;
  const focalPx = isCanonicalGnmSpace ? height * 1.92 : height * 1.92;
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  const projX = new Float32Array(vertexCount);
  const projY = new Float32Array(vertexCount);
  const projZ = new Float32Array(vertexCount);

  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    const vx = verts[i3]! - centerX;
    const vy = verts[i3 + 1]! - centerY;
    const vz = verts[i3 + 2]!;
    const dist = Math.max(0.08, cameraZ - (vz - (isCanonicalGnmSpace ? 0 : centerZ)));
    const scale = focalPx / dist;
    projX[i] = halfW + vx * scale;
    projY[i] = halfH - vy * scale;
    projZ[i] = vz;
  }

  // 4. Allocate framebuffers
  const pixelCount = width * height;
  const zBuf = new Float32Array(pixelCount);
  zBuf.fill(-1e9);

  // Clay RGB initialized to neutral studio background #7E8085
  const clayRgb = new Uint8Array(pixelCount * 3);
  for (let p = 0; p < pixelCount; p += 1) {
    const p3 = p * 3;
    clayRgb[p3] = 0x7e;
    clayRgb[p3 + 1] = 0x80;
    clayRgb[p3 + 2] = 0x85;
  }

  // Pre-normalized 3-point studio clay lighting vectors
  // Key light from upper-front-left (-0.32, 0.45, 0.83)
  const kLen = Math.hypot(-0.32, 0.45, 0.83);
  const kx = -0.32 / kLen;
  const ky = 0.45 / kLen;
  const kz = 0.83 / kLen;
  // Halfway vector for subtle matte clay specular (view dir = (0, 0, 1))
  const hkLen = Math.hypot(kx, ky, kz + 1.0);
  const hkx = kx / hkLen;
  const hky = ky / hkLen;
  const hkz = (kz + 1.0) / hkLen;

  // Warm fill light from right (0.58, 0.12, 0.55)
  const fLen = Math.hypot(0.58, 0.12, 0.55);
  const fx = 0.58 / fLen;
  const fy = 0.12 / fLen;
  const fz = 0.55 / fLen;

  // Rim light from upper-back-left (0.28, 0.65, -0.70)
  const rLen = Math.hypot(0.28, 0.65, -0.7);
  const rx = 0.28 / rLen;
  const ry = 0.65 / rLen;
  const rz = -0.7 / rLen;

  // 5. Fast scanline barycentric Z-buffer rasterizer
  for (let f = 0; f < faceCount; f += 1) {
    const f3 = f * 3;
    const ia = faces[f3]!;
    const ib = faces[f3 + 1]!;
    const ic = faces[f3 + 2]!;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;

    const x0 = projX[ia]!;
    const y0 = projY[ia]!;
    const x1 = projX[ib]!;
    const y1 = projY[ib]!;
    const x2 = projX[ic]!;
    const y2 = projY[ic]!;

    // Screen-space 2D signed area (screen Y points down, so CCW outward front faces have area < 0)
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (area >= -1e-6) continue; // Backface cull & degenerate skip

    const invArea = 1.0 / area;

    const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxPx = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxPy = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minPx > maxPx || minPy > maxPy) continue;

    const z0 = projZ[ia]!;
    const z1 = projZ[ib]!;
    const z2 = projZ[ic]!;

    const a3 = ia * 3;
    const b3 = ib * 3;
    const c3 = ic * 3;

    const n0x = normals[a3]!;
    const n0y = normals[a3 + 1]!;
    const n0z = normals[a3 + 2]!;
    const n1x = normals[b3]!;
    const n1y = normals[b3 + 1]!;
    const n1z = normals[b3 + 2]!;
    const n2x = normals[c3]!;
    const n2y = normals[c3 + 1]!;
    const n2z = normals[c3 + 2]!;

    // Edge function coefficients:
    // E_ab(x, y) = (x - x0)*(y1 - y0) - (y - y0)*(x1 - x0) = (y1 - y0)*x + (x0 - x1)*y + ...
    // Using standard orient2d(a, b, p) = (bx - ax)*(py - ay) - (by - ay)*(px - ax)
    // Notice area = orient2d(v0, v1, v2) < 0, so inside points satisfy w0 <= 0, w1 <= 0, w2 <= 0
    const a12 = y1 - y2;
    const b12 = x2 - x1;
    const a20 = y2 - y0;
    const b20 = x0 - x2;
    const a01 = y0 - y1;
    const b01 = x1 - x0;

    const startX = minPx + 0.5;
    const startY = minPy + 0.5;

    let w0Row = (x2 - x1) * (startY - y1) - (y2 - y1) * (startX - x1);
    let w1Row = (x0 - x2) * (startY - y2) - (y0 - y2) * (startX - x2);
    let w2Row = (x1 - x0) * (startY - y0) - (y1 - y0) * (startX - x0);

    for (let py = minPy; py <= maxPy; py += 1) {
      let w0 = w0Row;
      let w1 = w1Row;
      let w2 = w2Row;
      const rowOffset = py * width;

      for (let px = minPx; px <= maxPx; px += 1) {
        if (w0 <= 0 && w1 <= 0 && w2 <= 0) {
          const b0 = w0 * invArea;
          const b1 = w1 * invArea;
          const b2 = 1.0 - b0 - b1;

          const z = b0 * z0 + b1 * z1 + b2 * z2;
          const idx = rowOffset + px;
          if (z > zBuf[idx]!) {
            zBuf[idx] = z;

            // Interpolate & re-normalize smooth vertex normal
            let nx = b0 * n0x + b1 * n1x + b2 * n2x;
            let ny = b0 * n0y + b1 * n1y + b2 * n2y;
            let nz = b0 * n0z + b1 * n1z + b2 * n2z;
            const nLen = Math.hypot(nx, ny, nz);
            if (nLen > 1e-8) {
              const invN = 1.0 / nLen;
              nx *= invN;
              ny *= invN;
              nz *= invN;
            }

            // 3-point matte clay studio lighting
            const nDotK = Math.max(0, nx * kx + ny * ky + nz * kz);
            const nDotF = Math.max(0, nx * fx + ny * fy + nz * fz);
            const nDotH = Math.max(0, nx * hkx + ny * hky + nz * hkz);
            const nDotR = Math.max(0, nx * rx + ny * ry + nz * rz);
            const viewFacing = Math.max(0, nz);

            // Subtle crease/cavity emphasis around nose, eyelids, lips
            const cavityFactor = 0.84 + 0.16 * Math.sqrt(viewFacing);
            const hemiAmbient = (0.34 + 0.06 * ny) * cavityFactor;
            const spec = Math.pow(nDotH, 16) * 0.09;
            const rim = Math.pow(1.0 - viewFacing, 2.2) * (0.09 + 0.08 * nDotR);

            // Slightly warm studio clay reflectance
            const rLin =
              (hemiAmbient + nDotK * 0.64 + nDotF * 0.25 + rim) * 0.84 + spec;
            const gLin =
              (hemiAmbient + nDotK * 0.62 + nDotF * 0.24 + rim) * 0.81 + spec;
            const bLin =
              (hemiAmbient + nDotK * 0.60 + nDotF * 0.22 + rim * 1.06) * 0.78 + spec;

            // Gamma 2.2 encoding
            const p3 = idx * 3;
            clayRgb[p3] = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, rLin), 0.4545) * 255)));
            clayRgb[p3 + 1] = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, gLin), 0.4545) * 255)));
            clayRgb[p3 + 2] = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, bLin), 0.4545) * 255)));
          }
        }
        w0 += a12;
        w1 += a20;
        w2 += a01;
      }

      w0Row += b12;
      w1Row += b20;
      w2Row += b01;
    }
  }

  // 6. Build normalized linear depth map (bg #000000, backmost visible -> 36, frontmost -> 225)
  let visMinZ = Infinity;
  let visMaxZ = -Infinity;
  for (let p = 0; p < pixelCount; p += 1) {
    const z = zBuf[p]!;
    if (z > -1e8) {
      if (z < visMinZ) visMinZ = z;
      if (z > visMaxZ) visMaxZ = z;
    }
  }

  const depthRgb = new Uint8Array(pixelCount * 3); // zero-filled = #000000 bg
  if (visMaxZ > visMinZ - 1e-6) {
    const span = Math.max(1e-5, visMaxZ - visMinZ);
    const invSpan = (225 - 36) / span;
    for (let p = 0; p < pixelCount; p += 1) {
      const z = zBuf[p]!;
      if (z > -1e8) {
        const v = Math.min(225, Math.max(36, Math.round(36 + (z - visMinZ) * invSpan)));
        const p3 = p * 3;
        depthRgb[p3] = v;
        depthRgb[p3 + 1] = v;
        depthRgb[p3 + 2] = v;
      }
    }
  }

  const [clayPng, depthPng] = await Promise.all([
    sharp(clayRgb, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 6 })
      .toBuffer(),
    sharp(depthRgb, { raw: { width, height, channels: 3 } })
      .png({ compressionLevel: 6 })
      .toBuffer(),
  ]);

  const timingMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    clayPng,
    depthPng,
    timingMs,
    vertexCount,
    faceCount,
  };
}

export interface RenderOfflineGnmMultiPassParams {
  baseVertices: Float32Array;
  faces: Uint32Array;
  deltas?: Map<string, Float32Array> | Record<string, Float32Array>;
  expressionWeights?: Record<string, number>;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  width?: number;
  height?: number;
}

export interface GnmMultiPassBBox {
  xMin: number;
  yMin: number;
  xMax: number;
  yMax: number;
  coverageRatio: number;
}

export interface GnmMultiPassKeypoints {
  crown: [number, number];
  chin: [number, number];
  noseTip: [number, number];
  leftEdge: [number, number];
  rightEdge: [number, number];
}

export interface RenderOfflineGnmMultiPassResult {
  clayPng: Buffer;
  depthPng: Buffer;
  normalPng: Buffer;
  maskPng: Buffer;
  bbox: GnmMultiPassBBox;
  keypoints: GnmMultiPassKeypoints;
  timingMs: number;
  vertexCount: number;
  faceCount: number;
}

/**
 * Multi-expression, 4-channel offline CPU rasterizer for Open 3D Lab & ComfyUI/ControlNet export:
 * Renders Clay + Linear Depth + OpenGL Normal Map + Crisp Silhouette Mask + 2D Keypoints in one pass.
 */
export async function renderOfflineGnmMultiPass(
  params: RenderOfflineGnmMultiPassParams
): Promise<RenderOfflineGnmMultiPassResult> {
  const t0 = performance.now();
  const width = Math.max(64, Math.min(1024, Math.round(params.width ?? 512)));
  const height = Math.max(64, Math.min(1024, Math.round(params.height ?? 640)));

  const base = params.baseVertices;
  const faces = params.faces;
  const vertexCount = Math.floor(base.length / 3);
  const faceCount = Math.floor(faces.length / 3);

  // Resolve active expression deltas with non-zero weights
  const activeDeltas: Array<{ arr: Float32Array; weight: number }> = [];
  if (params.deltas && params.expressionWeights) {
    const getDelta = (k: string): Float32Array | undefined =>
      params.deltas instanceof Map ? params.deltas.get(k) : params.deltas?.[k];
    for (const [rawKey, rawWeight] of Object.entries(params.expressionWeights)) {
      const w = Number(rawWeight);
      if (!Number.isFinite(w) || Math.abs(w) < 1e-4) continue;
      const clampedW = Math.max(-0.5, Math.min(1.5, w));
      const key = rawKey.trim().toUpperCase();
      const arr = getDelta(key);
      if (arr && arr.length === base.length) {
        activeDeltas.push({ arr, weight: clampedW });
      }
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < base.length; i += 3) {
    const x = base[i]!;
    const y = base[i + 1]!;
    const z = base[i + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const isCanonicalGnmSpace = minY > 0.0 && maxY > 0.25 && maxY < 0.65 && maxX - minX < 0.5;
  const pivotX = isCanonicalGnmSpace ? 0.0 : (minX + maxX) * 0.5;
  const pivotY = isCanonicalGnmSpace ? 0.235 : (minY + maxY) * 0.5;
  const pivotZ = isCanonicalGnmSpace ? 0.02 : (minZ + maxZ) * 0.5;
  const centerX = isCanonicalGnmSpace ? 0.0 : (minX + maxX) * 0.5;
  const centerY = isCanonicalGnmSpace ? 0.228 : (minY + maxY) * 0.5;
  const centerZ = isCanonicalGnmSpace ? 0.02 : (minZ + maxZ) * 0.5;

  const degToRad = Math.PI / 180;
  const yaw = (Number.isFinite(params.yawDeg) ? params.yawDeg : 0) * degToRad;
  const pitch = (Number.isFinite(params.pitchDeg) ? params.pitchDeg : 0) * degToRad;
  const roll = (Number.isFinite(params.rollDeg) ? params.rollDeg : 0) * degToRad;

  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);

  const m00 = cr * cy - sr * sp * sy;
  const m01 = -sr * cp;
  const m02 = cr * sy + sr * sp * cy;
  const m10 = sr * cy + cr * sp * sy;
  const m11 = cr * cp;
  const m12 = sr * sy - cr * sp * cy;
  const m20 = -cp * sy;
  const m21 = sp;
  const m22 = cp * cy;

  const verts = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    let vx = base[i3]!;
    let vy = base[i3 + 1]!;
    let vz = base[i3 + 2]!;
    for (let d = 0; d < activeDeltas.length; d += 1) {
      const { arr, weight } = activeDeltas[d]!;
      vx += weight * arr[i3]!;
      vy += weight * arr[i3 + 1]!;
      vz += weight * arr[i3 + 2]!;
    }
    const dx = vx - pivotX;
    const dy = vy - pivotY;
    const dz = vz - pivotZ;
    verts[i3] = m00 * dx + m01 * dy + m02 * dz + pivotX;
    verts[i3 + 1] = m10 * dx + m11 * dy + m12 * dz + pivotY;
    verts[i3 + 2] = m20 * dx + m21 * dy + m22 * dz + pivotZ;
  }

  // Smooth area-weighted vertex normals
  const normals = new Float32Array(vertexCount * 3);
  for (let f = 0; f < faceCount; f += 1) {
    const f3 = f * 3;
    const ia = faces[f3]!;
    const ib = faces[f3 + 1]!;
    const ic = faces[f3 + 2]!;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;
    const a3 = ia * 3;
    const b3 = ib * 3;
    const c3 = ic * 3;
    const ax = verts[a3]!;
    const ay = verts[a3 + 1]!;
    const az = verts[a3 + 2]!;
    const ux = verts[b3]! - ax;
    const uy = verts[b3 + 1]! - ay;
    const uz = verts[b3 + 2]! - az;
    const vx = verts[c3]! - ax;
    const vy = verts[c3 + 1]! - ay;
    const vz = verts[c3 + 2]! - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[a3] = normals[a3]! + nx;
    normals[a3 + 1] = normals[a3 + 1]! + ny;
    normals[a3 + 2] = normals[a3 + 2]! + nz;
    normals[b3] = normals[b3]! + nx;
    normals[b3 + 1] = normals[b3 + 1]! + ny;
    normals[b3 + 2] = normals[b3 + 2]! + nz;
    normals[c3] = normals[c3]! + nx;
    normals[c3 + 1] = normals[c3 + 1]! + ny;
    normals[c3 + 2] = normals[c3 + 2]! + nz;
  }

  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    const nx = normals[i3]!;
    const ny = normals[i3 + 1]!;
    const nz = normals[i3 + 2]!;
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-12) {
      const inv = 1 / len;
      normals[i3] = nx * inv;
      normals[i3 + 1] = ny * inv;
      normals[i3 + 2] = nz * inv;
    } else {
      normals[i3] = 0;
      normals[i3 + 1] = 0;
      normals[i3 + 2] = 1;
    }
  }

  const meshExtentY = Math.max(0.05, maxY - minY);
  const cameraZ = isCanonicalGnmSpace ? 0.92 : centerZ + meshExtentY * 2.55;
  const focalPx = height * 1.92;
  const halfW = width * 0.5;
  const halfH = height * 0.5;

  const projX = new Float32Array(vertexCount);
  const projY = new Float32Array(vertexCount);
  const projZ = new Float32Array(vertexCount);

  let crownIdx = 0;
  let chinIdx = 0;
  let noseIdx = 0;
  let leftIdx = 0;
  let rightIdx = 0;

  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    const vx = verts[i3]! - centerX;
    const vy = verts[i3 + 1]! - centerY;
    const vz = verts[i3 + 2]!;
    const dist = Math.max(0.08, cameraZ - (vz - (isCanonicalGnmSpace ? 0 : centerZ)));
    const scale = focalPx / dist;
    const sx = halfW + vx * scale;
    const sy = halfH - vy * scale;
    projX[i] = sx;
    projY[i] = sy;
    projZ[i] = vz;

    if (sy < projY[crownIdx]!) crownIdx = i;
    if (sy > projY[chinIdx]!) chinIdx = i;
    if (vz > projZ[noseIdx]!) noseIdx = i;
    if (sx < projX[leftIdx]!) leftIdx = i;
    if (sx > projX[rightIdx]!) rightIdx = i;
  }

  const pixelCount = width * height;
  const zBuf = new Float32Array(pixelCount);
  zBuf.fill(-1e9);

  const clayRgb = new Uint8Array(pixelCount * 3);
  const normalRgb = new Uint8Array(pixelCount * 3);
  const maskGray = new Uint8Array(pixelCount);
  for (let p = 0; p < pixelCount; p += 1) {
    const p3 = p * 3;
    clayRgb[p3] = 0x7e;
    clayRgb[p3 + 1] = 0x80;
    clayRgb[p3 + 2] = 0x85;
    // Standard OpenGL flat normal background (#8080FF)
    normalRgb[p3] = 128;
    normalRgb[p3 + 1] = 128;
    normalRgb[p3 + 2] = 255;
  }

  const kLen = Math.hypot(-0.32, 0.45, 0.83);
  const kx = -0.32 / kLen;
  const ky = 0.45 / kLen;
  const kz = 0.83 / kLen;
  const hkLen = Math.hypot(kx, ky, kz + 1.0);
  const hkx = kx / hkLen;
  const hky = ky / hkLen;
  const hkz = (kz + 1.0) / hkLen;
  const fLen = Math.hypot(0.58, 0.12, 0.55);
  const fx = 0.58 / fLen;
  const fy = 0.12 / fLen;
  const fz = 0.55 / fLen;
  const rLen = Math.hypot(0.28, 0.65, -0.7);
  const rx = 0.28 / rLen;
  const ry = 0.65 / rLen;
  const rz = -0.7 / rLen;

  for (let f = 0; f < faceCount; f += 1) {
    const f3 = f * 3;
    const ia = faces[f3]!;
    const ib = faces[f3 + 1]!;
    const ic = faces[f3 + 2]!;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;

    const x0 = projX[ia]!;
    const y0 = projY[ia]!;
    const x1 = projX[ib]!;
    const y1 = projY[ib]!;
    const x2 = projX[ic]!;
    const y2 = projY[ic]!;

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (area >= -1e-6) continue;

    const invArea = 1.0 / area;
    const minPx = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxPx = Math.min(width - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minPy = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxPy = Math.min(height - 1, Math.ceil(Math.max(y0, y1, y2)));
    if (minPx > maxPx || minPy > maxPy) continue;

    const z0 = projZ[ia]!;
    const z1 = projZ[ib]!;
    const z2 = projZ[ic]!;
    const a3 = ia * 3;
    const b3 = ib * 3;
    const c3 = ic * 3;
    const n0x = normals[a3]!;
    const n0y = normals[a3 + 1]!;
    const n0z = normals[a3 + 2]!;
    const n1x = normals[b3]!;
    const n1y = normals[b3 + 1]!;
    const n1z = normals[b3 + 2]!;
    const n2x = normals[c3]!;
    const n2y = normals[c3 + 1]!;
    const n2z = normals[c3 + 2]!;

    const a12 = y1 - y2;
    const b12 = x2 - x1;
    const a20 = y2 - y0;
    const b20 = x0 - x2;
    const a01 = y0 - y1;
    const b01 = x1 - x0;

    const startX = minPx + 0.5;
    const startY = minPy + 0.5;
    let w0Row = (x2 - x1) * (startY - y1) - (y2 - y1) * (startX - x1);
    let w1Row = (x0 - x2) * (startY - y2) - (y0 - y2) * (startX - x2);
    let w2Row = (x1 - x0) * (startY - y0) - (y1 - y0) * (startX - x0);

    for (let py = minPy; py <= maxPy; py += 1) {
      let w0 = w0Row;
      let w1 = w1Row;
      let w2 = w2Row;
      const rowOffset = py * width;
      for (let px = minPx; px <= maxPx; px += 1) {
        if (w0 <= 0 && w1 <= 0 && w2 <= 0) {
          const b0 = w0 * invArea;
          const b1 = w1 * invArea;
          const b2 = 1.0 - b0 - b1;
          const z = b0 * z0 + b1 * z1 + b2 * z2;
          const idx = rowOffset + px;
          if (z > zBuf[idx]!) {
            zBuf[idx] = z;
            maskGray[idx] = 255;

            let nx = b0 * n0x + b1 * n1x + b2 * n2x;
            let ny = b0 * n0y + b1 * n1y + b2 * n2y;
            let nz = b0 * n0z + b1 * n1z + b2 * n2z;
            const nLen = Math.hypot(nx, ny, nz);
            if (nLen > 1e-8) {
              const invN = 1.0 / nLen;
              nx *= invN;
              ny *= invN;
              nz *= invN;
            }

            const p3 = idx * 3;
            // Normal map (camera space, OpenGL Y-up convention)
            normalRgb[p3] = Math.min(255, Math.max(0, Math.round((nx * 0.5 + 0.5) * 255)));
            normalRgb[p3 + 1] = Math.min(255, Math.max(0, Math.round((ny * 0.5 + 0.5) * 255)));
            normalRgb[p3 + 2] = Math.min(255, Math.max(0, Math.round((nz * 0.5 + 0.5) * 255)));

            // Studio matte clay shading
            const nDotK = Math.max(0, nx * kx + ny * ky + nz * kz);
            const nDotF = Math.max(0, nx * fx + ny * fy + nz * fz);
            const nDotH = Math.max(0, nx * hkx + ny * hky + nz * hkz);
            const nDotR = Math.max(0, nx * rx + ny * ry + nz * rz);
            const viewFacing = Math.max(0, nz);
            const cavityFactor = 0.84 + 0.16 * Math.sqrt(viewFacing);
            const hemiAmbient = (0.34 + 0.06 * ny) * cavityFactor;
            const spec = Math.pow(nDotH, 16) * 0.09;
            const rim = Math.pow(1.0 - viewFacing, 2.2) * (0.09 + 0.08 * nDotR);

            const rLin = (hemiAmbient + nDotK * 0.64 + nDotF * 0.25 + rim) * 0.84 + spec;
            const gLin = (hemiAmbient + nDotK * 0.62 + nDotF * 0.24 + rim) * 0.81 + spec;
            const bLin = (hemiAmbient + nDotK * 0.60 + nDotF * 0.22 + rim * 1.06) * 0.78 + spec;

            clayRgb[p3] = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, rLin), 0.4545) * 255)));
            clayRgb[p3 + 1] = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, gLin), 0.4545) * 255)));
            clayRgb[p3 + 2] = Math.min(255, Math.max(0, Math.round(Math.pow(Math.min(1, bLin), 0.4545) * 255)));
          }
        }
        w0 += a12;
        w1 += a20;
        w2 += a01;
      }
      w0Row += b12;
      w1Row += b20;
      w2Row += b01;
    }
  }

  // Linear depth + 2D foreground bounding box
  let visMinZ = Infinity;
  let visMaxZ = -Infinity;
  let bbMinX = width;
  let bbMinY = height;
  let bbMaxX = 0;
  let bbMaxY = 0;
  let coveredPixels = 0;

  for (let py = 0; py < height; py += 1) {
    const rowOff = py * width;
    for (let px = 0; px < width; px += 1) {
      const idx = rowOff + px;
      const z = zBuf[idx]!;
      if (z > -1e8) {
        coveredPixels += 1;
        if (z < visMinZ) visMinZ = z;
        if (z > visMaxZ) visMaxZ = z;
        if (px < bbMinX) bbMinX = px;
        if (px > bbMaxX) bbMaxX = px;
        if (py < bbMinY) bbMinY = py;
        if (py > bbMaxY) bbMaxY = py;
      }
    }
  }

  const depthRgb = new Uint8Array(pixelCount * 3);
  if (visMaxZ > visMinZ - 1e-6) {
    const span = Math.max(1e-5, visMaxZ - visMinZ);
    const invSpan = (225 - 36) / span;
    for (let p = 0; p < pixelCount; p += 1) {
      const z = zBuf[p]!;
      if (z > -1e8) {
        const v = Math.min(225, Math.max(36, Math.round(36 + (z - visMinZ) * invSpan)));
        const p3 = p * 3;
        depthRgb[p3] = v;
        depthRgb[p3 + 1] = v;
        depthRgb[p3 + 2] = v;
      }
    }
  }

  const normPt = (idx: number): [number, number] => [
    Math.round(Math.max(0, Math.min(1, projX[idx]! / width)) * 1000) / 1000,
    Math.round(Math.max(0, Math.min(1, projY[idx]! / height)) * 1000) / 1000,
  ];

  const [clayPng, depthPng, normalPng, maskPng] = await Promise.all([
    sharp(clayRgb, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 6 }).toBuffer(),
    sharp(depthRgb, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 6 }).toBuffer(),
    sharp(normalRgb, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 6 }).toBuffer(),
    sharp(maskGray, { raw: { width, height, channels: 1 } }).png({ compressionLevel: 6 }).toBuffer(),
  ]);

  const timingMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    clayPng,
    depthPng,
    normalPng,
    maskPng,
    bbox:
      coveredPixels > 0
        ? {
            xMin: Math.round((bbMinX / width) * 1000) / 1000,
            yMin: Math.round((bbMinY / height) * 1000) / 1000,
            xMax: Math.round((bbMaxX / width) * 1000) / 1000,
            yMax: Math.round((bbMaxY / height) * 1000) / 1000,
            coverageRatio: Math.round((coveredPixels / pixelCount) * 1000) / 1000,
          }
        : { xMin: 0, yMin: 0, xMax: 0, yMax: 0, coverageRatio: 0 },
    keypoints: {
      crown: normPt(crownIdx),
      chin: normPt(chinIdx),
      noseTip: normPt(noseIdx),
      leftEdge: normPt(leftIdx),
      rightEdge: normPt(rightIdx),
    },
    timingMs,
    vertexCount,
    faceCount,
  };
}

export interface BuildGnmGlbParams {
  name?: string;
  baseVertices: Float32Array;
  faces: Uint32Array;
  deltas?: Map<string, Float32Array> | Record<string, Float32Array>;
}

/**
 * Zero-dependency spec-compliant glTF 2.0 binary (.glb) builder for GNM Head meshes.
 * Centers the head around origin, computes smooth vertex normals, and embeds all
 * named GNM expression deltas as standard glTF Morph Targets (readable by Three.js,
 * Blender, Unity, and Unreal Engine).
 */
export function buildGnmGlbBinary(params: BuildGnmGlbParams): {
  buffer: Buffer;
  vertexCount: number;
  faceCount: number;
  targetNames: string[];
} {
  const base = params.baseVertices;
  const faces = params.faces;
  const vertexCount = Math.floor(base.length / 3);
  const faceCount = Math.floor(faces.length / 3);
  const indexCount = faceCount * 3;

  // 1. Center vertices around head pivot for clean orbit controls & DCC import
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vertexCount * 3; i += 3) {
    const x = base[i]!;
    const y = base[i + 1]!;
    const z = base[i + 2]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const isCanonicalGnmSpace = minY > 0.0 && maxY > 0.25 && maxY < 0.65 && maxX - minX < 0.5;
  const pivotX = isCanonicalGnmSpace ? 0.0 : (minX + maxX) * 0.5;
  const pivotY = isCanonicalGnmSpace ? 0.232 : (minY + maxY) * 0.5;
  const pivotZ = isCanonicalGnmSpace ? 0.02 : (minZ + maxZ) * 0.5;

  const positions = new Float32Array(vertexCount * 3);
  let pMinX = Infinity;
  let pMinY = Infinity;
  let pMinZ = Infinity;
  let pMaxX = -Infinity;
  let pMaxY = -Infinity;
  let pMaxZ = -Infinity;

  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    const x = base[i3]! - pivotX;
    const y = base[i3 + 1]! - pivotY;
    const z = base[i3 + 2]! - pivotZ;
    positions[i3] = x;
    positions[i3 + 1] = y;
    positions[i3 + 2] = z;
    if (x < pMinX) pMinX = x;
    if (x > pMaxX) pMaxX = x;
    if (y < pMinY) pMinY = y;
    if (y > pMaxY) pMaxY = y;
    if (z < pMinZ) pMinZ = z;
    if (z > pMaxZ) pMaxZ = z;
  }

  // 2. Smooth area-weighted normals
  const normals = new Float32Array(vertexCount * 3);
  for (let f = 0; f < faceCount; f += 1) {
    const f3 = f * 3;
    const ia = faces[f3]!;
    const ib = faces[f3 + 1]!;
    const ic = faces[f3 + 2]!;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;
    const a3 = ia * 3;
    const b3 = ib * 3;
    const c3 = ic * 3;
    const ax = positions[a3]!;
    const ay = positions[a3 + 1]!;
    const az = positions[a3 + 2]!;
    const ux = positions[b3]! - ax;
    const uy = positions[b3 + 1]! - ay;
    const uz = positions[b3 + 2]! - az;
    const vx = positions[c3]! - ax;
    const vy = positions[c3 + 1]! - ay;
    const vz = positions[c3 + 2]! - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[a3] = normals[a3]! + nx;
    normals[a3 + 1] = normals[a3 + 1]! + ny;
    normals[a3 + 2] = normals[a3 + 2]! + nz;
    normals[b3] = normals[b3]! + nx;
    normals[b3 + 1] = normals[b3 + 1]! + ny;
    normals[b3 + 2] = normals[b3 + 2]! + nz;
    normals[c3] = normals[c3]! + nx;
    normals[c3 + 1] = normals[c3 + 1]! + ny;
    normals[c3 + 2] = normals[c3 + 2]! + nz;
  }
  for (let i = 0; i < vertexCount; i += 1) {
    const i3 = i * 3;
    const len = Math.hypot(normals[i3]!, normals[i3 + 1]!, normals[i3 + 2]!);
    if (len > 1e-12) {
      normals[i3] = normals[i3]! / len;
      normals[i3 + 1] = normals[i3 + 1]! / len;
      normals[i3 + 2] = normals[i3 + 2]! / len;
    } else {
      normals[i3] = 0;
      normals[i3 + 1] = 0;
      normals[i3 + 2] = 1;
    }
  }

  // 3. Collect morph target deltas
  const deltaEntries: Array<{ name: string; data: Float32Array; min: number[]; max: number[] }> = [];
  if (params.deltas) {
    const rawEntries: Array<[string, Float32Array]> =
      params.deltas instanceof Map ? Array.from(params.deltas.entries()) : Object.entries(params.deltas);
    rawEntries.sort((a, b) => a[0].localeCompare(b[0]));
    for (const [rawKey, arr] of rawEntries) {
      if (!arr || arr.length !== vertexCount * 3) continue;
      let dMinX = Infinity;
      let dMinY = Infinity;
      let dMinZ = Infinity;
      let dMaxX = -Infinity;
      let dMaxY = -Infinity;
      let dMaxZ = -Infinity;
      for (let i = 0; i < arr.length; i += 3) {
        const dx = arr[i]!;
        const dy = arr[i + 1]!;
        const dz = arr[i + 2]!;
        if (dx < dMinX) dMinX = dx;
        if (dx > dMaxX) dMaxX = dx;
        if (dy < dMinY) dMinY = dy;
        if (dy > dMaxY) dMaxY = dy;
        if (dz < dMinZ) dMinZ = dz;
        if (dz > dMaxZ) dMaxZ = dz;
      }
      deltaEntries.push({
        name: rawKey.trim().toUpperCase(),
        data: arr,
        min: [dMinX, dMinY, dMinZ],
        max: [dMaxX, dMaxY, dMaxZ],
      });
    }
  }

  // 4. Assemble binary buffer chunks (all 4-byte aligned naturally for Float32 / Uint32)
  const binChunks: Buffer[] = [];
  const bufferViews: Array<{ buffer: number; byteOffset: number; byteLength: number; target?: number }> = [];
  const accessors: Array<Record<string, unknown>> = [];
  let byteOffset = 0;

  const appendView = (arr: ArrayBufferView, target?: number): number => {
    const buf = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (buf.byteLength % 4)) % 4;
    const viewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: buf.byteLength,
      ...(target ? { target } : {}),
    });
    binChunks.push(buf);
    if (pad > 0) binChunks.push(Buffer.alloc(pad));
    byteOffset += buf.byteLength + pad;
    return viewIdx;
  };

  // Indices (accessor 0)
  const indicesArr = new Uint32Array(faces.buffer, faces.byteOffset, indexCount);
  let maxIndex = 0;
  for (let i = 0; i < indexCount; i += 1) {
    if (indicesArr[i]! > maxIndex) maxIndex = indicesArr[i]!;
  }
  const idxView = appendView(indicesArr, 34963); // ELEMENT_ARRAY_BUFFER
  accessors.push({
    bufferView: idxView,
    componentType: 5125, // UNSIGNED_INT
    count: indexCount,
    type: 'SCALAR',
    min: [0],
    max: [maxIndex],
  });

  // Base POSITION (accessor 1)
  const posView = appendView(positions, 34962); // ARRAY_BUFFER
  accessors.push({
    bufferView: posView,
    componentType: 5126, // FLOAT
    count: vertexCount,
    type: 'VEC3',
    min: [pMinX, pMinY, pMinZ],
    max: [pMaxX, pMaxY, pMaxZ],
  });

  // Base NORMAL (accessor 2)
  const nrmView = appendView(normals, 34962);
  accessors.push({
    bufferView: nrmView,
    componentType: 5126,
    count: vertexCount,
    type: 'VEC3',
  });

  // Morph targets (accessors 3+)
  const morphTargets: Array<{ POSITION: number }> = [];
  const targetNames: string[] = [];
  for (const entry of deltaEntries) {
    const viewIdx = appendView(entry.data, 34962);
    const accIdx = accessors.length;
    accessors.push({
      bufferView: viewIdx,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
      min: entry.min,
      max: entry.max,
    });
    morphTargets.push({ POSITION: accIdx });
    targetNames.push(entry.name);
  }

  const binBuffer = Buffer.concat(binChunks);

  const gltf: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: 'AvatorPlat GNM Open 3D Lab Exporter',
    },
    scene: 0,
    scenes: [{ name: 'GnmHeadScene', nodes: [0] }],
    nodes: [{ name: params.name || 'GnmHead', mesh: 0 }],
    materials: [
      {
        name: 'GnmStudioSkin',
        pbrMetallicRoughness: {
          baseColorFactor: [0.87, 0.78, 0.73, 1.0],
          metallicFactor: 0.0,
          roughnessFactor: 0.58,
        },
        doubleSided: false,
      },
    ],
    meshes: [
      {
        name: params.name || 'GnmHeadMesh',
        primitives: [
          {
            attributes: {
              POSITION: 1,
              NORMAL: 2,
            },
            indices: 0,
            material: 0,
            ...(morphTargets.length > 0 ? { targets: morphTargets } : {}),
          },
        ],
        ...(morphTargets.length > 0
          ? {
              weights: morphTargets.map(() => 0),
              extras: { targetNames },
            }
          : {}),
      },
    ],
    buffers: [{ byteLength: binBuffer.byteLength }],
    bufferViews,
    accessors,
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
  const jsonChunk = jsonPad > 0 ? Buffer.concat([jsonRaw, Buffer.alloc(jsonPad, 0x20)]) : jsonRaw;

  const totalLength = 12 + 8 + jsonChunk.byteLength + 8 + binBuffer.byteLength;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4); // glTF 2.0
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.byteLength, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuffer.byteLength, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return {
    buffer: Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binBuffer]),
    vertexCount,
    faceCount,
    targetNames,
  };
}
