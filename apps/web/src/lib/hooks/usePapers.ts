'use client';

/**
 * Hooks for /papers/lookup (Crossref DOI) and /papers/search (OpenAlex).
 * Both gate themselves on a "meaningful" input — DOI lookup waits until the
 * input parses to a DOI shape; search waits until the user has typed at
 * least 3 characters — so React Query never fires a request the user clearly
 * isn't asking for. The screen layer handles the 300ms debounce upstream.
 *
 * Mirrors apps/mobile/hooks/usePapers.ts.
 */

import { useQuery } from '@tanstack/react-query';

import { clientApi } from '@/lib/client-api';
import { extractDoi } from '@/lib/doi';
import type { Paper, PaperSearchResponse } from '@/types/paper';

export function useLookupPaper(identifier: string) {
  const doi = extractDoi(identifier);
  return useQuery({
    queryKey: ['papers', 'lookup', doi ?? ''],
    queryFn: () =>
      clientApi<Paper>('/papers/lookup', {
        method: 'POST',
        json: { identifier: doi },
      }),
    enabled: Boolean(doi),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useSearchPapers(query: string) {
  const trimmed = query.trim();
  const enabled = trimmed.length >= 3;
  return useQuery({
    queryKey: ['papers', 'search', trimmed.toLowerCase()],
    queryFn: () =>
      clientApi<PaperSearchResponse>(
        `/papers/search?q=${encodeURIComponent(trimmed)}&limit=10`,
      ),
    enabled,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}
