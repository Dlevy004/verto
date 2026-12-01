import { uuidv5 } from '../common/ids';
import { COMPANIES, ProjectTemplate, TEMPLATES } from '../scripts/data/templates';

/** Converts a name to lowercase letters and digits only (matching `seed.ts`). */
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Resolved deterministic identifiers and template for one seeded demo project. */
export interface ProjectRef {
  id: string;
  slug: string;
  template: ProjectTemplate;
}

/**
 * Resolves a company short name (e.g. "Acme") to the deterministic demo project of the seed.
 *
 * Important: Must stay in sync with `seed.ts`. If the project `slug` format
 * (`${slugify(short)}-${template.key}`) or the `project:...` / `module:...` UUIDv5
 * namespaces change in `seed.ts`, update this file too.
 */
export function projectRef(short: string): ProjectRef {
  const index = COMPANIES.findIndex(([, s]) => s === short);
  if (index === -1) throw new Error(`Unknown project in the fixtures: ${short}`);
  const template = TEMPLATES[index % TEMPLATES.length];
  const slug = `${slugify(short)}-${template.key}`;
  return { id: uuidv5(`project:${slug}`), slug, template };
}

/** Computes the deterministic UUIDv5 of a module inside a seeded demo project. */
export const moduleId = (ref: ProjectRef, name: string): string =>
  uuidv5(`module:${ref.slug}:${name}`);