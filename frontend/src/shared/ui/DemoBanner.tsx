// Phase 1 notice, shown on every page: nothing is really sold and no real data belongs here.
export function DemoBanner() {
  return (
    <div
      role="note"
      aria-label="Demo notice"
      data-testid="demo-banner"
      className="bg-amber-100 px-4 py-2 text-center text-sm font-medium text-amber-950"
    >
      Demo / portfolio project · no real purchases · do not enter real data
    </div>
  );
}
