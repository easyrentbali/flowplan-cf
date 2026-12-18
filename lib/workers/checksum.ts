import { createHash } from 'node:crypto';

// Canonical cross-runtime content checksum: numeric values are IEEE754
// big-endian doubles, text is UTF8, and BLOBs keep their exact bytes.
// Length framing prevents two adjacent values from sharing an encoding.
export function rowChecksum() {
  const hash = createHash('sha256');
  return {
    add(values: any[]) {
      hash.update('R' + values.length + ':');
      for (const value of values) {
        if (value === null) { hash.update('N;');continue; }
        let type: string, bytes: Buffer;
        if (typeof value === 'number') {
          if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value)) throw Error('Unrepresentable native numeric value');
          type = 'D';bytes = Buffer.alloc(8);bytes.writeDoubleBE(value);
        } else if (typeof value === 'string') { type = 'S';bytes = Buffer.from(value); }
        else if (value instanceof ArrayBuffer || value instanceof Uint8Array) { type = 'B';bytes = Buffer.from(value instanceof ArrayBuffer ? new Uint8Array(value) : value); }
        else throw Error('Unrecognized native value type');
        hash.update(type + bytes.length + ':');hash.update(bytes);hash.update(';');
      }
    },
    finish: () => hash.digest('hex'),
  };
}
