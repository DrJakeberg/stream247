# Operations

## Primary Surfaces

- `/live?tab=control` for current broadcast state and operator actions
- `/live?tab=status` for incidents, drift checks, destination health, audit visibility, and the as-run
  log of the last 24 hours (*On air, last 24 hours*)
- `/live?tab=moderation` for moderation presence and check-in history
- `/api/health` for basic service health
- `/api/system/readiness` for broadcast readiness and drift-relevant status
- `/api/as-run` for what was on air in any window of the last 90 days (since M76)

## Watch First

- worker heartbeat freshness
- playout heartbeat freshness
- destination readiness
- current asset selection reason
- transition state and next-asset probe status
- crash-loop protection state
- open critical incidents
- active SSE connections reported as `sseConnections` in `/api/system/readiness`
- container restart deltas in the soak monitor log

### Open problems: what is wrong and what to press (since M90)

- `Live → Control` opens with **Open problems**, on a phone too (above y = 1 400 px at 390 px wide).
- A stale or missing worker or playout heartbeat is its first entry: the worker and playout cannot
  report their own death, so the web computes these two from the heartbeats every time the page is
  drawn. Each says how long ago the process was last heard from and the command to restart it
  (`docker compose restart worker` / `playout`; on Portainer, restart that container). A heartbeat is
  stale after 240 s (worker) or 60 s (playout; in HLS mode a fresh program feed also counts). The same
  windows and the same function (`packages/core/src/heartbeat.ts`) decide the Live page, `/api/system/readiness`
  and the containers' healthchecks, so the three never disagree.
- Every critical incident ends with *What to do*: one action from the catalogue in
  `packages/core/src/incident-actions.ts`, looked up by fingerprint when the card is drawn.
- *Current and next* says in plain words whether the next item is checked and ready; the engine's
  fields (transition state, queue version, next-item check, transition target) are under *Details*.
- Incident messages carry absolute UTC times, never "2 minutes ago": the card's own age line is the
  live one.
- An open incident stays however old it is: a new incident deletes only resolved ones beyond the newest
  100 (M126; before, an open one beyond them went too, unresolved, and left *Open problems*).
- `Live → Status` says under *System readiness* whether the worker and playout reported within the
  last few minutes instead of a fixed sentence, with no open incident and, while either is silent,
  under the open incidents too.
- The playout container's healthcheck uses the same verdict, so in HLS relay mode a fresh program feed
  keeps it healthy even when the playout loop's own heartbeat is older than 60 s; a hung loop is still
  ended by the loop stall ceiling (`STREAM247_LOOP_STALL_TIMEOUT_SECONDS`).
- The sidebar and Live chips read *Not connected to Twitch* while no Twitch account is connected (the
  live status cannot be asked), and *Checking* only while a connected account has not been asked yet.

## Common Operator Actions

- restart encoder
- refresh overlay/slate payloads without restarting the encoder
- rebuild the visible current / next / queued runtime state on the next playout cycle
- recover staged outputs immediately instead of waiting for the next natural transition
- switch to fallback
- pin asset on air
- skip current asset (the pool carries on after the skipped item; in a pool with several sources the
  next source's next item plays, as it would have at the item's end; skipping a pinned item ends the
  pin, and the pool carries on from its own position, which a pin does not move)
- play an item now, or as an insert, without taking the channel off air
- resume schedule control
- acknowledge and resolve incidents

### Operator controls, with and without the relay (since 2.1)

With the relay (`STREAM247_RELAY_ENABLED=1`) the uplink holds the Twitch connection and the playout
only feeds the relay, so a playout restart reconnects nothing. Without it (direct RTMP) the playout's
own ffmpeg publishes, and a restart puts the reconnect standby slate on air for one playout cycle
(`selectionReasonCode=scheduled_reconnect`). After the slate the playout chooses as if nothing were on
air: a running Pin or Fallback, else a running insert from its beginning, else a queued Move next, else
the pool's next item. Under the relay no operator action shows that slate.

- **Play now** and **Play insert** queue the chosen item as an operator insert (the two differ only in
  their audit entry, `playout.play-now.requested` / `playout.insert.requested`). The next playout cycle
  (within about 15 s) resolves the item and then switches straight to it: `playout.process.start`
  with `reasonCode: operator_insert`, no slate, in either mode. An item that has not been played
  recently can take a minute or more to resolve (yt-dlp, Twitch); the item on air keeps playing
  meanwhile. While the insert plays, the pool's next items are prepared as usual. When the insert ends
  (its end, its duration bound, a feed watchdog) the pool continues the item it cut, 10 s before the
  cut, when that is a local file or a cached Twitch archive (since M124, *Continuing an interrupted
  item* below); a remote archive or a YouTube video is not continued, and the pool goes on after it.
  Play now does not move a pool's position either, so a pool item played by hand can still come round
  as the pool's next item. Both take a queued Move next out. Chat cannot
  skip it: skip votes are paused while it is pending or on air (*Chat skip votes* below, since M79).
- Play now and Play insert are refused for the item already on air (with the relay, Restart plays it
  again from its beginning), while a Live Bridge is pending or on air (the takeover ends an insert;
  release it first, also when a Pin is still running under it), while a Pin or Fallback holds the air
  (it comes before an insert; Resume first), for an item held out by a Skip or Remove next (Resume clears the hold), and for a Twitch
  archive that is not downloaded yet while *While a replay is still downloading, play it from Twitch*
  (Settings → Operations → Replay cache) is off: the playout never waits for a download, so it could
  not start it. An archive too large to cache streams from Twitch and is accepted.
- An insert that is cleared before it aired is logged as the runtime event `playout.insert.dropped`
  and an audit row of the same name, with a `reason`: `preempted` (a Pin or Fallback is running),
  `live-bridge` (a Live Bridge took the air), `unavailable` (the item is no longer ready or is
  skip-held), `prepare-failed` (it could not be
  resolved; the item on air stays on air, the error is in the entry), `start-failed`,
  `destination-missing`. The admin adds an audit row (no runtime event) when the operator drops a
  pending insert: `replaced` by a newer Play now, `cancelled` by Resume schedule.
- An insert that is on air and cannot be prepared again (a Soft restart of it, or a redeploy of the
  playout container, while its source does not resolve) is covered by the fallback like any failed item,
  and the cycle after that ends it: runtime event and audit row `playout.insert.ended` with `reason:
  prepare-failed` and the error, then the schedule continues. Before, the insert stayed selected and was
  resolved again on every cycle, with the fallback on air until Resume schedule.
- **Move next** queues an item for the end of the item on air and plays it to its end, also when it is
  not from the running pool's sources. A Skip starts it at once (without the relay after the slate).
  With the relay a Restart restarts the item on air and leaves Move next queued; without the relay the
  slate comes first and the queued item starts right after it. **Replay previous** queues the last item
  that left the air for another one — at its end, or cut short by a Play now or a Skip — as Move next
  (2.1 records it at every switch and natural end; before, it stayed empty). The control room shows it
  as *Previous item*. **Remove next** holds the next item out for an hour, in a hold of its own (since
  M89): a Skip of the item on air or a passed chat skip vote leaves it standing, and the item after the
  removed one comes next. Before M89 both shared one hold, so either of them lifted it and the removed item
  aired next. A Pin, Fallback, Move next or Replay previous of the removed item lifts the hold, Resume
  schedule clears it, and Play now refuses the item while it holds.
- **Pin on air** and **Temporary fallback** put the chosen item, or the global fallback, on air for
  the override minutes (fallback: an hour): with the relay the next cycle switches to it, and pinning
  the item on air keeps it running; without the relay the slate comes first. When the pin ends — its
  minutes run out, or Resume with the relay — a pinned item from the running pool's sources plays on to
  its end as the pool's item, and any other item gives way to the pool's next item. Skip current ends
  the pin (below). Pinning an item that a Skip holds out lifts that hold; the pin would not take the air
  otherwise.
- **Resume schedule** clears a Pin or Fallback, a pending or running Play now / insert, a queued Move
  next, a skip hold and a Remove next hold, and is enabled while any of them is in effect (since M120;
  before, only while a Pin, a Fallback or an insert was). With the relay
  the next cycle hands back to the pool: a running insert gives way to the pool's next item (if that is
  the insert's item itself, it plays on and counts as the pool's item), a pinned pool item plays on.
  Without the relay the slate comes first, then the pool's next item. A Resume that clears only a skip
  hold, a Remove next or a Move next restarts nothing, with or without the relay: those change what comes
  next, not what is on air.
- **Operator holds** on the *Current and next* panel of the live view lists what the actions above still
  hold, with the time left (since M120): "Pinned on air: … for 42 more min", "Fallback on air: …",
  "Play now: … takes the air at the next playout cycle", "Move next: … plays next", "Skipped: … stays out
  for 2 h 5 min more", "Removed from next: … stays out for 1 h more", and a Refresh scenes or Rebuild
  queue that waits for the next playout cycle. A hold that ran out is not listed. Before, a Skip's hold
  or a Remove next kept an item out for up to four hours without a trace on the page.
- **Skip current** holds the item on air out for the override minutes and moves on to the pool's next
  item (or a queued Move next): with the relay at once, without it after the slate. When a Pin or
  Fallback holds that item on air, Skip also ends the override (since M78; before, the pinned item
  started again from its beginning and only Resume took it off air). The schedule then continues as
  after any Skip: the pool goes on from its position, which a pin does not move, so after a pin of the
  pool's running item that is the item after it, otherwise the pool's next item. The audit row
  `playout.skip.current` says "the Pin was ended by Skip" (or the Fallback). A Pin set but not yet on
  air is left alone: Skip skips the item before it, and the pin then takes the air.
- **Live Bridge** takes the air at the next cycle once it is requested, ahead of every other control.
  The takeover ends an operator insert (since M78): one on air is cut and not continued after the
  release (runtime event `playout.insert.ended`, `reason: live-bridge`), a pending one is dropped
  (`playout.insert.dropped`, `live-bridge`, with its audit row). Before, the insert on air started
  again from its beginning after the release, and a pending Play now aired whenever the bridge was
  released. On release the schedule continues with the pool's item the bridge cut, where it was cut
  (local files and cached archives, since M124), else the pool's next item; a Pin, Fallback or Move
  next still in effect applies as usual. The planned reconnect of direct mode still restarts a running
  insert from its beginning (unchanged; see Soft restart below).
- **Chat skip votes** (`!skip`, Studio → Engagement, *Viewer control*) apply the same Skip, without
  the override part: while a Pin or Fallback holds the air (since M78), or the operator's Play now /
  Insert is pending or on air (since M79), no skip vote starts or counts, a vote that passed just before
  the worker saw the override or insert is not applied (runtime event `chat.skip.paused` with `hold`
  `asset`, `fallback` or `insert`; audit row `chat.skip.refused`), and the bot answers in chat at most
  once a minute (one cooldown for all three), in the channel language (since M80), for example "The
  operator has pinned this item — skip votes are paused until the pin ends." or "The operator is
  playing an insert — skip votes are paused until it ends." Votes count again once the override or insert ends; an insert still ends as before
  (its end, the operator's Skip, Resume schedule, a Live Bridge). An insert that is no longer what is
  on air does not pause votes: while the fallback covers an insert that could not be prepared again,
  `!skip` counts. A pool's automatic insert and a cue
  point insert are the schedule's, not the operator's: chat can skip them as any other item. The worker
  sees a new Pin or insert, and its end, at its next cycle (up to about 30 s): votes in that window count
  or stay paused, and a vote that passes is judged on the row when it is applied. A passed vote is also
  not applied when its item has left the air by the time the worker applies it (up to one worker cycle
  later), or when a Skip already holds that item out (runtime
  event `chat.skip.stale`; nothing is written, so an operator's Skip in between stands). Under a Live
  Bridge nothing is on air to skip: votes do nothing and the bot stays silent, also with a Pin still
  running underneath. The next-item poll (`!1`, `!2`, ...) and viewer requests are not paused.
- **Soft restart** and **Hard reload** restart the encoder. With the relay the item on air (or the
  running pin or insert) starts again from its beginning — a Restart is asked for, so it keeps no
  position (M124). Without the relay the
  slate shows and the playout then chooses as described above: the running Pin or insert from its
  beginning, else a queued Move next, else the pool's next item (a pool item on air is not restarted).
  The planned reconnect of direct mode (every few hours) cuts the item instead: a pool's local file or
  cached archive continues 10 s before the reconnect (since M124).
- A Soft restart, Hard reload, Force reconnect, Recover outputs or Refresh pressed while a playout cycle
  is running is carried out by the next cycle (since M89). A cycle can take a minute (an inline resolve,
  the queue probes, the start), and its last write used to clear the request it had never read, so nothing
  happened although the admin had answered "requested". Each write of the cycle now clears only the
  request the cycle read (`decideCycleEndRestartFlag`, `decideCycleEndPendingAction` in
  `apps/worker/src/playout-boundary.ts`); a newer one stays, and without the relay the reconnect window
  keeps its start as before. The same for a skip vote the chat applies meanwhile, and for a Play now
  pressed while a start fails: the failure drops only the insert it tried to start. A request written
  while that cycle was already switching to the next item, before the new ffmpeg started, counts as done
  by that start (since M105): it was aimed at the item the switch took off air, and kept, it restarted
  the new item from 0 on the next cycle as an operator restart nobody pressed.
- The admin's own actions no longer clear each other's Refresh or queue rebuild (since M120): a Skip
  pressed right after Rebuild queue, or a Soft restart after Refresh scenes, used to wipe the request, and
  a Move next turned a waiting Refresh into a rebuild. A request stays until the cycle that carries it out
  clears it, and a Refresh and a rebuild asked for one after the other are both done by the next cycle
  (`addPendingPlayoutAction` in `packages/core/src/operator-precedence.ts`).
- **Force reconnect** restarts the encoder into the reconnect window without the relay. With the relay
  it is refused: the uplink reconnects by itself (the planned reconnect interval, the encoder-stall and
  destination-stall watchdogs). Since M90 the button is greyed out with the relay on.
- **Soft restart**, **Force reconnect** and **Hard reload** cut the picture and ask first (since M90):
  the question says what happens and what viewers see (with the relay a short cut while the Twitch
  connection stays up; without it the stream drops for a moment). Cancel sends nothing. Refresh scenes,
  Rebuild queue and Recover outputs stay one tap.
- **Recover outputs now** marks staged outputs ready. Without the relay it restarts the playout so
  they rejoin (slate, then as above). With the relay the programme is not restarted: the uplink takes
  the outputs back on its next cycle by restarting the uplink process of each output's rendition, so the
  outputs that share that rendition (Twitch, for one) reconnect once.

### Continuing an interrupted item (since M124)

An item of the pool on air that leaves the air without being asked to keeps its position, and the pool
continues it there when it is on air again:

- **Kept:** ffmpeg or the container dies (also a repin or a host restart), a feed watchdog ends a
  stalled feed, *Play now* / *Play insert*, a Pin or Fallback of another item, a Live Bridge, a dated
  block of another pool taking over, the planned reconnect of direct mode. **Not kept:** the item's end
  (also its duration bound), *Skip current* or a chat skip, *Soft restart* / *Hard reload*; in direct
  mode also *Force reconnect* and *Recover outputs*, which reach the playout as the same restart request.
  A dated block of the same pool takes the pool's next item, and the cut one is not continued. A *Play
  now* or Pin of the cut item itself that runs to its end clears its point.
- **Where:** 10 s before the cut. An item that aired less than 2 minutes starts from its beginning; one
  with less than 2 minutes left is not continued, the pool takes its next item.
- **How long:** until the pool is on air again, at most 24 h after the cut. One point per pool; it goes when
  the pool's position names another item (another of its items started).
- **Which items:** local files and Twitch archives in the replay cache (a cached archive with a point is
  kept on disk, `vod.cache.kept` with `reason: "resume-point"`). A remote archive, a YouTube video, a
  Pin, an insert and a live source are not continued: the pool goes on after them, as before M124. A
  cached archive removed from the cache anyway (the size cap, by hand) before it is continued starts
  from its beginning that once (`playout.resume.not_seekable`), and its point is given up.
- **What viewers see:** the title, the chat and `/channel` read as for any start; the Next card, the
  overlay's chapter title, the duration bound and `/channel`'s *Now* count from the item's beginning,
  not from the restart. The week view and *Up next* on `/channel` do not plan a pending point: they show
  the pool's next item until the continued one is on air.
- **What the log says:** `playout.resume.point` at the exit (`exit`: `cut`, `failed`, `ended`,
  `open-failure`, with `positionSeconds`), `playout.resume.start` with `startOffset` when it continues,
  `playout.resume.not_seekable` when the file is no longer a file on disk (it then starts from 0). The
  as-run log reads "resumed at 1:15:10" (`as_run_log.start_offset_seconds`). A continued item that fails
  again before it aired 2 minutes drops its point; one continued twice without airing 2 minutes (a file
  that no longer opens, after the M94 retry; a spot that takes the container down) is given up and the
  pool takes its next item. So a broken spot in a file cannot loop.

```sh
docker compose exec -T postgres psql -U stream247 -d stream247 -At -c \
  "SELECT resume_points, current_start_offset_seconds FROM playout_runtime"
```

## What Viewers Read: The Channel Language (since M80)

One setting, the channel language (`Admin → Settings → Channel language`, the setup wizard's instance
step, or `CHANNEL_LANGUAGE` in the environment, which beats the saved value), decides the language of
everything the product itself says to viewers. `en` is the default, `de` is German; any other value
counts as English.

When a change arrives:

- Saved in Settings or the wizard, it needs no restart. The chat bot, the Twitch title and the public
  page pick it up with their next refresh, and the picture with the next playout cycle, whether a
  programme, a Live Bridge or the standby or reconnect slate is on air. Since M102 the slate's scene
  picture is rebuilt on every cycle like its plain-text lines, so a language or time zone change reaches
  it, and its poll, skip and game panels, without waiting for the next programme.
- `CHANNEL_LANGUAGE` is an environment value and is read when a container starts. Changing it means
  recreating the containers (`docker compose up -d`, or a redeploy in Portainer), like any other
  environment change.

What follows the language:

- the on-air picture: the chip on the lower third (`Now Playing` / `Läuft gerade`), the next card
  (`Next` / `Als Nächstes`, the next video's expected start `about 17:30` / `ca. 17:30` or a block's time
  range, `Nothing scheduled` / `Noch nichts geplant`), the countdown,
  the next-item poll and the skip bar, and the chat game panels
- text mode and the standby slate (the `Now:` / `Jetzt:` and `Next:` / `Als Nächstes:` lines ffmpeg draws
  when no scene picture is on air)
- the standby, reconnect and Live Bridge texts the worker writes when nothing titled is on air
- every chat bot reply (`!here`, `!game`, the skip-paused lines, `!commands`, `!now`, `!next` and the
  answers to `!request`)
- the Twitch title when no asset is on air
- the public page `/channel`, including the name of the time zone (`Central European Time` /
  `Mitteleuropäische Zeit` instead of `Europe/Berlin`), and its calendar feed `/channel.ics`

What does not:

- **Your own content is never translated**: asset and block titles, categories, scene text layers, the
  ticker, source names, and any headline you wrote in the studio. One exception follows from the
  built-in rule below: a title, category or source name that is exactly one of the product's own
  English texts is shown in the channel language.
- **Command words** stay as they are in every language: `!here`, `!skip`, `!request`, `!game`, the
  game ids, `stop`, `!1`, `!2`, `!commands`, `!now`, `!next`.
- **The admin interface stays English**, including the texts it shares with the air: the as-run log
  and the playout state keep `Replay standby`, `Scheduled reconnect`, `Live Bridge` and `Live input`,
  and the sources list keeps `Local Media Library`; viewers get the channel language's words for them
  on the picture, in the Twitch title and on the public page.

The studio's built-in headlines (`Stream247`, `Replay stream`, `Always on air`, `Insert on air`,
`Scheduled reconnect in progress`, `Please wait, restream is starting`) are stored in the database in
English and are not migrated. A stored value that still equals its built-in English default counts as
not customised and is shown in the channel language; anything else is shown exactly as written. So a
German channel that never touched the headlines gets German headlines, and to keep one of the English
defaults on a German channel, change it by a character. The studio shows what airs (since M104): under a
headline field that still holds a built-in default it reads *Viewers see:* with the channel language's
text, its (i) names that text as the value an empty field falls back to, and the scene summaries in
Studio → Scene and Live → Control show the headlines as viewers read them.

The same rule covers the names the product writes in English for the admin — `Replay standby`,
`Stand by`, `Scheduled reconnect`, `Live Bridge`, `Live input` and `Local Media Library` (the local
library's source name, which every scan writes again, so it cannot be renamed) — wherever they reach
viewers: as a title, a category or the source label on the picture, in the Twitch title and on the
public page. The rule compares the text, not who wrote it, because the playout and queue state do not
record that. So an asset, a block, a category or a source that you named exactly like one of the texts
in this section is shown in the channel language as well (`Stand by` as an asset title reads `Gleich
geht’s weiter` on a German channel; in English, `Replay standby` reads `Stand by`). Change it by a
character to have it shown as written.

The standby state has one name per language: `Stand by` / `Gleich geht’s weiter` (chip, title, Twitch
title, public page), with the headline `Stand by, we’ll be right back` / `Kurze Pause – gleich geht’s
weiter`. The public page no longer prints the playout's status message, which is written for the
operator (`Crash-loop protection is active.`); it shows `Playing now.`, `The stream is starting, back
in a moment.` or `The channel is off air right now.` instead. The status message is unchanged on the
admin pages.

One text is written once and then kept: an ingested item without a title is stored as
`<source> item` / `Video aus <source>` in the language set at that sync, and a later language change
does not rename it.

## Symptoms And Immediate Actions

### What was on air at a given time?

Since M76 every playout process run writes one row to the as-run log (table `as_run_log`): start and
end in UTC, what aired (title as aired, asset, source, the block on the schedule, and its pool when the
pool's rotation picked the item), why it was picked (`reasonCode`: `scheduled_match`, `global_fallback`,
`operator_insert`, ...), how it was fed (input kind: local file, remote stream, video+audio pair, live
input, generated slate; YouTube's `formatId` and `formatCandidate`), planned seconds (the item's known
duration) against aired seconds, and why it ended (`natural-end`, `duration-bound`, `switch`, `skip`,
`operator-restart`, `feed-watchdog`, `scheduled-reconnect`, `crash-loop-reset`, `destination-missing`,
`stopped`, `failed` with the exit code, `process-gone`). Rows are kept 90 days and survive redeploys,
which the container logs do not. Start every incident analysis here instead of in `docker logs`.

- Console: `/live?tab=status`, panel *On air, last 24 hours*, newest first; times in UTC with the
  channel's time zone beside them (the schedule's clock, so "19:38" on the schedule is that column).
- API (owner, admin, operator, moderator, viewer): `GET /api/as-run?from=<ISO>&to=<ISO>&limit=<n>`,
  default the last 24 hours and 200 rows, at most 1000; `truncated: true` means narrow the window.
  `from` and `to` set to the same moment answer the question directly:
  `/api/as-run?from=2026-10-01T19:38:00%2B02:00&to=2026-10-01T19:38:00%2B02:00`.
- SQL on the host (read-only; timestamps are ISO text in UTC and compare as text):

  ```bash
  docker compose exec -T postgres psql -U stream247 -d stream247 -c "
    SELECT started_at, ended_at, target_kind, title, source_id, pool_id, reason_code, input_kind,
           format_id, planned_seconds, aired_seconds, end_reason, exit_code
    FROM as_run_log
    WHERE started_at <= '2026-10-01T17:38:00.000Z'
      AND (ended_at = '' OR ended_at >= '2026-10-01T17:38:00.000Z')
    ORDER BY started_at DESC;"
  ```

Reading the rows:

- `ended_at = ''` is the run on air now. There is never more than one: a row a crash or a redeploy left
  open is closed as `process-gone` when the playout comes back up (or at the next start), so its end is
  the boot time and its aired seconds are an upper bound.
- `target_kind = 'fallback'` where a programme was expected is the fallback bridge, a fallback tier or
  the operator's Fallback; `reason_code` says which (`generic_fallback` or `global_fallback` for the
  bridge and the tiers, `operator_override` for the Fallback button; a Pin is `operator_override` with
  `target_kind = 'asset'`). A run of short `failed` rows with the same `exit_code` is a crash loop; the
  matching `playout.process.exit` log line, while it still exists, has the stderr. A spawn that failed
  (no ffmpeg binary, `EAGAIN` under process pressure) is a `failed` row with the error code
  (`ENOENT`, `EAGAIN`) as `exit_code` and no aired time.
- `pool_id` is set only when the pool's rotation picked the item (`reason_code = 'scheduled_match'`). A
  fallback, an insert, a Pin or a Move next inside the block carries the block but no pool, even when
  the item comes from one of the pool's sources.
- `aired_seconds` of an ended row matches `ranForMs` of its `playout.process.exit` line to the second.
- A row's `end_reason = 'switch'` after a Pin, Play now or fallback, `skip` after a Skip or a chat skip
  vote, `operator-restart` after Restart or hard reload (and, without the relay, Recover outputs and
  Force reconnect): the web asks the playout for all of them with one restart request, and the row
  tells them apart. Without the relay the reconnect slate comes first: the item's row ends as above,
  then a short `reconnect` row ends as `switch` when the next item starts. A Skip written while a
  playout cycle is still running can lose its restart request to that cycle's last write; the next cycle
  then moves off the skipped item as a plain switch (`plannedReason: switch` on its exit line), and the
  row ends `skip` all the same.

### Playout degraded

- a noisy input (an FFmpeg printing hundreds of error lines a minute) costs at most one database write
  at a time per kind since M112: the runtime's last stderr sample and heartbeat at most every 2 s, each
  FFmpeg error incident at most every 10 s with the latest line (the feed-input incident one write at a
  time, without the 10 s), one destination failure write at a time, so a destination's failure count
  grows per write, not per line. Every line still goes to the container log (`playout.ffmpeg.stderr`, `uplink.ffmpeg.stderr`). A
  write that fails is logged as `ffmpeg.stderr.write_failed`; before M112 such a burst exhausted the
  connection pool and crashed the playout loop

- open `/live?tab=status`
- inspect `selectionReasonCode`
- inspect `fallbackTier`
- inspect destination readiness
- inspect last FFmpeg stderr sample
- inspect `restartCount`, `lastExitCode`, and `crashCountWindow` in `/api/system/readiness` or the soak monitor log
- distinguish planned reconnects from recovery: planned reconnects report `selectionReasonCode=scheduled_reconnect`, while FFmpeg failures usually increment `restartCount` with a signal or exit code such as `SIGBUS`, `128`, or `8`
- in HLS program-feed mode, treat `playoutTransient=true` as a local playout recovery window, not a Twitch reconnect, as long as `uplinkStatus=running`, `programFeed=fresh`, `destination=ok`, and `uplinkUnplannedRestarts` has not increased
- when relay/HLS is enabled, a fresh `programFeed.updatedAt` now counts as active playout liveness for `running`, `recovering`, and `switching`; do not treat a quiet FFmpeg stderr stream by itself as an outage while `programFeed=fresh` and `uplinkStatus=running`
- if the playout container accumulates zombie FFmpeg or yt-dlp processes, recreate it: the image runs Node under `tini`, which reaps them, so an accumulation means the container is not running the shipped entrypoint
- if the soak monitor reports `container-restart-check-failed`, inspect `docker compose ps`, `docker inspect --format '{{.RestartCount}}'`, and recent logs for the service it names (`web`, `worker`, `playout`, `uplink` or `relay`) before restarting the soak
- `container-restart-count-reset service=<service> baseline=<old> restartCount=<new>` in the soak monitor log means that service's `RestartCount` fell, through a `docker restart` (the relay watchdog's, or a hand's) or a recreate; the monitor takes 0 as the baseline (Docker only sets the count back to 0, so a count above 0 at that sample is already a restart of the restart policy), so a restart of the restart policy fails the soak (M126). The start itself is logged next to it (`container-started-again`, or `docker-daemon-restart` when every service started again)
- `playout.stop.deadline_exceeded` means an FFmpeg did not exit within 20 s of being stopped (a hung mount, uninterruptible I/O) and the playout started its replacement without it. When that process exits later, `playout.process.exit_ignored` is logged and nothing else happens; before M95 that late exit cleared the replacement's state and a third FFmpeg was started onto the same feed. Before M105 it could also mean an FFmpeg that had ended during its own start (a YouTube item refused at once while the database answered slowly): that exit went unhandled, the next cycle bridged the fallback for the item it still called on air and waited the 20 s for an exit that had already happened. Since M105 such an exit is logged and handled like any other (`playout.process.exit`, and the item is tried once more when its input could not be opened), and a stop of a process that has already ended returns at once (`playout.stop.already_exited`)
- for what aired around the failure, read the as-run log first (*What was on air at a given time?*
  above): it survives the container restart that the logs do not

### Replay cache: what the log says since M62

- `vod.cache.job.start` carries `timeoutMs` (effective), `configuredTimeoutMs` and `durationSeconds`:
  a background download gets at least the replay's running time, capped at one day, so a five-hour
  VOD is not killed at the configured floor (`TWITCH_VOD_CACHE_DOWNLOAD_TIMEOUT_SECONDS`, 1800 s in
  `.env.production.example`).
- `vod.cache.kept` with `reason: scheduled-within-retention` means a replay that just finished stays on
  disk because a block within `retentionHours` draws from its pool; `vod.cache.released` is the old
  path and still runs for everything else.
- `playout.twitch-cache.failed` with "Command timed out" now means the download could not keep up with
  real time for the whole running length of the content — a network problem, not a short fuse.

### Remote VOD reaches its end without EOF

- remotely streamed VODs (CloudFront-backed Twitch assets too large to cache) can reach their end
  without ffmpeg receiving EOF; when the asset's duration is known, the playout ends it
  deliberately once elapsed playback passes duration plus a margin, on the same planned-transition
  path a natural boundary takes
- a `playout.duration_bound.end` runtime event at an asset end is that planned transition, not a
  fault; no incident accompanies it
- `uplink.encoder_stall.restart` or `playout.feed_audio.restart` firing at almost every asset end
  means the bound is not firing for those assets — check that their `durationSeconds` metadata is
  present; assets with an unknown duration fall back to the watchdogs by design
- local-library files get their duration from `ffprobe` at scan time (M96), once per file version
  (size + modification time), so an unchanged file is never probed again; a scan spends at most
  30 s probing (less with a short loop stall timeout), probes nothing while a directory of the library
  cannot be read, and leaves the rest to the next scans, so a large first scan fills in over a few
  cycles (runtime event `local-library.durations.probed` with `probed`, `failed`, `deferred`,
  `unanswered`). A file ffprobe reads but finds no duration in stays unknown until it changes and
  counts as the 30-minute estimate in the schedule preview. A probe that gets no answer (the 10 s
  timeout on a busy disk or a slow mount, ffprobe that cannot be started) stores nothing: the file keeps
  what it had and is probed again after 30 minutes, without holding up the files after it (since M105;
  before, such a file stayed unknown until it was touched)
- tuning: `PLAYOUT_DURATION_BOUND_MARGIN_SECONDS` (default 15) — seconds past the known duration
  before the deliberate end; keep it generous, because cutting duplicated last-frame is invisible
  while cutting real content is not. Since M56 part 2 this margin — like every watchdog threshold —
  is also settable in Admin → Settings → Operations ("Watchdog thresholds"); a value saved there
  wins over the env variable, and the GUI enforces the safe range (5–120 s here)

### PostgreSQL stopped or restarting (since M86)

- a database stop, restart or crash no longer takes the channel off air: the worker, playout and
  uplink processes keep running, ffmpeg keeps playing the input it already has, and the next cycle
  after PostgreSQL is back reconnects by itself. The log shows `worker.loop.crashed` followed by
  `worker.loop.database_unreachable` (with `outageMs`) for each cycle that could not reach the database
- when ffmpeg ends during the outage, the playout writes what that means (nothing on air, a Play now or
  Insert ended) as soon as the database is back, before the first cycle reads the state
  (`playout.exit_write.kept`, then `playout.exit_write.reapplied`). Before M105 that write was lost, and
  an operator insert that had ended during the outage aired again from 0 after it
- after five minutes of consecutive cycles that could not reach the database, a process gives up
  (`worker.loop.database_outage_exit`) and exits, so the restart policy brings up a fresh one; in the
  playout container that ends the programme until the database is back
- a cycle that fails while the database answers is recorded as the incident `<mode>.loop.crashed` and
  never counts towards that exit, as before
- opening a database connection, or waiting for a free one in the process's pool, gives up after 15 s,
  so a cycle that needs a new connection fails instead of waiting until the 300 s stall guard. A query
  already running on an open connection is not bounded by this: a database that hangs mid-query (a
  paused container) still ends in the stall guard's exit. A pool wait that times out while the database
  is up but busy counts towards the five minutes like an outage
- the containers' healthchecks read the database, so they report unhealthy during the outage; Compose
  restarts a container only when it exits, never because it is unhealthy. The processes' own
  five-minute healthcheck rule (since M103, below) does not count a check that could not read the
  database, so during an outage only the rule above ends a process
- web: a start while PostgreSQL is down or still starting is retried on the next request; no web
  restart is needed. The schema bootstrap waits at most 5 s for any table lock (an older release still
  writing during an upgrade) and retries a lost deadlock or lock wait, four attempts in all

### A process stops proving it is alive (since M103)

Compose restarts a container when it exits, never because its healthcheck reports unhealthy, and there
is no autoheal. So each process asks the question its own container healthcheck asks
(`node apps/worker/dist/index.js healthcheck <mode>`, `apps/worker/src/healthcheck.ts`) after every
cycle (at most once a minute), and exits once the answer has been "unhealthy" for five minutes in a
row; the restart policy
(`unless-stopped`) then starts a fresh one (owner Q7, `apps/worker/src/health-self-restart.ts`).

- worker and uplink: a stale or missing heartbeat counts, and for the uplink also a failed uplink. The log
  shows `worker.health.unhealthy` (with `mode` and the reason) when a streak begins and
  `worker.health.self_restart` before the exit; the warning incident `<mode>.health.self-restart` says
  what failed and closes once the area is healthy again
- playout: only while its programme does not advance. In HLS relay mode that is the feed on disk (not
  fresh); a playout whose feed advances is never restarted by this rule, however its own heartbeat or
  status reads. Without the HLS feed there is nothing to measure, so only a playout with no ffmpeg
  running restarts itself
- never counted, because a restart cannot change it: crash-loop protection (below), an uplink waiting out
  its watchdog backoff or without a configured output, and the uplink's "Program feed is failed" (the feed
  is the playout's). A check that cannot read the database starts the five minutes again
- a self-restart is a Docker restart: the soak monitor's restart counts see it and fail the soak, as for
  any other container restart

### A frozen process restarts (since M114)

The rule above needs a running event loop. A process whose event loop is blocked, or one that was
stopped (SIGSTOP), never gets to its own check. So the worker, playout and uplink containers run
`node apps/worker/dist/supervisor.js <mode>`, which starts `index.js <mode>` as its child
(`apps/worker/src/process-supervisor.ts`). The child sends a heartbeat every 10 s from its own event
loop; after five minutes without one the supervisor kills it (SIGKILL) and exits, and the restart
policy starts the container again. No Docker socket is involved.

- the log shows `worker.supervisor.frozen` (with `mode` and `silentForMs`) before the kill, and the next
  process logs `worker.health.frozen_restart` and raises the warning incident
  `<mode>.health.frozen-restart`, which closes once the area is healthy again
- the next process learns of the kill from a marker the supervisor writes to
  `/var/tmp/stream247-frozen-<mode>.json`, in the container's writable layer, which the restart keeps, also
  with a tmpfs on `/tmp` (M126); only where `/var/tmp` is missing or not writable it takes the temp
  directory, and `STREAM247_SUPERVISOR_MARKER_DIR` overrides both. A read-only root file system leaves
  `/var/tmp` unwritable: there, set the variable to a directory on a volume, or a tmpfs on `/tmp` loses the
  marker in the restart
- the container healthcheck still calls `index.js healthcheck <mode>` directly; nothing changes there
- not covered: `docker pause` freezes the supervisor too, and the relay (below)
- a compose file of your own that still says `command: ["node", "apps/worker/dist/index.js", ...]` keeps
  working without the supervisor; take the commands from `docker-compose.yml` to get it

### Relay is not answering (since M114)

The relay image holds only the mediamtx binary, so it cannot run a healthcheck, and its pin stays as it
is. Instead the worker asks the relay's API (`http://relay:9997`) every cycle while something uses the
relay: the uplink reads the programme from it (`STREAM247_RELAY_ENABLED=1` with
`STREAM247_UPLINK_INPUT_MODE=rtmp`), or live sources publish into it. Program-feed mode (relay on with the
default `hls` input) passes no programme through the relay, so with live sources off the worker does not
ask (M126); with *Video sources on the stream* on, the snapshots of a pushed camera in a scene layer still
come from the relay, and that use is not watched. After two minutes without any answer it raises the
critical incident `relay.unreachable` (log `relay.unreachable`); the card says to run
`docker compose restart relay`. The incident closes on the first answer again (log `relay.reachable`), or on
the next cycle once nothing uses the relay any more.
A relay that crashes is restarted by `restart: unless-stopped` as before.

Since the M114 follow-up the service `relay-watchdog` restarts a relay that runs but does not answer
(`apps/worker/src/relay-restart.ts`). It asks the same API every 30 s, needs no database, and after three
minutes without an answer restarts the relay container of its own Compose project through the Docker
socket (log `relay.watchdog.restart` with `attempt`). Further restarts wait 5, 10, 20, 40, then 60 min
(log `relay.watchdog.hold`), and the sequence starts again after 30 min of answers. A relay that was
stopped or paused (`docker compose stop relay`, `docker pause`) is left alone. So is a relay that has not answered once since
the watchdog started or since its last restart (log `relay.watchdog.never_answered`): that points to the
configuration (another network, `api: no`), not to a hang. The watchdog finds itself by its hostname
(Docker's default, the container id) and the relay by the Compose labels, so it does nothing with a
`hostname:` override, `network_mode: host` or `docker stack deploy` (log `relay.watchdog.relay_not_found`). The
watchdog asks whatever the relay is used for, in program-feed mode too. Each restart is a `docker restart`,
which sets the relay's `RestartCount` back to 0: the soak monitor logs `container-started-again
services=relay` (and `container-restart-count-reset` when the count was above 0), so a run without
`SESSION_COOKIE` passes with failure at best; with it, and while something uses the relay, the worker's
critical `relay.unreachable` at two minutes fails the run before the watchdog acts at three
(`docs/deployment.md`, *Upgrading To 2.4*). To switch it off, stop the service
(`docker compose stop relay-watchdog`); the incident above still reports a hanging relay while something
uses it.

### Restarts back off (since M103)

- crash-loop protection (three failed ffmpeg exits within ten minutes) still waits for a playable item.
  The first reset of a streak happens at once, as before; each further one waits longer: 15 s, 30 s,
  1 min, 2 min, 4 min, then 5 min. The incident says whether playout restarts by itself and at which UTC
  time. Soft restart under Live → Control → If something is stuck skips the wait
- the uplink watchdog follows the same sequence per output profile; the first restart is immediate.
  For a fault that is dark already (never encoded, `out_time` frozen, every destination in error) a
  repeat holds that profile's process stopped until its pause is over (`uplink.watchdog.backoff` with
  `fault`, `attempt` and `backoffMs`; the restart incident names the UTC time). While every profile
  waits, the uplink status is `failed` with the reason "waiting out its restart backoff after a watchdog
  restart"
- a timestamp storm is a picture still on air, so its repeat is not held (since M105, review finding
  R4): the process keeps running through the pause, the incident *Uplink input timeline came apart* says
  until when (`uplink.discontinuity_storm.restart_waits`), and only a storm that still lasts then is
  restarted, stopped and started in the same cycle. A storm that ends meanwhile costs no restart; an
  `out_time` that freezes during the wait is dark and restarted as above
- the channel's own network outage does not count (since M105, review finding R35). While a running
  profile has a destination in error, while a profile is held and before every dark-fault restart, the
  uplink asks whether the hosts it publishes to can be reached (the M82 check: a TCP connection to the
  output's host and port, at most once in 10 s). A dark-fault restart while none can be reached, or
  after an outage was seen since the fault began, restarts at once, is not counted and holds nothing
  (`uplink.watchdog.network_outage` when the outage is first seen, `uplink.watchdog.network_outage.uncounted`
  per restart; the incident says so; a check that itself fails is no evidence either way and logs
  `uplink.watchdog.network_check_failed`). When a publish host answers again after such an outage, every hold
  ends and every streak starts over (`uplink.watchdog.network_back`). Without a public publish host
  (a local restreamer) there is nothing to ask, and the restarts count as before
- the reconnect after a dropped connection does not count either (since M109). The DUT's nightly blip
  (about 00:02 UTC) is not such an outage: it is a forced reconnect of the internet line (a new public
  IP), every open connection dies, and the line is back within seconds, so the check above finds the
  publish host and says the network is up. Twitch can still refuse the new publish for minutes (ffmpeg:
  `Error opening rtmp://…: I/O error`; 3 min 14 s on 2026-10-09, when the restarts counted and held the
  uplink 15 s and 30 s). When a profile had been on air for ten minutes (its process had encoded and run
  that long, so no streak was running) and then gets a dark fault, every dark-fault restart of that
  profile in the five minutes from the fault's beginning restarts at once, is not counted and holds
  nothing, also for the processes started in those five minutes (`uplink.watchdog.reconnect_grace.uncounted`
  with `outputProfile`, `fault` and `faultAgeMs`, the time since the fault began; the incident says so and
  names the five minutes in UTC). After the five minutes the backoff applies as above, counting from the
  first counted restart. A profile that never delivered (a wrong stream key from the start, a new output)
  gets no grace, and an output changed during the five minutes ends it: the new output's restarts count
  from a new streak. With the default thresholds the five minutes hold at most 8 uncounted restarts (a
  blip costs one to three); a refusal that lasts gets one such window, and then the holds grow as above.
  The window also begins under a network outage the check sees, but the end of the outage does not
  lengthen it. A blip within ten minutes of any other start of the uplink gets no grace either, the planned
  reconnect in particular (every 48 h by default, `PLAYOUT_RECONNECT_HOURS`, counted from the running
  process's start): since a blip that costs a restart restarts that count, the night after a blip without
  any restart has its planned reconnect due at the blip. A blip that costs a single restart now logs that
  line instead of nothing
- a hold ends early when that output's destinations, address or stream key change under Studio →
  Output → Output destinations (`uplink.watchdog.hold_ended`, reason `output-changed`; the restart
  incident says so), and with a restart of the uplink container (`docker compose restart uplink`)
- a streak ends after ten minutes without a new trigger since the last restart, and with a new process:
  the backoff lives in the process's memory
- the cost: a dark fault that keeps coming back on a working network is dark for longer between
  attempts, up to five minutes

### An external service fails or hangs (since M87)

- the worker cycle runs its integration steps one by one (disk watermark, source syncs, the Twitch
  heal, sync, live status and EventSub, chat, the chat games). A step that throws costs that step: the
  log shows `worker.step.failed` with the step's name, the warning incident `worker.step.failed.<step>`
  opens, and the next step runs. The heartbeat and the incident sweep follow the steps, so a Twitch or
  source failure no longer turns the worker unhealthy. The next run of that step that succeeds closes
  the incident
- a step that has failed on every run for 30 minutes also sends an alert to the Discord webhook or
  e-mail configured under Admin → Settings ("Worker step <step> keeps failing", with the last error),
  and again every 30 minutes while it goes on failing; a run that succeeds ends the count (since M105,
  review finding R2: before M87 a crashing cycle alerted, and isolating the steps had taken that away).
  A shorter failure stays an incident. The count lives in the worker's memory, so a restart starts it
  again
- a step failure that cannot be recorded because the database is gone ends the cycle as before, and
  the PostgreSQL outage rules above apply
- every Twitch request of the worker gives up after 10 s ("… did not answer within 10000 ms."), so a
  Twitch that accepts a connection and never answers is one failed step, not a cycle held until the
  300 s stall guard restarts the process
- each yt-dlp listing and metadata call of the YouTube and Twitch source syncs gives up after 2 min
  (clamped to half the stall guard). Since M112 a call starts only when its whole 2 min still end
  before the cycle's deadline, 80 % of the stall guard after the cycle's start (240 s by default); no
  timeout is ever cut short, so a slow but healthy listing is never reported as failed for lack of
  time. A source without room is not synced in that cycle (nothing about it is written, its items
  stay) and goes first in its sync's next run (`source.sync.deferred`); several waiting sources take
  turns, longest waiting first. When the Twitch sync had to wait, the YouTube sync of the next cycle
  makes its first call and leaves one call's 2 min for Twitch before any further one; if Twitch still
  got no call, the next YouTube sync leaves it the time before its first call too. So the two syncs
  take turns whenever the cycle has room for one call after the earlier steps. A call that runs out of its 2 min is a host that does not answer:
  reported as failed as before, then the source is left alone for 10 min (`source.sync.paused`;
  changing the source's URL ends the pause). A chapter probe starts only when its whole 30 s fit too
  (`asset.chapters.deferred` otherwise). So a dead host costs one call per 10 min and the cycle stays
  below the stall guard. With the 300 s default two listings fit one cycle; more slow sources than that
  are synced over several cycles. If the earlier steps of a cycle leave less than one call's time
  before the deadline (only with a stall guard set near its 60 s minimum), the syncs wait for a faster
  cycle and say so with `source.sync.deferred`

### Alert mail needs TLS (since M127)

- the alert e-mail (Admin → Settings, SMTP) uses implicit TLS on port 465 and requires STARTTLS on every
  other port, with or without a login. Before M127 a server on another port that offered no STARTTLS (or a
  path that stripped it) got the login and the alert in plain text
- a server that offers no STARTTLS, typically a plain-text relay on the LAN on port 25, now gets neither:
  the delivery fails, the log shows `alert.delivery` with the e-mail failed, and the warning incident
  "Alerts are not reaching a channel" (`alerts.delivery`) names the SMTP error. A Discord webhook still
  delivers. There is no setting to send without TLS: turn on STARTTLS at the relay, use its port 465, or
  alert through Discord. There is no test button: the first alert after the update shows whether the
  configured server still takes it

### Twitch asks for a reconnect (since M87)

- when Twitch refuses the stored refresh token of the bot account (HTTP 400 `invalid_grant` or
  "Invalid refresh token": the grant was revoked, the password changed, or the token is too old), the
  worker sets the connection to error with the text "Twitch refused the stored refresh token…" and opens
  the critical incidents `twitch.refresh.failed` and `twitch.reconnect.required` ("Reconnect Twitch"),
  and sends the alert "Reconnect Twitch" when that entry opens (since M105, review finding R2; the
  proactive refresh five minutes before the token runs out is where a refusal is usually found). That is
  the only alert for a refused token: the reconciliation and schedule-sync warnings are sent for their
  other refresh failures only.
  Title, category, schedule sync and emote-only stay paused, and chat cannot sign in once the access
  token has run out, until the account is reconnected under Admin → Settings → Twitch accounts; the
  first worker cycle after the reconnect closes both incidents. While the connection is in error the
  worker also stops polling the live status (it reads "unknown") and leaves EventSub alone, as it does
  for any connection in error. The
  connection heal leaves such a record alone, because the access token can still validate for a few
  minutes and healing it would only flap the status
- a refresh that fails for any other reason (Twitch down, a timeout, a 5xx) opens
  `twitch.refresh.failed` and leaves the status as it is; the next cycle retries. A refused refresh
  token of the broadcast channel's own account opens `twitch.refresh.failed` naming that account, and
  its status stays as it is (an error status there would lock its refresh out); title, category,
  schedule and emote-only wait for the next cycle, which tries that refresh again
- the worker writes only the fields it owns to a Twitch connection (tokens, sync times, live status), and
  only while the connection is still the one it read at the start of its step (since M127). When a
  disconnect, a reconnect or an account switch under Admin → Settings → Twitch accounts happened while it
  was waiting on Twitch, the write is dropped and the log shows `twitch.connection.write.dropped` with
  `account` (`identity` or `broadcaster`) and `writer` (`token-refresh`, `schedule-sync`, `heal`,
  `refresh-refused`, `metadata-sync` or `live-status`). The operator's change wins; nothing to do. Before
  M127 such a write could bring a disconnected account or a replaced token back
- a failed team sign-in with Twitch (a stale or missing state cookie, a refused consent, a code that does
  not exchange, a member without a grant) is recorded in the audit trail as `twitch.login_rejected`, at
  most once per kind of failure per minute and ten per minute in all; a row written after a quiet spell ends
  with "(N more of this kind since the last such row)". A Twitch account without a grant has its own kind, so
  made-up codes cannot hide a real refused sign-in. It no longer sets the bot
  connection's error (since M127; before, every failure wrote `twitch.error`). Anyone can cause these by
  opening the callback address, so a burst is noise, not a fault; the type is outside the protected part
  of the trail and cannot push sign-ins, grants or deletions out of it

### Crash-loop protection active

- with a playable item selected, playout restarts by itself after the backoff the incident names (since
  M103, "Restarts back off" above); without one it waits for a playable item
- inspect the latest playout incidents and the as-run log for the item that keeps failing
- skip that item or take its source out of the pool; Soft restart then starts at once without waiting
  out the backoff

### Destination cooling down or staged

- inspect the destination panel in `/broadcast` for cooldown timers, staged outputs, and the latest failure sample
- let the next natural transition bring staged outputs back when continuity is more important than immediate fanout recovery
- without the relay, use `Recover outputs now` only when an immediate encoder restart is acceptable;
  with the relay it leaves the programme alone, but the uplink restarts the process of each recovered
  output's rendition on its next cycle, so the outputs sharing that rendition reconnect once

### Twitch sync unhealthy

- confirm the bot account is connected and the broadcast channel is set (Admin → Settings → Twitch
  accounts); `twitch.metadata.waiting-for-broadcaster` is expected in a split setup until the channel
  owner connects — chat and moderation keep running through the bot meanwhile
- check managed credentials or `.env` fallback
- review Twitch incidents in `/live?tab=status`; "Reconnect Twitch" means the stored refresh token was
  refused (see *Twitch asks for a reconnect* above)

### Old Twitch schedule segments stay up (since M113)

- the incident `twitch.schedule.delete.failed` (warning, twitch) means Twitch refused or did not answer
  the delete of one or more segments whose block run is no longer planned (a block deleted, moved or
  shortened); the message names how many and Twitch's answer (`status 500`, `status 429`, a timeout).
  Viewers may still see those segments on the channel's schedule
- nothing to do in most cases: the segments stay in the stored list and the next schedule sync, within
  15 minutes, deletes them again (a segment planned again in the meantime is updated, or created anew
  when Twitch no longer has it); a sync with none left closes the incident (while schedule sync is
  off or waits for the broadcaster, it stays open). A 2xx or a 404 counts as
  deleted. A segment whose start has passed is dropped after a failed delete and only logged
  (`twitch.schedule.segment.delete_failed`, `kept: false`), as it is no longer an upcoming entry
- open for hours: check the incident's answer. `status 401` or `403` points to the account that writes
  the schedule (see *Twitch sync unhealthy* above); delete the segment by hand in the Twitch creator
  dashboard under *Schedule* if it must go at once. Before M113 such a segment stayed on Twitch
  unnoticed

### A block that runs past midnight (since M88)

A block such as Monday 23:00 for two hours is one block everywhere, although the schedule lists its
after-midnight part on Tuesday:

- cuepoints count from the block's start and fire once per run; one that aired before 00:00 does not air
  again after it (before M88 every such cuepoint aired a second time)
- the Twitch schedule gets one segment per run, at the block's real start. Before M88 the sync also
  posted a segment a day late (Monday 23:00 again on Tuesday 23:00); the first sync after the upgrade
  deletes those. Each segment is recorded as soon as Twitch accepts it, so a sync that fails half-way does
  not create the same segments again on the next run
- the overlap check compares the after-midnight part with the next weekday: a Tuesday 00:00 block
  collides with Monday 23:00-01:00, a Monday 00:00 block does not. A saved schedule that hid such an
  overlap still loads and plays; the schedule editor marks both blocks. A save is refused only for an
  overlap the saved block takes part in, so other blocks stay editable, and an edit of one of the two
  goes through once it ends the overlap. *Clone day* is checked the same way since M105: an empty
  target weekday is not enough when a cloned block past midnight meets the next weekday's first block.
  On air the later start wins at 00:00, as before
- the week lens counts scheduled and projected minutes on the day they fall on (60 + 60, not 120 + 120)
- a replay of the block's pool stays cached while the block is on air after midnight, also with a cache
  retention shorter than a day

### Dated and one-off blocks (since M93)

`Program → Schedule → Day`, field *Runs*: *Every week* (no dates, every block before M93), *Between
dates* (first and last date) or *Once* (one date; the weekday follows from it). Dates are in the channel
zone and bound when the block starts.

- a dated block takes over the part of a weekly block it overlaps, and the weekly block continues around
  it: weekly 18:00-22:00 with a dated 20:00-21:00 airs 18-20, the dated block, then 21-22. So "the next
  10 days at 20:00" can be saved on a channel filled around the clock. Two weekly blocks, or two dated
  blocks whose dates meet, are still refused as an overlap
- on air (since M105) the dated block takes the air at its start: the video running then is cut, as-run
  end reason `switch`, and the dated block's pool starts. At its end the same happens the other way: its
  own video is cut and the block on air next (the weekly block coming back, or the next block) starts.
  The cut comes with the first playout cycle after the minute (every 15 s) plus the time the new video
  takes to prepare; the video on air keeps playing until then, and the worker logs
  `playout.schedule.takeover`. A first video that cannot be prepared yet (a Twitch archive still
  downloading with `TWITCH_VOD_CACHE_ALLOW_REMOTE_FALLBACK=0`, a resolve that fails or times out) moves
  the cut to the cycle where it is prepared; the video on air plays on meanwhile, never a fallback in its
  place, and if it ends first the block starts as at any boundary. The same holds while the block has no
  video to pick (its pool empty, or every source held by the breaker). The worker logs
  `playout.schedule.takeover_deferred` once when the cut starts to wait. Between two weekly blocks nothing
  changes: the video on air finishes first. A dated block with nothing after it lets its last video finish
  too. Changing the start or length of the dated block on air (or of its whole series) cuts nothing: the
  block goes on with its video and gives the air back at its new end. On the night the clock goes back
  (a channel zone with daylight saving time), the repeated hour cuts nothing: where the wall clock brings
  back the block a dated one interrupted, and then the dated block, the video on air plays on. A Pin, a Fallback, a Play
  now or Insert and the Live Bridge keep the air past a dated block's start as they do past any block
  change; when they end, the schedule goes on as after any override and nothing is cut then. A video
  started by Move next or Replay previous is cut like a scheduled one, and a queued Move next follows
  the new block's first video. Before M105 the video on air always finished first, so a one-off under a
  multi-hour archive could pass without airing while Twitch and `/channel` announced it
- on air, `/channel`, the week lens and Twitch all read the same air windows: Twitch gets one segment per
  window (the weekly block's second part keyed `<key>@<minute>`), a dated run only on its dates, so a
  10-day run shows days 1-7 at once and days 8-10 as the 7-day window rolls
- the weekly block keeps its start, so its cuepoints count from it; a cuepoint that falls into the dated
  part is skipped, and one that aired before the dated block does not air again when the weekly block
  comes back. The live view's cuepoint count (*Live*, fired/total, next and due) counts the same way since
  M118; before, it counted the skipped one too and could name it as due
- "Daily" between two dates creates a block only on the weekdays those dates contain; a pool used by a
  dated block continues where it stopped the evening before (owner decision 5.1 Q2)
- before saving, the form says what the block takes over (since M119): "Takes over 20:00–22:00 from
  Evening on 10 days (Thu 1 Oct to Sat 10 Oct); Evening continues at 22:00." *For how many days* sets the
  last date from the first (10 days from 1 Oct ends on 10 Oct)
- an edit with *Apply to repeat set* gives every copy the same dates, so it is refused when a copy's
  weekday is not between them, with those weekdays named (since M119; before, such copies were saved
  and never aired). Turn the toggle off to give one occurrence its own dates
- a block whose last date has passed airs no more and stays listed, faded and marked *Ended 10 Oct*,
  until it is re-dated or deleted (*Hide ended* filters it out); dates that lie entirely in the past are
  refused on save. A block crossing midnight on its last date still runs into the next day
- changing the channel zone reads every date in the new zone; nothing is converted
- an image older than M93 (2.1.0, or 2.2.0-rc.1) ignores the dates and airs every such block every week,
  ended ones included, and its whole-state writes erase the dates. Before a reverse repin, list and delete
  every dated and one-off block (`docs/deployment.md`, *Upgrading To 2.3*, *Rollback to 2.1.0*)

### Week view (since M97)

`Program → Schedule → Week` shows the next seven days from today, each headed with its date (*Sat 3 Oct*)
and its scheduled time in hours (*24 h scheduled*).

- each block shows the first video it will play. A pool carries on across its blocks in time order with
  the worker's own rotation: three videos and two blocks of one pool, the second block starts with video
  2. Before M97 every block started from the pool's stored position, so each day showed the same first
  video
- on today's card a block that has ended reads *Aired earlier today* and takes nothing from its pool; the
  block on air is filled from when the video on air ends (since M118; before, from now), or from now when
  nothing plays. A video on air whose length is not known yet counts as 30 minutes
- a video that runs past its block delays the next block when that one takes the air without a cut (a
  weekly block after a weekly block, as on air): the next block's first video starts when it ends (since
  M118; before, on time). A block it covers completely reads *Covered by the item before*. A dated block
  still starts on time and cuts it
- a block past midnight is listed once, on the day it starts, as *23:00 → 01:00 Sun*; the next day still
  counts its hours. The first day keeps a block that started the evening before (*23:00 Sat → 01:00*)
- a weekly block cut by a dated block is filled only in its air time: the video running when the dated
  block starts is cut there, and the next one starts when the weekly block comes back. The dated block's
  own last video is cut at its end when another block takes the air there (since M105, as on air), so
  it no longer reads *Ends 20m late*; a block followed by a weekly block, or by nothing, still may. When
  the dated block uses the weekly block's pool, its videos come between the two parts in the pool's order
  (since M118; before, both parts of the weekly block took theirs first)
- a Twitch video whose download failed is left out until its cache cooldown ends (30 minutes by default,
  Settings → Operations → Replay cache), as the worker skips it; the block says how many it skips (since
  M118; before, the week listed it)
- a 24 h block of clips of a few seconds is projected to its end (since M118; before, it stopped after
  5 000 clips, about 4 h of 3-second clips)
- *Repeats inside block* says why, with numbers: *6 min of video for a 24 h block: plays ≈ 240 times. Add
  videos to Abendprogramm.* A pool that alternates between sources says when one source runs out first
- *Edit block* (in an opened block) opens the day lens at that block's form; *Add block* (above the days)
  opens *Add schedule block* on today's weekday
- *Replace existing schedule blocks* under *Quick-start templates* asks before it deletes the week;
  *Cancel* leaves every block as it is

### The public programme on `/channel` (since M100)

The public page shows, in the channel language:

- *Now*: the video on air with its times, a progress bar and the time left (*12:34 left*). Without a video
  on air (standby, a live input, the playout down) it shows the block the schedule has now; with the playout
  down it is headed *Scheduled now* instead of *On air now*
- *Up next*: the next 24 hours video by video, from the same projection as `Program → Schedule → Week`
  (each pool carries on with the worker's rotation). Consecutive videos of one block are one card showing
  the next video, with *4 more videos* to unfold; the list runs across midnight without a break, and a
  programme that goes on the next day under the same title and pool (a daily 24-hour block) stays one card
  (since M123; before, one card per day). A block
  with nothing to play is listed with its own times. The block on air continues after the video on air,
  and a block the video on air runs into starts when it ends unless it is a dated block (since M118)
- a video on air whose length is not known yet is still *Now*, with only its start (*since 20:00*), no
  progress bar; *Up next* goes on after a 30-minute estimate, or from now once that has passed (since
  M118; before, *Now* showed the block and *Up next* listed a video from now that was not on air)
- *The next 7 days*: each day's blocks with their times; a dated block is marked *Special*
- times in the viewer's own time zone, as the browser reports it, with the channel time beside them when
  the zones differ (*20:00 to 22:00 channel time*); the days are the viewer's days
- *Add the schedule to your calendar* links to `/channel.ics`, a calendar feed of the coming week (one
  event per block, in UTC) that calendar apps can subscribe to; it is public like the page

The operator's queue (*Play now*, *Insert*) is not shown in *Up next*; the projection is the schedule's.
A pool's own inserts (an ident every N items) are not listed or counted as videos either (since M105,
review finding R24), but the time they take is kept: the video after one starts when it ends. The *Now*
card still names an insert while it is on air.
While nothing plays, the on-air next card names the next block and adds how soon it starts:
`20:00-22:00 · in 25 min` under an hour, `· in 3 h` under a day. While a video plays it names the next
video instead (since M107, below).

### The public status JSON: `/api/channel/live` (since M128)

`/channel` loads `GET /api/channel/live` once, then follows `/api/channel/live/stream` (server-sent events,
a `state` event every 5 seconds) and polls the JSON every 10 seconds only while the stream is down. Both
are public and carry the same snapshot. The fields below are a contract that only ever gains fields;
`playout.message` left the answer when the contract was written. Times are ISO 8601 instants in UTC.

| Field | Type | States |
| --- | --- | --- |
| `generatedAt` | string | when the server built the snapshot |
| `timeZone` | string | the channel's IANA zone (`Europe/Berlin`) |
| `locale` | string | `en`, `de` |
| `timeZoneLabel` | string | the zone as a viewer names it, in `locale` (`Central European Time`) |
| `watchUrl` | string | the Twitch channel URL, or empty without a usable broadcaster login |
| `playout.status` | string | `idle`, `starting`, `running`, `switching`, `degraded`, `recovering`, `failed`, `standby`, `reconnecting` |
| `playout.currentTitle` | string | the title on air, or empty |
| `playout.transitionState` | string | `idle`, `prefetching`, `ready`, `switching` |
| `playout.overrideMode` | string | `schedule`, `asset`, `fallback` |
| `playout.message` | - | removed in M128: the operator's status text is not public |
| `currentAsset` | object or null | the video on air, or `null` |
| `nextAsset` | object or null | the video queued next, or `null` |
| `currentScheduleItem` | object or null | the block the schedule has now, or `null` in a gap |
| `nextScheduleItem` | object or null | the next block, or `null` |
| `programme.now` | object or null | what *Now* shows, or `null` |
| `programme.next` | array | *Up next*: the next 24 hours, one entry per block run |
| `programme.week` | array | *The next 7 days* |

The answer also carries `overlay`, `engagement` (its `recentEvents` list is always empty since M127: no chat
lines and no alert events reach an anonymous reader), `activeScene`, `queuedAssets` and `queueItems`. They
are there today, `/channel` does not read them, and they are not part of the contract: build nothing on them.

- **Cache:** the JSON answers from one body shared by every caller for 5 seconds (`cache-control: public,
  max-age=` the seconds left), so polling cannot load the database: at most 12 state reads a minute. A
  failed read is not cached: the answer is `503` with `{"message": "The channel status is unavailable
  right now."}` and `cache-control: no-store`, the web log has `[channel-live] state read failed:`, and
  the next request reads again.
- **Limit:** 120 requests a minute per address, cached answers included. Beyond that the answer is `429`
  with `{"message": "Too many requests. Try again shortly."}`, a `retry-after` header in seconds and
  `cache-control: no-store`; `/channel` keeps its last snapshot meanwhile. The address is the last
  `X-Forwarded-For` entry, the one the nearest proxy wrote (M125), as for the sign-in limits. Behind a CDN
  or a second proxy that is the CDN's or proxy's own address, so the viewers behind one CDN edge share one
  allowance; the limit itself has no setting. Cloudflare does not cache a path like `/api/channel/live` by
  default: to let it carry the polling, add a Cache Rule for this path that respects the origin's
  `max-age`, and watch the proxy's access log for `429` answers after an upgrade. A caller that reaches
  `web` directly on port 3000 is keyed on its own socket address, which Next.js writes into
  `X-Forwarded-For` when the request has none; only a request with neither that header nor `X-Real-IP`
  would share the `unknown` allowance.
- The limit has a store of its own, so a flood of addresses here cannot push the sign-in limits out.
- The stream `/api/channel/live/stream` is neither cached nor limited by this; it reads the state for
  each connection every 5 seconds.

### What the on-air Next card and `!next` name (since M107)

The next card on the picture, the `Next:` / `Als Nächstes:` line of text mode and the slate, and the chat
bot's `!next` all name the same thing: the video that airs when the one on air ends. Before M107 the card
named the next schedule block (its first video and its window, `16:00-00:00`) while `!next` named the next
video, so during a long archive the picture announced the programme at 16:00 and the chat the next video.

- Normally that is the next item of the playout's queue, from the time the item on air
  is expected to end: its start plus its length, `about 17:30` / `ca. 17:30`. Without a known length (a
  library file whose length was never read, a Live Bridge) the card shows the label alone and `!next`
  names the video without a time.
- An item is not cut where its weekly block ends. When it is expected to end in the next block, the next
  block's pool picks what follows, as the worker will (the same rotation and holds), and the card names
  that video.
- A dated or one-off block cuts the item on air at its start and at its end (M105). When it starts before
  the item on air ends, its first video is next, from the block's start. A dated block whose first video
  cannot take the air yet (still downloading, its source held by the breaker) waits as the worker waits:
  its video is next without a time while it can still cut in, and with nothing to take the air with the item
  on air plays to its end and the block current then follows it.
- A *Play now* / *Insert* that is waiting to start is next, without a time; a *Move next* follows the item
  on air whatever block is current then; after an insert, the video the schedule continues with is next. A
  *Play now* / *Insert* on air is not cut by a dated block, so what follows it is the pick of the block
  current at its end.
- When the next block's pool has the video on air as its next item (two pools that share a source keep
  their own positions), the worker starts it again at its end, and the card names it.
- While a *Pin on air* or a *Temporary fallback* holds the air, no video is named: the item may start again
  or be cut when the minutes run out, which the worker decides then. The card shows today's next block with
  its window, and `!next` names the same title with the block's start.
- While nothing plays (the standby or reconnect slate), or when nothing can be predicted, the card falls
  back to today's next block with its window, and `!next` names the same title with the block's start. A
  block card is never titled with the video on air; the block's name stands in for it.
- `!next` counts an item as playing in every state the card is drawn over it, `recovering` included (a Pin,
  a fallback, the first cycle of a *Move next*), where `!now` names that item too (since M123; before, it
  said the channel is on a short break).

Not yet the same: the admin's scene preview (the overlay studio, `/api/scenes`) still names the queue's next
item under the next block's window, as before M107. The prediction needs the worker's picks, and the preview
is built by the web app; a later milestone moves it over.

The time is an estimate (`about`): an item's length is what the library says, and a stall or a slow
start moves the real start.

### A Twitch archive names the wrong game (since M108)

Twitch archives are listed without chapters; the chapter backfill asks yt-dlp for each one's chapter list,
a few probes per worker cycle. When Twitch returns no chapter list, yt-dlp makes up one chapter named after
the VOD's current game, from offset 0 to the end, and while the VOD is still being recorded that is the game
being played at that moment. Before M108 that answer was final: on the DUT on 2026-10-06, 41 of 46 archives
held one such chapter, and the overlay named "Just Chatting" for an archive that had moved on to another game.

- A probe-filled list of one chapter at offset 0, any list probed while the VOD was still being recorded
  (an empty one included) and any list stored before M108 is provisional. It is probed again two hours
  after its last probe (`CHAPTER_BACKFILL_PROVISIONAL_RECHECK_SECONDS`, `0` turns this off). A longer
  answer replaces it at once, an answer of the same length that differs replaces it as the newer word. A
  list of several chapters is final once an answer taken after the recording ended has produced, replaced
  or repeated it; a single chapter once a second such answer repeats it, or after the third answer that
  produced or replaced it.
- An empty or shorter answer and a failed probe leave the list as it is and do not move it towards final (a
  throttled hour must not make a partial list final); the list is asked again every two hours until an
  answer confirms or replaces it. yt-dlp's "still being recorded" is believed only within 48 hours of the
  archive's first listing, Twitch's longest broadcast.
- Six counted rechecks at most: every recheck counts, whatever it answered and also when it failed, except
  an answer yt-dlp marks as still being recorded and a failure within those 48 hours. A list that reaches
  six is kept as it is and never asked again, so a broken extractor or a deleted VOD does not cost a yt-dlp
  call every two hours, from the address the archives are also played from. Six leaves room for the
  longest chain that settles a list (three answers) and as many that say nothing.
- These rechecks wait behind new items and failure retries, inside the same per-cycle budget.
- A list edited under the asset's *Chapters* panel is never probed again and never replaced, also when the
  edit is saved while a probe runs. Deleting every chapter hands the archive back to the backfill, which
  probes it within a few cycles and counts its rechecks anew. One exception from before M108: a list an
  operator saved while a probe was running could end up marked as probe-filled; *Before the repin* under
  *Upgrading To 2.3.1* in `docs/deployment.md` finds those, and saving the list once more makes it the
  operator's.
- When chapters arrive for the item on air, change what the chapter on air says, or the worker restarts in
  the middle of an item, the runtime log shows one `playout.chapter.boundary`, for the chapter on air; the
  boundaries before it are not replayed. When two boundaries pass within one cycle, only the later one is
  logged. The Twitch category follows the chapter on air either way.

Where the probe-filled lists of the Twitch archives stand (`level` 0 = no answer taken after the recording backs
the list yet, 1-2 = that many such answers produced or replaced it, 3 = final; any list at 0 and a single chapter
below 3 are still provisional unless `capped`, which means six counted rechecks used up and final as well):

```bash
docker compose exec -T postgres psql -U stream247 -d stream247 -c "SELECT a.chapters_probe_settle_level AS level, jsonb_array_length(a.chapters_json::jsonb) AS chapters, a.chapters_probe_rechecks >= 6 AS capped, COUNT(*) FROM assets a JOIN sources s ON s.id = a.source_id WHERE s.connector_kind = 'twitch-channel' AND a.chapters_probe_status = 'ok' GROUP BY 1, 2, 3 ORDER BY 1, 2, 3"
```

### The clock change (since M101)

The schedule runs on the wall clock of the channel zone, also on the two nights the clocks change (owner
decision). A block airs while the clock shows its times, so in Europe a block in 02:00-03:00 is skipped on
the spring-forward Sunday in March and airs twice on the fall-back Sunday in October, and a block across
that hour is an hour shorter in March and an hour longer in October. Nothing is moved or shortened to
compensate.

What counts time counts real time:

- cuepoints count real seconds from the block's start: a block from 01:00 is 90 minutes in at 03:30 on
  the spring-forward day, and its cuepoint at `1:40:00` fires 1 h 40 min after 01:00, not an hour early.
  In October a block from 01:00 is 90 minutes in at the first 02:30 and 150 at the second; a cuepoint
  fires once per run, also when the block comes back on the wall clock after the block that followed it
  (00:00-02:30, then 02:30-06:00: the first block airs again from the second 02:00 and fires nothing
  again; before M105 it fired every cuepoint a second time)
- the Twitch schedule posts each segment for the real minutes it airs: Sunday 01:00-04:00 is 2 hours in
  March and 4 hours in October; a block in 02:00-03:00 gets no segment in March (it does not air) and
  2 hours from the first 02:00 in October. `/channel` and `/channel.ics` show the same times
- a time the clock skips (02:30 in March) is read as the switch, 03:00 summer time, the moment the clock
  passes it (since M123; before, 03:30): a block from 02:30 starts airing then, and its Twitch segment and
  its cuepoint count start there too. A block that ends in the skipped hour stops at the switch, so
  01:00-02:30 is posted for one hour, the hour it airs. A time the clock shows twice (02:30 in October) is read as its first occurrence when something
  starts there, and its second when something ends there; a block ending at 02:00 that night ends at the
  first 02:00 (Saturday 22:00 for four hours is four hours long)
- the week view, the day lens and `/channel` plan the night in real time (since M123): Sunday 01:00-04:00
  holds two hours of videos in March and four in October, the items show the times the clock shows when
  they air (in October the repeated hour twice), the day counts 23 or 25 scheduled hours, and the block's
  length reads `2 h` or `4 h`. The block itself keeps its written times (`01:00-04:00`)

### Channel timezone is not valid (since M85)

- the incident `config.channel-timezone.invalid` (warning, system) means `CHANNEL_TIMEZONE` in the
  environment, or the zone saved in the setup wizard, is not a name the runtime knows (a typo such as
  `Europe/Berln`); the message names the value and the zone the schedule runs on instead
- the channel stays on air: the bad value is skipped and the schedule falls back to the saved zone, then
  to `UTC`, so every block can run hours off until the value is fixed
- the setup wizard's *Channel timezone* field says so for a bad `CHANNEL_TIMEZONE`: the variable is
  ignored and the zone saved there is used (since M116; before, it said the variable overrides it)
- fix the value in the deployment environment (or unset it and let the wizard manage the zone) and
  restart; the next worker cycle closes the incident

### An overlay setting or preset that does not read (since M113)

- every JSON column of the live overlay and the draft (layer order, disabled layers, custom layers,
  scenes, panel placements) and every stored scene preset is read with a fallback: a column that is not
  JSON, or JSON of the wrong shape (a hand edit in `psql`, a cut-off restore), reads as an empty column.
  Before M113 only the custom layers did (M85), and any other such column failed every state read of
  the admin and the worker
- what is on air then: the default layer order, no disabled layers, no placed panels, and, for an
  unreadable scene list, one scene made from the custom layers. A preset that is not a JSON object
  reads as the default overlay; one with a field of the wrong type is listed with its other fields (applying
  it can still be refused; save the preset again). Save the overlay again in the studio (or re-save the preset) to write the column anew

### An overlay picture draws empty (since M125, M127)

- the scene renderer fetches every image and logo layer itself, for the studio preview and on air alike.
  It draws a picture empty (a transparent pixel) and asks for it again after a minute when the address is
  not http or https on a public host (M125), when the answer is not an image or is larger than 4 MiB, and
  since M127 when the picture's header declares more than 8192 px on a side or more than 16 777 216 px
  (4096 × 4096) in total, or when a raster picture's header does not give its size. The limit is on the
  size the file declares, not on its bytes: a small file can declare a huge picture, and decoding it would
  take gigabytes. An SVG picture is not measured. Scale such a picture down, or give a smaller one
- a studio preview no longer waits for another preview's slow picture (M127): the pictures of a preview are
  fetched before it joins the queue in which one preview at a time is drawn

### No playable asset

- verify local media exists or remote sources ingest correctly
- confirm source incidents
- for Twitch VOD assets, inspect `playout.twitch-cache.failed` incidents and confirm `MEDIA_LIBRARY_ROOT/.stream247-cache/twitch` is writable with enough free space
- if playout stays on the reconnect slate while a Twitch VOD is still downloading, inspect the playout container for active `yt-dlp` work and prune leftover `.part-*` files for the same VOD; the production timeout should stay low enough that playout falls through to local fallback instead of waiting for a multi-minute cache prep
- keep at least one curated local fallback asset under `data/media` with `fallback` or `standby` in the file name so the local-library source promotes it to a global fallback automatically
- confirm the Twitch cache guardrails are set — since M56 part 2 the whole family (and the uplink
  watchdog pair below) is managed-first: Admin → Settings → Operations ("Replay cache" and
  "Watchdog thresholds") wins over these env values, which remain the fallback for an untouched
  install. Only `TWITCH_VOD_CACHE_ROOT` stays env-only, because a mount point is infrastructure:
  - `TWITCH_VOD_CACHE_DOWNLOAD_TIMEOUT_SECONDS`
  - `TWITCH_VOD_CACHE_RETENTION_HOURS`
  - `TWITCH_VOD_CACHE_PARTIAL_MAX_AGE_HOURS`
  - `TWITCH_VOD_CACHE_MAX_ASSET_BYTES` — per-VOD ceiling. A VOD above it is never downloaded and is
    played straight from Twitch (`cacheStatus: "too-large"`, event `vod.cache.too_large`); this is a
    settled decision, not a failure, so nothing retries it. Keep `TWITCH_VOD_CACHE_MAX_BYTES` above
    it, or the prune evicts the very file being downloaded.
  - `TWITCH_VOD_CACHE_MAX_BYTES`
  - `TWITCH_VOD_CACHE_MIN_FREE_BYTES`
  - `UPLINK_STALL_TIMEOUT_MS` / `UPLINK_STALL_GRACE_MS` — how long the uplink may run without
    advancing `out_time` before it is restarted, and the quiet period after start. A stalled ffmpeg
    stays alive and keeps its destinations in `ready`, so process liveness alone does not catch it;
    watch for the `uplink.encoder_stall.restart` and `uplink.encoder.no_progress` events.
  - `TWITCH_VOD_CACHE_LIMIT_RATE` — caps download bandwidth (yt-dlp notation, e.g. `8M`). Unset means
    unlimited, which lets a background download saturate the same line the uplink pushes through.
    A value outside that notation (`8Mbps`, `8 Mbit/s`) is dropped, not passed to yt-dlp, so the
    cache runs unthrottled; while that env value is in force (no managed value set on the settings
    page) the worker logs `twitch.vod-cache.limit_rate.rejected` once with the refused text. The
    event waits for the first managed-config load of the process and stays quiet while the cache
    is disabled.
  - `TWITCH_VOD_CACHE_FAILURE_COOLDOWN_SECONDS`
- keep remote Twitch fallback disabled unless you intentionally accept direct remote VOD playback risk
- confirm fallback assets exist

### A YouTube item leaves the air after a few seconds

Since 2.1 a YouTube item is resolved through ordered format candidates and may play as a video+audio
pair. To see what happened to one item:

- Start in the as-run log (*What was on air at a given time?*): each run of the item is a row with
  `input_kind` (`pair` or `remote`), `format_id`, `format_candidate`, how long it aired and its exit code,
  even after a redeploy. The log lines below carry the detail while they still exist.
- `playout.process.start` names `formatId` (e.g. `299+140`), `formatCandidate` and, for a pair, the
  `audioInput`; `playout.input.format_fallback` lists the candidates yt-dlp reported as unavailable;
  `playout.input.reresolve` with a `formatCandidate` means that candidate resolved but could not be
  opened and is skipped for the item for 30 minutes.
- An item that fails to open (an expired URL, a 403 on the first request) is started once more on the
  next cycle with a fresh resolve (since M94): runtime event `playout.input.retry`. If the channel is
  dark meanwhile, the local fallback covers the resolve and the item follows it. A second failure is
  final and the pool moves on. The retry's failure does not count towards crash-loop protection, so
  three different items that fail still bring it on and one item failing twice counts once; every
  later failure of that item counts again. A Restart or Force reconnect pressed after the failure no
  longer cancels the retry by itself (since M120); a Skip of the failed item still ends it, since the
  item is held out. When the reconnect slate of direct mode takes the
  cycle that was to start the retry (a Restart, a Force reconnect, the planned reconnect), the retry
  waits for the slate and the item starts after it: runtime event `playout.input.retry.deferred`
  (`reason: reconnect-slate`). When the slate or the standby slate takes a cycle that did not pick the
  retry (a Skip holds the item out, the item is no longer playable), or another item or a Live Bridge
  takes the air after the slate, the retry is given up with `playout.input.retry.dropped` (`reason`
  `reconnect-slate`, `standby`, `other-item` or `live-bridge`). Before M120 it ran out silently in both cases. A queued
  Move next or a due insert waits for the retry, and takes the slot at once when the item failed
  without a retry (before M94 they let one more item pass).
- Ask yt-dlp directly, in the playout container (the playout process resolves playback, not the
  worker): `docker exec stream247-playout-1 yt-dlp -F <watch URL>` lists what YouTube offers right
  now; `yt-dlp --version` shows the version the image carries. yt-dlp comes from the image's Alpine
  packages, so a newer one arrives with a rebuilt image.
- If YouTube changes again, `STREAM247_YOUTUBE_PLAYBACK_FORMATS` (yt-dlp selectors separated by `|`)
  replaces the candidate list without a release.
- An item that keeps failing leaves automatic selection after three failed prefetch probes and raises
  `playout.source-unplayable.<sourceId>`; its asset page can clear the failures once it is fixed. A
  probe that failed because the channel's own network was down is not one of the three (see *The
  channel's own network was down* below).
- Since M95 such an item is tried again once a day: 24 hours after its last probe the playout probes it
  once more, at most one item per source per cycle, only with something on air, only while the source
  is not held out (see below) and not within ten minutes of an outage of the channel's own network. A
  clean trial brings the item back into rotation and closes the incident when it was the source's last
  one; a failed trial changes nothing but the time of the try, and the source breaker hears neither.
  Log events: `playout.asset.reprobe.cleared` and `playout.asset.reprobe.failed` (`assetId`,
  `sourceId`, `error`). A Twitch archive whose file is not in the cache is only asked whether it still
  resolves on Twitch (`playout.asset.reprobe.availability`): nothing is downloaded for the trial, and
  a cleared archive is downloaded when the pool's queue reaches it (since M105; before, every such trial
  queued the full download ahead of the archives the programme needed).
- When probes fail on three different items of one source, the whole source is held out instead; see
  *A source is held out of programming* below.

### A scheduled insert from YouTube or Twitch (since M94)

A pool's automatic insert ("insert every N items") and a block's cuepoint insert may come from a
YouTube or Twitch source:

- The insert that is due next is prepared ahead, with the pool's next items: the pool's insert once it
  is the item after the one on air, a cuepoint's item from five minutes before its cuepoint until it
  airs. Its probe counts towards quarantine and the source breaker like theirs. While it waits, its
  prepared address is renewed in the last minute of each five, so it is never cold when its boundary
  comes (since M105; before, a boundary in that gap skipped a healthy insert)
- An insert plays to its end (or its duration bound), also when its item is not from one of the
  block pool's sources (since M105; before, such an insert was cut at the next playout cycle, 15 s in,
  for the pool's next item). Skip, Remove next, every operator action and a dated block's start or end
  still end it.
- An insert whose item is quarantined, cooling down (Twitch VOD) or from a source the breaker holds is
  not picked; it airs again once that ends. The week view leaves out a quarantined item, a held
  source's item and, since M118, a Twitch VOD in its cache cooldown the same way.
- When the insert is due and still not ready (the local fallback covers the resolve) or cannot be
  prepared, it is skipped once and counts as played: the pool's counter starts again, the cuepoint is
  fired. The same holds when ffmpeg cannot be started for it, and (since M105) when it starts but its
  input cannot be opened twice in a row: the second start uses the next format candidate, as for
  programme items (reason `open-failed`). The incident *Scheduled insert skipped* (`playout.insert.skipped`, a warning) names the insert
  and why; the same text is in the audit trail as `playout.insert.skipped`. It closes by itself once
  playout has been healthy for a while. Before M94 a remote insert never aired: it was due again at
  every boundary, and the fallback flashed each time.
- The cuepoint item is the block's own, else the pool's insert item, also when the pool's cadence is 0
  (worker, week view and the live view agree since M94; before, the week view showed no cuepoint
  inserts in that case).

### A source is held out of programming (source breaker)

Incident `playout.source-breaker.<sourceId>`, *<source> is held out of programming*. The probes of the
playout's queue (and the resolve of the item it starts) failed on three different items of that source
with no clean probe of it in between. A Twitch archive whose download is still queued or running does
not count: with remote fallback off it is refused until its file is there, and that says nothing about
the source. Neither does a probe that failed because the channel's own network was down (M82, *The
channel's own network was down* below). Why the breaker exists: the YouTube SABR change of 2026-09-28
left 0 of 11 items resolvable, and per-item quarantine needed three failures per item, about 33 failed
boundaries, before the source was out of play. What it does:

- An item whose resolve failed when its pool picked it is passed over by that pool for a minute (the
  time a failed probe stays known, since M112): the next cycle picks the pool's next item, so three
  broken items of one source open the breaker within three cycles instead of the pool staying on the
  first one, and the failure counts towards that item's quarantine like a failed queue probe (once a
  minute at most). The log shows `playout.selection.passed_over`. A Twitch archive still downloading is
  not passed over. While the minute runs the overlay's next title and the runtime queue's prefetched
  item can still name the passed-over item. A pick that failed during the channel's own network outage
  is passed over too (its failure is not counted), for up to a minute after the network is back.
- Every pool passes the source over: a pool with several sources alternates between the others, a pool
  with only this source plays the fallback, as when nothing is playable. The generic fallback (any
  ready asset, and the bridge after a failed preparation) passes the source's items over too; a global
  fallback asset is the operator's own pick and plays even if it belongs to the held source. An item
  already on air plays to its end. The schedule preview, the week lens and the overlay's next title show
  the pool without it; a week block whose pool has only held sources says so in its notes and is not
  listed under *Needs attention*.
- After the cooldown (30 minutes, doubled after every failed retry, at most 6 h) the source is
  half-open: the next pool pick from it is one trial item, and only that one is probed. A clean probe
  closes the breaker and the incident and resets the cooldown; a failed one holds the source again for
  twice as long. Nothing else counts while the cooldown runs.
- Per-item quarantine and *include in programming* are untouched. While the breaker holds a source,
  its `playout.source-unplayable.<sourceId>` incident is resolved and its quarantine count is in the
  breaker incident's message instead, so one broken source is one entry; it comes back once the
  breaker closes if items are still quarantined.
- When no pool could pick an item of the source anyway (every item quarantined, excluded or cooling
  down, or the source in no pool), the playout closes the breaker by itself: there is nothing to hold,
  and no trial could ever start. Its incident is resolved (*No pool could pick an item of this source
  anyway ...*), and the source's quarantine incident comes back with the action that helps: clear the
  quarantined items once the source is fixed. Deleting the source resolves its breaker incident too.
- The source page (*Held out of programming*) and the sources list show since when, the next probe
  and the last error. The asset page of an item of the source says so too.

What to do:

1. Read the last error on the source page. For YouTube, ask yt-dlp in the playout container
   (*A YouTube item leaves the air after a few seconds* above); for Twitch, check the archive and the
   VOD cache incidents.
2. Fix the cause (a newer image with a newer yt-dlp, `STREAM247_YOUTUBE_PLAYBACK_FORMATS`, a changed
   URL), then press **Close breaker now** on the source page (owner or admin; audit row
   `source.breaker.closed`). The pools take the source back at the next cycle; if it is still broken,
   the next three different failed items hold it again.
3. Or leave it: the breaker retries by itself and closes on the first clean probe.

An outage of the channel's own network does not hold a source (M82, next section): its failed probes
are not counted, and a trial that fails for that reason leaves a half-open breaker as it was, cooldown
not doubled, trial still available. What can still hold a healthy source is a network-looking failure
the playout could not attribute to the channel: the remote host down while the channel's output
connects, or a channel with no public output to ask. If the last error on the source page is a
name-resolution or connection error and the source answers again, press **Close breaker now**;
otherwise the hold costs one cooldown and closes by itself on the first clean probe. Log events:
`playout.source-breaker.opened`, `.reopened`, `.closed` (`sourceId`, `failedAssetIds`,
`cooldownSeconds`, `error`; a close because nothing was left to hold adds `reason: "no-pool-candidate"`).

### The channel's own network was down (probe outage)

Log event `playout.probe.network_outage`; no incident. While the host has no way out, every remote
probe fails (yt-dlp for YouTube and for a Twitch archive played from Twitch). Until M82 each of those
failures counted against the item and its source: a failed probe is retried after a minute, so an
outage of three minutes quarantined a healthy item for good, and three different items held their
source for 30 minutes. Now such a failure is counted by neither, when both of these hold:

- The error is a network one: name resolution, connecting, a timeout (including the playout's own
  `Command timed out after ...ms`), a TLS handshake that ended in nothing, or yt-dlp's
  `<urlopen error ...>` / `TransportError`. The image is Alpine, so the container words the first two
  the musl way: `[Errno -3] Try again` and `Name does not resolve` for a name that could not be
  resolved, `Network unreachable` and `Host is unreachable` for a host that could not be reached (yt-dlp
  2026.08.19 without a network: `Unable to download API page: [Errno -3] Try again (caused by
  TransportError(...))`). The glibc texts are recognised as well (`Temporary failure in name
  resolution`, `Name or service not known`, `Network is unreachable`, `No route to host`), and so are
  `getaddrinfo`, `Connection refused` and `Connection reset`. A bare `try again` is not: that is
  YouTube's rate limit answering. Anything the remote said is not: `Requested format is not available`,
  `Video unavailable`, private, removed, members-only, every HTTP status (403, 404, 410, 429 and 5xx
  alike), `Unsupported URL`, `Invalid data found`.
- The output the channel publishes to cannot be reached at that moment. The playout resolves the host
  of each enabled output (at most two, e.g. `live.twitch.tv:1935`) and opens one TCP connection to it,
  closed at once, 2.5 seconds at most. Only when none of them connects or answers is it an outage. It
  asks only when a network-looking failure is about to be counted, at most once per ten seconds, so a
  healthy channel never opens that connection. Outputs on the channel's own side (the relay, `localhost`,
  a private address, a name without a dot) are never asked: they prove nothing about the way out.
  "At that moment" is the moment the failure is counted, which is later than the moment its request
  failed: a resolve whose packets just vanish ends by the playout's own timeout, 60 seconds after it
  started (`STREAM247_PLAYABLE_INPUT_RESOLVE_TIMEOUT_SECONDS`). So an outage the check saw stands for
  that long after the output connects again, and the `corroboration` then names both
  (`live.twitch.tv:1935 connected, 45 s after live.twitch.tv:1935 unreachable (connect ETIMEDOUT)`).

What it changes and what it does not:

- `playback_probe_failures` of the item and the breaker of its source keep their values. The failure
  is not a success either: it resets nothing and closes no breaker.
- On air nothing changes. An item that could not be prepared is still not played, the fallback still
  covers, and `playout.prefetch.failed` still opens for the duration.
- A network-looking failure while an output connects counts as before: YouTube unreachable while
  Twitch takes the stream is a fault of the YouTube source. So does everything when the channel has no
  public output to ask.
- The output host stands for the way out. If that host alone is down (the ingest unreachable while
  the rest of the internet works), network-looking failures of every source go uncounted for as long
  as it lasts; a channel with two outputs on different hosts needs both unreachable.
- Not covered: a Twitch archive refused because its download failed during the outage. The refusal
  says *not cached yet*, whatever made the download fail, and counts as before (such an archive is
  normally passed over for the cache failure cooldown anyway).
- Not covered: a blip shorter than one resolve, with packets vanishing rather than refused. The one
  resolve it catches ends by its timeout when the output connects again, and nothing asked while the
  way out was down, so that one failure is counted: `playback_probe_failures` 1 with a `Command timed
  out` error on one item, no `playout.probe.network_outage` line for it. One failure reaches neither
  threshold (an item already at two is quarantined by it), and the next clean probe, a minute or two
  later, resets it. In the minute after an outage the reverse holds: a network-looking failure of a
  remote host that really is down goes uncounted until the grace has run out.

Reading the log, in the playout container:

```
docker compose logs --since 24h playout | grep '"playout.probe.network_outage"'
```

Each line has `assetId`, `sourceId`, `path` (`queue` for a prefetch probe, `selection` for the resolve
of the item about to start), `reason` (`dns`, `connect`, `timeout`, `tls`, `transport`),
`corroboration` (what the output said, e.g. `live.twitch.tv:1935 unreachable (connect ETIMEDOUT)`),
the first 300 characters of the `error`, and `unloggedSinceLastLine`: one line per item per five
minutes, the rest counted there. On the DUT expect `reason` `dns` or `connect` when the failure was
quick and `timeout` when packets vanished. After a nightly blip expect a few such lines, no
`playout.source-breaker.opened` in the same minutes, and unchanged `playback_probe_failures` on the
items named.

`playout.probe.network_outage.check_failed` (`error`, `unloggedSinceLastLine`; one line per five
minutes) means the check itself broke, not that the output was unreachable: there was no evidence
either way, so every failure was counted, as before M82. If an outage quarantined an item or held a
source although M82 is deployed, look for this line first.

### Is the broadcast channel live?

Check the **broadcast channel**, never the bot account's channel — the bot's channel is empty by design,
and its "offline" says nothing about the stream. Admin → Settings → Twitch accounts shows the broadcast
channel's live state; from the DUT:

```bash
docker exec stream247-playout-1 yt-dlp --simulate --print "%(is_live)s" https://www.twitch.tv/<broadcast channel>
```

Before touching the uplink because "the channel is offline", repeat that check against the broadcast
channel. The worker's `twitch.chat_settings.written` line names both accounts (`channelLogin`/`channelId`,
`botLogin`/`botId`); a refused bot connect is in the audit trail as `twitch.bot.rejected`.

### What the chat bot answers (since M104)

With *Viewer control* on (Studio → Engagement), the bot answers in chat, in the channel language, and
names the viewer first (`@name …`: Twitch drops a line identical to one the bot sent in the last 30 s). Each
answer has its own switch under *Chat answers* (all on by default; with *Enable viewer control* off the
bot answers none of them):

- `!commands` lists the commands that work right now, under the names configured on that page (`!now`,
  `!next`, `!request title`, `!skip`, `!1–!N during a poll`, `!game`); a switched-off command is left out.
- `!now` names what is on air, or says the channel is on a short break while the standby or reconnect
  slate runs or nothing plays. In the moment playout reads `recovering` (since M123) it names the item on
  air (a Restart, a running Pin or fallback), or, when that item is about to leave the air (a Skip, a Pin
  or *Play now* waiting to replace it), `switching to the next video: <title>` with the next video.
- `!next` names what the on-air Next card names (since M107, see *What the on-air Next card and `!next`
  name*): the next video, with `about 17:30` when the item on air has a known length; while nothing plays,
  the next schedule block of today with its start time.
- Both end with `Programme: <APP_URL>/channel` when the app URL is set (`APP_URL` or the wizard's value).
- Every `!request` gets one answer: queued with its position in the queue, no matching video, the
  viewer's cooldown (in seconds under a minute, else minutes), the queue is full, or already queued.
  The bot never repeats what the viewer typed.

How often: one answer to `!commands`, `!now` or `!next` per viewer a minute and one in the chat every ten
seconds; questions inside those windows get no answer. A refused request is explained to each viewer
once a minute and to the chat at most five times in 30 seconds (since M105, review finding R23: a raid
typing `!request` with nonsense could otherwise fill the bot's lines); an accepted one is always
confirmed (the request cooldown and the queue cap already bound those). Behind all of it, the bot writes
at most 15 lines in any 30 seconds (Twitch allows a non-moderator account 20); a line past that is
dropped with the runtime event `chat.say.dropped`. A refusal also leaves the last 5 of those 15 to the
other lines (moderator check-ins, accepted requests, `!game`, the answers): it is dropped with
`chat.say.dropped` reason `send-budget-reserve` once 10 lines went out in the window.

`!now` and `!next` read what the playout runs at the moment they are asked (since M105, review finding
R22), so an answer right after a change of item names the new one. Before, the words came from the
worker's last cycle and lagged a whole cycle (over two minutes with source syncs) plus 30 s. When the
database does not answer within 2 s, the bot answers from the last cycle as before. What follows the item
on air is predicted at the moment of asking from that row and the schedule, pools and assets the last
cycle read.

### Chat lines after Twitch moderation (since M127)

- the recent events under Admin → Overlays keep the last chat lines with the follows, raids and the
  rest. A chat line a moderator deletes on Twitch leaves that list, all lines of a user who is banned or
  timed out leave it, and a chat clear removes every chat line; the other events stay. The match is by
  message id and by the login; a user whose display name differs from the login (a localized name) and
  whose line already left the chat overlay's buffer of the last 50 lines can stay in that list, which only
  staff see, until retention removes it
- the public `/api/channel/live` and its event stream carry no chat lines at all; `/channel` never showed
  them

### Owner password lost (since M91)

The owner password is changed under `Admin → Settings → Security` with the current one. Once it is lost,
reset it on the host, in the directory of the Compose file:

```bash
docker compose exec worker node apps/worker/dist/reset-owner-password.js
```

It asks for the new password twice without showing it (at least 10 characters), writes it, and records
`auth.password.reset` in the audit trail; piped input is read as one line (add `-T` after `exec` when
piping). Two-factor settings stay as
they are. Without Compose (a Portainer stack), run the same in the worker container:
`docker exec -it <worker container> node apps/worker/dist/reset-owner-password.js`. There is no e-mail
reset.

Since M117 every session is bound to the password it signed in with. The reset therefore signs every
owner session out, including one opened with a leaked password; a change under Security signs out every
other session and keeps the one that made it. Twitch sign-ins of the team are not touched. Updating to
M117 signs everyone out once, because older session cookies carry no password stamp.

Since M127 a sign-out ends every session of that account on every device, not only the cookie in this
browser; this holds for the owner and for each Twitch team member on their own. A session lasts at most
14 days from the sign-in (`SESSION_MAX_AGE_SECONDS`, `docs/deployment.md`). When the sign-out answers
that other sessions could not be ended (the database did not answer), this browser is signed out anyway:
sign in and out again. A sign-in that overlaps a password change or reset no longer writes the old password
back.

To move two-factor authentication to a new authenticator, turn it off first (password and a current code),
then set it up again. Since M127 setup refuses with HTTP 409 while it is on, because setup with only the
password would have replaced the second factor. When two two-factor changes overlap, the later one answers
"Two-factor settings changed in the meantime. Reload the page and try again."

### The original APP_SECRET is lost (since M127)

A `secrets.key-mismatch` incident means stored secrets were encrypted under a different `APP_SECRET`. Put
that key back first (the environment, or the secret file on the data volume) and restart web and worker:
nothing is lost then. Since M127 the managed settings cannot be saved over while they do not open (every settings form answers
HTTP 409), so entering the secrets again under `Admin → Settings` is
no longer a way out on its own. When the key is gone for good, reset the stored managed settings on the
host, in the directory of the Compose file (take a PostgreSQL backup first):

```bash
docker compose exec -T postgres psql -U stream247 -d stream247 -c "DELETE FROM managed_config WHERE singleton_id = 1"
```

This discards every managed setting, not only the secrets: the encoder, watchdog, operations, instance,
feed-tuning and replay-cache settings and the Twitch app, EventSub, SMTP and Discord values fall back to
the environment and the defaults. Enter them again under `Admin → Settings`, enter the stream keys of the
destinations again, reconnect the Twitch accounts, then restart the worker: its first cycle closes the
incident once every stored secret decrypts. A two-factor secret that was already turned off before the key
was lost can be set up again (since M127); a user whose two-factor is on cannot sign in until the key is back.

### Secrets in the audit trail and incidents

Incidents and the audit trail store text through `redactSecrets`: a publish URL keeps its host and
path but loses the stream key (`rtmp://live.twitch.tv/app/<redacted>`), and passphrases, passwords and
tokens become `<redacted>`. Since M85 the audit trail redacts at the sink too, and the upgrade migration
`20261002_001_redact_stored_secrets_again` scrubs entries stored verbatim before. The scrub is one-way on
purpose; a rollback keeps the redacted rows.

### Media disk filling up

The worker watches free space on the media volume as a whole, above the per-cache guardrails.
Below the trigger watermark it evicts in stages, at most one stage per worker cycle: unused
Twitch VOD cache entries first, then orphaned program-feed segments, then the oldest thumbnails.
Eviction stops as soon as free space is back above the recovery watermark, and media the schedule,
queue or fallback tier still references is never touched.

- a `disk.watermark.evicted` warning incident names what was freed and why; no action is needed —
  the system is protecting itself
- a `disk.watermark.exhausted` critical incident means every stage ran and free space is still
  below the recovery watermark: nothing evictable is left, so free space manually (grow the
  volume, remove local media, or shrink the schedule's VOD footprint) before playout, feed
  segments or downloads start failing writes
- runtime events: `disk.watermark.stage`, `disk.watermark.recovered`, `disk.watermark.exhausted`,
  and `disk.watermark.check_failed` when the volume could not be measured
- tuning: `STREAM247_DISK_WATERMARK_TRIGGER_PERCENT` (default 10, percent free that starts an
  episode), `STREAM247_DISK_WATERMARK_RECOVER_PERCENT` (default 15, where it stops; must be above
  the trigger or both fall back to defaults), `STREAM247_DISK_WATERMARK_ENABLED=0` to disable
- after a worker restart (since M95) the first cycle reads which of `disk.watermark.evicted`,
  `disk.watermark.exhausted` and `system.volume.low` are still open, measures again and closes them
  when free space is back (above the trigger watermark for the media volume, above the recovery mark
  for the system volume); before M95 they stayed open until resolved by
  hand. The same first cycle closes `secrets.key-mismatch` when every stored secret decrypts with the
  current `APP_SECRET` (after it was put back, or after the reset in *The original APP_SECRET is lost*
  and every secret was entered again). The log line
  `incident.state_flags.rearmed` says what it found
- while the stored settings do not open with the current `APP_SECRET` (since M127), every managed-settings
  form (encoder, credentials, watchdogs, operations, instance, feed tuning, replay cache, the Twitch app and
  accounts) and the first-run Twitch credentials refuse to save with HTTP 409 and the message "The stored
  settings were encrypted with a different APP_SECRET…"; nothing is written. Before M127 such a save went
  through and erased the stored Twitch, EventSub, SMTP and Discord secrets. Put the original `APP_SECRET`
  back (the environment, or the secret file on the data volume) and save again; when it is lost for good,
  see *The original APP_SECRET is lost*. Two saves at the same
  moment now both stick; before, the later one could put back a field the earlier one had just changed

### Uplink is not publishing

- confirm `STREAM247_RELAY_ENABLED=1` and the `relay`, `playout`, and `uplink` containers are running
- confirm `STREAM247_UPLINK_INPUT_MODE=hls` unless you intentionally rolled back to the older MediaMTX relay input
- if an upgraded worker logs `column "uplink_status" of relation "playout_runtime" does not exist`, deploy a build that includes the persistent program-feed upgrade migration before restarting the soak
- inspect `program-feed.input`, `uplink.output.missing`, `uplink.process.exit`, and `uplink.ffmpeg.stderr` incidents
- check `/api/system/readiness` for `uplink.unplannedRestartCount` and `programFeed.status`
- if HLS warnings mention corrupt packets, discontinuities, or non-monotonic DTS but `uplink.unplannedRestartCount` stays unchanged and the feed remains fresh, investigate the local asset/input that caused the playout exit instead of reconnecting Twitch manually
- single-output and multi-output RTMP uplinks both run through tee/fifo buffering now; a short Twitch-side write failure should recover inside the same FFmpeg process when FFmpeg can re-open the output, and a real `uplink.process.exit` still means the Twitch-facing publisher actually restarted
- verify at least one enabled primary or backup destination has a valid RTMP URL and stream key
- a destination on your own RTMP server (Studio → Output, *Another RTMP service*): since M115 every tee
  output that encodes sends a complete H.264 sequence header (`-flags:v +global_header`); before that a
  stock server such as MediaMTX refused the first connection (`unable to parse H264 config: invalid size
  1` in its log) and the output never published again, while Twitch accepted it. If that line still shows
  on your server, the uplink runs an image older than M115
- use `STREAM247_RELAY_ENABLED=0` only as a rollback because it returns external publishing to the playout process
- since the relay checks credentials (M57 stage 2), the rtmp rollback paths (`STREAM247_RELAY_ENABLED=1`, `STREAM247_UPLINK_INPUT_MODE=rtmp`) additionally require the internal relay key embedded in `STREAM247_RELAY_OUTPUT_URL` / `STREAM247_RELAY_INPUT_URL`; get both lines ready to paste from Settings → Operations → **Relay access** (owner/admin, one click, audited as `relay.internal_key.revealed`), copy them into the deployment environment, then restart — see *Portainer Stack Check* in `docs/deployment.md` (the paragraphs on pushed video sources and the relay key)
- the key never appears in a listing, a log, a scene payload or an error message, so a lost copy is re-fetched from that same group rather than recovered from anywhere else; if the group answers that the lines are unavailable, the workspace database is unreachable and that is the incident to fix first

## Seam Skew At Boundaries (since M61)

At every programme boundary the uplink's ffmpeg derives a new timestamp offset per stream. Measured
by hand across nine boundaries on 2026-09-05, the difference between the video offset and the audio
offset at the same seam was the one number that separated a discontinuity storm from a quiet
boundary: storms 11.84–13.45 s, quiet 1.07–6.69 s, with ffmpeg's `dts_delta_threshold` default of
10 s in the gap. Since 1.5.47 the uplink input carries `-dts_delta_threshold 60`; since M61 the
number is logged instead of read off `docker logs` by hand:

- `uplink.seam.skew` — `skewSeconds`, both offsets in microseconds, and the discontinuity line count
  of the current 60 s window. One line per seam.
- `playout.feed.av_lead` — at every duration-bound cut, the last audio and video packet times in the
  newest segment the outgoing encoder wrote, and `audioLeadSeconds`. This is the writer's view of the
  same seam; if it is near zero while the uplink reports a large skew, the seam is the reader's doing.

The boundaries themselves (when, which item handed over to which, natural end or duration bound) are
in the as-run log (*What was on air at a given time?*), so a storm in the uplink log can be put against
the seam that caused it after the playout logs are gone. To judge whether the 60 s threshold is doing
its job:

```bash
docker logs stream247-uplink-1 2>&1 | grep -E "uplink.seam.skew|discontinuity-storm" | tail -20
docker logs stream247-playout-1 2>&1 | grep "playout.feed.av_lead" | tail -20
```

A seam with `skewSeconds` above 10 and a `discontinuityCount` that stays in single digits is the
evidence the threshold works. A seam below 10 s proves nothing either way.

## Long-Run Container Baseline

Existing DUT soak notes after the persistent program-feed rollout showed the `web`, `worker`, `playout`, and `uplink` containers staying healthy with Docker restart counts at zero during the observed long run. The remaining failures were playout-runtime transients, not container restarts or Twitch uplink reconnects.

For future long runs, treat the baseline as:

- `web`, `worker`, `playout`, `uplink` and `relay` Docker restart counts should remain unchanged; the soak monitor fails if any of them increases during the soak window (`uplink` and `relay` since M95; a service that does not run, such as the relay with relay mode off, reads `unknown` and is skipped).
- `uplink.unplannedRestartCount` should remain unchanged; any increase means the Twitch-facing RTMP session probably reconnected outside the planned 48-hour reconnect.
- `sseConnections` may rise while operators keep Live, Channel, or Studio pages open, but it should return to zero after those clients disconnect.
- playout container memory should be checked with `docker stats` during multi-day soaks; the scene renderer runs in-process (satori → resvg, no child processes), so sustained RSS growth is actionable, while stable RSS with no restart-count increase is the expected baseline.

## Backup And Restore

### What To Back Up

- PostgreSQL database
- active deployment env file such as `.env` or `stack.env`
- `data/media`

### Before Every Upgrade

Create a PostgreSQL dump and copy the active env file.

Minimum expectation:

- database backup exists
- current image tags are known
- media library is preserved

### Restore Flow

1. Stop everything that writes (`docker compose stop web worker playout uplink`); PostgreSQL keeps running
   for the restore.
2. Restore the active env file.
3. Restore the PostgreSQL dump into an empty database: a `pg_dump -Fc` archive goes through `pg_restore`,
   and a restore over the newer database leaves the tables only the newer version has. With
   `docker compose stop web worker playout uplink` done in step 1:

   ```bash
   docker compose exec -T postgres dropdb -U stream247 stream247
   docker compose exec -T postgres createdb -U stream247 -O stream247 stream247
   docker compose exec -T postgres pg_restore -U stream247 -d stream247 --no-owner < <dump>
   ```

   *Rollback to 2.1.0* in `docs/deployment.md` has the same commands for the 2.3 dump.
4. Restore `data/media` if needed.
5. Start the previously known-good image tags.
6. Confirm:
   - setup is not shown again
   - `/api/system/readiness` returns expected service states
   - `/live?tab=control` and `/live?tab=status` show the prior runtime state
