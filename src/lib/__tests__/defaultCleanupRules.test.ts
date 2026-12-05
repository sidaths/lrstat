import { describe, it, expect } from 'vitest';
import { applyFieldCleanup, createDefaultCleanupRules } from '../defaultCleanupRules';

describe('defaultCleanupRules', () => {
  const rules = createDefaultCleanupRules();

  it('normalizes camera names from proc_lr_db.py rules', () => {
    expect(applyFieldCleanup('ILCE-1M2', rules.camera)).toBe('Sony a1 Mark 2');
    expect(applyFieldCleanup('FC7303', rules.camera)).toBe('DJI Mini 2');
    expect(applyFieldCleanup('NIKON Z6_3', rules.camera)).toBe('Nikon Z6 III');
    expect(applyFieldCleanup('LEICA Q3', rules.camera)).toBe('Leica Q3');
    expect(applyFieldCleanup('Canon EOS 350D DIGITAL', rules.camera)).toBe('Canon EOS 350D');
  });

  it('strips Hasselblad focal length suffix before matching lens aliases', () => {
    expect(applyFieldCleanup('XCD 20-35E@32', rules.lens)).toBe('XCD 20-35E');
    expect(applyFieldCleanup('24.0-105.0 mm', rules.lens)).toBe('EF24-105mm f/4L IS USM');
    expect(applyFieldCleanup('35mm', rules.lens)).toBe('Sigma 35mm/1.4 DG HSM Art');
    expect(applyFieldCleanup('E 21mm F2.8', rules.lens)).toBe('Zeiss Loxia 21mm f/2.8');
  });

  it('normalizes country aliases', () => {
    expect(applyFieldCleanup('United States of America', rules.country)).toBe('United States');
    expect(applyFieldCleanup('England', rules.country)).toBe('United Kingdom');
    expect(applyFieldCleanup('', rules.country)).toBe('Unknown');
  });
});
