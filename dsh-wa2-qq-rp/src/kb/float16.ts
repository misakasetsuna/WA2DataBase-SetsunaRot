/**
 * IEEE 754 binary16 (float16) 解包为 Float32Array，并支持余弦相似度计算。
 * 兼容小端字节序（NumPy / Python struct '<e' 标准存储格式）。
 */
export function float16BitsToFloat32(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exponent = (bits >> 10) & 0x1f;
  const fraction = bits & 0x03ff;

  if (exponent === 0) {
    if (fraction === 0) return sign === -1 ? -0 : 0;
    // Subnormal number: (-1)^s * 2^(-14) * (fraction / 1024)
    return sign * Math.pow(2, -14) * (fraction / 1024);
  }
  if (exponent === 0x1f) {
    return fraction === 0 ? sign * Infinity : Number.NaN;
  }
  // Normal number: (-1)^s * 2^(e-15) * (1 + fraction / 1024)
  return sign * Math.pow(2, exponent - 15) * (1 + fraction / 1024);
}

export function decodeFloat16Blob(blob: Uint8Array): Float32Array {
  const count = Math.floor(blob.byteLength / 2);
  const out = new Float32Array(count);
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  for (let i = 0; i < count; i += 1) {
    const bits = view.getUint16(i * 2, true);
    out[i] = float16BitsToFloat32(bits);
  }
  return out;
}

export function l2Norm(vec: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < vec.length; i += 1) {
    const v = vec[i];
    sum += v * v;
  }
  return Math.sqrt(sum);
}

export function normalizeInPlace(vec: Float32Array): Float32Array {
  const norm = l2Norm(vec);
  if (norm > 0 && Number.isFinite(norm)) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i += 1) {
      vec[i] *= inv;
    }
  }
  return vec;
}

/**
 * 计算两个已 L2 归一化（或任意）向量的余弦相似度。
 */
export function cosineSimilarity(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  assumeUnitVectors = false,
): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  if (assumeUnitVectors) {
    for (let i = 0; i < len; i += 1) {
      dot += a[i] * b[i];
    }
    return dot;
  }
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const av = a[i];
    const bv = b[i];
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}
