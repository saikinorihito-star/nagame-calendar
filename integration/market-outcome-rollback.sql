-- Stop the diagnostic writer and restore the prior app before applying.
-- Archive only: retain private attempt/binding tables. No CASCADE.
BEGIN;
DROP FUNCTION public.nagame_read_market_outcome(text,date);
DROP FUNCTION nagame_private.finish_market_attempt(uuid,bigint,text);
DROP FUNCTION nagame_private.begin_market_attempt(uuid,date);
DROP FUNCTION nagame_private.market_reader(text);
COMMIT;
