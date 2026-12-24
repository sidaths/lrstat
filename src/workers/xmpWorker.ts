import { decodeXmpBatch, type XmpBatch } from './xmpBatch';

self.onmessage = async ({ data }: MessageEvent<XmpBatch>) => {
  try {
    self.postMessage(await decodeXmpBatch(data));
  } catch {
    // Let the catalog worker retry this batch locally.
    self.postMessage(null);
  }
};
