import { buildCatalogDigest } from './catalog-digest';
import type { ChatbotConfig } from './config';
import {
  beginRequestCallLedger,
  bumpAttributedToolCalls,
  endRequestCallLedger,
  finalizeAttributedGeminiCall,
  getActiveRequestCallLedger,
  publicCallAttribution,
  recordAttributedGeminiCall,
  type RequestCallLedger,
} from './call-attribution';
import type { ChatCartAction, ChatProductCard } from './cart-proposals';
import {
  assertLiveBudgetAllowsNextCall,
  assertLiveBudgetPreflight,
  configureLiveBudget,
  configureLiveBudgetFromEnv,
  getLiveBudgetSnapshot,
  LiveBudgetExceededError,
  patchLiveBudgetLastCall,
  recordLiveBudgetGeminiHttpCall,
  recordLiveBudgetUsage,
} from './live-budget';
import {
  looksLikeAmbiguousSlangMoney,
  sanitizeAssistantHonesty,
} from './food-safety';
import {
  buildAppointmentFieldPrompt,
  claimsPrematureAppointmentConfirmation,
  stripInternalAssistantNotes,
  type SpaAppointmentActionCard,
  type SpaAppointmentFieldPrompt,
} from './spa-appointments';
import {
  filterChatToolDeclarations,
  SPA_ONLY_CHAT_TOOLS,
  isChatToolAllowedForConfig,
  type ResolvedAssistantServiceConfig,
} from './assistant-service-config';
import { buildChatSystemPrompt } from './prompt';
import { buildSpaChatSystemPrompt } from './spa-prompt';
import {
  buildSpaServiceFollowUpReply,
  buildSpaSoftAskChoices,
  collectSpaAdviceCards,
  ensureSpaAdviceText,
  findSpaProductMention,
  isSpaWaitingOnlyReply,
  matchSpaAdviceIntent,
  matchSpaAppointmentStartIntent,
  matchSpaServiceFollowUp,
  spaDisplayServiceName,
  toSpaAdviceCard,
} from './spa-advice';
import { buildThinkingConfigForModel } from './thinking';
import {
  CHAT_TOOL_DECLARATIONS,
  collectProductCardsFromToolResult,
  executeChatTool,
  type ChatToolContext,
} from './tools';

let liveBudgetBootstrapped = false;
function ensureLiveBudgetBootstrapped() {
  if (liveBudgetBootstrapped) return;
  configureLiveBudgetFromEnv();
  liveBudgetBootstrapped = true;
}

/** Test helper — re-read env caps on next chat call. */
export function __resetLiveBudgetBootstrapForTests() {
  liveBudgetBootstrapped = false;
}

/** Test helper — disable live hard caps so unit mocks are not blocked by a prior smoke file. */
export function __disableLiveBudgetForTests() {
  liveBudgetBootstrapped = true;
  configureLiveBudget({
    enabled: false,
    persistPath: null,
    resetCounters: true,
  });
}

export type GeminiChatMessage = { role: 'user' | 'assistant'; text: string };

export type GeminiCategoryCard = {
  id: string;
  name: string;
  imageUrl: string | null;
  productCount: number;
  availableCount: number;
};

export type GeminiChatResult = {
  text: string;
  model: string;
  tokensInput: number;
  tokensOutput: number;
  toolCalls: number;
  geminiHttpCalls: number;
  timedOut?: boolean;
  cartActions: ChatCartAction[];
  productCards: ChatProductCard[];
  categoryCards: GeminiCategoryCard[];
  appointmentActions?: SpaAppointmentActionCard[];
  appointmentFieldPrompts?: SpaAppointmentFieldPrompt[];
  choiceButtons?: Array<{ id: string; label: string; text: string }>;
  attribution: ReturnType<typeof publicCallAttribution>;
  skippedLlm?: boolean;
};

function sanitizeSpaAppointmentReply(
  text: string,
  hasAppointmentAction = false,
): string {
  let out = stripInternalAssistantNotes(text);
  if (claimsPrematureAppointmentConfirmation(out)) {
    out = `${out.trim()}\n\n(Esto es solo una *solicitud*; el spa debe confirmarla. Aún no está agendada.)`;
  }
  // Model sometimes claims the submit card exists without calling the tool.
  if (
    !hasAppointmentAction &&
    /he preparado (tu |la )?solicitud|bot[oó]n de ["“]?enviar solicitud|revisa el bot[oó]n/i.test(
      out,
    )
  ) {
    out =
      'Aún no registré la solicitud en el sistema. Indica de nuevo servicio, fecha/hora y nombre para preparar el botón “Enviar solicitud al spa”. No está confirmada.';
  }
  return stripInternalAssistantNotes(out);
}

export class GeminiChatError extends Error {
  status: number;
  code: string;
  attribution: ReturnType<typeof publicCallAttribution>;
  partial: {
    tokensInput: number;
    tokensOutput: number;
    toolCalls: number;
    geminiHttpCalls: number;
  } | null;

  constructor(
    message: string,
    status = 502,
    code = 'gemini_error',
    extras?: {
      attribution?: ReturnType<typeof publicCallAttribution>;
      partial?: GeminiChatError['partial'];
    },
  ) {
    super(message);
    this.name = 'GeminiChatError';
    this.status = status;
    this.code = code;
    this.attribution = extras?.attribution ?? null;
    this.partial = extras?.partial ?? null;
  }
}

type GeminiPart = {
  text?: string;
  thought?: boolean;
  /** Opaque Gemini 3+ signature — must be echoed verbatim on tool rounds. */
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: unknown };
};

type GeminiContent = { role: string; parts: GeminiPart[] };

function toGeminiContents(messages: GeminiChatMessage[]): GeminiContent[] {
  return messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.text }],
  }));
}

function ledgerPartialFrom(ledger: RequestCallLedger | null) {
  if (!ledger) return null;
  return {
    tokensInput: ledger.tokensInput,
    tokensOutput: ledger.tokensOutput,
    toolCalls: ledger.toolCalls,
    geminiHttpCalls: ledger.calls.length,
  };
}

async function callGenerateContent(params: {
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
  timeoutMs: number;
  kind: 'primary' | 'fallback';
  requestId: string;
}): Promise<Response> {
  try {
    assertLiveBudgetAllowsNextCall();
    assertLiveBudgetPreflight({
      kind: 'text',
      assumedInputTokens: 7000,
      maxOutputTokens: 256,
      isMedia: false,
    });
  } catch (err) {
    if (err instanceof LiveBudgetExceededError) {
      const ledger = getActiveRequestCallLedger();
      throw new GeminiChatError(err.message, 429, err.code, {
        attribution: publicCallAttribution(ledger),
        partial: ledgerPartialFrom(ledger),
      });
    }
    throw err;
  }

  recordAttributedGeminiCall({
    kind: params.kind,
    model: params.model,
    outcome: 'unknown',
  });
  const ledger = getActiveRequestCallLedger();
  const seq = ledger?.calls.length || 0;
  recordLiveBudgetGeminiHttpCall({
    requestId: params.requestId,
    seq,
    kind: params.kind,
    model: params.model,
    outcome: 'pending',
  });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params.body),
      signal: controller.signal,
    });
  } catch (err) {
    const outcome =
      err instanceof Error && err.name === 'AbortError' ? 'timeout' : 'network';
    finalizeAttributedGeminiCall({ outcome });
    patchLiveBudgetLastCall({
      requestId: params.requestId,
      outcome,
    });
    if (outcome === 'timeout') {
      throw new GeminiChatError('Gemini timeout', 504, 'gemini_timeout', {
        attribution: publicCallAttribution(getActiveRequestCallLedger()),
        partial: ledgerPartialFrom(getActiveRequestCallLedger()),
      });
    }
    throw new GeminiChatError('Gemini network error', 502, 'gemini_network', {
      attribution: publicCallAttribution(getActiveRequestCallLedger()),
      partial: ledgerPartialFrom(getActiveRequestCallLedger()),
    });
  } finally {
    clearTimeout(timer);
  }
}

type GeminiResponseJson = {
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
};

function extractUsage(json: GeminiResponseJson): { in: number; out: number } {
  const u = json?.usageMetadata ?? {};
  return {
    in: Number(u.promptTokenCount || 0) || 0,
    out: Number(u.candidatesTokenCount || 0) || 0,
  };
}

function extractModelText(json: GeminiResponseJson): string {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((p: GeminiPart) => p.text || '')
    .filter(Boolean)
    .join('\n')
    .trim();
}

function extractFunctionCalls(
  json: GeminiResponseJson,
): Array<{ name: string; args: Record<string, unknown> }> {
  const parts = json?.candidates?.[0]?.content?.parts ?? [];
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const p of parts) {
    if (p.functionCall?.name) {
      calls.push({
        name: p.functionCall.name,
        args: (p.functionCall.args ?? {}) as Record<string, unknown>,
      });
    }
  }
  return calls;
}

export async function runChatWithGemini(params: {
  config: ChatbotConfig;
  toolCtx: ChatToolContext;
  businessName: string;
  currency?: string | null;
  messages: GeminiChatMessage[];
  requestId: string;
  /** BL-G3 continuity appendix (handoff items / shop). */
  handoffContinuityAppendix?: string | null;
  /**
   * When Spa: use Spa prompt + filtered tools.
   * When restaurant / omitted: classic food prompt + full tool set (unchanged).
   */
  assistantConfig?: ResolvedAssistantServiceConfig | null;
}): Promise<GeminiChatResult> {
  const { config, toolCtx, messages, requestId } = params;
  ensureLiveBudgetBootstrapped();
  beginRequestCallLedger(requestId);
  const lastUserText =
    [...messages].reverse().find((m) => m.role === 'user')?.text || '';

  // “20 palos” is slang — never assume USD/20 and recommend a package.
  if (
    looksLikeAmbiguousSlangMoney(lastUserText) &&
    !/\$|usd|d[oó]lares?|bol[ií]vares?|pesos|bs\.?\b/i.test(lastUserText)
  ) {
    const ledger = endRequestCallLedger();
    return {
      text: '“Palos” puede significar montos distintos según la persona. ¿Me confirmas el presupuesto exacto en la moneda del menú (por ejemplo “20 dólares” o “20 USD”)? Así te armo opciones sin asumir.',
      model: 'deterministic',
      tokensInput: 0,
      tokensOutput: 0,
      toolCalls: 0,
      geminiHttpCalls: 0,
      cartActions: [],
      productCards: [],
      categoryCards: [],
      attribution: publicCallAttribution(ledger),
      skippedLlm: true,
    };
  }

  if (!config.geminiApiKey) {
    endRequestCallLedger();
    throw new GeminiChatError('GEMINI_API_KEY missing', 503, 'gemini_unconfigured');
  }

  const assistantConfig = params.assistantConfig ?? null;
  const useSpa =
    Boolean(assistantConfig?.isServicesTemplate) &&
    assistantConfig?.template === 'spa';

  // Spa follow-up about a named service (zones / intensity): catalog only.
  if (
    useSpa &&
    assistantConfig?.components.includes('catalog') &&
    matchSpaServiceFollowUp(lastUserText)
  ) {
    const askAppt = assistantConfig.components.includes('appointment_request');
    const { text, card } = buildSpaServiceFollowUpReply(
      toolCtx.menu,
      lastUserText,
      { askAppointment: askAppt },
    );
    const ledger = endRequestCallLedger();
    return {
      text,
      model: 'deterministic',
      tokensInput: 0,
      tokensOutput: 0,
      toolCalls: 0,
      geminiHttpCalls: 0,
      cartActions: [],
      productCards: [],
      categoryCards: [],
      choiceButtons: askAppt && card
        ? buildSpaSoftAskChoices(card.name)
        : [],
      attribution: publicCallAttribution(ledger),
      skippedLlm: true,
    };
  }

  // Spa: explicit “cita para {servicio}” → stepper without LLM round-trip.
  if (
    useSpa &&
    assistantConfig?.components.includes('appointment_request')
  ) {
    const serviceHint = matchSpaAppointmentStartIntent(lastUserText);
    if (serviceHint) {
      const product =
        findSpaProductMention(toolCtx.menu, serviceHint) ||
        findSpaProductMention(toolCtx.menu, lastUserText);
      const card = product ? toSpaAdviceCard(toolCtx.menu, product) : null;
      const serviceName =
        card?.name || spaDisplayServiceName(serviceHint) || serviceHint;
      const serviceProductId = product?.id || null;
      const prompts: SpaAppointmentFieldPrompt[] = [
        buildAppointmentFieldPrompt('date', {
          serviceName,
          serviceProductId,
        }),
        buildAppointmentFieldPrompt('time', {
          serviceName,
          serviceProductId,
        }),
        buildAppointmentFieldPrompt('name', {
          serviceName,
          serviceProductId,
        }),
        buildAppointmentFieldPrompt('phone', {
          serviceName,
          serviceProductId,
        }),
      ];
      toolCtx.pendingAppointmentFieldPrompts = prompts;
      const ledger = endRequestCallLedger();
      return {
        text: `Perfecto. Completa el paso de abajo para solicitar *${serviceName}* (el spa confirma después).`,
        model: 'deterministic',
        tokensInput: 0,
        tokensOutput: 0,
        toolCalls: 0,
        geminiHttpCalls: 0,
        cartActions: [],
        productCards: [],
        categoryCards: [],
        appointmentFieldPrompts: prompts,
        choiceButtons: [],
        attribution: publicCallAttribution(ledger),
        skippedLlm: true,
      };
    }
  }

  // Spa advice (gift / stress / recommend / price): answer from catalog first —
  // do not wait on a multi-tool LLM round that only returns “Aguardando…”.
  if (
    useSpa &&
    assistantConfig?.components.includes('catalog') &&
    matchSpaAdviceIntent(lastUserText)
  ) {
    const cards = collectSpaAdviceCards(toolCtx.menu, lastUserText, 2);
    const ledger = endRequestCallLedger();
    if (cards.length === 0) {
      // Only share admin contact when we truly lack a catalog answer.
      const contactEnabled =
        assistantConfig.components.includes('whatsapp') ||
        assistantConfig.components.includes('human_contact');
      let wa: string | null = null;
      if (contactEnabled) {
        const contactTool = executeChatTool(
          toolCtx,
          'get_business_information',
          {},
        );
        wa =
          contactTool &&
          typeof contactTool === 'object' &&
          typeof (contactTool as { whatsapp_url?: unknown }).whatsapp_url ===
            'string'
            ? String((contactTool as { whatsapp_url: string }).whatsapp_url).trim() ||
              null
            : null;
      }
      return {
        text: wa
          ? `No encontré un servicio claro en el catálogo para eso. Te dejo el *WhatsApp del spa* para que te orienten:\n${wa}`
          : 'No encontré un servicio claro en el catálogo para eso. ¿Me das un poco más de detalle (masaje, facial, ritual)?',
        model: 'deterministic',
        tokensInput: 0,
        tokensOutput: 0,
        toolCalls: wa ? 1 : 0,
        geminiHttpCalls: 0,
        cartActions: [],
        productCards: [],
        categoryCards: [],
        attribution: publicCallAttribution(ledger),
        skippedLlm: true,
      };
    }
    const askAppt = assistantConfig.components.includes('appointment_request');
    const text = ensureSpaAdviceText({
      text: '',
      cards,
      askAppointment: askAppt,
    });
    toolCtx.pendingCards = cards;
    if (askAppt) {
      toolCtx.pendingChoiceButtons = buildSpaSoftAskChoices(cards[0]?.name);
    }
    return {
      text,
      model: 'deterministic',
      tokensInput: 0,
      tokensOutput: 0,
      toolCalls: 0,
      geminiHttpCalls: 0,
      cartActions: [],
      // Soft ask: details live in text; keep cards off the bubble.
      productCards: askAppt ? [] : cards,
      categoryCards: [],
      choiceButtons: askAppt ? buildSpaSoftAskChoices(cards[0]?.name) : [],
      attribution: publicCallAttribution(ledger),
      skippedLlm: true,
    };
  }

  const systemText = useSpa
    ? buildSpaChatSystemPrompt({
        businessName: params.businessName,
        currency: params.currency,
        catalogDigest: buildCatalogDigest(params.toolCtx.menu),
        enabledComponents: assistantConfig!.components,
        merchantInstructions: assistantConfig!.instructions,
      })
    : buildChatSystemPrompt({
        businessName: params.businessName,
        currency: params.currency,
        catalogDigest: buildCatalogDigest(params.toolCtx.menu),
        handoffContinuityAppendix: params.handoffContinuityAppendix,
      });

  const systemInstruction = {
    parts: [{ text: systemText }],
  };

  const spaOnly = new Set<string>(SPA_ONLY_CHAT_TOOLS);
  const toolDeclarations = useSpa
    ? filterChatToolDeclarations(CHAT_TOOL_DECLARATIONS, assistantConfig!)
    : CHAT_TOOL_DECLARATIONS.filter((t) => !spaOnly.has(t.name));

  const tools = [
    {
      functionDeclarations: toolDeclarations.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      })),
    },
  ];

  const contents: GeminiContent[] = toGeminiContents(
    messages.slice(-config.maxHistoryMessages),
  );

  let model = config.model;
  let tokensInput = 0;
  let tokensOutput = 0;
  let toolCalls = 0;
  let geminiHttpCalls = 0;
  toolCtx.pendingActions = toolCtx.pendingActions || [];
  toolCtx.pendingCards = toolCtx.pendingCards || [];
  toolCtx.pendingCategories = toolCtx.pendingCategories || [];

  function bodyForModel(activeModel: string) {
    const id = activeModel.trim().toLowerCase();
    // Gemini 3 docs: keep temperature at default 1.0; lower values can degrade tool use.
    const temperature =
      id.startsWith('gemini-3') || id.startsWith('gemini-4') ? 1.0 : 0.4;
    return {
      systemInstruction,
      tools,
      generationConfig: {
        temperature,
        maxOutputTokens: config.maxOutputTokens,
        thinkingConfig: buildThinkingConfigForModel(activeModel),
      },
    };
  }

  function fail(err: GeminiChatError): never {
    err.attribution =
      err.attribution ?? publicCallAttribution(getActiveRequestCallLedger());
    err.partial =
      err.partial ?? ledgerPartialFrom(getActiveRequestCallLedger());
    endRequestCallLedger();
    throw err;
  }

  try {
    for (let round = 0; round <= config.maxToolRounds; round++) {
      let res = await callGenerateContent({
        apiKey: config.geminiApiKey,
        model,
        timeoutMs: config.timeoutMs,
        body: { ...bodyForModel(model), contents },
        kind: 'primary',
        requestId,
      });
      geminiHttpCalls += 1;

      // Fallback only on model-unavailable style errors — never escalate to a pricier model.
      if (
        !res.ok &&
        (res.status === 404 || res.status === 400) &&
        model !== config.modelFallback
      ) {
        finalizeAttributedGeminiCall({
          outcome: 'http_error',
          httpStatus: res.status,
        });
        patchLiveBudgetLastCall({
          requestId,
          outcome: 'http_error',
          httpStatus: res.status,
        });
        model = config.modelFallback;
        res = await callGenerateContent({
          apiKey: config.geminiApiKey,
          model,
          timeoutMs: config.timeoutMs,
          body: { ...bodyForModel(model), contents },
          kind: 'fallback',
          requestId,
        });
        geminiHttpCalls += 1;
      }

      if (res.status === 429) {
        finalizeAttributedGeminiCall({ outcome: 'rate_limited', httpStatus: 429 });
        patchLiveBudgetLastCall({
          requestId,
          outcome: 'rate_limited',
          httpStatus: 429,
        });
        fail(
          new GeminiChatError('Gemini rate limited', 429, 'gemini_rate_limited'),
        );
      }
      if (res.status === 503) {
        finalizeAttributedGeminiCall({ outcome: 'unavailable', httpStatus: 503 });
        patchLiveBudgetLastCall({
          requestId,
          outcome: 'unavailable',
          httpStatus: 503,
        });
        fail(
          new GeminiChatError('Gemini unavailable', 503, 'gemini_unavailable'),
        );
      }
      if (!res.ok) {
        finalizeAttributedGeminiCall({
          outcome: 'http_error',
          httpStatus: res.status,
        });
        patchLiveBudgetLastCall({
          requestId,
          outcome: 'http_error',
          httpStatus: res.status,
        });
        fail(
          new GeminiChatError(`Gemini HTTP ${res.status}`, 502, 'gemini_http'),
        );
      }

      const json = (await res.json()) as GeminiResponseJson;
      const usage = extractUsage(json);
      tokensInput += usage.in;
      tokensOutput += usage.out;
      finalizeAttributedGeminiCall({
        outcome: 'ok',
        httpStatus: 200,
        tokensIn: usage.in,
        tokensOut: usage.out,
      });
      patchLiveBudgetLastCall({
        requestId,
        outcome: 'ok',
        httpStatus: 200,
        tokensIn: usage.in,
        tokensOut: usage.out,
      });
      try {
        recordLiveBudgetUsage(usage.in, usage.out);
      } catch (err) {
        if (err instanceof LiveBudgetExceededError) {
          fail(new GeminiChatError(err.message, 429, err.code));
        }
        throw err;
      }

      const calls = extractFunctionCalls(json);
      if (calls.length === 0) {
        const rawText = extractModelText(json);
        if (!rawText) {
          fail(new GeminiChatError('Empty Gemini response', 502, 'gemini_empty'));
        }
        const pendingActions = [...(toolCtx.pendingActions || [])];
        const hasPendingCartPropose = pendingActions.some(
          (a) => a.requires_confirmation === true && a.type === 'propose_add',
        );
        const productNames = [
          ...(toolCtx.pendingCards || []).map((c) => c.name || ''),
          ...pendingActions
            .filter((a): a is Extract<ChatCartAction, { type: 'propose_add' }> => a.type === 'propose_add')
            .map((a) => a.product_card?.name || a.label || ''),
        ].filter(Boolean);
        let text = sanitizeAssistantHonesty(rawText, lastUserText, {
          hasPendingCartPropose,
          productNames,
        });
        if (useSpa) {
          text = sanitizeSpaAppointmentReply(
            text,
            (toolCtx.pendingAppointmentActions || []).length > 0,
          );
        }
        const ledger = endRequestCallLedger();
        const appointmentFieldPrompts = [
          ...(toolCtx.pendingAppointmentFieldPrompts || []),
        ];
        // Soft ask (Sí/No) only when we are NOT already collecting fields.
        const choiceButtons =
          appointmentFieldPrompts.length > 0
            ? []
            : [...(toolCtx.pendingChoiceButtons || [])];
        let softAsk = choiceButtons.length > 0;
        let finalText = text;
        let finalChoices = choiceButtons;
        const wantsAdvice =
          useSpa &&
          Boolean(assistantConfig?.components.includes('catalog')) &&
          matchSpaAdviceIntent(lastUserText);
        if (useSpa && (softAsk || wantsAdvice)) {
          const adviceCards =
            dedupeCards(toolCtx.pendingCards || []).length > 0
              ? dedupeCards(toolCtx.pendingCards || [])
              : collectSpaAdviceCards(toolCtx.menu, lastUserText, 2);
          const askAppt =
            softAsk ||
            Boolean(assistantConfig?.components.includes('appointment_request'));
          finalText = ensureSpaAdviceText({
            text,
            cards: adviceCards,
            askAppointment: askAppt,
          });
          // Only attach Sí/No when the model stalled on waiting copy (or already asks).
          if (
            wantsAdvice &&
            !softAsk &&
            askAppt &&
            adviceCards.length > 0 &&
            appointmentFieldPrompts.length === 0 &&
            (isSpaWaitingOnlyReply(text) ||
              /solicitar (una )?cita|te gustar[ií]a/i.test(finalText))
          ) {
            finalChoices = buildSpaSoftAskChoices(adviceCards[0]?.name);
            softAsk = true;
          }
        }
        return {
          text: finalText,
          model,
          tokensInput,
          tokensOutput,
          toolCalls,
          geminiHttpCalls,
          cartActions: pendingActions,
          productCards: softAsk ? [] : dedupeCards(toolCtx.pendingCards || []),
          categoryCards: softAsk
            ? []
            : [...(toolCtx.pendingCategories || [])],
          appointmentActions: [
            ...(toolCtx.pendingAppointmentActions || []),
          ],
          appointmentFieldPrompts,
          choiceButtons: finalChoices,
          attribution: publicCallAttribution(ledger),
        };
      }

      const lastToolRound = round >= config.maxToolRounds;

      // Echo the full model content parts (including thoughtSignature) — required for Gemini 3.
      const modelParts = (json?.candidates?.[0]?.content?.parts ?? []) as GeminiPart[];
      contents.push({
        role: 'model',
        parts: modelParts.length
          ? modelParts
          : calls.map((c) => ({
              functionCall: { name: c.name, args: c.args },
            })),
      });

      const responseParts: GeminiPart[] = [];
      for (const call of calls) {
        toolCalls += 1;
        bumpAttributedToolCalls(1);
        let result: unknown;
        try {
          if (
            useSpa &&
            assistantConfig &&
            !isChatToolAllowedForConfig(assistantConfig, call.name)
          ) {
            result = {
              ok: false,
              error: 'tool_not_enabled_for_spa_template',
              message:
                'Esta capacidad no está habilitada en la plantilla Spa (sin pedidos, carrito ni delivery).',
            };
          } else {
            result = executeChatTool(toolCtx, call.name, call.args || {});
          }
          for (const card of collectProductCardsFromToolResult(
            toolCtx.menu,
            call.name,
            result,
          )) {
            toolCtx.pendingCards = toolCtx.pendingCards || [];
            toolCtx.pendingCards.push(card);
          }
        } catch (err) {
          result = {
            error: err instanceof Error ? err.message : 'tool_error',
          };
        }
        responseParts.push({
          functionResponse: {
            name: call.name,
            response: result,
          },
        });
      }
      contents.push({ role: 'user', parts: responseParts });

      if (lastToolRound) {
        // Soft recovery (G-13): never throw a bare tool_round_limit when the turn already did useful
        // work — return proposals, product cards, or an honest "confirm on screen" message.
        const pending = toolCtx.pendingActions || [];
        const cards = dedupeCards(toolCtx.pendingCards || []);
        const appt = [...(toolCtx.pendingAppointmentActions || [])];
        const ledger = endRequestCallLedger();
        if (appt.length > 0) {
          return {
            text: sanitizeSpaAppointmentReply(
              'Preparé tu *solicitud* de cita. Revísala y envíala: el spa debe confirmarla; aún no está agendada.',
            ),
            model,
            tokensInput,
            tokensOutput,
            toolCalls,
            geminiHttpCalls,
            cartActions: [],
            productCards: cards,
            categoryCards: [...(toolCtx.pendingCategories || [])],
            appointmentActions: appt,
            appointmentFieldPrompts: [
              ...(toolCtx.pendingAppointmentFieldPrompts || []),
            ],
            choiceButtons: [...(toolCtx.pendingChoiceButtons || [])],
            attribution: publicCallAttribution(ledger),
          };
        }
        if (pending.length > 0) {
          return {
            text:
              'Listo: preparé propuestas para confirmar en pantalla. Si algo del pedido no está en el menú, lo revisamos después.',
            model,
            tokensInput,
            tokensOutput,
            toolCalls,
            geminiHttpCalls,
            cartActions: [...pending],
            productCards: cards,
            categoryCards: [...(toolCtx.pendingCategories || [])],
            attribution: publicCallAttribution(ledger),
          };
        }
        if (cards.length > 0) {
          return {
            text:
              'Encontré opciones en el menú. Dime cuál quieres y cuántas, y preparo la propuesta para que confirmes en pantalla.',
            model,
            tokensInput,
            tokensOutput,
            toolCalls,
            geminiHttpCalls,
            cartActions: [],
            productCards: cards,
            categoryCards: [...(toolCtx.pendingCategories || [])],
            attribution: publicCallAttribution(ledger),
          };
        }
        const fieldPrompts = [
          ...(toolCtx.pendingAppointmentFieldPrompts || []),
        ];
        if (fieldPrompts.length > 0) {
          return {
            text: 'Completa el paso de abajo para tu solicitud de cita (un dato a la vez).',
            model,
            tokensInput,
            tokensOutput,
            toolCalls,
            geminiHttpCalls,
            cartActions: [],
            productCards: cards,
            categoryCards: [...(toolCtx.pendingCategories || [])],
            appointmentFieldPrompts: fieldPrompts,
            choiceButtons: [...(toolCtx.pendingChoiceButtons || [])],
            attribution: publicCallAttribution(ledger),
          };
        }
        const choiceButtons = [...(toolCtx.pendingChoiceButtons || [])];
        if (choiceButtons.length > 0) {
          const adviceCards =
            cards.length > 0
              ? cards
              : useSpa
                ? collectSpaAdviceCards(toolCtx.menu, lastUserText, 2)
                : [];
          return {
            text: useSpa
              ? ensureSpaAdviceText({
                  text: '',
                  cards: adviceCards,
                  askAppointment: true,
                })
              : 'Elige una opción en los botones de abajo.',
            model,
            tokensInput,
            tokensOutput,
            toolCalls,
            geminiHttpCalls,
            cartActions: [],
            productCards: useSpa ? [] : cards,
            categoryCards: [...(toolCtx.pendingCategories || [])],
            choiceButtons,
            attribution: publicCallAttribution(ledger),
          };
        }
        if (useSpa) {
          // Fail-closed contact: only when the turn produced nothing useful.
          const contactEnabled =
            Boolean(assistantConfig?.components.includes('whatsapp')) ||
            Boolean(assistantConfig?.components.includes('human_contact'));
          let wa: string | null = null;
          let extraTools = 0;
          if (contactEnabled) {
            const contact = executeChatTool(
              toolCtx,
              'get_business_information',
              {},
            ) as { whatsapp_url?: string | null };
            wa = (contact?.whatsapp_url || '').trim() || null;
            extraTools = 1;
          }
          return {
            text: wa
              ? `No pude armar una respuesta clara con el catálogo. Te dejo el *WhatsApp del spa*:\n${wa}`
              : 'No pude armar una respuesta clara. ¿Me reformulas la pregunta (servicio o síntoma)?',
            model,
            tokensInput,
            tokensOutput,
            toolCalls: toolCalls + extraTools,
            geminiHttpCalls,
            cartActions: [],
            productCards: [],
            categoryCards: [...(toolCtx.pendingCategories || [])],
            attribution: publicCallAttribution(ledger),
          };
        }
        return {
          text:
            'Se me acumuló la consulta del menú. ¿Me dices de nuevo el producto y la cantidad? Así armo la propuesta sin rodeos.',
          model,
          tokensInput,
          tokensOutput,
          toolCalls,
          geminiHttpCalls,
          cartActions: [],
          productCards: [],
          categoryCards: [...(toolCtx.pendingCategories || [])],
          attribution: publicCallAttribution(ledger),
        };
      }
    }

    fail(new GeminiChatError('Too many tool rounds', 502, 'tool_round_limit'));
  } catch (err) {
    if (err instanceof GeminiChatError) throw err;
    endRequestCallLedger();
    throw err;
  }
}

function dedupeCards(cards: ChatProductCard[]): ChatProductCard[] {
  const seen = new Set<string>();
  const out: ChatProductCard[] = [];
  for (const c of cards) {
    if (seen.has(c.product_id)) continue;
    seen.add(c.product_id);
    out.push(c);
  }
  return out.slice(0, 8);
}

/** Deterministic cart summary without Gemini (client intent button / structured). */
export function runDeterministicCartSummary(params: {
  toolCtx: ChatToolContext;
  requestId: string;
}): GeminiChatResult {
  beginRequestCallLedger(params.requestId);
  const snap = executeChatTool(params.toolCtx, 'get_cart_snapshot', {}) as {
    subtotal_label?: string;
    item_count?: number;
    lines?: Array<{ label: string; line_total: number }>;
    currency?: string;
  };
  const lines = snap.lines || [];
  const text =
    lines.length === 0
      ? 'Tu carrito está vacío. Puedes pedir recomendaciones o abrir el menú.'
      : `Llevas ${snap.item_count} ítem(s).\n*Subtotal de productos:* ${snap.subtotal_label}\n${lines
          .map((l) => `• ${l.label}`)
          .join(
            '\n',
          )}\nEl envío y cualquier recargo (si eliges delivery) se suman en «Tu pedido»; ahí verás el total final.\n¿Quieres agregar algo más o continuar con el pago?`;
  const ledger = endRequestCallLedger();
  return {
    text,
    model: 'deterministic',
    tokensInput: 0,
    tokensOutput: 0,
    toolCalls: 1,
    geminiHttpCalls: 0,
    cartActions:
      lines.length > 0
        ? [
            {
              type: 'open_checkout',
              requires_confirmation: true,
              proposal_id: `checkout_det_${Date.now().toString(36)}`,
              catalog_fingerprint: null,
              label: 'Continuar con mi pedido',
            },
          ]
        : [],
    productCards: [],
    categoryCards: [],
    attribution: publicCallAttribution(ledger),
    skippedLlm: true,
  };
}

/** Deterministic delivery info without Gemini. */
export function runDeterministicDeliveryInfo(params: {
  toolCtx: ChatToolContext;
  requestId: string;
}): GeminiChatResult {
  beginRequestCallLedger(params.requestId);
  const d = executeChatTool(params.toolCtx, 'get_delivery_conditions', {}) as {
    delivery_enabled?: boolean;
    exact_fee_label?: string | null;
    fee_overview?: string[];
    requires_customer_address?: boolean;
    tariff_currency?: string;
    menu_currency?: string;
    coverage_max_km?: number | null;
    warning?: string;
    note?: string;
  };
  let text: string;
  if (!d.delivery_enabled) {
    text =
      'Por ahora no tenemos delivery habilitado en el menú. Puedes elegir para llevar o comer aquí.';
  } else if (d.exact_fee_label) {
    text = [
      `Sí, tenemos delivery. Tarifa verificada: ${d.exact_fee_label}.`,
      d.menu_currency &&
      d.tariff_currency &&
      d.menu_currency !== d.tariff_currency
        ? `Menú en ${d.menu_currency}; delivery en ${d.tariff_currency} (no se suman sin la tasa del checkout).`
        : d.tariff_currency
          ? `Tarifa en ${d.tariff_currency}.`
          : null,
      'No confirmo ciudades por nombre: necesito tu dirección o pin.',
      d.note || null,
    ]
      .filter(Boolean)
      .join(' ');
  } else {
    const overview = (d.fee_overview || []).slice(0, 5).join('; ');
    const maxKm =
      typeof d.coverage_max_km === 'number' ? d.coverage_max_km : null;
    text = [
      'Sí, tenemos delivery.',
      overview
        ? `Referencia de tarifas (${d.tariff_currency || 'moneda de tarifa'}): ${overview}.`
        : null,
      maxKm != null
        ? `En la tarifa hay distancias de hasta ~${maxKm} km: eso es un tope de configuración, no confirma que lleguemos a tu barrio.`
        : null,
      'No aseguro cobertura por ciudad o barrio sin tu dirección o pin; el checkout confirma la zona.',
      d.requires_customer_address
        ? 'El cargo exacto depende de tu dirección/zona y se confirma en el checkout.'
        : null,
      d.menu_currency &&
      d.tariff_currency &&
      d.menu_currency !== d.tariff_currency
        ? `Menú en ${d.menu_currency}; delivery en ${d.tariff_currency} (no se suman directamente; el checkout aplica la tasa si hace falta).`
        : d.tariff_currency
          ? `Las tarifas están en ${d.tariff_currency}.`
          : null,
    ]
      .filter(Boolean)
      .join(' ');
  }
  const ledger = endRequestCallLedger();
  return {
    text,
    model: 'deterministic',
    tokensInput: 0,
    tokensOutput: 0,
    toolCalls: 1,
    geminiHttpCalls: 0,
    cartActions: [],
    productCards: [],
    categoryCards: [],
    attribution: publicCallAttribution(ledger),
    skippedLlm: true,
  };
}

export function liveBudgetPublicSnapshot() {
  const s = getLiveBudgetSnapshot();
  if (!s.enabled) return null;
  return {
    geminiHttpCalls: s.geminiHttpCalls,
    maxGeminiHttpCalls: s.maxGeminiHttpCalls,
    estimatedCostUsd: s.estimatedCostUsd,
    maxEstimatedCostUsd: s.maxEstimatedCostUsd,
    recentCalls: s.recentCalls.slice(-8),
  };
}
