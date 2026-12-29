import type { CameraValue } from './cameraPreview';
import type { CountryValue } from './countryPreview';
import type { LensContext, resolveLenses } from './lensReview';

type Terms = ReadonlyMap<string, readonly string[]>;
export interface FilterSearchTerms {
  cameras: Terms;
  cameraBrands: Terms;
  lenses: Terms;
  lensBrands: Terms;
  countries: Terms;
}

// Several spellings can share a filter option. Keep only extra search text,
// keyed by the exact value used for counts, selections and links.
function indexTerms<T>(
  rows: readonly T[], names: (row: T, i: number) => [string, ...(string | null | undefined)[]],
): Terms {
  const groups = new Map<string, Set<string>>();
  rows.forEach((row, i) => {
    const [label, ...terms] = names(row, i);
    const displayed = label.toLowerCase();
    for (const term of terms) {
      const text = term?.trim();
      if (!text || /^unknown$/i.test(text) || displayed.includes(text.toLowerCase())) continue;
      const group = groups.get(label);
      if (group) group.add(text);
      else groups.set(label, new Set([text]));
    }
  });
  return new Map(Array.from(groups, ([label, terms]) => [label, [...terms]]));
}

// Model search already includes its current makers. A rejected identification
// must not make Enter on the former maker include the entire Unknown brand.
function otherBrands(brand: string, ...names: (string | null | undefined)[]) {
  return brand === 'Unknown' ? [] : names.filter(name => name && name !== brand);
}

export type LensSearchContext = LensContext & { key: string; mid: string; brandPattern: string | null };
type LabeledLens = ReturnType<typeof resolveLenses>[number] & { beforeFormatting: string; chartName: string };

// Resolution and labelling preserve context order. One recorded description
// can contribute to different chart names under body or date decisions.
export function indexLensSearchTerms(contexts: readonly LensSearchContext[], labels: readonly LabeledLens[]) {
  const makers = (row: LabeledLens, i: number) => otherBrands(row.brand,
    contexts[i].brandPattern, contexts[i].brand, row.fallback, row.beforeDecision?.brand, row.beforeFormatting,
  );
  return {
    lenses: indexTerms(labels, (row, i) => {
      const { key, mid, model } = contexts[i];
      return [row.chartName, row.lensRaw, key, mid, model, row.beforeDecision?.model, ...makers(row, i)];
    }),
    lensBrands: indexTerms(labels, (row, i) => [row.brand, ...makers(row, i)]),
  };
}

export function indexFilterSearchTerms(
  cameras: readonly CameraValue[] = [],
  countries: readonly Pick<CountryValue, 'raw' | 'key' | 'name'>[] = [],
  lensTerms = indexLensSearchTerms([], []),
): FilterSearchTerms {
  const makers = (row: CameraValue) => otherBrands(row.brand, row.brandPattern, row.databaseBrand);
  return {
    ...lensTerms,
    cameras: indexTerms(cameras, row => {
      const names = [row.raw, row.key, row.databaseName, row.mid, row.name];
      // Sony's database spelling and Greek display spelling omit the
      // keyboard-friendly shorthand (e.g. Sony Alpha 1 → Sony α1 → Sony a1).
      const shorthand = names.map(name => {
        const match = name?.match(/^Sony\s+(?:Alpha\s+|α)(\d.*)$/i);
        return match && 'Sony a' + match[1];
      });
      return [row.name, ...names, ...shorthand, ...makers(row)];
    }),
    // A model match must never select an entire brand on Enter.
    cameraBrands: indexTerms(cameras, row => [row.brand, ...makers(row)]),
    countries: indexTerms(countries, row => [row.name, row.raw, row.key]),
  };
}
