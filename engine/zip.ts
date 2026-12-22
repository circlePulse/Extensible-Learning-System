// Reads a zip file. Sizes and checksums are compared with what the file promises, so a damaged one is noticed.
import { crc32, inflateRawSync } from "node:zlib";

export type ZipEntry = { path: string; content: Buffer };
export class BadZip extends Error {}

export function unzip(zip: Buffer, limits: { files: number; bytes: number }, wanted: (path: string) => boolean): ZipEntry[] {
  // the list of files is at the end, and only a comment can follow it
  let end = zip.length - 22;
  while (end >= 0 && end > zip.length - 22 - 65_536 && !(zip.readUInt32LE(end) === 0x06054b50 && end + 22 + zip.readUInt16LE(end + 20) === zip.length)) end--;
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw new BadZip("This zip file is damaged or incomplete. Its list of files is missing.");
  const count = zip.readUInt16LE(end + 10), entries: ZipEntry[] = [];
  let at = zip.readUInt32LE(end + 16), total = 0;
  if (count === 0xffff || at === 0xffffffff) throw new BadZip("This zip file is too large for a course.");
  try {
    for (let i = 0; i < count; i++) {
      if (zip.readUInt32LE(at) !== 0x02014b50) throw new RangeError();
      const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), crc = zip.readUInt32LE(at + 16), packed = zip.readUInt32LE(at + 20), size = zip.readUInt32LE(at + 24);
      const nameLength = zip.readUInt16LE(at + 28), mode = zip.readUInt32LE(at + 38) >>> 16, header = zip.readUInt32LE(at + 42);
      const path = zip.toString("utf8", at + 46, at + 46 + nameLength);
      at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
      if (path.endsWith("/") || (mode & 0o170000) === 0o120000 || !wanted(path)) continue; // a folder, a link, or not needed
      if (flags & 1) throw new BadZip("This zip file is locked with a password. Unlock it first, or choose the unpacked folder.");
      if (method !== 0 && method !== 8) throw new BadZip(`${path} is packed in a way the app can't read. Unpack the zip file and choose the folder instead.`);
      total += size;
      if (entries.length >= limits.files || total > limits.bytes) throw new BadZip("There is far more in this zip file than a course needs.");
      if (zip.readUInt32LE(header) !== 0x04034b50) throw new RangeError();
      const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28), data = zip.subarray(start, start + packed);
      const content = method ? inflateRawSync(data, { maxOutputLength: size + 1 }) : Buffer.from(data);
      if (content.length !== size || crc32(content) !== crc) throw new BadZip(`This zip file is damaged: ${path} is not as it was packed.`);
      entries.push({ path, content });
    }
  } catch (e) {
    throw e instanceof BadZip ? e : new BadZip("This zip file is damaged. Try to download or copy it again."); // reading past its end, or data that can't be unpacked
  }
  return entries;
}
