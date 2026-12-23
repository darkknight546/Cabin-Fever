// The models as they ship, for tests: without their pictures, so there's nothing left to download or draw.
import fs from 'node:fs';

/** One of them by name, in the binary form the loader also reads. */
export function shipped(name) {
  const gltf = JSON.parse(fs.readFileSync(new URL(`../assets/models/${name}.json`, import.meta.url), 'utf8'));
  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const bin = pad(Buffer.from(gltf.buffers[0].uri.split(',')[1], 'base64'), 0);
  delete gltf.buffers[0].uri;
  delete gltf.images;
  delete gltf.textures;
  gltf.materials = gltf.materials.map(({ name: n }) => ({ name: n }));
  const json = pad(Buffer.from(JSON.stringify(gltf)), 0x20);
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.write(type, 4, 'latin1'); return Buffer.concat([head, data]); };
  const body = Buffer.concat([chunk('JSON', json), chunk('BIN\0', bin)]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1'); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + body.length, 8);
  return new Uint8Array(Buffer.concat([head, body])).buffer;
}
