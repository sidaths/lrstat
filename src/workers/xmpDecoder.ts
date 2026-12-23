import { emptyXmp, type NormalizedPhotoRow } from './photoSchema';

export type XmpFields = Omit<Pick<NormalizedPhotoRow, keyof typeof emptyXmp>, 'xmp_status'> & {
  xmp_status: 'complete' | 'partial' | 'invalid' | 'unsupported';
};

export const MAX_PACKET_PREFIX = 4 << 10;
const MAX_XML_PREFIX = 256 << 10;
const MAX_XML_DEPTH = 64;
const RDF = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const EXIF = 'http://ns.adobe.com/exif/1.0/';
const XMP_META = 'adobe:ns:meta/';
const XML = 'http://www.w3.org/XML/1998/namespace';
const XMLNS = 'http://www.w3.org/2000/xmlns/';

function emptyFields(xmp_status: XmpFields['xmp_status']): XmpFields {
  return { ...emptyXmp, xmp_status };
}

function integer(value: string, min: number, max: number): number | null {
  if (!/^[+-]?\d+$/.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number || 0 : null;
}

function rational(value: string, min: number, max: number): number | null {
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) {
    const number = Number(value);
    return number >= min && number <= max ? number || 0 : null;
  }
  const parts = /^([+-]?\d+)\s*\/\s*([+-]?\d+)$/.exec(value);
  if (!parts) return null;
  const numerator = integer(parts[1], min, max);
  const denominator = integer(parts[2], min, max);
  return numerator !== null && denominator ? numerator / denominator || 0 : null;
}

function meteringMode(value: string): number | null {
  const code = integer(value, 0, 255);
  return code !== null && (code <= 6 || code === 255) ? code : null;
}

const properties = new Map<string, [
  Exclude<keyof XmpFields, 'xmp_status'>,
  (value: string) => number | null,
]>([
  ['ExposureBiasValue', ['xmp_exposure_bias_ev', value => rational(value, -(2 ** 31), 2 ** 31 - 1)]],
  // Some cameras write values outside the usual program list. Preserve the
  // unsigned short for provenance without assigning a known mode to it.
  ['ExposureProgram', ['xmp_exposure_program', value => integer(value, 0, 65535)]],
  ['MeteringMode', ['xmp_metering_mode', meteringMode]],
  ['FocalLengthIn35mmFilm', ['xmp_focal_length_35mm', value => integer(value, 1, 65535)]],
  ['GPSAltitude', ['xmp_gps_altitude', value => rational(value, 0, 2 ** 32 - 1)]],
  ['GPSAltitudeRef', ['xmp_gps_altitude_ref', value => integer(value, 0, 1)]],
]);

async function inflatePrefix(
  stream: DecompressionStream,
  compressed: Uint8Array<ArrayBuffer>,
  expected: number,
  complete: boolean,
) {
  const reader = stream.readable.getReader();
  const writer = stream.writable.getWriter();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const chunks: string[] = [];
  let size = 0;
  let atLimit = false;
  let flushingPrefix = false;

  // Drain during the write. Engines that buffer until close report a short
  // stream on flush. Only the bytes they already emitted are usable, and
  // only for a known partial packet. Never forgive a failed full checksum.
  const reading = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(error => {
          if (flushingPrefix && size) return { done: true, value: undefined } as const;
          throw error;
        });
        if (done) return;
        if (size + value.byteLength > expected) throw new Error('XMP length mismatch');
        const retained = value.subarray(0, MAX_XML_PREFIX - size);
        size += retained.byteLength;
        chunks.push(decoder.decode(retained, { stream: true }));
        if (size === MAX_XML_PREFIX && size < expected) {
          atLimit = true;
          await reader.cancel();
          return;
        }
      }
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      throw error;
    }
  })();
  const writing = (async () => {
    await writer.write(compressed);
    if (atLimit) return;
    if (!complete && size) return reader.cancel();
    flushingPrefix = !complete;
    await writer.close();
  })();

  const [read, write] = await Promise.allSettled([reading, writing]);
  reader.releaseLock();
  writer.releaseLock();
  if (read.status === 'rejected') throw read.reason;
  if (write.status === 'rejected' && !atLimit && !(flushingPrefix && size)) throw write.reason;
  const verified = complete && !atLimit;
  if (verified) {
    if (size !== expected) throw new Error('XMP length mismatch');
    chunks.push(decoder.decode());
  }
  return { xml: chunks.join(''), verified };
}

const xmlWhitespace = /^[\t\n\r ]*$/;
const illegalXmlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/;
const xmlDeclaration = /^version\s*=\s*(["'])(1\.[01])\1(?:\s+encoding\s*=\s*(["'])([A-Za-z][\w.-]*)\3)?(?:\s+standalone\s*=\s*(["'])(?:yes|no)\5)?$/;
const specialMarkup = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>']] as const;
const markupStarts = ['<!DOCTYPE', '</', ...specialMarkup.map(([start]) => start)];
// Sticky tokens keep parsing at the current position, including when the
// prefix ends inside a qualified name. The XML scan is synchronous.
const ncName = String.raw`[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{M}\p{Nd}_.\-\u00B7]*`;
const completeQName = new RegExp(`${ncName}(?::${ncName})?`, 'uy');
const partialQName = new RegExp(`${ncName}(?::${ncName}|:$)?`, 'uy');
const spaces = /[\t\n\r ]*/y;
const predefinedEntities = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['quot', '"'], ['apos', "'"],
]);

function expandEntities(value: string): string {
  if (!value.includes('&')) return value;
  return value.replace(/&(?:#(x[\da-fA-F]+|\d+);|([a-z]+);)?/g, (_, number, entity) => {
    if (number) {
      const code = number[0] === 'x' ? Number.parseInt(number.slice(1), 16) : Number(number);
      if (code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
        const char = String.fromCodePoint(code);
        if (!illegalXmlCharacters.test(char)) return char;
      }
    }
    const predefined = predefinedEntities.get(entity);
    if (predefined !== undefined) return predefined;
    throw new Error('Invalid XML entity');
  });
}

type Role = 'meta' | 'rdf' | 'primary' | 'other';
type Namespaces = {
  prefixes: ReadonlyMap<string, string>;
  attributesCanAlias: boolean;
};
const baseNamespaces: Namespaces = { prefixes: new Map([['xml', XML]]), attributesCanAlias: false };
type Frame = {
  name: string;
  namespaces: Namespaces;
  role: Role;
  scalar?: { local: string; start: number };
};

function resolveName(name: string, namespaces: Namespaces, attribute = false) {
  const colon = name.indexOf(':');
  if (colon < 0) return { local: name, namespace: attribute ? '' : namespaces.prefixes.get('') ?? '' };
  return { local: name.slice(colon + 1), namespace: namespaces.prefixes.get(name.slice(0, colon)) };
}

function scopedNamespaces(inherited: Namespaces, attributes: Map<string, string>): Namespaces {
  let scope: Map<string, string> | undefined;
  for (const [name, value] of attributes) {
    if (name !== 'xmlns' && !name.startsWith('xmlns:')) continue;
    const prefix = name === 'xmlns' ? '' : name.slice(6);
    if (prefix === 'xmlns' || value === XMLNS || (prefix === 'xml') !== (value === XML) || (prefix && !value)) {
      throw new Error('Invalid XML namespace');
    }
    (scope ??= new Map(inherited.prefixes)).set(prefix, value);
  }
  if (!scope) return inherited;
  // Distinct qualified attribute names can collide only when two named
  // prefixes share a URI. The default namespace never applies to attributes.
  const uris = new Set<string>();
  for (const [prefix, uri] of scope) {
    if (!prefix) continue;
    if (uris.has(uri)) return { prefixes: scope, attributesCanAlias: true };
    uris.add(uri);
  }
  return { prefixes: scope, attributesCanAlias: false };
}

/** Accept only direct properties of the image subject, never nested Develop state. */
function readDescription(xml: string, complete: boolean): XmpFields {
  if (illegalXmlCharacters.test(xml)) return emptyFields('invalid');
  const fields = emptyFields(complete ? 'complete' : 'partial');
  const frames: Frame[] = [];
  const qname = complete ? completeQName : partialQName;
  const attributes = new Map<string, string>();
  let expandedNames: Set<string> | undefined;
  let position = 0;
  let rootSeen = false;
  let primarySeen = false;
  let primarySubject: string | undefined;
  let layoutSupported = true;
  const seen = new Set<string>();

  function record(local: string, value: string) {
    const property = properties.get(local);
    if (!property) return;
    const [key, parse] = property;
    const number = value.length <= 64 ? parse(value.trim()) : null;
    // Identical repeated properties are harmless. Conflicts stay unknown.
    fields[key] = seen.has(local) && fields[key] !== number ? null : number;
    seen.add(local);
  }

  function skipSpaces() {
    spaces.lastIndex = position;
    spaces.test(xml);
    position = spaces.lastIndex;
  }

  function readName() {
    qname.lastIndex = position;
    if (!qname.test(xml)) throw new Error('Invalid XML name');
    const name = xml.slice(position, qname.lastIndex);
    position = qname.lastIndex;
    return name;
  }

  while (position < xml.length) {
    if (xml[position] !== '<') {
      const nextTag = xml.indexOf('<', position);
      const text = xml.slice(position, nextTag < 0 ? xml.length : nextTag);
      if (!frames.length && !xmlWhitespace.test(text)) return emptyFields('invalid');
      if (text.includes(']]>')) return emptyFields('invalid');
      // The final character reference may itself be truncated.
      expandEntities(nextTag < 0 && !complete ? text.replace(/&[^&;\s]*$/, '') : text);
      if (nextTag < 0) break;
      position = nextTag;
    }

    const nextChar = xml[position + 1];
    if (nextChar === '!' && xml.startsWith('<!DOCTYPE', position)) return emptyFields('unsupported');
    const special = nextChar === '!' || nextChar === '?'
      ? specialMarkup.find(([start]) => xml.startsWith(start, position))
      : undefined;
    if (special) {
      const [start, end] = special;
      const close = xml.indexOf(end, position + start.length);
      if (start === '<![CDATA[' && !frames.length) return emptyFields('invalid');
      if (close < 0) {
        if (complete) return emptyFields('invalid');
        break;
      }
      if (start === '<!--' && xml.indexOf('--', position + start.length) !== close) {
        return emptyFields('invalid');
      }
      if (start === '<?') {
        const beginsDocument = position === 0;
        position += start.length;
        const target = readName();
        if (position !== close && !xmlWhitespace.test(xml[position])) return emptyFields('invalid');
        if (target.toLowerCase() === 'xml') {
          if (!beginsDocument || target !== 'xml') return emptyFields('invalid');
          const declaration = xmlDeclaration.exec(xml.slice(position, close).trim());
          if (!declaration) return emptyFields('invalid');
          if (declaration[2] !== '1.0' || (declaration[4] && declaration[4].toLowerCase() !== 'utf-8')) {
            return emptyFields('unsupported');
          }
        }
      }
      position = close + end.length;
      continue;
    }

    if (!complete && xml.length - position < 9 &&
        markupStarts.some(start => start.startsWith(xml.slice(position)))) break;
    const tagStart = position++;
    if (xml[position] === '/') {
      position++;
      const name = readName();
      skipSpaces();
      if (position === xml.length && !complete) break;
      const frame = frames.pop();
      if (xml[position++] !== '>' || frame?.name !== name) return emptyFields('invalid');
      if (frame.scalar) {
        const value = xml.slice(frame.scalar.start, tagStart);
        if (value.includes('<')) layoutSupported = false;
        else record(frame.scalar.local, expandEntities(value));
      }
      continue;
    }

    const name = readName();
    if (!frames.length && rootSeen) return emptyFields('invalid');
    attributes.clear();
    let end: '>' | '/>' | undefined;
    while (position < xml.length) {
      const beforeSpaces = position;
      skipSpaces();
      if (position === xml.length || (!complete && position + 1 === xml.length && xml[position] === '/')) break;
      if (xml[position] === '>') {
        end = '>';
        break;
      }
      if (xml.startsWith('/>', position)) {
        end = '/>';
        break;
      }
      if (position === beforeSpaces) return emptyFields('invalid');
      const key = readName();
      skipSpaces();
      if (position === xml.length) break;
      if (xml[position++] !== '=') return emptyFields('invalid');
      skipSpaces();
      if (position === xml.length) break;
      const quote = xml[position++];
      if (quote !== '"' && quote !== "'") return emptyFields('invalid');
      const close = xml.indexOf(quote, position);
      const value = xml.slice(position, close < 0 ? xml.length : close);
      if (value.includes('<') || attributes.has(key)) return emptyFields('invalid');
      if (close < 0) break;
      attributes.set(key, expandEntities(value));
      position = close + 1;
    }
    if (!end && complete) return emptyFields('invalid');

    const parent = frames.at(-1);
    const namespaces = scopedNamespaces(parent?.namespaces ?? baseNamespaces, attributes);
    const element = resolveName(name, namespaces);
    if (end && element.namespace === undefined) return emptyFields('invalid');
    let role: Role = 'other';
    if (!parent && element.namespace === XMP_META && element.local === 'xmpmeta') role = 'meta';
    if ((!parent || parent.role === 'meta') && element.namespace === RDF && element.local === 'RDF') role = 'rdf';
    if (parent?.role === 'rdf' && element.namespace === RDF && element.local === 'Description') {
      // Lightroom also writes one sibling description per namespace, each
      // explicitly identifying the same subject with rdf:about="".
      let subject: string | undefined;
      for (const [key, value] of attributes) {
        if (!key.endsWith(':about')) continue;
        if (resolveName(key, namespaces, true).namespace === RDF) subject = value;
      }
      if (!primarySeen || (subject !== undefined && subject === primarySubject)) {
        role = 'primary';
        primarySubject = subject;
        primarySeen = true;
      }
    }
    const scalar = parent?.role === 'primary' && element.namespace === EXIF && properties.has(element.local);

    const names = namespaces.attributesCanAlias ? (expandedNames ??= new Set()) : undefined;
    names?.clear();
    for (const [key, value] of attributes) {
      if (key === 'xmlns' || key.startsWith('xmlns:')) continue;
      const { local, namespace } = resolveName(key, namespaces, true);
      if (namespace === undefined) {
        if (end) return emptyFields('invalid');
        continue;
      }
      if (names) {
        const resolved = `${namespace}\0${local}`;
        if (names.has(resolved)) return emptyFields('invalid');
        names.add(resolved);
      }
      if (role === 'primary' && namespace === EXIF) record(local, value);
      if (scalar && namespace === RDF && (local === 'resource' || local === 'parseType')) layoutSupported = false;
    }

    if (!end) break;
    rootSeen = true;
    position += end.length;
    if (end === '>') {
      const frame: Frame = { name, namespaces, role };
      if (scalar) frame.scalar = { local: element.local, start: position };
      frames.push(frame);
    }
    if (frames.length > MAX_XML_DEPTH) return emptyFields('unsupported');
  }
  if (complete && (!rootSeen || frames.length)) return emptyFields('invalid');
  if (!layoutSupported || (complete && !primarySeen)) return emptyFields('unsupported');
  return fields;
}

export async function decodeXmpPrefix(bytes: Uint8Array<ArrayBuffer>, complete: boolean): Promise<XmpFields> {
  if (bytes.length > MAX_PACKET_PREFIX) return emptyFields('invalid');
  if (bytes.length < 6) return emptyFields(complete ? 'invalid' : 'partial');
  const expected = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0);
  const method = bytes[4], flags = bytes[5];
  if ((method & 15) !== 8 || (method >> 4) > 7) return emptyFields('unsupported');
  if (!expected || ((method << 8) | flags) % 31 !== 0) return emptyFields('invalid');
  if (flags & 32 || typeof DecompressionStream !== 'function') return emptyFields('unsupported');
  let stream: DecompressionStream;
  try {
    stream = new DecompressionStream('deflate');
  } catch {
    return emptyFields('unsupported');
  }
  try {
    const { xml, verified } = await inflatePrefix(stream, bytes.subarray(4), expected, complete);
    return readDescription(xml, verified);
  } catch {
    return emptyFields('invalid');
  }
}
