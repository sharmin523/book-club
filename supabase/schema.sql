-- Book club app (many clubs): database, security rules and file storage.
-- Paste this whole file into Supabase > SQL Editor > New query, and run it once.

create extension if not exists pgcrypto;

-- ---------- tables ----------
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  invite_code text not null unique default encode(gen_random_bytes(6), 'hex'),
  host uuid references public.profiles(id) on delete set null,
  current_book uuid,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.memberships (
  club_id uuid references public.clubs on delete cascade,
  user_id uuid references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('member','admin')),
  status text not null default 'pending' check (status in ('pending','approved','removed')),
  created_at timestamptz not null default now(),
  primary key (club_id, user_id)
);

create table if not exists public.books (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs on delete cascade,
  title text not null,
  author text,
  description text,
  rating numeric,
  ratings_count int,
  rating_source text,
  link text,
  cover_url text,
  meeting_at timestamptz,
  host uuid references public.profiles(id) on delete set null,
  revealed boolean not null default false,
  revealed_at timestamptz,
  created_at timestamptz not null default now()
);
do $$ begin
  alter table public.clubs add constraint clubs_current_book_fk foreign key (current_book) references public.books(id) on delete set null;
exception when duplicate_object then null; end $$;

create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs on delete cascade,
  host uuid references public.profiles(id) on delete set null,
  open boolean not null default true,
  created_at timestamptz not null default now(),
  result_book uuid references public.books(id) on delete set null
);
create unique index if not exists one_open_poll_per_club on public.polls (club_id) where open;

create table if not exists public.poll_books (
  poll_id uuid references public.polls on delete cascade,
  idx int not null,
  title text not null,
  author text,
  description text,
  rating numeric,
  ratings_count int,
  rating_source text,
  link text,
  cover_url text,
  primary key (poll_id, idx)
);

create table if not exists public.poll_dates (
  poll_id uuid references public.polls on delete cascade,
  idx int not null,
  at timestamptz not null,
  primary key (poll_id, idx)
);

create table if not exists public.votes (
  poll_id uuid references public.polls on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  book_idx int not null,
  date_idxs int[] not null default '{}',
  updated_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

create table if not exists public.reviews (
  book_id uuid references public.books on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  rating numeric check (rating >= 0 and rating <= 5),
  dnf boolean not null default false,
  kind text not null check (kind in ('voice','video')),
  media_path text not null,
  updated_at timestamptz not null default now(),
  primary key (book_id, user_id),
  check (dnf or rating is not null)
);

-- ---------- helpers ----------
create or replace function public.is_member(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where club_id = c and user_id = auth.uid() and status = 'approved')
$$;

create or replace function public.is_club_admin(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where club_id = c and user_id = auth.uid() and status = 'approved' and role = 'admin')
$$;

create or replace function public.can_host(c uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_club_admin(c) or (public.is_member(c) and exists (select 1 from clubs where id = c and host = auth.uid()))
$$;

create or replace function public.shares_club(other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships a join memberships b on a.club_id = b.club_id
                 where a.user_id = auth.uid() and a.status = 'approved' and b.user_id = other)
$$;

create or replace function public.book_club(b uuid) returns uuid
language sql stable security definer set search_path = public as $$ select club_id from books where id = b $$;

create or replace function public.poll_club(p uuid) returns uuid
language sql stable security definer set search_path = public as $$ select club_id from polls where id = p $$;

-- Every new account gets a profile.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1)))
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- row level security ----------
alter table public.profiles    enable row level security;
alter table public.clubs       enable row level security;
alter table public.memberships enable row level security;
alter table public.books       enable row level security;
alter table public.polls       enable row level security;
alter table public.poll_books  enable row level security;
alter table public.poll_dates  enable row level security;
alter table public.votes       enable row level security;
alter table public.reviews     enable row level security;

grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update on public.votes, public.reviews to authenticated;
revoke insert, update, delete on public.profiles, public.clubs, public.memberships, public.books,
  public.polls, public.poll_books, public.poll_dates from anon, authenticated;
revoke all on public.votes, public.reviews from anon;
grant update (name) on public.profiles to authenticated;

drop policy if exists "see profiles" on public.profiles;
create policy "see profiles" on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_club(id));
drop policy if exists "rename self" on public.profiles;
create policy "rename self" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "see my clubs" on public.clubs;
create policy "see my clubs" on public.clubs for select to authenticated
  using (exists (select 1 from memberships m where m.club_id = clubs.id and m.user_id = auth.uid() and m.status <> 'removed'));

drop policy if exists "see memberships" on public.memberships;
create policy "see memberships" on public.memberships for select to authenticated
  using (user_id = auth.uid() or public.is_member(club_id));

drop policy if exists "members read" on public.books;
create policy "members read" on public.books for select to authenticated using (public.is_member(club_id));
drop policy if exists "members read" on public.polls;
create policy "members read" on public.polls for select to authenticated using (public.is_member(club_id));
drop policy if exists "members read" on public.poll_books;
create policy "members read" on public.poll_books for select to authenticated using (public.is_member(public.poll_club(poll_id)));
drop policy if exists "members read" on public.poll_dates;
create policy "members read" on public.poll_dates for select to authenticated using (public.is_member(public.poll_club(poll_id)));

drop policy if exists "members read" on public.votes;
create policy "members read" on public.votes for select to authenticated using (public.is_member(public.poll_club(poll_id)));
drop policy if exists "vote" on public.votes;
create policy "vote" on public.votes for insert to authenticated
  with check (user_id = auth.uid() and public.is_member(public.poll_club(poll_id))
    and exists (select 1 from polls p where p.id = poll_id and p.open));
drop policy if exists "change vote" on public.votes;
create policy "change vote" on public.votes for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and public.is_member(public.poll_club(poll_id))
    and exists (select 1 from polls p where p.id = poll_id and p.open));

-- Takes are sealed: you see only your own until the book is revealed. Admins and hosts included.
drop policy if exists "read reviews" on public.reviews;
create policy "read reviews" on public.reviews for select to authenticated
  using (user_id = auth.uid()
    or exists (select 1 from books b where b.id = book_id and b.revealed and public.is_member(b.club_id)));
drop policy if exists "post review" on public.reviews;
create policy "post review" on public.reviews for insert to authenticated
  with check (user_id = auth.uid()
    and exists (select 1 from books b join clubs c on c.current_book = b.id
                where b.id = book_id and not b.revealed and public.is_member(b.club_id)));
drop policy if exists "replace review" on public.reviews;
create policy "replace review" on public.reviews for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
    and exists (select 1 from books b join clubs c on c.current_book = b.id
                where b.id = book_id and not b.revealed and public.is_member(b.club_id)));

-- ---------- clubs and members ----------
create or replace function public.create_club(p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  insert into profiles (id) values (auth.uid()) on conflict do nothing;
  insert into clubs (name, created_by, host) values (trim(p_name), auth.uid(), auth.uid()) returning id into cid;
  insert into memberships (club_id, user_id, role, status) values (cid, auth.uid(), 'admin', 'approved');
  return cid;
end $$;

-- What the join page shows before you ask to join.
create or replace function public.club_preview(code text)
returns table (id uuid, name text, members int, my_status text)
language sql stable security definer set search_path = public as $$
  select c.id, c.name,
    (select count(*)::int from memberships m where m.club_id = c.id and m.status = 'approved'),
    (select m.status from memberships m where m.club_id = c.id and m.user_id = auth.uid())
  from clubs c where c.invite_code = lower(trim(code))
$$;

create or replace function public.request_join(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; st text;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select id into cid from clubs where invite_code = lower(trim(code));
  if cid is null then raise exception 'That invite link isn''t valid anymore. Ask for a new one.'; end if;
  insert into profiles (id) values (auth.uid()) on conflict do nothing;
  select status into st from memberships where club_id = cid and user_id = auth.uid();
  if st is null then insert into memberships (club_id, user_id) values (cid, auth.uid());
  elsif st = 'removed' then update memberships set status = 'pending', role = 'member', created_at = now() where club_id = cid and user_id = auth.uid();
  end if;
  return cid;
end $$;

create or replace function public.set_membership(c uuid, target uuid, new_status text, new_role text) returns void
language plpgsql security definer set search_path = public as $$
declare cur_role text; admins int;
begin
  if not is_club_admin(c) then raise exception 'Only club admins can do that'; end if;
  if new_status not in ('approved','removed') or new_role not in ('member','admin') then raise exception 'Bad request'; end if;
  select role into cur_role from memberships where club_id = c and user_id = target;
  if cur_role is null then raise exception 'They are not in this club'; end if;
  select count(*) into admins from memberships where club_id = c and role = 'admin' and status = 'approved';
  if cur_role = 'admin' and (new_role <> 'admin' or new_status <> 'approved') and admins <= 1 then
    raise exception 'A club needs at least one admin. Make someone else admin first.';
  end if;
  update memberships set status = new_status, role = case when new_status = 'removed' then 'member' else new_role end
  where club_id = c and user_id = target;
  if new_status = 'removed' then update clubs set host = null where id = c and host = target; end if;
end $$;

create or replace function public.leave_club(c uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if is_club_admin(c) and (select count(*) from memberships where club_id = c and role = 'admin' and status = 'approved') <= 1
     and (select count(*) from memberships where club_id = c and status = 'approved') > 1 then
    raise exception 'Make someone else admin before you leave.';
  end if;
  update memberships set status = 'removed', role = 'member' where club_id = c and user_id = auth.uid();
  update clubs set host = null where id = c and host = auth.uid();
end $$;

create or replace function public.set_host(c uuid, target uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_club_admin(c) then raise exception 'Only club admins can pick the host'; end if;
  if not exists (select 1 from memberships where club_id = c and user_id = target and status = 'approved') then
    raise exception 'The host must be a member'; end if;
  update clubs set host = target where id = c;
end $$;

create or replace function public.rename_club(c uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_club_admin(c) then raise exception 'Only club admins can rename the club'; end if;
  update clubs set name = trim(p_name) where id = c;
end $$;

create or replace function public.reset_invite(c uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not is_club_admin(c) then raise exception 'Only club admins can reset the link'; end if;
  update clubs set invite_code = encode(gen_random_bytes(6), 'hex') where id = c returning invite_code into code;
  return code;
end $$;

-- ---------- rounds ----------
create or replace function public.create_poll(c uuid, p_books jsonb, p_dates timestamptz[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare pid uuid; n int;
begin
  if not can_host(c) then raise exception 'Only the host can start a vote'; end if;
  n := jsonb_array_length(p_books);
  if n < 2 or n > 4 then raise exception 'Add 2 to 4 books'; end if;
  if coalesce(array_length(p_dates, 1), 0) < 1 or array_length(p_dates, 1) > 4 then raise exception 'Add 1 to 4 dates'; end if;
  if exists (select 1 from polls where club_id = c and open) then raise exception 'A vote is already open'; end if;
  insert into polls (club_id, host) values (c, coalesce((select host from clubs where id = c), auth.uid())) returning id into pid;
  insert into poll_books (poll_id, idx, title, author, description, rating, ratings_count, rating_source, link, cover_url)
  select pid, (row_number() over (order by o) - 1)::int, left(b->>'title', 200), left(b->>'author', 200), left(b->>'description', 3000),
         nullif(b->>'rating', '')::numeric, nullif(b->>'ratings_count', '')::int, left(b->>'rating_source', 40),
         left(b->>'link', 500), left(b->>'cover_url', 500)
  from jsonb_array_elements(p_books) with ordinality as t(b, o)
  where coalesce(trim(b->>'title'), '') <> '';
  insert into poll_dates (poll_id, idx, at)
  select pid, (row_number() over (order by d) - 1)::int, d from (select distinct unnest(p_dates) d) s;
  return pid;
end $$;

create or replace function public.end_poll(p uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare c uuid; bi int; dt timestamptz; nb uuid; ph uuid;
begin
  select club_id, host into c, ph from polls where id = p and open;
  if c is null then raise exception 'That vote is already closed'; end if;
  if not can_host(c) then raise exception 'Only the host can end voting'; end if;
  select pb.idx into bi from poll_books pb
    left join votes v on v.poll_id = pb.poll_id and v.book_idx = pb.idx
    where pb.poll_id = p group by pb.idx order by count(v.user_id) desc, pb.idx limit 1;
  select pd.at into dt from poll_dates pd
    left join votes v on v.poll_id = pd.poll_id and pd.idx = any (v.date_idxs)
    where pd.poll_id = p group by pd.idx, pd.at order by count(v.user_id) desc, pd.at limit 1;
  insert into books (club_id, title, author, description, rating, ratings_count, rating_source, link, cover_url, meeting_at, host)
  select c, title, author, description, rating, ratings_count, rating_source, link, cover_url, dt, ph
  from poll_books where poll_id = p and idx = bi
  returning id into nb;
  update clubs set current_book = nb where id = c;
  update polls set open = false, result_book = nb where id = p;
  return nb;
end $$;

create or replace function public.cancel_poll(p uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_host(poll_club(p)) then raise exception 'Only the host can cancel a vote'; end if;
  update polls set open = false where id = p;
end $$;

create or replace function public.set_meeting(b uuid, at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_host(book_club(b)) then raise exception 'Only the host can change the meeting'; end if;
  update books set meeting_at = at where id = b;
end $$;

create or replace function public.reveal_book(b uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not can_host(book_club(b)) then raise exception 'Only the host can reveal takes'; end if;
  update books set revealed = true, revealed_at = now() where id = b;
end $$;

-- Who has posted (never what they said), for the sealed banner.
create or replace function public.review_submitters(b uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select user_id from reviews where book_id = b and public.is_member(public.book_club(b))
$$;

grant execute on function public.club_preview(text) to anon;
grant execute on function public.create_club, public.club_preview, public.request_join, public.set_membership,
  public.leave_club, public.set_host, public.rename_club, public.reset_invite, public.create_poll, public.end_poll,
  public.cancel_poll, public.set_meeting, public.reveal_book, public.review_submitters,
  public.is_member, public.is_club_admin, public.can_host, public.shares_club, public.book_club, public.poll_club
  to authenticated;

-- ---------- voice and video storage ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('takes', 'takes', false, 52428800, array['audio/*', 'video/*'])
on conflict (id) do nothing;

-- Files live at <book id>/<user id>/<file>.
drop policy if exists "upload own take" on storage.objects;
create policy "upload own take" on storage.objects for insert to authenticated
  with check (bucket_id = 'takes'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (select 1 from public.books b join public.clubs c on c.current_book = b.id
                where b.id::text = (storage.foldername(name))[1] and not b.revealed and public.is_member(b.club_id)));

drop policy if exists "hear takes" on storage.objects;
create policy "hear takes" on storage.objects for select to authenticated
  using (bucket_id = 'takes'
    and ((storage.foldername(name))[2] = auth.uid()::text
      or exists (select 1 from public.books b
                 where b.id::text = (storage.foldername(name))[1] and b.revealed and public.is_member(b.club_id))));

drop policy if exists "delete own take" on storage.objects;
create policy "delete own take" on storage.objects for delete to authenticated
  using (bucket_id = 'takes' and (storage.foldername(name))[2] = auth.uid()::text);
