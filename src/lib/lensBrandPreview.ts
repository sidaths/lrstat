import type { CleanupRules, LensDecision } from '../types/photo';
import { resolveLenses, type LensContext } from './lensReview';

export interface LensBrandInput extends Omit<LensContext, 'brand'> {
  count: number;
  patternIndex: number | null;
}

interface LensBrandEvidence {
  key: string;
  winner: 'alias' | 'pattern' | 'decision' | 'evidence' | 'unknown';
  aliasId?: string;
  patternId?: string;
  pattern?: string;
  fallback?: string;
}

// A brand can change both the inferred model and the chart label. Resolve
// the whole set, preserving each decision's observed body and date scope.
export function projectLensBrands(
  inputs: readonly LensBrandInput[], rules: CleanupRules, decisions: readonly LensDecision[],
) {
  const contexts = inputs.map(({ cameraRaw, lensRaw, model, decisionId, patternIndex }) => {
    // DuckDB and JavaScript can disagree on a pattern. For the SQL path
    // reuse its original rule index, including any preceding disabled rules.
    const pattern = patternIndex === null ? undefined : rules.lensBrand.regexes[patternIndex];
    const alias = rules.lensBrand.aliases.find(a => a.enabled && a.from === model);
    const brand = alias?.to ?? (pattern ? pattern.replacement.trim() || 'Unknown' : null);
    return { cameraRaw, lensRaw, model, decisionId, brand, alias, pattern };
  });
  const resolved = resolveLenses(contexts, rules, decisions);
  return resolved.map(({ model, brand, brandSource, choice, reason, lookup, fallback, usedFallback }, i) => {
    const input = inputs[i];
    const { alias, pattern } = lookup ?? contexts[i];
    const evidence: LensBrandEvidence = {
      key: lookup?.key ?? input.model,
      winner: choice?.brand || choice?.unresolved ? 'decision' : usedFallback ? 'evidence'
        : alias ? 'alias' : pattern ? 'pattern' : 'unknown',
      aliasId: alias?.id, patternId: pattern?.id,
      pattern: pattern && (pattern.replacement.trim() || 'Unknown'), fallback,
    };
    return { input, model, brand, brandSource, reason, choice, evidence };
  });
}

export type LensBrandValue = ReturnType<typeof projectLensBrands>[number] & {
  beforeFormatting: string;
  chartName: string;
};
