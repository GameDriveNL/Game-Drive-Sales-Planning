-- Show Steam returns in the analytics views.
--
-- steam_sales.units_sold is net of returns and units_returned holds what Steam returned, so
-- for Steam rows: gross units = sold + returned, chargebacks_returns = returned, net units
-- stay exactly as before. Every consumer already computes refund rate as chargebacks / gross
-- units, which is now Steam's own definition. Revenue columns are untouched.
--
-- Rows with units_returned = 0 (not filled yet, or no returns) read exactly as before, and
-- only the Steam branch changes. Verified on 2026-12-15 against Steam's own report: We Were
-- Here Tomorrow 10 Oct to 9 Nov = 120,156 gross, 4,370 returned, 115,786 net.
set local lock_timeout = '3s';

CREATE OR REPLACE VIEW public.unified_performance_view WITH (security_invoker = true) AS
SELECT (s.id)::text AS id, s.client_id, s.sale_date AS date, NULL::text AS bundle_name,
  s.app_name AS product_name, s.product_type, s.app_name AS game, 'Steam'::text AS platform,
  s.country_code, s.country_code AS country, get_region_from_country_code(s.country_code) AS region,
  s.units_sold + s.units_returned AS gross_units_sold, s.units_returned AS chargebacks_returns, s.units_sold AS net_units_sold,
  NULL::numeric AS base_price_usd, NULL::numeric AS sale_price_usd,
  s.gross_revenue AS gross_steam_sales_usd, 0 AS chargeback_returns_usd, 0 AS vat_tax_usd,
  s.net_revenue AS net_steam_sales_usd, s.units_activated AS gross_units_activated
FROM steam_sales s
UNION ALL
SELECT (pm.id)::text AS id, pm.client_id, pm.date, NULL::text AS bundle_name,
  pm.product_name, NULL::text AS product_type, pm.product_name AS game, pm.platform,
  pm.country_code, pm.country_code AS country, COALESCE(pm.region, get_region_from_country_code(pm.country_code)) AS region,
  pm.gross_units_sold, 0 AS chargebacks_returns, COALESCE(pm.net_units_sold, pm.gross_units_sold) AS net_units_sold,
  pm.base_price AS base_price_usd, pm.sale_price AS sale_price_usd,
  COALESCE(pm.gross_revenue_usd, (0)::numeric) AS gross_steam_sales_usd, 0 AS chargeback_returns_usd, 0 AS vat_tax_usd,
  COALESCE(pm.net_revenue_usd, pm.gross_revenue_usd, (0)::numeric) AS net_steam_sales_usd,
  COALESCE(pm.gross_units_activated, 0) AS gross_units_activated
FROM performance_metrics pm;

CREATE OR REPLACE VIEW public.analytics_data_view WITH (security_invoker = true) AS
SELECT (s.id)::text AS id, s.client_id, s.sale_date AS date, NULL::text AS bundle_name,
  s.app_name AS product_name, s.product_type, s.app_name AS game, 'Steam'::text AS platform,
  s.country_code, s.country_code AS country, get_region_from_country_code(s.country_code) AS region,
  s.units_sold + s.units_returned AS gross_units_sold, s.units_activated AS gross_units_activated,
  s.units_returned AS chargebacks_returns, s.units_sold AS net_units_sold,
  NULL::numeric AS base_price_usd, NULL::numeric AS sale_price_usd,
  s.gross_revenue AS gross_steam_sales_usd, 0 AS chargeback_returns_usd, 0 AS vat_tax_usd,
  s.net_revenue AS net_steam_sales_usd
FROM steam_sales s
UNION ALL
SELECT (pm.id)::text AS id, pm.client_id, pm.date, NULL::text AS bundle_name,
  pm.product_name, NULL::text AS product_type, pm.product_name AS game, pm.platform,
  pm.country_code, pm.country_code AS country, COALESCE(pm.region, get_region_from_country_code(pm.country_code)) AS region,
  pm.gross_units_sold, pm.gross_units_activated, 0 AS chargebacks_returns, pm.net_units_sold,
  NULL::numeric AS base_price_usd, NULL::numeric AS sale_price_usd,
  pm.gross_revenue_usd AS gross_steam_sales_usd, 0 AS chargeback_returns_usd, 0 AS vat_tax_usd,
  pm.net_revenue_usd AS net_steam_sales_usd
FROM performance_metrics pm;

CREATE OR REPLACE VIEW public.steam_performance_data_view WITH (security_invoker = true) AS
SELECT s.id, s.client_id, s.sale_date AS date, NULL::text AS bundle_name,
  s.app_name AS product_name, s.product_type, s.app_name AS game, 'Steam'::text AS platform,
  s.country_code, s.country_code AS country, get_region_from_country_code(s.country_code) AS region,
  s.units_sold + s.units_returned AS gross_units_sold, s.units_returned AS chargebacks_returns, s.units_sold AS net_units_sold,
  NULL::numeric AS base_price_usd, NULL::numeric AS sale_price_usd,
  s.gross_revenue AS gross_steam_sales_usd, 0 AS chargeback_returns_usd, 0 AS vat_tax_usd,
  s.net_revenue AS net_steam_sales_usd
FROM steam_sales s;
