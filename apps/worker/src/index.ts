import { promises as fs } from "node:fs";
import { chatGameCommandLane, createChatGameCooldowns } from "./chat-game-cooldown.js";
import { collectUpcomingPoolIds, shouldKeepFinishedVodCache } from "./vod-cache-release-policy.js";
import { lastPtsSecondsFromProbeOutput, resolveFeedAvLead } from "./feed-av-lead.js";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { abortableDelay } from "./abortable-delay.js";
import {
  canBlameUplinkForStall,
  createUplinkDiscontinuityState,
  createUplinkProgressState,
  isDiscontinuityStorm,
  observeDiscontinuityLine,
  createUplinkSeamState,
  observeSeamOffsetLine,
  type UplinkSeamState,
  type UplinkDiscontinuityState,
  getUplinkStallOptions,
  hasNeverProgressed,
  isUplinkStalled,
  shouldRestartForNoProgress,
  observeUplinkProgress,
  pickUplinkGroupStartedAt,
  type UplinkProgressState
} from "./uplink-progress.js";
import nodemailer from "nodemailer";
import path from "node:path";
import type { Writable } from "node:stream";
import {
  DEFAULT_DESTINATION_FAILURE_COOLDOWN_SECONDS,
  addDaysToDateString,
  decideTwitchVodPlaybackSource,
  buildOverlayScenePayload,
  type OverlayChatView,
  type OverlayEngagementView,
  type OverlayGameView,
  buildOverlayTextLinesFromScenePayload,
  isEngagementChatRuntimeEnabled,
  formatCuepointOffsetLabel,
  buildScheduleOccurrences,
  getScheduleOccurrenceRunKey,
  carryCuepointFiredKeys,
  describePresenceStatus,
  findCurrentScheduleOccurrence,
  getDestinationFailureSecondsRemaining as getDestinationFailureHoldSecondsRemaining,
  getCurrentScheduleMoment,
  isDestinationFailureCoolingDown,
  listUpcomingScheduleOccurrences,
  lookaheadVideoTitleFromPool as lookaheadPoolVideoTitle,
  normalizeLiveBridgeInputType,
  isLikelyTwitchChannelUrl,
  isLikelyTwitchVodUrl,
  isLikelyYouTubeChannelUrl,
  isLikelyYouTubePlaylistUrl,
  resolveOverlayScenePresetForQueueKind,
  summarizeLiveBridgeInput,
  type LiveBridgeInputType,
  toUtcIsoForLocalDateTime,
  createDefaultChatInteractionConfig,
  formatChatGameInfoReply,
  formatChatGameNoRoomReply,
  decidePassedSkipVote,
  formatChatSkipPausedReply,
  type ChatProgrammeInfo,
  resolveOperatorHold,
  resolveOperatorOverrideHold,
  type ChatGameCommand,
  type ChatInteractionConfig,
  type OperatorHold,
  type PassedSkipVoteDecision,
  TWITCH_METADATA_WAITING_MESSAGE,
  isBroadcastChannelSplit,
  resolveBroadcastChannelLogin,
  resolveTwitchMetadataSyncGate,
  buildAssetChaptersFromSourceMetadata,
  buildAssetChapterWindowKey,
  describeSourceHealth,
  getAssetChapterAt,
  getDueAssetChapterBoundaries,
  parseAssetChaptersJson,
  serializeAssetChapters,
  resolveAlertsRuntimeEnabled,
  resolveAssetRetentionConfig,
  resolveDiskWatermarkConfig,
  resolveEncoderQualitySettings,
  resolveSystemVolumeWatermarkConfig,
  resolveSourceLayerRuntimeEnabled,
  resolveSourceLiveEnabled,
  resolveSourceLiveGainPercent,
  resolveSourceLayerPixelBox,
  resolveSourceSnapshotIntervalSeconds,
  resolveTwitchEventSubSecret,
  resolveTwitchScheduleSyncEnabled,
  type OverlayCustomLayerView,
  type OverlayPlacementView,
  type OverlayScenePayloadView,
  type OverlaySourceFrameView,
  type ResolvedEncoderQualitySettings,
  redactSecrets,
  resolveChatSettingsWrite,
  describeTickerCrawlStaleness,
  buildLiveBridgeOverlayText,
  viewerText,
  type ViewerLocale,
  overlayTickerLine,
  overlayOnAirChapterTitle,
  onAirItemZeroAt,
  isResumePointValid,
  isResumePointExhausted,
  removeResumePointsOfAsset,
  decideResumeStart,
  formatCuepointOffsetLabel as formatResumeOffsetLabel,
  overlayScale,
  overlayTickerCrawlPlan,
  ASSET_PROBE_QUARANTINE_THRESHOLD,
  crossedIntoQuarantine,
  isAssetProbeQuarantined,
  nextAssetProbeState,
  planAssetProbeUpdates,
  selectQuarantineReprobes,
  countQuarantinedBySource,
  nextPoolRotationAsset,
  walkPoolRotation,
  sourceBreakerGate,
  publishHostTargetsOf,
  type PoolRotationSourceGate,
  type PublishHostTarget,
  type SourceBreakerRecord,
  type SourceBreakerTransition,
  createTwitchTokenScopeCache,
  describeIncidentOperatorAction,
  pendingPlayoutActionIncludes
} from "@stream247/core";
import {
  buildSourceLiveStateWrite,
  buildStartedSourceLiveStateWrite,
  closedAttachBreaker,
  decideSourceLiveAttach,
  fetchRelaySourcePresence,
  isAttachBreakerOpen,
  openAttachBreaker,
  type SourceLiveStateWrite
} from "./relay-presence.js";
import {
  appendSourceSyncRuns,
  appendAuditEvent,
  appendPresenceWindowRecord,
  readManagedDestinationStreamKeys,
  recordSourceSyncOutcomes,
  replaceAssetsForSourceIds,
  readAppState,
  replaceTwitchScheduleSegments,
  upsertTwitchScheduleSegment,
  resolveAppBaseUrl,
  resolveChannelLanguage,
  resolveChannelTimeZone,
  resolveIncident,
  resolveSecretKeyMismatchWhenSecretsDecrypt,
  updateDestinationStatusRecord,
  updateEngagementGameRuntimeRecord,
  updateAssetCacheRecords,
  updateAssetChapterProbeRecords,
  updatePlayoutRuntime,
  updatePoolCursor,
  patchTwitchBroadcasterConnectionRecord,
  patchTwitchConnectionRecord,
  twitchConnectionGeneration,
  upsertSources,
  upsertIncident,
  type AppState,
  type AssetRecord,
  type OutputSettingsRecord,
  type PoolRecord,
  type StreamDestinationRecord,
  type TwitchBroadcasterConnection,
  type TwitchBroadcasterConnectionPatch,
  type TwitchConnection,
  type TwitchConnectionPatch,
  readChatInteractionSettingsRecord,
  readChatOverlayMessagesRecord,
  readChatSkipVoteRecord,
  readChatVoteSessionRecord,
  writeChatOverlayMessagesRecord,
  writeChatSkipVoteRecord,
  writeChatVoteSessionRecord,
  type ChatOverlayMessagesRecord,
  type ChatSkipVoteRecord,
  type ChatVoteSessionRecord,
  clearChatGameRuntimeRecord,
  readChatGameRuntimeRecord,
  readChatGameSettingsRecord,
  writeChatGameSettingsRecord,
  updateAppState,
  readDatabaseSizeBytes,
  runAssetRetentionSweep,
  writeChatGameRuntimeRecord,
  readManagedConfigRecord,
  readOverlayVideoSourceUrls,
  recordOverlayVideoSourceLiveState,
  type ManagedConfigRecord,
  appendChatViewerRequestRecord,
  listRecentChatViewerRequests,
  countQueuedChatViewerRequests,
  markChatViewerRequestsPlayed,
  updateAssetPlaybackProbeRecords,
  type AssetPlaybackProbeUpdateRecord,
  recordSourceBreakerOutcomes,
  closeSourceBreakerRecord,
  recordAsRunStart,
  recordAsRunEnd,
  closeOpenAsRunRecords,
  resolveTwitchAccountsForState,
  readPlayoutProgrammeTitles,
  playoutProgrammeRowOf
} from "@stream247/db";
import {
  ON_AIR_SCENE_PIPE_FD,
  ON_AIR_SCENE_PIPE_FRAMERATE,
  ON_AIR_SCENE_PIPE_FRAME_INTERVAL_MS,
  ON_AIR_SCENE_PIPE_QUEUE_FRAMES,
  ON_AIR_SCENE_PIPE_LEAD_FRAMES,
  framesDueByNow,
  getSceneRendererIntervalMs,
  getSceneRendererViewport,
  type OnAirOverlayMode
} from "./on-air-scene.js";
import { incrementQueueVersion, prioritizeManualNextAsset } from "./broadcast-queue.js";
import { getChapterBackfillConfig, probeAssetChapters, selectChapterBackfillCandidates } from "./chapter-backfill.js";
import { isDirectMediaUrl, planDirectMediaSync } from "./direct-media.js";
import { buildLocalLibraryAssetId, buildLocalLibraryFolderPath, scanMediaFiles } from "./local-library.js";
import { resolveLocalFileDurations, type LocalDurationRetry } from "./local-durations.js";
import { resolvePoolAudioLane, type ResolvedAudioLane } from "./audio-lanes.js";
import { getCuepointInsertPlan, getCuepointWarmAsset } from "./cuepoints.js";
import {
  decideInputOpenRetry,
  decideInputOpenRetryAfterExit,
  decideInputOpenRetryAtSlate,
  isCurrentItemSlotFree,
  isFailedScheduledInsertRetry,
  isFinalScheduledInsertOpenFailure,
  type InputOpenRetryState
} from "./input-open-retry.js";
import {
  classifyResumeExit,
  decideResumeCheckpoint,
  decideResumePointsAfterExit,
  decideResumePointsAtStart,
  isSeekableInput,
  pickResumeItem,
  resumeRunOf,
  resumeRunPositionAt,
  type ResumePick,
  type ResumeRun
} from "./resume-interrupted.js";
import { createFailedExitWrite } from "./playout-exit-write.js";
import { decideQuarantineTrialMode } from "./quarantine-trial.js";
import {
  decideScheduledInsertSkip,
  describeSkippedInsert,
  isPoolIntervalInsertDueNext,
  keepsRunningScheduledInsert,
  type ScheduledInsertSkipReason,
  type ScheduledInsertTrigger
} from "./scheduled-insert.js";
import { planTwitchScheduleSegments } from "./twitch-schedule-plan.js";
import {
  deleteStaleTwitchScheduleSegments,
  describeKeptTwitchSegments,
  listComparableTwitchSegmentKeys
} from "./twitch-schedule-cleanup.js";
import { decideScheduleTakeover, decideTakeoverPrepareFailure, type ScheduleTakeover } from "./schedule-takeover.js";
import {
  buildFfmpegOutputTarget,
  evaluateUplinkDestinationStall,
  groupDestinationRuntimeTargetsByOutputProfile,
  getLegacyDestinationEnvConfig,
  matchDestinationFailuresInLog,
  resolveDestinationStreamTarget,
  selectDestinationRuntimeTargets,
  selectUplinkStopStrategy,
  type DestinationRuntimeTarget,
  type DestinationRuntimeTargetGroup
} from "./multi-output.js";
import { logRuntimeEvent } from "./runtime-log.js";
import { decideHealthcheck } from "./healthcheck.js";
import { HealthSelfRestartWatch, HEALTH_SELF_RESTART_AFTER_MS, selfRestartReason } from "./health-self-restart.js";
import { clearFrozenMarker, frozenMarkerPath, readFrozenMarker, startSupervisorHeartbeat } from "./process-supervisor.js";
import {
  RELAY_UNREACHABLE_FINGERPRINT,
  RelayWatch,
  isRelayApiReachable,
  relayInUse,
  relayUnreachableMessage
} from "./relay-watch.js";
import { RestartBackoff, describeCrashLoopHold, type RestartBackoffPlan } from "./restart-backoff.js";
import { UplinkWatchdog, uplinkDarkRestartLogLine, type UplinkWatchdogFault } from "./uplink-watchdog.js";
import { planSourceBreakerIncidents } from "./source-breaker-incidents.js";
import { createBreakerOutcomeCarry, sourceBreakerOutcomesOf, type QueueProbeOutcome } from "./source-breaker-outcomes.js";
import { createNetworkOutageCheck, ProbeOutageLogLimiter, withoutNetworkOutageOutcomes, networkLookingFailuresOf } from "./probe-network-outage.js";
import {
  asRunRestartIntentOf,
  asRunScheduleContextOf,
  asRunSwitchIntentOf,
  asRunTargetKindOf,
  buildAsRunStartRecord,
  createAsRunLog,
  watchAsRunEnd,
  type AsRunStopIntent
} from "./as-run.js";
import { AlertDeduper, deliverAlert, opensIncident, smtpTransportOptions } from "./alerts.js";
import {
  ensureLocalAssetThumbnail,
  getAssetThumbnailPath,
  getThumbnailDirectory,
  selectEvictableThumbnails,
  type ThumbnailFileInfo
} from "./asset-thumbnails.js";
import {
  collectDiskProtectedAssetIds,
  decideDiskWatermarkAction,
  type DiskWatermarkStage,
  type DiskWatermarkStageResult
} from "./disk-watermark.js";
import { decideSystemVolumeObservation } from "./system-volume.js";
import { rearmStateIncidentFlags } from "./state-incident-rearm.js";
import { isStaleProcessExit } from "./process-exit-guard.js";
import { planChannelTimeZoneIncident } from "./channel-timezone.js";
import {
  captureSourceSnapshot,
  deriveSourceFrameStatus,
  getSourceSnapshotDirectory,
  getSourceSnapshotPath,
  resolveSourceSnapshotTimeoutMs,
  selectEvictableSourceFrames,
  shouldRaiseSourceSnapshotIncident,
  shouldStartSourceCapture,
  summarizeSourceFeed,
  type SourceFrameFileInfo
} from "./source-snapshot.js";
import {
  appendFfmpegOutputArgs,
  buildProgramFeedOutputTarget,
  buildUplinkFfmpegCommand,
  describeFfmpegExit,
  buildFfmpegInputArgs,
  buildSceneOverlayFilterComplex,
  usesShortestFlag,
  resolveProgrammeAudioPadSeconds,
  resolveTickerCrawlCopies,
  buildSourceLivePipFilterComplex,
  buildSourceLivePipInputArgs,
  decideLiveSourceAudio,
  getProgramFeedConfig,
  getRelayInputUrl,
  getRelayPublishUrl,
  getPlayoutReconnectConfig,
  getUplinkInputMode,
  isRelayModeEnabled,
  isLikelyDestinationOutputError,
  isLikelyProgramFeedInputError,
  isNaturalPlayoutBoundary,
  resolveOnAirOverlayMode,
  shouldRequestImmediatePlayoutRetry,
  type SourceLivePipAudio
} from "./ffmpeg-runtime.js";
import { clampToCycleAwaitCeiling, getLoopStallTimeoutMs } from "./cycle-budget.js";
import { VodCacheJobRunner } from "./vod-cache-jobs.js";
import {
  ChatControlRuntime,
  buildEngagementOverlayViewFromSkipVote,
  buildEngagementOverlayViewFromVoteSession,
  chooseEngagementOverlayView,
  type ChatControlEffect
} from "./chat-control.js";
import { buildChatOverlayViewFromMessages } from "./chat-overlay.js";
import {
  loadSceneRendererFonts,
  renderSceneFrame,
  renderTickerStrip,
  sceneFrameCacheKey,
  type SceneRenderFont,
  type SceneRenderRequest
} from "./scene-renderer.js";
import { ExecFileTextError, execFileText, hasChildExited, runWithStallGuard } from "./process-utils.js";
import { DATABASE_OUTAGE_EXIT_AFTER_MS, DatabaseOutageBudget } from "./database-outage.js";
import { CycleStepAlertWatch, CycleStepIncidentTracker, runIsolatedCycleSteps, type CycleStep } from "./cycle-steps.js";
import { fetchWithTimeout } from "./http-timeout.js";
import { CoalescingWriter, KeyedCoalescingWriter } from "./coalescing-writer.js";
import {
  RemoteCallBudget,
  SOURCE_SYNC_TIMEOUT_BACKOFF_MS,
  SourceSyncPauses,
  orderDeferredFirst,
  sourceSyncPauseKey
} from "./remote-call-budget.js";
import { decideSelectionResolveFailure, isPassedOverPoolPick } from "./selection-pass-over.js";
import {
  TWITCH_REFRESH_REFUSED_ERROR,
  TWITCH_TOKEN_REFRESH_WINDOW_MS,
  TwitchTokenRefreshError,
  isIdentityRefreshRefusal,
  requestTwitchTokenRefresh
} from "./twitch-token-refresh.js";
import {
  createFeedAudioState,
  getFeedAudioOptions,
  isFeedAudioStalled,
  observeFeedAudio
} from "./feed-audio-health.js";
import {
  ensureTwitchVodCache,
  buildTwitchVodCachePath,
  canReleaseVodCache,
  collectReleasableVodCachePaths,
  evictUnusedTwitchVodCache,
  formatGigabytes,
  getTwitchVodCacheConfig,
  peekTwitchVodCache,
  isInternalMediaCachePath,
  isTwitchVodAsset,
  isTwitchVodCacheCoolingDown,
  planRejectedLimitRateReport,
  TwitchVodCachePendingError,
  type TwitchVodCacheConfig
} from "./twitch-vod-cache.js";
import { planRecoveryAfterPlaybackPreparationFailure } from "./playout-recovery.js";
import { measureIncidentAreaHealth, planIncidentResolutions } from "./incident-classes.js";
import { getPlayoutFeedHealthOptions, shouldRestartStalledPlayout } from "./playout-feed-health.js";
import { getDurationBoundOptions, shouldEndAssetAtDurationBound } from "./duration-bound.js";
import {
  PROGRAM_FEED_SWEEP_LIMIT,
  selectStaleProgramFeedSegments,
  sumSegmentBytes
} from "./program-feed-maintenance.js";
import {
  decideBoundaryPlaybackInput,
  decideCycleEndInsert,
  decideCycleEndPendingAction,
  decideCycleEndRestartFlag,
  decideCycleEndStatus,
  decideFailedCycleInsert,
  decideInsertAfterPrepareFailure,
  decideInsertAfterSelection,
  decidePreviousAssetId,
  isBroadcastCoverageDown,
  isImmediateInputOpenFailure,
  runningAssetTargetMatches,
  selectionTakesPoolPosition,
  shouldBridgeToFallbackBeforeResolve,
  shouldClearInsertOnExit,
  shouldKeepRunningInput,
  shouldShowReconnectSlate,
  type InsertFields,
  type PendingActionFields
} from "./playout-boundary.js";
import {
  PLAY_FAILURE_SKIP_MS,
  buildResolveArgs,
  isFormatUnavailableError,
  isInvalidFormatSpecError,
  orderCandidatesAfterPlayFailures,
  parseResolveOutput,
  resolveFormatCandidates,
  type ResolvedPlayableMedia
} from "./playable-input.js";
import {
  decideQueuePrefetchBudget,
  isProbeCandidatePlayFailed,
  isProbeRefreshDue,
  planQueuePrefetch,
  raceResolveAgainstDeath,
  takeUncountedProbeOutcome
} from "./queue-prefetch.js";
import { LoopWakeLatch } from "./loop-wake.js";
import { ProgrammeGapTracker } from "./playout-gap.js";
import {
  buildPreservedAssetsNote,
  decideSourceDroughtIncident,
  describeSourceSyncStatus,
  planSourceAssetReplacement,
  planSourceIncidentResolution,
  type SourceSyncOutcome
} from "./source-sync-scope.js";
import { buildAssetDisplayTitle } from "./asset-display-title.js";
import { buildStandbySlateSceneInput, shouldPrimeScenePayload } from "./standby-slate.js";
import { buildFlatListingArgs, resolveListingEntryPublishedAt, type FlatListingConnectorKind } from "./source-listing.js";
import { buildTwitchMetadataTitle, resolveTwitchFallbackTitle } from "./twitch-metadata.js";
import { ActiveChatterRoster } from "./active-chatters.js";
import { ChatViewerRequestPass } from "./chat-viewer-requests.js";
import { buildChatProgrammeInfo, readChatProgrammeInfoNow } from "./chat-programme-info.js";
import { nextOnAirCardText, predictNextOnAir, type NextOnAirPlayout, type NextOnAirPrediction } from "./next-on-air.js";
import { answerChatEffect, replyToChatRequest } from "./chat-answers.js";
import { EngagementGameTracker } from "./engagement-game.js";
import {
  ChatGameRuntime,
  buildChatGameOverlayViewFromRuntimeRecord,
  hasActiveChatGameLayer,
  hasChatGameBridgeConsumer,
  resolveChatGameLayerProvisioning,
  resolveChatGameLayerTeardown
} from "./chat-game.js";
import {
  getOutputGopSize,
  getOutputScaleFactor,
  getOutputVideoFilter,
  getWorkerStreamOutputSettings,
  isStreamScaleEnabled,
  type WorkerStreamOutputSettings
} from "./output-settings.js";
import { createTwitchUserIdResolver } from "./twitch-broadcast-channel.js";
import { describeChatConnectionPhase, TwitchChatBridge } from "./twitch-engagement.js";
import { syncTwitchEventSubSubscriptions } from "./twitch-eventsub.js";
import { fetchTwitchLiveStatus } from "./twitch-live-status.js";
import { decideTwitchChannelMetadataWrite } from "./twitch-sync-policy.js";
import { decideTwitchConnectionHeal, validateTwitchAccessToken } from "./twitch-connection-heal.js";

/** Position 0 of the item on air on the process clock: the process start, earlier by its start offset (M124). */
function playoutItemZeroMs(): number {
  return playoutProcessStartedAtMs > 0 ? playoutProcessStartedAtMs - playoutStartOffsetSeconds * 1000 : 0;
}

/** The single synthetic source every locally mounted file belongs to — the global fallback included. */
const LOCAL_LIBRARY_SOURCE_ID = "source-local-library";
let playoutProcess: ChildProcess | null = null;
let playoutProcessStartedAtMs = 0;
// Where in the item the process on air started (M124): 0 from the beginning, more for a continued item.
// Everything that measures "how far into the item" adds it to the time since the process start.
let playoutStartOffsetSeconds = 0;
// The run on air when it keeps a resume point (resume-interrupted.ts: a pool's pick from a file), else null.
let playoutResumeRun: ResumeRun | null = null;
let playoutAssetId = "";
let playoutDestinationId = "";
let playoutDestinationIds: string[] = [];
let playoutRuntimeTargets: DestinationRuntimeTarget[] = [];
let playoutTargetKind: "asset" | "insert" | "standby" | "reconnect" | "live" | "" = "";
let playoutResolvedInput = "";
// The audio track and format of the running programme when it was resolved as a YouTube pair.
let playoutResolvedAudioInput = "";
let playoutFormatId = "";
let playoutFormatCandidateId = "";
// Whether an open failure of this process can be blamed on its format candidate: only when the
// programme is the only remote input. With an audio lane or a live PiP any of them may have failed.
let playoutFormatAttributable = false;
let playoutLastStderrSample = "";
// The database writes ffmpeg's stderr fires, one at a time each (M112, coalescing-writer.ts): a noisy
// input used to queue one write per chunk, exhausted the connection pool and crashed the playout loop.
// The log line per chunk stays.
function logStderrWriteFailed(writer: string): (error: unknown) => void {
  return (error) => {
    logRuntimeEvent("ffmpeg.stderr.write_failed", {
      writer,
      error: error instanceof Error ? error.message : String(error)
    });
  };
}
const playoutStderrRuntimeWriter = new CoalescingWriter<void>({
  // Reads the sample when it runs, so the row gets the latest line.
  write: () =>
    updatePlayoutRuntime((playout) => ({
      ...playout,
      lastStderrSample: playoutLastStderrSample,
      heartbeatAt: new Date().toISOString()
    })),
  onError: logStderrWriteFailed("playout.runtime"),
  minIntervalMs: 2_000
});
const stderrIncidentWriter = new KeyedCoalescingWriter<Parameters<typeof upsertIncident>[0]>(
  (fingerprint) =>
    new CoalescingWriter({
      write: (incident) => upsertIncident(incident),
      onError: logStderrWriteFailed(`incident.${fingerprint}`),
      // The uplink resolves the feed incident on every cycle the feed is fresh again; an upsert held back
      // 10 s would open it once more after that. Only one write at a time for it.
      minIntervalMs: fingerprint === "program-feed.input" ? 0 : 10_000
    })
);
const stderrDestinationFailureWriter = new KeyedCoalescingWriter<string>(
  (destinationId) =>
    new CoalescingWriter({
      write: (line) => markDestinationFailure(destinationId, line),
      onError: logStderrWriteFailed("destination")
    })
);
const uplinkFeedStatusWriter = new CoalescingWriter<void>({
  write: () => updateProgramFeedRuntimeStatus(),
  onError: (error) => {
    logRuntimeEvent("program_feed.status.update.failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  },
  minIntervalMs: 5_000
});
let playoutLiveBridgeInputUrl = "";
let playoutLiveBridgeInputType: LiveBridgeInputType | "" = "";
// M57 stage 2, Etappe C. Two flags because the renderer and the breaker ask different questions.
// `playoutLiveSourceAttached` is the renderer's: skip the opaque snapshot panel whenever we INTEND
// to attach (set before the initial frame is drawn, so the panel never flashes over the live
// video); harmless if a scene-render fallback means no PiP is actually built, because text mode
// draws no source panel anyway. `playoutLiveSourceInputActive` is the breaker's: it is true only
// when a live PiP input was really placed in the running command, so a plain program failure in a
// scene-render fallback can never be blamed on — and open the breaker over — a PiP that was never
// there.
let playoutLiveSourceAttached = false;
let playoutLiveSourceInputActive = false;
// M57 stage 2, Etappe E. What the studio was last told about a pushed source, and the chain the
// telling runs on.
//
// The write is fire-and-forget on purpose: it sits on the reconciliation path, which the comment
// at resolveLiveSourceAttach's caller warns must not await anything expensive before
// startOrSwitchPlayout, and recordOverlayVideoSourceLiveState takes the global state-write lock
// with no timeout of its own. Observation data must never be able to hold up the broadcast path.
//
// Chained rather than simply detached because the lock is a Postgres advisory lock, not an
// in-process queue: two loose writes could commit in the wrong order and leave the studio showing
// the older state. Tail-chaining keeps submission order, and the dedupe key keeps the chain short.
let lastSourceLiveStateKey = "";
let sourceLiveStateWriteChain: Promise<void> = Promise.resolve();
// Chapter boundaries already announced for the current playback window. In-memory on purpose:
// the window key is (asset id, process start), and both this fired set and the ffmpeg process
// die together — a worker restart replays the asset from second zero, so the boundaries must
// re-fire, which an empty set after restart does automatically.
let chapterBoundaryWindowKey = "";
let chapterBoundaryFiredKeys: string[] = [];
// When the worker process last PATCHed helix/channels. Worker-process state (reconcileTwitch runs
// only there); losing it on restart merely allows one immediate write, which is the safe side of
// a throttle.
let lastChannelMetadataWriteAtMs = 0;
// What the chat-settings sync last wrote and when: the write is decided per cycle, not repeated.
let lastChatSettingsWrite: { emoteOnly: boolean | null; atMs: number } = { emoteOnly: null, atMs: 0 };
const CHAT_SETTINGS_REASSERT_INTERVAL_MS = 10 * 60_000;
let plannedStopReason = "";
// What a "restart-requested" stop is for (skip, switch, restart), set where that stop is made and taken by
// the exit handler with plannedStopReason. Only the as-run row reads it (M76).
let asRunStopIntent: AsRunStopIntent = "";
// The as-run log (M76): one row per playout process run. Fire-and-forget and ordered; see as-run.ts.
const asRunLog = createAsRunLog(
  { start: recordAsRunStart, end: recordAsRunEnd, closeOpen: closeOpenAsRunRecords },
  logRuntimeEvent
);
// The runtime write of the last playout exit. The exit handler fires it without waiting, so a cycle that
// has just stopped the process (duration bound, feed watchdog) awaits it before it reads state again;
// otherwise the read can still show the stopped item on air and its insert active (M74).
let pendingPlayoutExitUpdate: Promise<void> = Promise.resolve();
// That write when the database refused it, kept until a cycle applies it again (R3, playout-exit-write.ts).
const failedPlayoutExitWrite = createFailedExitWrite<(playout: AppState["playout"]) => AppState["playout"]>();
// The item that failed to open and is started once more on the next cycle (M94, input-open-retry.ts).
let inputOpenRetry: InputOpenRetryState | null = null;
let uplinkProcesses: UplinkProcessRuntime[] = [];
let uplinkReconnectUntil = "";
const uplinkDestinationStallStartedAt: Map<string, number> = new Map();
// M103 (H7): the uplink watchdog's restarts back off per output profile. A profile whose process the
// watchdog stopped for a dark fault is not started again before its hold ends; a storm on a picture that
// is still on air waits on air (R4), and a restart the channel's network outage caused is not counted (R35).
const uplinkWatchdog = new UplinkWatchdog();
// Why the uplink cycle deliberately left nothing running, for the self-restart check (M103, H8).
let uplinkDeliberateHold = "";
// M103 (H7): crash-loop protection's reset backs off. The hold starts when this process first sees
// protection active and lasts the planned pause; a playable item restarts playout once it is over.
const crashLoopResetBackoff = new RestartBackoff();
let crashLoopHold: { sinceMs: number; plan: RestartBackoffPlan } | null = null;
// The heartbeat windows live in @stream247/core (heartbeat.ts), shared with the web (M90).
type WorkerScheduleOccurrence = ReturnType<typeof buildScheduleOccurrences>[number];
// Hard ceiling on a single reconciliation cycle. If a cycle neither resolves
// nor rejects within this window it is treated as a hung loop (e.g. an
// unbounded yt-dlp/fetch network stall) and the process exits so the
// `restart: unless-stopped` policy brings up a fresh process instead of the
// loop hanging silently for hours while the heartbeat goes stale.
const LOOP_STALL_TIMEOUT_MS = getLoopStallTimeoutMs(process.env);
// Timeout for resolving a remote playable URL via yt-dlp `--get-url`. Without
// this, a network stall to the source leaves the playout-selection await
// hanging forever and wedges the whole playout loop. Clamped to the cycle-await
// ceiling so an operator-configured value can never outlive the stall guard.
const PLAYABLE_INPUT_RESOLVE_TIMEOUT_MS = (() => {
  const raw = process.env.STREAM247_PLAYABLE_INPUT_RESOLVE_TIMEOUT_SECONDS;
  const parsed = raw === undefined || raw === "" ? Number.NaN : Number.parseInt(raw, 10);
  const configured = Number.isFinite(parsed) && parsed > 0 ? parsed * 1000 : 60_000;
  return clampToCycleAwaitCeiling(configured, process.env).effectiveMs;
})();
// Timeout for one yt-dlp listing or metadata call of a source sync (M87, R3 H6). These ran without
// one, so a source host that stopped answering held the worker cycle until the stall guard exited the
// process. Two minutes covers a 200-entry flat listing; the clamp keeps it under the stall guard.
const SOURCE_SYNC_YTDLP_TIMEOUT_MS = clampToCycleAwaitCeiling(120_000, process.env).effectiveMs;
// The timeout is per call, and the syncs walk their sources one by one: three sources on a dead host
// still took one cycle to the stall guard. A call now starts only when its whole timeout ends before the
// cycle's deadline, and a source that ran out of its timeout is paused (M112, remote-call-budget.ts);
// runWorkerCycle starts a new cycle budget.
let workerRemoteCallBudget = RemoteCallBudget.forCycle(LOOP_STALL_TIMEOUT_MS);
// Per sync step, the sources the budget had no room for in the last cycle, in the order they were
// deferred: they go first in the step's next run. Replaced by each run, so a source disabled or removed
// meanwhile drops out.
const sourceSyncDeferredIds = new Map<string, ReadonlySet<string>>();
// True when the Twitch sync's last run deferred sources without starting a single call after the YouTube
// sync had started one: then the YouTube sync keeps Twitch's call time from its first call on, so the
// two take turns. A Twitch run that got no call although YouTube started none holds nobody back.
let twitchSyncHeldBack = false;
// The calls the YouTube sync started in its last run.
let youtubeCallsStarted = 0;
function deferredSourceIdsOf(step: string): ReadonlySet<string> {
  return sourceSyncDeferredIds.get(step) ?? new Set<string>();
}
const sourceSyncPauses = new SourceSyncPauses();

/** A source call that ran out of its timeout: reported as failed as before, and the source is paused. */
function pauseSourceSyncOnTimeout(source: { id: string; externalUrl?: string }, error: unknown): void {
  if (error instanceof ExecFileTextError && error.kind === "timeout") {
    sourceSyncPauses.start(sourceSyncPauseKey(source));
    logRuntimeEvent("source.sync.paused", { sourceId: source.id, pauseMs: SOURCE_SYNC_TIMEOUT_BACKOFF_MS });
  }
}

/** Records which of a sync's sources were deferred this cycle, and says so once per cycle and step. */
function noteSourceSyncDeferrals(step: string, deferredIds: string[]): void {
  sourceSyncDeferredIds.set(step, new Set(deferredIds));
  if (deferredIds.length > 0) {
    logRuntimeEvent("source.sync.deferred", {
      step,
      sourceIds: deferredIds,
      callTimeoutMs: SOURCE_SYNC_YTDLP_TIMEOUT_MS
    });
  }
}
// One roster of who is talking, shared by the engagement game and the skip vote, so the count the
// overlays page prints is the count a skip needs a share of. See active-chatters.ts.
const activeChatters = new ActiveChatterRoster();
const engagementGameTracker = new EngagementGameTracker(activeChatters);
// Owns the live vote and skip tallies. See chat-control.ts.
const chatControl = new ChatControlRuntime({
  activeChatters,
  onEvent: (event, fields) => logRuntimeEvent(event, fields)
});
// Owns the running chat game (snake). See chat-game.ts.
const chatGameRuntime = new ChatGameRuntime({
  onEvent: (event, fields) => logRuntimeEvent(event, fields)
});
const twitchChatBridge = new TwitchChatBridge({
  async onModeratorPresenceCheckIn(window) {
    try {
      await appendPresenceWindowRecord({
        actor: window.actor,
        minutes: window.minutes,
        requestedMinutes: window.requestedMinutes,
        appliedMinutes: window.appliedMinutes,
        clampReason: window.clampReason,
        createdAt: window.createdAt.toISOString(),
        expiresAt: window.expiresAt.toISOString()
      });
      await appendAuditEvent(
        "moderation.checkin",
        `${window.actor} checked in for ${window.appliedMinutes} minutes via Twitch chat (${window.clampReason}).`
      );
    } catch (error) {
      // Recorded where the operator looks, then rethrown so the bridge tells the moderator.
      await upsertIncident({
        scope: "twitch",
        severity: "warning",
        title: "A moderator check-in was not saved",
        message: `${window.actor}'s check-in for ${window.appliedMinutes} minutes could not be written: ${error instanceof Error ? error.message : String(error)}`,
        fingerprint: "moderation.checkin.persist-failed"
      }).catch(() => undefined);
      throw error;
    }
  },
  onChatMessage(message) {
    engagementGameTracker.recordChatMessage({
      actor: message.actor,
      createdAt: message.createdAt
    });

    // Synchronous and non-throwing by contract: this runs inside the IRC socket data handler.
    // The heavier consequences (promoting a vote winner, queueing a request, forcing a boundary)
    // are applied by the worker cycle, which reads the runtime's state.
    const effect = chatControl.handleMessage({
      actor: message.actor,
      message: message.message,
      currentAssetId: latestPlayoutAssetId,
      config: latestChatInteractionConfig,
      operatorHold: latestOperatorHold
    });

    if (effect.kind === "skip-passed" || effect.kind === "request") {
      pendingChatEffects.push(effect);
    }

    // Why a !skip did nothing (M78), and !commands, !now, !next within the reply cooldowns (M104); !now and
    // !next read what plays when asked (R22). chat-answers.ts; the skip line and !commands go out in this turn.
    void answerChatEffect({
      effect,
      say: twitchChatBridge.say.bind(twitchChatBridge),
      config: latestChatInteractionConfig,
      locale: viewerLanguage(),
      programme: readChatProgrammeForAnswer
    }).catch(() => undefined);

    // Every accepted skip vote goes on air within a second (see CHAT_SKIP_FLUSH_DELAY_MS). The
    // passed campaign flushes too: its full bar stays honest on screen until the worker cycle
    // applies the skip and clears the row.
    if (effect.kind === "skip-recorded" || effect.kind === "skip-passed") {
      scheduleChatSkipFlush();
    }

    // The game shares the same intake as votes: every message, before the display rate limiter,
    // so emote-only rooms still steer it. Inputs apply synchronously in arrival order — several
    // emotes between two rendered frames move the snake several cells, which is the intended
    // behaviour of a game that moves only on input.
    if (chatGameRuntime.handleChatMessage(message.message)) {
      scheduleChatGameFlush();
    }
  },
  onChatGameCommand: (args) => handleChatGameCommand(args),
  // Any change to the overlay-facing buffer — a message that passed the display limiter, a
  // moderation removal, a disconnect clearing everything — reaches the persisted row within the
  // flush window. Moderation is why this cannot wait for the worker cycle: a deleted message
  // must leave the broadcast in about a second, not in up to thirty.
  onOverlayMessagesChanged() {
    scheduleChatOverlayFlush();
  },
  // A refused login is the one chat fault an operator has to act on: the token cannot read chat,
  // so no amount of reconnecting will help. It gets an incident rather than another disconnect
  // line, because the fix is granting chat access and reconnecting the Twitch account.
  onConnectionPhaseChanged(phase, detail) {
    logRuntimeEvent("chat.connection.phase", { phase, detail });
    if (phase === "login-rejected") {
      void upsertIncident({
        scope: "twitch",
        severity: "warning",
        title: "Twitch chat login refused",
        message: `${describeChatConnectionPhase(phase)}. Twitch said: ${detail || "login refused"}.`,
        fingerprint: "twitch.chat.login-rejected"
      }).catch(() => undefined);
      return;
    }

    // "idle" means chat was switched off, which retires the request to reconnect just as a
    // successful login does — otherwise the incident would outlive the feature it describes.
    if (phase === "connected" || phase === "idle") {
      void resolveIncident("twitch.chat.login-rejected", describeChatConnectionPhase(phase)).catch(() => undefined);
    }
  }
});
// Latest values the IRC handler needs but cannot fetch itself, refreshed by the worker cycle.
let latestPlayoutAssetId = "";
// The Pin or Fallback (M78) or the operator's Play now / Insert (M79) holding the air: while one does, a
// viewer skip vote neither starts nor counts.
let latestOperatorHold: OperatorHold = "";
let latestChatInteractionConfig = createDefaultChatInteractionConfig();
// Latest engagement settings, cached by the worker cycle for the chat-overlay flush. Null until
// the first cycle: flushing before settings are known could only write a wrong gate.
let latestEngagementSettings: AppState["engagement"] | null = null;
// Managed config from the most recent cycle read of whichever mode this process runs (worker,
// playout and uplink each refresh it), for the readers that fire between or inside cycles: the
// throttled chat flush, the watchdog thresholds, the feed geometry and the VOD cache tuning.
// Null only before the first cycle, which resolves as env-only — exactly the pre-M56 behaviour.
let latestManagedConfig: AppState["managedConfig"] | null = null;

/**
 * The channel language for texts written between cycles — the chat bot's replies — from the
 * managed config the last cycle refreshed. Before the first cycle that is env or English, the same
 * env-first order every other between-cycle reader of latestManagedConfig follows.
 */
function viewerLanguage(): ViewerLocale {
  return resolveChannelLanguage(latestManagedConfig ?? undefined);
}
// What !now and !next answer (M104), rebuilt by every reconcileChatInteraction from the state it reads: the
// fallback when the playout row cannot be read at the moment a viewer asks (R22).
let latestChatProgrammeInfo: ChatProgrammeInfo = { nowTitle: "", nextTitle: "", nextStartsAt: "", nextExpectedAt: "", channelUrl: "" };
// What an answer needs beside the playout row, from the last chat cycle: the schedule, pools and assets the
// next item is predicted from (M107), and the link to /channel. Null before the first chat cycle, which
// answers from the fallback.
let latestChatProgrammeContext: { state: AppState; appUrl: string } | null = null;

/** What !now and !next answer from, read when asked (R22). Never throws. */
function readChatProgrammeForAnswer(): Promise<ChatProgrammeInfo> {
  const context = latestChatProgrammeContext;
  if (!context) {
    return Promise.resolve(latestChatProgrammeInfo);
  }
  return readChatProgrammeInfoNow({
    readTitles: readPlayoutProgrammeTitles,
    predictNext: (playout) => predictWorkerNextOnAir(context.state, playout),
    timeZone: resolveChannelTimeZone(context.state.managedConfig),
    appUrl: context.appUrl,
    locale: viewerLanguage(),
    fallback: latestChatProgrammeInfo
  });
}

// Effects the socket handler cannot apply itself; drained by the worker cycle.
const pendingChatEffects: ChatControlEffect[] = [];

// A game command may do real work at most this often. Info is a pair of reads, starting a round is
// an overlay write plus a settings write plus a reconcile — a room typing "!game" in unison must
// not turn that into a write storm, and Twitch would drop the duplicate replies anyway.
// The room and the moderators each have their own window (M125, chat-game-cooldown.ts).
const CHAT_GAME_COMMAND_COOLDOWN_MS = 5_000;
const chatGameCooldowns = createChatGameCooldowns(CHAT_GAME_COMMAND_COOLDOWN_MS);

/**
 * Answers a game command from chat.
 *
 * Info is open to the room; starting and stopping a round are moderator-only, because they switch
 * a panel on and off in the live broadcast — the one surface viewers cannot opt out of. The
 * moderator badge is what Twitch puts on the operator's own account, so this needs no broadcaster
 * right and no API call: the badge arrives in the PRIVMSG tags.
 *
 * Returns the line to say back, or "" for silence.
 */
async function handleChatGameCommand(args: {
  command: ChatGameCommand;
  actor: string;
  isModerator: boolean;
}): Promise<string> {
  if (!chatGameCooldowns.claim(chatGameCommandLane(args.command, args.isModerator), Date.now())) {
    return "";
  }

  const settings = await readChatGameSettingsRecord();

  if (args.command.kind === "info") {
    // The settings row names which game the rules are for; the runtime says whether a round is
    // actually on air. Both are needed: settings alone would announce a game nobody can see.
    return formatChatGameInfoReply({
      running: chatGameRuntime.isActive() ? { gameId: settings.gameId } : null,
      settings,
      locale: viewerLanguage()
    });
  }

  if (!args.isModerator) {
    return viewerText(viewerLanguage(), "chat.game.moderatorOnly", { actor: args.actor });
  }

  if (args.command.kind === "stop") {
    await updateAppState((state) => ({ ...state, overlay: { ...state.overlay, ...resolveChatGameLayerTeardown(state.overlay) } }));
    await reconcileChatGame();
    await appendAuditEvent("chat.game.stopped", `${args.actor} stopped the chat game from Twitch chat.`);
    return viewerText(viewerLanguage(), "chat.game.stopped");
  }

  const gameId = args.command.gameId;
  // The overlay first, then the rules: reconcileChatGame reads both, and a settings row naming a
  // game nobody can see would be the exact state the operator reported — a game that "does
  // nothing". Writing the layer first means the worst interleaving is an empty panel for one
  // cycle, never a silently ignored round.
  const written = await updateAppState((state) => {
    const provisioning = resolveChatGameLayerProvisioning(state.overlay);
    return provisioning.ok ? { ...state, overlay: { ...state.overlay, ...provisioning.overlay } } : state;
  });
  // Judged on the state as written, never on what chat asked for: normalizeState drops layers past
  // the studio's cap without a word, and a reply built from the intent would announce a board
  // nobody can see. Nothing else is touched on a refusal — no rules row, no audit line, and the
  // overlay is exactly as the operator left it.
  if (!hasActiveChatGameLayer(written.overlay)) {
    return formatChatGameNoRoomReply({ gameId, layerCount: written.overlay.customLayers.length, locale: viewerLanguage() });
  }
  await writeChatGameSettingsRecord({ ...settings, gameId, updatedAt: new Date().toISOString() });
  // Immediately, not on the next cycle: a viewer who typed "!snake" and waits half a minute for a
  // board concludes the command did not work and types it again.
  await reconcileChatGame();
  await appendAuditEvent("chat.game.started", `${args.actor} started ${gameId} from Twitch chat.`);

  return formatChatGameInfoReply({ running: { gameId }, settings: { ...settings, gameId }, locale: viewerLanguage() });
}

// Game-state writes are throttled to one per this window. State writes go through the global
// serialisation lock, and a room hammering four emotes must not turn into a write per message —
// while the 30s worker cycle alone would leave the on-air snake half a minute behind the chat
// that steers it. One flush a second keeps both sides honest; playout reads on its own cadence.
const CHAT_GAME_FLUSH_DELAY_MS = 1_000;
let chatGameFlushTimer: NodeJS.Timeout | null = null;

function scheduleChatGameFlush(): void {
  if (chatGameFlushTimer) {
    return;
  }

  chatGameFlushTimer = setTimeout(() => {
    chatGameFlushTimer = null;
    void flushChatGameRuntime().catch((error: unknown) => {
      // A failed flush loses at most one second of moves, and the next input reschedules; the
      // round itself lives in memory and the worker cycle flushes again anyway.
      logRuntimeEvent("chat.game.flush_failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    });
  }, CHAT_GAME_FLUSH_DELAY_MS);
}

async function flushChatGameRuntime(): Promise<void> {
  if (!chatGameRuntime.consumeDirty()) {
    return;
  }

  const record = chatGameRuntime.getRuntimeRecord();
  if (record) {
    await writeChatGameRuntimeRecord(record);
  }
}

// Skip progress reaches the screen on the game's cadence, not the worker cycle's. The 30s cycle
// is fine for the poll — it runs a minute and its ballots trickle — but a skip campaign is a
// rally: someone typed !skip and needs the count on air while others can still join a 120s
// window. Write volume stays bounded without consulting the dirty flag, because only an accepted
// vote schedules a flush and each viewer is accepted at most once per campaign.
const CHAT_SKIP_FLUSH_DELAY_MS = 1_000;
let chatSkipFlushTimer: NodeJS.Timeout | null = null;

function scheduleChatSkipFlush(): void {
  if (chatSkipFlushTimer) {
    return;
  }

  chatSkipFlushTimer = setTimeout(() => {
    chatSkipFlushTimer = null;
    void flushChatSkipVote().catch((error: unknown) => {
      // A failed flush costs at most a second of on-air progress; the next accepted vote
      // reschedules, and the worker cycle flushes again regardless.
      logRuntimeEvent("chat.skip.flush_failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    });
  }, CHAT_SKIP_FLUSH_DELAY_MS);
}

/**
 * Writes the campaign snapshot, or the empty record when none is collecting — clearing must reach
 * the row too, or the overlay would replay a finished campaign until its window lapsed. Does not
 * consume the runtime's dirty flag: that belongs to the cycle flush, and stealing it here would
 * suppress the poll write that shares it.
 */
async function flushChatSkipVote(): Promise<void> {
  const record = chatControl.getSkipVoteRecord(latestChatInteractionConfig);
  await writeChatSkipVoteRecord({ ...(record ?? {}), updatedAt: new Date().toISOString() });
}

// Chat-overlay writes share the skip vote's throttle shape: at most one write per window however
// fast the room talks, because every state write crosses the global serialisation lock.
const CHAT_OVERLAY_FLUSH_DELAY_MS = 1_000;
let chatOverlayFlushTimer: NodeJS.Timeout | null = null;
// What was last written, so a cycle that changed nothing writes nothing.
let lastChatOverlayFlushKey = "";

function scheduleChatOverlayFlush(): void {
  if (chatOverlayFlushTimer) {
    return;
  }

  chatOverlayFlushTimer = setTimeout(() => {
    chatOverlayFlushTimer = null;
    void flushChatOverlayMessages().catch((error: unknown) => {
      // A failed flush costs at most a second of chat freshness; the next buffer change
      // reschedules, and the worker cycle flushes again regardless.
      logRuntimeEvent("chat.overlay.flush_failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    });
  }, CHAT_OVERLAY_FLUSH_DELAY_MS);
}

/**
 * Writes the bridge's current buffer as the on-air chat row: display name, text, timestamp —
 * the login the bridge keeps for moderation matching stays in the worker, and user ids never
 * existed on this path at all. With the runtime gate off the row is written empty, which is what
 * takes the panel off air when an operator disables chat between two messages.
 */
async function flushChatOverlayMessages(): Promise<void> {
  const settings = latestEngagementSettings;
  if (!settings) {
    return;
  }

  const enabled = isEngagementChatRuntimeEnabled(settings, process.env, latestManagedConfig);
  const record = {
    enabled,
    position: settings.chatPosition,
    maxMessages: settings.maxMessages,
    messages: enabled
      ? twitchChatBridge.getRecentMessages().map((event) => ({
          name: event.actor,
          text: event.message,
          at: event.createdAt,
          ...(event.segments.length > 0 ? { segments: event.segments } : {})
        }))
      : []
  };

  const key = JSON.stringify(record);
  if (key === lastChatOverlayFlushKey) {
    return;
  }

  await writeChatOverlayMessagesRecord({ ...record, updatedAt: new Date().toISOString() });
  lastChatOverlayFlushKey = key;
}
const PLAYOUT_CRASH_LOOP_THRESHOLD = 3;
const PLAYOUT_CRASH_LOOP_WINDOW_MS = 10 * 60_000;
// A function rather than module-level constants since M56 part 2: the cadence is managed config
// first, and a value saved in the GUI must reach the next cycle without a process restart.
function getPlayoutReconnectRuntimeConfig() {
  return getPlayoutReconnectConfig(process.env, latestManagedConfig);
}
const TWITCH_EVENTSUB_SYNC_INTERVAL_MS = 10 * 60_000;
const TWITCH_LIVE_STATUS_SYNC_INTERVAL_MS = 60_000;
const STREAM247_RELAY_ENABLED = isRelayModeEnabled(process.env);
const STREAM247_UPLINK_INPUT_MODE = getUplinkInputMode(process.env);
const STREAM247_RELAY_DESTINATION_ID = "relay-local";
const DESTINATION_FAILURE_COOLDOWN_SECONDS = Number(
  process.env.DESTINATION_FAILURE_COOLDOWN_SECONDS || String(DEFAULT_DESTINATION_FAILURE_COOLDOWN_SECONDS)
);
const UPLINK_DESTINATION_STALL_RESTART_SECONDS = (() => {
  // Default lowered from 300s to 60s alongside DEFAULT_DESTINATION_FAILURE_COOLDOWN_SECONDS.
  // Together they keep the destination-recovery window ~1 min for a single-destination setup
  // instead of ~5 min (the May 28 stuck-error shape).
  const raw = process.env.STREAM247_UPLINK_DESTINATION_STALL_RESTART_SECONDS;
  if (raw === undefined || raw === "") {
    return 60;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60;
})();
const NEXT_ASSET_PROBE_READY_TTL_MS = 5 * 60_000;
// A warm remote item is resolved again in the last minute of its entry, while the entry is still used (R12,
// queue-prefetch.ts isProbeRefreshDue): four scans fall in that minute, and a yt-dlp resolve fits in it.
const NEXT_ASSET_PROBE_REFRESH_AHEAD_MS = 60_000;
// At most one such background refresh is started per cycle, next to the awaited budget below.
const MAX_QUEUE_PROBE_REFRESHES_PER_CYCLE = 1;
const NEXT_ASSET_PROBE_FAILED_TTL_MS = 60_000;
// At most one expensive (remote: Twitch VOD cache prep / yt-dlp resolve) queue prefetch may be
// awaited per playout cycle, so a cascade of uncached remote queue assets cannot accumulate
// several sequential ~60-120s resolves and trip the 300s loop stall guard. See queue-prefetch.ts.
const MAX_EXPENSIVE_QUEUE_RESOLVES_PER_CYCLE = 1;
// Hard ceiling on how long stopPlayoutProcess may wait for a child to disappear. SIGTERM escalates
// to SIGKILL after 5s; a child that survives even that (uninterruptible I/O) must not hold the
// reconciliation cycle hostage until the stall guard restarts the container.
const PLAYOUT_STOP_DEADLINE_MS = 20_000;
// Latest overlay scene payload, refreshed by writeOnAirOverlay on every state change that touches
// the overlay. The scene renderer reads it on its own cadence instead of re-reading application
// state per frame.
let currentScenePayload: ReturnType<typeof buildWorkerScenePayload> | null = null;
// True while that payload is the standby or reconnect slate's (writeStandbySlate), M102.
let currentScenePayloadIsSlate = false;
// Live chat-driven overlay state, projected from the persisted poll and skip rows by the scene
// renderer loop. Null when neither is running.
let currentSceneEngagement: OverlayEngagementView | null = null;
// The last poll row read from Postgres, kept so the countdown ticks between reads and a failed
// read cannot blank a running poll.
let lastVoteSessionRecord: ChatVoteSessionRecord | null = null;
// The last skip-campaign row, kept for the same reason: a database blip must not blank a running
// campaign, and the projection's own deadline check takes a genuinely stale row off air.
let lastSkipVoteRecord: ChatSkipVoteRecord | null = null;
// The chat game as last read from the runtime record, refreshed by the scene renderer loop.
// Null when no game is running or no scene carries a game layer.
let currentSceneGame: OverlayGameView | null = null;
// Live chat as the overlay draws it, projected from the persisted chat_overlay_messages row by
// the scene renderer loop. Null when chat is disabled or the row holds nothing fresh.
let currentSceneChat: OverlayChatView | null = null;
// The last chat row, kept for the same reason as the poll and skip rows: a database blip must
// not blank the panel, and the projection's own per-message TTL ages a genuinely stale row off.
let lastChatOverlayRecord: ChatOverlayMessagesRecord | null = null;
// The sampled video-source frame the renderer draws (M57). Null hides the layer — including
// while the feed is away, which is the owner-default behaviour. Filled by the detached sampler
// below; the renderer loop only ever reads it.
let currentSceneSourceFrame: OverlaySourceFrameView | null = null;
// Sampler bookkeeping. All plain module state like the scene views above: single renderer loop,
// single sampler, no concurrent writers beyond the one in-flight capture guarded here.
let sourceSnapshotInFlight = false;
let sourceSnapshotLastStartedAtMs = 0;
let sourceSnapshotLastSuccessAtMs = 0;
let sourceSnapshotDataUri = "";
let sourceSnapshotCapturedAt = "";
let sourceSnapshotSourceId = "";
let sourceSnapshotFailures = 0;
// Managed switch, cadence and decrypted feed URL, re-read on a slow TTL so a settings change
// lands within seconds without putting a config read on every renderer tick.
let sourceSnapshotPolicy: {
  checkedAtMs: number;
  sourceId: string;
  enabled: boolean;
  intervalMs: number;
  url: string;
} | null = null;
const SOURCE_SNAPSHOT_POLICY_TTL_MS = 10_000;
let sceneRendererFonts: SceneRenderFont[] | null = null;
const standbySlatePath = "/tmp/stream247-standby.txt";
const onAirOverlayPath = "/tmp/stream247-on-air.txt";
const tickerStripPath = "/tmp/stream247-ticker-strip.png";

/**
 * The crawl this playout process is running, or null when it is running none.
 *
 * Set once per start and held for the life of the process, because the ffmpeg graph is fixed for
 * the life of the process: the strip is one file, read once, and moved by the encoder. It is also
 * what puts the renderer into crawl mode, so the band is only ever drawn empty when there really
 * is a line being moved across it.
 */
let activeTickerCrawl: TickerCrawlCommandConfig | null = null;

/** Whether the stale-ticker incident is currently raised, so the resolve is not a per-cycle write. */
let tickerStaleReported = false;

type QueueProbeCacheEntry = {
  status: "ready" | "failed";
  checkedAt: number;
  resolvedInput: string;
  // The audio track when the resolve produced a video+audio pair (YouTube, 2.1); "" otherwise. The
  // pair is only ever used as a unit, see mediaFromProbe.
  resolvedAudioInput: string;
  formatId: string;
  candidateId: string;
  // Whether the quarantine counter has already seen this result. See takeUncountedProbeOutcome.
  outcomeCounted: boolean;
  error: string;
  // The failure was a Twitch archive still downloading (TwitchVodCachePendingError), which says nothing
  // about its source; the source circuit breaker leaves it out (sourceBreakerOutcomesOf).
  pendingDownload: boolean;
  // The asset this entry was resolved for, so the boundary can verify the prefetched input belongs
  // to the asset it is about to start instead of trusting the map key. See playout-boundary.ts.
  assetId: string;
};

type UplinkProcessRuntime = {
  key: string;
  process: ChildProcess;
  destinationIds: string[];
  runtimeTargets: DestinationRuntimeTarget[];
  outputSettings: WorkerStreamOutputSettings;
  startedAt: string;
  plannedStopReason: string;
  /** ffmpeg's own out_time, watched to tell an uplink that is running from one that is working. */
  progress: UplinkProgressState;
  /** Demuxer resyncs, watched to catch an uplink that encodes fine but with audio and video torn apart. */
  discontinuity: UplinkDiscontinuityState;
  /** The last video/audio offsets ffmpeg derived, paired per seam so the skew is logged, not read by hand. */
  seam: UplinkSeamState;
};

const queueProbeCache = new Map<string, QueueProbeCacheEntry>();
let sceneRendererAbortController: AbortController | null = null;
// Wakes requested from inside a running cycle are latched, not dropped. See loop-wake.ts.
const playoutLoopWake = new LoopWakeLatch();
// True while the running process carries real programme content (scheduled tier) rather than a
// fallback/bridge. Only used to measure boundary gaps. See playout-gap.ts.
let playoutIsProgramme = false;
const programmeGapTracker = new ProgrammeGapTracker();
let twitchEventSubLastSyncKey = "";
let twitchEventSubNextSyncAt = 0;
let twitchLiveStatusLastSyncKey = "";
let twitchLiveStatusNextSyncAt = 0;
// When the stored Twitch token was last re-checked against Twitch. Process-lifetime only: a
// restart re-checking once is cheap, and persisting it would be one more field to keep honest.
let twitchConnectionHealLastAttemptAt = 0;
// Process-lifetime cache for the broadcast channel's user id; see twitch-broadcast-channel.ts.
const twitchUserIdResolver = createTwitchUserIdResolver();
// The channel owner token's measured grant, cached per token (packages/core/src/twitch-accounts.ts).
const readChannelOwnerScopes = createTwitchTokenScopeCache();

function isTimestampActive(value: string): boolean {
  return value !== "" && new Date(value).getTime() > Date.now();
}

function getManagedString(state: AppState, key: keyof AppState["managedConfig"], envFallback = ""): string {
  return state.managedConfig[key] || envFallback;
}

function getTwitchClientId(state: AppState): string {
  return getManagedString(state, "twitchClientId", process.env.TWITCH_CLIENT_ID || "");
}

function getTwitchClientSecret(state: AppState): string {
  return getManagedString(state, "twitchClientSecret", process.env.TWITCH_CLIENT_SECRET || "");
}

function getTwitchDefaultCategoryId(state: AppState): string {
  return getManagedString(state, "twitchDefaultCategoryId", process.env.TWITCH_DEFAULT_CATEGORY_ID || "");
}

function getTwitchBroadcastChannelLogin(state: AppState): string {
  return getManagedString(state, "twitchBroadcastChannelLogin", process.env.TWITCH_BROADCAST_CHANNEL_LOGIN || "");
}

function getDiscordWebhookUrl(state: AppState): string {
  return getManagedString(state, "discordWebhookUrl", process.env.DISCORD_WEBHOOK_URL || "");
}

function getSmtpConfig(state: AppState) {
  return {
    host: getManagedString(state, "smtpHost", process.env.SMTP_HOST || ""),
    port: Number(getManagedString(state, "smtpPort", process.env.SMTP_PORT || "0") || "0"),
    user: getManagedString(state, "smtpUser", process.env.SMTP_USER || ""),
    password: getManagedString(state, "smtpPassword", process.env.SMTP_PASSWORD || ""),
    from: getManagedString(state, "smtpFrom", process.env.SMTP_FROM || process.env.SMTP_USER || ""),
    to: getManagedString(state, "alertEmailTo", process.env.ALERT_EMAIL_TO || "")
  };
}

function getMediaRoot(): string {
  return process.env.MEDIA_LIBRARY_ROOT || path.join(process.cwd(), "data", "media");
}

// Re-resolved on every call rather than memoised: since M56 part 2 the tuning is managed config
// first, and a value saved in the GUI must take effect on the next cycle, not the next deploy.
function getTwitchVodCacheRuntimeConfig() {
  const config = getTwitchVodCacheConfig(process.env, getMediaRoot(), latestManagedConfig);
  reportRejectedVodCacheLimitRate(config);
  return config;
}

let reportedRejectedVodCacheLimitRate = "";

/**
 * Says once that the configured bandwidth ceiling was refused. Without this the rejection is
 * invisible: an operator who writes "8Mbps" or "8 Mbit/s" instead of "8M" sees no error and the
 * cache goes back to taking the whole line while the channel is on air.
 */
function reportRejectedVodCacheLimitRate(config: TwitchVodCacheConfig): void {
  const plan = planRejectedLimitRateReport(reportedRejectedVodCacheLimitRate, config, latestManagedConfig !== null);
  if (plan.report) {
    logRuntimeEvent("twitch.vod-cache.limit_rate.rejected", {
      configured: config.limitRateRejected,
      effect: "cache downloads run unthrottled",
      expected: "a number with an optional K/M/G suffix, e.g. 8M"
    });
  }
  reportedRejectedVodCacheLimitRate = plan.remembered;
}

function isAssetBlockedForAutomaticSelection(asset: AssetRecord): boolean {
  // The playout builds its own queue here, not through the core preview filters, so the quarantine has to
  // be applied at this predicate too. It was not, at first: quarantined items kept entering the queue,
  // kept being probed and kept failing, which is the loop the quarantine exists to end.
  if (isAssetProbeQuarantined(asset)) {
    return true;
  }
  return isTwitchVodCacheCoolingDown(asset, getTwitchVodCacheRuntimeConfig().failureCooldownMs);
}

// Twitch VOD downloads run here, detached from every reconciliation cycle. See vod-cache-jobs.ts.
const vodCacheJobRunner = new VodCacheJobRunner({
  ensureCache: (asset, config, execText, options) => ensureTwitchVodCache(asset, config, execText, options),
  async onResult(asset, result) {
    // Cache columns only. `asset` is the snapshot taken when the download was requested, possibly hours
    // ago; writing the whole record back reverted every field a sync or an operator had changed since
    // (created_at, published_at, title, category, include-in-programming, chapters).
    await updateAssetCacheRecords([
      {
        id: asset.id,
        cachePath: result.cachePath,
        cacheStatus: result.status,
        cacheUpdatedAt: result.cacheUpdatedAt,
        cacheError: result.cacheError,
        updatedAt: result.cacheUpdatedAt
      }
    ]);

    if (result.status === "ready") {
      await resolveIncident("playout.twitch-cache.failed", "Twitch VOD cache is ready.");
      return;
    }

    if (result.status === "too-large") {
      // Not a failure: the VOD is simply played from Twitch. Raising an incident here would leave a
      // permanent warning on a channel that is working exactly as configured.
      logRuntimeEvent("vod.cache.too_large", {
        assetId: asset.id,
        sizeBytes: result.sizeBytes,
        limitBytes: getTwitchVodCacheRuntimeConfig().maxAssetBytes
      });
      await resolveIncident("playout.twitch-cache.failed", "Twitch VOD is streamed directly.");
      return;
    }

    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Twitch VOD cache job failed",
      message: result.cacheError || "The Twitch VOD cache job did not produce a usable file.",
      fingerprint: "playout.twitch-cache.failed"
    });
  },
  onEvent: (event, fields) => logRuntimeEvent(event, fields)
});

/**
 * Deletes the cached VOD that just finished playing, and collects abandoned partials.
 *
 * Errors are swallowed: this runs inside the playout reconciliation cycle, and failing to free disk
 * is never a reason to interrupt the channel. The size cap still bounds the cache if this does
 * nothing at all.
 */
async function releaseWatchedVodCache(
  currentAssetId: string,
  finishedAssetId: string,
  state: AppState
): Promise<void> {
  try {
    const config = getTwitchVodCacheRuntimeConfig();
    if (!config.enabled || !canReleaseVodCache(currentAssetId)) {
      return;
    }

    // M62: a replay whose source feeds a pool that a block within the retention horizon draws from
    // stays on disk. The cache used to delete every finished replay at once and fetch it again when
    // the schedule came round — 2.38, 14.51, 4.04 and 9.47 GB on one day — and a replay that came
    // round before its re-download finished aired from Twitch directly.
    const finishedAsset = state.assets.find((asset) => asset.id === finishedAssetId && isTwitchVodAsset(asset));
    // M124: a replay cut part-way is continued from this file when its pool comes back (within 24 hours);
    // deleting it would make the continuation a download or a start from the beginning.
    if (
      finishedAsset &&
      state.playout.resumePoints.some((point) => point.assetId === finishedAsset.id && isResumePointValid(point, Date.now()))
    ) {
      logRuntimeEvent("vod.cache.kept", { assetId: finishedAsset.id, reason: "resume-point" });
      return;
    }
    if (finishedAsset) {
      const moment = getCurrentScheduleMoment({ now: new Date(), timeZone: resolveChannelTimeZone(state.managedConfig) });
      const upcomingPoolIds = collectUpcomingPoolIds({
        blocks: state.scheduleBlocks,
        date: moment.date,
        time: moment.time,
        horizonMinutes: Math.round(config.retentionMs / 60_000)
      });
      if (shouldKeepFinishedVodCache({ assetSourceId: finishedAsset.sourceId, pools: state.pools, upcomingPoolIds })) {
        logRuntimeEvent("vod.cache.kept", {
          assetId: finishedAsset.id,
          reason: "scheduled-within-retention",
          horizonHours: Math.round(config.retentionMs / 3_600_000)
        });
        return;
      }
    }

    const watchedPaths = state.assets
      .filter((asset) => asset.id === finishedAssetId && isTwitchVodAsset(asset))
      .map((asset) => asset.cachePath || buildTwitchVodCachePath(asset, config.cacheRoot));

    const released = await evictUnusedTwitchVodCache(config, watchedPaths);
    if (released.removed.length > 0) {
      logRuntimeEvent("vod.cache.released", {
        files: released.removed.length,
        freedBytes: released.freedBytes
      });
    }
  } catch (error) {
    logRuntimeEvent("vod.cache.release_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function isProgramFeedMode(): boolean {
  return STREAM247_RELAY_ENABLED && STREAM247_UPLINK_INPUT_MODE === "hls";
}

function getProgramFeedRuntimeConfig() {
  return getProgramFeedConfig(process.env, getMediaRoot(), latestManagedConfig);
}

/**
 * Deletes segments from playout runs that have ended.
 *
 * The muxer's delete_segments only reaches what the current process knows about, and with
 * append_list every restart abandons whatever was still inside the window. Measured on the test
 * channel before this existed: 8878 files and 3.7 GB in a directory whose live window is six
 * segments, the oldest from 125 days earlier.
 *
 * Runs on the boundary rather than on a timer, next to the VOD cache release, because that is when
 * a run has just ended and left its tail behind. The disk watermark monitor reuses it as its
 * feed-segments stage, which is why it reports what it freed instead of only that it ran.
 */
async function sweepProgramFeedSegments(): Promise<{ files: number; freedBytes: number }> {
  if (!isProgramFeedMode()) {
    return { files: 0, freedBytes: 0 };
  }

  try {
    const config = getProgramFeedRuntimeConfig();
    const playlist = await fs.readFile(config.playlistPath, "utf8").catch(() => "");
    const entries = await fs.readdir(config.directory, { withFileTypes: true });
    const segments: Array<{ name: string; modifiedAtMs: number; bytes: number }> = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".ts")) {
        continue;
      }
      const stats = await fs.stat(path.join(config.directory, entry.name)).catch(() => null);
      if (stats) {
        segments.push({ name: entry.name, modifiedAtMs: stats.mtimeMs, bytes: stats.size });
      }
    }

    const stale = selectStaleProgramFeedSegments({ segments, playlist, nowMs: Date.now() });
    if (stale.length === 0) {
      return { files: 0, freedBytes: 0 };
    }

    const freedBytes = sumSegmentBytes(segments, stale);
    for (const name of stale) {
      await fs.rm(path.join(config.directory, name), { force: true });
    }

    logRuntimeEvent("program-feed.segments.swept", {
      files: stale.length,
      freedBytes,
      remaining: segments.length - stale.length,
      // Named so a backlog draining over several boundaries is visible as progress rather than
      // looking like the same sweep running over and over without effect.
      capped: stale.length >= PROGRAM_FEED_SWEEP_LIMIT
    });
    return { files: stale.length, freedBytes };
  } catch (error) {
    logRuntimeEvent("program-feed.sweep_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
    return { files: 0, freedBytes: 0 };
  }
}

// Global disk self-protection (M55). The staging decision is pure and lives in disk-watermark.ts;
// everything here is the I/O around it: measuring the volume, running the chosen stage, and
// telling the operator what happened.

/** Stages already run in the current eviction episode. Empty whenever free space is healthy. */
let diskWatermarkEpisode: DiskWatermarkStageResult[] = [];
/** True while a watermark incident is open, so resolution runs once instead of on every idle cycle. */
let diskWatermarkIncidentRaised = false;

/** How each stage's haul is named in incidents, so the operator reads what was freed, not a key. */
const DISK_WATERMARK_STAGE_DETAIL: Record<DiskWatermarkStage, string> = {
  "source-frames": "sampled video-source frames",
  "vod-cache": "unused Twitch VOD cache entries",
  "feed-segments": "orphaned program-feed segments",
  thumbnails: "old asset thumbnails"
};

function formatFreePercent(freeBytes: number, totalBytes: number): string {
  return `${((freeBytes / totalBytes) * 100).toFixed(1)}%`;
}

/**
 * Runs one eviction stage and reports what it freed. Every stage composes an existing, already
 * safety-reasoned mechanism rather than deleting on its own: the VOD cache eviction with its
 * partial/lock rules, the capped feed sweep with its playlist-and-age rules, and the capped
 * thumbnail selection. Protection always comes from collectDiskProtectedAssetIds — media the
 * schedule or queue still references is never offered to any of them.
 */
async function runDiskWatermarkStage(
  stage: DiskWatermarkStage,
  state: AppState
): Promise<{ freedBytes: number; removedFiles: number }> {
  if (stage === "source-frames") {
    // Sampled source frames are the cheapest loss on the ladder: a live one regenerates within
    // one capture interval, an old one belongs to a sampler that stopped. No protection set —
    // nothing here is ever the only copy of anything.
    const directory = getSourceSnapshotDirectory(getMediaRoot());
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    const files: SourceFrameFileInfo[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) {
        continue;
      }
      const filePath = path.join(directory, entry.name);
      const stats = await fs.stat(filePath).catch(() => null);
      if (stats) {
        files.push({ filePath, modifiedAtMs: stats.mtimeMs, bytes: stats.size });
      }
    }

    let freedBytes = 0;
    let removedFiles = 0;
    for (const file of selectEvictableSourceFrames({ files, nowMs: Date.now() })) {
      const deleted = await fs.rm(file.filePath, { force: true }).then(
        () => true,
        () => false
      );
      if (deleted) {
        freedBytes += file.bytes;
        removedFiles += 1;
      }
    }
    return { freedBytes, removedFiles };
  }

  if (stage === "vod-cache") {
    const config = getTwitchVodCacheRuntimeConfig();

    // The same gate the boundary release uses: a playout that cannot say what it is playing is
    // reconnecting, in standby, or freshly restarted — exactly the moments its runtime keep-list
    // is incomplete. Skipping costs one cycle and advances the ladder to stages whose protection
    // does not depend on the playout knowing its own state.
    if (!canReleaseVodCache(state.playout.currentAssetId)) {
      return { freedBytes: 0, removedFiles: 0 };
    }

    const protectedIds = collectDiskProtectedAssetIds(state);
    const protectedPaths = state.assets
      .filter((asset) => protectedIds.has(asset.id) && isTwitchVodAsset(asset))
      .map((asset) => asset.cachePath || buildTwitchVodCachePath(asset, config.cacheRoot));
    const releasable = await collectReleasableVodCachePaths(config, protectedPaths);
    const result = await evictUnusedTwitchVodCache(config, releasable);
    return { freedBytes: result.freedBytes, removedFiles: result.removed.length };
  }

  if (stage === "feed-segments") {
    // In relay mode this is the same capped, playlist-respecting sweep the boundary runs; outside
    // relay mode there is no program feed and the stage frees nothing, which simply advances the
    // ladder.
    const result = await sweepProgramFeedSegments();
    return { freedBytes: result.freedBytes, removedFiles: result.files };
  }

  // Thumbnails have no reference index of their own (no playlist, no watched paths), so protection
  // is by asset id: every asset the schedule blocks, pools and broadcast queue reference maps
  // through getAssetThumbnailPath, and only files outside that set are offered for eviction.
  const mediaRoot = getMediaRoot();
  const protectedPaths = [...collectDiskProtectedAssetIds(state)].map((assetId) =>
    getAssetThumbnailPath(assetId, mediaRoot)
  );
  const directory = getThumbnailDirectory(mediaRoot);
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const files: ThumbnailFileInfo[] = [];
  for (const entry of entries) {
    // .jpg.tmp leftovers can only come from a process that died between the render and the
    // rename; nothing reads them, so they are sweepable like the source-frame temps.
    if (!entry.isFile() || !(entry.name.endsWith(".jpg") || entry.name.endsWith(".jpg.tmp"))) {
      continue;
    }
    const filePath = path.join(directory, entry.name);
    const stats = await fs.stat(filePath).catch(() => null);
    if (stats) {
      files.push({ filePath, modifiedAtMs: stats.mtimeMs, bytes: stats.size });
    }
  }

  let freedBytes = 0;
  let removedFiles = 0;
  for (const file of selectEvictableThumbnails({ files, protectedPaths })) {
    const deleted = await fs.rm(file.filePath, { force: true }).then(
      () => true,
      () => false
    );
    if (deleted) {
      freedBytes += file.bytes;
      removedFiles += 1;
    }
  }
  return { freedBytes, removedFiles };
}

/**
 * The disk watermark monitor: one measurement and at most one eviction stage per worker cycle.
 *
 * Bounded on purpose, for the same reason the feed sweep is capped: a disk that filled over weeks
 * does not need to be emptied inside one cycle, and a cycle that suddenly deletes tens of
 * gigabytes is itself a reliability event. One stage per 30-second cycle drains pressure fast
 * enough while keeping each cycle's cost roughly constant.
 *
 * Errors are swallowed into a runtime event: failing to free disk is never a reason to fail the
 * worker cycle, and the per-cache guardrails still hold if this does nothing at all.
 */
async function enforceDiskWatermark(): Promise<void> {
  try {
    // Managed config wins, env is the fallback. The read is tolerant on purpose: with the
    // database unreachable the watermark degrades to env-only resolution instead of dying —
    // the same posture it had before the settings moved into managed config. (Actually running
    // an eviction stage has always needed application state for the protection set.)
    const managedConfig = await readAppState()
      .then((state) => state.managedConfig)
      .catch(() => null);
    const config = resolveDiskWatermarkConfig(managedConfig, process.env);
    if (!config.enabled) {
      return;
    }

    const mediaRoot = getMediaRoot();
    const volume = await fs.statfs(mediaRoot);
    const freeBytes = Number(volume.bavail) * Number(volume.bsize);
    const totalBytes = Number(volume.blocks) * Number(volume.bsize);
    const decision = decideDiskWatermarkAction({
      freeBytes,
      totalBytes,
      config,
      completedStages: diskWatermarkEpisode
    });

    if (decision.kind === "idle") {
      if (diskWatermarkIncidentRaised) {
        diskWatermarkIncidentRaised = false;
        const message = "Free space on the media volume is back above the watermark.";
        await resolveIncident("disk.watermark.evicted", message);
        await resolveIncident("disk.watermark.exhausted", message);
      }
      return;
    }

    if (decision.kind === "recovered") {
      logRuntimeEvent("disk.watermark.recovered", { freedBytes: decision.freedBytes, freeBytes, totalBytes });
      diskWatermarkEpisode = [];
      if (diskWatermarkIncidentRaised) {
        diskWatermarkIncidentRaised = false;
        const message = `Eviction freed ${formatGigabytes(decision.freedBytes)}; free space on the media volume is back above the recovery watermark.`;
        await resolveIncident("disk.watermark.evicted", message);
        await resolveIncident("disk.watermark.exhausted", message);
      }
      return;
    }

    if (decision.kind === "exhausted") {
      logRuntimeEvent("disk.watermark.exhausted", { freedBytes: decision.freedBytes, freeBytes, totalBytes });
      // The episode ends but the ladder may retry on later cycles, because evictable media does
      // appear on its own — a VOD finishes playing, a playout run leaves its segment tail behind.
      // The critical incident is what tells the operator that retrying alone will not fix this.
      diskWatermarkEpisode = [];
      diskWatermarkIncidentRaised = true;
      await upsertIncident({
        scope: "system",
        severity: "critical",
        title: "Media disk is almost full and eviction cannot free it",
        message: `Free space on the media volume is down to ${formatFreePercent(freeBytes, totalBytes)} (${formatGigabytes(freeBytes)} of ${formatGigabytes(totalBytes)}) and every eviction stage — sampled video frames, unused VOD cache, orphaned feed segments, old thumbnails — has run without reaching the ${String(Math.round(config.recoverFreeRatio * 100))}% recovery watermark; only ${formatGigabytes(decision.freedBytes)} could be reclaimed. Media the schedule still references is never evicted, so an operator has to free space before playout, feed segments or downloads start failing writes.`,
        fingerprint: "disk.watermark.exhausted"
      });
      return;
    }

    const state = await readAppState();
    const result = await runDiskWatermarkStage(decision.stage, state);
    diskWatermarkEpisode = [...diskWatermarkEpisode, { stage: decision.stage, freedBytes: result.freedBytes }];
    logRuntimeEvent("disk.watermark.stage", {
      stage: decision.stage,
      freedBytes: result.freedBytes,
      files: result.removedFiles,
      freeBytes,
      totalBytes
    });

    // The incident names what was freed and why, so the operator can read what happened without
    // the runtime log. Stages that freed nothing only log — on a genuinely full disk the incident
    // that matters is the critical one, and it must not be buried under empty-handed sweeps.
    if (result.freedBytes > 0) {
      diskWatermarkIncidentRaised = true;
      await upsertIncident({
        scope: "system",
        severity: "warning",
        title: "Low disk space triggered media eviction",
        message: `Free space on the media volume fell to ${formatFreePercent(freeBytes, totalBytes)} (${formatGigabytes(freeBytes)} of ${formatGigabytes(totalBytes)}), below the ${String(Math.round(config.triggerFreeRatio * 100))}% watermark; removed ${String(result.removedFiles)} ${DISK_WATERMARK_STAGE_DETAIL[decision.stage]} (${formatGigabytes(result.freedBytes)}) to climb back above ${String(Math.round(config.recoverFreeRatio * 100))}%. Media the schedule still references is never touched.`,
        fingerprint: "disk.watermark.evicted"
      });
    }
  } catch (error) {
    logRuntimeEvent("disk.watermark.check_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

// The second watermark: observation only, for the volumes eviction cannot help (M57). The pure
// decision and the honest description of what the measurement covers live in system-volume.ts;
// this is the I/O around it. The flag carries "the incident is already open" between cycles so
// the alert fires once per breach, not once per 30-second measurement — after a worker restart
// it resets, and the raise then re-runs into the same fingerprint, which upsertIncident absorbs.
let systemVolumeIncidentOpen = false;

async function observeSystemVolume(): Promise<void> {
  try {
    // Same tolerant managed-config read as the eviction watermark: with the database unreachable
    // the thresholds degrade to env-only resolution instead of dying.
    const managedConfig = await readAppState()
      .then((state) => state.managedConfig)
      .catch(() => null);
    const config = resolveSystemVolumeWatermarkConfig(managedConfig, process.env);

    // "/" is the worker container's root filesystem — the closest observable stand-in for the OS
    // volume (see system-volume.ts for exactly how far that approximation carries).
    const volume = await fs.statfs("/");
    const freeBytes = Number(volume.bavail) * Number(volume.bsize);
    const totalBytes = Number(volume.blocks) * Number(volume.bsize);
    const decision = decideSystemVolumeObservation({
      freeBytes,
      totalBytes,
      config,
      incidentOpen: systemVolumeIncidentOpen
    });

    if (decision === "raise") {
      systemVolumeIncidentOpen = true;
      // Reported for context, not thresholded: the database's logical size tells the operator
      // whether the database is what is eating the volume. -1 means it could not be read; the
      // incident still fires, because the free-space measurement is the one that matters.
      const databaseSizeBytes = await readDatabaseSizeBytes().catch(() => -1);
      const databaseDetail =
        databaseSizeBytes >= 0
          ? `the application database currently holds ${formatGigabytes(databaseSizeBytes)}`
          : "the application database size could not be read";
      const message = `Free space on the system volume is down to ${formatFreePercent(freeBytes, totalBytes)} (${formatGigabytes(freeBytes)} of ${formatGigabytes(totalBytes)}), measured at the worker's root filesystem as the closest observable stand-in for the OS and database volumes; ${databaseDetail}. Nothing here can be freed automatically — media eviction only relieves the media volume — so an operator has to free space before the database or the host stops accepting writes.`;
      logRuntimeEvent("system.volume.low", { freeBytes, totalBytes, databaseSizeBytes });
      await upsertIncident({
        scope: "system",
        severity: "critical",
        title: "System volume is running out of space",
        message,
        fingerprint: "system.volume.low"
      });
      await sendAlert("System volume warning", message);
      return;
    }

    if (decision === "resolve") {
      systemVolumeIncidentOpen = false;
      logRuntimeEvent("system.volume.recovered", { freeBytes, totalBytes });
      await resolveIncident("system.volume.low", "Free space on the system volume is back above the recovery mark.");
    }
  } catch (error) {
    logRuntimeEvent("system.volume.check_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

// M114: the relay image cannot run a healthcheck of its own, so the worker asks its API (relay-watch.ts).
// Created on the first cycle, seeded from the open incident rows like the volume monitors (M95).
let relayWatch: RelayWatch | null = null;

async function observeRelay(): Promise<void> {
  if (relayWatch === null) {
    const state = await readAppState();
    relayWatch = new RelayWatch(
      state.incidents.some((incident) => incident.status === "open" && incident.fingerprint === RELAY_UNREACHABLE_FINGERPRINT)
    );
  }
  const managed = await readManagedConfigRecord();
  const inUse = relayInUse({
    relayModeEnabled: STREAM247_RELAY_ENABLED,
    uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
    sourceLiveEnabled: resolveSourceLiveEnabled(managed, process.env)
  });
  const action = await relayWatch.cycle(inUse, isRelayApiReachable);
  if (action.action === "raise") {
    logRuntimeEvent("relay.unreachable", { unreachableForMs: action.unreachableForMs });
    await upsertIncident({
      scope: "system",
      severity: "critical",
      title: "Relay is not answering",
      message: relayUnreachableMessage(action.unreachableForMs),
      fingerprint: "relay.unreachable"
    });
  } else if (action.action === "resolve") {
    logRuntimeEvent("relay.reachable", { inUse });
    await resolveIncident("relay.unreachable", inUse ? "The relay answers again." : "Nothing uses the relay any more.");
  }
}

/** Set once the first worker cycle has seeded the flags above from the open incident rows. */
let stateIncidentFlagsRearmed = false;

/**
 * First cycle after a start (M95, H5): the two volume monitors above learn which of their incidents
 * are still open, so they re-measure and close them, and `secrets.key-mismatch` is closed when
 * every stored secret decrypts again. A failed read leaves the step to the next cycle.
 */
async function rearmStateIncidentsOnce(): Promise<void> {
  if (stateIncidentFlagsRearmed) {
    return;
  }

  const state = await readAppState();
  const flags = rearmStateIncidentFlags(state.incidents);
  diskWatermarkIncidentRaised = diskWatermarkIncidentRaised || flags.diskWatermarkIncidentRaised;
  systemVolumeIncidentOpen = systemVolumeIncidentOpen || flags.systemVolumeIncidentOpen;
  const secrets = await resolveSecretKeyMismatchWhenSecretsDecrypt();
  stateIncidentFlagsRearmed = true;
  logRuntimeEvent("incident.state_flags.rearmed", {
    diskWatermark: flags.diskWatermarkIncidentRaised,
    systemVolume: flags.systemVolumeIncidentOpen,
    secretKeyMismatch: secrets.outcome,
    secretsChecked: secrets.checked,
    secretsFailed: secrets.failed
  });
}

// A channel timezone Intl rejects is skipped by resolveChannelTimeZone (M85); this makes the skip
// visible. Best-effort like the volume watch: a failed incident write must not cost the cycle.
async function observeChannelTimeZone(state: AppState): Promise<void> {
  try {
    const plan = planChannelTimeZoneIncident({ managedConfig: state.managedConfig, incidents: state.incidents });
    if (plan.action === "raise") {
      logRuntimeEvent("config.channel_timezone.invalid", { message: plan.message });
      await upsertIncident({
        scope: "system",
        severity: "warning",
        title: "Channel timezone is not valid",
        message: plan.message,
        fingerprint: "config.channel-timezone.invalid"
      });
    } else if (plan.action === "resolve") {
      await resolveIncident("config.channel-timezone.invalid", "The configured channel timezone is valid again.");
    }
  } catch (error) {
    logRuntimeEvent("config.channel_timezone.check_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

// The asset-retention sweep (M57): at most once per hour, because it hydrates the full state
// under the write lock and the growth it addresses builds over weeks, not cycles. The decision
// logic and the reference-path inventory live in @stream247/db (asset-retention.ts); this wiring
// resolves the managed switch and reports. The counters are logged on EVERY sweep — with the
// switch off, the sweep classifies and logs what it WOULD delete and why the rest stays, so an
// operator watches first and enables second.
const ASSET_RETENTION_SWEEP_INTERVAL_MS = 60 * 60_000;
let assetRetentionLastSweepMs = 0;

async function sweepAssetRetention(): Promise<void> {
  const nowMs = Date.now();
  if (nowMs - assetRetentionLastSweepMs < ASSET_RETENTION_SWEEP_INTERVAL_MS) {
    return;
  }
  assetRetentionLastSweepMs = nowMs;

  try {
    const managedConfig = await readAppState()
      .then((state) => state.managedConfig)
      .catch(() => null);
    const config = resolveAssetRetentionConfig(managedConfig, process.env);
    const result = await runAssetRetentionSweep({
      protectionDays: config.protectionDays,
      deleteEnabled: config.enabled
    });
    logRuntimeEvent("assets.retention.sweep", {
      enabled: config.enabled,
      protectionDays: config.protectionDays,
      ...result.counters,
      deletedAssets: result.deletedAssets,
      deletedCollectionItems: result.deletedCollectionItems,
      danglingCollectionItems: result.danglingCollectionItems,
      newlyMarkedOrphans: result.newlyMarkedOrphans,
      clearedOrphanMarks: result.clearedOrphanMarks
    });
  } catch (error) {
    // Failing to sweep is never a reason to fail the cycle; the next attempt comes an hour
    // later, which matches how slowly this problem grows.
    logRuntimeEvent("assets.retention.sweep_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function createProgramFeedRunId(): string {
  return `${Date.now()}-${process.pid}`;
}

async function ensureProgramFeedDirectory(): Promise<void> {
  const config = getProgramFeedRuntimeConfig();
  await fs.mkdir(config.directory, { recursive: true });
}

/**
 * Counts audio and video packets in the newest program-feed segment.
 *
 * Video alone proves nothing: when a source runs out, the fps filter keeps manufacturing frames by
 * duplicating the last one, so packets keep flowing while nothing real is being played. Audio
 * cannot be duplicated, which makes it the honest signal for "is there still a source behind this".
 *
 * Returns null when the feed cannot be read at all, so an unreadable directory reads as "no
 * opinion" rather than as a stall.
 */
async function probeProgramFeedPackets(
  playlistPath: string
): Promise<{ audioPackets: number; videoPackets: number } | null> {
  try {
    const directory = path.dirname(playlistPath);
    const playlist = await fs.readFile(playlistPath, "utf8");
    const segments = playlist.split("\n").filter((line) => line.trim().endsWith(".ts"));
    const newest = segments[segments.length - 1];
    if (!newest) {
      return null;
    }

    const segmentPath = path.join(directory, newest.trim());
    const [audio, video] = await Promise.all([
      countPackets(segmentPath, "a"),
      countPackets(segmentPath, "v")
    ]);
    return { audioPackets: audio, videoPackets: video };
  } catch {
    return null;
  }
}

/**
 * Last audio and video packet time in the newest segment of the feed (M61). Read right before the
 * duration bound stops the outgoing encoder, so the seam the uplink is about to see is measured on
 * the writer's side as well: uplink.seam.skew is the reader's number, this is the encode's.
 */
async function probeProgramFeedAvLead(playlistPath: string): Promise<ReturnType<typeof resolveFeedAvLead>> {
  try {
    const directory = path.dirname(playlistPath);
    const playlist = await fs.readFile(playlistPath, "utf8");
    const segments = playlist.split("\n").filter((line) => line.trim().endsWith(".ts"));
    const newest = segments[segments.length - 1];
    if (!newest) {
      return null;
    }
    const segmentPath = path.join(directory, newest.trim());
    const probe = (stream: "a" | "v") =>
      execFileText(
        process.env.FFPROBE_BIN || "ffprobe",
        ["-v", "error", "-select_streams", stream, "-show_entries", "packet=pts_time", "-of", "csv=p=0", segmentPath],
        { timeoutMs: 5_000, killProcessGroup: true, maxBufferBytes: 1024 * 1024 }
      ).then(lastPtsSecondsFromProbeOutput);
    const [lastAudioPtsSeconds, lastVideoPtsSeconds] = await Promise.all([probe("a"), probe("v")]);
    return resolveFeedAvLead({ lastAudioPtsSeconds, lastVideoPtsSeconds });
  } catch {
    return null;
  }
}

async function countPackets(segmentPath: string, stream: "a" | "v"): Promise<number> {
  const output = await execFileText(
    process.env.FFPROBE_BIN || "ffprobe",
    ["-v", "error", "-select_streams", stream, "-show_entries", "packet=size", "-of", "csv=p=0", segmentPath],
    { timeoutMs: 15_000, killProcessGroup: true, maxBufferBytes: 1024 * 1024 }
  );
  return output.split("\n").filter((line) => line.trim()).length;
}

async function readProgramFeedRuntimeStatus(): Promise<{
  status: AppState["playout"]["programFeedStatus"];
  updatedAt: string;
  playlistPath: string;
  targetSeconds: number;
  bufferedSeconds: number;
}> {
  const config = getProgramFeedRuntimeConfig();

  try {
    const stat = await fs.stat(config.playlistPath);
    const updatedAt = stat.mtime.toISOString();
    const ageMs = Math.max(0, Date.now() - stat.mtime.getTime());
    const staleMs = (config.bufferedSeconds + config.failoverSeconds) * 1000;
    return {
      status: ageMs <= staleMs ? "fresh" : "stale",
      updatedAt,
      playlistPath: config.playlistPath,
      targetSeconds: config.targetSeconds,
      bufferedSeconds: config.bufferedSeconds
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return {
      status: code === "ENOENT" ? "bootstrapping" : "failed",
      updatedAt: "",
      playlistPath: config.playlistPath,
      targetSeconds: config.targetSeconds,
      bufferedSeconds: config.bufferedSeconds
    };
  }
}

let feedAudioState = createFeedAudioState(Date.now());

/**
 * Restarts the playout when its feed has carried video without audio for too long.
 *
 * A source that runs out does not stop the process: ffmpeg stays alive and the fps filter keeps
 * manufacturing frames from the last one. In production that ran for two and a half days and ten
 * million duplicated frames, with every liveness check green — while the uplink, unable to
 * determine the parameters of an audio stream that never received a packet, wrote nothing at all
 * and the channel was off the air the entire time.
 */
async function enforceProgramFeedAudio(playlistPath: string): Promise<void> {
  try {
    if (!playoutProcess || !playlistPath) {
      return;
    }

    const sample = await probeProgramFeedPackets(playlistPath);
    if (!sample) {
      return;
    }

    const options = getFeedAudioOptions(process.env, latestManagedConfig);
    const observed = { ...sample, atMs: Date.now() };
    feedAudioState = observeFeedAudio(feedAudioState, observed);

    if (!isFeedAudioStalled(feedAudioState, observed, playoutProcessStartedAtMs, options)) {
      return;
    }

    const silentSeconds = Math.round((observed.atMs - feedAudioState.lastAudioAtMs) / 1000);
    logRuntimeEvent("playout.feed_audio.restart", {
      silentSeconds,
      videoPackets: observed.videoPackets
    });
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Playout restarted after its source ran dry",
      message: `The program feed has carried video without any audio for ${silentSeconds}s. Video alone does not prove a source is still playing — the fps filter duplicates the last frame indefinitely — so this is treated as an exhausted or stalled source and the playout is restarted.`,
      fingerprint: "playout.feed-audio"
    });

    feedAudioState = createFeedAudioState(Date.now());
    await stopPlayoutProcess("feed-audio-stalled");
  } catch (error) {
    logRuntimeEvent("playout.feed_audio.check_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

/**
 * Restarts the playout when its process is alive but the feed has stopped advancing.
 *
 * Caught live: ffmpeg blocked for 3h43m at 0% CPU on a remote source that stopped delivering, its
 * -reconnect flags set and never firing. The feed stood still, the uplink exited "end of input"
 * once a minute, and the channel was dark for four minutes. The uplink has a watchdog for "running
 * is not working"; this is the same idea one stage earlier.
 *
 * Complementary to enforceProgramFeedAudio, not overlapping: that one catches a feed that still
 * advances but carries no audio; this one catches a feed that does not advance at all.
 */
async function enforceProgramFeedProgress(feed: { updatedAt: string }): Promise<void> {
  try {
    const options = getPlayoutFeedHealthOptions(process.env, latestManagedConfig);
    const parsedUpdatedAt = feed.updatedAt ? new Date(feed.updatedAt).getTime() : 0;
    const feedUpdatedAtMs = Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : 0;
    const nowMs = Date.now();

    if (
      !shouldRestartStalledPlayout({
        playoutRunning: isPlayoutProcessRunning(),
        processStartedAtMs: playoutProcessStartedAtMs,
        feedUpdatedAtMs,
        nowMs,
        options
      })
    ) {
      return;
    }

    const staleSeconds = Math.round((nowMs - feedUpdatedAtMs) / 1000);
    logRuntimeEvent("playout.feed_stall.restart", {
      staleSeconds,
      thresholdSeconds: Math.round(options.staleMs / 1000)
    });
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Playout restarted after its feed stopped advancing",
      message: `The playout process is still running but the program feed has not advanced for ${staleSeconds}s. This is the shape of an input that hangs without erroring; restarting is the only way forward.`,
      fingerprint: "playout.feed-stall"
    });

    await stopPlayoutProcess("feed-stalled");
  } catch (error) {
    logRuntimeEvent("playout.feed_stall.check_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

/**
 * Ends the current asset deliberately once elapsed playback passes its known duration plus a
 * margin.
 *
 * This is the planned answer to the fault the two watchdogs above only rescue: a remotely
 * streamed VOD reaches its end without ffmpeg receiving EOF, the fps filter manufactures video
 * from the last frame, and the uplink encoder watchdog (at ~45s) and the feed-audio watchdog (at
 * 91s) fight over a feed that stopped carrying content at the moment the asset ended. When the
 * duration is known we do not wait for any of that: the stop below takes the same planned-stop
 * path every deliberate transition takes, the exit handler records a planned transition rather
 * than a failure, and the remainder of the same playout cycle starts the next queue item. No
 * incident is raised because nothing failed — this is scheduling, not rescue.
 *
 * The elapsed clock is the same playoutProcessStartedAtMs the feed watchdogs use; every asset
 * starts from position zero, so wall time since process start can only run ahead of the playback
 * position (brief rebuffering), never behind — the margin absorbs that. Cuepoints are keyed on
 * schedule wall-clock time, not on this process clock, so a cuepoint due during the asset has
 * fired (or will fire on the following cycle) exactly as it does after a natural EOF. Assets with
 * an unknown duration never reach the stop; for those the feed-audio watchdog remains the net,
 * which is why neither watchdog is removed.
 */
async function enforceAssetDurationBound(assets: AssetRecord[]): Promise<void> {
  if (!playoutProcess || playoutProcess.killed) {
    return;
  }

  const asset = playoutAssetId ? assets.find((entry) => entry.id === playoutAssetId) ?? null : null;
  const durationSeconds = asset?.durationSeconds ?? 0;
  const options = getDurationBoundOptions(process.env, latestManagedConfig);
  const nowMs = Date.now();
  if (
    !shouldEndAssetAtDurationBound({
      targetKind: playoutTargetKind,
      durationSeconds,
      // A continued item (M124) has that much less left: the bound counts from position 0 of the item.
      processStartedAtMs: playoutItemZeroMs(),
      nowMs,
      marginSeconds: options.marginSeconds
    })
  ) {
    return;
  }

  logRuntimeEvent("playout.duration_bound.end", {
    assetId: playoutAssetId,
    durationSeconds,
    elapsedSeconds: Math.round((nowMs - playoutItemZeroMs()) / 1000),
    startOffsetSeconds: playoutStartOffsetSeconds
  });
  // The writer's side of the seam (M61), measured before the cut so it describes this encode. Bounded
  // to three seconds: a slow probe must not hold the boundary, so a miss is logged as absent, not waited for.
  const feedPlaylistPath = isProgramFeedMode() ? getProgramFeedRuntimeConfig().playlistPath : "";
  if (feedPlaylistPath) {
    const lead = await Promise.race([
      probeProgramFeedAvLead(feedPlaylistPath),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000))
    ]);
    logRuntimeEvent("playout.feed.av_lead", {
      assetId: playoutAssetId,
      measured: Boolean(lead),
      lastAudioPtsSeconds: lead?.lastAudioPtsSeconds ?? null,
      lastVideoPtsSeconds: lead?.lastVideoPtsSeconds ?? null,
      audioLeadSeconds: lead?.audioLeadSeconds ?? null
    });
  }
  await stopPlayoutProcess("duration-bound");
}

async function updateProgramFeedRuntimeStatus(): Promise<Awaited<ReturnType<typeof readProgramFeedRuntimeStatus>>> {
  const feed = await readProgramFeedRuntimeStatus();
  await updatePlayoutRuntime((playout) => ({
    ...playout,
    programFeedStatus: feed.status,
    programFeedUpdatedAt: feed.updatedAt,
    programFeedPlaylistPath: feed.playlistPath,
    programFeedTargetSeconds: feed.targetSeconds,
    programFeedBufferedSeconds: feed.bufferedSeconds
  }));
  await enforceProgramFeedAudio(feed.playlistPath);
  await enforceProgramFeedProgress(feed);
  return feed;
}

function isResolvableRemoteVideoUrl(value: string): boolean {
  return isLikelyYouTubePlaylistUrl(value) || isLikelyTwitchVodUrl(value) || value.includes("youtube.com/watch");
}

function summarizePlaybackInput(input: string): string {
  if (!input) {
    return "";
  }

  try {
    const url = new URL(input);
    return `${url.origin}${url.pathname}`;
  } catch {
    return input;
  }
}

function unresolvedMedia(input: string): ResolvedPlayableMedia {
  return { input, audioInput: "", formatId: "", candidateId: "" };
}

// Candidates that resolved but then failed to OPEN for an asset (403, dead URL), by asset id ->
// candidate id -> when. The next resolve for that asset starts one candidate further down; after
// PLAY_FAILURE_SKIP_MS the candidate is tried again. See playable-input.ts.
const playFailedFormatCandidates = new Map<string, Map<string, number>>();

function getPlayFailedCandidateIds(assetId: string): Set<string> {
  const failed = playFailedFormatCandidates.get(assetId);
  if (!failed) {
    return new Set();
  }
  const now = Date.now();
  for (const [candidateId, failedAt] of failed) {
    if (now - failedAt > PLAY_FAILURE_SKIP_MS) {
      failed.delete(candidateId);
    }
  }
  if (failed.size === 0) {
    playFailedFormatCandidates.delete(assetId);
  }
  return new Set(failed.keys());
}

function recordPlayFailedCandidate(assetId: string, candidateId: string): void {
  if (!assetId || !candidateId) {
    return;
  }
  const failed = playFailedFormatCandidates.get(assetId) ?? new Map<string, number>();
  failed.set(candidateId, Date.now());
  playFailedFormatCandidates.set(assetId, failed);
}

/**
 * Resolve a page URL to what ffmpeg opens. Local paths, direct media URLs and URLs yt-dlp does not
 * handle pass through unchanged. Everything else walks the format candidates of playable-input.ts
 * inside ONE shared time budget (the pre-2.1 budget of a single call), moving on only when yt-dlp
 * reports the format as unavailable or prints nothing usable; any other error fails at once, since
 * every candidate would meet it too.
 */
async function resolvePlayableMedia(input: string, skipCandidateIds: ReadonlySet<string> = new Set()): Promise<ResolvedPlayableMedia> {
  if (!input.startsWith("http://") && !input.startsWith("https://")) {
    return unresolvedMedia(input);
  }

  if (isDirectMediaUrl(input)) {
    return unresolvedMedia(input);
  }

  if (!isResolvableRemoteVideoUrl(input)) {
    return unresolvedMedia(input);
  }

  const ytDlpBinary = process.env.YT_DLP_BIN || "yt-dlp";
  const candidates = orderCandidatesAfterPlayFailures(
    resolveFormatCandidates(input, process.env.STREAM247_YOUTUBE_PLAYBACK_FORMATS ?? ""),
    skipCandidateIds
  );
  const deadline = Date.now() + PLAYABLE_INPUT_RESOLVE_TIMEOUT_MS;
  const passedOver: string[] = [];
  let lastError = "";

  for (const candidate of candidates) {
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) {
      break;
    }
    let stdout: string;
    try {
      stdout = await execFileText(ytDlpBinary, buildResolveArgs(input, candidate.selector), {
        timeoutMs,
        killProcessGroup: true
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (isFormatUnavailableError(lastError)) {
        passedOver.push(candidate.id);
        continue;
      }
      if (isInvalidFormatSpecError(lastError)) {
        logRuntimeEvent("playout.input.format_invalid", { candidate: candidate.id, selector: candidate.selector, error: lastError.slice(0, 300) });
        passedOver.push(candidate.id);
        continue;
      }
      throw error;
    }
    try {
      const media = parseResolveOutput(stdout, candidate.id);
      if (passedOver.length > 0 || skipCandidateIds.size > 0) {
        logRuntimeEvent("playout.input.format_fallback", {
          input: summarizePlaybackInput(input),
          candidate: candidate.id,
          formatId: media.formatId,
          unavailable: passedOver,
          skippedAfterPlayFailure: [...skipCandidateIds]
        });
      }
      return media;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      passedOver.push(candidate.id);
    }
  }

  throw new Error(
    `No playable format for ${summarizePlaybackInput(input)} (tried ${passedOver.join(", ") || "none within the time budget"}). ${lastError}`.trim()
  );
}

// An audio lane needs sound: a YouTube pair contributes its audio track, anything else its one input.
async function resolveAudioLaneInput(input: string): Promise<string> {
  const media = await resolvePlayableMedia(input);
  return media.audioInput || media.input;
}

// `media` rather than a bare input string, on purpose: a YouTube programme can be a video+audio pair,
// and a caller that kept only the video URL would put a silent programme on air. The field name
// changed so every caller had to be touched when the pair was introduced.
async function resolveAssetPlaybackInput(asset: AssetRecord): Promise<{ asset: AssetRecord; media: ResolvedPlayableMedia }> {
  const cacheConfig = getTwitchVodCacheRuntimeConfig();

  if (!isTwitchVodAsset(asset)) {
    const media = await resolvePlayableMedia(asset.path, getPlayFailedCandidateIds(asset.id));
    await resolveIncident("playout.asset-preparation.failed", "Asset playback input resolved successfully.");
    return {
      asset,
      media
    };
  }

  // Never download here. This runs on the playout reconciliation cycle, which has a hard stall
  // budget; a VOD download is unbounded work by nature. Look the cache up, and if it is not there
  // yet hand the download to the detached job runner and let the caller bridge to fallback. The
  // asset becomes playable on a later cycle once the job finishes.
  const result = await peekTwitchVodCache(asset, cacheConfig);
  const updatedAsset: AssetRecord = {
    ...asset,
    cachePath: result.cachePath,
    cacheStatus: result.status,
    cacheUpdatedAt: result.cacheUpdatedAt,
    cacheError: result.cacheError,
    updatedAt: result.cacheUpdatedAt
  };

  // A VOD already known to exceed the cache limit is a settled decision, not a pending download.
  // peekTwitchVodCache only looks for a local file, so it reports "missing" every cycle; without
  // this the job runner would be handed the same oversized download again for as long as the asset
  // stays scheduled.
  const settledTooLarge = asset.cacheStatus === "too-large";
  if (settledTooLarge) {
    updatedAsset.cacheStatus = "too-large";
    updatedAsset.cacheError = asset.cacheError;
  } else if (result.status !== "ready") {
    vodCacheJobRunner.request(asset, cacheConfig);
  }

  // Cache columns only, for the same reason as the job runner's onResult: `asset` came from the cycle's
  // state read, and the rest of the record is not this function's to write.
  await updateAssetCacheRecords([
    {
      id: updatedAsset.id,
      cachePath: updatedAsset.cachePath ?? "",
      cacheStatus: updatedAsset.cacheStatus ?? "",
      cacheUpdatedAt: updatedAsset.cacheUpdatedAt ?? "",
      cacheError: updatedAsset.cacheError ?? "",
      updatedAt: updatedAsset.updatedAt
    }
  ]);

  // The same decision the admin's Play now and Insert make before they queue an archive (core
  // twitch-vod-playback.ts), so the operator is refused up front exactly when this would throw.
  const playbackSource = decideTwitchVodPlaybackSource({
    cacheReady: result.status === "ready",
    settledTooLarge,
    allowRemoteFallback: cacheConfig.allowRemoteFallback
  });

  if (playbackSource === "cache") {
    await resolveIncident("playout.twitch-cache.failed", "Twitch VOD cache is ready.");
    await resolveIncident("playout.asset-preparation.failed", "Asset playback input resolved successfully.");
    return {
      asset: updatedAsset,
      media: unresolvedMedia(result.cachePath)
    };
  }

  // Streaming from Twitch is the configured outcome for an oversized VOD, so it does not depend on
  // the remote-fallback switch: that switch governs what happens while a cacheable VOD is still
  // downloading, which is a different question.
  if (playbackSource === "remote") {
    const media = await resolvePlayableMedia(asset.path);
    await resolveIncident("playout.asset-preparation.failed", "Asset playback input resolved successfully.");
    return {
      asset: updatedAsset,
      media
    };
  }

  const message = `Twitch VOD cache is ${result.status}: ${result.cacheError || "local cache file is not ready."}`;
  // A download that is queued or running is "not yet", not a fault: the source circuit breaker must not
  // hear it (M75 review). Anything else -- the cache disabled, a download that has just failed -- is.
  if (vodCacheJobRunner.isPending(asset.id)) {
    throw new TwitchVodCachePendingError(message);
  }
  throw new Error(message);
}

function isDestinationCoolingDown(destination: StreamDestinationRecord): boolean {
  return isDestinationFailureCoolingDown(destination.status, destination.lastFailureAt, DESTINATION_FAILURE_COOLDOWN_SECONDS);
}

function getDestinationFailureSecondsRemaining(destination: StreamDestinationRecord): number {
  return getDestinationFailureHoldSecondsRemaining(destination.lastFailureAt, DESTINATION_FAILURE_COOLDOWN_SECONDS);
}

async function markDestinationFailure(destinationId: string, errorMessage: string): Promise<void> {
  if (!destinationId) {
    return;
  }

  const state = await readAppState();
  const destination = state.destinations.find((entry) => entry.id === destinationId);
  if (!destination) {
    return;
  }

  const now = new Date().toISOString();
  const nextError = errorMessage.slice(0, 400);
  if (
    destination.status === "error" &&
    destination.lastError === nextError &&
    destination.lastFailureAt !== "" &&
    Date.now() - new Date(destination.lastFailureAt).getTime() < 15_000
  ) {
    return;
  }

  await updateDestinationStatusRecord({
    id: destination.id,
    status: "error",
    lastValidatedAt: now,
    lastFailureAt: now,
    failureCount: destination.failureCount + 1,
    lastError: nextError,
    notes: `${
      destination.role === "backup" ? "Backup" : "Primary"
    } destination failed recently. Worker will prefer the next healthy output until the hold expires.`
  });
  logRuntimeEvent("destination.failure", {
    destinationId,
    role: destination.role,
    failureCount: destination.failureCount + 1,
    error: nextError
  });

  await upsertIncident({
    scope: "playout",
    severity: "warning",
    title: `${destination.name} output failed`,
    message: nextError,
    fingerprint: `playout.destination.${destination.id}.failed`
  });
}

function getRelayDestinationRecord(): StreamDestinationRecord {
  const now = new Date().toISOString();
  const programFeedMode = isProgramFeedMode();
  const runtimeUrl = programFeedMode ? getProgramFeedRuntimeConfig().playlistPath : getRelayPublishUrl(process.env);
  return {
    id: STREAM247_RELAY_DESTINATION_ID,
    provider: "custom-rtmp",
    role: "primary",
    priority: -1,
    name: programFeedMode ? "Local HLS program feed" : "Local relay",
    enabled: true,
    rtmpUrl: runtimeUrl,
    streamKeyPresent: true,
    streamKeySource: "env",
    status: "ready",
    notes: programFeedMode
      ? "Buffered local HLS feed used between program playout and the persistent uplink."
      : "Local relay target used between program playout and the persistent uplink.",
    lastValidatedAt: now,
    lastFailureAt: "",
    failureCount: 0,
    lastError: ""
  };
}

function getRelayRuntimeTarget(): DestinationRuntimeTarget {
  const destination = getRelayDestinationRecord();
  return {
    destination,
    target: destination.rtmpUrl
  };
}

function getRelayOutputTarget(): ReturnType<typeof buildFfmpegOutputTarget> {
  if (isProgramFeedMode()) {
    return buildProgramFeedOutputTarget(getProgramFeedRuntimeConfig(), createProgramFeedRunId());
  }

  return {
    muxer: "flv",
    output: getRelayPublishUrl(process.env)
  };
}

function getRunningUplinkProcesses(): UplinkProcessRuntime[] {
  return uplinkProcesses.filter((entry) => !entry.process.killed && entry.process.exitCode === null);
}

function getRunningUplinkDestinationIds(): string[] {
  return [...new Set(getRunningUplinkProcesses().flatMap((entry) => entry.destinationIds))];
}

function getRunningUplinkStartedAt(): string {
  return pickUplinkGroupStartedAt(getRunningUplinkProcesses().map((entry) => entry.startedAt));
}

function isMatchingRunningUplinkGroup(group: DestinationRuntimeTargetGroup): boolean {
  const desiredDestinationIds = [...group.targets.map((entry) => entry.destination.id)].sort();
  return getRunningUplinkProcesses().some((entry) => {
    if (entry.key !== group.key) {
      return false;
    }

    const currentDestinationIds = [...entry.destinationIds].sort();
    return (
      currentDestinationIds.length === desiredDestinationIds.length &&
      currentDestinationIds.every((value, index) => value === desiredDestinationIds[index])
    );
  });
}

function findRunningUplinkProcessByKey(key: string): UplinkProcessRuntime | null {
  return getRunningUplinkProcesses().find((entry) => entry.key === key) ?? null;
}

function joinVideoFilters(filters: Array<string | null | undefined>): string {
  return filters.filter(Boolean).join(",");
}

function getMediaOverlayFilter(textPath: string, output: WorkerStreamOutputSettings): string {
  const scale = getOutputScaleFactor(output);
  const fontSize = Math.max(14, Math.round(20 * scale));
  const borderWidth = Math.max(6, Math.round(10 * scale));
  const margin = Math.max(20, Math.round(32 * scale));
  const lineSpacing = Math.max(5, Math.round(8 * scale));
  return `drawtext=fontfile=/usr/share/fonts/TTF/DejaVuSans.ttf:textfile=${textPath}:reload=1:fontcolor=white:fontsize=${fontSize}:box=1:boxcolor=0x00000099:boxborderw=${borderWidth}:x=${margin}:y=h-th-${margin}:line_spacing=${lineSpacing}`;
}

type AudioLaneCommandConfig = {
  input: string;
  volumePercent: number;
};

/**
 * A pushed source attached as a live PiP input (M57 stage 2, Etappes C/D). Only ever consumed in
 * scene overlay mode — the graph overlays the live picture under the scene PNG, which non-scene
 * modes do not produce — and its input is always appended LAST so the scene pipe keeps its index.
 * `audio` is null when the source carries no audio track OR the programme has no confirmed audio to
 * mix against: video-only attach, never a start blockade.
 */
/**
 * The ticker crawl for one start: the strip on disk and the numbers the graph moves it by.
 *
 * The strip is a file rather than a second pipe on purpose. It is rasterised once, at the start of
 * a programme, and the motion is ffmpeg moving that one image — so there is nothing to feed and no
 * second writer on the most delicate path in the system. The cost is that a ticker text edited
 * mid-programme reaches the picture at the next block rather than within two seconds.
 */
type TickerCrawlCommandConfig = {
  /** The line this process is actually moving, kept so a later edit can be seen not to have landed. */
  line: string;
  stripPath: string;
  /** The placement the crawl was built against, frozen for the life of the process. */
  placement: OverlayPlacementView;
  crawl: { left: number; top: number; width: number; height: number };
  pxPerSecond: number;
  periodPx: number;
  copies: number;
};

/** The strip input, always appended after every other input so no existing index moves. */
function tickerStripInputArgs(crawl: TickerCrawlCommandConfig, fps: number): string[] {
  return ["-loop", "1", "-framerate", String(fps), "-i", crawl.stripPath];
}

type LiveSourceCommandConfig = {
  inputArgs: string[];
  box: { left: number; top: number; width: number; height: number };
  audio: SourceLivePipAudio | null;
};

function getFfmpegCommand(
  input: string,
  outputTarget: ReturnType<typeof buildFfmpegOutputTarget>,
  overlayMode: OnAirOverlayMode,
  audioLane: AudioLaneCommandConfig | null,
  output: WorkerStreamOutputSettings,
  encoder: ResolvedEncoderQualitySettings,
  liveSource: LiveSourceCommandConfig | null = null,
  tickerCrawl: TickerCrawlCommandConfig | null = null,
  // The audio track of a YouTube video+audio pair (2.1). Input 1, where an audio lane would sit; the
  // caller never passes both, since a lane replaces the programme's sound.
  programAudioInput = "",
  // Where in the programme to start (M124: an interrupted item continued); only for a seekable input.
  programStartSeconds = 0
): string[] {
  const command = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-y",
    ...buildFfmpegInputArgs({ input, realtime: true, startSeconds: programStartSeconds })
  ];
  const outputVideoFilter = isStreamScaleEnabled(process.env) ? getOutputVideoFilter(output) : "";
  const separateProgramAudio = !audioLane && Boolean(programAudioInput);
  // Mandatory once the sound has its own input: a pair whose audio cannot be read must fail at open
  // (and move to the next format candidate), not go on air silent.
  const audioMap = audioLane || separateProgramAudio ? "1:a:0" : "0:a?";

  if (audioLane) {
    command.push(...buildFfmpegInputArgs({ input: audioLane.input, loop: true }));
  } else if (separateProgramAudio) {
    command.push(...buildFfmpegInputArgs({ input: programAudioInput, realtime: true }));
  }

  // A live source only makes sense in scene mode: the PiP overlays under the scene PNG, and text /
  // none modes have no scene pipe to overlay onto. Everywhere else it is ignored, so a scene-render
  // fallback silently drops the attach for this start rather than building an untested graph.
  const attachLive = Boolean(liveSource) && overlayMode === "scene";
  let pipAudioMapped = false;

  if (overlayMode === "scene") {
    const sceneInputIndex = audioLane || separateProgramAudio ? 2 : 1;
    command.push(
      "-f",
      "image2pipe",
      "-framerate",
      String(ON_AIR_SCENE_PIPE_FRAMERATE),
      "-thread_queue_size",
      String(ON_AIR_SCENE_PIPE_QUEUE_FRAMES),
      "-vcodec",
      "png",
      "-i",
      `pipe:${ON_AIR_SCENE_PIPE_FD}`
    );
    // The PiP is an input, so it goes in before the strip does: the arithmetic ties every index
    // to the one before it rather than hard-coding any of them.
    const pipInputIndex = sceneInputIndex + 1;
    if (attachLive && liveSource) {
      command.push(...liveSource.inputArgs);
    }
    // The strip is the LAST input of all, so neither the scene pipe nor the PiP moves when a
    // ticker appears or is cleared.
    const ticker = tickerCrawl
      ? {
          crawl: tickerCrawl.crawl,
          pxPerSecond: tickerCrawl.pxPerSecond,
          periodPx: tickerCrawl.periodPx,
          copies: tickerCrawl.copies,
          stripInputIndex: (attachLive && liveSource ? pipInputIndex : sceneInputIndex) + 1,
          fps: output.fps
        }
      : null;
    if (tickerCrawl) {
      command.push(...tickerStripInputArgs(tickerCrawl, output.fps));
    }
    if (attachLive && liveSource) {
      const parts = buildSourceLivePipFilterComplex({
        outputVideoFilter,
        sceneInputIndex,
        pipInputIndex,
        fps: output.fps,
        box: liveSource.box,
        audio: liveSource.audio,
        ticker
      });
      pipAudioMapped = parts.audioMapped;
      command.push("-filter_complex", parts.filterComplex, "-map", "[vout]");
      command.push("-map", pipAudioMapped ? "[aout]" : audioMap);
    } else {
      command.push(
        "-filter_complex",
        buildSceneOverlayFilterComplex({ outputVideoFilter, sceneInputIndex, ticker, endWithProgramme: separateProgramAudio }),
        "-map",
        "[vout]"
      );
      command.push("-map", audioMap);
    }
  } else if (overlayMode === "text") {
    command.push("-vf", joinVideoFilters([outputVideoFilter, getMediaOverlayFilter(onAirOverlayPath, output)]));
    command.push("-map", "0:v:0", "-map", audioMap);
  } else {
    if (outputVideoFilter) {
      command.push("-vf", outputVideoFilter);
    }
    command.push("-map", "0:v:0", "-map", audioMap);
  }

  // The lane's volume is applied by -af only when the lane audio was NOT already folded into the
  // PiP mix (where the graph carries the volume). -shortest is set whenever an audio lane loops OR a
  // PiP input is live: it bounds the encode to the programme's OWN stream — [vout] follows the
  // programme video (overlay's main input) and [aout] is amix duration=first — so a looping lane, the
  // ever-fed scene pipe (which never EOFs), or a still-publishing PiP cannot stretch a programme that
  // ends. Note it does NOT rescue a programme that never delivers EOF (a remote source that hangs):
  // [vout] then never ends either, and the duration-bound and feed-audio watchdogs are the net there,
  // exactly as without a PiP.
  if (audioLane && !pipAudioMapped) {
    command.push("-af", `volume=${Math.max(0, Math.min(1, audioLane.volumePercent / 100)).toFixed(3)}`);
  }
  // Silence after the input runs dry, so the feed never carries picture without sound. In scene
  // mode the picture outlives the file — overlay ends with its longest input and the scene pipe
  // never ends — and the duration bound lets that run for its margin. Measured on air: the reader
  // freezes audio's next_dts across that stretch and then oscillates for hundreds of packets when
  // the next asset brings sound back, restarting the uplink at every boundary.
  //
  // BOUNDED, deliberately. An unbounded apad would also blind the feed-audio watchdog for ever,
  // because that watchdog keys on audio packet presence and apad manufactures AAC frames
  // indefinitely — and on an unknown-duration asset (a direct-media URL, or a local file not yet
  // probed or unreadable to ffprobe) it is the only net there is. The pad covers the overrun and then stops, so the
  // silence signal comes back and the watchdog is delayed rather than removed.
  //
  // Mutually exclusive with the volume filter above, which needs the very audio lane this case is
  // defined by not having, so the two can never both write -af.
  const programmeAudioPadSeconds = resolveProgrammeAudioPadSeconds({
    overlayMode,
    hasAudioLane: Boolean(audioLane),
    pipAudioMapped,
    attachLive,
    separateProgramAudio,
    durationBoundMarginSeconds: getDurationBoundOptions(process.env, latestManagedConfig).marginSeconds
  });
  if (programmeAudioPadSeconds > 0) {
    command.push("-af", `apad=pad_dur=${String(programmeAudioPadSeconds)}`);
  }
  if (usesShortestFlag({ hasAudioLane: Boolean(audioLane), pipAudioMapped, attachLive, separateProgramAudio })) {
    command.push("-shortest");
  }

  command.push(
    "-c:v",
    "libx264",
    "-preset",
    encoder.preset,
    "-maxrate",
    encoder.maxrate,
    "-bufsize",
    encoder.bufsize,
    "-pix_fmt",
    "yuv420p",
    "-g",
    getOutputGopSize(output),
    "-tune",
    "zerolatency",
    "-bf",
    "0",
    "-c:a",
    "aac",
    "-ar",
    "44100",
    "-b:a",
    encoder.audioBitrate
  );
  appendFfmpegOutputArgs(command, outputTarget);

  return command;
}

/**
 * The live bridge, which has the same audio-starvation shape as the asset path and no pad.
 *
 * When the live source stops delivering audio — it disconnects, or its encoder drops the track —
 * this command keeps producing video, because `overlay` ends with its LONGEST input and the scene
 * pipe never ends. That is the exact fault that cost an uplink restart at every programme boundary
 * until `resolveProgrammeAudioPadSeconds` closed it for assets.
 *
 * Deliberately NOT padded here, and the reasoning is written down rather than assumed:
 *
 *   - There is no duration bound to cut the stretch short: `targetKind: "live"` is excluded from it,
 *     so nothing ends the run but the feed-audio watchdog, at 90s of video without audio.
 *   - 90s is longer than the storm threshold needs. The uplink raises a storm at 120 discontinuity
 *     lines in a fixed 60s window, and a 20-30s silent stretch measured 200-600 lines at a boundary.
 *     So a live source that loses audio would very likely storm the uplink BEFORE the watchdog
 *     restarts the playout. The watchdog is a net, not a guard against this.
 *   - Padding is not the obvious fix it looks like: `-shortest` is set on this path (attachLive),
 *     and video here is already endless, so an unbounded `apad` leaves nothing finite to bind to.
 *     A bound would have to come from somewhere other than a duration this path does not have.
 *
 * NOT MEASURED IN PRODUCTION. Measured on this installation: the live bridge has never run — zero
 * audit entries matching "live", zero live events in the worker log, as of 2026-09-03. The exposure
 * above is arithmetic from the asset-path measurements, not an observation of this code failing.
 * Whoever first puts a live source on air should watch `new offset` in the uplink log across a
 * source dropout before trusting it.
 */
function getLiveBridgeFfmpegCommand(
  input: string,
  outputTarget: ReturnType<typeof buildFfmpegOutputTarget>,
  overlayMode: OnAirOverlayMode,
  output: WorkerStreamOutputSettings,
  encoder: ResolvedEncoderQualitySettings,
  tickerCrawl: TickerCrawlCommandConfig | null = null
): string[] {
  const command = ["-hide_banner", "-loglevel", "warning", "-y", ...buildFfmpegInputArgs({ input })];
  const outputVideoFilter = isStreamScaleEnabled(process.env) ? getOutputVideoFilter(output) : "";

  if (overlayMode === "scene") {
    command.push(
      "-f",
      "image2pipe",
      "-framerate",
      String(ON_AIR_SCENE_PIPE_FRAMERATE),
      "-thread_queue_size",
      String(ON_AIR_SCENE_PIPE_QUEUE_FRAMES),
      "-vcodec",
      "png",
      "-i",
      `pipe:${ON_AIR_SCENE_PIPE_FD}`
    );
    if (tickerCrawl) {
      command.push(...tickerStripInputArgs(tickerCrawl, output.fps));
    }
    command.push(
      "-filter_complex",
      buildSceneOverlayFilterComplex({
        outputVideoFilter,
        sceneInputIndex: 1,
        ticker: tickerCrawl ? { ...tickerCrawl, stripInputIndex: 2, fps: output.fps } : null
      }),
      "-map",
      "[vout]",
      "-map",
      "0:a?"
    );
  } else if (overlayMode === "text") {
    command.push("-vf", joinVideoFilters([outputVideoFilter, getMediaOverlayFilter(onAirOverlayPath, output)]));
    command.push("-map", "0:v:0", "-map", "0:a?");
  } else {
    if (outputVideoFilter) {
      command.push("-vf", outputVideoFilter);
    }
    command.push("-map", "0:v:0", "-map", "0:a?");
  }

  command.push(
    "-c:v",
    "libx264",
    "-preset",
    encoder.preset,
    "-maxrate",
    encoder.maxrate,
    "-bufsize",
    encoder.bufsize,
    "-pix_fmt",
    "yuv420p",
    "-g",
    getOutputGopSize(output),
    "-tune",
    "zerolatency",
    "-bf",
    "0",
    "-c:a",
    "aac",
    "-ar",
    "44100",
    "-b:a",
    encoder.audioBitrate
  );
  appendFfmpegOutputArgs(command, outputTarget);

  return command;
}

function getStandbyFfmpegCommand(
  outputTarget: ReturnType<typeof buildFfmpegOutputTarget>,
  overlayMode: OnAirOverlayMode,
  output: WorkerStreamOutputSettings,
  encoder: ResolvedEncoderQualitySettings,
  tickerCrawl: TickerCrawlCommandConfig | null = null
): string[] {
  const scale = getOutputScaleFactor(output);
  const command = [
    "-hide_banner",
    "-loglevel",
    "warning",
    "-y",
    "-re",
    "-f",
    "lavfi",
    "-i",
    `color=c=0x0b1f18:s=${output.width}x${output.height}:r=${output.fps}`,
    "-f",
    "lavfi",
    "-i",
    "anullsrc=channel_layout=stereo:sample_rate=44100",
  ];

  if (overlayMode === "scene") {
    command.push(
      "-f",
      "image2pipe",
      "-framerate",
      String(ON_AIR_SCENE_PIPE_FRAMERATE),
      "-thread_queue_size",
      String(ON_AIR_SCENE_PIPE_QUEUE_FRAMES),
      "-vcodec",
      "png",
      "-i",
      `pipe:${ON_AIR_SCENE_PIPE_FD}`
    );
    if (tickerCrawl) {
      command.push(...tickerStripInputArgs(tickerCrawl, output.fps));
    }
    command.push(
      "-filter_complex",
      buildSceneOverlayFilterComplex({
        outputVideoFilter: "",
        sceneInputIndex: 2,
        ticker: tickerCrawl ? { ...tickerCrawl, stripInputIndex: 3, fps: output.fps } : null
      }),
      "-map",
      "[vout]",
      "-map",
      "1:a"
    );
  } else {
    command.push(
      "-vf",
      `drawtext=fontfile=/usr/share/fonts/TTF/DejaVuSans.ttf:textfile=${standbySlatePath}:reload=1:fontcolor=white:fontsize=${Math.max(20, Math.round(34 * scale))}:x=(w-text_w)/2:y=(h-text_h)/2:line_spacing=${Math.max(8, Math.round(12 * scale))}`,
      "-map",
      "0:v:0",
      "-map",
      "1:a"
    );
  }

  command.push(
    "-c:v",
    "libx264",
    "-preset",
    encoder.preset,
    "-maxrate",
    encoder.maxrate,
    "-bufsize",
    encoder.bufsize,
    "-pix_fmt",
    "yuv420p",
    "-g",
    getOutputGopSize(output),
    "-tune",
    "zerolatency",
    "-bf",
    "0",
    "-c:a",
    "aac",
    "-ar",
    "44100",
    "-b:a",
    encoder.audioBitrate,
    "-shortest"
  );
  appendFfmpegOutputArgs(command, outputTarget);

  return command;
}

function shouldUseSceneRenderer(): boolean {
  return (process.env.SCENE_RENDERER_ENABLED || "1") !== "0";
}

/**
 * Fonts are loaded once per process: they are the renderer's only external input, and re-reading
 * them per frame would put filesystem I/O on the render path for no benefit.
 */
async function getSceneRendererFonts(): Promise<SceneRenderFont[]> {
  sceneRendererFonts ??= await loadSceneRendererFonts(process.env);
  return sceneRendererFonts;
}

function buildSceneRenderRequest(outputSettings: WorkerStreamOutputSettings): SceneRenderRequest | null {
  if (!currentScenePayload) {
    return null;
  }

  const viewport = getSceneRendererViewport(process.env, outputSettings);
  return {
    payload: currentScenePayload,
    engagement: currentSceneEngagement,
    game: currentSceneGame,
    chat: currentSceneChat,
    // When the source is attached as a live PiP input, the renderer must NOT draw its snapshot
    // panel: that panel is opaque and would sit ON TOP of the live video (which the encoder lays
    // under the scene PNG). Nulling the frame here makes buildOverlaySceneLayout skip the source
    // layer entirely, leaving a hole for the live picture to show through. v1 draws no chrome
    // around the live window.
    sourceFrame: playoutLiveSourceAttached ? null : currentSceneSourceFrame,
    width: viewport.width,
    height: viewport.height,
    // One clock for both halves of the tick. The layout has always fallen back to new Date() and
    // still would, but the frame cache key now derives the ticker's message from this instant too,
    // and reading the clock twice a few milliseconds apart could key one message and draw the
    // next one across a dwell boundary — a frame cached under the wrong name until something else
    // moved. Passing it makes the two exact rather than nearly always in agreement.
    now: new Date(),
    // Only ever set when a crawl is actually running: a band drawn empty with nothing moving over
    // it is a worse picture than a line standing still. It carries the placement rather than a flag
    // so the band cannot be dragged out from under the line mid-programme.
    tickerCrawl: activeTickerCrawl?.placement
  };
}

/** True when the current scene carries an enabled game layer, so the game path can run at all. */
function scenePayloadHasGameLayer(): boolean {
  return Boolean(currentScenePayload?.scene.customLayers.some((layer) => layer.kind === "game" && layer.enabled));
}

/**
 * Refreshes the on-air game view from the runtime record.
 *
 * The game is steered in the worker container and drawn in the playout container, so the state
 * crosses through Postgres like the vote tally does. Gated on the scene actually carrying a game
 * layer — with game layers off there is no read, no view, and no game code in the render path.
 * A failed read keeps the last view: a database blip must not blank a running game, and a frozen
 * board beats a flickering one.
 */
async function refreshSceneGameView(): Promise<void> {
  if (!scenePayloadHasGameLayer()) {
    currentSceneGame = null;
    return;
  }

  try {
    currentSceneGame = buildChatGameOverlayViewFromRuntimeRecord(await readChatGameRuntimeRecord(), currentScenePayload?.locale);
  } catch (error) {
    logRuntimeEvent("scene.game.read_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

/**
 * Refreshes the on-air engagement view — the poll or the skip campaign — from the persisted rows.
 *
 * Both are tallied in the worker container and drawn in the playout container, so the state
 * crosses through Postgres exactly like the chat game's does. Unlike the game there is no scene
 * layer to gate on — the engagement panel rides the right rail of every scene — so the gate is the
 * payload itself plus what the rows say. The views are re-derived per interval rather than only
 * per read, because the countdowns have to tick between the worker's change-driven flushes; that
 * same re-derivation takes an expired poll or a lapsed campaign off air even when a failed read
 * keeps the last rows around. When both rows project to something, chooseEngagementOverlayView
 * settles the one panel slot the same way the worker-side view does.
 */
async function refreshSceneEngagementView(): Promise<void> {
  if (!currentScenePayload) {
    currentSceneEngagement = null;
    return;
  }

  try {
    lastVoteSessionRecord = await readChatVoteSessionRecord();
    lastSkipVoteRecord = await readChatSkipVoteRecord();
  } catch (error) {
    logRuntimeEvent("scene.engagement.read_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }

  const now = new Date();
  // In the payload's language, so the panels speak the language of the picture they sit on.
  const locale = currentScenePayload.locale;
  currentSceneEngagement = chooseEngagementOverlayView(
    lastVoteSessionRecord ? buildEngagementOverlayViewFromVoteSession(lastVoteSessionRecord, now, locale) : null,
    lastSkipVoteRecord ? buildEngagementOverlayViewFromSkipVote(lastSkipVoteRecord, now, locale) : null
  );
}

/**
 * Refreshes the on-air chat view from the persisted row.
 *
 * Chat arrives in the worker container and the overlay renders here, so the messages cross
 * through Postgres like the poll, the skip campaign, and the game. Re-projected per interval
 * rather than per read for the same reason the engagement view is: the per-message TTL has to
 * age messages off air between the worker's change-driven flushes, including when a failed read
 * keeps the last row around. A failed read keeps the last view rather than blanking a lively
 * panel over a database blip.
 */
async function refreshSceneChatView(): Promise<void> {
  if (!currentScenePayload) {
    currentSceneChat = null;
    return;
  }

  try {
    lastChatOverlayRecord = await readChatOverlayMessagesRecord();
  } catch (error) {
    logRuntimeEvent("scene.chat.read_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }

  currentSceneChat = lastChatOverlayRecord
    ? buildChatOverlayViewFromMessages(lastChatOverlayRecord, new Date())
    : null;
}

/** The first enabled source layer with a linked source; one frame input, one drawn layer. */
function scenePayloadSourceLayer(): OverlayCustomLayerView | null {
  for (const entry of currentScenePayload?.scene.customLayers ?? []) {
    if (entry.kind === "source" && entry.enabled && entry.sourceId) {
      return entry;
    }
  }
  return null;
}

function scenePayloadSourceLayerId(): string {
  return scenePayloadSourceLayer()?.sourceId ?? "";
}

/**
 * Refreshes the sampled video-source frame for the renderer (M57).
 *
 * Runs on the renderer loop's cadence, never on the reconciliation path, and never blocks on a
 * capture: the actual ffmpeg grab is detached behind an in-flight guard, and this function only
 * decides whether one is due and projects the last capture into a view. The gate order means
 * "switch off" needs no restart — within the policy TTL the sampler stops starting captures and
 * the frame goes null, so the next rasterisation simply has no panel.
 */
async function refreshSceneSourceFrame(): Promise<void> {
  const sourceId = scenePayloadSourceLayerId();
  if (!sourceId) {
    currentSceneSourceFrame = null;
    return;
  }

  const nowMs = Date.now();
  if (
    !sourceSnapshotPolicy ||
    sourceSnapshotPolicy.sourceId !== sourceId ||
    nowMs - sourceSnapshotPolicy.checkedAtMs > SOURCE_SNAPSHOT_POLICY_TTL_MS
  ) {
    try {
      const managed = await readManagedConfigRecord();
      const enabled = resolveSourceLayerRuntimeEnabled(managed, process.env);
      const intervalMs = resolveSourceSnapshotIntervalSeconds(managed, process.env) * 1000;
      const url = enabled ? ((await readOverlayVideoSourceUrls([sourceId]))[sourceId] ?? "") : "";
      if (sourceSnapshotPolicy && sourceSnapshotPolicy.sourceId !== sourceId) {
        // The scene now points at a different source: forget the old cadence so the new feed is
        // sampled immediately instead of waiting out the previous source's interval.
        sourceSnapshotLastStartedAtMs = 0;
        sourceSnapshotLastSuccessAtMs = 0;
        sourceSnapshotFailures = 0;
      }
      sourceSnapshotPolicy = { checkedAtMs: nowMs, sourceId, enabled, intervalMs, url };
    } catch (error) {
      // A failed read keeps the last policy: a database blip must not stop a healthy sampler,
      // and with no policy at all the layer simply stays hidden until the next tick.
      logRuntimeEvent("scene.source.policy_read_failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  const policy = sourceSnapshotPolicy;
  if (!policy || policy.sourceId !== sourceId || !policy.enabled || !policy.url) {
    currentSceneSourceFrame = null;
    return;
  }

  if (
    shouldStartSourceCapture({
      nowMs,
      lastStartedAtMs: sourceSnapshotLastStartedAtMs,
      intervalMs: policy.intervalMs,
      inFlight: sourceSnapshotInFlight
    })
  ) {
    startSourceSnapshotCapture(policy.url, sourceId);
  }

  currentSceneSourceFrame =
    sourceSnapshotDataUri && sourceSnapshotSourceId === sourceId
      ? {
          dataUri: sourceSnapshotDataUri,
          status: deriveSourceFrameStatus({
            nowMs,
            lastSuccessAtMs: sourceSnapshotLastSuccessAtMs,
            intervalMs: policy.intervalMs
          }),
          capturedAt: sourceSnapshotCapturedAt
        }
      : null;
}

// --- Source live attach decision (M57 stage 2, Etappes B–D) ----------------------------------

// In-memory by design (see relay-presence.ts). The breaker opens on a failed attach start (wired
// in Etappe C, in the playout exit handler) and its cooldown already participated in the decision
// from Etappe B, so the logged behaviour is the acted-on behaviour.
let sourceLiveAttachBreaker = closedAttachBreaker();
let lastSourceLiveAttachLogKey = "";

/**
 * What a decided attach carries into the playout start: the read URL, the layer placement (for the
 * PiP box), the configured gain, and whether the relay reported an audio track on the source.
 */
type ResolvedLiveSourceAttach = {
  sourceId: string;
  readUrl: string;
  placement: OverlayCustomLayerView;
  gainPercent: number;
  hasAudioTrack: boolean;
};

/**
 * Hands the studio the last thing that actually happened to a pushed source (M57 stage 2, Etappe E).
 *
 * Deduped on the whole write, so a state that has not changed costs nothing, and detached from the
 * caller: the broadcast path must never wait on an observation write (see the chain declaration
 * above). A failure is logged and dropped — the next change writes again.
 */
function recordSourceLiveState(write: SourceLiveStateWrite | null): void {
  if (!write) {
    return;
  }

  const key = `${write.sourceId}:${write.state}:${write.retryAt}`;
  if (key === lastSourceLiveStateKey) {
    return;
  }
  lastSourceLiveStateKey = key;

  sourceLiveStateWriteChain = sourceLiveStateWriteChain
    .then(() => recordOverlayVideoSourceLiveState(write))
    .catch((error: unknown) => {
      logRuntimeEvent("playout.source-live.state_write_failed", {
        source: write.sourceId,
        error: error instanceof Error ? error.message : String(error)
      });
    });
}

/**
 * Decides whether this cycle would attach the scene's pushed source as a live PiP input, logs the
 * decision on change (the operator-facing transition marker from Etappe B), and — when the answer
 * is attach — resolves the read URL and placement the start path needs. The presence fetch only
 * happens when the upcoming selection is an ASSET (a live bridge or standby slate never builds a
 * PiP, so polling the relay for them is wasted traffic), both switches are on, the scene has an
 * active source layer and the breaker is closed — so a disabled feature, or any non-asset selection,
 * costs zero relay traffic; the URL read only happens on an actual attach. Returns null whenever the
 * source stays on the stage-1 snapshot panel.
 */
async function resolveLiveSourceAttach(
  managed: ManagedConfigRecord,
  selectionIsAsset: boolean
): Promise<ResolvedLiveSourceAttach | null> {
  const nowMs = Date.now();
  const layer = scenePayloadSourceLayer();
  const sourceId = layer?.sourceId ?? "";

  // A live bridge or standby slate can never carry a PiP, so there is no attach decision to make or
  // log for them — and polling the relay would be wasted traffic. The attach-decision log is an
  // asset-playout marker; it resumes when an asset is selected again.
  //
  // The studio state, however, must NOT simply pause here: a source that was live when the last
  // asset ended would otherwise keep claiming to be on air right through a live bridge or a standby
  // slate. So the honest state for that stretch is written before returning.
  if (!selectionIsAsset) {
    recordSourceLiveState(sourceId ? { sourceId, state: "not-asset-playout", retryAt: "" } : null);
    return null;
  }

  const sourceLiveEnabled = resolveSourceLiveEnabled(managed, process.env);
  const sourceLayerEnabled = resolveSourceLayerRuntimeEnabled(managed, process.env);

  const presence =
    sourceLiveEnabled && sourceLayerEnabled && sourceId !== "" && !isAttachBreakerOpen(sourceLiveAttachBreaker, nowMs)
      ? await fetchRelaySourcePresence({ sourceId })
      : null;

  const outcome = decideSourceLiveAttach({
    sourceLiveEnabled,
    sourceLayerEnabled,
    sourceId,
    presence,
    breaker: sourceLiveAttachBreaker,
    nowMs
  });

  const logKey = `${outcome.decision}:${outcome.reason}:${sourceId}`;
  if (logKey !== lastSourceLiveAttachLogKey) {
    lastSourceLiveAttachLogKey = logKey;
    logRuntimeEvent("playout.source-live.attach_decision", {
      decision: outcome.decision,
      reason: outcome.reason,
      ...(sourceId ? { source: sourceId } : {})
    });
  }

  // The same decision, projected for the operator (Etappe E) — but only where the decision is
  // already the final answer. buildSourceLiveStateWrite returns null for an ATTACH precisely
  // because deciding to attach is not attaching: the URL still has to resolve below, and even then
  // the intent is only consumed if a process actually (re)starts. The live state is written by the
  // start path instead, from the flag that means an input really went into the command.
  recordSourceLiveState(buildSourceLiveStateWrite({ sourceId, outcome, breaker: sourceLiveAttachBreaker, nowMs }));

  if (outcome.decision !== "attach" || !layer) {
    return null;
  }

  // Attach decided: resolve the internal read URL now (never stored — derived on read). A missing
  // URL means the source is not fully provisioned, so fall back to the snapshot panel rather than
  // starting ffmpeg against an empty input.
  let readUrl = "";
  try {
    readUrl = (await readOverlayVideoSourceUrls([sourceId]))[sourceId] ?? "";
  } catch (error) {
    logRuntimeEvent("playout.source-live.url_read_failed", {
      source: sourceId,
      error: error instanceof Error ? error.message : String(error)
    });
  }
  if (!readUrl) {
    // Decided to attach, but the source has no address to read from — not provisioned, or the
    // internal key could not be resolved. The answer is final here, so it is recorded here: the
    // start path will never see this intent and could not correct a stale "live" on its own.
    recordSourceLiveState({ sourceId, state: "attach-unavailable", retryAt: "" });
    return null;
  }

  return {
    sourceId,
    readUrl,
    placement: layer,
    gainPercent: resolveSourceLiveGainPercent(managed, process.env),
    hasAudioTrack: presence?.hasAudio === true
  };
}

/** One detached capture at a time; the guard in shouldStartSourceCapture is the backpressure. */
function startSourceSnapshotCapture(url: string, sourceId: string): void {
  sourceSnapshotInFlight = true;
  sourceSnapshotLastStartedAtMs = Date.now();

  void (async () => {
    const result = await captureSourceSnapshot({
      url,
      sourceId,
      mediaRoot: getMediaRoot(),
      timeoutMs: resolveSourceSnapshotTimeoutMs(process.env)
    });

    if (result.ok) {
      const png = await fs.readFile(getSourceSnapshotPath(sourceId, getMediaRoot()));
      sourceSnapshotDataUri = `data:image/png;base64,${png.toString("base64")}`;
      sourceSnapshotCapturedAt = new Date().toISOString();
      sourceSnapshotLastSuccessAtMs = Date.now();
      sourceSnapshotSourceId = sourceId;
      if (sourceSnapshotFailures > 0) {
        await resolveIncident("playout.source-snapshot.failed", "The scene's video source is delivering frames again.");
      }
      sourceSnapshotFailures = 0;
      return;
    }

    sourceSnapshotFailures += 1;
    // The feed address never reaches a log or an incident whole — same custody rule as playback
    // inputs, because feed URLs routinely embed credentials.
    logRuntimeEvent("scene.source.capture_failed", {
      feed: summarizeSourceFeed(url),
      failures: sourceSnapshotFailures,
      error: result.error
    });
    if (shouldRaiseSourceSnapshotIncident(sourceSnapshotFailures)) {
      await upsertIncident({
        scope: "playout",
        severity: "warning",
        title: "The scene's video source is not delivering frames",
        message: `Sampling ${summarizeSourceFeed(url)} has failed ${String(sourceSnapshotFailures)} times in a row. The video source layer is hidden on air until a capture succeeds again; playout itself is unaffected.`,
        fingerprint: "playout.source-snapshot.failed"
      });
    }
  })()
    .catch((error: unknown) => {
      logRuntimeEvent("scene.source.capture_crashed", {
        error: error instanceof Error ? error.message : String(error)
      });
    })
    .finally(() => {
      sourceSnapshotInFlight = false;
    });
}

function isWritablePipe(value: unknown): value is Writable {
  return Boolean(value) && typeof (value as Writable).write === "function";
}

async function captureRenderedSceneFrame(outputSettings: WorkerStreamOutputSettings): Promise<Buffer> {
  const request = buildSceneRenderRequest(outputSettings);
  if (!request) {
    throw new Error("No overlay scene payload is available to render yet.");
  }

  return renderSceneFrame(request, await getSceneRendererFonts());
}

/**
 * Renders this programme's ticker strip and returns the crawl its ffmpeg graph will run.
 *
 * Once per start, never per frame: the motion is the encoder moving one image, so a strip costs a
 * single rasterisation of a band-tall picture and nothing after that. The period is the ink's own
 * measured width plus the gap, so the empty run between one pass and the next is the same however
 * long the line is.
 *
 * Returns null for anything that would leave a band with nothing moving in it — no payload, no
 * ticker text, a strip that failed to render — and a null crawl keeps the renderer in static mode,
 * where the line is simply drawn at rest. A failure here costs the motion, never the picture.
 */
async function prepareTickerCrawl(outputSettings: WorkerStreamOutputSettings): Promise<TickerCrawlCommandConfig | null> {
  if (!shouldUseSceneRenderer() || !currentScenePayload) {
    return null;
  }

  const viewport = getSceneRendererViewport(process.env, outputSettings);
  const plan = overlayTickerCrawlPlan(
    { payload: currentScenePayload, chat: currentSceneChat },
    { width: viewport.width, height: viewport.height }
  );
  if (!plan) {
    return null;
  }

  let timeoutHandle: NodeJS.Timeout | undefined;
  try {
    // Bounded for the same reason the first scene frame is: this is awaited on the start path,
    // before ffmpeg is spawned, so an unbounded render here would be a programme that never goes
    // on air. Costing the crawl is acceptable; costing the start is not. The same five seconds,
    // against a strip that is one band-tall picture and far cheaper than a full frame.
    const strip = await Promise.race([
      renderTickerStrip(
        {
          line: plan.line,
          height: plan.crawl.height,
          scale: overlayScale(viewport.width),
          typographyPreset: currentScenePayload.scene.typographyPreset
        },
        await getSceneRendererFonts()
      ),
      new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error(`Ticker strip did not render within ${SCENE_FIRST_FRAME_TIMEOUT_MS}ms.`)),
          SCENE_FIRST_FRAME_TIMEOUT_MS
        );
      })
    ]);
    if (!strip || strip.inkWidth <= 0) {
      return null;
    }
    // Written aside and renamed, so no reader can ever meet a half-written PNG. Not reachable
    // today — the write is awaited before ffmpeg is spawned and no second writer exists — but the
    // failure it rules out is asymmetric and ugly: measured, a zero-byte strip makes ffmpeg exit
    // cleanly, while a PARTIAL one wedges it spinning at 100% CPU with -t ignored, no frames and no
    // exit. Rename is atomic on the same filesystem; that class of failure now cannot form.
    await fs.writeFile(`${tickerStripPath}.tmp`, strip.png);
    await fs.rename(`${tickerStripPath}.tmp`, tickerStripPath);
    // How many copies the band needs is decided by the ink, not by a constant: two only ever
    // tiled a bed narrower than one period, and every ordinary short notice is narrower than that.
    const { copies, periodPx } = resolveTickerCrawlCopies({
      inkWidth: strip.inkWidth,
      gapPx: plan.gapPx,
      bandWidth: plan.crawl.width
    });
    logRuntimeEvent("scene.ticker.crawl", {
      ink: strip.inkWidth,
      period: periodPx,
      copies,
      pxPerSecond: plan.pxPerSecond,
      seconds: Math.round(periodPx / Math.max(1, plan.pxPerSecond))
    });
    await resolveIncident("playout.ticker-strip.failed", "The ticker strip renders again.");
    return {
      line: plan.line,
      stripPath: tickerStripPath,
      placement: plan.placement,
      crawl: plan.crawl,
      pxPerSecond: plan.pxPerSecond,
      periodPx,
      copies
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown ticker strip failure.";
    logRuntimeEvent("scene.ticker.failed", { error: message });
    // Said out loud, because the fallback is quiet enough to hide: the band still draws and the
    // line still appears, standing still instead of running, and at the default band height a long
    // line is clipped to what one line holds. Every sibling failure in this start path raises one;
    // this one used to write a log line into container stdout and nothing else.
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Ticker strip did not render; the line is standing still",
      message: `${message} The ticker is drawn at rest for the programme now on air rather than crawling, and a line longer than its band is cut to what one line holds.`,
      fingerprint: "playout.ticker-strip.failed"
    });
    return null;
  } finally {
    clearTimeout(timeoutHandle);
  }
}

/**
 * Guarantees a scene payload exists before the first frame is rendered.
 *
 * The reconciliation cycle writes the overlay payload *after* starting playout, so on the first
 * start of a process the cache is still empty. Because the overlay mode is baked into the ffmpeg
 * command for the whole run, rendering nothing there would pin the overlay to text mode until the
 * next asset boundary. The previous Chromium renderer did not have this ordering problem because
 * it fetched state over HTTP from the web app rather than from worker-local memory.
 */
async function ensureScenePayload(asset: AssetRecord | null): Promise<void> {
  if (
    !shouldPrimeScenePayload({
      hasPayload: Boolean(currentScenePayload),
      payloadIsSlate: currentScenePayloadIsSlate,
      startingAsset: Boolean(asset)
    })
  ) {
    return;
  }

  try {
    const state = await readAppState();
    if (!state.overlay.enabled) {
      return;
    }

    // Read as the cycle reads it: a Live Bridge is requested while its input is set and it is pending or active.
    const liveBridge =
      state.playout.liveBridgeInputUrl !== "" &&
      (state.playout.liveBridgeStatus === "pending" || state.playout.liveBridgeStatus === "active");
    if (!asset && !liveBridge) {
      // A slate starting with nothing cached: its own payload, never the playout row's last title (M102).
      await writeStandbySlate(state, state.playout.queueItems[0]?.kind || "standby");
      return;
    }
    await writeOnAirOverlay(state, asset, state.playout.queueItems[0]?.kind || (asset ? "asset" : ""));
  } catch (error) {
    logRuntimeEvent("scene.payload.prime_failed", {
      error: error instanceof Error ? error.message : "Unknown scene payload priming failure."
    });
  }
}

/**
 * Upper bound on the first frame, so a stalled renderer cannot hold the programme off air.
 *
 * This is the one thing the old recovery skip was reaching for, aimed at the actual hazard. It was
 * keyed on the previous process's exit code, which says nothing about renderer health, and it paid
 * for that guess with a whole programme in text mode. A timeout costs nothing when the renderer is
 * well and gives up quickly when it is not.
 *
 * Measured on the production box while it was encoding the channel: 201ms for a cold 1920x1080
 * frame, 125ms warm, 106ms for the busiest frame the overlay draws. Five seconds is roughly
 * twenty-five times the worst of those, so no healthy render can trip it; it is also half the
 * timeout the retired Chromium screenshot used to blow through on every single start.
 */
const SCENE_FIRST_FRAME_TIMEOUT_MS = 5_000;

async function prepareSceneRendererFrame(outputSettings: WorkerStreamOutputSettings): Promise<Buffer | null> {
  if (!shouldUseSceneRenderer()) {
    return null;
  }

  let timeoutHandle: NodeJS.Timeout | undefined;
  try {
    const frame = await Promise.race([
      captureRenderedSceneFrame(outputSettings),
      new Promise<never>((_resolve, reject) => {
        timeoutHandle = setTimeout(
          () => reject(new Error(`On-air scene renderer did not produce a frame within ${SCENE_FIRST_FRAME_TIMEOUT_MS}ms.`)),
          SCENE_FIRST_FRAME_TIMEOUT_MS
        );
      })
    ]);
    await resolveIncident("playout.scene-render.failed", "On-air scene renderer is healthy.");
    return frame;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown on-air scene renderer error.";
    logRuntimeEvent("scene.render.fallback", { error: message });
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "On-air scene renderer fell back to text mode",
      // The overlay mode is fixed for the life of the ffmpeg process, so this is not a blip: the
      // programme now on air will run to its end with drawtext and no scene, chat, ticker or clock,
      // however long it is. Saying so here is what turns "the stream looks wrong" into something
      // the operator can act on.
      message: `${message} The programme now on air will run to its end in text mode; the next one renders the scene again.`,
      fingerprint: "playout.scene-render.failed"
    });
    return null;
  } finally {
    clearTimeout(timeoutHandle);
  }
}

function stopSceneRendererLoop(): void {
  sceneRendererAbortController?.abort();
  sceneRendererAbortController = null;
}

function startSceneRendererLoop(
  targetPipe: Writable,
  initialFrame: Buffer,
  outputSettings: WorkerStreamOutputSettings
): void {
  stopSceneRendererLoop();
  const controller = new AbortController();
  const intervalMs = getSceneRendererIntervalMs(process.env);
  sceneRendererAbortController = controller;

  let currentFrame = initialFrame;

  // A pipe whose reader goes away emits 'error', and a stream error with no listener is an uncaught
  // exception -- which this process answers with exit(1). Nothing here used to register one: the
  // drain wait happened to serve as the stream's only error listener, and passing it the abort
  // signal removed it at exactly the wrong moment, since teardown aborts and then SIGTERMs ffmpeg in
  // the same turn. Every ordinary asset boundary took that path, so this is registered up front and
  // for the whole lifetime of the pipe.
  targetPipe.on("error", (error: unknown) => {
    logRuntimeEvent("scene.pipe.error", {
      error: error instanceof Error ? error.message : String(error)
    });
  });

  // Feeding the pipe and rasterising the scene run independently on purpose. ffmpeg pulls this
  // input at ON_AIR_SCENE_PIPE_FRAMERATE and `overlay` blocks until both of its inputs have a
  // frame, so a writer that pauses for the render interval throttles the whole encode down to the
  // render rate. That is what halved the programme feed: frames were pushed every 2s into a pipe
  // declared at 1fps, and playout produced 30s of video per minute of wall clock.
  //
  // Pacing is against the wall clock rather than against backpressure. Writing until the pipe
  // pushes back keeps the overlay fed, but it also keeps every buffer between here and ffmpeg
  // permanently full, and a scene change then waits behind all of it -- tens of seconds for a
  // cheaply compressing lower third. Staying a fixed lead ahead of real time feeds the filter just
  // as reliably and bounds that delay to the lead itself.
  const startedAtMs = Date.now();

  // The renderer's normal life is logged, not only its failures.
  //
  // Its sole observable used to be scene.pipe.error. When a fallback video exited 255 forty-three
  // seconds into playback and took the uplink's encoder down with it, the logs could not say
  // whether the overlay had been feeding that process at all — and a starved overlay pipe is the
  // documented way to stall this encode. Two plausible causes, no way to separate them.
  logRuntimeEvent("scene.pipe.open", {});
  const idleMs = Math.max(50, Math.floor(ON_AIR_SCENE_PIPE_FRAME_INTERVAL_MS / 4));
  let framesWritten = 0;

  const sleep = (ms: number) => abortableDelay(ms, controller.signal);

  void (async () => {
    while (!controller.signal.aborted && !targetPipe.destroyed) {
      try {
        if (framesWritten >= framesDueByNow(startedAtMs, Date.now(), ON_AIR_SCENE_PIPE_LEAD_FRAMES)) {
          await sleep(idleMs);
          continue;
        }

        framesWritten += 1;
        if (!targetPipe.write(currentFrame)) {
          // Only reached if ffmpeg has fallen behind its own declared rate; waiting for drain keeps
          // the lead from turning into an unbounded backlog.
          await once(targetPipe, "drain", { signal: controller.signal });
        }
      } catch {
        break;
      }
    }

    // How many frames actually reached ffmpeg, and for how long. A transition where the overlay
    // never fed the new process looks like a handful of frames and a lifetime of seconds; one that
    // fed it properly looks like roughly one frame per second of playback.
    logRuntimeEvent("scene.pipe.closed", {
      framesWritten,
      livedForMs: Date.now() - startedAtMs
    });

    // Stopping the writer has to stop the renderer with it. The writer also leaves this loop on a
    // dead pipe, and the module-level handle is cleared below -- without this abort the renderer
    // would keep rasterising frames nobody reads, unreachable by stopSceneRendererLoop().
    controller.abort();

    if (!targetPipe.destroyed) {
      targetPipe.end();
    }

    if (sceneRendererAbortController === controller) {
      sceneRendererAbortController = null;
    }
  })().catch((error: unknown) => {
    // An un-awaited async IIFE that rejects is an unhandled rejection, which this process only
    // logs -- leaving a dead loop behind and no indication of why.
    logRuntimeEvent("scene.pipe.writer_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  });

  void (async () => {
    let currentKey = "";

    while (!controller.signal.aborted && !targetPipe.destroyed) {
      try {
        await refreshSceneGameView();
        await refreshSceneEngagementView();
        await refreshSceneChatView();
        await refreshSceneSourceFrame();
        const request = buildSceneRenderRequest(outputSettings);
        if (request) {
          // The scene only changes when its content changes. Re-pushing the cached PNG keeps the
          // ffmpeg overlay input fed without rasterising an identical lower third for the entire
          // length of a video.
          const nextKey = sceneFrameCacheKey(request);
          if (nextKey !== currentKey) {
            currentFrame = await renderSceneFrame(request, await getSceneRendererFonts());
            currentKey = nextKey;
            await resolveIncident("playout.scene-render.failed", "On-air scene renderer is healthy.");
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown on-air scene renderer error.";
        logRuntimeEvent("scene.render.update_failed", { error: message });
        // Recording the incident goes through the same database the render may have just failed on,
        // so it gets its own guard. Losing the incident is survivable; losing this loop is not.
        await upsertIncident({
          scope: "playout",
          severity: "warning",
          title: "On-air scene renderer update failed",
          message,
          fingerprint: "playout.scene-render.failed"
        }).catch(() => undefined);
      }

      await sleep(intervalMs);
    }
  })().catch((error: unknown) => {
    // Deliberately does not abort the controller. A dead renderer leaves the writer pushing the
    // last good frame, so the overlay freezes; aborting would starve the overlay input instead and
    // throttle the entire encode. A stale lower third beats a stalled channel.
    logRuntimeEvent("scene.render.loop_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  });
}

function buildWorkerScenePayload(args: {
  state: AppState;
  queueKind: AppState["playout"]["queueItems"][number]["kind"] | "";
  currentTitle: string;
  nextTitle: string;
  nextScheduleItem?: WorkerScheduleOccurrence | null;
  nextTimeLabel?: string;
  currentCategory?: string;
  currentSourceName?: string;
  queueTitles?: string[];
}){
  const nextScheduleTitle = args.nextScheduleItem?.title ?? "";
  const resolvedNextTitle =
    args.nextScheduleItem && (!args.nextTitle || args.nextTitle === nextScheduleTitle)
      ? resolveScheduleOccurrenceOverlayTitle(args.state, args.nextScheduleItem) || nextScheduleTitle
      : args.nextTitle;

  return buildOverlayScenePayload({
    overlay: {
      channelName: args.state.overlay.channelName,
      replayLabel: args.state.overlay.replayLabel,
      brandBadge: args.state.overlay.brandBadge,
      accentColor: args.state.overlay.accentColor,
      scenePreset: args.state.overlay.scenePreset,
      insertScenePreset: args.state.overlay.insertScenePreset,
      standbyScenePreset: args.state.overlay.standbyScenePreset,
      reconnectScenePreset: args.state.overlay.reconnectScenePreset,
      headline: args.state.overlay.headline,
      insertHeadline: args.state.overlay.insertHeadline,
      standbyHeadline: args.state.overlay.standbyHeadline,
      reconnectHeadline: args.state.overlay.reconnectHeadline,
      surfaceStyle: args.state.overlay.surfaceStyle,
      panelAnchor: args.state.overlay.panelAnchor,
      titleScale: args.state.overlay.titleScale,
      typographyPreset: args.state.overlay.typographyPreset,
      showClock: args.state.overlay.showClock,
      showNextItem: args.state.overlay.showNextItem,
      showScheduleTeaser: args.state.overlay.showScheduleTeaser,
      showCurrentCategory: args.state.overlay.showCurrentCategory,
      showSourceLabel: args.state.overlay.showSourceLabel,
      showQueuePreview: args.state.overlay.showQueuePreview,
      queuePreviewCount: args.state.overlay.queuePreviewCount,
      emergencyBanner: args.state.overlay.emergencyBanner,
      tickerText: args.state.overlay.tickerText,
      tickerRotateSeconds: args.state.overlay.tickerRotateSeconds,
      layerOrder: args.state.overlay.layerOrder,
      disabledLayers: args.state.overlay.disabledLayers,
      customLayers: args.state.overlay.customLayers,
      panelPlacements: args.state.overlay.panelPlacements
    },
    queueKind: args.queueKind || "asset",
    target: "on-air-text",
    currentTitle: args.currentTitle,
    currentCategory: args.currentCategory,
    currentSourceName: args.currentSourceName,
    nextTitle: resolvedNextTitle,
    nextTimeLabel: args.nextTimeLabel,
    queueTitles: args.queueTitles,
    timeZone: resolveChannelTimeZone(args.state.managedConfig),
    locale: resolveChannelLanguage(args.state.managedConfig)
  });
}

async function writeStandbySlate(
  state: AppState,
  queueKind: AppState["playout"]["queueItems"][number]["kind"] | "" = state.playout.queueItems[0]?.kind || "standby",
  options: { scene?: boolean } = {}
): Promise<void> {
  const locale = resolveChannelLanguage(state.managedConfig);
  const slate = buildStandbySlateSceneInput({
    now: new Date(),
    timeZone: resolveChannelTimeZone(state.managedConfig),
    locale,
    scheduleBlocks: state.scheduleBlocks,
    queuePreviewCount: state.overlay.queuePreviewCount,
    queueKind
  });
  const payload = buildWorkerScenePayload({ state, ...slate, ...slateNextVideo(state, slate.queueKind) });

  // The scene picture draws the cached payload, so the slate has to be that payload while it is on
  // air (M102); before, it kept the lower third of the item that played last. Not when a programme is
  // what is actually on air and this only rewrites the slate's text file (scene: false), and not with
  // the overlay off, where no scene is drawn (as writeOnAirOverlay is only called with it on).
  if (options.scene !== false && state.overlay.enabled) {
    currentScenePayloadIsSlate = true;
    currentScenePayload = payload;
    await reportTickerCrawlStaleness(payload);
  }

  const lines = buildOverlayTextLinesFromScenePayload(payload);
  await fs.writeFile(standbySlatePath, `${lines.join("\n")}\n`, "utf8");
}

/**
 * Says so when a ticker edit has not reached the screen.
 *
 * The crawling line is one image, made when a programme starts, and the encoder's period comes from
 * that line's own ink — so a new text needs a new graph and the graph is fixed for the life of the
 * process. A few minutes on a channel playing assets; on the standby slate or a live bridge, which
 * run until the selection changes, possibly not at all. This does not fix that. It makes it
 * visible, which is the difference between a documented limitation and a silent one.
 *
 * On the reconciliation cycle rather than the render tick: the payload only changes here, and an
 * incident write every two seconds would be a cost for nothing.
 */
async function reportTickerCrawlStaleness(payload: OverlayScenePayloadView): Promise<void> {
  const staleness = describeTickerCrawlStaleness({
    crawlLine: activeTickerCrawl?.line ?? "",
    payloadLine: overlayTickerLine(payload)
  });

  if (!staleness.stale) {
    // Only when there is something to resolve. resolveIncident takes the GLOBAL serialized write
    // lock — the one every state mutation contends for — so resolving unconditionally would take
    // it on every reconciliation cycle, for ever, for a zero-row update, on a channel that has no
    // ticker configured at all. Found before this merged rather than after.
    if (tickerStaleReported) {
      tickerStaleReported = false;
      await resolveIncident("overlay.ticker-stale", "The ticker on air is the ticker that is configured.");
    }
    return;
  }

  tickerStaleReported = true;
  await upsertIncident({
    scope: "playout",
    severity: "warning",
    title: "The ticker on air is not the ticker that is configured",
    message: `The channel is running "${staleness.onAir}" and the setting now says ${staleness.configured ? `"${staleness.configured}"` : "nothing"}. The line is one image the encoder moves, made when a programme starts, so the change reaches the screen with the next programme. On the standby slate or a live session there may not be one, and only restarting playout — which interrupts the stream — will replace it.`,
    fingerprint: "overlay.ticker-stale"
  });
}

/**
 * When the item on air started (M107: its expected end is this plus its length): the running process's start
 * when it plays this item, else the playout row's when it names it, else now, as the caller is about to start
 * it. Items play from their start; nothing resumes mid-item (M77).
 */
function onAirItemStartedAt(state: AppState, asset: AssetRecord | null): string {
  if (!asset) {
    return "";
  }
  // Position 0 of the item, which for an item continued after a cut (M124) aired before the process start.
  if (playoutAssetId === asset.id && playoutProcessStartedAtMs > 0) {
    return new Date(playoutItemZeroMs()).toISOString();
  }
  if (state.playout.currentAssetId === asset.id && state.playout.processStartedAt) {
    return onAirItemZeroAt(state.playout);
  }
  return new Date().toISOString();
}

async function writeOnAirOverlay(
  state: AppState,
  asset: AssetRecord | null,
  queueKind: AppState["playout"]["queueItems"][number]["kind"] | "" = state.playout.queueItems[0]?.kind || "asset",
  overrides: {
    currentTitle?: string;
    currentCategory?: string;
    currentSourceName?: string;
    queueTitles?: string[];
    /** A Live Bridge on air: the lower third is the bridge's (buildLiveBridgeOverlayText). */
    liveBridge?: { title: string; inputType: string };
    /**
     * The next item of the queue this cycle is about to write into the playout row. Without it the row's,
     * which names the item on air itself in the cycle that starts it (the prediction then steps over it).
     */
    queueNext?: { assetId: string; title: string } | null;
    /**
     * The schedule run this cycle is about to record. Without it the row's, which in the cycle that cut the
     * item on air for a dated block is still the run before the boundary.
     */
    cuepointWindowKey?: string;
  } = {}
): Promise<void> {
  const currentItem = getCurrentScheduleItem(state);
  const locale = resolveChannelLanguage(state.managedConfig);
  const now = new Date();
  // The Next card names the video that airs next, as !next does (M107), not the next schedule block.
  const next = nextOnAirCardText({
    prediction: predictWorkerNextOnAir(
      state,
      {
        playing: true,
        queueKind: queueKind || (asset ? "asset" : ""),
        currentAssetId: asset?.id ?? "",
        processStartedAt: onAirItemStartedAt(state, asset),
        nextAssetId: overrides.queueNext === undefined ? state.playout.nextAssetId : overrides.queueNext?.assetId ?? "",
        nextTitle: overrides.queueNext === undefined ? state.playout.nextTitle : overrides.queueNext?.title ?? "",
        manualNextAssetId: state.playout.manualNextAssetId,
        insertAssetId: state.playout.insertAssetId,
        insertStatus: state.playout.insertStatus,
        overrideAssetId: state.playout.overrideAssetId,
        overrideUntil: state.playout.overrideUntil,
        cuepointWindowKey: overrides.cuepointWindowKey ?? state.playout.cuepointWindowKey
      },
      now
    ),
    locale,
    timeZone: resolveChannelTimeZone(state.managedConfig),
    now
  });
  const liveBridge = overrides.liveBridge
    ? buildLiveBridgeOverlayText({
        locale,
        title: overrides.liveBridge.title,
        inputType: overrides.liveBridge.inputType,
        nextTitle: next.nextTitle
      })
    : null;
  const queueTitles =
    overrides.queueTitles ??
    state.playout.queuedAssetIds
      .map((id) => {
        const queuedAsset = state.assets.find((entry) => entry.id === id);
        return buildAssetDisplayTitle(queuedAsset);
      })
      .filter(Boolean)
      .slice(0, state.overlay.queuePreviewCount);
  const payload = buildWorkerScenePayload({
      state,
      queueKind,
      currentTitle:
        liveBridge?.currentTitle ||
        overrides.currentTitle ||
        overlayOnAirChapterTitle({
          currentAssetId: state.playout.currentAssetId,
          processStartedAt: onAirItemZeroAt(state.playout),
          asset
        }) ||
        buildAssetDisplayTitle(asset) ||
        state.playout.currentTitle ||
        currentItem?.title ||
        viewerText(locale, "overlay.title.standby"),
      nextTitle: liveBridge?.nextTitle || next.nextTitle || viewerText(locale, "overlay.next.comingUp"),
      nextTimeLabel: next.nextTimeLabel,
      currentCategory: liveBridge?.currentCategory || overrides.currentCategory || currentItem?.categoryName || asset?.categoryName,
      currentSourceName:
        liveBridge?.currentSourceName ||
        overrides.currentSourceName ||
        currentItem?.sourceName ||
        (asset ? state.sources.find((source) => source.id === asset.sourceId)?.name : ""),
      queueTitles
    });

  // The scene renderer runs on its own cadence, decoupled from the reconciliation cycle. Caching
  // the payload here means every state change that already refreshes the overlay text also feeds
  // the rendered scene, without the renderer having to re-read application state per frame.
  currentScenePayloadIsSlate = false;
  currentScenePayload = payload;
  await reportTickerCrawlStaleness(payload);

  const lines = buildOverlayTextLinesFromScenePayload(payload);
  await fs.writeFile(onAirOverlayPath, `${lines.join("\n")}\n`, "utf8");
}

/**
 * The worker's writes to the two Twitch connection rows (M127). Each names only the fields its
 * writer owns and applies only while the row is still the connection `read` came from: a disconnect
 * or a (re)connect the operator made while the worker waited on Twitch wins, and the stale write is
 * dropped (logged as twitch.connection.write.dropped) instead of bringing the old account back.
 */
async function patchIdentityConnection(
  read: TwitchConnection,
  writer: string,
  patch: TwitchConnectionPatch
): Promise<boolean> {
  const applied = await patchTwitchConnectionRecord(twitchConnectionGeneration(read), patch);
  if (!applied) {
    logRuntimeEvent("twitch.connection.write.dropped", { account: "identity", writer });
  }
  return applied;
}

async function patchBroadcasterSlotConnection(
  read: TwitchBroadcasterConnection,
  writer: string,
  patch: TwitchBroadcasterConnectionPatch
): Promise<boolean> {
  const applied = await patchTwitchBroadcasterConnectionRecord(twitchConnectionGeneration(read), patch);
  if (!applied) {
    logRuntimeEvent("twitch.connection.write.dropped", { account: "broadcaster", writer });
  }
  return applied;
}

// Renamed from refreshBroadcasterAccessToken: it always refreshed the *identity* connection
// (state.twitch), and since M51 "broadcaster" means the second slot — the old name pointed at
// the wrong one of the two.
async function refreshIdentityAccessToken(): Promise<string> {
  const state = await readAppState();
  const clientId = getTwitchClientId(state);
  const clientSecret = getTwitchClientSecret(state);

  if (!clientId || !clientSecret || !state.twitch.refreshToken) {
    throw new Error("Missing Twitch client credentials or refresh token.");
  }

  const payload = await requestTwitchTokenRefresh({
    clientId,
    clientSecret,
    refreshToken: state.twitch.refreshToken,
    errorLabel: "Twitch token refresh",
    account: "identity"
  });
  const refreshedAt = new Date().toISOString();
  const tokenExpiresAt = payload.expires_in ? new Date(Date.now() + payload.expires_in * 1000).toISOString() : undefined;

  await patchIdentityConnection(state.twitch, "token-refresh", {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? undefined,
    status: "connected",
    tokenExpiresAt,
    lastRefreshAt: refreshedAt,
    error: ""
  });

  await resolveIncident("twitch.refresh.failed", "Twitch token refresh succeeded.");
  return payload.access_token;
}

/**
 * Mirror of refreshIdentityAccessToken for the broadcaster slot. Deliberately does not touch the
 * slot's status on failure: an error status would flip the metadata gate to waiting, and since
 * the gate is what decides whether this refresh runs at all, a transient failure would lock the
 * slot out of ever refreshing again. The stale token stays, the next cycle retries, and the
 * caller's incident names the failure.
 */
async function refreshBroadcasterSlotAccessToken(): Promise<string> {
  const state = await readAppState();
  const clientId = getTwitchClientId(state);
  const clientSecret = getTwitchClientSecret(state);

  if (!clientId || !clientSecret || !state.twitchBroadcaster.refreshToken) {
    throw new Error("Missing Twitch client credentials or broadcaster refresh token.");
  }

  const payload = await requestTwitchTokenRefresh({
    clientId,
    clientSecret,
    refreshToken: state.twitchBroadcaster.refreshToken,
    errorLabel: "Twitch broadcaster token refresh",
    account: "broadcaster"
  });
  const refreshedAt = new Date().toISOString();

  await patchBroadcasterSlotConnection(state.twitchBroadcaster, "token-refresh", {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? undefined,
    status: "connected",
    tokenExpiresAt: payload.expires_in ? new Date(Date.now() + payload.expires_in * 1000).toISOString() : undefined,
    lastRefreshAt: refreshedAt,
    error: ""
  });

  await resolveIncident("twitch.refresh.failed", "Twitch broadcaster token refresh succeeded.");
  return payload.access_token;
}

async function resolveTwitchCategory(args: {
  accessToken: string;
  categoryName: string;
  clientId: string;
}): Promise<{ id: string; name: string } | null> {
  const normalizedName = args.categoryName.trim();
  if (!normalizedName) {
    return null;
  }

  const response = await fetchWithTimeout(
    `https://api.twitch.tv/helix/search/categories?query=${encodeURIComponent(normalizedName)}&first=10`,
    {
      headers: {
        Authorization: `Bearer ${args.accessToken}`,
        "Client-Id": args.clientId
      }
    }
  );

  if (!response.ok) {
    throw new Error(`Category lookup failed with status ${response.status}.`);
  }

  const payload = (await response.json()) as {
    data?: Array<{ id?: string; name?: string }>;
  };

  const exactMatch =
    payload.data?.find((entry) => entry.name?.toLowerCase() === normalizedName.toLowerCase() && entry.id && entry.name) ??
    payload.data?.find((entry) => entry.id && entry.name);

  return exactMatch?.id && exactMatch.name
    ? {
        id: exactMatch.id,
        name: exactMatch.name
      }
    : null;
}

function buildAssetFromPath(filePath: string, now: string): AssetRecord {
  const mediaRoot = getMediaRoot();
  const isFallback = filePath.toLowerCase().includes("fallback") || filePath.toLowerCase().includes("standby");
  const id = buildLocalLibraryAssetId(filePath);
  return {
    id,
    sourceId: LOCAL_LIBRARY_SOURCE_ID,
    title: path.basename(filePath, path.extname(filePath)).replace(/[_-]+/g, " "),
    path: filePath,
    folderPath: buildLocalLibraryFolderPath(filePath, mediaRoot),
    tags: [],
    status: "ready",
    includeInProgramming: true,
    fallbackPriority: isFallback ? 1 : 100,
    isGlobalFallback: isFallback,
    createdAt: now,
    updatedAt: now
  };
}

// Local files whose duration probe got no answer, and when each may be probed again (R14, local-durations.ts).
const localDurationProbeRetries = new Map<string, LocalDurationRetry>();

async function syncLocalMediaLibrary(): Promise<void> {
  const mediaRoot = getMediaRoot();
  const startedAt = new Date().toISOString();
  const scan = await scanMediaFiles({
    root: mediaRoot,
    isExcluded: (absolutePath) => isInternalMediaCachePath(absolutePath, mediaRoot)
  });
  const now = new Date().toISOString();
  const discoveredAssets = scan.files.map((filePath) => buildAssetFromPath(filePath, now));
  const state = await readAppState();
  const existingByPath = new Map(state.assets.map((asset) => [asset.path, asset]));
  // Real lengths (M96): probed once per file version, so planning stops counting every file as 30 min.
  // Not on a failed scan: its assets are not written below, so the probes would be lost and repeated on
  // every cycle until the directory reads again.
  const durations = await resolveLocalFileDurations({
    files: scan.failed ? [] : scan.files,
    existingByPath: new Map(
      state.assets.filter((asset) => asset.sourceId === LOCAL_LIBRARY_SOURCE_ID).map((asset) => [asset.path, asset] as const)
    ),
    // A probe that got no answer (a timeout, ffprobe not started) is tried again later, not stored (R14).
    retries: localDurationProbeRetries
  });
  if (durations.probed > 0 || durations.deferred > 0) {
    logRuntimeEvent("local-library.durations.probed", {
      probed: durations.probed,
      failed: durations.failed,
      deferred: durations.deferred,
      unanswered: durations.unanswered
    });
  }
  const nextAssets: AssetRecord[] = discoveredAssets.map((discovered) => {
    const existing = existingByPath.get(discovered.path);
    const asset: AssetRecord = existing
        ? {
          ...existing,
          title: discovered.title,
          folderPath: discovered.folderPath,
          status: "ready",
          includeInProgramming: existing.includeInProgramming,
          fallbackPriority: discovered.fallbackPriority,
          isGlobalFallback: discovered.isGlobalFallback,
          updatedAt: now
        }
      : discovered;
    // A file the scan did not probe this time (budget spent, stat failed) keeps what it had.
    const duration = durations.entries.get(discovered.path);
    return duration ? { ...asset, durationSeconds: duration.durationSeconds, durationProbeKey: duration.durationProbeKey } : asset;
  });

  for (const asset of nextAssets) {
    await ensureLocalAssetThumbnail({
      assetId: asset.id,
      inputPath: asset.path,
      mediaRoot
    });
  }

  // A scan that could not list some directory proves nothing about the library's contents, so it
  // is fed in as a failed ingest and the wholesale replace below is skipped. Without that, an
  // unmounted volume deleted every local asset — the global fallback among them, which is the one
  // asset the channel needs when everything else is gone.
  const outcome: SourceSyncOutcome = {
    sourceId: LOCAL_LIBRARY_SOURCE_ID,
    ingestFailed: scan.failed,
    incomingAssetCount: nextAssets.length,
    storedAssetCount: state.assets.filter((asset) => asset.sourceId === LOCAL_LIBRARY_SOURCE_ID).length
  };
  const description = describeSourceSyncStatus(outcome, {
    ready: "Ready",
    empty: "Empty",
    preserved: "Scan failed (assets preserved)"
  });
  const failedDirectories = scan.failedDirectories.join(", ");

  await upsertSources([
    {
      id: LOCAL_LIBRARY_SOURCE_ID,
      name: "Local Media Library",
      type: "Filesystem scan",
      connectorKind: "local-library",
      enabled: true,
      status: description.status,
      externalUrl: "",
      notes: description.assetsPreserved
        ? `Could not read ${failedDirectories}; kept the ${description.effectiveAssetCount} stored item(s) rather than treating an unreadable mount as an empty library.`
        : "Scans files mounted into the media library volume.",
      lastSyncedAt: now
    }
  ]);
  await replaceSyncedSourceAssets({
    connector: "local-library",
    sources: [{ id: LOCAL_LIBRARY_SOURCE_ID }],
    storedAssets: state.assets,
    incomingAssets: nextAssets,
    failedSourceIds: scan.failed ? new Set([LOCAL_LIBRARY_SOURCE_ID]) : new Set()
  });

  if (scan.failed) {
    await upsertIncident({
      scope: "source",
      severity: "warning",
      title: "Local media library scan failed",
      message: `Could not read ${failedDirectories} under ${mediaRoot}. The ${description.effectiveAssetCount} stored item(s) were kept.`,
      fingerprint: "source.local-library.scan-failed"
    });
  } else {
    await resolveIncident("source.local-library.scan-failed", "The local media library scan completed without read errors.");
  }

  // The "library is empty" incident only makes sense once the scan is trustworthy; raising it on a
  // broken mount would point the operator at their content instead of their storage.
  if (discoveredAssets.length > 0) {
    await resolveIncident("source.local-library.empty", "Local media library now contains playable assets.");
  } else if (!scan.failed) {
    await upsertIncident({
      scope: "source",
      severity: "warning",
      title: "Local media library is empty",
      message: `No media files were found under ${mediaRoot}.`,
      fingerprint: "source.local-library.empty"
    });
  }

  await appendSourceSyncRuns([
    buildSourceSyncRun({
      sourceId: LOCAL_LIBRARY_SOURCE_ID,
      startedAt,
      finishedAt: now,
      status: scan.failed ? "error" : discoveredAssets.length > 0 ? "success" : "skipped",
      summary: scan.failed
        ? "Local media library scan could not be completed; stored assets were kept."
        : discoveredAssets.length > 0
          ? `Discovered ${discoveredAssets.length} file(s) in the local media library.`
          : "Local media library scan completed with no playable files.",
      discoveredAssets: discoveredAssets.length,
      readyAssets: discoveredAssets.length,
      errorMessage: scan.failed ? `Could not read ${failedDirectories}.` : ""
    })
  ]);
}

async function syncDirectMediaSources(): Promise<void> {
  const state = await readAppState();
  const now = new Date().toISOString();
  const directSources = state.sources.filter(
    (source) => source.connectorKind === "direct-media" && (source.enabled ?? true)
  );
  const startedAt = new Date().toISOString();
  // One pass decides both which sources produced an asset and which may be emptied, so the two
  // lists cannot drift apart the way they did when the invalid-URL branch only skipped the first.
  const plan = planDirectMediaSync(directSources);
  const directAssets: AssetRecord[] = plan.entries.map(({ source, url }) => ({
    id: `asset_${source.id}`,
    sourceId: source.id,
    title: source.name,
    path: url,
    folderPath: buildSourceFolderPath(source.connectorKind, source.name),
    tags: [],
    status: "ready",
    includeInProgramming: true,
    externalId: source.id,
    fallbackPriority: 100,
    isGlobalFallback: false,
    createdAt: now,
    updatedAt: now
  }));
  const storedBySource = new Map<string, number>();
  for (const asset of state.assets) {
    storedBySource.set(asset.sourceId, (storedBySource.get(asset.sourceId) ?? 0) + 1);
  }

  const syncRuns: AppState["sourceSyncRuns"] = directSources.map((source) => {
    const invalid = plan.invalidSourceIds.has(source.id);
    const preservedAssets = invalid ? (storedBySource.get(source.id) ?? 0) : 0;
    return buildSourceSyncRun({
      sourceId: source.id,
      startedAt,
      finishedAt: now,
      status: invalid ? "error" : "success",
      summary: invalid
        ? preservedAssets > 0
          ? "Direct media URL validation failed; the stored asset was kept."
          : "Direct media URL validation failed."
        : "Direct media URL normalized into a playable asset.",
      discoveredAssets: invalid ? 0 : 1,
      readyAssets: invalid ? 0 : 1,
      errorMessage: invalid ? "Direct media URLs must be http(s) links ending in a supported media file extension." : ""
    });
  });

  await recordSourceSyncOutcomes(
    directSources.map((source) => {
      const invalid = plan.invalidSourceIds.has(source.id);
      const preservedAssets = invalid ? (storedBySource.get(source.id) ?? 0) : 0;
      return {
        id: source.id,
        syncedExternalUrl: source.externalUrl ?? "",
        status: invalid ? (preservedAssets > 0 ? "Invalid URL (asset preserved)" : "Invalid URL") : "Ready",
        notes: invalid
          ? preservedAssets > 0
            ? "Direct media sources require an http(s) URL ending in a supported media file extension. The previously ingested asset stays available until the URL is fixed."
            : "Direct media sources currently require an http(s) URL ending in a supported media file extension."
          : "Direct media URL normalized into the playout asset catalog.",
        lastSyncedAt: now
      };
    })
  );
  await replaceSyncedSourceAssets({
    connector: "direct-media",
    sources: directSources,
    storedAssets: state.assets,
    incomingAssets: directAssets,
    failedSourceIds: plan.invalidSourceIds
  });
  await appendSourceSyncRuns(syncRuns);

  if (plan.invalidSourceIds.size > 0) {
    await upsertIncident({
      scope: "source",
      severity: "warning",
      title: "One or more direct media sources are invalid",
      message: "Direct media URLs must be http(s) links ending in a supported media file extension.",
      fingerprint: "source.direct-media.invalid"
    });
  } else {
    await resolveIncident("source.direct-media.invalid", "All direct media sources are valid.");
  }
}

type YtDlpPlaylistEntry = {
  id?: string;
  title?: string;
  duration?: number;
  timestamp?: number;
  // YYYYMMDD; for YouTube tabs only with `youtubetab:approximate_date` (see source-listing.ts).
  upload_date?: string;
  url?: string;
  webpage_url?: string;
  original_url?: string;
};

type YtDlpPlaylistResponse = {
  title?: string;
  entries?: YtDlpPlaylistEntry[];
};

type YtDlpVideoResponse = {
  id?: string;
  title?: string;
  duration?: number;
  timestamp?: number;
  category?: string;
  categories?: string[];
  webpage_url?: string;
  original_url?: string;
  chapters?: Array<{ start_time?: number; end_time?: number; title?: string }>;
};

function buildRemoteAsset(args: {
  sourceId: string;
  assetIdSeed: string;
  title: string;
  path: string;
  folderPath?: string;
  externalId?: string;
  categoryName?: string;
  chaptersJson?: string;
  durationSeconds?: number;
  publishedAt?: string;
  now: string;
}): AssetRecord {
  return {
    id: `asset_${args.sourceId}_${args.assetIdSeed}`.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 120),
    sourceId: args.sourceId,
    title: args.title,
    path: args.path,
    folderPath: args.folderPath ?? "",
    tags: [],
    status: "ready",
    includeInProgramming: true,
    externalId: args.externalId,
    categoryName: args.categoryName,
    chaptersJson: args.chaptersJson,
    durationSeconds: args.durationSeconds,
    publishedAt: args.publishedAt,
    fallbackPriority: 100,
    isGlobalFallback: false,
    createdAt: args.now,
    updatedAt: args.now
  };
}

function buildSourceSyncRun(args: {
  sourceId: string;
  startedAt: string;
  finishedAt: string;
  status: AppState["sourceSyncRuns"][number]["status"];
  summary: string;
  discoveredAssets: number;
  readyAssets: number;
  errorMessage?: string;
}) {
  return {
    id: `sync_${Math.random().toString(36).slice(2, 10)}`,
    sourceId: args.sourceId,
    startedAt: args.startedAt,
    finishedAt: args.finishedAt,
    status: args.status,
    summary: args.summary,
    discoveredAssets: args.discoveredAssets,
    readyAssets: args.readyAssets,
    errorMessage: args.errorMessage ?? ""
  };
}

function fromUnixTimestamp(value?: number): string | undefined {
  return typeof value === "number" && Number.isFinite(value) ? new Date(value * 1000).toISOString() : undefined;
}

function getTwitchArchiveUrl(channelUrl: string): string {
  try {
    const url = new URL(channelUrl);
    url.pathname = `${url.pathname.replace(/\/+$/, "")}/videos`;
    url.searchParams.set("filter", "archives");
    url.searchParams.set("sort", "time");
    return url.toString();
  } catch {
    return channelUrl;
  }
}

function normalizeTwitchVideoId(value: string): string {
  return value.replace(/^v(?=\d+$)/i, "");
}

function buildSourceFolderPath(connectorKind: AppState["sources"][number]["connectorKind"], sourceName: string): string {
  const safeName = sourceName
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\w/-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return [connectorKind, safeName || "source"].filter(Boolean).join("/");
}

async function loadFlatCollection(
  url: string,
  connectorKind: FlatListingConnectorKind,
  timeoutMs: number
): Promise<YtDlpPlaylistResponse> {
  const ytDlpBinary = process.env.YT_DLP_BIN || "yt-dlp";
  const output = await execFileText(
    ytDlpBinary,
    buildFlatListingArgs({ url, connectorKind, playlistEnd: process.env.SOURCE_SYNC_LIMIT || "200" }),
    { timeoutMs, killProcessGroup: true }
  );
  return JSON.parse(output) as YtDlpPlaylistResponse;
}

/**
 * Open or close the per-source entry from what the run history now says.
 *
 * Replaces the unconditional `resolveIncident` both connector syncs used to call on any run that
 * did not throw. On 2026-08-27 that call closed the Twitch source's entry on every cycle while the
 * archive listing kept coming back empty, so the incident list stayed clean through hours of filler
 * — and it also erased entries a genuine failure had raised one cycle earlier.
 *
 * The fingerprint is the existing keyed `source` family, which incident-classes.ts already
 * classifies as a state: a source that is not delivering is a condition, and the next delivering
 * run is what ends it. Nothing new is registered, and a source cannot appear twice.
 */
async function reconcileSourceDroughtIncident(args: {
  state: AppState;
  source: AppState["sources"][number];
  /** Runs this cycle produced, not yet in `state`. */
  runsThisCycle: AppState["sourceSyncRuns"];
  /** `planSourceIncidentResolution`'s verdict for this source, inverted. */
  ingestFailedThisCycle: boolean;
  storedAssetCount: number;
}): Promise<void> {
  const { source } = args;
  const runs = [...args.runsThisCycle, ...args.state.sourceSyncRuns]
    .filter((run) => run.sourceId === source.id)
    .sort((left, right) => new Date(right.finishedAt || right.startedAt).getTime() - new Date(left.finishedAt || left.startedAt).getTime());

  const pools = args.state.pools.filter((pool) => pool.sourceIds.includes(source.id));
  const poolIds = new Set(pools.map((pool) => pool.id));
  const blocks = args.state.scheduleBlocks.filter((block) => block.poolId && poolIds.has(block.poolId));

  const decision = decideSourceDroughtIncident({
    runs,
    storedAssetCount: args.storedAssetCount,
    referencedByPool: pools.length > 0,
    ingestFailedThisCycle: args.ingestFailedThisCycle
  });

  if (decision.action === "resolve") {
    await resolveIncident(`source.${source.connectorKind}.${source.id}`, `${source.name} is delivering again.`);
    return;
  }

  if (decision.action === "leave") {
    return;
  }

  const health = describeSourceHealth({
    lastSyncedAt: source.lastSyncedAt ?? "",
    runs,
    storedAssetCount: args.storedAssetCount,
    poolNames: pools.map((pool) => pool.name),
    blockNames: [...new Set(blocks.map((block) => block.title))],
    nowMs: Date.now(),
    // Stored text: an absolute time, never "2 minutes ago" frozen at write time (M90, U10).
    clock: "absolute"
  });

  // This upsert overwrites whatever the per-source catch wrote a moment ago, so the newest run's
  // error travels with it. Without that, a source failing for the third cycle would trade its
  // "HTTP 503" for a sentence about how long it has been failing, and the diagnosis would be gone
  // from the one place an operator reads during an incident.
  const lastError = runs[0]?.errorMessage?.trim() ?? "";

  await upsertIncident({
    scope: "source",
    // Nothing stored and something scheduled from it is the channel on the filler slate; a drought
    // in front of an intact archive is a stale programme, which is a different night.
    severity: args.storedAssetCount > 0 ? "warning" : "critical",
    title: `${source.name} has stopped delivering`,
    message: [health.headline, health.impact, lastError].filter(Boolean).join(" "),
    fingerprint: `source.${source.connectorKind}.${source.id}`
  });
}

/**
 * Replace stored assets only for the sources this sync actually learned something about.
 *
 * The wholesale `replaceAssetsForSourceIds` is a delete-then-reinsert, so including a source whose
 * ingest failed deletes its entire archive — including whatever is on air right now. Sources that
 * are held back keep their existing rows and emit `source.sync.assets_preserved` so the skip is
 * visible instead of silent. See source-sync-scope.ts.
 */
async function replaceSyncedSourceAssets(args: {
  connector: string;
  sources: { id: string; externalUrl?: string }[];
  storedAssets: AssetRecord[];
  incomingAssets: AssetRecord[];
  failedSourceIds: Set<string>;
}): Promise<void> {
  const plan = planSourceAssetReplacement({
    sources: args.sources,
    storedAssets: args.storedAssets,
    incomingAssets: args.incomingAssets,
    failedSourceIds: args.failedSourceIds
  });

  for (const preserved of plan.preserved) {
    logRuntimeEvent("source.sync.assets_preserved", {
      connector: args.connector,
      sourceId: preserved.sourceId,
      decision: preserved.decision,
      storedAssets: preserved.storedAssetCount
    });
  }

  if (plan.replaceableSourceIds.length === 0) {
    return;
  }

  // The sync computed both lists together, so an empty write here really is an emptied source. A source
  // deleted or pointed elsewhere while the sync ran is skipped under the lock (M127).
  await replaceAssetsForSourceIds(plan.replaceableSourceIds, plan.assetsToWrite, {
    allowEmptyReplacement: true,
    expectedSourceUrls: new Map(args.sources.map((source) => [source.id, source.externalUrl ?? ""]))
  });
}

async function syncYoutubePlaylistSources(): Promise<void> {
  const state = await readAppState();
  const now = new Date().toISOString();
  const enabledYoutubeSources = state.sources.filter(
    (source) =>
      (source.connectorKind === "youtube-playlist" || source.connectorKind === "youtube-channel") && (source.enabled ?? true)
  );
  // The sources this cycle syncs; one the budget has no room for is left out of everything below (M112).
  const youtubeSources: typeof enabledYoutubeSources = [];
  const deferredSourceIds: string[] = [];
  // When the last cycle deferred a Twitch source, the YouTube sync's calls after its first keep one
  // call's timeout for it, and its first too when the Twitch sync got no call at all: neither sync can
  // keep the other waiting for good (remote-call-budget.ts).
  const twitchSyncWaiting = deferredSourceIdsOf("twitch-sources").size > 0;
  youtubeCallsStarted = 0;
  const youtubeAssets: AssetRecord[] = [];
  // Per-source throughout — asset replacement, status wording and incident resolution all read
  // this set. A source we learned nothing about must keep its stored assets instead of being wiped
  // by the wholesale replace below, and must not drag its healthy siblings' incidents open with
  // it. See source-sync-scope.ts. It is a necessary input to the incident decision and not a
  // sufficient one: a listing that comes back empty without failing never enters this set, which is
  // why the resolve below also reads the run history.
  const failedSourceIds = new Set<string>();
  const syncRuns: AppState["sourceSyncRuns"] = [];

  for (const source of orderDeferredFirst(enabledYoutubeSources, deferredSourceIdsOf("youtube-sources"))) {
    const startedAt = new Date().toISOString();
    const externalUrl = source.externalUrl?.trim() ?? "";
    const isValid =
      source.connectorKind === "youtube-playlist"
        ? isLikelyYouTubePlaylistUrl(externalUrl)
        : isLikelyYouTubeChannelUrl(externalUrl);
    if (!isValid) {
      youtubeSources.push(source);
      failedSourceIds.add(source.id);
      syncRuns.push(buildSourceSyncRun({
        sourceId: source.id,
        startedAt,
        finishedAt: now,
        status: "error",
        summary: "Source URL validation failed before yt-dlp ingestion.",
        discoveredAssets: 0,
        readyAssets: 0,
        errorMessage:
          source.connectorKind === "youtube-playlist"
            ? "YouTube playlist sources require a playlist URL with a list parameter."
            : "YouTube channel sources require a channel, handle, or user URL."
      }));
      continue;
    }

    if (sourceSyncPauses.isPaused(sourceSyncPauseKey(source))) {
      continue;
    }
    const timeoutMs = workerRemoteCallBudget.fitsWhole(
      SOURCE_SYNC_YTDLP_TIMEOUT_MS,
      twitchSyncWaiting && (youtubeCallsStarted > 0 || twitchSyncHeldBack) ? SOURCE_SYNC_YTDLP_TIMEOUT_MS : 0
    );
    if (timeoutMs === null) {
      deferredSourceIds.push(source.id);
      continue;
    }
    youtubeCallsStarted += 1;
    youtubeSources.push(source);

    try {
      const payload = await loadFlatCollection(
        externalUrl,
        source.connectorKind === "youtube-playlist" ? "youtube-playlist" : "youtube-channel",
        timeoutMs
      );
      const entries = payload.entries ?? [];
      let sourceAssetCount = 0;

      for (const entry of entries) {
        const id = entry.id ?? entry.url ?? entry.webpage_url ?? "";
        const videoUrl = entry.webpage_url || (entry.id ? `https://www.youtube.com/watch?v=${entry.id}` : entry.url ?? "");
        if (!id || !videoUrl) {
          continue;
        }

        youtubeAssets.push(
          buildRemoteAsset({
            sourceId: source.id,
            assetIdSeed: id,
            // Stored with the asset, so it is written in the channel language of the sync that
            // found it; a later language change leaves it as written, like any other title.
            title: entry.title || viewerText(resolveChannelLanguage(state.managedConfig), "overlay.title.untitledAsset", { source: source.name }),
            path: videoUrl,
            folderPath: buildSourceFolderPath(source.connectorKind, source.name),
            externalId: entry.id,
            durationSeconds: entry.duration,
            publishedAt: resolveListingEntryPublishedAt(entry),
            now
          })
        );
        sourceAssetCount += 1;
      }

      syncRuns.push(buildSourceSyncRun({
        sourceId: source.id,
        startedAt,
        finishedAt: now,
        status: sourceAssetCount > 0 ? "success" : "skipped",
        summary:
          sourceAssetCount > 0
            ? `Imported ${sourceAssetCount} YouTube item(s) from ${source.connectorKind}.`
            : "YouTube ingestion completed but returned no playable items.",
        discoveredAssets: sourceAssetCount,
        readyAssets: sourceAssetCount,
        errorMessage: ""
      }));
    } catch (error) {
      pauseSourceSyncOnTimeout(source, error);
      failedSourceIds.add(source.id);
      const message = error instanceof Error ? error.message : "Unknown YouTube playlist ingestion error.";
      syncRuns.push(buildSourceSyncRun({
        sourceId: source.id,
        startedAt,
        finishedAt: now,
        status: "error",
        summary: "yt-dlp ingestion failed.",
        discoveredAssets: 0,
        readyAssets: 0,
        errorMessage: message
      }));
      await upsertIncident({
        scope: "source",
        severity: "warning",
        title: source.connectorKind === "youtube-channel" ? "YouTube channel ingestion failed" : "YouTube playlist ingestion failed",
        message: `${source.name}: ${message}`,
        fingerprint: `source.${source.connectorKind}.${source.id}`
      });
    }
  }
  noteSourceSyncDeferrals("youtube-sources", deferredSourceIds);

  // Only the sync columns, and only for a source still at the URL listed above (M127): the snapshot is
  // minutes old by now, and spreading it undid an operator's disable, URL change or delete.
  await recordSourceSyncOutcomes(
    youtubeSources.map((source) => {
      // Describing the source from the same outcome the replacement decision uses is the point:
      // "Ingestion failed" alone read identically whether the archive survived or was deleted.
      const description = describeSourceSyncStatus({
        sourceId: source.id,
        ingestFailed: failedSourceIds.has(source.id),
        incomingAssetCount: youtubeAssets.filter((asset) => asset.sourceId === source.id).length,
        storedAssetCount: state.assets.filter((asset) => asset.sourceId === source.id).length
      });
      return {
        id: source.id,
        syncedExternalUrl: source.externalUrl ?? "",
        status: description.status,
        notes: description.assetsPreserved
          ? buildPreservedAssetsNote(description.effectiveAssetCount)
          : description.effectiveAssetCount > 0
            ? `Ingested ${description.effectiveAssetCount} YouTube item(s) via yt-dlp.`
            : "Could not ingest this YouTube source. Check the URL and worker incident log.",
        lastSyncedAt: now
      };
    })
  );
  await replaceSyncedSourceAssets({
    connector: "youtube",
    sources: youtubeSources,
    storedAssets: state.assets,
    incomingAssets: youtubeAssets,
    failedSourceIds
  });
  await appendSourceSyncRuns(syncRuns);

  // Every source gets a verdict, and the two halves compose: the per-source gate says whether THIS
  // cycle's ingest was clean, the run history says whether the source is actually delivering. A
  // gate-only resolve still closes the entry for a source that answered with nothing, which is the
  // 2026-08-27 failure; a history-only resolve still closes it for a partial library scan that
  // returned files while a directory was unreadable.
  const resolvable = new Set(planSourceIncidentResolution({ sources: youtubeSources, failedSourceIds }).resolve);
  for (const source of youtubeSources) {
    await reconcileSourceDroughtIncident({
      state,
      source,
      runsThisCycle: syncRuns,
      ingestFailedThisCycle: !resolvable.has(source.id),
      // The archive as it stands before this sync's replace — what the channel still has to play.
      storedAssetCount: state.assets.filter((asset) => asset.sourceId === source.id).length
    });
  }
}

async function syncTwitchVodSources(): Promise<void> {
  const ytDlpBinary = process.env.YT_DLP_BIN || "yt-dlp";
  const state = await readAppState();
  const now = new Date().toISOString();
  const enabledTwitchSources = state.sources.filter(
    (source) => (source.connectorKind === "twitch-vod" || source.connectorKind === "twitch-channel") && (source.enabled ?? true)
  );
  // The sources this cycle syncs; one the budget has no room for is left out of everything below (M112).
  const twitchSources: typeof enabledTwitchSources = [];
  let twitchCallsStarted = 0;
  const deferredSourceIds: string[] = [];
  const twitchAssets: AssetRecord[] = [];
  // A source whose ingest threw contributed nothing; it must keep its stored assets rather than be
  // wiped by the wholesale replace below. See source-sync-scope.ts.
  const failedSourceIds = new Set<string>();
  const syncRuns: AppState["sourceSyncRuns"] = [];

  for (const source of orderDeferredFirst(enabledTwitchSources, deferredSourceIdsOf("twitch-sources"))) {
    const startedAt = new Date().toISOString();
    const externalUrl = source.externalUrl?.trim() ?? "";
    const isValid =
      source.connectorKind === "twitch-vod" ? isLikelyTwitchVodUrl(externalUrl) : isLikelyTwitchChannelUrl(externalUrl);
    if (!isValid) {
      // A URL that fails validation is not evidence the archive is gone — the stored VODs stay.
      twitchSources.push(source);
      failedSourceIds.add(source.id);
      syncRuns.push(buildSourceSyncRun({
        sourceId: source.id,
        startedAt,
        finishedAt: now,
        status: "error",
        summary: "Source URL validation failed before Twitch ingestion.",
        discoveredAssets: 0,
        readyAssets: 0,
        errorMessage:
          source.connectorKind === "twitch-vod"
            ? "Twitch VOD sources require a twitch.tv/videos/<id> URL."
            : "Twitch channel sources require a twitch.tv/<channel> URL."
      }));
      await upsertIncident({
        scope: "source",
        severity: "warning",
        title: "Twitch source URL is invalid",
        message:
          source.connectorKind === "twitch-vod"
            ? `${source.name} requires a twitch.tv/videos/<id> URL.`
            : `${source.name} requires a twitch.tv/<channel> URL.`,
        fingerprint: `source.${source.connectorKind}.${source.id}`
      });
      continue;
    }

    if (sourceSyncPauses.isPaused(sourceSyncPauseKey(source))) {
      continue;
    }
    const timeoutMs = workerRemoteCallBudget.fitsWhole(SOURCE_SYNC_YTDLP_TIMEOUT_MS);
    if (timeoutMs === null) {
      deferredSourceIds.push(source.id);
      continue;
    }
    twitchCallsStarted += 1;
    twitchSources.push(source);

    try {
      if (source.connectorKind === "twitch-vod") {
        const output = await execFileText(ytDlpBinary, ["--dump-single-json", "--no-playlist", externalUrl], {
          timeoutMs,
          killProcessGroup: true
        });
        const payload = JSON.parse(output) as YtDlpVideoResponse;
        const assetPath = payload.webpage_url || payload.original_url || externalUrl;
        const assetIdSeed = payload.id || externalUrl;

        twitchAssets.push(
          buildRemoteAsset({
            sourceId: source.id,
            assetIdSeed,
            title: payload.title || source.name,
            path: assetPath,
            folderPath: buildSourceFolderPath(source.connectorKind, source.name),
            externalId: payload.id,
            categoryName: payload.category || payload.categories?.[0] || "",
            // Twitch VOD chapters are named after the game on air at that point, so the chapter
            // title is also the category candidate. The db layer only stores this when the asset
            // has no chapters yet — operator edits survive every re-sync.
            chaptersJson: serializeAssetChapters(
              buildAssetChaptersFromSourceMetadata(payload.chapters, { chapterTitleNamesCategory: true })
            ),
            durationSeconds: payload.duration,
            publishedAt: fromUnixTimestamp(payload.timestamp),
            now
          })
        );
        syncRuns.push(buildSourceSyncRun({
          sourceId: source.id,
          startedAt,
          finishedAt: now,
          status: "success",
          summary: "Imported the Twitch VOD into the asset catalog.",
          discoveredAssets: 1,
          readyAssets: 1,
          errorMessage: ""
        }));
      } else {
        const payload = await loadFlatCollection(getTwitchArchiveUrl(externalUrl), "twitch-channel", timeoutMs);
        let sourceAssetCount = 0;
        for (const entry of payload.entries ?? []) {
          const id = entry.id ?? "";
          if (!id) {
            continue;
          }
          const normalizedId = normalizeTwitchVideoId(id);

          twitchAssets.push(
            buildRemoteAsset({
              sourceId: source.id,
              assetIdSeed: id,
              title: entry.title || source.name,
              path: entry.webpage_url || `https://www.twitch.tv/videos/${normalizedId}`,
              folderPath: buildSourceFolderPath(source.connectorKind, source.name),
              externalId: normalizedId,
              durationSeconds: entry.duration,
              publishedAt: resolveListingEntryPublishedAt(entry),
              now
            })
          );
          sourceAssetCount += 1;
        }
        syncRuns.push(buildSourceSyncRun({
          sourceId: source.id,
          startedAt,
          finishedAt: now,
          status: sourceAssetCount > 0 ? "success" : "skipped",
          summary:
            sourceAssetCount > 0
              ? `Imported ${sourceAssetCount} Twitch archive item(s).`
              : "Twitch archive ingestion completed but returned no playable items.",
          discoveredAssets: sourceAssetCount,
          readyAssets: sourceAssetCount,
          errorMessage: ""
        }));
      }

    } catch (error) {
      pauseSourceSyncOnTimeout(source, error);
      const message = error instanceof Error ? error.message : "Unknown Twitch VOD ingestion error.";
      failedSourceIds.add(source.id);
      syncRuns.push(buildSourceSyncRun({
        sourceId: source.id,
        startedAt,
        finishedAt: now,
        status: "error",
        summary: "Twitch ingestion failed.",
        discoveredAssets: 0,
        readyAssets: 0,
        errorMessage: message
      }));
      await upsertIncident({
        scope: "source",
        severity: "warning",
        title: source.connectorKind === "twitch-channel" ? "Twitch channel ingestion failed" : "Twitch VOD ingestion failed",
        message: `${source.name}: ${message}`,
        fingerprint: `source.${source.connectorKind}.${source.id}`
      });
    }
  }
  noteSourceSyncDeferrals("twitch-sources", deferredSourceIds);
  twitchSyncHeldBack = twitchCallsStarted === 0 && deferredSourceIds.length > 0 && youtubeCallsStarted > 0;

  await recordSourceSyncOutcomes(
    twitchSources.map((source) => {
      // The source of the original wipe. The status now says whether the archive survived it.
      const description = describeSourceSyncStatus({
        sourceId: source.id,
        ingestFailed: failedSourceIds.has(source.id),
        incomingAssetCount: twitchAssets.filter((asset) => asset.sourceId === source.id).length,
        storedAssetCount: state.assets.filter((asset) => asset.sourceId === source.id).length
      });
      return {
        id: source.id,
        syncedExternalUrl: source.externalUrl ?? "",
        status: description.status,
        notes: description.assetsPreserved
          ? buildPreservedAssetsNote(description.effectiveAssetCount)
          : description.effectiveAssetCount > 0
            ? source.connectorKind === "twitch-channel"
              ? `Ingested ${description.effectiveAssetCount} Twitch archive item(s) via yt-dlp.`
              : "Ingested the Twitch VOD into a playable asset via yt-dlp."
            : source.connectorKind === "twitch-channel"
              ? "Could not ingest Twitch channel archives. Check the URL and worker incident log."
              : "Could not ingest this VOD. Check the URL and worker incident log.",
        lastSyncedAt: now
      };
    })
  );
  await replaceSyncedSourceAssets({
    connector: "twitch",
    sources: twitchSources,
    storedAssets: state.assets,
    incomingAssets: twitchAssets,
    failedSourceIds
  });
  await appendSourceSyncRuns(syncRuns);

  // After the loop, like the YouTube sync, so the invalid-URL branch — which `continue`s before the
  // try — is reconciled too. Inside the try it was unreachable for exactly the source whose URL an
  // operator is most likely to be fixing.
  const resolvable = new Set(planSourceIncidentResolution({ sources: twitchSources, failedSourceIds }).resolve);
  for (const source of twitchSources) {
    await reconcileSourceDroughtIncident({
      state,
      source,
      runsThisCycle: syncRuns,
      ingestFailedThisCycle: !resolvable.has(source.id),
      // The archive as it stands before this sync's replace — what the channel still has to play.
      storedAssetCount: state.assets.filter((asset) => asset.sourceId === source.id).length
    });
  }
}

/**
 * Fetch chapters for assets whose ingest could not deliver them.
 *
 * Collection connectors list their items with --flat-playlist, which never carries chapters, so
 * YouTube items, Twitch archive VODs and direct media arrive chapterless. This step spends a small
 * per-cycle probe budget on those assets (one metadata-only call each, no download) and fills an
 * empty list; operator edits always win. A probe that came back empty is trusted for a week and
 * then asked once more, because "no chapters" is also what a rate limit and a broken extractor
 * return. A Twitch archive's provisional list (M108: the one chapter yt-dlp makes up when Twitch
 * returns no chapter list, a VOD still being recorded, or a list stored before M108) is asked again
 * every few hours until an answer taken after the recording confirms it, and a longer answer
 * replaces it; six counted rechecks at most (CHAPTER_PROBE_RECHECK_CAP), so a source that never
 * answers properly stops being asked. The database decides that by compare-and-swap against what
 * the candidate was selected with, so an operator edit made while the probe ran wins. Failures go
 * into a short cooldown instead of an incident: a missing chapter list degrades nothing on air, so
 * the log entry is enough. The written chaptersJson feeds the existing boundary emission and Helix
 * sync untouched.
 */
async function backfillAssetChapters(): Promise<void> {
  const config = getChapterBackfillConfig(process.env);
  if (config.perCycleBudget <= 0) {
    return;
  }

  const state = await readAppState();
  const candidates = selectChapterBackfillCandidates({
    assets: state.assets,
    sources: state.sources,
    budget: config.perCycleBudget,
    failureCooldownMs: config.failureCooldownMs,
    emptyResultRecheckMs: config.emptyResultRecheckMs,
    provisionalRecheckMs: config.provisionalRecheckMs,
    nowMs: Date.now()
  });

  for (const candidate of candidates) {
    // Out of the cycle's budget (M112): the rest is probed by a later cycle, nothing is marked. Only a
    // whole timeout: a cut-short probe that ran out would be stored as failed.
    const probeTimeoutMs = workerRemoteCallBudget.fitsWhole(config.probeTimeoutMs);
    if (probeTimeoutMs === null) {
      logRuntimeEvent("asset.chapters.deferred", { assetIds: candidates.slice(candidates.indexOf(candidate)).map((entry) => entry.assetId) });
      break;
    }
    const result = await probeAssetChapters(candidate, { ...config, probeTimeoutMs });
    const probedAt = new Date().toISOString();

    if (result.status === "ok") {
      await updateAssetChapterProbeRecords([
        {
          id: candidate.assetId,
          chaptersProbeStatus: "ok",
          chaptersProbedAt: probedAt,
          chaptersJson: result.chaptersJson,
          recording: result.recording,
          selectedWith: candidate.selectedWith
        }
      ]);
      continue;
    }

    await updateAssetChapterProbeRecords([
      { id: candidate.assetId, chaptersProbeStatus: "failed", chaptersProbedAt: probedAt, selectedWith: candidate.selectedWith }
    ]);
    logRuntimeEvent("asset.chapters.probe_failed", {
      assetId: candidate.assetId,
      probe: candidate.probe,
      error: result.error
    });
  }
}

function getCurrentScheduleItem(state: AppState, now: Date = new Date()): ReturnType<typeof buildScheduleOccurrences>[number] | null {
  const timeZone = resolveChannelTimeZone(state.managedConfig);
  const scheduleMoment = getCurrentScheduleMoment({
    now,
    timeZone
  });

  const occurrences = buildScheduleOccurrences({
    date: scheduleMoment.date,
    blocks: state.scheduleBlocks
  });
  return findCurrentScheduleOccurrence({
    occurrences,
    currentTime: scheduleMoment.time
  });
}

// A dated block's start or end, seen by this cycle (schedule-takeover.ts, review finding R7): the item on air
// is cut there and the newly current block's pool picks. Null at every other moment, a change between two
// weekly blocks included, so those keep the graceful handoff. `now` is the instant `currentScheduleItem` was
// read at: the cycle reads both once (runPlayoutCycle, scheduleNow).
function getScheduleTakeover(
  state: AppState,
  currentScheduleItem: ReturnType<typeof getCurrentScheduleItem>,
  now: Date
): ScheduleTakeover | null {
  const timeZone = resolveChannelTimeZone(state.managedConfig);
  const scheduleMoment = getCurrentScheduleMoment({ now, timeZone });
  return decideScheduleTakeover({
    previousRunKey: state.playout.cuepointWindowKey,
    current: currentScheduleItem,
    date: scheduleMoment.date,
    blocks: state.scheduleBlocks,
    now,
    timeZone
  });
}

// What the worker may pick from a pool right now. Positions are taken in each source's full list
// (packages/core/src/pool-rotation.ts), so an item this rejects is stepped over, never a reason to start
// the pool again from its oldest item: the skip hold is exactly the item that just played. The Remove next
// hold (M89) is the item the operator took out of the next slot.
function isPoolAssetEligible(pool: PoolRecord, asset: AssetRecord, skippedAssetId: string, removedNextAssetId = ""): boolean {
  if (pool.insertAssetId && pool.insertEveryItems > 0 && asset.id === pool.insertAssetId) {
    return false;
  }
  if (pool.audioLaneAssetId && asset.id === pool.audioLaneAssetId) {
    return false;
  }
  return (
    asset.status === "ready" &&
    asset.id !== skippedAssetId &&
    asset.id !== removedNextAssetId &&
    asset.includeInProgramming !== false &&
    !isAssetBlockedForAutomaticSelection(asset)
  );
}

// What the source circuit breaker (M75) lets the pools take right now: nothing from an open source, one
// trial item from a half-open one. Read from the cycle's state at the wall clock, like every other hold.
function poolSourceGate(state: AppState): PoolRotationSourceGate {
  return sourceBreakerGate(state.sourceBreakers, Date.now());
}

// The quarantined items due for their daily trial (M95, H9; owner Q1): the rules are in
// selectQuarantineReprobes, the inputs are the breakers as the snapshot has them and the pools' sources.
function selectQuarantineReprobesOf(state: AppState): AssetRecord[] {
  const gate = poolSourceGate(state);
  return selectQuarantineReprobes({
    assets: state.assets,
    nowMs: Date.now(),
    gatedSourceIds: new Set([...gate.heldSourceIds, ...gate.trialSourceIds]),
    poolSourceIds: new Set(state.pools.flatMap((pool) => pool.sourceIds)),
    networkOutageSeenAtMs
  });
}

// The insert checks (pool interval and cuepoint) and the retry of an item that failed to open apply what
// every other automatic pick applies (M94, R3 W1): an item in quarantine, a Twitch VOD in its cache
// cooldown, or one whose source the breaker holds open is not picked. A half-open source's item may be its
// trial item, as a pool item may.
function automaticItemBlockedPredicate(state: AppState): (asset: AssetRecord) => boolean {
  const heldSourceIds = new Set(poolSourceGate(state).heldSourceIds);
  return (asset) => isAssetBlockedForAutomaticSelection(asset) || heldSourceIds.has(asset.sourceId);
}

// Whether some pool could pick an item of the source if its breaker let it: the pool rotation's own
// eligibility, without the skip hold of a single item. A held source without one has nothing to hold
// (see planSourceBreakerIncidents).
function sourceHasPoolCandidate(state: AppState, sourceId: string): boolean {
  return state.pools.some(
    (pool) =>
      pool.sourceIds.includes(sourceId) &&
      state.assets.some((asset) => asset.sourceId === sourceId && isPoolAssetEligible(pool, asset, ""))
  );
}

function lookaheadVideoTitleFromPool(state: AppState, poolId: string): string {
  const pool = state.pools.find((entry) => entry.id === poolId);
  return lookaheadPoolVideoTitle({
    pool: pool ?? null,
    assets: state.assets,
    sourceGate: poolSourceGate(state)
  });
}

function resolveScheduleOccurrenceOverlayTitle(state: AppState, item: WorkerScheduleOccurrence | null): string {
  if (!item) {
    return "";
  }

  return item.poolId ? lookaheadVideoTitleFromPool(state, item.poolId) || item.title : item.title;
}

// The pick of a block without a pool: the first ready item of the block's source (by the source's name, as
// the block stores it). Shared by the selection and the next-item prediction (M107).
function selectScheduledSourceAsset(
  state: AppState,
  sourceName: string | undefined,
  skippedAssetId: string,
  removedNextAssetId: string
): AssetRecord | null {
  return (
    state.assets.find((entry) => {
      if (entry.status !== "ready") {
        return false;
      }
      if (entry.id === skippedAssetId || entry.id === removedNextAssetId) {
        return false;
      }
      if (entry.includeInProgramming === false) {
        return false;
      }
      if (isAssetBlockedForAutomaticSelection(entry)) {
        return false;
      }
      const matchingSource = state.sources.find((source) => source.id === entry.sourceId);
      return matchingSource?.name === sourceName;
    }) ?? null
  );
}

/**
 * What airs next (M107: next-on-air.ts), with the worker's own picks: a block picks through selectPoolAsset or
 * selectScheduledSourceAsset under the skip and Remove next holds, exactly as the selection does when the item
 * on air ends. The on-air Next card and the chat bot's !next both call this, so they name the same video.
 */
function predictWorkerNextOnAir(state: AppState, playout: NextOnAirPlayout, now: Date = new Date()): NextOnAirPrediction {
  const skippedAssetId = isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "";
  const removedNextAssetId = isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "";
  // The override arm's own rule (resolveOperatorOverrideHold): a Pin whose item is not ready, is held out by a
  // Skip, or sits under a Live Bridge selects nothing, so the prediction is not told about it.
  const overrideHold = resolveOperatorOverrideHold({
    ...state.playout,
    overrideAssetId: playout.overrideAssetId,
    overrideUntil: playout.overrideUntil,
    assets: state.assets,
    nowMs: now.getTime()
  });
  return predictNextOnAir({
    playout: overrideHold === "" ? { ...playout, overrideAssetId: "", overrideUntil: "" } : playout,
    now,
    timeZone: resolveChannelTimeZone(state.managedConfig),
    scheduleBlocks: state.scheduleBlocks,
    sources: {
      asset: (assetId) => {
        const asset = state.assets.find((entry) => entry.id === assetId);
        return asset ? { title: buildAssetDisplayTitle(asset), durationSeconds: asset.durationSeconds ?? 0 } : null;
      },
      pickForBlock: (block) => {
        // A pool with an interrupted item continues it first (M124); the item on air is not "next".
        const resumed = block.poolId
          ? selectPoolResumeItem(state, block.poolId, {
              skippedAssetId,
              removedNextAssetId,
              runningAssetId: state.playout.currentAssetId,
              nowMs: now.getTime()
            })
          : null;
        const asset = block.poolId
          ? resumed?.asset ?? selectPoolAsset(state, block.poolId, skippedAssetId, removedNextAssetId)
          : selectScheduledSourceAsset(state, block.sourceName, skippedAssetId, removedNextAssetId);
        return asset ? { assetId: asset.id, title: buildAssetDisplayTitle(asset) } : null;
      },
      blockTitle: (block) => resolveScheduleOccurrenceOverlayTitle(state, block)
    }
  });
}

/**
 * The slate's next line when the shared prediction names a video (M107): an operator's Play now waiting to
 * start, or, under the text slate of a Live Bridge, the queue's next item. Otherwise nothing, and the slate
 * keeps the next block it names itself, which is the prediction's own answer while nothing plays (today's
 * next block), so the slate and !next agree either way.
 */
function slateNextVideo(state: AppState, slateKind: string): { nextTitle: string; nextTimeLabel: string; nextScheduleItem: null } | null {
  const locale = resolveChannelLanguage(state.managedConfig);
  const now = new Date();
  const live = slateKind === "live";
  const prediction = predictWorkerNextOnAir(
    state,
    {
      playing: live,
      queueKind: slateKind,
      currentAssetId: "",
      processStartedAt: "",
      nextAssetId: live ? state.playout.nextAssetId : "",
      nextTitle: live ? state.playout.nextTitle : "",
      manualNextAssetId: state.playout.manualNextAssetId,
      insertAssetId: state.playout.insertAssetId,
      insertStatus: state.playout.insertStatus,
      overrideAssetId: state.playout.overrideAssetId,
      overrideUntil: state.playout.overrideUntil,
      cuepointWindowKey: state.playout.cuepointWindowKey
    },
    now
  );
  if (prediction.kind !== "item") {
    return null;
  }
  const card = nextOnAirCardText({ prediction, locale, timeZone: resolveChannelTimeZone(state.managedConfig), now });
  return { ...card, nextScheduleItem: null };
}

/**
 * The pool's interrupted item and where it continues (M124, resume-interrupted.ts), or null: the pool then
 * picks as before. The item must still be one the pool may take now: from its sources, not held by the
 * source breaker, ready, not held out by a Skip or Remove next, not quarantined.
 */
function selectPoolResumeItem(
  state: AppState,
  poolId: string,
  options: { skippedAssetId: string; removedNextAssetId: string; runningAssetId: string; nowMs: number }
): ResumePick<AssetRecord> | null {
  const pool = poolId ? state.pools.find((entry) => entry.id === poolId) ?? null : null;
  if (!pool) {
    return null;
  }
  const heldSourceIds = poolSourceGate(state).heldSourceIds;
  return pickResumeItem({
    points: state.playout.resumePoints,
    pool,
    assets: state.assets,
    isEligible: (asset) =>
      pool.sourceIds.includes(asset.sourceId) &&
      !heldSourceIds.includes(asset.sourceId) &&
      isPoolAssetEligible(pool, asset, options.skippedAssetId, options.removedNextAssetId),
    runningAssetId: options.runningAssetId,
    nowMs: options.nowMs
  });
}

function selectPoolAsset(state: AppState, poolId: string, skippedAssetId: string, removedNextAssetId = ""): AssetRecord | null {
  const pool = state.pools.find((entry) => entry.id === poolId);
  if (!pool) {
    return null;
  }

  // The same rotation the schedule preview and the week lens walk, so the item the worker picks is the
  // item the operator was told comes next.
  return (
    nextPoolRotationAsset({
      pool,
      assets: state.assets,
      // A pick whose resolve failed a moment ago is passed over (M112, selection-pass-over.ts).
      isEligible: (asset) =>
        isPoolAssetEligible(pool, asset, skippedAssetId, removedNextAssetId) && !isPassedOverPoolPick(getFreshProbeCache(asset.id)),
      sourceGate: poolSourceGate(state)
    })?.asset ?? null
  );
}

/**
 * The pool items after the current selection, for the runtime queue and its prefetch.
 *
 * `currentStartsPool` says the current asset is the pool pick this cycle stores as the position (a
 * scheduled match that this cycle starts): the queue then walks on from it. For anything else (an insert,
 * a manual next, a live bridge, an item already running that the pool never stored) the stored position
 * stays where it is, and so does the walk, so the queue's first item is what selectPoolAsset picks next --
 * unless that item's resolve failed within the last minute: selectPoolAsset passes it over (M112), the
 * queue keeps it (the scan skips it as failed) and warms the items after it, the pick among them.
 */
function getPoolPlaybackQueue(
  state: AppState,
  poolId: string,
  skippedAssetId: string,
  options: { currentAssetId?: string; currentStartsPool?: boolean; limit?: number; removedNextAssetId?: string } = {}
): AssetRecord[] {
  const pool = state.pools.find((entry) => entry.id === poolId);
  if (!pool) {
    return [];
  }
  const currentAssetId = options.currentAssetId ?? "";
  const picks = walkPoolRotation({
    pool,
    assets: state.assets,
    isEligible: (asset) => isPoolAssetEligible(pool, asset, skippedAssetId, options.removedNextAssetId ?? ""),
    sourceGate: poolSourceGate(state),
    steps: options.limit ?? 4,
    afterAssetId: options.currentStartsPool ? currentAssetId : ""
  });
  const queue: AssetRecord[] = [];
  for (const { asset } of picks) {
    // A small pool comes round again within the walk; the queue names each item once.
    if (asset.id === currentAssetId || queue.some((entry) => entry.id === asset.id)) {
      continue;
    }
    queue.push(asset);
  }

  return queue;
}

function mediaFromProbe(entry: QueueProbeCacheEntry): ResolvedPlayableMedia {
  return {
    input: entry.resolvedInput,
    audioInput: entry.resolvedAudioInput,
    formatId: entry.formatId,
    candidateId: entry.candidateId
  };
}

/**
 * Writes the failed inline resolve of a schedule pick to the probe cache, as a failed queue probe would
 * be (M112, selection-pass-over.ts), and returns it for quarantine to count; null when nothing is to be
 * counted. Already counted: the breaker hears it from recordSelectionResolveOutcome.
 */
function recordSelectionResolveFailure(
  asset: AssetRecord,
  reasonCode: string,
  error: unknown
): QueueProbeOutcome<AssetRecord> | null {
  const decision = decideSelectionResolveFailure({
    reasonCode,
    pendingDownload: error instanceof TwitchVodCachePendingError,
    cached: getFreshProbeCache(asset.id)
  });
  if (decision !== "record") {
    return null;
  }
  const message = (error instanceof Error ? error.message : String(error)).slice(0, 300) || "Unknown playback preparation error.";
  queueProbeCache.set(asset.id, {
    status: "failed",
    checkedAt: Date.now(),
    resolvedInput: "",
    resolvedAudioInput: "",
    formatId: "",
    candidateId: "",
    outcomeCounted: true,
    error: message,
    pendingDownload: false,
    assetId: asset.id
  });
  logRuntimeEvent("playout.selection.passed_over", { assetId: asset.id, sourceId: asset.sourceId, error: message });
  return { asset, outcome: "failed", error: message };
}

function getFreshProbeCache(assetId: string): QueueProbeCacheEntry | null {
  const entry = queueProbeCache.get(assetId);
  if (!entry) {
    return null;
  }

  const ttl = entry.status === "ready" ? NEXT_ASSET_PROBE_READY_TTL_MS : NEXT_ASSET_PROBE_FAILED_TTL_MS;
  // A late resolve may have written back a candidate that has failed to open since (queue-prefetch.ts).
  if (Date.now() - entry.checkedAt > ttl || isProbeCandidatePlayFailed(entry, getPlayFailedCandidateIds(assetId))) {
    queueProbeCache.delete(assetId);
    return null;
  }

  return entry;
}

// True when resolving this asset requires a remote operation that can block for its full
// timeout: Twitch VOD cache prep (ensureTwitchVodCache), or a resolvable remote video URL
// (yt-dlp --get-url). Mirrors the branching in resolvePlayableInput so local files and direct
// media URLs — which resolve effectively instantly — are not treated as expensive.
function isExpensiveQueueResolve(asset: AssetRecord): boolean {
  if (isTwitchVodAsset(asset)) {
    return true;
  }
  const path = asset.path;
  if (!path.startsWith("http://") && !path.startsWith("https://")) {
    return false;
  }
  if (isDirectMediaUrl(path)) {
    return false;
  }
  return isResolvableRemoteVideoUrl(path);
}

// Assets whose expensive prefetch resolve is still running in the background after the cycle
// abandoned the await (covering playout process died mid-resolve). Used to avoid double-resolving
// the same asset on the next cycle; the background completion writes the probe cache itself.
const queueResolvesInFlight = new Set<string>();

function isPlayoutProcessRunning(): boolean {
  return playoutProcess !== null && playoutProcess.exitCode === null && !playoutProcess.killed;
}

// Resolves when the current playout process exits; null when no process is running. Disposal
// detaches the listener so abandoned watchers do not pile up on long-lived processes.
function watchPlayoutProcessExit(): { promise: Promise<void>; dispose: () => void } | null {
  const child = playoutProcess;
  if (!child || child.exitCode !== null || child.killed) {
    return null;
  }
  let onExit: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    onExit = () => resolve();
    child.once("exit", onExit);
  });
  return {
    promise,
    dispose: () => {
      child.off("exit", onExit);
    }
  };
}

// Resolve one queue asset and write the probe cache on completion — kept as a self-contained
// promise chain so a cycle that abandons the await (process death) still gets the cache written
// when the resolve eventually finishes in the background.
function resolveQueueAssetIntoProbeCache(asset: AssetRecord): Promise<{ asset: AssetRecord; media: ResolvedPlayableMedia }> {
  queueResolvesInFlight.add(asset.id);
  return resolveAssetPlaybackInput(asset)
    .then((prepared) => {
      queueProbeCache.set(asset.id, {
        status: "ready",
        checkedAt: Date.now(),
        resolvedInput: prepared.media.input,
        resolvedAudioInput: prepared.media.audioInput,
        formatId: prepared.media.formatId,
        candidateId: prepared.media.candidateId,
        outcomeCounted: false,
        error: "",
        pendingDownload: false,
        assetId: asset.id
      });
      return prepared;
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "Unknown queue prefetch error.";
      queueProbeCache.set(asset.id, {
        status: "failed",
        checkedAt: Date.now(),
        resolvedInput: "",
        resolvedAudioInput: "",
        formatId: "",
        candidateId: "",
        outcomeCounted: false,
        error: message,
        pendingDownload: error instanceof TwitchVodCachePendingError,
        assetId: asset.id
      });
      throw error;
    })
    .finally(() => {
      queueResolvesInFlight.delete(asset.id);
    });
}

// The daily trial of a quarantined item (M95, H9). An uncached Twitch archive is only asked whether it
// still resolves, without the download its ordinary resolve would queue ahead of the programme's own
// (R34, quarantine-trial.ts); everything else is tried with the ordinary resolve.
function resolveQuarantineTrialIntoProbeCache(asset: AssetRecord): Promise<{ asset: AssetRecord; media: ResolvedPlayableMedia }> {
  if (!isTwitchVodAsset(asset)) {
    return resolveQueueAssetIntoProbeCache(asset);
  }
  return peekTwitchVodCache(asset, getTwitchVodCacheRuntimeConfig()).then((cache) =>
    decideQuarantineTrialMode({
      twitchArchive: true,
      cacheReady: cache.status === "ready",
      settledTooLarge: asset.cacheStatus === "too-large"
    }) === "resolve"
      ? resolveQueueAssetIntoProbeCache(asset)
      : checkTwitchArchiveAvailability(asset)
  );
}

// Does the archive still resolve on Twitch? Nothing is downloaded and a success caches nothing: the remote
// address is not what the playout would play with the remote fallback off. A failure is cached like any
// failed probe, so the scan reports it once.
function checkTwitchArchiveAvailability(asset: AssetRecord): Promise<{ asset: AssetRecord; media: ResolvedPlayableMedia }> {
  queueResolvesInFlight.add(asset.id);
  logRuntimeEvent("playout.asset.reprobe.availability", { assetId: asset.id });
  return resolvePlayableMedia(asset.path)
    .then((media) => ({ asset, media }))
    .catch((error: unknown) => {
      queueProbeCache.set(asset.id, {
        status: "failed",
        checkedAt: Date.now(),
        resolvedInput: "",
        resolvedAudioInput: "",
        formatId: "",
        candidateId: "",
        outcomeCounted: false,
        error: error instanceof Error ? error.message : "Unknown Twitch archive availability error.",
        pendingDownload: false,
        assetId: asset.id
      });
      throw error;
    })
    .finally(() => {
      queueResolvesInFlight.delete(asset.id);
    });
}

// The early re-resolve of a warm entry (R12, queue-prefetch.ts isProbeRefreshDue). In the background, so
// the cycle keeps using the entry it has; that entry is replaced only by a successful resolve. A failure
// leaves it to expire and to the ordinary resolve after it, which records the failure as before.
function refreshQueueAssetProbeCache(asset: AssetRecord): void {
  if (queueResolvesInFlight.has(asset.id)) {
    return;
  }
  queueResolvesInFlight.add(asset.id);
  void resolveAssetPlaybackInput(asset)
    .then((prepared) => {
      // The item failed to open on this candidate while the refresh ran: the exit handler dropped the entry
      // for the retry's fresh resolve, and writing it back would hand the retry the same candidate.
      if (isProbeCandidatePlayFailed({ status: "ready", candidateId: prepared.media.candidateId }, getPlayFailedCandidateIds(asset.id))) {
        return;
      }
      queueProbeCache.set(asset.id, {
        status: "ready",
        checkedAt: Date.now(),
        resolvedInput: prepared.media.input,
        resolvedAudioInput: prepared.media.audioInput,
        formatId: prepared.media.formatId,
        candidateId: prepared.media.candidateId,
        outcomeCounted: false,
        error: "",
        pendingDownload: false,
        assetId: asset.id
      });
    })
    .catch((error: unknown) => {
      logRuntimeEvent("playout.prefetch.refresh_failed", {
        assetId: asset.id,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 300)
      });
    })
    .finally(() => {
      queueResolvesInFlight.delete(asset.id);
    });
}

async function getPlayableQueuedAssets(
  poolQueueAssets: AssetRecord[],
  // warmOnly: items probed ahead of the queue and with the queue's budget, but not part of it (M94: the
  // due scheduled insert). Their outcomes count like the queue's; they never become the queue, the
  // prefetched item or its status.
  // reprobe: quarantined items due for their daily trial (M95, H9), probed after the queue and only with
  // the budget the queue left. Their outcomes are tagged `reprobe` and always reported, a cached one
  // included; they never become the queue either.
  options: { expensiveBudget?: number; warmOnly?: AssetRecord[]; reprobe?: AssetRecord[] } = {}
): Promise<{
  playableQueue: AssetRecord[];
  prefetchedAsset: AssetRecord | null;
  prefetchStatus: "" | "ready" | "failed";
  prefetchError: string;
  probeOutcomes: QueueProbeOutcome<AssetRecord>[];
  // Every source whose items this scan looked at, counted or not. The source-unplayable incident is
  // resolved from these: with each probe counted once, probeOutcomes alone would close it only on the
  // next fresh resolve, up to five minutes later (found by the M68 review).
  scannedSourceIds: Set<string>;
  deferredExpensive: boolean;
}> {
  const warmOnly = (options.warmOnly ?? []).filter((asset) => !poolQueueAssets.some((entry) => entry.id === asset.id));
  const reprobe = (options.reprobe ?? []).filter(
    (asset) => !poolQueueAssets.some((entry) => entry.id === asset.id) && !warmOnly.some((entry) => entry.id === asset.id)
  );
  const queueAssets = [...warmOnly, ...poolQueueAssets];
  const reprobeStart = queueAssets.length;
  queueAssets.push(...reprobe);
  const isReprobe = (index: number) => index >= reprobeStart;
  const isWarmOnly = (index: number) => index < warmOnly.length || isReprobe(index);
  const playableQueue: AssetRecord[] = [];
  let prefetchedAsset: AssetRecord | null = null;
  let prefetchStatus: "" | "ready" | "failed" = "";
  let prefetchError = "";
  // Per asset, not per cycle. `prefetchStatus` collapses a whole queue scan into one value, so a later
  // success overwrites an earlier failure and the failing item's count never grows -- measured on the DUT
  // under rc.3, where the same item failed three times and stayed at zero. Every item the scan actually
  // probed is recorded with its own outcome (packages/core/src/asset-probe-quarantine.ts).
  const probeOutcomes: QueueProbeOutcome<AssetRecord>[] = [];
  const scannedSourceIds = new Set(queueAssets.slice(0, reprobeStart).map((asset) => asset.sourceId));
  let deferredExpensive = false;

  // Cap awaited expensive (remote) resolves per cycle (v1.5.13), with the budget forced to 0 by
  // the caller while broadcast coverage is down (no running playout process): an awaited ~60-120s
  // resolve in that state sits between the boundary and startOrSwitchPlayout while the ~60s feed
  // buffer drains — the v1.5.16 soak failure. Cached/local/direct candidates are unaffected.
  const expensiveBudget = options.expensiveBudget ?? MAX_EXPENSIVE_QUEUE_RESOLVES_PER_CYCLE;
  const cachedEntries = queueAssets.map((asset) => getFreshProbeCache(asset.id));
  const expensiveFlags = queueAssets.map((asset) => isExpensiveQueueResolve(asset));
  const nowMs = Date.now();
  const actions = planQueuePrefetch(
    queueAssets.map((asset, index) => ({
      cacheStatus: cachedEntries[index]?.status ?? "none",
      expensive: expensiveFlags[index]!,
      // Not a trial: its result is all it is for.
      refreshDue:
        !isReprobe(index) &&
        Boolean(
          cachedEntries[index] &&
            isProbeRefreshDue({
              status: cachedEntries[index]!.status,
              checkedAt: cachedEntries[index]!.checkedAt,
              nowMs,
              ttlMs: NEXT_ASSET_PROBE_READY_TTL_MS,
              aheadMs: NEXT_ASSET_PROBE_REFRESH_AHEAD_MS
            })
        )
    })),
    expensiveBudget,
    // Only while something is on air, as for the awaited resolves (the budget is 0 otherwise).
    expensiveBudget > 0 ? MAX_QUEUE_PROBE_REFRESHES_PER_CYCLE : 0
  );

  for (let index = 0; index < queueAssets.length; index += 1) {
    const asset = queueAssets[index]!;
    const cached = cachedEntries[index];
    const action = actions[index];

    // A trial with a fresh cached result is reported whether or not something counted it already: the result
    // is the evidence it was looking for, and an unreported trial would be due again on every cycle.
    if (isReprobe(index) && cached && (action === "use-cache" || action === "skip-failed")) {
      takeUncountedProbeOutcome(cached);
      probeOutcomes.push(
        action === "use-cache"
          ? { asset, outcome: "ok", error: "" }
          : { asset, outcome: "failed", error: cached.error, pendingDownload: cached.pendingDownload }
      );
      continue;
    }

    if (action === "refresh") {
      refreshQueueAssetProbeCache(asset);
    }

    if (action === "use-cache" || action === "refresh") {
      // Counted once: here only when a background resolve finished after its cycle moved on.
      if (takeUncountedProbeOutcome(cached)) {
        probeOutcomes.push({ asset, outcome: "ok", error: "" });
      }
      if (!isWarmOnly(index)) {
        prefetchedAsset = prefetchedAsset ?? asset;
        prefetchStatus = "ready";
        playableQueue.push(asset);
      }
      continue;
    }

    if (action === "skip-failed") {
      if (cached) {
        if (takeUncountedProbeOutcome(cached)) {
          probeOutcomes.push({ asset, outcome: "failed", error: cached.error, pendingDownload: cached.pendingDownload });
        }
        if (!prefetchError && !isWarmOnly(index)) {
          prefetchStatus = "failed";
          prefetchError = cached.error;
        }
      }
      continue;
    }

    if (action === "defer") {
      // Expensive remote resolve beyond this cycle's budget. Leave the cache state untouched so
      // the asset is retried on a future cycle; do not block this cycle on it.
      // A trial that waits is not coverage waiting: it never asks for an immediate cycle.
      deferredExpensive = deferredExpensive || !isReprobe(index);
      continue;
    }

    if (expensiveFlags[index] && queueResolvesInFlight.has(asset.id)) {
      // A previous cycle's abandoned resolve for this asset is still running in the background
      // and will write the probe cache itself — do not start a duplicate.
      deferredExpensive = deferredExpensive || !isReprobe(index);
      continue;
    }

    if (expensiveFlags[index] && !isPlayoutProcessRunning()) {
      // Coverage dropped after the plan was made (the process died earlier in this cycle).
      // Starting a new ~60-120s resolve now would block the restart path — defer instead.
      deferredExpensive = deferredExpensive || !isReprobe(index);
      continue;
    }

    // A quarantine trial asks without downloading (R34); every other item is resolved as it will play.
    const resolveInto = isReprobe(index) ? resolveQuarantineTrialIntoProbeCache : resolveQueueAssetIntoProbeCache;
    try {
      if (!expensiveFlags[index]) {
        // Cheap (local/direct) resolves return effectively instantly — await normally.
        const prepared = await resolveInto(asset);
        takeUncountedProbeOutcome(queueProbeCache.get(asset.id));
        probeOutcomes.push({ asset: prepared.asset, outcome: "ok", error: "" });
        if (!isWarmOnly(index)) {
          prefetchedAsset = prefetchedAsset ?? prepared.asset;
          prefetchStatus = "ready";
          playableQueue.push(prepared.asset);
        }
        continue;
      }

      // Expensive resolve: stop waiting the moment the covering playout process dies, so a
      // boundary landing mid-resolve no longer holds the cycle (and the next start) hostage for
      // the remainder of the resolve — the exact 94s no-playout gap of the v1.5.16 soak failure.
      // The resolve keeps running in the background and writes the probe cache on completion.
      const death = watchPlayoutProcessExit();
      const outcome = await raceResolveAgainstDeath(resolveInto(asset), death?.promise ?? null);
      death?.dispose();
      if (outcome.kind === "abandoned") {
        logRuntimeEvent("playout.prefetch.abandoned", {
          assetId: asset.id,
          reason: "playout-process-exited"
        });
        deferredExpensive = true;
        break;
      }
      if (outcome.kind === "resolved") {
        takeUncountedProbeOutcome(queueProbeCache.get(asset.id));
        probeOutcomes.push({ asset: outcome.value.asset, outcome: "ok", error: "" });
        if (!isWarmOnly(index)) {
          prefetchedAsset = prefetchedAsset ?? outcome.value.asset;
          prefetchStatus = "ready";
          playableQueue.push(outcome.value.asset);
        }
        continue;
      }
      throw outcome.error;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown queue prefetch error.";
      takeUncountedProbeOutcome(queueProbeCache.get(asset.id));
      probeOutcomes.push({ asset, outcome: "failed", error: message, pendingDownload: error instanceof TwitchVodCachePendingError });
      if (!prefetchError && !isWarmOnly(index)) {
        prefetchStatus = "failed";
        prefetchError = message;
      }
    }
  }

  const reprobeIds = new Set(reprobe.map((asset) => asset.id));
  return {
    playableQueue,
    prefetchedAsset,
    prefetchStatus,
    prefetchError,
    probeOutcomes: probeOutcomes.map((probed) => (reprobeIds.has(probed.asset.id) ? { ...probed, reprobe: true } : probed)),
    scannedSourceIds,
    deferredExpensive
  };
}

function buildAssetQueueSubtitle(
  state: AppState,
  asset: AssetRecord,
  scheduleItem: ReturnType<typeof getCurrentScheduleItem> | null,
  emphasizeSchedule = false
): string {
  const sourceName = state.sources.find((source) => source.id === asset.sourceId)?.name || "";
  const parts: string[] = [];

  if (emphasizeSchedule && scheduleItem?.title && scheduleItem.title !== asset.title) {
    parts.push(scheduleItem.title);
  }
  if (sourceName) {
    parts.push(sourceName);
  }
  if (asset.categoryName || scheduleItem?.categoryName) {
    parts.push(asset.categoryName || scheduleItem?.categoryName || "");
  }

  return parts.filter(Boolean).join(" · ");
}

function buildRuntimeQueueItems(args: {
  state: AppState;
  selection: SelectionResult;
  currentScheduleItem: ReturnType<typeof getCurrentScheduleItem> | null;
  playableQueue: AssetRecord[];
}): AppState["playout"]["queueItems"] {
  const items: AppState["playout"]["queueItems"] = [];
  const queueHead = buildQueueHeadForSelection({
    state: args.state,
    selection: args.selection,
    currentScheduleItem: args.currentScheduleItem
  });
  const pushItem = (item: Omit<AppState["playout"]["queueItems"][number], "id" | "position">) => {
    const position = items.length;
    items.push({
      id: `${item.kind}-${item.assetId || "scene"}-${position}`,
      position,
      ...item
    });
  };

  if (args.selection.lifecycleStatus === "reconnecting") {
    pushItem({
      kind: "reconnect",
      assetId: "",
      title: queueHead.title,
      subtitle: queueHead.subtitle,
      scenePreset: queueHead.scenePreset
    });
  } else if (
    (args.selection.reasonCode === "operator_insert" || args.selection.reasonCode === "scheduled_insert") &&
    args.selection.asset
  ) {
    pushItem({
      kind: "insert",
      assetId: args.selection.asset.id,
      title: queueHead.title,
      subtitle: queueHead.subtitle,
      scenePreset: queueHead.scenePreset
    });
  } else if (args.selection.queueKind === "live") {
    pushItem({
      kind: "live",
      assetId: "",
      title: queueHead.title,
      subtitle: queueHead.subtitle,
      scenePreset: queueHead.scenePreset
    });
  } else if (args.selection.lifecycleStatus === "standby" || !args.selection.asset) {
    pushItem({
      kind: "standby",
      assetId: "",
      title: queueHead.title,
      subtitle: queueHead.subtitle,
      scenePreset: queueHead.scenePreset
    });
  } else {
    pushItem({
      kind: "asset",
      assetId: args.selection.asset.id,
      title: queueHead.title,
      subtitle: queueHead.subtitle,
      scenePreset: queueHead.scenePreset
    });
  }

  for (const asset of args.playableQueue.slice(0, 6)) {
    pushItem({
      kind: "asset",
      assetId: asset.id,
      title: buildAssetDisplayTitle(asset),
      subtitle: buildAssetQueueSubtitle(args.state, asset, null),
      scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "asset", {
        insertScenePreset: args.state.overlay.insertScenePreset,
        standbyScenePreset: args.state.overlay.standbyScenePreset,
        reconnectScenePreset: args.state.overlay.reconnectScenePreset
      })
    });
  }

  return items;
}

type SelectionResult = {
  asset: AssetRecord | null;
  queueKind: AppState["playout"]["queueItems"][number]["kind"];
  insertTrigger: "" | "manual" | "pool-interval" | "cuepoint";
  cuepointKey: string;
  cuepointOffsetSeconds: number;
  liveBridgeInputUrl: string;
  liveBridgeInputType: LiveBridgeInputType | "";
  liveBridgeLabel: string;
  reason: string;
  lifecycleStatus: AppState["playout"]["status"];
  reasonCode: AppState["playout"]["selectionReasonCode"];
  fallbackTier: AppState["playout"]["fallbackTier"];
  // The once-more start of an item that failed to open (M94, input-open-retry.ts).
  inputOpenRetry?: boolean;
  // Set on the new block's pick at a dated block's start or end (schedule-takeover.ts), the selection that
  // cuts the item on air.
  scheduleTakeover?: ScheduleTakeover;
  // Set on the item kept on air at such a boundary when the new block has no item to take the air with yet:
  // the cycle records the run before the boundary, so the next cycle tries the takeover again.
  scheduleTakeoverWaiting?: ScheduleTakeover;
  // Set on a pool's pick that continues its interrupted item (M124): where it starts, 0 when it aired too
  // little before the cut. Such a pick does not take the pool's position again (the pool stored it when
  // the item first started).
  resumeStartSeconds?: number;
};

function buildQueueHeadForSelection(args: {
  state: AppState;
  selection: SelectionResult;
  currentScheduleItem: ReturnType<typeof getCurrentScheduleItem> | null;
}) {
  if (args.selection.reasonCode === "manual_next" && args.selection.asset) {
    return {
      title: buildAssetDisplayTitle(args.selection.asset),
      subtitle: `Queued next by operator · ${
        buildAssetQueueSubtitle(args.state, args.selection.asset, args.currentScheduleItem) || "Operator queue request"
      }`,
      scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "asset", {
        insertScenePreset: args.state.overlay.insertScenePreset,
        standbyScenePreset: args.state.overlay.standbyScenePreset,
        reconnectScenePreset: args.state.overlay.reconnectScenePreset
      })
    };
  }

  if ((args.selection.reasonCode === "operator_insert" || args.selection.reasonCode === "scheduled_insert") && args.selection.asset) {
    // A scheduled insert held on air (R11) or started once more (M94) has no trigger of its own; it keeps the
    // line its start wrote, or a cuepoint insert would read "Automatic insert" from its second cycle on.
    const previousHead = args.state.playout.queueItems[0];
    if (
      args.selection.reasonCode === "scheduled_insert" &&
      args.selection.insertTrigger === "" &&
      previousHead?.kind === "insert" &&
      previousHead.assetId === args.selection.asset.id
    ) {
      return {
        title: previousHead.title,
        subtitle: previousHead.subtitle,
        scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "insert", {
          insertScenePreset: args.state.overlay.insertScenePreset,
          standbyScenePreset: args.state.overlay.standbyScenePreset,
          reconnectScenePreset: args.state.overlay.reconnectScenePreset
        })
      };
    }
    return {
      title: buildAssetDisplayTitle(args.selection.asset),
      subtitle: `${
        args.selection.reasonCode === "operator_insert"
          ? "Insert"
          : args.selection.insertTrigger === "cuepoint"
            ? "Cuepoint insert"
            : "Automatic insert"
      } · ${
        buildAssetQueueSubtitle(args.state, args.selection.asset, args.currentScheduleItem) || "Insert requested"
      }`,
      scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "insert", {
        insertScenePreset: args.state.overlay.insertScenePreset,
        standbyScenePreset: args.state.overlay.standbyScenePreset,
        reconnectScenePreset: args.state.overlay.reconnectScenePreset
      })
    };
  }

  if (args.selection.lifecycleStatus === "reconnecting") {
    return {
      title: "Scheduled reconnect",
      subtitle: args.selection.reason,
      scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "reconnect", {
        insertScenePreset: args.state.overlay.insertScenePreset,
        standbyScenePreset: args.state.overlay.standbyScenePreset,
        reconnectScenePreset: args.state.overlay.reconnectScenePreset
      })
    };
  }

  if (args.selection.queueKind === "live") {
    return {
      title: args.selection.liveBridgeLabel || "Live Bridge",
      subtitle: `${args.selection.reason} · ${summarizeLiveBridgeInput(args.selection.liveBridgeInputUrl)}`,
      scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "live", {
        insertScenePreset: args.state.overlay.insertScenePreset,
        standbyScenePreset: args.state.overlay.standbyScenePreset,
        reconnectScenePreset: args.state.overlay.reconnectScenePreset
      })
    };
  }

  if (args.selection.lifecycleStatus === "standby" || !args.selection.asset) {
    return {
      title: args.state.overlay.standbyHeadline || args.state.overlay.headline || "Replay standby",
      subtitle: args.selection.reason,
      scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "standby", {
        insertScenePreset: args.state.overlay.insertScenePreset,
        standbyScenePreset: args.state.overlay.standbyScenePreset,
        reconnectScenePreset: args.state.overlay.reconnectScenePreset
      })
    };
  }

  return {
    title: buildAssetDisplayTitle(args.selection.asset),
    subtitle:
      args.selection.reasonCode === "graceful_handoff"
        ? `Finishing current item · ${buildAssetQueueSubtitle(args.state, args.selection.asset, null) || "Schedule handoff pending"}`
        : buildAssetQueueSubtitle(args.state, args.selection.asset, args.currentScheduleItem, true),
    scenePreset: resolveOverlayScenePresetForQueueKind(args.state.overlay.scenePreset, "asset", {
      insertScenePreset: args.state.overlay.insertScenePreset,
      standbyScenePreset: args.state.overlay.standbyScenePreset,
      reconnectScenePreset: args.state.overlay.reconnectScenePreset
    })
  };
}

// `scheduleNow` is the instant the schedule is read at; a cycle passes one instant to every selection and to
// the run it records (runPlayoutCycle). `setTakeoverAside` selects as if no dated block started or ended now:
// what keeps the item on air while a takeover waits for its pick (decideTakeoverPrepareFailure).
function choosePlaybackCandidate(
  state: AppState,
  scheduleNow: Date = new Date(),
  options: { setTakeoverAside?: boolean } = {}
): SelectionResult {
  const createSelection = (
    overrides: Omit<
      SelectionResult,
      "queueKind" | "insertTrigger" | "cuepointKey" | "cuepointOffsetSeconds" | "liveBridgeInputUrl" | "liveBridgeInputType" | "liveBridgeLabel"
    > &
      Partial<
        Pick<
          SelectionResult,
          "queueKind" | "insertTrigger" | "cuepointKey" | "cuepointOffsetSeconds" | "liveBridgeInputUrl" | "liveBridgeInputType" | "liveBridgeLabel"
        >
      >
  ): SelectionResult => ({
    queueKind: "asset",
    insertTrigger: "",
    cuepointKey: "",
    cuepointOffsetSeconds: 0,
    liveBridgeInputUrl: "",
    liveBridgeInputType: "",
    liveBridgeLabel: "",
    ...overrides
  });
  const skippedAssetId = isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "";
  // The operator's Remove next (M89): held out of every arm like the skip hold, in a field of its own so
  // that a later Skip or chat vote, which move the skip hold, leave it standing.
  const removedNextAssetId = isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "";
  const liveBridgeActive =
    state.playout.liveBridgeInputUrl !== "" &&
    (state.playout.liveBridgeStatus === "pending" || state.playout.liveBridgeStatus === "active");

  if (liveBridgeActive) {
    return createSelection({
      asset: null,
      queueKind: "live",
      liveBridgeInputUrl: state.playout.liveBridgeInputUrl,
      liveBridgeInputType: normalizeLiveBridgeInputType(state.playout.liveBridgeInputType || "rtmp"),
      liveBridgeLabel: state.playout.liveBridgeLabel || "Live Bridge",
      reason:
        state.playout.liveBridgeStatus === "pending"
          ? "Live Bridge takeover is preparing the live input."
          : "Live Bridge is on air. Scheduled playback will resume when the bridge is released.",
      lifecycleStatus: state.playout.liveBridgeStatus === "pending" ? ("recovering" as const) : ("running" as const),
      reasonCode: "live_bridge" as const,
      fallbackTier: "operator" as const
    });
  }

  const activeInsertAsset =
    state.playout.insertAssetId !== ""
      ? state.assets.find(
          (asset) =>
            asset.id === state.playout.insertAssetId &&
            asset.status === "ready" &&
            asset.id !== skippedAssetId &&
            asset.id !== removedNextAssetId
        ) ?? null
      : null;
  const manualNextAsset =
    state.playout.manualNextAssetId !== ""
      ? state.assets.find(
          (asset) =>
            asset.id === state.playout.manualNextAssetId &&
            asset.status === "ready" &&
            asset.includeInProgramming !== false &&
            asset.id !== skippedAssetId &&
            asset.id !== removedNextAssetId
        ) ?? null
      : null;
  // Only a Pin or Fallback that is still running selects as an operator override. There used to be a
  // second arm, "restart requested and a desired asset": the worker writes desiredAssetId = the asset on
  // air at every start and cycle end, so ANY action that set the restart flag re-picked the running item
  // ahead of the insert branch below -- also the item a Skip had just held out. Under the relay that is
  // how a Play now on the DUT (2026-10-01, v2.1.0-rc.1) stopped the archive, showed the slate and dropped
  // the insert unlogged (M74). Restart and Hard reload still restart the running item: the scheduled
  // branches below keep picking it. Not an item under a skip hold either (M78): the arm comes before
  // every other arm, so a Skip during a pin started the pinned item again from 0. Skip ends the override
  // in the same write since M78; this keeps a stale override from restarting the item it raced with.
  // The rule is core resolveOperatorOverrideHold, which the admin applies too and the chat skip vote
  // reaches through resolveOperatorHold (which adds the operator's insert, M79), so what they call
  // "a Pin holds the air" is what this arm selects.
  const overrideHold = resolveOperatorOverrideHold({ ...state.playout, assets: state.assets, nowMs: Date.now() });
  const desiredAsset = overrideHold !== "" ? state.assets.find((asset) => asset.id === state.playout.overrideAssetId) : null;

  if (desiredAsset) {
    return createSelection({
      asset: desiredAsset,
      reason:
        state.playout.overrideMode === "fallback"
          ? `Temporary fallback override selected asset ${desiredAsset.title}.`
          : `Operator override selected asset ${desiredAsset.title}.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: "operator_override" as const,
      fallbackTier: "operator" as const
    });
  }

  // The chat's skip vote pauses while this arm holds an operator insert (M79): core resolveOperatorHold
  // repeats its conditions (after the live and override arms; ready, not skip-held), so keep them in step.
  if (activeInsertAsset && state.playout.insertStatus !== "") {
    return createSelection({
      asset: activeInsertAsset,
      queueKind: "insert",
      insertTrigger: state.playout.selectionReasonCode === "operator_insert" ? "manual" : "",
      reason:
        state.playout.insertStatus === "pending"
          ? `Insert ${activeInsertAsset.title} is queued as the next on-air item.`
          : `Insert ${activeInsertAsset.title} is currently on air.`,
      lifecycleStatus: state.playout.insertStatus === "pending" ? ("recovering" as const) : ("running" as const),
      reasonCode: "operator_insert" as const,
      fallbackTier: "operator" as const
    });
  }

  // An item that failed to open is started once more, ahead of what would follow it (M94, R3 W6;
  // input-open-retry.ts). Before, the pool moved on and the item was lost for this pass of the rotation.
  const retryDecision = decideInputOpenRetry({
    retry: inputOpenRetry,
    runtimeStatus: state.playout.status,
    runtimeCurrentAssetId: state.playout.currentAssetId,
    runtimeReasonCode: state.playout.selectionReasonCode,
    processRunning: isPlayoutProcessRunning(),
    nowMs: Date.now()
  });
  const retryAsset =
    retryDecision
      ? state.assets.find(
          (asset) =>
            asset.id === retryDecision.assetId &&
            asset.status === "ready" &&
            asset.includeInProgramming !== false &&
            asset.id !== skippedAssetId &&
            asset.id !== removedNextAssetId &&
            !automaticItemBlockedPredicate(state)(asset)
        ) ?? null
      : null;
  if (retryAsset && retryDecision) {
    // A continued item that failed to open is started once more at the same position (M124).
    const retryPoint = state.playout.resumePoints.find(
      (point) =>
        point.assetId === retryAsset.id &&
        point.poolId === (currentScheduleItem?.poolId ?? "") &&
        isResumePointValid(point, scheduleNow.getTime()) &&
        !isResumePointExhausted(point)
    );
    const retryResume =
      retryPoint && retryDecision.reasonCode === "scheduled_match"
        ? decideResumeStart({ positionSeconds: retryPoint.positionSeconds, durationSeconds: retryAsset.durationSeconds ?? 0 })
        : null;
    return createSelection({
      asset: retryAsset,
      ...(retryResume?.kind === "resume" ? { resumeStartSeconds: retryResume.startSeconds } : {}),
      // A scheduled insert's retry (R13) is still an insert on air and in the as-run log.
      queueKind: retryDecision.reasonCode === "scheduled_insert" ? "insert" : "asset",
      inputOpenRetry: true,
      reason: `${retryAsset.title} failed to open and is tried once more.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: retryDecision.reasonCode as SelectionResult["reasonCode"],
      fallbackTier: "scheduled" as const
    });
  }

  // An item that failed (nothing running, `failed`) still names the current item until the next start;
  // the Move next and insert checks treat it as an empty slot (M94, R3 W6), or a queued Move next or a due
  // insert let one more item pass first.
  const currentSlotFree = isCurrentItemSlotFree({
    currentAssetId: state.playout.currentAssetId,
    status: state.playout.status,
    processRunning: isPlayoutProcessRunning()
  });

  // A queued next item takes over at a boundary, or at once when the running item was skipped. A plain
  // Restart restarts the running item and leaves the queued one next, as Restart is documented to.
  if (
    manualNextAsset &&
    (currentSlotFree ||
      (state.playout.restartRequestedAt !== "" && state.playout.currentAssetId === skippedAssetId) ||
      state.playout.status === "standby")
  ) {
    return createSelection({
      asset: manualNextAsset,
      reason: `Operator queued ${manualNextAsset.title} as the next on-air item.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: "manual_next" as const,
      fallbackTier: "operator" as const
    });
  }

  const currentScheduleItem = getCurrentScheduleItem(state, scheduleNow);
  const currentPool = currentScheduleItem?.poolId ? state.pools.find((pool) => pool.id === currentScheduleItem.poolId) ?? null : null;
  // The pick of a block without a pool: an item of the block's source.
  const findScheduledSourceAsset = (): AssetRecord | null =>
    selectScheduledSourceAsset(state, currentScheduleItem?.sourceName, skippedAssetId, removedNextAssetId);
  // The same test as the boundary's "nothing on air" (M105): a handle on a child that has already ended no
  // longer keeps its item, or the boundary bridged the fallback for the item this arm still called on air.
  const processRunning = isPlayoutProcessRunning();
  // A dated or one-off block takes the air at its start and gives it back at its end (owner decision 5.1
  // Q1; review finding R7): at that boundary neither arm below keeps the item on air, so the newly current
  // block's pool picks and the switch cuts the item (as-run `switch`). Before, the item finished first and
  // a one-off under a multi-hour archive could pass without airing while Twitch and /channel announced it.
  // The operator arms above (Pin, Fallback, Play now / Insert, Live Bridge) come first and still win.
  const scheduleTakeoverEdge =
    processRunning && !options.setTakeoverAside ? getScheduleTakeover(state, currentScheduleItem, scheduleNow) : null;
  // A pool's interrupted item is continued where it was cut before the pool picks on (M124,
  // resume-interrupted.ts): the pool's position still names it, so without this the pool took the item
  // after it and the rest of the cut item never aired.
  const resumePick = selectPoolResumeItem(state, currentScheduleItem?.poolId ?? "", {
    skippedAssetId,
    removedNextAssetId,
    runningAssetId: processRunning ? playoutAssetId : "",
    nowMs: scheduleNow.getTime()
  });
  // A block without an item of its own to take the air with takes nothing yet (review of M105): the ladder
  // below (global fallback, generic fallback, standby slate) cut the healthy item on air for a fallback,
  // where before M105 the item ran on and a fallback came only after it. The keep-arms hold the item and
  // say the takeover waits (scheduleTakeoverWaiting), so the cycle records the run before the boundary and
  // tries again: a pool whose only source the breaker holds at 20:00 takes the air once it is let go.
  const takeoverPick = scheduleTakeoverEdge
    ? currentScheduleItem?.poolId
      ? resumePick?.asset ?? selectPoolAsset(state, currentScheduleItem.poolId, skippedAssetId, removedNextAssetId)
      : findScheduledSourceAsset()
    : null;
  const scheduleTakeover = takeoverPick ? scheduleTakeoverEdge : null;
  const waitingTakeover = scheduleTakeoverEdge && !takeoverPick ? scheduleTakeoverEdge : null;
  const holdingForTakeover = (selection: SelectionResult): SelectionResult =>
    waitingTakeover ? { ...selection, scheduleTakeoverWaiting: waitingTakeover } : selection;
  // A Move next (or Replay previous) item plays to its end like a scheduled item. Its manual_next start
  // clears the queued id, so from the next cycle on nothing else holds it: an item from outside the
  // running pool's sources was cut after one cycle for the pool's next pick. Replay previous, which has
  // an item since M74 (an insert that gave way to the pool, for one), reaches that case every time.
  const runningScheduledAsset =
    !scheduleTakeover &&
    processRunning &&
    state.playout.currentAssetId !== "" &&
    (state.playout.selectionReasonCode === "scheduled_match" ||
      state.playout.selectionReasonCode === "graceful_handoff" ||
      state.playout.selectionReasonCode === "manual_next")
      ? state.assets.find(
          (asset) =>
            asset.id === state.playout.currentAssetId &&
            asset.status === "ready" &&
            asset.id !== skippedAssetId &&
            asset.id !== removedNextAssetId
        ) ?? null
      : null;
  const isInsertBlocked = automaticItemBlockedPredicate(state);
  const autoInsertAsset =
    currentPool &&
    currentSlotFree &&
    currentPool.insertAssetId &&
    currentPool.insertEveryItems > 0 &&
    currentPool.itemsSinceInsert >= currentPool.insertEveryItems
      ? state.assets.find(
          (asset) =>
            asset.id === currentPool.insertAssetId &&
            asset.status === "ready" &&
            asset.includeInProgramming !== false &&
            asset.id !== skippedAssetId &&
            asset.id !== removedNextAssetId &&
            !isInsertBlocked(asset)
        ) ?? null
      : null;
  const cuepointInsertPlan = getCuepointInsertPlan({
    state,
    currentScheduleItem,
    skippedAssetId,
    removedNextAssetId,
    isAssetBlocked: isInsertBlocked
  });

  // A scheduled insert on air plays to its end (review finding R11): nothing else holds it once the cycle
  // that started it has used up its cuepoint or the pool's counter, and an item from outside the pool's
  // sources was cut at the next cycle for the pool's pick (scheduled-insert.ts). No trigger, so nothing is
  // used up again.
  const runningScheduledInsert = keepsRunningScheduledInsert({
    processRunning,
    scheduleTakeover: Boolean(scheduleTakeover),
    runtimeReasonCode: state.playout.selectionReasonCode,
    runtimeCurrentAssetId: state.playout.currentAssetId,
    runningAssetId: playoutAssetId,
    heldOutAssetIds: [skippedAssetId, removedNextAssetId].filter(Boolean)
  })
    ? state.assets.find((asset) => asset.id === state.playout.currentAssetId && asset.status === "ready") ?? null
    : null;
  if (runningScheduledInsert) {
    return holdingForTakeover(
      createSelection({
        asset: runningScheduledInsert,
        queueKind: "insert",
        reason: `Scheduled insert ${runningScheduledInsert.title} plays to its end.`,
        lifecycleStatus: "running" as const,
        reasonCode: "scheduled_insert" as const,
        fallbackTier: "scheduled" as const
      })
    );
  }

  if (cuepointInsertPlan && currentSlotFree) {
    return createSelection({
      asset: cuepointInsertPlan.asset,
      queueKind: "insert",
      insertTrigger: "cuepoint",
      cuepointKey: cuepointInsertPlan.cuepointKey,
      cuepointOffsetSeconds: cuepointInsertPlan.offsetSeconds,
      reason: `Cuepoint ${formatCuepointOffsetLabel(cuepointInsertPlan.offsetSeconds)} in ${cuepointInsertPlan.blockTitle} queued ${cuepointInsertPlan.asset.title}.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: "scheduled_insert" as const,
      fallbackTier: "scheduled" as const
    });
  }

  if (autoInsertAsset) {
    return createSelection({
      asset: autoInsertAsset,
      queueKind: "insert",
      insertTrigger: "pool-interval",
      reason: `Pool ${currentPool?.name || "schedule"} queued automatic insert ${autoInsertAsset.title}.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: "scheduled_insert" as const,
      fallbackTier: "scheduled" as const
    });
  }

  // An item a Play now or Insert put on air runs on only while the insert holds it (the insert branch
  // above). Once Resume cancels it, the pool takes back over with its own pick instead of keeping the
  // operator's item because it happens to come from one of the pool's sources (M74); when that pick is
  // the insert's item itself, it runs on (runningAssetTargetMatches). Before M74 the reconnect slate that
  // every Resume put on air hid this: the item was already off air when the pool chose. A pin is not
  // treated so: a pinned pool item whose pin runs out (or, with the relay, is resumed) plays on to its
  // end as the pool's item, as it did before M74.
  const runningOperatorItem = state.playout.selectionReasonCode === "operator_insert";
  const currentPoolAsset =
    !scheduleTakeover && processRunning && !runningOperatorItem && currentScheduleItem?.poolId && state.playout.currentAssetId
      ? state.assets.find(
          (asset) =>
            asset.id === state.playout.currentAssetId &&
            asset.status === "ready" &&
            asset.id !== skippedAssetId &&
            asset.id !== removedNextAssetId &&
            currentPool?.sourceIds.includes(asset.sourceId)
        ) ?? null
      : null;

  if (runningScheduledAsset && (!currentPool || !currentPool.sourceIds.includes(runningScheduledAsset.sourceId))) {
    return holdingForTakeover(
      createSelection({
        asset: runningScheduledAsset,
        reason: `Current on-air asset ${runningScheduledAsset.title} will finish before the next scheduled block takes over.`,
        lifecycleStatus: "running" as const,
        reasonCode: "graceful_handoff" as const,
        fallbackTier: "scheduled" as const
      })
    );
  }

  const preferredAsset =
    takeoverPick ??
    (currentScheduleItem?.poolId
      ? currentPoolAsset ?? resumePick?.asset ?? selectPoolAsset(state, currentScheduleItem.poolId, skippedAssetId, removedNextAssetId)
      : findScheduledSourceAsset());
  // The pick continues the cut item only when it is that item and not the one already on air.
  const resumeStart =
    resumePick && preferredAsset?.id === resumePick.asset.id && preferredAsset.id !== currentPoolAsset?.id ? resumePick : null;

  if (preferredAsset) {
    // While a takeover waits for a pick, the only item here is the one the pool keeps on air.
    return holdingForTakeover(
      createSelection({
        asset: preferredAsset,
        reason: resumeStart
          ? `Scheduled block ${currentScheduleItem?.title ?? ""} continues ${preferredAsset.title} at ${formatResumeOffsetLabel(resumeStart.startSeconds)}.`
          : currentScheduleItem
            ? `Scheduled block ${currentScheduleItem.title} is mapped to asset ${preferredAsset.title}.`
            : `Selected asset ${preferredAsset.title}.`,
        lifecycleStatus: "running" as const,
        reasonCode: "scheduled_match" as const,
        fallbackTier: "scheduled" as const,
        ...(scheduleTakeover ? { scheduleTakeover } : {}),
        ...(resumeStart ? { resumeStartSeconds: resumeStart.startSeconds } : {})
      })
    );
  }

  const globalFallback = [...state.assets]
    .filter(
      (asset) =>
        asset.status === "ready" &&
        asset.isGlobalFallback &&
        asset.includeInProgramming !== false &&
        !isAssetBlockedForAutomaticSelection(asset)
    )
    .filter((asset) => asset.id !== skippedAssetId && asset.id !== removedNextAssetId)
    .sort((left, right) => left.fallbackPriority - right.fallbackPriority)[0];

  if (globalFallback) {
    return createSelection({
      asset: globalFallback,
      reason: `Global fallback asset ${globalFallback.title} is selected.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: "global_fallback" as const,
      fallbackTier: "global-fallback" as const
    });
  }

  // Not from a source the breaker holds (M75 review). The hold keeps the source's items out of the
  // queue, so their quarantine counters stop: in the SABR case the breaker opens after three of the 11
  // items and the other eight are never quarantined, and this tier, on a channel without a global
  // fallback asset, would pick them to fail inline on every cycle.
  const heldSourceIds = new Set(poolSourceGate(state).heldSourceIds);
  const anyReadyAsset = [...state.assets]
    .filter((asset) => asset.status === "ready" && asset.includeInProgramming !== false && !isAssetBlockedForAutomaticSelection(asset))
    .filter((asset) => asset.id !== skippedAssetId && !heldSourceIds.has(asset.sourceId))
    .filter((asset) => asset.id !== removedNextAssetId)
    .sort((left, right) => left.fallbackPriority - right.fallbackPriority)[0];

  if (anyReadyAsset) {
    return createSelection({
      asset: anyReadyAsset,
      reason: `Fallback asset ${anyReadyAsset.title} is selected.`,
      lifecycleStatus: "recovering" as const,
      reasonCode: "generic_fallback" as const,
      fallbackTier: "generic-fallback" as const
    });
  }

  return createSelection({
    asset: null,
    queueKind: "standby",
    reason: "The playout engine could not find a ready asset to put on air.",
    lifecycleStatus: "failed" as const,
    reasonCode: "no_asset" as const,
    fallbackTier: "none" as const
  });
}

// The dated run whose waiting takeover was logged last (runPlayoutCycle), so the wait is logged once.
let loggedWaitingTakeoverRunKey = "";

/** Processes the stop deadline gave up on; their late exit is ignored (process-exit-guard.ts). */
const abandonedPlayoutProcesses = new WeakSet<ChildProcess>();

async function stopPlayoutProcess(reason = ""): Promise<void> {
  plannedStopReason = reason;
  const currentProcess = playoutProcess;
  stopSceneRendererLoop();
  // The crawl belonged to the ffmpeg that is going away. No consumer can read it between here and
  // the next start, which reassigns it — but leaving a dead process's geometry lying in a module
  // variable is how the next reader gets it wrong.
  activeTickerCrawl = null;

  // A child that has already ended is gone as well: waiting for its 'exit' (which has happened, or for a
  // failed spawn never comes) only ran into the 20 s deadline below with nothing on air (M105).
  const alreadyExited = currentProcess !== null && hasChildExited(currentProcess);
  if (alreadyExited) {
    logRuntimeEvent("playout.stop.already_exited", { reason, pid: currentProcess?.pid ?? 0 });
  }
  if (!currentProcess || currentProcess.killed || alreadyExited) {
    playoutProcess = null;
    playoutAssetId = "";
    playoutDestinationId = "";
    playoutDestinationIds = [];
    playoutRuntimeTargets = [];
    playoutTargetKind = "";
    playoutResolvedInput = "";
    playoutResolvedAudioInput = "";
    playoutFormatId = "";
    playoutFormatCandidateId = "";
    playoutFormatAttributable = false;
    playoutLastStderrSample = "";
    playoutLiveBridgeInputUrl = "";
    playoutLiveBridgeInputType = "";
    // No exit handler will run for this path, so nothing would ever clear the reason we just set.
    // Leaving it set makes the next genuine crash look like an operator-planned stop.
    plannedStopReason = "";
    asRunStopIntent = "";
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finalize = () => {
      // Reachable from both the exit handler and the stop deadline; the second call must not
      // clear state that a newly started process already owns.
      if (settled) {
        return;
      }
      settled = true;

      if (playoutProcess === currentProcess) {
        playoutProcess = null;
        playoutAssetId = "";
        playoutDestinationId = "";
        playoutDestinationIds = [];
        playoutRuntimeTargets = [];
        playoutTargetKind = "";
        playoutResolvedInput = "";
        playoutResolvedAudioInput = "";
        playoutFormatId = "";
        playoutFormatCandidateId = "";
        playoutFormatAttributable = false;
        playoutLastStderrSample = "";
        playoutLiveBridgeInputUrl = "";
        playoutLiveBridgeInputType = "";
      }
      resolve();
    };

    currentProcess.once("exit", finalize);
    try {
      currentProcess.kill("SIGTERM");
    } catch {
      // Process may have raced to exit between the exitCode check and the signal.
    }

    // `killed` is set the moment SIGTERM is *delivered*, not when the child actually exits, so the
    // previous `&& !currentProcess.killed` guard made this escalation unreachable: an ffmpeg stuck
    // in a blocking read on a dead remote input or a blocking write to a stalled RTMP socket never
    // got SIGKILL, and the await below never resolved.
    const escalation = setTimeout(() => {
      if (currentProcess.exitCode === null) {
        try {
          currentProcess.kill("SIGKILL");
        } catch {
          // Already exited between the check and the signal.
        }
      }
    }, 5_000);

    // A child that ignores even SIGKILL (uninterruptible I/O) must not wedge the reconciliation
    // cycle until the stall guard restarts the whole container.
    const deadline = setTimeout(() => {
      logRuntimeEvent("playout.stop.deadline_exceeded", {
        reason,
        pid: currentProcess.pid ?? 0
      });
      abandonedPlayoutProcesses.add(currentProcess);
      // Its late exit is ignored now (M95), so the reason and intent set for this stop are cleared here,
      // where that exit used to clear them; left set, the replacement's first crash would read as planned.
      if (playoutProcess === currentProcess) {
        plannedStopReason = "";
        asRunStopIntent = "";
      }
      finalize();
    }, PLAYOUT_STOP_DEADLINE_MS);

    currentProcess.once("exit", () => {
      clearTimeout(escalation);
      clearTimeout(deadline);
    });
  });
}

async function stopUplinkProcess(entry: UplinkProcessRuntime, reason = ""): Promise<void> {
  entry.plannedStopReason = reason;

  if (!entry.process || entry.process.exitCode !== null) {
    uplinkProcesses = uplinkProcesses.filter((candidate) => candidate !== entry);
    entry.plannedStopReason = "";
    return;
  }

  const strategy = selectUplinkStopStrategy(reason);

  await new Promise<void>((resolve) => {
    const finalize = () => {
      uplinkProcesses = uplinkProcesses.filter((candidate) => candidate !== entry);
      resolve();
    };

    entry.process.once("exit", finalize);
    try {
      entry.process.kill(strategy.initialSignal);
    } catch {
      // Process may have raced to exit between the exitCode check and kill.
    }

    if (strategy.escalateToSigkillAfterMs > 0) {
      setTimeout(() => {
        if (entry.process.exitCode === null) {
          try {
            entry.process.kill("SIGKILL");
          } catch {
            // Already exited between the check and the signal.
          }
        }
      }, strategy.escalateToSigkillAfterMs);
    }
  });
}

async function stopAllUplinkProcesses(reason = ""): Promise<void> {
  const running = [...getRunningUplinkProcesses()];
  for (const entry of running) {
    await stopUplinkProcess(entry, reason);
  }
}

function getDesiredTargetKind(selection: SelectionResult): "asset" | "insert" | "standby" | "reconnect" | "live" {
  if (selection.queueKind === "live") {
    return "live";
  }
  if (selection.reasonCode === "operator_insert" || selection.reasonCode === "scheduled_insert") {
    return "insert";
  }
  if (selection.asset) {
    return "asset";
  }
  return selection.lifecycleStatus === "reconnecting" ? "reconnect" : "standby";
}

function isMatchingRunningSelection(selection: SelectionResult): boolean {
  if (!playoutProcess || playoutProcess.killed) {
    return false;
  }

  const desiredKind = getDesiredTargetKind(selection);
  if (desiredKind === "asset" || desiredKind === "insert") {
    const desiredAsset = selection.asset;
    if (!desiredAsset) {
      return false;
    }
    return runningAssetTargetMatches({
      desiredKind,
      desiredAssetId: desiredAsset.id,
      runningKind: playoutTargetKind,
      runningAssetId: playoutAssetId
    });
  }

  if (desiredKind === "live") {
    return (
      playoutTargetKind === "live" &&
      playoutLiveBridgeInputUrl === selection.liveBridgeInputUrl &&
      playoutLiveBridgeInputType === selection.liveBridgeInputType
    );
  }

  return playoutTargetKind === "standby" || playoutTargetKind === "reconnect";
}

function isMatchingRunningTarget(args: {
  selection: SelectionResult;
  destinationIds: string[];
}): boolean {
  const currentIds = [...playoutDestinationIds].sort();
  const desiredIds = [...args.destinationIds].sort();
  if (currentIds.length !== desiredIds.length || currentIds.some((value, index) => value !== desiredIds[index])) {
    return false;
  }
  return isMatchingRunningSelection(args.selection);
}

function shouldStageRecoveredDestination(destination: StreamDestinationRecord, streamTarget: string | null): boolean {
  return (
    Boolean(playoutProcess && !playoutProcess.killed) &&
    playoutDestinationIds.length > 0 &&
    !playoutDestinationIds.includes(destination.id) &&
    Boolean(streamTarget) &&
    !isDestinationCoolingDown(destination) &&
    destination.lastFailureAt !== "" &&
    (destination.status === "error" || destination.status === "recovering")
  );
}

async function promoteRecoveringDestinations(reason: "manual" | "transition"): Promise<number> {
  const state = await readAppState();
  const recoveringDestinations = state.destinations.filter((destination) => destination.status === "recovering");
  if (recoveringDestinations.length === 0) {
    return 0;
  }

  const now = new Date().toISOString();
  for (const destination of recoveringDestinations) {
    await updateDestinationStatusRecord({
      id: destination.id,
      status: "ready",
      lastValidatedAt: now,
      notes:
        reason === "manual"
          ? `${destination.role === "backup" ? "Backup" : "Primary"} destination is rejoining immediately after an operator recovery request.`
          : `${destination.role === "backup" ? "Backup" : "Primary"} destination is rejoining on a natural transition after the recovery hold expired.`
    });
    await resolveIncident(
      `playout.destination.${destination.id}.failed`,
      reason === "manual"
        ? "Operator requested immediate output recovery."
        : "Destination recovered and will rejoin on the next natural transition."
    );
  }

  logRuntimeEvent("destination.recovery.promoted", {
    reason,
    destinationIds: recoveringDestinations.map((destination) => destination.id)
  });
  return recoveringDestinations.length;
}

// Audio-presence probe results, keyed by a caller-chosen string. A dedicated cache rather than a
// field on queueProbeCache: the resolution probe overwrites its entry wholesale on every re-resolve,
// which would silently wipe an audio verdict carried on the same record. The programme input caches
// by asset id (a stable input); the live SOURCE never caches (see probeInputHasAudio's caller).
type AudioProbeEntry = { checkedAt: number; hasAudio: boolean };
const audioProbeCache = new Map<string, AudioProbeEntry>();

/**
 * Whether an input carries an audio stream, bounded (M57 stage 2, Etappe D). Never a start blockade:
 * any probe failure or timeout resolves to "no audio", which downgrades the attach to video-only
 * rather than holding the channel. The timeout is clamped to the cycle-await ceiling so a slow remote
 * probe cannot eat the reconciliation budget; RTSP inputs are pinned to TCP like every other read.
 * A cacheKey caches the verdict (stable programme inputs); omit it for the live source, whose audio
 * can change between attaches — a stale "has audio" would reintroduce the graph-init crash it exists
 * to prevent, so the source is probed fresh every time.
 */
async function probeInputHasAudio(input: string, options: { cacheKey?: string } = {}): Promise<boolean> {
  const cacheKey = options.cacheKey ?? "";
  const cached = cacheKey ? audioProbeCache.get(cacheKey) : null;
  if (cached && Date.now() - cached.checkedAt < NEXT_ASSET_PROBE_READY_TTL_MS) {
    return cached.hasAudio;
  }

  const { effectiveMs } = clampToCycleAwaitCeiling(4_000, process.env);
  const transport = input.startsWith("rtsp://") || input.startsWith("rtsps://") ? ["-rtsp_transport", "tcp"] : [];
  let hasAudio = false;
  try {
    const output = await execFileText(
      process.env.FFPROBE_BIN || "ffprobe",
      ["-v", "error", ...transport, "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", input],
      { timeoutMs: effectiveMs, killProcessGroup: true, maxBufferBytes: 256 * 1024 }
    );
    hasAudio = output.split("\n").some((line) => line.trim() !== "");
  } catch (error) {
    logRuntimeEvent("playout.source-live.audio_probe_failed", {
      probe: cacheKey || "source",
      error: error instanceof Error ? error.message : String(error)
    });
    hasAudio = false;
  }

  if (cacheKey) {
    audioProbeCache.set(cacheKey, { checkedAt: Date.now(), hasAudio });
  }
  return hasAudio;
}

/**
 * Turns a decided attach into the concrete PiP command config: the RTSP input args, the pixel box
 * (computed against the renderer's own viewport, so the live window lands exactly where the skipped
 * snapshot panel would have), and the audio branch. The audio branch is gated by decideLiveSourceAudio
 * on the programme having a KNOWN finite duration (else the feed-audio watchdog must stay the net) and
 * only ever references the source audio after PROBING it (the relay's advisory track flag alone would
 * risk a graph-init crash on a lying or racing publisher). Otherwise video-only, never blocked.
 */
async function buildLiveSourceCommandConfig(args: {
  attach: ResolvedLiveSourceAttach;
  outputSettings: WorkerStreamOutputSettings;
  audioLane: ResolvedAudioLane | null;
  programInput: string;
  // The programme's sound is a separate input (YouTube pair). The PiP audio mix reads [0:a], which a
  // video-only programme input does not have, so such a start attaches the PiP video-only.
  programAudioSeparate: boolean;
  assetId: string;
  programDurationSeconds: number;
}): Promise<LiveSourceCommandConfig> {
  const viewport = getSceneRendererViewport(process.env, args.outputSettings);
  const box = resolveSourceLayerPixelBox(args.attach.placement, viewport);

  let audio: SourceLivePipAudio | null = null;
  const programKnownDuration = Number.isFinite(args.programDurationSeconds) && args.programDurationSeconds > 0;
  // Probe only on the path that could actually mix: known-duration programme AND the relay's advisory
  // flag hinting at audio (skips the RTSP open when there is plainly none). The source probe is the
  // authority — never the advisory flag — so a relay that reports audio the pull cannot deliver falls
  // back to video-only here instead of crashing ffmpeg into the breaker.
  if (
    programKnownDuration &&
    !args.programAudioSeparate &&
    args.attach.hasAudioTrack &&
    (await probeInputHasAudio(args.attach.readUrl))
  ) {
    const programAudioConfirmed = args.audioLane
      ? true
      : await probeInputHasAudio(args.programInput, { cacheKey: args.assetId });
    audio = decideLiveSourceAudio({
      programDurationSeconds: args.programDurationSeconds,
      sourceAudioConfirmed: true,
      hasAudioLane: Boolean(args.audioLane),
      laneVolumePercent: args.audioLane?.volumePercent ?? 0,
      programAudioConfirmed,
      sourceGainPercent: args.attach.gainPercent
    });
  }

  return { inputArgs: buildSourceLivePipInputArgs(args.attach.readUrl), box, audio };
}

async function startOrSwitchPlayout(args: {
  asset: AssetRecord | null;
  // The programme as resolved by the cycle; null lets this function use the probe cache or resolve.
  resolvedAssetMedia?: ResolvedPlayableMedia | null;
  liveBridge:
    | {
        inputUrl: string;
        inputType: LiveBridgeInputType;
        label: string;
      }
    | null;
  audioLane: ResolvedAudioLane | null;
  /**
   * A pushed source to attach as a live PiP input this start, or null to leave the source on the
   * stage-1 snapshot panel. Non-null only at natural playout boundaries with the feature on, the
   * layer present, the source publishing and the breaker closed — the decision is made by the
   * caller (resolveLiveSourceAttach); this function turns it into ffmpeg inputs.
   */
  liveSource: ResolvedLiveSourceAttach | null;
  destinations: StreamDestinationRecord[];
  outputTarget: ReturnType<typeof buildFfmpegOutputTarget>;
  updateDestinations?: boolean;
  lifecycleStatus: AppState["playout"]["status"];
  reason: string;
  reasonCode: AppState["playout"]["selectionReasonCode"];
  fallbackTier: AppState["playout"]["fallbackTier"];
  overlayEnabled: boolean;
  outputSettings: OutputSettingsRecord;
  /** Managed config from the caller's state read; the encoder settings resolve through it. */
  managedConfig: AppState["managedConfig"] | null;
  runtimeTargets: DestinationRuntimeTarget[];
  /**
   * What the start's as-run row needs beyond the arguments above (M76): where it sits in the schedule
   * (asRunScheduleContextOf decides it), its queue kind, and the override mode that tells a Fallback
   * from a Pin.
   */
  asRun: { blockId: string; poolId: string; queueKind: string; overrideMode: string };
  /**
   * The restart flag and pending action the cycle read and acts on with this start (M89): the start
   * clears those, never a newer request the admin wrote while the cycle ran (decideCycleEndRestartFlag).
   */
  consumed: { restartRequestedAt: string } & PendingActionFields;
  /**
   * A pool's own pick (M124): its pool, so the run keeps a resume point, and where it starts. `resumed` is
   * set when the pick continues an interrupted item (from `startSeconds`, 0 when it aired too little
   * before). Null for everything that is not the pool's pick.
   */
  resume?: { poolId: string; startSeconds: number; resumed: boolean } | null;
}): Promise<void> {
  const switching = playoutProcess && !playoutProcess.killed;
  if (switching) {
    await stopPlayoutProcess("switch");
  }

  const leadDestination = args.destinations[0] ?? null;
  if (!leadDestination) {
    throw new Error("Cannot start playout without at least one resolved destination.");
  }

  const ffmpegBinary = process.env.FFMPEG_BIN || "ffmpeg";
  const cachedProbe = args.asset ? getFreshProbeCache(args.asset.id) : null;
  const cachedMedia = cachedProbe?.status === "ready" && cachedProbe.resolvedInput ? mediaFromProbe(cachedProbe) : null;
  const outputSettings = getWorkerStreamOutputSettings(process.env, args.outputSettings);
  // Set the renderer skip BEFORE the initial frame is drawn, so a live attach's very first frame
  // already omits the snapshot panel instead of flashing it over the live video. Only the asset
  // path (no liveBridge) can carry a PiP; overlay must be on for any scene panel to exist at all.
  const intendLiveAttach = Boolean(args.liveSource) && Boolean(args.asset) && !args.liveBridge && args.overlayEnabled;
  playoutLiveSourceAttached = intendLiveAttach;
  if (args.overlayEnabled) {
    await ensureScenePayload(args.asset ?? null);
  }
  // Before the first frame, because the first frame has to already draw the band empty: putting
  // the renderer into crawl mode afterwards would flash one motionless copy of the line.
  activeTickerCrawl = args.overlayEnabled ? await prepareTickerCrawl(outputSettings) : null;
  const initialSceneFrame = args.overlayEnabled ? await prepareSceneRendererFrame(outputSettings) : null;
  const overlayMode: OnAirOverlayMode = resolveOnAirOverlayMode({
    overlayEnabled: args.overlayEnabled,
    sceneFrameRendered: Boolean(initialSceneFrame)
  });
  // Text mode has no scene and therefore no band; a crawl left standing here would only put the
  // renderer into a mode nothing is drawing.
  if (overlayMode !== "scene") {
    activeTickerCrawl = null;
  }
  let resolvedAudioLaneInput = "";

  if (args.audioLane) {
    try {
      resolvedAudioLaneInput = await resolveAudioLaneInput(args.audioLane.asset.path);
      await resolveIncident("playout.audio-lane.failed", "Audio lane input resolved successfully.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown audio lane resolution error.";
      logRuntimeEvent("playout.audio-lane.fallback", {
        poolId: args.audioLane.poolId,
        assetId: args.audioLane.asset.id,
        error: message
      });
      await upsertIncident({
        scope: "playout",
        severity: "warning",
        title: "Audio lane fell back to program audio",
        message,
        fingerprint: "playout.audio-lane.failed"
      });
    }
  }

  if (isProgramFeedMode()) {
    await ensureProgramFeedDirectory();
  }

  // The pair is chosen as a unit: the cycle's resolve, else the cached probe, else a fresh resolve.
  const programMedia: ResolvedPlayableMedia = args.liveBridge
    ? unresolvedMedia(args.liveBridge.inputUrl)
    : args.asset
      ? args.resolvedAssetMedia?.input
        ? args.resolvedAssetMedia
        : cachedMedia ?? (await resolveAssetPlaybackInput(args.asset)).media
      : unresolvedMedia("");
  const resolvedProgramInput = programMedia.input;
  // An audio lane replaces the programme's sound, so a pair's audio track is not opened next to one.
  const resolvedProgramAudioInput = resolvedAudioLaneInput && args.audioLane ? "" : programMedia.audioInput;
  // Continue an interrupted item at its position (M124): only from a file on disk. An item whose archive
  // has left the cache since the cut (it now resolves remotely) starts from the beginning, logged.
  const wantedStartSeconds = args.asset && !args.liveBridge ? Math.max(0, Math.floor(args.resume?.startSeconds ?? 0)) : 0;
  const startOffsetSeconds =
    wantedStartSeconds > 0 && isSeekableInput({ input: resolvedProgramInput, audioInput: resolvedProgramAudioInput })
      ? wantedStartSeconds
      : 0;
  if (wantedStartSeconds > 0 && startOffsetSeconds === 0) {
    logRuntimeEvent("playout.resume.not_seekable", {
      assetId: args.asset?.id ?? "",
      wantedStartSeconds,
      input: summarizePlaybackInput(resolvedProgramInput)
    });
  }
  const encoder = resolveEncoderQualitySettings(args.managedConfig, process.env);
  // Resolve the PiP config only when we will actually build it: asset path, scene mode, attach
  // decided. buildLiveSourceCommandConfig may run a bounded ffprobe for programme audio, so it is
  // awaited here, off the reconciliation loop's own timing (this start is already asynchronous).
  const liveSourceConfig =
    args.liveSource && args.asset && !args.liveBridge && overlayMode === "scene"
      ? await buildLiveSourceCommandConfig({
          attach: args.liveSource,
          outputSettings,
          audioLane: resolvedAudioLaneInput && args.audioLane ? args.audioLane : null,
          programInput: resolvedProgramInput,
          programAudioSeparate: Boolean(resolvedProgramAudioInput),
          assetId: args.asset.id,
          // What is left of the programme from where this start begins.
          programDurationSeconds: Math.max(0, (args.asset.durationSeconds ?? 0) - startOffsetSeconds)
        })
      : null;
  playoutLiveSourceInputActive = Boolean(liveSourceConfig);
  // The only place that may tell the studio a source is live (M57 stage 2, Etappe E). Everything
  // upstream of here is an intention: the decision, the resolved URL, even a non-null liveSource on
  // this call — a start that turned out to be a live bridge or fell back to text mode takes no PiP
  // input at all. `playoutLiveSourceInputActive` is the fact, and it is what gets reported.
  recordSourceLiveState(
    buildStartedSourceLiveStateWrite({
      intendedSourceId: args.liveSource?.sourceId ?? "",
      inputActive: playoutLiveSourceInputActive
    })
  );
  const command = args.liveBridge
    ? getLiveBridgeFfmpegCommand(
        args.liveBridge.inputUrl,
        args.outputTarget,
        overlayMode,
        outputSettings,
        encoder,
        activeTickerCrawl
      )
    : args.asset
      ? getFfmpegCommand(
          resolvedProgramInput,
          args.outputTarget,
          overlayMode,
          resolvedAudioLaneInput && args.audioLane
            ? {
                input: resolvedAudioLaneInput,
                volumePercent: args.audioLane.volumePercent
              }
            : null,
          outputSettings,
          encoder,
          liveSourceConfig,
          activeTickerCrawl,
          resolvedProgramAudioInput,
          startOffsetSeconds
        )
      : getStandbyFfmpegCommand(args.outputTarget, overlayMode, outputSettings, encoder, activeTickerCrawl);
  if (liveSourceConfig) {
    logRuntimeEvent("playout.source-live.attached", {
      source: args.liveSource?.sourceId ?? "",
      audio: liveSourceConfig.audio ? "mixed" : "video-only"
    });
  }
  const child = spawn(ffmpegBinary, command, {
    stdio: ["ignore", "pipe", "pipe", "pipe"]
  });

  // Without an 'error' listener, EventEmitter rethrows a spawn failure (missing ffmpeg binary,
  // EAGAIN under process pressure, EACCES) as an uncaught exception that the try/catch around the
  // caller cannot see, because it is emitted asynchronously.
  child.on("error", (error) => {
    logRuntimeEvent("playout.process.spawn_failed", {
      binary: ffmpegBinary,
      error: error instanceof Error ? error.message : String(error)
    });
  });

  playoutProcess = child;
  playoutProcessStartedAtMs = Date.now();
  // This start's own write describes the air from now on; an older exit write still kept must not undo it.
  failedPlayoutExitWrite.supersede();
  playoutStartOffsetSeconds = startOffsetSeconds;
  playoutAssetId = args.asset?.id ?? "";
  playoutDestinationId = leadDestination.id;
  playoutDestinationIds = args.destinations.map((destination) => destination.id);
  playoutRuntimeTargets = args.runtimeTargets;
  playoutTargetKind = args.liveBridge
    ? "live"
    : args.asset
      ? args.reasonCode === "operator_insert" || args.reasonCode === "scheduled_insert"
        ? "insert"
        : "asset"
      : args.lifecycleStatus === "reconnecting"
        ? "reconnect"
        : "standby";
  playoutResolvedInput = resolvedProgramInput;
  playoutResolvedAudioInput = resolvedProgramAudioInput;
  playoutFormatId = programMedia.formatId;
  playoutFormatCandidateId = programMedia.candidateId;
  playoutFormatAttributable = !(resolvedAudioLaneInput && args.audioLane) && !liveSourceConfig;
  playoutLastStderrSample = "";
  playoutLiveBridgeInputUrl = args.liveBridge?.inputUrl ?? "";
  playoutLiveBridgeInputType = args.liveBridge?.inputType ?? "";
  playoutResumeRun = resumeRunOf({
    targetKind: playoutTargetKind,
    reasonCode: args.reasonCode,
    poolId: args.resume?.poolId ?? "",
    assetId: playoutAssetId,
    input: resolvedProgramInput,
    audioInput: resolvedProgramAudioInput,
    startOffsetSeconds,
    resumed: Boolean(args.resume?.resumed),
    startedAtMs: playoutProcessStartedAtMs
  });
  // A start that continues a point counts against it at once (a container that dies with it writes no
  // checkpoint). One that cannot continue it (not a file on disk any more) gives the point up: the item
  // starts from 0 this once, and is not started from 0 again at every later cut.
  const startResumeRun = playoutResumeRun;
  const startDropsResumeAssetId = args.resume?.resumed && args.asset && !startResumeRun ? args.asset.id : "";
  if (args.resume?.resumed && args.asset) {
    logRuntimeEvent("playout.resume.start", {
      assetId: args.asset.id,
      poolId: args.resume.poolId,
      startOffsetSeconds,
      startOffset: formatResumeOffsetLabel(startOffsetSeconds)
    });
  }

  logRuntimeEvent("playout.process.start", {
    destinationIds: playoutDestinationIds,
    targetKind: playoutTargetKind,
    assetId: args.asset?.id ?? "",
    input: summarizePlaybackInput(playoutResolvedInput),
    audioInput: summarizePlaybackInput(playoutResolvedAudioInput),
    formatId: playoutFormatId,
    formatCandidate: playoutFormatCandidateId,
    liveInputType: args.liveBridge?.inputType ?? "",
    audioLaneAssetId: args.audioLane?.asset.id ?? "",
    reasonCode: args.reasonCode,
    lifecycleStatus: args.lifecycleStatus,
    startOffsetSeconds
  });
  // The as-run row of this run (M76), queued and not awaited: the switch is not held up by its history.
  // Every start comes through here (programme, insert, fallback bridge, slate, live bridge), and the
  // exit handler below completes exactly this row, from the same start instant ranForMs measures from.
  const asRunStartedAtMs = playoutProcessStartedAtMs;
  const asRunId = asRunLog.start(() =>
    buildAsRunStartRecord({
      id: `asrun_${randomUUID()}`,
      startedAtMs: asRunStartedAtMs,
      targetKind: asRunTargetKindOf({
        hasAsset: Boolean(args.asset),
        liveBridge: Boolean(args.liveBridge),
        reasonCode: args.reasonCode,
        fallbackTier: args.fallbackTier,
        lifecycleStatus: args.lifecycleStatus,
        overrideMode: args.asRun.overrideMode
      }),
      asset: args.asset,
      title:
        buildAssetDisplayTitle(args.asset) ||
        args.liveBridge?.label ||
        (args.lifecycleStatus === "reconnecting" ? "Scheduled reconnect" : "Replay standby"),
      blockId: args.asRun.blockId,
      poolId: args.asRun.poolId,
      reasonCode: args.reasonCode,
      queueKind: args.asRun.queueKind,
      input: resolvedProgramInput,
      audioInput: resolvedProgramAudioInput,
      formatId: playoutFormatId,
      formatCandidate: playoutFormatCandidateId,
      startOffsetSeconds
    })
  );
  // Its end is watched from here, before the first await below, and not from the exit handler further
  // down, which an early exit or a failed spawn never reaches (watchAsRunEnd). The target kind is this
  // run's own, taken before anything can clear it.
  const asRunRunTargetKind = playoutTargetKind;
  const asRunExit = watchAsRunEnd(child, {
    log: asRunLog,
    id: asRunId,
    startedAtMs: asRunStartedAtMs,
    exitContext: (code, signal) => ({
      plannedReason: plannedStopReason,
      stopIntent: asRunStopIntent,
      naturalBoundary: plannedStopReason === "" && isNaturalPlayoutBoundary({ targetKind: asRunRunTargetKind, code, signal })
    })
  });

  // Boundary gap measurement. "scheduled" tier is real programme content; every other tier is a
  // fallback/bridge covering the boundary. Observation only — nothing below feeds a decision.
  playoutIsProgramme = (playoutTargetKind === "asset" || playoutTargetKind === "insert") && args.fallbackTier === "scheduled";
  if (playoutIsProgramme && args.asset) {
    const gap = programmeGapTracker.closeGap(args.asset.id, Date.now());
    if (gap) {
      logRuntimeEvent("playout.boundary.gap", {
        fromAssetId: gap.fromAssetId,
        toAssetId: gap.toAssetId,
        gapMs: gap.gapMs,
        bridgeStarts: gap.bridgeStarts,
        reasonCode: args.reasonCode
      });
    }
  } else if (args.asset) {
    programmeGapTracker.noteBridge(args.asset.id);
  }

  const pid = child.pid ?? 0;
  const startedAt = new Date().toISOString();
  const programFeedConfig = isProgramFeedMode() ? getProgramFeedRuntimeConfig() : null;

  if (overlayMode === "scene" && initialSceneFrame && isWritablePipe(child.stdio[ON_AIR_SCENE_PIPE_FD])) {
    startSceneRendererLoop(child.stdio[ON_AIR_SCENE_PIPE_FD], initialSceneFrame, outputSettings);
  } else {
    stopSceneRendererLoop();
  }

  // Both listeners go on before the first await below (the start write). An ffmpeg that ended during that
  // write -- a YouTube pair refused at once, while the database answered slowly -- used to emit its 'exit'
  // with nobody listening: no exit log, no runtime write, no retry, and the handle stayed on the dead child.
  // The next cycle kept "the item on air" (a handle that is not killed), found no running process at the
  // boundary, bridged the fallback for that very item and then waited the 20 s stop deadline for an exit
  // that had already happened -- production v2.1.0 on 2026-10-02 10:24 UTC, right after a container
  // restart: playout.boundary.fallback_bridge naming the item started 15 s before, then
  // playout.stop.deadline_exceeded (switch). Review of M84-M104, M105.
  child.stderr?.on("data", (chunk) => {
    const line = redactSecrets(chunk.toString().trim());
    if (!line) {
      return;
    }

    playoutLastStderrSample = line.slice(0, 400);

    // Also to the container log, the way the uplink already does.
    //
    // The runtime field alone is not a record: it is cleared when the next process starts, so a
    // failure that is followed by a restart leaves an exit code with nothing beside it. That is
    // exactly what happened when the fallback video exited 255 and took the uplink's encoder down
    // with it — lastExitCode said 255, lastStderrSample was empty, and the reason was gone.
    logRuntimeEvent("playout.ffmpeg.stderr", {
      message: playoutLastStderrSample
    });

    playoutStderrRuntimeWriter.submit();

    if (line.toLowerCase().includes("error")) {
      stderrIncidentWriter.submit("playout.ffmpeg.stderr", {
        scope: "playout",
        severity: "warning",
        title: "FFmpeg reported an error",
        message: line.slice(0, 400),
        fingerprint: "playout.ffmpeg.stderr"
      });
    }

    if (isLikelyDestinationOutputError(line)) {
      const destinationIds = matchDestinationFailuresInLog(line, playoutRuntimeTargets);
      for (const destinationId of destinationIds) {
        stderrDestinationFailureWriter.submit(destinationId, line);
      }
    }
  });

  child.on("exit", (code, signal) => {
    // A late exit of a process the stop deadline gave up on must not touch the state its
    // replacement owns now: the handle, the planned-stop reason, the retry marker, the runtime row
    // (M95, W7). Its as-run row is closed by watchAsRunEnd, which is bound to this child.
    if (isStaleProcessExit({ current: playoutProcess, exiting: child, abandoned: abandonedPlayoutProcesses.has(child) })) {
      logRuntimeEvent("playout.process.exit_ignored", {
        reason: "superseded",
        exitCode: code ?? "",
        exitSignal: signal ?? "",
        pid: child.pid ?? 0
      });
      return;
    }
    // Keep the reason string, not just the boolean: a `planned: true` exit used to be
    // indistinguishable between "a watchdog/switch deliberately killed it" and "ffmpeg reached EOF
    // cleanly", which made three consecutive mid-asset stops on the DUT undiagnosable from the log.
    const plannedReason = plannedStopReason;
    const wasPlanned = plannedReason !== "";
    const exitedCleanly = code === 0 && !signal;
    const exitReason = describeFfmpegExit(code, signal ?? null);
    const lastDestinationIds = [...playoutDestinationIds];
    const lastRuntimeTargets = [...playoutRuntimeTargets];
    const lastTargetKind = playoutTargetKind;
    const lastAssetId = playoutAssetId;
    const lastResolvedInput = playoutResolvedInput;
    const lastInputSummary = summarizePlaybackInput(lastResolvedInput);
    const lastFormatCandidateId = playoutFormatAttributable ? playoutFormatCandidateId : "";
    const lastStderrSample = playoutLastStderrSample;
    const naturalBoundary =
      !wasPlanned &&
      isNaturalPlayoutBoundary({
        targetKind: lastTargetKind,
        code,
        signal: signal ?? null
      });
    const nonFailureExit = wasPlanned || exitedCleanly;
    const lastLiveBridgeInputUrl = playoutLiveBridgeInputUrl;
    const hadLiveSourceInput = playoutLiveSourceInputActive;
    // One instant for ranForMs and the as-run row's end, which watchAsRunEnd took before this handler ran.
    // The stop intent and the resume run of this run, read before they are reset for the next one (M124).
    const lastStopIntent = asRunStopIntent;
    const lastResumeRun = playoutResumeRun;
    const exitedAtMs = asRunExit.exitedAtMs() || Date.now();
    const ranForMs = playoutProcessStartedAtMs > 0 ? exitedAtMs - playoutProcessStartedAtMs : null;
    asRunStopIntent = "";
    // Open a boundary measurement only when real programme content left the air; a fallback ending
    // is part of the gap that is already being measured, not the start of a new one.
    if (playoutIsProgramme && lastAssetId) {
      programmeGapTracker.openGap(lastAssetId, Date.now());
    }
    playoutIsProgramme = false;
    plannedStopReason = "";
    stopSceneRendererLoop();
    playoutProcess = null;
    playoutProcessStartedAtMs = 0;
    playoutStartOffsetSeconds = 0;
    playoutResumeRun = null;
    playoutAssetId = "";
    playoutDestinationId = "";
    playoutDestinationIds = [];
    playoutRuntimeTargets = [];
    playoutTargetKind = "";
    playoutResolvedInput = "";
    playoutResolvedAudioInput = "";
    playoutFormatId = "";
    playoutFormatCandidateId = "";
    playoutFormatAttributable = false;
    playoutLastStderrSample = "";
    playoutLiveBridgeInputUrl = "";
    playoutLiveBridgeInputType = "";
    playoutLiveSourceInputActive = false;
    // A failed attach start — an unplanned, non-clean exit of a process that actually carried a
    // live PiP input — opens the attach breaker (M57 stage 2, Etappe C). For the cooldown the
    // next starts skip the presence fetch and decide "skip", so a feed that kills the encode is
    // retried at breaker cadence (minutes), not cycle cadence, and cannot drive the crash-loop
    // counter to its threshold on its own. A natural boundary or a clean/planned stop is not a
    // failure and never opens it.
    if (hadLiveSourceInput && !wasPlanned && !naturalBoundary && !exitedCleanly) {
      sourceLiveAttachBreaker = openAttachBreaker(Date.now());
      logRuntimeEvent("playout.source-live.attach_failed", {
        exitCode: code ?? "",
        exitSignal: signal ?? "",
        assetId: lastAssetId
      });
    }
    const exitedAt = new Date().toISOString();
    logRuntimeEvent("playout.process.exit", {
      exitCode: code ?? "",
      exitSignal: signal ?? "",
      exitReason,
      planned: wasPlanned || naturalBoundary,
      naturalBoundary,
      // "" for a natural EOF; otherwise names which stop path cut the process ("switch",
      // "duration-bound", "feed-stalled", "scheduled-reconnect", ...).
      plannedReason,
      ranForMs: ranForMs ?? -1,
      targetKind: lastTargetKind,
      assetId: lastAssetId,
      input: lastInputSummary,
      lastStderrSample,
      destinationIds: lastDestinationIds,
      exitedAt
    });
    // (A) A remote-resolved asset that fails immediately at input-open time was started with a
    // dead/expired resolved URL (e.g. a stale googlevideo URL → exitCode=8 / "Error opening
    // input"). Drop its probe cache so the next attempt re-resolves a fresh URL instead of
    // reusing the dead one.
    const immediateOpenFailure =
      !wasPlanned &&
      lastAssetId !== "" &&
      isImmediateInputOpenFailure({
        exitCode: code ?? null,
        exitSignal: signal ?? null,
        stderrSample: lastStderrSample,
        ranForMs
      });
    // The item is started once more on the next cycle; the retry's own failure is final and is not counted
    // towards the crash-loop guard (M94, input-open-retry.ts). A live input is not an item.
    const openRetry = decideInputOpenRetryAfterExit({
      previous: inputOpenRetry,
      exitedAssetId: lastTargetKind === "live" ? "" : lastAssetId,
      immediateOpenFailure,
      nowMs: Date.now()
    });
    inputOpenRetry = openRetry.next;
    // A scheduled insert refused on both tries is skipped with an incident, like one that could not be
    // prepared (R13); its first start already used up its cuepoint or the pool's counter.
    if (isFinalScheduledInsertOpenFailure({ exit: openRetry, immediateOpenFailure })) {
      void reportScheduledInsertOpenFailed(lastAssetId, lastStderrSample || exitReason).catch((error) => {
        logRuntimeEvent("playout.insert.skip_report_failed", { assetId: lastAssetId, error: error instanceof Error ? error.message : String(error) });
      });
    }
    if (immediateOpenFailure) {
      queueProbeCache.delete(lastAssetId);
      // "Try another format when the first does not work": the candidate that resolved but could
      // not be opened is skipped for this asset on the next resolve (playable-input.ts).
      recordPlayFailedCandidate(lastAssetId, lastFormatCandidateId);
      logRuntimeEvent("playout.input.reresolve", {
        assetId: lastAssetId,
        exitCode: code ?? "",
        ranForMs: ranForMs ?? -1,
        input: lastInputSummary,
        formatCandidate: lastFormatCandidateId
      });
    }
    // What the exit does to the item's resume point (M124): kept at the cut, dropped at its end.
    const resumeExitKind = classifyResumeExit({
      plannedReason,
      stopIntent: lastStopIntent,
      naturalBoundary,
      exitedCleanly,
      immediateOpenFailure
    });
    if (lastResumeRun) {
      logRuntimeEvent("playout.resume.point", {
        assetId: lastResumeRun.assetId,
        poolId: lastResumeRun.poolId,
        exit: resumeExitKind,
        positionSeconds: resumeRunPositionAt(lastResumeRun, exitedAtMs),
        resumed: lastResumeRun.resumed
      });
    }
    let crashLoopDetectedAfterExit = false;
    const exitRuntimeUpdate = (playout: AppState["playout"]): AppState["playout"] => {
      const ranPastCrashWindow =
        playout.processStartedAt !== "" && Date.now() - new Date(playout.processStartedAt).getTime() >= PLAYOUT_CRASH_LOOP_WINDOW_MS;
      const nextCrashCountWindow =
        nonFailureExit || ranPastCrashWindow
          ? 0
          : openRetry.countsTowardCrashLoop
            ? playout.crashCountWindow + 1
            : playout.crashCountWindow;
      crashLoopDetectedAfterExit = !nonFailureExit && nextCrashCountWindow >= PLAYOUT_CRASH_LOOP_THRESHOLD;
      const failureMessage = lastStderrSample ? `FFmpeg ${exitReason}. Last stderr: ${lastStderrSample}` : `FFmpeg ${exitReason}.`;

      return {
        ...playout,
        status: nonFailureExit ? "idle" : crashLoopDetectedAfterExit ? "degraded" : "failed",
        heartbeatAt: exitedAt,
        transitionTargetKind: "",
        transitionTargetAssetId: "",
        transitionTargetTitle: "",
        transitionReadyAt: "",
        processPid: 0,
        processStartedAt: "",
        currentStartOffsetSeconds: 0,
        resumePoints: decideResumePointsAfterExit({
          points: playout.resumePoints,
          run: lastResumeRun,
          kind: resumeExitKind,
          exitedAtMs,
          completedAssetId: resumeExitKind === "ended" && (plannedReason === "" || plannedReason === "duration-bound") ? lastAssetId : ""
        }),
        lastSuccessfulStartAt: nonFailureExit || ranPastCrashWindow ? playout.processStartedAt : playout.lastSuccessfulStartAt,
        lastSuccessfulAssetId: nonFailureExit || ranPastCrashWindow ? playout.currentAssetId : playout.lastSuccessfulAssetId,
        lastExitCode: String(code ?? signal ?? ""),
        restartCount: playout.restartCount + 1,
        crashCountWindow: nextCrashCountWindow,
        crashLoopDetected: crashLoopDetectedAfterExit,
        currentAssetId: nonFailureExit ? "" : playout.currentAssetId,
        currentTitle: nonFailureExit ? "" : playout.currentTitle,
        desiredAssetId: nonFailureExit ? "" : playout.desiredAssetId,
        lastError: nonFailureExit ? playout.lastError : failureMessage,
        transitionState: "idle",
        // A natural end, a crash, and since M74 a duration-bound or feed-watchdog stop end the insert;
        // left active it would start again from 0 at the next cycle (playout-boundary.ts).
        ...(shouldClearInsertOnExit({
          plannedReason,
          insertStatus: playout.insertStatus,
          insertAssetId: playout.insertAssetId,
          currentAssetId: playout.currentAssetId
        })
          ? { insertAssetId: "", insertRequestedAt: "", insertStatus: "" }
          : {}),
        liveBridgeStatus:
          lastTargetKind === "live" && !wasPlanned && !exitedCleanly
            ? "error"
            : lastTargetKind === "live" && wasPlanned
              ? playout.liveBridgeStatus
              : playout.liveBridgeStatus,
        liveBridgeLastError:
          lastTargetKind === "live" && !wasPlanned && !exitedCleanly
            ? `Live Bridge input ${exitReason}.`
            : playout.liveBridgeLastError,
        selectionReasonCode: wasPlanned ? playout.selectionReasonCode : crashLoopDetectedAfterExit ? "ffmpeg_crash_loop" : playout.selectionReasonCode,
        message: wasPlanned
          ? "Playout stopped for a planned transition."
          : naturalBoundary
            ? "Playout reached a natural asset boundary and is selecting the next item."
          : exitedCleanly
            ? "Playout process stopped cleanly."
            : crashLoopDetectedAfterExit
              ? "Playout entered crash-loop protection."
              : `Playout process ${exitReason}.`
      };
    };
    const runtimeUpdate = updatePlayoutRuntime(exitRuntimeUpdate);
    pendingPlayoutExitUpdate = runtimeUpdate.then(
      () => undefined,
      () => {
        // Refused, a database outage most likely: applied again before the next state read, unless a new
        // process has started since (R3, playout-exit-write.ts). Dropped, an operator insert that ended
        // here read as still active after the outage and aired again from 0.
        if (!isPlayoutProcessRunning()) {
          failedPlayoutExitWrite.fail(exitRuntimeUpdate);
          logRuntimeEvent("playout.exit_write.kept", { assetId: lastAssetId });
        }
      }
    );
    void runtimeUpdate
      .then(() => {
        if (isProgramFeedMode()) {
          void updateProgramFeedRuntimeStatus().catch((error) => {
            logRuntimeEvent("program_feed.status.update.failed", {
              error: error instanceof Error ? error.message : String(error)
            });
          });
        }
        if (
          shouldRequestImmediatePlayoutRetry({
            planned: wasPlanned,
            naturalBoundary,
            crashLoopDetected: crashLoopDetectedAfterExit
          })
        ) {
          requestImmediatePlayoutCycle("ffmpeg-exit");
        }
      })
      .catch((error) => {
        logRuntimeEvent("playout.runtime.update.failed", {
          error: error instanceof Error ? error.message : String(error)
        });
      });
    if (!wasPlanned && !naturalBoundary) {
      const incidentMessage = lastStderrSample
        ? `FFmpeg ${exitReason}. Last stderr: ${lastStderrSample}`
        : `FFmpeg ${exitReason}.`;
      void upsertIncident({
        scope: "playout",
        severity: exitedCleanly ? "info" : "critical",
        title: lastAssetId && !exitedCleanly ? "Playout asset failed" : "FFmpeg process exited",
        message: lastAssetId
          ? `${incidentMessage} Asset ${lastAssetId}${lastInputSummary ? ` (${lastInputSummary})` : ""}.`
          : incidentMessage,
        // Deliberately not keyed by asset. It used to be, and every asset that ever failed left a
        // separate permanently open critical entry -- dozens of rows for one recurring cause. The
        // upsert already collapses repeats onto one row and refreshes its timestamp; the fingerprint
        // was simply too granular for that to help.
        fingerprint: "playout.ffmpeg.exit"
      });
      if (!exitedCleanly) {
        if (lastTargetKind === "live") {
          void upsertIncident({
            scope: "playout",
            severity: "warning",
            title: "Live Bridge input disconnected",
            message: `Live Bridge input ${summarizeLiveBridgeInput(lastLiveBridgeInputUrl)} exited unexpectedly.`,
            fingerprint: "playout.live-bridge.exit"
          });
        }
        void (async () => {
          const state = await readAppState();
          const lastErrorLine = state.playout.lastStderrSample || `FFmpeg ${exitReason}.`;
          if (isLikelyDestinationOutputError(lastErrorLine)) {
            const destinationIds = matchDestinationFailuresInLog(lastErrorLine, lastRuntimeTargets, { allowSingleTargetFallback: false });
            for (const destinationId of destinationIds) {
              await markDestinationFailure(destinationId, lastErrorLine);
            }
          }
        })();
      }
    }
  });

  // A child that has already ended (its exit handler above ran, or runs right after) leaves the row to
  // its exit write; this start never took the air.
  await updatePlayoutRuntime((playout) => (hasChildExited(child) ? playout : {
    ...playout,
    status:
      args.lifecycleStatus === "standby" || args.lifecycleStatus === "reconnecting"
        ? args.lifecycleStatus
        : switching
          ? "switching"
          : args.lifecycleStatus === "recovering"
            ? "recovering"
            : "starting",
    transitionState: switching ? "switching" : "idle",
    transitionTargetKind: args.asset
      ? args.reasonCode === "operator_insert" || args.reasonCode === "scheduled_insert"
        ? "insert"
        : "asset"
      : args.liveBridge
        ? "live"
        : args.lifecycleStatus === "reconnecting"
          ? "reconnect"
          : "standby",
    transitionTargetAssetId: args.asset?.id ?? "",
    transitionTargetTitle:
      buildAssetDisplayTitle(args.asset) ||
      args.liveBridge?.label ||
      (args.lifecycleStatus === "reconnecting" ? "Scheduled reconnect" : "Replay standby"),
    transitionReadyAt: "",
    currentAssetId: args.asset?.id ?? "",
    currentTitle: buildAssetDisplayTitle(args.asset) || args.liveBridge?.label || "Replay standby",
    desiredAssetId: args.asset?.id ?? "",
    currentDestinationId: leadDestination.id,
    // A flag written before this spawn is satisfied by it (R1): it was aimed at the item this start replaced.
    restartRequestedAt: decideCycleEndRestartFlag({
      consumed: args.consumed.restartRequestedAt,
      row: playout.restartRequestedAt,
      keepReconnectWindow: false,
      spawnedAtMs: asRunStartedAtMs
    }),
    heartbeatAt: startedAt,
    processPid: pid,
    processStartedAt: startedAt,
    currentStartOffsetSeconds: startOffsetSeconds,
    resumePoints: startDropsResumeAssetId
      ? removeResumePointsOfAsset(playout.resumePoints, startDropsResumeAssetId)
      : decideResumePointsAtStart(playout.resumePoints, startResumeRun),
    lastTransitionAt: startedAt,
    selectionReasonCode: args.reasonCode,
    fallbackTier: args.fallbackTier,
    liveBridgeStatus: args.liveBridge
      ? playout.liveBridgeStatus === "releasing"
        ? "releasing"
        : "active"
      : playout.liveBridgeStatus,
    liveBridgeStartedAt: args.liveBridge ? playout.liveBridgeStartedAt || startedAt : playout.liveBridgeStartedAt,
    liveBridgeReleasedAt: args.liveBridge
      ? playout.liveBridgeStatus === "releasing"
        ? playout.liveBridgeReleasedAt
        : ""
      : playout.liveBridgeReleasedAt,
    liveBridgeLastError: args.liveBridge && playout.liveBridgeStatus !== "releasing" ? "" : playout.liveBridgeLastError,
    programFeedPlaylistPath: programFeedConfig?.playlistPath ?? playout.programFeedPlaylistPath,
    programFeedTargetSeconds: programFeedConfig?.targetSeconds ?? playout.programFeedTargetSeconds,
    programFeedBufferedSeconds: programFeedConfig?.bufferedSeconds ?? playout.programFeedBufferedSeconds,
    lastError: "",
    ...decideCycleEndPendingAction({ consumed: args.consumed, row: playout }),
    message: args.reason
  }));

  // An ffmpeg that has already ended did not start successfully: its exit handler raised the incident
  // and judges the destinations.
  if (hasChildExited(child)) {
    return;
  }

  // One fingerprint for the whole family, not one per asset: see incident-classes.ts. The asset
  // that failed is named in the incident's message, which is where the detail belongs.
  await resolveIncident(
    "playout.ffmpeg.exit",
    args.asset ? `Asset ${args.asset.title} started successfully.` : "Playout process started successfully."
  );

  if (args.updateDestinations !== false) {
    for (const destination of args.destinations) {
      await updateDestinationStatusRecord({
        id: destination.id,
        status: "ready",
        lastValidatedAt: startedAt,
        // Failures since the last clean start — the counter meant nothing while it only ever grew.
        failureCount: 0,
        lastError: "",
        notes: `${destination.role === "backup" ? "Backup" : "Primary"} destination is active in the current multi-output group.`
      });
    }
  }
}

async function syncDestinations(): Promise<void> {
  const state = await readAppState();
  const managedKeys = await readManagedDestinationStreamKeys(state.destinations.map((destination) => destination.id));
  const now = new Date().toISOString();
  for (const destination of state.destinations) {
    const streamTarget = resolveDestinationStreamTarget({
      destination,
      managedKeys,
      env: process.env
    });
    const envConfig = getLegacyDestinationEnvConfig(destination.id, process.env);
    const managedKey = managedKeys[destination.id] || "";
    const streamKeySource = managedKey ? "managed" : envConfig.key ? "env" : "missing";
    const coolingDown = destination.enabled && Boolean(streamTarget) && isDestinationCoolingDown(destination);
    const stagedRecovery = destination.enabled && shouldStageRecoveredDestination(destination, streamTarget);
    const readyStatus = destination.enabled ? (streamTarget ? "ready" : "missing-config") : "missing-config";
    const nextStatus = coolingDown ? "error" : stagedRecovery ? "recovering" : readyStatus;
    if (stagedRecovery && destination.status !== "recovering") {
      logRuntimeEvent("destination.recovery.staged", {
        destinationId: destination.id,
        role: destination.role
      });
    }
    // Status columns only (M127): spreading the snapshot undid an owner's disable, URL change or delete
    // saved while this loop ran, and paired a rotated key with the old URL.
    await updateDestinationStatusRecord({
      id: destination.id,
      streamKeyPresent: Boolean(managedKey || envConfig.key),
      status: nextStatus,
      lastValidatedAt: now,
      notes: coolingDown
        ? `${
            destination.role === "backup" ? "Backup" : "Primary"
          } destination is cooling down after a recent output failure. Retry in ${getDestinationFailureSecondsRemaining(destination)}s.`
        : stagedRecovery
          ? `${
              destination.role === "backup" ? "Backup" : "Primary"
            } destination recovered, but it is staged until the next natural transition or an operator-triggered output recovery.`
        : streamTarget
          ? `${destination.role === "backup" ? "Backup" : "Primary"} destination is configured and ready for multi-output delivery.`
          : destination.id === "destination-backup"
            ? "Configure BACKUP_STREAM_OUTPUT_URL/KEY or save a managed backup stream key."
            : destination.id === "destination-primary"
              ? "Configure STREAM_OUTPUT_URL/KEY or save a managed primary stream key."
              : "Save a managed stream key for this destination to include it in multi-output delivery."
    });

    if (!coolingDown && streamTarget && destination.lastFailureAt !== "") {
      await resolveIncident(
        `playout.destination.${destination.id}.failed`,
        stagedRecovery
          ? "Destination recovered and is staged for the next natural transition."
          : "Destination recovered and is available for multi-output delivery again."
      );
    }
  }
}

/**
 * Announce the chapter the current playback has entered since the last cycle.
 *
 * This is the cuepoint pattern one level down: elapsed time within the asset instead of within
 * the schedule block, measured against the playout process's own start clock because that is the
 * moment the asset began at second zero. The event always fires and is always recorded — even
 * while the Twitch metadata sync is gated waiting for the broadcaster connection — so the log
 * shows which chapters passed, and the sync (which reads elapsed time, not these events) starts
 * applying chapters the moment the broadcaster connects, without a restart. The runtime log is the
 * event's only consumer. Only the chapter that contains the elapsed offset is announced: the fired
 * set below is memory, empty after a worker restart and blind to chapters a probe adds mid-item,
 * and replaying every earlier boundary then is what the DUT logged on 2026-10-06 (M108,
 * getDueAssetChapterBoundaries). A recheck that changes what the chapter on air says announces it
 * once more (buildAssetChapterKey).
 */
function emitDueAssetChapterBoundaries(asset: AssetRecord | null): void {
  if (!asset || !isPlayoutProcessRunning() || playoutAssetId !== asset.id || playoutProcessStartedAtMs <= 0) {
    return;
  }

  const chapters = parseAssetChaptersJson(asset.chaptersJson);
  if (chapters.length === 0) {
    return;
  }

  const windowKey = buildAssetChapterWindowKey(asset.id, new Date(playoutProcessStartedAtMs).toISOString());
  if (chapterBoundaryWindowKey !== windowKey) {
    chapterBoundaryWindowKey = windowKey;
    chapterBoundaryFiredKeys = [];
  }

  const progress = getDueAssetChapterBoundaries({
    windowKey,
    chapters,
    firedChapterKeys: chapterBoundaryFiredKeys,
    // Into the item, not into the run: a continued item (M124) announces the chapter it picks up in.
    elapsedSeconds: Math.max(0, Math.floor((Date.now() - playoutItemZeroMs()) / 1000))
  });
  chapterBoundaryFiredKeys = progress.firedChapterKeys;

  for (const chapter of progress.dueChapters) {
    logRuntimeEvent("playout.chapter.boundary", {
      assetId: asset.id,
      offsetSeconds: chapter.offsetSeconds,
      categoryName: chapter.categoryName,
      title: chapter.title
    });
  }
}

function logSourceBreakerTransitions(transitions: SourceBreakerTransition[]): void {
  for (const transition of transitions) {
    logRuntimeEvent(
      transition.kind === "closed"
        ? "playout.source-breaker.closed"
        : transition.kind === "reopened"
          ? "playout.source-breaker.reopened"
          : "playout.source-breaker.opened",
      {
        sourceId: transition.sourceId,
        failedAssetIds: transition.record.failedAssetIds,
        cooldownSeconds: transition.record.cooldownSeconds,
        error: transition.record.lastError
      }
    );
  }
}

// The outputs the channel publishes to, as the outage check's targets (M82). Refreshed by every playout
// cycle like latestManagedConfig, so the inline resolve's record needs no state handed to it. In relay
// mode the playout itself feeds the local relay; these are still the uplink's hosts, the way out.
let latestPublishHostTargets: PublishHostTarget[] = [];
// An outage the check saw stands for the length of one resolve: a resolve that dies by its own timeout
// reports a network of up to that long ago, and the output may be back by then.
const networkOutageCheck = createNetworkOutageCheck({ graceMs: PLAYABLE_INPUT_RESOLVE_TIMEOUT_MS });
const probeOutageLog = new ProbeOutageLogLimiter();
// Breaker outcomes whose write failed, for the next write (source-breaker-outcomes.ts).
const breakerOutcomeCarry = createBreakerOutcomeCarry();
const probeOutageCheckFailedLog = new ProbeOutageLogLimiter();
// When a check last called the channel's own network out; holds back the quarantine trials (M95).
let networkOutageSeenAtMs = 0;

// A broken check counts everything, as before M82, and must say so: its verdict reads "no outage", which
// is also what a reachable output gives, so without this line an outage would be counted against the
// content in silence. Through a limiter of its own: a check that breaks does so on every cycle.
function logNetworkOutageCheckFailed(error: string): void {
  const unlogged = probeOutageCheckFailedLog.take("check", Date.now());
  if (unlogged === null) {
    return;
  }
  logRuntimeEvent("playout.probe.network_outage.check_failed", {
    error: error.slice(0, 300),
    unloggedSinceLastLine: unlogged
  });
}

function publishHostTargetsOfDestinations(destinations: StreamDestinationRecord[]): PublishHostTarget[] {
  return publishHostTargetsOf(
    [...destinations]
      .filter((destination) => destination.enabled)
      .sort((left, right) => Number(left.role === "backup") - Number(right.role === "backup") || left.priority - right.priority)
      .map((destination) => destination.rtmpUrl || getLegacyDestinationEnvConfig(destination.id, process.env).url)
  );
}

/**
 * Takes the failures of the channel's own network outage out of what quarantine and the source breaker
 * count (M82). On the DUT the host loses its way out once a night for one to four minutes; every remote
 * resolve fails meanwhile, a failed probe is retried after a minute, and three failures quarantine an
 * item for good while three items hold its source for 30 minutes. A failure is left out only when its
 * error is a network one AND the output the channel publishes to cannot be reached right now; a host
 * that is down while the channel's network is up counts as before. "Right now" includes the length of
 * one resolve before it, when the check saw the outage then (createNetworkOutageCheck's grace). Left out
 * is not a success: nothing is reset, a half-open breaker keeps its trial, and the item is still not
 * played.
 *
 * The connection is opened only when a network-looking failure is about to be counted, so a healthy
 * channel never pays for it. Never throws: the selection's record runs inside the resolve's own try.
 */
async function dropNetworkOutageOutcomes<T extends QueueProbeOutcome<AssetRecord>>(
  probeOutcomes: T[],
  path: "queue" | "selection"
): Promise<T[]> {
  if (networkLookingFailuresOf(probeOutcomes).length === 0) {
    return probeOutcomes;
  }
  try {
    const verdict = await networkOutageCheck(latestPublishHostTargets);
    if (verdict.checkFailed) {
      logNetworkOutageCheckFailed(verdict.evidence);
      return probeOutcomes;
    }
    if (verdict.outage) {
      networkOutageSeenAtMs = Date.now();
    }
    const { counted, uncounted } = withoutNetworkOutageOutcomes(probeOutcomes, verdict.outage);
    for (const { probed, reason } of uncounted) {
      const unlogged = probeOutageLog.take(probed.asset.id, Date.now());
      if (unlogged === null) {
        continue;
      }
      logRuntimeEvent("playout.probe.network_outage", {
        assetId: probed.asset.id,
        sourceId: probed.asset.sourceId,
        path,
        reason,
        corroboration: verdict.evidence,
        error: probed.error.slice(0, 300),
        unloggedSinceLastLine: unlogged
      });
    }
    return counted;
  } catch (checkError) {
    logNetworkOutageCheckFailed(checkError instanceof Error ? checkError.message : String(checkError));
    return probeOutcomes;
  }
}

/**
 * The breaker also hears the inline resolve of the selected item (M75), which quarantine does not count.
 * The queue never probes the selection (it lists the items after it) and is empty while a fallback is on
 * air, so a half-open source whose trial item is picked straight away -- a pool with only that source, or
 * the pool's turn coming while the fallback plays -- would never be judged, and the cycle would resolve
 * the trial inline again on every cycle. In the closed state the distinct-items rule makes a selection
 * that fails cycle after cycle one failed item, not many. Never throws: it runs inside the resolve's own
 * try, where a failed write would read as a failed resolve.
 *
 * Returns the breakers as they stand after the write, null when nothing was recorded (an outcome that is
 * not heard, a failed write): the cycle's snapshot is older than a breaker this outcome has just opened.
 */
async function recordSelectionResolveOutcome(
  asset: AssetRecord,
  outcome: "ok" | "failed",
  error?: unknown
): Promise<SourceBreakerRecord[] | null> {
  // The same rules as the queue's outcomes: an archive still downloading is not heard at all, and neither
  // is a failure of the channel's own network outage (M82), which would otherwise re-open a half-open
  // breaker with the cooldown doubled for a trial that never reached its source.
  const outcomes = sourceBreakerOutcomesOf(
    await dropNetworkOutageOutcomes(
      [
        {
          asset,
          outcome,
          error: error instanceof Error ? error.message : outcome === "failed" ? "Unknown playback preparation error." : "",
          pendingDownload: error instanceof TwitchVodCachePendingError
        }
      ],
      "selection"
    )
  );
  if (outcomes.length === 0) {
    return null;
  }
  try {
    const plan = await recordSourceBreakerOutcomes(outcomes, new Date().toISOString());
    logSourceBreakerTransitions(plan.transitions);
    return plan.records;
  } catch (writeError) {
    // Tried once more with the scan's outcomes later in this cycle (applySourceBreakerOutcomes).
    breakerOutcomeCarry.keep(outcomes);
    logRuntimeEvent("playout.source-breaker.write_failed", {
      sourceId: asset.sourceId,
      assetId: asset.id,
      error: writeError instanceof Error ? writeError.message : String(writeError)
    });
    return null;
  }
}

/**
 * Records one scan's counted probe outcomes on the source circuit breakers (M75) and keeps one incident
 * per held source, resolved when its breaker closes. Returns the sources held right now (open or
 * half-open), so the per-item quarantine incident of the same source can stand back.
 *
 * Every breaker row is checked on every cycle, not only the ones that changed: a hold runs out by the
 * clock, an operator closes one from the source page, and a source deleted by a whole-state write leaves
 * its row behind -- none of those passes through the plan, and each must still end up in the list right.
 * A breaker that holds a source no pool could pick anyway is closed here (planSourceBreakerIncidents).
 *
 * Throws only when the outcomes could not be recorded; they are then kept for the next write
 * (createBreakerOutcomeCarry), because the scan has marked them counted and produces none of them again.
 */
async function applySourceBreakerOutcomes(args: {
  state: AppState;
  probeOutcomes: QueueProbeOutcome<AssetRecord>[];
  quarantinedBySource: Map<string, { count: number }>;
}): Promise<Set<string>> {
  const nowIso = new Date().toISOString();
  const scanned = sourceBreakerOutcomesOf(args.probeOutcomes);
  let plan: Awaited<ReturnType<typeof recordSourceBreakerOutcomes>>;
  try {
    plan = await recordSourceBreakerOutcomes(breakerOutcomeCarry.take(scanned), nowIso);
  } catch (writeError) {
    breakerOutcomeCarry.keep(scanned);
    throw writeError;
  }
  logSourceBreakerTransitions(plan.transitions);

  // The rows as they stand after this write, not the cycle's snapshot: a "close now" made since the
  // snapshot was read must not reopen (and alert on) the incident it has just resolved.
  const actions = planSourceBreakerIncidents({
    records: plan.records,
    sources: args.state.sources,
    quarantinedBySource: args.quarantinedBySource,
    openFingerprints: new Set(
      args.state.incidents.filter((incident) => incident.status === "open").map((incident) => incident.fingerprint)
    ),
    nowMs: Date.parse(nowIso),
    hasPoolCandidate: (sourceId) => sourceHasPoolCandidate(args.state, sourceId)
  });
  // Who is held is known before the first incident write, and each write stands on its own (combination
  // review). Collected inside the loop and returned after it, one failed write -- the resolve of another,
  // deleted source included -- threw the whole set away: the caller went on with no source held and
  // re-opened the per-item incident of a held source, with an onset line and its acknowledgement cleared.
  // A source whose breaker is being closed is not held, so its per-item incident comes back in this cycle.
  const held = new Set(actions.filter((action) => action.action === "upsert").map((action) => action.sourceId));
  for (const action of actions) {
    try {
      if (action.action === "resolve") {
        await resolveIncident(action.fingerprint, action.message);
        continue;
      }
      if (action.action === "close") {
        const closed = await closeSourceBreakerRecord(action.sourceId, nowIso);
        if (closed) {
          logRuntimeEvent("playout.source-breaker.closed", {
            sourceId: action.sourceId,
            reason: "no-pool-candidate",
            failedAssetIds: closed.failedAssetIds,
            cooldownSeconds: closed.cooldownSeconds,
            error: closed.lastError
          });
        }
        if (action.incidentOpen) {
          await resolveIncident(action.fingerprint, action.message);
        }
        continue;
      }
      await upsertIncident({
        scope: "playout",
        severity: "warning",
        title: action.title,
        message: action.message,
        fingerprint: `playout.source-breaker.${action.sourceId}`
      });
    } catch (writeError) {
      // Every action is decided again from the stored rows by the next cycle.
      logRuntimeEvent("playout.source-breaker.write_failed", {
        scope: "incident",
        sourceId: action.sourceId,
        action: action.action,
        error: writeError instanceof Error ? writeError.message : String(writeError)
      });
    }
  }
  return held;
}

// An operator insert cleared before it aired (M74). It used to vanish with a runtime message only: the
// Play now on the DUT on 2026-10-01 left no log line and no audit row, so nobody could tell it had been
// dropped, let alone why. An insert that did air and was then cut (Skip, a Pin) is not a drop.
async function recordDroppedInsert(args: {
  state: AppState;
  reason: string;
  selectionReasonCode: string;
  error?: string;
}): Promise<void> {
  const assetId = args.state.playout.insertAssetId;
  const title = buildAssetDisplayTitle(args.state.assets.find((asset) => asset.id === assetId) ?? null) || assetId;
  const error = (args.error ?? "").slice(0, 300);
  logRuntimeEvent("playout.insert.dropped", {
    assetId,
    reason: args.reason,
    selectionReasonCode: args.selectionReasonCode,
    ...(error ? { error } : {})
  });
  await appendAuditEvent(
    "playout.insert.dropped",
    `Insert ${title} was dropped before it aired (${args.reason}${error ? `: ${error}` : ""}).`
  );
}

/**
 * The scheduled insert the queue scan warms ahead of the pool's next items (M94, R3 W1): the pool's
 * interval insert when it is the item after the one on air, and the block's cuepoint item when a cuepoint
 * is due or comes within the probe cache's lifetime. Not an item the insert checks would refuse.
 */
function planScheduledInsertWarm(args: {
  state: AppState;
  currentScheduleItem: ReturnType<typeof getCurrentScheduleItem> | null;
  selection: SelectionResult;
  selectionTakesPosition: boolean;
}): AssetRecord[] {
  const { state, currentScheduleItem } = args;
  const pool = currentScheduleItem?.poolId ? state.pools.find((entry) => entry.id === currentScheduleItem.poolId) ?? null : null;
  if (!pool) {
    return [];
  }
  const skippedAssetId = isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "";
  const removedNextAssetId = isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "";
  const isInsertBlocked = automaticItemBlockedPredicate(state);
  const warm: AssetRecord[] = [];
  const cuepointAsset = getCuepointWarmAsset({
    state,
    currentScheduleItem,
    skippedAssetId,
    removedNextAssetId,
    isAssetBlocked: isInsertBlocked,
    lookaheadSeconds: NEXT_ASSET_PROBE_READY_TTL_MS / 1000
  });
  if (cuepointAsset && !(args.selection.insertTrigger === "cuepoint" && args.selection.asset?.id === cuepointAsset.id)) {
    warm.push(cuepointAsset);
  }
  if (
    isPoolIntervalInsertDueNext({
      insertAssetId: pool.insertAssetId,
      insertEveryItems: pool.insertEveryItems,
      itemsSinceInsert: pool.itemsSinceInsert,
      selectionTakesPosition: args.selectionTakesPosition,
      selectionIsScheduledInsert: args.selection.reasonCode === "scheduled_insert"
    })
  ) {
    const insertAsset = state.assets.find(
      (asset) =>
        asset.id === pool.insertAssetId &&
        asset.status === "ready" &&
        asset.includeInProgramming !== false &&
        asset.id !== skippedAssetId &&
        asset.id !== removedNextAssetId &&
        !isInsertBlocked(asset)
    );
    if (insertAsset && !warm.some((asset) => asset.id === insertAsset.id)) {
      warm.push(insertAsset);
    }
  }
  return warm;
}

type ScheduledInsertAttempt = { asset: AssetRecord; trigger: ScheduledInsertTrigger; cuepointKey: string };

function scheduledInsertAttemptOf(selection: SelectionResult): ScheduledInsertAttempt | null {
  return selection.reasonCode === "scheduled_insert" &&
    selection.asset &&
    (selection.insertTrigger === "pool-interval" || selection.insertTrigger === "cuepoint")
    ? { asset: selection.asset, trigger: selection.insertTrigger, cuepointKey: selection.cuepointKey }
    : null;
}

/**
 * A scheduled insert that was bridged or could not be prepared is skipped once and counts as played (M94,
 * owner Q6): the pool's counter or the cuepoint is used up as if it had started, and an incident names it.
 * Returns the cycle's state with the same change, so the cycle-end write (which carries the fired
 * cuepoints from the snapshot) keeps it.
 */
async function skipScheduledInsert(args: {
  state: AppState;
  attempt: ScheduledInsertAttempt;
  reason: ScheduledInsertSkipReason;
  error?: string;
  // The instant the cycle's selection read the schedule at, so the cuepoint is used up in the run it fired in.
  now?: Date;
}): Promise<AppState> {
  const currentScheduleItem = getCurrentScheduleItem(args.state, args.now);
  const runKey = currentScheduleItem ? getScheduleOccurrenceRunKey(currentScheduleItem) : "";
  const decide = (playout: AppState["playout"]) =>
    decideScheduledInsertSkip({ trigger: args.attempt.trigger, cuepointKey: args.attempt.cuepointKey, runKey, playout });
  const decision = decide(args.state.playout);
  let state = args.state;
  if (decision.resetItemsSinceInsert && currentScheduleItem?.poolId) {
    const poolId = currentScheduleItem.poolId;
    await updatePoolCursor(poolId, null, { resetItemsSinceInsert: true });
    state = { ...state, pools: state.pools.map((pool) => (pool.id === poolId ? { ...pool, itemsSinceInsert: 0 } : pool)) };
  }
  if (decision.cuepoint) {
    await updatePlayoutRuntime((playout) => ({ ...playout, ...(decide(playout).cuepoint ?? {}) }));
    state = { ...state, playout: { ...state.playout, ...decision.cuepoint } };
  }
  const title = buildAssetDisplayTitle(args.attempt.asset) || args.attempt.asset.id;
  const error = (args.error ?? "").slice(0, 300);
  const message = describeSkippedInsert({ title, trigger: args.attempt.trigger, reason: args.reason, error });
  logRuntimeEvent("playout.insert.skipped", {
    assetId: args.attempt.asset.id,
    trigger: args.attempt.trigger,
    reason: args.reason,
    ...(error ? { error } : {})
  });
  await recordSkippedInsert(message);
  return state;
}

async function recordSkippedInsert(message: string): Promise<void> {
  await appendAuditEvent("playout.insert.skipped", message);
  await upsertIncident({
    scope: "playout",
    severity: "warning",
    title: "Scheduled insert skipped",
    message,
    fingerprint: "playout.insert.skipped"
  });
}

// A scheduled insert that failed to open on its retry too (R13, input-open-retry.ts). Called from the exit
// handler, which knows the item but not its trigger; the log line is written before the first await. The
// cycle reports a retry that fails before ffmpeg runs it the same way (isFailedScheduledInsertRetry), with
// its own reason.
async function reportScheduledInsertOpenFailed(
  assetId: string,
  cause: string,
  reason: ScheduledInsertSkipReason = "open-failed"
): Promise<void> {
  const error = cause.slice(0, 300);
  logRuntimeEvent("playout.insert.skipped", { assetId, trigger: "", reason, ...(error ? { error } : {}) });
  const state = await readAppState();
  const title = buildAssetDisplayTitle(state.assets.find((asset) => asset.id === assetId) ?? null) || assetId;
  await recordSkippedInsert(describeSkippedInsert({ title, trigger: "", reason, error }));
}

// An exit write the database refused is applied again before the cycle reads the state (R3,
// playout-exit-write.ts). Refused again, it fails the cycle here, as the read after it would.
async function reapplyFailedPlayoutExitWrite(): Promise<void> {
  if (await failedPlayoutExitWrite.reapply((updater) => updatePlayoutRuntime(updater))) {
    logRuntimeEvent("playout.exit_write.reapplied", {});
  }
}

async function runPlayoutCycle(): Promise<void> {
  // Taken before the first read: a process that exits after this is caught by the re-read before the
  // selection; one that has already exited has its runtime write awaited here, so the read below does
  // not still show it on air with its insert active (the exit handler nulls the process at once but
  // writes the row asynchronously). A natural end just before the cycle otherwise started the finished
  // insert again from 0 (M74 review).
  const processRunningAtCycleStart = isPlayoutProcessRunning();
  await pendingPlayoutExitUpdate;
  await reapplyFailedPlayoutExitWrite();
  let state = await readAppState();
  // The playout and uplink modes run as their own processes, so each cycle refreshes the managed
  // config it hands to the between-cycle readers (watchdog options, feed geometry, VOD cache
  // tuning). Before the first cycle those resolve env-only — exactly the pre-M56 behaviour.
  latestManagedConfig = state.managedConfig;
  latestPublishHostTargets = publishHostTargetsOfDestinations(state.destinations);
  if (
    (state.playout.overrideUntil !== "" && !isTimestampActive(state.playout.overrideUntil)) ||
    (state.playout.skipUntil !== "" && !isTimestampActive(state.playout.skipUntil)) ||
    (state.playout.removeNextUntil !== "" && !isTimestampActive(state.playout.removeNextUntil))
  ) {
    await updatePlayoutRuntime((playout, current) => ({
      ...playout,
      overrideMode: isTimestampActive(playout.overrideUntil) ? playout.overrideMode : "schedule",
      overrideAssetId: isTimestampActive(playout.overrideUntil) ? playout.overrideAssetId : "",
      overrideUntil: isTimestampActive(playout.overrideUntil) ? playout.overrideUntil : "",
      skipAssetId: isTimestampActive(playout.skipUntil) ? playout.skipAssetId : "",
      skipUntil: isTimestampActive(playout.skipUntil) ? playout.skipUntil : "",
      removeNextAssetId: isTimestampActive(playout.removeNextUntil) ? playout.removeNextAssetId : "",
      removeNextUntil: isTimestampActive(playout.removeNextUntil) ? playout.removeNextUntil : ""
    }));
    state = await readAppState();
  }

  // What was on air when this cycle began, before anything below stops it: the outgoing asset for
  // Replay previous and for the VOD cache release. Re-reads further down can no longer show it.
  const onAirAtCycleStart = state.playout.currentAssetId;
  const lastEndedAssetId = state.playout.lastSuccessfulAssetId;

  // Before anything looks at the running process: an asset that has played past its known
  // duration plus margin is over, whatever ffmpeg thinks. Stopping here, ahead of the selection
  // logic, makes the rest of this cycle indistinguishable from one that began just after a
  // natural EOF exit — the selection sees no running process and starts the next queue item.
  await enforceAssetDurationBound(state.assets);

  // One instant for the schedule of this whole cycle (review of M105): every selection below and the run the
  // end write records read it. With a second clock read at the end, a cycle that straddled a minute judged
  // the weekly run (no takeover, the item held) and recorded the dated one, so the next cycle saw no boundary
  // and the archive on air swallowed the one-off as before R7, while the takeover line was still logged.
  const scheduleNow = new Date();
  const previewSelection = choosePlaybackCandidate(state, scheduleNow);
  if (playoutProcess && !playoutProcess.killed && !isMatchingRunningSelection(previewSelection)) {
    const promotedCount = await promoteRecoveringDestinations("transition");
    if (promotedCount > 0) {
      state = await readAppState();
    }
  }

  const managedDestinationKeys = await readManagedDestinationStreamKeys(state.destinations.map((entry) => entry.id));
  const activeDestinationGroup = selectDestinationRuntimeTargets({
    destinations: state.destinations,
    managedKeys: managedDestinationKeys,
    env: process.env
  });
  const relayTarget = getRelayRuntimeTarget();
  const playoutTargets = STREAM247_RELAY_ENABLED ? [relayTarget] : activeDestinationGroup.targets;
  const destination = STREAM247_RELAY_ENABLED ? relayTarget.destination : activeDestinationGroup.leadDestination;
  const outputTarget = STREAM247_RELAY_ENABLED ? getRelayOutputTarget() : buildFfmpegOutputTarget(activeDestinationGroup.targets);
  if (isProgramFeedMode()) {
    await ensureProgramFeedDirectory();
    await updateProgramFeedRuntimeStatus();
  }
  // The duration bound above or a feed watchdog (inside the feed status update) may have stopped the
  // process, or it ended by itself since the top of the cycle. The state read at the top still shows the
  // stopped item on air, so the insert, manual next, pool insert and cuepoint arms -- all of which wait
  // for currentAssetId === "" -- were skipped at every duration-bound boundary (Move next waited one more
  // item), and an insert the exit just cleared was started again. Wait for the exit's runtime write, then
  // read what it left (M74).
  if (processRunningAtCycleStart && !isPlayoutProcessRunning()) {
    await pendingPlayoutExitUpdate;
    await reapplyFailedPlayoutExitWrite();
    state = await readAppState();
  }
  let selection: SelectionResult = choosePlaybackCandidate(state, scheduleNow);

  const skippedAtSelection = isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "";
  const removedNextAtSelection = isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "";
  const insertAfterSelection = decideInsertAfterSelection({
    insertStatus: state.playout.insertStatus,
    selectionReasonCode: selection.reasonCode,
    // A Live Bridge takeover ends the insert too (M78): left in place, the insert on air at the takeover
    // started again from 0 after the release, and a pending one aired whenever the bridge was released.
    selectionIsLive: selection.queueKind === "live",
    insertAvailable: state.assets.some(
      (asset) =>
        asset.id === state.playout.insertAssetId &&
        asset.status === "ready" &&
        asset.id !== skippedAtSelection &&
        asset.id !== removedNextAtSelection
    )
  });
  if (insertAfterSelection.clear) {
    if (insertAfterSelection.dropReason !== "") {
      await recordDroppedInsert({ state, reason: insertAfterSelection.dropReason, selectionReasonCode: selection.reasonCode });
    } else if (selection.queueKind === "live") {
      // It aired, so it is not a drop; the takeover that cut it is worth a line all the same.
      logRuntimeEvent("playout.insert.ended", { assetId: state.playout.insertAssetId, reason: "live-bridge" });
    }
    // Only the insert this cycle read: a Play now the admin wrote since then is the next cycle's to judge.
    const clearedInsertAssetId = state.playout.insertAssetId;
    const clearedInsertRequestedAt = state.playout.insertRequestedAt;
    await updatePlayoutRuntime((playout) =>
      playout.insertAssetId === clearedInsertAssetId && playout.insertRequestedAt === clearedInsertRequestedAt
        ? {
            ...playout,
            insertAssetId: "",
            insertRequestedAt: "",
            insertStatus: "",
            heartbeatAt: new Date().toISOString(),
            message: "The pending insert is no longer available. Returning to scheduled playout."
          }
        : playout
    );
    state = await readAppState();
    selection = choosePlaybackCandidate(state, scheduleNow);
  }

  if (state.playout.manualNextAssetId !== "" && selection.reasonCode !== "manual_next") {
    const manualNextAsset = state.assets.find(
      (asset) =>
        asset.id === state.playout.manualNextAssetId &&
        asset.status === "ready" &&
        asset.includeInProgramming !== false &&
        asset.id !== (isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "") &&
        asset.id !== (isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "")
    );

    if (!manualNextAsset) {
      await updatePlayoutRuntime((playout) => ({
        ...playout,
        manualNextAssetId: "",
        manualNextRequestedAt: "",
        heartbeatAt: new Date().toISOString(),
        message: "The requested next item is no longer available. Returning to the scheduled queue."
      }));
      state = await readAppState();
      selection = choosePlaybackCandidate(state, scheduleNow);
    }
  }

  if (!destination || playoutTargets.length === 0 || !outputTarget.output) {
    if (state.playout.insertStatus === "pending") {
      await recordDroppedInsert({ state, reason: "destination-missing", selectionReasonCode: selection.reasonCode });
    }
    await stopPlayoutProcess("destination-missing");
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Playout destination is not configured",
      message:
        "Configure at least one enabled output with an RTMP URL and stream key so the worker can build an active multi-output group.",
      fingerprint: "playout.output.missing"
    });

    await updatePlayoutRuntime((playout) => ({
      ...playout,
      status: "degraded",
      transitionTargetKind: "",
      transitionTargetAssetId: "",
      transitionTargetTitle: "",
      transitionReadyAt: "",
      currentAssetId: "",
      currentTitle: "",
      desiredAssetId: "",
      queueItems: [],
      // The insert this cycle read is dropped; a Play now written since stands (M89).
      ...decideFailedCycleInsert({ consumed: state.playout, row: playout }),
      processPid: 0,
      processStartedAt: "",
      currentStartOffsetSeconds: 0,
      heartbeatAt: new Date().toISOString(),
      selectionReasonCode: "destination_missing",
      fallbackTier: "none",
      message: "No active multi-output RTMP destination group is configured."
    }));
    return;
  }

  await resolveIncident("playout.output.missing", "Playout destination is configured.");

  // The pending action this cycle carries out. Its writes clear only this one: a Refresh or queue rebuild
  // the admin asks for while the cycle runs is the next cycle's (M89, decideCycleEndPendingAction).
  const consumedPendingAction: PendingActionFields = {
    pendingAction: state.playout.pendingAction,
    pendingActionRequestedAt: state.playout.pendingActionRequestedAt
  };
  // A Refresh and a queue rebuild asked for one after the other are both carried out (M120,
  // addPendingPlayoutAction); the last write of the two clears the request.
  const pendingRefresh = pendingPlayoutActionIncludes(state.playout.pendingAction, "refresh");
  const pendingRebuild = pendingPlayoutActionIncludes(state.playout.pendingAction, "rebuild_queue");
  if (pendingRefresh) {
    if (playoutProcess && !playoutProcess.killed && state.playout.liveBridgeStatus === "active") {
      if (state.overlay.enabled) {
        await writeOnAirOverlay(state, null, "live", {
          liveBridge: {
            title: state.playout.liveBridgeLabel || state.playout.currentTitle,
            inputType: state.playout.liveBridgeInputType
          }
        });
      } else {
        await writeStandbySlate(state, "live", { scene: false });
      }
    } else if (playoutProcess && !playoutProcess.killed && state.playout.currentAssetId) {
      const currentAsset = state.assets.find((asset) => asset.id === state.playout.currentAssetId) ?? null;
      if (currentAsset && state.overlay.enabled) {
        await writeOnAirOverlay(state, currentAsset, state.playout.queueItems[0]?.kind || "asset");
      } else {
        // A programme is on air: the slate's text file is refreshed, the picture stays the programme's.
        await writeStandbySlate(state, state.playout.queueItems[0]?.kind || "standby", { scene: false });
      }
    } else {
      await writeStandbySlate(state, state.playout.queueItems[0]?.kind || "standby");
    }

    await updatePlayoutRuntime((playout) => ({
      ...playout,
      ...(pendingRebuild ? {} : decideCycleEndPendingAction({ consumed: consumedPendingAction, row: playout })),
      heartbeatAt: new Date().toISOString(),
      message: "Broadcast refresh completed."
    }));
    state = await readAppState();
  }
  if (pendingRebuild) {
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      nextAssetId: "",
      nextTitle: "",
      transitionTargetKind: "",
      transitionTargetAssetId: "",
      transitionTargetTitle: "",
      transitionReadyAt: "",
      queuedAssetIds: [],
      queueItems: [],
      ...decideCycleEndPendingAction({ consumed: consumedPendingAction, row: playout }),
      heartbeatAt: new Date().toISOString(),
      message: "Broadcast queue rebuild completed."
    }));
    state = await readAppState();
  }

  const liveBridgeActive =
    state.playout.liveBridgeInputUrl !== "" &&
    (state.playout.liveBridgeStatus === "pending" || state.playout.liveBridgeStatus === "active");
  const playoutReconnect = getPlayoutReconnectRuntimeConfig();
  const reconnectActive =
    !STREAM247_RELAY_ENABLED &&
    !liveBridgeActive &&
    state.playout.restartRequestedAt !== "" &&
    Date.now() - new Date(state.playout.restartRequestedAt).getTime() < playoutReconnect.windowMs;
  const reconnectDue =
    !STREAM247_RELAY_ENABLED &&
    !liveBridgeActive &&
    !reconnectActive &&
    state.playout.processStartedAt !== "" &&
    Date.now() - new Date(state.playout.processStartedAt).getTime() >= playoutReconnect.intervalMs;

  if (reconnectDue) {
    await stopPlayoutProcess("scheduled-reconnect");
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      restartRequestedAt: new Date().toISOString(),
      message: `Scheduled ${playoutReconnect.intervalHours}h reconnect is starting.`
    }));
    state = await readAppState();
  }

  // What the selection picked before the reconnect slate took its place: the item a restart request of
  // direct mode was for, which only the as-run row reads (M76).
  let selectedBeforeSlateAssetId = "";
  // The selection the slate replaced, for a retry it covers (M120, decideInputOpenRetryAtSlate).
  const selectedBeforeSlate = {
    assetId: selection.asset?.id ?? "",
    reasonCode: selection.reasonCode as string,
    isRetry: Boolean(selection.inputOpenRetry)
  };
  let slateTakesCycle: "" | "reconnect" | "standby" = "";
  if (
    shouldShowReconnectSlate({
      relayEnabled: STREAM247_RELAY_ENABLED,
      liveBridgeActive,
      reconnectActive,
      restartRequested: state.playout.restartRequestedAt !== ""
    })
  ) {
    await writeStandbySlate(state, "reconnect");
    selectedBeforeSlateAssetId = selection.asset?.id ?? "";
    slateTakesCycle = "reconnect";
    selection = {
      asset: null,
      queueKind: "reconnect",
      insertTrigger: "",
      cuepointKey: "",
      cuepointOffsetSeconds: 0,
      liveBridgeInputUrl: "",
      liveBridgeInputType: "",
      liveBridgeLabel: "",
      reason: "Scheduled reconnect window is active. Standby slate is on air.",
      lifecycleStatus: "reconnecting" as const,
      reasonCode: "scheduled_reconnect" as const,
      fallbackTier: "standby" as const
    };
  } else if (selection.queueKind !== "live" && !selection.asset) {
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "No playable asset available",
      message: selection.reason,
      fingerprint: "playout.no-asset"
    });
    await writeStandbySlate(state, "standby");
    slateTakesCycle = "standby";
    selection = {
      asset: null,
      queueKind: "standby",
      insertTrigger: "",
      cuepointKey: "",
      cuepointOffsetSeconds: 0,
      liveBridgeInputUrl: "",
      liveBridgeInputType: "",
      liveBridgeLabel: "",
      reason: "No playable asset is available. Standby replay slate is on air.",
      lifecycleStatus: "standby" as const,
      reasonCode: "standby" as const,
      fallbackTier: "standby" as const
    };
  }

  // An owed retry that a slate takes the place of is kept for after the slate or dropped, with a log line
  // either way (M120).
  const retryAtSlate = decideInputOpenRetryAtSlate({
    retry: inputOpenRetry,
    slate: slateTakesCycle,
    selectedAssetId: selectedBeforeSlate.assetId,
    selectedReasonCode: selectedBeforeSlate.reasonCode,
    selectedIsRetry: selectedBeforeSlate.isRetry,
    selectedLive: selection.queueKind === "live",
    nowMs: Date.now()
  });
  inputOpenRetry = retryAtSlate.next;
  if (retryAtSlate.event !== "") {
    logRuntimeEvent(retryAtSlate.event, { assetId: retryAtSlate.assetId, reason: retryAtSlate.reason });
  }

  // The retry is used up once a cycle goes on to start it: a further failure of the item is final.
  const selectionIsOpenRetry = Boolean(selection.inputOpenRetry && selection.asset && inputOpenRetry?.assetId === selection.asset.id);
  if (selectionIsOpenRetry && inputOpenRetry) {
    inputOpenRetry = { ...inputOpenRetry, retried: true, reasonCode: selection.reasonCode };
    logRuntimeEvent("playout.input.retry", { assetId: inputOpenRetry.assetId });
  }

  let resolvedSelection: ResolvedPlayableMedia | null = null;
  // The breakers after this cycle's failed inline resolve was recorded (M75), null when nothing was.
  let breakersAfterFailedResolve: SourceBreakerRecord[] | null = null;
  // The failed inline resolve of this cycle's pick, for quarantine to count with the queue's (M112).
  const selectionProbeOutcomes: QueueProbeOutcome<AssetRecord>[] = [];
  // A dated block's takeover waits for its pick: the item on air keeps its input (decideTakeoverPrepareFailure).
  let scheduleTakeoverDeferral: { takeover: ScheduleTakeover; pickAssetId: string; pendingDownload: boolean; error: string } | null =
    null;
  // The programme already on air keeps its input (playout-boundary.ts: shouldKeepRunningInput). A
  // re-resolve here could only fail it off air, never improve it.
  const keepRunningInput =
    selection.asset !== null &&
    shouldKeepRunningInput({
      processRunning: isPlayoutProcessRunning(),
      targetMatches: isMatchingRunningTarget({
        selection,
        destinationIds: playoutTargets.map((entry) => entry.destination.id)
      }),
      restartRequested: state.playout.restartRequestedAt !== ""
    });
  if (selection.asset && !keepRunningInput) {
    const failedAsset = selection.asset;
    const failedReasonCode = selection.reasonCode;
    // A scheduled insert that is bridged or fails here is skipped once (M94, skipScheduledInsert).
    const scheduledInsertAttempt = scheduledInsertAttemptOf(selection);
    // Its once-more start after an open failure, which has no trigger: a failure here is final and reported.
    const failedInsertRetry = isFailedScheduledInsertRetry({
      selectionIsOpenRetry,
      reasonCode: selection.reasonCode,
      insertTrigger: selection.insertTrigger
    });
    // Set while the local bridge is resolved: an error then is the bridge's, and the insert was bridged.
    let bridgingInsert = false;
    try {
      // Reuse the input already resolved by the off-boundary queue prefetch
      // (getPlayableQueuedAssets warms queueProbeCache during prior cycles while the
      // current asset is still playing). Without this, a Twitch-VOD cache / yt-dlp resolve
      // runs inline at the asset boundary and leaves playout idle with an empty currentAsset
      // (broadcastReady=false) until it completes. On a cache miss we fall through to the
      // same inline resolve, so this is never worse than before.
      const boundaryProbe = getFreshProbeCache(failedAsset.id);
      const boundaryDecision = decideBoundaryPlaybackInput(boundaryProbe, failedAsset.id);
      if (boundaryDecision.source === "cache" && boundaryProbe) {
        selection = { ...selection, asset: failedAsset };
        resolvedSelection = mediaFromProbe(boundaryProbe);
      } else {
        // Cache miss → a cold expensive remote resolve is needed. (B) If no playout process is
        // currently running — a failed exit OR a clean natural-boundary exit — bridge to the
        // instant local fallback now so broadcastReady stays up (feed covered) instead of going
        // dark for the ~60-120s cold resolve. The fallback restarts in seconds; on the next cycle
        // the scheduled asset resolves while fallback covers the feed, then playout switches to it
        // once ready. v1.5.13's prefetch cap and the 300s stall guard are untouched.
        const assetExpensive = isExpensiveQueueResolve(failedAsset);
        const broadcastDown = isBroadcastCoverageDown({
          playoutProcessRunning: playoutProcess !== null && playoutProcess.exitCode === null && !playoutProcess.killed
        });
        const bridgePlan =
          assetExpensive && broadcastDown
            ? planRecoveryAfterPlaybackPreparationFailure(state.assets, failedAsset, poolSourceGate(state).heldSourceIds)
            : null;
        const bridgeAsset =
          bridgePlan && bridgePlan.asset && !isExpensiveQueueResolve(bridgePlan.asset) ? bridgePlan.asset : null;
        if (
          bridgeAsset &&
          bridgePlan &&
          shouldBridgeToFallbackBeforeResolve({
            assetExpensive,
            cacheWarm: false,
            broadcastDown,
            fallbackAvailable: Boolean(bridgeAsset)
          })
        ) {
          bridgingInsert = scheduledInsertAttempt !== null || failedInsertRetry;
          const bridged = await resolveAssetPlaybackInput(bridgeAsset);
          logRuntimeEvent("playout.boundary.fallback_bridge", {
            scheduledAssetId: failedAsset.id,
            fallbackAssetId: bridged.asset.id,
            fallbackTier: bridgePlan.fallbackTier
          });
          selection = {
            asset: bridged.asset,
            queueKind: "asset",
            insertTrigger: "",
            cuepointKey: "",
            cuepointOffsetSeconds: 0,
            liveBridgeInputUrl: "",
            liveBridgeInputType: "",
            liveBridgeLabel: "",
            reason: "Bridged to local fallback while the scheduled asset re-resolves.",
            lifecycleStatus: "recovering" as const,
            reasonCode: bridgePlan.reasonCode,
            fallbackTier: bridgePlan.fallbackTier
          };
          resolvedSelection = bridged.media;
          if (scheduledInsertAttempt) {
            state = await skipScheduledInsert({ state, attempt: scheduledInsertAttempt, reason: "bridged", now: scheduleNow });
          }
          // The retry of an item that failed to open is still owed while the bridge covers its resolve.
          if (selectionIsOpenRetry && inputOpenRetry?.assetId === failedAsset.id) {
            inputOpenRetry = { ...inputOpenRetry, retried: false, bridgeAssetId: bridged.asset.id };
          }
          requestImmediatePlayoutCycle("boundary-fallback-bridge");
        } else {
          let prepared: Awaited<ReturnType<typeof resolveAssetPlaybackInput>> | null = null;
          try {
            prepared = await resolveAssetPlaybackInput(failedAsset);
          } catch (error) {
            breakersAfterFailedResolve = await recordSelectionResolveOutcome(failedAsset, "failed", error);
            // The pool passes over the pick from the next cycle on, and quarantine counts it (M112).
            const passedOver = recordSelectionResolveFailure(failedAsset, failedReasonCode, error);
            if (passedOver) {
              selectionProbeOutcomes.push(passedOver);
            }
            // A takeover's pick that cannot be prepared yet leaves the item on air where it is
            // (decideTakeoverPrepareFailure): no recovery plan, and the run before the boundary is recorded
            // below, so the next cycle tries the takeover again while the prefetch warms the pick.
            const takeover = selection.scheduleTakeover;
            const held = takeover ? choosePlaybackCandidate(state, scheduleNow, { setTakeoverAside: true }) : null;
            if (
              !takeover ||
              !held ||
              decideTakeoverPrepareFailure({
                takeover: true,
                processRunning: isPlayoutProcessRunning(),
                restartRequested: state.playout.restartRequestedAt !== "",
                heldAssetId: held.asset?.id ?? "",
                runningAssetId: playoutAssetId
              }) !== "hold"
            ) {
              throw error;
            }
            scheduleTakeoverDeferral = {
              takeover,
              pickAssetId: failedAsset.id,
              pendingDownload: error instanceof TwitchVodCachePendingError,
              error: (error instanceof Error ? error.message : String(error)).slice(0, 300)
            };
            selection = held;
          }
          if (prepared) {
            await recordSelectionResolveOutcome(failedAsset, "ok");
            selection = { ...selection, asset: prepared.asset };
            resolvedSelection = prepared.media;
          }
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown Twitch VOD cache preparation error.";
      // An operator insert that cannot be prepared (an uncached Twitch VOD with remote fallback off, a
      // YouTube item yt-dlp cannot resolve) is the insert's failure, not the programme's: the item on air
      // stays and the insert is dropped. The recovery plan below used to take the healthy item off air
      // for a fallback and then retry the insert every cycle (M74). With nothing on air the recovery plan
      // still runs, so the channel is not left dark. An insert that is itself on air and fails to prepare
      // for a Restart is the programme's failure and was not dropped before it aired: the recovery plan
      // covers it. Once that fallback is on air the insert is ended here, since nothing else would end it
      // (decideInsertAfterPrepareFailure): it was selected and resolved again on every cycle.
      const insertFailure = decideInsertAfterPrepareFailure({
        selectionReasonCode: failedReasonCode,
        insertStatus: state.playout.insertStatus,
        insertAssetId: state.playout.insertAssetId,
        processRunning: isPlayoutProcessRunning(),
        currentAssetId: state.playout.currentAssetId
      });
      if (insertFailure !== "recover") {
        const insertTitle = buildAssetDisplayTitle(failedAsset) || failedAsset.id;
        if (insertFailure === "drop") {
          await recordDroppedInsert({ state, reason: "prepare-failed", selectionReasonCode: failedReasonCode, error: message });
        } else {
          // It aired, so it is not a drop (the audit row of a drop says "before it aired").
          logRuntimeEvent("playout.insert.ended", { assetId: failedAsset.id, reason: "prepare-failed", error: message.slice(0, 300) });
          await appendAuditEvent(
            "playout.insert.ended",
            `Insert ${insertTitle} could not be prepared again after it left the air and was ended (prepare-failed: ${message.slice(0, 300)}).`
          );
        }
        await updatePlayoutRuntime((playout) => ({
          ...playout,
          // Only the request this cycle read: the same item asked for again meanwhile stands (M89).
          ...(playout.insertAssetId === failedAsset.id ? decideFailedCycleInsert({ consumed: state.playout, row: playout }) : {}),
          heartbeatAt: new Date().toISOString(),
          message:
            insertFailure === "drop"
              ? `Insert ${insertTitle} could not be prepared and was dropped: ${message.slice(0, 200)}`
              : `Insert ${insertTitle} could not be prepared again and was ended: ${message.slice(0, 200)}`
        }));
        // The next cycle selects without the insert and keeps the running item's input as it is.
        requestImmediatePlayoutCycle("insert-prepare-failed");
        return;
      }
      if (scheduledInsertAttempt) {
        state = await skipScheduledInsert(
          bridgingInsert
            ? { state, attempt: scheduledInsertAttempt, reason: "bridged", now: scheduleNow }
            : { state, attempt: scheduledInsertAttempt, reason: "prepare-failed", error: message, now: scheduleNow }
        );
      } else if (failedInsertRetry) {
        await reportScheduledInsertOpenFailed(failedAsset.id, message, bridgingInsert ? "bridged" : "prepare-failed");
      }
      await upsertIncident({
        scope: "playout",
        severity: "warning",
        title: isTwitchVodAsset(failedAsset) ? "Twitch VOD cache preparation failed" : "Asset playback preparation failed",
        message,
        fingerprint: isTwitchVodAsset(failedAsset) ? "playout.twitch-cache.failed" : "playout.asset-preparation.failed"
      });
      // Held as of the failed resolve, not as of the cycle's snapshot (combination review): a half-open
      // source whose trial has just failed is a trial source in the snapshot and held in the database.
      // From the snapshot, the generic tiers of a channel without a global fallback or a library file
      // picked another item of that source, which failed like the trial and left the standby slate on
      // air for the cycle where an item of another source would have played.
      const recoveryPlan = planRecoveryAfterPlaybackPreparationFailure(
        state.assets,
        failedAsset,
        sourceBreakerGate(breakersAfterFailedResolve ?? state.sourceBreakers, Date.now()).heldSourceIds
      );
      if (recoveryPlan.asset) {
        try {
          const recovered = await resolveAssetPlaybackInput(recoveryPlan.asset);
          selection = {
            asset: recovered.asset,
            queueKind: "asset",
            insertTrigger: "",
            cuepointKey: "",
            cuepointOffsetSeconds: 0,
            liveBridgeInputUrl: "",
            liveBridgeInputType: "",
            liveBridgeLabel: "",
            reason: recoveryPlan.reason,
            lifecycleStatus: "recovering" as const,
            reasonCode: recoveryPlan.reasonCode,
            fallbackTier: recoveryPlan.fallbackTier
          };
          resolvedSelection = recovered.media;
        } catch {
          await writeStandbySlate(state, "standby");
          selection = {
            asset: null,
            queueKind: "standby",
            insertTrigger: "",
            cuepointKey: "",
            cuepointOffsetSeconds: 0,
            liveBridgeInputUrl: "",
            liveBridgeInputType: "",
            liveBridgeLabel: "",
            reason: recoveryPlan.reason,
            lifecycleStatus: "standby" as const,
            reasonCode: "standby" as const,
            fallbackTier: "standby" as const
          };
        }
      } else {
        await writeStandbySlate(state, "standby");
        selection = {
          asset: null,
          queueKind: "standby",
          insertTrigger: "",
          cuepointKey: "",
          cuepointOffsetSeconds: 0,
          liveBridgeInputUrl: "",
          liveBridgeInputType: "",
          liveBridgeLabel: "",
          reason: recoveryPlan.reason,
          lifecycleStatus: "standby" as const,
          reasonCode: "standby" as const,
          fallbackTier: "standby" as const
        };
      }
    }
  }

  if (selection.queueKind === "live") {
    if (state.overlay.enabled) {
      await writeOnAirOverlay(state, null, "live", {
        liveBridge: { title: selection.liveBridgeLabel, inputType: selection.liveBridgeInputType }
      });
    }
    await resolveIncident("playout.no-asset", "Live Bridge is on air.");
    await resolveIncident("playout.live-bridge.exit", "Live Bridge input is healthy.");
  } else if (selection.asset) {
    if (state.overlay.enabled) {
      await writeOnAirOverlay(
        state,
        selection.asset,
        selection.reasonCode === "operator_insert" || selection.reasonCode === "scheduled_insert" ? "insert" : "asset"
      );
    }
    await resolveIncident("playout.no-asset", "A playable asset is available again.");
  }

  const crashLoopPlayableSelected = Boolean(selection.asset || selection.queueKind === "live");
  if (!state.playout.crashLoopDetected) {
    crashLoopHold = null;
  } else if (crashLoopHold === null) {
    const nowMs = Date.now();
    crashLoopHold = { sinceMs: nowMs, plan: crashLoopResetBackoff.plan(nowMs) };
    logRuntimeEvent("playout.crash_loop.hold", {
      attempt: crashLoopHold.plan.attempt,
      backoffMs: crashLoopHold.plan.delayMs,
      playableSelected: crashLoopPlayableSelected
    });
  }
  const crashLoopResumeAtMs = crashLoopHold ? crashLoopHold.sinceMs + crashLoopHold.plan.delayMs : 0;

  if (
    state.playout.crashLoopDetected &&
    crashLoopPlayableSelected &&
    !state.playout.restartRequestedAt &&
    Date.now() >= crashLoopResumeAtMs
  ) {
    crashLoopResetBackoff.recordRestart(Date.now());
    crashLoopHold = null;
    await stopPlayoutProcess("crash-loop-reset");
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      crashLoopDetected: false,
      crashCountWindow: 0,
      restartRequestedAt: new Date().toISOString(),
      lastError: "",
      status: "recovering",
      message: "A playable asset is available again. Playout is restarting automatically."
    }));
    state = await readAppState();
  }

  if (state.playout.crashLoopDetected && !state.playout.restartRequestedAt) {
    await upsertIncident({
      scope: "playout",
      severity: "critical",
      title: "Playout crash-loop protection is active",
      // What to do, not only that something must be done (M90): the action itself comes from the
      // catalogue in @stream247/core, so the card and this message cannot disagree.
      // Since M103 the first sentence says whether playout restarts by itself (a playable item is
      // selected and the backoff runs) or waits for one; the action stays, it also skips the wait.
      message: `${describeCrashLoopHold({
        playableSelected: crashLoopPlayableSelected,
        plan: crashLoopHold?.plan ?? { delayMs: 0, attempt: 1 },
        resumeAtMs: crashLoopResumeAtMs
      })} ${describeIncidentOperatorAction("playout.crash-loop")}`,
      fingerprint: "playout.crash-loop"
    });
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      status: "degraded",
      transitionTargetKind: "",
      transitionTargetAssetId: "",
      transitionTargetTitle: "",
      transitionReadyAt: "",
      heartbeatAt: new Date().toISOString(),
      selectionReasonCode: "ffmpeg_crash_loop",
      message: "Crash-loop protection is active."
    }));
    return;
  }

  await resolveIncident("playout.crash-loop", "Playout crash-loop protection is not active.");

  const restartRequested = Boolean(state.playout.restartRequestedAt) && selection.queueKind !== "live";
  // What this cycle's writes may clear (M89, H4): the restart flag it decided on above and the pending
  // action it carried out at the top. A newer press written while the cycle runs stays for the next cycle.
  const consumedRequests = { restartRequestedAt: state.playout.restartRequestedAt, ...consumedPendingAction };
  // The operator insert this cycle selected from, which a failed start below drops; not a newer Play now.
  const consumedInsert: InsertFields = {
    insertAssetId: state.playout.insertAssetId,
    insertRequestedAt: state.playout.insertRequestedAt,
    insertStatus: state.playout.insertStatus
  };
  // The block the selection judged, from the same instant (scheduleNow).
  const currentScheduleItem = getCurrentScheduleItem(state, scheduleNow);
  // A takeover that waits, for its pick to be prepared or for the block to have one, keeps the item on air
  // and the run before the boundary (the end write below), so the next cycle sees the boundary again. One
  // line when it starts to wait; an archive download can take an hour of cycles.
  const waitingTakeover = scheduleTakeoverDeferral?.takeover ?? selection.scheduleTakeoverWaiting ?? null;
  if (waitingTakeover && loggedWaitingTakeoverRunKey !== waitingTakeover.toRunKey) {
    loggedWaitingTakeoverRunKey = waitingTakeover.toRunKey;
    logRuntimeEvent("playout.schedule.takeover_deferred", {
      edge: waitingTakeover.edge,
      fromRunKey: waitingTakeover.fromRunKey,
      toRunKey: waitingTakeover.toRunKey,
      onAirAssetId: playoutAssetId,
      reason: scheduleTakeoverDeferral ? "prepare-failed" : "no-item",
      ...(scheduleTakeoverDeferral
        ? {
            pickAssetId: scheduleTakeoverDeferral.pickAssetId,
            pendingDownload: scheduleTakeoverDeferral.pendingDownload,
            error: scheduleTakeoverDeferral.error
          }
        : {})
    });
  }
  // One line per dated block's start or end (R7): the end write below records the new run, so the next
  // cycle no longer sees the boundary. With an operator arm on air the line names it, and nothing was cut.
  const scheduleTakeover =
    !waitingTakeover && isPlayoutProcessRunning() ? getScheduleTakeover(state, currentScheduleItem, scheduleNow) : null;
  if (scheduleTakeover) {
    logRuntimeEvent("playout.schedule.takeover", {
      edge: scheduleTakeover.edge,
      fromRunKey: scheduleTakeover.fromRunKey,
      toRunKey: scheduleTakeover.toRunKey,
      onAirAssetId: state.playout.currentAssetId,
      selectedAssetId: selection.asset?.id ?? "",
      selectionReasonCode: selection.reasonCode
    });
  }
  const currentAudioLane = resolvePoolAudioLane({
    state,
    poolId: currentScheduleItem?.poolId,
    queueKind: selection.queueKind,
    reasonCode: selection.reasonCode
  });
  // M57 stage 2, Etappes B–D: decide the live-source attach for this cycle (logged on change) once
  // the selection is final, so the relay presence poll runs only when the upcoming programme is an
  // ASSET — never during a live bridge or standby slate, which can never carry a PiP. Null leaves the
  // source on the stage-1 snapshot panel; a non-null intent is consumed only when a process actually
  // (re)starts, so an already-running target is never restarted mid-asset to attach — the attach
  // lands at the next natural boundary instead.
  const selectionIsAsset = selection.queueKind !== "live" && Boolean(selection.asset);
  const liveSourceAttach = await resolveLiveSourceAttach(state.managedConfig, selectionIsAsset);
  const manualNextQueueAsset =
    state.playout.manualNextAssetId !== "" && state.playout.manualNextAssetId !== selection.asset?.id
      ? state.assets.find(
          (asset) =>
            asset.id === state.playout.manualNextAssetId &&
            asset.status === "ready" &&
            asset.includeInProgramming !== false &&
            asset.id !== (isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "") &&
            asset.id !== (isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "")
        ) ?? null
      : null;
  // Only the cycle that starts a scheduled match stores it as the position (the cursor write further down
  // uses the same value). An item that is already running and was never stored -- an archive another pool
  // on the same source started, or a manual next that runs on -- leaves the position alone, and
  // selectPoolAsset picks from there when it ends; walking on from it would warm and announce an item
  // that is not next. A running item that IS the stored pointer gives the same walk either way.
  // The retry of an item that failed to open (M94) does not take the position again: the pool already
  // stored it when the item first started, and after a bridge the runtime names the bridge, not the item.
  // Nor does an item continued after a cut (M124): the pool stored it when it first started.
  const selectionTakesPosition = !selectionIsOpenRetry && selection.resumeStartSeconds === undefined && selectionTakesPoolPosition({
    selectionReasonCode: selection.reasonCode,
    selectedAssetId: selection.asset?.id ?? "",
    runtimeCurrentAssetId: state.playout.currentAssetId,
    runtimeReasonCode: state.playout.selectionReasonCode
  });
  // While a Play now / Insert or a Pin is on air the pool's next items are warmed too (from the stored
  // position, which the operator item does not move): without it the probe of the pool's next item
  // expired during an insert longer than five minutes, and the insert's end became a cold boundary --
  // the local fallback bridged onto air, or a resolve with nothing on air (M74 review).
  const poolQueueScanned = Boolean(
    currentScheduleItem?.poolId &&
      (selection.queueKind === "live" ||
        (selection.asset &&
          (selection.reasonCode === "scheduled_match" ||
            selection.reasonCode === "scheduled_insert" ||
            selection.reasonCode === "graceful_handoff" ||
            selection.reasonCode === "manual_next" ||
            selection.reasonCode === "operator_insert" ||
            selection.reasonCode === "operator_override")))
  );
  // The pool's interrupted item comes next when something else is on air now (an insert, a Pin, a Live
  // Bridge, a fallback): the pool continues it before its next pick (M124), so the queue and the Next card
  // name it, and its input is warmed. A queued Move next still comes first, as the selection takes it first.
  const resumeQueueAsset =
    currentScheduleItem?.poolId && poolQueueScanned
      ? selectPoolResumeItem(state, currentScheduleItem.poolId, {
          skippedAssetId: isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "",
          removedNextAssetId: isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : "",
          runningAssetId: selection.asset?.id ?? "",
          nowMs: scheduleNow.getTime()
        })?.asset ?? null
      : null;
  const rawQueueAssets = prioritizeManualNextAsset(
    prioritizeManualNextAsset(
      currentScheduleItem?.poolId && poolQueueScanned
        ? getPoolPlaybackQueue(
          state,
          currentScheduleItem.poolId,
          isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "",
          {
            currentAssetId: selection.asset?.id ?? "",
            currentStartsPool: selectionTakesPosition,
            removedNextAssetId: isTimestampActive(state.playout.removeNextUntil) ? state.playout.removeNextAssetId : ""
          }
        )
        : [],
      resumeQueueAsset
    ),
    manualNextQueueAsset
  );
  // While broadcast coverage is down (no running playout process — clean or failed boundary),
  // the prefetch must not await any expensive remote resolve before startOrSwitchPlayout below
  // restores coverage; the queue warms on the immediate follow-up cycle instead (see the
  // deferredExpensive wake at the end of this cycle).
  const prefetchBudget = decideQueuePrefetchBudget({
    coverageDown: !isPlayoutProcessRunning(),
    defaultBudget: MAX_EXPENSIVE_QUEUE_RESOLVES_PER_CYCLE
  });
  const {
    playableQueue,
    prefetchedAsset,
    prefetchStatus,
    prefetchError,
    probeOutcomes: scannedProbeOutcomes,
    scannedSourceIds,
    deferredExpensive
  } =
    await getPlayableQueuedAssets(rawQueueAssets, {
      expensiveBudget: prefetchBudget,
      // Under the same conditions as the pool's queue: never ahead of a fallback or the standby slate.
      warmOnly: poolQueueScanned ? planScheduledInsertWarm({ state, currentScheduleItem, selection, selectionTakesPosition }) : [],
      // Only with something on air: a trial never stands between a boundary and the next start.
      reprobe: isPlayoutProcessRunning() ? selectQuarantineReprobesOf(state) : []
    });
  const queueItems = buildRuntimeQueueItems({
    state,
    selection,
    currentScheduleItem,
    playableQueue
  });
  const activeQueueItem = queueItems[0] ?? null;
  const nextQueueItem = queueItems[1] ?? null;
  const targetAlreadyRunning = isMatchingRunningTarget({
    selection,
    destinationIds: playoutTargets.map((entry) => entry.destination.id)
  });

  if (!currentAudioLane) {
    await resolveIncident("playout.audio-lane.failed", "Audio lane is not active.");
  }

  // What the scan learned, minus the failures of the channel's own network outage (M82): both counters
  // below take this one list, so an outage is counted neither per item nor per source. The queue itself
  // is untouched -- an item that could not be prepared is still not in playableQueue.
  const probeOutcomes = await dropNetworkOutageOutcomes(scannedProbeOutcomes, "queue");
  // The pick's failed inline resolve counts for quarantine too (M112), under the same outage rule; not for
  // the breaker, which recordSelectionResolveOutcome has told already.
  const selectionOutcomes = (await dropNetworkOutageOutcomes(selectionProbeOutcomes, "selection")).filter(
    (selected) => !probeOutcomes.some((probed) => probed.asset.id === selected.asset.id)
  );
  // The probe is the only place that learns an item cannot be played before it is due on air, so what it
  // learns is written to the asset -- per item, decided by planAssetProbeUpdates, which is a tested
  // function precisely because the first cut of this did it per cycle and lost the failures.
  const probePlan = planAssetProbeUpdates(
    [...probeOutcomes, ...selectionOutcomes].map((probed) => ({
      assetId: probed.asset.id,
      sourceId: probed.asset.sourceId,
      title: probed.asset.title,
      outcome: probed.outcome,
      error: probed.error,
      current: {
        playbackProbeFailures: probed.asset.playbackProbeFailures,
        playbackProbeError: probed.asset.playbackProbeError,
        playbackProbedAt: probed.asset.playbackProbedAt
      },
      reprobe: probed.reprobe
    })),
    new Date().toISOString()
  );
  if (probePlan.updates.length > 0) {
    await updateAssetPlaybackProbeRecords(probePlan.updates);
  }
  for (const crossed of probePlan.crossed) {
    logRuntimeEvent("playout.asset.quarantined", crossed);
  }
  for (const probed of probeOutcomes.filter((entry) => entry.reprobe)) {
    logRuntimeEvent(probed.outcome === "ok" ? "playout.asset.reprobe.cleared" : "playout.asset.reprobe.failed", {
      assetId: probed.asset.id,
      sourceId: probed.asset.sourceId,
      error: probed.error.slice(0, 300)
    });
  }
  // Keyed by SOURCE, not by asset. Keying an incident by asset id is forbidden for a reason recorded on
  // playout.ffmpeg.exit: it turns one recurring fault into a list that grows with the library.
  //
  // Counted from stored state, not from this scan. A skipped item is kept out of the queue and so is
  // never probed again: counting the scan made the incident read "1 item(s)" on the DUT while all eleven
  // items of that source were skipped, and would have closed it once none of them was probed at all.
  const quarantineOverrides = new Map(probePlan.updates.map((update) => [update.id, update] as const));
  const quarantinedBySource = countQuarantinedBySource(state.assets, quarantineOverrides);
  // The source circuit breaker (M75) learns from the outcomes quarantine has just counted, each probe
  // once, so a cached result seen by twenty cycles is still one probe; only an archive still downloading
  // is left out (sourceBreakerOutcomesOf), the outage's failures being gone from the list already. On the
  // DUT on 2026-09-28 all 11 YouTube items failed; quarantine needed three failures per item, the breaker
  // needs three items.
  // A failed breaker write must not cost the rest of the cycle (switching, the queue, the incidents
  // below). The scan's outcomes are kept for the next cycle's write, and the sources the snapshot has
  // under a breaker stand in for the held set: with no source held, the per-item incident of a held
  // source re-opened for that cycle, with an onset line and its acknowledgement cleared.
  let heldSources = new Set<string>();
  try {
    heldSources = await applySourceBreakerOutcomes({ state, probeOutcomes, quarantinedBySource });
  } catch (writeError) {
    const snapshotGate = poolSourceGate(state);
    heldSources = new Set([...snapshotGate.heldSourceIds, ...snapshotGate.trialSourceIds]);
    logRuntimeEvent("playout.source-breaker.write_failed", {
      scope: "scan",
      error: writeError instanceof Error ? writeError.message : String(writeError)
    });
  }
  for (const sourceId of new Set([...probePlan.probedSourceIds, ...scannedSourceIds, ...quarantinedBySource.keys()])) {
    const quarantined = quarantinedBySource.get(sourceId);
    const sourceName = state.sources.find((entry) => entry.id === sourceId)?.name || sourceId;
    // One incident per source and cause. While the breaker holds the source, its incident is the one to
    // read and it carries the quarantine count; when the breaker closes, the count is still in the stored
    // state and this incident comes back on the next cycle with it.
    if (heldSources.has(sourceId)) {
      await resolveIncident(
        `playout.source-unplayable.${sourceId}`,
        `The whole source is held out of programming; see playout.source-breaker.${sourceId}.`
      );
    } else if (quarantined) {
      await upsertIncident({
        scope: "playout",
        severity: "warning",
        title: `${quarantined.count} item(s) from ${sourceName} are being skipped`,
        message: `${quarantined.title}: ${quarantined.error} — items that fail ${ASSET_PROBE_QUARANTINE_THRESHOLD} probes in a row stay in the library but automatic programming passes them over. Fix the source or remove the items; a clean probe clears this by itself.`,
        fingerprint: `playout.source-unplayable.${sourceId}`
      });
    } else {
      await resolveIncident(`playout.source-unplayable.${sourceId}`, "Every item from this source is playable again.");
    }
  }
  if (prefetchStatus === "failed" && prefetchError) {
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Next queued asset probe failed",
      message: prefetchError,
      fingerprint: "playout.prefetch.failed"
    });
  } else {
    await resolveIncident("playout.prefetch.failed", "Next queued asset probe succeeded.");
  }

  if (restartRequested) {
    // Restart, Skip, Pin, Play now and the fallback all reach the playout as this one stop; the as-run
    // row says which it was (M76). The stop reason itself stays, the insert and watchdog logic read it.
    asRunStopIntent = asRunRestartIntentOf({
      runningAssetId: playoutAssetId,
      skipAssetId: isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : "",
      nextAssetId: selection.asset?.id ?? "",
      selectedBeforeSlateAssetId
    });
    await stopPlayoutProcess("restart-requested");
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      crashLoopDetected: false,
      crashCountWindow: 0,
      lastError: "",
      restartRequestedAt: decideCycleEndRestartFlag({
        consumed: consumedRequests.restartRequestedAt,
        row: playout.restartRequestedAt,
        keepReconnectWindow: reconnectActive || selection.reasonCode === "scheduled_reconnect"
      })
    }));
    state = await readAppState();
  }

  // The resolve block kept the running input and resolved nothing (shouldKeepRunningInput). If that
  // process has exited since -- a natural end between the resolve and here -- starting now would
  // restart the old selection from a cold inline resolve with no bridge and no recovery. Let the next
  // cycle select and resolve properly instead; it runs at once. Found by the M68 review.
  if ((keepRunningInput || scheduleTakeoverDeferral) && !isPlayoutProcessRunning()) {
    requestImmediatePlayoutCycle("kept-input-process-exited");
    return;
  }

  // The as-run row's place in the schedule (M76): the block on air, and its pool when the pool's rotation
  // picked the item.
  const asRunSchedule = asRunScheduleContextOf({
    blockId: currentScheduleItem?.blockId ?? "",
    blockPoolId: currentScheduleItem?.poolId ?? "",
    poolSourceIds: state.pools.find((pool) => pool.id === currentScheduleItem?.poolId)?.sourceIds ?? [],
    assetSourceId: selection.asset?.sourceId ?? "",
    reasonCode: selection.reasonCode
  });

  // A pool's own pick keeps a resume point while it plays (M124); the pool is the as-run row's, which is
  // set exactly when the pool's rotation picked the item.
  const resumeOfSelection =
    selection.asset && selection.reasonCode === "scheduled_match" && asRunSchedule.poolId
      ? {
          poolId: asRunSchedule.poolId,
          startSeconds: selection.resumeStartSeconds ?? 0,
          resumed: selection.resumeStartSeconds !== undefined
        }
      : null;

  if (!playoutProcess || playoutProcess.killed || restartRequested) {
    try {
      await startOrSwitchPlayout({
        asset: selection.asset,
        resolvedAssetMedia: resolvedSelection,
        liveBridge:
          selection.queueKind === "live"
            ? {
                inputUrl: selection.liveBridgeInputUrl,
                inputType: selection.liveBridgeInputType || "rtmp",
                label: selection.liveBridgeLabel || "Live Bridge"
              }
            : null,
        audioLane: currentAudioLane,
        liveSource: liveSourceAttach,
        destinations: playoutTargets.map((entry) => entry.destination),
        outputTarget,
        updateDestinations: !STREAM247_RELAY_ENABLED,
        lifecycleStatus: selection.lifecycleStatus,
        reason: selection.reason,
        reasonCode: selection.reasonCode,
        fallbackTier: selection.fallbackTier,
        overlayEnabled: state.overlay.enabled,
        outputSettings: state.output,
        managedConfig: state.managedConfig,
        runtimeTargets: playoutTargets,
        asRun: { ...asRunSchedule, queueKind: selection.queueKind, overrideMode: state.playout.overrideMode },
        resume: resumeOfSelection,
        consumed: consumedRequests
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown playout start error.";
      await upsertIncident({
        scope: "playout",
        severity: "critical",
        title: "Playout failed to start",
        message,
        fingerprint: "playout.start.failed"
      });
      if (state.playout.insertStatus === "pending") {
        await recordDroppedInsert({ state, reason: "start-failed", selectionReasonCode: selection.reasonCode, error: message });
      }
      // A scheduled insert that cannot be started is skipped once too, or it would be due again for good.
      const startedInsert = scheduledInsertAttemptOf(selection);
      if (startedInsert) {
        state = await skipScheduledInsert({ state, attempt: startedInsert, reason: "start-failed", error: message, now: scheduleNow });
      } else if (selection.asset && isFailedScheduledInsertRetry({ selectionIsOpenRetry, reasonCode: selection.reasonCode, insertTrigger: selection.insertTrigger })) {
        await reportScheduledInsertOpenFailed(selection.asset.id, message, "start-failed");
      }
      await updatePlayoutRuntime((playout) => ({
        ...playout,
        status: "degraded",
        transitionState: "idle",
        transitionTargetKind: "",
        transitionTargetAssetId: "",
        transitionTargetTitle: "",
        transitionReadyAt: "",
        heartbeatAt: new Date().toISOString(),
        lastError: message,
        selectionReasonCode: "resolve_failed",
        fallbackTier: "none",
        nextAssetId: "",
        nextTitle: "",
        queuedAssetIds: [],
        queueItems: [],
        // The insert this cycle read is dropped above; a Play now written since stands (M89).
        ...decideFailedCycleInsert({ consumed: consumedInsert, row: playout }),
        prefetchedAssetId: "",
        prefetchedTitle: "",
        prefetchedAt: "",
        prefetchStatus: "",
        prefetchError: "",
        liveBridgeStatus: selection.queueKind === "live" ? "error" : playout.liveBridgeStatus,
        liveBridgeLastError: selection.queueKind === "live" ? message : playout.liveBridgeLastError,
        message
      }));
      return;
    }
  } else if (!targetAlreadyRunning) {
    // A Skip that reaches here without its restart flag (until M89 the end write of a cycle in flight erased
    // it) arrives as a plain switch (asRunSwitchIntentOf); the as-run row still says skip. Set for the stop
    // startOrSwitchPlayout makes next, and cleared by that process's exit like the restart intent.
    asRunStopIntent = asRunSwitchIntentOf({
      runningAssetId: playoutAssetId,
      skipAssetId: isTimestampActive(state.playout.skipUntil) ? state.playout.skipAssetId : ""
    });
    try {
      await startOrSwitchPlayout({
        asset: selection.asset,
        resolvedAssetMedia: resolvedSelection,
        liveBridge:
          selection.queueKind === "live"
            ? {
                inputUrl: selection.liveBridgeInputUrl,
                inputType: selection.liveBridgeInputType || "rtmp",
                label: selection.liveBridgeLabel || "Live Bridge"
              }
            : null,
        audioLane: currentAudioLane,
        liveSource: liveSourceAttach,
        destinations: playoutTargets.map((entry) => entry.destination),
        outputTarget,
        updateDestinations: !STREAM247_RELAY_ENABLED,
        lifecycleStatus: "switching",
        reason: selection.reason,
        reasonCode: selection.reasonCode,
        fallbackTier: selection.fallbackTier,
        overlayEnabled: state.overlay.enabled,
        outputSettings: state.output,
        managedConfig: state.managedConfig,
        runtimeTargets: playoutTargets,
        asRun: { ...asRunSchedule, queueKind: selection.queueKind, overrideMode: state.playout.overrideMode },
        resume: resumeOfSelection,
        consumed: consumedRequests
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown playout switch error.";
      await upsertIncident({
        scope: "playout",
        severity: "critical",
        title: "Playout switch failed",
        message,
        fingerprint: "playout.switch.failed"
      });
      if (state.playout.insertStatus === "pending") {
        await recordDroppedInsert({ state, reason: "start-failed", selectionReasonCode: selection.reasonCode, error: message });
      }
      // A scheduled insert that cannot be started is skipped once too, or it would be due again for good.
      const startedInsert = scheduledInsertAttemptOf(selection);
      if (startedInsert) {
        state = await skipScheduledInsert({ state, attempt: startedInsert, reason: "start-failed", error: message, now: scheduleNow });
      } else if (selection.asset && isFailedScheduledInsertRetry({ selectionIsOpenRetry, reasonCode: selection.reasonCode, insertTrigger: selection.insertTrigger })) {
        await reportScheduledInsertOpenFailed(selection.asset.id, message, "start-failed");
      }
      await updatePlayoutRuntime((playout) => ({
        ...playout,
        status: "degraded",
        transitionState: "idle",
        transitionTargetKind: "",
        transitionTargetAssetId: "",
        transitionTargetTitle: "",
        transitionReadyAt: "",
        heartbeatAt: new Date().toISOString(),
        lastError: message,
        selectionReasonCode: "resolve_failed",
        nextAssetId: "",
        nextTitle: "",
        queuedAssetIds: [],
        queueItems: [],
        // The insert this cycle read is dropped above; a Play now written since stands (M89).
        ...decideFailedCycleInsert({ consumed: consumedInsert, row: playout }),
        prefetchedAssetId: "",
        prefetchedTitle: "",
        prefetchedAt: "",
        prefetchStatus: "",
        prefetchError: "",
        liveBridgeStatus: selection.queueKind === "live" ? "error" : playout.liveBridgeStatus,
        liveBridgeLastError: selection.queueKind === "live" ? message : playout.liveBridgeLastError,
        message
      }));
      return;
    }
  } else if (!selection.asset && !(selection.queueKind === "live" && state.overlay.enabled)) {
    await writeStandbySlate(state, selection.lifecycleStatus === "reconnecting" ? "reconnect" : "standby");
  }

  // The Next card from the queue this cycle writes (M107), also in the cycle that started or switched the
  // item: the write before the start only had the playout row's queue, which is the one of the item before.
  const queueNext = nextQueueItem ? { assetId: nextQueueItem.assetId, title: nextQueueItem.title } : null;
  // A takeover that waits keeps the run before the boundary, so the next cycle sees it again.
  const cuepointWindowKey = waitingTakeover
    ? state.playout.cuepointWindowKey
    : currentScheduleItem
      ? getScheduleOccurrenceRunKey(currentScheduleItem)
      : "";
  if (state.overlay.enabled && selection.queueKind === "live") {
    await writeOnAirOverlay(state, null, "live", {
      liveBridge: { title: selection.liveBridgeLabel, inputType: selection.liveBridgeInputType },
      queueNext,
      cuepointWindowKey
    });
  } else if (state.overlay.enabled && selection.asset) {
    await writeOnAirOverlay(
      state,
      selection.asset,
      selection.reasonCode === "operator_insert" || selection.reasonCode === "scheduled_insert" ? "insert" : "asset",
      { queueNext, cuepointWindowKey }
    );
  }

  const computedPrefetchedAt = prefetchedAsset ? new Date().toISOString() : "";
  const transitionTargetKind = nextQueueItem?.kind ?? "";
  const transitionTargetAssetId = nextQueueItem?.assetId ?? "";
  const transitionTargetTitle = nextQueueItem?.title ?? "";
  // The previous run's keys stay with the new run's (R8): a block that comes back after another one (the
  // October fall-back night) does not fire its cuepoints again.
  const cuepointFiredKeys = carryCuepointFiredKeys({
    previousRunKey: state.playout.cuepointWindowKey,
    firedKeys: state.playout.cuepointFiredKeys,
    runKey: cuepointWindowKey
  });
  if (selection.insertTrigger === "cuepoint" && selection.cuepointKey && !cuepointFiredKeys.includes(selection.cuepointKey)) {
    cuepointFiredKeys.push(selection.cuepointKey);
  }
  const transitionReadyAt =
    nextQueueItem?.kind === "asset"
      ? prefetchedAsset && nextQueueItem.assetId === prefetchedAsset.id
        ? computedPrefetchedAt
        : ""
      : nextQueueItem
        ? new Date().toISOString()
        : "";

  const previousAssetId = decidePreviousAssetId({
    onAirAtCycleStart,
    lastEndedAssetId,
    incomingAssetId: selection.asset?.id ?? "",
    incomingIsLive: selection.queueKind === "live",
    previousAssetId: state.playout.previousAssetId
  });
  const previousAssetTitle =
    previousAssetId === state.playout.previousAssetId
      ? ""
      : buildAssetDisplayTitle(state.assets.find((asset) => asset.id === previousAssetId) ?? null) || previousAssetId;

  await updatePlayoutRuntime((playout, current) => ({
    ...playout,
    // The resume points still owed, and the position of the pool's item on air (M124): a container that
    // dies with ffmpeg leaves no exit to write it, so every cycle writes it (resume-interrupted.ts).
    resumePoints: decideResumeCheckpoint({
      points: playout.resumePoints,
      run: playoutResumeRun,
      processRunning: isPlayoutProcessRunning(),
      pools: current.pools,
      nowMs: Date.now()
    }),
    // An exit of the item this cycle started that is already written (failed, nothing running) stands.
    status: decideCycleEndStatus<AppState["playout"]["status"]>({
      computed:
        selection.lifecycleStatus === "recovering"
          ? "recovering"
          : selection.lifecycleStatus === "standby"
            ? "standby"
            : selection.lifecycleStatus === "reconnecting"
              ? "reconnecting"
              : "running",
      row: playout.status,
      processRunning: isPlayoutProcessRunning()
    }),
    transitionState:
      selection.lifecycleStatus === "standby" || selection.lifecycleStatus === "reconnecting"
        ? "idle"
        : prefetchedAsset
          ? "ready"
          : rawQueueAssets.length > 0
            ? "prefetching"
            : "idle",
    transitionTargetKind,
    transitionTargetAssetId,
    transitionTargetTitle,
    transitionReadyAt,
    queueVersion: incrementQueueVersion(playout.queueVersion, playout.queueItems, queueItems),
    currentAssetId: selection.asset?.id ?? "",
    currentTitle: activeQueueItem?.title || selection.liveBridgeLabel || buildAssetDisplayTitle(selection.asset) || "Replay standby",
    // Decided from what was on air when the cycle began: `playout` here is re-read after
    // startOrSwitchPlayout wrote the new asset, so comparing it never found a change (M74).
    ...(previousAssetId !== state.playout.previousAssetId ? { previousAssetId, previousTitle: previousAssetTitle } : {}),
    desiredAssetId: selection.asset?.id ?? "",
    nextAssetId: nextQueueItem?.assetId ?? prefetchedAsset?.id ?? "",
    nextTitle: nextQueueItem?.title ?? buildAssetDisplayTitle(prefetchedAsset),
    queuedAssetIds: playableQueue.map((asset) => asset.id),
    queueItems,
    // The insert this cycle started becomes active only if the row still names it: a Resume or a newer
    // Play now written while this cycle ran stands (playout-boundary.ts).
    ...decideCycleEndInsert({
      selectionIsOperatorInsert: selection.reasonCode === "operator_insert",
      selectedAssetId: selection.asset?.id ?? "",
      row: { insertAssetId: playout.insertAssetId, insertRequestedAt: playout.insertRequestedAt, insertStatus: playout.insertStatus },
      now: new Date().toISOString()
    }),
    prefetchedAssetId: prefetchedAsset?.id ?? "",
    prefetchedTitle: buildAssetDisplayTitle(prefetchedAsset),
    prefetchedAt: computedPrefetchedAt,
    prefetchStatus,
    prefetchError,
    currentDestinationId: destination.id,
    restartRequestedAt: decideCycleEndRestartFlag({
      consumed: consumedRequests.restartRequestedAt,
      row: playout.restartRequestedAt,
      keepReconnectWindow: selection.reasonCode === "scheduled_reconnect",
      spawnedAtMs: playoutProcessStartedAtMs
    }),
    selectionReasonCode: selection.reasonCode,
    fallbackTier: selection.fallbackTier,
    liveBridgeInputType: selection.queueKind === "live" ? selection.liveBridgeInputType : playout.liveBridgeInputType,
    liveBridgeInputUrl: selection.queueKind === "live" ? selection.liveBridgeInputUrl : playout.liveBridgeInputUrl,
    liveBridgeLabel: selection.queueKind === "live" ? selection.liveBridgeLabel : playout.liveBridgeLabel,
    liveBridgeStatus:
      selection.queueKind === "live"
        ? playout.liveBridgeStatus === "releasing"
          ? "releasing"
          : "active"
        : playout.liveBridgeStatus === "releasing"
          ? ""
          : playout.liveBridgeStatus,
    liveBridgeStartedAt:
      selection.queueKind === "live"
        ? playout.liveBridgeStartedAt || new Date().toISOString()
        : playout.liveBridgeStartedAt,
    liveBridgeReleasedAt:
      selection.queueKind === "live"
        ? playout.liveBridgeStatus === "releasing"
          ? playout.liveBridgeReleasedAt
          : ""
        : playout.liveBridgeStatus === "releasing"
          ? new Date().toISOString()
          : playout.liveBridgeReleasedAt,
    liveBridgeLastError: selection.queueKind === "live" && playout.liveBridgeStatus !== "releasing" ? "" : playout.liveBridgeLastError,
    cuepointWindowKey,
    cuepointFiredKeys,
    cuepointLastTriggeredAt:
      selection.insertTrigger === "cuepoint" && selection.cuepointKey ? new Date().toISOString() : playout.cuepointLastTriggeredAt,
    cuepointLastAssetId: selection.insertTrigger === "cuepoint" && selection.asset ? selection.asset.id : playout.cuepointLastAssetId,
    heartbeatAt: new Date().toISOString(),
    ...decideCycleEndPendingAction({ consumed: consumedRequests, row: playout }),
    manualNextAssetId: selection.asset && playout.manualNextAssetId === selection.asset.id ? "" : playout.manualNextAssetId,
    manualNextRequestedAt:
      selection.asset && playout.manualNextAssetId === selection.asset.id ? "" : playout.manualNextRequestedAt,
    message: activeQueueItem?.subtitle || selection.reason
  }));

  // Free cached VODs the moment they stop being needed. Keyed on what is in use rather than on a
  // playback-ended event, so a skip, a crash or a boundary frees the disk just as an ordinary
  // finish does.
  // Exactly one asset stops playing per transition, and that is the only thing worth deleting.
  // Deriving the delete set by elimination — everything not currently in use — removed VODs that had
  // been fetched ahead of their slot and never played, including a 19.1GB download seconds after
  // the 52 minutes it took to fetch.
  const finishedAssetId =
    selection.asset && onAirAtCycleStart && onAirAtCycleStart !== selection.asset.id ? onAirAtCycleStart : "";
  await releaseWatchedVodCache(selection.asset?.id ?? "", finishedAssetId, state);
  await sweepProgramFeedSegments();

  emitDueAssetChapterBoundaries(selection.asset);

  if (currentScheduleItem?.poolId && selectionTakesPosition && selection.asset) {
    // The pointer and this source's position, merged under the state lock (see updatePoolCursor).
    await updatePoolCursor(currentScheduleItem.poolId, selection.asset.id, {
      sourceId: selection.asset.sourceId,
      incrementItemsSinceInsert: true
    });
  }

  if (
    currentScheduleItem?.poolId &&
    selection.reasonCode === "scheduled_insert" &&
    selection.asset &&
    state.playout.currentAssetId !== selection.asset.id
  ) {
    // An insert does not move the rotation: null keeps the stored pointer and positions as they are,
    // rather than writing back the pointer from this cycle's snapshot.
    await updatePoolCursor(currentScheduleItem.poolId, null, {
      resetItemsSinceInsert: true
    });
  }

  if (prefetchBudget === 0 && deferredExpensive && isPlayoutProcessRunning()) {
    // Queue prefetch was skipped because coverage was down at the start of this cycle; coverage
    // is live again (startOrSwitchPlayout above), so warm the queue immediately instead of
    // waiting out the loop delay. Deliberately NOT requested for budget>0 deferrals (cap or
    // in-flight dedup) — those resume on the normal cadence and must not busy-wake the loop.
    requestImmediatePlayoutCycle("deferred-prefetch");
  }
}

async function startUplink(group: DestinationRuntimeTargetGroup, managedConfig: AppState["managedConfig"] | null): Promise<void> {
  const ffmpegBinary = process.env.FFMPEG_BIN || "ffmpeg";
  const inputMode = STREAM247_UPLINK_INPUT_MODE;
  const inputUrl = inputMode === "hls" ? getProgramFeedRuntimeConfig().playlistPath : getRelayInputUrl(process.env);
  const outputTarget = buildFfmpegOutputTarget(group.targets);
  const command = buildUplinkFfmpegCommand(inputUrl, outputTarget, {
    inputMode,
    env: process.env,
    outputSettings: group.settings,
    managedConfig
  });
  const child = spawn(ffmpegBinary, command, {
    stdio: ["ignore", "pipe", "pipe"]
  });

  // See the playout spawn: an unlistened 'error' event is an uncaught exception.
  child.on("error", (error) => {
    logRuntimeEvent("uplink.process.spawn_failed", {
      binary: ffmpegBinary,
      error: error instanceof Error ? error.message : String(error)
    });
  });

  const startedAt = new Date().toISOString();
  const runtime: UplinkProcessRuntime = {
    key: group.key,
    process: child,
    destinationIds: group.targets.map((entry) => entry.destination.id),
    runtimeTargets: group.targets,
    outputSettings: group.settings,
    startedAt,
    plannedStopReason: "",
    progress: createUplinkProgressState(Date.now()),
    seam: createUplinkSeamState(),
    discontinuity: createUplinkDiscontinuityState(Date.now())
  };

  // ffmpeg writes -progress here. It has to be consumed even if nothing watched it: an unread pipe
  // fills and blocks the process, which would manufacture the very stall this is meant to catch.
  child.stdout?.on("data", (chunk: Buffer) => {
    runtime.progress = observeUplinkProgress(runtime.progress, chunk.toString(), Date.now());
  });

  uplinkProcesses = [...uplinkProcesses.filter((entry) => entry.key !== group.key), runtime];
  const runningDestinationIds = getRunningUplinkDestinationIds();

  logRuntimeEvent("uplink.process.start", {
    inputMode,
    inputUrl,
    destinationIds: runtime.destinationIds,
    outputProfile: group.label
  });

  await updatePlayoutRuntime((playout) => ({
    ...playout,
    uplinkStatus: "running",
    uplinkInputMode: inputMode,
    uplinkStartedAt: getRunningUplinkStartedAt() || startedAt,
    uplinkHeartbeatAt: startedAt,
    uplinkDestinationIds: runningDestinationIds,
    uplinkReconnectUntil,
    uplinkLastExitCode: "",
    uplinkLastExitReason: "",
    uplinkLastExitPlanned: false
  }));

  for (const destination of group.targets.map((entry) => entry.destination)) {
    await updateDestinationStatusRecord({
      id: destination.id,
      status: "ready",
      lastValidatedAt: startedAt,
      // Failures since the last clean start — the counter meant nothing while it only ever grew.
      failureCount: 0,
      lastError: "",
      notes: `${
        destination.role === "backup" ? "Backup" : "Primary"
      } destination is active in the persistent uplink group at ${group.label}.`
    });
  }

  // ffmpeg's stderr arrives in arbitrary chunks: two of its lines can share one chunk, and one line can
  // be cut across two. At 2026-09-07 23:03 the audio half of a boundary arrived without its
  // "[aist#0:1/aac @ 0x...]" head, so the seam went unmeasured and had to be read out of the raw log by
  // hand — the seam that finally tested the threshold, at 15.061s and quiet. Whole lines are handed to
  // the seam observer; the storm guard keeps seeing raw chunks, which is what its limit was tuned on.
  let stderrCarry = "";
  child.stderr?.on("data", (chunk) => {
    const line = redactSecrets(chunk.toString().trim());
    if (!line) {
      return;
    }

    const nowMs = Date.now();
    runtime.discontinuity = observeDiscontinuityLine(runtime.discontinuity, line, nowMs);
    const carried = `${stderrCarry}${chunk.toString()}`;
    const completed = carried.split("\n");
    stderrCarry = completed.pop() ?? "";
    if (stderrCarry.length > 4096) {
      stderrCarry = "";
    }
    const seam = observeSeamOffsetLine(runtime.seam, redactSecrets(completed.join("\n")), nowMs);
    runtime.seam = seam.state;
    if (seam.seam) {
      // The one number that separated storms from quiet boundaries (see uplink-progress.ts): logged
      // with every seam so the threshold can be judged against evidence instead of memory. A counter
      // wraparound produces the same pair of lines and a "skew" of the wraparound period, which is not
      // an audio lead at all, so it carries its own name and stays out of that judgement.
      logRuntimeEvent(seam.seam.wraparound ? "uplink.seam.wraparound" : "uplink.seam.skew", {
        skewSeconds: Math.round(seam.seam.skewSeconds * 1000) / 1000,
        videoOffsetUs: seam.seam.videoOffsetUs,
        audioOffsetUs: seam.seam.audioOffsetUs,
        discontinuityCount: runtime.discontinuity.count,
        inputMode
      });
    }

    logRuntimeEvent("uplink.ffmpeg.stderr", {
      message: line.slice(0, 400)
    });

    const feedInputError = inputMode === "hls" && isLikelyProgramFeedInputError(line);
    if (feedInputError) {
      stderrIncidentWriter.submit("program-feed.input", {
        scope: "playout",
        severity: "warning",
        title: "Program feed input stalled",
        message: line.slice(0, 400),
        fingerprint: "program-feed.input"
      });
      uplinkFeedStatusWriter.submit();
      return;
    }

    if (line.toLowerCase().includes("error")) {
      stderrIncidentWriter.submit("uplink.ffmpeg.stderr", {
        scope: "playout",
        severity: "warning",
        title: "Uplink FFmpeg reported an error",
        message: line.slice(0, 400),
        fingerprint: "uplink.ffmpeg.stderr"
      });
    }

    if (isLikelyDestinationOutputError(line)) {
      const destinationIds = matchDestinationFailuresInLog(line, runtime.runtimeTargets);
      for (const destinationId of destinationIds) {
        stderrDestinationFailureWriter.submit(destinationId, line);
      }
    }
  });

  child.on("exit", (code, signal) => {
    const stopReason = runtime.plannedStopReason;
    // A stall we stopped ourselves is still a failure of the channel: counting it as planned would
    // hide it from the unplanned-restart tally that operators watch, and skip the restart.
    const wasPlanned = stopReason !== "" && stopReason !== "destination-stalled" && stopReason !== "encoder-stalled";
    const exitReason = describeFfmpegExit(code, signal ?? null);
    const lastDestinationIds = [...runtime.destinationIds];
    const lastRuntimeTargets = [...runtime.runtimeTargets];
    runtime.plannedStopReason = "";
    uplinkProcesses = uplinkProcesses.filter((entry) => entry !== runtime);
    const remainingDestinationIds = getRunningUplinkDestinationIds();
    const nextStartedAt = getRunningUplinkStartedAt();
    logRuntimeEvent("uplink.process.exit", {
      exitCode: code ?? "",
      exitSignal: signal ?? "",
      exitReason,
      planned: wasPlanned,
      destinationIds: lastDestinationIds,
      outputProfile: group.label
    });

    void updatePlayoutRuntime((playout) => ({
      ...playout,
      uplinkStatus:
        stopReason === "scheduled-reconnect"
          ? "scheduled-reconnect"
          : getRunningUplinkProcesses().length > 0
            ? "running"
            : wasPlanned
              ? "idle"
              : "failed",
      uplinkStartedAt: nextStartedAt,
      uplinkHeartbeatAt: new Date().toISOString(),
      uplinkDestinationIds: remainingDestinationIds.length > 0 ? remainingDestinationIds : lastDestinationIds,
      uplinkRestartCount: playout.uplinkRestartCount + 1,
      uplinkUnplannedRestartCount: playout.uplinkUnplannedRestartCount + (wasPlanned ? 0 : 1),
      uplinkLastExitCode: String(code ?? signal ?? ""),
      uplinkLastExitReason: exitReason,
      uplinkLastExitPlanned: wasPlanned,
      uplinkReconnectUntil
    })).catch((error) => {
      logRuntimeEvent("uplink.runtime.update.failed", {
        error: error instanceof Error ? error.message : String(error)
      });
    });

    if (!wasPlanned) {
      void upsertIncident({
        scope: "playout",
        severity: "warning",
        title: "Persistent uplink restarted",
        message: `Uplink FFmpeg ${exitReason} for ${group.label}. The uplink loop will reconnect independently of program playout.`,
        fingerprint: "uplink.process.exit"
      });

      void (async () => {
        const lastErrorLine = `Uplink FFmpeg ${exitReason}.`;
        if (isLikelyDestinationOutputError(lastErrorLine)) {
          const destinationIds = matchDestinationFailuresInLog(lastErrorLine, lastRuntimeTargets, {
            allowSingleTargetFallback: false
          });
          for (const destinationId of destinationIds) {
            await markDestinationFailure(destinationId, lastErrorLine);
          }
        }
      })();
    }
  });
}

// The uplink's own outage check (R35): every publish host of its outputs unreachable means the channel's
// way out is down, as for the playout's probes (M82). No grace: the watchdog keeps the sighting itself,
// and a hold has to end as soon as a publish host answers again.
const uplinkNetworkOutageCheck = createNetworkOutageCheck();
// A check that breaks does so on every cycle: its line goes through a limiter, as the playout's does.
const uplinkNetworkCheckFailedLog = new ProbeOutageLogLimiter();

/**
 * Asks the outage check (cached for 10 s) and tells the watchdog. Asked only while it can matter: before a
 * dark-fault restart, while a running profile has a destination in error, while a profile is held, and
 * until an outage it saw is over.
 */
async function observeUplinkNetwork(destinations: StreamDestinationRecord[]): Promise<void> {
  const wasOpen = uplinkWatchdog.networkOutageOpen;
  const verdict = await uplinkNetworkOutageCheck(publishHostTargetsOfDestinations(destinations));
  const seen = uplinkWatchdog.observeNetwork(verdict, Date.now());
  if (seen === "down" && !wasOpen) {
    logRuntimeEvent("uplink.watchdog.network_outage", { evidence: verdict.evidence });
  } else if (seen === "back") {
    logRuntimeEvent("uplink.watchdog.network_back", { evidence: verdict.evidence });
  } else if (seen === "unknown") {
    const unlogged = uplinkNetworkCheckFailedLog.take("check", Date.now());
    if (unlogged !== null) {
      logRuntimeEvent("uplink.watchdog.network_check_failed", {
        error: verdict.evidence.slice(0, 300),
        unloggedSinceLastLine: unlogged
      });
    }
  }
}

/** What a hold is tied to: the profile's destinations, addresses and stream keys, never kept in clear. */
function uplinkOutputSignature(targets: DestinationRuntimeTarget[]): string {
  return createHash("sha256").update(buildFfmpegOutputTarget(targets).output).digest("hex");
}

/**
 * The watchdog's restart of a running profile for a fault that is dark already (never encoded, `out_time`
 * frozen, every destination in error): held for its pause on a working network (M103), at once and
 * uncounted when the channel's network was down since the fault began (R35) or within five minutes of the
 * fault of a profile that had been on air (M109, the reconnect grace). Returns the sentence the restart
 * incident appends.
 */
async function planUplinkDarkRestart(
  running: UplinkProcessRuntime,
  fault: Exclude<UplinkWatchdogFault, "storm">,
  troubleSinceMs: number,
  nowMs: number,
  destinations: StreamDestinationRecord[]
): Promise<string> {
  await observeUplinkNetwork(destinations);
  const decision = uplinkWatchdog.decide({
    key: running.key,
    fault,
    nowMs,
    troubleSinceMs,
    output: uplinkOutputSignature(running.runtimeTargets),
    // On air since its start once it has encoded: the fault's beginning is the last advance of `out_time`
    // or the first cycle with every destination in error, so until about then the process encoded and a
    // destination took its stream. A process that never encoded was never on air.
    onAirSinceMs: running.progress.seenProgress ? new Date(running.startedAt).getTime() : Number.NaN
  });
  const line = uplinkDarkRestartLogLine(decision, { outputProfile: running.key, fault });
  if (line) {
    logRuntimeEvent(line.event, line.fields);
  }
  return decision.action === "restart" ? decision.note : "";
}

async function runUplinkCycle(): Promise<void> {
  uplinkDeliberateHold = "";
  if (!STREAM247_RELAY_ENABLED) {
    await stopAllUplinkProcesses("relay-disabled");
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      uplinkStatus: "idle",
      uplinkStartedAt: "",
      uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
      uplinkHeartbeatAt: new Date().toISOString(),
      uplinkDestinationIds: []
    }));
    return;
  }

  const state = await readAppState();
  // Same refresh as the playout cycle: this mode is its own process and must not depend on the
  // worker cycle having run to see a managed value.
  latestManagedConfig = state.managedConfig;
  const managedDestinationKeys = await readManagedDestinationStreamKeys(state.destinations.map((entry) => entry.id));
  const activeDestinationGroup = selectDestinationRuntimeTargets({
    destinations: state.destinations,
    managedKeys: managedDestinationKeys,
    env: process.env
  });
  const destinationGroups = groupDestinationRuntimeTargetsByOutputProfile({
    targets: activeDestinationGroup.targets,
    streamOutput: state.output,
    env: process.env
  });
  const destinationIds = activeDestinationGroup.targets.map((entry) => entry.destination.id);
  const now = Date.now();
  const programFeed = isProgramFeedMode() ? await updateProgramFeedRuntimeStatus() : null;

  if (activeDestinationGroup.targets.length === 0 || destinationGroups.length === 0) {
    await stopAllUplinkProcesses("destination-missing");
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      uplinkStatus: "failed",
      uplinkStartedAt: "",
      uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
      uplinkHeartbeatAt: new Date().toISOString(),
      uplinkDestinationIds: [],
      uplinkReconnectUntil: ""
    }));
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Persistent uplink destination is not configured",
      message: "Configure at least one enabled output with an RTMP URL and stream key so the uplink can publish from the local relay.",
      fingerprint: "uplink.output.missing"
    });
    uplinkDeliberateHold = "destination-missing";
    return;
  }

  await resolveIncident("uplink.output.missing", "Persistent uplink destination is configured.");
  if (programFeed && getRunningUplinkProcesses().length === 0 && programFeed.status !== "fresh") {
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      uplinkStatus: "waiting-for-feed",
      uplinkStartedAt: "",
      uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
      uplinkHeartbeatAt: new Date().toISOString(),
      uplinkDestinationIds: destinationIds
    }));
    return;
  }
  if (programFeed?.status === "fresh") {
    await resolveIncident("program-feed.input", "Program feed is fresh.");
  }

  const uplinkReconnect = getPlayoutReconnectRuntimeConfig();
  const reconnectActive = uplinkReconnectUntil !== "" && now < new Date(uplinkReconnectUntil).getTime();
  const reconnectDue =
    !reconnectActive &&
    getRunningUplinkStartedAt() !== "" &&
    now - new Date(getRunningUplinkStartedAt()).getTime() >= uplinkReconnect.intervalMs;

  if (reconnectDue) {
    uplinkReconnectUntil = new Date(now + uplinkReconnect.windowMs).toISOString();
    await stopAllUplinkProcesses("scheduled-reconnect");
    // The only cycle exit that did not already record a heartbeat of its own: the process exit
    // handler writes one, but fire-and-forget, so the healthcheck could see a stale timestamp
    // through a scheduled reconnect. Record it here where the cycle can await it.
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      uplinkHeartbeatAt: new Date().toISOString(),
      uplinkReconnectUntil
    }));
    return;
  }

  if (reconnectActive) {
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      uplinkStatus: "scheduled-reconnect",
      uplinkStartedAt: getRunningUplinkStartedAt(),
      uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
      uplinkHeartbeatAt: new Date().toISOString(),
      uplinkDestinationIds: destinationIds,
      uplinkReconnectUntil
    }));
    return;
  }

  if (uplinkReconnectUntil !== "") {
    uplinkReconnectUntil = "";
  }

  // The destination-stall check below asks whether the *targets* are healthy. It cannot see an
  // ffmpeg that is alive, holds its connections open and encodes nothing -- which is how this
  // channel lost audio/video sync while every destination still reported "ready". out_time is the
  // one signal that separates the two.
  const uplinkStallOptions = getUplinkStallOptions(process.env, state.managedConfig);
  // When the uplink reads the program feed, a feed that is not fresh is reason enough for out_time
  // to stand still: ffmpeg has nothing to encode. Restarting on that would produce a restart loop
  // for the whole duration of a playout outage, and would not fix anything even once.
  const feedCanSupplyUplink = canBlameUplinkForStall(
    STREAM247_UPLINK_INPUT_MODE,
    state.playout.programFeedStatus
  );
  // The outage check runs only while it can matter (R35): a sighting during the trouble is what keeps the
  // restarts it causes out of the backoff, and the end of an outage it saw ends every hold.
  const runningDestinationInError = getRunningUplinkProcesses().some((running) =>
    running.destinationIds.some((id) => state.destinations.find((destination) => destination.id === id)?.status === "error")
  );
  if (uplinkWatchdog.networkOutageOpen || uplinkWatchdog.hasHolds(now) || runningDestinationInError) {
    await observeUplinkNetwork(state.destinations);
  }
  for (const running of feedCanSupplyUplink ? getRunningUplinkProcesses() : []) {
    const startedAtMs = new Date(running.startedAt).getTime();
    if (!Number.isFinite(startedAtMs)) {
      continue;
    }

    if (hasNeverProgressed(running.progress, now, startedAtMs, uplinkStallOptions)) {
      const runningSeconds = Math.round((now - startedAtMs) / 1000);
      logRuntimeEvent("uplink.encoder.no_progress", {
        outputProfile: running.key,
        destinationIds: running.destinationIds,
        runningSeconds
      });

      // Past the restart threshold no benign explanation is left. This used to be reported and
      // never acted on: the uplink was observed running 65 minutes without encoding a frame, never
      // opening an RTMP connection, logging this line every 15 seconds while the channel was off
      // the air. A restart that does not help is at least visible in the restart tally.
      if (!shouldRestartForNoProgress(running.progress, now, startedAtMs, uplinkStallOptions)) {
        continue;
      }

      logRuntimeEvent("uplink.encoder.no_progress.restart", {
        outputProfile: running.key,
        destinationIds: running.destinationIds,
        runningSeconds
      });
      const backoffNote = await planUplinkDarkRestart(running, "never-encoded", startedAtMs, now, state.destinations);
      await upsertIncident({
        scope: "playout",
        severity: "warning",
        title: "Uplink restarted after never encoding a frame",
        message: `The uplink process for ${running.key} has been running for ${runningSeconds}s without encoding anything, so nothing has reached the destination in that time. Restarting it; if this repeats, the program feed itself is likely unreadable rather than the uplink being at fault.${backoffNote ? ` ${backoffNote}` : ""}`,
        fingerprint: `uplink.no-progress.${running.key}`
      });
      await stopUplinkProcess(running, "encoder-stalled");
      continue;
    }

    if (isDiscontinuityStorm(running.discontinuity, now, startedAtMs, uplinkStallOptions)) {
      // The picture is still on air (R4): a repeat within the streak waits on air for its pause instead of
      // holding the profile stopped, and is restarted then only if the storm lasts.
      const storm = uplinkWatchdog.decide({
        key: running.key,
        fault: "storm",
        nowMs: now,
        troubleSinceMs: now,
        output: uplinkOutputSignature(running.runtimeTargets)
      });
      if (storm.action === "restart") {
        logRuntimeEvent("uplink.discontinuity_storm.restart", {
          outputProfile: running.key,
          destinationIds: running.destinationIds,
          eventsInWindow: running.discontinuity.count,
          attempt: storm.plan.attempt
        });
        await upsertIncident({
          scope: "playout",
          severity: "warning",
          title: "Uplink restarted after its input timeline came apart",
          message: `The uplink process for ${running.key} reported ${running.discontinuity.count} timestamp discontinuities in a minute. It keeps encoding in this state but corrects audio and video onto separate timelines, which viewers hear as the tracks drifting apart. Reattaching it to the live edge clears the seam.`,
          fingerprint: `uplink.discontinuity-storm.${running.key}`
        });
        await stopUplinkProcess(running, "encoder-stalled");
        continue;
      }
      if (storm.first) {
        logRuntimeEvent("uplink.discontinuity_storm.restart_waits", {
          outputProfile: running.key,
          destinationIds: running.destinationIds,
          eventsInWindow: running.discontinuity.count,
          attempt: storm.plan.attempt,
          backoffMs: storm.plan.delayMs
        });
        await upsertIncident({
          scope: "playout",
          severity: "warning",
          title: "Uplink input timeline came apart",
          message: `The uplink process for ${running.key} reported ${running.discontinuity.count} timestamp discontinuities in a minute. It keeps encoding in this state but corrects audio and video onto separate timelines, which viewers hear as the tracks drifting apart. ${storm.note}`,
          fingerprint: `uplink.discontinuity-storm.${running.key}`
        });
      }
      // Kept on air; an `out_time` that freezes meanwhile is dark, and the stall check below still restarts it.
    } else {
      uplinkWatchdog.stormOver(running.key);
    }

    if (!isUplinkStalled(running.progress, now, startedAtMs, uplinkStallOptions)) {
      continue;
    }

    const stalledSeconds = Math.round((now - running.progress.lastAdvanceAtMs) / 1000);
    logRuntimeEvent("uplink.encoder_stall.restart", {
      outputProfile: running.key,
      destinationIds: running.destinationIds,
      stalledSeconds,
      thresholdSeconds: Math.round(uplinkStallOptions.stallMs / 1000)
    });
    const backoffNote = await planUplinkDarkRestart(
      running,
      "encoder-stall",
      running.progress.lastAdvanceAtMs,
      now,
      state.destinations
    );
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Uplink restarted after it stopped encoding",
      message: `The uplink process for ${running.key} is still running but has not advanced its output timestamp for ${stalledSeconds}s. Restarting it so the channel does not keep an open but silent connection.${backoffNote ? ` ${backoffNote}` : ""}`,
      fingerprint: `uplink.encoder-stall.${running.key}`
    });
    await stopUplinkProcess(running, "encoder-stalled");
  }

  for (const running of getRunningUplinkProcesses()) {
    const runningDestinationStatuses = running.destinationIds
      .map((id) => state.destinations.find((destination) => destination.id === id)?.status ?? "")
      .filter((status) => status !== "");
    const stallDecision = evaluateUplinkDestinationStall({
      destinationStatuses: runningDestinationStatuses,
      stallStartedAt: uplinkDestinationStallStartedAt.get(running.key),
      nowMs: now,
      thresholdSeconds: UPLINK_DESTINATION_STALL_RESTART_SECONDS
    });
    if (stallDecision.decision === "clear") {
      uplinkDestinationStallStartedAt.delete(running.key);
      continue;
    }
    if (stallDecision.decision === "wait") {
      uplinkDestinationStallStartedAt.set(running.key, stallDecision.nextStallStartedAt);
      continue;
    }
    const stallStartedAtMs = uplinkDestinationStallStartedAt.get(running.key) ?? now;
    uplinkDestinationStallStartedAt.delete(running.key);
    logRuntimeEvent("uplink.destination_stall.restart", {
      destinationIds: running.destinationIds,
      outputProfile: running.key,
      stallSeconds: stallDecision.stallSeconds,
      thresholdSeconds: UPLINK_DESTINATION_STALL_RESTART_SECONDS
    });
    const backoffNote = await planUplinkDarkRestart(
      running,
      "destination-stall",
      stallStartedAtMs,
      now,
      state.destinations
    );
    await upsertIncident({
      scope: "playout",
      severity: "warning",
      title: "Uplink restarted after every destination stalled",
      message: `All destinations for ${running.key} have been in error state for ${stallDecision.stallSeconds}s. Restarting the uplink so the fifo muxer reopens the destination connection from a clean slate.${backoffNote ? ` ${backoffNote}` : ""}`,
      fingerprint: `uplink.destination-stall.${running.key}`
    });
    await stopUplinkProcess(running, "destination-stalled");
  }

  for (const running of getRunningUplinkProcesses()) {
    if (!destinationGroups.some((group) => isMatchingRunningUplinkGroup(group) && running.key === group.key)) {
      await stopUplinkProcess(running, "destination-change");
    }
  }

  const heldGroupKeys: string[] = [];
  for (const group of destinationGroups) {
    const existing = findRunningUplinkProcessByKey(group.key);
    if (existing && !isMatchingRunningUplinkGroup(group)) {
      await stopUplinkProcess(existing, "destination-change");
    }

    if (!isMatchingRunningUplinkGroup(group)) {
      // A profile the watchdog stopped waits out its backoff (M103, H7); the others start as before. The
      // hold ends early when the operator changed the profile's output, or when the network is back (R35).
      const hold = uplinkWatchdog.holdOf(group.key, Date.now(), uplinkOutputSignature(group.targets));
      if (hold.outputChanged) {
        logRuntimeEvent("uplink.watchdog.hold_ended", { outputProfile: group.key, reason: "output-changed" });
      }
      if (hold.untilMs > 0) {
        heldGroupKeys.push(group.key);
        continue;
      }
      await startUplink(group, state.managedConfig);
    }
  }

  const runningDestinationIds = getRunningUplinkDestinationIds();
  const runningStartedAt = getRunningUplinkStartedAt();
  // Nothing on air because every profile waits out its backoff: "failed" tells readiness and the Live
  // page the truth, and the self-restart check knows the hold is deliberate.
  const allHeld = heldGroupKeys.length > 0 && getRunningUplinkProcesses().length === 0;
  if (allHeld) {
    uplinkDeliberateHold = "watchdog-backoff";
  }
  await updatePlayoutRuntime((playout) => ({
    ...playout,
    uplinkStatus: allHeld ? "failed" : "running",
    ...(allHeld ? { uplinkLastExitReason: "waiting out its restart backoff after a watchdog restart" } : {}),
    uplinkStartedAt: runningStartedAt,
    uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
    uplinkHeartbeatAt: new Date().toISOString(),
    uplinkDestinationIds: runningDestinationIds.length > 0 ? runningDestinationIds : destinationIds,
    uplinkReconnectUntil
  }));
}

// One alert per condition per half hour; the key is the text with its numbers blanked, so a
// message that carries a changing percentage or status still counts as the same condition.
const alertDeduper = new AlertDeduper(30 * 60_000);

async function sendAlert(subject: string, message: string): Promise<void> {
  const key = `${subject}|${message.replace(/\d+/g, "#")}`;
  if (!alertDeduper.shouldSend(key, Date.now())) {
    return;
  }
  const state = await readAppState();
  const smtp = getSmtpConfig(state);
  const report = await deliverAlert({
    subject,
    message,
    discordWebhookUrl: getDiscordWebhookUrl(state),
    smtp,
    fetchImpl: fetch,
    createTransport: (settings) => nodemailer.createTransport(smtpTransportOptions(settings))
  });
  logRuntimeEvent("alert.delivery", { subject, discord: report.discord, email: report.email, delivered: report.delivered });

  const failures = (["discord", "email"] as const)
    .map((channel) => ({ channel, report: report[channel] }))
    .filter((entry): entry is { channel: "discord" | "email"; report: { outcome: "failed"; detail: string } } => entry.report.outcome === "failed");
  try {
    if (failures.length > 0) {
      await upsertIncident({
        scope: "system",
        severity: "warning",
        title: "Alerts are not reaching a channel",
        message: failures.map((entry) => `${entry.channel}: ${entry.report.detail}`).join(" · "),
        fingerprint: "alerts.delivery"
      });
    } else if (report.delivered) {
      await resolveIncident("alerts.delivery", "Alert delivery is working again.");
    }
    if (report.discord.outcome === "unconfigured" && report.email.outcome === "unconfigured") {
      await upsertIncident({
        scope: "system",
        severity: "info",
        title: "No alert channel is configured",
        message: `An alert was raised ("${subject}") but neither a Discord webhook nor SMTP is set up, so nobody was told.`,
        fingerprint: "alerts.unconfigured"
      });
    } else {
      await resolveIncident("alerts.unconfigured", "An alert channel is configured.");
    }
  } catch {
    // Recording the delivery outcome must never take the worker loop down with it.
  }
  // A failed delivery is not "sent": let the next cycle try the same condition again.
  if (!report.delivered) {
    alertDeduper.forget(key);
  }
}

// Keys of stale Twitch segments whose delete failed and which the stored list keeps for a retry (M113).
// In memory on purpose: after a restart the first sync simply runs once more.
let twitchSegmentsKeptAfterFailedDelete = new Set<string>();

async function syncTwitchSchedule(args: {
  state: AppState;
  accessToken: string;
  // Passed explicitly rather than read from the connection state: with a broadcast-channel split
  // the schedule belongs to the broadcaster connection's channel, not the identity's, and the
  // token must match the channel the segments are written to.
  broadcasterId: string;
  timeZone: string;
  clientId: string;
  categoryCache: Map<string, { id: string; name: string } | null>;
}): Promise<void> {
  const syncEveryMs = 15 * 60_000;
  const currentDate = getCurrentScheduleMoment({
    now: new Date(),
    timeZone: args.timeZone
  }).date;

  const plan = planTwitchScheduleSegments({
    blocks: args.state.scheduleBlocks,
    currentDate,
    timeZone: args.timeZone,
    now: new Date()
  });

  const desiredKeys = plan.segments.map((occurrence) => occurrence.key).sort();
  const currentKeys = listComparableTwitchSegmentKeys(
    args.state.twitchScheduleSegments.map((segment) => segment.key),
    twitchSegmentsKeptAfterFailedDelete
  ).sort();
  const sameKeys =
    desiredKeys.length === currentKeys.length && desiredKeys.every((entry, index) => entry === currentKeys[index]);
  const lastScheduleSyncAt = args.state.twitch.lastScheduleSyncAt ? new Date(args.state.twitch.lastScheduleSyncAt).getTime() : 0;
  if (sameKeys && lastScheduleSyncAt > 0 && Date.now() - lastScheduleSyncAt < syncEveryMs) {
    return;
  }

  const existingSegmentsByKey = new Map(args.state.twitchScheduleSegments.map((segment) => [segment.key, segment]));
  const nextSegments: AppState["twitchScheduleSegments"] = [];
  const skippedCount = plan.skippedCount;

  for (const occurrence of plan.segments) {
    const startTime = occurrence.startTime;

    let category = args.categoryCache.get(occurrence.categoryName) ?? null;
    if (category === null && !args.categoryCache.has(occurrence.categoryName)) {
      category = await resolveTwitchCategory({
        accessToken: args.accessToken,
        categoryName: occurrence.categoryName,
        clientId: args.clientId
      });
      args.categoryCache.set(occurrence.categoryName, category);
    }

    const existingSegment = existingSegmentsByKey.get(occurrence.key);
    const requestBody: Record<string, string | number | boolean> = {
      start_time: startTime,
      timezone: args.timeZone,
      is_recurring: false,
      duration: occurrence.durationMinutes,
      title: occurrence.title.slice(0, 140)
    };

    if (category?.id) {
      requestBody.category_id = category.id;
    }

    const writeSegment = (segmentId: string | undefined) =>
      fetchWithTimeout(
        segmentId
          ? `https://api.twitch.tv/helix/schedule/segment?broadcaster_id=${encodeURIComponent(
              args.broadcasterId
            )}&id=${encodeURIComponent(segmentId)}`
          : `https://api.twitch.tv/helix/schedule/segment?broadcaster_id=${encodeURIComponent(args.broadcasterId)}`,
        {
          method: segmentId ? "PATCH" : "POST",
          headers: {
            Authorization: `Bearer ${args.accessToken}`,
            "Client-Id": args.clientId,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(requestBody)
        }
      );

    let response = await writeSegment(existingSegment?.segmentId);
    // The stored segment is no longer on Twitch: deleted by hand, or a delete Twitch carried out but did
    // not confirm, whose record was kept for a retry and is planned again now (M113). Create it anew
    // instead of failing every sync on the same 404.
    if (existingSegment && response.status === 404) {
      response = await writeSegment(undefined);
    }

    if (!response.ok) {
      if (response.status === 403) {
        throw new Error("Twitch schedule sync requires the broadcaster to be an affiliate or partner for non-recurring segments.");
      }

      throw new Error(`Twitch schedule segment sync failed with status ${response.status}.`);
    }

    const payload = (await response.json()) as {
      data?: {
        segments?: Array<{ id?: string; start_time?: string; title?: string }>;
      };
    };
    const segment = payload.data?.segments?.[0];
    if (!segment?.id) {
      throw new Error("Twitch schedule sync did not return a segment id.");
    }

    const syncedSegment = {
      key: occurrence.key,
      segmentId: segment.id,
      blockId: occurrence.blockId,
      startTime: segment.start_time || startTime,
      title: segment.title || occurrence.title,
      syncedAt: new Date().toISOString()
    };
    nextSegments.push(syncedSegment);
    // Recorded before the next request: when a later request throws, the segments Twitch already holds are
    // known to the next sync, which updates them instead of creating them a second time.
    await upsertTwitchScheduleSegment(syncedSegment);
  }

  const staleCleanup = await deleteStaleTwitchScheduleSegments({
    stale: args.state.twitchScheduleSegments.filter((segment) => !desiredKeys.includes(segment.key)),
    now: new Date(),
    deleteSegment: async (staleSegment) => {
      const response = await fetchWithTimeout(
        `https://api.twitch.tv/helix/schedule/segment?broadcaster_id=${encodeURIComponent(
          args.broadcasterId
        )}&id=${encodeURIComponent(staleSegment.segmentId)}`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${args.accessToken}`,
            "Client-Id": args.clientId
          }
        }
      );
      return { status: response.status };
    }
  });
  for (const failure of staleCleanup.failures) {
    logRuntimeEvent("twitch.schedule.segment.delete_failed", { ...failure });
  }

  // A segment Twitch did not delete stays in the stored list, so a later sync tries again (M113).
  await replaceTwitchScheduleSegments([...nextSegments, ...staleCleanup.kept]);
  twitchSegmentsKeptAfterFailedDelete = new Set(staleCleanup.kept.map((segment) => segment.key));
  await patchIdentityConnection(args.state.twitch, "schedule-sync", {
    lastScheduleSyncAt: new Date().toISOString(),
    error: ""
  });

  if (skippedCount > 0) {
    await upsertIncident({
      scope: "twitch",
      severity: "warning",
      title: "Some schedule blocks could not be synced to Twitch",
      message: `${skippedCount} schedule block(s) were skipped because Twitch requires a duration between 30 and 1380 minutes.`,
      fingerprint: "twitch.schedule.duration.skipped"
    });
  } else {
    await resolveIncident("twitch.schedule.duration.skipped", "All schedule blocks fit Twitch schedule duration limits.");
  }

  if (staleCleanup.kept.length > 0) {
    await upsertIncident({
      scope: "twitch",
      severity: "warning",
      title: "Old Twitch schedule segments were not deleted",
      message: describeKeptTwitchSegments(staleCleanup.failures),
      fingerprint: "twitch.schedule.delete.failed"
    });
  } else {
    await resolveIncident("twitch.schedule.delete.failed", "Twitch deleted every old schedule segment.");
  }
}

/**
 * Puts the connection status back on measurement when the record says broken but the token is not.
 *
 * Runs before reconcileTwitch on purpose: that function returns immediately unless the status is
 * connected, and so do the moderation sync, the schedule sync and the event registration behind
 * it. A record wrongly stuck on error therefore switches three features off and keeps them off,
 * with no path back that does not involve a second trip through OAuth — which is a lot to ask of
 * an operator whose token was fine the whole time.
 *
 * Deliberately narrow. It only ever moves error to connected, never the other way: deciding that a
 * connection is broken stays with the code that actually tried to use it. Everything about the
 * record other than the status and the stale error text is left exactly as it was, so the healed
 * connection carries the same token, the same account and the same sync history it always had.
 */
async function healTwitchConnection(): Promise<void> {
  const state = await readAppState();
  const decision = decideTwitchConnectionHeal({
    status: state.twitch.status,
    accessToken: state.twitch.accessToken,
    error: state.twitch.error,
    lastAttemptAt: twitchConnectionHealLastAttemptAt,
    now: Date.now()
  });

  if (!decision.attempt) {
    return;
  }

  twitchConnectionHealLastAttemptAt = Date.now();
  const verdict = await validateTwitchAccessToken(state.twitch.accessToken);

  if (!verdict.healthy) {
    // Logged rather than acted on. A rejected token means the error status was right all along,
    // a short grant means only a reconnect will do, and an unreachable Twitch means we learned
    // nothing — none of the three is a reason to write anything to the record.
    logRuntimeEvent("twitch.connection.heal.declined", {
      reason: verdict.reason,
      ...(verdict.reason === "rejected" ? { status: verdict.status } : {}),
      ...(verdict.reason === "missing-scopes" ? { missingScopes: verdict.missingScopes.join(" ") } : {}),
      ...(verdict.reason === "unreachable" ? { error: verdict.message } : {})
    });
    return;
  }

  if (!(await patchIdentityConnection(state.twitch, "heal", { status: "connected", error: "" }))) {
    return;
  }

  await appendAuditEvent(
    "twitch.connected",
    `Restored the Twitch connection for ${verdict.login || state.twitch.broadcasterLogin} after the stored access still checked out.`
  );
  logRuntimeEvent("twitch.connection.heal.restored", { login: verdict.login, userId: verdict.userId });
}

/**
 * A failed proactive refresh of the identity token. Always the `twitch.refresh.failed` incident; a
 * refresh token Twitch refused also sets the connection to error (owner Q3), which is what the
 * status chip and the gates on chat, moderation and schedule sync read.
 */
async function recordIdentityRefreshFailure(error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : "Unknown Twitch refresh failure.";
  logRuntimeEvent("twitch.refresh.failed", { account: "identity", error: message });
  await upsertIncident({
    scope: "twitch",
    severity: "critical",
    title: "Twitch token refresh failed",
    message,
    fingerprint: "twitch.refresh.failed"
  });
  await markIdentityRefreshRefused(error);
}

/**
 * Only a refused refresh token, never a Twitch that is down or slow: that says nothing about the
 * token, and an error status for it would switch chat, moderation and the schedule sync off over a
 * network blip. The record keeps its token, account and sync history; the operator reconnects.
 *
 * True for a refused token: its alert is "Reconnect Twitch", once, when the entry opens, so a caller with
 * an alert of its own (the 401 retries of reconciliation and schedule sync) leaves it out. Each sent its
 * own besides, and sendAlert dedups by subject, so one refused token gave up to three alerts in one cycle.
 */
async function markIdentityRefreshRefused(error: unknown): Promise<boolean> {
  if (!isIdentityRefreshRefusal(error)) {
    return false;
  }

  const state = await readAppState();
  // Read before the write: the alert belongs to the moment the entry opens (R2), not to each refusal.
  const opening = opensIncident(state.incidents, "twitch.reconnect.required");
  const marked = await patchIdentityConnection(state.twitch, "refresh-refused", {
    status: "error",
    error: TWITCH_REFRESH_REFUSED_ERROR
  });
  if (!marked) {
    // A reconnect replaced the refused token meanwhile: there is nothing left to reconnect, and
    // nothing for the caller to alert about either.
    return true;
  }
  const message = `Twitch refused the stored refresh token of ${state.twitch.broadcasterLogin || "the bot account"}, so the connection cannot be renewed. Reconnect it under Admin → Settings → Twitch accounts; until then title, category and schedule sync are paused, and chat cannot sign in once the access token has run out.`;
  await upsertIncident({
    scope: "twitch",
    severity: "critical",
    title: "Reconnect Twitch",
    message,
    fingerprint: "twitch.reconnect.required"
  });
  logRuntimeEvent("twitch.refresh.refused", { account: "identity", status: error.status });
  // The proactive refresh, five minutes before the token runs out, is where a refusal is usually found;
  // since M87 it alerted nobody, while the same refusal found by a Helix call's 401 retry did (R2).
  if (opening) {
    await sendAlert("Reconnect Twitch", message).catch((alertError: unknown) => {
      logRuntimeEvent("alert.delivery.failed", {
        subject: "Reconnect Twitch",
        error: alertError instanceof Error ? alertError.message : String(alertError)
      });
    });
  }
  return true;
}

/**
 * The reconnect entry holds while the connection is in error; a connected record means the operator
 * reconnected (the heal leaves a refused record alone), so both the entry and the refresh failure
 * that led to it are over.
 */
async function closeTwitchReconnectIncident(state: AppState): Promise<void> {
  const open = state.incidents.some(
    (incident) => incident.fingerprint === "twitch.reconnect.required" && incident.status === "open"
  );
  if (!open) {
    return;
  }

  await resolveIncident("twitch.reconnect.required", "Twitch was reconnected.");
  await resolveIncident("twitch.refresh.failed", "Twitch was reconnected.");
}

async function reconcileTwitch(): Promise<void> {
  const state = await readAppState();
  if (state.twitch.status !== "connected" || !state.twitch.accessToken || !state.twitch.broadcasterId) {
    return;
  }

  // Refreshed before the early return below, not after it. The stored token is what the chat bridge
  // authenticates with on every sync, and that sync runs whether or not anything is scheduled. With
  // the refresh sitting behind "is something playing", a channel with an empty programme let its
  // token expire and then could not reconnect to chat — the one part of the product that is
  // supposed to keep working while nothing is on air.
  const expiresAt = state.twitch.tokenExpiresAt ? new Date(state.twitch.tokenExpiresAt).getTime() : 0;
  let twitchAccessToken = state.twitch.accessToken;
  const twitchClientId = getTwitchClientId(state);
  if (expiresAt > 0 && expiresAt - Date.now() < TWITCH_TOKEN_REFRESH_WINDOW_MS) {
    // A refresh that fails ends this step, not the cycle (M87): the token is expiring or gone, so
    // nothing below could use it, but the heartbeat, the sweep, live status and chat still run.
    try {
      twitchAccessToken = await refreshIdentityAccessToken();
    } catch (error) {
      await recordIdentityRefreshFailure(error);
      return;
    }
  }
  await closeTwitchReconnectIncident(state);

  const currentScheduleItem = getCurrentScheduleItem(state);
  const currentAsset = state.assets.find((asset) => asset.id === state.playout.currentAssetId) ?? null;
  if (!currentScheduleItem && !currentAsset) {
    return;
  }

  // The chapter on air right now, derived from elapsed playback rather than from boundary
  // events. That makes the sync level-based: every cycle asks "what should the channel say at
  // this second", which applies a crossed boundary within one cycle and also lets a broadcaster
  // account connected mid-video catch up on the next cycle without any replayed events.
  const currentChapter =
    currentAsset && state.playout.currentAssetId === currentAsset.id && state.playout.processStartedAt !== ""
      ? getAssetChapterAt(
          parseAssetChaptersJson(currentAsset.chaptersJson),
          Math.max(0, Math.floor((Date.now() - new Date(onAirItemZeroAt(state.playout)).getTime()) / 1000))
        )
      : null;
  // The chapter title replaces the asset title inside the usual composition, so the replay
  // prefix and hashtags still apply; an empty chapter title falls back to the asset title.
  const metadataAsset =
    currentAsset && currentChapter?.title ? { ...currentAsset, title: currentChapter.title } : currentAsset;
  const fallbackTitle = resolveTwitchFallbackTitle({
    locale: resolveChannelLanguage(state.managedConfig),
    scheduleTitle: currentScheduleItem?.title || "",
    playoutTitle: state.playout.currentTitle
  });
  const desiredTitle = metadataAsset ? buildTwitchMetadataTitle(metadataAsset, fallbackTitle) : fallbackTitle;
  let desiredCategoryId = getTwitchDefaultCategoryId(state);
  const desiredCategoryCandidate =
    currentChapter?.categoryName || currentAsset?.categoryName || currentScheduleItem?.categoryName || "";
  let desiredCategoryName = desiredCategoryCandidate;
  const categoryCache = new Map<string, { id: string; name: string } | null>();
  const presenceStatus = describePresenceStatus({
    activeWindows: state.presenceWindows.map((window) => ({
      actor: window.actor,
      minutes: window.minutes,
      createdAt: new Date(window.createdAt),
      expiresAt: new Date(window.expiresAt)
    })),
    now: new Date(),
    fallbackEmoteOnly: state.moderation.fallbackEmoteOnly,
    enabled: state.moderation.enabled
  });
  const metadataSyncGate = resolveTwitchMetadataSyncGate({
    configuredLogin: getTwitchBroadcastChannelLogin(state),
    identityLogin: state.twitch.broadcasterLogin,
    broadcasterConnection: state.twitchBroadcaster
  });

  // The broadcaster slot's token ages exactly like the identity's, so it gets the same
  // treatment: refreshed ahead of expiry rather than only after a 401, and rebindable by the
  // 401 retry below. Only relevant in broadcaster mode — while waiting there is no token, and
  // without a split the identity token carries the writes.
  let broadcasterSlotAccessToken = state.twitchBroadcaster.accessToken;
  if (metadataSyncGate.mode === "broadcaster") {
    const slotExpiresAt = state.twitchBroadcaster.tokenExpiresAt
      ? new Date(state.twitchBroadcaster.tokenExpiresAt).getTime()
      : 0;
    if (slotExpiresAt > 0 && slotExpiresAt - Date.now() < TWITCH_TOKEN_REFRESH_WINDOW_MS) {
      try {
        broadcasterSlotAccessToken = await refreshBroadcasterSlotAccessToken();
      } catch (error) {
        // The slot's status stays as it is (see refreshBroadcasterSlotAccessToken); the incident
        // names the failure and the next cycle retries.
        const message = error instanceof Error ? error.message : "Unknown Twitch broadcaster refresh failure.";
        await upsertIncident({
          scope: "twitch",
          severity: "critical",
          title: "Twitch token refresh failed",
          message:
            error instanceof TwitchTokenRefreshError && error.refused
              ? `${message} Reconnect the broadcast channel account ${state.twitchBroadcaster.broadcasterLogin || getTwitchBroadcastChannelLogin(state)} under Admin → Settings → Twitch accounts.`
              : message,
          fingerprint: "twitch.refresh.failed"
        });
        logRuntimeEvent("twitch.refresh.failed", { account: "broadcaster", error: message });
        return;
      }
    }
  }

  const sync = async (accessToken: string) => {
    let channelWriteThrottled = false;

    if (metadataSyncGate.mode === "waiting-for-broadcaster") {
      // The identity token could write title and category — but only to the identity's own
      // channel, which is the wrong-channel failure this gate exists to end. Until the broadcaster
      // account is connected the sync waits visibly instead of writing somewhere wrong. The wait
      // sits before the category lookup on purpose: resolving categories for a write that cannot
      // happen would spend rate limit on nothing. Emote-only below is unaffected — it is a
      // moderator action and needs no broadcaster token.
      await upsertIncident({
        scope: "twitch",
        severity: "info",
        title: "Twitch metadata sync is waiting for the broadcast channel connection",
        message: `${TWITCH_METADATA_WAITING_MESSAGE} Title, category and schedule of the broadcast channel ${metadataSyncGate.broadcastChannelLogin} stay untouched until ${metadataSyncGate.broadcastChannelLogin} itself connects as channel owner (Admin → Settings → Twitch accounts). Chat and moderation keep running through the bot account ${state.twitch.broadcasterLogin}.`,
        fingerprint: "twitch.metadata.waiting-for-broadcaster"
      });
    } else {
      await resolveIncident(
        "twitch.metadata.waiting-for-broadcaster",
        "Twitch metadata sync has a channel it may write to."
      );

      // With a broadcaster connection the writes carry its token and target its channel; without
      // a split they carry the identity's, which is the pre-split behaviour unchanged.
      const metadataBroadcasterId =
        metadataSyncGate.mode === "broadcaster" ? state.twitchBroadcaster.broadcasterId : state.twitch.broadcasterId;
      const metadataAccessToken =
        metadataSyncGate.mode === "broadcaster" ? broadcasterSlotAccessToken : accessToken;

      const resolvedCategory = await resolveTwitchCategory({
        accessToken,
        categoryName: desiredCategoryCandidate,
        clientId: twitchClientId
      });

      if (resolvedCategory) {
        desiredCategoryId = resolvedCategory.id;
        desiredCategoryName = resolvedCategory.name;
        await resolveIncident(
          "twitch.category.lookup.failed",
          `Resolved Twitch category ${resolvedCategory.name} for the current playout item ${desiredTitle}.`
        );
      } else if (!desiredCategoryId) {
        await upsertIncident({
          scope: "twitch",
          severity: "warning",
          title: "Twitch category lookup failed",
          message: `Could not resolve a Twitch category id for "${desiredCategoryCandidate || "unknown"}". Title sync still continues.`,
          fingerprint: "twitch.category.lookup.failed"
        });
      } else {
        await resolveIncident(
          "twitch.category.lookup.failed",
          `Using default Twitch category for the current playout item ${desiredTitle}.`
        );
      }

      // One decision point in front of the channel PATCH: gate, skip-if-unchanged, and the
      // 30-second write throttle that chapter boundaries made necessary. See twitch-sync-policy.
      const writeDecision = decideTwitchChannelMetadataWrite({
        gateMode: metadataSyncGate.mode,
        desiredTitle,
        desiredCategoryId,
        lastSyncedTitle: state.twitch.lastSyncedTitle,
        lastSyncedCategoryId: state.twitch.lastSyncedCategoryId,
        lastWriteAtMs: lastChannelMetadataWriteAtMs,
        nowMs: Date.now()
      });
      channelWriteThrottled = !writeDecision.write && writeDecision.reason === "throttled";

      if (writeDecision.write) {
        const channelBody: Record<string, string> = { title: desiredTitle };
        if (desiredCategoryId) {
          channelBody.game_id = desiredCategoryId;
        }

        const channelResponse = await fetchWithTimeout(
          `https://api.twitch.tv/helix/channels?broadcaster_id=${encodeURIComponent(metadataBroadcasterId)}`,
          {
            method: "PATCH",
            headers: {
              Authorization: `Bearer ${metadataAccessToken}`,
              "Client-Id": twitchClientId,
              "Content-Type": "application/json"
            },
            body: JSON.stringify(channelBody)
          }
        );

        if (!channelResponse.ok) {
          throw new Error(`Channel metadata sync failed with status ${channelResponse.status}.`);
        }

        lastChannelMetadataWriteAtMs = Date.now();
      }
    }

    // Emote-only is a moderator action, not a broadcaster one: Helix chat-settings accepts
    // broadcaster_id=<channel> with moderator_id=<caller> for any caller who moderates there. So
    // unlike title and category this write does not have to wait for a broadcaster connection —
    // it targets the broadcast channel directly, whose id is looked up by login and cached for
    // the process lifetime. Without a split both ids collapse to the identity, as before.
    const broadcastChannelLogin = resolveBroadcastChannelLogin({
      configuredLogin: getTwitchBroadcastChannelLogin(state),
      identityLogin: state.twitch.broadcasterLogin
    });
    const chatSettingsBroadcasterId = isBroadcastChannelSplit({
      configuredLogin: getTwitchBroadcastChannelLogin(state),
      identityLogin: state.twitch.broadcasterLogin
    })
      ? await twitchUserIdResolver.resolve({
          login: broadcastChannelLogin,
          accessToken,
          clientId: twitchClientId
        })
      : state.twitch.broadcasterId;

    // Decided, not repeated: a switched-off policy leaves Twitch alone, an unchanged mode is not
    // rewritten every 30 s, and a hand change on Twitch is re-asserted at most every ten minutes.
    const desiredEmoteOnly = presenceStatus.chatMode === "emote-only";
    const chatSettingsDecision = resolveChatSettingsWrite({
      moderationEnabled: state.moderation.enabled,
      desiredEmoteOnly,
      lastWrittenEmoteOnly: lastChatSettingsWrite.emoteOnly,
      lastWriteAtMs: lastChatSettingsWrite.atMs,
      nowMs: Date.now(),
      reassertIntervalMs: CHAT_SETTINGS_REASSERT_INTERVAL_MS
    });
    if (chatSettingsDecision.write) {
      const chatResponse = await fetchWithTimeout(
        `https://api.twitch.tv/helix/chat/settings?broadcaster_id=${encodeURIComponent(
          chatSettingsBroadcasterId
        )}&moderator_id=${encodeURIComponent(state.twitch.broadcasterId)}`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Client-Id": twitchClientId,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ emote_mode: desiredEmoteOnly })
        }
      );

      if (!chatResponse.ok) {
        // Forget the last write so the next cycle tries again rather than believing it stuck.
        lastChatSettingsWrite = { emoteOnly: null, atMs: 0 };
        throw new Error(`Chat settings sync failed with status ${chatResponse.status}.`);
      }
      lastChatSettingsWrite = { emoteOnly: desiredEmoteOnly, atMs: Date.now() };
      // The one line that says what Stream247 did to the channel's chat mode, and why.
      // Both accounts by name and id: on 2026-09-28 a bare "broadcasterId" here was read as the bot's
      // id, and the live check went to the bot's channel instead of the broadcast channel.
      logRuntimeEvent("twitch.chat_settings.written", {
        emoteOnly: desiredEmoteOnly,
        reason: chatSettingsDecision.reason,
        channelLogin: broadcastChannelLogin,
        channelId: chatSettingsBroadcasterId,
        botLogin: state.twitch.broadcasterLogin,
        botId: state.twitch.broadcasterId
      });
    }

    // Recorded only when metadata actually synced. Booking a "last synced" title while waiting
    // would make the dashboard claim a sync that never reached any channel. A throttled write is
    // the same lie one step smaller, so its last-synced values stay untouched too — that is also
    // what makes the next cycle still see the difference and retry after the interval.
    if (metadataSyncGate.mode !== "waiting-for-broadcaster") {
      await patchIdentityConnection(state.twitch, "metadata-sync", {
        status: "connected",
        lastMetadataSyncAt: new Date().toISOString(),
        ...(channelWriteThrottled
          ? {}
          : {
              lastSyncedTitle: desiredTitle,
              lastSyncedCategoryName: desiredCategoryName,
              lastSyncedCategoryId: desiredCategoryId
            }),
        error: ""
      });
    }
  };

  const syncScheduleIfEnabled = async (accessToken: string, syncState: AppState, successMessage: string): Promise<void> => {
    if (!resolveTwitchScheduleSyncEnabled(syncState.managedConfig, process.env)) {
      await resolveIncident("twitch.schedule.sync.failed", "Twitch schedule sync is disabled by configuration.");
      return;
    }

    // Same gate as title and category: schedule segments are broadcaster-owned writes, and the
    // waiting incident from sync() already names the state, so this only has to not write.
    if (metadataSyncGate.mode === "waiting-for-broadcaster") {
      await resolveIncident("twitch.schedule.sync.failed", TWITCH_METADATA_WAITING_MESSAGE);
      return;
    }

    await syncTwitchSchedule({
      state: syncState,
      // Both sides of the M51/M52 merge belong here: the token and broadcaster id follow the
      // metadata gate (identity vs. broadcaster connection), and the timezone follows managed
      // config rather than the env.
      accessToken: metadataSyncGate.mode === "broadcaster" ? syncState.twitchBroadcaster.accessToken : accessToken,
      broadcasterId:
        metadataSyncGate.mode === "broadcaster" ? syncState.twitchBroadcaster.broadcasterId : syncState.twitch.broadcasterId,
      timeZone: resolveChannelTimeZone(syncState.managedConfig),
      clientId: twitchClientId,
      categoryCache
    });
    await resolveIncident("twitch.schedule.sync.failed", successMessage);
  };

  try {
    await sync(twitchAccessToken);
    await resolveIncident("twitch.reconcile.failed", "Twitch reconciliation succeeded.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Twitch reconciliation error.";
    if (message.includes("401")) {
      try {
        // The message does not say which token 401'd, and in broadcaster mode a sync uses both:
        // the identity's for the category lookup and chat settings, the slot's for the channel
        // PATCH. Refreshing both before the single retry keeps the recovery one round instead of
        // burning the retry on the token that was still fine.
        twitchAccessToken = await refreshIdentityAccessToken();
        if (metadataSyncGate.mode === "broadcaster") {
          broadcasterSlotAccessToken = await refreshBroadcasterSlotAccessToken();
        }
        await sync(twitchAccessToken);
        await resolveIncident("twitch.reconcile.failed", "Twitch reconciliation succeeded after token refresh.");
      } catch (refreshError) {
        const refreshMessage = refreshError instanceof Error ? refreshError.message : "Unknown Twitch refresh failure.";
        await upsertIncident({
          scope: "twitch",
          severity: "critical",
          title: "Twitch token refresh failed",
          message: refreshMessage,
          fingerprint: "twitch.refresh.failed"
        });
        const refused = await markIdentityRefreshRefused(refreshError);
        await upsertIncident({
          scope: "twitch",
          severity: "warning",
          title: "Twitch reconciliation failed",
          message: refreshMessage,
          fingerprint: "twitch.reconcile.failed"
        });
        if (!refused) {
          await sendAlert("Twitch reconciliation warning", refreshMessage);
        }
        return;
      }
    } else {
      await upsertIncident({
        scope: "twitch",
        severity: "warning",
        title: "Twitch reconciliation failed",
        message,
        fingerprint: "twitch.reconcile.failed"
      });
      await sendAlert("Twitch reconciliation warning", message);
      return;
    }
  }

  try {
    await syncScheduleIfEnabled(twitchAccessToken, await readAppState(), "Twitch schedule synchronization succeeded.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown Twitch schedule synchronization error.";
    if (message.includes("401")) {
      try {
        // Same both-tokens rule as the metadata retry above. The schedule sync re-reads state,
        // so the slot refresh only has to persist the new token for the retry to pick it up.
        twitchAccessToken = await refreshIdentityAccessToken();
        if (metadataSyncGate.mode === "broadcaster") {
          await refreshBroadcasterSlotAccessToken();
        }
        await syncScheduleIfEnabled(
          twitchAccessToken,
          await readAppState(),
          "Twitch schedule synchronization succeeded after token refresh."
        );
        return;
      } catch (refreshError) {
        const refreshMessage =
          refreshError instanceof Error ? refreshError.message : "Unknown Twitch schedule refresh failure.";
        await upsertIncident({
          scope: "twitch",
          severity: "critical",
          title: "Twitch token refresh failed",
          message: refreshMessage,
          fingerprint: "twitch.refresh.failed"
        });
        const refused = await markIdentityRefreshRefused(refreshError);
        await upsertIncident({
          scope: "twitch",
          severity: "warning",
          title: "Twitch schedule synchronization failed",
          message: refreshMessage,
          fingerprint: "twitch.schedule.sync.failed"
        });
        if (!refused) {
          await sendAlert("Twitch schedule sync warning", refreshMessage);
        }
        return;
      }
    }

    await upsertIncident({
      scope: "twitch",
      severity: "warning",
      title: "Twitch schedule synchronization failed",
      message,
      fingerprint: "twitch.schedule.sync.failed"
    });
    await sendAlert("Twitch schedule sync warning", message);
  }
}

async function reconcileTwitchLiveStatus(): Promise<void> {
  const state = await readAppState();
  const clientId = getTwitchClientId(state);
  const clientSecret = getTwitchClientSecret(state);
  const broadcasterId = state.twitch.broadcasterId.trim();
  // The poll asks about the broadcast channel, not the connected account: those differ when the
  // stream key sends video to a channel the identity merely moderates, and the widget would
  // otherwise report the moderator's own (empty) channel as the live status. Part of the sync key
  // so a settings change re-polls immediately instead of serving the old channel for a minute.
  const broadcastChannelLogin = resolveBroadcastChannelLogin({
    configuredLogin: getTwitchBroadcastChannelLogin(state),
    identityLogin: state.twitch.broadcasterLogin
  });
  const usesBroadcastChannelLogin = isBroadcastChannelSplit({
    configuredLogin: getTwitchBroadcastChannelLogin(state),
    identityLogin: state.twitch.broadcasterLogin
  });
  const syncKey = [state.twitch.status, broadcasterId, broadcastChannelLogin, clientId, clientSecret].join("|");
  const now = Date.now();

  if (syncKey === twitchLiveStatusLastSyncKey && now < twitchLiveStatusNextSyncAt) {
    return;
  }

  twitchLiveStatusLastSyncKey = syncKey;
  twitchLiveStatusNextSyncAt = now + TWITCH_LIVE_STATUS_SYNC_INTERVAL_MS;

  if (state.twitch.status !== "connected" || !broadcasterId || !clientId || !clientSecret) {
    if (state.twitch.liveStatus !== "unknown" || state.twitch.viewerCount !== 0 || state.twitch.startedAt) {
      await patchIdentityConnection(state.twitch, "live-status", { liveStatus: "unknown", viewerCount: 0, startedAt: "" });
    }
    return;
  }

  try {
    const snapshot = await fetchTwitchLiveStatus(
      usesBroadcastChannelLogin
        ? { broadcasterLogin: broadcastChannelLogin, clientId, clientSecret }
        : { broadcasterId, clientId, clientSecret }
    );

    if (
      state.twitch.liveStatus === snapshot.liveStatus &&
      state.twitch.viewerCount === snapshot.viewerCount &&
      (state.twitch.startedAt || "") === snapshot.startedAt
    ) {
      return;
    }

    await patchIdentityConnection(state.twitch, "live-status", {
      liveStatus: snapshot.liveStatus,
      viewerCount: snapshot.viewerCount,
      startedAt: snapshot.startedAt
    });
  } catch (error) {
    if (state.twitch.liveStatus !== "unknown" || state.twitch.viewerCount !== 0 || state.twitch.startedAt) {
      await patchIdentityConnection(state.twitch, "live-status", { liveStatus: "unknown", viewerCount: 0, startedAt: "" });
    }

    logRuntimeEvent("twitch.live-status.sync.failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

async function reconcileTwitchEventSub(): Promise<void> {
  const state = await readAppState();
  const clientId = getTwitchClientId(state);
  const clientSecret = getTwitchClientSecret(state);
  // Alerts are about the BROADCAST CHANNEL; follow is read with the bot as moderator. Until 2.1 all of
  // it was subscribed on the bot's own id (twitch-eventsub.ts: EventSubTarget).
  const accounts = resolveTwitchAccountsForState(state, process.env);
  let eventSubChannelId = accounts.channel.userId;
  if (accounts.mode === "split" && state.twitch.accessToken) {
    try {
      eventSubChannelId = await twitchUserIdResolver.resolve({
        login: accounts.channel.login,
        accessToken: state.twitch.accessToken,
        clientId
      });
    } catch {
      eventSubChannelId = "";
    }
  }
  // What the channel owner's token really grants: an owner connected before 2.1 lacks the alert scopes,
  // and subscribing for them anyway fails every sync with 403 (M69 review). Measured per token, cached.
  const ownerScopes =
    accounts.mode === "split" && accounts.owner.status === "connected"
      ? await readChannelOwnerScopes(state.twitchBroadcaster.accessToken, (url, init) => fetchWithTimeout(url, init))
      : null;
  const eventSubTarget = {
    channelId: eventSubChannelId,
    botId: accounts.bot.id,
    channelOwnerCovers: accounts.mode !== "split" || accounts.owner.status === "connected",
    channelOwnerScopes: ownerScopes
  };
  const syncKey = [
    state.engagement.alertsEnabled ? "alerts-on" : "alerts-off",
    resolveAlertsRuntimeEnabled(state.managedConfig, process.env) ? "runtime-on" : "runtime-off",
    state.twitch.status,
    eventSubTarget.channelId,
    eventSubTarget.botId,
    eventSubTarget.channelOwnerCovers ? "owner-covers" : "owner-missing",
    (ownerScopes ?? ["unmeasured"]).slice().sort().join(","),
    clientId,
    resolveAppBaseUrl(state.managedConfig),
    resolveTwitchEventSubSecret(state.managedConfig, process.env) ? "secret-set" : "secret-missing"
  ].join("|");
  const now = Date.now();
  if (syncKey === twitchEventSubLastSyncKey && now < twitchEventSubNextSyncAt) {
    return;
  }

  twitchEventSubLastSyncKey = syncKey;
  twitchEventSubNextSyncAt = now + TWITCH_EVENTSUB_SYNC_INTERVAL_MS;

  try {
    const result = await syncTwitchEventSubSubscriptions({
      state,
      env: process.env,
      clientId,
      clientSecret,
      target: eventSubTarget
    });

    if (result.status === "skipped") {
      if (result.enabled) {
        await upsertIncident({
          scope: "twitch",
          severity: "warning",
          title: "Twitch EventSub registration skipped",
          message: `EventSub alerts are enabled, but registration skipped: ${result.reason || "unknown reason"}.`,
          fingerprint: "twitch.eventsub.sync.skipped"
        });
      } else {
        await resolveIncident("twitch.eventsub.sync.failed", "Twitch EventSub alerts are disabled.");
        await resolveIncident("twitch.eventsub.sync.skipped", "Twitch EventSub alerts are disabled.");
      }
      return;
    }

    await resolveIncident("twitch.eventsub.sync.failed", "Twitch EventSub synchronization succeeded.");
    await resolveIncident("twitch.eventsub.sync.skipped", "Twitch EventSub configuration is complete.");
    // Alert types that are switched on but withheld because the broadcast channel itself has not granted
    // them: said out loud instead of a silent "configuration complete" (M69 review).
    const withheld = result.waitingForChannelOwner ?? [];
    if (result.enabled && withheld.length > 0) {
      const ownerConnected = accounts.owner.status === "connected";
      await upsertIncident({
        scope: "twitch",
        severity: "info",
        title: "Some viewer alerts wait for the channel owner",
        message: `${withheld.join(", ")} ${withheld.length === 1 ? "is" : "are"} not subscribed for the broadcast channel ${accounts.channel.login}: ${
          ownerConnected
            ? `the channel owner connection lacks the scope — reconnect ${accounts.channel.login} under Admin → Settings → Twitch accounts (connections made before 2.1 lack the alert scopes)`
            : `Twitch delivers them only once ${accounts.channel.login} itself connects under Admin → Settings → Twitch accounts`
        }. Follow alerts run through the bot account.`,
        fingerprint: "twitch.eventsub.waiting-for-channel-owner"
      });
    } else {
      await resolveIncident("twitch.eventsub.waiting-for-channel-owner", "No viewer alert type is waiting for the channel owner.");
    }
    if (result.created.length > 0 || result.deleted.length > 0) {
      await appendAuditEvent(
        "twitch.eventsub.sync",
        `EventSub ${result.status}; created=${result.created.join(",") || "none"} deleted=${result.deleted.length}.`
      );
    }
  } catch (error) {
    twitchEventSubNextSyncAt = Date.now() + 2 * 60_000;
    const message = error instanceof Error ? error.message : "Unknown Twitch EventSub sync error.";
    await upsertIncident({
      scope: "twitch",
      severity: "warning",
      title: "Twitch EventSub synchronization failed",
      message,
      fingerprint: "twitch.eventsub.sync.failed"
    });
  }
}

async function reconcileEngagementGame(): Promise<void> {
  const state = await readAppState();
  const snapshot = engagementGameTracker.getSnapshot(state.engagement, new Date());
  if (!engagementGameTracker.isSnapshotChanged(snapshot)) {
    return;
  }

  await updateEngagementGameRuntimeRecord(snapshot);
}

// Tracks which asset the last vote was opened against, so a poll is opened once per programme
// item rather than every cycle.
let lastVotedAssetId = "";
// How long a chat-skipped item is held out of selection, matching the operator skip default.
const CHAT_SKIP_HOLD_MINUTES = 60;

/**
 * Drives the viewer vote from the worker cycle.
 *
 * The poll opens shortly after an item goes on air and settles well before the boundary, so the
 * result is visible to viewers before it takes effect. Candidates come from the upcoming queue, so
 * a vote can only ever reorder what was already scheduled to play -- chat steers the programme, it
 * does not bypass it.
 *
 * The tally lives in the ChatControlRuntime and is flushed here only when it changed, because
 * state writes serialise on a global lock and a busy poll would otherwise hammer it.
 */
/**
 * Applies the effects the IRC handler could only record: a passed skip vote and viewer requests.
 *
 * Requests are resolved against assets explicitly released for viewer requests, with the requester's
 * cooldown and the outstanding-request cap enforced. A rejection is recorded with its reason rather
 * than dropped, so an operator can see why chat did not get what it asked for.
 */
async function drainChatEffects(state: AppState, config: ChatInteractionConfig): Promise<void> {
  const effects = pendingChatEffects.splice(0, pendingChatEffects.length);
  if (effects.length === 0) {
    return;
  }

  const requestPass = new ChatViewerRequestPass({
    queuedAssetIds: state.playout.queuedAssetIds,
    history: {
      markPlayed: markChatViewerRequestsPlayed,
      listRecent: listRecentChatViewerRequests,
      countQueued: countQueuedChatViewerRequests
    }
  });

  for (const effect of effects) {
    if (effect.kind === "skip-passed") {
      const now = new Date().toISOString();
      // `as`: assigned inside the updater, which TypeScript's narrowing does not follow.
      let decision = { kind: "stale" } as PassedSkipVoteDecision;
      let onAirAtApply = "";
      // What the operator skip does (lib/server/broadcast.ts) when no override holds the air: hold the
      // asset out of selection for a while and restart playout, rather than inventing a second skip path
      // that could drift from it. While a Pin or Fallback holds the air it does nothing (M78): the
      // operator's Skip ends the override, a viewer vote must not. Nor while the operator's Play now /
      // Insert is pending or on air (M79): a vote must not cut it. The IRC handler stops counting votes
      // once the cycle has seen the override or insert; this catches a vote that passed before that,
      // judged on the row as it is now. The same judgement (decidePassedSkipVote) drops a vote for an item that has left
      // the air or that a Skip already holds out: applied, such a vote took the skip hold off the item an
      // operator's Skip had just ended a pin of, and the restart flag started that item again from 0.
      await updatePlayoutRuntime((playout, current) => {
        onAirAtApply = playout.currentAssetId;
        decision = decidePassedSkipVote({ ...playout, votedAssetId: effect.assetId, assets: current.assets, nowMs: Date.now() });
        return decision.kind !== "apply"
          ? playout
          : {
              ...playout,
              status: "recovering",
              restartRequestedAt: now,
              heartbeatAt: now,
              skipAssetId: effect.assetId,
              skipUntil: new Date(Date.now() + CHAT_SKIP_HOLD_MINUTES * 60_000).toISOString(),
              message: "Skipped by chat vote."
            };
      });
      chatControl.clearSkipVote();
      if (decision.kind === "paused") {
        const heldBy = decision.hold;
        logRuntimeEvent("chat.skip.paused", { assetId: effect.assetId, hold: heldBy });
        // A pending insert has not aired yet: the voted item gives way to it, just not by the vote.
        await appendAuditEvent(
          "chat.skip.refused",
          heldBy === "insert"
            ? "Chat voted to skip the current item while the operator's Play now / Insert held the air; the vote was not applied."
            : `Chat voted to skip the current item while the operator's ${heldBy === "fallback" ? "Fallback" : "Pin"} held the air; the item stays on air.`
        );
        if (chatControl.claimSkipPausedReply()) {
          twitchChatBridge.say(formatChatSkipPausedReply(heldBy, viewerLanguage()));
        }
        continue;
      }
      if (decision.kind === "stale") {
        logRuntimeEvent("chat.skip.stale", { assetId: effect.assetId, currentAssetId: onAirAtApply });
        continue;
      }
      logRuntimeEvent("chat.skip.applied", { assetId: effect.assetId });
      await appendAuditEvent("chat.skip", "Chat voted to skip the current item.");
      continue;
    }

    if (effect.kind !== "request") {
      continue;
    }

    const { verdict, queuedRequestCount } = await requestPass.decide({
      actor: effect.actor,
      query: effect.query,
      candidates: state.assets.map((asset) => ({
        assetId: asset.id,
        title: buildAssetDisplayTitle(asset) || asset.id,
        // Only assets that are ready and not blocked may be requested.
        requestable: asset.status === "ready" && !isAssetBlockedForAutomaticSelection(asset)
      })),
      config,
      now: new Date()
    });

    if (!verdict.accepted) {
      logRuntimeEvent("chat.request.rejected", { actor: effect.actor, query: effect.query, reason: verdict.reason });
      // One answer per request (M104); a viewer hears why at most once a minute, so a wrong title typed
      // ten times is not ten lines from the bot, and the room at most five times in 30 s, so a flood of
      // refusals cannot take the lines other answers need (R23).
      replyToChatRequest({
        actor: effect.actor,
        verdict,
        position: 0,
        config,
        locale: viewerLanguage(),
        claimRefusal: (actor) => chatControl.claimRequestRefusalReply(actor),
        say: twitchChatBridge.say.bind(twitchChatBridge)
      });
      continue;
    }

    let position = 0;
    await updatePlayoutRuntime((playout) => {
      const queuedAssetIds = [...playout.queuedAssetIds, verdict.assetId];
      position = queuedAssetIds.length;
      return { ...playout, queuedAssetIds };
    });
    await appendChatViewerRequestRecord({ actor: effect.actor, assetId: verdict.assetId });
    logRuntimeEvent("chat.request.queued", { actor: effect.actor, assetId: verdict.assetId, queuedRequestCount: queuedRequestCount + 1 });
    await appendAuditEvent("chat.request", `${effect.actor} requested "${verdict.title}" from chat.`);
    // An accepted request is always confirmed: the request cooldown and the queue cap already bound how often.
    replyToChatRequest({
      actor: effect.actor,
      verdict,
      position,
      config,
      locale: viewerLanguage(),
      claimRefusal: (actor) => chatControl.claimRequestRefusalReply(actor),
      say: twitchChatBridge.say.bind(twitchChatBridge)
    });
  }
}

async function reconcileChatInteraction(): Promise<void> {
  const config = await readChatInteractionSettingsRecord();
  latestChatInteractionConfig = config;

  if (!config.enabled) {
    // Disabling viewer control ends the campaign in memory too, not just its row: otherwise a
    // re-enable within the window would resurrect a tally collected under the old rules.
    chatControl.clearSkipVote();
    if (chatControl.consumeDirty()) {
      await writeChatVoteSessionRecord({ status: "closed", updatedAt: new Date().toISOString() });
      await flushChatSkipVote();
    }
    return;
  }

  const state = await readAppState();
  latestChatProgrammeInfo = buildChatProgrammeInfo({
    playout: playoutProgrammeRowOf(state.playout),
    predictNext: (playout) => predictWorkerNextOnAir(state, playout),
    timeZone: resolveChannelTimeZone(state.managedConfig),
    appUrl: resolveAppBaseUrl(state.managedConfig),
    locale: resolveChannelLanguage(state.managedConfig)
  });
  latestChatProgrammeContext = { state, appUrl: resolveAppBaseUrl(state.managedConfig) };

  const outcome = chatControl.settleVoteIfDue(config);
  if (outcome?.winnerAssetId) {
    // Promote the winner to the front of the queue. Everything else keeps its order, so a vote
    // reorders the queue rather than replacing it.
    const remaining = state.playout.queuedAssetIds.filter((id) => id !== outcome.winnerAssetId);
    await updatePlayoutRuntime((playout) => ({
      ...playout,
      queuedAssetIds: [outcome.winnerAssetId, ...remaining]
    }));
    await appendAuditEvent(
      "chat.vote.decided",
      `Chat voted for "${outcome.winnerTitle}" (${String(outcome.totalVotes)} votes from ${String(outcome.voterCount)} viewers).`
    );
  } else if (outcome) {
    await appendAuditEvent("chat.vote.undecided", `Chat vote closed without a decision (${outcome.reason}).`);
  }

  const currentAssetId = state.playout.currentAssetId;
  latestPlayoutAssetId = currentAssetId;

  // A campaign belongs to one item — applySkipVote restarts the tally when the programme moves
  // on, but only when the next vote arrives. Without this clear, a boundary with no further
  // !skip would leave the previous item's progress on air for up to a full window.
  const skipSnapshot = chatControl.getSkipVoteRecord(config);
  if (skipSnapshot && currentAssetId && skipSnapshot.assetId !== currentAssetId) {
    chatControl.clearSkipVote();
  }

  // While the operator's Pin or Fallback (M78) or Play now / Insert (M79) holds the air no skip vote starts
  // or counts. A campaign collected before it ends here: its bar on air could no longer pass.
  latestOperatorHold = resolveOperatorHold({ ...state.playout, assets: state.assets, nowMs: Date.now() });
  if (latestOperatorHold !== "") {
    chatControl.clearSkipVote();
  }

  await drainChatEffects(state, config);

  // Checks for an *open* session, not merely a present one: a settled poll stays in the runtime
  // with status "closed" so its outcome can be read, and testing for presence alone would let the
  // first poll of a process be the only one that ever opens.
  const canOpenVote =
    config.votingEnabled &&
    Boolean(currentAssetId) &&
    currentAssetId !== lastVotedAssetId &&
    chatControl.getSession()?.status !== "open";

  if (canOpenVote) {
    const candidates = state.playout.queuedAssetIds
      .map((id) => state.assets.find((asset) => asset.id === id))
      .filter((asset): asset is AssetRecord => Boolean(asset))
      .slice(0, Math.max(2, config.voteOptionCount))
      .map((asset) => ({ assetId: asset.id, title: buildAssetDisplayTitle(asset) || asset.id }));

    if (chatControl.openVote({ id: `vote-${currentAssetId}-${String(Date.now())}`, candidates, config })) {
      lastVotedAssetId = currentAssetId;
    }
  }

  if (chatControl.consumeDirty()) {
    const session = chatControl.getSession();
    await writeChatVoteSessionRecord({
      id: session?.id ?? "",
      status: session?.status ?? "closed",
      openedAt: session?.openedAt ?? "",
      closesAt: session?.closesAt ?? "",
      options: session?.options ?? [],
      ballots: session?.ballots ?? {},
      winnerAssetId: chatControl.getLastOutcome()?.winnerAssetId ?? "",
      updatedAt: new Date().toISOString()
    });
    // The dirty flag covers both tallies, so a skip change flushes here too — this is also the
    // write that clears the row after clearSkipVote, which the throttled flush never sees.
    await flushChatSkipVote();
  }
}

/**
 * Reconciles the chat game against its settings and the live scene.
 *
 * Active means: the published overlay is on and some scene layer of kind "game" is enabled. The
 * intake follows the layer, not just the settings, so switching the layer off stops the game from
 * consuming chat at all and clears its persisted state — layers off must mean no game anywhere,
 * which is also the rollback story for the whole feature.
 */
async function reconcileChatGame(): Promise<void> {
  const settings = await readChatGameSettingsRecord();
  const state = await readAppState();
  const active = hasActiveChatGameLayer(state.overlay);

  // The persisted round is only fetched when the runtime might adopt it: on activation, or after
  // a restart when memory is empty. A running round never re-reads its own writes.
  const restore = active && !chatGameRuntime.isActive() ? await readChatGameRuntimeRecord() : null;
  const result = chatGameRuntime.sync({ active, settings, restore });

  if (result.becameInactive) {
    await clearChatGameRuntimeRecord();
    await appendAuditEvent("chat.game.cleared", "Chat game layer was disabled; game state was removed.");
    return;
  }

  await flushChatGameRuntime();
}

/**
 * Closes the incidents that describe an event which is over.
 *
 * The classification, both thresholds and every health rule are in incident-classes.ts; this is
 * only the I/O around it. It runs in the worker cycle rather than in the playout or uplink process
 * because it is the one loop that reads whole application state anyway, and because every signal it
 * needs is already persisted there by the other two: the playlist mtime and the playout heartbeat,
 * the uplink's status, uptime and destination states, and the worker cycle's own audit trail.
 * Nothing new is measured. The two windows that decide what those signals are worth -- the program
 * feed's staleness allowance and the uplink watchdogs -- are resolved from the same config the
 * runtime resolves them from, so a raised threshold cannot make the sweep more confident than the
 * mechanism it is reasoning about.
 *
 * It is not a one-shot startup step on purpose. An install whose channel is down at boot would get
 * nothing out of a startup sweep -- the areas are not healthy yet, and correctly so. Running every
 * cycle means the backlog clears the moment the channel has genuinely been well for the stability
 * window, which is exactly the claim the resolution note makes.
 */
async function resolveFinishedIncidents(state: AppState): Promise<void> {
  try {
    const nowMs = Date.now();
    const feedConfig = getProgramFeedConfig(process.env, getMediaRoot(), state.managedConfig);
    // The uplink publishes through the destinations the runtime last recorded for it; any of them
    // sitting in "error" is what evaluateUplinkDestinationStall watches, and it is reason enough to
    // stop calling the area healthy.
    const uplinkDestinationIds = new Set(state.playout.uplinkDestinationIds);
    const plan = planIncidentResolutions({
      incidents: state.incidents,
      healthyAreas: measureIncidentAreaHealth({
        nowMs,
        programFeedMode: isProgramFeedMode(),
        uplinkInputMode: STREAM247_UPLINK_INPUT_MODE,
        relayEnabled: STREAM247_RELAY_ENABLED,
        workerHeartbeatAt: state.playout.workerHeartbeatAt,
        // Exactly the allowance readProgramFeedRuntimeStatus uses to call the playlist stale.
        programFeedStaleMs: (feedConfig.bufferedSeconds + feedConfig.failoverSeconds) * 1000,
        uplinkWatchdogMs: getUplinkStallOptions(process.env, state.managedConfig),
        uplinkDestinationsHealthy: state.destinations
          .filter((destination) => uplinkDestinationIds.has(destination.id))
          .every((destination) => destination.status !== "error"),
        playout: state.playout
      }),
      nowMs
    });

    for (const entry of plan) {
      await resolveIncident(entry.fingerprint, entry.message);
      logRuntimeEvent("incident.auto_resolved", {
        fingerprint: entry.fingerprint,
        area: entry.area,
        reason: entry.reason
      });
    }
  } catch (error) {
    logRuntimeEvent("incident.auto_resolve_failed", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

const workerCycleStepIncidents = new CycleStepIncidentTracker();
// A step that keeps failing alerts after 30 min, as a crashing cycle did before M87 (R2).
const workerCycleStepAlerts = new CycleStepAlertWatch();

/**
 * The integration steps of one worker cycle, in the order they always ran. Each one fails on its own
 * (M87): a Twitch refresh Twitch refuses, a source host that is down or a sync that throws costs that
 * step, reported as `worker.step.failed` and the incident `worker.step.failed.<step>`, and the next
 * step runs.
 */
function buildWorkerCycleSteps(): CycleStep[] {
  return [
    // Disk self-protection runs before the syncs so a failing external integration — Twitch down, a
    // source erroring — can never stand between a filling disk and the one mechanism that frees it.
    // First, so the monitors below already know on the first cycle which of their incidents a
    // previous process left open (M95).
    { name: "state-incident-rearm", run: rearmStateIncidentsOnce },
    { name: "disk-watermark", run: enforceDiskWatermark },
    // The observation-only sibling: OS/database volume pressure cannot be evicted away, only
    // reported, and the report must not wait behind a wedged sync either.
    { name: "system-volume", run: observeSystemVolume },
    { name: "relay", run: observeRelay },
    { name: "asset-retention", run: sweepAssetRetention },
    { name: "destinations", run: syncDestinations },
    { name: "local-library", run: syncLocalMediaLibrary },
    { name: "direct-sources", run: syncDirectMediaSources },
    { name: "youtube-sources", run: syncYoutubePlaylistSources },
    { name: "twitch-sources", run: syncTwitchVodSources },
    // After the syncs, so assets discovered this cycle can already receive their chapters.
    { name: "chapters", run: backfillAssetChapters },
    // Ahead of the reconcile, because everything below is gated on the connected status and a
    // record wrongly stuck on error would otherwise keep gating it away forever.
    { name: "twitch-heal", run: healTwitchConnection },
    { name: "twitch-sync", run: reconcileTwitch },
    { name: "twitch-live-status", run: reconcileTwitchLiveStatus },
    { name: "twitch-eventsub", run: reconcileTwitchEventSub },
    {
      name: "chat",
      run: async () => {
        const chatCycleState = await readAppState();
        latestEngagementSettings = chatCycleState.engagement;
        latestManagedConfig = chatCycleState.managedConfig;
        await observeChannelTimeZone(chatCycleState);
        const chatInteractionForBridge = await readChatInteractionSettingsRecord();
        await twitchChatBridge.sync(chatCycleState, process.env, {
          chatInteractionEnabled: chatInteractionForBridge.enabled,
          // Not the settings row: it has no enabled column, its gameId defaults to "snake" and is never
          // empty, so `Boolean(gameId)` was constant true and held a connection open on installs with
          // every chat consumer switched off. The scene is where the operator's decision actually lives.
          chatGameEnabled: hasChatGameBridgeConsumer(chatCycleState.overlay)
        });
        // The cycle flush is what carries settings changes (position, count, the enable gate) to the
        // row when no chat is arriving to trigger the throttled one; identical content writes nothing.
        await flushChatOverlayMessages().catch((error: unknown) => {
          logRuntimeEvent("chat.overlay.flush_failed", {
            error: error instanceof Error ? error.message : String(error)
          });
        });
      }
    },
    { name: "engagement-game", run: reconcileEngagementGame },
    { name: "chat-interaction", run: reconcileChatInteraction },
    { name: "chat-game", run: reconcileChatGame }
  ];
}

async function recordWorkerCycleStepFailure(step: string, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  logRuntimeEvent("worker.step.failed", { step, error: message });
  workerCycleStepIncidents.markFailed(step);
  try {
    await upsertIncident({
      scope: "worker",
      severity: "warning",
      title: `Worker step ${step} failed`,
      message: `${message} The rest of the worker cycle kept running; the next run of this step that succeeds closes this entry.`,
      fingerprint: `worker.step.failed.${step}`
    });
  } catch {
    // The failure cannot be recorded either, so the database is what is gone. The cycle ends here as
    // it did before M87, and runLoop's failed-cycle path counts it towards the M86 outage budget;
    // carrying on would only add one connection timeout per remaining step.
    throw error;
  }
  const failingForMs = workerCycleStepAlerts.recordFailure(step, Date.now());
  if (failingForMs !== null) {
    await sendAlert(
      `Worker step ${step} keeps failing`,
      `The worker step ${step} has failed on every run for ${Math.round(failingForMs / 60_000)} min (open problem "Worker step ${step} failed"). The rest of the worker cycle keeps running. Last error: ${message}`
    ).catch((alertError: unknown) => {
      logRuntimeEvent("alert.delivery.failed", {
        subject: `Worker step ${step} keeps failing`,
        error: alertError instanceof Error ? alertError.message : String(alertError)
      });
    });
  }
}

async function closeWorkerCycleStepIncident(step: string): Promise<void> {
  workerCycleStepAlerts.recordSuccess(step);
  if (!workerCycleStepIncidents.needsResolve(step)) {
    return;
  }

  await resolveIncident(`worker.step.failed.${step}`, `Worker step ${step} succeeded again.`);
  workerCycleStepIncidents.markResolved(step);
}

async function runWorkerCycle(): Promise<void> {
  workerRemoteCallBudget = RemoteCallBudget.forCycle(LOOP_STALL_TIMEOUT_MS);
  await runIsolatedCycleSteps(buildWorkerCycleSteps(), {
    onFailure: recordWorkerCycleStepFailure,
    onSuccess: closeWorkerCycleStepIncident
  });
  // A runtime heartbeat, not an audit entry. This fires every 30 seconds; writing it to the audit
  // trail filled that 100-row ring with routine noise and evicted every security-relevant entry
  // within about fifteen minutes. Outside the isolated steps: it fails only when the database does,
  // and then the cycle fails as a whole (M86).
  await updatePlayoutRuntime((playout) => ({ ...playout, workerHeartbeatAt: new Date().toISOString() }));
  // Last, and reading state again: the heartbeat above is this cycle's own proof that the worker
  // loop is alive, and the syncs before it may have raised or closed incidents of their own.
  await resolveFinishedIncidents(await readAppState());
}

type RuntimeMode = "worker" | "playout" | "uplink";

async function runHealthcheck(mode: RuntimeMode): Promise<void> {
  const state = await readAppState();
  // The windows and the HLS feed evidence are the web's too: apps/worker/src/healthcheck.ts (M90).
  const failure = decideHealthcheck(mode, state.playout, Date.now(), process.env);
  if (failure) {
    throw new Error(failure);
  }
}

/**
 * The healthcheck failure that counts towards this process restarting itself (M103, H8), or null.
 * The verdict is the container healthcheck's own; see health-self-restart.ts for what never counts.
 */
async function readSelfRestartReason(mode: RuntimeMode): Promise<string | null> {
  const state = await readAppState();
  const failure = decideHealthcheck(mode, state.playout, Date.now(), process.env);
  if (failure === null) {
    return null;
  }
  let deliberateHold = "";
  let feedAdvancing = false;
  if (mode === "uplink") {
    deliberateHold = uplinkDeliberateHold;
  }
  if (mode === "playout") {
    deliberateHold = state.playout.crashLoopDetected ? "crash-loop-protection" : "";
    // The feed on disk, not the runtime row: the row is only as current as the last cycle that wrote it.
    feedAdvancing = isProgramFeedMode() ? (await readProgramFeedRuntimeStatus()).status === "fresh" : playoutProcess !== null;
  }
  return selfRestartReason({ mode, failure, deliberateHold, feedAdvancing });
}

// A full state read, so at most once a minute rather than after every 15 s cycle; the exit then comes
// between five and six minutes after the first failing check.
const HEALTH_SELF_CHECK_INTERVAL_MS = 60_000;
let lastHealthSelfCheckAtMs = 0;

async function enforceHealthSelfRestart(mode: RuntimeMode, watch: HealthSelfRestartWatch): Promise<void> {
  if (Date.now() - lastHealthSelfCheckAtMs < HEALTH_SELF_CHECK_INTERVAL_MS) {
    return;
  }
  lastHealthSelfCheckAtMs = Date.now();
  let reason: string | null;
  try {
    reason = await readSelfRestartReason(mode);
  } catch {
    // No reading without the database; the database outage rule (M86) owns that case.
    watch.observeUnknown();
    return;
  }

  const verdict = watch.observe(reason, Date.now());
  if (reason !== null && verdict.unhealthyForMs === 0) {
    logRuntimeEvent("worker.health.unhealthy", { mode, reason, exitAfterMs: HEALTH_SELF_RESTART_AFTER_MS });
  }
  if (!verdict.exit) {
    return;
  }

  logRuntimeEvent("worker.health.self_restart", { mode, reason: verdict.reason, unhealthyForMs: verdict.unhealthyForMs });
  try {
    await upsertIncident({
      scope: mode === "worker" ? "worker" : "playout",
      severity: "warning",
      title: `${mode} restarted itself after failing its healthcheck`,
      message: `The ${mode} process failed its own healthcheck for ${Math.round(verdict.unhealthyForMs / 1000)}s in a row (${verdict.reason}), so it exited and Docker started it again.`,
      fingerprint: `${mode}.health.self-restart`
    });
  } catch {
    // Best-effort incident; we are about to exit regardless.
  }
  process.exit(1);
}

/** M114: the supervisor killed the previous process for not answering; say so once. */
async function reportFrozenRestart(mode: RuntimeMode): Promise<void> {
  const markerPath = frozenMarkerPath(mode);
  const marker = readFrozenMarker(markerPath);
  if (marker === null) {
    clearFrozenMarker(markerPath);
    return;
  }
  logRuntimeEvent("worker.health.frozen_restart", { mode, silentForMs: marker.silentForMs, killedAt: marker.killedAt });
  try {
    await upsertIncident({
      scope: mode === "worker" ? "worker" : "playout",
      severity: "warning",
      title: `${mode} was restarted because it stopped responding`,
      message: `The ${mode} process sent no sign of life for ${Math.round(marker.silentForMs / 1000)}s (a blocked or stopped process), so its supervisor ended it at ${marker.killedAt} and Docker started it again.`,
      fingerprint: `${mode}.health.frozen-restart`
    });
    clearFrozenMarker(markerPath);
  } catch {
    // The database is not there yet: the marker stays, and the next start of this process reports it.
  }
}

function requestImmediatePlayoutCycle(reason: string): void {
  // Never drops the request: with no waiter armed (i.e. called from inside a running cycle) the
  // latch remembers it and waitForNextLoop skips the delay below.
  const delivery = playoutLoopWake.request(reason);
  logRuntimeEvent("playout.loop.wake", { reason, delivery });
}

async function waitForNextLoop(mode: RuntimeMode, delay: number): Promise<void> {
  if (mode !== "playout") {
    await new Promise((resolve) => setTimeout(resolve, delay));
    return;
  }

  const latchedReason = playoutLoopWake.takePending();
  if (latchedReason !== "") {
    logRuntimeEvent("playout.loop.wake.immediate", { reason: latchedReason });
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    let timeout: NodeJS.Timeout;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      playoutLoopWake.disarm(finish);
      resolve();
    };
    timeout = setTimeout(finish, delay);
    playoutLoopWake.arm(finish);
  });
}

async function runLoop(mode: RuntimeMode): Promise<void> {
  const run = mode === "worker" ? runWorkerCycle : mode === "uplink" ? runUplinkCycle : runPlayoutCycle;
  const delay = mode === "worker" ? 30_000 : 15_000;
  const databaseOutage = new DatabaseOutageBudget();
  const healthSelfRestart = new HealthSelfRestartWatch();
  // A playout that comes up has nothing on air: a row the previous process left open (a redeploy kills
  // ffmpeg with no exit handler running) is closed as process-gone at this boot (M76). Queued, not awaited.
  if (mode === "playout") {
    asRunLog.boot(new Date().toISOString());
  }

  for (;;) {
    const result = await runWithStallGuard(run, LOOP_STALL_TIMEOUT_MS);

    if (result.status === "stalled") {
      // The cycle hung past the ceiling (unbounded await). Recover by
      // restarting the process rather than looping with a leaked hung
      // operation while the heartbeat goes stale and the broadcast stays dark.
      logRuntimeEvent("worker.loop.stalled", {
        mode,
        stallMs: LOOP_STALL_TIMEOUT_MS
      });
      try {
        await upsertIncident({
          scope: mode === "worker" ? "worker" : "playout",
          severity: "critical",
          title: `${mode} loop stalled`,
          message: `${mode} cycle did not complete within ${LOOP_STALL_TIMEOUT_MS}ms; restarting the process to recover.`,
          fingerprint: `${mode}.loop.stalled`
        });
      } catch {
        // Best-effort incident; we are about to exit regardless.
      }
      process.exit(1);
    }

    if (result.status === "completed") {
      databaseOutage.recordReachable();
    }

    if (result.status === "failed") {
      const error = result.error;
      const message = error instanceof Error ? error.message : `Unknown ${mode} error.`;
      logRuntimeEvent("worker.loop.crashed", {
        mode,
        error: message
      });
      // Guarded like the stalled branch (M86): when the cycle failed because Postgres is stopped or
      // restarting, this write fails too, and an unguarded throw here exited the process -- and in
      // the playout container ffmpeg with it. The process now keeps looping and gives up only after
      // DATABASE_OUTAGE_EXIT_AFTER_MS of cycles that could not reach the database (owner Q2).
      try {
        await upsertIncident({
          scope: mode === "worker" ? "worker" : "playout",
          severity: "critical",
          title: `${mode} loop crashed`,
          message,
          fingerprint: `${mode}.loop.crashed`
        });
        databaseOutage.recordReachable();
      } catch (incidentError) {
        const verdict = databaseOutage.recordUnreachable(Date.now());
        logRuntimeEvent("worker.loop.database_unreachable", {
          mode,
          outageMs: verdict.outageMs,
          exitAfterMs: DATABASE_OUTAGE_EXIT_AFTER_MS,
          error: incidentError instanceof Error ? incidentError.message : String(incidentError)
        });
        if (verdict.exit) {
          logRuntimeEvent("worker.loop.database_outage_exit", {
            mode,
            outageMs: verdict.outageMs
          });
          process.exit(1);
        }
      }
      try {
        await sendAlert(`${mode} loop crashed`, message);
      } catch {
        // Best-effort: an alert reads the settings from the same database; the incident path above
        // already decided whether this process keeps running.
      }
    }

    // M103 (H8): Compose never restarts an "unhealthy" container, so the process does it itself.
    await enforceHealthSelfRestart(mode, healthSelfRestart);

    await waitForNextLoop(mode, delay);
  }
}

const command = process.argv[2] || "worker";

// The runtime is full of deliberately fire-and-forget writes from child-process event handlers
// (`void updatePlayoutRuntime(...)` in the ffmpeg stderr handler and friends). Those go through
// withSerializedStateWrite, which rethrows after its retries, so a transient Postgres outage during
// a burst of ffmpeg stderr output would reject with nobody listening. Node 22 treats an unhandled
// rejection as a fatal error, so that silently killed the broadcast: no incident, no alert, no
// worker.loop.crashed entry -- the operator saw nothing. Degrade to a logged event instead; the
// reconciliation loop already knows how to recover from a failed cycle.
process.on("unhandledRejection", (reason) => {
  logRuntimeEvent("worker.unhandled_rejection", {
    mode: command,
    error: reason instanceof Error ? reason.message : String(reason)
  });
});

// An uncaught exception can leave module state inconsistent, so this only makes the failure
// visible before handing over to the restart policy -- it does not try to continue.
process.on("uncaughtException", (error) => {
  logRuntimeEvent("worker.uncaught_exception", {
    mode: command,
    error: error instanceof Error ? error.message : String(error)
  });
  process.exit(1);
});

if (command === "healthcheck") {
  const healthcheckMode: RuntimeMode = process.argv[3] === "playout" ? "playout" : process.argv[3] === "uplink" ? "uplink" : "worker";
  runHealthcheck(healthcheckMode).catch((error) => {
    logRuntimeEvent("worker.healthcheck.failed", {
      mode: healthcheckMode,
      error: error instanceof Error ? error.message : String(error)
    });
    process.exit(1);
  });
} else {
  const mode: RuntimeMode = command === "playout" ? "playout" : command === "uplink" ? "uplink" : "worker";
  // M114: under the supervisor (supervisor.ts) this timer is the proof that the event loop still runs.
  startSupervisorHeartbeat();
  void reportFrozenRestart(mode);
  runLoop(mode).catch((error) => {
    logRuntimeEvent("worker.process.failed", {
      mode,
      error: error instanceof Error ? error.message : String(error)
    });
    process.exit(1);
  });
}
