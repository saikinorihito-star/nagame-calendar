do $test$
declare ticket text:=encode(extensions.gen_random_bytes(32),'hex');
 cid text:=left(encode(extensions.digest('nagame-calendar-v1:'||ticket,'sha256'),'hex'),32);
begin
 begin
  insert into calendar_device_private.channels(id) values(cid);
  set local role anon;
  if public.calendar_device_exchange_v1(repeat('0',64),'plans',null,null,null) is distinct from '"denied"'::jsonb then raise exception 'auth'; end if;
  if public.calendar_device_exchange_v1(ticket,'other',null,null,null) is distinct from '"denied"'::jsonb then raise exception 'stream'; end if;
  if public.calendar_device_exchange_v1(ticket,'plans',null,null,null) is distinct from '"empty"'::jsonb then raise exception 'empty'; end if;
  if public.calendar_device_exchange_v1(ticket,'plans',0,'short',repeat('b',48)) is distinct from '"invalid"'::jsonb then raise exception 'invalid'; end if;
  if public.calendar_device_exchange_v1(ticket,'plans',0,repeat('a',16),repeat('b',48)) is distinct from '"stored"'::jsonb then raise exception 'write'; end if;
  if public.calendar_device_exchange_v1(ticket,'plans',0,repeat('c',16),repeat('d',48)) is distinct from '"conflict"'::jsonb then raise exception 'conflict'; end if;
  if public.calendar_device_exchange_v1(ticket,'plans',null,null,null) is distinct from jsonb_build_object('rev',1,'iv',repeat('a',16),'body',repeat('b',48)) then raise exception 'read'; end if;
  if public.calendar_device_exchange_v1(ticket,'diary',null,null,null) is distinct from '"empty"'::jsonb then raise exception 'isolation'; end if;
  if public.calendar_device_exchange_v1(ticket,'diary',0,repeat('c',16),repeat('d',48)) is distinct from '"stored"'::jsonb then raise exception 'separate revision'; end if;
  if public.calendar_device_exchange_v1(ticket,'trades',null,null,null) is distinct from '"empty"'::jsonb then raise exception 'isolation'; end if;
  if has_table_privilege('calendar_device_private.history','select') or has_table_privilege('calendar_device_private.channels','insert') then raise exception 'permissions';end if;
  raise sqlstate 'Z0001';
 exception when sqlstate 'Z0001' then null;
 end;
 if exists(select from calendar_device_private.channels where id=cid) then raise exception 'rollback'; end if;
end $test$;
