// Git's name for a file's bytes, worked out here so that a push sends only what GitHub lacks and a
// pull can check that every blob it read is the one its commit names.
import { createHash } from 'node:crypto';

/** The blob id `git hash-object` gives these bytes: SHA-1 of "blob <length>\0" and the bytes. */
export function blobSha(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}
