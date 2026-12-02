-- Indexes for the queries that were scanning all of coverage_items and timing
-- out (outage of 2026-11-30, 13:45 to 17:45 UTC).
-- Applied to prod one statement at a time with CONCURRENTLY.

-- Scanner Health panel: counts and "last discovered" by discovered_at
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_coverage_items_discovered_at
  ON public.coverage_items (discovered_at DESC);

-- tavily-scan, google-news-scan, web-scrape: newest URLs for dedup
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_coverage_items_created_at
  ON public.coverage_items (created_at DESC);

-- coverage-dedup: newest ungrouped items, and oldest grouped items
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_coverage_items_ungrouped_publish
  ON public.coverage_items (publish_date DESC) WHERE duplicate_group_id IS NULL;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_coverage_items_grouped_publish
  ON public.coverage_items (publish_date) WHERE duplicate_group_id IS NOT NULL;
