-- The coverage-dedup cron reads the newest ungrouped items that aren't rejected. The
-- older index holds rejected rows too, so the query walked past tens of thousands of
-- them and hit the statement timeout.
create index if not exists idx_coverage_items_ungrouped_open
  on public.coverage_items (publish_date desc)
  where duplicate_group_id is null
    and approval_status in ('auto_approved', 'manually_approved', 'pending_review');
