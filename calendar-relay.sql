create schema calendar_device_private;
revoke all on schema calendar_device_private from public,anon,authenticated;
create table calendar_device_private.channels(
 id text primary key check(id ~ '^[a-f0-9]{32}$'),
 enabled boolean not null default true
);
create table calendar_device_private.history(
 id text references calendar_device_private.channels(id) not null,
 stream text not null check(stream in ('plans','diary','trades')),
 rev integer not null check(rev between 1 and 4096),
 iv text not null check(length(iv)=16 and iv ~ '^[A-Za-z0-9+/]+$'),
 body text not null check(length(body) between 24 and 393216 and body ~ '^[A-Za-z0-9+/]+={0,2}$'),
 primary key(id,stream,rev), unique(id,iv)
);
alter table calendar_device_private.channels enable row level security;
alter table calendar_device_private.history enable row level security;
revoke all on calendar_device_private.channels, calendar_device_private.history from public,anon,authenticated;
create function calendar_device_private.exchange(ticket text, stream text, expected integer, nonce text, payload text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cid text; last_record calendar_device_private.history%rowtype;
begin
 if stream is null or stream not in ('plans','diary','trades') or ticket is null or ticket !~ '^[0-9a-f]{64}$' then return '"denied"'; end if;
 cid:=left(encode(extensions.digest('nagame-calendar-v1:'||ticket,'sha256'),'hex'),32);
 perform 1 from calendar_device_private.channels where id=cid and enabled for update;
 if not found then return '"denied"'; end if;
 select * into last_record from calendar_device_private.history h where id=cid and h.stream=exchange.stream order by rev desc limit 1;
 if expected is null then
  if last_record.rev is null then return '"empty"'; end if;
  return jsonb_build_object('rev',last_record.rev,'iv',last_record.iv,'body',last_record.body);
 end if;
 if expected<0 or expected<>coalesce(last_record.rev,0) then return '"conflict"'; end if;
 if nonce is null or length(nonce)<>16 or nonce !~ '^[A-Za-z0-9+/]+$' or payload is null or length(payload) not between 24 and 393216 or payload !~ '^[A-Za-z0-9+/]+={0,2}$' then return '"invalid"'; end if;
 if expected>=4096 or (select coalesce(sum(length(body)),0) from calendar_device_private.history where id=cid)+length(payload)>33554432 then return '"limit"'; end if;
 insert into calendar_device_private.history(id,stream,rev,iv,body) values(cid,stream,expected+1,nonce,payload);
 return '"stored"';
end $$;
revoke all on function calendar_device_private.exchange(text,text,integer,text,text) from public,anon,authenticated;
grant usage on schema calendar_device_private to anon;
grant execute on function calendar_device_private.exchange(text,text,integer,text,text) to anon;
create function public.calendar_device_exchange_v1(ticket text, stream text, expected integer, nonce text, payload text)
returns jsonb language sql security invoker set search_path='' as $$
 select calendar_device_private.exchange(ticket,stream,expected,nonce,payload)
$$;
revoke all on function public.calendar_device_exchange_v1(text,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.calendar_device_exchange_v1(text,text,integer,text,text) to anon;
