-- Which platform a chart annotation is about (empty means all of them), and
-- optionally the influencer or outlet behind it, to find their PR coverage.
ALTER TABLE public.chart_annotations
  ADD COLUMN IF NOT EXISTS platform text
    CHECK (platform IS NULL OR platform IN ('Steam', 'PlayStation', 'Xbox', 'Nintendo', 'Epic', 'Other')),
  ADD COLUMN IF NOT EXISTS source_name text
    CHECK (source_name IS NULL OR char_length(source_name) <= 120);
