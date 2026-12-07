import 'dart:async';

import 'package:flutter/material.dart';
import 'package:kosmenu_app/services/chat_supervision_service.dart';
import 'package:kosmenu_app/services/merchant_deep_link.dart';
import 'package:kosmenu_app/widgets/whatsapp_chat_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

const _kChatThemePref = 'elmenuxfa:chat-theme-v1';

String _chatStatusLabel(String status) {
  switch (status) {
    case 'human_handling':
      return 'Humano';
    case 'needs_attention':
      return 'Atención';
    case 'closed':
      return 'Cerrada';
    default:
      return 'IA';
  }
}

String _chatAssigneeLabel(String? assignedUserId) {
  final id = (assignedUserId ?? '').trim();
  if (id.isEmpty) return '';
  final me = Supabase.instance.client.auth.currentUser?.id;
  if (me != null && me == id) return 'Resp: Tú';
  return 'Resp: Personal';
}

/// Merchant inbox for supervised chatbot conversations (Flutter panel).
class ChatConversationsScreen extends StatefulWidget {
  const ChatConversationsScreen({
    super.key,
    required this.comercioId,
    this.initialConversationId,
  });

  final String comercioId;
  final String? initialConversationId;

  @override
  State<ChatConversationsScreen> createState() =>
      _ChatConversationsScreenState();
}

class _ChatConversationsScreenState extends State<ChatConversationsScreen> {
  late Future<List<ChatConversationSummary>> _future;
  RealtimeChannel? _inboxChannel;
  RealtimeChannel? _hintChannel;
  Timer? _recoveryTimer;
  bool? _darkOverride;

  ChatPalette _palette(BuildContext context) {
    final dark = _darkOverride ??
        (MediaQuery.platformBrightnessOf(context) == Brightness.dark);
    return ChatPalette.of(dark: dark);
  }

  Future<void> _loadTheme() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final v = prefs.getString(_kChatThemePref);
      if (!mounted) return;
      if (v == 'dark' || v == 'light') {
        setState(() => _darkOverride = v == 'dark');
      }
    } catch (_) {
      /* ignore */
    }
  }

  Future<void> _toggleTheme() async {
    final nextDark = !_palette(context).dark;
    setState(() => _darkOverride = nextDark);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kChatThemePref, nextDark ? 'dark' : 'light');
    } catch (_) {
      /* ignore */
    }
  }

  @override
  void initState() {
    super.initState();
    unawaited(_loadTheme());
    _future = ChatSupervisionService.listConversations(widget.comercioId);
    _bindInboxRealtime();
    _recoveryTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (!mounted) return;
      unawaited(_reload(silent: true));
    });
    final initial = (widget.initialConversationId ?? '').trim();
    if (initial.isNotEmpty) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        unawaited(_openConversation(initial));
      });
    }
  }

  @override
  void dispose() {
    _recoveryTimer?.cancel();
    unawaited(_inboxChannel?.unsubscribe() ?? Future<void>.value());
    unawaited(_hintChannel?.unsubscribe() ?? Future<void>.value());
    super.dispose();
  }

  void _bindInboxRealtime() {
    if (_inboxChannel != null) return;
    try {
      _inboxChannel = Supabase.instance.client
          .channel('commerce:${widget.comercioId}:chat_inbox')
          .onPostgresChanges(
            event: PostgresChangeEvent.all,
            schema: 'public',
            table: 'chat_conversations',
            filter: PostgresChangeFilter(
              type: PostgresChangeFilterType.eq,
              column: 'comercio_id',
              value: widget.comercioId,
            ),
            callback: (_) {
              unawaited(_reload(silent: true));
            },
          )
          .subscribe();
      // Align with Next publishConversationEvent topic (light hints).
      _hintChannel = Supabase.instance.client
          .channel('commerce:${widget.comercioId}:chat')
          .onBroadcast(
            event: 'chat',
            callback: (_) {
              unawaited(_reload(silent: true));
            },
          )
          .subscribe();
    } catch (_) {
      // Publication may be pending — REST reload still works.
    }
  }

  Future<void> _reload({bool silent = false}) async {
    final next = ChatSupervisionService.listConversations(widget.comercioId);
    if (!silent && mounted) {
      setState(() => _future = next);
    } else {
      _future = next;
      try {
        final rows = await next;
        if (!mounted) return;
        setState(() => _future = Future.value(rows));
      } catch (_) {
        /* keep prior future */
      }
      return;
    }
    await _future;
  }

  Future<void> _openConversation(String id) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ChatConversationDetailScreen(
          conversationId: id,
          comercioId: widget.comercioId,
        ),
      ),
    );
    if (mounted) await _reload();
  }

  /// Needs-attention first, then by last message (newest first).
  List<ChatConversationSummary> _prioritizeInbox(
    List<ChatConversationSummary> rows,
  ) {
    int rank(String status) {
      switch (status) {
        case 'needs_attention':
          return 0;
        case 'human_handling':
          return 1;
        case 'closed':
          return 3;
        default:
          return 2;
      }
    }

    final sorted = List<ChatConversationSummary>.from(rows);
    sorted.sort((a, b) {
      final byStatus = rank(a.status).compareTo(rank(b.status));
      if (byStatus != 0) return byStatus;
      final aAt = a.lastMessageAt ?? '';
      final bAt = b.lastMessageAt ?? '';
      return bAt.compareTo(aAt);
    });
    return sorted;
  }

  @override
  Widget build(BuildContext context) {
    final p = _palette(context);
    return Scaffold(
      backgroundColor: p.bg,
      body: Column(
        children: [
          ChatHeaderBar(
            palette: p,
            title: 'Conversaciones',
            subtitle: 'Clientes del asistente',
            onBack: () => Navigator.of(context).maybePop(),
            onToggleTheme: () => unawaited(_toggleTheme()),
          ),
          Expanded(
            child: ColoredBox(
              color: p.header,
              child: FutureBuilder<List<ChatConversationSummary>>(
                future: _future,
                builder: (context, snapshot) {
                  if (snapshot.connectionState == ConnectionState.waiting) {
                    return Center(
                      child: CircularProgressIndicator(color: p.send),
                    );
                  }
                  if (snapshot.hasError) {
                    final err = snapshot.error.toString();
                    final disabled = err.contains('supervision_disabled');
                    final needsLogin = err.contains('Sesión requerida') ||
                        err.contains('unauthorized') ||
                        err.contains('forbidden') ||
                        Supabase.instance.client.auth.currentSession == null;
                    return Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              disabled
                                  ? 'La supervisión no está activa para este comercio.'
                                  : needsLogin
                                      ? 'Inicia sesión para ver y unirte a las conversaciones con tus clientes.'
                                      : _friendlyInboxError(err),
                              textAlign: TextAlign.center,
                              style: TextStyle(color: p.text, fontSize: 14),
                            ),
                            const SizedBox(height: 12),
                            if (needsLogin && !disabled)
                              ChatCardButton(
                                palette: p,
                                label: 'Iniciar sesión',
                                onPressed: () {
                                  MerchantDeepLink.rememberNext(
                                    '/panel/conversaciones',
                                  );
                                  Navigator.of(context).pushNamedAndRemoveUntil(
                                    '/',
                                    (_) => false,
                                  );
                                },
                              )
                            else if (!disabled)
                              ChatCardButton(
                                palette: p,
                                label: 'Reintentar',
                                onPressed: () => unawaited(_reload()),
                              ),
                          ],
                        ),
                      ),
                    );
                  }
                  final rows = _prioritizeInbox(
                    snapshot.data ?? const <ChatConversationSummary>[],
                  );
                  if (rows.isEmpty) {
                    return Center(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Text(
                          'No hay conversaciones todavía.\n'
                          'Cuando un cliente escriba al asistente aparecerán aquí.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: p.textMuted, fontSize: 14),
                        ),
                      ),
                    );
                  }
                  return RefreshIndicator(
                    color: p.send,
                    onRefresh: _reload,
                    child: ListView.separated(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      itemCount: rows.length,
                      separatorBuilder: (_, __) =>
                          Divider(height: 1, color: p.headerBorder),
                      itemBuilder: (context, index) {
                        final row = rows[index];
                        final title =
                            row.consumerLabel?.trim().isNotEmpty == true
                                ? row.consumerLabel!.trim()
                                : 'Cliente anónimo';
                        final preview =
                            row.lastMessagePreview?.trim().isNotEmpty == true
                                ? row.lastMessagePreview!.trim()
                                : 'Sin mensajes';
                        return Material(
                          color: p.header,
                          child: InkWell(
                            onTap: () => unawaited(_openConversation(row.id)),
                            child: Padding(
                              padding:
                                  const EdgeInsets.fromLTRB(14, 12, 14, 12),
                              child: Row(
                                children: [
                                  CircleAvatar(
                                    radius: 22,
                                    backgroundColor: p.input,
                                    child: Text(
                                      title.isEmpty
                                          ? '?'
                                          : title[0].toUpperCase(),
                                      style: TextStyle(
                                        color: p.text,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          title,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            color: p.text,
                                            fontWeight: FontWeight.w600,
                                            fontSize: 15,
                                          ),
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          preview,
                                          maxLines: 2,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            color: p.textMuted,
                                            fontSize: 13,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.end,
                                    children: [
                                      Text(
                                        _chatStatusLabel(row.status),
                                        style: TextStyle(
                                          color: p.textMuted,
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      if ((row.assignedUserId ?? '')
                                          .isNotEmpty)
                                        Text(
                                          _chatAssigneeLabel(
                                            row.assignedUserId,
                                          ),
                                          style: TextStyle(
                                            color: p.textMuted,
                                            fontSize: 11,
                                          ),
                                        ),
                                      if (row.unreadMerchantCount > 0)
                                        Padding(
                                          padding:
                                              const EdgeInsets.only(top: 4),
                                          child: Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 7,
                                              vertical: 2,
                                            ),
                                            decoration: BoxDecoration(
                                              color: p.send,
                                              borderRadius:
                                                  BorderRadius.circular(10),
                                            ),
                                            child: Text(
                                              '${row.unreadMerchantCount}',
                                              style: TextStyle(
                                                color: p.sendFg,
                                                fontWeight: FontWeight.w700,
                                                fontSize: 11,
                                              ),
                                            ),
                                          ),
                                        ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

String _friendlyInboxError(String raw) {
  if (raw.contains('forbidden')) {
    return 'No tienes acceso a este comercio. Entra con la cuenta del negocio.';
  }
  if (raw.contains('rate_limited') || raw.contains('429')) {
    return 'Hay mucha actividad ahora. Espera unos segundos e inténtalo de nuevo.';
  }
  if (raw.contains('Failed to fetch') ||
      raw.contains('ClientException') ||
      raw.contains('SocketException') ||
      raw.contains('XMLHttpRequest') ||
      raw.contains('Network is unreachable') ||
      raw.contains('Connection refused')) {
    return 'No se pudo conectar con el servidor de conversaciones. '
        'Revisa tu conexión e inténtalo de nuevo.';
  }
  return raw
      .replaceFirst(RegExp(r'^Bad state:\s*'), '')
      .replaceFirst(RegExp(r'^Exception:\s*'), '')
      .replaceFirst(RegExp(r'^ClientException:\s*'), '');
}

class ChatConversationDetailScreen extends StatefulWidget {
  const ChatConversationDetailScreen({
    super.key,
    required this.conversationId,
    required this.comercioId,
  });

  final String conversationId;
  final String comercioId;

  @override
  State<ChatConversationDetailScreen> createState() =>
      _ChatConversationDetailScreenState();
}

class _ChatConversationDetailScreenState
    extends State<ChatConversationDetailScreen> {
  ChatConversationDetail? _detail;
  String? _error;
  bool _needsLogin = false;
  bool _busy = false;
  bool? _darkOverride;
  final _draft = TextEditingController();
  final _scroll = ScrollController();
  RealtimeChannel? _channel;
  RealtimeChannel? _hintChannel;
  Timer? _recoveryTimer;
  int _lastSeq = 0;

  ChatPalette _palette(BuildContext context) {
    final dark = _darkOverride ??
        (MediaQuery.platformBrightnessOf(context) == Brightness.dark);
    return ChatPalette.of(dark: dark);
  }

  Future<void> _loadTheme() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final v = prefs.getString(_kChatThemePref);
      if (!mounted) return;
      if (v == 'dark' || v == 'light') {
        setState(() => _darkOverride = v == 'dark');
      }
    } catch (_) {
      /* ignore */
    }
  }

  Future<void> _toggleTheme() async {
    final nextDark = !_palette(context).dark;
    setState(() => _darkOverride = nextDark);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_kChatThemePref, nextDark ? 'dark' : 'light');
    } catch (_) {
      /* ignore */
    }
  }

  @override
  void initState() {
    super.initState();
    unawaited(_loadTheme());
    _draft.addListener(() {
      if (mounted) setState(() {});
    });
    unawaited(_load());
    _recoveryTimer = Timer.periodic(const Duration(seconds: 20), (_) {
      if (!mounted) return;
      unawaited(_load(incremental: true));
    });
  }

  @override
  void dispose() {
    _recoveryTimer?.cancel();
    unawaited(_channel?.unsubscribe() ?? Future<void>.value());
    unawaited(_hintChannel?.unsubscribe() ?? Future<void>.value());
    _draft.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load({bool incremental = false}) async {
    try {
      if (Supabase.instance.client.auth.currentSession == null) {
        if (!mounted) return;
        setState(() {
          _needsLogin = true;
          _error =
              'Inicia sesión para unirte a la conversación con tu cliente.';
        });
        return;
      }
      final detail = await ChatSupervisionService.getConversation(
        widget.conversationId,
        afterSeq: incremental ? _lastSeq : 0,
      );
      if (!mounted) return;
      setState(() {
        _error = null;
        _needsLogin = false;
        if (incremental && _detail != null) {
          final seen = _detail!.messages.map((m) => m.id).toSet();
          final merged = [
            ..._detail!.messages,
            ...detail.messages.where((m) => !seen.contains(m.id)),
          ];
          _detail = ChatConversationDetail(
            conversation: detail.conversation,
            messages: merged,
            flags: detail.flags,
          );
        } else {
          _detail = detail;
        }
        _lastSeq = (_detail?.messages ?? const [])
            .fold<int>(0, (max, m) => m.seq > max ? m.seq : max);
      });
      _bindRealtime();
      _scrollToEnd();
    } catch (error) {
      if (!mounted) return;
      final raw = error.toString();
      final needsLogin = raw.contains('Sesión requerida') ||
          raw.contains('unauthorized') ||
          raw.contains('forbidden');
      setState(() {
        _needsLogin = needsLogin;
        _error = needsLogin
            ? 'Inicia sesión para unirte a la conversación con tu cliente.'
            : _friendlyActError(error);
      });
    }
  }

  void _scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent + 80,
        duration: const Duration(milliseconds: 240),
        curve: Curves.easeOut,
      );
    });
  }

  void _openLogin() {
    MerchantDeepLink.rememberNext(
      '/panel/conversaciones/${Uri.encodeComponent(widget.conversationId)}',
    );
    Navigator.of(context).pushNamedAndRemoveUntil('/', (_) => false);
  }

  void _bindRealtime() {
    if (_channel != null) return;
    try {
      _channel = Supabase.instance.client
          .channel('chat_messages:${widget.conversationId}')
          .onPostgresChanges(
            event: PostgresChangeEvent.insert,
            schema: 'public',
            table: 'chat_messages',
            filter: PostgresChangeFilter(
              type: PostgresChangeFilterType.eq,
              column: 'conversation_id',
              value: widget.conversationId,
            ),
            callback: (_) {
              unawaited(_load(incremental: true));
            },
          )
          .subscribe();
      final comercioId = widget.comercioId;
      if (comercioId.isNotEmpty) {
        _hintChannel = Supabase.instance.client
            .channel('commerce:$comercioId:chat')
            .onBroadcast(
              event: 'chat',
              callback: (payload) {
                final nested = payload['payload'];
                final map = nested is Map
                    ? nested
                    : payload;
                final id = map['conversationId']?.toString();
                if (id != null &&
                    id.isNotEmpty &&
                    id != widget.conversationId) {
                  return;
                }
                unawaited(_load(incremental: true));
              },
            )
            .subscribe();
      }
    } catch (_) {
      // Table may not be published yet — REST recovery still works.
    }
  }

  Future<void> _act(String action, {String? text}) async {
    setState(() => _busy = true);
    try {
      await ChatSupervisionService.act(
        conversationId: widget.conversationId,
        action: action,
        text: text,
      );
      if (text != null) _draft.clear();
      await _load();
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(_friendlyActError(error))),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _friendlyActError(Object error) {
    final raw = error.toString();
    if (raw.contains('human_takeover_disabled')) {
      return 'La intervención humana está desactivada (feature flag).';
    }
    if (raw.contains('conflict')) {
      return 'Otro empleado ya tomó esta conversación.';
    }
    if (raw.contains('not_assignee')) {
      return 'Solo el responsable (o un administrador) puede responder.';
    }
    if (raw.contains('not_in_human_mode')) {
      return 'Toma la conversación antes de escribir.';
    }
    if (raw.contains('supervision_disabled')) {
      return 'La supervisión no está activa para este comercio.';
    }
    if (raw.contains('forbidden')) {
      return 'No tienes acceso a este comercio. Entra con la cuenta del negocio.';
    }
    if (raw.contains('unauthorized') || raw.contains('Sesión requerida')) {
      return 'Sesión expirada. Vuelve a iniciar sesión.';
    }
    if (raw.contains('rate_limited') || raw.contains('429')) {
      return 'Hay mucha actividad ahora. Espera unos segundos e inténtalo de nuevo.';
    }
    return _friendlyInboxError(raw);
  }

  String _roleLabel(String role) {
    switch (role) {
      case 'consumer':
        return 'Cliente';
      case 'staff':
        return 'Personal';
      case 'system':
        return 'Sistema';
      default:
        return 'Asistente';
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = _palette(context);
    final status = _detail?.conversation.status ?? '…';
    // Fail closed: missing flags payload must not unlock takeover controls.
    final humanTakeover = _detail?.flags.humanTakeover ?? false;
    final human = humanTakeover && status == 'human_handling';
    final assignee = _chatAssigneeLabel(_detail?.conversation.assignedUserId);
    final consumer = (_detail?.conversation.consumerLabel ?? '').trim();
    final title = consumer.isNotEmpty ? consumer : 'Cliente';
    final subtitle = assignee.isEmpty
        ? _chatStatusLabel(status)
        : '${_chatStatusLabel(status)} · $assignee';
    final messages = _detail?.messages ?? const <ChatMessageRow>[];

    return Scaffold(
      backgroundColor: p.bg,
      body: Column(
        children: [
          ChatHeaderBar(
            palette: p,
            title: title,
            subtitle: subtitle,
            onBack: () => Navigator.of(context).maybePop(),
            onToggleTheme: () => unawaited(_toggleTheme()),
          ),
          if (_needsLogin)
            Expanded(
              child: ChatWallpaper(
                palette: p,
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: ChatCard(
                      palette: p,
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            '🔐 Entrar para unirte al chat',
                            style: TextStyle(
                              fontWeight: FontWeight.w600,
                              fontSize: 14,
                              color: p.text,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            _error ??
                                'Inicia sesión con la cuenta de tu negocio '
                                '(correo o Google) para hablar con el cliente.',
                            style: TextStyle(fontSize: 13, color: p.textMuted),
                          ),
                          const SizedBox(height: 12),
                          ChatCardButton(
                            palette: p,
                            label: 'Iniciar sesión',
                            onPressed: _openLogin,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            )
          else ...[
            if (humanTakeover)
              Material(
                color: p.header,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        human ? 'Tú estás atendiendo' : 'Asistente atendiendo',
                        style: TextStyle(fontSize: 12.5, color: p.textMuted),
                      ),
                      TextButton(
                        onPressed: _busy ? null : () => unawaited(_act('take')),
                        child: Text(
                          'Tomar',
                          style: TextStyle(color: p.send),
                        ),
                      ),
                      TextButton(
                        onPressed:
                            _busy ? null : () => unawaited(_act('return')),
                        child: Text(
                          'Devolver',
                          style: TextStyle(color: p.send),
                        ),
                      ),
                      TextButton(
                        onPressed:
                            _busy ? null : () => unawaited(_act('close')),
                        child: Text(
                          'Cerrar',
                          style: TextStyle(color: p.textMuted),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
              Material(
                color: p.header,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                  child: Text(
                    'Intervención humana desactivada. Puedes ver el historial; '
                    'el asistente sigue atendiendo.',
                    style: TextStyle(fontSize: 12, color: p.textMuted),
                  ),
                ),
              ),
            if (_error != null)
              Material(
                color: p.header,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: Text(
                    _error!,
                    style: TextStyle(color: p.textMuted, fontSize: 12.5),
                  ),
                ),
              ),
            Expanded(
              child: ChatWallpaper(
                palette: p,
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: kChatMaxWidth),
                    child: _detail == null
                        ? Center(
                            child: CircularProgressIndicator(color: p.send),
                          )
                        : ListView.builder(
                            controller: _scroll,
                            padding: const EdgeInsets.fromLTRB(0, 8, 0, 12),
                            itemCount: messages.length + (_busy ? 1 : 0),
                            itemBuilder: (context, index) {
                              if (_busy && index == messages.length) {
                                return ChatTypingBubble(palette: p);
                              }
                              final m = messages[index];
                              // Staff = outgoing (right); consumer = incoming (left).
                              final mine = m.role == 'staff';
                              final groupedWithPrev = index > 0 &&
                                  messages[index - 1].role == m.role;
                              final body = m.productProposalLabels.isEmpty
                                  ? m.body
                                  : '${m.body}\n\n_Propuestas: ${m.productProposalLabels.join(' · ')}_';
                              final labeled =
                                  m.role == 'assistant' || m.role == 'system'
                                      ? '*${_roleLabel(m.role)}*\n$body'
                                      : body;
                              return ChatBubble(
                                palette: p,
                                text: labeled,
                                mine: mine,
                                time: DateTime.tryParse(m.createdAt) ??
                                    DateTime.now(),
                                groupedWithPrev: groupedWithPrev,
                              );
                            },
                          ),
                  ),
                ),
              ),
            ),
            if (humanTakeover)
              ChatComposerBar(
                palette: p,
                controller: _draft,
                busy: _busy || !human,
                placeholder: human
                    ? 'Mensaje'
                    : 'Toma la conversación para escribir',
                onSend: () {
                  final text = _draft.text.trim();
                  if (!human || text.isEmpty || _busy) return;
                  unawaited(_act('message', text: text));
                },
              ),
          ],
        ],
      ),
    );
  }
}

/// Opens inbox for the active comercio; uses deep-link conversation if present.
Future<void> openChatConversationsInbox(
  BuildContext context, {
  required String comercioId,
  String? conversationId,
}) {
  final initial =
      (conversationId ?? MerchantDeepLink.consumeConversation() ?? '').trim();
  return Navigator.of(context).push(
    MaterialPageRoute<void>(
      builder: (_) => ChatConversationsScreen(
        comercioId: comercioId,
        initialConversationId: initial.isEmpty ? null : initial,
      ),
    ),
  );
}
