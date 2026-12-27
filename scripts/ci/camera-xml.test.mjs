import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTagValues } from '../update-camera-db.mjs';

test('camera XML decodes all five predefined entities in tag text', () => {
  const xml = '<model>  A &amp; B &lt;C&gt; &quot;D&quot;&apos;s &amp; E  </model>';
  assert.deepEqual(parseTagValues(xml, 'model'), {
    all: [`A & B <C> "D"'s & E`],
    en: [],
  });
});

test('camera XML decodes each entity once and preserves unsupported references', () => {
  const xml = '<model>&amp;amp; &amp;lt; &amp;gt; &amp;quot; &amp;apos; &amp;amp;lt;'
    + ' &unknown; &#38; &#x26; &AMP; &amp</model>';
  assert.deepEqual(parseTagValues(xml, 'model'), {
    all: ['&amp; &lt; &gt; &quot; &apos; &amp;lt; &unknown; &#38; &#x26; &AMP; &amp'],
    en: [],
  });
});

test('camera XML keeps all names in order and returns decoded English translations', () => {
  const xml = `
    <maker>Example</maker>
    <model> Original &amp; Name </model>
    <model lang="fr">Nom &lt;FR&gt;</model>
    <model lang='en'> English &amp;lt; Name </model>
    <model lang="EN">Second &quot;English&quot; Name</model>
    <model lang="en"> </model>
  `;
  assert.deepEqual(parseTagValues(xml, 'model'), {
    all: ['Original & Name', 'Nom <FR>', 'English &lt; Name', 'Second "English" Name'],
    en: ['English &lt; Name', 'Second "English" Name'],
  });
});
