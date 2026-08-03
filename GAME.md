# Flushes: the game layer

Draft design spec. Not a build spec yet — the structure is settled, most of
the constants are not. Everything labelled *illustrative* is a starting point
chosen to make the loop legible, not a tuned value.

Deferred by decision, recorded here so it isn't re-proposed: the visual
bathroom, decor, and the custom profile experience. Cosmetics are the eventual
reason to spend, but they're a large lift and the economy has to work without
them first.

---

## 1. The rules the design can't break

**A flush can never be gated.** Not a preference — architecture. Writes go
from the browser to the user's PDS via `api-client.ts`, and `/shortcut`
already documents that `com.atproto.repo.createRecord` *is* the API. Anyone can
curl a flush into existence with no game state loaded. So no mechanic may
withhold, block, queue, or invalidate a flush. The game only decides what a
flush was *worth*.

This turns the daily cap from "you may not flush" into "flushes past ten don't
count", which is enforceable, equivalent for game purposes, and kinder.

**Records declare intent; the app derives truth.** A ledger record says *I
bought a scrub brush at time T*, never *my balance is now 4,200*. Replay
validates against derived income, so a forged record — and users can forge,
they own their PDS — gets rejected rather than believed.

**Absence is already punished once.** Streaks do it. Any second decay system
stacked on top turns this into a chore app. Grime is therefore usage-driven,
with only a token ambient drift.

**The game board is a public feed.** Anything that rewards volume produces spam
in strangers' timelines. Rewards attach to rhythm, efficiency, and variety.

---

## 2. Where state lives

Three layers, in order of preference:

| Layer | Contents | Storage |
|---|---|---|
| **Derived** | XP, level, grime, water used, paper used, cash earned, streaks, the statement | none — pure function of flush history |
| **Ledger** | purchases, item uses, bill payments | `im.flushing.ledger` in the user's repo |
| **Social** | TP gifts | `im.flushing.reaction` in the user's repo |

Everything that can be derived, is. The consequence worth the trouble: **every
existing user already has a level, a water bill, and a place on the eco
leaderboard the moment this ships.** No migration, no backfill, no empty state.

Nothing new lands in Supabase except, eventually, a materialized view for
performance (§11).

---

## 3. Lexicons and scope

Two new collections. Both additive; `im.flushing.right.now` is unchanged except
for the `tz` question in §12.

```
im.flushing.reaction    subject (strongRef → flush), kind, sheets, createdAt
im.flushing.ledger      kind, sku, qty, cost, createdAt        (key: tid)
```

`ledger` is keyed by TID so replay order is PDS-assigned and well-defined.
`kind` covers `buy`, `use`, `pay`.

Scope becomes:

```
atproto repo:im.flushing.right.now repo:im.flushing.reaction repo:im.flushing.ledger
```

**Add both collections to the scope in a single change.** A scope change forces
re-consent for every existing session; doing it twice costs two rounds of
users being bounced to their PDS.

---

## 4. The daily cap

Ten counted flushes per day. Numbers 11 and up post normally and are completely
inert: no XP, no cash, no water, no paper, no grime, no streak effect. The UI
says the meter's spun out for the day and gets out of the way. Hitting ten is
an achievement, not a warning.

Inert rather than penalised is deliberate. Charging spam for water is tempting
and self-balancing, but it punishes the one legitimate case — someone genuinely
unwell — on exactly the day they'd least enjoy it.

**Validate ten against the data before shipping.** This query gives the real
distribution:

```sql
with d as (
  select did, (indexed_at at time zone 'UTC')::date as day, count(*) as n
  from flushing_records group by 1,2
)
select count(*) user_days, round(avg(n),2) mean,
       percentile_disc(0.95) within group (order by n) p95,
       percentile_disc(0.99) within group (order by n) p99,
       max(n) max_day,
       round(100.0*count(*) filter (where n > 10)/count(*),2) pct_days_clipped
from d;
```

If p99 lands above ten, raise the cap — the cap exists to clip spam, not real
users.

---

## 5. The emoji is the game input

The allowlist already encodes what kind of event happened. `1️⃣`/`2️⃣` are
literally number one and number two; `🟡`/`🟤` say the same thing; `💨` is no
flush at all. The dual-flush button is already in the composer.

Flush classes, derived from the stored emoji with no lexicon change:

| Class | Emoji | Water | Paper | Grime | Cash |
|---|---|---|---|---|---|
| **Half** | `1️⃣` `💧` | half | 6 sheets | +1 | 40¢ |
| **Full** | `2️⃣` `🟤` `💩` | full | 16 | +3 | 60¢ |
| **Heavy** | `🤢` `🤮` `🥴` `😵` | heavy | 28 | +6 | 90¢ |
| **Dry** | `💨` | none | 0 | 0 | 10¢ |
| **Mellow** | `🟡` | **none** | 6 | +2 | 40¢ |
| **Long sit** | `📱` `📖` `💭` | full | 20 | +3 | 60¢ + sit bonus |
| **Default** | everything else, incl. `🚽` | full | 16 | +3 | 60¢ |

*(illustrative)*

Two notes on this table.

**Mellow is the good one.** `🟡` is "if it's yellow, let it mellow" — you posted
a flush and didn't flush. Zero water, zero water cost, more grime. A real
tradeoff between the bill and the bathroom, available for free, requiring only
intent. That's the cheapest strategic depth in the whole design.

**Default is full, not half.** Most flushes will be `🚽`. Efficiency has to be
an active choice or it isn't a choice.

`🩸` is neutral in every table: no grime, no penalty, no "rough one" framing.
Its own quiet achievement track if anything. Nobody gets docked for a period.

`🧼` `💦` `🪠` on a flush are flavour with negligible effect. **Actual cleaning
is a ledger record, not a flush** — otherwise every scrub becomes a post in a
global feed that everyone else has to read.

---

## 6. Two resources, deliberately opposite

The key structural idea, and the answer to "what does toilet paper actually
do":

|  | Toilet paper | Water |
|---|---|---|
| Model | **prepaid stock** | **postpaid meter** |
| Can you run out? | yes | no |
| Can it block a flush? | **no** | no |
| Giftable | **yes** — the core reaction | no |
| Where it hurts | comfort, in the moment | the bill, at month end |

One resource you hold and can be generous with; one you can only spend and get
billed for. They fail in different ways at different times, which is what keeps
both interesting.

### Paper

Unit of account is **sheets**; a roll is **200**. Consumption is per flush
class (§5) — one flush is a handful of sheets, never a whole roll.

At a realistic three flushes a day that's ~28 sheets, so **a roll lasts about a
week**, deliberately matching the weekly statement cadence.

Running out doesn't stop anything. You flush, you get no comfort bonus, and the
app says **drip dry**. Someone with a forty-day zero-paper streak has earned a
legendary badge, not a scolding.

Supply: a small trickle per flush, a daily restock, purchase by the roll, and —
the big one — gifts (§8).

### Water

Metered per flush, priced per litre, billed monthly. You cannot stockpile it
and cannot run out. The lever is **litres per flush**, which is what fixtures
buy you.

| Tier | Name | Half | Full | Heavy | Paper × |
|---|---|---|---|---|---|
| 1 | Builder-Grade Standard | 6.0 L | 6.0 L | 9.0 L | 1.0 |
| 2 | Dual-Flush Retrofit | 3.0 | 6.0 | 9.0 | 1.0 |
| 3 | High-Efficiency | 3.0 | 4.8 | 7.2 | 1.0 |
| 4 | Pressure-Assist "The Cannon" | 2.6 | 3.8 | **3.8** | 1.0 |
| 5 | The Washlet | 2.6 | 3.8 | 3.8 | **0.25** |
| 6 | Composting Throne | 0 | 0 | 0.5 | 0.4 |

*(illustrative; real-world gpf ratings, converted)*

Tier 1 has no half flush — a single-flush toilet uses the same water either
way. That makes the dual-flush retrofit the first meaningful purchase and the
thing that teaches the mechanic. The Cannon clears a heavy in one go, which is
its entire sales pitch. The Washlet is the endgame answer to paper: it doesn't
delete the resource, it makes it nearly free, so players who've mastered the
early economy graduate out of it. The Composting Throne is the eco-endgame and
carries a grime penalty, because of course it does.

---

## 7. Cleanliness

Grime runs 0–100, driven by use (§5) plus an ambient **+0.5/day** that exists
only so that returning after three months is funny.

| Grime | State | XP |
|---|---|---|
| 0–19 | Spotless | ×1.25 |
| 20–49 | Lived-in | ×1.0 |
| 50–74 | Grim | ×0.8 |
| 75–89 | Rank | ×0.65 |
| 90–100 | **Biohazard** | ×0.5 |

The floor is 0.5×, never zero. Biohazard gets flies, a sickly tint, and an
achievement — the failure state should be something people screenshot.

Cleaning is a ledger record. Every cleaning item **uses water**, so a filthy
bathroom costs you on the bill as well as in XP, and cleanliness isn't free:

| Item | Price | Grime | Water |
|---|---|---|---|
| Scrub brush | $3 | −15 | 8 L |
| Bleach | $6 | −35 | 4 L |
| Deep-clean kit | $15 | −100 | 25 L |
| Air freshener | $4 | — (+10% XP, 24h) | 0 |
| Plunger | $8 | clears a clog | 2 L |

The loop: **flush → earn → dirty → clean → flush better**, with the bill
arriving underneath all of it.

---

## 8. Passing TP — the reaction primitive

The only reaction in the app is generosity. There is no like.

Two kinds, both `im.flushing.reaction` against a flush's strongRef:

**Spare a square.** From a free daily allowance of ~20 sheets that doesn't
touch your own stock and doesn't roll over. This is the everyday reaction —
tapping it costs you nothing.

**Pass a roll.** A full 200 sheets out of your own supply. Rare, expensive,
notification-worthy. The thing you do when someone's clearly having a day.

Received sheets are real stock, so **the social graph is the main supply line**.
A funny flush gets you paid in the resource you actually need, and the economy's
answer to "I'm out of paper" is to ask a neighbour rather than grind.

Counts come from Constellation backlinks, which is already TODO feature idea 4.
The reason not to reuse `app.bsky.feed.like` is unchanged: the AppView only
hydrates likes whose subject is a post, so you'd get zero counts *and* pollute
the user's Likes tab.

Abuse is self-limiting: reciprocal gift rings can't produce more than the daily
allowance per user per day no matter how they're arranged, so no extra
machinery is needed. Cap per-subject-per-giver so one person can't dump their
whole allowance on one flush.

---

## 9. The statement

The best of the four new ideas, because it's simultaneously the economy's sink,
its feedback loop, and its share card — and because **it's fully derived**, so
it ships before any write path exists.

Currency is **Loose Change**, denominated in cents, which lets bills read like
real bills. Earnings surface as *you found 43¢ on the floor*; the monthly
statement reads $34.92.

**Weekly meter reading** — Sundays, informational, small, shareable. Litres,
rolls, and the delta on last week.

**Monthly statement** — the 1st, and the actual charge:

```
        FLUSHES UTILITY CO.
        Statement — July 2026
        @dame.art

  Water           412 L    $20.60
  Sewer service            $ 8.24
  Paper          4.2 rolls $10.50
  Service fee              $ 4.00
                           ──────
  Total due                $43.34

  ▼ 12% less water than June
  You use less water than 78% of flushers.
```

Auto-deducted from your balance. If the balance is short you go into
**arrears**, which blocks *shop purchases only* — never flushing, never
anything social. Late fee 5%, capped. Being in arrears should read as slightly
shameful and entirely recoverable.

**The eco leaderboard** falls straight out of this: lowest litres per flush over
30 days, minimum 20 flushes. It's a *different* leaderboard from most-flushes,
which is the point — it gives people who aren't power users something they can
actually win.

---

## 10. XP, levels, and the shape of income

Per-flush cash and XP scale by class (§5), multiplied by grime (§7) and by
position in the day:

| Flush # | 1 | 2–3 | 4–5 | 6–10 | 11+ |
|---|---|---|---|---|---|
| Multiplier | ×2.0 | ×1.0 | ×0.5 | ×0.25 | ×0 |

Realistic bathroom cadence is the natural cap, which is both correct game design
and the joke. Bonuses attach to rhythm rather than volume: streak length, emoji
variety across a week, odd hours (`/stats` already computes peak hour), and
efficiency.

Level titles carry the theme: Porcelain Novice → Regular → Seasoned Sitter →
Bowl Custodian → Master Plumber → Lord of the Loo.

**Tuning targets**, which matter more than any single constant and should be
what the numbers get fitted to:

- The monthly bill is **~50%** of a typical player's income.
- A new player affords the dual-flush retrofit in **3–4 weeks**.
- Each fixture tier pays for itself in **3–5 months** of use.
- A maxed setup played efficiently cuts the bill by **~70%**.
- Nobody's balance can trend to zero from ordinary play.

All constants live in one file — `src/lib/game/economy.ts` — so they can be
retuned against real behaviour without touching logic.

---

## 11. Performance

Derivation is O(records) over a user's full history. The profile page already
crawls the whole collection with no page cap, which `TODO.md` flags as an open
medium-priority problem; the game layer makes it worse by putting a fold over
that crawl on every page load.

Plan: derive client-side for the signed-in user (their history is small and
already fetched), and add a materialized game-state view alongside
`get_flushing_stats()` for leaderboards and other people's profiles. Same
pattern that took the stats route from 620 lines to 123.

---

## 12. Open questions

1. **The day boundary.** Both the cap and the statement need one, and the record
   can't express it. UTC is simple and wrong for a chunk of users; viewer-local
   is inconsistent between viewers. The fix is an optional `tz` on a v2 flush
   record — additive, no migration, and it closes the existing peak-hour bug
   that's already TODO feature idea 3. Recommend doing it, since the scope
   change is already on the table.
2. **Is grime public?** Visible on other people's profiles is a strong
   motivator and a strong repellent. Lean private-by-default with an opt-in
   flex.
3. **Retroactivity.** XP and levels should absolutely count existing history —
   it's the free launch gift. Bills should *not* be backdated; nobody should
   open the app to a $400 balance owed on flushes they made before the game
   existed.
4. **Re-consent.** Every existing session gets bounced to their PDS on the
   scope change. Worth a heads-up screen rather than a silent redirect.

---

## 13. Build order

Each step is shippable and the first two need no scope change and no writes.

1. **Constants, derivation lib, XP, levels, daily cap.** Pure functions over
   existing records. Ships a level to every existing user on day one. Also the
   first thing in this codebase that's worth unit-testing, which `TODO.md`
   notes there is currently none of.
2. **Water and paper metering, weekly reading, monthly statement.** Still fully
   derived — usage is a pure function of flush history. The receipt, the eco
   leaderboard, and the best share card in the app land before a single write.
3. **Scope change: both new collections at once.** Then `im.flushing.reaction`
   and TP gifting. The social loop.
4. **`im.flushing.ledger`: shop, fixtures, cleaning, grime.** The economy closes.
5. **Arrears, achievement payouts, eco leaderboard polish.**

Deferred: the visual bathroom and decor, seasons and prestige resets, clogs as
anything more than a cosmetic nuisance (a clog that blocks anything violates
§1), and anything purchasable with real money.
