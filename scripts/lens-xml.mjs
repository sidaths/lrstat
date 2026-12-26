const fieldNames = new Set(['maker', 'model', 'mount', 'type', 'cropfactor', 'focal', 'aperture']);
const ignoredMarkup = [['<!--', '-->'], ['<![CDATA[', ']]>'], ['<?', '?>'], ['<!DOCTYPE', '>']];

// Match complete tags at the current position in the original Lensfun file.
const name = '[a-z_][\\w.:-]*';
const space = '[\\t\\n\\r ]';
const attribute = `${name}${space}*=${space}*(?:"[^"<]*"|'[^'<]*')`;
const tag = `<(?:/(${name})${space}*|(${name})(?:${space}+${attribute})*${space}*(/?))>`;

// Read only Lensfun metadata. Removing comments before matching the tags
// could splice otherwise unrelated fragments into a new lens or field.
export function* lensXmlBlocks(xml, filename = 'Lensfun XML') {
  const element = new RegExp(tag, 'iy');
  let position = 0;
  let calibrationDepth = 0;
  let fields;
  let field;

  while ((position = xml.indexOf('<', position)) >= 0) {
    const start = position;
    position++;
    const ignored = ignoredMarkup.find(([opening]) => xml.startsWith(opening, start));
    if (ignored) {
      const [opening, closing] = ignored;
      const content = start + opening.length;
      const end = xml.indexOf(closing, content);
      if (opening === '<!--' && (end < 0 || xml.indexOf('--', content) !== end)) {
        throw new Error(`${filename}: Malformed XML comment`);
      }
      if (end < 0) throw new Error(`${filename}: Unterminated ${opening}`);
      // Lensfun declares an external DTD. Never follow it or read internal declarations.
      if (opening === '<!DOCTYPE' && /[<\[]/.test(xml.slice(content, end))) {
        throw new Error(`${filename}: Unsupported internal DOCTYPE subset`);
      }
      position = end + closing.length;
      if (field && (opening === '<!--' || opening === '<?')) {
        // Preserve ordinary text without joining the halves of an entity.
        const before = xml.slice(field.start, start);
        field.parts.push(before);
        if (/&[#\w]*$/.test(before)) field.parts.push(' ');
        field.start = position;
      } else {
        field = undefined;
      }
      continue;
    }

    element.lastIndex = start;
    const match = element.exec(xml);
    if (!match) {
      field = undefined;
      continue;
    }
    position = element.lastIndex;
    const [markup, closing, opening, selfClosing] = match;
    const elementName = (closing ?? opening).toLowerCase();
    if (field && closing && elementName === field.name) {
      field.parts.push(xml.slice(field.start, position));
      fields.push(field.parts.join(''));
    }
    field = undefined;

    if (elementName === 'calibration') {
      if (closing) calibrationDepth = Math.max(0, calibrationDepth - 1);
      else if (!selfClosing) calibrationDepth++;
      continue;
    }
    if (calibrationDepth) continue;

    if (elementName === 'lens') {
      if (closing && fields) yield fields.join('\n');
      fields = closing || selfClosing ? undefined : [];
    } else if (fields && !closing && fieldNames.has(elementName)) {
      if (!selfClosing) field = { name: elementName, start, parts: [] };
      else if (elementName === 'focal' || elementName === 'aperture') fields.push(markup);
    }
  }
  if (calibrationDepth) throw new Error(`${filename}: Unterminated calibration`);
}
