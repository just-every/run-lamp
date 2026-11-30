export function pngSize(bytes: ArrayBuffer) {
  if (bytes.byteLength < 33) return null;
  const data = new DataView(bytes);
  if (data.getUint32(0) !== 0x89504e47 || data.getUint32(4) !== 0x0d0a1a0a ||
      data.getUint32(8) !== 13 || data.getUint32(12) !== 0x49484452) return null;
  const width = data.getUint32(16);
  const height = data.getUint32(20);
  return width && height ? { width, height } : null;
}
