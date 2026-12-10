-- Rehearsal only. Requires a trusted live credential verifier shared with the
-- legacy reader. Production has no independently verified owner binding yet.
BEGIN;
CREATE TABLE nagame_private.market_reader_binding (
  credential_digest bytea PRIMARY KEY CHECK (octet_length(credential_digest)=32),
  reader_id uuid NOT NULL
);
REVOKE ALL ON nagame_private.market_reader_binding FROM PUBLIC,anon,authenticated;
CREATE FUNCTION nagame_private.market_reader(code text) RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT reader_id FROM nagame_private.market_reader_binding
  WHERE credential_digest=nagame_private.verified_market_digest($1)
$$;
REVOKE ALL ON FUNCTION nagame_private.market_reader(text) FROM PUBLIC,anon,authenticated;
COMMIT;
