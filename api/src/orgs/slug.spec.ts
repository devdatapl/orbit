import { slugify } from './slug';

describe('slugify', () => {
  it('normalizes accents and punctuation', () => {
    expect(slugify('Müller & Söhne GmbH')).toMatch(/^muller-sohne-gmbh-[0-9a-f]{4}$/);
  });

  it('falls back for names without latin characters', () => {
    expect(slugify('ООО Ромашка')).toMatch(/^org-[0-9a-f]{4}$/);
  });

  it('stays within the column length', () => {
    expect(slugify('x'.repeat(300)).length).toBeLessThanOrEqual(60);
  });
});
