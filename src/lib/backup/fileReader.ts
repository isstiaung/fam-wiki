import fs from 'node:fs/promises'

import { Reader } from '@zip.js/zip.js/index-native.js'

/**
 * A zip on disk, read a range at a time (Node only). `fs.openAsBlob()` would
 * be simpler, but Node reports the size of a file over 4 GB modulo 2^32, so
 * zip.js can't find the end of a big backup through it.
 */
export class FileReader extends Reader<string> {
  private handle?: fs.FileHandle

  constructor(private readonly path: string) {
    super(path)
  }

  async init() {
    this.handle = await fs.open(this.path, 'r')
    this.size = (await this.handle.stat()).size
  }

  async readUint8Array(index: number, length: number) {
    const bytes = new Uint8Array(length)
    const { bytesRead } = await this.handle!.read(bytes, 0, length, index)
    return bytes.subarray(0, bytesRead)
  }

  async close() {
    await this.handle?.close()
  }
}
