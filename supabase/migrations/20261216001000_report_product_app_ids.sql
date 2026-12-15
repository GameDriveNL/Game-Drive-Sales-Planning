-- Each Steam product name of a client with the app id it sells under, so a report
-- for all games can split its sales per game. Same technique as
-- get_game_product_names: index only scan for the names, one row lookup per name.
CREATE OR REPLACE FUNCTION public.get_client_product_app_ids(
  p_client_id uuid,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SET statement_timeout = '30s'
AS $$
  WITH names AS MATERIALIZED (
    SELECT app_name, max(sale_date) AS d
    FROM steam_sales
    WHERE client_id = p_client_id
      AND (p_date_from IS NULL OR sale_date >= p_date_from)
      AND (p_date_to IS NULL OR sale_date <= p_date_to)
    GROUP BY app_name
  )
  SELECT coalesce(jsonb_object_agg(n.app_name,
    (SELECT s.app_id FROM steam_sales s
      WHERE s.client_id = p_client_id AND s.sale_date = n.d AND s.app_name = n.app_name
      LIMIT 1)), '{}'::jsonb)
  FROM names n
  WHERE n.app_name IS NOT NULL
$$;
