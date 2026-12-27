import assert from 'node:assert/strict';
import test from 'node:test';
import { lensXmlBlocks } from '../lens-xml.mjs';
import { parseTagValues } from '../update-camera-db.mjs';

test('Lensfun metadata excludes lenses and fields inside comments or calibrations', () => {
  const xml = `
    <?xml version="1.0"?>
    <!DOCTYPE lensdatabase SYSTEM "lensfun-database.dtd">
    <lensdatabase>
      <!-- <lens><model>Retired lens</model></lens> -->
      <![CDATA[<lens><model>Example only</model></lens>]]>
      <lens>
        <!-- <mount>Retired mount</mount><focal value="200"/> -->
        <maker>Example &amp; Co</maker>
        <model>Original<!-- catalog note --> name</model>
        <calibration>
          <!-- </calibration> -->
          <lens><model>Calibration lens</model></lens>
          <calibration><focal value="400"/></calibration>
          <aperture min="12"/><mount>Calibration mount</mount>
        </calibration>
        <calibration/>
        <model lang="en">English name</model>
        <mount>Example mount</mount>
        <focal min="30" max="70"/>
        <aperture min="2.8"/>
      </lens>
      <lens><model>Second lens</model><focal>80</focal></lens>
    </lensdatabase>
  `;
  const blocks = [...lensXmlBlocks(xml)];
  assert.equal(blocks.length, 2);
  assert.equal(parseTagValues(blocks[0], 'maker').all[0], 'Example & Co');
  assert.deepEqual(parseTagValues(blocks[0], 'model'), {
    all: ['Original name', 'English name'],
    en: ['English name'],
  });
  assert.deepEqual(parseTagValues(blocks[0], 'mount').all, ['Example mount']);
  assert.deepEqual(blocks[0].match(/<(focal|aperture)[^>]*>/g), [
    '<focal min="30" max="70"/>', '<aperture min="2.8"/>',
  ]);
  assert.equal(parseTagValues(blocks[1], 'model').all[0], 'Second lens');
  assert.equal(parseTagValues(blocks[1], 'focal').all[0], '80');
});

test('skipping comments and calibrations cannot make new tags, attributes or entities', () => {
  const xml = `
    <le<!-- split tag -->ns><model>Split lens name</model></lens>
    <lens<!-- split tag -->><model>Split lens opening</model></lens>
    <<!-- split opening delimiter -->lens><model>Split lens delimiter</model></lens>
    <lens>
      <maker>Before <<!-- note -->!-- after</maker>
      <mo<!-- split tag -->del>Split model name</model>
      <model lang=<!-- split attribute -->"en">Split language attribute</model>
      <mou<calibration></calibration>nt>Split mount name</mount>
      <focal<calibration/> value="200"/>
      <aperture min=<calibration></calibration>"22"/>
      <model>Actual &l<!-- split entity -->t; model</model>
    </lens>
    <lens><model>Split lens closing</model></le<!-- split tag -->ns>
  `;
  const blocks = [...lensXmlBlocks(xml)];
  assert.equal(blocks.length, 1);
  assert.doesNotMatch(blocks[0], /<!--/);
  assert.deepEqual(parseTagValues(blocks[0], 'model'), {
    all: ['Actual &l t; model'],
    en: [],
  });
  assert.doesNotMatch(blocks[0], /<(mount|focal|aperture)\b/);
});

test('inline comments preserve the spelling and spacing of a model name', () => {
  const [block] = lensXmlBlocks('<lens><model>EF<!-- note -->-S 10<!-- a --><!-- b -->mm</model></lens>');
  assert.deepEqual(parseTagValues(block, 'model').all, ['EF-S 10mm']);
});

test('invalid comments, internal declarations and unfinished calibrations abort generation', () => {
  const lens = '<lens><model>Not a record</model></lens>';
  assert.throws(() => [...lensXmlBlocks(lens + '<!-- ' + lens)], /comment/i);
  assert.throws(() => [...lensXmlBlocks('<!-- <!-- nested -->' + lens + '-->')], /comment/i);
  assert.throws(() => [...lensXmlBlocks(`<!DOCTYPE lensdatabase [<!ENTITY data "${lens}">]>`)], /DOCTYPE/);
  assert.throws(() => [...lensXmlBlocks('<lens><calibration></lens>', 'slr.xml')], /slr\.xml: Unterminated calibration/);
});
