-- Sort helpers. These never alter stored values; they only order rows.

-- First stated quantity in a free-text volume ("2.53L LOC" -> 253000,
-- "~232K clips" -> 232000). Units differ between leads, so the UI labels this
-- ordering as "by first stated quantity" rather than as a comparable volume.
CREATE OR REPLACE FUNCTION volume_sort_key(t text) RETURNS numeric
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN m IS NULL THEN NULL ELSE
    replace(m[1], ',', '')::numeric *
    CASE m[3] WHEN 'K' THEN 1e3 WHEN 'k' THEN 1e3 WHEN 'L' THEN 1e5 WHEN 'M' THEN 1e6 WHEN 'B' THEN 1e9 ELSE 1 END
  END
  FROM (SELECT regexp_match(coalesce(t, ''), '([0-9][0-9,]*(\.[0-9]+)?)([KkLMB])?(?![A-Za-z])') AS m) s
$$;

-- QC grade order: A, B, C, D ... then ungraded states.
CREATE OR REPLACE FUNCTION qc_sort_key(t text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN t IS NULL OR btrim(t) = '' THEN 100
    WHEN btrim(t) ~ '^[A-Fa-f]$' THEN ascii(upper(btrim(t))) - 64
    WHEN lower(btrim(t)) = 'not graded' THEN 50
    WHEN lower(btrim(t)) = 'not started' THEN 60
    ELSE 90
  END
$$;

-- Pipeline stage order (earliest -> latest). Unknown stages sort last.
CREATE OR REPLACE FUNCTION stage_sort_key(t text) RETURNS integer
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE lower(btrim(coalesce(t, '')))
    WHEN 'lead' THEN 10
    WHEN 'contacted' THEN 20
    WHEN 'nda signed' THEN 30
    WHEN 'catalogue received' THEN 40
    WHEN 'manifest received' THEN 50
    WHEN 'sample received' THEN 60
    WHEN 'sample qc done' THEN 70
    WHEN 'negotiation' THEN 80
    WHEN 'contracted' THEN 90
    ELSE 99
  END
$$;
