import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeXmpPrefix } from '../xmpDecoder';

const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#';
const exif = 'http://ns.adobe.com/exif/1.0/';
const header = `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${rdf}">`;
const footer = '</rdf:RDF></x:xmpmeta>';

function packet(xml: string | Uint8Array, level = 6) {
  const expanded = typeof xml === 'string' ? new TextEncoder().encode(xml) : xml;
  const compressed = deflateSync(expanded, { level });
  // Use an offset view like the BLOB reader can return from WASM memory.
  const bytes = new Uint8Array(compressed.length + 9).subarray(5);
  new DataView(bytes.buffer, bytes.byteOffset).setUint32(0, expanded.byteLength);
  bytes.set(compressed, 4);
  return bytes;
}

function description(attributes: string) {
  return `${header}<rdf:Description xmlns:exif="${exif}" ${attributes}/>${footer}`;
}

const noReadings = {
  xmp_exposure_bias_ev: null,
  xmp_exposure_program: null,
  xmp_metering_mode: null,
  xmp_focal_length_35mm: null,
  xmp_gps_altitude: null,
  xmp_gps_altitude_ref: null,
};

afterEach(() => vi.unstubAllGlobals());

describe('Lightroom XMP prefix', () => {
  it('recovers the six EXIF scalars from the primary description with their raw meanings', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?><?xpacket begin="\uFEFF"?>${description(`
      exif:ExposureBiasValue = '-2/3'
      exif:ExposureProgram="0"
      exif:MeteringMode="255"
      exif:FocalLengthIn35mmFilm="85"
      exif:GPSAltitude="1835/10"
      exif:GPSAltitudeRef="1"
    `)}<?xpacket end="w"?>`;
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({
      xmp_status: 'complete',
      xmp_exposure_bias_ev: -2 / 3,
      xmp_exposure_program: 0,
      xmp_metering_mode: 255,
      xmp_focal_length_35mm: 85,
      xmp_gps_altitude: 183.5,
      xmp_gps_altitude_ref: 1,
    });
  });

  it('preserves zero while leaving absent and out-of-range values unknown', async () => {
    const xml = description(`
      exif:ExposureBiasValue="0/1"
      exif:ExposureProgram="65536"
      exif:MeteringMode="7"
      exif:FocalLengthIn35mmFilm="0"
      exif:GPSAltitude="0.0"
    `);
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({
      ...noReadings,
      xmp_status: 'complete',
      xmp_exposure_bias_ev: 0,
      xmp_gps_altitude: 0,
    });
    const malformedValues = description(`
      exif:ExposureBiasValue="1/0"
      exif:ExposureProgram="0x3"
      exif:MeteringMode="Infinity"
      exif:FocalLengthIn35mmFilm="1.5"
      exif:GPSAltitude="-1/-1"
      exif:GPSAltitudeRef="2"
    `);
    expect(await decodeXmpPrefix(packet(malformedValues), true)).toEqual({
      ...noReadings,
      xmp_status: 'complete',
    });
  });

  it.each([9, 32769])('retains raw exposure program code %i without interpreting it', async code => {
    const xml = description(`exif:ExposureProgram="${code}"`);
    expect((await decodeXmpPrefix(packet(xml), true)).xmp_exposure_program).toBe(code);
  });

  it('uses namespace URI and document scope through unrelated markup and opaque text', async () => {
    const xml = `<!-- <r:Description e:GPSAltitude='9'/> -->
      <r:RDF xmlns:r="${rdf}" xmlns:e="${exif}" xmlns:fake="urn:synthetic">
        <r:Description r:about="" fake:ExposureProgram="7" e:ExposureBiasValue='&#x30;/1'
          fake:Opaque='&lt;r:Description e:GPSAltitude="8" e:ExposureProgram="6"/>'
          xmlns:exif="urn:wrong" exif:ExposureBiasValue="8/1">
          <![CDATA[<r:Description e:GPSAltitude='7'/>]]>
          <fake:Settings><r:Description e:GPSAltitude="6"/></fake:Settings>
        </r:Description>
        <r:Description e:GPSAltitude="5"/>
      </r:RDF>`;
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({
      ...noReadings,
      xmp_status: 'complete',
      xmp_exposure_bias_ev: 0,
    });
  });

  it('rejects duplicate attributes when different named prefixes resolve to the same URI', async () => {
    const xml = description(`xmlns:alias="${exif}" exif:ExposureProgram="3" alias:ExposureProgram="3"`);
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({ ...noReadings, xmp_status: 'invalid' });
  });

  it('keeps unprefixed attributes outside the default namespace', async () => {
    const xml = description(`xmlns="${exif}" ExposureProgram="7" exif:ExposureProgram="3"`);
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({
      ...noReadings, xmp_status: 'complete', xmp_exposure_program: 3,
    });
  });

  it('keeps completed values from a genuine deflate prefix that cuts an opaque attribute', async () => {
    const xml = description(`
      exif:ExposureProgram="3"
      xmlns:opaque="urn:synthetic" opaque:Payload="${'x'.repeat(5000)}"
      exif:GPSAltitude="170/2" exif:GPSAltitudeRef="0"
    `);
    const bytes = packet(xml, 0).subarray(0, 4096);
    expect(await decodeXmpPrefix(bytes, false)).toEqual({
      ...noReadings,
      xmp_status: 'partial',
      xmp_exposure_program: 3,
    });
    expect(await decodeXmpPrefix(bytes, true)).toEqual({ ...noReadings, xmp_status: 'invalid' });
  });

  it('leaves a cut target value and an unresolved namespace unknown', async () => {
    const xml = `${header}<rdf:Description e:ExposureProgram="3" e:GPSAltitude="250/2" xmlns:e="${exif}"/>${footer}`;
    const bytes = packet(xml, 0);
    // Four bytes of length, two zlib header bytes and five for the stored block.
    const cut = 11 + xml.indexOf('250/2') + 3;
    expect(await decodeXmpPrefix(bytes.subarray(0, cut), false)).toEqual({
      ...noReadings,
      xmp_status: 'partial',
    });
  });

  it('retains readings when the next attribute name is cut after its prefix', async () => {
    const xml = description('exif:ExposureProgram="3" exif:GPSAltitude="10/1"');
    const cut = 11 + xml.indexOf('exif:GPSAltitude') + 'exif:'.length;
    expect(await decodeXmpPrefix(packet(xml, 0).subarray(0, cut), false)).toEqual({
      ...noReadings,
      xmp_status: 'partial',
      xmp_exposure_program: 3,
    });
  });

  it('caps the inflated XML while retaining earlier readings', async () => {
    const bytes = packet(description(`exif:ExposureProgram="1"
      xmlns:opaque="urn:synthetic" opaque:Payload="${'x'.repeat(320 << 10)}"
      exif:GPSAltitude="8/1"`));
    expect(bytes.length).toBeLessThan(4096);
    expect(await decodeXmpPrefix(bytes, true)).toEqual({
      ...noReadings,
      xmp_status: 'partial',
      xmp_exposure_program: 1,
    });
  });

  it('reads closed EXIF elements across descriptions of the same subject', async () => {
    const xml = `${header}<rdf:Description rdf:about=""/>
      <rdf:Description rdf:about="" xmlns:e="${exif}" e:MeteringMode="5">
        <e:ExposureBiasValue>-2/3</e:ExposureBiasValue>
        <e:MeteringMode>4</e:MeteringMode>
        <e:ExposureProgram>3</e:ExposureProgram>
        <e:GPSAltitude>125/2</e:GPSAltitude>
      </rdf:Description>
      <rdf:Description rdf:about="other" xmlns:e="${exif}" e:ExposureProgram="2"/>${footer}`;
    const bytes = packet(xml, 0);
    expect(await decodeXmpPrefix(bytes, true)).toEqual({
      ...noReadings, xmp_status: 'complete', xmp_exposure_bias_ev: -2 / 3,
      xmp_exposure_program: 3, xmp_gps_altitude: 62.5,
    });
    const cut = 11 + xml.indexOf('</e:GPSAltitude>') + 4;
    expect(await decodeXmpPrefix(bytes.subarray(0, cut), false)).toEqual({
      ...noReadings, xmp_status: 'partial', xmp_exposure_bias_ev: -2 / 3, xmp_exposure_program: 3,
    });
  });

  it.each([
    `<x:xmpmeta xmlns:x="adobe:ns:meta/"/>`,
    `${header}<rdf:Description xmlns:e="${exif}"><e:GPSAltitude rdf:resource="urn:height"/></rdf:Description>${footer}`,
    `<!DOCTYPE rdf:RDF [<!ENTITY fake "3">]>${description('exif:ExposureProgram="&fake;"')}`,
  ])('isolates unsupported XML layouts', async xml => {
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({ ...noReadings, xmp_status: 'unsupported' });
  });

  it.each([
    `${header}<rdf:Description exif:ExposureProgram="3"/>${footer}`,
    `${header}<rdf:Description xmlns:e="${exif}" e:ExposureProgram='3'/></x:xmpmeta>`,
    description('exif:ExposureProgram=3'),
    description('exif:ExposureProgram="3" exif:ExposureProgram="4"'),
    description(`xmlns:e="${exif}" exif:ExposureProgram="3" e:ExposureProgram="4"`),
    description('exif:ExposureProgram="3" exif:Opaque="<rdf:Description>"'),
    description('exif:ExposureProgram="3" exif:Opaque="&undeclared;"'),
    `${description('exif:ExposureProgram="3"')}<?xml version="1.0"?>`,
    `${description('exif:ExposureProgram="3"')}<? ?>`,
  ])('isolates malformed XML', async xml => {
    expect(await decodeXmpPrefix(packet(xml), true)).toEqual({ ...noReadings, xmp_status: 'invalid' });
  });

  it('isolates malformed compression, length mismatches and invalid UTF-8', async () => {
    const good = packet(description('exif:ExposureProgram="3"'));
    const wrongLength = good.slice();
    wrongLength[3] ^= 1;
    const wrongChecksum = good.slice();
    wrongChecksum[wrongChecksum.length - 1] ^= 1;
    for (const bytes of [new Uint8Array(4), wrongLength, wrongChecksum, packet(Uint8Array.of(0xff))]) {
      expect(await decodeXmpPrefix(bytes, true)).toEqual({ ...noReadings, xmp_status: 'invalid' });
    }
  });

  it('reports an unsupported frame or browser as unsupported', async () => {
    const valid = packet(description('exif:ExposureProgram="3"'));
    const nonZlib = valid.slice();
    nonZlib[4] = 0xff;
    expect(await decodeXmpPrefix(nonZlib, true)).toEqual({ ...noReadings, xmp_status: 'unsupported' });
    vi.stubGlobal('DecompressionStream', undefined);
    expect(await decodeXmpPrefix(valid, true)).toEqual({ ...noReadings, xmp_status: 'unsupported' });
  });
});
