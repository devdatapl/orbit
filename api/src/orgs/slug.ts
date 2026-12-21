import { randomBytes } from 'node:crypto';

/** "Müller & Söhne GmbH" -> "muller-sohne-gmbh-3fa2". The suffix avoids collisions. */
export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return `${base || 'org'}-${randomBytes(2).toString('hex')}`;
}
