import type { CleanupRules, FieldCleanupRules } from '../types/photo';

/**
 * Default EXIF and location cleanup rules ported directly from Data/proc_lr_db.py,
 * plus country normalization discovered in ss.lrcat.
 */
export function createDefaultCleanupRules(): CleanupRules {
  return {
    camera: {
      regexes: [
        { id: 'cam-rx-1', pattern: 'NIKON', replacement: 'Nikon', enabled: true },
        { id: 'cam-rx-2', pattern: 'LEICA', replacement: 'Leica', enabled: true },
      ],
      aliases: [
        { id: 'cam-1', from: 'Canon EOS 350D DIGITAL', to: 'Canon EOS 350D', enabled: true },
        { id: 'cam-2', from: 'Canon EOS 400D DIGITAL', to: 'Canon EOS 400D', enabled: true },
        { id: 'cam-3', from: 'DSC-RX100', to: 'Sony RX100', enabled: true },
        { id: 'cam-4', from: 'DSC-RX100M4', to: 'Sony RX100 Mark 4', enabled: true },
        { id: 'cam-5', from: 'DSC-RX1RM2', to: 'Sony RX1R Mark 2', enabled: true },
        { id: 'cam-6', from: 'EOS 60D', to: 'Canon EOS 60D', enabled: true },
        { id: 'cam-7', from: 'FC220', to: 'DJI Mavic Pro', enabled: true },
        { id: 'cam-8', from: 'FC7303', to: 'DJI Mini 2', enabled: true },
        { id: 'cam-9', from: 'FC3582', to: 'DJI Mini 3 Pro', enabled: true },
        { id: 'cam-10', from: 'ILCE-1', to: 'Sony a1', enabled: true },
        { id: 'cam-11', from: 'ILCE-1M2', to: 'Sony a1 Mark 2', enabled: true },
        { id: 'cam-12', from: 'ILCE-5100', to: 'Sony a5100', enabled: true },
        { id: 'cam-13', from: 'ILCE-7CR', to: 'Sony a7CR', enabled: true },
        { id: 'cam-14', from: 'ILCE-7R', to: 'Sony a7R', enabled: true },
        { id: 'cam-15', from: 'ILCE-7RM2', to: 'Sony a7R Mark 2', enabled: true },
        { id: 'cam-16', from: 'ILCE-7RM4', to: 'Sony a7R Mark 4', enabled: true },
        { id: 'cam-17', from: 'ILCE-7RM5', to: 'Sony a7R Mark 5', enabled: true },
        { id: 'cam-18', from: 'ILCE-7RM6', to: 'Sony a7R Mark 6', enabled: true },
        { id: 'cam-19', from: 'Nikon Z6_3', to: 'Nikon Z6 III', enabled: true },
      ],
    },
    lens: {
      regexes: [
        // Strip Hasselblad-style focal length suffix (e.g. "XCD 20-35E@32" -> "XCD 20-35E")
        { id: 'lens-rx-1', pattern: '@\\d+(\\.\\d+)?$', replacement: '', enabled: true },
      ],
      aliases: [
        { id: 'lens-1', from: '10.0-22.0 mm', to: 'EF-S10-22mm f/3.5-4.5 USM', enabled: true },
        { id: 'lens-2', from: '100-400mm F5-6.3 DG DN OS | Contemporary 020', to: '100-400mm F5-6.3 DG DN OS', enabled: true },
        { id: 'lens-3', from: '100.0 mm', to: 'EF100mm f/2.8 Macro USM', enabled: true },
        { id: 'lens-4', from: '100mm F2.8 OSS', to: 'EF100mm f/2.8L IS Macro USM', enabled: true },
        { id: 'lens-5', from: '100mm F2.8', to: 'EF100mm f/2.8 Macro USM', enabled: true },
        { id: 'lens-6', from: '17-40mm F4', to: 'EF17-40mm f/4L USM', enabled: true },
        { id: 'lens-7', from: '17.0-85.0 mm', to: 'EF-S17-85mm f/4-5.6 IS USM', enabled: true },
        { id: 'lens-8', from: '20.7 mm', to: 'DJI Mini 2 (20.7mm f/2.8)', enabled: true },
        { id: 'lens-9', from: '24.0-105.0 mm', to: 'EF24-105mm f/4L IS USM', enabled: true },
        { id: 'lens-10', from: '26.3 mm f/2.2', to: 'DJI Mavic Pro (26.3mm f/2.2)', enabled: true },
        { id: 'lens-11', from: '35.0 mm f/1.4', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-12', from: '35.0 mm f/2.0', to: 'Zeiss Sonnar T* 2/35', enabled: true },
        { id: 'lens-13', from: '35.0 mm', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-14', from: '35mm F1.4 DG HSM Art', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-15', from: '35mm F1.4 G SSM', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-16', from: '35mm F1.4', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-17', from: '35mm F2.0', to: 'Zeiss Sonnar T* 2/35', enabled: true },
        { id: 'lens-18', from: '35mm', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
        { id: 'lens-19', from: '50.0 mm f/1.4', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-20', from: '50mm F1.4 EX DG HSM', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-21', from: '50mm F1.4', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-22', from: '50mm', to: 'Sigma 50/1.4 EX HSM', enabled: true },
        { id: 'lens-23', from: '70-200mm F4 OSS', to: 'FE 70-200mm F4 G OSS', enabled: true },
        { id: 'lens-24', from: '70.0-200.0 mm', to: 'EF70-200mm f/4L USM', enabled: true },
        { id: 'lens-25', from: 'E 21mm F2.8', to: 'Zeiss Loxia 21mm f/2.8', enabled: true },
        { id: 'lens-26', from: 'EF24-105/4L IS USM', to: 'EF24-105mm f/4L IS USM', enabled: true },
        { id: 'lens-27', from: 'Sigma 35/1.4 EX HSM', to: 'Sigma 35mm/1.4 DG HSM Art', enabled: true },
      ],
    },
    country: {
      regexes: [],
      aliases: [
        { id: 'ctry-1', from: 'United States of America', to: 'United States', enabled: true },
        { id: 'ctry-2', from: 'England', to: 'United Kingdom', enabled: true },
      ],
    },
  };
}

/**
 * Pure JS reference implementation matching the DuckDB SQL cleanup pipeline:
 * 1) Apply enabled regexes in order, 2) Match exact alias map.
 */
export function applyFieldCleanup(rawValue: string, rules: FieldCleanupRules): string {
  if (!rawValue) return 'Unknown';
  let value = rawValue.trim();
  if (!value) return 'Unknown';

  for (const rx of rules.regexes) {
    if (!rx.enabled || !rx.pattern) continue;
    try {
      value = value.replace(new RegExp(rx.pattern, 'g'), rx.replacement);
    } catch {
      // Ignore invalid user-entered regex patterns
    }
  }

  for (const alias of rules.aliases) {
    if (alias.enabled && value === alias.from) {
      return alias.to;
    }
  }

  return value || 'Unknown';
}
