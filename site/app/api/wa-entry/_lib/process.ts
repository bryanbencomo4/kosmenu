import { isAllowlisted, isMasterPilotAllowlisted, type WaEntryConfig } from './config';
import { loadWaMasterIdentity } from '../../wa-master/_lib/identity-loader';
import type { WaMasterIdentitySource } from '../../wa-master/_lib/identity-loader';
import type { WaMasterIdentity } from '../../wa-master/_lib/types';
import { routerActiveFor } from '../../wa-master/_lib/router/flags';
import { loadIdentityForRouter } from '../../wa-master/_lib/router/identity-router';
import { buildTurnScope, type RouterIdentityStatus, type WaMasterRouterTurn } from '../../wa-master/_lib/router/scope';
import { routerKilled } from '../../wa-master/_lib/router/flags';
import { routerBreakerState, runWithRouterTurn, summarizeCalls, type ModelCallRecord } from '../../wa-master/_lib/router/metrics';
import { hashDigits } from '../../wa-master/_lib/security/audit';
import { geminiClassifyPlace, geminiRouterInterpret, routerModelEnabled, type PlaceClassifyFn, type RouterModelFn, type VisitorModelFn, geminiVisitorInterpret } from '../../wa-master/_lib/router/gemini-interpret';
import { createAuditSink } from '../../wa-master/_lib/security/audit';
import type { WaSecurityKv } from '../../wa-master/_lib/security/kv';
import {
  normalizeWaInboundPayload,
  type WaNormalizedEvent,
  type WaOutboundRecord,
  type WaRouteResult,
  type WaThreadState,
} from './contract';
import { routeWaEntryEvent } from './router';
import { burstOptionsFromEnv, coalesceBurst, floodVerdict, withSenderTurn, type BurstOptions } from './burst';
import type { WaEntrySender } from './sender';
import type { WaEntryAsyncStore } from './store-async';
import { asAsyncStore } from './store-async';
import type { WaEntryStore } from './store';
import {
  createMemoryWaMasterStore,
  loadMemorySafe,
  saveMemorySafe,
  loadWaMasterConfig,
  resolveWaMasterIdentity,
  runWaMasterOrchestrator,
  type WaMasterAuthGate,
  type WaMasterIdentityCatalogRow,
  type WaMasterMemoryStore,
  type WaMasterOrchestratorDeps,
  type WaMasterQuotaStore,
} from '../../wa-master/_lib';
import type { WaMasterDiscoveryCtx, WaMasterDiscoveryExecute } from '../../wa-master/_lib/discovery-bridge';
import type { AdminMenuLoader } from '../../wa-master/_lib/specialists/admin';
import {
  buildSpaWaWebInviteMessage,
  markSpaWaWebInviteSent,
  resolveSpaWaWebInviteChatUrl,
  shouldSendSpaWaWebInvite,
} from '../../wa-master/_lib/spa-wa-web-invite';
import { isPlatformWaAutoReplyAllowed } from './auto-reply-policy';
import { understandInboundWaMedia } from './inbound-media';
import { tryCaptureQaWaTurn } from '../../_lib/qa-wa-capture';
import {
  appendInboxMessage,
  upsertInboxConversationOnInbound,
} from './inbox-store';
import {
  describeConversationControl,
  readGlobalBotMute,
  shouldDiscardInFlightBotReply,
  shouldSuppressBotReply,
  stampAttentionVersion,
  takeConversation,
} from './operator-control';
import {
  HUMAN_SUPPORT_FAILURE_REPLY,
  HUMAN_SUPPORT_SUCCESS_REPLY,
  registerHumanSupportRequest,
} from './register-human-support';

export type WaEntryProcessResult = {
  accepted: boolean;
  action: 'replied' | 'ignored' | 'rejected' | 'error';
  reason: string;
  eventId?: string;
  chatId?: string;
  state?: WaThreadState;
  replies: Array<{ text: string; outboundId: string }>;
  metrics: {
    receivedAtMs: number;
    repliedAtMs: number | null;
    storeOps: number;
  };
};

export type ProcessWaEntryParams = {
  config: WaEntryConfig;
  store: WaEntryStore | WaEntryAsyncStore;
  sender: WaEntrySender;
  rawBody: string;
  /** Pre-parsed JSON (tests). If omitted, rawBody is parsed. */
  payload?: unknown;
  nowMs?: number;
  forceSendFail?: boolean;
  /** Optional Master Assistant identity catalog (tests / future service-role snapshot). */
  masterIdentityCatalog?: WaMasterIdentityCatalogRow[];
  masterMemoryStore?: WaMasterMemoryStore;
  masterAuthGate?: WaMasterAuthGate;
  masterQuota?: WaMasterQuotaStore;
  masterDiscoveryCtx?: WaMasterDiscoveryCtx;
  masterDiscoveryExecute?: WaMasterDiscoveryExecute;
  masterLoadMenu?: AdminMenuLoader;
  masterOrchestratorDeps?: WaMasterOrchestratorDeps;
  masterIdentitySource?: WaMasterIdentitySource | null;
  /** Durable store for router confirmations/audit (service-role). Absent → in-process only. */
  masterSecurityKv?: WaSecurityKv;
  /** Router intent interpreter override (tests). Default: Gemini when enabled. */
  masterRouterInterpret?: RouterModelFn;
  masterRouterClassifyPlace?: PlaceClassifyFn;
  masterRouterInterpretVisitor?: VisitorModelFn;
  /** Waits (ms) before giving up on the per-chat send lock. Default [250, 500, 1000]; tests shorten it. */
  sendLockWaitsMs?: number[];
  /** Burst control for the Master pilot: `false` turns it off; undefined → default (off under Vitest). */
  burst?: BurstOptions | false;
  /**
   * Test/sim override: resolve comercioId from Wasender sessionId only.
   * Production path uses DB table comercio_wa_session_bindings.
   */
  spaWaResolveComercioFromSession?: (
    sessionId: string,
  ) => Promise<string | null> | string | null;
};

function safeParseJson(raw: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, error: 'invalid_json' };
  }
}

function resolveAsyncStore(store: WaEntryStore | WaEntryAsyncStore): WaEntryAsyncStore {
  // Sync memory/file stores expose hasSeenMessage; Preview async store does not.
  if ('hasSeenMessage' in store) {
    return asAsyncStore(store as WaEntryStore);
  }
  return store as WaEntryAsyncStore;
}

/**
 * Full inbound pipeline. Returns quickly with a decision.
 * Sim adapter never touches production WaSender queue / Supabase service_role.
 */
export async function processWaEntryEvent(
  params: ProcessWaEntryParams,
): Promise<WaEntryProcessResult> {
  const claim: ClaimTracker = { messageId: null, store: null };
  try {
    const result = await processWaEntryEventInner(params, claim);
    // The user was NOT answered and the provider will retry: give the claim back so the retry is
    // processed instead of being dropped as a duplicate. Policy refusals are final (no retry storm).
    if (result.action === 'error' && !isFinalRefusal(result.reason)) await releaseClaimSafe(claim);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (!isFinalRefusal(message)) await releaseClaimSafe(claim);
    throw err;
  }
}

/** Remembers which message THIS delivery claimed, so only the owner can give it back. */
type ClaimTracker = { messageId: string | null; store: WaEntryAsyncStore | null };

function isFinalRefusal(text: string): boolean {
  return /wa_entry_refused|auto_reply_not_allowed/.test(text);
}

async function releaseClaimSafe(claim: ClaimTracker): Promise<void> {
  if (!claim.messageId || !claim.store?.releaseClaim) return;
  const id = claim.messageId;
  claim.messageId = null; // release once
  try {
    await claim.store.releaseClaim(id);
    console.warn('[wa-entry] claim_released_for_retry', { eventId: id.slice(0, 12) });
  } catch (err) {
    // Last resort: surface it. The claim stays, so the retry would be dropped — make that visible.
    console.error('[wa-entry] claim_release_failed', {
      eventId: id.slice(0, 12),
      error: err instanceof Error ? err.message.slice(0, 120) : 'unknown',
    });
  }
}

async function processWaEntryEventInner(
  params: ProcessWaEntryParams,
  claim: ClaimTracker,
): Promise<WaEntryProcessResult> {
  const nowMs = params.nowMs ?? Date.now();
  const { config, sender } = params;
  const store = resolveAsyncStore(params.store);
  let storeOps = 0;

  // Inbound kill-switch: no claim, no side effects.
  if (!config.inboundEnabled) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'kill_switch',
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  let payload: unknown = params.payload;
  if (payload === undefined) {
    const parsed = safeParseJson(params.rawBody);
    if (parsed.ok === false) {
      return {
        accepted: false,
        action: 'rejected',
        reason: parsed.error,
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }
    payload = parsed.value;
  }

  const event = normalizeWaInboundPayload(payload);
  if (!event) {
    return {
      accepted: false,
      action: 'rejected',
      reason: 'malformed',
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  const claimed = await store.tryClaimMessage(event.messageId, event.sessionId);
  storeOps += 1;
  if (claimed) {
    claim.messageId = event.messageId;
    claim.store = store;
  }
  if (!claimed) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'duplicate',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  // Bot echo vs human operator (fromMe). Bot echoes never trigger human take.
  if (event.fromMe) {
    const isEcho = await store.matchBotEcho({
      toDigits: event.fromDigits,
      text: event.text,
      nowMs,
      windowMs: config.echoWindowMs,
    });
    storeOps += 1;
    if (isEcho) {
      return {
        accepted: true,
        action: 'ignored',
        reason: 'bot_echo',
        eventId: event.messageId,
        chatId: event.fromDigits,
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }
    // Human outbound from official session → take conversation indefinitely.
    await takeConversation({
      store,
      fromDigits: event.fromDigits,
      controllerId: 'wasender:fromMe',
      nowMs,
      threadTtlMs: config.threadTtlMs,
    });
    storeOps += 2;
    try {
      await appendInboxMessage({
        fromDigits: event.fromDigits,
        role: 'operator',
        text: event.text,
        atMs: nowMs,
        clientMessageId: event.messageId,
        operatorId: 'wasender:fromMe',
        operatorLabel: 'WhatsApp Business',
      });
    } catch {
      /* inbox best-effort */
    }
    return {
      accepted: true,
      action: 'ignored',
      reason: 'from_me',
      eventId: event.messageId,
      chatId: event.fromDigits,
      state: 'human_handling',
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  if (event.isGroup) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'group',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }
  if (event.isStatus) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'status',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  // Always register 1:1 inbound in the platform inbox (even when bot stays silent).
  try {
    await upsertInboxConversationOnInbound({
      fromDigits: event.fromDigits,
      displayName: null,
      text: event.text,
      atMs: nowMs,
    });
    await appendInboxMessage({
      fromDigits: event.fromDigits,
      role: 'contact',
      text: event.text,
      atMs: nowMs,
      clientMessageId: event.messageId,
      waKey: event.waKey || null,
    });
  } catch {
    /* inbox best-effort — never block reception */
  }

  // Passive reception: durable claim + classify without auto-replies.
  if (!config.routerEnabled) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'router_off',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  // Global bot mute (orders / Wasender session stay up).
  {
    const globalMute = await readGlobalBotMute(store, nowMs);
    storeOps += 1;
    if (globalMute.effective) {
      return {
        accepted: true,
        action: 'ignored',
        reason: 'global_bot_mute',
        eventId: event.messageId,
        chatId: event.fromDigits,
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }
  }

  // Absolute auto-reply silence outside the single authorized allowlist.
  // Applies to Master, receptionist, classic 1/2, welcome, fallback, Gemini.
  if (!isPlatformWaAutoReplyAllowed(event.fromDigits)) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'auto_reply_not_allowed',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  if (!isAllowlisted(config, event.fromDigits) && !event.fromMe) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'not_allowlisted',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  const threadBefore = await store.getThread(event.fromDigits);
  storeOps += 1;

  // Voice notes / photos from the authorized sender → understand them as text.
  if (event.media) {
    const understood = await understandInboundWaMedia(event.media, (event.text || '').trim(), {
      master: Boolean(config.masterAssistantEnabled && isMasterPilotAllowlisted(config, event.fromDigits)),
    });
    if (understood.ok === true) {
      event.text = understood.text;
    } else {
      return dispatchReplies({
        sender,
        store,
        event,
        nextState: threadBefore?.state ?? 'initial',
        repliesText: [understood.reply],
        dedupeKey: `media_fallback:${event.fromDigits}:${event.messageId}`,
        nowMs,
        storeOps,
        forceSendFail: params.forceSendFail,
        sendLockWaitsMs: params.sendLockWaitsMs,
      });
    }
  }

  // Master Assistant pilot gate (fail-closed allowlist). Non-pilot → classic router.
  if (config.masterAssistantEnabled && isMasterPilotAllowlisted(config, event.fromDigits)) {
    // Many messages in a row get ONE answer (see burst.ts). Off in unit tests unless injected.
    const burst = params.burst === undefined ? burstOptionsFromEnv(process.env) : params.burst;
    let turnEvent = event;
    let turnThread = threadBefore;
    const runMaster = () => processMasterAssistantBranch({
      config,
      store,
      sender,
      event: turnEvent,
      threadBefore: turnThread,
      nowMs,
      storeOps,
      forceSendFail: params.forceSendFail,
      masterIdentityCatalog: params.masterIdentityCatalog,
      masterMemoryStore: params.masterMemoryStore,
      masterAuthGate: params.masterAuthGate,
      masterQuota: params.masterQuota,
      masterDiscoveryCtx: params.masterDiscoveryCtx,
      masterDiscoveryExecute: params.masterDiscoveryExecute,
      masterLoadMenu: params.masterLoadMenu,
      masterOrchestratorDeps: params.masterOrchestratorDeps,
      masterIdentitySource: params.masterIdentitySource,
      masterSecurityKv: params.masterSecurityKv,
      masterRouterInterpret: params.masterRouterInterpret,
      masterRouterClassifyPlace: params.masterRouterClassifyPlace,
      masterRouterInterpretVisitor: params.masterRouterInterpretVisitor,
      sendLockWaitsMs: params.sendLockWaitsMs,
      floodGuard: Boolean(burst),
      spaWaResolveComercioFromSession: params.spaWaResolveComercioFromSession,
    });
    if (!burst) return runMaster();
    if (!event.media) {
      const verdict = await coalesceBurst(event.fromDigits, event.text, burst);
      if (!verdict.go) {
        return {
          accepted: true,
          action: 'ignored',
          reason: 'coalesced_into_next',
          eventId: event.messageId,
          chatId: event.fromDigits,
          state: threadBefore?.state,
          replies: [],
          metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
        };
      }
      if (verdict.merged > 1) turnEvent = { ...event, text: verdict.text };
    }
    return withSenderTurn(event.fromDigits, async () => {
      // The previous turn of this person may have just changed the conversation (memory, a human taking it).
      turnThread = await store.getThread(event.fromDigits);
      return runMaster();
    });
  }

  const attentionBefore = describeConversationControl(
    event.fromDigits,
    threadBefore,
    nowMs,
  ).attentionVersion;

  const { result, thread } = routeWaEntryEvent({
    event,
    thread: threadBefore,
    config,
    nowMs,
    seenMessageIds: new Set<string>(),
  });

  // Preserve durable attention version across router saves (multi-instance safe).
  const threadToSave = {
    ...thread,
    lastOutboundDedupeKey: stampAttentionVersion(
      attentionBefore,
      result.action === 'reply' ? result.dedupeKey : thread.lastOutboundDedupeKey,
    ),
  };
  await store.saveThread(threadToSave);
  storeOps += 1;

  if (result.action === 'drop') {
    return {
      accepted: true,
      action: 'ignored',
      reason: result.reason,
      eventId: event.messageId,
      chatId: event.fromDigits,
      state: result.nextState ?? thread.state,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  return dispatchReplies({
    sender,
    store,
    event,
    nextState: result.nextState,
    repliesText: result.replies,
    dedupeKey: result.dedupeKey,
    nowMs,
    storeOps,
    forceSendFail: params.forceSendFail,
        sendLockWaitsMs: params.sendLockWaitsMs,
    expectedAttentionVersion: attentionBefore,
  });
}

async function processMasterAssistantBranch(params: {
  config: WaEntryConfig;
  store: WaEntryAsyncStore;
  sender: WaEntrySender;
  event: WaNormalizedEvent;
  threadBefore: Awaited<ReturnType<WaEntryAsyncStore['getThread']>>;
  nowMs: number;
  storeOps: number;
  forceSendFail?: boolean;
  masterIdentityCatalog?: WaMasterIdentityCatalogRow[];
  masterMemoryStore?: WaMasterMemoryStore;
  masterAuthGate?: WaMasterAuthGate;
  masterQuota?: WaMasterQuotaStore;
  masterDiscoveryCtx?: WaMasterDiscoveryCtx;
  masterDiscoveryExecute?: WaMasterDiscoveryExecute;
  masterLoadMenu?: AdminMenuLoader;
  masterOrchestratorDeps?: WaMasterOrchestratorDeps;
  masterIdentitySource?: WaMasterIdentitySource | null;
  masterSecurityKv?: WaSecurityKv;
  masterRouterInterpret?: RouterModelFn;
  masterRouterClassifyPlace?: PlaceClassifyFn;
  masterRouterInterpretVisitor?: VisitorModelFn;
  sendLockWaitsMs?: number[];
  /** Apply the per-minute / per-hour reply ceiling (on together with burst control). */
  floodGuard?: boolean;
  spaWaResolveComercioFromSession?: ProcessWaEntryParams['spaWaResolveComercioFromSession'];
}): Promise<WaEntryProcessResult> {
  const { config, store, sender, event, nowMs } = params;
  let storeOps = params.storeOps;

  // Human / closed / timed pause — bot stays silent until authorized return.
  {
    const control = describeConversationControl(event.fromDigits, params.threadBefore, nowMs);
    const gate = shouldSuppressBotReply(control, { effective: false }, nowMs);
    if (gate.suppress) {
      return {
        accepted: true,
        action: 'ignored',
        reason: gate.reason || 'human_handling',
        eventId: event.messageId,
        chatId: event.fromDigits,
        state: control.closed ? 'closed' : 'human_handling',
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }
  }

  // Ceiling against floods: after N replies in a minute (or M in an hour) this person gets silence until the
  // window clears, so a script or a storm of messages cannot drain the model quota or flood the chat.
  if (params.floodGuard) {
    const flood = floodVerdict(params.threadBefore?.repliesLastHour ?? [], nowMs);
    if (flood.limited) {
      console.warn('[wa-entry] flood_limited', { window: flood.window, chat: hashDigits(event.fromDigits) });
      return {
        accepted: true,
        action: 'ignored',
        reason: 'rate_limited',
        eventId: event.messageId,
        chatId: event.fromDigits,
        state: params.threadBefore?.state,
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }
  }

  // fromMe already handled upstream; keep defensive no-op.

  if (event.isGroup) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'group',
      eventId: event.messageId,
      chatId: event.fromDigits,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  // Gemini / simulate flags come from process env (Vercel), not WaEntryConfig alone.
  const masterConfig = loadWaMasterConfig({
    ...process.env,
    PLATFORM_WA_MASTER: config.masterAssistantEnabled ? '1' : '0',
    PLATFORM_WA_MASTER_SHADOW: config.masterAssistantShadow ? '1' : '0',
    PLATFORM_WA_CONSUMER_URL: config.consumerAssistantUrl,
    PLATFORM_WA_BUSINESS_LANDING_URL: config.businessLandingUrl,
    PLATFORM_WA_BUSINESS_REGISTER_URL: config.businessRegisterUrl,
    PLATFORM_WA_BUSINESS_MANAGE_URL: config.businessManageUrl,
  } as NodeJS.ProcessEnv);

  const memStore = params.masterMemoryStore ?? createMemoryWaMasterStore();
  // A database failure must neither break the turn nor look like "new user": the turn runs on a blank
  // stand-in and the write-back is skipped so the stored session is never overwritten with it.
  const loaded = await loadMemorySafe(memStore, event.fromDigits, nowMs, masterConfig.profileTtlMs);
  const memory = loaded.memory;
  const expectedAttentionVersion = describeConversationControl(
    event.fromDigits,
    params.threadBefore,
    nowMs,
  ).attentionVersion;

  // Privacy erase request — wipe L1/L2/L3 for this contact when asked.
  // The turn's memory must NOT be written back afterwards (that would undo the erase).
  let erased = false;
  if (/\b(borrar mis datos|eliminar mi informacion|eliminar mis datos)\b/i.test(event.text)) {
    erased = true;
    try {
      await memStore.delete(event.fromDigits);
    } catch (err) {
      console.error('[wa-master] memory_erase_failed', {
        error: err instanceof Error ? err.message.slice(0, 160) : 'unknown',
      });
    }
  }

  // Production identity: live catalog only (no contract fixtures). Tests may inject catalog.
  const hasLiveIdentity = Boolean(params.masterIdentitySource || params.masterIdentityCatalog?.length);
  // Intelligent router: only when the switch is on AND this number is in the router allowlist.
  let routerOn = routerActiveFor(masterConfig, event.fromDigits);
  if (routerOn) {
    // Runtime kill switch (no deploy needed): while it is engaged, or if it cannot be checked, this
    // turn uses the previous behaviour.
    const kill = await routerKilled(params.masterSecurityKv, nowMs);
    if (kill.killed) {
      routerOn = false;
      console.warn('[wa-router] killed', { id: hashDigits(event.fromDigits), reason: kill.reason });
    }
  }
  let routerStatus: RouterIdentityStatus = 'ok';
  let identity: WaMasterIdentity;
  if (params.masterIdentityCatalog && params.masterIdentityCatalog.length) {
    identity = resolveWaMasterIdentity({
      fromDigits: event.fromDigits,
      catalog: params.masterIdentityCatalog,
    });
  } else if (routerOn && params.masterIdentitySource) {
    const checked = await loadIdentityForRouter({
      fromDigits: event.fromDigits,
      source: params.masterIdentitySource,
    });
    identity = checked.identity;
    routerStatus = checked.status;
  } else {
    identity = await loadWaMasterIdentity({
      fromDigits: event.fromDigits,
      source: params.masterIdentitySource ?? null,
      includeFixtures: !hasLiveIdentity,
    });
  }
  const routerTurn: WaMasterRouterTurn | undefined = routerOn
    ? {
        active: true,
        scope: buildTurnScope({ channel: 'whatsapp', identity, identityStatus: routerStatus }),
        interpret:
          params.masterRouterInterpret ??
          (routerModelEnabled(process.env)
            ? (input) => geminiRouterInterpret(input, process.env)
            : undefined),
        classifyPlace:
          params.masterRouterClassifyPlace ??
          (routerModelEnabled(process.env) ? (input) => geminiClassifyPlace(input, process.env) : undefined),
        interpretVisitor:
          params.masterRouterInterpretVisitor ??
          (routerModelEnabled(process.env) ? (input) => geminiVisitorInterpret(input, process.env) : undefined),
        audit: createAuditSink({ fromDigits: event.fromDigits, kv: params.masterSecurityKv, nowMs: () => nowMs }),
      }
    : undefined;

  let orchestratorFailed = false;
  let orch: Awaited<ReturnType<typeof runWaMasterOrchestrator>>;
  let turnCalls: ModelCallRecord[] = [];
  let turnSkipped = 0;
  const turnStartedMs = Date.now();

  // Spa builder → WA first reply: business welcome + public /v/{slug}/chat (default off).
  // Comercio ONLY from validated Wasender session binding (not fromDigits / memory).
  // Dynamic imports keep server-only loaders out of unit-test graphs.
  {
    const sessionId = String(event.sessionId || '').trim();
    let inviteComercioId: string | null = null;
    if (params.spaWaResolveComercioFromSession) {
      inviteComercioId =
        (await params.spaWaResolveComercioFromSession(sessionId)) || null;
    } else if (
      process.env.VITEST === 'true' ||
      process.env.VITEST === '1' ||
      (process.env.NODE_ENV || '').toLowerCase() === 'test'
    ) {
      // Unit tests: no DB binding unless injected (keeps server-only out of Vitest).
      inviteComercioId = null;
    } else {
      const { loadComercioIdFromWaSessionBinding } = await import(
        '../../wa-master/_lib/load-wa-session-comercio-binding'
      );
      const bound = await loadComercioIdFromWaSessionBinding({ sessionId });
      inviteComercioId = bound?.comercioId || null;
    }

    if (inviteComercioId) {
      const { loadSpaWaWebInviteTarget } = await import(
        '../../wa-master/_lib/load-spa-wa-web-invite'
      );
      const inviteTarget = await loadSpaWaWebInviteTarget(inviteComercioId);
      const siteUrl = resolveSpaWaWebInviteChatUrl(
        inviteTarget?.slug || '',
        process.env,
      );
      if (
        siteUrl.ok &&
        shouldSendSpaWaWebInvite({ memory, target: inviteTarget })
      ) {
        const inviteText = buildSpaWaWebInviteMessage({
          businessName: inviteTarget!.nombre,
          welcomeMessage: inviteTarget!.config.welcomeMessage,
          chatUrl: siteUrl.chatUrl,
        });
        const nextMemory = markSpaWaWebInviteSent(
          memory,
          inviteTarget!.comercioId,
          nowMs,
        );
        orch = {
          replies: [inviteText],
          intents: ['greeting'],
          specialist: 'orchestrator',
          memory: nextMemory,
          escalateHuman: false,
          toolsUsed: ['spa_wa_web_invite'],
          mode: 'deterministic',
          dedupeKey: `wa-master:spa-web-invite:${inviteTarget!.comercioId}:${event.fromDigits}:${event.messageId}`,
          voiceScript: null,
        };
        // Skip brain/orchestrator for this first invite turn.
        const persistInviteMemory = async () => {
          if (loaded.degraded || erased) return;
          await saveMemorySafe(memStore, event.fromDigits, orch.memory);
          storeOps += 1;
        };
        const attentionForSend = expectedAttentionVersion;
        await store.saveThread({
          fromDigits: event.fromDigits,
          state: 'awaiting_audience',
          updatedAtMs: nowMs,
          expiresAtMs: nowMs + config.threadTtlMs,
          humanPausedUntilMs: null,
          repliesLastHour: [
            ...(params.threadBefore?.repliesLastHour ?? []).filter(
              (t) => nowMs - t < 3_600_000,
            ),
            nowMs,
          ].slice(-120),
          lastOutboundDedupeKey: stampAttentionVersion(
            expectedAttentionVersion,
            orch.dedupeKey,
          ),
        });
        storeOps += 1;

        if (config.masterAssistantShadow || masterConfig.shadowMode) {
          await persistInviteMemory();
          return {
            accepted: true,
            action: 'ignored',
            reason: 'master_shadow',
            eventId: event.messageId,
            chatId: event.fromDigits,
            state: 'awaiting_audience',
            replies: [],
            metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
          };
        }

        const dispatchedInvite = await dispatchReplies({
          sender,
          store,
          event,
          nextState: 'awaiting_audience',
          repliesText: orch.replies,
          dedupeKey: orch.dedupeKey,
          nowMs,
          storeOps,
          forceSendFail: params.forceSendFail,
          sendLockWaitsMs: params.sendLockWaitsMs,
          expectedAttentionVersion: attentionForSend,
        });
        storeOps = dispatchedInvite.metrics.storeOps;
        if (dispatchedInvite.action !== 'error') await persistInviteMemory();
        if (dispatchedInvite.action === 'replied' && dispatchedInvite.replies.length) {
          tryCaptureQaWaTurn({
            fromDigits: event.fromDigits,
            userMessage: event.text,
            assistantReply: dispatchedInvite.replies.map((r) => r.text).join('\n'),
            assistant: 'wa_master',
            intentDetected: 'greeting',
            intents: ['greeting'],
            toolsUsed: ['spa_wa_web_invite'],
            handoffs: [],
            operationResult: 'deterministic',
            latencyMs:
              dispatchedInvite.metrics.repliedAtMs != null
                ? dispatchedInvite.metrics.repliedAtMs -
                  dispatchedInvite.metrics.receivedAtMs
                : Date.now() - nowMs,
            source: 'wa-entry',
            messageId: event.messageId,
          });
        }
        return {
          ...dispatchedInvite,
          metrics: { ...dispatchedInvite.metrics, storeOps },
        };
      }
    }
  }

  try {
  const runOrch = () => runWaMasterOrchestrator(
    {
      fromDigits: event.fromDigits,
      text: event.text,
      messageId: event.messageId,
      nowMs,
      identity,
      memory,
      forceDeterministic: false,
      ...(routerTurn ? { router: routerTurn } : {}),
    },
    masterConfig,
    {
      ...(params.masterOrchestratorDeps || {}),
      authGate: params.masterAuthGate ?? params.masterOrchestratorDeps?.authGate,
      quota: params.masterQuota ?? params.masterOrchestratorDeps?.quota,
      discoveryCtx: params.masterDiscoveryCtx ?? params.masterOrchestratorDeps?.discoveryCtx,
      executeDiscovery:
        params.masterDiscoveryExecute ?? params.masterOrchestratorDeps?.executeDiscovery,
      loadMenu: params.masterLoadMenu ?? params.masterOrchestratorDeps?.loadMenu,
      maxMonthlyGeminiRequests: masterConfig.maxMonthlyGeminiRequests,
      forceSimulateAgent:
        params.masterOrchestratorDeps?.forceSimulateAgent ??
        (masterConfig.simulateAgent || !masterConfig.allowGemini),
    },
  );
  if (routerTurn) {
    // Router pilot turn: collect model telemetry (and honour safe mode) for this turn only.
    const run = await runWithRouterTurn(runOrch);
    orch = run.result;
    turnCalls = run.calls;
    turnSkipped = run.skipped;
  } else {
    orch = await runOrch();
  }
  } catch (err) {
    // The brain/specialists threw (bug, tool outage): answer with a safe fallback instead of a 500,
    // which would have dropped the message. Nothing from this turn is persisted.
    orchestratorFailed = true;
    console.error('[wa-master] orchestrator_failed', {
      eventId: String(event.messageId).slice(0, 12),
      error: err instanceof Error ? err.message.slice(0, 160) : 'unknown',
    });
    orch = {
      replies: [
        'Tuve un problema técnico revisando eso. Puedo reintentar o dejarte el asistente web: ' +
          masterConfig.consumerAssistantUrl,
      ],
      intents: ['unknown'],
      specialist: 'orchestrator',
      memory,
      escalateHuman: false,
      toolsUsed: [],
      mode: 'fallback',
      dedupeKey: `wa-master:fallback:${event.fromDigits}:${event.messageId}`,
      voiceScript: null,
    };
  }

  if (routerTurn) {
    // One structured line per pilot turn: decisions, redirections, errors, latency, tokens.
    // No message text, no replies, no phone number (hashed), no keys.
    const s = summarizeCalls(turnCalls);
    console.info('[wa-router] turn', {
      id: hashDigits(event.fromDigits),
      msg: String(event.messageId).slice(0, 12),
      intent: orch.intents?.[0] ?? null,
      specialist: orch.specialist ?? null,
      mode: orch.mode,
      identity: routerStatus,
      fallback: orch.mode === 'fallback' || orchestratorFailed,
      orchestratorFailed,
      safeMode: turnSkipped > 0,
      skippedModelCalls: turnSkipped,
      redirected: (orch.toolsUsed || []).some((t) => String(t).startsWith('handoff_')),
      tools: (orch.toolsUsed || []).slice(0, 8),
      ms: Date.now() - turnStartedMs,
      ...s,
      breaker: routerBreakerState(),
    });
  }

  // Write-back happens AFTER the reply is out (see persistMemory calls below). Saving first meant a failed
  // send left memory claiming the assistant had answered, and a provider retry appended the user turn twice.
  const persistMemory = async () => {
    if (loaded.degraded || erased || orchestratorFailed) return;
    await saveMemorySafe(memStore, event.fromDigits, orch.memory);
    storeOps += 1;
  };

  // Register support BEFORE claiming success; take after send (attention version).
  const attentionForSend = expectedAttentionVersion;
  let escalateReplies = orch.replies;
  let escalateRegistered = false;
  if (orch.escalateHuman) {
    const registered = await registerHumanSupportRequest({
      fromDigits: event.fromDigits,
      text: event.text,
      context: [
        orch.intents?.join(',') || '',
        orch.specialist || '',
        (orch.replies || []).join('\n'),
      ]
        .filter(Boolean)
        .join(' · ')
        .slice(0, 500),
      nowMs,
    });
    escalateRegistered = registered.ok;
    const handoffUrl =
      registered.ok &&
      orch.toolsUsed?.includes('handoff_business') &&
      orch.memory?.summary?.lastHandoffUrl &&
      orch.memory.summary.lastHandoffUrl.includes('?h=')
        ? orch.memory.summary.lastHandoffUrl
        : null;
    escalateReplies = [
      registered.ok
        ? handoffUrl
          ? `${HUMAN_SUPPORT_SUCCESS_REPLY}\n\nMientras tanto, si quieres seguir con el asistente del negocio, entra aquí (ya tiene todo lo que hablamos, así no tienes que explicarlo de nuevo):\n${handoffUrl}`
          : HUMAN_SUPPORT_SUCCESS_REPLY
        : HUMAN_SUPPORT_FAILURE_REPLY,
    ];
  }
  if (!orch.escalateHuman) {
    await store.saveThread({
      fromDigits: event.fromDigits,
      state: 'awaiting_audience',
      updatedAtMs: nowMs,
      expiresAtMs: nowMs + config.threadTtlMs,
      humanPausedUntilMs: null,
      // Each turn answered counts toward the flood ceiling (one hour of history, bounded).
      repliesLastHour: [...(params.threadBefore?.repliesLastHour ?? []).filter((t) => nowMs - t < 3_600_000), nowMs].slice(-120),
      lastOutboundDedupeKey: stampAttentionVersion(expectedAttentionVersion, orch.dedupeKey),
    });
    storeOps += 1;
  }

  const nextState: WaThreadState =
    orch.escalateHuman && escalateRegistered ? 'human_handling' : 'awaiting_audience';

  if (config.masterAssistantShadow || masterConfig.shadowMode) {
    await persistMemory();
    if (orch.escalateHuman && escalateRegistered) {
      await takeConversation({
        store,
        fromDigits: event.fromDigits,
        controllerId: 'master:escalate',
        nowMs,
        threadTtlMs: config.threadTtlMs,
      });
      storeOps += 1;
    }
    return {
      accepted: true,
      action: 'ignored',
      reason: 'master_shadow',
      eventId: event.messageId,
      chatId: event.fromDigits,
      state: orch.escalateHuman && escalateRegistered ? 'human_handling' : nextState,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  const dispatched = await dispatchReplies({
    sender,
    store,
    event,
    nextState:
      orch.escalateHuman && escalateRegistered ? 'awaiting_audience' : nextState,
    repliesText: escalateReplies,
    dedupeKey: orch.dedupeKey,
    nowMs,
    storeOps,
    forceSendFail: params.forceSendFail,
        sendLockWaitsMs: params.sendLockWaitsMs,
    expectedAttentionVersion: attentionForSend,
  });
  storeOps = dispatched.metrics.storeOps;
  // Not answered (send failed / lock busy) → the provider retries from the previous memory; don't advance it.
  if (dispatched.action !== 'error') await persistMemory();

  // QA lab capture (opt-in QA_WA_CAPTURE=1 + isolation; never on Vercel Production).
  if (dispatched.action === 'replied' && dispatched.replies.length) {
    const toolsUsed = (orch.toolsUsed || []).map(String);
    tryCaptureQaWaTurn({
      fromDigits: event.fromDigits,
      userMessage: event.text,
      assistantReply: dispatched.replies.map((r) => r.text).join('\n'),
      assistant: 'wa_master',
      intentDetected: orch.intents?.[0] ?? null,
      intents: orch.intents || [],
      toolsUsed,
      handoffs: toolsUsed.filter((t) => t.startsWith('handoff_') || t.includes('handoff')),
      operationResult: orch.mode || dispatched.reason || null,
      latencyMs:
        dispatched.metrics.repliedAtMs != null
          ? dispatched.metrics.repliedAtMs - dispatched.metrics.receivedAtMs
          : Date.now() - nowMs,
      source: 'wa-entry',
      messageId: event.messageId,
    });
  }

  // Optional voice note (best-effort; text already sent).
  if (
    dispatched.action === 'replied' &&
    orch.voiceScript &&
    masterConfig.voiceNotesEnabled &&
    !orch.escalateHuman
  ) {
    try {
      const { sendMasterVoiceNote } = await import('../../wa-master/_lib/voice');
      await sendMasterVoiceNote({
        toDigits: event.fromDigits,
        text: orch.voiceScript,
      });
    } catch {
      // Keep text reply; voice is optional.
    }
  }

  if (orch.escalateHuman && escalateRegistered) {
    await takeConversation({
      store,
      fromDigits: event.fromDigits,
      controllerId: 'master:escalate',
      nowMs,
      threadTtlMs: config.threadTtlMs,
    });
    storeOps += 1;
    return { ...dispatched, state: 'human_handling', metrics: { ...dispatched.metrics, storeOps } };
  }

  return dispatched;
}

const SEND_LOCK_WAITS_MS = [250, 500, 1_000];

async function acquireSendLockWithWait(
  store: WaEntryAsyncStore,
  chat: string,
  nowMs: number,
  ttlMs: number,
  waitsMs: number[],
): Promise<boolean> {
  const t0 = Date.now();
  if (await store.tryAcquireSendLock(chat, nowMs, ttlMs)) return true;
  for (const wait of waitsMs) {
    await new Promise((r) => setTimeout(r, wait));
    // Advance the clock the lock compares against so an expiring lock is actually seen as expired.
    if (await store.tryAcquireSendLock(chat, nowMs + (Date.now() - t0), ttlMs)) return true;
  }
  return false;
}

async function dispatchReplies(params: {
  sender: WaEntrySender;
  store: WaEntryAsyncStore;
  event: WaNormalizedEvent;
  nextState: WaThreadState;
  repliesText: string[];
  dedupeKey: string;
  nowMs: number;
  storeOps: number;
  forceSendFail?: boolean;
  expectedAttentionVersion?: number;
  sendLockWaitsMs?: number[];
}): Promise<WaEntryProcessResult> {
  const { sender, store, event, nowMs } = params;
  let storeOps = params.storeOps;

  // Absolute allowlist again (post-Gemini / post-router) — fail-closed.
  if (!isPlatformWaAutoReplyAllowed(event.fromDigits)) {
    return {
      accepted: true,
      action: 'ignored',
      reason: 'auto_reply_not_allowed',
      eventId: event.messageId,
      chatId: event.fromDigits,
      state: params.nextState,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  // Race: operator take / global mute while Gemini (or router) prepared a reply.
  {
    const race = await shouldDiscardInFlightBotReply({
      store,
      fromDigits: event.fromDigits,
      expectedAttentionVersion: params.expectedAttentionVersion ?? 0,
      nowMs,
    });
    storeOps += 1;
    if (race.discard) {
      return {
        accepted: true,
        action: 'ignored',
        reason: `discarded_${race.reason || 'takeover'}`,
        eventId: event.messageId,
        chatId: event.fromDigits,
        state: race.control.closed ? 'closed' : 'human_handling',
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }
  }

  // The lock only serializes SENDS for this chat. Another turn (or a crashed invocation, up to the 15 s
  // TTL) may hold it: wait briefly instead of dropping. Dropping here used to return 200 "ignored", so the
  // provider never retried and the user was left without an answer.
  const locked = await acquireSendLockWithWait(
    store,
    event.fromDigits,
    nowMs,
    15_000,
    params.sendLockWaitsMs ?? SEND_LOCK_WAITS_MS,
  );
  storeOps += 1;
  if (!locked) {
    console.warn('[wa-entry] send_lock_busy', {
      eventId: String(event.messageId).slice(0, 12),
      chat: `${event.fromDigits.slice(0, 3)}***${event.fromDigits.slice(-2)}`,
    });
    // action 'error' → webhook 5xx + claim released → the provider's retry is processed. Never silent.
    return {
      accepted: true,
      action: 'error',
      reason: 'send_lock_busy',
      eventId: event.messageId,
      chatId: event.fromDigits,
      state: params.nextState,
      replies: [],
      metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
    };
  }

  const replies: WaEntryProcessResult['replies'] = [];
  try {
    // Re-check immediately before first send (takeover during lock wait).
    const race2 = await shouldDiscardInFlightBotReply({
      store,
      fromDigits: event.fromDigits,
      expectedAttentionVersion: params.expectedAttentionVersion ?? 0,
      nowMs,
    });
    storeOps += 1;
    if (race2.discard) {
      return {
        accepted: true,
        action: 'ignored',
        reason: `discarded_${race2.reason || 'takeover'}`,
        eventId: event.messageId,
        chatId: event.fromDigits,
        state: race2.control.closed ? 'closed' : 'human_handling',
        replies: [],
        metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
      };
    }

    for (const [replyIndex, text] of params.repliesText.entries()) {
      const outbound = await sendWithBoundedRetry({
        sender,
        to: event.fromDigits,
        text,
        eventId: event.messageId,
        // One key PER reply (first keeps the original). A shared key made the queue dedupe reply #2/#3 of
        // the same turn as a duplicate of #1, silently dropping it; retries still dedupe because it is deterministic.
        dedupeKey: replyIndex === 0 ? params.dedupeKey : `${params.dedupeKey}:r${replyIndex}`,
        forceFail: params.forceSendFail,
      });
      storeOps += 1;
      if (!outbound.ok) {
        return {
          accepted: true,
          action: 'error',
          reason: 'send_failed_after_retry',
          eventId: event.messageId,
          chatId: event.fromDigits,
          state: params.nextState,
          replies,
          metrics: { receivedAtMs: nowMs, repliedAtMs: null, storeOps },
        };
      }
      if (!outbound.alreadySent) {
        replies.push({ text, outboundId: outbound.record.id });
        try {
          await appendInboxMessage({
            fromDigits: event.fromDigits,
            role: 'assistant',
            text,
            atMs: Date.now(),
            outboundId: outbound.record.id,
          });
        } catch {
          /* inbox best-effort */
        }
      }
    }
  } finally {
    try {
      await store.releaseSendLock(event.fromDigits);
    } catch {
      // The lock expires by TTL; a failed release must not mask the result of the send.
    }
    storeOps += 1;
  }

  return {
    accepted: true,
    action: replies.length ? 'replied' : 'ignored',
    reason: 'ok',
    eventId: event.messageId,
    chatId: event.fromDigits,
    state: params.nextState,
    replies,
    metrics: {
      receivedAtMs: nowMs,
      repliedAtMs: replies.length ? Date.now() : null,
      storeOps,
    },
  };
}

async function sendWithBoundedRetry(params: {
  sender: WaEntrySender;
  to: string;
  text: string;
  eventId: string;
  dedupeKey: string;
  forceFail?: boolean;
}): Promise<{ ok: boolean; alreadySent: boolean; record: WaOutboundRecord }> {
  const first = await params.sender.send({
    to: params.to,
    text: params.text,
    eventId: params.eventId,
    dedupeKey: params.dedupeKey,
    forceFail: params.forceFail,
  });
  if (first.ok) return first;

  const retry = await params.sender.send({
    to: params.to,
    text: params.text,
    eventId: params.eventId,
    dedupeKey: `${params.dedupeKey}:retry1`,
    forceFail: false,
  });
  return retry;
}

export type { WaNormalizedEvent, WaRouteResult };
