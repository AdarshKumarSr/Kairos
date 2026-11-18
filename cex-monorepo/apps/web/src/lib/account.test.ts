import { describe, it, expect } from 'vitest';
import { THEME_OPTIONS } from '../stores/useTheme';

describe('Settings & Theme configuration', () => {
  it('includes all 4 supported themes', () => {
    const themeIds = THEME_OPTIONS.map((t) => t.id);
    expect(themeIds).toContain('night');
    expect(themeIds).toContain('paper');
    expect(themeIds).toContain('mist');
    expect(themeIds).toContain('dusk');
    expect(themeIds.length).toBe(4);
  });

  it('each theme option has valid labels and hex colors', () => {
    for (const opt of THEME_OPTIONS) {
      expect(opt.label).toBeTruthy();
      expect(opt.bg).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(opt.ac).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  });
});
