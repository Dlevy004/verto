import { uuidv5 } from '../common/ids';
import { COMPANIES, ProjectTemplate, TEMPLATES } from '../scripts/data/templates';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

export interface ProjectRef {
  id: string;
  slug: string;
  template: ProjectTemplate;
}

/** Resolves a company short name (e.g. "Acme") to the deterministic demo project of the seed. */
export function projectRef(short: string): ProjectRef {
  const index = COMPANIES.findIndex(([, s]) => s === short);
  if (index === -1) throw new Error(`Unknown project in the fixtures: ${short}`);
  const template = TEMPLATES[index % TEMPLATES.length];
  const slug = `${slugify(short)}-${template.key}`;
  return { id: uuidv5(`project:${slug}`), slug, template };
}

export const moduleId = (ref: ProjectRef, name: string): string =>
  uuidv5(`module:${ref.slug}:${name}`);