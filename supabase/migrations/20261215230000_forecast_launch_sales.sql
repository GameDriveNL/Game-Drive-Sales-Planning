-- A game's first 90 days of Steam sales, for the Forecast page to compare against.
--
-- Launch day is games.release_date when someone set it. Otherwise it is the first
-- day that sold at least a tenth of the game's best day, which skips pre-release
-- trickle. A game already selling within two weeks of the client's first paid sale
-- on record launched before we can see, so it gets no launch comparison at all.
-- Paid, because key activations can go back months before the sales data does.

CREATE OR REPLACE FUNCTION public.get_game_launch_sales(p_client_id uuid, p_game_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET statement_timeout = '30s'
AS $$
DECLARE
  v_release date;
  v_names text[];
  v_from date;
  v_last date;
  v_first date;
  v_launch date;
  v_daily jsonb;
BEGIN
  SELECT release_date INTO v_release FROM games WHERE id = p_game_id AND client_id = p_client_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'no_sales');
  END IF;

  SELECT min(sale_date), max(sale_date) INTO v_from, v_last
  FROM steam_sales WHERE client_id = p_client_id AND net_revenue > 0;
  IF v_from IS NULL THEN
    RETURN jsonb_build_object('status', 'no_sales');
  END IF;

  v_names := get_game_product_names(p_client_id, p_game_id);

  SELECT min(sale_date) INTO v_first
  FROM steam_sales
  WHERE client_id = p_client_id AND app_name = ANY (v_names)
    AND units_sold > 0 AND net_revenue > 0;
  IF v_first IS NULL THEN
    RETURN jsonb_build_object('status', 'no_sales');
  END IF;

  IF v_release IS NOT NULL THEN
    IF v_release < v_from THEN
      RETURN jsonb_build_object('status', 'before_data', 'data_from', v_from);
    END IF;
    IF v_release > v_last THEN
      RETURN jsonb_build_object('status', 'no_sales');
    END IF;
    v_launch := v_release;
  ELSIF v_first - v_from <= 14 THEN
    RETURN jsonb_build_object('status', 'before_data', 'data_from', v_from);
  ELSE
    WITH d AS (
      SELECT sale_date, sum(units_sold) AS units
      FROM steam_sales
      WHERE client_id = p_client_id AND app_name = ANY (v_names)
        AND sale_date BETWEEN v_first AND v_first + 90
      GROUP BY sale_date
    )
    SELECT min(sale_date) INTO v_launch
    FROM d WHERE units > 0 AND units >= 0.1 * (SELECT max(units) FROM d);
  END IF;

  IF v_launch IS NULL THEN
    RETURN jsonb_build_object('status', 'no_sales');
  END IF;

  WITH sold AS (
    SELECT sale_date, sum(units_sold) AS units
    FROM steam_sales
    WHERE client_id = p_client_id AND app_name = ANY (v_names)
      AND sale_date BETWEEN v_launch AND v_launch + 89
    GROUP BY sale_date
  )
  SELECT jsonb_agg(coalesce(sold.units, 0) ORDER BY day) INTO v_daily
  FROM generate_series(v_launch, least(v_launch + 89, v_last), interval '1 day') AS g(day)
  LEFT JOIN sold ON sold.sale_date = g.day::date;

  RETURN jsonb_build_object(
    'status', 'ok',
    'launch_date', v_launch,
    'from_release_date', v_release IS NOT NULL,
    'daily_units', coalesce(v_daily, '[]'::jsonb)
  );
END;
$$;
