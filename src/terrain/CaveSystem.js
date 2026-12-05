import * as THREE from 'three';
import { SimplexNoise } from './Noise.js';

export const CAVE_CELL_SIZE = 300.0;
export const MAX_SHADER_CAVES = 12;

const CAVE_ANGLES = [0.0, 0.45, -0.45, 0.90, -0.90];
const CAVE_ANGLE_VECS = CAVE_ANGLES.map((ang) => ({
  ang,
  dx: Math.sin(ang),
  dz: -Math.cos(ang),
  rightX: Math.cos(ang),
  rightZ: Math.sin(ang),
}));
const CAVE_HALF_LENS = [42.0, 28.0, 18.0];

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0.0, Math.min(1.0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3.0 - 2.0 * t);
}

/**
 * CaveSystem
 * Procedurally carves varied, winding pass-through caves and rock arches into alpine hills.
 *
 * Archetypes (all pass-through with open entry and exit):
 * 0 - Winding Mountain Cavern: long S-curved path with bulging central grotto chamber
 * 1 - Tall Gothic Rock Arch: narrow canyon-like shortcut with high vaulted ceiling
 * 2 - Wide Glacial Overhang: broad, low-ceilinged stratified rock & snow passage
 * 3 - Compact Hill Passage: mid-size spur/ridge tunnel with gentle bend
 */
export class CaveSystem {
  /**
   * @param {Object} options
   * @param {number} [options.seed=1337]
   * @param {import('./Noise.js').TerrainHeightmap} options.heightmap
   * @param {import('./TerrainMaterial.js').TerrainMaterialFactory} [options.materialFactory]
   * @param {function(number, number): number} [options.getChunkSegmentsAt]
   */
  constructor(options = {}) {
    this.seed = options.seed ?? 1337;
    this.heightmap = options.heightmap;
    this.materialFactory = options.materialFactory || null;
    this.getChunkSegmentsAt = options.getChunkSegmentsAt || null;
    this._cellCache = new Map();
    this._rockNoise = new SimplexNoise(this.seed + 4219);
    this._nearestCacheX = NaN;
    this._nearestCacheZ = NaN;
    this._nearestResult = [];
    this._nearestCandidates = [];
    this._lastCell3x3Cx = NaN;
    this._lastCell3x3Cz = NaN;
    this._lastCell3x3List = [];
  }

  clearCache() {
    this._cellCache.clear();
    this._nearestCacheX = NaN;
    this._nearestCacheZ = NaN;
    this._nearestResult.length = 0;
    this._lastCell3x3Cx = NaN;
    this._lastCell3x3Cz = NaN;
    this._lastCell3x3List.length = 0;
  }

  _hash(a, b, c) {
    let h = Math.imul(a | 0, 73856093) ^ Math.imul(b | 0, 19349663) ^ Math.imul(c | 0, 83492791);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  /**
   * Resolves all natural pass-through caves in a terrain cell.
   * Checks hill prominence, open entry/exit approaches, and curved-path overburden.
   * @param {number} cellX
   * @param {number} cellZ
   * @returns {Array<Object>}
   */
  _getCellFeatures(cellX, cellZ) {
    const key = (cellX + 32768) * 65536 + (cellZ + 32768);
    const cached = this._cellCache.get(key);
    if (cached !== undefined) return cached;

    const features = [];
    if (!this.heightmap) {
      this._cellCache.set(key, features);
      return features;
    }

    const cellSize = CAVE_CELL_SIZE;
    const seedInt = Math.round(this.seed);
    const angleVecs = CAVE_ANGLE_VECS;
    const halfLens = CAVE_HALF_LENS;

    const candidates = [];

    for (let gx = 0; gx < 4; gx++) {
      for (let gz = 0; gz < 4; gz++) {
        const jx = this._hash(cellX * 4 + gx, cellZ * 4 + gz, seedInt + 11);
        const jz = this._hash(cellX * 4 + gx, cellZ * 4 + gz, seedInt + 23);
        const hx = (cellX + (gx + 0.18 + 0.64 * jx) / 4.0) * cellSize;
        const hz = (cellZ + (gz + 0.18 + 0.64 * jz) / 4.0) * cellSize;

        if (Math.hypot(hx, hz) < 105.0) continue;
        if (this.heightmap.isNearLake && this.heightmap.isNearLake(hx, hz, 24.0)) continue;

        const hMid = this.heightmap.getBaseHeight(hx, hz);
        if (hMid < -16.0) continue;

        // Deterministic shape archetype & variation per grid site
        const archRoll = this._hash(cellX * 5 + gx, cellZ * 5 + gz, seedInt + 59);
        const sizeJitter = this._hash(cellX * 5 + gx, cellZ * 5 + gz, seedInt + 97);
        const heightJitter = this._hash(cellX * 5 + gx, cellZ * 5 + gz, seedInt + 113);

        let bestAtPoint = null;
        let bestScore = -Infinity;

        for (let lIdx = 0; lIdx < halfLens.length; lIdx++) {
          const baseHalfLen = halfLens[lIdx];
          const halfLen = baseHalfLen + (sizeJitter - 0.5) * 4.0;
          const minProm = halfLen >= 34.0 ? 11.5 : (halfLen >= 24.0 ? 8.5 : 5.8);

          for (let aIdx = 0; aIdx < angleVecs.length; aIdx++) {
            const { ang, dx, dz, rightX, rightZ } = angleVecs[aIdx];

            const inX = hx - dx * halfLen;
            const inZ = hz - dz * halfLen;
            const outX = hx + dx * halfLen;
            const outZ = hz + dz * halfLen;

            if (this.heightmap.isNearLake) {
              if (
                this.heightmap.isNearLake(inX, inZ, 20.0) ||
                this.heightmap.isNearLake(outX, outZ, 20.0)
              ) {
                continue;
              }
            }

            const hIn = this.heightmap.getHeight(inX, inZ);
            const hOut = this.heightmap.getHeight(outX, outZ);

            const prominence = hMid - Math.max(hIn, hOut);
            if (prominence < minProm) continue;

            const drop = hIn - hOut;
            const maxDrop = halfLen * 1.0;
            if (drop < -2.0 || drop > maxDrop) continue;

            // Assign varied cave shape & winding parameters
            let halfWidth;
            let tunnelHeight;
            let archBasePower;
            let chamberAmp;
            let bendAmp1;
            let bendAmp2;

            if (halfLen >= 32.0) {
              // Winding Mountain Cavern with central chamber
              halfWidth = 6.8 + sizeJitter * 4.2;
              tunnelHeight = Math.max(6.2, Math.min(11.5, prominence * 0.62 + heightJitter * 1.6));
              archBasePower = 0.45 + heightJitter * 0.20;
              chamberAmp = 1.8 + archRoll * 3.4;
              bendAmp1 = (archRoll > 0.5 ? 1 : -1) * (4.2 + sizeJitter * 5.2);
              bendAmp2 = (heightJitter > 0.5 ? 1 : -1) * (1.4 + archRoll * 2.4);
            } else if (archRoll < 0.34) {
              // Tall Narrow Gothic Rock Arch
              halfWidth = 4.2 + sizeJitter * 2.2;
              tunnelHeight = Math.max(6.8, Math.min(11.2, prominence * 0.72 + 1.4));
              archBasePower = 0.34 + heightJitter * 0.12;
              chamberAmp = 0.6 + sizeJitter * 1.2;
              bendAmp1 = (heightJitter > 0.5 ? 1 : -1) * (1.8 + sizeJitter * 2.6);
              bendAmp2 = 0.7;
            } else if (archRoll < 0.68) {
              // Wide Low Glacial Overhang Passage
              halfWidth = 8.6 + sizeJitter * 4.4;
              tunnelHeight = Math.max(4.6, Math.min(6.8, 4.8 + heightJitter * 2.0));
              archBasePower = 0.64 + heightJitter * 0.16;
              chamberAmp = 1.2 + sizeJitter * 2.0;
              bendAmp1 = (sizeJitter > 0.5 ? 1 : -1) * (2.4 + archRoll * 3.2);
              bendAmp2 = -1.1;
            } else {
              // Compact Winding Spur Tunnel
              halfWidth = 5.2 + sizeJitter * 2.6;
              tunnelHeight = Math.max(5.0, Math.min(8.2, prominence * 0.62));
              archBasePower = 0.48 + heightJitter * 0.18;
              chamberAmp = 0.8 + archRoll * 1.8;
              bendAmp1 = (archRoll > 0.5 ? 1 : -1) * (2.2 + heightJitter * 3.0);
              bendAmp2 = 0.9;
            }

            const caveSeed = this._hash(cellX * 5 + gx, cellZ * 5 + gz, seedInt + 131) * 35.0;
            const bendFreq1 = (Math.PI * (0.95 + archRoll * 0.45)) / Math.max(12.0, halfLen);
            const bendFreq2 = bendFreq1 * 2.15;
            const roofTilt = (this._hash(cellX * 5 + gx, cellZ * 5 + gz, seedInt + 191) - 0.5) * 0.38;

            const candCave = {
              kind: 0,
              cx: hx,
              cz: hz,
              dirX: dx,
              dirZ: dz,
              rightX,
              rightZ,
              halfLen,
              halfWidth,
              tunnelHeight,
              hIn,
              hOut,
              hMid,
              caveSeed,
              bendAmp: bendAmp1,
              bendAmp2,
              bendFreq1,
              bendFreq2,
              chamberAmp,
              archBasePower,
              roofTilt,
            };

            // Both entry and exit approaches must be open & naturally aligned with cave floor (no pit behind a hill crest)
            const naturalSlope = (hIn - hOut) / (2.0 * halfLen);
            const appCheckW = halfWidth * 0.85;
            const hAppIn = this.heightmap.getHeight(hx - dx * (halfLen + 11.0), hz - dz * (halfLen + 11.0));
            const hAppOut = this.heightmap.getHeight(hx + dx * (halfLen + 11.0), hz + dz * (halfLen + 11.0));
            if (hAppIn > hIn + 1.2 || hAppOut > hOut + 1.2) continue;
            if (Math.abs(hAppIn - (hIn + naturalSlope * 11.0)) > 5.5) continue;
            if (Math.abs(hAppOut - (hOut - naturalSlope * 11.0)) > 5.5) continue;

            const hMidIn = this.heightmap.getHeight(hx - dx * (halfLen + 5.0), hz - dz * (halfLen + 5.0));
            const hMidOut = this.heightmap.getHeight(hx + dx * (halfLen + 5.0), hz + dz * (halfLen + 5.0));
            if (hMidIn > hIn + 0.8 || hMidOut > hOut + 0.8) continue;

            const hAppInL = this.heightmap.getHeight(hx - dx * (halfLen + 9.0) - rightX * appCheckW, hz - dz * (halfLen + 9.0) - rightZ * appCheckW);
            const hAppInR = this.heightmap.getHeight(hx - dx * (halfLen + 9.0) + rightX * appCheckW, hz - dz * (halfLen + 9.0) + rightZ * appCheckW);
            const hAppOutL = this.heightmap.getHeight(hx + dx * (halfLen + 9.0) - rightX * appCheckW, hz + dz * (halfLen + 9.0) - rightZ * appCheckW);
            const hAppOutR = this.heightmap.getHeight(hx + dx * (halfLen + 9.0) + rightX * appCheckW, hz + dz * (halfLen + 9.0) + rightZ * appCheckW);
            if (Math.max(hAppInL, hAppInR) > hIn + 1.8 || Math.max(hAppOutL, hAppOutR) > hOut + 1.8) continue;

            // Check overburden & lateral flanks ALONG the winding centerline
            let overburdenOK = true;
            for (const fracS of [-0.55, -0.25, 0.0, 0.25, 0.55]) {
              const sTest = fracS * halfLen;
              const uC = this.getCenterlineU(candCave, sTest);
              const effW = this.getEffectiveHalfWidth(candCave, sTest);
              const fY = this.getCaveFloorY(candCave, sTest);
              const reqCrown = Math.abs(fracS) < 0.35 ? tunnelHeight * 0.72 : tunnelHeight * 0.48;
              const cxT = hx + dx * sTest + rightX * uC;
              const czT = hz + dz * sTest + rightZ * uC;
              if (this.heightmap.getHeight(cxT, czT) < fY + reqCrown) {
                overburdenOK = false;
                break;
              }
              const sideDist = effW + 2.2;
              const hL = this.heightmap.getHeight(cxT - rightX * sideDist, czT - rightZ * sideDist);
              const hR = this.heightmap.getHeight(cxT + rightX * sideDist, czT + rightZ * sideDist);
              if (Math.min(hL, hR) < fY + reqCrown * 0.72) {
                overburdenOK = false;
                break;
              }
            }
            if (!overburdenOK) continue;

            const score = prominence - Math.abs(ang) * 2.0 + (halfLen >= 30.0 ? 2.5 : 0.0);
            if (score > bestScore) {
              bestScore = score;
              bestAtPoint = candCave;
            }
          }
        }

        if (bestAtPoint) {
          candidates.push({ score: bestScore, feature: bestAtPoint });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    const maxPerCell = 3;
    for (let i = 0; i < candidates.length && features.length < maxPerCell; i++) {
      const cand = candidates[i].feature;
      let overlaps = false;
      for (let j = 0; j < features.length; j++) {
        const ex = features[j];
        const minSep = ex.halfLen + cand.halfLen + 30.0;
        if (Math.hypot(ex.cx - cand.cx, ex.cz - cand.cz) < minSep) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        features.push(cand);
      }
    }

    this._cellCache.set(key, features);
    return features;
  }

  _getCellCave(cellX, cellZ) {
    const list = this._getCellFeatures(cellX, cellZ);
    return list.length > 0 ? list[0] : null;
  }

  /**
   * Multi-harmonic winding lateral centerline offset along s (matched identically in TerrainMaterial GLSL).
   */
  getCenterlineU(cave, s) {
    const tNorm = Math.max(-1.0, Math.min(1.0, s / Math.max(1.0, cave.halfLen)));
    const envBase = Math.max(0.0, 1.0 - tNorm * tNorm);
    const env = envBase * Math.sqrt(envBase);
    const b1 = (cave.bendAmp || 0.0) * Math.sin(s * (cave.bendFreq1 || 0.085) + cave.caveSeed);
    const b2 = (cave.bendAmp2 || 0.0) * Math.sin(s * (cave.bendFreq2 || 0.18) + cave.caveSeed * 1.9);
    return (b1 + b2) * env;
  }

  /**
   * Shared irregular half-width profile along s with central chamber bulge (matched identically in GLSL).
   */
  getEffectiveHalfWidth(cave, s) {
    const tNorm = Math.max(-1.0, Math.min(1.0, s / Math.max(1.0, cave.halfLen)));
    const chamberEnv = Math.max(0.0, 1.0 - tNorm * tNorm);
    const chamberBulge = (cave.chamberAmp || 0.0) * chamberEnv * chamberEnv;
    const sideIrreg = Math.sin(s * 0.17 + cave.caveSeed) * 1.25
      + Math.cos(s * 0.43 - cave.caveSeed * 0.7) * 0.60;
    return Math.max(2.4, cave.halfWidth + chamberBulge + sideIrreg);
  }

  /**
   * Shared irregular strata ceiling offset profile (matched identically in TerrainMaterial GLSL).
   */
  getCeilingIrregularity(cave, s, uLocal) {
    return Math.sin(s * 0.24 - uLocal * 0.31 + cave.caveSeed * 1.3) * 0.90
      + Math.cos(s * 0.57 + uLocal * 0.48) * 0.46
      + Math.sin(uLocal * 0.95 + s * 0.16) * 0.26;
  }

  /**
   * Computes tunnel floor elevation along s (matched identically in TerrainMaterial GLSL).
   */
  getCaveFloorY(cave, s) {
    const t = Math.max(0.0, Math.min(1.0, (s + cave.halfLen) / (2.0 * cave.halfLen)));
    return cave.hIn + (cave.hOut - cave.hIn) * t;
  }

  /**
   * Computes irregular asymmetric cavern roof height at local coordinates (s, u).
   */
  getCaveRoofY(cave, s, u) {
    const floorY = this.getCaveFloorY(cave, s);
    const uCenter = this.getCenterlineU(cave, s);
    const uLocal = u - uCenter;
    const effHalfW = this.getEffectiveHalfWidth(cave, s);
    const normU = Math.max(-1.0, Math.min(1.0, uLocal / Math.max(1.0, effHalfW)));

    const archPower = (cave.archBasePower || 0.50) + 0.10 * Math.sin(s * 0.11 + cave.caveSeed * 1.7);
    const baseArch = Math.pow(Math.max(0.0, 1.0 - normU * normU), archPower);
    const tiltFactor = 1.0 + normU * (cave.roofTilt || 0.0);
    const localH = Math.max(2.2, cave.tunnelHeight * tiltFactor + this.getCeilingIrregularity(cave, s, uLocal));
    return floorY + localH * baseArch;
  }

  /**
   * Computes organic rocky arch height at parametric angle theta in [0, PI] for a given s.
   */
  getArchYAtTheta(cave, s, cosT, sinT) {
    const floorY = this.getCaveFloorY(cave, s);
    const uCenter = this.getCenterlineU(cave, s);
    const effHalfW = this.getEffectiveHalfWidth(cave, s);
    const uLocal = cosT * effHalfW;
    const u = uCenter + uLocal;
    const normU = cosT;

    const archPower = (cave.archBasePower || 0.50) + 0.10 * Math.sin(s * 0.11 + cave.caveSeed * 1.7);
    const baseArch = Math.pow(Math.max(0.0, 1.0 - normU * normU), archPower);
    const tiltFactor = 1.0 + normU * (cave.roofTilt || 0.0);
    const localH = Math.max(2.2, cave.tunnelHeight * tiltFactor + this.getCeilingIrregularity(cave, s, uLocal));
    return { u, floorY, archY: floorY + localH * baseArch };
  }

  /**
   * Returns exterior terrain height smoothly graded at both entry and exit cave aprons
   * so hillside snow drifts flow seamlessly into the cave mouth across chunk triangles.
   */
  getTerrainHeight(x, z) {
    const baseY = this.heightmap.getHeight(x, z);
    const hit = this.getCaveAt(x, z, 24.0, 15.0);
    if (!hit) return baseY;

    const { cave, s, uRel, effHalfW } = hit;
    const absS = Math.abs(s);

    // Never alter the mountain ridge above the cave interior
    if (absS < cave.halfLen - 2.5) return baseY;

    let wS = 0.0;
    if (absS >= cave.halfLen + 2.0) {
      wS = 1.0 - smoothstep(cave.halfLen + 2.0, cave.halfLen + 20.0, absS);
    } else if (absS >= cave.halfLen - 0.5) {
      wS = 1.0;
    } else {
      wS = smoothstep(cave.halfLen - 2.5, cave.halfLen - 0.5, absS);
    }
    if (wS <= 0.001) return baseY;

    const absU = Math.abs(uRel);
    const wU = absU <= effHalfW + 3.0
      ? 1.0
      : 1.0 - smoothstep(effHalfW + 3.0, effHalfW + 14.0, absU);
    if (wU <= 0.001) return baseY;

    // Extrapolate cave floor slope gently outside the mouth so approaches never form flat plateau lips
    const slope = (cave.hOut - cave.hIn) / (2.0 * cave.halfLen);
    const sClamped = Math.max(-cave.halfLen, Math.min(cave.halfLen, s));
    const extDist = s - sClamped;
    const mouthY = this.getCaveFloorY(cave, sClamped) + slope * extDist * 0.65;
    const blend = wS * wU;
    return baseY * (1.0 - blend) + mouthY * blend;
  }

  /**
   * Computes smooth exterior terrain normal incorporating graded cave approach aprons.
   */
  getTerrainNormal(x, z, step = 0.85, out = null) {
    const hit = this.getCaveAt(x, z, 27.0, 17.0);
    if (!hit) {
      return this.heightmap.getNormal(x, z, step, out);
    }
    const hL = this.getTerrainHeight(x - step, z);
    const hR = this.getTerrainHeight(x + step, z);
    const hD = this.getTerrainHeight(x, z - step);
    const hU = this.getTerrainHeight(x, z + step);
    const dhdx = (hR - hL) / (2.0 * step);
    const dhdz = (hU - hD) / (2.0 * step);
    const nx = -dhdx;
    const ny = 1.0;
    const nz = -dhdz;
    const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    const target = out || { x: 0, y: 1, z: 0 };
    target.x = nx * invLen;
    target.y = ny * invLen;
    target.z = nz * invLen;
    return target;
  }

  /**
   * Evaluates the exact barycentric triangle height of the PlaneGeometry terrain chunk at (wx, wz).
   */
  getChunkSurfaceY(wx, wz, chunkSize = 128, defaultSegments = 16, heightCache = null) {
    const segments = this.getChunkSegmentsAt ? this.getChunkSegmentsAt(wx, wz) : defaultSegments;
    const step = chunkSize / segments;
    const chunkX = Math.floor(wx / chunkSize);
    const chunkZ = Math.floor(wz / chunkSize);
    const localX = wx - chunkX * chunkSize;
    const localZ = wz - chunkZ * chunkSize;

    const ix = Math.min(segments - 1, Math.max(0, Math.floor(localX / step)));
    const iz = Math.min(segments - 1, Math.max(0, Math.floor(localZ / step)));
    const fx = Math.max(0.0, Math.min(1.0, (localX - ix * step) / step));
    const fz = Math.max(0.0, Math.min(1.0, (localZ - iz * step) / step));

    const x0 = chunkX * chunkSize + ix * step;
    const z0 = chunkZ * chunkSize + iz * step;

    const getCornerH = (cx, cz) => {
      if (!heightCache) return this.getTerrainHeight(cx, cz);
      const gx = Math.round(cx * 100);
      const gz = Math.round(cz * 100);
      const k = (gx + 1048576) * 2097152 + (gz + 1048576);
      let val = heightCache.get(k);
      if (val === undefined) {
        val = this.getTerrainHeight(cx, cz);
        heightCache.set(k, val);
      }
      return val;
    };

    const h00 = getCornerH(x0, z0);
    const h01 = getCornerH(x0, z0 + step);
    const h10 = getCornerH(x0 + step, z0);
    const h11 = getCornerH(x0 + step, z0 + step);

    if (fx + fz <= 1.0) {
      return h00 + fx * (h10 - h00) + fz * (h01 - h00);
    }
    return h11 + (1.0 - fx) * (h01 - h11) + (1.0 - fz) * (h10 - h11);
  }

  /**
   * Finds the exact intersection s where archY(s, u(s)) == chunkSurfaceY(s, u(s)).
   * @private
   */
  _findPortalS(cave, cosT, sinT, isEntry, chunkSize, segments, heightCache = null) {
    const startS = isEntry ? -cave.halfLen : cave.halfLen;
    const stepDir = isEntry ? 0.70 : -0.70;
    const maxSteps = Math.floor((cave.halfLen * 1.45) / 0.70);

    const evalDiff = (s) => {
      const { u, archY } = this.getArchYAtTheta(cave, s, cosT, sinT);
      const wx = cave.cx + cave.dirX * s + cave.rightX * u;
      const wz = cave.cz + cave.dirZ * s + cave.rightZ * u;
      const surfY = this.getChunkSurfaceY(wx, wz, chunkSize, segments, heightCache);
      return surfY - archY;
    };

    let prevS = startS;
    let prevDiff = evalDiff(prevS);
    if (prevDiff >= -0.02) {
      return startS;
    }

    for (let i = 1; i <= maxSteps; i++) {
      const currS = startS + i * stepDir;
      const currDiff = evalDiff(currS);
      if (currDiff >= 0.0) {
        let lo = prevS;
        let hi = currS;
        for (let b = 0; b < 10; b++) {
          const mid = 0.5 * (lo + hi);
          if (evalDiff(mid) >= 0.0) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        return hi;
      }
      prevS = currS;
      prevDiff = currDiff;
    }

    return startS + stepDir * 2.5;
  }

  /**
   * Returns up to MAX_SHADER_CAVES nearest pass-through caves around a world position.
   */
  getNearestCaves(px, pz, maxCount = MAX_SHADER_CAVES) {
    if (
      Number.isFinite(this._nearestCacheX) &&
      (px - this._nearestCacheX) * (px - this._nearestCacheX) + (pz - this._nearestCacheZ) * (pz - this._nearestCacheZ) < 144.0 &&
      maxCount === MAX_SHADER_CAVES
    ) {
      return this._nearestResult;
    }

    const searchRange = 340.0;
    const maxDistSq = searchRange * searchRange;
    const cMinX = Math.floor((px - searchRange) / CAVE_CELL_SIZE);
    const cMaxX = Math.floor((px + searchRange) / CAVE_CELL_SIZE);
    const cMinZ = Math.floor((pz - searchRange) / CAVE_CELL_SIZE);
    const cMaxZ = Math.floor((pz + searchRange) / CAVE_CELL_SIZE);

    const candidates = this._nearestCandidates;
    candidates.length = 0;

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const list = this._getCellFeatures(cx, cz);
        for (let i = 0; i < list.length; i++) {
          const cave = list[i];
          const dx = cave.cx - px;
          const dz = cave.cz - pz;
          const distSq = dx * dx + dz * dz;
          if (distSq <= maxDistSq) {
            candidates.push({ cave, distSq });
          }
        }
      }
    }
    candidates.sort((a, b) => a.distSq - b.distSq);

    const result = this._nearestResult;
    result.length = 0;
    const limit = Math.min(maxCount, candidates.length);
    for (let i = 0; i < limit; i++) {
      result.push(candidates[i].cave);
    }

    if (maxCount === MAX_SHADER_CAVES) {
      this._nearestCacheX = px;
      this._nearestCacheZ = pz;
    }
    return result;
  }

  /**
   * Evaluates local coordinates & floor/roof/normal against a specific cave instance.
   */
  queryCaveForPoint(cave, x, z) {
    const relX = x - cave.cx;
    const relZ = z - cave.cz;
    const s = relX * cave.dirX + relZ * cave.dirZ;
    const u = relX * cave.rightX + relZ * cave.rightZ;
    const uCenter = this.getCenterlineU(cave, s);
    const uRel = u - uCenter;
    const effHalfW = this.getEffectiveHalfWidth(cave, s);
    const floorY = this.getCaveFloorY(cave, s);
    const roofY = this.getCaveRoofY(cave, s, u);

    const slope = (cave.hOut - cave.hIn) / (2.0 * cave.halfLen);
    const nx = -cave.dirX * slope;
    const ny = 1.0;
    const nz = -cave.dirZ * slope;
    const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);

    return {
      cave,
      s,
      u,
      uCenter,
      uRel,
      effHalfW,
      floorY,
      roofY,
      normal: { x: nx * invLen, y: ny * invLen, z: nz * invLen },
    };
  }

  _getCavesInNeighborhood(cx, cz) {
    if (cx === this._lastCell3x3Cx && cz === this._lastCell3x3Cz) {
      return this._lastCell3x3List;
    }
    const list = this._lastCell3x3List;
    list.length = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const cellList = this._getCellFeatures(cx + dx, cz + dz);
        for (let i = 0; i < cellList.length; i++) {
          list.push(cellList[i]);
        }
      }
    }
    this._lastCell3x3Cx = cx;
    this._lastCell3x3Cz = cz;
    return list;
  }

  /**
   * Finds the closest cave containing (x, z) within its meandering corridor + optional margin.
   */
  getCaveAt(x, z, marginLen = 0.0, marginWidth = 0.0) {
    const cx = Math.floor(x / CAVE_CELL_SIZE);
    const cz = Math.floor(z / CAVE_CELL_SIZE);

    const caves = this._getCavesInNeighborhood(cx, cz);
    if (caves.length === 0) return null;

    let bestHit = null;
    let bestScore = Infinity;

    for (let i = 0; i < caves.length; i++) {
      const cave = caves[i];
      const relX = x - cave.cx;
      const relZ = z - cave.cz;
      const s = relX * cave.dirX + relZ * cave.dirZ;
      if (Math.abs(s) > cave.halfLen + marginLen) continue;

      const u = relX * cave.rightX + relZ * cave.rightZ;
      const uCenter = this.getCenterlineU(cave, s);
      const uRel = u - uCenter;
      const effHalfW = this.getEffectiveHalfWidth(cave, s);
      if (Math.abs(uRel) > effHalfW + marginWidth) continue;

      const dSq = relX * relX + relZ * relZ;
      if (dSq < bestScore) {
        bestScore = dSq;
        bestHit = { cave, s, u, uCenter, uRel, effHalfW };
      }
    }
    return bestHit;
  }

  /**
   * Checks whether any cave footprint overlaps or sits near a terrain chunk.
   */
  hasCaveNearChunk(chunkX, chunkZ, chunkSize) {
    const minX = chunkX * chunkSize;
    const maxX = minX + chunkSize;
    const minZ = chunkZ * chunkSize;
    const maxZ = minZ + chunkSize;

    const cMinX = Math.floor((minX - 90.0) / CAVE_CELL_SIZE) - 1;
    const cMaxX = Math.floor((maxX + 90.0) / CAVE_CELL_SIZE) + 1;
    const cMinZ = Math.floor((minZ - 90.0) / CAVE_CELL_SIZE) - 1;
    const cMaxZ = Math.floor((maxZ + 90.0) / CAVE_CELL_SIZE) + 1;

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const list = this._getCellFeatures(cx, cz);
        for (let i = 0; i < list.length; i++) {
          const cave = list[i];
          const bendPad = Math.abs(cave.bendAmp || 0) + Math.abs(cave.bendAmp2 || 0) + (cave.chamberAmp || 0);
          const r = cave.halfLen + cave.halfWidth + bendPad + 28.0;
          if (
            cave.cx + r >= minX &&
            cave.cx - r <= maxX &&
            cave.cz + r >= minZ &&
            cave.cz - r <= maxZ
          ) {
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Prevents trees from spawning in cave mouths/approaches/brows while allowing trees on the hill ridge above.
   */
  isTreeBlocked(worldX, worldY, worldZ) {
    const hit = this.getCaveAt(worldX, worldZ, 20.0, 7.0);
    if (!hit) return false;
    const { cave, s, u } = hit;
    if (Math.abs(s) >= cave.halfLen - 7.0) return true;
    const roofY = this.getCaveRoofY(cave, s, u);
    return worldY < roofY + 5.0;
  }

  /**
   * Resolves ride surface height, normal, ceiling, and wall containment when inside a cave.
   */
  queryPlayerCaveState(x, y, z) {
    const hit = this.getCaveAt(x, z, 2.5, 1.2);
    if (!hit) return null;

    const { cave, s, u, uCenter, uRel, effHalfW } = hit;
    const floorY = this.getCaveFloorY(cave, s);
    const roofY = this.getCaveRoofY(cave, s, u);

    if (y > roofY + 0.45) return null;

    const slope = (cave.hOut - cave.hIn) / (2.0 * cave.halfLen);
    const nx = -cave.dirX * slope;
    const ny = 1.0;
    const nz = -cave.dirZ * slope;
    const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);

    return {
      cave,
      s,
      u,
      uCenter,
      uRel,
      effHalfW,
      floorY,
      roofY,
      normal: { x: nx * invLen, y: ny * invLen, z: nz * invLen },
    };
  }

  /**
   * Builds watertight rock caverns and seamless snow-to-rock floors for caves centered in the chunk.
   */
  generateChunkCaves(chunkX, chunkZ, chunkSize, chunkSegments = 16) {
    const minX = chunkX * chunkSize;
    const maxX = minX + chunkSize;
    const minZ = chunkZ * chunkSize;
    const maxZ = minZ + chunkSize;

    const cMinX = Math.floor(minX / CAVE_CELL_SIZE) - 1;
    const cMaxX = Math.floor(maxX / CAVE_CELL_SIZE) + 1;
    const cMinZ = Math.floor(minZ / CAVE_CELL_SIZE) - 1;
    const cMaxZ = Math.floor(maxZ / CAVE_CELL_SIZE) + 1;

    const group = new THREE.Group();
    group.name = `ChunkCaves_${chunkX}_${chunkZ}`;
    let caveCount = 0;

    for (let cx = cMinX; cx <= cMaxX; cx++) {
      for (let cz = cMinZ; cz <= cMaxZ; cz++) {
        const list = this._getCellFeatures(cx, cz);
        for (let i = 0; i < list.length; i++) {
          const cave = list[i];
          if (cave.cx < minX || cave.cx >= maxX || cave.cz < minZ || cave.cz >= maxZ) {
            continue;
          }

          const caveMesh = this._buildCaveMesh(cave, chunkSize, chunkSegments);
          if (caveMesh) {
            group.add(caveMesh);
            caveCount++;
          }
        }
      }
    }

    return caveCount > 0 ? group : null;
  }

  /**
   * Constructs a watertight, winding pass-through rock cavern with sealed portal collars
   * and a seamless snow-to-rock cave floor.
   * @private
   */
  _buildCaveMesh(cave, chunkSize = 128, chunkSegments = 16) {
    const caveGroup = new THREE.Group();
    const sharedMat = this.materialFactory
      ? this.materialFactory.getMaterial()
      : new THREE.MeshStandardMaterial({ color: 0x777d85, roughness: 0.9, side: THREE.DoubleSide });
    const heightCache = new Map();

    const uSegs = 22;
    const innerRings = 22;
    // Rings: [0: buriedFar, 1: buriedMid, 2: entryLip, 3..3+innerRings: interior, exitLip, buriedMid, buriedFar]
    const totalRings = innerRings + 7;
    const vertCount = totalRings * (uSegs + 1);

    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const lakeData = new Float32Array(vertCount * 2);
    const caveFloorAttr = new Float32Array(vertCount);
    const caveAOAttr = new Float32Array(vertCount);
    const indices = [];

    const sInArr = new Float32Array(uSegs + 1);
    const sOutArr = new Float32Array(uSegs + 1);
    for (let iu = 0; iu <= uSegs; iu++) {
      const lin = iu / uSegs;
      const cosCluster = 0.5 - 0.5 * Math.cos(lin * Math.PI);
      const theta = (lin * 0.45 + cosCluster * 0.55) * Math.PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let sIn = this._findPortalS(cave, cosT, sinT, true, chunkSize, chunkSegments, heightCache);
      let sOut = this._findPortalS(cave, cosT, sinT, false, chunkSize, chunkSegments, heightCache);
      if (sOut < sIn + 3.0) {
        const mid = 0.5 * (sIn + sOut);
        sIn = mid - 1.5;
        sOut = mid + 1.5;
      }
      sInArr[iu] = sIn;
      sOutArr[iu] = sOut;
    }

    // Keep low wall base corners aligned smoothly with adjacent lower-arch rings (avoids flat protruding fins)
    sInArr[0] = sInArr[1];
    sInArr[uSegs] = sInArr[uSegs - 1];
    sOutArr[0] = sOutArr[1];
    sOutArr[uSegs] = sOutArr[uSegs - 1];

    for (let iu = 0; iu <= uSegs; iu++) {
      const lin = iu / uSegs;
      const cosCluster = 0.5 - 0.5 * Math.cos(lin * Math.PI);
      const theta = (lin * 0.45 + cosCluster * 0.55) * Math.PI;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      const sIn = sInArr[iu];
      const sOut = sOutArr[iu];
      const span = sOut - sIn;
      const lipMargin = Math.min(1.8, span * 0.16);
      const sInnerStart = sIn + Math.min(1.3, span * 0.08);
      const sInnerEnd = sOut - Math.min(1.3, span * 0.08);
      const sMidBound = 0.5 * (sIn + sOut);

      for (let is = 0; is < totalRings; is++) {
        let s;
        let mode = 'tunnel';

        if (is === 0) {
          s = Math.min(sMidBound, sIn + lipMargin);
          mode = 'buriedFar';
        } else if (is === 1) {
          s = Math.min(sMidBound, sIn + lipMargin * 0.45);
          mode = 'buriedMid';
        } else if (is === 2) {
          s = sIn;
          mode = 'lip';
        } else if (is === totalRings - 3) {
          s = sOut;
          mode = 'lip';
        } else if (is === totalRings - 2) {
          s = Math.max(sMidBound, sOut - lipMargin * 0.45);
          mode = 'buriedMid';
        } else if (is === totalRings - 1) {
          s = Math.max(sMidBound, sOut - lipMargin);
          mode = 'buriedFar';
        } else {
          const frac = (is - 3) / innerRings;
          s = sInnerStart + frac * (sInnerEnd - sInnerStart);
        }

        const { u, floorY, archY } = this.getArchYAtTheta(cave, s, cosT, sinT);
        const wx = cave.cx + cave.dirX * s + cave.rightX * u;
        const wz = cave.cz + cave.dirZ * s + cave.rightZ * u;
        const surfY = this.getChunkSurfaceY(wx, wz, chunkSize, chunkSegments, heightCache);

        let wy;
        let ao;
        if (mode === 'buriedFar') {
          wy = surfY - 0.22;
          ao = 1.0;
        } else if (mode === 'buriedMid') {
          wy = surfY - 0.12;
          ao = 1.0;
        } else if (mode === 'lip') {
          // Sit flush on chunk surface so zero seam or corner gap can appear
          wy = surfY - 0.005;
          ao = 0.92;
        } else {
          const tTunnel = Math.max(0.0, Math.min(1.0, (s - sIn) / Math.max(1.0, span)));
          const reliefMask = Math.sin(tTunnel * Math.PI);
          const n1 = this._rockNoise.noise2D(s * 0.22 + cave.caveSeed, theta * 2.6);
          const n2 = this._rockNoise.noise2D(s * 0.52 - cave.caveSeed, theta * 5.2) * 0.45;
          const relief = (n1 + n2) * 0.72 * reliefMask * Math.min(1.0, sinT * 1.6);
          // Sink side wall base cleanly beneath floorMesh strictly inside the tunnel (away from mouths)
          const mouthDist = Math.min(s - sIn, sOut - s);
          const wallSink = (iu === 0 || iu === uSegs)
            ? -1.25 * smoothstep(2.0, 5.5, mouthDist)
            : 0.0;
          const surfClearance = 0.14 + 0.35 * reliefMask;
          wy = Math.min(surfY - surfClearance, Math.max(floorY - 1.3, archY + relief)) + wallSink;

          const darkFactor = smoothstep(0.0, 15.0, Math.max(0.0, mouthDist));
          ao = 1.0 - darkFactor * 0.76;
        }

        const idx = is * (uSegs + 1) + iu;
        positions[idx * 3 + 0] = wx;
        positions[idx * 3 + 1] = wy;
        positions[idx * 3 + 2] = wz;

        uvs[idx * 2 + 0] = lin * 2.5;
        uvs[idx * 2 + 1] = is / Math.max(1, totalRings - 1);

        caveFloorAttr[idx] = 2.0;
        caveAOAttr[idx] = ao;
      }
    }

    for (let is = 0; is < totalRings - 1; is++) {
      for (let iu = 0; iu < uSegs; iu++) {
        const a = is * (uSegs + 1) + iu;
        const b = (is + 1) * (uSegs + 1) + iu;
        const c = (is + 1) * (uSegs + 1) + (iu + 1);
        const d = is * (uSegs + 1) + (iu + 1);
        indices.push(a, d, b);
        indices.push(b, d, c);
      }
    }

    const rockGeo = new THREE.BufferGeometry();
    rockGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    rockGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    rockGeo.setAttribute('aLakeData', new THREE.BufferAttribute(lakeData, 2));
    rockGeo.setAttribute('aCaveFloor', new THREE.BufferAttribute(caveFloorAttr, 1));
    rockGeo.setAttribute('aCaveAO', new THREE.BufferAttribute(caveAOAttr, 1));
    rockGeo.setIndex(indices);
    rockGeo.computeVertexNormals();
    rockGeo.computeBoundingBox();
    rockGeo.computeBoundingSphere();

    const rockMesh = new THREE.Mesh(rockGeo, sharedMat);
    rockMesh.castShadow = true;
    rockMesh.receiveShadow = true;
    caveGroup.add(rockMesh);

    // --- 2. Seamless Organic Snow-to-Rock Cave Floor ---
    const fCols = 10;
    const fRows = 22;
    const fTotalLen = (cave.halfLen + 3.5) * 2.0;
    const fStartS = -(cave.halfLen + 3.5);
    const fCount = (fRows + 1) * (fCols + 1);
    const fPos = new Float32Array(fCount * 3);
    const fUvs = new Float32Array(fCount * 2);
    const fLake = new Float32Array(fCount * 2);
    const fCaveFloor = new Float32Array(fCount);
    const fCaveAO = new Float32Array(fCount);
    const fIndices = [];

    for (let is = 0; is <= fRows; is++) {
      const fracS = is / fRows;
      const s = fStartS + fracS * fTotalLen;
      const uCenter = this.getCenterlineU(cave, s);
      const endMargin = cave.halfLen - Math.abs(s);
      const insideWallPad = 0.45 * smoothstep(0.0, 4.0, endMargin);
      const innerHalfW = this.getEffectiveHalfWidth(cave, s) + insideWallPad;
      const insideDepth = endMargin <= 0.0 ? 0.0 : smoothstep(0.0, 14.0, endMargin);
      const ao = 1.0 - insideDepth * 0.62;
      const mouthSnowBlend = 0.05 + 0.95 * smoothstep(-3.0, 2.5, endMargin);

      for (let iu = 0; iu <= fCols; iu++) {
        const fracU = iu / fCols;
        const isOuterEdge = (iu === 0 || iu === fCols);
        const uLocal = isOuterEdge
          ? (iu === 0 ? -(innerHalfW + 1.6) : (innerHalfW + 1.6))
          : ((iu - 1) / (fCols - 2) - 0.5) * 2.0 * innerHalfW;
        const u = uCenter + uLocal;
        const wx = cave.cx + cave.dirX * s + cave.rightX * u;
        const wz = cave.cz + cave.dirZ * s + cave.rightZ * u;

        const edgeRatio = Math.min(1.0, Math.abs(uLocal) / Math.max(1.0, innerHalfW));
        const edgeRockMix = insideDepth > 0.05
          ? smoothstep(0.72, 1.0, edgeRatio) * 0.85 * smoothstep(0.5, 3.0, endMargin)
          : 0.0;

        let wy;
        const caveY = this.getCaveFloorY(cave, s);
        const portalTuck = smoothstep(cave.halfLen - 2.0, cave.halfLen + 0.2, Math.abs(s));
        const innerFloorY = caveY + 0.04 * (1.0 - portalTuck) - 0.02 * portalTuck;
        if (Math.abs(s) > cave.halfLen - 0.6) {
          // Taper exterior apron gently below terrain surface without poking above downhill portal corners
          const surfY = this.getChunkSurfaceY(wx, wz, chunkSize, chunkSegments, heightCache);
          const tMouth = smoothstep(cave.halfLen - 0.6, cave.halfLen + 2.8, Math.abs(s));
          const drift = this._rockNoise.noise2D(s * 0.19, uLocal * 0.35) * 0.10 * (1.0 - tMouth) * (1.0 - portalTuck);
          const targetApronY = Math.min(caveY - 0.10, surfY - 0.08);
          wy = (innerFloorY + drift) * (1.0 - tMouth) + targetApronY * tMouth;
          const sideTuck = smoothstep(cave.halfLen - 0.8, cave.halfLen + 0.4, Math.abs(s));
          if (sideTuck > 0.0) {
            wy = Math.min(wy, surfY - 0.04 * sideTuck);
          }
          if (isOuterEdge) wy = Math.min(wy, surfY - 0.45, caveY - 0.45);
        } else if (isOuterEdge) {
          wy = caveY - 0.65;
        } else {
          const drift = this._rockNoise.noise2D(s * 0.19, uLocal * 0.35) * 0.14 * (1.0 - edgeRatio * 0.5) * (1.0 - portalTuck * 0.85);
          wy = innerFloorY + drift;
        }

        const idx = is * (fCols + 1) + iu;
        fPos[idx * 3 + 0] = wx;
        fPos[idx * 3 + 1] = wy;
        fPos[idx * 3 + 2] = wz;

        fUvs[idx * 2 + 0] = fracU * 2.0;
        fUvs[idx * 2 + 1] = fracS * 6.0;

        fCaveFloor[idx] = Math.min(2.0, mouthSnowBlend + edgeRockMix);
        fCaveAO[idx] = ao;
      }
    }

    for (let is = 0; is < fRows; is++) {
      for (let iu = 0; iu < fCols; iu++) {
        const a = is * (fCols + 1) + iu;
        const b = (is + 1) * (fCols + 1) + iu;
        const c = (is + 1) * (fCols + 1) + (iu + 1);
        const d = is * (fCols + 1) + (iu + 1);
        fIndices.push(a, d, b);
        fIndices.push(b, d, c);
      }
    }

    const floorGeo = new THREE.BufferGeometry();
    floorGeo.setAttribute('position', new THREE.BufferAttribute(fPos, 3));
    floorGeo.setAttribute('uv', new THREE.BufferAttribute(fUvs, 2));
    floorGeo.setAttribute('aLakeData', new THREE.BufferAttribute(fLake, 2));
    floorGeo.setAttribute('aCaveFloor', new THREE.BufferAttribute(fCaveFloor, 1));
    floorGeo.setAttribute('aCaveAO', new THREE.BufferAttribute(fCaveAO, 1));
    floorGeo.setIndex(fIndices);
    floorGeo.computeVertexNormals();
    floorGeo.computeBoundingBox();
    floorGeo.computeBoundingSphere();

    const floorMesh = new THREE.Mesh(floorGeo, sharedMat);
    floorMesh.castShadow = false;
    floorMesh.receiveShadow = true;
    caveGroup.add(floorMesh);

    return caveGroup;
  }
}
