-- Search (ADR-0016 decision 2): the text rules of Arabic and English, used the same way on stored
-- text and on queries. Source columns never change: only the search copy is normalised. A new
-- rule ships as a _v2 function beside these (expand and contract).
--
-- No table, no role and no extension: search reads the records themselves under row-level
-- security (modules/search/README.md). Each searched table gets a stored column of its words, so
-- they are worked out once when a row is written and not on every search. Adding it rewrites the
-- table, under a lock, once.
--
-- Rollback/restore: drop the search_words columns, then the configuration
-- public.pm_search and the four functions. Derived data only.

CREATE TEXT SEARCH CONFIGURATION public.pm_search (COPY = pg_catalog.english);--> statement-breakpoint
-- Arabic-script words take the Arabic stemmer; ASCII words keep the English one.
ALTER TEXT SEARCH CONFIGURATION public.pm_search
  ALTER MAPPING FOR word, hword_part, hword WITH pg_catalog.arabic_stem;--> statement-breakpoint

-- Lower case; tashkeel, dagger alef and tatweel dropped; alef forms, alef maqsura, ta marbuta,
-- Persian ya and kaf folded; Arabic-Indic and Persian digits made ASCII.
CREATE FUNCTION public.search_normalize_v1(input text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT translate(
    regexp_replace(lower(coalesce(input, '')), E'[\u064B-\u065F\u0670\u0640]', '', 'g'),
    E'\u0623\u0625\u0622\u0671\u0649\u06CC\u0629\u06A9\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9',
    E'\u0627\u0627\u0627\u0627\u064A\u064A\u0647\u064301234567890123456789')
$$;--> statement-breakpoint

-- The text as it is indexed: a code such as STR-ARC-0042 becomes its parts, then normalised.
-- The Arabic article is taken off before stemming (also with "and", "with", "as", "so" and "for"):
-- the stemmer cuts a bare word and the same word with its article differently, so one would never
-- find the other. Stored text and query pass through here alike. Three letters stay at least.
CREATE FUNCTION public.search_text_v1(input text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT regexp_replace(
    public.search_normalize_v1(
      regexp_replace(coalesce(input, ''), '([[:alnum:]])[-_/.](?=[[:alnum:]])', '\1 ', 'g')),
    E'(^|[^[:alnum:]])(\u0648\u0627\u0644|\u0628\u0627\u0644|\u0643\u0627\u0644|\u0641\u0627\u0644|\u0644\u0644|\u0627\u0644)(?=[\u0621-\u064A]{3})',
    '\1', 'g')
$$;--> statement-breakpoint

-- Whether a query that holds a digit is part of a reference, separators aside: A101 finds A-101.
CREATE FUNCTION public.search_code_match_v1(reference text, query text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT q.key ~ '[0-9]' AND length(q.key) >= 2
    AND position(q.key IN regexp_replace(public.search_normalize_v1(reference), '[-_/. ]', '', 'g')) > 0
  FROM (SELECT regexp_replace(public.search_normalize_v1(query), '[-_/. ]', '', 'g') AS key) q
$$;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION public.search_normalize_v1(text), public.search_text_v1(text),
  public.search_code_match_v1(text, text) TO pm_app;
--> statement-breakpoint

-- The stored words of a row: what its `search_words` column holds.
CREATE FUNCTION public.search_vector_v1(input text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, pg_temp AS $$
  SELECT to_tsvector('public.pm_search', public.search_text_v1(left(input, 200000)))
$$;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION public.search_vector_v1(text) TO pm_app;--> statement-breakpoint
ALTER TABLE public.drawings ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(ref, '') || ' ' || coalesce(title_en, '') || ' ' || coalesce(title_ar, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.drawing_revisions ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(sheet_number, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.submittals ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(ref, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.submittal_revisions ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(title_en, '') || ' ' || coalesce(title_ar, '') || ' ' || coalesce(spec_section, '') || ' ' || coalesce(drawing_ref, '') || ' ' || coalesce(country_of_origin, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.rfis ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(ref, '') || ' ' || coalesce(subject, '') || ' ' || coalesce(question, '') || ' ' || coalesce(place, '') || ' ' || coalesce(drawing_ref, '') || ' ' || coalesce(spec_section, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.rfi_entries ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(body, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.blockers ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(ref, '') || ' ' || coalesce(title_en, '') || ' ' || coalesce(title_ar, '') || ' ' || coalesce(description, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.blocker_updates ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(note, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.inspection_requests ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(ref, '') || ' ' || coalesce(no_itp_reason, ''))) STORED;
--> statement-breakpoint
ALTER TABLE public.inspection_attempts ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(notes, '') || ' ' || coalesce(result_comment, '') || ' ' || coalesce(returned_reason, '') || ' ' || coalesce(sent_no_itp_reason, ''))) STORED;
--> statement-breakpoint

-- The guard of 0052, unchanged but for `search_words` in what it does not compare: a generated column
-- has no value yet in a BEFORE trigger. Its only source, `sheet_number`, stays compared.
CREATE OR REPLACE FUNCTION "public"."drawing_revisions_guard"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
	v_settable text[] := ARRAY['updated_at', 'updated_by', 'version', 'search_words'];
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'a drawing revision is never deleted' USING ERRCODE = 'DC004';
	END IF;
	IF TG_OP = 'INSERT' THEN
		IF NEW.container <> 'wip' THEN
			RAISE EXCEPTION 'a drawing revision starts in work in progress' USING ERRCODE = 'DC005';
		END IF;
		RETURN NEW;
	END IF;
	IF OLD.container = 'archived' OR (NEW.container <> OLD.container AND (OLD.container, NEW.container)
			NOT IN (('wip', 'shared'), ('shared', 'wip'), ('shared', 'published'), ('published', 'archived'))) THEN
		RAISE EXCEPTION 'a % revision cannot move or change that way', OLD.container USING ERRCODE = 'DC005';
	END IF;
	IF OLD.container = 'published' AND NEW.container = 'archived' THEN
		v_settable := v_settable || ARRAY['container', 'archive_reason', 'superseded_by_revision_id', 'archived_at'];
	END IF;
	IF ROW(NEW.id, NEW.tenant_id, NEW.project_id, NEW.drawing_id, NEW.owner_org_id, NEW.seq, NEW.code)
			IS DISTINCT FROM
			ROW(OLD.id, OLD.tenant_id, OLD.project_id, OLD.drawing_id, OLD.owner_org_id, OLD.seq, OLD.code)
		OR (OLD.container <> 'wip' AND ROW(NEW.reason_for_issue, NEW.attachment_id, NEW.file_sha256)
			IS DISTINCT FROM ROW(OLD.reason_for_issue, OLD.attachment_id, OLD.file_sha256))
		OR (OLD.container = 'published' AND to_jsonb(NEW) - v_settable IS DISTINCT FROM to_jsonb(OLD) - v_settable) THEN
		RAISE EXCEPTION 'the content of an issued drawing revision never changes' USING ERRCODE = 'DC003';
	END IF;
	RETURN NEW;
END $$;
