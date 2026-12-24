import { decodeXmpPrefix, type XmpFields } from './xmpDecoder';

export interface XmpPacket {
  bytes: Uint8Array<ArrayBuffer>;
  complete: boolean;
}

export type XmpBatch = (XmpPacket | null)[];
export type XmpResults = (XmpFields | null)[];

// Each decoder inflates just one packet at a time. A missing metadata row
// stays distinct from an unreadable packet, even in a sparse batch.
export async function decodeXmpBatch(packets: XmpBatch): Promise<XmpResults> {
  const results: XmpResults = [];
  for (const packet of packets) {
    results.push(packet ? await decodeXmpPrefix(packet.bytes, packet.complete) : null);
  }
  return results;
}
