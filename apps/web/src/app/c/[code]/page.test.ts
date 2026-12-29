/**
 * Harm prevented: search results and link previews that say nothing about a
 * collection, or call a GitHub repo a scholarly article.
 */
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

import { api } from '@/lib/api';

import PublicSharePage, { generateMetadata } from './page';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: vi.fn(),
}));
vi.mock('@/lib/openalex', () => ({ lookupManyOpenAccess: async () => new Map() }));
vi.mock('@/lib/github', async (original) => ({
  ...(await original<typeof import('@/lib/github')>()),
  lookupManyRepos: async () => new Map(),
}));

const props = { params: Promise.resolve({ code: 'abc123' }) };

const share = {
  short_code: 'abc123',
  name: 'Poster',
  description: null as string | null,
  owner_name: 'Ada Lovelace' as string | null,
  type: 'collection',
  updated_at: '2026-06-01T00:00:00Z',
  items: [
    { id: '1', kind: 'paper', title: 'Paper A', doi: '10.1000/a', scholar_url: 'https://scholar.google.com/scholar?q=a' },
    { id: '2', kind: 'repo', title: 'ada/engine', url: 'https://github.com/ada/engine' },
    { id: '3', kind: 'link', title: 'Lab site', url: 'https://example.org/' },
    { id: '4', kind: 'pdf', title: 'Handout' },
  ],
};

async function descriptionFor(overrides: Partial<typeof share>) {
  vi.mocked(api).mockResolvedValue({ ...share, ...overrides });
  return (await generateMetadata(props)).description;
}

it("uses the owner's own description when there is one", async () => {
  expect(await descriptionFor({ description: ' My talk. ' })).toBe('My talk.');
});

it('otherwise names the owner and the first three items', async () => {
  expect(await descriptionFor({})).toBe(
    'Shared by Ada Lovelace on MyEtAl: Paper A; ada/engine; Lab site; and 1 more',
  );
  expect(await descriptionFor({ owner_name: null, items: share.items.slice(0, 1) })).toBe(
    'Shared on MyEtAl: Paper A',
  );
  expect(await descriptionFor({ items: [] })).toBe('Shared by Ada Lovelace on MyEtAl');
});

function findJsonLd(node: ReactNode): string | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findJsonLd(child);
      if (found) return found;
    }
    return undefined;
  }
  if (!node || typeof node !== 'object' || !('props' in node)) return undefined;
  const { type, children, dangerouslySetInnerHTML } = node.props as {
    type?: string;
    children?: ReactNode;
    dangerouslySetInnerHTML?: { __html: string };
  };
  if (type === 'application/ld+json') return dangerouslySetInnerHTML?.__html;
  return findJsonLd(children);
}

async function partsFor(items: Partial<(typeof share.items)[number]>[]) {
  vi.mocked(api).mockResolvedValue({ ...share, items });
  return JSON.parse(findJsonLd(await PublicSharePage(props)) ?? '{}').hasPart;
}

it('labels each item in the structured data as what it is', async () => {
  expect(await partsFor(share.items)).toEqual([
    {
      '@type': 'ScholarlyArticle',
      headline: 'Paper A',
      identifier: [{ '@type': 'PropertyValue', propertyID: 'DOI', value: '10.1000/a' }],
      url: 'https://doi.org/10.1000/a',
    },
    {
      '@type': 'SoftwareSourceCode',
      name: 'ada/engine',
      codeRepository: 'https://github.com/ada/engine',
    },
    { '@type': 'CreativeWork', name: 'Lab site', url: 'https://example.org/' },
    { '@type': 'CreativeWork', name: 'Handout' },
  ]);
});

it('links to the paper however the owner typed its DOI', async () => {
  const paper = { id: '1', kind: 'paper', title: 'Paper A', scholar_url: 'https://scholar.google.com/a' };
  const parts = await partsFor([
    { ...paper, doi: 'https://doi.org/10.1038/nature12373' },
    { ...paper, id: '2', doi: 'doi:10.1038/nature12373' },
    { ...paper, id: '3', doi: 'not a doi' },
  ]);

  expect(parts.map((p: { url: string }) => p.url)).toEqual([
    'https://doi.org/10.1038/nature12373',
    'https://doi.org/10.1038/nature12373',
    'https://scholar.google.com/a',
  ]);
});
