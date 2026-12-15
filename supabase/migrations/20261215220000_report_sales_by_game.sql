-- Sales for one game in the client report.
--
-- The report summary ignored the chosen game (get_sales_report_summary has no game
-- argument) and Data Tables compared the game's name with a product's name, which
-- dropped every DLC and edition. Feedback card GD-128.
--
-- Steam sends the parent game's app id with every package, DLC, edition and
-- soundtrack, so a game's products are the app_names seen under games.steam_app_id.
-- app_id is not in the covering index, so this reads the names with an index only
-- scan and looks up the app id from one row per name. Filtering steam_sales by
-- app_id directly times out for the largest client.

CREATE OR REPLACE FUNCTION public.get_game_product_names(
  p_client_id uuid,
  p_game_id uuid,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL
)
RETURNS text[]
LANGUAGE plpgsql
STABLE
SET statement_timeout = '30s'
AS $$
DECLARE
  v_name text;
  v_app text;
  v_shared boolean := false;
  v_steam text[] := '{}';
  v_other text[] := '{}';
BEGIN
  SELECT lower(name), nullif(steam_app_id, '') INTO v_name, v_app
  FROM games WHERE id = p_game_id AND client_id = p_client_id;
  IF NOT FOUND THEN
    RETURN '{}';
  END IF;

  IF v_app IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM games
      WHERE client_id = p_client_id AND id <> p_game_id AND steam_app_id = v_app
    ) INTO v_shared;
  END IF;

  WITH names AS MATERIALIZED (
    SELECT app_name, max(sale_date) AS d
    FROM steam_sales
    WHERE client_id = p_client_id
      AND (p_date_from IS NULL OR sale_date >= p_date_from)
      AND (p_date_to IS NULL OR sale_date <= p_date_to)
    GROUP BY app_name
  )
  SELECT coalesce(array_agg(n.app_name), '{}') INTO v_steam
  FROM names n
  WHERE CASE
    WHEN v_app IS NOT NULL THEN
      (SELECT s.app_id FROM steam_sales s
        WHERE s.client_id = p_client_id AND s.sale_date = n.d AND s.app_name = n.app_name
        LIMIT 1) = v_app
    ELSE
      lower(n.app_name) = v_name
      OR starts_with(lower(n.app_name), v_name || ' -')
      OR starts_with(lower(n.app_name), v_name || ':')
  END;

  -- Two games saved with the same Steam id: only the one the app is named after
  -- may claim its sales, otherwise the other would be shown someone else's revenue.
  IF v_shared AND NOT v_name = ANY (SELECT lower(x) FROM unnest(v_steam) x) THEN
    v_steam := '{}';
  END IF;

  -- PlayStation and other imported rows have no Steam id, so they match by link or name
  SELECT coalesce(array_agg(DISTINCT pm.product_name), '{}') INTO v_other
  FROM performance_metrics pm
  WHERE pm.client_id = p_client_id
    AND (p_date_from IS NULL OR pm.date >= p_date_from)
    AND (p_date_to IS NULL OR pm.date <= p_date_to)
    AND pm.product_name IS NOT NULL
    AND (
      pm.game_id = p_game_id
      OR lower(pm.product_name) = v_name
      OR lower(pm.product_name) = ANY (SELECT lower(x) FROM unnest(v_steam) x)
    );

  RETURN ARRAY(SELECT DISTINCT x FROM unnest(v_steam || v_other) x);
END;
$$;

-- The same two report queries, limited to a list of products. Built from the live
-- definitions so the sums stay identical to the All Games report.
DO $mig$
DECLARE
  d text;
  cond constant text := 'AND (p_date_to IS NULL OR date <= p_date_to)';
BEGIN
  d := pg_get_functiondef('public.get_sales_report_summary(uuid,date,date)'::regprocedure);
  d := replace(d, 'public.get_sales_report_summary(p_client_id uuid,',
                  'public.get_sales_report_summary_for_products(p_product_names text[], p_client_id uuid,');
  d := replace(d, cond, cond || ' AND product_name = ANY(p_product_names)');
  IF position('summary_for_products' in d) = 0 OR position('ANY(p_product_names)' in d) = 0 THEN
    RAISE EXCEPTION 'get_sales_report_summary no longer matches the expected definition';
  END IF;
  EXECUTE d;

  d := pg_get_functiondef('public.get_sales_data_table(uuid,date,date,text,text,text,text)'::regprocedure);
  d := replace(d, 'public.get_sales_data_table(p_client_id uuid,',
                  'public.get_sales_data_table_for_products(p_product_names text[], p_client_id uuid,');
  d := replace(d, cond, cond || ' AND product_name = ANY(p_product_names)');
  IF position('table_for_products' in d) = 0 OR position('ANY(p_product_names)' in d) = 0 THEN
    RAISE EXCEPTION 'get_sales_data_table no longer matches the expected definition';
  END IF;
  EXECUTE d;
END;
$mig$;
