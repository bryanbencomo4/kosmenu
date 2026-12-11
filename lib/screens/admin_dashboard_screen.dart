import 'dart:async';
import 'dart:convert';

import 'package:fl_chart/fl_chart.dart';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/models/category.dart';
import 'package:kosmenu_app/models/comercio.dart';
import 'package:kosmenu_app/models/business_schedule.dart';
import 'package:kosmenu_app/models/merchant_panel.dart';
import 'package:kosmenu_app/models/pedido.dart';
import 'package:kosmenu_app/services/billing_service.dart';
import 'package:kosmenu_app/services/merchant_orders_repository.dart';
import 'package:kosmenu_app/services/merchant_browser_notifications.dart';
import 'package:kosmenu_app/services/merchant_presence.dart';
import 'package:kosmenu_app/services/merchant_session.dart';
import 'package:kosmenu_app/services/order_manager_service.dart';
import 'package:kosmenu_app/screens/ai_credits_screen.dart';
import 'package:kosmenu_app/screens/auth_screen.dart';
import 'package:kosmenu_app/screens/billing_plan_screen.dart';
import 'package:kosmenu_app/screens/business_setup_screen.dart';
import 'package:kosmenu_app/screens/business_hours_screen.dart';
import 'package:kosmenu_app/screens/encargo_config_screen.dart';
import 'package:kosmenu_app/screens/account_settings_screen.dart';
import 'package:kosmenu_app/screens/comercio_staff_screen.dart';
import 'package:kosmenu_app/screens/magic_onboarding_screen.dart';
import 'package:kosmenu_app/screens/merchant_client_profile_screen.dart';
import 'package:kosmenu_app/screens/order_detail_screen.dart';
import 'package:kosmenu_app/screens/chat_conversations_screen.dart';
import 'package:kosmenu_app/screens/spa_appointments_screen.dart';
import 'package:kosmenu_app/screens/assistant_builder_screen.dart';
import 'package:kosmenu_app/services/merchant_deep_link.dart';
import 'package:kosmenu_app/services/merchant_shell_history.dart';
import 'package:kosmenu_app/screens/product_form_screen.dart';
import 'package:kosmenu_app/screens/qr_generator_screen.dart';
import 'package:kosmenu_app/screens/delivery_settings_screen.dart';
import 'package:kosmenu_app/screens/kiosk_home_settings_screen.dart';
import 'package:kosmenu_app/widgets/branded_loading_screen.dart';
import 'package:kosmenu_app/widgets/kitchen_order/kitchen_order_widgets.dart';
import 'package:kosmenu_app/utils/merchant_business_day.dart';
import 'package:kosmenu_app/utils/merchant_sales_money.dart';
import 'package:kosmenu_app/widgets/merchant_dashboard_home.dart';
import 'package:kosmenu_app/widgets/merchant_dashboard_pages.dart';
import 'package:kosmenu_app/widgets/merchant_dashboard_shell.dart';
import 'package:share_plus/share_plus.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

void goToMerchantDashboard(BuildContext context) {
  final scope = MerchantShellScope.maybeOf(context);
  if (scope != null) {
    scope.goHome(resetContent: true);
    return;
  }

  Navigator.of(context, rootNavigator: true).pushAndRemoveUntil(
    MaterialPageRoute<void>(builder: (_) => const AdminDashboardScreen()),
    (route) => false,
  );
}

class AdminDashboardScreen extends StatefulWidget {
  const AdminDashboardScreen({super.key});

  @override
  State<AdminDashboardScreen> createState() => _AdminDashboardScreenState();
}

class _AdminDashboardScreenState extends State<AdminDashboardScreen>
    with WidgetsBindingObserver {
  static const int _liveOrdersWindow = 150;
  static const Color _dashboardBg = Color(0xFFF8F7FC);
  static const Color _purple = Color(0xFF6D28D9);
  static const Color _darkText = Color(0xFF11183C);
  static const Color _mutedText = Color(0xFF6B6F92);
  static const Color _green = Color(0xFF16A34A);
  static const Color _orange = Color(0xFFF97316);

  late Future<_DashboardSnapshot> _snapshotFuture;
  late Stream<List<PedidoModel>> _ordersStream;

  StreamSubscription<List<PedidoModel>>? _ordersSubscription;
  StreamSubscription<AuthState>? _authStateSubscription;

  bool _isUpdatingBusinessOnline = false;
  bool _businessOnline = true;
  bool _didPrimeOnlineSwitch = false;
  bool _requiresPaymentToPublish = false;
  bool _didLoadBillingGate = false;

  bool _didPrimeOrderAlert = false;
  Set<String> _seenOrderIds = <String>{};
  List<PedidoModel> _latestOrders = const <PedidoModel>[];

  /// Ids removed by hard-delete so paginated Pedidos caches drop them
  /// immediately even before realtime catches up.
  final Set<String> _purgedOrderIds = <String>{};

  /// Orders for the selected sales range (plus today), fetched on demand so
  /// the realtime stream only has to carry the most recent orders.
  List<PedidoModel> _metricsOrders = const <PedidoModel>[];
  int _metricsGeneration = 0;
  DateTime? _earliestOrderAt;
  int? _totalOrdersCount;
  DateTime? _totalOrdersCountedAt;
  List<PedidoModel>? _clientOrders;
  bool _clientOrdersLoading = false;
  final Map<String, String> _optimisticStatusByOrderId = <String, String>{};

  MagicOnboardingResult? _recentCatalogResult;
  Timer? _recentCatalogTimer;
  Timer? _ordersPublishTimer;
  Timer? _ordersReconnectTimer;
  Timer? _ordersReconcileTimer;
  bool _isReconcilingOrders = false;
  int _ordersReconnectAttempts = 0;
  bool _isRecoveringOrdersAuth = false;
  bool _isRestartingOrdersStream = false;
  _SalesRange _selectedSalesRange = _SalesRange.lastWeek;
  DateTimeRange? _customSalesRange;
  /// `all` | `usd_estimate` | currency code (COP, VES, USD…)
  String _chartCurrencyFilter = 'all';
  /// Business primary currency (`comercios.moneda`), used for converted totals.
  String _businessCurrency = 'COP';
  /// Units of each currency per 1 USD (business + market), same as admin.
  Map<String, double> _unitsPerUsd = const <String, double>{};
  MerchantOrdersSeedFilter? _ordersSeedFilter;
  int _ordersSeedRevision = 0;
  final GlobalKey<ScaffoldState> _scaffoldKey = GlobalKey<ScaffoldState>();
  GlobalKey<NavigatorState> _contentNavKey = GlobalKey<NavigatorState>();
  final GlobalKey _salesSectionKey = GlobalKey();
  final ValueNotifier<int> _shellRevision = ValueNotifier<int>(0);
  String _billingPlanName = 'Profesional';
  bool _hideGrowBanner = false;
  bool _sidebarCollapsed = false;
  MerchantNavDestination _selectedNav = MerchantNavDestination.home;
  bool _shellHasPushedRoute = false;
  int _contentOverlayDepth = 0;
  /// Deep-link section kept until role/template settles (e.g. Spa `/panel/citas`).
  String? _pendingBrowserSection;
  ComercioModel? _cachedComercio;
  late NavigatorObserver _contentNavObserver;

  bool get _hasComercioId => SupabaseConfig.hasCurrentComercioId;

  bool _canShowAssistedOrderFab(
    _DashboardSnapshot? dashboardData,
    double screenWidth,
  ) {
    if (dashboardData == null ||
        _selectedNav != MerchantNavDestination.home ||
        _shellHasPushedRoute) {
      return false;
    }
    // Mesero: always show (phone + tablet/web) — it's their only job.
    if (MerchantSession.isMesero) return true;
    // Existing restaurants: keep the mobile FAB for every staff role.
    return screenWidth < 720;
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _contentNavObserver = _DashboardContentNavObserver(_onContentStackChanged);
    MerchantShellHistory.attach(onLocation: _onBrowserLocation);
    _restoreNavFromBrowserRoute();
    _snapshotFuture = _fetchSnapshot();
    _ordersStream = _buildOrdersStream();
    _bindAuthStateRecovery();
    _subscribeToOrders();
    _ordersReconcileTimer = Timer.periodic(const Duration(seconds: 60), (_) {
      unawaited(_reconcileRecentOrders());
    });
    unawaited(_refreshBillingGate());
    WidgetsBinding.instance.addPostFrameCallback((_) {
      unawaited(_openPendingMerchantOrder());
      unawaited(_openPendingChatConversation());
      unawaited(_loadMetricsOrders());
      unawaited(_loadTotalOrdersCount());
      // Do not rewrite a deep link (e.g. /panel/citas) before the spa template
      // is known — that would wipe the pending section to home.
      if (_pendingBrowserSection == null) {
        _syncBrowserHistory(push: false);
      }
    });
  }

  void _bindAuthStateRecovery() {
    _authStateSubscription?.cancel();
    _authStateSubscription = Supabase.instance.client.auth.onAuthStateChange
        .listen((event) {
          if (!mounted || !_hasComercioId) return;

          final authEvent = event.event;
          if (authEvent == AuthChangeEvent.signedIn ||
              authEvent == AuthChangeEvent.tokenRefreshed) {
            unawaited(_restartOrdersRealtime());
          }
        });
  }

  bool _isRealtimeJwtExpiredError(Object error) {
    final message = error.toString().toLowerCase();
    return message.contains('invalidjwttoken') ||
        message.contains('token has expired') ||
        (message.contains('realtimesubscribestatus.channelerror') &&
            message.contains('jwt'));
  }

  bool _isUnrecoverableAuthError(Object error) {
    final message = error.toString().toLowerCase();
    return message.contains('refresh token') ||
        message.contains('invalid_grant') ||
        message.contains('invalid refresh token') ||
        message.contains('jwt expired');
  }

  String _ordersErrorSubtitle(Object? error) {
    if (error == null) {
      return 'Intenta de nuevo en unos segundos.';
    }

    if (_isRealtimeJwtExpiredError(error)) {
      return 'La sesion de tiempo real expiro. Reintentaremos conectar automaticamente.';
    }

    return '$error';
  }

  Future<void> _restartOrdersRealtime() async {
    if (!mounted || !_hasComercioId || _isRestartingOrdersStream) return;

    _isRestartingOrdersStream = true;
    try {
      setState(() {
        _ordersStream = _buildOrdersStream();
      });
      _subscribeToOrders();
    } finally {
      _isRestartingOrdersStream = false;
    }
  }

  bool _isRealtimeTransientError(Object error) {
    final message = error.toString().toLowerCase();
    return message.contains('realtimesubscribestatus.timedout') ||
        message.contains('realtimesubscribestatus.channelerror') ||
        message.contains('websocket');
  }

  Future<void> _forceSignOutAfterAuthFailure(String reason) async {
    debugPrint('Cerrando sesion por error de auth realtime: $reason');
    try {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text(
              'Tu sesion expiro. Inicia sesion nuevamente para continuar.',
            ),
          ),
        );
      }
      await Future<void>.delayed(const Duration(milliseconds: 700));
      await Supabase.instance.client.auth.signOut();
      SupabaseConfig.clearCurrentComercioId();
      clearMerchantPresence();
      if (!mounted) return;
      // Without this the merchant stays on a dashboard that has no session
      // left to query with.
      returnToAuthGate(context);
    } catch (signOutError) {
      debugPrint('No se pudo cerrar sesion automaticamente: $signOutError');
    }
  }

  Future<void> _recoverOrdersAuthIfNeeded(Object error) async {
    if (_isRecoveringOrdersAuth || !_hasComercioId) return;
    if (!_isRealtimeJwtExpiredError(error)) return;

    _isRecoveringOrdersAuth = true;
    try {
      final client = Supabase.instance.client;
      final session = client.auth.currentSession;
      final refreshToken = session?.refreshToken ?? '';

      if (refreshToken.isEmpty) {
        await _forceSignOutAfterAuthFailure('refresh-token-missing');
        return;
      }

      await client.auth.refreshSession();

      await _restartOrdersRealtime();
    } catch (recoverError) {
      debugPrint('No se pudo recuperar auth realtime: $recoverError');
      if (_isUnrecoverableAuthError(recoverError)) {
        await _forceSignOutAfterAuthFailure(recoverError.toString());
      }
    } finally {
      _isRecoveringOrdersAuth = false;
    }
  }

  @override
  void dispose() {
    MerchantShellHistory.detach();
    WidgetsBinding.instance.removeObserver(this);
    _ordersSubscription?.cancel();
    _authStateSubscription?.cancel();
    _recentCatalogTimer?.cancel();
    _ordersPublishTimer?.cancel();
    _ordersReconnectTimer?.cancel();
    _ordersReconcileTimer?.cancel();
    _shellRevision.dispose();
    super.dispose();
  }

  Future<_DashboardSnapshot> _fetchSnapshot() async {
    if (!_hasComercioId) {
      return const _DashboardSnapshot(
        comercio: ComercioModel(id: '', nombre: 'Comercio'),
        categoryCount: 0,
        productCount: 0,
        lastDayRevenue: 0,
      );
    }

    final client = Supabase.instance.client;
    final now = DateTime.now();
    final todayWindow = merchantTodayBusinessWindow(now);
    final todayStart = todayWindow.startInclusive;
    final yesterdayStart = todayStart.subtract(const Duration(days: 1));
    final comercioFuture = client
        .from('comercios')
        .select()
        .eq('id', SupabaseConfig.currentComercioId)
        .limit(1)
        .maybeSingle();
    final categoriasFuture = client
        .from('categorias')
        .select('id')
        .eq('comercio_id', SupabaseConfig.currentComercioId);
    final productosFuture = client
        .from('productos')
        .select('id, imagen_url')
        .eq('comercio_id', SupabaseConfig.currentComercioId);
    final creditsFuture = client.functions.invoke(
      'get-ai-credits',
      method: HttpMethod.get,
      queryParameters: <String, String>{
        'commerce_id': SupabaseConfig.currentComercioId,
      },
    );
    final analyticsFuture = _loadAnalytics(client);
    final marketRatesFuture = () async {
      try {
        return await client
            .from('global_market_rates')
            .select('bcv_rate, p2p_binance_rate, payload')
            .order('updated_at', ascending: false)
            .limit(1)
            .maybeSingle();
      } catch (_) {
        return null;
      }
    }();
    final yesterdayOrdersFuture = client
        .from('pedidos')
        .select(
          'id, comercio_id, total, detalles, estado, created_at, archived_at',
        )
        .eq('comercio_id', SupabaseConfig.currentComercioId)
        .filter('archived_at', 'is', null)
        .gte('created_at', yesterdayStart.toIso8601String())
        .lt('created_at', todayStart.toIso8601String());

    final results = await Future.wait<dynamic>([
      comercioFuture,
      categoriasFuture,
      productosFuture,
      creditsFuture,
      yesterdayOrdersFuture,
      analyticsFuture,
      marketRatesFuture,
    ]).timeout(
      const Duration(seconds: 20),
      onTimeout: () => throw TimeoutException(
        'El panel tardó demasiado en cargar. Reintenta.',
      ),
    );

    final comercio = ComercioModel.fromMap(
      Map<String, dynamic>.from(
        (results[0] as Map?) ?? const <String, dynamic>{},
      ),
    );
    MerchantSession.setOperationTemplate(comercio.assistantOperationTemplate);
    // Template may unlock Spa Citas / deep links that were pending on boot.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _applyPendingBrowserRouteIfReady();
    });

    if (comercio.id.trim().isNotEmpty) {
      _cachedComercio = comercio;
      SupabaseConfig.setCurrentComercioId(comercio.id, slug: comercio.slug);
      if (_metricsGeneration == 0) unawaited(_loadMetricsOrders());
      if (_totalOrdersCount == null) unawaited(_loadTotalOrdersCount());
      syncMerchantPresence(
        name: comercio.nombre,
        logoUrl: comercio.logoUrl,
        slug: comercio.slug,
      );
    }

    final creditsResponse = results[3] as FunctionResponse;
    final creditsPayload = _functionResponseMap(creditsResponse.data);
    final aiCreditsBalance = _toDoubleSafe(creditsPayload['credits_balance']);
    final aiCreditsUsed = _toDoubleSafe(creditsPayload['credits_used']);

    final yesterdayOrders = (results[4] as List<dynamic>)
        .map(
          (row) => PedidoModel.fromMap(Map<String, dynamic>.from(row as Map)),
        )
        .where((pedido) => !pedido.hasParseError)
        .toList(growable: false);

    final yesterdayActiveOrders = yesterdayOrders
        .where((pedido) => pedido.statusBucket != OrderStatusBucket.canceled)
        .toList(growable: false);
    final lastDayRevenue = yesterdayActiveOrders.fold<double>(
      0,
      (sum, pedido) => sum + (pedido.total ?? 0),
    );
    final yesterdayTotalOrders = yesterdayActiveOrders.length;
    final yesterdayCompletedOrders = yesterdayActiveOrders
        .where((pedido) => pedido.statusBucket == OrderStatusBucket.completed)
        .length;
    final yesterdayPendingOrders = yesterdayActiveOrders
        .where((pedido) => pedido.statusBucket == OrderStatusBucket.pending)
        .length;
    final yesterdayCanceledOrders = yesterdayOrders
        .where((pedido) => pedido.statusBucket == OrderStatusBucket.canceled)
        .length;
    final yesterdayUniqueCustomers = _uniqueCustomerCount(
      yesterdayActiveOrders,
    );
    final productRows = results[2] as List<dynamic>;
    final productsWithImages = productRows.where((row) {
      final map = Map<String, dynamic>.from(row as Map);
      return (map['imagen_url']?.toString().trim() ?? '').isNotEmpty;
    }).length;
    final comercioRow = Map<String, dynamic>.from(
      (results[0] as Map?) ?? const <String, dynamic>{},
    );
    final marketRow = results[6] is Map
        ? Map<String, dynamic>.from(results[6] as Map)
        : null;
    _unitsPerUsd = resolveMerchantUnitsPerUsd(
      comercioRow: comercioRow,
      marketRow: marketRow,
    );
    final rawMoneda = normalizeMerchantCurrency(
      comercioRow['moneda']?.toString(),
      fallback: 'COP',
    );
    _businessCurrency = rawMoneda.isEmpty ? 'COP' : rawMoneda;
    final hasLocation =
        comercioRow['latitud'] != null ||
        comercioRow['longitud'] != null ||
        (comercioRow['direccion']?.toString().trim() ?? '').isNotEmpty;
    final schedule = BusinessSchedule.fromJson(comercioRow['horarios']);
    final analytics = results[5] is MenuAnalyticsSummary
        ? results[5] as MenuAnalyticsSummary
        : const MenuAnalyticsSummary();

    return _DashboardSnapshot(
      comercio: comercio,
      categoryCount: (results[1] as List<dynamic>).length,
      productCount: productRows.length,
      productsWithImages: productsWithImages,
      hasLocation: hasLocation,
      schedule: schedule,
      analytics: analytics,
      aiCreditsBalance: aiCreditsBalance,
      aiCreditsUsed: aiCreditsUsed,
      lastDayRevenue: lastDayRevenue,
      yesterdayTotalOrders: yesterdayTotalOrders,
      yesterdayCompletedOrders: yesterdayCompletedOrders,
      yesterdayPendingOrders: yesterdayPendingOrders,
      yesterdayCanceledOrders: yesterdayCanceledOrders,
      yesterdayUniqueCustomers: yesterdayUniqueCustomers,
    );
  }

  Stream<List<PedidoModel>> _buildOrdersStream() {
    if (!_hasComercioId) {
      return Stream<List<PedidoModel>>.value(const <PedidoModel>[]);
    }

    return Supabase.instance.client
        .from('pedidos')
        .stream(primaryKey: ['id'])
        .eq('comercio_id', SupabaseConfig.currentComercioId)
        .order('created_at', ascending: false)
        .limit(_liveOrdersWindow)
        .map(
          (rows) => rows
              .map((row) => PedidoModel.fromMap(Map<String, dynamic>.from(row)))
              .toList(growable: false),
        );
  }

  void _handleOrdersUpdate(List<PedidoModel> orders) {
    if (!mounted) return;
    if (_optimisticStatusByOrderId.isNotEmpty) {
      for (final pedido in orders) {
        final optimistic = _optimisticStatusByOrderId[pedido.id];
        if (optimistic == null) continue;

        final serverStatus = _normalizeStatusString(pedido.estado);
        final optimisticStatus = _normalizeStatusString(optimistic);
        if (serverStatus == optimisticStatus) {
          _optimisticStatusByOrderId.remove(pedido.id);
        }
      }
    }

    _latestOrders = _purgedOrderIds.isEmpty
        ? orders
        : orders
              .where((order) => !_purgedOrderIds.contains(order.id))
              .toList(growable: false);
    _ordersPublishTimer ??= Timer(const Duration(milliseconds: 250), () {
      _ordersPublishTimer = null;
      if (!mounted) return;
      final range = _resolveSalesRangeWindow(const <PedidoModel>[]);
      final todayStart = _startOfDay(DateTime.now());
      final tomorrow = _endOfDayExclusive(DateTime.now());
      _metricsOrders = MerchantOrdersRepository.mergeMetricsOrders(
        fetched: _metricsOrders,
        live: _latestOrders,
        startInclusive: range.startInclusive,
        endExclusive: range.endExclusive,
        todayStart: todayStart,
        tomorrow: tomorrow,
      );
      _bumpShell();
    });
    final validOrders = _latestOrders.where((order) => !order.hasParseError);
    final currentIds = validOrders.map((e) => e.id).toSet();

    if (!_didPrimeOrderAlert) {
      _seenOrderIds = currentIds;
      _didPrimeOrderAlert = true;
      return;
    }

    final newOrders = validOrders.where((e) => !_seenOrderIds.contains(e.id));
    _seenOrderIds = currentIds;

    if (newOrders.isEmpty || !mounted) return;

    final newest = newOrders.first;
    final orderLabel = newest.orderId ?? newest.id;
    for (final pedido in newOrders) {
      showMerchantBrowserNotification(
        pedido.orderId ?? pedido.id,
        pedido.orderId ?? pedido.id,
      );
    }
    final statusBucket = newest.statusBucket;
    SystemSound.play(SystemSoundType.alert);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        content: Text(
          'Nuevo pedido recibido: $orderLabel · ${statusBucket.label}',
        ),
      ),
    );
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      unawaited(_reconcileRecentOrders());
    }
  }

  Future<void> _reconcileRecentOrders() async {
    if (!mounted || !_hasComercioId || _isReconcilingOrders) return;
    final lifecycle = WidgetsBinding.instance.lifecycleState;
    if (lifecycle != null && lifecycle != AppLifecycleState.resumed) return;
    _isReconcilingOrders = true;
    final comercioId = SupabaseConfig.currentComercioId;
    try {
      final rows = await Supabase.instance.client
          .from('pedidos')
          .select('*')
          .eq('comercio_id', comercioId)
          .order('created_at', ascending: false)
          .limit(_liveOrdersWindow);
      if (!mounted || comercioId != SupabaseConfig.currentComercioId) return;
      _handleOrdersUpdate(
        rows.map(PedidoModel.fromMap).toList(growable: false),
      );
    } catch (error) {
      unawaited(_recoverOrdersAuthIfNeeded(error));
    } finally {
      _isReconcilingOrders = false;
    }
  }

  void _subscribeToOrders() {
    _ordersSubscription?.cancel();
    _ordersSubscription = _ordersStream.listen(
      (orders) {
        _ordersReconnectAttempts = 0;
        _ordersReconnectTimer?.cancel();
        _ordersReconnectTimer = null;
        _handleOrdersUpdate(orders);
      },
      onError: (Object error, StackTrace stackTrace) {
        debugPrint('Orders stream error: $error');
        unawaited(_recoverOrdersAuthIfNeeded(error));
        if (_isRealtimeTransientError(error) &&
            !_isRealtimeJwtExpiredError(error)) {
          final delaySeconds = switch (_ordersReconnectAttempts++) {
            0 => 5,
            1 => 10,
            2 => 20,
            _ => 60,
          };
          _ordersReconnectTimer ??= Timer(Duration(seconds: delaySeconds), () {
            _ordersReconnectTimer = null;
            if (mounted) unawaited(_restartOrdersRealtime());
          });
        }
      },
    );
  }

  Future<void> _refreshDashboard() async {
    if (!mounted) return;
    setState(() {
      _snapshotFuture = _fetchSnapshot();
      _ordersStream = _buildOrdersStream();
      _clientOrders = null;
    });
    _subscribeToOrders();
    unawaited(_loadMetricsOrders());
    unawaited(_loadTotalOrdersCount());
    await _refreshBillingGate();
  }

  Future<void> _loadMetricsOrders() async {
    if (!mounted || !_hasComercioId) return;
    final comercioId = SupabaseConfig.currentComercioId;
    final generation = ++_metricsGeneration;
    try {
      if (_selectedSalesRange == _SalesRange.allTime) {
        _earliestOrderAt ??=
            await MerchantOrdersRepository.fetchEarliestCreatedAt(
              comercioId: comercioId,
            );
      }
      final now = DateTime.now();
      final todayStart = _startOfDay(now);
      final tomorrow = _endOfDayExclusive(now);
      final range = _resolveSalesRangeWindow(const <PedidoModel>[]);
      final coversToday =
          !range.startInclusive.isAfter(todayStart) &&
          !range.endExclusive.isBefore(tomorrow);

      final batches = await Future.wait<List<PedidoModel>>([
        MerchantOrdersRepository.fetchBetween(
          comercioId: comercioId,
          startInclusive: range.startInclusive,
          endExclusive: range.endExclusive,
        ),
        if (!coversToday)
          MerchantOrdersRepository.fetchBetween(
            comercioId: comercioId,
            startInclusive: todayStart,
            endExclusive: tomorrow,
          ),
      ]);
      if (!mounted || generation != _metricsGeneration) return;
      final byId = <String, PedidoModel>{
        for (final batch in batches)
          for (final pedido in batch) pedido.id: pedido,
      };
      setState(() {
        _metricsOrders = MerchantOrdersRepository.mergeMetricsOrders(
          fetched: byId.values,
          live: _latestOrders,
          startInclusive: range.startInclusive,
          endExclusive: range.endExclusive,
          todayStart: todayStart,
          tomorrow: tomorrow,
        );
      });
      _bumpShell();
    } catch (error) {
      debugPrint('Metrics orders load failed: $error');
    }
  }

  Future<void> _loadTotalOrdersCount() async {
    if (!mounted || !_hasComercioId) return;
    try {
      final countedAt = DateTime.now().toUtc();
      final count = await MerchantOrdersRepository.countOrders(
        comercioId: SupabaseConfig.currentComercioId,
      );
      if (!mounted) return;
      setState(() {
        _totalOrdersCount = count;
        _totalOrdersCountedAt = countedAt;
      });
      _bumpShell();
    } catch (error) {
      debugPrint('Orders count load failed: $error');
    }
  }

  Future<void> _loadClientOrders() async {
    if (!mounted || !_hasComercioId || _clientOrdersLoading) return;
    _clientOrdersLoading = true;
    try {
      final orders = await MerchantOrdersRepository.fetchClientSummaries(
        comercioId: SupabaseConfig.currentComercioId,
      );
      if (!mounted) return;
      setState(() => _clientOrders = orders);
      _bumpShell();
    } catch (error) {
      debugPrint('Client orders load failed: $error');
    } finally {
      _clientOrdersLoading = false;
    }
  }

  /// Fetched rows with fresher live rows (and optimistic statuses) on top.
  List<PedidoModel> _mergeWithLive(
    Iterable<PedidoModel> fetched,
    List<PedidoModel> live,
  ) {
    final byId = <String, PedidoModel>{
      for (final pedido in fetched) pedido.id: pedido,
    };
    for (final pedido in live) {
      byId[pedido.id] = pedido;
    }
    return byId.values.toList(growable: false);
  }

  int _menuOrdersCount(List<PedidoModel> live) {
    final total = _totalOrdersCount;
    final countedAt = _totalOrdersCountedAt;
    if (total == null || countedAt == null) return live.length;
    final arrivedSince = live
        .where((pedido) => pedido.createdAt?.isAfter(countedAt) ?? false)
        .length;
    final count = total + arrivedSince;
    return count < live.length ? live.length : count;
  }

  Map<String, dynamic>? _asStringKeyedMap(dynamic value) {
    if (value is Map<String, dynamic>) return value;
    if (value is Map) {
      return value.map((key, item) => MapEntry('$key', item));
    }
    if (value is String) {
      final trimmed = value.trim();
      if (trimmed.isEmpty) return null;
      try {
        final decoded = jsonDecode(trimmed);
        return _asStringKeyedMap(decoded);
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  Future<MenuAnalyticsSummary> _loadAnalytics(SupabaseClient client) async {
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return const MenuAnalyticsSummary();

    try {
      final payload = await client.rpc(
        'get_menu_analytics_summary',
        params: {'p_comercio_id': comercioId, 'p_days': 30},
      );
      final map = _asStringKeyedMap(payload);
      if (map != null) {
        final summary = MenuAnalyticsSummary.fromMap(map);
        if (summary.hasTraffic || summary.orders > 0) return summary;
      }
    } catch (error) {
      debugPrint('menu analytics rpc failed: $error');
    }

    try {
      return await _loadAnalyticsFallback(client, comercioId);
    } catch (error) {
      debugPrint('menu analytics fallback failed: $error');
      return const MenuAnalyticsSummary();
    }
  }

  /// Lightweight client-side summary when the RPC is unavailable so Visitas
  /// still populate without pulling full event payloads.
  Future<MenuAnalyticsSummary> _loadAnalyticsFallback(
    SupabaseClient client,
    String comercioId,
  ) async {
    final since = DateTime.now().toUtc().subtract(const Duration(days: 30));
    final rows = await client
        .from('menu_analytics_events')
        .select('event_type, created_at')
        .eq('comercio_id', comercioId)
        .gte('created_at', since.toIso8601String())
        .limit(5000);

    var visits = 0;
    var scans = 0;
    var productViews = 0;
    var addToCart = 0;
    var checkouts = 0;
    final now = DateTime.now().toUtc();
    final todayEnd = merchantBusinessDayEndExclusive(now);
    final dayKeys = List<String>.generate(7, (index) {
      final start = todayEnd.subtract(Duration(days: 7 - index));
      final label = merchantBusinessDayLabelDate(start);
      return '${label.year.toString().padLeft(4, '0')}-'
          '${label.month.toString().padLeft(2, '0')}-'
          '${label.day.toString().padLeft(2, '0')}';
    });
    final visitsByDay = List<int>.filled(7, 0);

    for (final raw in rows as List<dynamic>) {
      final row = Map<String, dynamic>.from(raw as Map);
      final type = '${row['event_type'] ?? ''}';
      switch (type) {
        case 'menu_view':
          visits += 1;
          break;
        case 'qr_scan':
          scans += 1;
          break;
        case 'product_view':
          productViews += 1;
          break;
        case 'add_to_cart':
          addToCart += 1;
          break;
        case 'checkout_started':
          checkouts += 1;
          break;
      }
      if (type != 'menu_view') continue;
      final created = DateTime.tryParse('${row['created_at'] ?? ''}');
      if (created == null) continue;
      final label = merchantBusinessDayLabelDate(created);
      final key =
          '${label.year.toString().padLeft(4, '0')}-'
          '${label.month.toString().padLeft(2, '0')}-'
          '${label.day.toString().padLeft(2, '0')}';
      final index = dayKeys.indexOf(key);
      if (index >= 0) visitsByDay[index] += 1;
    }

    return MenuAnalyticsSummary(
      visits: visits,
      scans: scans,
      productViews: productViews,
      addToCart: addToCart,
      checkouts: checkouts,
      visitsByDay: visitsByDay,
    );
  }

  Future<void> _openAiCredits({double balance = 0}) async {
    await _pushInShell(AiCreditsScreen(initialBalance: balance));
    if (!mounted) return;
    await _refreshDashboard();
  }

  Future<void> _openHours(BusinessSchedule schedule) async {
    await _pushInShell(BusinessHoursScreen(initial: schedule));
    if (!mounted) return;
    await _refreshDashboard();
  }

  Future<void> _openEncargoConfig() async {
    await _pushInShell(const EncargoConfigScreen());
  }

  Future<void> _openBusinessSettings(
    ComercioModel comercio,
    MerchantBusinessSettingsSection section,
  ) async {
    await _pushInShell(
      BusinessSetupScreen(
        initialComercio: comercio,
        businessConfigOnly: true,
        settingsSection: section,
      ),
    );
    if (!mounted) return;
    await _refreshDashboard();
  }

  Future<void> _openStaff() async {
    await _pushInShell(const ComercioStaffScreen());
  }

  Future<void> _openAccount() async {
    await _pushInShell(const AccountSettingsScreen());
  }

  Future<void> _openKioskHome() async {
    await _pushInShell(const KioskHomeSettingsScreen());
  }

  Future<void> _openDeliverySettings() async {
    await _pushInShell(const DeliverySettingsScreen());
  }

  Future<void> _openClient(MerchantClient client) async {
    await _pushInShell(
      MerchantClientProfileScreen(
        client: client,
        onOpenOrder: (pedido) {
          _openOrderDetail(pedido);
        },
      ),
    );
  }

  Future<void> _openProfile() async {
    await _pushInShell(const MerchantEmbeddedProfile());
    if (!mounted) return;
    await _refreshDashboard();
  }

  Future<void> _openMagicOnboarding() async {
    final result = await _pushInShell<MagicOnboardingResult>(
      const MagicOnboardingScreen(),
    );

    if (result == null || !mounted) return;

    _recentCatalogTimer?.cancel();
    setState(() {
      _recentCatalogResult = result;
    });

    _recentCatalogTimer = Timer(const Duration(seconds: 8), () {
      if (!mounted) return;
      setState(() => _recentCatalogResult = null);
    });

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          'Catálogo "${result.catalog.nombre}" listo con ${result.createdCategories} categorías y ${result.createdProducts} productos.',
        ),
      ),
    );

    await _refreshDashboard();
  }

  Future<void> _openPendingMerchantOrder() async {
    final orderId = MerchantDeepLink.peekOrder();
    if (orderId == null || orderId.isEmpty || !mounted) {
      return;
    }

    for (
      var i = 0;
      i < 10 && mounted && _contentNavKey.currentState == null;
      i++
    ) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    if (!mounted) return;

    final openPaymentProof = MerchantDeepLink.openPaymentProof;
    MerchantDeepLink.consumeOrder();
    await _pushInShell(
      OrderDetailScreen(
        orderId: orderId,
        openPaymentProof: openPaymentProof,
        initialComercioNombre: _cachedComercio?.nombre,
        initialBusinessLogoUrl: _cachedComercio?.logoUrl,
      ),
      standalone: openPaymentProof,
    );
  }

  Future<void> _openPendingChatConversation() async {
    final conversationId = MerchantDeepLink.peekConversation();
    if (conversationId == null || conversationId.isEmpty || !mounted) {
      return;
    }
    final deepComercio =
        (MerchantDeepLink.peekConversationComercioId() ?? '').trim();
    final comercioId =
        deepComercio.isNotEmpty
            ? deepComercio
            : SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;
    MerchantDeepLink.consumeConversation();
    await _openChatConversations(
      initialConversationId: conversationId,
      comercioIdOverride: deepComercio.isNotEmpty ? deepComercio : null,
    );
  }

  Future<void> _openChatConversations({
    String? initialConversationId,
    String? comercioIdOverride,
  }) async {
    final comercioId =
        (comercioIdOverride ?? SupabaseConfig.currentComercioId).trim();
    if (comercioId.isEmpty || !mounted) return;
    if (!MerchantSession.isAdmin &&
        MerchantSession.role != MerchantStaffRole.caja &&
        MerchantSession.role != MerchantStaffRole.marketing) {
      _showInfo(MerchantSession.deniedMessage('abrir conversaciones'));
      return;
    }
    await _pushInShell(
      ChatConversationsScreen(
        comercioId: comercioId,
        initialConversationId: initialConversationId,
      ),
    );
  }

  Future<void> _openOrderDetail(PedidoModel pedido) async {
    final orderId = pedido.orderId;
    if (orderId == null || orderId.trim().isEmpty) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Este pedido no tiene ORDER_ID disponible.'),
        ),
      );
      return;
    }

    // The realtime orders stream keeps the dashboard fresh, so there is no
    // reload on return. Client summaries carry no items, so they can't seed
    // the kitchen view.
    final comercio = _cachedComercio;
    await _pushInShell(
      OrderDetailScreen(
        orderId: orderId,
        initialPedido: pedido.items.isEmpty ? null : pedido,
        initialComercioNombre: comercio?.nombre,
        initialBusinessLogoUrl: comercio?.logoUrl,
        onArchiveChanged: (archived) async {
          await _toggleOrderArchive(pedido, archive: archived);
        },
        onDeletePermanent: () => _deleteArchivedOrder(pedido),
      ),
    );
  }

  List<PedidoModel> _withReplacedOrder(
    List<PedidoModel> source,
    PedidoModel updated,
  ) {
    final next = <PedidoModel>[];
    var found = false;
    for (final order in source) {
      if (order.id == updated.id) {
        next.add(updated);
        found = true;
      } else {
        next.add(order);
      }
    }
    if (!found) next.insert(0, updated);
    return next;
  }

  void _applyOptimisticOrderUpdate(PedidoModel updated) {
    _purgedOrderIds.remove(updated.id);
    _latestOrders = _withReplacedOrder(_latestOrders, updated);
    if (updated.isArchived) {
      _metricsOrders = _metricsOrders
          .where((order) => order.id != updated.id)
          .toList(growable: false);
      final clients = _clientOrders;
      if (clients != null) {
        _clientOrders = clients
            .where((order) => order.id != updated.id)
            .toList(growable: false);
      }
      if (_totalOrdersCount != null && _totalOrdersCount! > 0) {
        _totalOrdersCount = _totalOrdersCount! - 1;
      }
    } else {
      _metricsOrders = _withReplacedOrder(_metricsOrders, updated);
      _clientOrders = null;
      if (_totalOrdersCount != null) {
        _totalOrdersCount = _totalOrdersCount! + 1;
      }
    }
    _bumpShell();
  }

  void _applyOptimisticOrderRemoval(String orderId, {required bool wasArchived}) {
    _purgedOrderIds.add(orderId);
    _latestOrders = _latestOrders
        .where((order) => order.id != orderId)
        .toList(growable: false);
    _metricsOrders = _metricsOrders
        .where((order) => order.id != orderId)
        .toList(growable: false);
    final clients = _clientOrders;
    if (clients != null) {
      _clientOrders = clients
          .where((order) => order.id != orderId)
          .toList(growable: false);
    }
    if (!wasArchived && _totalOrdersCount != null && _totalOrdersCount! > 0) {
      _totalOrdersCount = _totalOrdersCount! - 1;
    }
    _bumpShell();
  }

  Future<void> _toggleOrderArchive(
    PedidoModel pedido, {
    required bool archive,
  }) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text(archive ? 'Archivar pedido' : 'Recuperar pedido'),
        content: Text(
          archive
              ? 'El pedido saldrá de la lista activa y no contará en las finanzas. Puedes recuperarlo después desde Archivados.'
              : 'El pedido volverá a la lista activa y contará otra vez en las finanzas.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(archive ? 'Archivar' : 'Recuperar'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    try {
      final updated = await MerchantOrdersRepository.setArchived(
        pedidoId: pedido.id,
        archived: archive,
      );
      if (!mounted) return;
      _applyOptimisticOrderUpdate(updated);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            archive
                ? 'Pedido archivado. Ya no cuenta en finanzas.'
                : 'Pedido recuperado.',
          ),
        ),
      );
      unawaited(_loadMetricsOrders());
      unawaited(_loadTotalOrdersCount());
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            archive
                ? 'No se pudo archivar el pedido. Intenta de nuevo.'
                : 'No se pudo recuperar el pedido. Intenta de nuevo.',
          ),
        ),
      );
    }
  }

  Future<void> _deleteArchivedOrder(PedidoModel pedido) async {
    if (!pedido.isArchived) return;
    final orderLabel = (pedido.orderId ?? pedido.id).trim();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: const Text('Eliminar permanentemente'),
        content: Text(
          'Se borrará el pedido $orderLabel y no se podrá recuperar. '
          'Esta acción es definitiva.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: const Color(0xFFB91C1C),
            ),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Eliminar'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    try {
      await MerchantOrdersRepository.deleteArchived(pedidoId: pedido.id);
      if (!mounted) return;
      _applyOptimisticOrderRemoval(pedido.id, wasArchived: true);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Pedido eliminado permanentemente.')),
      );
      unawaited(_loadMetricsOrders());
      unawaited(_loadTotalOrdersCount());
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'No se pudo eliminar. Solo el administrador puede borrar archivados.',
          ),
        ),
      );
    }
  }

  Future<ComercioModel> _resolveCurrentComercio() async {
    final id = SupabaseConfig.currentComercioId.trim();
    if (id.isEmpty) {
      return const ComercioModel(id: '', nombre: 'Comercio');
    }

    try {
      final row = await Supabase.instance.client
          .from('comercios')
          .select()
          .eq('id', id)
          .limit(1)
          .maybeSingle();

      if (row == null) {
        return ComercioModel(
          id: id,
          slug: SupabaseConfig.currentComercioSlug,
          nombre: 'Comercio',
        );
      }

      final comercio = ComercioModel.fromMap(Map<String, dynamic>.from(row));
      MerchantSession.setOperationTemplate(comercio.assistantOperationTemplate);
      SupabaseConfig.setCurrentComercioId(comercio.id, slug: comercio.slug);
      return comercio;
    } catch (_) {
      return ComercioModel(
        id: id,
        slug: SupabaseConfig.currentComercioSlug,
        nombre: 'Comercio',
      );
    }
  }

  Future<void> _openPublicMenu() async {
    if (!_hasComercioId) {
      _showInfo('No hay comercio configurado para abrir el menú.');
      return;
    }

    final comercio = await _resolveCurrentComercio();
    final url = getPublicMenuUrl(comercio);
    final launched = await launchUrl(
      Uri.parse(url),
      mode: LaunchMode.externalApplication,
    );

    if (!launched && mounted) {
      _showInfo('No se pudo abrir el menú público.');
    }
  }

  Future<void> _openAssistedPublicMenu(ComercioModel comercio) async {
    // Same Next.js public menu clients use (elmenuxfa.com/v/...), with waiter mode.
    final baseUrl = _buildPublicUrl(comercio).trim();
    if (baseUrl.isEmpty) {
      _showInfo('No hay una URL pública disponible para este comercio.');
      return;
    }
    final uri = Uri.parse(baseUrl);
    final assistedUri = uri.replace(
      queryParameters: <String, String>{
        ...uri.queryParameters,
        'mode': 'assisted',
        'source': 'dashboard',
      },
    );
    final launched = await launchUrl(
      assistedUri,
      mode: kIsWeb
          ? LaunchMode.platformDefault
          : LaunchMode.inAppBrowserView,
    );
    if (!launched && mounted) {
      _showInfo('No se pudo abrir el menú de venta asistida.');
    }
  }

  Future<void> _copyPublicMenuUrl() async {
    if (!_hasComercioId) {
      _showInfo('No hay comercio configurado para copiar la URL.');
      return;
    }

    final comercio = await _resolveCurrentComercio();
    await Clipboard.setData(ClipboardData(text: getPublicMenuUrl(comercio)));
    _showInfo('URL del menú copiada al portapapeles.');
  }

  Future<void> _sharePublicMenu() async {
    if (!_hasComercioId) {
      _showInfo('No hay comercio configurado para compartir el menú.');
      return;
    }

    final comercio = await _resolveCurrentComercio();
    final url = getPublicMenuUrl(comercio);

    await SharePlus.instance.share(
      ShareParams(
        text: 'Mira nuestro menú digital: $url',
        subject: 'Menú digital',
      ),
    );
  }

  Future<void> _openQrGenerator() async {
    if (!_hasComercioId) {
      _showInfo('No hay comercio configurado para generar el QR.');
      return;
    }

    final comercio = await _resolveCurrentComercio();
    if (!mounted) return;

    await _pushInShell(QrGeneratorScreen(comercio: comercio));
  }

  Future<void> _openCurrentMenuManager() async {
    _selectNav(MerchantNavDestination.products);
  }

  Future<void> _openNotificationsSheet() async {
    final notificationStatus = await enableMerchantBrowserNotifications();
    if (!mounted) return;
    if (notificationStatus == 'install-required') {
      _showInfo(
        'En iPhone, agrega esta app a la pantalla de inicio para activar notificaciones (iOS 16.4 o posterior).',
      );
    } else if (notificationStatus == 'foreground-only') {
      _showInfo(
        'Alertas activas con el panel abierto. Push en segundo plano requiere configurar Firebase web y VAPID.',
      );
    } else if (notificationStatus == 'denied') {
      _showInfo(
        'Las notificaciones estan bloqueadas. Habilitalas en los ajustes del navegador.',
      );
    } else if (notificationStatus == 'enabled') {
      _showInfo('Notificaciones del navegador activadas.');
    } else if (notificationStatus == 'error') {
      _showInfo(
        'No se pudieron activar las notificaciones. Puedes reintentar desde la campana.',
      );
    }
    if (!_hasComercioId) {
      _showInfo('No hay comercio configurado.');
      return;
    }

    final rows = await Supabase.instance.client
        .from('pedidos')
        .select('id, estado, created_at, detalles')
        .eq('comercio_id', SupabaseConfig.currentComercioId)
        .order('created_at', ascending: false)
        .limit(12);

    if (!mounted) return;

    final items = (rows as List<dynamic>)
        .map(
          (row) => PedidoModel.fromMap(Map<String, dynamic>.from(row as Map)),
        )
        .where((pedido) => !pedido.hasParseError)
        .toList();

    showModalBottomSheet<void>(
      context: context,
      useSafeArea: true,
      showDragHandle: true,
      builder: (context) {
        return SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    const Icon(Icons.notifications_active_outlined),
                    const SizedBox(width: 8),
                    Text(
                      'Últimos movimientos',
                      style: GoogleFonts.poppins(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                if (items.isEmpty)
                  const Padding(
                    padding: EdgeInsets.symmetric(vertical: 22),
                    child: Text('No hay novedades recientes.'),
                  )
                else
                  Flexible(
                    child: ListView.separated(
                      shrinkWrap: true,
                      itemCount: items.length,
                      separatorBuilder: (_, _) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final pedido = items[index];
                        final bucket = pedido.statusBucket;
                        final title = pedido.orderId ?? pedido.id;
                        return ListTile(
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          leading: Icon(bucket.icon, color: bucket.color),
                          title: Text(
                            'Nuevo pedido ${title.isEmpty ? pedido.id : title}',
                          ),
                          subtitle: Text(
                            '${_relativeTime(pedido.createdAt)}\n${bucket.label}',
                          ),
                          isThreeLine: true,
                          trailing: Text(
                            'Ver pedido →',
                            style: GoogleFonts.poppins(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: _purple,
                            ),
                          ),
                          onTap: () {
                            Navigator.of(context).pop();
                            _openOrderDetail(pedido);
                          },
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _editBusinessInfo(ComercioModel comercio) async {
    await _openBusinessSettings(
      comercio,
      MerchantBusinessSettingsSection.profile,
    );
  }

  Future<void> _updateBusinessOnline(bool value) async {
    if (!MerchantSession.canManageSettings) {
      _showInfo(MerchantSession.deniedMessage('cambiar el estado del negocio'));
      return;
    }
    if (_isUpdatingBusinessOnline) return;

    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) {
      _showInfo('No hay un comercio activo para actualizar su estado.');
      return;
    }

    if (value && _requiresPaymentToPublish) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text('Tu menú está listo. Activa tu plan para publicarlo.'),
        ),
      );
      await Navigator.of(
        context,
      ).push(MaterialPageRoute(builder: (_) => const BillingPlanScreen()));
      if (mounted) await _refreshBillingGate();
      return;
    }

    final previous = _businessOnline;
    setState(() {
      _businessOnline = value;
      _isUpdatingBusinessOnline = true;
    });

    try {
      await Supabase.instance.client
          .from('comercios')
          .update({'en_linea': value})
          .eq('id', comercioId);

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          behavior: SnackBarBehavior.floating,
          content: Text(
            value
                ? 'Menú visible al público y aceptando pedidos.'
                : 'Menú oculto al público. No acepta nuevos pedidos.',
          ),
        ),
      );
    } on PostgrestException catch (error) {
      final code = (error.code ?? '').toUpperCase();
      final message = error.message.toLowerCase();
      final missingOnlineColumn =
          code == 'PGRST204' || message.contains('en_linea');
      final paymentRequired =
          message.contains('payment_required') ||
          message.contains('active subscription required');

      if (mounted) {
        setState(() => _businessOnline = previous);
      }

      if (paymentRequired) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              behavior: SnackBarBehavior.floating,
              content: Text(
                'Tu menú está listo. Activa tu plan para publicarlo.',
              ),
            ),
          );
          await Navigator.of(
            context,
          ).push(MaterialPageRoute(builder: (_) => const BillingPlanScreen()));
          await _refreshBillingGate();
        }
      } else if (missingOnlineColumn) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              behavior: SnackBarBehavior.floating,
              content: Text(
                'No se pudo guardar el estado porque falta la columna en_linea en comercios.',
              ),
            ),
          );
        }
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text(
              'No se pudo actualizar el estado en línea. Intenta de nuevo.\n$error',
            ),
          ),
        );
      }
    } catch (error) {
      if (mounted) {
        setState(() => _businessOnline = previous);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            behavior: SnackBarBehavior.floating,
            content: Text(
              'No se pudo actualizar el estado en línea. Intenta de nuevo.\n$error',
            ),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() => _isUpdatingBusinessOnline = false);
      }
    }
  }

  Future<void> _refreshBillingGate() async {
    // Staff without billing access must never see owner paywall / plan prompts.
    if (!MerchantSession.canManageBilling) {
      if (!mounted) return;
      setState(() {
        _requiresPaymentToPublish = false;
        _didLoadBillingGate = true;
      });
      return;
    }
    try {
      // If payment completed on Zeno but webhook never arrived, activate now.
      var snap = await const BillingService().loadSnapshot();
      if (snap.requiresPaymentToPublish) {
        try {
          snap = await const BillingService().reconcileCheckout();
        } catch (_) {
          // Keep prior snapshot if reconcile fails (e.g. function not deployed).
        }
      }
      if (!mounted) return;
      setState(() {
        _requiresPaymentToPublish = snap.requiresPaymentToPublish;
        _didLoadBillingGate = true;
        _billingPlanName = (snap.plan?.name ?? '').trim().isEmpty
            ? 'Profesional'
            : snap.plan!.name.trim();
        if (snap.businessOnline != _businessOnline &&
            !_isUpdatingBusinessOnline) {
          _businessOnline = snap.businessOnline;
        }
      });
    } catch (_) {
      // Keep prior gate state on transient errors.
    }
  }

  Future<void> _openBilling() async {
    _selectNav(MerchantNavDestination.plan);
  }

  /// Sales "day" boundary: midnight America/Caracas (not device-local).
  DateTime _startOfDay(DateTime date) => merchantBusinessDayStart(date);

  DateTime _endOfDayExclusive(DateTime date) =>
      merchantBusinessDayEndExclusive(date);

  DateTime _subtractFromToday(int days) =>
      merchantTodayBusinessWindow().startInclusive.subtract(Duration(days: days));

  String _monthShortEs(int month) {
    const names = <String>[
      'Ene',
      'Feb',
      'Mar',
      'Abr',
      'May',
      'Jun',
      'Jul',
      'Ago',
      'Sep',
      'Oct',
      'Nov',
      'Dic',
    ];
    final safe = month.clamp(1, 12);
    return names[safe - 1];
  }

  String _shortDate(DateTime date) {
    final dd = date.day.toString().padLeft(2, '0');
    final mm = date.month.toString().padLeft(2, '0');
    return '$dd/$mm';
  }

  String _compactChartDateLabel(DateTime date, {DateTime? previous}) {
    final day = date.day.toString().padLeft(2, '0');
    final shouldShowMonth =
        previous == null ||
        previous.month != date.month ||
        previous.year != date.year;

    if (!shouldShowMonth) {
      return day;
    }

    return '$day ${_monthShortEs(date.month)}';
  }

  /// Week-scale axis: Caracas weekday (Lun..Dom), never device-local weekday.
  String _weekChartDateLabel(DateTime caracasLabelDate) {
    return caracasWeekdayShort(caracasLabelDate);
  }

  String _fullChartDateLabel(DateTime date) {
    final day = date.day.toString().padLeft(2, '0');
    return '${caracasWeekdayShort(date)} $day ${_monthShortEs(date.month)}';
  }

  String _hourAxisLabel(int hour) => hour.toString().padLeft(2, '0');

  String _hourTooltipLabel(DateTime day, int hour) {
    final hh = hour.toString().padLeft(2, '0');
    return '${_fullChartDateLabel(day)} $hh:00';
  }

  String _activeRangeLabel() {
    if (_selectedSalesRange != _SalesRange.custom) {
      return _selectedSalesRange.label;
    }
    final range = _customSalesRange;
    if (range == null) return _selectedSalesRange.label;
    return '${_shortDate(range.start)} - ${_shortDate(range.end)}';
  }

  Future<void> _onSalesRangeSelected(
    _SalesRange range,
    List<PedidoModel> validOrders,
  ) async {
    if (range == _SalesRange.custom) {
      if (_earliestOrderAt == null && _hasComercioId) {
        try {
          _earliestOrderAt =
              await MerchantOrdersRepository.fetchEarliestCreatedAt(
                comercioId: SupabaseConfig.currentComercioId,
              );
        } catch (_) {
          // Fall back to the loaded orders below.
        }
        if (!mounted) return;
      }
      final earliest =
          _earliestOrderAt?.toLocal() ??
          validOrders
              .map((o) => o.createdAt?.toLocal())
              .whereType<DateTime>()
              .fold<DateTime?>(null, (acc, date) {
                if (acc == null || date.isBefore(acc)) {
                  return date;
                }
                return acc;
              });

      final firstDate = earliest != null
          ? _startOfDay(earliest)
          : _startOfDay(DateTime.now().subtract(const Duration(days: 365 * 5)));

      final picked = await showDateRangePicker(
        context: context,
        firstDate: firstDate,
        lastDate: DateTime.now(),
        initialDateRange: _customSalesRange,
        helpText: 'Selecciona un rango',
        locale: const Locale('es'),
      );

      if (!mounted || picked == null) return;
      setState(() {
        _customSalesRange = picked;
        _selectedSalesRange = _SalesRange.custom;
      });
      // The sales card lives inside a nested Navigator route that only
      // rebuilds on `_shellRevision` ticks, not on a plain setState.
      _bumpShell();
      await _refreshOrdersForMetrics();
      return;
    }

    setState(() => _selectedSalesRange = range);
    _bumpShell();
    await _refreshOrdersForMetrics();
  }

  Future<void> _refreshOrdersForMetrics() async {
    await _loadMetricsOrders();
  }

  _SalesRangeWindow _resolveSalesRangeWindow(Iterable<PedidoModel> orders) {
    final now = DateTime.now();
    final todayStart = _startOfDay(now);
    final tomorrow = _endOfDayExclusive(now);
    final labelToday = merchantBusinessDayLabelDate(now);
    final currentMonthStart = merchantBusinessDayStartForLabel(
      DateTime(labelToday.year, labelToday.month, 1),
    );

    switch (_selectedSalesRange) {
      case _SalesRange.today:
        return _SalesRangeWindow(
          startInclusive: todayStart,
          endExclusive: tomorrow,
        );
      case _SalesRange.yesterday:
        return _SalesRangeWindow(
          startInclusive: todayStart.subtract(const Duration(days: 1)),
          endExclusive: todayStart,
        );
      case _SalesRange.lastWeek:
        return _SalesRangeWindow(
          startInclusive: _subtractFromToday(6),
          endExclusive: tomorrow,
        );
      case _SalesRange.lastFortnight:
        return _SalesRangeWindow(
          startInclusive: _subtractFromToday(14),
          endExclusive: tomorrow,
        );
      case _SalesRange.thisMonth:
        return _SalesRangeWindow(
          startInclusive: currentMonthStart,
          endExclusive: tomorrow,
        );
      case _SalesRange.lastMonth:
        return _SalesRangeWindow(
          startInclusive: _subtractFromToday(29),
          endExclusive: tomorrow,
        );
      case _SalesRange.last3Months:
        return _SalesRangeWindow(
          startInclusive: _subtractFromToday(89),
          endExclusive: tomorrow,
        );
      case _SalesRange.last6Months:
        return _SalesRangeWindow(
          startInclusive: _subtractFromToday(179),
          endExclusive: tomorrow,
        );
      case _SalesRange.lastYear:
        return _SalesRangeWindow(
          startInclusive: _subtractFromToday(364),
          endExclusive: tomorrow,
        );
      case _SalesRange.allTime:
        final knownEarliest = _earliestOrderAt;
        DateTime? earliest = knownEarliest == null
            ? null
            : _startOfDay(knownEarliest.toUtc());
        for (final order in orders) {
          final created = order.createdAt?.toUtc();
          if (created == null) continue;
          final day = _startOfDay(created);
          if (earliest == null || day.isBefore(earliest)) {
            earliest = day;
          }
        }
        return _SalesRangeWindow(
          startInclusive: earliest ?? todayStart,
          endExclusive: tomorrow,
        );
      case _SalesRange.custom:
        final custom = _customSalesRange;
        if (custom == null) {
          return _SalesRangeWindow(
            startInclusive: todayStart,
            endExclusive: tomorrow,
          );
        }
        final startLabel = DateTime(
          custom.start.year,
          custom.start.month,
          custom.start.day,
        );
        final endLabel = DateTime(
          custom.end.year,
          custom.end.month,
          custom.end.day,
        );
        return _SalesRangeWindow(
          startInclusive: merchantBusinessDayStartForLabel(startLabel),
          endExclusive: merchantBusinessDayEndForLabel(endLabel),
        );
    }
  }

  double _toDoubleSafe(dynamic value) {
    if (value is num) return value.toDouble();
    final raw = value?.toString().trim() ?? '';
    if (raw.isEmpty) return 0;
    return double.tryParse(raw.replaceAll(',', '.')) ?? 0;
  }

  Color _merchantCurrencyColor(String currency) {
    switch (normalizeMerchantCurrency(currency)) {
      case 'USD':
        return const Color(0xFF059669);
      case 'EUR':
        return const Color(0xFFDB2777);
      case 'COP':
        return const Color(0xFF2563EB);
      case 'VES':
        return const Color(0xFFD97706);
      default:
        return const Color(0xFF64748B);
    }
  }

  void _accumulateOrderIntoBucket(
    PedidoModel pedido, {
    required Map<String, double> byCurrency,
    required void Function(double usd) addUsd,
    required void Function() addOrder,
  }) {
    final money = extractMerchantOrderMoney(
      pedido,
      unitsPerUsd: _unitsPerUsd,
    );
    if (money.amount <= 0) return;
    addOrder();
    byCurrency[money.currency] = (byCurrency[money.currency] ?? 0) + money.amount;
    final usd = money.usdEstimate;
    if (usd != null && usd > 0) addUsd(usd);
  }

  _SalesHistorySeries _buildSalesHistoryForSelectedRange(
    Iterable<PedidoModel> orders,
  ) {
    final window = _resolveSalesRangeWindow(orders);
    final filtered = orders
        .where((pedido) => !pedido.isArchived)
        .where((pedido) => pedido.statusBucket != OrderStatusBucket.canceled)
        .where((pedido) => window.contains(pedido.createdAt))
        .toList(growable: false);

    List<_SalesHistoryPoint> points;

    if (_selectedSalesRange == _SalesRange.today ||
        _selectedSalesRange == _SalesRange.yesterday) {
      final dayStart = window.startInclusive;
      final dayEnd = window.endExclusive;
      final labelDay = merchantBusinessDayLabelDate(dayStart);
      points = List<_SalesHistoryPoint>.generate(24, (hour) {
        final bucketStart = dayStart.add(Duration(hours: hour));
        final bucketEnd = bucketStart.add(const Duration(hours: 1));
        final byCurrency = <String, double>{};
        var usd = 0.0;
        var orderCount = 0;
        for (final pedido in filtered) {
          final createdAt = pedido.createdAt;
          if (createdAt == null) continue;
          if (createdAt.isBefore(bucketStart) ||
              !createdAt.isBefore(bucketEnd)) {
            continue;
          }
          _accumulateOrderIntoBucket(
            pedido,
            byCurrency: byCurrency,
            addUsd: (v) => usd += v,
            addOrder: () => orderCount += 1,
          );
        }
        final caracasHour =
            bucketStart.toUtc().add(kCaracasOffsetFromUtc).hour;
        return _SalesHistoryPoint(
          label: _hourAxisLabel(caracasHour),
          tooltipLabel: _hourTooltipLabel(labelDay, caracasHour),
          orderCount: orderCount,
          byCurrency: byCurrency,
          usdEstimate: usd,
          startInclusive: dayStart,
          endExclusive: dayEnd,
        );
      });
    } else {
      final spanDays = window.endExclusive
          .difference(window.startInclusive)
          .inDays;

      if (spanDays <= 31) {
        points = <_SalesHistoryPoint>[];
        var cursor = window.startInclusive.toUtc();
        final endExclusive = window.endExclusive.toUtc();
        DateTime? previousLabelDate;
        final useWeekdayLabels = spanDays <= 7;
        while (cursor.isBefore(endExclusive)) {
          final bucketEnd = cursor.add(const Duration(days: 1));
          final labelDate = merchantBusinessDayLabelDate(cursor);
          final byCurrency = <String, double>{};
          var usd = 0.0;
          var orderCount = 0;
          for (final pedido in filtered) {
            final created = pedido.createdAt?.toUtc();
            if (created == null) continue;
            if (created.isBefore(cursor) || !created.isBefore(bucketEnd)) {
              continue;
            }
            _accumulateOrderIntoBucket(
              pedido,
              byCurrency: byCurrency,
              addUsd: (v) => usd += v,
              addOrder: () => orderCount += 1,
            );
          }
          points.add(
            _SalesHistoryPoint(
              label: useWeekdayLabels
                  ? _weekChartDateLabel(labelDate)
                  : _compactChartDateLabel(
                      labelDate,
                      previous: previousLabelDate,
                    ),
              tooltipLabel: _fullChartDateLabel(labelDate),
              orderCount: orderCount,
              byCurrency: byCurrency,
              usdEstimate: usd,
              startInclusive: cursor,
              endExclusive: bucketEnd,
            ),
          );
          previousLabelDate = labelDate;
          cursor = bucketEnd;
        }
      } else {
        final startUtc = window.startInclusive.toUtc();
        final endUtc = window.endExclusive.toUtc();
        final startWall = caracasWall(startUtc);
        final endWall = caracasWall(
          endUtc.subtract(const Duration(milliseconds: 1)),
        );
        final monthStarts = <DateTime>[];
        var monthCursor = DateTime.utc(startWall.year, startWall.month, 1);
        final monthEnd = DateTime.utc(endWall.year, endWall.month, 1);
        while (!monthCursor.isAfter(monthEnd)) {
          monthStarts.add(monthCursor);
          monthCursor = DateTime.utc(monthCursor.year, monthCursor.month + 1);
        }

        final desiredBuckets =
            monthStarts.length <= 12 ? monthStarts.length : 12;
        final groupSize = (monthStarts.length / desiredBuckets).ceil();
        points = <_SalesHistoryPoint>[];

        for (var i = 0; i < monthStarts.length; i += groupSize) {
          final labelMonth = monthStarts[i];
          final bucketStart = merchantBusinessDayStartForLabel(labelMonth);
          final nextIndex = (i + groupSize) < monthStarts.length
              ? i + groupSize
              : monthStarts.length;
          final bucketEnd = nextIndex < monthStarts.length
              ? merchantBusinessDayStartForLabel(monthStarts[nextIndex])
              : endUtc;

          final byCurrency = <String, double>{};
          var usd = 0.0;
          var orderCount = 0;
          for (final pedido in filtered) {
            final created = pedido.createdAt?.toUtc();
            if (created == null) continue;
            if (created.isBefore(bucketStart) ||
                !created.isBefore(bucketEnd)) {
              continue;
            }
            _accumulateOrderIntoBucket(
              pedido,
              byCurrency: byCurrency,
              addUsd: (v) => usd += v,
              addOrder: () => orderCount += 1,
            );
          }
          points.add(
            _SalesHistoryPoint(
              label: _monthShortEs(labelMonth.month),
              tooltipLabel: _fullChartDateLabel(labelMonth),
              orderCount: orderCount,
              byCurrency: byCurrency,
              usdEstimate: usd,
              startInclusive: bucketStart,
              endExclusive: bucketEnd,
            ),
          );
        }
      }
    }

    final currencies = <String>{};
    for (final point in points) {
      currencies.addAll(point.byCurrency.keys);
    }
    final sortedCurrencies = currencies.toList()..sort();

    return _SalesHistorySeries(
      points: points,
      currencies: sortedCurrencies,
      preferredCurrency: _businessCurrency,
      unitsPerUsd: _unitsPerUsd,
    );
  }

  void _openOrdersForSalesPoint(_SalesHistoryPoint point) {
    final start = point.startInclusive;
    final endExclusive = point.endExclusive;
    final endInclusive = endExclusive.subtract(const Duration(seconds: 1));
    final currency = _chartCurrencyFilter;
    // Primary / Todas / ≈USD show every checkout that day; only narrow when a
    // specific non-primary checkout currency chip is active.
    final seedCurrency =
        currency == 'all' ||
            currency == 'usd_estimate' ||
            currency == _businessCurrency
        ? null
        : currency;
    setState(() {
      _ordersSeedRevision += 1;
      _ordersSeedFilter = MerchantOrdersSeedFilter(
        dateRange: DateTimeRange(start: start, end: endInclusive),
        currency: seedCurrency,
        revision: _ordersSeedRevision,
      );
    });
    _selectNav(MerchantNavDestination.orders);
  }

  _SalesRangeWindow _resolvePreviousSalesRangeWindow(
    _SalesRangeWindow current,
  ) {
    final duration = current.endExclusive.difference(current.startInclusive);
    final safeDuration = duration.inMinutes <= 0
        ? const Duration(days: 1)
        : duration;
    return _SalesRangeWindow(
      startInclusive: current.startInclusive.subtract(safeDuration),
      endExclusive: current.startInclusive,
    );
  }

  String _normalizeStatusString(String? value) {
    final raw = (value ?? '').trim().toLowerCase();
    if (raw.isEmpty) return 'pendiente';
    return raw;
  }

  double _deltaPercentVsYesterday({
    required num todayValue,
    required num yesterdayValue,
  }) {
    if (yesterdayValue == 0) {
      return todayValue > 0 ? 100 : 0;
    }

    return ((todayValue - yesterdayValue) / yesterdayValue.abs()) * 100;
  }

  int _uniqueCustomerCount(Iterable<PedidoModel> orders) {
    final keys = <String>{};
    for (final pedido in orders) {
      final phone = (pedido.clientePhone ?? '').trim();
      if (phone.isNotEmpty) {
        keys.add('p:$phone');
        continue;
      }
      final name = (pedido.nombreCliente ?? '').trim().toLowerCase();
      if (name.isNotEmpty) {
        keys.add('n:$name');
      }
    }
    return keys.length;
  }

  List<MerchantTopProduct> _topProducts(Iterable<PedidoModel> orders) {
    final counts = <String, ({int quantity, String? imageUrl})>{};
    for (final pedido in orders) {
      if (pedido.isArchived) continue;
      if (pedido.statusBucket == OrderStatusBucket.canceled) continue;
      for (final item in pedido.items) {
        final name = item.displayName.trim().isEmpty
            ? 'Producto'
            : item.displayName.trim();
        final current = counts[name];
        counts[name] = (
          quantity: (current?.quantity ?? 0) + item.cantidad,
          imageUrl: (item.imageUrl ?? '').trim().isEmpty
              ? current?.imageUrl
              : item.imageUrl,
        );
      }
    }
    final ranked = counts.entries.toList()
      ..sort((a, b) => b.value.quantity.compareTo(a.value.quantity));
    return ranked
        .take(4)
        .map(
          (entry) => MerchantTopProduct(
            name: entry.key,
            quantity: entry.value.quantity,
            imageUrl: entry.value.imageUrl,
          ),
        )
        .toList(growable: false);
  }

  String _displayPublicUrl(ComercioModel comercio) {
    final url = getPublicMenuUrl(comercio);
    final uri = Uri.tryParse(url);
    if (uri == null) return url.replaceFirst(RegExp(r'^https?://'), '');
    return '${uri.host}${uri.path}';
  }

  Future<void> _openAddProduct() async {
    if (!MerchantSession.canManageCatalog) {
      _showInfo(MerchantSession.deniedMessage('modificar productos'));
      return;
    }
    if (!_hasComercioId) {
      _showInfo('No hay comercio configurado para agregar productos.');
      return;
    }

    try {
      final rows = await Supabase.instance.client
          .from('categorias')
          .select()
          .eq('comercio_id', SupabaseConfig.currentComercioId)
          .order('orden', ascending: true);
      if (!mounted) return;
      final categories = (rows as List<dynamic>)
          .map(
            (row) =>
                CategoryModel.fromMap(Map<String, dynamic>.from(row as Map)),
          )
          .toList(growable: false);
      if (categories.isEmpty) {
        _showInfo('Crea una categoría antes de agregar productos.');
        await _openCurrentMenuManager();
        return;
      }

      await _pushInShell(
        ProductFormScreen(
          categories: categories,
          initialCategoryId: categories.first.id,
        ),
      );
      if (!mounted) return;
      await _refreshDashboard();
    } catch (error) {
      _showInfo('No se pudieron cargar las categorías. $error');
    }
  }

  // ignore: unused_element
  Future<void> _openClientsSheet(List<PedidoModel> orders) async {
    if (!mounted) return;
    final unique = <String, PedidoModel>{};
    for (final pedido in orders) {
      final phone = (pedido.clientePhone ?? '').trim();
      final name = (pedido.nombreCliente ?? '').trim();
      final key = phone.isNotEmpty
          ? 'p:$phone'
          : (name.isNotEmpty ? 'n:${name.toLowerCase()}' : '');
      if (key.isEmpty) continue;
      unique.putIfAbsent(key, () => pedido);
    }
    final clients = unique.values.toList(growable: false);

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (sheetContext) {
        if (clients.isEmpty) {
          return const Padding(
            padding: EdgeInsets.fromLTRB(20, 12, 20, 28),
            child: Text(
              'Aún no hay clientes registrados. Aparecerán cuando recibas pedidos.',
            ),
          );
        }

        return DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.72,
          maxChildSize: 0.95,
          minChildSize: 0.45,
          builder: (context, controller) {
            return ListView.separated(
              controller: controller,
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
              itemCount: clients.length,
              separatorBuilder: (_, _) => const Divider(height: 1),
              itemBuilder: (context, index) {
                final client = clients[index];
                final name = (client.nombreCliente ?? '').trim().isEmpty
                    ? 'Cliente'
                    : client.nombreCliente!.trim();
                final phone = (client.clientePhone ?? '').trim();
                return ListTile(
                  leading: const CircleAvatar(
                    child: Icon(Icons.person_outline_rounded),
                  ),
                  title: Text(name),
                  subtitle: Text(phone.isEmpty ? 'Sin teléfono' : phone),
                );
              },
            );
          },
        );
      },
    );
  }

  // ignore: unused_element
  void _scrollToSales() {
    final target = _salesSectionKey.currentContext;
    if (target == null) return;
    Scrollable.ensureVisible(
      target,
      duration: const Duration(milliseconds: 320),
      curve: Curves.easeOutCubic,
      alignment: 0.08,
    );
  }

  void _bumpShell() {
    _shellRevision.value++;
  }

  void _onContentStackChanged(int overlayDepth) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final pushed = _contentNavKey.currentState?.canPop() ?? false;
      // Trust canPop as source of truth after popUntil races.
      final resolvedDepth = !pushed
          ? 0
          : (overlayDepth < 1 ? 1 : overlayDepth);
      if (pushed == _shellHasPushedRoute &&
          resolvedDepth == _contentOverlayDepth) {
        // replaceState only — never history.go after a save/pop.
        _syncBrowserHistory(push: false);
        return;
      }
      final grew = resolvedDepth > _contentOverlayDepth;
      setState(() {
        _shellHasPushedRoute = pushed;
        _contentOverlayDepth = resolvedDepth;
      });
      // Opening a real page (not a sheet) pushes a URL entry; closing/saving
      // rewrites the current entry so it cannot fake a Back-to-Inicio.
      _syncBrowserHistory(push: grew);
    });
  }

  MerchantShellRoute _currentShellRoute() {
    return MerchantShellRoute.fromDestination(
      _selectedNav.name,
      stack: _contentOverlayDepth,
    );
  }

  bool get _shellCanExit {
    if (_scaffoldKey.currentState?.isDrawerOpen == true) return false;
    if (_contentNavKey.currentState?.canPop() == true) return false;
    if (_selectedNav != MerchantNavDestination.home) return false;
    return true;
  }

  void _restoreNavFromBrowserRoute() {
    if (!kIsWeb) return;
    final route = MerchantShellHistory.current;
    final dest = _destinationFromSection(route.section);
    if (dest == null) return;
    if (!MerchantSession.canOpen(dest)) {
      // Keep deep link until template/role settles (Spa Citas needs template).
      if (dest != MerchantNavDestination.home) {
        _pendingBrowserSection = route.section;
      }
      return;
    }
    _pendingBrowserSection = null;
    if (dest == _selectedNav) return;
    _selectedNav = dest;
  }

  void _applyPendingBrowserRouteIfReady() {
    if (!kIsWeb || !mounted) return;
    final section =
        _pendingBrowserSection ?? MerchantShellHistory.current.section;
    final dest = _destinationFromSection(section);
    if (dest == null) {
      if (_pendingBrowserSection != null) {
        _pendingBrowserSection = null;
        _syncBrowserHistory(push: false);
      }
      return;
    }
    if (!MerchantSession.canOpen(dest)) return;
    _pendingBrowserSection = null;
    if (dest != _selectedNav) {
      setState(() {
        _selectedNav = dest;
      });
      _bumpShell();
    }
    _syncBrowserHistory(push: false);
  }

  MerchantNavDestination? _destinationFromSection(String section) {
    for (final dest in MerchantNavDestination.values) {
      if (dest.name == section) return dest;
    }
    return null;
  }

  bool _handleShellSystemBack() {
    if (_scaffoldKey.currentState?.isDrawerOpen == true) {
      Navigator.of(context).pop();
      return true;
    }
    final nav = _contentNavKey.currentState;
    if (nav != null && nav.canPop()) {
      nav.pop();
      if (_contentOverlayDepth > 0) {
        _contentOverlayDepth -= 1;
      }
      if (!(nav.canPop())) {
        _contentOverlayDepth = 0;
        _shellHasPushedRoute = false;
      }
      return true;
    }
    if (_selectedNav != MerchantNavDestination.home) {
      _applyNavFromBrowser(MerchantNavDestination.home);
      return true;
    }
    return false;
  }

  /// Browser Back/Forward landed on a `/panel/...` URL — mirror it in the UI.
  void _onBrowserLocation(MerchantShellRoute route) {
    if (!mounted) return;

    final nav = _contentNavKey.currentState;
    var guard = 0;
    while (nav != null &&
        nav.canPop() &&
        _contentOverlayDepth > route.stack &&
        guard < 8) {
      guard += 1;
      nav.pop();
      if (_contentOverlayDepth > 0) {
        _contentOverlayDepth -= 1;
      }
    }
    if (!(nav?.canPop() ?? false)) {
      _contentOverlayDepth = 0;
      _shellHasPushedRoute = false;
    }

    final dest = _destinationFromSection(route.section);
    if (dest != null && dest != _selectedNav) {
      if (!MerchantSession.canOpen(dest)) {
        // Spa Citas deep-link before template load — keep URL, retry later.
        if (MerchantSession.operationTemplate == null &&
            dest == MerchantNavDestination.appointments) {
          _pendingBrowserSection = route.section;
          return;
        }
        _syncBrowserHistory(push: false);
        return;
      }
      _pendingBrowserSection = null;
      _applyNavFromBrowser(dest);
      return;
    }

    if (mounted) {
      setState(() {});
      _bumpShell();
    }
  }

  /// Apply a section change that already happened in the address bar.
  void _applyNavFromBrowser(MerchantNavDestination destination) {
    _contentNavKey.currentState?.popUntil((route) => route.isFirst);
    _contentOverlayDepth = 0;
    _shellHasPushedRoute = false;
    setState(() {
      _selectedNav = destination;
    });
    _bumpShell();
  }

  void _syncBrowserHistory({required bool push}) {
    if (!kIsWeb || !mounted) return;
    MerchantShellHistory.setRoute(_currentShellRoute(), push: push);
  }

  void _selectNav(MerchantNavDestination destination) {
    if (!MerchantSession.canOpen(destination)) {
      _showInfo(MerchantSession.deniedMessage('abrir esta sección'));
      return;
    }
    if (_scaffoldKey.currentState?.isDrawerOpen == true) {
      Navigator.of(context).pop();
    }
    _contentNavKey.currentState?.popUntil((route) => route.isFirst);
    _contentOverlayDepth = 0;
    _shellHasPushedRoute = false;
    if (_selectedNav == destination) {
      _bumpShell();
      _syncBrowserHistory(push: false);
      return;
    }
    setState(() {
      _selectedNav = destination;
    });
    _bumpShell();
    // Real section navigation → real history entry (like a normal website).
    _syncBrowserHistory(push: true);
  }

  void _resetContentNavigator() {
    if (!mounted) return;
    setState(() {
      _contentNavKey = GlobalKey<NavigatorState>();
      _shellHasPushedRoute = false;
      _contentOverlayDepth = 0;
      _contentNavObserver = _DashboardContentNavObserver(_onContentStackChanged);
    });
    _bumpShell();
    _syncBrowserHistory(push: false);
  }

  Future<T?> _pushInShell<T>(Widget page, {bool standalone = false}) {
    if (standalone) {
      return Navigator.of(
        context,
        rootNavigator: true,
      ).push<T>(merchantShellRoute(page));
    }
    final nav = _contentNavKey.currentState;
    if (nav != null) {
      return nav.push<T>(merchantShellRoute(page));
    }
    return Navigator.of(context).push<T>(merchantShellRoute(page));
  }

  PedidoModel _pedidoWithOptimisticStatus(PedidoModel pedido) {
    final overrideStatus = _optimisticStatusByOrderId[pedido.id];
    if (overrideStatus == null || overrideStatus.trim().isEmpty) {
      return pedido;
    }

    final map = Map<String, dynamic>.from(pedido.toMap());
    map['estado'] = overrideStatus;
    return PedidoModel.fromMap(map);
  }

  List<PedidoModel> _applyOptimisticStatuses(Iterable<PedidoModel> orders) {
    return orders.map(_pedidoWithOptimisticStatus).toList(growable: false);
  }

  String _buildPublicUrl(ComercioModel comercio) {
    return getPublicMenuUrl(comercio);
  }

  Map<String, dynamic> _functionResponseMap(dynamic value) {
    if (value is Map<String, dynamic>) {
      return value;
    }
    if (value is Map) {
      return value.map((key, item) => MapEntry('$key', item));
    }
    return const <String, dynamic>{};
  }

  void _showInfo(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  String _relativeTime(DateTime? value) {
    if (value == null) return 'hace un momento';
    final diff = DateTime.now().difference(value.toLocal());
    if (diff.inMinutes < 1) return 'hace un momento';
    if (diff.inMinutes < 60) {
      return 'hace ${diff.inMinutes} minuto${diff.inMinutes == 1 ? '' : 's'}';
    }
    if (diff.inHours < 24) {
      return 'hace ${diff.inHours} hora${diff.inHours == 1 ? '' : 's'}';
    }
    return 'hace ${diff.inDays} día${diff.inDays == 1 ? '' : 's'}';
  }

  @override
  Widget build(BuildContext context) {
    final parentShell = MerchantShellScope.maybeOf(context);
    if (parentShell != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        parentShell.goHome(resetContent: true);
      });
      return const SizedBox.shrink();
    }

    final theme = Theme.of(context);
    final media = MediaQuery.of(context);
    final bottomInset = media.viewPadding.bottom;
    final screenWidth = media.size.width;
    final isSmallScreen = screenWidth < 390;

    return FutureBuilder<_DashboardSnapshot>(
      future: _snapshotFuture,
      builder: (context, snapshot) {
        if (snapshot.connectionState == ConnectionState.waiting) {
          return const BrandedLoadingScreen(withScaffold: true);
        }

        if (snapshot.hasError) {
          return Scaffold(
            backgroundColor: const Color(0xFF5B21B6),
            body: Center(
              child: Padding(
                padding: const EdgeInsets.all(28),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Icon(
                      Icons.wifi_off_rounded,
                      color: Color(0xFFF4ECFF),
                      size: 40,
                    ),
                    const SizedBox(height: 16),
                    const Text(
                      'No se pudo cargar el panel. La conexión puede estar intermitente.',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        color: Color(0xFFF8F5FF),
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                        height: 1.35,
                      ),
                    ),
                    const SizedBox(height: 20),
                    FilledButton(
                      style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xFFF4ECFF),
                        foregroundColor: const Color(0xFF5B21B6),
                      ),
                      onPressed: () {
                        setState(() {
                          _snapshotFuture = _fetchSnapshot();
                        });
                      },
                      child: const Text('Reintentar'),
                    ),
                  ],
                ),
              ),
            ),
          );
        }

        final dashboardData = snapshot.data;
        final isWideShell = screenWidth >= 1024;
        final sidebar = ListenableBuilder(
          listenable: MerchantSession.operationTemplateListenable,
          builder: (context, _) {
            return MerchantDashboardSidebar(
              selected: _selectedNav,
              planName: _billingPlanName,
              collapsed: isWideShell && _sidebarCollapsed,
              onToggleCollapsed: isWideShell
                  ? () => setState(() => _sidebarCollapsed = !_sidebarCollapsed)
                  : null,
              onSelect: (destination) {
                if (dashboardData == null) return;
                _selectNav(destination);
              },
            );
          },
        );

        return MerchantShellScope(
          selected: _selectedNav,
          onSelect: _selectNav,
          onResetContent: _resetContentNavigator,
          child: PopScope(
            canPop: _shellCanExit,
            onPopInvokedWithResult: (didPop, result) {
              if (didPop) return;
              // Web Back/Forward is owned by real `/panel/...` URLs.
              if (kIsWeb) return;
              _handleShellSystemBack();
            },
            child: SafeArea(
            // Header paints its own top inset so the bar background reaches the
            // status bar; keep left/right/bottom clear of system gestures.
            top: false,
            child: Scaffold(
            key: _scaffoldKey,
            backgroundColor: _dashboardBg,
            drawer: isWideShell ? null : Drawer(child: sidebar),
            floatingActionButton:
                !_canShowAssistedOrderFab(dashboardData, screenWidth)
                ? null
                : FloatingActionButton.extended(
                    heroTag: 'assisted-order-fab',
                    tooltip: 'Pedido asistido',
                    backgroundColor: _purple,
                    foregroundColor: Colors.white,
                    elevation: 3,
                    onPressed: () =>
                        _openAssistedPublicMenu(dashboardData!.comercio),
                    icon: const Icon(Icons.point_of_sale_rounded, size: 20),
                    label: Text(
                      MerchantSession.isMesero
                          ? 'Tomar pedido'
                          : 'Nuevo pedido',
                    ),
                  ),
            floatingActionButtonLocation: FloatingActionButtonLocation.endFloat,
            body: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (isWideShell)
                  AnimatedContainer(
                    duration: const Duration(milliseconds: 220),
                    curve: Curves.easeOutCubic,
                    width: _sidebarCollapsed
                        ? MerchantDashboardSidebar.collapsedWidth
                        : MerchantDashboardSidebar.expandedWidth,
                    child: sidebar,
                  ),
                if (isWideShell)
                  const VerticalDivider(
                    width: 1,
                    thickness: 1,
                    color: Color(0xFFEEEFF5),
                  ),
                Expanded(
                  child: Column(
                    children: [
                      if (dashboardData != null)
                        MerchantShellHeader(
                          title: _selectedNav.title,
                          commerceName: dashboardData.comercio.nombre,
                          businessOnline: _businessOnline,
                          isUpdatingOnline: _isUpdatingBusinessOnline,
                          onToggleOnline: _updateBusinessOnline,
                          onOpenNotifications: _openNotificationsSheet,
                          onOpenProfile: _openProfile,
                          onScanWithAi: MerchantSession.canManageCatalog
                              ? _openMagicOnboarding
                              : null,
                          showMenuButton: !isWideShell,
                          onOpenMenu: () =>
                              _scaffoldKey.currentState?.openDrawer(),
                        ),
                      Expanded(
                        child: Navigator(
                          key: _contentNavKey,
                          observers: [_contentNavObserver],
                          onGenerateRoute: (_) {
                            return merchantShellRoute(
                              ListenableBuilder(
                                listenable: _shellRevision,
                                builder: (context, _) {
                                  return Builder(
                                      builder: (context) {
                                        if (snapshot.hasError) {
                                          return Center(
                                            child: Padding(
                                              padding: const EdgeInsets.all(24),
                                              child: Column(
                                                mainAxisSize: MainAxisSize.min,
                                                children: [
                                                  const Icon(
                                                    Icons.error_outline_rounded,
                                                    size: 44,
                                                  ),
                                                  const SizedBox(height: 10),
                                                  Text(
                                                    'No se pudo cargar el dashboard.',
                                                    style: theme
                                                        .textTheme
                                                        .titleMedium,
                                                    textAlign: TextAlign.center,
                                                  ),
                                                  const SizedBox(height: 8),
                                                  Text(
                                                    '${snapshot.error}',
                                                    style: theme
                                                        .textTheme
                                                        .bodySmall,
                                                    textAlign: TextAlign.center,
                                                  ),
                                                  const SizedBox(height: 14),
                                                  FilledButton.icon(
                                                    onPressed:
                                                        _refreshDashboard,
                                                    icon: const Icon(
                                                      Icons.refresh_rounded,
                                                    ),
                                                    label: const Text(
                                                      'Intentar de nuevo',
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          );
                                        }

                                        final data = snapshot.data;
                                        if (data == null) {
                                          return const Center(
                                            child: Text(
                                              'No hay datos disponibles.',
                                            ),
                                          );
                                        }

                                        if (!_didPrimeOnlineSwitch) {
                                          _businessOnline =
                                              data.comercio.enLinea;
                                          _didPrimeOnlineSwitch = true;
                                        }

                                        return StreamBuilder<List<PedidoModel>>(
                                          stream: _ordersStream,
                                          builder: (context, ordersSnapshot) {
                                            final allOrders =
                                                _applyOptimisticStatuses(
                                                  _latestOrders,
                                                );
                                            final malformedOrders = allOrders
                                                .where(
                                                  (pedido) =>
                                                      pedido.hasParseError,
                                                )
                                                .toList(growable: false);
                                            final validOrders = allOrders
                                                .where(
                                                  (pedido) =>
                                                      !pedido.hasParseError,
                                                )
                                                .toList(growable: false);

                                            final recentOrders = validOrders
                                                .take(3)
                                                .toList(growable: false);
                                            final metricsOrders =
                                                _mergeWithLive(
                                                  _metricsOrders,
                                                  validOrders,
                                                );

                                            final publicUrl = getPublicMenuUrl(
                                              data.comercio,
                                            );
                                            final displayUrl =
                                                _displayPublicUrl(
                                                  data.comercio,
                                                );
                                            final salesWindow =
                                                _resolveSalesRangeWindow(
                                                  metricsOrders,
                                                );
                                            final previousWindow =
                                                _resolvePreviousSalesRangeWindow(
                                                  salesWindow,
                                                );
                                            final selectedOrders = metricsOrders
                                                .where((o) => !o.isArchived)
                                                .where(
                                                  (o) => salesWindow.contains(
                                                    o.createdAt,
                                                  ),
                                                )
                                                .where(
                                                  (o) =>
                                                      o.statusBucket !=
                                                      OrderStatusBucket
                                                          .canceled,
                                                )
                                                .toList(growable: false);
                                            final previousOrders = metricsOrders
                                                .where((o) => !o.isArchived)
                                                .where(
                                                  (o) => previousWindow
                                                      .contains(o.createdAt),
                                                )
                                                .where(
                                                  (o) =>
                                                      o.statusBucket !=
                                                      OrderStatusBucket
                                                          .canceled,
                                                )
                                                .toList(growable: false);
                                            final selectedCount =
                                                selectedOrders.length;
                                            final selectedSalesTotals =
                                                summarizeMerchantSales(
                                              selectedOrders,
                                              unitsPerUsd: _unitsPerUsd,
                                              preferredCurrency:
                                                  _businessCurrency,
                                            );
                                            final previousSalesTotals =
                                                summarizeMerchantSales(
                                              previousOrders,
                                              unitsPerUsd: _unitsPerUsd,
                                              preferredCurrency:
                                                  _businessCurrency,
                                            );
                                            final selectedCustomers =
                                                _uniqueCustomerCount(
                                              selectedOrders,
                                            );
                                            final previousCustomers =
                                                _uniqueCustomerCount(
                                              previousOrders,
                                            );
                                            final selectedRevenue =
                                                selectedSalesTotals.chartAmount;
                                            final double ticketPromedio =
                                                selectedCount == 0
                                                ? 0.0
                                                : (selectedRevenue /
                                                      selectedCount);
                                            final previousTicket =
                                                previousOrders.isEmpty
                                                ? 0.0
                                                : previousSalesTotals
                                                        .chartAmount /
                                                    previousOrders.length;
                                            final topProducts = _topProducts(
                                              selectedOrders,
                                            );
                                            final salesSeries =
                                                _buildSalesHistoryForSelectedRange(
                                                  metricsOrders,
                                                );
                                            final chartCurrencyFilter =
                                                (_chartCurrencyFilter !=
                                                            'all' &&
                                                        _chartCurrencyFilter !=
                                                            'usd_estimate' &&
                                                        !salesSeries.currencies
                                                            .contains(
                                                              _chartCurrencyFilter,
                                                            ))
                                                    ? 'all'
                                                    : _chartCurrencyFilter;
                                            final ordersLabel =
                                                _selectedSalesRange.ordersLabel;
                                            final incomeLabel =
                                                _selectedSalesRange.incomeLabel;
                                            final periodShort =
                                                _selectedSalesRange.kpiShortLabel;
                                            final kpiCards = <_CompactKpiCardData>[
                                              _CompactKpiCardData(
                                                title: 'Pedidos $periodShort',
                                                value: selectedOrders.isEmpty
                                                    ? '—'
                                                    : '$selectedCount',
                                                hasData:
                                                    selectedOrders.isNotEmpty,
                                                icon:
                                                    Icons.shopping_bag_outlined,
                                                color: _purple,
                                                deltaPercent:
                                                    _deltaPercentVsYesterday(
                                                      todayValue:
                                                          selectedCount,
                                                      yesterdayValue:
                                                          previousOrders.length,
                                                    ),
                                                deltaLabel: 'vs período ant.',
                                              ),
                                              if (MerchantSession
                                                  .canSeeSalesKpis) ...[
                                                _CompactKpiCardData(
                                                  title: 'Ventas $periodShort',
                                                  value: selectedOrders.isEmpty
                                                      ? '—'
                                                      : _kpiSalesLabel(
                                                          selectedSalesTotals,
                                                        ),
                                                  hasData:
                                                      selectedOrders.isNotEmpty,
                                                  icon: Icons
                                                      .attach_money_rounded,
                                                  color: _green,
                                                  deltaPercent:
                                                      _deltaPercentVsYesterday(
                                                        todayValue:
                                                            selectedSalesTotals
                                                                .chartAmount,
                                                        yesterdayValue:
                                                            previousSalesTotals
                                                                .chartAmount,
                                                      ),
                                                  deltaLabel: 'vs período ant.',
                                                ),
                                                _CompactKpiCardData(
                                                  title: 'Clientes $periodShort',
                                                  value: selectedCustomers == 0
                                                      ? '—'
                                                      : '$selectedCustomers',
                                                  hasData:
                                                      selectedCustomers > 0,
                                                  icon: Icons.groups_outlined,
                                                  color: _orange,
                                                  deltaPercent:
                                                      _deltaPercentVsYesterday(
                                                        todayValue:
                                                            selectedCustomers,
                                                        yesterdayValue:
                                                            previousCustomers,
                                                      ),
                                                  deltaLabel: 'vs período ant.',
                                                ),
                                                _CompactKpiCardData(
                                                  title: 'Ticket prom.',
                                                  value: selectedCount == 0
                                                      ? '—'
                                                      : formatMerchantMoneyKpi(
                                                          ticketPromedio,
                                                          selectedSalesTotals
                                                              .chartCurrency,
                                                        ),
                                                  hasData: selectedCount > 0,
                                                  icon: Icons
                                                      .receipt_long_outlined,
                                                  color: _purple,
                                                  deltaPercent:
                                                      _deltaPercentVsYesterday(
                                                    todayValue: ticketPromedio,
                                                    yesterdayValue:
                                                        previousTicket,
                                                  ),
                                                  deltaLabel: 'vs período ant.',
                                                ),
                                              ],
                                            ];

                                            if (_selectedNav !=
                                                MerchantNavDestination.home) {
                                              return MerchantShellSwitcher(
                                                child: KeyedSubtree(
                                                  key: ValueKey(_selectedNav),
                                                  child: _buildWorkspace(
                                                    data: data,
                                                    validOrders: validOrders,
                                                    metricsOrders:
                                                        metricsOrders,
                                                    ordersSnapshot:
                                                        ordersSnapshot,
                                                    selectedRevenue:
                                                        selectedRevenue,
                                                    selectedCount:
                                                        selectedCount,
                                                    ticketPromedio:
                                                        ticketPromedio,
                                                    salesSeries: salesSeries,
                                                    ordersLabel: ordersLabel,
                                                    incomeLabel: incomeLabel,
                                                    topProducts: topProducts,
                                                    publicUrl: publicUrl,
                                                    displayUrl: displayUrl,
                                                    salesTotals:
                                                        selectedSalesTotals,
                                                    currencyFilter:
                                                        chartCurrencyFilter,
                                                    previousChartAmount:
                                                        previousSalesTotals
                                                            .chartAmount,
                                                  ),
                                                ),
                                              );
                                            }

                                            return MerchantShellSwitcher(
                                              child: KeyedSubtree(
                                                key: const ValueKey(
                                                  MerchantNavDestination.home,
                                                ),
                                                child: RefreshIndicator(
                                                  onRefresh: _refreshDashboard,
                                                  child: LayoutBuilder(
                                                    builder: (context, constraints) {
                                                      final viewportWidth =
                                                          constraints.maxWidth;
                                                      final isDesktop =
                                                          screenWidth >= 1024;
                                                      final contentMaxWidth =
                                                          viewportWidth >= 1200
                                                          ? 1320.0
                                                          : double.infinity;
                                                      final horizontalPadding =
                                                          viewportWidth >= 1200
                                                          ? 28.0
                                                          : (viewportWidth >=
                                                                    720
                                                                ? 22.0
                                                                : 16.0);
                                                      final isMobile =
                                                          viewportWidth < 720;
                                                      final bottomPadding =
                                                          (isMobile
                                                              ? 96
                                                              : (isSmallScreen
                                                                    ? 88
                                                                    : 96)) +
                                                          bottomInset;

                                                      final list = ListView(
                                                        padding:
                                                            EdgeInsets.fromLTRB(
                                                              horizontalPadding,
                                                              12,
                                                              horizontalPadding,
                                                              bottomPadding,
                                                            ),
                                                        children: [
                                                          MerchantHomeHeader(
                                                            commerceName: data
                                                                .comercio
                                                                .nombre,
                                                            businessOnline:
                                                                _businessOnline,
                                                            isUpdatingOnline:
                                                                _isUpdatingBusinessOnline,
                                                            onToggleOnline:
                                                                _updateBusinessOnline,
                                                            onOpenNotifications:
                                                                _openNotificationsSheet,
                                                            onOpenProfile:
                                                                _openProfile,
                                                            hoursCaption:
                                                                MerchantSession
                                                                        .isMesero
                                                                    ? 'Listo para tomar pedidos asistidos.'
                                                                    : data
                                                                        .schedule
                                                                        .statusAt()
                                                                        .caption,
                                                            showActions: false,
                                                          ),
                                                          const SizedBox(
                                                            height: 16,
                                                          ),
                                                          if (_recentCatalogResult !=
                                                              null)
                                                            _CatalogUpdateBanner(
                                                              result:
                                                                  _recentCatalogResult!,
                                                            ),
                                                          if (MerchantSession
                                                                  .canManageBilling &&
                                                              _didLoadBillingGate &&
                                                              _requiresPaymentToPublish) ...[
                                                            _PublishPaywallBanner(
                                                              onActivate:
                                                                  _openBilling,
                                                            ),
                                                            const SizedBox(
                                                              height: 16,
                                                            ),
                                                          ],
                                                          if (!MerchantSession
                                                              .isMesero) ...[
                                                            _DashboardKpiGrid(
                                                              cards: kpiCards,
                                                              columns: isDesktop
                                                                  ? 4
                                                                  : 2,
                                                              useVerticalLayout:
                                                                  isMobile,
                                                            ),
                                                            SizedBox(
                                                              height: isDesktop
                                                                  ? 18
                                                                  : 14,
                                                            ),
                                                            if (isMobile) ...[
                                                              KeyedSubtree(
                                                                key:
                                                                    _salesSectionKey,
                                                                child: _CompactSalesSummaryCard(
                                                                  title:
                                                                      'Ventas · ${_selectedSalesRange.label}',
                                                                  salesToday:
                                                                      selectedRevenue,
                                                                  ordersToday:
                                                                      selectedCount,
                                                                  averageTicket:
                                                                      ticketPromedio,
                                                                  darkText:
                                                                      _darkText,
                                                                  mutedText:
                                                                      _mutedText,
                                                                  purple:
                                                                      _purple,
                                                                  salesSeries:
                                                                      salesSeries,
                                                                  currencyFilter:
                                                                      chartCurrencyFilter,
                                                                  onCurrencyFilterChanged:
                                                                      (value) {
                                                                    setState(
                                                                      () =>
                                                                          _chartCurrencyFilter =
                                                                              value,
                                                                    );
                                                                    _bumpShell();
                                                                  },
                                                                  currencyColorFor:
                                                                      _merchantCurrencyColor,
                                                                  selectedRange:
                                                                      _selectedSalesRange,
                                                                  rangeLabel:
                                                                      _activeRangeLabel(),
                                                                  ordersLabel:
                                                                      ordersLabel,
                                                                  incomeLabel:
                                                                      incomeLabel,
                                                                  salesTotals:
                                                                      selectedSalesTotals,
                                                                  deltaPercent: _deltaPercentVsYesterday(
                                                                    todayValue:
                                                                        selectedRevenue,
                                                                    yesterdayValue:
                                                                        previousSalesTotals
                                                                            .chartAmount,
                                                                  ),
                                                                  showMiniMetrics:
                                                                      false,
                                                                  emptyMessage:
                                                                      'Tus ventas aparecerán aquí cuando recibas pedidos reales.',
                                                                  onRangeSelected:
                                                                      (
                                                                        range,
                                                                      ) => _onSalesRangeSelected(
                                                                        range,
                                                                        metricsOrders,
                                                                      ),
                                                                  onOpenOrdersForPoint:
                                                                      _openOrdersForSalesPoint,
                                                                ),
                                                              ),
                                                              const SizedBox(
                                                                height: 14,
                                                              ),
                                                            ],
                                                          ],
                                                          MerchantQuickActions(
                                                            onAddProduct:
                                                                _openAddProduct,
                                                            onEditMenu: () =>
                                                                _selectNav(
                                                                  MerchantNavDestination
                                                                      .products,
                                                                ),
                                                            onShareQr: () =>
                                                                _selectNav(
                                                                  MerchantNavDestination
                                                                      .digitalMenu,
                                                                ),
                                                            onImprovePhotos:
                                                                () => _selectNav(
                                                                  MerchantNavDestination
                                                                      .products,
                                                                ),
                                                            onConfigureHours:
                                                                () => _openHours(
                                                                  data.schedule,
                                                                ),
                                                            onTakeAssistedOrder:
                                                                () => _openAssistedPublicMenu(
                                                                  data.comercio,
                                                                ),
                                                            onOpenAppointments: () =>
                                                                _selectNav(
                                                                  MerchantNavDestination
                                                                      .appointments,
                                                                ),
                                                          ),
                                                          if (!MerchantSession
                                                              .isMesero)
                                                            const SizedBox(
                                                              height: 14,
                                                            ),
                                                          if (!MerchantSession
                                                                  .isMesero &&
                                                              isDesktop)
                                                            Row(
                                                              crossAxisAlignment:
                                                                  CrossAxisAlignment
                                                                      .start,
                                                              children: [
                                                                Expanded(
                                                                  flex: 7,
                                                                  child: Column(
                                                                    crossAxisAlignment:
                                                                        CrossAxisAlignment
                                                                            .stretch,
                                                                    children: [
                                                                      Row(
                                                                        crossAxisAlignment:
                                                                            CrossAxisAlignment.start,
                                                                        children: [
                                                                          Expanded(
                                                                            child: MerchantSmartMenuCard(
                                                                              publicUrl: publicUrl,
                                                                              displayUrl: displayUrl,
                                                                              visits: data.analytics.visits,
                                                                              scans: data.analytics.scans,
                                                                              menuOrders: _menuOrdersCount(
                                                                                validOrders,
                                                                              ),
                                                                              onCopy: _copyPublicMenuUrl,
                                                                              onDownloadQr: _openQrGenerator,
                                                                              onOpenUrl: _openPublicMenu,
                                                                            ),
                                                                          ),
                                                                          const SizedBox(
                                                                            width:
                                                                                16,
                                                                          ),
                                                                          Expanded(
                                                                            child: KeyedSubtree(
                                                                              key: _salesSectionKey,
                                                                              child: _CompactSalesSummaryCard(
                                                                                title: 'Ventas · ${_selectedSalesRange.label}',
                                                                                salesToday: selectedRevenue,
                                                                                ordersToday: selectedCount,
                                                                                averageTicket: ticketPromedio,
                                                                                darkText: _darkText,
                                                                                mutedText: _mutedText,
                                                                                purple: _purple,
                                                                                salesSeries: salesSeries,
                                                                                currencyFilter: chartCurrencyFilter,
                                                                                onCurrencyFilterChanged: (value) {
                                                                                  setState(() => _chartCurrencyFilter = value);
                                                                                  _bumpShell();
                                                                                },
                                                                                currencyColorFor: _merchantCurrencyColor,
                                                                                selectedRange: _selectedSalesRange,
                                                                                rangeLabel: _activeRangeLabel(),
                                                                                ordersLabel: ordersLabel,
                                                                                incomeLabel: incomeLabel,
                                                                                salesTotals: selectedSalesTotals,
                                                                                deltaPercent: _deltaPercentVsYesterday(
                                                                                  todayValue: selectedRevenue,
                                                                                  yesterdayValue: previousSalesTotals.chartAmount,
                                                                                ),
                                                                                showMiniMetrics: false,
                                                                                emptyMessage: 'Tus ventas aparecerán aquí cuando recibas pedidos reales.',
                                                                                onRangeSelected:
                                                                                    (
                                                                                      range,
                                                                                    ) => _onSalesRangeSelected(
                                                                                      range,
                                                                                      metricsOrders,
                                                                                    ),
                                                                                onOpenOrdersForPoint:
                                                                                    _openOrdersForSalesPoint,
                                                                              ),
                                                                            ),
                                                                          ),
                                                                        ],
                                                                      ),
                                                                      const SizedBox(
                                                                        height:
                                                                            16,
                                                                      ),
                                                                      Row(
                                                                        crossAxisAlignment:
                                                                            CrossAxisAlignment.start,
                                                                        children: [
                                                                          Expanded(
                                                                            child: Column(
                                                                              crossAxisAlignment: CrossAxisAlignment.stretch,
                                                                              children: [
                                                                                _SectionTitle(
                                                                                  title: 'Pedidos recientes',
                                                                                  actionLabel: 'Ver todos',
                                                                                  onActionTap: () => _selectNav(
                                                                                    MerchantNavDestination.orders,
                                                                                  ),
                                                                                ),
                                                                                const SizedBox(
                                                                                  height: 10,
                                                                                ),
                                                                                if (ordersSnapshot.hasError)
                                                                                  _EmptyStateCard(
                                                                                    title: 'No se pudieron cargar los pedidos',
                                                                                    subtitle: _ordersErrorSubtitle(
                                                                                      ordersSnapshot.error,
                                                                                    ),
                                                                                    icon: Icons.error_outline_rounded,
                                                                                    actionLabel: 'Reintentar',
                                                                                    onAction: _refreshDashboard,
                                                                                  )
                                                                                else if (recentOrders.isEmpty &&
                                                                                    malformedOrders.isEmpty)
                                                                                  MerchantEmptyPanel(
                                                                                    title: 'Sin pedidos recientes',
                                                                                    subtitle: 'Aquí aparecerán tus últimos pedidos cuando empiecen a llegar.',
                                                                                    icon: Icons.description_outlined,
                                                                                    actionLabel: 'Compartir tu menú',
                                                                                    onAction: _sharePublicMenu,
                                                                                  )
                                                                                else ...[
                                                                                  ...malformedOrders.map(
                                                                                    (
                                                                                      pedido,
                                                                                    ) => _MalformedOrderTile(
                                                                                      pedido: pedido,
                                                                                    ),
                                                                                  ),
                                                                                  ...recentOrders.map(
                                                                                    (
                                                                                      pedido,
                                                                                    ) => _CompactRecentOrderTile(
                                                                                      pedido: pedido,
                                                                                      onTap: () => _openOrderDetail(
                                                                                        pedido,
                                                                                      ),
                                                                                      darkText: _darkText,
                                                                                      mutedText: _mutedText,
                                                                                    ),
                                                                                  ),
                                                                                ],
                                                                              ],
                                                                            ),
                                                                          ),
                                                                          const SizedBox(
                                                                            width:
                                                                                16,
                                                                          ),
                                                                          Expanded(
                                                                            child: MerchantTopProductsCard(
                                                                              products: topProducts,
                                                                              onSeeAll: _openCurrentMenuManager,
                                                                              onAddProduct: _openAddProduct,
                                                                            ),
                                                                          ),
                                                                        ],
                                                                      ),
                                                                      if (!_hideGrowBanner) ...[
                                                                        const SizedBox(
                                                                          height:
                                                                              16,
                                                                        ),
                                                                        MerchantGrowBanner(
                                                                          onSeePlans:
                                                                              _openBilling,
                                                                          onDismiss: () => setState(
                                                                            () =>
                                                                                _hideGrowBanner = true,
                                                                          ),
                                                                        ),
                                                                      ],
                                                                      if (viewportWidth <
                                                                          1180) ...[
                                                                        const SizedBox(
                                                                          height:
                                                                              16,
                                                                        ),
                                                                        MerchantTipCard(
                                                                          onImprovePhotos:
                                                                              _openCurrentMenuManager,
                                                                        ),
                                                                        const SizedBox(
                                                                          height:
                                                                              16,
                                                                        ),
                                                                        MerchantAiCreditsCard(
                                                                          balance:
                                                                              data.aiCreditsBalance,
                                                                          onHistory: () => _openAiCredits(
                                                                            balance:
                                                                                data.aiCreditsBalance,
                                                                          ),
                                                                          onReload: () => _openAiCredits(
                                                                            balance:
                                                                                data.aiCreditsBalance,
                                                                          ),
                                                                        ),
                                                                        const SizedBox(
                                                                          height:
                                                                              16,
                                                                        ),
                                                                        MerchantProfileProgressCard(
                                                                          steps: [
                                                                            MerchantProfileStep(
                                                                              label: 'Nombre del negocio',
                                                                              done:
                                                                                  data.comercio.nombre.trim().isNotEmpty &&
                                                                                  data.comercio.nombre.trim().toLowerCase() !=
                                                                                      'comercio',
                                                                              onTap: () => _editBusinessInfo(
                                                                                data.comercio,
                                                                              ),
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'WhatsApp configurado',
                                                                              done:
                                                                                  (data.comercio.whatsapp ??
                                                                                          '')
                                                                                      .trim()
                                                                                      .isNotEmpty,
                                                                              onTap: () => _editBusinessInfo(
                                                                                data.comercio,
                                                                              ),
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'Menú con productos',
                                                                              done:
                                                                                  data.productCount >
                                                                                  0,
                                                                              onTap: _openCurrentMenuManager,
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'Horarios de atención',
                                                                              done: data.schedule.isConfigured,
                                                                              onTap: () => _openHours(
                                                                                data.schedule,
                                                                              ),
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'Fotos profesionales',
                                                                              done:
                                                                                  data.productsWithImages >
                                                                                  0,
                                                                              onTap: _openCurrentMenuManager,
                                                                            ),
                                                                          ],
                                                                        ),
                                                                      ],
                                                                    ],
                                                                  ),
                                                                ),
                                                                if (viewportWidth >=
                                                                    1180) ...[
                                                                  const SizedBox(
                                                                    width: 16,
                                                                  ),
                                                                  SizedBox(
                                                                    width: 300,
                                                                    child: Column(
                                                                      children: [
                                                                        MerchantTipCard(
                                                                          onImprovePhotos:
                                                                              _openCurrentMenuManager,
                                                                        ),
                                                                        const SizedBox(
                                                                          height:
                                                                              16,
                                                                        ),
                                                                        MerchantAiCreditsCard(
                                                                          balance:
                                                                              data.aiCreditsBalance,
                                                                          onHistory: () => _openAiCredits(
                                                                            balance:
                                                                                data.aiCreditsBalance,
                                                                          ),
                                                                          onReload: () => _openAiCredits(
                                                                            balance:
                                                                                data.aiCreditsBalance,
                                                                          ),
                                                                        ),
                                                                        const SizedBox(
                                                                          height:
                                                                              16,
                                                                        ),
                                                                        MerchantProfileProgressCard(
                                                                          steps: [
                                                                            MerchantProfileStep(
                                                                              label: 'Nombre del negocio',
                                                                              done:
                                                                                  data.comercio.nombre.trim().isNotEmpty &&
                                                                                  data.comercio.nombre.trim().toLowerCase() !=
                                                                                      'comercio',
                                                                              onTap: () => _editBusinessInfo(
                                                                                data.comercio,
                                                                              ),
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'WhatsApp configurado',
                                                                              done:
                                                                                  (data.comercio.whatsapp ??
                                                                                          '')
                                                                                      .trim()
                                                                                      .isNotEmpty,
                                                                              onTap: () => _editBusinessInfo(
                                                                                data.comercio,
                                                                              ),
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'Menú con productos',
                                                                              done:
                                                                                  data.productCount >
                                                                                  0,
                                                                              onTap: _openCurrentMenuManager,
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'Horarios de atención',
                                                                              done: data.schedule.isConfigured,
                                                                              onTap: () => _openHours(
                                                                                data.schedule,
                                                                              ),
                                                                            ),
                                                                            MerchantProfileStep(
                                                                              label: 'Fotos profesionales',
                                                                              done:
                                                                                  data.productsWithImages >
                                                                                  0,
                                                                              onTap: _openCurrentMenuManager,
                                                                            ),
                                                                          ],
                                                                        ),
                                                                      ],
                                                                    ),
                                                                  ),
                                                                ],
                                                              ],
                                                            )
                                                          else if (!MerchantSession
                                                              .isMesero) ...[
                                                            MerchantSmartMenuCard(
                                                              publicUrl:
                                                                  publicUrl,
                                                              displayUrl:
                                                                  displayUrl,
                                                              visits: data
                                                                  .analytics
                                                                  .visits,
                                                              scans: data
                                                                  .analytics
                                                                  .scans,
                                                              menuOrders:
                                                                  _menuOrdersCount(
                                                                    validOrders,
                                                                  ),
                                                              onCopy:
                                                                  _copyPublicMenuUrl,
                                                              onDownloadQr:
                                                                  _openQrGenerator,
                                                              onOpenUrl:
                                                                  _openPublicMenu,
                                                            ),
                                                            const SizedBox(
                                                              height: 12,
                                                            ),
                                                            MerchantAiCreditsCard(
                                                              balance: data
                                                                  .aiCreditsBalance,
                                                              onHistory: () =>
                                                                  _openAiCredits(
                                                                    balance: data
                                                                        .aiCreditsBalance,
                                                                  ),
                                                              onReload: () =>
                                                                  _openAiCredits(
                                                                    balance: data
                                                                        .aiCreditsBalance,
                                                                  ),
                                                            ),
                                                            const SizedBox(
                                                              height: 12,
                                                            ),
                                                            MerchantTipCard(
                                                              onImprovePhotos:
                                                                  _openCurrentMenuManager,
                                                            ),
                                                            const SizedBox(
                                                              height: 12,
                                                            ),
                                                            MerchantProfileProgressCard(
                                                              steps: [
                                                                MerchantProfileStep(
                                                                  label:
                                                                      'Nombre del negocio',
                                                                  done:
                                                                      data
                                                                          .comercio
                                                                          .nombre
                                                                          .trim()
                                                                          .isNotEmpty &&
                                                                      data.comercio.nombre
                                                                              .trim()
                                                                              .toLowerCase() !=
                                                                          'comercio',
                                                                  onTap: () =>
                                                                      _editBusinessInfo(
                                                                        data.comercio,
                                                                      ),
                                                                ),
                                                                MerchantProfileStep(
                                                                  label:
                                                                      'WhatsApp configurado',
                                                                  done:
                                                                      (data.comercio.whatsapp ??
                                                                              '')
                                                                          .trim()
                                                                          .isNotEmpty,
                                                                  onTap: () =>
                                                                      _editBusinessInfo(
                                                                        data.comercio,
                                                                      ),
                                                                ),
                                                                MerchantProfileStep(
                                                                  label:
                                                                      'Menú con productos',
                                                                  done:
                                                                      data.productCount >
                                                                      0,
                                                                  onTap:
                                                                      _openCurrentMenuManager,
                                                                ),
                                                                MerchantProfileStep(
                                                                  label:
                                                                      'Horarios de atención',
                                                                  done: data
                                                                      .schedule
                                                                      .isConfigured,
                                                                  onTap: () =>
                                                                      _openHours(
                                                                        data.schedule,
                                                                      ),
                                                                ),
                                                                MerchantProfileStep(
                                                                  label:
                                                                      'Fotos profesionales',
                                                                  done:
                                                                      data.productsWithImages >
                                                                      0,
                                                                  onTap:
                                                                      _openCurrentMenuManager,
                                                                ),
                                                              ],
                                                            ),
                                                            const SizedBox(
                                                              height: 12,
                                                            ),
                                                            _SectionTitle(
                                                              title:
                                                                  'Pedidos recientes',
                                                              actionLabel:
                                                                  'Ver todos',
                                                              onActionTap: () =>
                                                                  _selectNav(
                                                                    MerchantNavDestination
                                                                        .orders,
                                                                  ),
                                                            ),
                                                            const SizedBox(
                                                              height: 10,
                                                            ),
                                                            if (ordersSnapshot
                                                                .hasError)
                                                              _EmptyStateCard(
                                                                title:
                                                                    'No se pudieron cargar los pedidos',
                                                                subtitle:
                                                                    _ordersErrorSubtitle(
                                                                      ordersSnapshot
                                                                          .error,
                                                                    ),
                                                                icon: Icons
                                                                    .error_outline_rounded,
                                                                actionLabel:
                                                                    'Reintentar',
                                                                onAction:
                                                                    _refreshDashboard,
                                                              )
                                                            else if (recentOrders
                                                                    .isEmpty &&
                                                                malformedOrders
                                                                    .isEmpty)
                                                              MerchantEmptyPanel(
                                                                title:
                                                                    'Sin pedidos recientes',
                                                                subtitle:
                                                                    'Aquí aparecerán tus últimos pedidos cuando empiecen a llegar.',
                                                                icon: Icons
                                                                    .description_outlined,
                                                                actionLabel:
                                                                    'Compartir tu menú',
                                                                onAction:
                                                                    _sharePublicMenu,
                                                              )
                                                            else ...[
                                                              ...malformedOrders.map(
                                                                (pedido) =>
                                                                    _MalformedOrderTile(
                                                                      pedido:
                                                                          pedido,
                                                                    ),
                                                              ),
                                                              ...recentOrders.map(
                                                                (
                                                                  pedido,
                                                                ) => _CompactRecentOrderTile(
                                                                  pedido:
                                                                      pedido,
                                                                  onTap: () =>
                                                                      _openOrderDetail(
                                                                        pedido,
                                                                      ),
                                                                  darkText:
                                                                      _darkText,
                                                                  mutedText:
                                                                      _mutedText,
                                                                ),
                                                              ),
                                                            ],
                                                            const SizedBox(
                                                              height: 12,
                                                            ),
                                                            MerchantTopProductsCard(
                                                              products:
                                                                  topProducts,
                                                              onSeeAll:
                                                                  _openCurrentMenuManager,
                                                              onAddProduct:
                                                                  _openAddProduct,
                                                            ),
                                                            if (!_hideGrowBanner) ...[
                                                              const SizedBox(
                                                                height: 12,
                                                              ),
                                                              MerchantGrowBanner(
                                                                onSeePlans:
                                                                    _openBilling,
                                                                onDismiss: () =>
                                                                    setState(
                                                                      () => _hideGrowBanner =
                                                                          true,
                                                                    ),
                                                              ),
                                                            ],
                                                          ],
                                                        ],
                                                      );

                                                      return Align(
                                                        alignment:
                                                            Alignment.topCenter,
                                                        child: ConstrainedBox(
                                                          constraints:
                                                              BoxConstraints(
                                                                maxWidth:
                                                                    contentMaxWidth,
                                                              ),
                                                          child: list,
                                                        ),
                                                      );
                                                    },
                                                  ),
                                                ),
                                              ),
                                            );
                                          },
                                        );
                                      },
                                    );
                                },
                              ),
                            );
                          },
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          ),
          ),
        );
      },
    );
  }

  String _kpiSalesLabel(MerchantSalesTotals totals) {
    if (totals.orderCount <= 0 || totals.chartAmount <= 0) return '—';
    // Always prefer business main currency (already converted in summarize).
    return formatMerchantMoneyKpi(totals.chartAmount, totals.chartCurrency);
  }

  Widget _salesSummaryCard({
    required double selectedRevenue,
    required int selectedCount,
    required double ticketPromedio,
    required _SalesHistorySeries salesSeries,
    required String ordersLabel,
    required String incomeLabel,
    required List<PedidoModel> validOrders,
    required MerchantSalesTotals salesTotals,
    required String currencyFilter,
    required double previousChartAmount,
  }) {
    return _CompactSalesSummaryCard(
      title: 'Ventas · ${_selectedSalesRange.label}',
      salesToday: selectedRevenue,
      ordersToday: selectedCount,
      averageTicket: ticketPromedio,
      darkText: _darkText,
      mutedText: _mutedText,
      purple: _purple,
      salesSeries: salesSeries,
      currencyFilter: currencyFilter,
      onCurrencyFilterChanged: (value) {
        setState(() => _chartCurrencyFilter = value);
        _bumpShell();
      },
      currencyColorFor: _merchantCurrencyColor,
      selectedRange: _selectedSalesRange,
      rangeLabel: _activeRangeLabel(),
      ordersLabel: ordersLabel,
      incomeLabel: incomeLabel,
      salesTotals: salesTotals,
      deltaPercent: _deltaPercentVsYesterday(
        todayValue: selectedRevenue,
        yesterdayValue: previousChartAmount,
      ),
      showMiniMetrics: false,
      emptyMessage: 'Tus ventas aparecerán aquí cuando recibas pedidos reales.',
      onRangeSelected: (range) => _onSalesRangeSelected(range, validOrders),
      onOpenOrdersForPoint: _openOrdersForSalesPoint,
    );
  }

  Widget _buildWorkspace({
    required _DashboardSnapshot data,
    required List<PedidoModel> validOrders,
    required List<PedidoModel> metricsOrders,
    required AsyncSnapshot<List<PedidoModel>> ordersSnapshot,
    required double selectedRevenue,
    required int selectedCount,
    required double ticketPromedio,
    required _SalesHistorySeries salesSeries,
    required String ordersLabel,
    required String incomeLabel,
    required List<MerchantTopProduct> topProducts,
    required String publicUrl,
    required String displayUrl,
    required MerchantSalesTotals salesTotals,
    required String currencyFilter,
    required double previousChartAmount,
  }) {
    // Same window as the sales chart so peak hours match what merchants filter.
    final salesWindow = _resolveSalesRangeWindow(metricsOrders);
    final hourCounts = List<int>.filled(24, 0);
    for (final pedido in metricsOrders) {
      if (pedido.isArchived) continue;
      if (pedido.statusBucket == OrderStatusBucket.canceled) continue;
      if (!salesWindow.contains(pedido.createdAt)) continue;
      final hour = pedido.createdAt?.toLocal().hour;
      if (hour == null) continue;
      hourCounts[hour] += 1;
    }

    switch (_selectedNav) {
      case MerchantNavDestination.home:
        return const SizedBox.shrink();
      case MerchantNavDestination.orders:
        return MerchantOrdersWorkspace(
          key: ValueKey(
            'orders-seed-${_ordersSeedFilter?.revision ?? 0}',
          ),
          orders: validOrders,
          purgedOrderIds: _purgedOrderIds,
          errorSubtitle: ordersSnapshot.hasError
              ? _ordersErrorSubtitle(ordersSnapshot.error)
              : null,
          onRetry: _refreshDashboard,
          seedFilter: _ordersSeedFilter,
          itemBuilder: (pedido) => _CompactRecentOrderTile(
            pedido: pedido,
            onTap: () => _openOrderDetail(pedido),
            onToggleArchive: () =>
                _toggleOrderArchive(pedido, archive: !pedido.isArchived),
            onDeletePermanent: pedido.isArchived
                ? () => _deleteArchivedOrder(pedido)
                : null,
            darkText: _darkText,
            mutedText: _mutedText,
          ),
        );
      case MerchantNavDestination.appointments:
        return const SpaAppointmentsScreen();
      case MerchantNavDestination.assistant:
        return const AssistantBuilderScreen();
      case MerchantNavDestination.digitalMenu:
        return MerchantDigitalMenuWorkspace(
          publicUrl: publicUrl,
          displayUrl: displayUrl,
          menuOrders: data.analytics.orders,
          visits: data.analytics.visits,
          scans: data.analytics.scans,
          onCopy: _copyPublicMenuUrl,
          onDownloadQr: _openQrGenerator,
          onOpenUrl: _openPublicMenu,
        );
      case MerchantNavDestination.products:
        return const MerchantEmbeddedProducts();
      case MerchantNavDestination.clients:
        final clientOrders = _clientOrders;
        if (clientOrders == null) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            unawaited(_loadClientOrders());
          });
          return const Center(child: CircularProgressIndicator());
        }
        return MerchantClientsWorkspace(
          orders: _mergeWithLive(clientOrders, validOrders),
          onOpenClient: _openClient,
        );
      case MerchantNavDestination.stats:
        return MerchantStatsWorkspace(
          salesCard: KeyedSubtree(
            key: _salesSectionKey,
            child: _salesSummaryCard(
              selectedRevenue: selectedRevenue,
              selectedCount: selectedCount,
              ticketPromedio: ticketPromedio,
              salesSeries: salesSeries,
              ordersLabel: ordersLabel,
              incomeLabel: incomeLabel,
              validOrders: metricsOrders,
              salesTotals: salesTotals,
              currencyFilter: currencyFilter,
              previousChartAmount: previousChartAmount,
            ),
          ),
          topProducts: topProducts,
          hourCounts: hourCounts,
          analytics: data.analytics,
          onSeeProducts: () => _selectNav(MerchantNavDestination.products),
          onAddProduct: _openAddProduct,
        );
      case MerchantNavDestination.marketing:
        return const MerchantMarketingWorkspace();
      case MerchantNavDestination.settings:
        return MerchantSettingsHub(
          comercio: data.comercio,
          planName: _billingPlanName,
          hoursSubtitle: data.schedule.isConfigured
              ? (data.schedule.statusAt().caption ?? 'Horario configurado')
              : (MerchantSession.isSpa
                  ? 'Define el horario de atención del spa'
                  : 'Define cuándo recibes pedidos'),
          accountEmail:
              Supabase.instance.client.auth.currentUser?.email?.trim() ?? '',
          onOpenBusiness: () => _openBusinessSettings(
            data.comercio,
            MerchantBusinessSettingsSection.profile,
          ),
          onOpenAppearance: () => _openBusinessSettings(
            data.comercio,
            MerchantBusinessSettingsSection.appearance,
          ),
          onOpenPayments: () => _openBusinessSettings(
            data.comercio,
            MerchantBusinessSettingsSection.payments,
          ),
          onOpenOperations: () => _openBusinessSettings(
            data.comercio,
            MerchantBusinessSettingsSection.operations,
          ),
          onOpenHours: () => _openHours(data.schedule),
          onOpenEncargo: _openEncargoConfig,
          onOpenPlan: () => _selectNav(MerchantNavDestination.plan),
          onOpenUsers: _openStaff,
          onOpenAccount: _openAccount,
          onOpenKioskHome: _openKioskHome,
          onOpenDelivery: _openDeliverySettings,
          onOpenConversations: () => unawaited(_openChatConversations()),
        );
      case MerchantNavDestination.plan:
        return const MerchantEmbeddedBilling();
    }
  }

  // ignore: unused_element
  Future<void> _openAllOrdersSheet(List<PedidoModel> orders) async {
    if (!mounted) return;

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      showDragHandle: true,
      builder: (sheetContext) {
        return DraggableScrollableSheet(
          expand: false,
          initialChildSize: 0.82,
          maxChildSize: 0.96,
          minChildSize: 0.55,
          builder: (context, controller) {
            return ListView.separated(
              controller: controller,
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
              itemCount: orders.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (context, index) {
                final pedido = orders[index];
                return _CompactRecentOrderTile(
                  pedido: pedido,
                  onTap: () async {
                    Navigator.of(sheetContext).pop();
                    await _openOrderDetail(pedido);
                  },
                  darkText: _darkText,
                  mutedText: _mutedText,
                );
              },
            );
          },
        );
      },
    );
  }
}

// ignore: unused_element
class _DashboardHeader extends StatelessWidget {
  const _DashboardHeader({
    required this.commerceName,
    required this.darkText,
    required this.mutedText,
    required this.onOpenNotifications,
    required this.onOpenProfile,
    required this.onActionSelected,
  });

  final String commerceName;
  final Color darkText;
  final Color mutedText;
  final VoidCallback onOpenNotifications;
  final VoidCallback onOpenProfile;
  final ValueChanged<_DashboardAction> onActionSelected;

  @override
  Widget build(BuildContext context) {
    final resolvedName = commerceName.trim().isEmpty
        ? 'Comercio'
        : commerceName.trim();
    final isMobile = MediaQuery.sizeOf(context).width < 720;

    final actionButtons = Wrap(
      spacing: isMobile ? 6 : 8,
      runSpacing: 8,
      alignment: WrapAlignment.end,
      children: [
        _HeaderCircleButton(
          icon: Icons.notifications_none_rounded,
          tooltip: 'Notificaciones',
          onTap: onOpenNotifications,
          size: isMobile ? 40 : 36,
        ),
        _HeaderCircleButton(
          icon: Icons.account_circle_outlined,
          tooltip: 'Perfil',
          onTap: onOpenProfile,
          size: isMobile ? 40 : 36,
        ),
        PopupMenuButton<_DashboardAction>(
          tooltip: 'Más acciones',
          onSelected: onActionSelected,
          itemBuilder: (context) => const [
            PopupMenuItem(
              value: _DashboardAction.refresh,
              child: _MenuActionRow(
                icon: Icons.refresh_rounded,
                label: 'Refrescar dashboard',
              ),
            ),
            PopupMenuDivider(),
            PopupMenuItem(
              value: _DashboardAction.magicMenu,
              child: _MenuActionRow(
                icon: Icons.auto_awesome_rounded,
                label: 'Escanear con IA',
              ),
            ),
            PopupMenuItem(
              value: _DashboardAction.manageMenu,
              child: _MenuActionRow(
                icon: Icons.restaurant_menu_rounded,
                label: 'Gestionar menú actual',
              ),
            ),
            PopupMenuItem(
              value: _DashboardAction.showQr,
              child: _MenuActionRow(
                icon: Icons.qr_code_2_rounded,
                label: 'Generar QR',
              ),
            ),
            PopupMenuItem(
              value: _DashboardAction.shareMenu,
              child: _MenuActionRow(
                icon: Icons.share_rounded,
                label: 'Compartir menú',
              ),
            ),
            PopupMenuItem(
              value: _DashboardAction.copyLink,
              child: _MenuActionRow(
                icon: Icons.copy_all_rounded,
                label: 'Copiar enlace',
              ),
            ),
            PopupMenuItem(
              value: _DashboardAction.openWeb,
              child: _MenuActionRow(
                icon: Icons.open_in_browser_rounded,
                label: 'Abrir menú web',
              ),
            ),
            PopupMenuDivider(),
            PopupMenuItem(
              value: _DashboardAction.billing,
              child: _MenuActionRow(
                icon: Icons.payments_outlined,
                label: 'Plan y facturación',
              ),
            ),
          ],
          child: _HeaderCircleButton(
            icon: Icons.more_horiz_rounded,
            tooltip: 'Más acciones',
            size: isMobile ? 40 : 36,
          ),
        ),
      ],
    );

    final greetingBlock = Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          '¡Hola, $resolvedName! 👋',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: GoogleFonts.poppins(
            fontSize: isMobile ? 20 : 22,
            fontWeight: FontWeight.w800,
            color: darkText,
            height: 1.15,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          'Aquí tienes un resumen de tu negocio.',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: GoogleFonts.poppins(
            fontSize: 13,
            fontWeight: FontWeight.w500,
            color: mutedText,
          ),
        ),
      ],
    );

    if (isMobile) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          greetingBlock,
          const SizedBox(height: 10),
          Align(alignment: Alignment.centerRight, child: actionButtons),
        ],
      );
    }

    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(child: greetingBlock),
        const SizedBox(width: 10),
        actionButtons,
      ],
    );
  }
}

class _HeaderCircleButton extends StatelessWidget {
  const _HeaderCircleButton({
    required this.icon,
    required this.tooltip,
    this.onTap,
    this.size = 36,
  });

  final IconData icon;
  final String tooltip;
  final VoidCallback? onTap;
  final double size;

  @override
  Widget build(BuildContext context) {
    final iconSize = size >= 40 ? 20.0 : 18.0;

    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(999),
      child: InkWell(
        borderRadius: BorderRadius.circular(999),
        onTap: onTap,
        child: Tooltip(
          message: tooltip,
          child: Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: const Color(0xFFE5E7EB)),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x120F172A),
                  blurRadius: 8,
                  offset: Offset(0, 3),
                ),
              ],
            ),
            child: Icon(icon, size: iconSize, color: const Color(0xFF11183C)),
          ),
        ),
      ),
    );
  }
}

class _CompactKpiCardData {
  const _CompactKpiCardData({
    required this.title,
    required this.value,
    required this.icon,
    required this.color,
    required this.deltaPercent,
    this.hasData = true,
    this.deltaLabel = 'vs ayer',
  });

  final String title;
  final String value;
  final IconData icon;
  final Color color;
  final double deltaPercent;
  final _KpiTrendSemantics trendSemantics = _KpiTrendSemantics.growthIsPositive;
  final bool hasData;
  final String deltaLabel;
}

enum _KpiTrendSemantics {
  growthIsPositive,
  growthIsNegativeWarning,
  growthIsNegativeBad,
}

class _DashboardKpiGrid extends StatelessWidget {
  const _DashboardKpiGrid({
    required this.cards,
    required this.columns,
    this.useVerticalLayout = false,
  });

  final List<_CompactKpiCardData> cards;
  final int columns;
  final bool useVerticalLayout;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        const gap = 12.0;
        final gridCardHeight = useVerticalLayout ? 118.0 : 112.0;
        final safeColumns = columns.clamp(1, 6);
        final totalGap = gap * (safeColumns - 1);
        final itemWidth = safeColumns == 1
            ? constraints.maxWidth
            : (constraints.maxWidth - totalGap) / safeColumns;

        return Wrap(
          spacing: gap,
          runSpacing: gap,
          children: [
            for (final card in cards)
              SizedBox(
                width: itemWidth,
                height: gridCardHeight,
                child: _CompactKpiCard(
                  data: card,
                  fixedWidth: null,
                  useVerticalLayout: useVerticalLayout,
                ),
              ),
          ],
        );
      },
    );
  }
}

class _CompactKpiCard extends StatelessWidget {
  const _CompactKpiCard({
    required this.data,
    required this.fixedWidth,
    this.useVerticalLayout = false,
  });

  final _CompactKpiCardData data;
  final double? fixedWidth;
  final bool useVerticalLayout;

  static const _greenTrend = Color(0xFF16A34A);
  static const _redTrend = Color(0xFFEF4444);
  static const _orangeTrend = Color(0xFFF97316);

  Color _trendColor(bool isUp) {
    switch (data.trendSemantics) {
      case _KpiTrendSemantics.growthIsPositive:
        return isUp ? _greenTrend : _redTrend;
      case _KpiTrendSemantics.growthIsNegativeWarning:
        return isUp ? _orangeTrend : _greenTrend;
      case _KpiTrendSemantics.growthIsNegativeBad:
        return isUp ? _redTrend : _greenTrend;
    }
  }

  Widget _kpiTrend({
    required double iconSize,
    required double fontSize,
    bool compact = false,
  }) {
    if (!data.hasData) {
      return Text(
        'Todavía no hay datos',
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: GoogleFonts.poppins(
          fontSize: fontSize,
          color: const Color(0xFF6B6F92),
          fontWeight: FontWeight.w600,
        ),
      );
    }
    final isUp = data.deltaPercent >= 0;
    final trendColor = _trendColor(isUp);
    final trendValue = data.deltaPercent.abs().round();
    final label = Text(
      '$trendValue% ${data.deltaLabel}',
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: GoogleFonts.poppins(
        fontSize: fontSize,
        color: trendColor,
        fontWeight: FontWeight.w600,
      ),
    );
    return Row(
      mainAxisSize: compact ? MainAxisSize.min : MainAxisSize.max,
      children: [
        Icon(
          isUp ? Icons.arrow_drop_up_rounded : Icons.arrow_drop_down_rounded,
          size: iconSize,
          color: trendColor,
        ),
        if (compact) label else Flexible(child: label),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final useGridLayout = fixedWidth == null;

    if (useGridLayout) {
      if (useVerticalLayout) {
        return Container(
          width: double.infinity,
          height: double.infinity,
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: const Color(0xFFE8EAF2)),
            boxShadow: const [
              BoxShadow(
                color: Color(0x100F172A),
                blurRadius: 10,
                offset: Offset(0, 4),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 30,
                height: 30,
                decoration: BoxDecoration(
                  color: data.color.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(data.icon, color: data.color, size: 16),
              ),
              const Spacer(),
              SizedBox(
                width: double.infinity,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    data.value,
                    maxLines: 1,
                    softWrap: false,
                    style: GoogleFonts.poppins(
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                      color: const Color(0xFF11183C),
                      height: 1,
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 2),
              Text(
                data.title,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: GoogleFonts.poppins(
                  fontSize: 11,
                  color: const Color(0xFF6B6F92),
                  fontWeight: FontWeight.w600,
                ),
              ),
              const SizedBox(height: 2),
              _kpiTrend(iconSize: 14, fontSize: 10),
            ],
          ),
        );
      }

      return Container(
        width: double.infinity,
        height: double.infinity,
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: const Color(0xFFE8EAF2)),
          boxShadow: const [
            BoxShadow(
              color: Color(0x100F172A),
              blurRadius: 10,
              offset: Offset(0, 4),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Expanded(
                  child: Text(
                    data.title,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.poppins(
                      fontSize: 12,
                      color: const Color(0xFF6B6F92),
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: data.color.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(11),
                  ),
                  child: Icon(data.icon, color: data.color, size: 18),
                ),
              ],
            ),
            const Spacer(),
            Row(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Expanded(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(
                      data.value,
                      maxLines: 1,
                      softWrap: false,
                      style: GoogleFonts.poppins(
                        fontSize: 24,
                        fontWeight: FontWeight.w800,
                        color: const Color(0xFF11183C),
                        height: 1,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: _kpiTrend(iconSize: 18, fontSize: 11, compact: true),
                ),
              ],
            ),
          ],
        ),
      );
    }

    return Container(
      width: fixedWidth,
      height: 124,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: const Color(0xFFE8EAF2)),
        boxShadow: const [
          BoxShadow(
            color: Color(0x100F172A),
            blurRadius: 10,
            offset: Offset(0, 4),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(
              color: data.color.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(11),
            ),
            child: Icon(data.icon, color: data.color, size: 18),
          ),
          const Spacer(),
          SizedBox(
            width: double.infinity,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                data.value,
                maxLines: 1,
                softWrap: false,
                style: GoogleFonts.poppins(
                  fontSize: 24,
                  fontWeight: FontWeight.w800,
                  color: const Color(0xFF11183C),
                  height: 1,
                  fontFeatures: const [FontFeature.tabularFigures()],
                ),
              ),
            ),
          ),
          const SizedBox(height: 1),
          Text(
            data.title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: GoogleFonts.poppins(
              fontSize: 11.5,
              color: const Color(0xFF6B6F92),
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 4),
          _kpiTrend(iconSize: 14, fontSize: 10.5),
        ],
      ),
    );
  }
}

// ignore: unused_element
class _CompactBusinessConfigBanner extends StatelessWidget {
  const _CompactBusinessConfigBanner({
    required this.title,
    required this.subtitle,
    required this.onEdit,
    required this.onManageMenu,
    required this.businessOnline,
    required this.businessLogoUrl,
    required this.purple,
  });

  final String title;
  final String subtitle;
  final VoidCallback onEdit;
  final VoidCallback onManageMenu;
  final bool businessOnline;
  final String? businessLogoUrl;
  final Color purple;

  @override
  Widget build(BuildContext context) {
    const background = Color(0xFFF0E8FF);
    const surface = Colors.white;
    const accentText = Color(0xFF7C3AED);
    const darkText = Color(0xFF11183C);
    const bodyText = Color(0xFF5E6282);
    const success = Color(0xFF16A34A);
    const danger = Color(0xFFEF4444);
    final hasLogo = (businessLogoUrl ?? '').trim().isNotEmpty;
    final statusColor = businessOnline ? success : danger;
    final statusBackground = businessOnline
        ? const Color(0xFFDDF7E7)
        : const Color(0xFFFEE2E2);
    final statusLabel = businessOnline ? 'Abierto' : 'Pausado';

    return LayoutBuilder(
      builder: (context, constraints) {
        final viewportWidth = MediaQuery.sizeOf(context).width;
        final isMobile = viewportWidth < 720;
        final isDesktop = viewportWidth >= 1024;
        final stackActions =
            isMobile || (!isDesktop && constraints.maxWidth < 520);
        final compactHeader = isMobile || constraints.maxWidth < 430;
        final denseDesktop = isDesktop;

        final editAction = _BusinessActionTile(
          title: 'Configuración',
          subtitle: 'Ajustes y perfil',
          icon: Icons.settings_outlined,
          accent: accentText,
          onTap: onEdit,
          compact: denseDesktop || isMobile,
          stacked: stackActions,
        );
        final menuAction = _BusinessActionTile(
          title: 'Menú digital',
          subtitle: 'Productos y categorías',
          icon: Icons.restaurant_menu_rounded,
          accent: success,
          onTap: onManageMenu,
          compact: denseDesktop || isMobile,
          stacked: stackActions,
        );

        return Container(
          padding: denseDesktop
              ? const EdgeInsets.fromLTRB(16, 14, 16, 14)
              : (isMobile
                    ? const EdgeInsets.fromLTRB(14, 14, 14, 12)
                    : const EdgeInsets.fromLTRB(18, 18, 18, 16)),
          decoration: BoxDecoration(
            color: background,
            borderRadius: BorderRadius.circular(22),
            boxShadow: const [
              BoxShadow(
                color: Color(0x140F172A),
                blurRadius: 20,
                offset: Offset(0, 10),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          width: denseDesktop ? 48 : (isMobile ? 44 : 56),
                          height: denseDesktop ? 48 : (isMobile ? 44 : 56),
                          decoration: BoxDecoration(
                            color: surface.withValues(alpha: 0.9),
                            shape: BoxShape.circle,
                            border: Border.all(
                              color: accentText.withValues(alpha: 0.14),
                            ),
                          ),
                          child: ClipOval(
                            child: hasLogo
                                ? CachedNetworkImage(
                                    imageUrl: businessLogoUrl!.trim(),
                                    fit: BoxFit.cover,
                                    errorWidget: (_, _, _) => Icon(
                                      Icons.storefront_rounded,
                                      color: accentText,
                                      size: denseDesktop ? 24 : 28,
                                    ),
                                  )
                                : Icon(
                                    Icons.storefront_rounded,
                                    color: accentText,
                                    size: denseDesktop ? 24 : 28,
                                  ),
                          ),
                        ),
                        SizedBox(height: denseDesktop ? 8 : 12),
                        Text(
                          'Centro de gestión',
                          style: GoogleFonts.poppins(
                            color: accentText,
                            fontWeight: FontWeight.w600,
                            fontSize: denseDesktop ? 12.5 : 13,
                          ),
                        ),
                        SizedBox(height: denseDesktop ? 3 : 4),
                        Text(
                          'Tu negocio',
                          style: GoogleFonts.poppins(
                            color: darkText,
                            fontWeight: FontWeight.w700,
                            fontSize: compactHeader
                                ? (isMobile ? 24 : 28)
                                : (denseDesktop ? 26 : 32),
                            height: 1,
                          ),
                        ),
                        SizedBox(height: denseDesktop ? 6 : 8),
                        ConstrainedBox(
                          constraints: BoxConstraints(
                            maxWidth: compactHeader ? double.infinity : 360,
                          ),
                          child: Text(
                            'Administra la información de tu negocio y tu menú digital.',
                            style: GoogleFonts.poppins(
                              color: bodyText,
                              fontWeight: FontWeight.w500,
                              fontSize: denseDesktop ? 13.5 : 14,
                              height: denseDesktop ? 1.35 : 1.45,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (!isMobile) ...[
                    const SizedBox(width: 14),
                    Container(
                      width: compactHeader ? 96 : (denseDesktop ? 88 : 128),
                      height: compactHeader ? 96 : (denseDesktop ? 88 : 128),
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        gradient: LinearGradient(
                          colors: [
                            Colors.white.withValues(alpha: 0.95),
                            const Color(0xFFE4D7FF),
                          ],
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                        ),
                      ),
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          Container(
                            width: compactHeader
                                ? 70
                                : (denseDesktop ? 64 : 92),
                            height: compactHeader
                                ? 70
                                : (denseDesktop ? 64 : 92),
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: Colors.white.withValues(alpha: 0.42),
                            ),
                          ),
                          Icon(
                            Icons.store_mall_directory_rounded,
                            size: compactHeader ? 42 : (denseDesktop ? 44 : 56),
                            color: purple.withValues(alpha: 0.72),
                          ),
                        ],
                      ),
                    ),
                  ] else ...[
                    const SizedBox(width: 8),
                    Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        gradient: LinearGradient(
                          colors: [
                            Colors.white.withValues(alpha: 0.95),
                            const Color(0xFFE4D7FF),
                          ],
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                        ),
                      ),
                      child: Icon(
                        Icons.store_mall_directory_rounded,
                        size: 26,
                        color: purple.withValues(alpha: 0.72),
                      ),
                    ),
                  ],
                ],
              ),
              SizedBox(height: denseDesktop ? 14 : (isMobile ? 12 : 18)),
              if (stackActions)
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    editAction,
                    SizedBox(height: isMobile ? 10 : 12),
                    menuAction,
                  ],
                )
              else
                Row(
                  children: [
                    Expanded(child: editAction),
                    const SizedBox(width: 12),
                    Expanded(child: menuAction),
                  ],
                ),
              SizedBox(height: denseDesktop ? 12 : (isMobile ? 10 : 14)),
              Row(
                children: [
                  Container(
                    width: 10,
                    height: 10,
                    decoration: BoxDecoration(
                      color: statusColor,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    'Estado del negocio:',
                    style: GoogleFonts.poppins(
                      color: bodyText,
                      fontWeight: FontWeight.w500,
                      fontSize: 13,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 5,
                    ),
                    decoration: BoxDecoration(
                      color: statusBackground,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      statusLabel,
                      style: GoogleFonts.poppins(
                        color: statusColor,
                        fontWeight: FontWeight.w700,
                        fontSize: 12.5,
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        );
      },
    );
  }
}

class _BusinessActionTile extends StatelessWidget {
  const _BusinessActionTile({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.accent,
    required this.onTap,
    this.compact = false,
    this.stacked = false,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final Color accent;
  final VoidCallback onTap;
  final bool compact;
  final bool stacked;

  @override
  Widget build(BuildContext context) {
    final viewportWidth = MediaQuery.sizeOf(context).width;
    final isVeryNarrow = viewportWidth < 360;
    final horizontalPadding = stacked ? 12.0 : (compact ? 12.0 : 14.0);
    final verticalPadding = stacked ? 10.0 : (compact ? 11.0 : 14.0);
    final badgeSize = stacked ? 42.0 : (compact ? 44.0 : 50.0);
    final badgeRadius = stacked ? 13.0 : (compact ? 14.0 : 16.0);
    final iconSize = stacked ? 21.0 : (compact ? 22.0 : 26.0);
    final titleSize = stacked ? 14.5 : (compact ? 15.0 : 16.0);
    final subtitleSize = stacked ? 12.0 : (compact ? 12.5 : 13.0);

    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(18),
        child: Ink(
          padding: EdgeInsets.symmetric(
            horizontal: horizontalPadding,
            vertical: verticalPadding,
          ),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(18),
            boxShadow: const [
              BoxShadow(
                color: Color(0x0F0F172A),
                blurRadius: 10,
                offset: Offset(0, 4),
              ),
            ],
          ),
          child: Row(
            children: [
              Container(
                width: badgeSize,
                height: badgeSize,
                decoration: BoxDecoration(
                  color: accent.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(badgeRadius),
                ),
                child: Icon(icon, color: accent, size: iconSize),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      maxLines: stacked ? 1 : null,
                      overflow: stacked ? TextOverflow.ellipsis : null,
                      style: GoogleFonts.poppins(
                        color: const Color(0xFF11183C),
                        fontWeight: FontWeight.w700,
                        fontSize: titleSize,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      subtitle,
                      maxLines: stacked ? (isVeryNarrow ? 2 : 1) : null,
                      overflow: stacked ? TextOverflow.ellipsis : null,
                      softWrap: true,
                      style: GoogleFonts.poppins(
                        color: const Color(0xFF5E6282),
                        fontWeight: FontWeight.w500,
                        fontSize: subtitleSize,
                        height: 1.35,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Icon(Icons.arrow_forward_ios_rounded, size: 16, color: accent),
            ],
          ),
        ),
      ),
    );
  }
}

class _CompactSalesSummaryCard extends StatelessWidget {
  const _CompactSalesSummaryCard({
    required this.salesToday,
    required this.ordersToday,
    required this.averageTicket,
    required this.darkText,
    required this.mutedText,
    required this.purple,
    required this.salesSeries,
    required this.currencyFilter,
    required this.onCurrencyFilterChanged,
    required this.currencyColorFor,
    required this.selectedRange,
    required this.rangeLabel,
    required this.ordersLabel,
    required this.incomeLabel,
    required this.onRangeSelected,
    required this.onOpenOrdersForPoint,
    this.title = 'Resumen de ventas',
    this.deltaPercent = 0,
    this.showMiniMetrics = true,
    this.emptyMessage,
    this.salesTotals,
  });

  final double salesToday;
  final int ordersToday;
  final double averageTicket;
  final Color darkText;
  final Color mutedText;
  final Color purple;
  final _SalesHistorySeries salesSeries;
  final String currencyFilter;
  final ValueChanged<String> onCurrencyFilterChanged;
  final Color Function(String currency) currencyColorFor;
  final _SalesRange selectedRange;
  final String rangeLabel;
  final String ordersLabel;
  final String incomeLabel;
  final ValueChanged<_SalesRange> onRangeSelected;
  final ValueChanged<_SalesHistoryPoint> onOpenOrdersForPoint;
  final String title;
  final double deltaPercent;
  final bool showMiniMetrics;
  final String? emptyMessage;
  final MerchantSalesTotals? salesTotals;

  @override
  Widget build(BuildContext context) {
    final hasSalesData = salesToday > 0 || ordersToday > 0;
    final points = salesSeries.points;
    final labels = points.isEmpty
        ? const <String>['L', 'M', 'X', 'J', 'V', 'S', 'D']
        : salesSeries.labels;
    final tooltipLabels = points.isEmpty ? labels : salesSeries.tooltipLabels;
    final primarySeries = points.isEmpty
        ? const <double>[0, 0, 0, 0, 0, 0, 0]
        : salesSeries.valuesForFilter(currencyFilter);

    var highlightIndex = 0;
    var peak = -1.0;
    for (var i = 0; i < primarySeries.length; i++) {
      if (primarySeries[i] >= peak) {
        peak = primarySeries[i];
        highlightIndex = i;
      }
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final isMobile = MediaQuery.sizeOf(context).width < 720;

        final rangeSelector = InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () async {
            final selected = await showModalBottomSheet<_SalesRange>(
              context: context,
              useRootNavigator: true,
              showDragHandle: true,
              builder: (sheetContext) => SafeArea(
                child: ListView(
                  shrinkWrap: true,
                  padding: const EdgeInsets.only(bottom: 12),
                  children: _SalesRange.values
                      .map(
                        (range) => ListTile(
                          title: Text(range.label),
                          trailing: range == selectedRange
                              ? const Icon(Icons.check_rounded)
                              : null,
                          onTap: () => Navigator.of(sheetContext).pop(range),
                        ),
                      )
                      .toList(growable: false),
                ),
              ),
            );
            if (selected != null) onRangeSelected(selected);
          },
          child: Container(
            height: 34,
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: const Color(0xFFF8F8FD),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0xFFE9EAF4)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  rangeLabel,
                  style: GoogleFonts.poppins(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: mutedText,
                  ),
                ),
                const SizedBox(width: 6),
                Icon(
                  Icons.keyboard_arrow_down_rounded,
                  size: 16,
                  color: mutedText,
                ),
              ],
            ),
          ),
        );

        final totals = salesTotals;
        final preferred = salesSeries.preferredCurrency;
        final filterIsUsd = currencyFilter == 'usd_estimate';
        final filterIsAll = currencyFilter == 'all';
        final filterIsPreferred = currencyFilter == preferred;
        final heroAmount = !hasSalesData
            ? null
            : filterIsUsd
            ? (totals?.usdEstimate ?? 0)
            : (filterIsAll || filterIsPreferred)
            ? (totals?.chartAmount ?? salesToday)
            : (totals?.buckets
                    .where((b) => b.currency == currencyFilter)
                    .fold<double>(0, (sum, b) => sum + b.amount) ??
                0);
        final heroCurrency = filterIsUsd
            ? 'USD'
            : (filterIsAll || filterIsPreferred)
            ? (totals?.chartCurrency ?? preferred)
            : currencyFilter;
        final heroIsConverted =
            (filterIsAll || filterIsPreferred) &&
            (totals?.buckets.length ?? 0) > 1 &&
            heroCurrency == preferred;
        final primaryLabel = heroAmount == null || heroAmount <= 0
            ? null
            : formatMerchantMoneyCompact(heroAmount, heroCurrency);
        final primaryExact = heroAmount == null || heroAmount <= 0
            ? null
            : formatMerchantMoneyExact(heroAmount, heroCurrency);

        final salesTotalBlock = Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              filterIsUsd
                  ? 'Total ≈ USD'
                  : heroIsConverted
                  ? 'Total ≈ $preferred'
                  : 'Ventas totales',
              style: GoogleFonts.poppins(
                fontSize: 11,
                fontWeight: FontWeight.w500,
                color: mutedText,
              ),
            ),
            const SizedBox(height: 4),
            if (primaryLabel == null)
              Text(
                '—',
                style: GoogleFonts.poppins(
                  fontSize: isMobile ? 28 : 32,
                  height: 0.98,
                  fontWeight: FontWeight.w700,
                  color: darkText,
                ),
              )
            else
              Tooltip(
                message: primaryExact ?? primaryLabel,
                waitDuration: const Duration(milliseconds: 280),
                child: SizedBox(
                  width: double.infinity,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    alignment: Alignment.centerLeft,
                    child: Text(
                      primaryLabel,
                      maxLines: 1,
                      softWrap: false,
                      style: GoogleFonts.poppins(
                        fontSize: isMobile ? 26 : 30,
                        height: 1.05,
                        fontWeight: FontWeight.w700,
                        color: darkText,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  ),
                ),
              ),
            if (hasSalesData &&
                totals != null &&
                totals.buckets.isNotEmpty) ...[
              const SizedBox(height: 6),
              for (final bucket in totals.buckets.take(4))
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    '${formatMerchantMoneyExact(bucket.amount, bucket.currency)} · ${bucket.count} pedido${bucket.count == 1 ? '' : 's'}',
                    style: GoogleFonts.poppins(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: mutedText,
                      height: 1.25,
                    ),
                  ),
                ),
              if (totals.usdEstimate != null &&
                  !totals.chartIsUsd &&
                  totals.usdCoveredOrders > 0)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text(
                    '≈ ${formatMerchantMoneyExact(totals.usdEstimate!, 'USD')}',
                    style: GoogleFonts.poppins(
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                      color: purple,
                      height: 1.25,
                    ),
                  ),
                ),
            ],
            const SizedBox(height: 8),
            if (hasSalesData)
              DecoratedBox(
                decoration: BoxDecoration(
                  color: deltaPercent >= 0
                      ? const Color(0xFFE9F8EF)
                      : const Color(0xFFFDECEC),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        deltaPercent >= 0
                            ? Icons.arrow_upward_rounded
                            : Icons.arrow_downward_rounded,
                        color: deltaPercent >= 0
                            ? const Color(0xFF16A34A)
                            : const Color(0xFFEF4444),
                        size: 14,
                      ),
                      const SizedBox(width: 3),
                      Flexible(
                        child: Text(
                          '${deltaPercent.abs().round()}% vs período anterior',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: GoogleFonts.poppins(
                            fontSize: 11,
                            fontWeight: FontWeight.w700,
                            color: deltaPercent >= 0
                                ? const Color(0xFF16A34A)
                                : const Color(0xFFEF4444),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              )
            else
              Text(
                emptyMessage ?? 'Todavía no tienes ventas',
                style: GoogleFonts.poppins(
                  fontSize: 12,
                  fontWeight: FontWeight.w500,
                  color: mutedText,
                ),
              ),
          ],
        );

        final currencySelector = SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: [
              _ChartFilterChip(
                label: 'Todas',
                selected: currencyFilter == 'all',
                color: purple,
                onTap: () => onCurrencyFilterChanged('all'),
              ),
              const SizedBox(width: 6),
              _ChartFilterChip(
                label: preferred,
                selected: currencyFilter == preferred,
                color: currencyColorFor(preferred),
                onTap: () => onCurrencyFilterChanged(preferred),
              ),
              for (final code in salesSeries.currencies) ...[
                if (code == preferred) const SizedBox.shrink() else ...[
                  const SizedBox(width: 6),
                  _ChartFilterChip(
                    label: code,
                    selected: currencyFilter == code,
                    color: currencyColorFor(code),
                    onTap: () => onCurrencyFilterChanged(code),
                  ),
                ],
              ],
              const SizedBox(width: 6),
              _ChartFilterChip(
                label: '≈ USD',
                selected: currencyFilter == 'usd_estimate',
                color: const Color(0xFF7C3AED),
                onTap: () => onCurrencyFilterChanged('usd_estimate'),
              ),
            ],
          ),
        );

        final legend = Wrap(
          spacing: 10,
          runSpacing: 6,
          children: [
            if (currencyFilter == 'all' || currencyFilter == preferred)
              _ChartLegendItem(
                color: currencyColorFor(preferred),
                label: '≈ $preferred',
                dashed: true,
              ),
            if (currencyFilter == 'all')
              for (final code in salesSeries.currencies)
                _ChartLegendItem(
                  color: currencyColorFor(code),
                  label: code,
                )
            else if (currencyFilter == 'usd_estimate')
              _ChartLegendItem(
                color: const Color(0xFF7C3AED),
                label: '≈ USD',
                dashed: true,
              )
            else if (currencyFilter != preferred)
              _ChartLegendItem(
                color: currencyColorFor(currencyFilter),
                label: currencyFilter,
              ),
          ],
        );

        final chartWidget = _SalesSummaryChart(
          series: salesSeries,
          currencyFilter: currencyFilter,
          labels: labels,
          tooltipLabels: tooltipLabels,
          highlightIndex: highlightIndex,
          purple: purple,
          currencyColorFor: currencyColorFor,
          isMobile: isMobile,
          onOpenOrders: onOpenOrdersForPoint,
        );

        final ticketCard = _SalesMiniCard(
          data: _SalesMiniData(
            label: 'Ticket promedio',
            value: hasSalesData
                ? formatMerchantMoneyCompact(
                    averageTicket,
                    heroCurrency,
                  )
                : '—',
            color: const Color(0xFF8B5CF6),
            icon: Icons.receipt_rounded,
          ),
        );
        final ordersCard = _SalesMiniCard(
          data: _SalesMiniData(
            label: ordersLabel,
            value: hasSalesData ? '$ordersToday' : '—',
            color: const Color(0xFF3B82F6),
            icon: Icons.bar_chart_rounded,
          ),
        );
        final incomeCard = _SalesMiniCard(
          data: _SalesMiniData(
            label: incomeLabel,
            value: hasSalesData && primaryLabel != null ? primaryLabel : '—',
            color: const Color(0xFF22C55E),
            icon: Icons.attach_money_rounded,
          ),
        );

        final Widget miniMetrics;
        if (isMobile && constraints.maxWidth < 400) {
          miniMetrics = Column(
            children: [
              Row(
                children: [
                  Expanded(child: ticketCard),
                  const SizedBox(width: 7),
                  Expanded(child: ordersCard),
                ],
              ),
              const SizedBox(height: 7),
              incomeCard,
            ],
          );
        } else {
          miniMetrics = Row(
            children: [
              Expanded(child: ticketCard),
              const SizedBox(width: 7),
              Expanded(child: ordersCard),
              const SizedBox(width: 7),
              Expanded(child: incomeCard),
            ],
          );
        }

        return Container(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(18),
            boxShadow: const [
              BoxShadow(
                color: Color(0x100F172A),
                blurRadius: 10,
                offset: Offset(0, 4),
              ),
            ],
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
                      color: purple.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(11),
                    ),
                    child: Icon(
                      Icons.bar_chart_rounded,
                      color: purple,
                      size: 19,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: GoogleFonts.poppins(
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                            color: darkText,
                          ),
                        ),
                        const Text(
                          'Resumen del período seleccionado',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 10,
                            color: Color(0xFF6B6F92),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  rangeSelector,
                ],
              ),
              const SizedBox(height: 10),
              currencySelector,
              if (hasSalesData) ...[
                const SizedBox(height: 8),
                legend,
              ],
              const SizedBox(height: 12),
              if (isMobile) ...[
                salesTotalBlock,
                const SizedBox(height: 12),
                chartWidget,
              ] else
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    SizedBox(width: 200, child: salesTotalBlock),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Stack(
                        alignment: Alignment.center,
                        children: [
                          chartWidget,
                          if (emptyMessage != null &&
                              salesToday <= 0 &&
                              ordersToday <= 0)
                            Padding(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 16,
                              ),
                              child: Text(
                                emptyMessage!,
                                textAlign: TextAlign.center,
                                style: GoogleFonts.poppins(
                                  fontSize: 12,
                                  color: mutedText,
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                ),
              if (!showMiniMetrics) ...[
                const SizedBox(height: 12),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 12,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xFFF8F7FC),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        hasSalesData
                            ? Icons.shopping_bag_outlined
                            : Icons.insights_outlined,
                        color: purple,
                        size: 24,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          !hasSalesData
                              ? 'Sin datos todavía. Tus ventas aparecerán aquí cuando recibas pedidos reales.'
                              : deltaPercent > 0
                              ? 'Buen trabajo. Tus ventas están creciendo en este período.'
                              : deltaPercent < 0
                              ? 'Este período va por debajo del anterior. Revisa pedidos y promociones.'
                              : 'Tus ventas se mantienen estables frente al período anterior.',
                          style: GoogleFonts.poppins(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: darkText,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              if (showMiniMetrics) ...[const SizedBox(height: 12), miniMetrics],
            ],
          ),
        );
      },
    );
  }
}

class _ChartFilterChip extends StatelessWidget {
  const _ChartFilterChip({
    required this.label,
    required this.selected,
    required this.color,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final Color color;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(999),
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        decoration: BoxDecoration(
          color: selected ? color.withValues(alpha: 0.14) : Colors.white,
          borderRadius: BorderRadius.circular(999),
          border: Border.all(
            color: selected ? color.withValues(alpha: 0.55) : const Color(0xFFE9EAF4),
          ),
        ),
        child: Text(
          label,
          style: GoogleFonts.poppins(
            fontSize: 11,
            fontWeight: FontWeight.w700,
            color: selected ? color : const Color(0xFF6B6F92),
          ),
        ),
      ),
    );
  }
}

class _ChartLegendItem extends StatelessWidget {
  const _ChartLegendItem({
    required this.color,
    required this.label,
    this.dashed = false,
  });

  final Color color;
  final String label;
  final bool dashed;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: dashed ? 16 : 8,
          height: 3,
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(999),
          ),
        ),
        const SizedBox(width: 5),
        Text(
          label,
          style: GoogleFonts.poppins(
            fontSize: 10.5,
            fontWeight: FontWeight.w600,
            color: const Color(0xFF6B6F92),
          ),
        ),
      ],
    );
  }
}

class _SalesSummaryChart extends StatefulWidget {
  const _SalesSummaryChart({
    required this.series,
    required this.currencyFilter,
    required this.labels,
    required this.tooltipLabels,
    required this.highlightIndex,
    required this.purple,
    required this.currencyColorFor,
    required this.isMobile,
    required this.onOpenOrders,
  });

  final _SalesHistorySeries series;
  final String currencyFilter;
  final List<String> labels;
  final List<String> tooltipLabels;
  final int highlightIndex;
  final Color purple;
  final Color Function(String currency) currencyColorFor;
  final bool isMobile;
  final ValueChanged<_SalesHistoryPoint> onOpenOrders;

  @override
  State<_SalesSummaryChart> createState() => _SalesSummaryChartState();
}

class _SalesSummaryChartState extends State<_SalesSummaryChart> {
  late int _selectedIndex;
  bool _inspectorOpen = false;
  int _viewStart = 0;
  int _viewEnd = 0;

  List<_SalesHistoryPoint> get _allPoints => widget.series.points;

  List<_SalesHistoryPoint> get _visiblePoints {
    if (_allPoints.isEmpty) return const <_SalesHistoryPoint>[];
    final start = _viewStart.clamp(0, _allPoints.length - 1);
    final end = _viewEnd.clamp(start, _allPoints.length - 1);
    return _allPoints.sublist(start, end + 1);
  }

  List<double> get _activeValues {
    final filter = widget.currencyFilter;
    return _visiblePoints
        .map((point) {
          if (filter == 'usd_estimate') return point.usdEstimate;
          if (filter == 'all' || filter == widget.series.preferredCurrency) {
            return point.amountIn(
              widget.series.preferredCurrency,
              unitsPerUsd: widget.series.unitsPerUsd,
            );
          }
          return point.byCurrency[filter] ?? 0.0;
        })
        .toList(growable: false);
  }

  bool get _canZoomIn => (_viewEnd - _viewStart) > 2;
  bool get _canZoomOut =>
      _viewStart > 0 || _viewEnd < (_allPoints.length - 1).clamp(0, 9999);
  bool get _canPanLeft => _viewStart > 0;
  bool get _canPanRight => _viewEnd < _allPoints.length - 1;

  void _resetView() {
    setState(() {
      _viewStart = 0;
      _viewEnd = (_allPoints.length - 1).clamp(0, 9999);
    });
  }

  void _zoom({required bool zoomIn}) {
    final span = _viewEnd - _viewStart;
    if (zoomIn) {
      if (span <= 2) return;
      final nextSpan = (span * 0.6).ceil().clamp(2, span - 1);
      final center = ((_viewStart + _viewEnd) / 2).round();
      var start = (center - nextSpan ~/ 2).clamp(0, _allPoints.length - 1);
      var end = (start + nextSpan).clamp(0, _allPoints.length - 1);
      start = (end - nextSpan).clamp(0, end);
      setState(() {
        _viewStart = start;
        _viewEnd = end;
        _inspectorOpen = false;
      });
      return;
    }
    final nextSpan = (span * 1.7).ceil().clamp(span + 1, _allPoints.length - 1);
    final center = ((_viewStart + _viewEnd) / 2).round();
    var start = (center - nextSpan ~/ 2).clamp(0, _allPoints.length - 1);
    var end = (start + nextSpan).clamp(0, _allPoints.length - 1);
    start = (end - nextSpan).clamp(0, end);
    setState(() {
      _viewStart = start;
      _viewEnd = end;
      _inspectorOpen = false;
    });
  }

  void _pan(int direction) {
    final span = _viewEnd - _viewStart;
    final step = span < 4 ? 1 : span ~/ 4;
    var start = _viewStart + direction * step;
    var end = _viewEnd + direction * step;
    if (start < 0) {
      end -= start;
      start = 0;
    }
    if (end > _allPoints.length - 1) {
      final overflow = end - (_allPoints.length - 1);
      start = (start - overflow).clamp(0, _allPoints.length - 1);
      end = _allPoints.length - 1;
    }
    setState(() {
      _viewStart = start;
      _viewEnd = end;
      _inspectorOpen = false;
    });
  }

  void _selectFromDx(double dx, double width) {
    final values = _activeValues;
    if (values.isEmpty || width <= 0) return;
    final clampedDx = dx.clamp(0.0, width);
    final ratio = values.length <= 1 ? 0.0 : clampedDx / width;
    final localIndex = values.length <= 1
        ? 0
        : (ratio * (values.length - 1)).round().clamp(0, values.length - 1);
    setState(() {
      _selectedIndex = _viewStart + localIndex;
      _inspectorOpen = true;
    });
  }

  void _dismissInspector() {
    if (!_inspectorOpen) return;
    setState(() => _inspectorOpen = false);
  }

  @override
  void initState() {
    super.initState();
    _selectedIndex = widget.highlightIndex;
    _viewStart = 0;
    _viewEnd = (widget.series.points.length - 1).clamp(0, 9999);
  }

  @override
  void didUpdateWidget(covariant _SalesSummaryChart oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.series.points.length != oldWidget.series.points.length ||
        widget.currencyFilter != oldWidget.currencyFilter) {
      _selectedIndex = widget.highlightIndex;
      _inspectorOpen = false;
      _viewStart = 0;
      _viewEnd = (widget.series.points.length - 1).clamp(0, 9999);
    } else if (widget.highlightIndex != oldWidget.highlightIndex) {
      _selectedIndex = widget.highlightIndex;
    }
  }

  List<double> _normalize(List<double> values) {
    final maxValue = values.fold<double>(0, (m, v) => v > m ? v : m);
    if (maxValue <= 0) return List<double>.filled(values.length, 0);
    return values.map((v) => v / maxValue).toList(growable: false);
  }

  List<({String label, String value})> _inspectorRows(_SalesHistoryPoint point) {
    final preferred = widget.series.preferredCurrency;
    final rows = <({String label, String value})>[];
    final codes = widget.series.currencies.isNotEmpty
        ? widget.series.currencies
        : (point.byCurrency.keys.toList()..sort());

    for (final code in codes) {
      final value = point.byCurrency[code] ?? 0;
      if (value <= 0) continue;
      rows.add((
        label: code,
        value: formatMerchantMoneyExact(value, code),
      ));
    }

    final preferredTotal = point.amountIn(
      preferred,
      unitsPerUsd: widget.series.unitsPerUsd,
    );
    if (preferredTotal > 0 &&
        (rows.length > 1 ||
            (rows.length == 1 && rows.first.label != preferred))) {
      rows.add((
        label: '≈ $preferred',
        value: formatMerchantMoneyExact(preferredTotal, preferred),
      ));
    }

    if (point.usdEstimate > 0 && widget.currencyFilter == 'usd_estimate') {
      rows.add((
        label: '≈ USD',
        value: formatMerchantMoneyExact(point.usdEstimate, 'USD'),
      ));
    }

    return rows;
  }

  @override
  Widget build(BuildContext context) {
    final preferred = widget.series.preferredCurrency;
    final visible = _visiblePoints;
    final values = _activeValues.isEmpty
        ? const <double>[0, 0, 0, 0, 0, 0, 0]
        : _activeValues;
    final pointCount = values.length;
    final localHighlight = (_selectedIndex - _viewStart).clamp(0, pointCount - 1);
    final selectedPoint = (!_inspectorOpen || _allPoints.isEmpty)
        ? null
        : _allPoints[_selectedIndex.clamp(0, _allPoints.length - 1)];
    final selectedLabel = selectedPoint?.tooltipLabel ?? '';

    final showAll = widget.currencyFilter == 'all';
    final showUsdOnly = widget.currencyFilter == 'usd_estimate';
    final showPreferred = widget.currencyFilter == preferred || showAll;
    final lineBars = <LineChartBarData>[];
    final visibleLabels = visible.map((p) => p.label).toList(growable: false);

    if (showAll) {
      for (final code in widget.series.currencies) {
        final raw = visible
            .map((p) => p.byCurrency[code] ?? 0.0)
            .toList(growable: false);
        final normalized = _normalize(raw);
        final color = widget.currencyColorFor(code);
        lineBars.add(
          LineChartBarData(
            spots: [
              for (var i = 0; i < normalized.length; i++)
                FlSpot(i.toDouble(), normalized[i]),
            ],
            isCurved: true,
            color: color,
            barWidth: 2.2,
            isStrokeCapRound: true,
            dotData: FlDotData(
              show: true,
              getDotPainter: (spot, percent, barData, index) {
                final isHighlight = _inspectorOpen && index == localHighlight;
                return FlDotCirclePainter(
                  radius: isHighlight ? 4.2 : 2.0,
                  color: color,
                  strokeWidth: isHighlight ? 2 : 0,
                  strokeColor: Colors.white,
                );
              },
            ),
            belowBarData: BarAreaData(show: false),
          ),
        );
      }
    }

    if (showPreferred || showUsdOnly) {
      final raw = showUsdOnly
          ? visible.map((p) => p.usdEstimate).toList(growable: false)
          : values;
      final color = showUsdOnly
          ? const Color(0xFF7C3AED)
          : widget.currencyColorFor(preferred);
      final normalized = _normalize(raw);
      lineBars.add(
        LineChartBarData(
          spots: [
            for (var i = 0; i < normalized.length; i++)
              FlSpot(i.toDouble(), normalized[i]),
          ],
          isCurved: true,
          color: color,
          barWidth: 2.4,
          dashArray: const [6, 4],
          isStrokeCapRound: true,
          dotData: FlDotData(
            show: !showAll,
            getDotPainter: (spot, percent, barData, index) {
              final isHighlight = _inspectorOpen && index == localHighlight;
              return FlDotCirclePainter(
                radius: isHighlight ? 4.8 : 2.2,
                color: color,
                strokeWidth: isHighlight ? 2 : 0,
                strokeColor: Colors.white,
              );
            },
          ),
          belowBarData: BarAreaData(show: false),
        ),
      );
    } else if (!showAll) {
      final color = widget.currencyColorFor(widget.currencyFilter);
      final maxY = values.fold<double>(0, (m, v) => v > m ? v : m);
      final scale = maxY <= 0 ? 1.0 : maxY;
      lineBars.add(
        LineChartBarData(
          spots: [
            for (var i = 0; i < values.length; i++)
              FlSpot(i.toDouble(), values[i] / scale),
          ],
          isCurved: true,
          color: color,
          barWidth: 2.4,
          isStrokeCapRound: true,
          dotData: FlDotData(
            show: true,
            getDotPainter: (spot, percent, barData, index) {
              final isHighlight = _inspectorOpen && index == localHighlight;
              return FlDotCirclePainter(
                radius: isHighlight ? 4.8 : 2.2,
                color: color,
                strokeWidth: isHighlight ? 2 : 0,
                strokeColor: Colors.white,
              );
            },
          ),
          belowBarData: BarAreaData(show: false),
        ),
      );
    }

    final inspectorRows =
        selectedPoint == null ? const <({String label, String value})>[] : _inspectorRows(selectedPoint);

    Widget zoomBtn({
      required IconData icon,
      required VoidCallback? onPressed,
      required String tooltip,
    }) {
      return IconButton(
        tooltip: tooltip,
        onPressed: onPressed,
        visualDensity: VisualDensity.compact,
        padding: EdgeInsets.zero,
        constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
        icon: Icon(icon, size: 18),
        color: onPressed == null
            ? const Color(0xFFC4C7D8)
            : const Color(0xFF4B5563),
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Text(
              _canZoomOut || _canZoomIn
                  ? 'Zoom ${_viewStart + 1}–${_viewEnd + 1} / ${_allPoints.length}'
                  : 'Vista completa',
              style: GoogleFonts.poppins(
                fontSize: 10,
                fontWeight: FontWeight.w600,
                color: const Color(0xFF9CA3AF),
              ),
            ),
            const Spacer(),
            zoomBtn(
              icon: Icons.chevron_left_rounded,
              onPressed: _canPanLeft ? () => _pan(-1) : null,
              tooltip: 'Desplazar',
            ),
            zoomBtn(
              icon: Icons.remove_rounded,
              onPressed: _canZoomOut ? () => _zoom(zoomIn: false) : null,
              tooltip: 'Alejar',
            ),
            zoomBtn(
              icon: Icons.add_rounded,
              onPressed: _canZoomIn ? () => _zoom(zoomIn: true) : null,
              tooltip: 'Acercar',
            ),
            zoomBtn(
              icon: Icons.chevron_right_rounded,
              onPressed: _canPanRight ? () => _pan(1) : null,
              tooltip: 'Desplazar',
            ),
            zoomBtn(
              icon: Icons.refresh_rounded,
              onPressed: (_viewStart != 0 ||
                      _viewEnd != (_allPoints.length - 1).clamp(0, 9999))
                  ? _resetView
                  : null,
              tooltip: 'Reset',
            ),
          ],
        ),
        const SizedBox(height: 4),
        SizedBox(
          height: widget.isMobile ? 148 : 156,
          width: double.infinity,
          child: LayoutBuilder(
            builder: (context, constraints) {
              final isHourlyAxis =
                  visibleLabels.every((label) => label.length <= 2);
              final maxVisibleLabels = isHourlyAxis
                  ? (constraints.maxWidth < 280 ? 6 : 8)
                  : (constraints.maxWidth < 280 ? 4 : 5);
              final labelStep = visibleLabels.length <= maxVisibleLabels
                  ? 1
                  : ((visibleLabels.length - 1) / (maxVisibleLabels - 1))
                        .ceil();

              return GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTapDown: (details) {
                  _selectFromDx(
                    details.localPosition.dx,
                    constraints.maxWidth,
                  );
                },
                onHorizontalDragStart: (details) {
                  _selectFromDx(
                    details.localPosition.dx,
                    constraints.maxWidth,
                  );
                },
                onHorizontalDragUpdate: (details) {
                  _selectFromDx(
                    details.localPosition.dx,
                    constraints.maxWidth,
                  );
                },
                child: LineChart(
                  LineChartData(
                    lineTouchData: const LineTouchData(enabled: false),
                    gridData: const FlGridData(show: false),
                    titlesData: FlTitlesData(
                      leftTitles: const AxisTitles(
                        sideTitles: SideTitles(showTitles: false),
                      ),
                      rightTitles: const AxisTitles(
                        sideTitles: SideTitles(showTitles: false),
                      ),
                      topTitles: const AxisTitles(
                        sideTitles: SideTitles(showTitles: false),
                      ),
                      bottomTitles: AxisTitles(
                        sideTitles: SideTitles(
                          showTitles: true,
                          reservedSize: 26,
                          interval: 1,
                          getTitlesWidget: (value, meta) {
                            final index = value.toInt();
                            if (index < 0 || index >= visibleLabels.length) {
                              return const SizedBox.shrink();
                            }
                            final isBoundary = index == 0 ||
                                index == visibleLabels.length - 1;
                            final shouldShow =
                                isBoundary || index % labelStep == 0;
                            if (!shouldShow) return const SizedBox.shrink();
                            return SideTitleWidget(
                              meta: meta,
                              space: 6,
                              child: Text(
                                visibleLabels[index],
                                style: GoogleFonts.poppins(
                                  fontSize: isHourlyAxis ? 10 : 9,
                                  fontWeight: FontWeight.w500,
                                  color: const Color(0xFF6B6F92),
                                ),
                              ),
                            );
                          },
                        ),
                      ),
                    ),
                    borderData: FlBorderData(show: false),
                    minX: 0,
                    maxX: (pointCount - 1).toDouble().clamp(0, double.infinity),
                    minY: 0,
                    maxY: 1.15,
                    extraLinesData: ExtraLinesData(
                      verticalLines: [
                        if (_inspectorOpen)
                          VerticalLine(
                            x: localHighlight.toDouble(),
                            color: widget.purple.withValues(alpha: 0.28),
                            strokeWidth: 1,
                            dashArray: const [4, 4],
                          ),
                      ],
                    ),
                    lineBarsData: lineBars,
                  ),
                  duration: const Duration(milliseconds: 120),
                ),
              );
            },
          ),
        ),
        if (selectedPoint != null) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
            decoration: BoxDecoration(
              color: const Color(0xFFF8F7FC),
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xFFE8EAF2)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        selectedLabel,
                        style: GoogleFonts.poppins(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: const Color(0xFF11183C),
                        ),
                      ),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      padding: EdgeInsets.zero,
                      constraints: const BoxConstraints(
                        minWidth: 32,
                        minHeight: 32,
                      ),
                      onPressed: _dismissInspector,
                      icon: const Icon(Icons.close_rounded, size: 18),
                      color: const Color(0xFF6B6F92),
                      tooltip: 'Cerrar',
                    ),
                  ],
                ),
                Text(
                  '${selectedPoint.orderCount} pedido${selectedPoint.orderCount == 1 ? '' : 's'}',
                  style: GoogleFonts.poppins(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: const Color(0xFF6B6F92),
                  ),
                ),
                const SizedBox(height: 8),
                if (inspectorRows.isEmpty)
                  Text(
                    'Sin ventas',
                    style: GoogleFonts.poppins(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: const Color(0xFF6B6F92),
                    ),
                  )
                else
                  for (final row in inspectorRows)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Row(
                        children: [
                          SizedBox(
                            width: 72,
                            child: Text(
                              row.label,
                              style: GoogleFonts.poppins(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: row.label.startsWith('≈')
                                    ? widget.purple
                                    : widget.currencyColorFor(
                                        row.label.replaceFirst('≈ ', ''),
                                      ),
                              ),
                            ),
                          ),
                          Expanded(
                            child: Text(
                              row.value,
                              style: GoogleFonts.poppins(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: const Color(0xFF11183C),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                const SizedBox(height: 8),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: () => widget.onOpenOrders(selectedPoint),
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xFF6D28D9),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 10),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(12),
                      ),
                    ),
                    child: Text(
                      'Ver pedidos',
                      style: GoogleFonts.poppins(
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _SalesMiniData {
  const _SalesMiniData({
    required this.label,
    required this.value,
    required this.color,
    required this.icon,
  });

  final String label;
  final String value;
  final Color color;
  final IconData icon;
}

class _SalesMiniCard extends StatelessWidget {
  const _SalesMiniCard({required this.data});

  final _SalesMiniData data;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 9),
      decoration: BoxDecoration(
        color: data.color.withValues(alpha: 0.08),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 18,
            height: 18,
            decoration: BoxDecoration(
              color: data.color.withValues(alpha: 0.16),
              shape: BoxShape.circle,
            ),
            child: Icon(data.icon, size: 11, color: data.color),
          ),
          const SizedBox(height: 4),
          Text(
            data.label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: GoogleFonts.poppins(
              fontSize: 9.2,
              color: const Color(0xFF6B6F92),
              fontWeight: FontWeight.w500,
            ),
          ),
          const SizedBox(height: 2),
          SizedBox(
            width: double.infinity,
            child: FittedBox(
              fit: BoxFit.scaleDown,
              alignment: Alignment.centerLeft,
              child: Text(
                data.value,
                maxLines: 1,
                softWrap: false,
                style: GoogleFonts.poppins(
                  fontSize: 20,
                  height: 0.95,
                  color: const Color(0xFF11183C),
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

// ignore: unused_element
class _CompactBusinessInfoCard extends StatelessWidget {
  const _CompactBusinessInfoCard({
    required this.comercio,
    required this.aiCreditsBalance,
    required this.aiCreditsUsed,
    required this.isUpdatingBusinessOnline,
    required this.businessOnline,
    required this.onToggleOnline,
    required this.onBuyAiCredits,
    required this.darkText,
    required this.mutedText,
    required this.purple,
  });

  final ComercioModel comercio;
  final double aiCreditsBalance;
  final double aiCreditsUsed;
  final bool isUpdatingBusinessOnline;
  final bool businessOnline;
  final ValueChanged<bool> onToggleOnline;
  final VoidCallback onBuyAiCredits;
  final Color darkText;
  final Color mutedText;
  final Color purple;

  @override
  Widget build(BuildContext context) {
    final whatsappLabel = (comercio.whatsapp ?? '').trim().isEmpty
        ? 'Sin configurar'
        : comercio.whatsapp!.trim();
    final slugLabel = (comercio.slug ?? '').trim().isEmpty
        ? 'Sin slug'
        : '@${comercio.slug!.trim()}';
    final isLowCredits = aiCreditsBalance <= 5;
    final balanceText = aiCreditsBalance.toStringAsFixed(
      aiCreditsBalance % 1 == 0 ? 0 : 2,
    );
    final creditsLabel =
        '$balanceText disponibles · Has usado ${aiCreditsUsed.toStringAsFixed(aiCreditsUsed % 1 == 0 ? 0 : 2)}';

    Widget detailCard({
      required String label,
      required String value,
      required IconData icon,
      required Color accent,
      bool stretchVertically = false,
      int valueMaxLines = 2,
    }) {
      return Container(
        height: stretchVertically ? double.infinity : null,
        padding: const EdgeInsets.fromLTRB(12, 11, 12, 10),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: const Color(0xFFE7E2F6)),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: accent.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Icon(icon, size: 18, color: accent),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.poppins(
                      fontSize: 10.8,
                      color: mutedText,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    value,
                    maxLines: valueMaxLines,
                    overflow: TextOverflow.ellipsis,
                    softWrap: true,
                    style: GoogleFonts.poppins(
                      fontSize: 12.5,
                      color: darkText,
                      fontWeight: FontWeight.w700,
                      height: 1.2,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    Widget buildDetailFieldsLayout({required double maxWidth}) {
      const gap = 10.0;
      final canUseTwoColumns =
          maxWidth >= 520 && MediaQuery.sizeOf(context).width >= 720;

      final nameCard = detailCard(
        label: 'Nombre del negocio',
        value: comercio.nombre,
        icon: Icons.storefront_rounded,
        accent: purple,
        stretchVertically: canUseTwoColumns,
      );
      final whatsappCard = detailCard(
        label: 'WhatsApp',
        value: whatsappLabel,
        icon: Icons.chat_rounded,
        accent: const Color(0xFF16A34A),
        stretchVertically: canUseTwoColumns,
      );
      final slugCard = detailCard(
        label: 'Slug público',
        value: slugLabel,
        icon: Icons.alternate_email_rounded,
        accent: const Color(0xFF2563EB),
        valueMaxLines: 2,
      );

      if (!canUseTwoColumns) {
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            nameCard,
            const SizedBox(height: gap),
            whatsappCard,
            const SizedBox(height: gap),
            slugCard,
          ],
        );
      }

      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Expanded(child: nameCard),
                const SizedBox(width: gap),
                Expanded(child: whatsappCard),
              ],
            ),
          ),
          const SizedBox(height: gap),
          slugCard,
        ],
      );
    }

    return LayoutBuilder(
      builder: (context, constraints) {
        final maxWidth = constraints.maxWidth;

        return Container(
          padding: const EdgeInsets.fromLTRB(14, 14, 14, 14),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFFF8F4FF), Color(0xFFFFFFFF)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: const Color(0xFFE7E2F6)),
            boxShadow: const [
              BoxShadow(
                color: Color(0x120F172A),
                blurRadius: 16,
                offset: Offset(0, 8),
              ),
            ],
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 48,
                    height: 48,
                    decoration: BoxDecoration(
                      color: purple.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Icon(
                      Icons.domain_add_rounded,
                      color: purple,
                      size: 25,
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Información de tu negocio',
                          style: GoogleFonts.poppins(
                            fontSize: 15.2,
                            fontWeight: FontWeight.w700,
                            color: darkText,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Revisa tus datos públicos, el estado de tu negocio y tu saldo de IA en un vistazo.',
                          style: GoogleFonts.poppins(
                            fontSize: 12.2,
                            color: mutedText,
                            fontWeight: FontWeight.w500,
                            height: 1.35,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              buildDetailFieldsLayout(maxWidth: maxWidth),
              const SizedBox(height: 10),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                decoration: BoxDecoration(
                  color: const Color(0xFFF3EDFF),
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: purple.withValues(alpha: 0.14)),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: purple.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(
                        Icons.auto_awesome_rounded,
                        size: 20,
                        color: purple,
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Créditos IA',
                            style: GoogleFonts.poppins(
                              fontSize: 11.5,
                              color: mutedText,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          Text(
                            'Te quedan $balanceText créditos',
                            style: GoogleFonts.poppins(
                              fontSize: 18,
                              color: darkText,
                              fontWeight: FontWeight.w700,
                              height: 1.15,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            '1 crédito = 1 imagen profesional para tu menú',
                            style: GoogleFonts.poppins(
                              fontSize: 12.4,
                              color: darkText,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Mejores fotos = más pedidos 🍔',
                            style: GoogleFonts.poppins(
                              fontSize: 12.1,
                              color: mutedText,
                              fontWeight: FontWeight.w600,
                              height: 1.3,
                            ),
                          ),
                          const SizedBox(height: 8),
                          if (isLowCredits)
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 8,
                              ),
                              decoration: BoxDecoration(
                                color: const Color(0xFFFFE9E9),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Icon(
                                    Icons.warning_amber_rounded,
                                    color: Color(0xFFDC2626),
                                    size: 16,
                                  ),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          'Te quedan solo $balanceText créditos',
                                          style: GoogleFonts.poppins(
                                            fontSize: 12.2,
                                            color: const Color(0xFFB91C1C),
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        const SizedBox(height: 2),
                                        Text(
                                          'Te estás quedando sin imágenes para tus productos.',
                                          style: GoogleFonts.poppins(
                                            fontSize: 11.6,
                                            color: const Color(0xFFB91C1C),
                                            fontWeight: FontWeight.w500,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            )
                          else
                            Text(
                              creditsLabel,
                              style: GoogleFonts.poppins(
                                fontSize: 11.5,
                                color: mutedText,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          const SizedBox(height: 10),
                          Align(
                            alignment: Alignment.centerLeft,
                            child: SizedBox(
                              width: double.infinity,
                              child: FilledButton.icon(
                                onPressed: onBuyAiCredits,
                                icon: Icon(
                                  isLowCredits
                                      ? Icons.bolt_rounded
                                      : Icons.auto_awesome_rounded,
                                  size: 18,
                                ),
                                style: FilledButton.styleFrom(
                                  foregroundColor: Colors.white,
                                  backgroundColor: purple,
                                  minimumSize: const Size.fromHeight(48),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 14,
                                    vertical: 12,
                                  ),
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(16),
                                  ),
                                  tapTargetSize:
                                      MaterialTapTargetSize.shrinkWrap,
                                ),
                                label: Text(
                                  isLowCredits
                                      ? 'Recargar ahora'
                                      : 'Recargar créditos IA',
                                  style: GoogleFonts.poppins(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 12.4,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 12,
                  vertical: 10,
                ),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(color: const Color(0xFFE7E2F6)),
                ),
                child: Row(
                  children: [
                    Container(
                      width: 36,
                      height: 36,
                      decoration: BoxDecoration(
                        color:
                            (businessOnline
                                    ? const Color(0xFF16A34A)
                                    : const Color(0xFFEF4444))
                                .withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(
                        businessOnline
                            ? Icons.wifi_tethering_rounded
                            : Icons.wifi_tethering_off_rounded,
                        size: 18,
                        color: businessOnline
                            ? const Color(0xFF16A34A)
                            : const Color(0xFFEF4444),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'Estado operativo',
                            style: GoogleFonts.poppins(
                              fontSize: 10.8,
                              color: mutedText,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            businessOnline
                                ? 'Mostrar al público'
                                : 'Ocultar al público',
                            style: GoogleFonts.poppins(
                              fontSize: 12.4,
                              fontWeight: FontWeight.w700,
                              color: darkText,
                              height: 1.2,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (isUpdatingBusinessOnline)
                      const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    else
                      Transform.scale(
                        scale: 0.84,
                        child: Switch.adaptive(
                          value: businessOnline,
                          onChanged: onToggleOnline,
                          activeThumbColor: purple,
                          materialTapTargetSize:
                              MaterialTapTargetSize.shrinkWrap,
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _CompactRecentOrderTile extends StatelessWidget {
  const _CompactRecentOrderTile({
    required this.pedido,
    required this.onTap,
    required this.darkText,
    required this.mutedText,
    this.onToggleArchive,
    this.onDeletePermanent,
  });

  final PedidoModel pedido;
  final VoidCallback onTap;
  final VoidCallback? onToggleArchive;
  final VoidCallback? onDeletePermanent;
  final Color darkText;
  final Color mutedText;

  String get _orderNumber {
    final value = (pedido.orderId ?? '').trim();
    if (value.isNotEmpty) return value;
    return pedido.id.trim();
  }

  @override
  Widget build(BuildContext context) {
    final status = pedido.statusBucket;
    final currency = pedido.currencyForDisplay();
    final total = pedido.totalForDisplay(currency);
    final orderNumber = _orderNumber;

    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        onLongPress: onToggleArchive,
        child: Container(
          constraints: const BoxConstraints(minHeight: 76),
          padding: const EdgeInsets.fromLTRB(12, 10, 6, 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: pedido.isArchived
                  ? const Color(0xFFD1D5DB)
                  : const Color(0xFFE8EAF2),
            ),
            boxShadow: const [
              BoxShadow(
                color: Color(0x0D0F172A),
                blurRadius: 8,
                offset: Offset(0, 3),
              ),
            ],
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: status.color.withValues(alpha: 0.14),
                ),
                child: Icon(
                  pedido.isArchived
                      ? Icons.inventory_2_outlined
                      : status.icon,
                  size: 17,
                  color: status.color,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      orderNumber,
                      softWrap: true,
                      maxLines: 2,
                      overflow: TextOverflow.visible,
                      style: GoogleFonts.poppins(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        height: 1.25,
                        color: darkText,
                      ),
                    ),
                    const SizedBox(height: 3),
                    KitchenRelativeTimeTicker(
                      createdAt: pedido.createdAt,
                      builder: (context, label) => Text(
                        '$label · ${status.label}'
                        '${pedido.isArchived ? ' · Archivado' : ''}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: GoogleFonts.poppins(
                          fontSize: 11,
                          color: mutedText,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                total > 0
                    ? '$currency ${total.toStringAsFixed(currency == 'COP' ? 0 : 2)}'
                    : '--',
                style: GoogleFonts.poppins(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: darkText,
                ),
              ),
              if (onToggleArchive != null || onDeletePermanent != null) ...[
                PopupMenuButton<String>(
                  tooltip: 'Más opciones',
                  padding: EdgeInsets.zero,
                  icon: Icon(
                    Icons.more_vert_rounded,
                    color: mutedText,
                    size: 18,
                  ),
                  onSelected: (value) {
                    if (value == 'archive') onToggleArchive?.call();
                    if (value == 'delete') onDeletePermanent?.call();
                  },
                  itemBuilder: (context) => [
                    if (onToggleArchive != null)
                      PopupMenuItem<String>(
                        value: 'archive',
                        child: Text(
                          pedido.isArchived
                              ? 'Recuperar pedido'
                              : 'Archivar pedido',
                        ),
                      ),
                    if (onDeletePermanent != null)
                      const PopupMenuItem<String>(
                        value: 'delete',
                        child: Text(
                          'Eliminar permanentemente',
                          style: TextStyle(color: Color(0xFFB91C1C)),
                        ),
                      ),
                  ],
                ),
              ] else ...[
                const SizedBox(width: 6),
                Icon(Icons.chevron_right_rounded, color: mutedText, size: 18),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

enum _DashboardAction {
  refresh,
  magicMenu,
  manageMenu,
  showQr,
  shareMenu,
  copyLink,
  openWeb,
  billing,
}

enum _SalesRange {
  today,
  yesterday,
  lastWeek,
  lastFortnight,
  thisMonth,
  lastMonth,
  last3Months,
  last6Months,
  lastYear,
  allTime,
  custom,
}

extension _SalesRangeUi on _SalesRange {
  String get label {
    switch (this) {
      case _SalesRange.today:
        return 'Hoy';
      case _SalesRange.yesterday:
        return 'Ayer';
      case _SalesRange.lastWeek:
        return 'Última semana';
      case _SalesRange.lastFortnight:
        return 'Última quincena';
      case _SalesRange.thisMonth:
        return 'Este mes';
      case _SalesRange.lastMonth:
        return 'Último mes';
      case _SalesRange.last3Months:
        return 'Últimos 3 meses';
      case _SalesRange.last6Months:
        return 'Últimos 6 meses';
      case _SalesRange.lastYear:
        return 'Último año';
      case _SalesRange.allTime:
        return 'Desde el principio';
      case _SalesRange.custom:
        return 'Personalizado';
    }
  }

  String get kpiShortLabel {
    switch (this) {
      case _SalesRange.today:
        return 'hoy';
      case _SalesRange.yesterday:
        return 'ayer';
      case _SalesRange.lastWeek:
        return 'semana';
      case _SalesRange.lastFortnight:
        return 'quincena';
      case _SalesRange.thisMonth:
        return 'mes';
      case _SalesRange.lastMonth:
        return '30d';
      case _SalesRange.last3Months:
        return '3m';
      case _SalesRange.last6Months:
        return '6m';
      case _SalesRange.lastYear:
        return 'año';
      case _SalesRange.allTime:
        return 'total';
      case _SalesRange.custom:
        return 'rango';
    }
  }

  String get ordersLabel {
    switch (this) {
      case _SalesRange.today:
        return 'Pedidos hoy';
      case _SalesRange.yesterday:
        return 'Pedidos ayer';
      case _SalesRange.lastWeek:
        return 'Pedidos semana';
      case _SalesRange.lastFortnight:
        return 'Pedidos quincena';
      case _SalesRange.thisMonth:
        return 'Pedidos este mes';
      case _SalesRange.lastMonth:
        return 'Pedidos mes';
      case _SalesRange.last3Months:
        return 'Pedidos 3 meses';
      case _SalesRange.last6Months:
        return 'Pedidos 6 meses';
      case _SalesRange.lastYear:
        return 'Pedidos año';
      case _SalesRange.allTime:
        return 'Pedidos total';
      case _SalesRange.custom:
        return 'Pedidos rango';
    }
  }

  String get incomeLabel {
    switch (this) {
      case _SalesRange.today:
        return 'Ingresos hoy';
      case _SalesRange.yesterday:
        return 'Ingresos ayer';
      case _SalesRange.lastWeek:
        return 'Ingresos semana';
      case _SalesRange.lastFortnight:
        return 'Ingresos quincena';
      case _SalesRange.thisMonth:
        return 'Ingresos este mes';
      case _SalesRange.lastMonth:
        return 'Ingresos mes';
      case _SalesRange.last3Months:
        return 'Ingresos 3 meses';
      case _SalesRange.last6Months:
        return 'Ingresos 6 meses';
      case _SalesRange.lastYear:
        return 'Ingresos año';
      case _SalesRange.allTime:
        return 'Ingresos total';
      case _SalesRange.custom:
        return 'Ingresos rango';
    }
  }
}

class _SalesRangeWindow {
  const _SalesRangeWindow({
    required this.startInclusive,
    required this.endExclusive,
  });

  final DateTime startInclusive;
  final DateTime endExclusive;

  bool contains(DateTime? date) {
    if (date == null) return false;
    // Compare absolute instants (Caracas business windows are UTC-based).
    final instant = date.toUtc();
    return !instant.isBefore(startInclusive.toUtc()) &&
        instant.isBefore(endExclusive.toUtc());
  }
}

class _SalesHistoryPoint {
  const _SalesHistoryPoint({
    required this.label,
    required this.tooltipLabel,
    required this.orderCount,
    required this.byCurrency,
    required this.usdEstimate,
    required this.startInclusive,
    required this.endExclusive,
  });

  final String label;
  final String tooltipLabel;
  final int orderCount;
  final Map<String, double> byCurrency;
  final double usdEstimate;
  final DateTime startInclusive;
  final DateTime endExclusive;

  double amountIn(
    String currency, {
    required Map<String, double> unitsPerUsd,
  }) {
    return sumAmountsInCurrency(
      byCurrency: byCurrency,
      toCurrency: currency,
      unitsPerUsd: unitsPerUsd,
      usdEstimate: usdEstimate,
    );
  }
}

class _SalesHistorySeries {
  const _SalesHistorySeries({
    required this.points,
    required this.currencies,
    required this.preferredCurrency,
    required this.unitsPerUsd,
  });

  final List<_SalesHistoryPoint> points;
  final List<String> currencies;
  final String preferredCurrency;
  final Map<String, double> unitsPerUsd;

  List<String> get labels =>
      points.map((point) => point.label).toList(growable: false);

  List<String> get tooltipLabels =>
      points.map((point) => point.tooltipLabel).toList(growable: false);

  List<double> valuesForFilter(String filter) {
    if (filter == 'usd_estimate') {
      return points.map((point) => point.usdEstimate).toList(growable: false);
    }
    if (filter == 'all' || filter == preferredCurrency) {
      // Default / primary: all checkouts expressed in business currency.
      return points
          .map(
            (point) => point.amountIn(
              preferredCurrency,
              unitsPerUsd: unitsPerUsd,
            ),
          )
          .toList(growable: false);
    }
    return points
        .map((point) => point.byCurrency[filter] ?? 0)
        .toList(growable: false);
  }
}

class _DashboardSnapshot {
  const _DashboardSnapshot({
    required this.comercio,
    required this.categoryCount,
    required this.productCount,
    this.productsWithImages = 0,
    this.hasLocation = false,
    this.schedule = const BusinessSchedule(days: {}),
    this.analytics = const MenuAnalyticsSummary(),
    this.aiCreditsBalance = 0,
    this.aiCreditsUsed = 0,
    double? lastDayRevenue,
    this.yesterdayTotalOrders = 0,
    this.yesterdayCompletedOrders = 0,
    this.yesterdayPendingOrders = 0,
    this.yesterdayCanceledOrders = 0,
    this.yesterdayUniqueCustomers = 0,
  }) : _lastDayRevenue = lastDayRevenue;

  final ComercioModel comercio;
  final int categoryCount;
  final int productCount;
  final int productsWithImages;
  final bool hasLocation;
  final BusinessSchedule schedule;
  final MenuAnalyticsSummary analytics;
  final double aiCreditsBalance;
  final double aiCreditsUsed;
  final double? _lastDayRevenue;
  final int yesterdayTotalOrders;
  final int yesterdayCompletedOrders;
  final int yesterdayPendingOrders;
  final int yesterdayCanceledOrders;
  final int yesterdayUniqueCustomers;

  double get lastDayRevenue => _lastDayRevenue ?? 0;
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final textColor = color.computeLuminance() > 0.6
        ? const Color(0xFF1F2937)
        : color;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: textColor,
          fontSize: 11,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({
    required this.title,
    this.actionLabel,
    this.onActionTap,
  });

  final String title;
  final String? actionLabel;
  final VoidCallback? onActionTap;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: GoogleFonts.poppins(
              fontSize: 16,
              fontWeight: FontWeight.w700,
            ),
          ),
        ),
        if (actionLabel != null && onActionTap != null)
          TextButton(onPressed: onActionTap, child: Text(actionLabel!)),
      ],
    );
  }
}

class _MalformedOrderTile extends StatelessWidget {
  const _MalformedOrderTile({required this.pedido});

  final PedidoModel pedido;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final title = pedido.orderId?.trim().isNotEmpty == true
        ? 'Pedido ${pedido.orderId}'
        : 'Pedido con error de parseo';
    final details = pedido.parseErrorMessage?.trim().isNotEmpty == true
        ? pedido.parseErrorMessage!.trim()
        : 'El registro llegó mal formado desde Supabase y fue aislado.';

    return Card(
      color: const Color(0xFFFFF1F2),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: Color(0xFFFDA4AF)),
      ),
      child: ListTile(
        contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        leading: Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(
            color: const Color(0xFFE11D48).withValues(alpha: 0.12),
            borderRadius: BorderRadius.circular(12),
          ),
          child: const Icon(
            Icons.error_outline_rounded,
            color: Color(0xFFE11D48),
          ),
        ),
        title: Text(
          title,
          style: GoogleFonts.poppins(
            fontWeight: FontWeight.w700,
            color: const Color(0xFF9F1239),
          ),
        ),
        subtitle: Padding(
          padding: const EdgeInsets.only(top: 4),
          child: Text(
            details,
            maxLines: 3,
            overflow: TextOverflow.ellipsis,
            style: GoogleFonts.poppins(
              fontSize: 12,
              color: theme.colorScheme.onSurfaceVariant,
            ),
          ),
        ),
        trailing: const _StatusPill(label: 'Error', color: Color(0xFFE11D48)),
      ),
    );
  }
}

class _EmptyStateCard extends StatelessWidget {
  const _EmptyStateCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    this.actionLabel,
    this.onAction,
  });

  final String title;
  final String subtitle;
  final IconData icon;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          children: [
            Icon(icon, size: 30),
            const SizedBox(height: 8),
            Text(
              title,
              textAlign: TextAlign.center,
              style: GoogleFonts.poppins(
                fontSize: 14,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: GoogleFonts.poppins(
                fontSize: 12,
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
            if (onAction != null && (actionLabel ?? '').trim().isNotEmpty) ...[
              const SizedBox(height: 12),
              FilledButton.tonalIcon(
                onPressed: onAction,
                icon: const Icon(Icons.refresh_rounded),
                label: Text(actionLabel!),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _PublishPaywallBanner extends StatelessWidget {
  const _PublishPaywallBanner({required this.onActivate});

  final VoidCallback onActivate;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        color: const Color(0xFFFFF7ED),
        border: Border.all(color: const Color(0xFFFDBA74)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Tu menú está listo. Activa tu plan para publicarlo.',
            style: GoogleFonts.manrope(
              fontWeight: FontWeight.w800,
              color: const Color(0xFF9A3412),
              height: 1.35,
            ),
          ),
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: onActivate,
            icon: const Icon(Icons.payments_outlined, size: 18),
            label: Text(
              'Activar plan — USD 10/mes',
              style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
            ),
          ),
        ],
      ),
    );
  }
}

class _CatalogUpdateBanner extends StatelessWidget {
  const _CatalogUpdateBanner({required this.result});

  final MagicOnboardingResult result;

  @override
  Widget build(BuildContext context) {
    final accent = result.isNewCatalog
        ? const Color(0xFF8B5CF6)
        : const Color(0xFF22C55E);

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        color: accent.withValues(alpha: 0.14),
        border: Border.all(color: accent.withValues(alpha: 0.32)),
      ),
      child: Row(
        children: [
          Icon(
            result.isNewCatalog ? Icons.fiber_new_rounded : Icons.bolt_rounded,
            color: accent,
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              result.isNewCatalog
                  ? 'Nuevo catálogo: ${result.catalog.nombre}'
                  : 'Catálogo actualizado: ${result.catalog.nombre}',
              style: GoogleFonts.poppins(
                fontWeight: FontWeight.w700,
                fontSize: 13,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DashboardContentNavObserver extends NavigatorObserver {
  _DashboardContentNavObserver(this.onStackChanged);

  final void Function(int overlayDepth) onStackChanged;
  int _overlayDepth = 0;

  /// Bottom sheets / dialogs must never affect `/panel` history — that was
  /// the bug that sent users back to Inicio after picking a date range.
  bool _countsForShell(Route<dynamic> route) => route is! PopupRoute;

  @override
  void didPush(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (!_countsForShell(route)) return;
    if (previousRoute != null) {
      _overlayDepth += 1;
    }
    onStackChanged(_overlayDepth);
  }

  @override
  void didPop(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (!_countsForShell(route)) return;
    if (_overlayDepth > 0) {
      _overlayDepth -= 1;
    }
    onStackChanged(_overlayDepth);
  }

  @override
  void didRemove(Route<dynamic> route, Route<dynamic>? previousRoute) {
    if (!_countsForShell(route)) return;
    if (_overlayDepth > 0) {
      _overlayDepth -= 1;
    }
    onStackChanged(_overlayDepth);
  }

  @override
  void didReplace({Route<dynamic>? newRoute, Route<dynamic>? oldRoute}) {
    onStackChanged(_overlayDepth);
  }
}

class _MenuActionRow extends StatelessWidget {
  const _MenuActionRow({required this.icon, required this.label});

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [Icon(icon, size: 18), const SizedBox(width: 10), Text(label)],
    );
  }
}
