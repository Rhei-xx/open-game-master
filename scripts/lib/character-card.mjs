// A small PNG with a character card in it, for the card tests and the browser
// scenario: a flat picture `width` by `height`, and one tEXt chunk for each
// record given ({ chara, ccv3 }), its value the record's JSON in base64. A
// string is written as it stands, for a record that cannot be read.
import { crc32, deflateSync } from "node:zlib";

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

export function cardPng(records, { width = 8, height = 12 } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => [120, 60, 160]).flat())]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      ...Object.entries(records).map(([keyword, record]) =>
        chunk("tEXt", Buffer.from(`${keyword}\0${typeof record === "string" ? record : Buffer.from(JSON.stringify(record)).toString("base64")}`, "latin1")),
      ),
      chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}
