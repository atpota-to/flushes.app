# Flushes: the game layer

Plan doc. The structure is settled; the numbers are not. Anything marked
*illustrative* is a starting point, and all constants live in one file
(`src/lib/game/economy.ts`) so they can be retuned against real behaviour.

---

## What we're building

A bathroom you're responsible for. You flush, which costs water and paper and
makes the room dirtier. You earn Loose Change, spend it on supplies and better
fixtures, and once a month you get a utility bill. Being wasteful is expensive;
being efficient is a way to win that isn't just flushing the most.

**The loop:** flush → earn → dirty → clean → flush better, with the bill
arriving underneath all of it.

---

## Four rules

**1. A flush can never be gated.** Writes go browser-to-PDS, and `/shortcut`
documents `createRecord` as the API — anyone can flush with no game state
loaded. So no mechanic withholds, blocks, or invalidates a flush. The game only
decides what a flush was *worth*. This is why the daily cap limits what
**counts**, not what posts.

**2. Records declare intent; the app derives truth.** A ledger record says *I
bought a flapper at time T*, never *my balance is 4,200*. Replay validates
against derived income, so forged records get rejected rather than believed.

**3. Absence is punished once.** Streaks already do it. Grime is therefore
driven by **use**, not by a clock.

**4. The board is a public feed.** Nothing rewards volume, or strangers get
spammed. Rewards attach to rhythm, efficiency, and variety.

---

## The flush

The emoji allowlist already encodes what happened — `1️⃣`/`2️⃣` are literally the
two dual-flush buttons. No lexicon change needed.

| Class | Emoji | Water | Paper | Grime | Cash |
|---|---|---|---|---|---|
| Half | `1️⃣` `💧` | half | 6 sheets | +1 | 40¢ |
| Full | `2️⃣` `🟤` `💩` | full | 16 | +3 | 60¢ |
| Heavy | `🤢` `🤮` `🥴` `😵` | heavy | 28 | +6 | 90¢ |
| Dry | `💨` | none | 0 | 0 | 10¢ |
| **Mellow** | `🟡` | **none** | 6 | +2 | 40¢ |
| Long sit | `📱` `📖` `💭` | full | 20 | +3 | 60¢ + bonus |
| Default | everything else, incl. `🚽` | full | 16 | +3 | 60¢ |

*Illustrative.*

- **`🟡` is "let it mellow."** No flush, no water, no cost, more grime. Free
  strategic depth, available from day one, requiring only intent.
- **Default is full, not half.** Most flushes will be `🚽`; efficiency has to be
  chosen or it isn't a choice.
- **`🩸` is neutral everywhere.** No grime, no penalty, no framing.
- `🧼` `💦` `🪠` on a flush are flavour. Real cleaning is a ledger record, not a
  post — otherwise every scrub lands in the global feed.

**Daily cap: 10 counted flushes.** Numbers 11+ post normally and are completely
inert — no XP, cash, water, paper, grime, or streak effect. Inert rather than
penalised, so the one legitimate case (someone genuinely unwell) isn't charged
for it. Validate 10 against the real distribution before shipping:

```sql
with d as (select did, (indexed_at at time zone 'UTC')::date day, count(*) n
           from flushing_records group by 1,2)
select round(avg(n),2) mean, percentile_disc(0.99) within group (order by n) p99,
       max(n), round(100.0*count(*) filter (where n>10)/count(*),2) pct_clipped from d;
```

Position in the day scales everything: **×2.0** for the first flush, ×1.0 for
2–3, ×0.5 for 4–5, ×0.25 for 6–10, ×0 beyond.

---

## Two resources, deliberately opposite

|  | Toilet paper | Water |
|---|---|---|
| Model | **prepaid stock** | **postpaid meter** |
| Can run out | yes | never |
| Can block a flush | **no** | no |
| Giftable | **yes — the core reaction** | no |
| Where it hurts | comfort, now | the bill, month end |

### Paper

Counted in **sheets**; a roll is 200. At realistic cadence that's ~28 sheets a
day, so **a roll lasts about a week** — matched to the weekly statement.

Running out stops nothing. You flush, you lose the comfort bonus, and the app
says **drip dry**. A forty-day zero-paper streak is a legendary badge, not a
scolding. Supply comes from a trickle per flush, a daily restock, purchase, and
gifts.

### Water

Metered per flush, billed monthly, impossible to stockpile. The only lever is
litres per flush, which is what fixtures buy.

| Tier | Name | Half | Full | Heavy | Paper × | Price |
|---|---|---|---|---|---|---|
| 1 | Builder-Grade Standard | 6.0 L | 6.0 | 9.0 | 1.0 | — |
| 2 | Dual-Flush Retrofit | 3.0 | 6.0 | 9.0 | 1.0 | $30 |
| 3 | High-Efficiency | 3.0 | 4.8 | 7.2 | 1.0 | $120 |
| 4 | Pressure-Assist "The Cannon" | 2.6 | 3.8 | **3.8** | 1.0 | $350 |
| 5 | The Washlet | 2.6 | 3.8 | 3.8 | **0.25** | $800 |
| 6 | Composting Throne | 0 | 0 | 0.5 | 0.4 | $2,000 |

*Illustrative; real gpf ratings converted.*

Tier 1 has no half flush — single-flush toilets use the same water either way —
which makes the retrofit the first meaningful purchase and the thing that
teaches the mechanic. The Cannon clears a heavy in one go. The Washlet doesn't
delete paper, it makes it nearly free, so you graduate out of the early economy.
The Composting Throne is the eco endgame and carries a grime penalty.

**Rates are tiered, like real utilities.** First 150 L/month at 2¢, next 300 at
4¢, everything beyond at 7¢. Waste gets progressively more expensive.

---

## Cleanliness

Grime runs 0–100, driven by use plus **+0.5/day** ambient — enough that coming
back after three months is funny, not enough to be a debt.

| Grime | State | XP |
|---|---|---|
| 0–19 | Spotless | ×1.25 |
| 20–49 | Lived-in | ×1.0 |
| 50–74 | Grim | ×0.8 |
| 75–89 | Rank | ×0.65 |
| 90–100 | **Biohazard** | ×0.5 |

Floor is 0.5×, never zero. Biohazard gets flies, a sickly tint, and an
achievement — the failure state should be screenshot-worthy.

Cleaning items are ledger records and **use water**, so a filthy bathroom costs
you on the bill too:

| Item | Price | Effect | Water |
|---|---|---|---|
| Scrub brush | $3 | −15 grime | 8 L |
| Bleach | $6 | −35 grime | 4 L |
| Deep-clean kit | $15 | −100 grime | 25 L |
| Air freshener | $4 | +10% XP for 24h | 0 |
| Plunger | $8 | clears a clog | 2 L |
| Flapper | $4 | fixes a leak | 0 |
| Dye test | free, monthly | reveals a silent leak | 0 |

---

## Events, and the real-world hook

Real bathrooms go wrong in specific, cheap-to-fix, expensive-to-ignore ways.
That's the whole mechanic. Events are **cost-shaped, never gate-shaped**, which
is what makes them legal under rule 1 — including clogs, which don't block a
flush, they make you flush twice.

| Event | Real basis | Effect | Fix | How you find out |
|---|---|---|---|---|
| **Silent leak** | a running toilet wastes ~200 gal/day; ~10% of homes have one | +L/day, **announces nothing** | Flapper $4 | your weekly meter delta looks wrong |
| **Running toilet** | the loud kind | more +L/day | Flapper $4 | obvious, announced |
| **Clog** | — | every flush costs 2× water until cleared | Plunger $8 | announced |

The silent leak is the good one, and the point of the whole system: **the way
you catch it in the game is the way you catch it in life.** Notice the meter is
higher than usual, run a dye test, replace the flapper. That's verbatim EPA
guidance, delivered as a puzzle instead of a lecture.

Guard rails, because an invisible penalty is easy to get wrong:

- The **weekly meter reading is the tell**, so the game rewards reading your
  statement. That's the habit worth building.
- Damage is capped — one leak can't cost more than roughly one month's typical
  bill, however long it runs.
- Leak odds are **visible**, not random cruelty: fixtures carry a condition
  stat, flappers wear out, and worn parts raise the odds. Preventive
  maintenance is a real strategy.
- The first leak anyone ever gets comes with a hint.

**Calendar events** give the app a real-world heartbeat and cost nothing to
produce: Fix a Leak Week (March), World Water Day (22 March), World Toilet Day
(19 November). The last one is a UN observance about global sanitation access —
worth treating straight rather than as a gag, in an app called Flushes.

**Where facts are allowed to appear:** only on the statement, attached to a
number the player is already looking at. *"412 L this month. A running toilet
wastes that in half a day."* Never a popup, never a nag. The design principle
is that the bathroom is modelled accurately enough that learning to play it
teaches the real thing — so no self-reported "did you fix your toilet?"
checkboxes, which are unverifiable and preachy.

---

## The statement

The economy's sink, its feedback loop, and its best share card — and it's
**fully derived**, so it ships before any write path exists.

Currency is **Loose Change**, denominated in cents so bills read like bills.
Earnings surface as *you found 43¢ on the floor*.

**Weekly meter reading** (Sundays) — litres, rolls, delta on last week. Small,
shareable, and the thing that catches leaks.

**Monthly statement** (the 1st) — the actual charge:

```
        FLUSHES UTILITY CO.
        Statement — July 2026
        @dame.art

  Water           412 L    $16.48
  Sewer service            $ 4.12
  Paper          4.2 rolls $10.50
  Service fee              $ 2.00
                           ──────
  Total due                $33.10

  ▼ 12% less water than June
  You use less water than 78% of flushers.
```

Auto-deducted. A short balance puts you in **arrears**, which blocks *shop
purchases only* — never flushing, never anything social. Slightly shameful,
entirely recoverable.

**The eco leaderboard** falls straight out: lowest litres per flush over 30
days, minimum 20 flushes. A different board from most-flushes, so people who
aren't power users have something to win.

**Tuning targets** — fit the numbers to these, not the other way round:

- The bill is ~50% of a typical player's income.
- First upgrade affordable in 3–4 weeks.
- Each fixture tier pays for itself in 3–5 months.
- A maxed, efficiently-played setup cuts the bill ~70%.
- Ordinary play never trends to zero.

---

## Passing TP — the only reaction

There is no like. The single reaction primitive is generosity.

- **Spare a square** — from a free daily allowance (~20 sheets) that doesn't
  touch your stock and doesn't roll over. The everyday tap; costs nothing.
- **Pass a roll** — 200 sheets from your own supply. Rare, generous,
  notification-worthy.

Received sheets are **real stock**, so the social graph is the main supply line
and the answer to "I'm out" is to ask a neighbour, not to grind. Counts come
from Constellation backlinks (already TODO idea 4); reusing `app.bsky.feed.like`
gives zero counts and pollutes the user's Likes tab.

Abuse is self-limiting — gift rings can't exceed the daily allowance per user
however they're arranged. Cap per-subject-per-giver so nobody dumps everything
on one flush.

---

## Levels

Titles carry the theme: Porcelain Novice → Regular → Seasoned Sitter → Bowl
Custodian → Master Plumber → Lord of the Loo.

XP is per-flush cash's sibling: same class table, same daily multipliers,
multiplied by grime. Bonuses attach to streak length, emoji variety across a
week, odd hours (`/stats` already computes peak hour), and efficiency.

---

## Where state lives

| Layer | Contents | Storage |
|---|---|---|
| **Derived** | XP, level, grime, water, paper, cash, streaks, the statement | none — a function of flush history |
| **Ledger** | purchases, item uses, bill payments, repairs | `im.flushing.ledger` |
| **Social** | TP gifts | `im.flushing.reaction` |

Everything derivable is derived. The payoff: **every existing user has a level,
a water bill, and a leaderboard position the moment this ships.** No migration,
no backfill, no empty state.

Two new collections, both additive:

```
im.flushing.reaction   subject (strongRef → flush), kind, sheets, createdAt
im.flushing.ledger     kind (buy|use|pay), sku, qty, cost, createdAt   (key: tid)
```

Scope becomes `atproto repo:im.flushing.right.now repo:im.flushing.reaction
repo:im.flushing.ledger`. **Add both at once** — a scope change forces
re-consent for every existing session, and doing it twice bounces everyone to
their PDS twice.

**Performance:** derivation is O(records). Derive client-side for the signed-in
user; add a materialized game-state view alongside `get_flushing_stats()` for
leaderboards and other people's profiles. Same pattern that took the stats
route from 620 lines to 123.

---

## Open questions

1. **The day boundary.** The cap and the statement both need one; the record
   can't express it. Fix is an optional `tz` on a v2 flush record — additive, no
   migration, and it closes the peak-hour bug (TODO idea 3). Worth doing while
   the scope change is already open.
2. **Is grime public?** Visible on other profiles is both a strong motivator
   and a strong repellent. Lean private with an opt-in flex.
3. **Retroactivity.** XP counts all existing history — that's the launch gift.
   Bills are **not** backdated; nobody opens the app owing $400 on flushes made
   before the game existed. Leaks don't backdate either.
4. **Re-consent.** Give it a heads-up screen, not a silent redirect.

---

## Build order

Steps 1 and 2 need no scope change and no writes.

1. **Constants, derivation, XP, levels, daily cap.** Pure functions over
   existing records. Every user gets a level on day one. Also the first thing
   here worth unit-testing, which the repo currently has none of.
2. **Water and paper metering, weekly reading, monthly statement.** Still fully
   derived. The receipt, the eco leaderboard, and the best share card in the app
   land before a single write.
3. **Scope change (both collections), then `im.flushing.reaction` and TP
   gifting.** The social loop.
4. **`im.flushing.ledger`: shop, fixtures, cleaning, grime.** The economy closes.
5. **Events: leaks, dye tests, clogs, fixture condition.** Needs the ledger and
   the statement, so it goes last — and it's what makes the statement matter.
6. **Arrears, achievement payouts, calendar events.**

**Deferred by decision:** the visual bathroom, decor, and custom profile
experience; seasons and prestige resets; anything purchasable with real money.
