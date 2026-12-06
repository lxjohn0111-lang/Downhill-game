// Faceted geometry builder: merges primitives into one non-indexed buffer with
// per-face colors (with subtle jitter) for a hand-crafted, painterly look.
import * as THREE from 'three';
import { hash3f } from '../core/math.js';

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _n = new THREE.Vector3();
const _col = new THREE.Color();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function colorOf(c) {
  return c instanceof THREE.Color ? c : _col.set(c).clone();
}

export class GeoBuilder {
  constructor(seed = 1) {
    this.pos = [];
    this.col = [];
    this.seed = seed;
    this.jitter = 0.06; // face color jitter
  }

  get triCount() {
    return this.pos.length / 9;
  }

  pushTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b) {
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    const j = this.jitter;
    let k = 1;
    if (j > 0) {
      const h = hash3f(ax + bx + cx + this.seed * 0.37, ay + by + cy, az + bz + cz);
      k = 1 + (h - 0.5) * 2 * j;
    }
    const rr = r * k, gg = g * k, bb = b * k;
    this.col.push(rr, gg, bb, rr, gg, bb, rr, gg, bb);
  }

  tri(a, b, c, color) {
    const cc = colorOf(color);
    this.pushTri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], cc.r, cc.g, cc.b);
  }

  quad(a, b, c, d, color) {
    this.tri(a, b, c, color);
    this.tri(a, c, d, color);
  }

  /**
   * Add a three.js geometry, transformed by matrix, colored by `color` which can
   * be a color or fn(faceCenter: Vector3, faceNormal: Vector3) -> color.
   * opts.displace(fn(v: Vector3)) mutates vertex positions (in local space) before transform.
   */
  add(geom, matrix, color, opts = {}) {
    let g = geom.index ? geom.toNonIndexed() : geom.clone();
    const p = g.attributes.position;
    if (opts.displace) {
      for (let i = 0; i < p.count; i++) {
        _v.fromBufferAttribute(p, i);
        opts.displace(_v);
        p.setXYZ(i, _v.x, _v.y, _v.z);
      }
    }
    if (matrix) g.applyMatrix4(matrix);
    const arr = p.array;
    const isFn = typeof color === 'function';
    const base = isFn ? null : colorOf(color);
    for (let i = 0; i < p.count; i += 3) {
      _a.fromArray(arr, i * 3);
      _b.fromArray(arr, i * 3 + 3);
      _c.fromArray(arr, i * 3 + 6);
      let cc = base;
      if (isFn) {
        _v.copy(_a).add(_b).add(_c).multiplyScalar(1 / 3);
        _n.subVectors(_c, _b).cross(_a.clone().sub(_b)).normalize();
        cc = colorOf(color(_v, _n));
      }
      if (opts.flip) this.pushTri(_a.x, _a.y, _a.z, _c.x, _c.y, _c.z, _b.x, _b.y, _b.z, cc.r, cc.g, cc.b);
      else this.pushTri(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, _c.x, _c.y, _c.z, cc.r, cc.g, cc.b);
    }
    g.dispose();
    return this;
  }

  // Cylinder/cone between two points.
  tube(p0, p1, r0, r1, color, sides = 6, opts = {}) {
    const a = p0 instanceof THREE.Vector3 ? p0 : new THREE.Vector3(...p0);
    const b = p1 instanceof THREE.Vector3 ? p1 : new THREE.Vector3(...p1);
    const dir = _v.subVectors(b, a);
    const len = dir.length();
    if (len < 1e-5) return this;
    const geo = new THREE.CylinderGeometry(r1, r0, len, sides, opts.seg || 1, !!opts.open);
    if (opts.rotY) geo.rotateY(opts.rotY);
    dir.normalize();
    _q.setFromUnitVectors(UP, dir);
    const mid = a.clone().add(b).multiplyScalar(0.5);
    _m.compose(mid, _q, _s.set(opts.sx || 1, 1, opts.sz || 1));
    this.add(geo, _m, color, opts);
    geo.dispose();
    return this;
  }

  box(center, size, color, rot = null, opts = {}) {
    const geo = new THREE.BoxGeometry(size[0], size[1], size[2], opts.segs || 1, opts.segs || 1, opts.segs || 1);
    _m.compose(
      new THREE.Vector3(...center),
      rot ? new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], rot[3] || 'XYZ')) : _q.identity(),
      _s.set(1, 1, 1)
    );
    this.add(geo, _m, color, opts);
    geo.dispose();
    return this;
  }

  ico(center, radius, color, detail = 0, scale = [1, 1, 1], opts = {}) {
    const geo = new THREE.IcosahedronGeometry(radius, detail);
    _m.compose(
      new THREE.Vector3(...center),
      opts.rot ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...opts.rot)) : _q.identity(),
      _s.set(scale[0], scale[1], scale[2])
    );
    this.add(geo, _m, color, opts);
    geo.dispose();
    return this;
  }

  sphere(center, radius, color, ws = 8, hs = 6, scale = [1, 1, 1], opts = {}) {
    const geo = new THREE.SphereGeometry(radius, ws, hs, opts.phiStart || 0, opts.phiLen || Math.PI * 2, opts.thetaStart || 0, opts.thetaLen || Math.PI);
    _m.compose(
      new THREE.Vector3(...center),
      opts.rot ? new THREE.Quaternion().setFromEuler(new THREE.Euler(...opts.rot)) : _q.identity(),
      _s.set(scale[0], scale[1], scale[2])
    );
    this.add(geo, _m, color, opts);
    geo.dispose();
    return this;
  }

  // Merge another builder's triangles with a transform.
  merge(other, matrix) {
    const p = other.pos;
    for (let i = 0; i < p.length; i += 3) {
      _v.set(p[i], p[i + 1], p[i + 2]);
      if (matrix) _v.applyMatrix4(matrix);
      this.pos.push(_v.x, _v.y, _v.z);
    }
    for (let i = 0; i < other.col.length; i++) this.col.push(other.col[i]);
    return this;
  }

  build(computeNormals = true) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (computeNormals) g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

// Deterministic organic jitter for displace callbacks.
export function jitterFn(amount, seed = 0, yScale = 1) {
  return (v) => {
    const h1 = hash3f(v.x * 13.1 + seed, v.y * 7.3, v.z * 11.7) - 0.5;
    const h2 = hash3f(v.x * 5.7, v.y * 17.9 + seed, v.z * 3.3) - 0.5;
    const h3 = hash3f(v.x * 9.1, v.y * 2.9, v.z * 19.3 + seed) - 0.5;
    v.x += h1 * amount;
    v.y += h2 * amount * yScale;
    v.z += h3 * amount;
  };
}

export function shade(color, k) {
  const c = colorOf(color).clone();
  c.r *= k;
  c.g *= k;
  c.b *= k;
  return c;
}
export function mixc(c1, c2, t) {
  return colorOf(c1).clone().lerp(colorOf(c2), t);
}
