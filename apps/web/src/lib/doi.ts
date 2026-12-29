const DOI_RE = /10\.\d{4,9}\/\S+/;

/** Permissive bare-DOI extractor — strips "doi:" / "https://doi.org/" wrappers. */
export function extractDoi(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const match = trimmed.match(DOI_RE);
  return match ? match[0].replace(/[/.,;:]+$/, '') : null;
}
