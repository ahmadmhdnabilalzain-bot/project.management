-- M17-3a, search (number it after M17-2a, which adds `sent_content`): the reference and titles, with the titles last sent, which another company goes
-- on reading while the decision is returned.
ALTER TABLE public.client_decisions ADD COLUMN search_words tsvector
  GENERATED ALWAYS AS (public.search_vector_v1(coalesce(ref, '') || ' ' || coalesce(title_en, '') || ' ' || coalesce(title_ar, '') || ' ' || coalesce(sent_content->'fields'->>'titleEn', '') || ' ' || coalesce(sent_content->'fields'->>'titleAr', ''))) STORED;
