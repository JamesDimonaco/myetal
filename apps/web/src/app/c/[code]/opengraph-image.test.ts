/**
 * Harm prevented: a collection link pasted into Slack or a group chat shows
 * no preview, because the image crashed while it was being drawn.
 */
import { expect, it, vi } from 'vitest';

import { api } from '@/lib/api';

import Image from './opengraph-image';

vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  api: vi.fn(),
}));

it.each([
  ['with an owner name', 'Ada Lovelace'],
  ['without an owner name', null],
])('draws the preview image %s', async (_label, owner_name) => {
  vi.mocked(api).mockResolvedValue({ name: 'Poster', owner_name, items: [{}] });
  const response = await Image({ params: Promise.resolve({ code: 'abc123' }) });
  const png = Buffer.from(await response.arrayBuffer());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
});
