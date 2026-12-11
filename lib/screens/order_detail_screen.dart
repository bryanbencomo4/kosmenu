import 'dart:async';
import 'dart:math' as math;
import 'dart:typed_data';
import 'dart:ui' as ui;
import 'dart:io';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:intl/intl.dart' hide TextDirection;
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/models/pedido.dart';
import 'package:kosmenu_app/services/delivery_courier_service.dart';
import 'package:kosmenu_app/services/delivery_invite_link_service.dart';
import 'package:kosmenu_app/services/order_manager_service.dart';
import 'package:kosmenu_app/services/order_rating_service.dart';
import 'package:kosmenu_app/services/comprobante_signed_url_session.dart';
import 'package:kosmenu_app/services/public_order_api_service.dart';
import 'package:kosmenu_app/utils/whatsapp_href.dart';
import 'package:kosmenu_app/widgets/assign_courier_sheet.dart';
import 'package:kosmenu_app/widgets/branded_loading_screen.dart';
import 'package:kosmenu_app/widgets/google_maps_sdk_gate.dart';
import 'package:kosmenu_app/widgets/kitchen_order/kitchen_order_widgets.dart';
import 'package:share_plus/share_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

class OrderDetailScreen extends StatefulWidget {
  const OrderDetailScreen({
    super.key,
    required this.orderId,
    this.readOnlyView = false,
    this.openPaymentProof = false,
    this.initialPedido,
    this.initialComercioNombre,
    this.initialBusinessLogoUrl,
    this.onArchiveChanged,
    this.onDeletePermanent,
  });

  final String orderId;
  final bool readOnlyView;
  final bool openPaymentProof;

  /// When opening from the merchant dashboard, pass the already-loaded pedido
  /// so kitchen UI paints before the network round-trip.
  final PedidoModel? initialPedido;
  final String? initialComercioNombre;
  final String? initialBusinessLogoUrl;

  /// Optional merchant action to archive/restore without leaving the detail.
  final Future<void> Function(bool archived)? onArchiveChanged;

  /// Optional permanent delete for already-archived orders.
  final Future<void> Function()? onDeletePermanent;

  @override
  State<OrderDetailScreen> createState() => _OrderDetailScreenState();
}

typedef _PaymentProof = ({
  String url,
  String? previewUrl,
  String? downloadUrl,
  String? publicUrl,
  String? reference,
  bool isPdf,
});

class _OrderDetailScreenState extends State<OrderDetailScreen>
    with SingleTickerProviderStateMixin {
  static const Duration _rememberDeviceTtl = Duration(hours: 24);
  static const String _fallbackBusinessLogoAsset =
      'assets/branding/logotipo.png';
  static const Color _businessMarkerHeadColor = Color(0xFF8B5CF6);
  static const Color _businessMarkerStemColor = Color(0xFF9CA3AF);
  static const Color _deliveryFlagColor = Color(0xFF7C3AED);
  static const Color _deliveryFlagPoleColor = Color(0xFF94A3B8);
  static const Color _routeArcColor = Color(0xFF8B5CF6);

  late Future<_OrderViewData?> _orderFuture;
  late final AnimationController _successController;
  final TextEditingController _emailController = TextEditingController();
  bool _isUpdatingStatus = false;
  bool _showSuccessOverlay = false;
  bool _rememberDevice = false;
  bool _emailVerified = false;
  bool _checkingTrustedDevice = false;
  bool _trustRestoreRequested = false;
  bool _showTopBar = false;
  bool _isManagingDeliveryInvite = false;
  String? _pendingStatus;
  String? _overlayStatus;
  String? _verificationError;
  String? _deliveryInviteFeedback;
  String? _deliveryInviteUrl;
  bool _loadingMarkerIcons = false;
  String? _markerIconsKey;
  BitmapDescriptor? _businessMarkerIcon;
  BitmapDescriptor? _deliveryMarkerIcon;
  bool _isMapInteractionEnabled = false;
  Timer? _orderStatusSyncTimer;
  bool _isSyncingOrderStatus = false;
  String? _lastKnownStatus;
  _OrderViewData? _cachedOrderData;
  final Map<String, String> _delegatedCourierAliasCache = <String, String>{};
  bool _isLoadingComprobante = false;
  bool _isSubmittingCustomerRating = false;
  bool _secondaryEnrichmentStarted = false;
  bool _deferredVisualsReady = false;
  final ComprobanteSignedUrlSession _comprobanteSignedUrlSession =
      ComprobanteSignedUrlSession();
  Future<_PaymentProof>? _paymentProofFuture;

  @override
  void initState() {
    super.initState();
    final seed = widget.initialPedido;
    if (seed != null && !widget.readOnlyView) {
      final seedName = (widget.initialComercioNombre ?? '').trim();
      final seedLogo = (widget.initialBusinessLogoUrl ?? '').trim();
      _cachedOrderData = _OrderViewData(
        pedido: seed,
        comercioNombre: seedName.isEmpty ? 'Kosmenu' : seedName,
        businessLogoUrl: seedLogo.isEmpty ? null : seedLogo,
      );
      _lastKnownStatus = _normalizeStatusValue(seed.estado);
      _showTopBar = false;
    }
    _orderFuture = _fetchOrder();
    _successController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 700),
    );
    if (widget.openPaymentProof && !widget.readOnlyView) {
      _paymentProofFuture = _loadPaymentProof();
      return;
    }
    // The map (Maps JS + canvas marker icons) is the heaviest widget on web;
    // mount it once the kitchen content is already on screen.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      Future<void>.delayed(const Duration(milliseconds: 600), () {
        if (!mounted) return;
        setState(() => _deferredVisualsReady = true);
      });
    });
    // Avoid duplicating the heavy fetch on the same frame as the first open.
    Future<void>.delayed(const Duration(seconds: 2), () {
      if (!mounted) return;
      _startOrderStatusSync();
    });
  }

  void _startOrderStatusSync() {
    _orderStatusSyncTimer?.cancel();
    _orderStatusSyncTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      if (!mounted) return;
      unawaited(_syncOrderStatusFromServer());
    });
    unawaited(_syncOrderStatusFromServer());
  }

  Future<void> _syncOrderStatusFromServer() async {
    if (_isSyncingOrderStatus) return;

    _isSyncingOrderStatus = true;
    try {
      final latest = await _fetchOrder();
      if (!mounted || latest == null) return;

      final latestStatus = _normalizeStatusValue(latest.pedido.estado);
      final previousStatus = _lastKnownStatus;
      final previousSyncSignature = _cachedOrderData == null
          ? null
          : _orderSyncSignature(_cachedOrderData!.pedido);
      final latestSyncSignature = _orderSyncSignature(latest.pedido);

      _lastKnownStatus = latestStatus;

      if (_cachedOrderData == null ||
          previousStatus != latestStatus ||
          previousSyncSignature != latestSyncSignature) {
        setState(() {
          _cachedOrderData = latest;
        });
      }

      if (previousStatus != null &&
          previousStatus != latestStatus &&
          latestStatus == 'cancelado') {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Este pedido fue cancelado por el cliente. Ya no admite cambios de estado.',
            ),
          ),
        );
      }
    } catch (_) {
      // Silent sync fallback: UI keeps last known state.
    } finally {
      _isSyncingOrderStatus = false;
    }
  }

  String _orderSyncSignature(PedidoModel pedido) {
    final delegate = _asMap(pedido.detalles['delivery_delegate']);
    final delegateStatus = (delegate['status'] ?? '')
        .toString()
        .trim()
        .toLowerCase();
    final acceptedAt = (delegate['accepted_at'] ?? '').toString().trim();
    final arrivedAt = (delegate['arrived_at'] ?? '').toString().trim();
    final completedAt = (delegate['completed_at'] ?? '').toString().trim();
    final customerConfirmedAt = (delegate['customer_confirmed_at'] ?? '')
        .toString()
        .trim();
    final baseStatus = _normalizeStatusValue(pedido.estado);
    return [
      baseStatus,
      delegateStatus,
      acceptedAt,
      arrivedAt,
      completedAt,
      customerConfirmedAt,
    ].join('|');
  }

  @override
  void dispose() {
    _orderStatusSyncTimer?.cancel();
    _emailController.dispose();
    _successController.dispose();
    _comprobanteSignedUrlSession.clear();
    super.dispose();
  }

  Future<void> _openComprobanteViewer(PedidoModel pedido) async {
    final publicOrderId = (pedido.orderId ?? widget.orderId).trim();
    if (publicOrderId.isEmpty || !pedido.hasComprobante) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Comprobante no disponible.')),
      );
      return;
    }

    setState(() => _isLoadingComprobante = true);
    try {
      // Prefer the same public /p/{code} page sent on WhatsApp (all proofs).
      final storedPublic = pedido.comprobantePublicUrl;
      if (storedPublic != null) {
        final opened = await launchUrl(
          Uri.parse(storedPublic),
          mode: LaunchMode.externalApplication,
        );
        if (!opened && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('No se pudo abrir el comprobante.')),
          );
        }
        return;
      }

      final session = Supabase.instance.client.auth.currentSession;
      final accessToken = session?.accessToken.trim() ?? '';
      if (accessToken.isEmpty) {
        throw const PublicOrderApiException(
          message: 'Sesion expirada. Vuelve a iniciar sesion.',
          statusCode: 401,
        );
      }

      final signed = await PublicOrderApiService().fetchComprobanteSignedUrl(
        orderId: publicOrderId,
        accessToken: accessToken,
      );

      final publicUrl = signed.publicUrl?.trim() ?? '';
      if (publicUrl.isNotEmpty) {
        final opened = await launchUrl(
          Uri.parse(publicUrl),
          mode: LaunchMode.externalApplication,
        );
        if (!opened && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('No se pudo abrir el comprobante.')),
          );
        }
        return;
      }

      // Fallback for legacy orders without a short-link public page.
      _comprobanteSignedUrlSession.store(
        url: signed.url,
        previewUrl: signed.previewUrl,
        downloadUrl: signed.downloadUrl,
        expiresInSec: signed.expiresInSec,
      );

      final url = _comprobanteSignedUrlSession.url;
      if (!mounted || url == null || url.isEmpty) {
        return;
      }
      final previewUrl = _comprobanteSignedUrlSession.previewUrl;
      final downloadUrl = _comprobanteSignedUrlSession.downloadUrl ?? url;

      final ref = (pedido.comprobanteRef ?? '').toLowerCase();
      final isPdf = ref.endsWith('.pdf') || ref.contains('.pdf?');
      await showDialog<void>(
        context: context,
        builder: (dialogContext) {
          return AlertDialog(
            title: Text(
              'Comprobante',
              style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
            ),
            content: SizedBox(
              width: 280,
              child: isPdf
                  ? Text(
                      'Este comprobante es un PDF. Se abrira de forma segura en el visor del sistema.',
                      style: GoogleFonts.manrope(),
                    )
                  : Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ClipRRect(
                          borderRadius: BorderRadius.circular(14),
                          child: ColoredBox(
                            color: Colors.white,
                            child: SizedBox(
                              width: 220,
                              height: 260,
                              child: InteractiveViewer(
                                minScale: 1,
                                maxScale: 4,
                                child: SizedBox.expand(
                                  child: ComprobanteNetworkImage(
                                    previewUrl: previewUrl,
                                    fallbackUrl: url,
                                    orderIdHint: publicOrderId,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Pellizca para ampliar',
                          style: GoogleFonts.manrope(
                            color: const Color(0xFF64748B),
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
            ),
            actions: [
              TextButton(
                onPressed: () => unawaited(_shareComprobante(downloadUrl)),
                child: const Text('Compartir'),
              ),
              TextButton(
                onPressed: () => unawaited(_downloadComprobante(downloadUrl)),
                child: const Text('Descargar'),
              ),
              if (isPdf)
                TextButton(
                  onPressed: () => unawaited(_downloadComprobante(url)),
                  child: const Text('Abrir PDF'),
                ),
              TextButton(
                onPressed: () => Navigator.of(dialogContext).pop(),
                child: const Text('Cerrar'),
              ),
            ],
          );
        },
      );
    } on PublicOrderApiException catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(error.message)));
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Comprobante no disponible.')),
      );
    } finally {
      // Never persist signed URLs after the viewer closes.
      _comprobanteSignedUrlSession.clear();
      if (mounted) {
        setState(() => _isLoadingComprobante = false);
      }
    }
  }

  Future<void> _shareComprobante(String url) async {
    final trimmed = url.trim();
    if (trimmed.isEmpty) return;
    try {
      await SharePlus.instance.share(ShareParams(text: trimmed));
    } catch (_) {}
  }

  Future<void> _downloadComprobante(String url) async {
    final uri = Uri.tryParse(url.trim());
    if (uri == null || !(uri.isScheme('https') || uri.isScheme('http'))) {
      return;
    }
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No se pudo descargar el comprobante.')),
      );
    }
  }

  Future<_PaymentProof> _loadPaymentProof() async {
    final data = await _orderFuture;
    if (data == null || !data.pedido.hasComprobante) {
      throw const PublicOrderApiException(
        message: 'Comprobante no disponible.',
      );
    }
    final accessToken =
        Supabase.instance.client.auth.currentSession?.accessToken.trim() ?? '';
    if (accessToken.isEmpty) {
      throw const PublicOrderApiException(
        message:
            'Inicia sesión con la cuenta del restaurante para ver el comprobante.',
        statusCode: 401,
      );
    }
    final signed = await PublicOrderApiService().fetchComprobanteSignedUrl(
      orderId: (data.pedido.orderId ?? widget.orderId).trim(),
      accessToken: accessToken,
    );
    final reference = data.pedido.paymentReference;
    final file = (data.pedido.comprobanteRef ?? '').toLowerCase();
    return (
      url: signed.url,
      previewUrl: signed.previewUrl,
      downloadUrl: signed.downloadUrl,
      publicUrl: data.pedido.comprobantePublicUrl ?? signed.publicUrl,
      reference: reference != null && RegExp(r'^\d{4}$').hasMatch(reference)
          ? reference
          : null,
      isPdf: file.endsWith('.pdf') || file.contains('.pdf?'),
    );
  }

  Widget _buildPaymentProofScreen() {
    return Scaffold(
      backgroundColor: KitchenMockupColors.background,
      appBar: AppBar(
        backgroundColor: KitchenMockupColors.card,
        title: Text(
          'Comprobante de pago',
          style: GoogleFonts.manrope(fontSize: 18, fontWeight: FontWeight.w800),
        ),
        actions: [
          IconButton(
            tooltip: 'Recargar comprobante',
            icon: const Icon(Icons.refresh_rounded),
            onPressed: () => setState(() {
              _orderFuture = _fetchOrder();
              _paymentProofFuture = _loadPaymentProof();
            }),
          ),
        ],
      ),
      body: SafeArea(
        child: FutureBuilder<_PaymentProof>(
          future: _paymentProofFuture,
          builder: (context, snapshot) {
            if (snapshot.connectionState != ConnectionState.done) {
              return const Center(child: CircularProgressIndicator());
            }
            final proof = snapshot.data;
            if (snapshot.hasError || proof == null) {
              final error = snapshot.error;
              return Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Text(
                    error is PublicOrderApiException
                        ? error.message
                        : 'Comprobante no disponible.',
                    textAlign: TextAlign.center,
                    style: GoogleFonts.manrope(),
                  ),
                ),
              );
            }
            final publicUrl = (proof.publicUrl ?? '').trim();
            if (publicUrl.isNotEmpty) {
              return Center(
                child: Padding(
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        'Se abrirá la misma página de comprobantes que se envía por WhatsApp.',
                        textAlign: TextAlign.center,
                        style: GoogleFonts.manrope(),
                      ),
                      const SizedBox(height: 16),
                      FilledButton.icon(
                        onPressed: () => unawaited(
                          launchUrl(
                            Uri.parse(publicUrl),
                            mode: LaunchMode.externalApplication,
                          ),
                        ),
                        icon: const Icon(Icons.receipt_long_rounded),
                        label: const Text('Ver comprobante'),
                      ),
                    ],
                  ),
                ),
              );
            }
            final shareUrl = proof.downloadUrl ?? proof.url;
            return PaymentProofContent(
              reference: proof.reference,
              pedido: _cachedOrderData?.pedido,
              showZoomHint: !proof.isPdf,
              onShare: () => unawaited(_shareComprobante(shareUrl)),
              onDownload: () => unawaited(_downloadComprobante(shareUrl)),
              image: proof.isPdf
                  ? Center(
                      child: FilledButton.icon(
                        onPressed: () =>
                            unawaited(_downloadComprobante(proof.url)),
                        icon: const Icon(Icons.picture_as_pdf_outlined),
                        label: const Text('Abrir PDF'),
                      ),
                    )
                  : ComprobanteNetworkImage(
                      previewUrl: proof.previewUrl,
                      fallbackUrl: proof.url,
                      orderIdHint: widget.orderId.trim(),
                    ),
            );
          },
        ),
      ),
    );
  }

  Future<_OrderViewData?> _fetchOrder() async {
    final client = Supabase.instance.client;
    final orderId = widget.orderId.trim();
    if (orderId.isEmpty) return _cachedOrderData;

    PedidoModel? foundPedido = await _loadPedidoByPublicOrderId(orderId);

    // Fallback for legacy rows / odd encodings: narrow scan, never 200 rows.
    if (foundPedido == null) {
      final scopedComercio = (widget.initialPedido?.comercioId ?? '').trim();
      dynamic query = client.from('pedidos').select('*');
      if (scopedComercio.isNotEmpty) {
        query = query.eq('comercio_id', scopedComercio);
      } else {
        final extracted = _extractComercioId(orderId);
        if (extracted != null && extracted.isNotEmpty) {
          query = query.eq('comercio_id', extracted);
        }
      }
      final rows =
          await query.order('created_at', ascending: false).limit(40)
              as List<dynamic>;
      for (final row in rows) {
        final pedido = PedidoModel.fromMap(
          Map<String, dynamic>.from(row as Map),
        );
        if ((pedido.orderId ?? '').trim() == orderId) {
          foundPedido = pedido;
          break;
        }
      }
    }

    if (foundPedido == null) return _cachedOrderData;

    final seedName = (widget.initialComercioNombre ?? '').trim();
    final previous = _cachedOrderData;
    final critical = _OrderViewData(
      pedido: foundPedido,
      comercioNombre: (previous?.comercioNombre.trim().isNotEmpty == true
          ? previous!.comercioNombre
          : (seedName.isEmpty ? 'Kosmenu' : seedName)),
      businessLatitude: previous?.businessLatitude,
      businessLongitude: previous?.businessLongitude,
      businessLogoUrl: previous?.businessLogoUrl,
      delegatedCourierAlias: previous?.delegatedCourierAlias,
      moneda: previous?.moneda,
      history: previous?.history ?? const <_HistoryOrderViewData>[],
    );

    if (mounted) {
      _cachedOrderData = critical;
    }

    if (!_secondaryEnrichmentStarted && !widget.openPaymentProof) {
      _secondaryEnrichmentStarted = true;
      unawaited(_enrichOrderSecondary(foundPedido));
    }

    return critical;
  }

  Future<PedidoModel?> _loadPedidoByPublicOrderId(String orderId) async {
    final client = Supabase.instance.client;

    final knownId =
        (_cachedOrderData?.pedido.id ?? widget.initialPedido?.id ?? '').trim();
    if (knownId.isNotEmpty) {
      try {
        final byId = await client
            .from('pedidos')
            .select('*')
            .eq('id', knownId)
            .maybeSingle();
        if (byId != null) {
          return PedidoModel.fromMap(Map<String, dynamic>.from(byId));
        }
      } catch (_) {
        // Fall through to the order-code lookup.
      }
    }

    // JSON order codes are not indexed: scope by comercio so Postgres uses
    // the comercio_id index instead of scanning every tenant's orders.
    final scopedComercioId = widget.readOnlyView
        ? ''
        : (widget.initialPedido?.comercioId ?? SupabaseConfig.currentComercioId)
              .trim();
    final scopes = <String>[
      if (scopedComercioId.isNotEmpty) scopedComercioId,
      '',
    ];
    for (final comercioId in scopes) {
      for (final column in const <String>[
        'detalles->>order_id',
        'detalles->>codigo_orden',
      ]) {
        try {
          dynamic query = client
              .from('pedidos')
              .select('*')
              .eq(column, orderId);
          if (comercioId.isNotEmpty) {
            query = query.eq('comercio_id', comercioId);
          }
          final row = await query
              .order('created_at', ascending: false)
              .limit(1)
              .maybeSingle();
          if (row != null) {
            return PedidoModel.fromMap(Map<String, dynamic>.from(row as Map));
          }
        } catch (_) {
          // Try the next lookup.
        }
      }
    }
    return null;
  }

  Future<void> _enrichOrderSecondary(PedidoModel pedido) async {
    final client = Supabase.instance.client;
    String comercioNombre =
        (_cachedOrderData?.comercioNombre ?? widget.initialComercioNombre ?? '')
            .trim();
    if (comercioNombre.isEmpty) comercioNombre = 'Kosmenu';
    double? businessLatitude = _cachedOrderData?.businessLatitude;
    double? businessLongitude = _cachedOrderData?.businessLongitude;
    String? businessLogoUrl = _cachedOrderData?.businessLogoUrl;
    String? delegatedCourierAlias = _cachedOrderData?.delegatedCourierAlias;
    String? moneda = _cachedOrderData?.moneda;
    var history = _cachedOrderData?.history ?? const <_HistoryOrderViewData>[];
    final catalogProducts = <String, Map<String, dynamic>>{};
    final catalogCategories = <String, Map<String, dynamic>>{};

    Future<void> loadComercio() async {
      if (pedido.comercioId.isEmpty) return;
      try {
        final comercioRow = await client
            .from('comercios')
            .select('nombre,latitud,longitud,logo_url,moneda')
            .eq('id', pedido.comercioId)
            .maybeSingle();
        final comercioMap = _asMap(comercioRow);
        final nombre = comercioMap['nombre']?.toString().trim() ?? '';
        if (nombre.isNotEmpty) comercioNombre = nombre;
        businessLatitude = _toDoubleOrNull(comercioMap['latitud']);
        businessLongitude = _toDoubleOrNull(comercioMap['longitud']);
        businessLogoUrl =
            _resolveComercioLogoUrl(comercioMap) ?? businessLogoUrl;
        final loadedMoneda = comercioMap['moneda']?.toString().trim() ?? '';
        if (loadedMoneda.isNotEmpty) moneda = loadedMoneda;
      } catch (_) {
        // Keep critical payload on secondary failures.
      }
    }

    Future<void> loadCourierAlias() async {
      if (pedido.comercioId.isEmpty) return;
      final delegate = _asMap(pedido.detalles['delivery_delegate']);
      final invitedPhone = (delegate['invited_phone'] ?? '').toString().trim();
      final invitedAlias =
          (delegate['invited_alias'] ??
                  delegate['invited_name'] ??
                  delegate['invited_note'] ??
                  '')
              .toString()
              .trim();
      if (invitedAlias.isNotEmpty) {
        delegatedCourierAlias = invitedAlias;
        return;
      }
      if (invitedPhone.isEmpty) return;
      try {
        delegatedCourierAlias = await _resolveDelegatedCourierAliasByPhone(
          comercioId: pedido.comercioId,
          invitedPhone: invitedPhone,
        );
      } catch (_) {
        // Keep critical payload on secondary failures.
      }
    }

    Future<void> loadHistory() async {
      if (!widget.readOnlyView) return;
      history = await _loadCustomerHistory(
        currentOrderId: widget.orderId,
        email: pedido.clienteEmail,
        comercioId: pedido.comercioId,
      );
    }

    Future<void> loadLegacyItemCatalog() async {
      if (widget.readOnlyView) return;
      final productIds = pedido.items
          .where(
            (item) =>
                item.productId != null &&
                (!item.hasImageSnapshot || !item.hasCategorySnapshot),
          )
          .map((item) => item.productId!)
          .toSet()
          .toList(growable: false);
      if (pedido.comercioId.isEmpty || productIds.isEmpty) return;
      try {
        final rows = await client
            .from('productos')
            .select('id,imagen_url,categoria_id')
            .eq('comercio_id', pedido.comercioId)
            .inFilter('id', productIds);
        final productRows = rows as List<dynamic>;
        for (final row in productRows) {
          final product = _asMap(row);
          final id = (product['id'] ?? '').toString().trim();
          if (id.isNotEmpty) catalogProducts[id] = product;
        }

        final categoryIds = catalogProducts.values
            .map((product) => (product['categoria_id'] ?? '').toString().trim())
            .where((id) => id.isNotEmpty)
            .toSet()
            .toList(growable: false);
        if (categoryIds.isEmpty) return;
        final categoryRows = await client
            .from('categorias')
            .select('id,nombre')
            .eq('comercio_id', pedido.comercioId)
            .inFilter('id', categoryIds);
        for (final row in categoryRows as List<dynamic>) {
          final category = _asMap(row);
          final id = (category['id'] ?? '').toString().trim();
          if (id.isNotEmpty) catalogCategories[id] = category;
        }
      } catch (_) {
        // Historical orders still render their immutable stored data.
      }
    }

    await Future.wait<void>([
      loadComercio(),
      loadCourierAlias(),
      loadHistory(),
      loadLegacyItemCatalog(),
    ]);

    if (!mounted) return;
    final latestPedido = _cachedOrderData?.pedido ?? pedido;
    final enrichedItems = latestPedido.items
        .map((item) {
          final product = catalogProducts[item.productId];
          if (product == null) return item;
          final categoryId = (product['categoria_id'] ?? '').toString().trim();
          final category = catalogCategories[categoryId];
          return item.withCatalogFallback(
            imageUrl: product['imagen_url']?.toString().trim(),
            categoryName: category?['nombre']?.toString().trim(),
          );
        })
        .toList(growable: false);
    final enrichedPedido = latestPedido.copyWithItems(enrichedItems);
    setState(() {
      _cachedOrderData = _OrderViewData(
        pedido: enrichedPedido,
        comercioNombre: comercioNombre,
        businessLatitude: businessLatitude,
        businessLongitude: businessLongitude,
        businessLogoUrl: businessLogoUrl,
        delegatedCourierAlias: delegatedCourierAlias,
        moneda: moneda,
        history: history,
      );
    });
  }

  Future<List<_HistoryOrderViewData>> _loadCustomerHistory({
    required String currentOrderId,
    required String? email,
    required String comercioId,
  }) async {
    final normalizedEmail = _normalizeEmail(email);
    if (normalizedEmail.isEmpty || comercioId.trim().isEmpty) {
      return const <_HistoryOrderViewData>[];
    }
    try {
      final rows = await Supabase.instance.client
          .from('pedidos')
          .select('*')
          .eq('comercio_id', comercioId)
          .order('created_at', ascending: false)
          .limit(30);
      return _buildOrderHistory(
        rows as List<dynamic>,
        currentOrderId: currentOrderId,
        email: email,
      );
    } catch (_) {
      return const <_HistoryOrderViewData>[];
    }
  }

  Future<String> _resolveDelegatedCourierAliasByPhone({
    required String comercioId,
    required String invitedPhone,
  }) async {
    final normalizedInvited = DeliveryCourierService.normalizeDigits(
      invitedPhone,
    );
    if (comercioId.trim().isEmpty || normalizedInvited.isEmpty) {
      return '';
    }

    final cacheKey = '${comercioId.trim()}|$normalizedInvited';
    final cachedAlias = (_delegatedCourierAliasCache[cacheKey] ?? '').trim();
    if (cachedAlias.isNotEmpty) {
      return cachedAlias;
    }

    var couriers = await DeliveryCourierService.listByComercio(
      comercioId: comercioId,
      query: normalizedInvited,
      limit: 40,
    );
    if (couriers.isEmpty) {
      couriers = await DeliveryCourierService.listByComercio(
        comercioId: comercioId,
        query: '',
        limit: 120,
      );
    }
    if (couriers.isEmpty) return '';

    for (final courier in couriers) {
      final normalizedCourier = DeliveryCourierService.normalizeDigits(
        courier.normalizedPhone,
      );
      if (normalizedCourier == normalizedInvited) {
        final resolved = courier.alias.trim();
        if (resolved.isNotEmpty) {
          _delegatedCourierAliasCache[cacheKey] = resolved;
        }
        return resolved;
      }
    }

    for (final courier in couriers) {
      final normalizedCourier = DeliveryCourierService.normalizeDigits(
        courier.normalizedPhone,
      );
      if (normalizedCourier.endsWith(normalizedInvited) ||
          normalizedInvited.endsWith(normalizedCourier)) {
        final resolved = courier.alias.trim();
        if (resolved.isNotEmpty) {
          _delegatedCourierAliasCache[cacheKey] = resolved;
        }
        return resolved;
      }
    }

    return '';
  }

  List<_HistoryOrderViewData> _buildOrderHistory(
    List<dynamic> rows, {
    required String currentOrderId,
    required String? email,
  }) {
    final normalizedEmail = _normalizeEmail(email);
    if (normalizedEmail.isEmpty) {
      return const <_HistoryOrderViewData>[];
    }

    return rows
        .map(
          (row) => PedidoModel.fromMap(Map<String, dynamic>.from(row as Map)),
        )
        .where(
          (pedido) => _normalizeEmail(pedido.clienteEmail) == normalizedEmail,
        )
        .where((pedido) => (pedido.orderId ?? '').trim().isNotEmpty)
        .where((pedido) => (pedido.orderId ?? '').trim() != currentOrderId)
        .take(8)
        .map(
          (pedido) => _HistoryOrderViewData(
            orderId: (pedido.orderId ?? '').trim(),
            estado: pedido.estado?.trim().isNotEmpty == true
                ? pedido.estado!.trim()
                : 'pendiente',
            total: pedido.total ?? 0,
          ),
        )
        .toList();
  }

  String _normalizeEmail(String? value) => (value ?? '').trim().toLowerCase();

  String _maskEmail(String? email) {
    final normalized = _normalizeEmail(email);
    final parts = normalized.split('@');
    if (parts.length != 2 || parts.first.isEmpty || parts.last.isEmpty) {
      return 'correo registrado';
    }

    final localPart = parts.first;
    final visible = localPart.substring(0, localPart.length >= 2 ? 2 : 1);
    final hiddenCount = localPart.length - visible.length > 6
        ? localPart.length - visible.length
        : 6;
    return '$visible${'*' * hiddenCount}@${parts.last}';
  }

  String _trustKey(String comercioId, String email) {
    return 'order_access:${comercioId.trim()}:${_normalizeEmail(email)}';
  }

  Future<void> _restoreTrustedAccess(_OrderViewData? data) async {
    if (!widget.readOnlyView || data == null) {
      return;
    }

    final normalizedEmail = _normalizeEmail(data.pedido.clienteEmail);
    if (normalizedEmail.isEmpty) {
      if (mounted) {
        setState(() => _emailVerified = true);
      }
      return;
    }

    if (mounted) {
      setState(() => _checkingTrustedDevice = true);
    }

    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(
      _trustKey(data.pedido.comercioId, normalizedEmail),
    );
    final expiresAt = int.tryParse(raw ?? '');
    final isValid =
        expiresAt != null && expiresAt > DateTime.now().millisecondsSinceEpoch;

    if (!isValid && raw != null) {
      await prefs.remove(_trustKey(data.pedido.comercioId, normalizedEmail));
    }

    if (!mounted) {
      return;
    }

    setState(() {
      _checkingTrustedDevice = false;
      _emailVerified = isValid;
      _trustRestoreRequested = true;
    });
  }

  Future<void> _verifyCustomerEmail(_OrderViewData data) async {
    final expectedEmail = _normalizeEmail(data.pedido.clienteEmail);
    if (expectedEmail.isEmpty) {
      setState(() {
        _verificationError = null;
        _emailVerified = true;
      });
      return;
    }

    if (_normalizeEmail(_emailController.text) != expectedEmail) {
      setState(() {
        _verificationError = 'El correo no coincide con este pedido.';
      });
      return;
    }

    if (_rememberDevice) {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(
        _trustKey(data.pedido.comercioId, expectedEmail),
        (DateTime.now().millisecondsSinceEpoch +
                _rememberDeviceTtl.inMilliseconds)
            .toString(),
      );
    }

    if (!mounted) {
      return;
    }

    setState(() {
      _verificationError = null;
      _emailVerified = true;
    });
  }

  Future<void> _updateOrderStatus(String nextStatus) async {
    if (_isUpdatingStatus) return;

    final normalizedStatus = _normalizeStatusValue(nextStatus);

    final latest = await _fetchOrder();
    if (!mounted) return;

    if (latest == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('No se encontro el pedido para actualizar.'),
        ),
      );
      return;
    }

    final latestStatus = _normalizeStatusValue(latest.pedido.estado);
    if (latest.pedido.isWhatsappManual) {
      setState(() => _cachedOrderData = latest);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Este pedido se gestiona directamente por WhatsApp. Solo permite consulta.',
          ),
        ),
      );
      return;
    }
    _lastKnownStatus = latestStatus;

    if (latestStatus == 'cancelado') {
      setState(() {
        _cachedOrderData = latest;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Este pedido ya fue cancelado por el cliente y no se puede actualizar.',
          ),
        ),
      );
      return;
    }

    setState(() {
      _isUpdatingStatus = true;
      _pendingStatus = normalizedStatus;
    });

    try {
      var updatedRows = await Supabase.instance.client
          .from('pedidos')
          .update({'estado': normalizedStatus})
          .contains('detalles', {'order_id': widget.orderId})
          .neq('estado', 'cancelado')
          .select('*')
          .limit(1);

      if ((updatedRows as List).isEmpty) {
        updatedRows = await Supabase.instance.client
            .from('pedidos')
            .update({'estado': normalizedStatus})
            .contains('detalles', {'codigo_orden': widget.orderId})
            .neq('estado', 'cancelado')
            .select('*')
            .limit(1);
      }

      if (!mounted) return;

      if ((updatedRows as List).isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'No se pudo actualizar el pedido (puede haber sido cancelado).',
            ),
          ),
        );
        return;
      }

      final refreshed = await _fetchOrder();
      if (!mounted) return;

      setState(() {
        _cachedOrderData = refreshed;
        _overlayStatus = normalizedStatus;
      });

      await _playSuccessOverlay();

      final updatedOrder = _cachedOrderData?.pedido;
      if (updatedOrder != null) {
        await _openCustomerWhatsapp(
          updatedOrder.clientePhone ?? '',
          _cachedOrderData?.comercioNombre ?? 'el comercio',
          message: _buildStatusWhatsappMessage(
            status: normalizedStatus,
            trackingUrl: (updatedOrder.detalles['tracking_url'] ?? '')
                .toString(),
          ),
        );
      }

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Pedido marcado como ${_statusLabel(normalizedStatus).toLowerCase()}.',
          ),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Error al actualizar pedido: $error')),
      );
    } finally {
      if (mounted) {
        setState(() {
          _isUpdatingStatus = false;
          _pendingStatus = null;
        });
      }
    }
  }

  Future<bool> _confirmCancelOrder() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Cancelar pedido'),
          content: const Text(
            'Esta accion cancelara el pedido y no se puede deshacer. Deseas continuar?',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('Volver'),
            ),
            ElevatedButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFFE11D48),
                foregroundColor: Colors.white,
              ),
              child: const Text('Si, cancelar'),
            ),
          ],
        );
      },
    );

    return confirmed ?? false;
  }

  Future<void> _playSuccessOverlay() async {
    setState(() => _showSuccessOverlay = true);
    await _successController.forward(from: 0);
    await Future<void>.delayed(const Duration(milliseconds: 900));
    if (!mounted) return;
    setState(() => _showSuccessOverlay = false);
    _successController.reset();
  }

  String _buildStatusWhatsappMessage({
    required String status,
    required String trackingUrl,
  }) {
    final resolvedTrackingUrl = AppLinks.merchantOrderShareUrl(
      orderId: widget.orderId,
      trackingUrl: trackingUrl,
    );
    final isPickup = _cachedOrderData?.pedido.deliveryMode != 'delivery';
    final statusContent = switch (status) {
      'confirmado' => (
        emoji: '👨‍🍳',
        title: 'PEDIDO RECIBIDO',
        body: '✅ Tu pedido fue recibido. En breve empezaremos a prepararlo.',
        label: 'Recibido',
      ),
      'en_camino' => (
        emoji: '🛵',
        title: 'PEDIDO EN CAMINO',
        body: '🚚 ¡Tu pedido ya salió y va rumbo a ti!',
        label: 'En camino',
      ),
      'entregado' when isPickup => (
        emoji: '📦',
        title: 'PEDIDO LISTO',
        body: '✅ Tu pedido está listo para retirar.',
        label: 'Listo para retirar',
      ),
      'entregado' => (
        emoji: '🎉',
        title: 'PEDIDO ENTREGADO',
        body:
            '✅ ¡Tu pedido fue entregado correctamente!\n\n🙏 Gracias por elegirnos. Esperamos verte pronto.',
        label: 'Entregado',
      ),
      'cancelado' => (
        emoji: '🚫',
        title: 'PEDIDO CANCELADO',
        body: '❌ Tu pedido fue cancelado.',
        label: 'Cancelado',
      ),
      _ => (
        emoji: '🆕',
        title: 'NUEVO PEDIDO',
        body: 'Tu pedido fue recibido.',
        label: 'Pendiente',
      ),
    };
    final lines = <String>[
      '${statusContent.emoji} *${statusContent.title} #${widget.orderId}*',
      '',
      statusContent.body,
      '',
      '📦 Estado: *${statusContent.label}*',
    ];
    if (resolvedTrackingUrl.isNotEmpty) {
      lines.addAll(['', '🔗 Ver pedido:', resolvedTrackingUrl]);
    }
    return lines.join('\n');
  }

  Future<void> _openCustomerWhatsapp(
    String phone,
    String comercioNombre, {
    String? message,
  }) async {
    final digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('El pedido no tiene un WhatsApp valido.')),
      );
      return;
    }
    final text =
        message ??
        'Hola, te escribimos desde $comercioNombre por tu pedido ${widget.orderId}.';
    final launched = await openWhatsAppChat(digits, text: text);

    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No se pudo abrir WhatsApp.')),
      );
    }
  }

  Future<void> _openCustomerCall(String phone) async {
    final digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('El pedido no tiene un telefono valido.')),
      );
      return;
    }

    final uri = Uri.parse('tel:$digits');
    final launched = await launchUrl(uri);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No se pudo abrir la llamada.')),
      );
    }
  }

  Future<void> _openCustomerEmail(String email, String comercioNombre) async {
    final normalizedEmail = email.trim();
    if (normalizedEmail.isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('El pedido no tiene correo registrado.')),
      );
      return;
    }

    final subject = Uri.encodeComponent('Consulta de pedido ${widget.orderId}');
    final body = Uri.encodeComponent(
      'Hola, te escribimos desde $comercioNombre por tu pedido ${widget.orderId}.',
    );
    final uri = Uri.parse(
      'mailto:$normalizedEmail?subject=$subject&body=$body',
    );

    final launched = await launchUrl(uri);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No se pudo abrir la app de correo.')),
      );
    }
  }

  String _deliveryDelegateStatusLabel(String? status) {
    switch ((status ?? '').trim().toLowerCase()) {
      case 'pending':
        return 'Pedido delegado: esperando aceptacion';
      case 'accepted':
        return 'Repartidor acepto delivery';
      case 'arrived':
        return 'Repartidor reporto llegada. En espera de confirmacion del cliente';
      case 'completed':
        return 'Entrega confirmada por cliente';
      case 'revoked':
        return 'Delegacion revocada';
      case 'expired':
        return 'Delegacion expirada';
      default:
        return '';
    }
  }

  String _formatDateTimeShort(String? value) {
    if (value == null || value.trim().isEmpty) return '';
    final parsed = DateTime.tryParse(value.trim());
    if (parsed == null) return '';
    final local = parsed.toLocal();
    final day = local.day.toString().padLeft(2, '0');
    final month = local.month.toString().padLeft(2, '0');
    final hour = local.hour.toString().padLeft(2, '0');
    final minute = local.minute.toString().padLeft(2, '0');
    return '$day/$month $hour:$minute';
  }

  Future<String?> _promptDeliveryExecutionMode() async {
    return showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (dialogContext) => const _DeliveryExecutionModeSheet(),
    );
  }

  Future<void> _handleOrderStatusAction({
    required _OrderStatusAction action,
    required bool isDeliveryOrder,
    required bool hasActiveDelegation,
    required String comercioNombre,
    required String comercioId,
    required String initialDelegatePhone,
  }) async {
    final latestPedido = _cachedOrderData?.pedido;
    if (_normalizeStatusValue(latestPedido?.estado) == 'cancelado') {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text(
              'Este pedido fue cancelado. Ya no puedes realizar acciones.',
            ),
          ),
        );
      }
      return;
    }

    if (action.status == 'cancelado') {
      final confirmed = await _confirmCancelOrder();
      if (!confirmed || !mounted) {
        return;
      }
    }

    if (action.status == 'en_camino' && !hasActiveDelegation) {
      final mode = await _promptDeliveryExecutionMode();
      if (!mounted || mode == null) {
        return;
      }

      if (mode == 'delegate') {
        await _generateAndSendDeliveryInviteWhatsapp(
          comercioId: comercioId,
          comercioNombre: comercioNombre,
          initialPhone: initialDelegatePhone.isEmpty
              ? null
              : initialDelegatePhone,
        );
        return;
      }
    }

    await _updateOrderStatus(action.status);
  }

  Future<({String token, String url})?> _createDeliveryInviteLink({
    String? invitedPhone,
    String? invitedAlias,
  }) async {
    if (_cachedOrderData?.pedido.isWhatsappManual == true) return null;
    final response = await Supabase.instance.client.rpc(
      'create_delivery_invitation',
      params: {
        'p_order_id': widget.orderId,
        'p_expires_in_minutes': 180,
        'p_phone': invitedPhone,
        'p_note': invitedAlias,
      },
    );

    if (response is! List || response.isEmpty) {
      return null;
    }

    final row = Map<String, dynamic>.from(response.first as Map);
    final token = (row['token'] ?? '').toString().trim();
    if (token.isEmpty) {
      return null;
    }

    return (token: token, url: AppLinks.deliveryInviteByToken(token));
  }

  Future<bool> _ensureDeliveryModeForInvitation() async {
    final current = _cachedOrderData?.pedido;
    if (current == null || current.isWhatsappManual) return false;
    if ((current.deliveryMode ?? '').trim().toLowerCase() == 'delivery') {
      return true;
    }

    final detalles = Map<String, dynamic>.from(current.detalles);
    final rawDelivery = detalles['delivery'];
    final delivery = rawDelivery is Map
        ? Map<String, dynamic>.from(rawDelivery)
        : <String, dynamic>{};
    delivery['mode'] = 'delivery';
    detalles['delivery'] = delivery;

    try {
      await Supabase.instance.client
          .from('pedidos')
          .update({'detalles': detalles})
          .eq('id', current.id);
      final refreshed = await _fetchOrder();
      if (!mounted) return false;
      if (refreshed != null) {
        setState(() => _cachedOrderData = refreshed);
      }
      return true;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text(
              'No se pudo preparar el pedido para el repartidor: $error',
            ),
          ),
        );
      }
      return false;
    }
  }

  Future<void> _generateAndSendDeliveryInviteWhatsapp({
    required String comercioId,
    required String comercioNombre,
    String? initialPhone,
  }) async {
    if (_isManagingDeliveryInvite) return;

    final selection = await showModalBottomSheet<DeliveryCourierSelection>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: Colors.transparent,
      builder: (_) => AssignCourierSheet(
        comercioId: comercioId,
        initialQuery: initialPhone ?? '',
      ),
    );
    if (!mounted || selection == null) return;

    final waDigits = DeliveryCourierService.normalizeDigits(
      selection.normalizedPhone,
    );
    if (waDigits.isEmpty || waDigits.length < 10) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('Ingresa un WhatsApp valido para compartir el enlace.'),
        ),
      );
      return;
    }
    setState(() {
      _isManagingDeliveryInvite = true;
      _deliveryInviteFeedback = null;
      _deliveryInviteUrl = null;
    });

    try {
      final prepared = await _ensureDeliveryModeForInvitation();
      if (!prepared || !mounted) {
        return;
      }

      final invite = await _createDeliveryInviteLink(
        invitedPhone: waDigits,
        invitedAlias: selection.alias,
      );
      if (invite == null || invite.url.trim().isEmpty) {
        throw Exception('No fue posible generar un enlace valido.');
      }

      if (!mounted) return;
      setState(() => _deliveryInviteUrl = invite.url);

      final directWhatsappUrl =
          await DeliveryInviteLinkService.createDirectWhatsappUrl(
            orderId: widget.orderId,
            token: invite.token,
            courierAlias: selection.alias,
          );
      final whatsappUrl =
          directWhatsappUrl ?? buildWhatsAppHref(waDigits, text: invite.url);
      final opened = await openWhatsAppHref(whatsappUrl);
      if (!opened) {
        throw Exception('No se pudo abrir WhatsApp.');
      }

      if (!mounted) return;
      final refreshed = await _fetchOrder();
      if (!mounted) return;

      setState(() {
        _cachedOrderData = refreshed ?? _cachedOrderData;
        _deliveryInviteFeedback =
            'WhatsApp esta abierto. Presiona Enviar para compartir la invitacion.';
      });

      if (selection.courierId != null && selection.courierId!.isNotEmpty) {
        await DeliveryCourierService.touchLastUsed(selection.courierId!);
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _deliveryInviteFeedback = 'No se pudo enviar por WhatsApp.';
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('Error enviando enlace por WhatsApp: $error'),
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _isManagingDeliveryInvite = false);
      }
    }
  }

  Future<void> _copyDeliveryInviteUrl() async {
    final url = (_deliveryInviteUrl ?? '').trim();
    if (url.isEmpty) return;

    await Clipboard.setData(ClipboardData(text: url));
    if (!mounted) return;

    setState(() {
      _deliveryInviteFeedback =
          'Enlace copiado. Ya puedes compartirlo con el repartidor.';
    });
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text('Enlace de invitacion copiado.'),
      ),
    );
  }

  Future<bool> _confirmDeliveryInviteDialog({
    required String title,
    required String body,
    required String confirmLabel,
  }) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return AlertDialog(
          title: Text(title),
          content: Text(body),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('Cancelar'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: Text(confirmLabel),
            ),
          ],
        );
      },
    );
    return confirmed == true;
  }

  Future<bool> _revokeDeliveryInvite({bool confirm = true}) async {
    if (_isManagingDeliveryInvite) return false;

    if (confirm) {
      final confirmed = await _confirmDeliveryInviteDialog(
        title: 'Revocar invitación',
        body:
            'Esta acción invalida el enlace actual. El repartidor ya no podrá gestionar este pedido y tú volverás a controlarlo.',
        confirmLabel: 'Revocar',
      );
      if (!confirmed || !mounted) return false;
    }

    setState(() {
      _isManagingDeliveryInvite = true;
      _deliveryInviteFeedback = null;
    });

    try {
      await Supabase.instance.client.rpc(
        'revoke_delivery_invitation',
        params: {'p_order_id': widget.orderId},
      );

      final refreshed = await _fetchOrder();
      if (!mounted) return false;

      setState(() {
        _cachedOrderData = refreshed ?? _cachedOrderData;
        _deliveryInviteFeedback = 'Invitación revocada.';
        _deliveryInviteUrl = null;
      });
      return true;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text('No se pudo revocar el enlace: $error'),
          ),
        );
      }
      return false;
    } finally {
      if (mounted) {
        setState(() => _isManagingDeliveryInvite = false);
      }
    }
  }

  Future<void> _reinviteCourier({
    required String comercioId,
    required String comercioNombre,
    String? initialPhone,
  }) async {
    if (_isManagingDeliveryInvite) return;

    final confirmed = await _confirmDeliveryInviteDialog(
      title: 'Invitar a otro repartidor',
      body:
          'Se revocará la invitación actual. Después podrás elegir otro repartidor y enviarle el enlace.',
      confirmLabel: 'Continuar',
    );
    if (!confirmed || !mounted) return;

    final revoked = await _revokeDeliveryInvite(confirm: false);
    if (!revoked || !mounted) return;

    await _generateAndSendDeliveryInviteWhatsapp(
      comercioId: comercioId,
      comercioNombre: comercioNombre,
      initialPhone: (initialPhone ?? '').trim().isEmpty ? null : initialPhone,
    );
  }

  Future<void> _takeOverDeliveryManually({
    required String currentStatus,
  }) async {
    if (_isManagingDeliveryInvite) return;

    final confirmed = await _confirmDeliveryInviteDialog(
      title: 'Hacer el delivery manualmente',
      body:
          'Se revocará la invitación del repartidor. A partir de ahora tú marcarás en camino y entregado.',
      confirmLabel: 'Continuar yo',
    );
    if (!confirmed || !mounted) return;

    final revoked = await _revokeDeliveryInvite(confirm: false);
    if (!revoked || !mounted) return;

    final status = _normalizeStatusValue(currentStatus);
    if (status == 'confirmado' || status == 'pendiente') {
      await _updateOrderStatus('en_camino');
    }
  }

  String _normalizeStatusValue(String? estado) {
    return OrderManagerService.normalizedRawStatus(estado);
  }

  Future<void> _showCustomerRatingDialog(PedidoModel pedido) async {
    var selectedRating = 5;
    final rating = await showDialog<int>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, setDialogState) => AlertDialog(
          title: Text(
            'Califica al cliente',
            style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '¿Cómo fue tu experiencia con ${pedido.nombreCliente?.trim().isNotEmpty == true ? pedido.nombreCliente!.trim() : 'este cliente'}?',
                textAlign: TextAlign.center,
                style: GoogleFonts.manrope(fontWeight: FontWeight.w600),
              ),
              const SizedBox(height: 16),
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: List.generate(5, (index) {
                  final value = index + 1;
                  return IconButton(
                    tooltip: '$value ${value == 1 ? 'estrella' : 'estrellas'}',
                    onPressed: () =>
                        setDialogState(() => selectedRating = value),
                    icon: Icon(
                      value <= selectedRating
                          ? Icons.star_rounded
                          : Icons.star_outline_rounded,
                      color: const Color(0xFFF59E0B),
                      size: 34,
                    ),
                  );
                }),
              ),
              Text(
                '$selectedRating de 5 estrellas',
                style: GoogleFonts.manrope(
                  color: Theme.of(context).colorScheme.onSurfaceVariant,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('Ahora no'),
            ),
            FilledButton.icon(
              onPressed: () => Navigator.of(dialogContext).pop(selectedRating),
              icon: const Icon(Icons.star_rounded, size: 18),
              label: const Text('Enviar calificación'),
            ),
          ],
        ),
      ),
    );

    if (rating == null || !mounted) return;
    setState(() => _isSubmittingCustomerRating = true);
    try {
      await OrderRatingService.rateCustomer(
        orderId: (pedido.orderId ?? widget.orderId).trim(),
        rating: rating,
      );
      final refreshed = await _fetchOrder();
      if (!mounted) return;
      setState(() => _cachedOrderData = refreshed ?? _cachedOrderData);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Calificación guardada. Gracias.')),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('No se pudo guardar la calificación: $error'),
        ),
      );
    } finally {
      if (mounted) setState(() => _isSubmittingCustomerRating = false);
    }
  }

  List<_OrderStatusAction> _buildStatusActions({
    required bool isDelivery,
    required String currentStatus,
  }) {
    switch (currentStatus) {
      case 'pendiente':
        return const <_OrderStatusAction>[
          _OrderStatusAction(
            status: 'confirmado',
            label: 'Aceptar pedido',
            icon: Icons.thumb_up_alt_outlined,
            color: Color(0xFF2563EB),
          ),
          _OrderStatusAction(
            status: 'cancelado',
            label: 'Cancelar pedido',
            icon: Icons.cancel_rounded,
            color: Color(0xFFE11D48),
          ),
        ];
      case 'confirmado':
      case 'preparando':
        return const <_OrderStatusAction>[
          _OrderStatusAction(
            status: 'en_camino',
            label: 'Marcar en camino',
            icon: Icons.delivery_dining_rounded,
            color: Color(0xFF0EA5E9),
          ),
          _OrderStatusAction(
            status: 'cancelado',
            label: 'Cancelar pedido',
            icon: Icons.cancel_rounded,
            color: Color(0xFFE11D48),
          ),
        ];
      case 'en_camino':
        return const <_OrderStatusAction>[
          _OrderStatusAction(
            status: 'entregado',
            label: 'Marcar entregado',
            icon: Icons.check_circle_rounded,
            color: Color(0xFF16A34A),
          ),
          _OrderStatusAction(
            status: 'cancelado',
            label: 'Cancelar pedido',
            icon: Icons.cancel_rounded,
            color: Color(0xFFE11D48),
          ),
        ];
      case 'entregado':
      case 'cancelado':
        return const <_OrderStatusAction>[];
      default:
        return const <_OrderStatusAction>[
          _OrderStatusAction(
            status: 'confirmado',
            label: 'Aceptar pedido',
            icon: Icons.thumb_up_alt_outlined,
            color: Color(0xFF2563EB),
          ),
          _OrderStatusAction(
            status: 'cancelado',
            label: 'Cancelar pedido',
            icon: Icons.cancel_rounded,
            color: Color(0xFFE11D48),
          ),
        ];
    }
  }

  String? _extractComercioId(String orderId) {
    final match = RegExp(r'^(.*)-(\d{10,})$').firstMatch(orderId);
    return match?.group(1);
  }

  Map<String, dynamic> _asMap(dynamic value) {
    if (value is Map<String, dynamic>) return value;
    if (value is Map) return Map<String, dynamic>.from(value);
    return <String, dynamic>{};
  }

  String? _resolveComercioLogoUrl(Map<String, dynamic> comercioMap) {
    const logoKeys = <String>[
      'logo_url',
      'logo',
      'imagen_logo',
      'brand_logo_url',
    ];

    for (final key in logoKeys) {
      final value = comercioMap[key]?.toString().trim();
      if (value != null && value.isNotEmpty) {
        return value;
      }
    }

    return null;
  }

  double? _toDoubleOrNull(dynamic value) {
    if (value is num) return value.toDouble();
    final raw = value?.toString().trim() ?? '';
    if (raw.isEmpty) return null;
    return double.tryParse(raw.replaceAll(',', '.'));
  }

  LatLng _midpoint(LatLng a, LatLng b) {
    return LatLng(
      (a.latitude + b.latitude) / 2,
      (a.longitude + b.longitude) / 2,
    );
  }

  LatLngBounds _buildBounds(List<LatLng> points) {
    var minLat = points.first.latitude;
    var maxLat = points.first.latitude;
    var minLng = points.first.longitude;
    var maxLng = points.first.longitude;

    for (final point in points.skip(1)) {
      if (point.latitude < minLat) minLat = point.latitude;
      if (point.latitude > maxLat) maxLat = point.latitude;
      if (point.longitude < minLng) minLng = point.longitude;
      if (point.longitude > maxLng) maxLng = point.longitude;
    }

    final latPadding = (maxLat - minLat).abs() < 0.0008 ? 0.0012 : 0.0;
    final lngPadding = (maxLng - minLng).abs() < 0.0008 ? 0.0012 : 0.0;

    return LatLngBounds(
      southwest: LatLng(minLat - latPadding, minLng - lngPadding),
      northeast: LatLng(maxLat + latPadding, maxLng + lngPadding),
    );
  }

  List<LatLng> _generateArcPath({
    required LatLng origin,
    required LatLng destination,
    int pointCount = 100,
    double lateralOffset = 0.02,
  }) {
    if (pointCount < 2) {
      return <LatLng>[origin, destination];
    }

    final control = _buildPerpendicularArcControlPoint(
      origin: origin,
      destination: destination,
      lateralOffset: lateralOffset,
    );

    final points = <LatLng>[];
    for (var i = 0; i < pointCount; i++) {
      final t = i / (pointCount - 1);
      final oneMinusT = 1 - t;
      final lat =
          (oneMinusT * oneMinusT * origin.latitude) +
          (2 * oneMinusT * t * control.latitude) +
          (t * t * destination.latitude);
      final lng =
          (oneMinusT * oneMinusT * origin.longitude) +
          (2 * oneMinusT * t * control.longitude) +
          (t * t * destination.longitude);
      points.add(LatLng(lat, lng));
    }

    return points;
  }

  LatLng _buildPerpendicularArcControlPoint({
    required LatLng origin,
    required LatLng destination,
    double lateralOffset = 0.02,
  }) {
    final mid = _midpoint(origin, destination);
    final deltaLng = destination.longitude - origin.longitude;
    final deltaLat = destination.latitude - origin.latitude;
    final length = math.sqrt((deltaLng * deltaLng) + (deltaLat * deltaLat));

    if (length == 0) {
      return mid;
    }

    final unitPerpLat = deltaLng / length;
    final unitPerpLng = -deltaLat / length;

    return LatLng(
      mid.latitude + (unitPerpLat * lateralOffset),
      mid.longitude + (unitPerpLng * lateralOffset),
    );
  }

  Future<void> _openExternalGoogleMapsNavigation({
    LatLng? origin,
    required LatLng destination,
  }) async {
    final dest = '${destination.latitude},${destination.longitude}';
    final Uri uri;
    if (origin != null) {
      uri = Uri.parse(
        'https://www.google.com/maps/dir/?api=1'
        '&origin=${origin.latitude},${origin.longitude}'
        '&destination=$dest'
        '&travelmode=driving',
      );
    } else {
      uri = Uri.parse('https://www.google.com/maps/search/?api=1&query=$dest');
    }

    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No se pudo abrir Google Maps.')),
      );
    }
  }

  String _orderCurrency(PedidoModel pedido, {String? fallback}) {
    if (!widget.readOnlyView) {
      return pedido.currencyForDisplay(fallback: fallback);
    }
    final base = (pedido.detalles['moneda_base'] ?? '').toString().trim();
    if (base.isNotEmpty) return base.toUpperCase();
    final shop = (fallback ?? '').trim();
    if (shop.isNotEmpty) return shop.toUpperCase();
    return pedido.checkoutCurrencySnapshot ?? 'COP';
  }

  double _displayTotal(PedidoModel pedido, String currency) {
    return widget.readOnlyView
        ? pedido.total ?? 0
        : pedido.totalForDisplay(currency);
  }

  String _formatAmount(double value, [String? currency]) {
    final code = (currency ?? 'COP').trim().toUpperCase();
    final normalized = code.isEmpty || code == 'SIN MONEDA' ? 'COP' : code;
    final digits = normalized == 'COP' ? 0 : 2;
    final format = NumberFormat.decimalPattern('es_CO')
      ..minimumFractionDigits = digits
      ..maximumFractionDigits = digits;
    return '${format.format(value)} $normalized';
  }

  double _deliveryCostOf(PedidoModel pedido, {String? currency}) {
    return pedido.deliveryForDisplay(currency ?? _orderCurrency(pedido));
  }

  double _packagingCostOf(PedidoModel pedido, {String? currency}) {
    return pedido.packagingForDisplay(currency ?? _orderCurrency(pedido));
  }

  double _subtotalOf(PedidoModel pedido, double total, {String? currency}) {
    return pedido.subtotalForDisplay(currency ?? _orderCurrency(pedido), total);
  }

  double _itemTotalForDisplay(
    PedidoItemModel item,
    PedidoModel pedido,
    String currency,
  ) {
    return pedido.itemTotalForDisplay(item, currency);
  }

  String _statusLabel(String? estado) {
    switch (_normalizeStatusValue(estado)) {
      case 'confirmado':
        return 'Pedido recibido';
      case 'preparando':
        return 'Preparando';
      case 'en_camino':
        return 'En camino';
      case 'entregado':
        return 'Entregado';
      case 'cancelado':
        return 'Cancelado';
      default:
        return 'Pendiente';
    }
  }

  String _deliveryModeLabel(String? mode) {
    switch ((mode ?? '').trim().toLowerCase()) {
      case 'delivery':
        return 'Delivery';
      case 'pickup':
        return 'Retiro en tienda';
      default:
        return 'Sin especificar';
    }
  }

  String _paymentMethodHint(String? method) {
    final normalized = (method ?? '').trim().toLowerCase();
    if (normalized.contains('pago movil')) {
      return 'Recibido por Pago Movil. Verifica referencia y banco antes de marcar entregado.';
    }
    if (normalized.contains('zelle')) {
      return 'Pago por Zelle. Confirma titular/memo y monto en USD.';
    }
    if (normalized.contains('efectivo')) {
      return 'Pago en efectivo al entregar o retirar. Confirma vuelto si aplica.';
    }
    if ((method ?? '').trim().isEmpty) {
      return 'El cliente no especifico metodo de pago en el checkout.';
    }
    return 'Metodo de pago seleccionado por el cliente.';
  }

  Future<void> _prepareMarkerIconsIfNeeded({String? businessLogoUrl}) async {
    final normalizedLogoUrl = (businessLogoUrl ?? '').trim();
    final key = normalizedLogoUrl;

    if (_markerIconsKey == key &&
        _businessMarkerIcon != null &&
        _deliveryMarkerIcon != null) {
      return;
    }

    if (_loadingMarkerIcons && _markerIconsKey == key) {
      return;
    }

    _loadingMarkerIcons = true;
    _markerIconsKey = key;

    try {
      final businessIcon = await _buildBusinessMarkerIcon(
        businessLogoUrl: normalizedLogoUrl,
      );
      final deliveryIcon = await _buildDeliveryMarkerIcon();

      if (!mounted || _markerIconsKey != key) {
        return;
      }

      setState(() {
        _businessMarkerIcon = businessIcon;
        _deliveryMarkerIcon = deliveryIcon;
      });
    } catch (_) {
      // If custom generation fails, map falls back to default marker hues.
    } finally {
      if (_markerIconsKey == key) {
        _loadingMarkerIcons = false;
      }
    }
  }

  Future<BitmapDescriptor> _buildBusinessMarkerIcon({
    required String businessLogoUrl,
  }) async {
    final logoBytes = await _resolveBusinessLogoBytes(businessLogoUrl);
    if (logoBytes == null) {
      return BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueOrange);
    }

    final logo = await _decodeUiImage(logoBytes, size: 116);
    if (logo == null) {
      return BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueOrange);
    }

    return _buildPinMarkerIcon(
      headColor: _businessMarkerHeadColor,
      stemColor: _businessMarkerStemColor,
      logo: logo,
    );
  }

  Future<BitmapDescriptor> _buildDeliveryMarkerIcon() async {
    return _buildFlagMarkerIcon(
      flagColor: _deliveryFlagColor,
      poleColor: _deliveryFlagPoleColor,
    );
  }

  Future<BitmapDescriptor> _buildPinMarkerIcon({
    required Color headColor,
    required Color stemColor,
    ui.Image? logo,
    IconData? iconData,
    Color iconColor = Colors.black,
  }) async {
    const double width = 64;
    const double height = 82;
    const Offset center = Offset(width / 2, 22);
    const double headRadius = 16;
    const double borderWidth = 2;
    const double stemWidth = 4;
    const double stemTop = 38;
    const double stemBottom = 70;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);

    final shadowPaint = Paint()
      ..color = Colors.black.withValues(alpha: 0.14)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4);
    canvas.drawOval(
      Rect.fromCenter(
        center: const Offset(width / 2, 76),
        width: 14,
        height: 5,
      ),
      shadowPaint,
    );

    final stemPaint = Paint()..color = stemColor;
    final stemBorderPaint = Paint()
      ..color = stemColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = borderWidth;
    final headPaint = Paint()..color = headColor;
    final headBorderPaint = Paint()
      ..color = headColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = borderWidth;

    final stemRect = RRect.fromRectAndRadius(
      Rect.fromLTWH(
        center.dx - (stemWidth / 2),
        stemTop,
        stemWidth,
        stemBottom - stemTop,
      ),
      const Radius.circular(3),
    );
    canvas.drawRRect(stemRect, stemPaint);
    canvas.drawRRect(stemRect, stemBorderPaint);

    canvas.drawCircle(center, headRadius, headPaint);
    canvas.drawCircle(center, headRadius, headBorderPaint);

    final contentRect = Rect.fromCircle(center: center, radius: 12);
    final clipPath = Path()..addOval(contentRect);
    canvas.save();
    canvas.clipPath(clipPath);
    if (logo != null) {
      paintImage(
        canvas: canvas,
        rect: contentRect,
        image: logo,
        fit: BoxFit.cover,
        filterQuality: FilterQuality.high,
      );
    } else {
      canvas.drawCircle(center, 13.5, Paint()..color = headColor);
    }
    canvas.restore();

    if (iconData != null) {
      final textPainter = TextPainter(
        textDirection: TextDirection.ltr,
        text: TextSpan(
          text: String.fromCharCode(iconData.codePoint),
          style: TextStyle(
            fontSize: 15,
            color: iconColor,
            fontFamily: iconData.fontFamily,
            package: iconData.fontPackage,
          ),
        ),
      )..layout();

      final offset = Offset(
        center.dx - (textPainter.width / 2),
        center.dy - (textPainter.height / 2),
      );
      textPainter.paint(canvas, offset);
    }

    final image = await recorder.endRecording().toImage(
      width.toInt(),
      height.toInt(),
    );
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    return BitmapDescriptor.bytes(bytes!.buffer.asUint8List());
  }

  Future<BitmapDescriptor> _buildFlagMarkerIcon({
    required Color flagColor,
    required Color poleColor,
  }) async {
    const double width = 52;
    const double height = 72;
    const double poleWidth = 4;
    const double poleTop = 14;
    const double poleBottom = 62;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);

    final shadowPaint = Paint()
      ..color = Colors.black.withValues(alpha: 0.12)
      ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 3);
    canvas.drawOval(
      Rect.fromCenter(
        center: const Offset(width / 2, 67),
        width: 12,
        height: 4,
      ),
      shadowPaint,
    );

    final poleRect = RRect.fromRectAndRadius(
      Rect.fromLTWH(
        (width / 2) - (poleWidth / 2),
        poleTop,
        poleWidth,
        poleBottom - poleTop,
      ),
      const Radius.circular(2),
    );
    final polePaint = Paint()..color = poleColor;
    canvas.drawRRect(poleRect, polePaint);

    final flagPath = Path()
      ..moveTo((width / 2) + 1, 16)
      ..quadraticBezierTo(34, 13, 42, 18)
      ..quadraticBezierTo(37, 24, 42, 30)
      ..quadraticBezierTo(32, 26, (width / 2) + 1, 30)
      ..close();
    final flagPaint = Paint()..color = flagColor;
    canvas.drawPath(flagPath, flagPaint);

    final image = await recorder.endRecording().toImage(
      width.toInt(),
      height.toInt(),
    );
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    return BitmapDescriptor.bytes(bytes!.buffer.asUint8List());
  }

  Future<ui.Image?> _decodeUiImage(Uint8List bytes, {int size = 116}) async {
    try {
      final codec = await ui.instantiateImageCodec(
        bytes,
        targetWidth: size,
        targetHeight: size,
      );
      final frame = await codec.getNextFrame();
      return frame.image;
    } catch (_) {
      return null;
    }
  }

  Future<Uint8List?> _resolveBusinessLogoBytes(String businessLogoUrl) async {
    if (businessLogoUrl.isNotEmpty) {
      final downloaded = await _downloadBytes(businessLogoUrl);
      if (downloaded != null && downloaded.isNotEmpty) {
        return downloaded;
      }
    }

    try {
      final data = await rootBundle.load(_fallbackBusinessLogoAsset);
      return data.buffer.asUint8List();
    } catch (_) {
      return null;
    }
  }

  Future<Uint8List?> _downloadBytes(String url) async {
    try {
      final uri = Uri.tryParse(url);
      if (uri == null || (!uri.isScheme('https') && !uri.isScheme('http'))) {
        return null;
      }

      final client = HttpClient();
      try {
        final request = await client.getUrl(uri);
        final response = await request.close();
        if (response.statusCode < 200 || response.statusCode >= 300) {
          return null;
        }

        final bytesBuilder = BytesBuilder(copy: false);
        await for (final chunk in response) {
          bytesBuilder.add(chunk);
        }
        return bytesBuilder.takeBytes();
      } finally {
        client.close(force: true);
      }
    } catch (_) {
      return null;
    }
  }

  String _kitchenPaymentTitle(String? method) {
    final raw = (method ?? '').trim();
    if (raw.isEmpty) return 'Pago';
    final lower = raw.toLowerCase();
    // "Cashea" contains the substring "cash" — check Cashea first.
    if (lower.contains('cashea')) return 'Cashea';
    if (RegExp(r'\befectivo\b|\bcash\b').hasMatch(lower)) return 'Efectivo';
    if (lower.contains('pago movil') ||
        lower.contains('pago móvil') ||
        lower.contains('pm')) {
      return 'Pago móvil';
    }
    if (lower.contains('zelle')) return 'Zelle';
    if (lower.contains('transfer')) return 'Transferencia';
    if (lower.contains('tarjeta') || lower.contains('card')) return 'Tarjeta';
    return raw;
  }

  String _kitchenPaymentSubtitle(String? method, {PedidoEncargoPago? encargo}) {
    if (encargo != null && encargo.showsSplit) {
      if (encargo.isAdelanto) {
        final pct = encargo.adelantoPorcentaje;
        final hasListos = encargo.listosSubtotal > 0;
        if (hasListos) {
          return pct == null
              ? 'Listos 100% + adelanto solo encargos'
              : 'Listos 100% + adelanto encargos ${pct}%';
        }
        return pct == null
            ? 'Adelanto solo encargos + saldo en entrega'
            : 'Adelanto encargos ${pct}% + saldo en entrega';
      }
      if (encargo.isDespues) {
        return encargo.listosSubtotal > 0
            ? 'Listos ahora · encargos al entregar'
            : 'Encargos al entregar';
      }
    }
    final title = _kitchenPaymentTitle(method).toLowerCase();
    if (title.contains('efectivo')) return 'Pago al recibir';
    if (title.contains('móvil') || title.contains('movil')) {
      return 'Transferencia móvil';
    }
    if (title.contains('transfer')) return 'Transferencia bancaria';
    if (title.contains('tarjeta')) return 'Pago con tarjeta';
    if (title.contains('zelle')) return 'Transferencia Zelle';
    return 'Método de pago';
  }

  Future<void> _runKitchenStatusAction({
    required String status,
    required PedidoModel pedido,
    required bool isDeliveryOrder,
    required bool isDelegatedDelivery,
    required String comercioNombre,
    required String deliveryDelegateInvitedPhone,
  }) async {
    final action = _OrderStatusAction(
      status: status,
      label: status,
      icon: Icons.check_rounded,
      color: KitchenMockupColors.accept,
    );
    await _handleOrderStatusAction(
      action: action,
      isDeliveryOrder: isDeliveryOrder,
      hasActiveDelegation: isDelegatedDelivery,
      comercioNombre: comercioNombre,
      comercioId: pedido.comercioId,
      initialDelegatePhone: deliveryDelegateInvitedPhone,
    );
  }

  Widget _buildKitchenMerchantBody({
    required _OrderViewData data,
    required PedidoModel pedido,
    required double total,
    required String? customerName,
    required String? customerEmail,
    required String? customerPhone,
    required String? paymentMethod,
    required bool isDeliveryOrder,
    required String? deliveryAddress,
    required String? deliveryReference,
    required String? deliveryInstructions,
    required String? orderNotes,
    required String visualStatusLabel,
    required Color visualStatusColor,
    required bool hasDeliveryCoords,
    required LatLng? deliveryPoint,
    required LatLng? businessPoint,
    required bool shouldShowNextStepCard,
    required bool whatsappNotificationsEnabled,
    required bool isOrderFinalized,
    required bool pendingDelegationAcceptance,
    required String deliveryDelegateAlias,
    required String deliveryDelegatePhoneDisplay,
    required String deliveryDelegateStatusSummary,
    required bool isManagingDeliveryInvite,
    required String? deliveryInviteFeedback,
    required bool isDelegatedDelivery,
    required String deliveryDelegateInvitedPhone,
  }) {
    final orderLabel = (pedido.orderId ?? widget.orderId).trim();
    final phone = (customerPhone ?? '').trim();
    final email = (customerEmail ?? '').trim();
    final kitchenCurrency = _orderCurrency(pedido, fallback: data.moneda);
    final encargoPago = pedido.encargoPago;
    final encargoListosLabel =
        encargoPago != null &&
            encargoPago.showsSplit &&
            encargoPago.listosSubtotal > 0
        ? _formatAmount(
            pedido.amountForDisplay(
              encargoPago.listosSubtotal,
              kitchenCurrency,
            ),
            kitchenCurrency,
          )
        : null;
    final encargoAdelantoLabel =
        encargoPago != null && encargoPago.isAdelanto
        ? _formatAmount(
            pedido.amountForDisplay(encargoPago.adelanto, kitchenCurrency),
            kitchenCurrency,
          )
        : null;
    final encargoSaldoLabel =
        encargoPago != null &&
            encargoPago.showsSplit &&
            encargoPago.saldo > 0
        ? _formatAmount(
            pedido.amountForDisplay(encargoPago.saldo, kitchenCurrency),
            kitchenCurrency,
          )
        : null;
    final encargoPagarAhoraLabel =
        encargoPago != null && encargoPago.showsSplit
        ? _formatAmount(
            pedido.amountForDisplay(encargoPago.pagarAhora, kitchenCurrency),
            kitchenCurrency,
          )
        : null;
    final encargoStatusLabel = encargoPago == null || !encargoPago.showsSplit
        ? null
        : encargoPago.isAdelanto
        ? (encargoPago.listosSubtotal > 0
              ? 'Estado: listos al 100% · adelanto solo encargos · saldo al entregar'
              : 'Estado: adelanto solo encargos · saldo al entregar')
        : (encargoPago.listosSubtotal > 0
              ? 'Estado: listos ahora · encargos se cobran al entregar'
              : 'Estado: encargos se cobran al entregar');
    final addressParts = <String>[
      if ((deliveryAddress ?? '').trim().isNotEmpty) deliveryAddress!.trim(),
      if ((deliveryReference ?? '').trim().isNotEmpty)
        'Ref: ${deliveryReference!.trim()}',
      if ((deliveryInstructions ?? '').trim().isNotEmpty)
        deliveryInstructions!.trim(),
    ];
    final coordsLabel = hasDeliveryCoords && deliveryPoint != null
        ? '${deliveryPoint.latitude.toStringAsFixed(6)}, ${deliveryPoint.longitude.toStringAsFixed(6)}'
        : '';

    Widget? mapPreview;
    if (hasDeliveryCoords && deliveryPoint != null && !_deferredVisualsReady) {
      const placeholder = ColoredBox(
        color: Color(0xFFE9EEF5),
        child: Center(
          child: Icon(Icons.map_outlined, color: Color(0xFF94A3B8), size: 30),
        ),
      );
      mapPreview = placeholder;
    } else if (hasDeliveryCoords && deliveryPoint != null) {
      mapPreview = KitchenStaticMapPreview(
        deliveryLatitude: deliveryPoint.latitude,
        deliveryLongitude: deliveryPoint.longitude,
        businessLatitude: businessPoint?.latitude,
        businessLongitude: businessPoint?.longitude,
      );
    }

    final stickyActions = shouldShowNextStepCard
        ? KitchenMockupActionsBar(
            estado: pedido.estado ?? 'pendiente',
            isDelivery: isDeliveryOrder,
            isBusy: _isUpdatingStatus,
            busyStatus: _pendingStatus,
            hidePrimaryAction: isDelegatedDelivery,
            onStatus: (status) {
              unawaited(
                _runKitchenStatusAction(
                  status: status,
                  pedido: pedido,
                  isDeliveryOrder: isDeliveryOrder,
                  isDelegatedDelivery: isDelegatedDelivery,
                  comercioNombre: data.comercioNombre,
                  deliveryDelegateInvitedPhone: deliveryDelegateInvitedPhone,
                ),
              );
            },
            onCancel: () {
              unawaited(
                _runKitchenStatusAction(
                  status: 'cancelado',
                  pedido: pedido,
                  isDeliveryOrder: isDeliveryOrder,
                  isDelegatedDelivery: isDelegatedDelivery,
                  comercioNombre: data.comercioNombre,
                  deliveryDelegateInvitedPhone: deliveryDelegateInvitedPhone,
                ),
              );
            },
          )
        : null;

    return ColoredBox(
      color: KitchenMockupColors.background,
      child: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.only(bottom: 20),
              children: [
                KitchenOrderHeader(
                  manualManagement: pedido.isWhatsappManual,
                  businessName: data.comercioNombre,
                  orderId: orderLabel,
                  statusLabel: visualStatusLabel,
                  statusColor: visualStatusColor == const Color(0x00000000)
                      ? KitchenMockupColors.pending
                      : visualStatusColor,
                  createdAt: pedido.createdAt,
                  logoUrl: data.businessLogoUrl,
                  onBack: () {
                    if (Navigator.of(context).canPop()) {
                      Navigator.of(context).pop();
                    } else {
                      Navigator.of(
                        context,
                      ).pushNamedAndRemoveUntil('/', (route) => false);
                    }
                  },
                ),
                if (!widget.readOnlyView &&
                    (widget.onArchiveChanged != null ||
                        (pedido.isArchived &&
                            widget.onDeletePermanent != null)))
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
                    child: Wrap(
                      alignment: WrapAlignment.end,
                      spacing: 8,
                      children: [
                        if (widget.onArchiveChanged != null)
                          TextButton.icon(
                            onPressed: _isUpdatingStatus
                                ? null
                                : () async {
                                    final archive = !pedido.isArchived;
                                    await widget.onArchiveChanged!(archive);
                                    if (!mounted) return;
                                    setState(() {
                                      _orderFuture = _fetchOrder();
                                    });
                                  },
                            icon: Icon(
                              pedido.isArchived
                                  ? Icons.unarchive_outlined
                                  : Icons.archive_outlined,
                              size: 18,
                            ),
                            label: Text(
                              pedido.isArchived
                                  ? 'Recuperar pedido'
                                  : 'Archivar pedido',
                            ),
                          ),
                        if (pedido.isArchived &&
                            widget.onDeletePermanent != null)
                          TextButton.icon(
                            onPressed: _isUpdatingStatus
                                ? null
                                : () async {
                                    await widget.onDeletePermanent!();
                                    if (!mounted) return;
                                    if (Navigator.of(context).canPop()) {
                                      Navigator.of(context).pop();
                                    }
                                  },
                            style: TextButton.styleFrom(
                              foregroundColor: const Color(0xFFB91C1C),
                            ),
                            icon: const Icon(
                              Icons.delete_forever_outlined,
                              size: 18,
                            ),
                            label: const Text('Eliminar permanentemente'),
                          ),
                      ],
                    ),
                  ),
                KitchenSummaryStrip(
                  isDelivery: isDeliveryOrder,
                  paymentTitle: _kitchenPaymentTitle(paymentMethod),
                  paymentSubtitle: _kitchenPaymentSubtitle(
                    paymentMethod,
                    encargo: encargoPago,
                  ),
                  totalLabel: _formatAmount(total, kitchenCurrency),
                  paymentReference: pedido.paymentReference,
                  hasPaymentProof: pedido.hasComprobante,
                  isLoadingPaymentProof: _isLoadingComprobante,
                  onViewPaymentProof: () =>
                      unawaited(_openComprobanteViewer(pedido)),
                  deliveryLabel: isDeliveryOrder
                      ? (_deliveryCostOf(
                                  pedido,
                                  currency: kitchenCurrency,
                                ) <=
                                0
                            ? 'Envío gratis'
                            : 'Envío ${_formatAmount(_deliveryCostOf(pedido, currency: kitchenCurrency), kitchenCurrency)}')
                      : null,
                  encargoListosLabel: encargoListosLabel,
                  encargoAdelantoLabel: encargoAdelantoLabel,
                  encargoSaldoLabel: encargoSaldoLabel,
                  encargoPagarAhoraLabel: encargoPagarAhoraLabel,
                  encargoStatusLabel: encargoStatusLabel,
                  customerName: (customerName ?? '').trim(),
                  onWhatsapp: phone.isEmpty || !whatsappNotificationsEnabled
                      ? null
                      : () => unawaited(
                          _openCustomerWhatsapp(phone, data.comercioNombre),
                        ),
                  onCall: phone.isEmpty
                      ? null
                      : () => unawaited(_openCustomerCall(phone)),
                ),
                KitchenPrepSection(items: pedido.items, orderNotes: orderNotes),
                if (pedido.isWhatsappManual)
                  const KitchenWhatsappManualNotice()
                else
                  KitchenStatusTimeline(
                    pedido: pedido,
                    isDelivery: isDeliveryOrder,
                  ),
                if (!pedido.isWhatsappManual &&
                    isDelegatedDelivery &&
                    !isOrderFinalized)
                  KitchenDelegationCard(
                    courierName: deliveryDelegateAlias,
                    courierPhone: deliveryDelegatePhoneDisplay,
                    statusLabel: deliveryDelegateStatusSummary,
                    pendingAcceptance: pendingDelegationAcceptance,
                    isBusy: isManagingDeliveryInvite || _isUpdatingStatus,
                    feedback: deliveryInviteFeedback,
                    onRevoke: () => unawaited(_revokeDeliveryInvite()),
                    onInviteAnother: () => unawaited(
                      _reinviteCourier(
                        comercioId: pedido.comercioId,
                        comercioNombre: data.comercioNombre,
                        initialPhone: deliveryDelegateInvitedPhone,
                      ),
                    ),
                    onDeliverManually: () => unawaited(
                      _takeOverDeliveryManually(
                        currentStatus: pedido.estado ?? 'pendiente',
                      ),
                    ),
                  ),
                KitchenDeliveryCard(
                  isDelivery: isDeliveryOrder,
                  customerName: (customerName ?? '').trim(),
                  customerEmail: email,
                  customerPhone: phone,
                  address: addressParts.join('\n'),
                  coordinatesLabel: coordsLabel,
                  mapPreview: mapPreview,
                  onOpenMap: hasDeliveryCoords && deliveryPoint != null
                      ? () => unawaited(
                          _openExternalGoogleMapsNavigation(
                            origin: businessPoint,
                            destination: deliveryPoint,
                          ),
                        )
                      : null,
                ),
              ],
            ),
          ),
          if (stickyActions != null)
            SafeArea(
              top: false,
              child: Material(
                color: KitchenMockupColors.card,
                elevation: 10,
                shadowColor: Colors.black.withValues(alpha: 0.08),
                child: stickyActions,
              ),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (widget.openPaymentProof && !widget.readOnlyView) {
      return _buildPaymentProofScreen();
    }
    final theme = Theme.of(context);
    final colorScheme = Theme.of(context).colorScheme;
    final bg = theme.scaffoldBackgroundColor;
    final surface = theme.cardColor;
    final surfaceAlt = colorScheme.surfaceContainerHighest;
    final text = colorScheme.onSurface;
    final muted = colorScheme.onSurfaceVariant;
    final accent = colorScheme.primary;
    const success = Color(0xFF16A34A);

    final overlayAnimation = CurvedAnimation(
      parent: _successController,
      curve: Curves.easeOutBack,
    );

    return Scaffold(
      backgroundColor: bg,
      appBar: _showTopBar
          ? AppBar(
              backgroundColor: bg,
              foregroundColor: text,
              title: Text(
                widget.readOnlyView
                    ? 'Estado de tu pedido'
                    : 'Detalle de pedido',
              ),
              leading: Navigator.of(context).canPop()
                  ? null
                  : IconButton(
                      icon: const Icon(Icons.arrow_back),
                      tooltip: 'Volver al panel',
                      onPressed: () {
                        Navigator.of(
                          context,
                        ).pushNamedAndRemoveUntil('/', (route) => false);
                      },
                    ),
            )
          : null,
      body: Stack(
        children: [
          SafeArea(
            child: FutureBuilder<_OrderViewData?>(
              future: _orderFuture,
              builder: (context, snapshot) {
                if (snapshot.connectionState == ConnectionState.waiting &&
                    snapshot.data == null &&
                    _cachedOrderData == null) {
                  if (_showTopBar) {
                    WidgetsBinding.instance.addPostFrameCallback((_) {
                      if (!mounted) return;
                      setState(() => _showTopBar = false);
                    });
                  }
                  return const BrandedLoadingScreen();
                }

                if (!_showTopBar &&
                    !_checkingTrustedDevice &&
                    widget.readOnlyView) {
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    if (!mounted) return;
                    setState(() => _showTopBar = true);
                  });
                }

                if (snapshot.hasError) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Text(
                        'Error cargando pedido: ${snapshot.error}',
                        style: GoogleFonts.manrope(color: muted),
                        textAlign: TextAlign.center,
                      ),
                    ),
                  );
                }

                final data = _cachedOrderData ?? snapshot.data;
                if (_cachedOrderData == null && snapshot.data != null) {
                  _cachedOrderData = snapshot.data;
                }
                if (data == null) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(16),
                      child: Text(
                        'Tu pedido esta en proceso. Intenta de nuevo en unos segundos.\n\nORDER_ID: ${widget.orderId}',
                        style: GoogleFonts.manrope(color: muted),
                        textAlign: TextAlign.center,
                      ),
                    ),
                  );
                }

                final pedido = data.pedido;
                final currency = _orderCurrency(pedido, fallback: data.moneda);
                final total = _displayTotal(pedido, currency);
                final deliveryCost = _deliveryCostOf(
                  pedido,
                  currency: currency,
                );
                final packagingCost = _packagingCostOf(
                  pedido,
                  currency: currency,
                );
                final packagingLabel = pedido.packagingLabelForDisplay();
                final subtotal = _subtotalOf(pedido, total, currency: currency);
                final customerName = pedido.nombreCliente?.trim();
                final customerEmail = pedido.clienteEmail?.trim();
                final customerPhone = pedido.clientePhone?.trim();
                final notificationsMap = _asMap(
                  pedido.detalles['notifications'],
                );
                final whatsappNotificationsEnabled =
                    notificationsMap['whatsapp_enabled'] is bool
                    ? notificationsMap['whatsapp_enabled'] as bool
                    : true;
                final paymentMethod = pedido.metodoPago?.trim();
                final deliveryMode = pedido.deliveryMode?.trim();
                final isDeliveryOrder =
                    (deliveryMode ?? '').trim().toLowerCase() == 'delivery';
                final deliveryDelegate = _asMap(
                  pedido.detalles['delivery_delegate'],
                );
                final deliveryDelegateStatus =
                    (deliveryDelegate['status'] ?? '').toString().trim();
                final deliveryDelegateStatusNormalized = deliveryDelegateStatus
                    .toLowerCase();
                final deliveryDelegateInvitationId =
                    (deliveryDelegate['invitation_id'] ?? '').toString().trim();
                final hasDelegationRecord =
                    deliveryDelegateStatusNormalized.isNotEmpty ||
                    deliveryDelegateInvitationId.isNotEmpty;
                final deliveryDelegateInvitedPhone =
                    (deliveryDelegate['invited_phone'] ?? '').toString().trim();
                final deliveryDelegateInvitedNote =
                    (deliveryDelegate['invited_note'] ?? '').toString().trim();
                final deliveryDelegateAcceptedBy =
                    (deliveryDelegate['accepted_by_name'] ??
                            deliveryDelegate['accepted_by'] ??
                            deliveryDelegate['accepted_by_alias'] ??
                            deliveryDelegate['courier_name'] ??
                            '')
                        .toString()
                        .trim();
                final deliveryDelegateAcceptedAt =
                    (deliveryDelegate['accepted_at'] ?? '').toString().trim();
                final deliveryDelegateArrivedAt =
                    (deliveryDelegate['arrived_at'] ?? '').toString().trim();
                final deliveryDelegateExpiresAt =
                    (deliveryDelegate['expires_at'] ?? '').toString().trim();
                final deliveryDelegateAlias =
                    (deliveryDelegateAcceptedBy.isNotEmpty
                            ? deliveryDelegateAcceptedBy
                            : (data.delegatedCourierAlias ?? '')
                                  .trim()
                                  .isNotEmpty
                            ? (data.delegatedCourierAlias ?? '').trim()
                            : deliveryDelegateInvitedNote)
                        .trim();
                final deliveryDelegatePhoneDigits =
                    DeliveryCourierService.normalizeDigits(
                      deliveryDelegateInvitedPhone,
                    );
                final deliveryDelegatePhoneDisplay =
                    deliveryDelegatePhoneDigits.isEmpty
                    ? ''
                    : '+$deliveryDelegatePhoneDigits';
                final canContactDelegatedCourier =
                    deliveryDelegatePhoneDigits.length >= 10;
                final deliveryAddress = pedido.deliveryAddress?.trim();
                final deliveryReference = pedido.deliveryReference?.trim();
                final deliveryInstructions = pedido.deliveryInstructions
                    ?.trim();
                final deliveryLat = pedido.deliveryLatitude;
                final deliveryLng = pedido.deliveryLongitude;
                final orderNotes =
                    (widget.readOnlyView
                            ? pedido.orderNotes
                            : pedido.merchantOrderNotes)
                        ?.trim();
                final businessLogoUrl = data.businessLogoUrl?.trim();
                if (widget.readOnlyView || _deferredVisualsReady) {
                  _prepareMarkerIconsIfNeeded(businessLogoUrl: businessLogoUrl);
                }
                final hasDeliveryCoords =
                    deliveryLat != null && deliveryLng != null;
                final hasBusinessCoords =
                    data.businessLatitude != null &&
                    data.businessLongitude != null;
                final isReadOnly = widget.readOnlyView;
                final effectiveStatus =
                    OrderManagerService.effectiveRawStatusForPedido(pedido);
                final visualStatusCode =
                    OrderManagerService.visualStatusCodeForPedido(pedido);
                final visualStatusLabel =
                    OrderManagerService.visualStatusLabelForPedido(pedido);
                final visualStatusColor =
                    OrderManagerService.visualStatusColorForPedido(pedido);
                final isOrderCanceled = visualStatusCode == 'cancelado';
                final isOrderDelivered = visualStatusCode == 'entregado';
                final customerRatingSummary = _asMap(
                  pedido.detalles['customer_rating_summary'],
                );
                final customerRatingAverage =
                    _toDoubleOrNull(customerRatingSummary['average']) ?? 0;
                final customerRatingCount =
                    int.tryParse('${customerRatingSummary['count'] ?? 0}') ?? 0;
                final merchantServiceRating = int.tryParse(
                  '${pedido.detalles['merchant_service_rating'] ?? ''}',
                );
                final nextStatusActions = _buildStatusActions(
                  isDelivery: isDeliveryOrder,
                  currentStatus: effectiveStatus,
                );
                final isDelegatedDelivery =
                    isDeliveryOrder &&
                    (deliveryDelegateInvitationId.isNotEmpty ||
                        deliveryDelegateStatusNormalized.isNotEmpty) &&
                    deliveryDelegateStatusNormalized != 'revoked' &&
                    deliveryDelegateStatusNormalized != 'expired';
                final isDelegationControlTransferred =
                    isDelegatedDelivery &&
                    (deliveryDelegateStatusNormalized == 'accepted' ||
                        deliveryDelegateStatusNormalized == 'arrived');
                final isAwaitingCustomerConfirmation =
                    visualStatusCode == 'espera_cliente';
                final isAwaitingDelegateConfirmation =
                    hasDelegationRecord &&
                    deliveryDelegateStatusNormalized == 'pending';
                final deliveryDelegateStatusSummary =
                    isAwaitingDelegateConfirmation
                    ? 'Invitacion enviada'
                    : _deliveryDelegateStatusLabel(deliveryDelegateStatus);
                final statusActionsForBar =
                    List<_OrderStatusAction>.from(nextStatusActions)..sort((
                      a,
                      b,
                    ) {
                      if (a.status == 'cancelado' && b.status != 'cancelado') {
                        return -1;
                      }
                      if (b.status == 'cancelado' && a.status != 'cancelado') {
                        return 1;
                      }
                      return 0;
                    });
                if (isDelegatedDelivery) {
                  statusActionsForBar.removeWhere(
                    (action) =>
                        action.status == 'en_camino' ||
                        action.status == 'entregado',
                  );
                }
                String? primaryStatusForBar;
                for (final action in statusActionsForBar) {
                  if (action.status != 'cancelado') {
                    primaryStatusForBar = action.status;
                    break;
                  }
                }
                if (primaryStatusForBar == null &&
                    statusActionsForBar.isNotEmpty) {
                  primaryStatusForBar = statusActionsForBar.first.status;
                }
                final hasNonCancelAction = statusActionsForBar.any(
                  (action) => action.status != 'cancelado',
                );
                final isOrderFinalized =
                    visualStatusCode == 'entregado' ||
                    visualStatusCode == 'cancelado' ||
                    deliveryDelegateStatusNormalized == 'completed';
                final shouldShowNextStepCard =
                    !pedido.isWhatsappManual &&
                    !isReadOnly &&
                    !isOrderFinalized &&
                    statusActionsForBar.isNotEmpty;
                final LatLng? deliveryPoint = hasDeliveryCoords
                    ? LatLng(deliveryLat, deliveryLng)
                    : null;
                final LatLng? businessPoint = hasBusinessCoords
                    ? LatLng(data.businessLatitude!, data.businessLongitude!)
                    : null;
                final LatLng? arcControlPoint =
                    hasBusinessCoords && hasDeliveryCoords
                    ? _buildPerpendicularArcControlPoint(
                        origin: businessPoint!,
                        destination: deliveryPoint!,
                      )
                    : null;
                final List<LatLng> arcRoutePoints =
                    hasBusinessCoords && hasDeliveryCoords
                    ? _generateArcPath(
                        origin: businessPoint!,
                        destination: deliveryPoint!,
                      )
                    : const <LatLng>[];
                final List<LatLng> arcShadowPoints =
                    hasBusinessCoords && hasDeliveryCoords
                    ? <LatLng>[businessPoint!, deliveryPoint!]
                    : const <LatLng>[];
                final LatLng? arcPeakPoint = arcRoutePoints.isNotEmpty
                    ? arcRoutePoints[arcRoutePoints.length ~/ 2]
                    : null;
                final Set<Marker> deliveryMarkers = <Marker>{
                  if (businessPoint != null)
                    Marker(
                      markerId: const MarkerId('business'),
                      position: businessPoint,
                      anchor: const Offset(0.5, 0.85),
                      icon:
                          _businessMarkerIcon ??
                          BitmapDescriptor.defaultMarkerWithHue(
                            BitmapDescriptor.hueOrange,
                          ),
                      infoWindow: InfoWindow(title: data.comercioNombre),
                    ),
                  if (deliveryPoint != null)
                    Marker(
                      markerId: const MarkerId('delivery'),
                      position: deliveryPoint,
                      anchor: const Offset(0.5, 0.85),
                      icon:
                          _deliveryMarkerIcon ??
                          BitmapDescriptor.defaultMarkerWithHue(
                            BitmapDescriptor.hueRed,
                          ),
                      infoWindow: const InfoWindow(title: 'Destino de Entrega'),
                    ),
                };
                final Set<Polyline> deliveryPolylines =
                    hasBusinessCoords && hasDeliveryCoords
                    ? <Polyline>{
                        Polyline(
                          polylineId: const PolylineId('route_shadow'),
                          color: Colors.grey.withValues(alpha: 0.3),
                          width: 2,
                          zIndex: 1,
                          points: arcShadowPoints,
                        ),
                        Polyline(
                          polylineId: const PolylineId('route_arc'),
                          color: _routeArcColor,
                          width: 4,
                          zIndex: 2,
                          points: arcRoutePoints,
                        ),
                      }
                    : const <Polyline>{};
                final List<LatLng> cameraPoints = <LatLng?>[
                  businessPoint,
                  deliveryPoint,
                  arcPeakPoint ?? arcControlPoint,
                ].whereType<LatLng>().toList();

                if (isReadOnly &&
                    !_emailVerified &&
                    !_checkingTrustedDevice &&
                    !_trustRestoreRequested) {
                  WidgetsBinding.instance.addPostFrameCallback((_) {
                    _restoreTrustedAccess(data);
                  });
                }

                if (isReadOnly && _checkingTrustedDevice) {
                  if (_showTopBar) {
                    WidgetsBinding.instance.addPostFrameCallback((_) {
                      if (!mounted) return;
                      setState(() => _showTopBar = false);
                    });
                  }
                  return const BrandedLoadingScreen();
                }

                if (isReadOnly && !_emailVerified) {
                  return ListView(
                    padding: const EdgeInsets.fromLTRB(16, 18, 16, 24),
                    children: [
                      Container(
                        padding: const EdgeInsets.all(18),
                        decoration: BoxDecoration(
                          color: surface,
                          borderRadius: BorderRadius.circular(18),
                          border: Border.all(
                            color: accent.withValues(alpha: 0.26),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Confirma tu correo',
                              style: GoogleFonts.manrope(
                                color: text,
                                fontSize: 26,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 10),
                            Text(
                              'Para ver este pedido necesitamos verificar el correo con el que hiciste la compra.',
                              style: GoogleFonts.manrope(
                                color: muted,
                                fontSize: 14,
                              ),
                            ),
                            const SizedBox(height: 14),
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: surfaceAlt,
                                borderRadius: BorderRadius.circular(14),
                              ),
                              child: Text(
                                'Pista: ${_maskEmail(customerEmail)}',
                                style: GoogleFonts.manrope(
                                  color: text,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            const SizedBox(height: 14),
                            TextField(
                              controller: _emailController,
                              keyboardType: TextInputType.emailAddress,
                              autofillHints: const [AutofillHints.email],
                              style: GoogleFonts.manrope(color: Colors.white),
                              decoration: InputDecoration(
                                labelText: 'Correo del cliente',
                                labelStyle: GoogleFonts.manrope(color: muted),
                                filled: true,
                                fillColor: surfaceAlt,
                                border: OutlineInputBorder(
                                  borderRadius: BorderRadius.circular(14),
                                  borderSide: BorderSide.none,
                                ),
                              ),
                            ),
                            const SizedBox(height: 12),
                            CheckboxListTile(
                              value: _rememberDevice,
                              onChanged: (value) {
                                setState(
                                  () => _rememberDevice = value ?? false,
                                );
                              },
                              contentPadding: EdgeInsets.zero,
                              controlAffinity: ListTileControlAffinity.leading,
                              title: Text(
                                'Recordar este dispositivo por 24 horas',
                                style: GoogleFonts.manrope(
                                  color: muted,
                                  fontSize: 13,
                                ),
                              ),
                            ),
                            if (_verificationError != null) ...[
                              const SizedBox(height: 8),
                              Text(
                                _verificationError!,
                                style: GoogleFonts.manrope(
                                  color: const Color(0xFFFF9E8F),
                                  fontSize: 13,
                                ),
                              ),
                            ],
                            const SizedBox(height: 14),
                            SizedBox(
                              height: 54,
                              width: double.infinity,
                              child: ElevatedButton(
                                onPressed: () => _verifyCustomerEmail(data),
                                style: ElevatedButton.styleFrom(
                                  backgroundColor: const Color(0xFF1AB15E),
                                  foregroundColor: Colors.white,
                                ),
                                child: const Text('Ver mi pedido'),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  );
                }

                if (!isReadOnly || pedido.isWhatsappManual) {
                  return _buildKitchenMerchantBody(
                    data: data,
                    pedido: pedido,
                    total: total,
                    customerName: customerName,
                    customerEmail: customerEmail,
                    customerPhone: customerPhone,
                    paymentMethod: paymentMethod,
                    isDeliveryOrder: isDeliveryOrder,
                    deliveryAddress: deliveryAddress,
                    deliveryReference: deliveryReference,
                    deliveryInstructions: deliveryInstructions,
                    orderNotes: orderNotes,
                    visualStatusLabel: visualStatusLabel,
                    visualStatusColor: visualStatusColor,
                    hasDeliveryCoords: hasDeliveryCoords,
                    deliveryPoint: deliveryPoint,
                    businessPoint: businessPoint,
                    shouldShowNextStepCard: shouldShowNextStepCard,
                    whatsappNotificationsEnabled: whatsappNotificationsEnabled,
                    isOrderFinalized: isOrderFinalized,
                    pendingDelegationAcceptance: isAwaitingDelegateConfirmation,
                    deliveryDelegateAlias: deliveryDelegateAlias,
                    deliveryDelegatePhoneDisplay: deliveryDelegatePhoneDisplay,
                    deliveryDelegateStatusSummary:
                        deliveryDelegateStatusSummary,
                    isManagingDeliveryInvite: _isManagingDeliveryInvite,
                    deliveryInviteFeedback: _deliveryInviteFeedback,
                    isDelegatedDelivery: isDelegatedDelivery,
                    deliveryDelegateInvitedPhone: deliveryDelegateInvitedPhone,
                  );
                }

                return Column(
                  children: [
                    Expanded(
                      child: ListView(
                        padding: const EdgeInsets.fromLTRB(16, 10, 16, 24),
                        children: [
                          Container(
                            padding: const EdgeInsets.all(18),
                            decoration: BoxDecoration(
                              gradient: LinearGradient(
                                colors: [
                                  surface,
                                  Color.lerp(surface, surfaceAlt, 0.55) ??
                                      surface,
                                ],
                                begin: Alignment.topLeft,
                                end: Alignment.bottomRight,
                              ),
                              borderRadius: BorderRadius.circular(20),
                              border: Border.all(
                                color: accent.withValues(alpha: 0.2),
                              ),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.06),
                                  blurRadius: 16,
                                  offset: const Offset(0, 8),
                                ),
                              ],
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    ClipRRect(
                                      borderRadius: BorderRadius.circular(14),
                                      child: SizedBox(
                                        width: 46,
                                        height: 46,
                                        child:
                                            (businessLogoUrl != null &&
                                                businessLogoUrl.isNotEmpty)
                                            ? CachedNetworkImage(
                                                imageUrl: businessLogoUrl,
                                                fit: BoxFit.cover,
                                                errorWidget:
                                                    (
                                                      context,
                                                      url,
                                                      error,
                                                    ) => Container(
                                                      color: surfaceAlt,
                                                      alignment:
                                                          Alignment.center,
                                                      child: Icon(
                                                        Icons
                                                            .storefront_rounded,
                                                        size: 20,
                                                        color: muted,
                                                      ),
                                                    ),
                                              )
                                            : Container(
                                                color: surfaceAlt,
                                                alignment: Alignment.center,
                                                child: Icon(
                                                  Icons.storefront_rounded,
                                                  size: 20,
                                                  color: muted,
                                                ),
                                              ),
                                      ),
                                    ),
                                    const SizedBox(width: 12),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          const SizedBox(height: 3),
                                          Text(
                                            data.comercioNombre,
                                            style: GoogleFonts.manrope(
                                              color: text,
                                              fontSize: 24,
                                              fontWeight: FontWeight.w800,
                                              height: 1.08,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(width: 10),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                        vertical: 8,
                                      ),
                                      decoration: BoxDecoration(
                                        color: visualStatusColor.withValues(
                                          alpha: 0.15,
                                        ),
                                        borderRadius: BorderRadius.circular(12),
                                        border: Border.all(
                                          color: visualStatusColor.withValues(
                                            alpha: 0.35,
                                          ),
                                        ),
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Icon(
                                            Icons.flag_rounded,
                                            size: 14,
                                            color: visualStatusColor,
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            visualStatusLabel,
                                            style: GoogleFonts.manrope(
                                              color: visualStatusColor,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                                if (isAwaitingCustomerConfirmation) ...[
                                  const SizedBox(height: 10),
                                  Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                      vertical: 10,
                                    ),
                                    decoration: BoxDecoration(
                                      color: const Color(
                                        0xFFF59E0B,
                                      ).withValues(alpha: 0.12),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: const Color(
                                          0xFFF59E0B,
                                        ).withValues(alpha: 0.34),
                                      ),
                                    ),
                                    child: Text(
                                      'Repartidor reporto llegada. En espera de confirmacion del cliente para completar el pedido.',
                                      style: GoogleFonts.manrope(
                                        color: const Color(0xFF92400E),
                                        fontSize: 12,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 14),
                                Container(
                                  width: double.infinity,
                                  padding: const EdgeInsets.all(12),
                                  decoration: BoxDecoration(
                                    color: surfaceAlt.withValues(alpha: 0.75),
                                    borderRadius: BorderRadius.circular(12),
                                    border: Border.all(
                                      color: accent.withValues(alpha: 0.15),
                                    ),
                                  ),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'ID DEL PEDIDO',
                                        style: GoogleFonts.manrope(
                                          color: muted,
                                          fontSize: 10,
                                          fontWeight: FontWeight.w800,
                                          letterSpacing: 0.45,
                                        ),
                                      ),
                                      const SizedBox(height: 4),
                                      SelectableText(
                                        pedido.orderId ?? widget.orderId,
                                        style: GoogleFonts.manrope(
                                          color: text,
                                          fontSize: 13,
                                          fontWeight: FontWeight.w700,
                                          height: 1.2,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(height: 12),
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 8,
                                  children: [
                                    if (paymentMethod != null &&
                                        paymentMethod.isNotEmpty)
                                      Container(
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 10,
                                          vertical: 8,
                                        ),
                                        decoration: BoxDecoration(
                                          color: success.withValues(
                                            alpha: 0.14,
                                          ),
                                          borderRadius: BorderRadius.circular(
                                            999,
                                          ),
                                          border: Border.all(
                                            color: success.withValues(
                                              alpha: 0.35,
                                            ),
                                          ),
                                        ),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Icon(
                                              Icons.payments_rounded,
                                              size: 14,
                                              color: success,
                                            ),
                                            const SizedBox(width: 6),
                                            Text(
                                              paymentMethod,
                                              style: GoogleFonts.manrope(
                                                color: success,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                        vertical: 8,
                                      ),
                                      decoration: BoxDecoration(
                                        color: accent.withValues(alpha: 0.14),
                                        borderRadius: BorderRadius.circular(
                                          999,
                                        ),
                                        border: Border.all(
                                          color: accent.withValues(alpha: 0.32),
                                        ),
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Icon(
                                            Icons.local_shipping_rounded,
                                            size: 14,
                                            color: accent,
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            _deliveryModeLabel(deliveryMode),
                                            style: GoogleFonts.manrope(
                                              color: accent,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                        vertical: 8,
                                      ),
                                      decoration: BoxDecoration(
                                        color: text.withValues(alpha: 0.06),
                                        borderRadius: BorderRadius.circular(
                                          999,
                                        ),
                                        border: Border.all(
                                          color: text.withValues(alpha: 0.12),
                                        ),
                                      ),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: [
                                          Icon(
                                            Icons.receipt_long_rounded,
                                            size: 14,
                                            color: text.withValues(alpha: 0.78),
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            _formatAmount(total, currency),
                                            style: GoogleFonts.manrope(
                                              color: text.withValues(
                                                alpha: 0.82,
                                              ),
                                              fontSize: 12,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 14),
                          if (hasDeliveryCoords) ...[
                            Container(
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: surface,
                                borderRadius: BorderRadius.circular(16),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Mapa y ruta',
                                    style: GoogleFonts.manrope(
                                      color: text,
                                      fontSize: 16,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  const SizedBox(height: 10),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                      vertical: 10,
                                    ),
                                    decoration: BoxDecoration(
                                      color: surfaceAlt.withValues(alpha: 0.58),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: text.withValues(alpha: 0.1),
                                      ),
                                    ),
                                    child: Row(
                                      children: [
                                        Container(
                                          width: 30,
                                          height: 30,
                                          decoration: BoxDecoration(
                                            color: accent.withValues(
                                              alpha: 0.14,
                                            ),
                                            borderRadius: BorderRadius.circular(
                                              9,
                                            ),
                                          ),
                                          child: Icon(
                                            _isMapInteractionEnabled
                                                ? Icons.pan_tool_alt_rounded
                                                : Icons.lock_outline_rounded,
                                            size: 17,
                                            color: accent,
                                          ),
                                        ),
                                        const SizedBox(width: 10),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                _isMapInteractionEnabled
                                                    ? 'Mover mapa: Activado'
                                                    : 'Mover mapa: Desactivado',
                                                style: GoogleFonts.manrope(
                                                  color: text,
                                                  fontSize: 13,
                                                  fontWeight: FontWeight.w800,
                                                ),
                                              ),
                                              const SizedBox(height: 2),
                                              Text(
                                                _isMapInteractionEnabled
                                                    ? 'Puedes mover el mapa libremente.'
                                                    : 'Activalo solo si quieres explorar el mapa.',
                                                style: GoogleFonts.manrope(
                                                  color: muted,
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w600,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                        const SizedBox(width: 8),
                                        Switch.adaptive(
                                          value: _isMapInteractionEnabled,
                                          onChanged: (value) {
                                            setState(() {
                                              _isMapInteractionEnabled = value;
                                            });
                                          },
                                          activeThumbColor: accent,
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(height: 10),
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(14),
                                    child: SizedBox(
                                      height: 250,
                                      child: IgnorePointer(
                                        ignoring: !_isMapInteractionEnabled,
                                        child: GoogleMapsSdkGate(
                                          loading: const ColoredBox(
                                            color: Color(0xFFE9EEF5),
                                          ),
                                          child: IgnorePointer(
                                            ignoring: !_isMapInteractionEnabled,
                                            child: GoogleMap(
                                              initialCameraPosition:
                                                  CameraPosition(
                                                    target: hasBusinessCoords
                                                        ? _midpoint(
                                                            businessPoint!,
                                                            deliveryPoint!,
                                                          )
                                                        : deliveryPoint!,
                                                    zoom: hasBusinessCoords
                                                        ? 13.8
                                                        : 15.2,
                                                  ),
                                              onMapCreated: (controller) async {
                                                if (cameraPoints.length < 2) {
                                                  return;
                                                }
                                                await controller.animateCamera(
                                                  CameraUpdate.newLatLngBounds(
                                                    _buildBounds(cameraPoints),
                                                    60,
                                                  ),
                                                );
                                              },
                                              myLocationEnabled: false,
                                              myLocationButtonEnabled: false,
                                              zoomControlsEnabled: false,
                                              scrollGesturesEnabled:
                                                  _isMapInteractionEnabled,
                                              zoomGesturesEnabled:
                                                  _isMapInteractionEnabled,
                                              rotateGesturesEnabled:
                                                  _isMapInteractionEnabled,
                                              tiltGesturesEnabled:
                                                  _isMapInteractionEnabled,
                                              gestureRecognizers:
                                                  _isMapInteractionEnabled
                                                  ? <
                                                      Factory<
                                                        OneSequenceGestureRecognizer
                                                      >
                                                    >{
                                                      Factory<
                                                        OneSequenceGestureRecognizer
                                                      >(
                                                        () =>
                                                            EagerGestureRecognizer(),
                                                      ),
                                                    }
                                                  : <
                                                      Factory<
                                                        OneSequenceGestureRecognizer
                                                      >
                                                    >{},
                                              mapToolbarEnabled: false,
                                              markers: deliveryMarkers,
                                              polylines: deliveryPolylines,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ),
                                  ),
                                  if (hasBusinessCoords) ...[
                                    const SizedBox(height: 10),
                                    SizedBox(
                                      width: double.infinity,
                                      child: OutlinedButton.icon(
                                        onPressed: isOrderCanceled
                                            ? null
                                            : () =>
                                                  _openExternalGoogleMapsNavigation(
                                                    origin: businessPoint!,
                                                    destination: deliveryPoint,
                                                  ),
                                        icon: const Icon(
                                          Icons.navigation_rounded,
                                        ),
                                        label: const Text(
                                          'Navegar en Google Maps',
                                        ),
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: text,
                                          side: BorderSide(
                                            color: accent.withValues(
                                              alpha: 0.35,
                                            ),
                                          ),
                                          padding: const EdgeInsets.symmetric(
                                            vertical: 12,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ] else ...[
                                    const SizedBox(height: 10),
                                    Text(
                                      'Mostrando solo el destino. Configura latitud y longitud del comercio para visualizar la ruta y navegar.',
                                      style: GoogleFonts.manrope(
                                        color: muted,
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            const SizedBox(height: 14),
                          ],
                          if (!isReadOnly && hasDelegationRecord) ...[
                            Container(
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: surface,
                                borderRadius: BorderRadius.circular(16),
                                border: Border.all(
                                  color: accent.withValues(alpha: 0.18),
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Container(
                                        width: 34,
                                        height: 34,
                                        decoration: BoxDecoration(
                                          color: accent.withValues(alpha: 0.14),
                                          borderRadius: BorderRadius.circular(
                                            10,
                                          ),
                                        ),
                                        child: Icon(
                                          Icons.delivery_dining_rounded,
                                          color: accent,
                                          size: 18,
                                        ),
                                      ),
                                      const SizedBox(width: 10),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              'Repartidor delegado',
                                              style: GoogleFonts.manrope(
                                                color: text,
                                                fontSize: 16,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                            const SizedBox(height: 2),
                                            Text(
                                              'Esta entrega ya fue delegada a un repartidor externo.',
                                              style: GoogleFonts.manrope(
                                                color: muted,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 12),
                                  Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                      vertical: 10,
                                    ),
                                    decoration: BoxDecoration(
                                      color: surfaceAlt.withValues(alpha: 0.58),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: text.withValues(alpha: 0.1),
                                      ),
                                    ),
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          'Estado: $deliveryDelegateStatusSummary',
                                          style: GoogleFonts.manrope(
                                            color: text,
                                            fontSize: 13,
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                        const SizedBox(height: 6),
                                        Text(
                                          'Nombre: ${deliveryDelegateAlias.isEmpty ? 'Pendiente por confirmar' : deliveryDelegateAlias}',
                                          style: GoogleFonts.manrope(
                                            color: muted,
                                            fontSize: 12,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          'Telefono: ${deliveryDelegatePhoneDisplay.isEmpty ? 'No registrado' : deliveryDelegatePhoneDisplay}',
                                          style: GoogleFonts.manrope(
                                            color: muted,
                                            fontSize: 12,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        if (deliveryDelegateAcceptedAt
                                            .isNotEmpty)
                                          Padding(
                                            padding: const EdgeInsets.only(
                                              top: 4,
                                            ),
                                            child: Text(
                                              'Aceptado: ${_formatDateTimeShort(deliveryDelegateAcceptedAt)}',
                                              style: GoogleFonts.manrope(
                                                color: muted,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ),
                                        if (deliveryDelegateArrivedAt
                                            .isNotEmpty)
                                          Padding(
                                            padding: const EdgeInsets.only(
                                              top: 4,
                                            ),
                                            child: Text(
                                              'Llegada: ${_formatDateTimeShort(deliveryDelegateArrivedAt)}',
                                              style: GoogleFonts.manrope(
                                                color: muted,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ),
                                        if (deliveryDelegateExpiresAt
                                            .isNotEmpty)
                                          Padding(
                                            padding: const EdgeInsets.only(
                                              top: 4,
                                            ),
                                            child: Text(
                                              'Expira: ${_formatDateTimeShort(deliveryDelegateExpiresAt)}',
                                              style: GoogleFonts.manrope(
                                                color: muted,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(height: 10),
                                  if (isAwaitingDelegateConfirmation)
                                    Container(
                                      width: double.infinity,
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 12,
                                        vertical: 10,
                                      ),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFFEF3C7),
                                        borderRadius: BorderRadius.circular(12),
                                        border: Border.all(
                                          color: const Color(
                                            0xFFF59E0B,
                                          ).withValues(alpha: 0.38),
                                        ),
                                      ),
                                      child: Row(
                                        children: [
                                          const SizedBox(
                                            width: 16,
                                            height: 16,
                                            child: CircularProgressIndicator(
                                              strokeWidth: 2,
                                              valueColor:
                                                  AlwaysStoppedAnimation<Color>(
                                                    Color(0xFFD97706),
                                                  ),
                                            ),
                                          ),
                                          const SizedBox(width: 10),
                                          Expanded(
                                            child: Text(
                                              'Esperando confirmacion del repartidor delegado...',
                                              style: GoogleFonts.manrope(
                                                color: const Color(0xFF92400E),
                                                fontSize: 12,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  if (isAwaitingDelegateConfirmation)
                                    const SizedBox(height: 10),
                                  if (isAwaitingCustomerConfirmation)
                                    Padding(
                                      padding: const EdgeInsets.only(
                                        bottom: 10,
                                      ),
                                      child: Text(
                                        'En espera de confirmacion del cliente para completar la entrega.',
                                        style: GoogleFonts.manrope(
                                          color: const Color(0xFFB45309),
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                  if ((_deliveryInviteUrl ?? '')
                                      .isNotEmpty) ...[
                                    SizedBox(
                                      width: double.infinity,
                                      child: OutlinedButton.icon(
                                        onPressed: _copyDeliveryInviteUrl,
                                        icon: const Icon(
                                          Icons.copy_rounded,
                                          size: 18,
                                        ),
                                        label: const Text(
                                          'Copiar enlace de invitacion',
                                        ),
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: const Color(
                                            0xFF15803D,
                                          ),
                                          backgroundColor: const Color(
                                            0xFFF0FDF4,
                                          ),
                                          side: const BorderSide(
                                            color: Color(0xFF86EFAC),
                                          ),
                                          padding: const EdgeInsets.symmetric(
                                            vertical: 12,
                                            horizontal: 14,
                                          ),
                                          shape: RoundedRectangleBorder(
                                            borderRadius: BorderRadius.circular(
                                              12,
                                            ),
                                          ),
                                          textStyle: GoogleFonts.manrope(
                                            fontSize: 13,
                                            fontWeight: FontWeight.w800,
                                          ),
                                        ),
                                      ),
                                    ),
                                    const SizedBox(height: 8),
                                  ],
                                  Row(
                                    children: [
                                      Expanded(
                                        child: ElevatedButton.icon(
                                          onPressed:
                                              isOrderCanceled ||
                                                  !canContactDelegatedCourier
                                              ? null
                                              : () async {
                                                  final messenger =
                                                      ScaffoldMessenger.of(
                                                        context,
                                                      );
                                                  final message =
                                                      'Hola ${deliveryDelegateAlias.isEmpty ? 'repartidor' : deliveryDelegateAlias}, te escribimos desde ${data.comercioNombre} por el pedido ${widget.orderId}.';
                                                  final opened =
                                                      await openWhatsAppChat(
                                                    deliveryDelegatePhoneDigits,
                                                    text: message,
                                                  );
                                                  if (!opened) {
                                                    messenger.showSnackBar(
                                                      const SnackBar(
                                                        behavior:
                                                            SnackBarBehavior
                                                                .floating,
                                                        content: Text(
                                                          'No se pudo abrir WhatsApp.',
                                                        ),
                                                      ),
                                                    );
                                                  }
                                                },
                                          icon: const Icon(
                                            Icons.chat_rounded,
                                            size: 15,
                                          ),
                                          label: const Text('WhatsApp'),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor: const Color(
                                              0xFF16A34A,
                                            ),
                                            foregroundColor: Colors.white,
                                            padding: const EdgeInsets.symmetric(
                                              vertical: 12,
                                            ),
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: OutlinedButton.icon(
                                          onPressed:
                                              isOrderCanceled ||
                                                  !canContactDelegatedCourier
                                              ? null
                                              : () async {
                                                  final messenger =
                                                      ScaffoldMessenger.of(
                                                        context,
                                                      );
                                                  final callUri = Uri.parse(
                                                    'tel:+$deliveryDelegatePhoneDigits',
                                                  );
                                                  final opened = await launchUrl(
                                                    callUri,
                                                    mode: LaunchMode
                                                        .externalApplication,
                                                  );
                                                  if (!opened) {
                                                    messenger.showSnackBar(
                                                      const SnackBar(
                                                        behavior:
                                                            SnackBarBehavior
                                                                .floating,
                                                        content: Text(
                                                          'No se pudo abrir la app de llamadas.',
                                                        ),
                                                      ),
                                                    );
                                                  }
                                                },
                                          icon: const Icon(
                                            Icons.call_rounded,
                                            size: 17,
                                          ),
                                          label: const Text('Llamar'),
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 8),
                                  SizedBox(
                                    width: double.infinity,
                                    child: OutlinedButton.icon(
                                      onPressed:
                                          isOrderCanceled ||
                                              _isManagingDeliveryInvite ||
                                              (deliveryDelegateStatusNormalized !=
                                                      'pending' &&
                                                  deliveryDelegateStatusNormalized !=
                                                      'accepted' &&
                                                  deliveryDelegateStatusNormalized !=
                                                      'arrived')
                                          ? null
                                          : () => unawaited(
                                              _revokeDeliveryInvite(),
                                            ),
                                      icon: const Icon(
                                        Icons.block_rounded,
                                        size: 17,
                                      ),
                                      label: const Text('Revocar delegacion'),
                                    ),
                                  ),
                                  if ((_deliveryInviteFeedback ?? '')
                                      .isNotEmpty)
                                    Padding(
                                      padding: const EdgeInsets.only(top: 8),
                                      child: Text(
                                        _deliveryInviteFeedback!,
                                        style: GoogleFonts.manrope(
                                          color: muted,
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                            const SizedBox(height: 14),
                          ],
                          if (!isReadOnly) ...[
                            Container(
                              padding: const EdgeInsets.all(16),
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  colors: [
                                    surface,
                                    Color.lerp(surface, surfaceAlt, 0.42) ??
                                        surface,
                                  ],
                                  begin: Alignment.topLeft,
                                  end: Alignment.bottomRight,
                                ),
                                borderRadius: BorderRadius.circular(18),
                                border: Border.all(
                                  color: accent.withValues(alpha: 0.18),
                                ),
                                boxShadow: [
                                  BoxShadow(
                                    color: Colors.black.withValues(alpha: 0.05),
                                    blurRadius: 14,
                                    offset: const Offset(0, 6),
                                  ),
                                ],
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Container(
                                        width: 40,
                                        height: 40,
                                        decoration: BoxDecoration(
                                          color: accent.withValues(alpha: 0.16),
                                          borderRadius: BorderRadius.circular(
                                            12,
                                          ),
                                        ),
                                        alignment: Alignment.center,
                                        child: Icon(
                                          Icons.person_rounded,
                                          color: accent,
                                          size: 22,
                                        ),
                                      ),
                                      const SizedBox(width: 12),
                                      Expanded(
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Text(
                                              'Cliente',
                                              style: GoogleFonts.manrope(
                                                color: text,
                                                fontSize: 18,
                                                fontWeight: FontWeight.w800,
                                              ),
                                            ),
                                            const SizedBox(height: 2),
                                            Text(
                                              'Contacto para coordinar entrega o retiro',
                                              style: GoogleFonts.manrope(
                                                color: muted,
                                                fontSize: 12,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 12),
                                  Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                      vertical: 10,
                                    ),
                                    decoration: BoxDecoration(
                                      color: surfaceAlt.withValues(alpha: 0.58),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: text.withValues(alpha: 0.1),
                                      ),
                                    ),
                                    child: Row(
                                      children: [
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Row(
                                                children: [
                                                  Icon(
                                                    Icons.person_rounded,
                                                    size: 16,
                                                    color: muted,
                                                  ),
                                                  const SizedBox(width: 8),
                                                  Expanded(
                                                    child: Text(
                                                      (customerName != null &&
                                                              customerName
                                                                  .isNotEmpty)
                                                          ? customerName
                                                          : 'Cliente sin nombre registrado',
                                                      style:
                                                          GoogleFonts.manrope(
                                                            color: text,
                                                            fontSize: 13,
                                                            fontWeight:
                                                                FontWeight.w800,
                                                          ),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                              const SizedBox(height: 8),
                                              Row(
                                                children: [
                                                  Icon(
                                                    Icons
                                                        .alternate_email_rounded,
                                                    size: 16,
                                                    color: muted,
                                                  ),
                                                  const SizedBox(width: 8),
                                                  Expanded(
                                                    child: Text(
                                                      (customerEmail != null &&
                                                              customerEmail
                                                                  .isNotEmpty)
                                                          ? customerEmail
                                                          : 'Cliente sin correo registrado',
                                                      style:
                                                          GoogleFonts.manrope(
                                                            color: text,
                                                            fontSize: 13,
                                                            fontWeight:
                                                                FontWeight.w700,
                                                          ),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(height: 14),
                                  Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.all(13),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFFFFBEB),
                                      borderRadius: BorderRadius.circular(14),
                                      border: Border.all(
                                        color: const Color(0xFFFDE68A),
                                      ),
                                    ),
                                    child: Row(
                                      children: [
                                        const Icon(
                                          Icons.star_rounded,
                                          color: Color(0xFFD97706),
                                          size: 20,
                                        ),
                                        const SizedBox(width: 9),
                                        Expanded(
                                          child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                'Reputación del cliente',
                                                style: GoogleFonts.manrope(
                                                  color: text,
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w800,
                                                ),
                                              ),
                                              const SizedBox(height: 2),
                                              Text(
                                                customerRatingCount > 0
                                                    ? '${customerRatingAverage.toStringAsFixed(1)} de 5 · $customerRatingCount ${customerRatingCount == 1 ? 'calificación' : 'calificaciones'}'
                                                    : 'Sin calificaciones anteriores',
                                                style: GoogleFonts.manrope(
                                                  color: muted,
                                                  fontSize: 12,
                                                  fontWeight: FontWeight.w600,
                                                ),
                                              ),
                                            ],
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  if (!isReadOnly &&
                                      (isOrderDelivered ||
                                          isOrderCanceled)) ...[
                                    const SizedBox(height: 10),
                                    if (merchantServiceRating != null)
                                      Row(
                                        children: [
                                          Icon(
                                            Icons.check_circle_rounded,
                                            size: 18,
                                            color: success,
                                          ),
                                          const SizedBox(width: 7),
                                          Text(
                                            'Calificaste este pedido con $merchantServiceRating de 5 estrellas',
                                            style: GoogleFonts.manrope(
                                              color: muted,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ],
                                      )
                                    else
                                      SizedBox(
                                        width: double.infinity,
                                        child: OutlinedButton.icon(
                                          onPressed: _isSubmittingCustomerRating
                                              ? null
                                              : () => _showCustomerRatingDialog(
                                                  pedido,
                                                ),
                                          icon: _isSubmittingCustomerRating
                                              ? const SizedBox(
                                                  width: 16,
                                                  height: 16,
                                                  child:
                                                      CircularProgressIndicator(
                                                        strokeWidth: 2,
                                                      ),
                                                )
                                              : const Icon(
                                                  Icons.star_outline_rounded,
                                                ),
                                          label: Text(
                                            _isSubmittingCustomerRating
                                                ? 'Guardando calificación…'
                                                : 'Calificar al cliente',
                                          ),
                                          style: OutlinedButton.styleFrom(
                                            foregroundColor: const Color(
                                              0xFFB45309,
                                            ),
                                            side: const BorderSide(
                                              color: Color(0xFFF59E0B),
                                            ),
                                            shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(12),
                                            ),
                                          ),
                                        ),
                                      ),
                                  ],
                                  const SizedBox(height: 14),
                                  Column(
                                    children: [
                                      SizedBox(
                                        width: double.infinity,
                                        child: ElevatedButton.icon(
                                          onPressed:
                                              !isOrderCanceled &&
                                                  (customerPhone != null &&
                                                      customerPhone
                                                          .isNotEmpty &&
                                                      whatsappNotificationsEnabled)
                                              ? () => _openCustomerWhatsapp(
                                                  customerPhone,
                                                  data.comercioNombre,
                                                )
                                              : null,
                                          icon: const Icon(
                                            Icons.chat_rounded,
                                            size: 17,
                                          ),
                                          label: Text(
                                            whatsappNotificationsEnabled
                                                ? 'Enviar WhatsApp'
                                                : 'WhatsApp desactivado por cliente',
                                          ),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor: const Color(
                                              0xFF16A34A,
                                            ),
                                            foregroundColor: Colors.white,
                                            disabledBackgroundColor:
                                                const Color(0xFFDCFCE7),
                                            disabledForegroundColor:
                                                const Color(0xFF86EFAC),
                                            padding: const EdgeInsets.symmetric(
                                              vertical: 14,
                                              horizontal: 16,
                                            ),
                                            elevation: 0,
                                            shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(12),
                                            ),
                                            textStyle: GoogleFonts.manrope(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 14,
                                            ),
                                          ),
                                        ),
                                      ),
                                      if (!whatsappNotificationsEnabled)
                                        Padding(
                                          padding: const EdgeInsets.only(
                                            top: 8,
                                            bottom: 2,
                                          ),
                                          child: Text(
                                            'El cliente desactivo notificaciones por WhatsApp para este pedido.',
                                            style: GoogleFonts.manrope(
                                              color: muted,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                        ),
                                      const SizedBox(height: 8),
                                      SizedBox(
                                        width: double.infinity,
                                        child: ElevatedButton.icon(
                                          onPressed:
                                              !isOrderCanceled &&
                                                  (customerPhone != null &&
                                                      customerPhone.isNotEmpty)
                                              ? () => _openCustomerCall(
                                                  customerPhone,
                                                )
                                              : null,
                                          icon: const Icon(
                                            Icons.call_rounded,
                                            size: 18,
                                          ),
                                          label: const Text('Llamar ahora'),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor: const Color(
                                              0xFF2563EB,
                                            ),
                                            foregroundColor: Colors.white,
                                            disabledBackgroundColor:
                                                const Color(0xFFDBEAFE),
                                            disabledForegroundColor:
                                                const Color(0xFF93C5FD),
                                            padding: const EdgeInsets.symmetric(
                                              vertical: 14,
                                              horizontal: 16,
                                            ),
                                            elevation: 0,
                                            shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(12),
                                            ),
                                            textStyle: GoogleFonts.manrope(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 14,
                                            ),
                                          ),
                                        ),
                                      ),
                                      const SizedBox(height: 8),
                                      SizedBox(
                                        width: double.infinity,
                                        child: ElevatedButton.icon(
                                          onPressed:
                                              !isOrderCanceled &&
                                                  (customerEmail != null &&
                                                      customerEmail.isNotEmpty)
                                              ? () => _openCustomerEmail(
                                                  customerEmail,
                                                  data.comercioNombre,
                                                )
                                              : null,
                                          icon: const Icon(
                                            Icons.email_rounded,
                                            size: 18,
                                          ),
                                          label: const Text('Enviar email'),
                                          style: ElevatedButton.styleFrom(
                                            backgroundColor: const Color(
                                              0xFF7C3AED,
                                            ),
                                            foregroundColor: Colors.white,
                                            disabledBackgroundColor:
                                                const Color(0xFFEDE9FE),
                                            disabledForegroundColor:
                                                const Color(0xFFC4B5FD),
                                            padding: const EdgeInsets.symmetric(
                                              vertical: 14,
                                              horizontal: 16,
                                            ),
                                            elevation: 0,
                                            shape: RoundedRectangleBorder(
                                              borderRadius:
                                                  BorderRadius.circular(12),
                                            ),
                                            textStyle: GoogleFonts.manrope(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 14,
                                            ),
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(height: 14),
                          ],
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(16),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Resumen',
                                  style: GoogleFonts.manrope(
                                    color: text,
                                    fontSize: 18,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                const SizedBox(height: 12),
                                if (pedido.items.isEmpty)
                                  Text(
                                    'No hay items disponibles todavía.',
                                    style: GoogleFonts.manrope(color: muted),
                                  )
                                else
                                  ...pedido.items.map(
                                    (item) => Container(
                                      margin: const EdgeInsets.only(bottom: 10),
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 14,
                                        vertical: 12,
                                      ),
                                      decoration: BoxDecoration(
                                        color: surfaceAlt,
                                        borderRadius: BorderRadius.circular(14),
                                      ),
                                      child: Row(
                                        children: [
                                          ClipRRect(
                                            borderRadius: BorderRadius.circular(
                                              10,
                                            ),
                                            child: SizedBox(
                                              width: 44,
                                              height: 44,
                                              child:
                                                  (item.imageUrl
                                                          ?.trim()
                                                          .isNotEmpty ??
                                                      false)
                                                  ? Image.network(
                                                      item.imageUrl!.trim(),
                                                      fit: BoxFit.cover,
                                                      errorBuilder:
                                                          (
                                                            context,
                                                            error,
                                                            stackTrace,
                                                          ) => Container(
                                                            color: surface,
                                                            alignment: Alignment
                                                                .center,
                                                            child: Icon(
                                                              Icons
                                                                  .image_not_supported_rounded,
                                                              size: 18,
                                                              color: muted,
                                                            ),
                                                          ),
                                                    )
                                                  : (businessLogoUrl != null &&
                                                        businessLogoUrl
                                                            .isNotEmpty)
                                                  ? Image.network(
                                                      businessLogoUrl,
                                                      fit: BoxFit.cover,
                                                      errorBuilder:
                                                          (
                                                            context,
                                                            error,
                                                            stackTrace,
                                                          ) => Container(
                                                            color: surface,
                                                            alignment: Alignment
                                                                .center,
                                                            child: Icon(
                                                              Icons
                                                                  .storefront_rounded,
                                                              size: 18,
                                                              color: muted,
                                                            ),
                                                          ),
                                                    )
                                                  : Container(
                                                      color: surface,
                                                      alignment:
                                                          Alignment.center,
                                                      child: Icon(
                                                        Icons
                                                            .storefront_rounded,
                                                        size: 18,
                                                        color: muted,
                                                      ),
                                                    ),
                                            ),
                                          ),
                                          const SizedBox(width: 10),
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                Text(
                                                  'x${item.cantidad} ${item.displayName}',
                                                  style: GoogleFonts.manrope(
                                                    color: text,
                                                    fontWeight: FontWeight.w700,
                                                  ),
                                                ),
                                                for (final group
                                                    in item.modifierGroups)
                                                  if (group.bulleted) ...[
                                                    for (final option
                                                        in group.opciones)
                                                      Text(
                                                        '• ${option.nombre}',
                                                        style:
                                                            GoogleFonts.manrope(
                                                              color: muted,
                                                              fontSize: 12.5,
                                                              fontWeight:
                                                                  FontWeight
                                                                      .w600,
                                                            ),
                                                      ),
                                                  ] else ...[
                                                  if (group.grupo.isNotEmpty)
                                                    Text(
                                                      '${group.grupo}:',
                                                      style:
                                                          GoogleFonts.manrope(
                                                            color: muted,
                                                            fontSize: 12.5,
                                                            fontWeight:
                                                                FontWeight.w700,
                                                          ),
                                                    ),
                                                  for (final option
                                                      in group.opciones)
                                                    Text(
                                                      option.nombre,
                                                      style:
                                                          GoogleFonts.manrope(
                                                            color: muted,
                                                            fontSize: 12.5,
                                                            fontWeight:
                                                                FontWeight.w600,
                                                          ),
                                                    ),
                                                ],
                                              ],
                                            ),
                                          ),
                                          Text(
                                            _formatAmount(
                                              _itemTotalForDisplay(
                                                item,
                                                pedido,
                                                currency,
                                              ),
                                              currency,
                                            ),
                                            style: GoogleFonts.manrope(
                                              color: success,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                const SizedBox(height: 6),
                                Row(
                                  children: [
                                    Text(
                                      'Subtotal',
                                      style: GoogleFonts.manrope(
                                        color: muted,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                    const Spacer(),
                                    Text(
                                      _formatAmount(subtotal, currency),
                                      style: GoogleFonts.manrope(
                                        color: text,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                  ],
                                ),
                                if (packagingCost > 0) ...[
                                  const SizedBox(height: 6),
                                  Row(
                                    children: [
                                      Flexible(
                                        child: Text(
                                          packagingLabel.isEmpty
                                              ? 'Empaque / delivery'
                                              : packagingLabel,
                                          style: GoogleFonts.manrope(
                                            color: muted,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 8),
                                      Text(
                                        _formatAmount(packagingCost, currency),
                                        style: GoogleFonts.manrope(
                                          color: text,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                                if (isDeliveryOrder) ...[
                                  const SizedBox(height: 6),
                                  Row(
                                    children: [
                                      Text(
                                        'Delivery',
                                        style: GoogleFonts.manrope(
                                          color: muted,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      const Spacer(),
                                      Text(
                                        deliveryCost <= 0
                                            ? 'Gratis'
                                            : _formatAmount(
                                                deliveryCost,
                                                currency,
                                              ),
                                        style: GoogleFonts.manrope(
                                          color: text,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                                if (pedido.encargoPago != null &&
                                    pedido.encargoPago!.showsSplit) ...[
                                  if (pedido.encargoPago!.listosSubtotal > 0) ...[
                                    const SizedBox(height: 6),
                                    Row(
                                      children: [
                                        Text(
                                          'Productos listos (pago completo)',
                                          style: GoogleFonts.manrope(
                                            color: muted,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        const Spacer(),
                                        Text(
                                          _formatAmount(
                                            pedido.amountForDisplay(
                                              pedido.encargoPago!.listosSubtotal,
                                              currency,
                                            ),
                                            currency,
                                          ),
                                          style: GoogleFonts.manrope(
                                            color: text,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                  if (pedido.encargoPago!.isAdelanto) ...[
                                    const SizedBox(height: 6),
                                    Row(
                                      children: [
                                        Text(
                                          pedido.encargoPago!.adelantoPorcentaje ==
                                                  null
                                              ? 'Adelanto solo encargos'
                                              : 'Adelanto solo encargos (${pedido.encargoPago!.adelantoPorcentaje}%)',
                                          style: GoogleFonts.manrope(
                                            color: muted,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        const Spacer(),
                                        Text(
                                          _formatAmount(
                                            pedido.amountForDisplay(
                                              pedido.encargoPago!.adelanto,
                                              currency,
                                            ),
                                            currency,
                                          ),
                                          style: GoogleFonts.manrope(
                                            color: text,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                  if (pedido.encargoPago!.saldo > 0) ...[
                                    const SizedBox(height: 6),
                                    Row(
                                      children: [
                                        Text(
                                          'Saldo encargos (en entrega)',
                                          style: GoogleFonts.manrope(
                                            color: muted,
                                            fontWeight: FontWeight.w600,
                                          ),
                                        ),
                                        const Spacer(),
                                        Text(
                                          _formatAmount(
                                            pedido.amountForDisplay(
                                              pedido.encargoPago!.saldo,
                                              currency,
                                            ),
                                            currency,
                                          ),
                                          style: GoogleFonts.manrope(
                                            color: text,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ],
                                  const SizedBox(height: 6),
                                  Row(
                                    children: [
                                      Text(
                                        'Pagar ahora',
                                        style: GoogleFonts.manrope(
                                          color: muted,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                      const Spacer(),
                                      Text(
                                        _formatAmount(
                                          pedido.amountForDisplay(
                                            pedido.encargoPago!.pagarAhora,
                                            currency,
                                          ),
                                          currency,
                                        ),
                                        style: GoogleFonts.manrope(
                                          color: text,
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                                const SizedBox(height: 6),
                                Row(
                                  children: [
                                    Text(
                                      'Total de la orden',
                                      style: GoogleFonts.manrope(
                                        color: muted,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                    const Spacer(),
                                    Text(
                                      _formatAmount(total, currency),
                                      style: GoogleFonts.manrope(
                                        color: text,
                                        fontSize: 20,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 14),
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(16),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Metodo de pago',
                                  style: GoogleFonts.manrope(
                                    color: text,
                                    fontSize: 16,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  (paymentMethod != null &&
                                          paymentMethod.isNotEmpty)
                                      ? paymentMethod
                                      : 'Sin especificar',
                                  style: GoogleFonts.manrope(
                                    color: text,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  _paymentMethodHint(paymentMethod),
                                  style: GoogleFonts.manrope(
                                    color: muted,
                                    fontSize: 13,
                                  ),
                                ),
                                if (pedido.hasComprobante) ...[
                                  const SizedBox(height: 12),
                                  SizedBox(
                                    width: double.infinity,
                                    child: OutlinedButton.icon(
                                      onPressed: _isLoadingComprobante
                                          ? null
                                          : () =>
                                                _openComprobanteViewer(pedido),
                                      icon: _isLoadingComprobante
                                          ? const SizedBox(
                                              width: 16,
                                              height: 16,
                                              child: CircularProgressIndicator(
                                                strokeWidth: 2,
                                              ),
                                            )
                                          : const Icon(
                                              Icons.receipt_long_rounded,
                                              size: 18,
                                            ),
                                      label: Text(
                                        _isLoadingComprobante
                                            ? 'Cargando comprobante...'
                                            : 'Ver comprobante',
                                        style: GoogleFonts.manrope(
                                          fontWeight: FontWeight.w800,
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                          const SizedBox(height: 14),
                          Container(
                            padding: const EdgeInsets.all(14),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(16),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'Entrega',
                                  style: GoogleFonts.manrope(
                                    color: text,
                                    fontSize: 16,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  'Tipo: ${_deliveryModeLabel(deliveryMode)}',
                                  style: GoogleFonts.manrope(
                                    color: muted,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                if ((deliveryAddress ?? '').isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 6),
                                    child: Text(
                                      'Direccion: $deliveryAddress',
                                      style: GoogleFonts.manrope(
                                        color: text,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                if ((deliveryReference ?? '').isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 10),
                                    child: Container(
                                      width: double.infinity,
                                      padding: const EdgeInsets.all(10),
                                      decoration: BoxDecoration(
                                        color: surfaceAlt.withValues(
                                          alpha: 0.58,
                                        ),
                                        borderRadius: BorderRadius.circular(12),
                                      ),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'Referencia',
                                            style: GoogleFonts.manrope(
                                              color: muted,
                                              fontSize: 11,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                          const SizedBox(height: 3),
                                          Text(
                                            deliveryReference!,
                                            style: GoogleFonts.manrope(
                                              color: text,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                if ((deliveryInstructions ?? '').isNotEmpty)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 8),
                                    child: Container(
                                      width: double.infinity,
                                      padding: const EdgeInsets.all(10),
                                      decoration: BoxDecoration(
                                        color: surfaceAlt.withValues(
                                          alpha: 0.58,
                                        ),
                                        borderRadius: BorderRadius.circular(12),
                                      ),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            'Anotaciones',
                                            style: GoogleFonts.manrope(
                                              color: muted,
                                              fontSize: 11,
                                              fontWeight: FontWeight.w800,
                                            ),
                                          ),
                                          const SizedBox(height: 3),
                                          Text(
                                            deliveryInstructions!,
                                            style: GoogleFonts.manrope(
                                              color: text,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                if (deliveryLat != null && deliveryLng != null)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 6),
                                    child: Text(
                                      'Coordenadas: ${deliveryLat.toStringAsFixed(6)}, ${deliveryLng.toStringAsFixed(6)}',
                                      style: GoogleFonts.manrope(
                                        color: muted,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          if ((orderNotes ?? '').isNotEmpty) ...[
                            const SizedBox(height: 14),
                            Container(
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: surface,
                                borderRadius: BorderRadius.circular(16),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    'Notas del pedido',
                                    style: GoogleFonts.manrope(
                                      color: text,
                                      fontSize: 16,
                                      fontWeight: FontWeight.w800,
                                    ),
                                  ),
                                  const SizedBox(height: 8),
                                  Text(
                                    orderNotes!,
                                    style: GoogleFonts.manrope(
                                      color: muted,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                          if (isReadOnly) ...[
                            const SizedBox(height: 18),
                            Text(
                              'El estado de este pedido solo puede ser actualizado por el vendedor.',
                              style: GoogleFonts.manrope(
                                color: muted,
                                fontSize: 13,
                              ),
                            ),
                            if (data.history.isNotEmpty) ...[
                              const SizedBox(height: 18),
                              Container(
                                padding: const EdgeInsets.all(14),
                                decoration: BoxDecoration(
                                  color: surface,
                                  borderRadius: BorderRadius.circular(16),
                                ),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Tu historial reciente',
                                      style: GoogleFonts.manrope(
                                        color: text,
                                        fontSize: 18,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                    const SizedBox(height: 12),
                                    ...data.history.map(
                                      (historyItem) => Container(
                                        margin: const EdgeInsets.only(
                                          bottom: 10,
                                        ),
                                        padding: const EdgeInsets.symmetric(
                                          horizontal: 14,
                                          vertical: 12,
                                        ),
                                        decoration: BoxDecoration(
                                          color: surfaceAlt,
                                          borderRadius: BorderRadius.circular(
                                            14,
                                          ),
                                        ),
                                        child: Row(
                                          children: [
                                            Expanded(
                                              child: Column(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  Text(
                                                    historyItem.orderId,
                                                    style: GoogleFonts.manrope(
                                                      color: text,
                                                      fontWeight:
                                                          FontWeight.w700,
                                                    ),
                                                  ),
                                                  const SizedBox(height: 2),
                                                  Text(
                                                    historyItem.estado,
                                                    style: GoogleFonts.manrope(
                                                      color: muted,
                                                      fontSize: 12,
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                            Text(
                                              _formatAmount(
                                                historyItem.total,
                                                currency,
                                              ),
                                              style: GoogleFonts.manrope(
                                                color: success,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ],
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ],
                        ],
                      ),
                    ),
                    if (shouldShowNextStepCard)
                      SafeArea(
                        top: false,
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
                          child: Container(
                            padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(16),
                              border: Border.all(
                                color: accent.withValues(alpha: 0.18),
                              ),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.1),
                                  blurRadius: 16,
                                  offset: const Offset(0, 8),
                                ),
                              ],
                            ),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  hasNonCancelAction
                                      ? 'Siguiente paso'
                                      : 'Acciones disponibles',
                                  style: GoogleFonts.manrope(
                                    color: text,
                                    fontSize: 14,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  isDelegationControlTransferred
                                      ? isAwaitingCustomerConfirmation
                                            ? 'Repartidor reporto llegada. En espera de confirmacion del cliente.'
                                            : 'Pedido delegado a repartidor: el avance de ruta depende del repartidor.'
                                      : isDelegatedDelivery
                                      ? isAwaitingDelegateConfirmation
                                            ? 'Delegacion en espera. Debes esperar la confirmacion del repartidor o revocarla si quieres continuar.'
                                            : 'Delegacion creada. En este punto puedes revocar si deseas reasignar el repartidor.'
                                      : hasNonCancelAction
                                      ? 'Selecciona la accion para continuar el pedido.'
                                      : 'Solo puedes cancelar este pedido en este momento.',
                                  style: GoogleFonts.manrope(
                                    color: muted,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                if (isDelegationControlTransferred) ...[
                                  const SizedBox(height: 10),
                                  Container(
                                    width: double.infinity,
                                    padding: const EdgeInsets.all(10),
                                    decoration: BoxDecoration(
                                      color: accent.withValues(alpha: 0.1),
                                      borderRadius: BorderRadius.circular(12),
                                      border: Border.all(
                                        color: accent.withValues(alpha: 0.28),
                                      ),
                                    ),
                                    child: Row(
                                      children: [
                                        Icon(
                                          Icons.info_outline_rounded,
                                          size: 16,
                                          color: accent,
                                        ),
                                        const SizedBox(width: 8),
                                        Expanded(
                                          child: Text(
                                            'El estado del repartidor se actualiza desde el enlace delegado.',
                                            style: GoogleFonts.manrope(
                                              color: text,
                                              fontSize: 12,
                                              fontWeight: FontWeight.w700,
                                            ),
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 10),
                                if (statusActionsForBar.isEmpty)
                                  SizedBox(
                                    width: double.infinity,
                                    child: OutlinedButton.icon(
                                      onPressed: null,
                                      icon: const Icon(
                                        Icons.check_circle_outline_rounded,
                                      ),
                                      label: const Text(
                                        'Sin acciones pendientes',
                                      ),
                                      style: OutlinedButton.styleFrom(
                                        padding: const EdgeInsets.symmetric(
                                          vertical: 12,
                                        ),
                                      ),
                                    ),
                                  )
                                else
                                  Row(
                                    children: [
                                      for (final entry
                                          in statusActionsForBar
                                              .asMap()
                                              .entries)
                                        Expanded(
                                          child: Padding(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 4,
                                            ),
                                            child: Builder(
                                              builder: (context) {
                                                final action = entry.value;
                                                final isPrimary =
                                                    action.status ==
                                                    primaryStatusForBar;
                                                final isMarkEnCaminoBlocked =
                                                    action.status ==
                                                        'en_camino' &&
                                                    isDeliveryOrder &&
                                                    isDelegatedDelivery;
                                                final isDisabled =
                                                    (_isUpdatingStatus &&
                                                        _pendingStatus !=
                                                            action.status) ||
                                                    isMarkEnCaminoBlocked;
                                                final isLoading =
                                                    _isUpdatingStatus &&
                                                    _pendingStatus ==
                                                        action.status;

                                                if (isPrimary) {
                                                  return ElevatedButton.icon(
                                                    onPressed: isDisabled
                                                        ? null
                                                        : () => _handleOrderStatusAction(
                                                            action: action,
                                                            isDeliveryOrder:
                                                                isDeliveryOrder,
                                                            hasActiveDelegation:
                                                                isDelegatedDelivery,
                                                            comercioNombre: data
                                                                .comercioNombre,
                                                            comercioId: pedido
                                                                .comercioId,
                                                            initialDelegatePhone:
                                                                deliveryDelegateInvitedPhone,
                                                          ),
                                                    icon: isLoading
                                                        ? const SizedBox(
                                                            width: 18,
                                                            height: 18,
                                                            child: CircularProgressIndicator(
                                                              strokeWidth: 2,
                                                              valueColor:
                                                                  AlwaysStoppedAnimation<
                                                                    Color
                                                                  >(
                                                                    Colors
                                                                        .white,
                                                                  ),
                                                            ),
                                                          )
                                                        : Icon(
                                                            action.icon,
                                                            size: 18,
                                                          ),
                                                    label: Text(
                                                      action.label,
                                                      style:
                                                          GoogleFonts.manrope(
                                                            fontWeight:
                                                                FontWeight.w800,
                                                            fontSize: 13,
                                                          ),
                                                      overflow:
                                                          TextOverflow.ellipsis,
                                                    ),
                                                    style: ElevatedButton.styleFrom(
                                                      backgroundColor:
                                                          action.color,
                                                      disabledBackgroundColor:
                                                          muted.withValues(
                                                            alpha: 0.22,
                                                          ),
                                                      disabledForegroundColor:
                                                          text.withValues(
                                                            alpha: 0.65,
                                                          ),
                                                      foregroundColor:
                                                          Colors.white,
                                                      padding:
                                                          const EdgeInsets.symmetric(
                                                            vertical: 12,
                                                          ),
                                                      shape: RoundedRectangleBorder(
                                                        borderRadius:
                                                            BorderRadius.circular(
                                                              14,
                                                            ),
                                                      ),
                                                      elevation: 1,
                                                    ),
                                                  );
                                                }

                                                return OutlinedButton.icon(
                                                  onPressed: isDisabled
                                                      ? null
                                                      : () => _handleOrderStatusAction(
                                                          action: action,
                                                          isDeliveryOrder:
                                                              isDeliveryOrder,
                                                          hasActiveDelegation:
                                                              isDelegatedDelivery,
                                                          comercioNombre: data
                                                              .comercioNombre,
                                                          comercioId:
                                                              pedido.comercioId,
                                                          initialDelegatePhone:
                                                              deliveryDelegateInvitedPhone,
                                                        ),
                                                  icon: isLoading
                                                      ? SizedBox(
                                                          width: 18,
                                                          height: 18,
                                                          child: CircularProgressIndicator(
                                                            strokeWidth: 2,
                                                            valueColor:
                                                                AlwaysStoppedAnimation<
                                                                  Color
                                                                >(action.color),
                                                          ),
                                                        )
                                                      : Icon(
                                                          action.icon,
                                                          size: 18,
                                                        ),
                                                  label: Text(
                                                    action.label,
                                                    style: GoogleFonts.manrope(
                                                      fontWeight:
                                                          FontWeight.w800,
                                                      fontSize: 13,
                                                    ),
                                                    overflow:
                                                        TextOverflow.ellipsis,
                                                  ),
                                                  style: OutlinedButton.styleFrom(
                                                    foregroundColor:
                                                        action.color,
                                                    side: BorderSide(
                                                      color: action.color
                                                          .withValues(
                                                            alpha: 0.55,
                                                          ),
                                                    ),
                                                    disabledForegroundColor:
                                                        text.withValues(
                                                          alpha: 0.45,
                                                        ),
                                                    padding:
                                                        const EdgeInsets.symmetric(
                                                          vertical: 12,
                                                        ),
                                                    shape: RoundedRectangleBorder(
                                                      borderRadius:
                                                          BorderRadius.circular(
                                                            14,
                                                          ),
                                                    ),
                                                  ),
                                                );
                                              },
                                            ),
                                          ),
                                        ),
                                    ],
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ),
                  ],
                );
              },
            ),
          ),
          if (_showSuccessOverlay)
            Positioned.fill(
              child: IgnorePointer(
                child: Container(
                  color: Colors.black.withValues(alpha: 0.45),
                  alignment: Alignment.center,
                  child: FadeTransition(
                    opacity: overlayAnimation,
                    child: ScaleTransition(
                      scale: overlayAnimation,
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 28,
                          vertical: 24,
                        ),
                        decoration: BoxDecoration(
                          color: const Color(0xFF0F2617),
                          borderRadius: BorderRadius.circular(28),
                          border: Border.all(color: const Color(0xFF27C46B)),
                          boxShadow: const [
                            BoxShadow(
                              color: Color(0x5527C46B),
                              blurRadius: 24,
                              spreadRadius: 3,
                            ),
                          ],
                        ),
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(
                              Icons.check_circle_rounded,
                              size: 92,
                              color: Color(0xFF3CE17D),
                            ),
                            const SizedBox(height: 12),
                            Text(
                              _overlayStatus == null
                                  ? 'Pedido actualizado'
                                  : 'Pedido ${_statusLabel(_overlayStatus)}',
                              style: GoogleFonts.manrope(
                                color: Colors.white,
                                fontSize: 24,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _OrderViewData {
  const _OrderViewData({
    required this.pedido,
    required this.comercioNombre,
    this.businessLatitude,
    this.businessLongitude,
    this.businessLogoUrl,
    this.delegatedCourierAlias,
    this.moneda,
    this.history = const <_HistoryOrderViewData>[],
  });

  final PedidoModel pedido;
  final String comercioNombre;
  final double? businessLatitude;
  final double? businessLongitude;
  final String? businessLogoUrl;
  final String? delegatedCourierAlias;
  final String? moneda;
  final List<_HistoryOrderViewData> history;
}

class _HistoryOrderViewData {
  const _HistoryOrderViewData({
    required this.orderId,
    required this.estado,
    required this.total,
  });

  final String orderId;
  final String estado;
  final double total;
}

class _OrderStatusAction {
  const _OrderStatusAction({
    required this.status,
    required this.label,
    required this.icon,
    required this.color,
  });

  final String status;
  final String label;
  final IconData icon;
  final Color color;
}

class _DeliveryExecutionModeSheet extends StatelessWidget {
  const _DeliveryExecutionModeSheet();

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;
    final surface = theme.cardColor;
    final text = colorScheme.onSurface;
    final muted = colorScheme.onSurfaceVariant;

    return SafeArea(
      top: false,
      child: Container(
        decoration: BoxDecoration(
          color: surface,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.18),
              blurRadius: 24,
              offset: const Offset(0, -6),
            ),
          ],
        ),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 12, 18, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Center(
                child: Container(
                  width: 46,
                  height: 5,
                  decoration: BoxDecoration(
                    color: muted.withValues(alpha: 0.28),
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
              ),
              const SizedBox(height: 16),
              Text(
                'Como quieres gestionar esta entrega?',
                style: GoogleFonts.manrope(
                  color: text,
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                  height: 1.05,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                'Elige una forma de continuar antes de marcar el pedido en camino.',
                style: GoogleFonts.manrope(
                  color: muted,
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 16),
              _DeliveryExecutionOptionCard(
                title: 'Gestionar yo mismo',
                description:
                    'Sigues con el flujo normal del pedido y controlas la entrega desde el comercio.',
                icon: Icons.storefront_rounded,
                accent: const Color(0xFF2563EB),
                actionLabel: 'Continuar manualmente',
                onTap: () => Navigator.of(context).pop('self'),
              ),
              const SizedBox(height: 12),
              _DeliveryExecutionOptionCard(
                title: 'Delegar repartidor',
                description:
                    'Generamos un enlace por WhatsApp para que un repartidor externo acepte y gestione la ruta.',
                icon: Icons.delivery_dining_rounded,
                accent: const Color(0xFF16A34A),
                actionLabel: 'Delegar ahora',
                onTap: () => Navigator.of(context).pop('delegate'),
              ),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                child: TextButton(
                  onPressed: () => Navigator.of(context).pop(),
                  child: Text(
                    'Cancelar',
                    style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DeliveryExecutionOptionCard extends StatelessWidget {
  const _DeliveryExecutionOptionCard({
    required this.title,
    required this.description,
    required this.icon,
    required this.accent,
    required this.actionLabel,
    required this.onTap,
  });

  final String title;
  final String description;
  final IconData icon;
  final Color accent;
  final String actionLabel;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final text = colorScheme.onSurface;
    final muted = colorScheme.onSurfaceVariant;

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Ink(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: accent.withValues(alpha: 0.28)),
            gradient: LinearGradient(
              colors: [
                accent.withValues(alpha: 0.11),
                accent.withValues(alpha: 0.04),
              ],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
          ),
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    width: 42,
                    height: 42,
                    decoration: BoxDecoration(
                      color: accent.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Icon(icon, color: accent, size: 22),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      title,
                      style: GoogleFonts.manrope(
                        color: text,
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ),
                  Icon(Icons.arrow_forward_rounded, color: accent, size: 20),
                ],
              ),
              const SizedBox(height: 10),
              Text(
                description,
                style: GoogleFonts.manrope(
                  color: muted,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  height: 1.35,
                ),
              ),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 8,
                ),
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      actionLabel,
                      style: GoogleFonts.manrope(
                        color: accent,
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(width: 6),
                    Icon(Icons.chevron_right_rounded, color: accent, size: 16),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
