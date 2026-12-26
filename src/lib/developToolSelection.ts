import type { ExplorerViewConfig } from '../types/photo';

type ToolSelection = Pick<ExplorerViewConfig, 'developTool' | 'developTools'>;

export function validDevelopTool(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z_]{0,63}$/.test(value);
}

export function isMaskTool(key: string) {
  return key.startsWith('mask_');
}

export function validDevelopTools(value: unknown): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.every(validDevelopTool)
    && !(value.includes('masking') && value.some(isMaskTool));
}

export function selectedDevelopTools(config: ToolSelection): readonly string[] {
  if (validDevelopTools(config.developTools)) return [...new Set(config.developTools)].sort();
  return validDevelopTool(config.developTool) ? [config.developTool] : [];
}

export function developToolPatch(keys: readonly string[]): ToolSelection {
  return {
    developTool: keys.length === 1 ? keys[0] : undefined,
    developTools: keys.length > 1 ? [...keys] : undefined,
  };
}
