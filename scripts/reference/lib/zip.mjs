// Minimal ZIP reader for fueleconomy.gov's vehicles.csv.zip / emissions.csv.zip
// (one deflated entry each). Node has inflate but no ZIP container reader, and
// no new dependency is taken for it.
import { inflateRawSync } from "node:zlib";

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** @returns {{ name: string, data: Buffer }[]} */
export function unzipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip_no_end_of_central_directory");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== CENTRAL) throw new Error("zip_bad_central_entry");
    const method = buf.readUInt16LE(p + 10);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localAt = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (buf.readUInt32LE(localAt) !== LOCAL) throw new Error("zip_bad_local_header");
    const start = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    const raw = buf.subarray(start, start + compressed);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw) : null;
    if (!data) throw new Error(`zip_unsupported_method:${method}`);
    if (data.length !== size) throw new Error(`zip_size_mismatch:${name}`);
    out.push({ name, data });
  }
  return out;
}

/** The text of a source that may be a .csv or a single-CSV .zip. */
export function sourceText(buf) {
  if (buf.length >= 4 && buf.readUInt32LE(0) === LOCAL) {
    const csv = unzipEntries(buf).filter((e) => /\.csv$/i.test(e.name));
    if (csv.length !== 1) throw new Error(`zip_expected_one_csv:${csv.length}`);
    return csv[0].data.toString("utf8");
  }
  return buf.toString("utf8");
}
