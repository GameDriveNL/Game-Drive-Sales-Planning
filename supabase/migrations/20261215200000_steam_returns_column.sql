-- Keep Steam's returned units, so a refund rate can be shown.
--
-- Until now the Steam sync stored only net units (after returns), so gross and net were
-- identical and returns showed as 0 (analytics_data_view / unified_performance_view hard
-- coded chargebacks_returns to 0). Steam sends gross_units_returned on every GetDetailedSales
-- row; the sync now keeps it here.
--
-- ADD COLUMN with a constant default is a metadata only change: instant, and no row is
-- rewritten. Every existing row reads 0 until the sync or the returns backfill fills it, so
-- nothing changes on screen until then.
set local lock_timeout = '3s';
ALTER TABLE public.steam_sales ADD COLUMN IF NOT EXISTS units_returned integer NOT NULL DEFAULT 0;

-- Used by the returns backfill job (steam_returns_backfill). It sets ONLY units_returned on
-- rows that already exist: units, revenue and everything else stay exactly as they are, and
-- no row is ever inserted. Server only.
CREATE OR REPLACE FUNCTION public.apply_steam_returns(p_rows jsonb) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $$
  WITH v AS (
    SELECT * FROM jsonb_to_recordset(p_rows) AS x(
      client_id uuid, sale_date date, app_id text, product_type text,
      country_code text, steam_package_id bigint, units_returned integer)
  ), u AS (
    UPDATE public.steam_sales s
       SET units_returned = v.units_returned
      FROM v
     WHERE s.client_id = v.client_id
       AND s.sale_date = v.sale_date
       AND s.app_id = v.app_id
       AND s.product_type = v.product_type
       AND s.country_code = v.country_code
       AND s.steam_package_id = v.steam_package_id
       AND s.units_returned IS DISTINCT FROM v.units_returned
    RETURNING 1
  )
  SELECT count(*)::integer FROM u
$$;
REVOKE EXECUTE ON FUNCTION public.apply_steam_returns(jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_steam_returns(jsonb) TO service_role;
