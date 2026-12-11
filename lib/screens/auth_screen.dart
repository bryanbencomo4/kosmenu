import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/core/theme/app_theme.dart';
import 'package:kosmenu_app/screens/admin_dashboard_screen.dart';
import 'package:kosmenu_app/screens/billing_plan_screen.dart' deferred as billing_screen;
import 'package:kosmenu_app/screens/business_assistant_screen.dart';
import 'package:kosmenu_app/screens/business_setup_screen.dart' deferred as setup_screen;
import 'package:kosmenu_app/screens/force_update_screen.dart';
import 'package:kosmenu_app/screens/merchant_access_picker_screen.dart';
import 'package:kosmenu_app/screens/pending_order_link_screen.dart';
import 'package:kosmenu_app/services/app_update_service.dart';
import 'package:kosmenu_app/services/billing_service.dart';
import 'package:kosmenu_app/services/merchant_deep_link.dart';
import 'package:kosmenu_app/services/merchant_presence.dart';
import 'package:kosmenu_app/services/merchant_session.dart';
import 'package:kosmenu_app/models/merchant_panel.dart';
import 'package:kosmenu_app/widgets/branded_loading_screen.dart';
import 'package:kosmenu_app/widgets/deferred_library_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

/// Drops every route and returns to the auth gate.
///
/// Signing out cannot just pop to the first route: onboarding and billing
/// replace the whole stack with `pushAndRemoveUntil(..., (route) => false)`,
/// so the gate that swaps the UI for a signed-out user is usually no longer
/// mounted by the time a merchant reaches the profile. Popping then revealed
/// the dashboard itself (the first route) with a dead session instead of the
/// login screen.
const String kMerchantLastComercioKeyPrefix = 'merchant_last_comercio_v1';

void returnToAuthGate(BuildContext context) {
  Navigator.of(context).pushAndRemoveUntil(
    MaterialPageRoute(builder: (_) => const AuthGate()),
    (route) => false,
  );
}

/// Clears the remembered comercio and remounts [AuthGate] so multi-comercio
/// accounts see the picker again without signing out. Safe for single-comercio
/// accounts: AuthGate auto-enters their only option.
Future<void> switchMerchantAccess(BuildContext context) async {
  final userId = Supabase.instance.client.auth.currentUser?.id;
  if (userId != null && userId.isNotEmpty) {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('$kMerchantLastComercioKeyPrefix:$userId');
  }
  SupabaseConfig.clearCurrentComercioId();
  MerchantSession.clear();
  clearMerchantPresence();
  if (!context.mounted) return;
  returnToAuthGate(context);
}

/// Applies [option] and remounts the panel for that comercio (no login, no
/// picker). Used from account/profile when the user already has a session.
Future<void> enterMerchantAccess(
  BuildContext context,
  MerchantAccessOption option,
) async {
  final userId = Supabase.instance.client.auth.currentUser?.id.trim() ?? '';
  if (userId.isEmpty) return;

  final prefs = await SharedPreferences.getInstance();
  MerchantSession.set(role: option.role, isOwner: option.isOwner);
  await prefs.setString(
    '$kMerchantLastComercioKeyPrefix:$userId',
    option.comercioId,
  );
  syncMerchantPresence(
    name: option.nombre.trim().isEmpty ? 'Tu cuenta' : option.nombre,
    logoUrl: option.logoUrl,
    slug: option.slug,
  );
  SupabaseConfig.setCurrentComercioId(option.comercioId, slug: option.slug);
  if (!context.mounted) return;
  Navigator.of(context).pushAndRemoveUntil(
    MaterialPageRoute(builder: (_) => AuthGate(forcedAccess: option)),
    (route) => false,
  );
}

final ValueNotifier<bool> passwordRecoveryPending = ValueNotifier(false);

class _AuthBootResult {
  const _AuthBootResult({this.destination, this.options});

  final PostAuthDestination? destination;
  final List<MerchantAccessOption>? options;

  bool get needsPicker =>
      options != null && options!.length > 1 && destination == null;
}

class AuthGate extends StatefulWidget {
  const AuthGate({super.key, this.forcedAccess});

  /// When set (e.g. after switching menú from profile), skip the picker and
  /// enter this comercio directly.
  final MerchantAccessOption? forcedAccess;

  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  static const String _setupDraftKeyPrefix = 'business_setup_draft_v2';
  static const String _lastComercioKeyPrefix = kMerchantLastComercioKeyPrefix;
  Future<_AuthBootResult>? _targetFuture;
  String _targetUserId = '';
  MerchantAccessOption? _forcedAccess;
  late final Future<AndroidAppRelease?> _androidUpdateFuture =
      AppUpdateService.checkRequiredAndroidUpdate();

  @override
  void initState() {
    super.initState();
    _forcedAccess = widget.forcedAccess;
  }

  Future<_AuthBootResult> _resolveTargetForUser(String userId) async {
    Future<_AuthBootResult> resolveOnce() async {
      final options = await loadMerchantAccessOptions(
        userId: userId,
        acceptPendingInvites: true,
      );

      if (options.isEmpty) {
        SupabaseConfig.clearCurrentComercioId();
        clearMerchantPresence();
        MerchantSession.clear();
        return _AuthBootResult(
          destination: resolvePostAuthDestination(
            hasCommerce: false,
            hasCatalog: false,
            hasActiveSubscription: false,
          ),
        );
      }

      final prefs = await SharedPreferences.getInstance();
      final lastId = prefs.getString('$_lastComercioKeyPrefix:$userId');
      MerchantAccessOption selected;
      if (_forcedAccess != null &&
          options.any((o) => o.comercioId == _forcedAccess!.comercioId)) {
        selected = options.firstWhere(
          (o) => o.comercioId == _forcedAccess!.comercioId,
        );
      } else if (options.length > 1) {
        // Multi-comercio accounts (e.g. two menus under one owner) always
        // pick explicitly. Never auto-enter via lastId — otherwise adding a
        // second comercio never surfaces the picker. Single-comercio accounts
        // never hit this branch.
        return _AuthBootResult(options: options);
      } else if (lastId != null &&
          options.any((o) => o.comercioId == lastId)) {
        selected = options.firstWhere((o) => o.comercioId == lastId);
      } else {
        selected = options.first;
      }

      return _finishAccessSelection(
        userId: userId,
        selected: selected,
        prefs: prefs,
      );
    }

    // PostgREST can be briefly cold (or hang on Cloudflare 525) after auth.
    // Cap each attempt so the purple spinner never waits forever.
    const attemptTimeout = Duration(seconds: 12);
    const delays = <Duration>[
      Duration(milliseconds: 400),
      Duration(milliseconds: 900),
      Duration(milliseconds: 1600),
    ];
    Object? lastError;
    for (var attempt = 0; attempt <= delays.length; attempt += 1) {
      try {
        return await resolveOnce().timeout(attemptTimeout);
      } catch (error) {
        lastError = error;
        debugPrint(
          'Session validation attempt ${attempt + 1}/${delays.length + 1} failed: $error',
        );
        if (attempt >= delays.length) break;
        await Future<void>.delayed(delays[attempt]);
      }
    }
    // Keep the session on transient network blips — show retry UI instead of
    // signing the merchant out while Supabase is flapping.
    if (_isTransientBootFailure(lastError)) {
      throw TimeoutException(
        'La conexión con el servidor está lenta o intermitente. Reintenta en unos segundos.',
        attemptTimeout,
      );
    }
    debugPrint('Session validation failed; clearing local session: $lastError');
    try {
      await Supabase.instance.client.auth.signOut(scope: SignOutScope.local);
    } catch (signOutError) {
      debugPrint('Could not clear local session: $signOutError');
    }
    throw lastError ?? StateError('No se pudo validar el acceso.');
  }

  bool _isTransientBootFailure(Object? error) {
    if (error is TimeoutException) return true;
    final message = (error?.toString() ?? '').toLowerCase();
    return message.contains('timeout') ||
        message.contains('timed out') ||
        message.contains('socketexception') ||
        message.contains('failed host lookup') ||
        message.contains('connection reset') ||
        message.contains('connection closed') ||
        message.contains('clientexception') ||
        message.contains('525') ||
        message.contains('502') ||
        message.contains('503') ||
        message.contains('504') ||
        message.contains('ssl');
  }

  Future<_AuthBootResult> _finishAccessSelection({
    required String userId,
    required MerchantAccessOption selected,
    required SharedPreferences prefs,
  }) async {
    MerchantSession.set(role: selected.role, isOwner: selected.isOwner);
    await prefs.setString(
      '$_lastComercioKeyPrefix:$userId',
      selected.comercioId,
    );

    syncMerchantPresence(
      name: selected.nombre.trim().isEmpty ? 'Tu cuenta' : selected.nombre,
      logoUrl: selected.logoUrl,
      slug: selected.slug,
    );
    SupabaseConfig.setCurrentComercioId(
      selected.comercioId,
      slug: selected.slug,
    );
    try {
      final templateRow = await Supabase.instance.client
          .from('comercios')
          .select('assistant_operation_template')
          .eq('id', selected.comercioId)
          .maybeSingle();
      MerchantSession.setOperationTemplate(
        templateRow?['assistant_operation_template']?.toString(),
      );
    } catch (_) {
      // Template stays unset until dashboard refresh; spa nav may appear late.
    }

    // Invited staff never enter onboarding/billing for someone else's restaurant.
    if (!selected.isOwner && selected.role != MerchantStaffRole.administrador) {
      await prefs.remove('$_setupDraftKeyPrefix:$userId');
      return _AuthBootResult(destination: PostAuthDestination.dashboard);
    }

    final firstCatalog = await Supabase.instance.client
        .from('catalogos')
        .select('id')
        .eq('comercio_id', selected.comercioId)
        .limit(1)
        .maybeSingle();
    if (firstCatalog == null) {
      return _AuthBootResult(
        destination: resolvePostAuthDestination(
          hasCommerce: true,
          hasCatalog: false,
          hasActiveSubscription: false,
        ),
      );
    }

    await prefs.remove('$_setupDraftKeyPrefix:$userId');

    var hasActiveSubscription = false;
    final sub = await Supabase.instance.client
        .from('subscriptions')
        .select('id, status')
        .eq('business_id', selected.comercioId)
        .eq('status', 'active')
        .limit(1)
        .maybeSingle();
    hasActiveSubscription = sub != null;

    if (!hasActiveSubscription) {
      try {
        final snap = await const BillingService()
            .reconcileCheckout(comercioId: selected.comercioId)
            .timeout(const Duration(seconds: 2));
        hasActiveSubscription = snap.hasActiveSubscription;
      } catch (_) {}
    }

    return _AuthBootResult(
      destination: resolvePostAuthDestination(
        hasCommerce: true,
        hasCatalog: true,
        hasActiveSubscription: hasActiveSubscription,
      ),
    );
  }

  Future<_AuthBootResult> _targetFutureFor(String userId) {
    if (_targetFuture != null && _targetUserId == userId) {
      return _targetFuture!;
    }
    _targetUserId = userId;
    _targetFuture = _resolveTargetForUser(userId);
    return _targetFuture!;
  }

  void _resetTargetCache() {
    _targetFuture = null;
    _targetUserId = '';
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<AndroidAppRelease?>(
      future: _androidUpdateFuture,
      builder: (context, updateSnapshot) {
        if (updateSnapshot.connectionState == ConnectionState.waiting) {
          return const BrandedLoadingScreen(withScaffold: true);
        }
        final requiredUpdate = updateSnapshot.data;
        if (requiredUpdate != null) {
          return ForceUpdateScreen(release: requiredUpdate);
        }
        return _buildAuthGateBody(context);
      },
    );
  }

  Widget _buildAuthGateBody(BuildContext context) {
    final supabase = Supabase.instance.client;

    return ValueListenableBuilder<bool>(
      valueListenable: passwordRecoveryPending,
      builder: (context, isPasswordRecovery, _) {
        if (isPasswordRecovery) {
          return const PasswordRecoveryScreen();
        }

        return StreamBuilder<AuthState>(
          stream: supabase.auth.onAuthStateChange,
          builder: (context, snapshot) {
            final session =
                snapshot.data?.session ?? supabase.auth.currentSession;

            // Prefer the already-restored session; do not block on the first
            // auth-stream tick when Supabase.initialize already hydrated it.
            final waitingForAuthEvent =
                snapshot.connectionState == ConnectionState.waiting &&
                session == null &&
                !snapshot.hasData;
            if (waitingForAuthEvent) {
              return const BrandedLoadingScreen(withScaffold: true);
            }

            if (session == null) {
              final pendingOrder = MerchantDeepLink.peekOrder();
              final fallbackUri = MerchantDeepLink.peekFallbackUri();
              if (pendingOrder != null && !MerchantDeepLink.openPaymentProof) {
                return PendingOrderLinkScreen(
                  orderId: pendingOrder,
                  fallbackUri: fallbackUri,
                );
              }
              SupabaseConfig.clearCurrentComercioId();
              clearMerchantPresence();
              _resetTargetCache();
              return const AuthScreen();
            }

            final userId = session.user.id;
            return FutureBuilder<_AuthBootResult>(
              future: _targetFutureFor(userId),
              builder: (context, targetSnapshot) {
                if (targetSnapshot.connectionState == ConnectionState.waiting) {
                  return const BrandedLoadingScreen(withScaffold: true);
                }

                if (targetSnapshot.hasError) {
                  final message = targetSnapshot.error is TimeoutException
                      ? 'La conexión está lenta o intermitente. Reintenta en unos segundos.'
                      : 'No se pudo validar el acceso. Reintenta en unos segundos.';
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
                            Text(
                              message,
                              textAlign: TextAlign.center,
                              style: const TextStyle(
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
                                setState(_resetTargetCache);
                              },
                              child: const Text('Reintentar'),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                }

                final boot = targetSnapshot.data;
                if (boot == null) {
                  return DeferredLibraryScreen(
                    key: const ValueKey<String>('deferred-setup'),
                    load: setup_screen.loadLibrary,
                    builder: () => setup_screen.BusinessSetupScreen(),
                  );
                }

                if (boot.needsPicker) {
                  return MerchantAccessPickerScreen(
                    options: boot.options!,
                    onSelected: (option) {
                      setState(() {
                        _forcedAccess = option;
                        _resetTargetCache();
                      });
                    },
                  );
                }

                switch (boot.destination) {
                  case PostAuthDestination.dashboard:
                    // Login is always at app root; optional ?next=/asistente
                    // resumes the admin chat without a second login hop.
                    final next = MerchantDeepLink.consumeNext();
                    if (next == '/asistente') {
                      return const BusinessAssistantScreen();
                    }
                    // Pending /panel/conversaciones/{id} is opened by
                    // AdminDashboardScreen via MerchantDeepLink.
                    return const AdminDashboardScreen();
                  case PostAuthDestination.billing:
                    return DeferredLibraryScreen(
                      key: const ValueKey<String>('deferred-billing'),
                      load: billing_screen.loadLibrary,
                      builder: () => billing_screen.BillingPlanScreen(),
                    );
                  case PostAuthDestination.setup:
                  case null:
                    return DeferredLibraryScreen(
                      key: const ValueKey<String>('deferred-setup'),
                      load: setup_screen.loadLibrary,
                      builder: () => setup_screen.BusinessSetupScreen(),
                    );
                }
              },
            );
          },
        );
      },
    );
  }
}

class PasswordRecoveryScreen extends StatefulWidget {
  const PasswordRecoveryScreen({super.key});

  @override
  State<PasswordRecoveryScreen> createState() => _PasswordRecoveryScreenState();
}

class _PasswordRecoveryScreenState extends State<PasswordRecoveryScreen> {
  final _passwordController = TextEditingController();
  final _confirmationController = TextEditingController();
  bool _isSubmitting = false;
  bool _isComplete = false;
  bool _obscurePassword = true;
  String? _errorMessage;

  @override
  void dispose() {
    _passwordController.dispose();
    _confirmationController.dispose();
    super.dispose();
  }

  Future<void> _savePassword() async {
    final password = _passwordController.text;
    if (password.length < 8) {
      setState(() => _errorMessage = 'Usa al menos 8 caracteres.');
      return;
    }
    if (password != _confirmationController.text) {
      setState(() => _errorMessage = 'Las contraseñas no coinciden.');
      return;
    }

    setState(() {
      _isSubmitting = true;
      _errorMessage = null;
    });
    try {
      await Supabase.instance.client.auth.updateUser(
        UserAttributes(password: password),
      );
      if (mounted) setState(() => _isComplete = true);
    } on AuthException catch (error) {
      if (mounted) {
        setState(() {
          _errorMessage = error.message.toLowerCase().contains('weak password')
              ? 'Elige una contraseña más segura.'
              : 'No se pudo guardar la contraseña. Solicita un enlace nuevo e inténtalo otra vez.';
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _errorMessage =
              'No se pudo guardar la contraseña. Inténtalo de nuevo.';
        });
      }
    } finally {
      if (mounted) setState(() => _isSubmitting = false);
    }
  }

  Future<void> _returnToLogin() async {
    try {
      await Supabase.instance.client.auth.signOut();
    } catch (_) {}
    passwordRecoveryPending.value = false;
  }

  @override
  Widget build(BuildContext context) {
    final isWeb = kIsWeb;
    return Scaffold(
      backgroundColor: const Color(0xFFF4F1F8),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(20),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Container(
                padding: const EdgeInsets.all(28),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(20),
                  border: Border.all(color: const Color(0xFFE4DDED)),
                  boxShadow: const [
                    BoxShadow(
                      color: Color(0x160E0718),
                      blurRadius: 36,
                      offset: Offset(0, 16),
                    ),
                  ],
                ),
                child: _isComplete
                    ? _buildSuccessContent()
                    : _buildPasswordForm(isWeb),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildPasswordForm(bool isWeb) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(
          Icons.lock_reset_rounded,
          color: Color(0xFF6532A8),
          size: 32,
        ),
        const SizedBox(height: 20),
        const Text(
          'Crea una contraseña nueva',
          style: TextStyle(
            color: Color(0xFF21172D),
            fontSize: 24,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 8),
        const Text(
          'Elige una clave de al menos 8 caracteres para recuperar el acceso a tu panel.',
          style: TextStyle(color: Color(0xFF716779), height: 1.5),
        ),
        const SizedBox(height: 24),
        TextField(
          controller: _passwordController,
          obscureText: _obscurePassword,
          textInputAction: TextInputAction.next,
          autofillHints: const [AutofillHints.newPassword],
          decoration: InputDecoration(
            labelText: 'Nueva contraseña',
            border: const OutlineInputBorder(),
            suffixIcon: IconButton(
              tooltip: _obscurePassword
                  ? 'Mostrar contraseña'
                  : 'Ocultar contraseña',
              onPressed: () =>
                  setState(() => _obscurePassword = !_obscurePassword),
              icon: Icon(
                _obscurePassword
                    ? Icons.visibility_outlined
                    : Icons.visibility_off_outlined,
              ),
            ),
          ),
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _confirmationController,
          obscureText: _obscurePassword,
          textInputAction: TextInputAction.done,
          autofillHints: const [AutofillHints.newPassword],
          onSubmitted: (_) => _isSubmitting ? null : _savePassword(),
          decoration: const InputDecoration(
            labelText: 'Confirmar contraseña',
            border: OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 12),
        if (_errorMessage != null)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF0EF),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0xFFF2C6C2)),
            ),
            child: Text(
              _errorMessage!,
              style: const TextStyle(color: Color(0xFF9B352C)),
            ),
          ),
        const SizedBox(height: 16),
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            onPressed: _isSubmitting ? null : _savePassword,
            style: FilledButton.styleFrom(
              backgroundColor: const Color(0xFF6532A8),
              minimumSize: const Size.fromHeight(50),
            ),
            child: _isSubmitting
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Text('Guardar contraseña'),
          ),
        ),
        if (isWeb) ...[
          const SizedBox(height: 12),
          const Text(
            'Cuando termines, vuelve al panel e inicia sesión con tu nueva clave.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Color(0xFF716779), fontSize: 12),
          ),
        ],
      ],
    );
  }

  Widget _buildSuccessContent() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(
          Icons.check_circle_outline_rounded,
          color: Color(0xFF27835A),
          size: 48,
        ),
        const SizedBox(height: 16),
        const Text(
          'Contraseña actualizada',
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Color(0xFF21172D),
            fontSize: 23,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 8),
        const Text(
          'Tu clave nueva ya está lista. Inicia sesión para volver al panel.',
          textAlign: TextAlign.center,
          style: TextStyle(color: Color(0xFF716779), height: 1.5),
        ),
        const SizedBox(height: 24),
        SizedBox(
          width: double.infinity,
          child: FilledButton(
            onPressed: _returnToLogin,
            style: FilledButton.styleFrom(
              backgroundColor: const Color(0xFF6532A8),
              minimumSize: const Size.fromHeight(50),
            ),
            child: const Text('Volver a iniciar sesión'),
          ),
        ),
      ],
    );
  }
}

class AuthScreen extends StatefulWidget {
  const AuthScreen({super.key});

  @override
  State<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends State<AuthScreen> {
  static const String _mobileOAuthRedirect = 'com.kosmenu.app://login-callback';
  static const String _fullLogoAsset = 'assets/branding/full_logo_auth.webp';
  static const String _termsUrl = '${AppLinks.productionUrl}/terminos';
  static const String _privacyUrl = '${AppLinks.productionUrl}/privacidad';

  final _loginFormKey = GlobalKey<FormState>();
  final _registerFormKey = GlobalKey<FormState>();

  final _loginEmailController = TextEditingController();
  final _loginPasswordController = TextEditingController();
  final _registerEmailController = TextEditingController();
  final _registerPasswordController = TextEditingController();

  bool _isLoginLoading = false;
  bool _isRegisterLoading = false;
  bool _isGoogleLoading = false;
  bool _isAppleLoading = false;
  bool _obscureLoginPassword = true;
  bool _obscureRegisterPassword = true;
  bool _acceptedTerms = false;
  bool _acceptedPrivacy = false;

  bool get _isIOS => !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  String get _registerEmailRedirect {
    if (kIsWeb) {
      return Uri.base.origin;
    }

    return '${AppLinks.productionUrl}/?source=email-confirmation';
  }

  @override
  void dispose() {
    _loginEmailController.dispose();
    _loginPasswordController.dispose();
    _registerEmailController.dispose();
    _registerPasswordController.dispose();
    super.dispose();
  }

  String? _validateEmail(String? value) {
    final email = value?.trim() ?? '';
    const pattern = r'^[\w\-.]+@([\w\-]+\.)+[\w\-]{2,4}$';
    final regex = RegExp(pattern);

    if (email.isEmpty) {
      return 'Ingresa un correo.';
    }
    if (!regex.hasMatch(email)) {
      return 'Ingresa un correo válido.';
    }
    return null;
  }

  String? _validatePassword(String? value) {
    final password = value ?? '';
    if (password.isEmpty) {
      return 'Ingresa una contraseña.';
    }
    if (password.length < 6) {
      return 'La contraseña debe tener al menos 6 caracteres.';
    }
    return null;
  }

  void _showSnack(String message, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(message),
        backgroundColor: isError
            ? const Color(0xFFB83D3D)
            : const Color(0xFF1C8F57),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  bool _isTransientAuthFailure(Object error) {
    if (error is AuthRetryableFetchException) return true;
    if (error is AuthException) {
      final status = int.tryParse(error.statusCode ?? '');
      if (status != null && status >= 500) return true;
      return _looksLikeTransientAuthMessage(error.message);
    }
    return _looksLikeTransientAuthMessage(error.toString());
  }

  bool _looksLikeTransientAuthMessage(String message) {
    final normalized = message.trim().toLowerCase();
    return normalized.contains('authretryable') ||
        normalized.contains('network') ||
        normalized.contains('socket') ||
        normalized.contains('clientexception') ||
        normalized.contains('connection') ||
        normalized.contains('failed host') ||
        normalized.contains('timed out') ||
        normalized.contains('timeout') ||
        normalized.contains('connection closed') ||
        normalized.contains('connection reset') ||
        normalized.contains('503') ||
        normalized.contains('502') ||
        normalized.contains('504');
  }

  String _translateAuthError(String message, {String? statusCode}) {
    final normalized = message.trim().toLowerCase();
    final code = (statusCode ?? '').trim().toLowerCase();
    if (normalized.isEmpty && code.isEmpty) {
      return 'No se pudo completar la solicitud. Intentalo nuevamente.';
    }
    // GoTrue often returns error_code "invalid_credentials" (or empty msg + 400)
    // instead of the older "Invalid login credentials" sentence.
    final looksInvalidCredentials =
        normalized.contains('invalid login credentials') ||
        normalized.contains('invalid_credentials') ||
        code == 'invalid_credentials' ||
        ((normalized.isEmpty || normalized == 'null') && code == '400');
    if (looksInvalidCredentials) {
      return 'Correo o contraseña incorrectos.';
    }
    if (normalized.contains('invalid email')) {
      return 'Ingresa un correo valido.';
    }
    if (normalized.contains('email address') &&
        normalized.contains('invalid')) {
      return 'Ingresa un correo valido.';
    }
    if (normalized.contains('email not confirmed')) {
      return 'Tu correo aun no esta confirmado. Revisa tu bandeja de entrada.';
    }
    if (normalized.contains('signup requires a valid password')) {
      return 'Debes usar una contraseña valida para crear tu cuenta.';
    }
    if (normalized.contains('user already registered')) {
      return 'Este correo ya esta registrado. Intenta iniciar sesion.';
    }
    if (normalized.contains('signups not allowed') ||
        normalized.contains('signup is disabled')) {
      return 'El registro de nuevas cuentas no esta disponible en este momento.';
    }
    if (normalized.contains('provider is not enabled')) {
      return 'Este metodo de acceso no esta disponible en este momento.';
    }
    if (normalized.contains('password should be at least')) {
      return 'La contraseña debe tener al menos 6 caracteres.';
    }
    if (normalized.contains('weak password')) {
      return 'La contraseña es demasiado debil. Usa una combinacion mas segura.';
    }
    if (_looksLikeTransientAuthMessage(normalized)) {
      return 'Problema de red. Verifica tu conexion e intentalo otra vez.';
    }
    if (normalized.contains('too many requests')) {
      return 'Demasiados intentos. Espera un momento e intentalo de nuevo.';
    }
    if (normalized.contains('unexpected failure')) {
      return 'Ocurrio un error inesperado. Intentalo nuevamente.';
    }
    if (normalized.contains('jwt') || normalized.contains('token')) {
      return 'Tu sesion no pudo validarse. Intentalo nuevamente.';
    }
    return 'No se pudo completar la solicitud. Intentalo nuevamente.';
  }

  Future<void> _openLegalLink(String rawUrl) async {
    final uri = Uri.parse(rawUrl);
    final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!opened) {
      _showSnack('No se pudo abrir el enlace.', isError: true);
    }
  }

  Future<void> _signIn() async {
    if (!_loginFormKey.currentState!.validate() || _isLoginLoading) return;

    setState(() => _isLoginLoading = true);
    final email = _loginEmailController.text.trim();
    final password = _loginPasswordController.text;
    const maxAttempts = 3;
    try {
      for (var attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
          await Supabase.instance.client.auth.signInWithPassword(
            email: email,
            password: password,
          );
          return;
        } on AuthException catch (error) {
          final canRetry =
              attempt < maxAttempts && _isTransientAuthFailure(error);
          debugPrint(
            'signIn attempt $attempt/$maxAttempts failed '
            '(${error.runtimeType}, status=${error.statusCode}): ${error.message}',
          );
          if (canRetry) {
            await Future<void>.delayed(Duration(milliseconds: 350 * attempt));
            continue;
          }
          _showSnack(
            _translateAuthError(
              error.message,
              statusCode: error.statusCode,
            ),
            isError: true,
          );
          return;
        } catch (error) {
          final canRetry =
              attempt < maxAttempts && _isTransientAuthFailure(error);
          debugPrint(
            'signIn attempt $attempt/$maxAttempts failed '
            '(${error.runtimeType}): $error',
          );
          if (canRetry) {
            await Future<void>.delayed(Duration(milliseconds: 350 * attempt));
            continue;
          }
          _showSnack(
            _looksLikeTransientAuthMessage(error.toString())
                ? 'Problema de red. Verifica tu conexion e intentalo otra vez.'
                : 'No se pudo iniciar sesión. Inténtalo nuevamente.',
            isError: true,
          );
          return;
        }
      }
    } finally {
      if (mounted) {
        setState(() => _isLoginLoading = false);
      }
    }
  }

  Future<void> _register() async {
    if (!_registerFormKey.currentState!.validate() || _isRegisterLoading) {
      return;
    }

    if (!_acceptedTerms || !_acceptedPrivacy) {
      _showSnack(
        'Debes aceptar terminos y privacidad para crear tu cuenta.',
        isError: true,
      );
      return;
    }

    setState(() => _isRegisterLoading = true);
    try {
      await Supabase.instance.client.auth.signUp(
        email: _registerEmailController.text.trim(),
        password: _registerPasswordController.text,
        emailRedirectTo: _registerEmailRedirect,
      );

      _showSnack(
        'Cuenta creada. Revisa tu correo de elmenuxfa.com para confirmar tu acceso.',
      );
    } on AuthException catch (error) {
      _showSnack(_translateAuthError(error.message), isError: true);
    } catch (_) {
      _showSnack(
        'No se pudo registrar tu cuenta. Inténtalo nuevamente.',
        isError: true,
      );
    } finally {
      if (mounted) {
        setState(() => _isRegisterLoading = false);
      }
    }
  }

  Future<void> _resetPassword() async {
    final email = _loginEmailController.text.trim();
    final emailError = _validateEmail(email);

    if (emailError != null) {
      _showSnack(
        'Ingresa un correo válido para recuperar contraseña.',
        isError: true,
      );
      return;
    }

    try {
      await Supabase.instance.client.auth.resetPasswordForEmail(
        email,
        redirectTo: AppLinks.passwordRecoveryRedirectUri(
          isWeb: kIsWeb,
          currentUri: Uri.base,
        ).toString(),
      );
      _showSnack('Te enviamos un correo para restablecer la contraseña.');
    } on AuthException catch (error) {
      _showSnack(_translateAuthError(error.message), isError: true);
    } catch (_) {
      _showSnack('No se pudo enviar el correo de recuperación.', isError: true);
    }
  }

  Future<void> _signInWithGoogle() async {
    if (_isGoogleLoading) return;

    setState(() => _isGoogleLoading = true);
    try {
      await Supabase.instance.client.auth.signInWithOAuth(
        OAuthProvider.google,
        redirectTo: kIsWeb ? Uri.base.origin : _mobileOAuthRedirect,
      );
    } on AuthException catch (error) {
      _showSnack(_translateAuthError(error.message), isError: true);
    } catch (_) {
      _showSnack('No se pudo iniciar con Google.', isError: true);
    } finally {
      if (mounted) {
        setState(() => _isGoogleLoading = false);
      }
    }
  }

  Future<void> _signInWithApple() async {
    if (_isAppleLoading) return;

    setState(() => _isAppleLoading = true);
    try {
      await Supabase.instance.client.auth.signInWithOAuth(
        OAuthProvider.apple,
        redirectTo: kIsWeb ? Uri.base.origin : _mobileOAuthRedirect,
      );
    } on AuthException catch (error) {
      _showSnack(_translateAuthError(error.message), isError: true);
    } catch (_) {
      _showSnack('No se pudo iniciar con Apple.', isError: true);
    } finally {
      if (mounted) {
        setState(() => _isAppleLoading = false);
      }
    }
  }

  InputDecoration _inputDecoration({
    required String label,
    required IconData icon,
    Widget? suffixIcon,
  }) {
    return InputDecoration(
      hintText: label,
      hintStyle: const TextStyle(color: AppColors.textSoft),
      floatingLabelBehavior: FloatingLabelBehavior.never,
      prefixIcon: Icon(icon, color: AppColors.accent),
      suffixIcon: suffixIcon,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 18),
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: AppColors.borderSubtle),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: AppColors.borderSubtle),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: AppColors.accent, width: 1.4),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: Color(0xFFB83D3D), width: 1.2),
      ),
      focusedErrorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(16),
        borderSide: const BorderSide(color: Color(0xFFB83D3D), width: 1.2),
      ),
    );
  }

  Widget _buildPrimaryButton({
    required VoidCallback? onPressed,
    required bool isLoading,
    required String text,
    Color? backgroundColor,
  }) {
    return SizedBox(
      width: double.infinity,
      child: FilledButton(
        onPressed: onPressed,
        style: FilledButton.styleFrom(
          backgroundColor: backgroundColor ?? AppColors.accent,
          minimumSize: const Size.fromHeight(52),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
        ),
        child: isLoading
            ? const SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(
                  strokeWidth: 2.2,
                  color: Colors.white,
                ),
              )
            : Text(text),
      ),
    );
  }

  Widget _buildLoginTab({required bool compact}) {
    return Form(
      key: _loginFormKey,
      child: Column(
        children: [
          Expanded(
            child: SingleChildScrollView(
              padding: EdgeInsets.only(bottom: compact ? 12 : 20),
              child: Column(
                children: [
                  TextFormField(
                    controller: _loginEmailController,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    validator: _validateEmail,
                    style: const TextStyle(color: AppColors.textStrong),
                    decoration: _inputDecoration(
                      label: 'Correo electrónico',
                      icon: Icons.alternate_email,
                    ),
                  ),
                  const SizedBox(height: 14),
                  TextFormField(
                    controller: _loginPasswordController,
                    obscureText: _obscureLoginPassword,
                    textInputAction: TextInputAction.done,
                    onFieldSubmitted: (_) => _signIn(),
                    validator: _validatePassword,
                    style: const TextStyle(color: AppColors.textStrong),
                    decoration: _inputDecoration(
                      label: 'Contraseña',
                      icon: Icons.lock_reset,
                      suffixIcon: IconButton(
                        tooltip: _obscureLoginPassword
                            ? 'Mostrar contraseña'
                            : 'Ocultar contraseña',
                        onPressed: () => setState(
                          () => _obscureLoginPassword = !_obscureLoginPassword,
                        ),
                        icon: Icon(
                          _obscureLoginPassword
                              ? Icons.visibility_outlined
                              : Icons.visibility_off_outlined,
                          color: AppColors.textSoft,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  Align(
                    alignment: Alignment.centerRight,
                    child: TextButton(
                      onPressed: _resetPassword,
                      child: const Text('Olvidé mi contraseña'),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          _buildPrimaryButton(
            onPressed: _isLoginLoading ? null : _signIn,
            isLoading: _isLoginLoading,
            text: 'Iniciar Sesión',
          ),
        ],
      ),
    );
  }

  Widget _buildRegisterTab({required bool compact}) {
    return Form(
      key: _registerFormKey,
      child: Column(
        children: [
          Expanded(
            child: SingleChildScrollView(
              padding: EdgeInsets.only(bottom: compact ? 12 : 20),
              child: Column(
                children: [
                  TextFormField(
                    controller: _registerEmailController,
                    keyboardType: TextInputType.emailAddress,
                    textInputAction: TextInputAction.next,
                    validator: _validateEmail,
                    style: const TextStyle(color: AppColors.textStrong),
                    decoration: _inputDecoration(
                      label: 'Correo electrónico',
                      icon: Icons.alternate_email,
                    ),
                  ),
                  const SizedBox(height: 14),
                  TextFormField(
                    controller: _registerPasswordController,
                    obscureText: _obscureRegisterPassword,
                    textInputAction: TextInputAction.done,
                    onFieldSubmitted: (_) => _register(),
                    validator: _validatePassword,
                    style: const TextStyle(color: AppColors.textStrong),
                    decoration: _inputDecoration(
                      label: 'Contraseña (mínimo 6)',
                      icon: Icons.lock_reset,
                      suffixIcon: IconButton(
                        tooltip: _obscureRegisterPassword
                            ? 'Mostrar contraseña'
                            : 'Ocultar contraseña',
                        onPressed: () => setState(
                          () => _obscureRegisterPassword =
                              !_obscureRegisterPassword,
                        ),
                        icon: Icon(
                          _obscureRegisterPassword
                              ? Icons.visibility_outlined
                              : Icons.visibility_off_outlined,
                          color: AppColors.textSoft,
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 8),
                  CheckboxListTile(
                    value: _acceptedTerms,
                    dense: true,
                    controlAffinity: ListTileControlAffinity.leading,
                    contentPadding: EdgeInsets.zero,
                    visualDensity: const VisualDensity(
                      horizontal: -4,
                      vertical: -4,
                    ),
                    onChanged: (value) =>
                        setState(() => _acceptedTerms = value ?? false),
                    title: Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 4,
                      runSpacing: 2,
                      children: [
                        const Text(
                          'Acepto los',
                          style: TextStyle(
                            fontSize: 12.5,
                            color: AppColors.textSoft,
                          ),
                        ),
                        InkWell(
                          onTap: () => _openLegalLink(_termsUrl),
                          child: const Text(
                            'terminos y condiciones',
                            style: TextStyle(
                              fontSize: 12.5,
                              color: AppColors.accent,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  CheckboxListTile(
                    value: _acceptedPrivacy,
                    dense: true,
                    controlAffinity: ListTileControlAffinity.leading,
                    contentPadding: EdgeInsets.zero,
                    visualDensity: const VisualDensity(
                      horizontal: -4,
                      vertical: -4,
                    ),
                    onChanged: (value) =>
                        setState(() => _acceptedPrivacy = value ?? false),
                    title: Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 4,
                      runSpacing: 2,
                      children: [
                        const Text(
                          'Acepto la',
                          style: TextStyle(
                            fontSize: 12.5,
                            color: AppColors.textSoft,
                          ),
                        ),
                        InkWell(
                          onTap: () => _openLegalLink(_privacyUrl),
                          child: const Text(
                            'politica de privacidad',
                            style: TextStyle(
                              fontSize: 12.5,
                              color: AppColors.accent,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 8),
          _buildPrimaryButton(
            onPressed: _isRegisterLoading ? null : _register,
            isLoading: _isRegisterLoading,
            text: 'Registrarme',
            backgroundColor: const Color(0xFF6D28D9),
          ),
        ],
      ),
    );
  }

  Widget _buildOAuthSection({required bool compact}) {
    return Column(
      children: [
        if (!compact) ...[
          Row(
            children: const [
              Expanded(child: Divider(color: Color(0x22FFFFFF))),
              Padding(
                padding: EdgeInsets.symmetric(horizontal: 10),
                child: Text(
                  'o continuar con',
                  style: TextStyle(color: AppColors.textSoft),
                ),
              ),
              Expanded(child: Divider(color: Color(0x22FFFFFF))),
            ],
          ),
          const SizedBox(height: 12),
        ],
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            onPressed: _isGoogleLoading ? null : _signInWithGoogle,
            style: OutlinedButton.styleFrom(
              foregroundColor: AppColors.textStrong,
              side: const BorderSide(color: AppColors.borderSubtle),
              minimumSize: Size.fromHeight(compact ? 46 : 50),
              backgroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(14),
              ),
            ),
            icon: _isGoogleLoading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Text(
                    'G',
                    style: TextStyle(fontWeight: FontWeight.w800, fontSize: 18),
                  ),
            label: Text(compact ? 'Google' : 'Continuar con Google'),
          ),
        ),
        if (_isIOS) ...[
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: _isAppleLoading ? null : _signInWithApple,
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.textStrong,
                side: const BorderSide(color: AppColors.borderSubtle),
                minimumSize: Size.fromHeight(compact ? 46 : 50),
                backgroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              icon: _isAppleLoading
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.apple, size: 20),
              label: Text(compact ? 'Apple' : 'Continuar con Apple'),
            ),
          ),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final mediaQuery = MediaQuery.of(context);
    final isKeyboardVisible = mediaQuery.viewInsets.bottom > 0;

    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        statusBarIconBrightness: Brightness.light,
        statusBarBrightness: Brightness.dark,
        systemStatusBarContrastEnforced: false,
        systemNavigationBarColor: Colors.transparent,
        systemNavigationBarIconBrightness: Brightness.light,
        systemNavigationBarContrastEnforced: false,
      ),
      child: DefaultTabController(
        length: 2,
        initialIndex: () {
          if (!kIsWeb) return 0;
          final tab = Uri.base.queryParameters['tab']?.trim().toLowerCase();
          if (tab == 'register' || tab == 'signup' || tab == 'registrarse') {
            return 1;
          }
          return 0;
        }(),
        child: Scaffold(
          resizeToAvoidBottomInset: true,
          body: Container(
            decoration: const BoxDecoration(
              gradient: LinearGradient(
                colors: [
                  Color(0xFF2B1455),
                  Color(0xFF5B21B6),
                  Color(0xFF2B1455),
                ],
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
              ),
            ),
            child: SafeArea(
              child: LayoutBuilder(
                builder: (context, constraints) {
                  final cardHorizontalPadding = constraints.maxWidth < 560
                      ? 16.0
                      : 24.0;
                  final cardVerticalPadding = isKeyboardVisible ? 12.0 : 20.0;
                  final headerSpacing = isKeyboardVisible ? 10.0 : 18.0;

                  return Center(
                    child: AnimatedPadding(
                      duration: const Duration(milliseconds: 220),
                      curve: Curves.easeOut,
                      padding: EdgeInsets.fromLTRB(
                        cardHorizontalPadding,
                        cardVerticalPadding,
                        cardHorizontalPadding,
                        cardVerticalPadding,
                      ),
                      child: ConstrainedBox(
                        constraints: BoxConstraints(
                          maxWidth: 460,
                          maxHeight: constraints.maxHeight,
                        ),
                        child: Container(
                          padding: EdgeInsets.fromLTRB(
                            20,
                            isKeyboardVisible ? 16 : 22,
                            20,
                            isKeyboardVisible ? 16 : 22,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0xF8FFFFFF),
                            borderRadius: BorderRadius.circular(24),
                            border: Border.all(color: const Color(0xFFDDD6FE)),
                            boxShadow: const [
                              BoxShadow(
                                color: Color(0x33000000),
                                blurRadius: 30,
                                offset: Offset(0, 14),
                              ),
                            ],
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              AnimatedSwitcher(
                                duration: const Duration(milliseconds: 180),
                                child: isKeyboardVisible
                                    ? const SizedBox.shrink()
                                    : Column(
                                        key: const ValueKey('auth-header-full'),
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Center(
                                            child: Image.asset(
                                              _fullLogoAsset,
                                              height: 52,
                                              fit: BoxFit.contain,
                                            ),
                                          ),
                                          const SizedBox(height: 14),
                                          Text(
                                            'Bienvenido a elmenuxfa.com',
                                            style: GoogleFonts.manrope(
                                              color: AppColors.textStrong,
                                              fontSize: 30,
                                              fontWeight: FontWeight.w800,
                                              height: 1,
                                            ),
                                          ),
                                          const SizedBox(height: 8),
                                          Text(
                                            'Crea, publica y vende con tu menu digital en minutos.',
                                            style: GoogleFonts.poppins(
                                              color: AppColors.textSoft,
                                              fontSize: 13.5,
                                            ),
                                          ),
                                        ],
                                      ),
                              ),
                              SizedBox(height: headerSpacing),
                              Container(
                                decoration: BoxDecoration(
                                  color: const Color(0xFFF1EAFE),
                                  borderRadius: BorderRadius.circular(14),
                                ),
                                child: const TabBar(
                                  dividerColor: Colors.transparent,
                                  indicatorSize: TabBarIndicatorSize.tab,
                                  indicator: BoxDecoration(
                                    color: AppColors.accent,
                                    borderRadius: BorderRadius.all(
                                      Radius.circular(12),
                                    ),
                                  ),
                                  labelColor: Colors.white,
                                  unselectedLabelColor: AppColors.textSoft,
                                  tabs: [
                                    Tab(text: 'Iniciar Sesión'),
                                    Tab(text: 'Registrarse'),
                                  ],
                                ),
                              ),
                              SizedBox(height: isKeyboardVisible ? 12 : 18),
                              Expanded(
                                child: TabBarView(
                                  children: [
                                    _buildLoginTab(compact: isKeyboardVisible),
                                    _buildRegisterTab(
                                      compact: isKeyboardVisible,
                                    ),
                                  ],
                                ),
                              ),
                              SizedBox(height: isKeyboardVisible ? 10 : 12),
                              _buildOAuthSection(compact: isKeyboardVisible),
                            ],
                          ),
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}
