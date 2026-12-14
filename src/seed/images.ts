import { deflateSync } from 'node:zlib'

/**
 * Plain PNGs for the worst-case seed, made without an image library: a
 * gradient with a circle in the middle, so a photo squashed by the wrong
 * `object-fit` shows as an oval.
 */

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(bytes: Buffer) {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

type RGB = [number, number, number]

export function circlePng(width: number, height: number, from: RGB, to: RGB): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // RGB
  const rows = Buffer.alloc((width * 3 + 1) * height)
  const radius = Math.min(width, height) * 0.35
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    rows[row] = 0
    for (let x = 0; x < width; x++) {
      const t = (x / width + y / height) / 2
      const inCircle = (x - width / 2) ** 2 + (y - height / 2) ** 2 < radius ** 2
      for (let c = 0; c < 3; c++) {
        const value = from[c] + (to[c] - from[c]) * t
        rows[row + 1 + x * 3 + c] = inCircle ? 255 - value * 0.4 : value
      }
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
