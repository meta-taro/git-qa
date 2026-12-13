import { deflateSync, inflateSync } from 'node:zlib';

/**
 * **PNG の枠を黒く塗る**（2026-12-13・伏せる）。
 *
 * 外の道具（cwebp・ffmpeg）が無い機械でも、**塗れないから伏せずに残す**は許されない。
 * だから塗る所は道具に頼らず自前で持つ。読むのは PNG だけ ——
 * `screencap`（Android）・CDP（ブラウザ）・WDA（iPhone）・`screencapture`（Mac）が出す形。
 *
 * 8 ビット・飛び越し無しの PNG だけ。それ以外は**塗れない、と言って断る**
 * （黙って塗らずに返すと、伏せたつもりの絵が残る）。
 */

import type { Box } from '../adapter/types.js';

export type { Box };

/** PNG の色の種類（IHDR の colorType）。 */
export type PngColorType = 0 | 2 | 4 | 6;

export interface PngImage {
  readonly width: number;
  readonly height: number;
  readonly colorType: PngColorType;
  /** 行ごとのフィルタを外した、1 画素 = channels バイトの並び。 */
  readonly pixels: Uint8Array;
}

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const CHANNELS: Record<PngColorType, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

export function decodePng(bytes: Uint8Array): PngImage {
  if (bytes.byteLength < 8 || SIGNATURE.some((b, i) => bytes[i] !== b)) {
    throw new Error('PNG ではない（印が違う）');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let header: { width: number; height: number; colorType: PngColorType } | undefined;
  const data: Uint8Array[] = [];

  while (offset + 8 <= bytes.byteLength) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      const bitDepth = body[8];
      const colorType = body[9];
      const interlace = body[12];
      if (bitDepth !== 8)
        throw new Error(`塗れない PNG（${String(bitDepth)} ビット。8 ビットだけ）`);
      if (colorType === 3) throw new Error('塗れない PNG（パレット色）');
      if (colorType !== 0 && colorType !== 2 && colorType !== 4 && colorType !== 6) {
        throw new Error(`塗れない PNG（色の種類 ${String(colorType)}）`);
      }
      if (interlace !== 0) throw new Error('塗れない PNG（飛び越し・interlace）');
      header = {
        width: view.getUint32(offset + 8),
        height: view.getUint32(offset + 12),
        colorType,
      };
    } else if (type === 'IDAT') {
      data.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (header === undefined) throw new Error('PNG ではない（IHDR が無い）');

  const channels = CHANNELS[header.colorType];
  const stride = header.width * channels;
  const raw = inflateSync(Buffer.concat(data.map((d) => Buffer.from(d))));
  if (raw.byteLength < (stride + 1) * header.height) throw new Error('PNG が途中で切れている');

  const pixels = new Uint8Array(stride * header.height);
  for (let y = 0; y < header.height; y += 1) {
    const filter = raw[y * (stride + 1)] ?? 0;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    const above = y === 0 ? undefined : pixels.subarray((y - 1) * stride, y * stride);
    unfilter(filter, line, out, above, channels);
  }
  return { ...header, pixels };
}

/** PNG のフィルタ（0 無し・1 左・2 上・3 平均・4 Paeth）を外す。 */
function unfilter(
  filter: number,
  line: Uint8Array,
  out: Uint8Array,
  above: Uint8Array | undefined,
  bpp: number,
): void {
  for (let i = 0; i < line.byteLength; i += 1) {
    const a = i >= bpp ? (out[i - bpp] ?? 0) : 0;
    const b = above?.[i] ?? 0;
    const c = above !== undefined && i >= bpp ? (above[i - bpp] ?? 0) : 0;
    let pred: number;
    switch (filter) {
      case 0:
        pred = 0;
        break;
      case 1:
        pred = a;
        break;
      case 2:
        pred = b;
        break;
      case 3:
        pred = (a + b) >> 1;
        break;
      case 4:
        pred = paeth(a, b, c);
        break;
      default:
        throw new Error(`塗れない PNG（知らないフィルタ ${String(filter)}）`);
    }
    out[i] = ((line[i] ?? 0) + pred) & 0xff;
  }
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function encodePng(image: PngImage): Uint8Array {
  const channels = CHANNELS[image.colorType];
  const stride = image.width * channels;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y += 1) {
    raw[y * (stride + 1)] = 0; // フィルタ無し。小ささより、読み書きの単純さを取る
    raw.set(image.pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(image.width, 0);
  ihdr.writeUInt32BE(image.height, 4);
  ihdr[8] = 8;
  ihdr[9] = image.colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(SIGNATURE),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

function chunk(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.byteLength, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, crc]);
}

const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = (CRC_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * 枠の中を黒（不透明）で塗った PNG を返す。
 *
 * 小数の枠は**外側へ広げる**（CSS 画素を端末の画素に換算すると小数になる）。
 * 内側へ丸めると、縁の 1 画素に値の縞が残る。
 */
export function paintBoxes(png: Uint8Array, boxes: readonly Box[]): Uint8Array {
  if (boxes.length === 0) return png;
  const image = decodePng(png);
  const channels = CHANNELS[image.colorType];
  const black =
    channels === 4
      ? [0, 0, 0, 255]
      : channels === 2
        ? [0, 255]
        : new Array<number>(channels).fill(0);

  for (const box of boxes) {
    const left = Math.max(0, Math.floor(box.x));
    const top = Math.max(0, Math.floor(box.y));
    const right = Math.min(image.width, Math.ceil(box.x + box.width));
    const bottom = Math.min(image.height, Math.ceil(box.y + box.height));
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        image.pixels.set(black, (y * image.width + x) * channels);
      }
    }
  }
  return encodePng(image);
}
