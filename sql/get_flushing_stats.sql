-- Global stats for /stats, in one grouped scan.
--
-- Three things are new in this revision, all of them things the page used to
-- fix for you:
--
--   * `newFlushers` — people whose FIRST flush landed in the last 30 days. Not
--     a subset of `monthlyActiveFlushers` filtered differently: that one counts
--     who flushed lately, this one counts who arrived lately.
--   * `leaderboard` now returns 20 rather than 10. The page still shows ten;
--     the other ten sit behind the runners-up disclosure.
--   * `leaderboard30d` — the same board counted over the last 30 days.
--
-- Both boards apply the same `excluded` list, and for the same reason the
-- all-time one always has: a service account at the top of a leaderboard is not
-- a leaderboard. `newFlushers` deliberately does not — it is measured against
-- `totalFlushers`, which counts every distinct DID in the table, and two
-- population figures on the same tile grid disagreeing about who counts as a
-- person would be worse than either convention on its own.

create or replace function public.get_flushing_stats()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
with
  excluded as (
    select unnest(array[
      'did:plc:fouf3svmcxzn6bpiw3lgwz22',
      'did:plc:fnhrjbkwjiw6iyxxg2o3rljw'
    ]) as did
  ),
  base as (
    select id, did, handle, emoji, sort_at as created_at
    from public.flushing_records
  ),
  span as (
    select greatest(1, (max(created_at)::date - min(created_at)::date) + 1) as days
    from base
  ),
  per_month as (
    select to_char(date_trunc('month', created_at), 'YYYY-MM') as date, count(*) as count
    from base group by 1
  ),
  per_did as (
    select b.did, max(b.handle) as handle, count(*) as count
    from base b
    where b.did not in (select did from excluded)
    group by b.did
  ),
  -- The same aggregate over the trailing window. Handles come from the rows in
  -- the window, so somebody who renamed themselves this month is listed under
  -- the name they have been flushing under rather than under a year-old one.
  per_did_30d as (
    select b.did, max(b.handle) as handle, count(*) as count
    from base b
    where b.did not in (select did from excluded)
      and b.created_at >= now() - interval '30 days'
    group by b.did
  ),
  per_emoji as (
    select trim(emoji) as emoji, count(*) as count
    from base
    where emoji is not null and trim(emoji) <> ''
    group by 1
  ),
  monthly_active as (
    select count(distinct did) as n from base
    where created_at >= now() - interval '30 days'
  ),
  -- Measured on `sort_at` like everything else here, which is what makes the
  -- number mean "arrived" rather than "was indexed": a backfilled record
  -- carries its real date, so recovering somebody's history does not report
  -- them as a new arrival on the day the consumer caught up.
  first_flush as (
    select did, min(created_at) as first_at
    from base
    group by did
  ),
  new_flushers as (
    select count(*) as n from first_flush
    where first_at >= now() - interval '30 days'
  ),
  daily_active as (
    select coalesce(round(avg(n)::numeric, 1), 0) as n
    from (
      select created_at::date as d, count(distinct did) as n
      from base
      where created_at >= now() - interval '30 days'
      group by 1
    ) t
  ),
  emoji_trends as (
    select
      trim(emoji) as emoji,
      count(*) filter (where created_at >= now() - interval '30 days') as count,
      count(*) filter (where created_at <  now() - interval '30 days') as prev_count
    from base
    where emoji is not null and trim(emoji) <> ''
      and created_at >= now() - interval '60 days'
    group by 1
  )
select jsonb_build_object(
  'totalCount', (select count(*) from base),
  'flushesPerDay', (select round((select count(*) from base)::numeric / days, 1) from span),
  'chartData', coalesce((
    select jsonb_agg(jsonb_build_object('date', date, 'count', count) order by date)
    from per_month), '[]'::jsonb),
  'leaderboard', coalesce((
    select jsonb_agg(jsonb_build_object('did', did, 'count', count, 'handle', handle)
                     order by count desc, did)
    from (select * from per_did order by count desc, did limit 20) t), '[]'::jsonb),
  'leaderboard30d', coalesce((
    select jsonb_agg(jsonb_build_object('did', did, 'count', count, 'handle', handle)
                     order by count desc, did)
    from (select * from per_did_30d order by count desc, did limit 20) t), '[]'::jsonb),
  'plumberFlushCount', (
    select count(*) from base where did = 'did:plc:fouf3svmcxzn6bpiw3lgwz22'),
  'totalFlushers', (select count(distinct did) from base),
  'monthlyActiveFlushers', (select n from monthly_active),
  'dailyActiveFlushers', (select n from daily_active),
  'newFlushers', (select n from new_flushers),
  'emojiStats', coalesce((
    select jsonb_agg(jsonb_build_object('emoji', emoji, 'count', count) order by count desc)
    from per_emoji), '[]'::jsonb),
  'emojiTrends', coalesce((
    select jsonb_agg(jsonb_build_object(
      'emoji', emoji,
      'count', count,
      'prevCount', prev_count,
      'delta', count - prev_count,
      'pctChange', case
        when prev_count = 0 then null
        else round(((count - prev_count)::numeric * 100) / prev_count, 1)
      end
    ) order by abs(count - prev_count) desc, count desc, emoji)
    from emoji_trends), '[]'::jsonb)
);
$function$;
