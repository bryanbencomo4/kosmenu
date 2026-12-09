import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/foundation.dart';
import 'package:flex_color_picker/flex_color_picker.dart';
import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_cropper/image_cropper.dart';
import 'package:image_picker/image_picker.dart';
import 'package:intl/intl.dart';
import 'package:intl_phone_field/countries.dart' as intl_phone_countries;
import 'package:intl_phone_field/country_picker_dialog.dart';
import 'package:intl_phone_field/intl_phone_field.dart';
import 'package:intl_phone_field/phone_number.dart' as intl_phone_number;
import 'package:kosmenu_app/core/color_argb_codec.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/core/exchange_rate_adjustment.dart';
import 'package:kosmenu_app/core/search_text.dart';
import 'package:kosmenu_app/core/venezuela_states.dart';
import 'package:kosmenu_app/models/comercio.dart';
import 'package:kosmenu_app/models/kiosk_home_config.dart';
import 'package:kosmenu_app/screens/billing_plan_screen.dart';
import 'package:kosmenu_app/screens/category_screen.dart';
import 'package:kosmenu_app/screens/magic_onboarding_screen.dart';
import 'package:kosmenu_app/screens/next_menu_preview_screen.dart';
import 'package:kosmenu_app/services/ai_image_service.dart';
import 'package:kosmenu_app/services/branding_ai_service.dart';
import 'package:kosmenu_app/services/business_sectors_service.dart';
import 'package:kosmenu_app/services/google_places_lookup.dart';
import 'package:kosmenu_app/services/logo_image_guard.dart';
import 'package:kosmenu_app/services/logo_palette.dart';
import 'package:kosmenu_app/services/merchant_session.dart';
import 'package:kosmenu_app/services/web_camera_handoff_service.dart';
import 'package:kosmenu_app/utils/phone_national_normalize.dart';
import 'package:kosmenu_app/widgets/branded_loading_screen.dart';
import 'package:kosmenu_app/widgets/exchange_adjustment_panel.dart';
import 'package:kosmenu_app/widgets/google_maps_sdk_gate.dart';
import 'package:kosmenu_app/widgets/logo_crop_editor.dart';
import 'package:kosmenu_app/widgets/whatsapp_order_format_selector.dart';
import 'package:geolocator/geolocator.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter/services.dart';

enum MerchantBusinessSettingsSection {
  profile,
  appearance,
  payments,
  operations,
}

class BusinessSetupScreen extends StatefulWidget {
  const BusinessSetupScreen({
    super.key,
    this.initialComercio,
    this.businessConfigOnly = false,
    this.settingsSection,
  });

  final ComercioModel? initialComercio;
  final bool businessConfigOnly;
  final MerchantBusinessSettingsSection? settingsSection;

  @override
  State<BusinessSetupScreen> createState() => _BusinessSetupScreenState();
}

enum _SetupStep { identity, style, checkout, operation, scan, finish }

enum _LogoPickAction { gallery, camera, editCurrent, removeCurrent }

const Color _setupTextHigh = Color(0xFFF8F5FF);
const Color _setupTextMedium = Color(0xFFD8D0EE);
const Color _setupTextLow = Color(0xFFB9AED7);
const Color _defaultPalettePrimary = Color(0xFF6D28D9);
const Color _defaultPaletteAccent = Color(0xFF8B5CF6);
const Color _defaultPaletteSurface = Color(0xFF1B1238);
const Color _defaultPaletteText = Color(0xFFF3E8FF);
const Color _rescuePaletteSurface = Color(0xFF000000);
const Color _rescuePalettePrimary = Color(0xFFE63946);
const Color _rescuePaletteAccent = Color(0xFFC12834);
const Color _rescuePaletteText = Color(0xFFFFFFFF);

const Map<String, List<String>>
_fontSuggestionsByCategory = <String, List<String>>{
  'Restaurante': <String>[
    'Playfair Display',
    'Merriweather',
    'Lora',
    'Cormorant Garamond',
    'Libre Baskerville',
  ],
  'Cafe': <String>['Poppins', 'Nunito', 'Quicksand', 'DM Sans', 'Josefin Sans'],
  'Bar': <String>[
    'Bebas Neue',
    'Oswald',
    'Montserrat',
    'Anton',
    'Barlow Condensed',
  ],
  'Pizzeria': <String>[
    'Bree Serif',
    'Merriweather',
    'Rubik',
    'Archivo',
    'Alegreya Sans',
  ],
  'Panaderia': <String>[
    'Lora',
    'Merriweather',
    'Nunito',
    'Crimson Text',
    'Figtree',
  ],
  'Comida Rapida': <String>[
    'Montserrat',
    'Rubik',
    'Poppins',
    'Archivo Black',
    'Urbanist',
  ],
  'Heladeria': <String>['Fredoka', 'Baloo 2', 'Nunito', 'Comfortaa', 'Sora'],
  'Otro': <String>['Poppins', 'Montserrat', 'Nunito', 'DM Sans', 'Manrope'],
};

class _BusinessSetupScreenState extends State<BusinessSetupScreen> {
  static const String _draftKeyPrefix = 'business_setup_draft_v2';
  static const String _exchangeModeAuto = 'auto';
  static const String _exchangeModeManual = 'manual';
  static const String _exchangeSourceBcv = 'bcv';
  static const String _exchangeSourceBcvEur = 'bcv_eur';
  static const String _exchangeSourceBcvUsd = 'bcv_usd';
  static const String _exchangeSourceP2pBinance = 'p2p_binance';
  static const String _exchangeSourceGoogle = 'google';
  static const String _menuAiModeScan = 'scan';
  static const String _menuAiModeFileImport = 'file_import';
  static const String _menuAiModeTextPrompt = 'text_prompt';
  static const double _p2pBuyerMarkupRate = 0.006;
  static const Map<String, double> _defaultGoogleAnchorRates = <String, double>{
    'USD/COP': 4000,
    'USD/EUR': 0.92,
    'VES/USD': 0.0021,
  };
  static const String _paletteAiPrompt =
      'Analiza exclusivamente el logo y propon una paleta fiel a sus tonos dominantes. '
      'Evita reinterpretaciones fuertes y conserva los colores reales de la marca.';

  static const List<String> _currencies = <String>['USD', 'VES', 'COP', 'EUR'];

  static const List<String> _paymentMethods = <String>[
    'Efectivo',
    'Transferencia',
    'Cashea',
  ];
  static const double _defaultCasheaMinAmount = 15;
  static const int _maxTransferAccountsPerCurrency = 5;
  static const int _maxTransferFieldsPerAccount = 8;
  static const int _maxCashTextLength = 280;
  static const String _defaultCashNote =
      'Por favor, usa billetes en buen estado.';
  static const int _maxTransferAccountNameLength = 60;
  static const int _maxTransferFieldLabelLength = 40;
  static const int _maxTransferFieldValueLength = 140;
  static const List<String> _commonEmailDomains = <String>[
    '@gmail.com',
    '@outlook.com',
    '@hotmail.com',
    '@yahoo.com',
    '@icloud.com',
    '@proton.me',
  ];

  final List<_LayoutOption> _layouts = const <_LayoutOption>[
    _LayoutOption(
      id: 'cards',
      name: 'Tarjetas',
      icon: Icons.view_agenda_rounded,
    ),
  ];

  final List<_PaletteOption> _legacyPalettes = const <_PaletteOption>[
    _PaletteOption(
      id: 'uva',
      name: 'Uva',
      primary: Color(0xFF6D28D9),
      accent: Color(0xFF8B5CF6),
      surface: Color(0xFF1B1238),
      text: Color(0xFFF3E8FF),
    ),
    _PaletteOption(
      id: 'cafe',
      name: 'Cafe',
      primary: Color(0xFFD97706),
      accent: Color(0xFFF59E0B),
      surface: Color(0xFF2A1A11),
      text: Color(0xFFFFEDD5),
    ),
    _PaletteOption(
      id: 'oliva',
      name: 'Oliva',
      primary: Color(0xFF4D7C0F),
      accent: Color(0xFF84CC16),
      surface: Color(0xFF172413),
      text: Color(0xFFECFCCB),
    ),
    _PaletteOption(
      id: 'oceano',
      name: 'Oceano',
      primary: Color(0xFF0369A1),
      accent: Color(0xFF0EA5E9),
      surface: Color(0xFF0B1E30),
      text: Color(0xFFE0F2FE),
    ),
  ];

  final List<String> _footers = const <String>[
    'Simple',
    'Redes + WhatsApp',
    'Legal',
  ];

  final TextEditingController _nameController = TextEditingController();
  final TextEditingController _slugController = TextEditingController();
  final TextEditingController _exchangeRateController = TextEditingController();
  final TextEditingController _whatsappController = TextEditingController();
  final TextEditingController _addressController = TextEditingController();
  final TextEditingController _locationNoteController = TextEditingController();
  final TextEditingController _instagramController = TextEditingController();
  final TextEditingController _facebookController = TextEditingController();
  final TextEditingController _youtubeController = TextEditingController();
  final TextEditingController _tiktokController = TextEditingController();
  final BrandingAiService _brandingAiService = const BrandingAiService();
  final AiImageService _aiImageService = const AiImageService();
  final BusinessSectorsService _businessSectorsService =
      const BusinessSectorsService();
  final WebCameraHandoffService _webCameraHandoffService =
      const WebCameraHandoffService();
  List<String> _availableSectorNames = List<String>.from(
    BusinessSectorsService.fallbackSectorNames,
  );

  _SetupStep _step = _SetupStep.identity;
  String _selectedCategory = 'Restaurante';
  final Set<String> _selectedCurrencies = <String>{'USD'};
  String _activeCheckoutCurrency = 'USD';
  /// Independent of [_activeCheckoutCurrency]: FX tabs vs payment-method tabs.
  String _activePaymentCurrency = 'USD';
  String _primaryCheckoutCurrency = '';
  String _selectedLayoutId = 'cards';
  String _selectedPaletteId = 'smart';
  _PaletteOption _paletteSuggestion = const _PaletteOption(
    id: 'elmenuxfa',
    name: 'elmenuxfa.com',
    primary: _defaultPalettePrimary,
    accent: _defaultPaletteAccent,
    surface: _defaultPaletteSurface,
    text: _defaultPaletteText,
  );
  List<Color> _logoDetectedColors = const <Color>[
    _defaultPalettePrimary,
    _defaultPaletteAccent,
    _defaultPaletteSurface,
    _defaultPaletteText,
  ];
  bool _isGeminiPaletteLoading = false;
  String? _paletteStatusMessage;
  bool _paletteStatusIsError = false;
  bool _isExchangeRateLoading = false;
  String? _exchangeRateMessage;
  bool _exchangeRateIsError = false;
  String _exchangeRateMode = _exchangeModeAuto;
  String _exchangeRateSource = _exchangeSourceBcvEur;
  final Map<String, String> _exchangeRateModeByCurrency = <String, String>{};
  final Map<String, String> _exchangeRateSourceByCurrency = <String, String>{};
  // "Tasa automatica con ajuste": per quote currency, nullable and additive.
  final Map<String, ExchangeRateAdjustment> _adjustmentByCurrency =
      <String, ExchangeRateAdjustment>{};
  // Per-currency input problem. '' = still empty (neutral, no message shown).
  final Map<String, String> _adjustmentIssueByCurrency = <String, String>{};
  // Edited before market rates finished loading: factor is re-anchored once.
  final Set<String> _adjustmentDirtyCurrencies = <String>{};
  final TextEditingController _adjustmentReferenceController =
      TextEditingController();
  bool _marketRatesLoadedOnce = false;
  final Map<String, double> _marketRates = <String, double>{
    _exchangeSourceBcv: 300.2144,
    _exchangeSourceBcvUsd: 300.2144,
    _exchangeSourceBcvEur: 0,
    _exchangeSourceP2pBinance: 630.6,
  };
  final Map<String, double> _googleAnchorRates = Map<String, double>.from(
    _defaultGoogleAnchorRates,
  );
  DateTime? _latestMarketRatesUpdatedAt;
  bool _latestGoogleIsFallback = false;
  final Map<String, DateTime?> _providerLastCheckedAt = <String, DateTime?>{};
  final Map<String, bool> _providerIsFallback = <String, bool>{};
  String _lastSuggestedRateCurrency = 'USD';
  bool _exchangeRateManuallyEdited = false;
  final Map<String, String> _exchangeRateByCurrency = <String, String>{
    'USD': '1',
  };
  /// Last manual quote-per-base rate per currency. Switching Manual→Auto can
  /// overwrite `_exchangeRateByCurrency` with the live source; this stash lets
  /// Manual←Auto restore what the merchant had set (avoids silently saving
  /// the automatic rate as their manual rate).
  final Map<String, String> _stashedManualExchangeRateByCurrency =
      <String, String>{};
  final Map<String, Set<String>> _selectedPaymentsByCurrency =
      <String, Set<String>>{};
  final Map<String, Map<String, _PaymentMethodDraft>>
  _paymentMethodDraftsByCurrency = <String, Map<String, _PaymentMethodDraft>>{};
  String _lastPaletteLogoPath = '';
  String _lastFontLogoPath = '';
  bool _paletteManuallyEdited = false;

  /// Public menu appearance: `light` or `dark` (never an ambiguous bool).
  String _menuThemeMode = 'light';
  bool _fontManuallyEdited = false;
  Map<String, dynamic> _seedBrandingIa = <String, dynamic>{};
  String _selectedHeadingFont = 'Poppins';
  bool _showAllFontSuggestions = false;
  String _selectedFooter = 'Simple';
  bool _allowDelivery = false;
  bool _receiveOrdersOnWhatsapp = true;
  /// Catalog browsing (cart + payments, no WhatsApp send). Default off;
  /// auto-on when there is no WhatsApp number.
  bool _catalogModeEnabled = false;
  /// Shown on public home when catalog is on. Defaults to on with catalog.
  bool _showPaymentMethodsOnHome = true;
  /// New businesses default to WhatsApp manual + full comanda; merchants can
  /// switch to platform / summary later in settings.
  String _whatsappOrderFormat = 'detailed';
  String _orderManagementMode = 'whatsapp_manual';
  bool _isVirtualBusiness = false;

  /// Venezuela state slugs where a virtual business operates (directory + delivery area).
  final Set<String> _operatingStateSlugs = <String>{};

  /// Directory discovery at /clientes — merchants opt in and can promote manually.
  static const bool _publicDirectoryUiEnabled = true;
  bool _showOnPublicDirectory = true;
  bool _directoryPromoted = false;
  String _selectedPhoneCountryIso = 'VE';
  bool _menuScanCompleted = false;
  String _menuAiSetupMode = '';
  bool _manualMenuSetupSelected = false;
  int _menuCatalogCount = 0;
  int _scanCreatedCategories = 0;
  int _scanCreatedProducts = 0;
  String _scanCatalogName = '';
  String? _aiImageGenerationMessage;
  bool _aiImageGenerationMessageIsError = false;
  double? _businessLatitude;
  double? _businessLongitude;

  XFile? _selectedLogo;
  String _selectedLogoUrl = '';
  String? _editingComercioId;

  Timer? _slugDebounce;
  Timer? _autosaveTimer;
  Timer? _marketRatesRefreshTimer;
  Timer? _draftRecoveredHintTimer;
  RealtimeChannel? _marketRatesChannel;
  RealtimeChannel? _providerStatusChannel;

  bool _saving = false;
  bool _loadingExisting = true;
  bool _draftPersistenceEnabled = true;
  bool _checkingSlug = false;
  bool _isSlugAvailable = false;
  String? _slugAvailabilityMessage;
  bool _slugManuallyEdited = false;
  bool _showDraftRecoveredHint = false;

  bool get _isEditing => _editingComercioId != null;

  bool get _isStandaloneSettings => widget.settingsSection != null;
  bool get _isSettingsEditor =>
      _isStandaloneSettings || widget.businessConfigOnly;
  bool get _needsCheckoutServices =>
      !_isStandaloneSettings ||
      widget.settingsSection == MerchantBusinessSettingsSection.payments;
  bool get _needsSectorOptions =>
      !_isStandaloneSettings ||
      widget.settingsSection == MerchantBusinessSettingsSection.profile;

  String get _settingsSectionTitle => switch (widget.settingsSection) {
    MerchantBusinessSettingsSection.profile => 'Perfil, logo y redes',
    MerchantBusinessSettingsSection.appearance => 'Apariencia del menú',
    MerchantBusinessSettingsSection.payments => 'Cobros y tasa de cambio',
    MerchantBusinessSettingsSection.operations => 'Operación y WhatsApp',
    null => 'Mi Negocio',
  };

  String get _settingsSectionSubtitle => switch (widget.settingsSection) {
    MerchantBusinessSettingsSection.profile =>
      'Edita la información que ven tus clientes.',
    MerchantBusinessSettingsSection.appearance =>
      'Ajusta colores, tema, tipografía y diseño del menú.',
    MerchantBusinessSettingsSection.payments =>
      'Moneda principal, tasa de cambio y datos de cobro.',
    MerchantBusinessSettingsSection.operations =>
      'Define cómo contactarte y cómo recibes pedidos.',
    null => '',
  };

  _SetupStep _stepForSettingsSection(MerchantBusinessSettingsSection section) {
    return switch (section) {
      MerchantBusinessSettingsSection.profile => _SetupStep.identity,
      MerchantBusinessSettingsSection.appearance => _SetupStep.style,
      MerchantBusinessSettingsSection.payments => _SetupStep.checkout,
      MerchantBusinessSettingsSection.operations => _SetupStep.operation,
    };
  }

  List<_SetupStep> get _activeSteps {
    final section = widget.settingsSection;
    if (section != null) return <_SetupStep>[_stepForSettingsSection(section)];
    if (widget.businessConfigOnly) {
      return const <_SetupStep>[
        _SetupStep.identity,
        _SetupStep.style,
        _SetupStep.checkout,
        _SetupStep.operation,
      ];
    }
    return _SetupStep.values;
  }

  int get _currentStepFlowIndex {
    final index = _activeSteps.indexOf(_step);
    return index < 0 ? 0 : index;
  }

  bool get _isLastStepInFlow =>
      _currentStepFlowIndex == _activeSteps.length - 1;

  void _ensureCurrentStepInFlow() {
    if (_activeSteps.contains(_step)) {
      return;
    }
    _step = _activeSteps.first;
  }

  bool get _hasMenuSetupCompleted =>
      _menuScanCompleted || _menuCatalogCount > 0;

  _PaletteOption get _palette => _paletteSuggestion;

  List<String> get _fontSuggestions =>
      _fontSuggestionsByCategory[_fontSuggestionGroupForSector(
        _selectedCategory,
      )] ??
      _fontSuggestionsByCategory['Otro']!;

  bool get _showBackControls =>
      _isStandaloneSettings || widget.businessConfigOnly || _isEditing;

  bool get _showStepBackButton => _currentStepFlowIndex > 0;

  List<String> get _sortedSectors {
    final values = <String>{
      ..._availableSectorNames,
      if (_selectedCategory.trim().isNotEmpty) _selectedCategory.trim(),
    }.toList()..sort((a, b) => a.compareTo(b));
    if (!values.contains('Otros')) {
      values.add('Otros');
    }
    return values;
  }

  Future<void> _loadBusinessSectors() async {
    final sectorNames = await _businessSectorsService.fetchActiveSectorNames();
    if (!mounted || sectorNames.isEmpty) {
      return;
    }

    setState(() {
      _availableSectorNames = sectorNames;
      if (!_availableSectorNames.contains(_selectedCategory) &&
          _availableSectorNames.contains('Restaurante')) {
        _selectedCategory = 'Restaurante';
      }
    });
  }

  @override
  void initState() {
    super.initState();
    final settingsSection = widget.settingsSection;
    if (settingsSection != null) {
      _step = _stepForSettingsSection(settingsSection);
      _draftPersistenceEnabled = false;
    }
    _exchangeRateController.addListener(_forceExchangeRateCursorAtEnd);
    _ensureCurrencyConfig('USD');
    _loadActiveCurrencyIntoController();
    if (_needsCheckoutServices) {
      _subscribeToMarketRatesRealtime();
      _subscribeToProviderStatusRealtime();
      _marketRatesRefreshTimer = Timer.periodic(
        const Duration(seconds: 30),
        (_) => _refreshLiveRateState(),
      );
    }
    if (_needsSectorOptions) unawaited(_loadBusinessSectors());
    _loadInitialData();
    if (_draftPersistenceEnabled) {
      _autosaveTimer = Timer.periodic(const Duration(seconds: 1), (_) {
        if (!_loadingExisting && _draftPersistenceEnabled) {
          unawaited(_saveDraft());
        }
      });
    }
  }

  @override
  void dispose() {
    _autosaveTimer?.cancel();
    _marketRatesRefreshTimer?.cancel();
    _draftRecoveredHintTimer?.cancel();
    if (_marketRatesChannel != null) {
      unawaited(Supabase.instance.client.removeChannel(_marketRatesChannel!));
      _marketRatesChannel = null;
    }
    if (_providerStatusChannel != null) {
      unawaited(
        Supabase.instance.client.removeChannel(_providerStatusChannel!),
      );
      _providerStatusChannel = null;
    }
    if (_draftPersistenceEnabled) {
      unawaited(_saveDraft());
    }
    _exchangeRateController.removeListener(_forceExchangeRateCursorAtEnd);
    _nameController.dispose();
    _slugController.dispose();
    _exchangeRateController.dispose();
    _adjustmentReferenceController.dispose();
    _whatsappController.dispose();
    _addressController.dispose();
    _locationNoteController.dispose();
    _instagramController.dispose();
    _facebookController.dispose();
    _youtubeController.dispose();
    _tiktokController.dispose();
    _slugDebounce?.cancel();
    super.dispose();
  }

  Future<void> _loadInitialData() async {
    final user = Supabase.instance.client.auth.currentUser;
    if (user == null) {
      if (mounted) {
        setState(() => _loadingExisting = false);
      }
      return;
    }

    try {
      if (widget.initialComercio != null) {
        final initialId = widget.initialComercio!.id.trim();
        if (initialId.isNotEmpty) {
          final row = await Supabase.instance.client
              .from('comercios')
              .select()
              .eq('id', initialId)
              .limit(1)
              .maybeSingle();
          if (row != null) {
            final raw = Map<String, dynamic>.from(row);
            final comercio = ComercioModel.fromMap(raw);
            _applyComercioSeed(comercio, raw: raw);
            await _loadStoredPaymentMethods(comercio.id);
            return;
          }
        }

        _applyComercioSeed(widget.initialComercio!);
        return;
      }

      final restored = !_isStandaloneSettings && await _restoreDraft(user.id);
      if (restored) {
        if ((_editingComercioId ?? '').trim().isEmpty) {
          await _hydrateEditingComercioId(user.id);
        }
        await _hydrateLogoUrlFromComercio(user.id);
        _showDraftRecoveredHint = true;
        _scheduleDraftRecoveredHintHide();
        return;
      }

      final row = await Supabase.instance.client
          .from('comercios')
          .select(
            'id, slug, nombre, logo_url, whatsapp, en_linea, categoria, moneda, tasa_cambio_pesos, exchange_rate_mode, exchange_rate_source, exchange_rate_value, last_rate_update, branding_ia',
          )
          .eq('owner_id', user.id)
          .limit(1)
          .maybeSingle();

      if (row != null) {
        final comercio = ComercioModel.fromMap(Map<String, dynamic>.from(row));
        _applyComercioSeed(comercio, raw: Map<String, dynamic>.from(row));
        await _loadStoredPaymentMethods(comercio.id);
      }
    } catch (_) {
      // Keep defaults when loading fails.
    } finally {
      if (mounted) {
        setState(() => _loadingExisting = false);
      }
      final comercioId = (_editingComercioId ?? '').trim();
      if (comercioId.isNotEmpty && !_isStandaloneSettings) {
        unawaited(_refreshMenuCatalogCount(comercioId));
      }
      if (_needsSectorOptions) {
        unawaited(_checkSlugAvailability(_slugController.text));
      }
      final logoPath = _selectedLogo?.path ?? '';
      if (_step == _SetupStep.style &&
          _shouldGeneratePaletteForLogo(logoPath) &&
          !_paletteManuallyEdited) {
        unawaited(_refreshSmartStyleSuggestions());
      }
      if (_needsCheckoutServices &&
          _step.index >= _SetupStep.checkout.index &&
          !_isExchangeRateConfigured()) {
        unawaited(_suggestExchangeRate());
      }
      if (_needsCheckoutServices && _step.index >= _SetupStep.checkout.index) {
        unawaited(_loadMarketRates(applyToCurrentAutoRate: true));
      }
      if (_needsCheckoutServices) unawaited(_loadProviderStatuses());
    }
  }

  void _forceExchangeRateCursorAtEnd() {
    final textLength = _exchangeRateController.text.length;
    final selection = _exchangeRateController.selection;
    if (selection.baseOffset == textLength &&
        selection.extentOffset == textLength) {
      return;
    }

    _exchangeRateController.value = _exchangeRateController.value.copyWith(
      selection: TextSelection.collapsed(offset: textLength),
      composing: TextRange.empty,
    );
  }

  void _subscribeToMarketRatesRealtime() {
    final client = Supabase.instance.client;
    if (_marketRatesChannel != null) {
      unawaited(client.removeChannel(_marketRatesChannel!));
      _marketRatesChannel = null;
    }

    final channel = client
        .channel('public:global_market_rates:business_setup')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'global_market_rates',
          callback: (_) {
            unawaited(_loadMarketRates(applyToCurrentAutoRate: true));
          },
        )
        .subscribe();

    _marketRatesChannel = channel;
  }

  void _subscribeToProviderStatusRealtime() {
    final client = Supabase.instance.client;
    if (_providerStatusChannel != null) {
      unawaited(client.removeChannel(_providerStatusChannel!));
      _providerStatusChannel = null;
    }

    final channel = client
        .channel('public:market_rate_provider_status:business_setup')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'market_rate_provider_status',
          callback: (_) {
            unawaited(_loadProviderStatuses());
          },
        )
        .subscribe();

    _providerStatusChannel = channel;
  }

  void _scheduleDraftRecoveredHintHide() {
    _draftRecoveredHintTimer?.cancel();
    _draftRecoveredHintTimer = Timer(const Duration(seconds: 4), () {
      if (!mounted || !_showDraftRecoveredHint) {
        return;
      }
      setState(() => _showDraftRecoveredHint = false);
    });
  }

  void _refreshLiveRateState() {
    if (!mounted || _loadingExisting) {
      return;
    }
    unawaited(_loadMarketRates(applyToCurrentAutoRate: true));
    unawaited(_loadProviderStatuses());
  }

  void _applyComercioSeed(ComercioModel comercio, {Map<String, dynamic>? raw}) {
    _editingComercioId = comercio.id.trim().isEmpty ? null : comercio.id.trim();
    _nameController.text = comercio.nombre.trim();
    _slugController.text = (comercio.slug ?? '').trim();
    _slugManuallyEdited = _slugController.text.trim().isNotEmpty;
    _selectedLogoUrl = (raw?['logo_url']?.toString() ?? comercio.logoUrl ?? '')
        .trim();

    final category = (raw?['categoria']?.toString().trim() ?? '');
    if (category.isNotEmpty) {
      _selectedCategory = category;
    }

    final seedWhatsapp = (raw?['whatsapp']?.toString() ?? '').trim();
    final seedPhone = (raw?['telefono']?.toString() ?? '').trim();
    final parsedPhone = _parsePhoneValue(
      seedWhatsapp.isNotEmpty ? seedWhatsapp : seedPhone,
      fallbackIso: 'VE',
    );
    _selectedPhoneCountryIso = parsedPhone.countryIso;
    _whatsappController.text = parsedPhone.nationalNumber;
    final seedBranding = _toStringDynamicMap(raw?['branding_ia']);
    final seedBusinessConfig = _toStringDynamicMap(
      seedBranding['config_negocio'],
    );
    // Explicit saved values win; missing keys keep the new-registration defaults.
    if (seedBusinessConfig.containsKey('order_management_mode')) {
      _orderManagementMode =
          seedBusinessConfig['order_management_mode'] == 'whatsapp_manual'
          ? 'whatsapp_manual'
          : 'platform';
    } else {
      _orderManagementMode = 'whatsapp_manual';
    }
    if (seedBusinessConfig.containsKey('whatsapp_order_format')) {
      _whatsappOrderFormat =
          seedBusinessConfig['whatsapp_order_format'] == 'detailed'
          ? 'detailed'
          : 'summary';
    } else if (_orderManagementMode == 'whatsapp_manual') {
      _whatsappOrderFormat = 'detailed';
    } else {
      _whatsappOrderFormat = 'summary';
    }
    final seedSocialLinks = _toStringDynamicMap(
      seedBusinessConfig['social_links'],
    );
    _instagramController.text =
        seedSocialLinks['instagram']?.toString().trim() ?? '';
    _facebookController.text =
        seedSocialLinks['facebook']?.toString().trim() ?? '';
    _youtubeController.text =
        seedSocialLinks['youtube']?.toString().trim() ?? '';
    _tiktokController.text = seedSocialLinks['tiktok']?.toString().trim() ?? '';
    final seedAddress = (raw?['direccion']?.toString() ?? '').trim();
    _isVirtualBusiness = raw?['negocio_virtual'] == true;
    _operatingStateSlugs
      ..clear()
      ..addAll(sanitizeVenezuelaStateSlugs(raw?['estados_operacion'] as List?));
    if (_isVirtualBusiness) {
      _addressController.clear();
      _locationNoteController.clear();
      _businessLatitude = null;
      _businessLongitude = null;
    } else {
      _addressController.text = _extractAddressLine(seedAddress);
      _locationNoteController.text = _extractAddressNote(seedAddress);
      _businessLatitude = _toDoubleOrNull(
        raw?['latitud'] ?? raw?['direccion_lat'] ?? raw?['latitude'],
      );
      _businessLongitude = _toDoubleOrNull(
        raw?['longitud'] ?? raw?['direccion_lng'] ?? raw?['longitude'],
      );
    }
    _allowDelivery = raw?['permite_delivery'] == true;
    _receiveOrdersOnWhatsapp = raw?['recibe_pedidos_whatsapp'] == true;
    final seedHome = KioskHomeConfig.fromConfigNegocio(seedBusinessConfig);
    _catalogModeEnabled = seedHome.catalogo;
    _showPaymentMethodsOnHome = seedHome.catalogo
        ? seedHome.verMetodosPago
        : true;
    if (_whatsappE164.isEmpty) {
      _catalogModeEnabled = true;
      if (!seedHome.catalogo) {
        _showPaymentMethodsOnHome = true;
      }
    }
    _showOnPublicDirectory =
        _publicDirectoryUiEnabled &&
        (raw?['mostrar_en_directorio_publico'] is bool
            ? raw!['mostrar_en_directorio_publico'] as bool
            : true);
    _directoryPromoted =
        seedBusinessConfig['destacado_directorio'] == true ||
        seedBusinessConfig['promovido'] == true;

    final layout = (raw?['menu_layout']?.toString().trim() ?? '');
    if (_layouts.any((item) => item.id == layout)) {
      _selectedLayoutId = layout;
    }

    final paletteId =
        (raw?['menu_palette']?.toString().trim() ?? comercio.menuPalette ?? '');
    if (paletteId.isNotEmpty) {
      _selectedPaletteId = paletteId;
    }

    final branding = _toStringDynamicMap(raw?['branding_ia']);
    _seedBrandingIa = Map<String, dynamic>.from(branding);
    final customColors = _toStringDynamicMap(
      branding['colores_personalizados'],
    );
    final brandingPrimary = _tryParseHexColor(
      branding['color_principal']?.toString() ?? '',
    );
    final brandingAccent = _tryParseHexColor(
      branding['color_secundario']?.toString() ?? '',
    );
    final brandingSurface = _tryParseHexColor(
      customColors['background']?.toString() ??
          customColors['card_surface']?.toString() ??
          '',
    );
    final brandingText = _tryParseHexColor(
      customColors['text_on_primary']?.toString() ?? '',
    );
    final legacyPrimary = _tryParseHexColor(
      raw?['color_principal']?.toString() ?? '',
    );

    final palettePrimary = _toIntOrNull(
      raw?['menu_palette_primary'] ?? comercio.menuPalettePrimaryArgb,
    );
    final paletteAccent = _toIntOrNull(
      raw?['menu_palette_accent'] ?? comercio.menuPaletteAccentArgb,
    );
    final paletteSurface = _toIntOrNull(
      raw?['menu_palette_surface'] ?? comercio.menuPaletteSurfaceArgb,
    );
    final paletteText = _toIntOrNull(
      raw?['menu_palette_text'] ?? comercio.menuPaletteTextArgb,
    );
    if (brandingPrimary != null &&
        brandingSurface != null &&
        brandingText != null) {
      _paletteSuggestion = _PaletteOption(
        id: _selectedPaletteId,
        name: _selectedPaletteId == 'custom'
            ? 'Paleta personalizada'
            : 'Guardada',
        primary: brandingPrimary,
        accent: brandingAccent ?? brandingPrimary,
        surface: brandingSurface,
        text: brandingText,
      );
      if (_selectedPaletteId == 'custom') {
        _paletteManuallyEdited = true;
      }
    } else if (palettePrimary != null &&
        paletteSurface != null &&
        paletteText != null) {
      _paletteSuggestion = _PaletteOption(
        id: _selectedPaletteId,
        name: 'Guardada',
        primary: _colorFromPaletteInt(palettePrimary),
        accent: _colorFromPaletteInt(paletteAccent ?? palettePrimary),
        surface: _colorFromPaletteInt(paletteSurface),
        text: _colorFromPaletteInt(paletteText),
      );
    } else if (brandingPrimary != null || legacyPrimary != null) {
      final resolvedPrimary = brandingPrimary ?? legacyPrimary!;
      final resolvedSurface =
          brandingSurface ??
          (HSLColor.fromColor(resolvedPrimary).lightness > 0.58
              ? const Color(0xFF1B1238)
              : const Color(0xFFF8F5FF));
      final resolvedText =
          brandingText ??
          (ThemeData.estimateBrightnessForColor(resolvedSurface) ==
                  Brightness.dark
              ? const Color(0xFFF8F5FF)
              : const Color(0xFF1D1733));

      _paletteSuggestion = _PaletteOption(
        id: _selectedPaletteId.isEmpty ? 'stored-branding' : _selectedPaletteId,
        name: 'Guardada',
        primary: resolvedPrimary,
        accent:
            brandingAccent ??
            _resolveAccentColor(
              primary: resolvedPrimary,
              candidates: <Color>[resolvedPrimary],
            ),
        surface: resolvedSurface,
        text: resolvedText,
      );
      _logoDetectedColors = <Color>[
        _paletteSuggestion.primary,
        _paletteSuggestion.accent,
        _paletteSuggestion.surface,
        _paletteSuggestion.text,
      ];
    }

    final headingFont = (raw?['menu_font']?.toString() ?? '').trim();
    if (headingFont.isNotEmpty) {
      _selectedHeadingFont = headingFont;
    }

    _menuThemeMode = _normalizeMenuThemeMode(
      raw?['menu_theme_mode'] ?? comercio.menuThemeMode,
    );

    final footer = (raw?['menu_footer']?.toString() ?? '').trim();
    if (_footers.contains(footer)) {
      _selectedFooter = footer;
    }

    final currency = (raw?['moneda']?.toString().trim().toUpperCase() ?? '');
    if (_currencies.contains(currency)) {
      _selectedCurrencies
        ..clear()
        ..add(currency);
      _activeCheckoutCurrency = currency;
      _primaryCheckoutCurrency = currency;
      _ensureCurrencyConfig(currency);
    }

    final rate = _parseExchangeRate(raw?['tasa_cambio_pesos']);
    final dynamicRate = _parseExchangeRate(raw?['exchange_rate_value']);
    final effectiveRate = dynamicRate > 0 ? dynamicRate : rate;
    if (effectiveRate > 0) {
      _exchangeRateByCurrency[_activeCheckoutCurrency] =
          _persistExchangeRateValue(effectiveRate);
      _loadActiveCurrencyIntoController();
      _lastSuggestedRateCurrency = _activeCheckoutCurrency;
    }

    final mode =
        (raw?['exchange_rate_mode']?.toString().trim().toLowerCase() ?? '');
    if (mode == _exchangeModeAuto || mode == _exchangeModeManual) {
      _exchangeRateMode = mode;
      _exchangeRateModeByCurrency[_activeCheckoutCurrency] = mode;
    }
    final source =
        (raw?['exchange_rate_source']?.toString().trim().toLowerCase() ?? '');
    if (source == _exchangeSourceP2pBinance ||
        source == _exchangeSourceGoogle ||
        _isBcvSource(source)) {
      _exchangeRateSource = _canonicalExchangeSource(source);
      _exchangeRateSourceByCurrency[_activeCheckoutCurrency] =
          _exchangeRateSource;
    }

    if (dynamicRate > 0) {
      _marketRates[_exchangeRateSource] = dynamicRate;
    }

    _hydrateExchangeAdjustments(seedBusinessConfig);
    _hydrateCheckoutExchangeConfig(seedBusinessConfig);
    // Reload after per-currency rates are hydrated so COP→USD inverse
    // display sees the full-precision value (not a stale/empty controller).
    _loadActiveCurrencyIntoController();
  }

  /// Restores per-currency rates/modes/sources saved in config_negocio.
  void _hydrateCheckoutExchangeConfig(Map<String, dynamic> configNegocio) {
    final rawCheckout = configNegocio['checkout_currencies'];
    final checkoutCurrencies = (rawCheckout is List ? rawCheckout : const [])
        .map((item) => item.toString().trim().toUpperCase())
        .where(_currencies.contains)
        .toList();
    if (checkoutCurrencies.isNotEmpty) {
      _selectedCurrencies
        ..clear()
        ..addAll(checkoutCurrencies);
      if (!_selectedCurrencies.contains(_primaryCheckoutCurrency) &&
          _primaryCheckoutCurrency.trim().isNotEmpty) {
        _selectedCurrencies.add(_primaryCheckoutCurrency);
      }
      if (!_selectedCurrencies.contains(_activeCheckoutCurrency)) {
        _activeCheckoutCurrency = _selectedCurrencies.contains(
              _primaryCheckoutCurrency,
            )
            ? _primaryCheckoutCurrency
            : _selectedCurrencies.first;
      }
    }

    final rawRates = _toStringDynamicMap(configNegocio['exchange_rates']);
    for (final entry in rawRates.entries) {
      final code = entry.key.trim().toUpperCase();
      if (!_currencies.contains(code) || code == _baseCurrency) {
        continue;
      }
      final rate = _parseExchangeRate(entry.value);
      if (rate > 0) {
        final stored = _persistExchangeRateValue(rate);
        _exchangeRateByCurrency[code] = stored;
        // Seed restore-point for Manual↔Auto toggles this session.
        _stashedManualExchangeRateByCurrency.putIfAbsent(code, () => stored);
      }
    }

    final rawModes = _toStringDynamicMap(configNegocio['exchange_rate_modes']);
    for (final entry in rawModes.entries) {
      final code = entry.key.trim().toUpperCase();
      final mode = entry.value.toString().trim().toLowerCase();
      if (!_currencies.contains(code)) {
        continue;
      }
      if (mode == _exchangeModeAuto || mode == _exchangeModeManual) {
        _exchangeRateModeByCurrency[code] = mode;
      }
    }

    final rawSources = _toStringDynamicMap(
      configNegocio['exchange_rate_sources'],
    );
    for (final entry in rawSources.entries) {
      final code = entry.key.trim().toUpperCase();
      final source = entry.value.toString().trim().toLowerCase();
      if (!_currencies.contains(code)) {
        continue;
      }
      if (source == _exchangeSourceP2pBinance ||
          source == _exchangeSourceGoogle ||
          _isBcvSource(source)) {
        _exchangeRateSourceByCurrency[code] = _canonicalExchangeSource(source);
      }
    }
  }

  /// Restores saved adjustments (and the auto mode/source they depend on).
  /// Legacy businesses have no `exchange_rate_adjustments` key: nothing changes.
  void _hydrateExchangeAdjustments(Map<String, dynamic> configNegocio) {
    final rawAdjustments = _toStringDynamicMap(
      configNegocio['exchange_rate_adjustments'],
    );
    if (rawAdjustments.isEmpty) {
      return;
    }
    final rawModes = _toStringDynamicMap(configNegocio['exchange_rate_modes']);
    final rawSources = _toStringDynamicMap(
      configNegocio['exchange_rate_sources'],
    );
    for (final entry in rawAdjustments.entries) {
      final code = entry.key.trim().toUpperCase();
      final adjustment = ExchangeRateAdjustment.fromMap(entry.value);
      if (adjustment == null || !_currencies.contains(code)) {
        continue;
      }
      _adjustmentByCurrency[code] = adjustment;
      if (!adjustment.enabled) {
        continue;
      }
      _exchangeRateModeByCurrency[code] = _exchangeModeAuto;
      final source = (rawSources[code]?.toString() ?? '').trim().toLowerCase();
      if (_isKnownExchangeSource(source)) {
        _exchangeRateSourceByCurrency[code] = _canonicalExchangeSource(source);
      }
      if ((rawModes[code]?.toString() ?? '').trim().toLowerCase() ==
          _exchangeModeManual) {
        _exchangeRateModeByCurrency[code] = _exchangeModeManual;
      }
    }
  }

  String get _currentCurrency {
    if (_selectedCurrencies.contains(_activeCheckoutCurrency)) {
      return _activeCheckoutCurrency;
    }
    return _selectedCurrencies.isNotEmpty ? _selectedCurrencies.first : 'USD';
  }

  /// Currency selected in the payment-methods tab bar (includes primary).
  String get _paymentCurrency {
    if (_selectedCurrencies.contains(_activePaymentCurrency)) {
      return _activePaymentCurrency;
    }
    if (_selectedCurrencies.contains(_baseCurrency)) {
      return _baseCurrency;
    }
    return _selectedCurrencies.isNotEmpty ? _selectedCurrencies.first : 'USD';
  }

  String get _baseCurrency {
    if (_selectedCurrencies.contains(_primaryCheckoutCurrency)) {
      return _primaryCheckoutCurrency;
    }
    return _selectedCurrencies.isNotEmpty ? _selectedCurrencies.first : 'USD';
  }

  bool get _hasPrimaryCurrencySelected {
    return _currencies.contains(_primaryCheckoutCurrency);
  }

  bool _requiresExchangeRateForCurrency(String currency) {
    return currency != _baseCurrency;
  }

  bool _isTrackedVesPair({
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    final direct =
        quoteCurrency == 'VES' &&
        (baseCurrency == 'USD' ||
            baseCurrency == 'EUR' ||
            baseCurrency == 'COP');
    final reverse =
        baseCurrency == 'VES' &&
        (quoteCurrency == 'USD' ||
            quoteCurrency == 'EUR' ||
            quoteCurrency == 'COP');
    return direct || reverse;
  }

  bool _isBcvSource(String source) {
    final normalized = source.trim().toLowerCase();
    return normalized == _exchangeSourceBcv ||
        normalized == _exchangeSourceBcvEur ||
        normalized == _exchangeSourceBcvUsd;
  }

  String _canonicalExchangeSource(String source) {
    final normalized = source.trim().toLowerCase();
    if (normalized == _exchangeSourceBcvEur) {
      return _exchangeSourceBcvEur;
    }
    if (normalized == _exchangeSourceBcv ||
        normalized == _exchangeSourceBcvUsd) {
      return _exchangeSourceBcvUsd;
    }
    return normalized;
  }

  bool _isKnownExchangeSource(String source) {
    final canonical = _canonicalExchangeSource(source);
    return canonical == _exchangeSourceBcvEur ||
        canonical == _exchangeSourceBcvUsd ||
        canonical == _exchangeSourceP2pBinance ||
        canonical == _exchangeSourceGoogle;
  }

  double _bcvVesRate(String source) {
    final canonical = _canonicalExchangeSource(source);
    if (canonical == _exchangeSourceBcvEur) {
      return _marketRates[_exchangeSourceBcvEur] ?? 0;
    }
    return _marketRates[_exchangeSourceBcvUsd] ??
        _marketRates[_exchangeSourceBcv] ??
        0;
  }

  bool _canUseBcvSourceForPair({
    required String quoteCurrency,
    String? baseCurrency,
  }) {
    final base = baseCurrency ?? _baseCurrency;
    return _isTrackedVesPair(baseCurrency: base, quoteCurrency: quoteCurrency);
  }

  bool _canUseP2pSourceForPair({
    required String quoteCurrency,
    String? baseCurrency,
  }) {
    final base = baseCurrency ?? _baseCurrency;
    return _isTrackedVesPair(baseCurrency: base, quoteCurrency: quoteCurrency);
  }

  bool _isBcvPairAvailable(String quoteCurrency) {
    return _canUseBcvSourceForPair(quoteCurrency: quoteCurrency) &&
        (_bcvVesRate(_exchangeSourceBcvEur) > 0 ||
            _bcvVesRate(_exchangeSourceBcvUsd) > 0);
  }

  bool _isP2pPairAvailable(String quoteCurrency) {
    return _canUseP2pSourceForPair(quoteCurrency: quoteCurrency) &&
        _canDeriveExchangeRateFromSource(
          _exchangeSourceP2pBinance,
          quoteCurrency: quoteCurrency,
        );
  }

  bool _isGooglePairAvailable(String quoteCurrency) {
    final base = _baseCurrency;
    if (quoteCurrency == base || _isBcvPairAvailable(quoteCurrency)) {
      return false;
    }
    return _googleRateForPair(base, quoteCurrency) > 0;
  }

  List<String> _availableAutoSourcesForCurrency(String quoteCurrency) {
    final sources = <String>[];
    if (_isBcvPairAvailable(quoteCurrency)) {
      sources.add(_exchangeSourceBcvEur);
      sources.add(_exchangeSourceBcvUsd);
    }
    if (_isP2pPairAvailable(quoteCurrency)) {
      sources.add(_exchangeSourceP2pBinance);
    }
    if (_isGooglePairAvailable(quoteCurrency)) {
      sources.add(_exchangeSourceGoogle);
    }
    return sources;
  }

  bool _hasAutoSourcesForCurrency(String quoteCurrency) {
    return _availableAutoSourcesForCurrency(quoteCurrency).isNotEmpty;
  }

  void _syncExchangeConfigForCurrency(String currency) {
    _exchangeRateModeByCurrency[currency] = _exchangeRateMode;
    _exchangeRateSourceByCurrency[currency] = _exchangeRateSource;
  }

  void _loadExchangeConfigForCurrency(String currency) {
    final available = _availableAutoSourcesForCurrency(currency);
    final savedMode = _exchangeRateModeByCurrency[currency];
    final savedSource = _exchangeRateSourceByCurrency[currency];
    final canonicalSaved = savedSource == null
        ? null
        : _canonicalExchangeSource(savedSource);

    _exchangeRateMode =
        (savedMode == _exchangeModeAuto || savedMode == _exchangeModeManual)
        ? savedMode!
        : (_requiresExchangeRateForCurrency(currency) && available.isNotEmpty
              ? _exchangeModeAuto
              : _exchangeModeManual);

    if (canonicalSaved != null && available.contains(canonicalSaved)) {
      _exchangeRateSource = canonicalSaved;
      return;
    }

    if (available.isNotEmpty) {
      _exchangeRateSource = available.first;
      return;
    }

    _exchangeRateSource = _exchangeSourceBcvEur;
  }

  void _enforceExchangeRulesForCurrency(String currency) {
    if (!_requiresExchangeRateForCurrency(currency)) {
      _exchangeRateMode = _exchangeModeManual;
      _exchangeRateByCurrency[currency] = '1';
      return;
    }

    final available = _availableAutoSourcesForCurrency(currency);
    if (available.isEmpty && _exchangeRateMode == _exchangeModeAuto) {
      _exchangeRateMode = _exchangeModeManual;
    }
    if (available.isNotEmpty && !available.contains(_exchangeRateSource)) {
      _exchangeRateSource = available.first;
    }
  }

  void _ensureCurrencyConfig(String currency) {
    _selectedPaymentsByCurrency.putIfAbsent(
      currency,
      () => <String>{'Efectivo'},
    );
    final drafts = _paymentMethodDraftsByCurrency.putIfAbsent(
      currency,
      () => <String, _PaymentMethodDraft>{},
    );
    for (final method in _selectedPaymentsByCurrency[currency]!) {
      drafts.putIfAbsent(
        method,
        () => method == 'Efectivo'
            ? const _PaymentMethodDraft(
                method: 'Efectivo',
                extraDetails: _defaultCashNote,
              )
            : _PaymentMethodDraft(method: method),
      );
    }

    if (!_requiresExchangeRateForCurrency(currency) &&
        (_exchangeRateByCurrency[currency]?.trim().isEmpty ?? true)) {
      _exchangeRateByCurrency[currency] = '1';
    }

    if (_requiresExchangeRateForCurrency(currency)) {
      final availableSources = _availableAutoSourcesForCurrency(currency);
      final savedMode = _exchangeRateModeByCurrency[currency];
      if (savedMode != _exchangeModeAuto && savedMode != _exchangeModeManual) {
        _exchangeRateModeByCurrency[currency] = availableSources.isNotEmpty
            ? _exchangeModeAuto
            : _exchangeModeManual;
      }

      final savedSource = _exchangeRateSourceByCurrency[currency];
      if (availableSources.isNotEmpty &&
          (savedSource == null || !availableSources.contains(savedSource))) {
        _exchangeRateSourceByCurrency[currency] = availableSources.first;
      }
    }
  }

  void _ensurePaymentDraftsForSelection(String currency) {
    _ensureCurrencyConfig(currency);
    final selected = _selectedPaymentsByCurrency[currency] ?? <String>{};
    final drafts =
        _paymentMethodDraftsByCurrency[currency] ??
        <String, _PaymentMethodDraft>{};
    for (final method in selected) {
      drafts.putIfAbsent(
        method,
        () => method == 'Efectivo'
            ? const _PaymentMethodDraft(
                method: 'Efectivo',
                extraDetails: _defaultCashNote,
              )
            : _PaymentMethodDraft(method: method),
      );
    }
    _paymentMethodDraftsByCurrency[currency] = drafts;
  }

  Set<String> _selectedPaymentsForCurrency(String currency) {
    _ensureCurrencyConfig(currency);
    return _selectedPaymentsByCurrency[currency]!;
  }

  Map<String, _PaymentMethodDraft> _paymentDraftsForCurrency(String currency) {
    _ensureCurrencyConfig(currency);
    return _paymentMethodDraftsByCurrency[currency]!;
  }

  void _syncActiveCurrencyDataFromController() {
    final currency = _currentCurrency;
    final text = _exchangeRateController.text.trim();
    if (!_requiresExchangeRateForCurrency(currency)) {
      _exchangeRateByCurrency[currency] = '1';
    } else {
      final canonical = _canonicalRateTextFromInput(
        text,
        baseCurrency: _baseCurrency,
        quoteCurrency: currency,
      );
      _exchangeRateByCurrency[currency] = canonical;
      if (_parseExchangeRate(canonical) > 0) {
        _stashedManualExchangeRateByCurrency[currency] = canonical;
      }
    }
    _syncExchangeConfigForCurrency(currency);
  }

  void _loadActiveCurrencyIntoController() {
    final currency = _currentCurrency;
    _loadExchangeConfigForCurrency(currency);
    _enforceExchangeRulesForCurrency(currency);
    _syncExchangeConfigForCurrency(currency);
    _ensureCurrencyConfig(currency);
    final stored = _requiresExchangeRateForCurrency(currency)
        ? (_exchangeRateByCurrency[currency] ?? '')
        : '1';
    final value = _requiresExchangeRateForCurrency(currency)
        ? _inputTextFromCanonicalRate(
            stored,
            baseCurrency: _baseCurrency,
            quoteCurrency: currency,
          )
        : '1';
    _exchangeRateController.value = TextEditingValue(
      text: value,
      selection: TextSelection.collapsed(offset: value.length),
    );
    _syncAdjustmentController(currency);
  }

  Future<void> _hydrateEditingComercioId(String userId) async {
    try {
      final row = await Supabase.instance.client
          .from('comercios')
          .select('id')
          .eq('owner_id', userId)
          .limit(1)
          .maybeSingle();
      final id = row?['id']?.toString().trim() ?? '';
      if (id.isNotEmpty) {
        _editingComercioId = id;
      }
    } catch (_) {
      // Keep existing value if fetching fails.
    }
  }

  Future<void> _loadStoredPaymentMethods(String comercioId) async {
    try {
      final rows = await Supabase.instance.client
          .from('metodos_pago')
          .select('*')
          .eq('comercio_id', comercioId);

      final mappedByCurrency = <String, Map<String, _PaymentMethodDraft>>{};
      final selectedByCurrency = <String, Set<String>>{};
      for (final row in rows as List<dynamic>) {
        final map = Map<String, dynamic>.from(row as Map);
        final rawType = map['tipo']?.toString().trim().toLowerCase() ?? '';
        final typeParts = rawType.split('__');
        String? currencyCode;
        for (final part in typeParts) {
          if (RegExp(r'^[a-z]{3}$').hasMatch(part)) {
            currencyCode = part.toUpperCase();
            break;
          }
        }
        final currency = currencyCode ?? _currentCurrency;
        if (!_currencies.contains(currency)) {
          continue;
        }
        var method =
            (map['nombre']?.toString().trim() ??
                    map['tipo']?.toString().trim().replaceAll('_', ' ') ??
                    '')
                .trim();
        final normalizedMethod = method.toLowerCase();
        if (rawType.startsWith('transferencia__') ||
            normalizedMethod == 'transferencia' ||
            normalizedMethod.startsWith('pago digital:') ||
            normalizedMethod == 'pago digital') {
          method = 'Transferencia';
        }
        if (rawType.startsWith('cashea__') || normalizedMethod == 'cashea') {
          method = 'Cashea';
        }
        if (method.isEmpty) {
          continue;
        }
        selectedByCurrency.putIfAbsent(currency, () => <String>{}).add(method);

        final target = mappedByCurrency.putIfAbsent(
          currency,
          () => <String, _PaymentMethodDraft>{},
        );

        if (method == 'Transferencia') {
          final current =
              target['Transferencia'] ??
              _PaymentMethodDraft(method: 'Transferencia');
          final detailsValue = map['detalles'];
          final detailsRaw = detailsValue is String
              ? detailsValue.trim()
              : '';
          _TransferAccountDraft? account;
          try {
            final parsedMap = _paymentDetallesAsMap(detailsValue);
            if (parsedMap != null) {
              account = _TransferAccountDraft.fromMap(parsedMap);
            }
          } catch (_) {
            account = null;
          }

          account ??= _TransferAccountDraft.fromLegacyColumns(
            name: map['nombre']?.toString().trim() ?? '',
            bank: map['banco']?.toString() ?? '',
            owner: map['titular']?.toString() ?? '',
            documentId: map['cedula']?.toString() ?? '',
            number: map['numero']?.toString() ?? '',
            alias: map['alias']?.toString() ?? '',
            description: map['descripcion']?.toString() ?? '',
            notes: detailsRaw,
          );

          final mergedAccounts = <_TransferAccountDraft>[
            ...current.transferAccounts,
            account,
          ];
          target['Transferencia'] = current.copyWith(
            transferAccounts: mergedAccounts,
          );
        } else if (method == 'Cashea') {
          final detailsValue = map['detalles'];
          var minAmount = _defaultCasheaMinAmount;
          try {
            final parsedMap = _paymentDetallesAsMap(detailsValue);
            final rawMin = parsedMap?['min_amount'] ?? parsedMap?['minAmount'];
            final parsedMin = rawMin is num
                ? rawMin.toDouble()
                : double.tryParse('${rawMin ?? ''}');
            if (parsedMin != null && parsedMin > 0) {
              minAmount = parsedMin;
            }
          } catch (_) {}
          target[method] = _PaymentMethodDraft(
            method: method,
            description: map['descripcion']?.toString() ?? '',
            casheaMinAmount: minAmount,
          );
        } else {
          final detailsValue = map['detalles'];
          target[method] = _PaymentMethodDraft(
            method: method,
            description: map['descripcion']?.toString() ?? '',
            extraDetails: detailsValue is String
                ? detailsValue
                : (detailsValue?.toString() ?? ''),
          );
        }
      }

      if (selectedByCurrency.isEmpty) {
        return;
      }

      final previousPrimary = _primaryCheckoutCurrency.trim().toUpperCase();

      _selectedCurrencies
        ..clear()
        ..addAll(selectedByCurrency.keys);
      if (_selectedCurrencies.isEmpty) {
        _selectedCurrencies.add('USD');
      }
      if (!_selectedCurrencies.contains(_activeCheckoutCurrency)) {
        _activeCheckoutCurrency = _selectedCurrencies.contains(previousPrimary)
            ? previousPrimary
            : _selectedCurrencies.first;
      }
      // Keep the menu's primary currency when it is still available. Overwriting
      // it with the active editor tab broke COP businesses after loading
      // multi-currency payment rows.
      if (_currencies.contains(previousPrimary) &&
          _selectedCurrencies.contains(previousPrimary)) {
        _primaryCheckoutCurrency = previousPrimary;
      } else if (!_selectedCurrencies.contains(_primaryCheckoutCurrency) ||
          _primaryCheckoutCurrency.trim().isEmpty) {
        _primaryCheckoutCurrency = _selectedCurrencies.contains('COP')
            ? 'COP'
            : _selectedCurrencies.first;
      }

      _selectedPaymentsByCurrency
        ..clear()
        ..addEntries(
          selectedByCurrency.entries.map(
            (entry) {
              final methods = entry.value.where(_paymentMethods.contains).toSet();
              return MapEntry(
                entry.key,
                methods.isEmpty ? <String>{'Efectivo'} : methods,
              );
            },
          ),
        );

      _paymentMethodDraftsByCurrency
        ..clear()
        ..addAll(mappedByCurrency);

      for (final currency in _selectedCurrencies) {
        _ensurePaymentDraftsForSelection(currency);
      }
      _loadActiveCurrencyIntoController();
    } catch (_) {
      // Keep local defaults if loading fails.
    }
  }

  Map<String, dynamic>? _paymentDetallesAsMap(dynamic raw) {
    if (raw == null) {
      return null;
    }
    if (raw is Map) {
      return Map<String, dynamic>.from(raw);
    }
    final text = raw.toString().trim();
    if (text.isEmpty || !text.startsWith('{')) {
      return null;
    }
    try {
      final parsed = jsonDecode(text);
      if (parsed is Map) {
        return Map<String, dynamic>.from(parsed);
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  String _draftKeyFor(String userId) => '$_draftKeyPrefix:$userId';

  Future<bool> _restoreDraft(String userId) async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_draftKeyFor(userId));
    if (raw == null || raw.trim().isEmpty) {
      return false;
    }

    try {
      final map = jsonDecode(raw) as Map<String, dynamic>;

      final stepIndex = map['step'] as int?;
      if (stepIndex != null &&
          stepIndex >= 0 &&
          stepIndex < _SetupStep.values.length) {
        _step = _SetupStep.values[stepIndex];
        _ensureCurrentStepInFlow();
      }

      _nameController.text = (map['name'] as String? ?? '').trim();
      _slugController.text = (map['slug'] as String? ?? '').trim();
      _slugManuallyEdited =
          map['slugManuallyEdited'] as bool? ??
          _slugController.text.trim().isNotEmpty;

      final category = (map['category'] as String? ?? '').trim();
      if (category.isNotEmpty) {
        _selectedCategory = category;
      }

      final currency = (map['currency'] as String? ?? '').trim();
      final currencies = (map['currencies'] as List<dynamic>? ?? <dynamic>[])
          .map((item) => item.toString().trim().toUpperCase())
          .where(_currencies.contains)
          .toSet();
      if (currencies.isNotEmpty) {
        _selectedCurrencies
          ..clear()
          ..addAll(currencies);
      } else if (_currencies.contains(currency)) {
        _selectedCurrencies
          ..clear()
          ..add(currency);
      }
      if (_selectedCurrencies.isEmpty) {
        _selectedCurrencies.add('USD');
      }
      final activeCurrency = (map['activeCurrency'] as String? ?? '')
          .trim()
          .toUpperCase();
      final primaryCurrency = (map['primaryCurrency'] as String? ?? '')
          .trim()
          .toUpperCase();
      _activeCheckoutCurrency = _selectedCurrencies.contains(activeCurrency)
          ? activeCurrency
          : _selectedCurrencies.first;
      final paymentCurrency = (map['activePaymentCurrency'] as String? ?? '')
          .trim()
          .toUpperCase();
      _activePaymentCurrency = _selectedCurrencies.contains(paymentCurrency)
          ? paymentCurrency
          : (_selectedCurrencies.contains(primaryCurrency)
                ? primaryCurrency
                : _selectedCurrencies.first);
      _primaryCheckoutCurrency = _selectedCurrencies.contains(primaryCurrency)
          ? primaryCurrency
          : _activeCheckoutCurrency;

      final layout = (map['layout'] as String? ?? '').trim();
      if (_layouts.any((item) => item.id == layout)) {
        _selectedLayoutId = layout;
      }

      final palette = (map['palette'] as String? ?? '').trim();
      if (palette.isNotEmpty) {
        _selectedPaletteId = palette;
      }

      final primary = map['palettePrimary'] as int?;
      final accent = map['paletteAccent'] as int?;
      final surface = map['paletteSurface'] as int?;
      final text = map['paletteText'] as int?;
      if (primary != null && surface != null && text != null) {
        _paletteSuggestion = _PaletteOption(
          id: _selectedPaletteId,
          name: 'Sugerida',
          primary: _colorFromPaletteInt(primary),
          accent: _colorFromPaletteInt(accent ?? primary),
          surface: _colorFromPaletteInt(surface),
          text: _colorFromPaletteInt(text),
        );
      } else {
        final legacy = _legacyPalettes.where((item) => item.id == palette);
        if (legacy.isNotEmpty) {
          _paletteSuggestion = legacy.first;
        }
      }

      final headingFont = (map['headingFont'] as String? ?? '').trim();
      if (headingFont.isNotEmpty) {
        _selectedHeadingFont = headingFont;
      }

      final exchangeRate = _parseExchangeRate(map['exchangeRate']);
      if (exchangeRate > 0) {
        _exchangeRateByCurrency[_activeCheckoutCurrency] =
            _persistExchangeRateValue(exchangeRate);
      }

      final draftMode = (map['exchangeRateMode'] as String? ?? '')
          .trim()
          .toLowerCase();
      if (draftMode == _exchangeModeAuto || draftMode == _exchangeModeManual) {
        _exchangeRateMode = draftMode;
      }
      final draftSource = (map['exchangeRateSource'] as String? ?? '')
          .trim()
          .toLowerCase();
      if (draftSource == _exchangeSourceP2pBinance ||
          draftSource == _exchangeSourceGoogle ||
          _isBcvSource(draftSource)) {
        _exchangeRateSource = _canonicalExchangeSource(draftSource);
      }

      _exchangeRateModeByCurrency.clear();
      final exchangeModes = _toStringDynamicMap(map['exchangeRateModes']);
      if (exchangeModes.isNotEmpty) {
        for (final entry in exchangeModes.entries) {
          final currencyCode = entry.key.trim().toUpperCase();
          final mode = (entry.value?.toString() ?? '').trim().toLowerCase();
          if (!_currencies.contains(currencyCode)) {
            continue;
          }
          if (mode != _exchangeModeAuto && mode != _exchangeModeManual) {
            continue;
          }
          _exchangeRateModeByCurrency[currencyCode] = mode;
        }
      } else {
        _exchangeRateModeByCurrency[_activeCheckoutCurrency] =
            _exchangeRateMode;
      }

      _exchangeRateSourceByCurrency.clear();
      final exchangeSources = _toStringDynamicMap(map['exchangeRateSources']);
      if (exchangeSources.isNotEmpty) {
        for (final entry in exchangeSources.entries) {
          final currencyCode = entry.key.trim().toUpperCase();
          final source = (entry.value?.toString() ?? '').trim().toLowerCase();
          if (!_currencies.contains(currencyCode)) {
            continue;
          }
          if (!_isKnownExchangeSource(source)) {
            continue;
          }
          _exchangeRateSourceByCurrency[currencyCode] =
              _canonicalExchangeSource(source);
        }
      } else {
        _exchangeRateSourceByCurrency[_activeCheckoutCurrency] =
            _exchangeRateSource;
      }

      _adjustmentByCurrency.clear();
      _adjustmentIssueByCurrency.clear();
      final draftAdjustments = _toStringDynamicMap(
        map['exchangeRateAdjustments'],
      );
      for (final entry in draftAdjustments.entries) {
        final currencyCode = entry.key.trim().toUpperCase();
        final adjustment = ExchangeRateAdjustment.fromMap(entry.value);
        if (adjustment == null || !_currencies.contains(currencyCode)) {
          continue;
        }
        _adjustmentByCurrency[currencyCode] = adjustment;
        if (adjustment.enabled && !adjustment.isActive) {
          _adjustmentIssueByCurrency[currencyCode] = '';
        }
      }

      final draftBcv = _parseExchangeRate(map['marketRateBcv']);
      if (draftBcv > 0) {
        _marketRates[_exchangeSourceBcv] = draftBcv;
        _marketRates[_exchangeSourceBcvUsd] = draftBcv;
      }
      final draftBcvEur = _parseExchangeRate(map['marketRateBcvEur']);
      if (draftBcvEur > 0) {
        _marketRates[_exchangeSourceBcvEur] = draftBcvEur;
      }
      final draftP2p = _parseExchangeRate(map['marketRateP2p']);
      if (draftP2p > 0) {
        _marketRates[_exchangeSourceP2pBinance] = draftP2p;
      }
      final draftGoogleUsdCop = _parseExchangeRate(
        map['marketRateGoogleUsdCop'],
      );
      if (draftGoogleUsdCop > 0) {
        _googleAnchorRates['USD/COP'] = draftGoogleUsdCop;
      }
      final draftGoogleUsdEur = _parseExchangeRate(
        map['marketRateGoogleUsdEur'],
      );
      if (draftGoogleUsdEur > 0) {
        _googleAnchorRates['USD/EUR'] = draftGoogleUsdEur;
      }
      final draftGoogleVesUsd = _parseExchangeRate(
        map['marketRateGoogleVesUsd'],
      );
      if (draftGoogleVesUsd > 0) {
        _googleAnchorRates['VES/USD'] = draftGoogleVesUsd;
      }

      final exchangeRates = _toStringDynamicMap(map['exchangeRates']);
      if (exchangeRates.isNotEmpty) {
        for (final entry in exchangeRates.entries) {
          final currencyCode = entry.key.trim().toUpperCase();
          if (!_currencies.contains(currencyCode)) {
            continue;
          }
          _exchangeRateByCurrency[currencyCode] =
              entry.value?.toString().trim() ?? '';
        }
      }

      final stashedManualRates = _toStringDynamicMap(
        map['stashedManualExchangeRates'],
      );
      if (stashedManualRates.isNotEmpty) {
        for (final entry in stashedManualRates.entries) {
          final currencyCode = entry.key.trim().toUpperCase();
          final value = entry.value?.toString().trim() ?? '';
          if (!_currencies.contains(currencyCode) ||
              _parseExchangeRate(value) <= 0) {
            continue;
          }
          _stashedManualExchangeRateByCurrency[currencyCode] = value;
          // Prefer stashed established rate over a draft map that Auto may
          // have overwritten earlier in the session.
          _exchangeRateByCurrency[currencyCode] = value;
        }
      }

      _lastSuggestedRateCurrency =
          (map['lastSuggestedRateCurrency'] as String? ?? '').trim();
      _exchangeRateManuallyEdited =
          map['exchangeRateManuallyEdited'] as bool? ?? false;

      final editingId = (map['editingComercioId'] as String? ?? '').trim();
      if (editingId.isNotEmpty) {
        _editingComercioId = editingId;
      }

      final draftWhatsapp = (map['whatsapp'] as String? ?? '').trim();
      final legacyPhone = (map['phone'] as String? ?? '').trim();
      final draftCountryIso = (map['whatsappCountryIso'] as String? ?? '')
          .trim()
          .toUpperCase();
      final parsedPhone = _parsePhoneValue(
        draftWhatsapp.isNotEmpty ? draftWhatsapp : legacyPhone,
        fallbackIso: draftCountryIso,
      );
      _selectedPhoneCountryIso = parsedPhone.countryIso;
      _whatsappController.text = parsedPhone.nationalNumber;
      _instagramController.text = (map['instagram'] as String? ?? '').trim();
      _facebookController.text = (map['facebook'] as String? ?? '').trim();
      _youtubeController.text = (map['youtube'] as String? ?? '').trim();
      _tiktokController.text = (map['tiktok'] as String? ?? '').trim();
      _addressController.text = (map['address'] as String? ?? '').trim();
      _locationNoteController.text = (map['locationNote'] as String? ?? '')
          .trim();
      _businessLatitude = _toDoubleOrNull(map['businessLatitude']);
      _businessLongitude = _toDoubleOrNull(map['businessLongitude']);
      _allowDelivery = map['allowDelivery'] as bool? ?? false;
      _receiveOrdersOnWhatsapp =
          map['receiveOrdersOnWhatsapp'] as bool? ?? true;
      _catalogModeEnabled = map['catalogModeEnabled'] as bool? ?? false;
      _showPaymentMethodsOnHome =
          map['showPaymentMethodsOnHome'] as bool? ?? true;
      if (_whatsappE164.isEmpty) {
        _catalogModeEnabled = true;
      }
      _isVirtualBusiness = map['isVirtualBusiness'] as bool? ?? false;
      _operatingStateSlugs
        ..clear()
        ..addAll(
          sanitizeVenezuelaStateSlugs(map['operatingStateSlugs'] as List?),
        );
      _showOnPublicDirectory =
          _publicDirectoryUiEnabled &&
          (map['showOnPublicDirectory'] as bool? ?? true);
      _directoryPromoted = map['directoryPromoted'] as bool? ?? false;
      _menuScanCompleted = map['menuScanCompleted'] as bool? ?? false;
      _menuAiSetupMode = (map['menuAiSetupMode'] as String? ?? '').trim();
      _manualMenuSetupSelected =
          map['manualMenuSetupSelected'] as bool? ?? false;
      _menuCatalogCount = (map['menuCatalogCount'] as num?)?.toInt() ?? 0;
      _scanCreatedCategories =
          (map['scanCreatedCategories'] as num?)?.toInt() ?? 0;
      _scanCreatedProducts = (map['scanCreatedProducts'] as num?)?.toInt() ?? 0;
      _scanCatalogName = (map['scanCatalogName'] as String? ?? '').trim();

      if (!_menuScanCompleted) {
        _manualMenuSetupSelected = _menuCatalogCount > 0;
      }

      _lastPaletteLogoPath = (map['lastPaletteLogoPath'] as String? ?? '')
          .trim();
      _lastFontLogoPath = (map['lastFontLogoPath'] as String? ?? '').trim();
      final draftLogoUrl = (map['logoUrl'] as String? ?? '').trim();
      if (draftLogoUrl.isNotEmpty) {
        _selectedLogoUrl = draftLogoUrl;
      }
      _paletteManuallyEdited = map['paletteManuallyEdited'] as bool? ?? false;
      _fontManuallyEdited = map['fontManuallyEdited'] as bool? ?? false;
      _menuThemeMode = _normalizeMenuThemeMode(map['menuThemeMode']);

      final footer = (map['footer'] as String? ?? '').trim();
      if (_footers.contains(footer)) {
        _selectedFooter = footer;
      }

      final payments = (map['payments'] as List<dynamic>? ?? <dynamic>[])
          .map((item) => item.toString())
          .where(_paymentMethods.contains)
          .toSet();
      if (payments.isNotEmpty) {
        _selectedPaymentsByCurrency[_activeCheckoutCurrency] = payments;
      }

      final paymentsByCurrency = _toStringDynamicMap(map['paymentsByCurrency']);
      if (paymentsByCurrency.isNotEmpty) {
        _selectedPaymentsByCurrency.clear();
        for (final entry in paymentsByCurrency.entries) {
          final currencyCode = entry.key.trim().toUpperCase();
          if (!_currencies.contains(currencyCode)) {
            continue;
          }
          final values = (entry.value as List<dynamic>? ?? <dynamic>[])
              .map((item) => item.toString())
              .where(_paymentMethods.contains)
              .toSet();
          if (values.isNotEmpty) {
            _selectedPaymentsByCurrency[currencyCode] = values;
          }
        }
      }

      final paymentDrafts = _toStringDynamicMap(map['paymentDrafts']);
      _paymentMethodDraftsByCurrency.clear();

      final paymentDraftsByCurrency = _toStringDynamicMap(
        map['paymentDraftsByCurrency'],
      );
      if (paymentDraftsByCurrency.isNotEmpty) {
        for (final currencyEntry in paymentDraftsByCurrency.entries) {
          final currencyCode = currencyEntry.key.trim().toUpperCase();
          if (!_currencies.contains(currencyCode)) {
            continue;
          }
          final draftMap = _toStringDynamicMap(currencyEntry.value);
          _paymentMethodDraftsByCurrency[currencyCode] = draftMap.map(
            (method, value) => MapEntry(
              method,
              _PaymentMethodDraft.fromMap(method, _toStringDynamicMap(value)),
            ),
          );
        }
      } else {
        _paymentMethodDraftsByCurrency[_activeCheckoutCurrency] = paymentDrafts
            .map(
              (key, value) => MapEntry(
                key,
                _PaymentMethodDraft.fromMap(key, _toStringDynamicMap(value)),
              ),
            );
      }

      for (final currencyCode in _selectedCurrencies) {
        _ensurePaymentDraftsForSelection(currencyCode);
      }
      _loadActiveCurrencyIntoController();

      final logoPath = (map['logoPath'] as String? ?? '').trim();
      if (logoPath.startsWith('http://') || logoPath.startsWith('https://')) {
        if (_selectedLogoUrl.isEmpty) {
          _selectedLogoUrl = logoPath;
        }
      } else if (!kIsWeb && logoPath.isNotEmpty) {
        try {
          final file = File(logoPath);
          if (await file.exists()) {
            _selectedLogo = XFile(logoPath);
            if (_lastPaletteLogoPath.isEmpty && primary != null) {
              _lastPaletteLogoPath = logoPath;
            }
            if (_lastFontLogoPath.isEmpty && headingFont.isNotEmpty) {
              _lastFontLogoPath = logoPath;
            }
          }
        } catch (_) {
          // Ignore stale local paths from older drafts.
        }
      }

      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> _saveDraft() async {
    if (!_draftPersistenceEnabled) {
      return;
    }

    final user = Supabase.instance.client.auth.currentUser;
    if (user == null) {
      return;
    }

    _syncActiveCurrencyDataFromController();

    final prefs = await SharedPreferences.getInstance();
    final payload = <String, dynamic>{
      'step': _step.index,
      'name': _nameController.text.trim(),
      'slug': _normalizeSlug(_slugController.text),
      'slugManuallyEdited': _slugManuallyEdited,
      'category': _selectedCategory,
      'currency': _currentCurrency,
      'currencies': _selectedCurrencies.toList(),
      'activeCurrency': _currentCurrency,
      'activePaymentCurrency': _paymentCurrency,
      'primaryCurrency': _baseCurrency,
      'layout': _selectedLayoutId,
      'palette': _selectedPaletteId,
      'palettePrimary': ColorArgbCodec.fromColor(_paletteSuggestion.primary),
      'paletteAccent': ColorArgbCodec.fromColor(_paletteSuggestion.accent),
      'paletteSurface': ColorArgbCodec.fromColor(_paletteSuggestion.surface),
      'paletteText': ColorArgbCodec.fromColor(_paletteSuggestion.text),
      'headingFont': _selectedHeadingFont,
      'exchangeRate':
          _exchangeRateByCurrency[_currentCurrency] ??
          _exchangeRateController.text.trim(),
      'exchangeRates': _exchangeRateByCurrency,
      'stashedManualExchangeRates': _stashedManualExchangeRateByCurrency,
      'exchangeRateMode': _exchangeRateMode,
      'exchangeRateSource': _exchangeRateSource,
      'exchangeRateModes': _exchangeRateModeByCurrency,
      'exchangeRateSources': _exchangeRateSourceByCurrency,
      'exchangeRateAdjustments': _adjustmentByCurrency.map(
        (currency, adjustment) =>
            MapEntry<String, dynamic>(currency, adjustment.toMap()),
      ),
      'marketRateBcv':
          _marketRates[_exchangeSourceBcvUsd] ??
          _marketRates[_exchangeSourceBcv],
      'marketRateBcvEur': _marketRates[_exchangeSourceBcvEur],
      'marketRateP2p': _marketRates[_exchangeSourceP2pBinance],
      'marketRateGoogleUsdCop': _googleAnchorRates['USD/COP'],
      'marketRateGoogleUsdEur': _googleAnchorRates['USD/EUR'],
      'marketRateGoogleVesUsd': _googleAnchorRates['VES/USD'],
      'lastSuggestedRateCurrency': _lastSuggestedRateCurrency,
      'exchangeRateManuallyEdited': _exchangeRateManuallyEdited,
      'editingComercioId': _editingComercioId ?? '',
      'whatsapp': _whatsappE164,
      'whatsappCountryIso': _selectedPhoneCountryIso,
      'instagram': _instagramController.text.trim(),
      'facebook': _facebookController.text.trim(),
      'youtube': _youtubeController.text.trim(),
      'tiktok': _tiktokController.text.trim(),
      'address': _addressController.text.trim(),
      'locationNote': _locationNoteController.text.trim(),
      'businessLatitude': _businessLatitude,
      'businessLongitude': _businessLongitude,
      'allowDelivery': _allowDelivery,
      'receiveOrdersOnWhatsapp': _receiveOrdersOnWhatsapp,
      'catalogModeEnabled': _effectiveCatalogModeEnabled,
      'showPaymentMethodsOnHome': _showPaymentMethodsOnHome,
      'isVirtualBusiness': _isVirtualBusiness,
      'operatingStateSlugs': sanitizeVenezuelaStateSlugs(_operatingStateSlugs),
      'showOnPublicDirectory': _publicDirectoryUiEnabled
          ? _showOnPublicDirectory
          : false,
      'directoryPromoted': _directoryPromoted,
      'menuScanCompleted': _menuScanCompleted,
      'menuAiSetupMode': _menuAiSetupMode,
      'manualMenuSetupSelected': _manualMenuSetupSelected,
      'menuCatalogCount': _menuCatalogCount,
      'scanCreatedCategories': _scanCreatedCategories,
      'scanCreatedProducts': _scanCreatedProducts,
      'scanCatalogName': _scanCatalogName,
      'lastPaletteLogoPath': _lastPaletteLogoPath,
      'lastFontLogoPath': _lastFontLogoPath,
      'logoUrl': _selectedLogoUrl,
      'paletteManuallyEdited': _paletteManuallyEdited,
      'fontManuallyEdited': _fontManuallyEdited,
      'menuThemeMode': _normalizeMenuThemeMode(_menuThemeMode),
      'footer': _selectedFooter,
      'payments': _selectedPaymentsForCurrency(_currentCurrency).toList(),
      'paymentsByCurrency': _selectedPaymentsByCurrency.map(
        (currency, methods) => MapEntry(currency, methods.toList()),
      ),
      'paymentDrafts': _paymentDraftsForCurrency(
        _currentCurrency,
      ).map((key, value) => MapEntry(key, value.toMap())),
      'paymentDraftsByCurrency': _paymentMethodDraftsByCurrency.map(
        (currency, drafts) => MapEntry(
          currency,
          drafts.map((key, value) => MapEntry(key, value.toMap())),
        ),
      ),
      'logoPath': _selectedLogo?.path ?? '',
    };

    await prefs.setString(_draftKeyFor(user.id), jsonEncode(payload));
  }

  Future<void> _clearDraft() async {
    final user = Supabase.instance.client.auth.currentUser;
    if (user == null) {
      return;
    }

    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_draftKeyFor(user.id));
  }

  String _normalizeSlug(String value) {
    var normalized = value
        .trim()
        .toLowerCase()
        .replaceAll('á', 'a')
        .replaceAll('à', 'a')
        .replaceAll('ä', 'a')
        .replaceAll('â', 'a')
        .replaceAll('ã', 'a')
        .replaceAll('é', 'e')
        .replaceAll('è', 'e')
        .replaceAll('ë', 'e')
        .replaceAll('ê', 'e')
        .replaceAll('í', 'i')
        .replaceAll('ì', 'i')
        .replaceAll('ï', 'i')
        .replaceAll('î', 'i')
        .replaceAll('ó', 'o')
        .replaceAll('ò', 'o')
        .replaceAll('ö', 'o')
        .replaceAll('ô', 'o')
        .replaceAll('õ', 'o')
        .replaceAll('ú', 'u')
        .replaceAll('ù', 'u')
        .replaceAll('ü', 'u')
        .replaceAll('û', 'u')
        .replaceAll('ñ', 'n')
        .replaceAll(RegExp(r'\s+'), '-')
        .replaceAll(RegExp(r'[^a-z0-9-]'), '')
        .replaceAll(RegExp(r'-+'), '-')
        .replaceAll(RegExp(r'^-|-$'), '');
    return normalized;
  }

  void _onNameChanged(String value) {
    if (!_slugManuallyEdited) {
      final generated = _normalizeSlug(value);
      if (_slugController.text != generated) {
        _onSlugChanged(generated, markManualEdit: false);
      }
    }
    unawaited(_saveDraft());
  }

  String _fontSuggestionGroupForSector(String sector) {
    final normalized = sector.toLowerCase();
    if (normalized.contains('cafe')) return 'Cafe';
    if (normalized.contains('bar')) return 'Bar';
    if (normalized.contains('pizzer')) return 'Pizzeria';
    if (normalized.contains('panader')) return 'Panaderia';
    if (normalized.contains('rapida')) return 'Comida Rapida';
    if (normalized.contains('helader')) return 'Heladeria';
    if (normalized.contains('restaurant')) return 'Restaurante';
    return 'Otro';
  }

  String _extractAddressLine(String rawAddress) {
    final markerIndex = rawAddress.indexOf('\nReferencia:');
    if (markerIndex <= 0) {
      return rawAddress;
    }
    return rawAddress.substring(0, markerIndex).trim();
  }

  String _extractAddressNote(String rawAddress) {
    final markerIndex = rawAddress.indexOf('\nReferencia:');
    if (markerIndex < 0) {
      return '';
    }
    return rawAddress.substring(markerIndex + '\nReferencia:'.length).trim();
  }

  String _composeAddressWithNote() {
    if (_isVirtualBusiness) {
      return '';
    }
    final address = _addressController.text.trim();
    final note = _locationNoteController.text.trim();
    if (address.isEmpty) {
      return '';
    }
    if (note.isEmpty) {
      return address;
    }
    return '$address\nReferencia: $note';
  }

  bool _isSlugFormatValid(String value) {
    return RegExp(r'^[a-z0-9]+(?:-[a-z0-9]+)*$').hasMatch(value);
  }

  void _onSlugChanged(String value, {bool markManualEdit = true}) {
    final normalized = _normalizeSlug(value);
    if (markManualEdit) {
      _slugManuallyEdited = normalized.isNotEmpty;
    }
    if (_slugController.text != normalized) {
      _slugController.value = TextEditingValue(
        text: normalized,
        selection: TextSelection.collapsed(offset: normalized.length),
      );
    }

    _slugDebounce?.cancel();
    _slugDebounce = Timer(const Duration(milliseconds: 320), () {
      _checkSlugAvailability(_slugController.text);
      unawaited(_saveDraft());
    });
  }

  Future<void> _checkSlugAvailability(String rawValue) async {
    final slug = _normalizeSlug(rawValue);
    final userId =
        Supabase.instance.client.auth.currentUser?.id.toString().trim() ?? '';

    if (slug.length < 3 || !_isSlugFormatValid(slug)) {
      if (!mounted) return;
      setState(() {
        _checkingSlug = false;
        _isSlugAvailable = false;
        _slugAvailabilityMessage = null;
      });
      return;
    }

    if (!mounted) return;
    setState(() {
      _checkingSlug = true;
      _isSlugAvailable = false;
      _slugAvailabilityMessage = null;
    });

    try {
      final row = await Supabase.instance.client
          .from('comercios')
          .select('id, owner_id')
          .eq('slug', slug)
          .limit(1)
          .maybeSingle();

      final existingId = row?['id']?.toString().trim();
      final existingOwnerId = row?['owner_id']?.toString().trim();
      final sameBusiness =
          existingId != null &&
          _editingComercioId != null &&
          existingId == _editingComercioId;
      final sameOwner =
          existingId != null &&
          userId.isNotEmpty &&
          existingOwnerId != null &&
          existingOwnerId == userId;

      if (_editingComercioId == null && sameOwner) {
        _editingComercioId = existingId;
      }

      if (!mounted) return;
      setState(() {
        _checkingSlug = false;
        _isSlugAvailable = row == null || sameBusiness || sameOwner;
        _slugAvailabilityMessage = _isSlugAvailable ? 'Disponible' : 'En uso';
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _checkingSlug = false;
        _isSlugAvailable = false;
        _slugAvailabilityMessage = null;
      });
    }
  }

  Future<void> _pickLogo() async {
    try {
      while (mounted) {
        if (!mounted) {
          return;
        }

        final action = await showModalBottomSheet<_LogoPickAction>(
          context: context,
          useSafeArea: true,
          backgroundColor: const Color(0xFF17122E),
          showDragHandle: true,
          builder: (context) {
            return SafeArea(
              top: false,
              child: Theme(
                data: Theme.of(context).copyWith(
                  listTileTheme: const ListTileThemeData(
                    iconColor: Color(0xFFEDE9FE),
                    textColor: Color(0xFFF8F5FF),
                  ),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const Padding(
                      padding: EdgeInsets.fromLTRB(16, 2, 16, 6),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Selecciona una opcion',
                          style: TextStyle(
                            color: Color(0xFFD8B4FE),
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                    ListTile(
                      leading: const Icon(Icons.photo_library_rounded),
                      title: const Text('Elegir de galeria'),
                      onTap: () =>
                          Navigator.of(context).pop(_LogoPickAction.gallery),
                    ),
                    ListTile(
                      leading: const Icon(Icons.photo_camera_rounded),
                      title: const Text('Tomar foto'),
                      onTap: () =>
                          Navigator.of(context).pop(_LogoPickAction.camera),
                    ),
                    if (_selectedLogo != null)
                      ListTile(
                        leading: const Icon(Icons.crop_rounded),
                        title: const Text('Editar foto actual'),
                        onTap: () => Navigator.of(
                          context,
                        ).pop(_LogoPickAction.editCurrent),
                      ),
                    if (_selectedLogo != null ||
                        _selectedLogoUrl.trim().isNotEmpty)
                      ListTile(
                        leading: const Icon(Icons.delete_outline_rounded),
                        title: const Text('Eliminar logo'),
                        onTap: () => Navigator.of(
                          context,
                        ).pop(_LogoPickAction.removeCurrent),
                      ),
                    ListTile(
                      leading: const Icon(Icons.close_rounded),
                      title: const Text('Cancelar'),
                      onTap: () => Navigator.of(context).pop(),
                    ),
                  ],
                ),
              ),
            );
          },
        );

        if (!mounted || action == null) {
          return;
        }

        if (action == _LogoPickAction.removeCurrent) {
          setState(() {
            _selectedLogo = null;
            _selectedLogoUrl = '';
            _lastPaletteLogoPath = '';
            _lastFontLogoPath = '';
            _paletteManuallyEdited = false;
            _fontManuallyEdited = false;
          });
          await _saveDraft();
          return;
        }

        if (action == _LogoPickAction.editCurrent) {
          final currentPath = (_selectedLogo?.path ?? '').trim();
          if (currentPath.isEmpty) {
            return;
          }

          if (!kIsWeb && !await File(currentPath).exists()) {
            if (!mounted) {
              return;
            }
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('No se encontro la foto actual.')),
            );
            return;
          }

          final editOutcome = await _openManualLogoEditor(_selectedLogo!);
          if (!mounted) {
            return;
          }
          await _applyLogoEditOutcome(editOutcome);
          return;
        }

        if (!mounted) {
          return;
        }

        final source = action == _LogoPickAction.camera
            ? ImageSource.camera
            : ImageSource.gallery;

        final picked = await _pickGalleryOrCameraImage(context, source);
        if (!mounted || picked == null) {
          return;
        }

        if (source == ImageSource.camera &&
            WebCameraHandoffService.isDesktopWebCameraBridgeRequired) {
          await _applySelectedLogoFile(picked);
          return;
        }

        final sizeBytes = await _safeXFileLength(picked);
        debugPrint(
          'Logo selected: name=${picked.name}, mime=${picked.mimeType}, '
          'size=$sizeBytes, source=${source.name}, web=$kIsWeb',
        );

        if (isHeicOrHeifLogo(
          fileName: picked.name,
          mimeType: picked.mimeType,
          onFormatMismatch: debugPrint,
        )) {
          if (!mounted) {
            return;
          }
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'El formato HEIC/HEIF no es compatible para el logo. '
                'Convierte la imagen a JPG o PNG, o toma una nueva foto.',
              ),
            ),
          );
          return;
        }

        final editOutcome = await _openManualLogoEditor(picked);
        if (!mounted) {
          return;
        }
        await _applyLogoEditOutcome(editOutcome);
        return;
      }
    } on PlatformException catch (error) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'No se pudo abrir la camara/galeria (${error.code}). Revisa permisos.',
          ),
        ),
      );
    } catch (_) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No se pudo seleccionar la imagen.')),
      );
    }
  }

  /// Picks an image for [source] (gallery or camera), isolated in its own
  /// method so the `context` used by the camera/QR handoff is checked for
  /// `mounted` immediately before its only use, right after the `await`
  /// that produces it. Keeping this logic inline inside a ternary previously
  /// tripped `use_build_context_synchronously` because the analyzer could
  /// not correlate the guard with a `context` usage nested inside a
  /// conditional expression.
  Future<XFile?> _pickGalleryOrCameraImage(
    BuildContext context,
    ImageSource source,
  ) async {
    if (source != ImageSource.camera) {
      return ImagePicker().pickImage(
        source: source,
        imageQuality: 92,
        maxWidth: 2200,
        maxHeight: 2200,
      );
    }

    if (!context.mounted) {
      return null;
    }
    return _webCameraHandoffService.pickCameraImage(
      context,
      feature: 'logo',
      waitingTitle: 'Toma la foto del logo desde tu celular',
      waitingSubtitle:
          'Escanea el código con tu teléfono y conectaremos la imagen con este panel en cuanto la subas.',
      imageQuality: 92,
      maxWidth: 2200,
      maxHeight: 2200,
    );
  }

  Future<void> _openSectorPicker() async {
    final sectors = _sortedSectors;
    var query = '';
    const pageSize = 20;
    var limit = pageSize;

    final selected = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: const Color(0xFF17122E),
      showDragHandle: true,
      builder: (sheetContext) {
        final controller = TextEditingController();
        return SafeArea(
          top: false,
          child: StatefulBuilder(
            builder: (context, setSheetState) {
              final filtered = sectors
                  .where(
                    (item) => foldSearchText(item).contains(foldSearchText(query)),
                  )
                  .toList();
              final visibleCount = filtered.length < limit
                  ? filtered.length
                  : limit;

              return SizedBox(
                height: MediaQuery.of(context).size.height * 0.78,
                child: Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 2, 16, 10),
                      child: TextField(
                        controller: controller,
                        style: const TextStyle(color: _setupTextHigh),
                        decoration: InputDecoration(
                          hintText: 'Buscar sector',
                          hintStyle: const TextStyle(color: _setupTextLow),
                          prefixIcon: const Icon(Icons.search_rounded),
                          filled: true,
                          fillColor: const Color(0xFF120E25),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(
                              color: Color(0xFF3B2F63),
                            ),
                          ),
                        ),
                        onChanged: (value) {
                          setSheetState(() {
                            query = value;
                            limit = pageSize;
                          });
                        },
                      ),
                    ),
                    Expanded(
                      child: NotificationListener<ScrollNotification>(
                        onNotification: (notification) {
                          if (notification.metrics.pixels >=
                                  notification.metrics.maxScrollExtent - 80 &&
                              limit < filtered.length) {
                            setSheetState(() {
                              limit = (limit + pageSize).clamp(
                                0,
                                filtered.length,
                              );
                            });
                          }
                          return false;
                        },
                        child: ListView.builder(
                          itemCount: visibleCount,
                          itemBuilder: (context, index) {
                            final sector = filtered[index];
                            final active = sector == _selectedCategory;
                            return ListTile(
                              title: Text(
                                sector,
                                style: const TextStyle(color: _setupTextHigh),
                              ),
                              trailing: active
                                  ? const Icon(
                                      Icons.check_circle_rounded,
                                      color: Color(0xFFA78BFA),
                                    )
                                  : null,
                              onTap: () => Navigator.of(context).pop(sector),
                            );
                          },
                        ),
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
        );
      },
    );

    if (!mounted || selected == null || selected == _selectedCategory) {
      return;
    }

    setState(() {
      _selectedCategory = selected;
      _showAllFontSuggestions = false;
      if (!_fontSuggestions.contains(_selectedHeadingFont)) {
        _selectedHeadingFont = _fontSuggestions.first;
      }
    });
    await _saveDraft();
  }

  void _showComingSoonPrompt() {
    unawaited(_openMenuPromptSetup());
  }

  /// Opens the crop editor for [source].
  ///
  /// Web uses the in-app editor: `image_cropper`'s web implementation throws
  /// unless it receives `WebUiSettings`, which every logo pick hit as
  /// "Esta imagen no pudo procesarse" regardless of the file format. Android
  /// and iOS keep using the platform cropper (uCrop / TOCropViewController).
  Future<LogoEditOutcome> _openManualLogoEditor(XFile source) async {
    if (kIsWeb) {
      return _openInAppLogoEditor(source);
    }

    final sourcePath = source.path;
    try {
      final sourceFile = File(sourcePath);
      if (!await sourceFile.exists()) {
        debugPrint('Logo crop error: source file missing before cropping.');
        return LogoEditFailure(
          StateError('Source logo file not found before cropping.'),
          StackTrace.current,
        );
      }

      final cropped = await ImageCropper().cropImage(
        sourcePath: sourcePath,
        compressFormat: ImageCompressFormat.jpg,
        compressQuality: 90,
        uiSettings: [
          AndroidUiSettings(
            toolbarTitle: 'Ajustar logo',
            toolbarColor: const Color(0xFF16102A),
            toolbarWidgetColor: Colors.white,
            activeControlsWidgetColor: const Color(0xFF8B5CF6),
            lockAspectRatio: true,
            initAspectRatio: CropAspectRatioPreset.square,
            hideBottomControls: false,
            cropStyle: CropStyle.circle,
          ),
          IOSUiSettings(
            title: 'Ajustar logo',
            aspectRatioLockEnabled: true,
            cropStyle: CropStyle.circle,
          ),
        ],
      );

      final outcome = classifyCroppedPath(cropped?.path);
      if (outcome case LogoEditFailure(:final error)) {
        debugPrint('Logo crop error: ${error.runtimeType}: $error');
      }
      return outcome;
    } catch (error, stackTrace) {
      debugPrint('Logo crop error: ${error.runtimeType}: $error\n$stackTrace');
      return LogoEditFailure(error, stackTrace);
    }
  }

  /// Crops [source] with the Flutter editor, used on web where there is no
  /// platform cropper. Reading the bytes and decoding them happens here, so a
  /// genuinely unreadable file is the only thing that ends up reported as a
  /// failure.
  Future<LogoEditOutcome> _openInAppLogoEditor(XFile source) async {
    try {
      final bytes = await source.readAsBytes();
      if (!mounted) {
        return const LogoEditCancelled();
      }

      final cropped = await showLogoCropEditor(context, sourceBytes: bytes);
      if (cropped == null) {
        return const LogoEditCancelled();
      }

      return LogoEditSuccessBytes(
        bytes: cropped.bytes,
        fileName: cropped.fileName,
        mimeType: cropped.mimeType,
      );
    } catch (error, stackTrace) {
      debugPrint('Logo crop error: ${error.runtimeType}: $error\n$stackTrace');
      return LogoEditFailure(error, stackTrace);
    }
  }

  Future<void> _applyLogoEditOutcome(LogoEditOutcome outcome) async {
    switch (outcome) {
      case LogoEditCancelled():
        return;
      case LogoEditFailure():
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Esta imagen no pudo procesarse. Intenta con una imagen JPG o PNG diferente.',
            ),
          ),
        );
        return;
      case LogoEditSuccess(:final path):
        final persistedPath = await _persistLogoToLocalStorage(path);
        if (!mounted) {
          return;
        }
        await _applySelectedLogoFile(XFile(persistedPath));
        return;
      case LogoEditSuccessBytes(:final bytes, :final fileName, :final mimeType):
        // `XFile.fromData` keeps the name/MIME the storage upload needs, which
        // a path-only round trip through local storage would drop.
        await _applySelectedLogoFile(
          XFile.fromData(bytes, name: fileName, mimeType: mimeType),
        );
        return;
    }
  }

  /// Returns the file size in bytes for debug logging, or `null` if it
  /// cannot be determined. Never throws.
  Future<int?> _safeXFileLength(XFile file) async {
    try {
      return await file.length();
    } catch (_) {
      return null;
    }
  }

  Future<String> _persistLogoToLocalStorage(String sourcePath) async {
    if (kIsWeb) {
      return sourcePath;
    }

    final docDir = await getApplicationDocumentsDirectory();
    final targetDir = Directory(
      '${docDir.path}${Platform.pathSeparator}setup_logos',
    );
    if (!await targetDir.exists()) {
      await targetDir.create(recursive: true);
    }

    final targetPath =
        '${targetDir.path}${Platform.pathSeparator}logo_${DateTime.now().millisecondsSinceEpoch}.jpg';
    final copied = await File(sourcePath).copy(targetPath);
    return copied.path;
  }

  String _logoIdentity(XFile logoFile) {
    final path = logoFile.path.trim();
    if (path.isNotEmpty) {
      return path;
    }
    final name = logoFile.name.trim();
    return name.isEmpty ? 'logo-memory' : name;
  }

  Future<void> _hydrateLogoUrlFromComercio(String userId) async {
    if (_selectedLogo != null || _selectedLogoUrl.trim().isNotEmpty) {
      return;
    }

    try {
      final client = Supabase.instance.client;
      final comercioId = (_editingComercioId ?? '').trim();
      final Map<String, dynamic>? row;

      if (comercioId.isNotEmpty) {
        row = await client
            .from('comercios')
            .select('logo_url')
            .eq('id', comercioId)
            .limit(1)
            .maybeSingle();
      } else {
        row = await client
            .from('comercios')
            .select('logo_url')
            .eq('owner_id', userId)
            .limit(1)
            .maybeSingle();
      }

      final logoUrl = row?['logo_url']?.toString().trim() ?? '';
      if (logoUrl.isEmpty || !mounted) {
        return;
      }

      setState(() => _selectedLogoUrl = logoUrl);
    } catch (_) {
      // Keep setup usable even if logo hydration fails.
    }
  }

  Future<void> _applySelectedLogoFile(XFile logoFile) async {
    final hadManualPalette = _paletteManuallyEdited;
    var regeneratePalette = true;
    if (hadManualPalette) {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialogContext) {
          return AlertDialog(
            title: const Text('Nuevo logo'),
            content: const Text(
              'Ya personalizaste los colores manualmente. '
              '¿Quieres regenerarlos desde el nuevo logo?',
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(dialogContext).pop(false),
                child: const Text('Conservar colores'),
              ),
              FilledButton(
                onPressed: () => Navigator.of(dialogContext).pop(true),
                child: const Text('Regenerar colores'),
              ),
            ],
          );
        },
      );
      if (!mounted) {
        return;
      }
      regeneratePalette = confirmed == true;
    }

    setState(() {
      _selectedLogo = logoFile;
      _lastFontLogoPath = '';
      _fontManuallyEdited = false;
      // Theme mode is independent of logo colors and must not reset.
      if (regeneratePalette) {
        _lastPaletteLogoPath = '';
        _paletteManuallyEdited = false;
      }
    });

    final user = Supabase.instance.client.auth.currentUser;
    if (user != null) {
      try {
        final uploadedUrl = await _uploadLogoToStorage(user, logoFile);
        if (uploadedUrl != null && uploadedUrl.trim().isNotEmpty && mounted) {
          setState(() => _selectedLogoUrl = uploadedUrl.trim());
        }
      } catch (error) {
        debugPrint('Logo upload preview error: $error');
      }
    }

    if (regeneratePalette) {
      await _refreshSmartStyleSuggestions(force: true);
    }
    await _saveDraft();
  }

  Future<void> _regeneratePaletteFromLogo() async {
    if (_selectedLogo == null && _selectedLogoUrl.trim().isEmpty) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Sube un logo para regenerar colores.')),
      );
      return;
    }
    setState(() {
      _lastPaletteLogoPath = '';
      _paletteManuallyEdited = false;
    });
    await _refreshSmartStyleSuggestions(force: true);
    await _persistPaletteChanges();
    await _saveDraft();
  }

  bool _shouldGeneratePaletteForLogo(String logoPath) {
    final normalized = logoPath.trim();
    if (normalized.isEmpty) {
      return false;
    }
    final paletteReady = _lastPaletteLogoPath == normalized;
    final fontReady = _lastFontLogoPath == normalized;
    return !(paletteReady && fontReady);
  }

  Future<void> _refreshSmartStyleSuggestions({bool force = false}) async {
    if (_isGeminiPaletteLoading) {
      return;
    }

    if (_selectedLogo == null) {
      if (!mounted) {
        return;
      }
      setState(() {
        _applyDefaultPalette();
        _isGeminiPaletteLoading = false;
        _paletteStatusMessage = null;
        _paletteStatusIsError = false;
        if (!_fontSuggestions.contains(_selectedHeadingFont)) {
          _selectedHeadingFont = _fontSuggestions.first;
        }
      });
      return;
    }

    final logo = _selectedLogo!;
    final logoPath = _logoIdentity(logo);
    if (!force && !_shouldGeneratePaletteForLogo(logoPath)) {
      return;
    }

    final localAnalysis = await _analyzeLogoPalette(logo);
    if (!mounted) {
      return;
    }

    setState(() {
      if (!_paletteManuallyEdited) {
        _paletteSuggestion =
            localAnalysis?.palette ??
            const _PaletteOption(
              id: 'elmenuxfa',
              name: 'elmenuxfa.com',
              primary: _defaultPalettePrimary,
              accent: _defaultPaletteAccent,
              surface: _defaultPaletteSurface,
              text: _defaultPaletteText,
            );
        _lastPaletteLogoPath = logoPath;
        _selectedPaletteId = localAnalysis == null ? 'elmenuxfa' : 'logo-smart';
      }

      _logoDetectedColors =
          localAnalysis?.colors ??
          const <Color>[
            _defaultPalettePrimary,
            _defaultPaletteAccent,
            _defaultPaletteSurface,
            _defaultPaletteText,
          ];
      if (!_paletteManuallyEdited) {
        _selectedPaletteId = localAnalysis == null ? 'elmenuxfa' : 'logo-smart';
      }
      _isGeminiPaletteLoading = true;
      _paletteStatusMessage =
          'Espera unos segundos mientras buscamos la paleta de colores de tu marca.';
      _paletteStatusIsError = false;

      final canApplySuggestedFont =
          !_fontManuallyEdited || _lastFontLogoPath != logoPath;
      if (canApplySuggestedFont &&
          !_fontSuggestions.contains(_selectedHeadingFont)) {
        _selectedHeadingFont = _fontSuggestions.first;
        _lastFontLogoPath = logoPath;
      }
    });

    final geminiAnalysis = await _analyzeLogoPaletteWithGemini(logo);
    if (!mounted) {
      return;
    }

    setState(() {
      if (geminiAnalysis != null) {
        if (!_paletteManuallyEdited) {
          _paletteSuggestion = geminiAnalysis.palette;
          _selectedPaletteId = 'logo-smart';
          _lastPaletteLogoPath = logoPath;
        }
        _logoDetectedColors = geminiAnalysis.colors;
      }

      _isGeminiPaletteLoading = false;
      // Gemini only refines what the local pixel extraction already found, so
      // the rescue palette is for logos we could not read at all. Applying it
      // whenever Gemini failed discarded the colors taken from the logo itself
      // and turned every brand red.
      if (geminiAnalysis == null && localAnalysis == null) {
        if (!_paletteManuallyEdited) {
          _paletteSuggestion = const _PaletteOption(
            id: 'rescue-premium',
            name: 'Premium de respaldo',
            primary: _rescuePalettePrimary,
            accent: _rescuePaletteAccent,
            surface: _rescuePaletteSurface,
            text: _rescuePaletteText,
          );
          _selectedPaletteId = 'rescue-premium';
          _lastPaletteLogoPath = logoPath;
        }
        _logoDetectedColors = const <Color>[
          _rescuePalettePrimary,
          _rescuePaletteAccent,
          _rescuePaletteSurface,
          _rescuePaletteText,
        ];
      }

      if (geminiAnalysis != null) {
        _paletteStatusMessage = null;
      } else if (localAnalysis != null) {
        _paletteStatusMessage =
            'Tomamos los colores de tu logo. Puedes personalizarlos ahora o mas tarde.';
      } else {
        _paletteStatusMessage =
            'Hemos seleccionado una paleta Premium para ti. Puedes personalizarla ahora o mas tarde.';
      }
      _paletteStatusIsError = false;

      final suggestedFont = geminiAnalysis?.suggestedHeadingFont?.trim() ?? '';
      final canApplySuggestedFont =
          !_fontManuallyEdited || _lastFontLogoPath != logoPath;
      if (canApplySuggestedFont &&
          suggestedFont.isNotEmpty &&
          _fontSuggestions.contains(suggestedFont)) {
        _selectedHeadingFont = suggestedFont;
        _lastFontLogoPath = logoPath;
      } else if (canApplySuggestedFont &&
          !_fontSuggestions.contains(_selectedHeadingFont)) {
        _selectedHeadingFont = _fontSuggestions.first;
        _lastFontLogoPath = logoPath;
      }
    });
    await _saveDraft();
  }

  Future<_LogoPaletteAnalysis?> _analyzeLogoPaletteWithGemini(
    XFile logoFile,
  ) async {
    try {
      final comercioId = await _ensureComercioIdForGemini();
      if (comercioId.isEmpty) {
        return null;
      }

      final imageUrl = await _uploadLogoForPaletteAnalysis(logoFile);
      if (imageUrl == null || imageUrl.trim().isEmpty) {
        return null;
      }

      final response = await _brandingAiService
          .generateBranding(
            comercioId: comercioId,
            promptUsuario: _paletteAiPrompt,
            imageUrl: imageUrl,
          )
          .timeout(const Duration(seconds: 12));

      final branding = _toStringDynamicMap(response['branding_ia']);
      if (branding.isEmpty) {
        return null;
      }

      final customColors = _toStringDynamicMap(
        branding['colores_personalizados'],
      );
      final primary = _tryParseHexColor(
        branding['color_principal']?.toString() ?? '',
      );
      final secondary = _tryParseHexColor(
        branding['color_secundario']?.toString() ?? '',
      );
      final background = _tryParseHexColor(
        customColors['background']?.toString() ?? '',
      );
      final cardSurface = _tryParseHexColor(
        customColors['card_surface']?.toString() ?? '',
      );
      final textOnPrimary = _tryParseHexColor(
        customColors['text_on_primary']?.toString() ?? '',
      );

      final List<Color> extractedColors = <Color>[];
      void push(Color? color) {
        if (color == null) {
          return;
        }
        if (extractedColors.any((item) => _colorDistance(item, color) < 12)) {
          return;
        }
        extractedColors.add(color);
      }

      push(primary);
      push(secondary);
      push(background);
      push(cardSurface);
      push(textOnPrimary);

      if (extractedColors.isEmpty) {
        return null;
      }

      final resolvedPrimary = primary ?? extractedColors.first;
      final resolvedAccent =
          secondary ??
          _resolveAccentColor(
            primary: resolvedPrimary,
            candidates: extractedColors,
          );
      final resolvedSurface =
          background ??
          cardSurface ??
          extractedColors.reduce((best, current) {
            return HSLColor.fromColor(current).lightness <
                    HSLColor.fromColor(best).lightness
                ? current
                : best;
          });
      final resolvedText =
          ThemeData.estimateBrightnessForColor(resolvedSurface) ==
              Brightness.dark
          ? const Color(0xFFF8F5FF)
          : const Color(0xFF1D1733);

      return _LogoPaletteAnalysis(
        palette: _PaletteOption(
          id: 'logo-smart',
          name: 'Sugerida por Gemini',
          primary: resolvedPrimary,
          accent: resolvedAccent,
          surface: resolvedSurface,
          text: resolvedText,
        ),
        colors: extractedColors,
        suggestedHeadingFont: branding['fuente_titulos']?.toString(),
      );
    } catch (error) {
      // `generate-branding-gemini` charges AI credits, so an exhausted balance
      // looks identical to a network failure from here. Log it: the palette
      // silently degrades to the local one and there would be no other trace.
      debugPrint(
        'Gemini palette analysis failed: ${error.runtimeType}: $error',
      );
      return null;
    }
  }

  Future<String?> _uploadLogoForPaletteAnalysis(XFile logoFile) async {
    final user = Supabase.instance.client.auth.currentUser;
    if (user == null) {
      return null;
    }

    final bytes = await logoFile.readAsBytes();
    if (bytes.isEmpty) {
      return null;
    }

    final sourceName = logoFile.name.trim().isNotEmpty
        ? logoFile.name.trim()
        : logoFile.path;
    final extMatch = RegExp(r'\.([a-zA-Z0-9]+)$').firstMatch(sourceName);
    final ext = (extMatch?.group(1) ?? 'jpg').toLowerCase();
    final contentType = switch (ext) {
      'png' => 'image/png',
      'webp' => 'image/webp',
      'gif' => 'image/gif',
      _ => 'image/jpeg',
    };

    final path =
        '${user.id}/palette_ai_preview_${DateTime.now().millisecondsSinceEpoch}.$ext';
    await Supabase.instance.client.storage
        .from('logos-comercios')
        .uploadBinary(
          path,
          bytes,
          fileOptions: FileOptions(contentType: contentType, upsert: true),
        );

    return Supabase.instance.client.storage
        .from('logos-comercios')
        .getPublicUrl(path);
  }

  void _applyDefaultPalette() {
    _paletteSuggestion = const _PaletteOption(
      id: 'elmenuxfa',
      name: 'elmenuxfa.com',
      primary: _defaultPalettePrimary,
      accent: _defaultPaletteAccent,
      surface: _defaultPaletteSurface,
      text: _defaultPaletteText,
    );
    _logoDetectedColors = const <Color>[
      _defaultPalettePrimary,
      _defaultPaletteAccent,
      _defaultPaletteSurface,
      _defaultPaletteText,
    ];
    _selectedPaletteId = 'elmenuxfa';
  }

  Future<_LogoPaletteAnalysis?> _analyzeLogoPalette(XFile logoFile) async {
    try {
      final palette = extractLogoPalette(await logoFile.readAsBytes());
      if (palette == null) {
        return null;
      }

      return _LogoPaletteAnalysis(
        palette: _PaletteOption(
          id: 'logo-smart',
          name: 'Sugerida por logo',
          primary: palette.primary,
          accent: palette.accent,
          surface: palette.surface,
          text: palette.text,
        ),
        colors: palette.colors,
      );
    } catch (error) {
      debugPrint('Local palette analysis failed: ${error.runtimeType}: $error');
      return null;
    }
  }

  double _colorDistance(Color a, Color b) => logoColorDistance(a, b);

  Color _resolveAccentColor({
    required Color primary,
    required List<Color> candidates,
  }) => resolveLogoAccentColor(primary: primary, candidates: candidates);

  Future<void> _editPaletteColor(String role) async {
    final initial = switch (role) {
      'primary' => _paletteSuggestion.primary,
      'accent' => _paletteSuggestion.accent,
      'surface' => _paletteSuggestion.surface,
      _ => _paletteSuggestion.text,
    };

    final controller = TextEditingController(text: _colorToHex(initial));
    Color preview = initial;

    final picked = await showDialog<Color>(
      context: context,
      builder: (context) {
        return StatefulBuilder(
          builder: (context, setInner) {
            return AlertDialog(
              backgroundColor: const Color(0xFF17122E),
              title: Text(
                'Editar color',
                style: GoogleFonts.poppins(color: _setupTextHigh),
              ),
              content: SizedBox(
                width: 320,
                child: SingleChildScrollView(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        height: 52,
                        decoration: BoxDecoration(
                          color: preview,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.3),
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      ColorPicker(
                        color: preview,
                        onColorChanged: (Color color) {
                          controller.text = _colorToHex(color);
                          setInner(() => preview = color);
                        },
                        width: 40,
                        height: 40,
                        borderRadius: 20,
                        wheelDiameter: 220,
                        enableOpacity: false,
                        showColorCode: false,
                        pickersEnabled: const <ColorPickerType, bool>{
                          ColorPickerType.wheel: true,
                          ColorPickerType.primary: false,
                          ColorPickerType.accent: false,
                          ColorPickerType.both: false,
                          ColorPickerType.custom: false,
                          ColorPickerType.bw: false,
                        },
                      ),
                      const SizedBox(height: 8),
                      TextField(
                        controller: controller,
                        textCapitalization: TextCapitalization.characters,
                        inputFormatters: <TextInputFormatter>[
                          FilteringTextInputFormatter.allow(
                            RegExp(r'[0-9a-fA-F#]'),
                          ),
                        ],
                        style: const TextStyle(color: _setupTextHigh),
                        decoration: InputDecoration(
                          labelText: 'Hexadecimal',
                          hintText: '#FF6B00',
                          labelStyle: const TextStyle(color: _setupTextLow),
                          hintStyle: const TextStyle(color: _setupTextLow),
                          filled: true,
                          fillColor: const Color(0xFF120E25),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(
                              color: Color(0xFF3B2F63),
                            ),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: const BorderSide(
                              color: Color(0xFF3B2F63),
                            ),
                          ),
                        ),
                        onChanged: (value) {
                          final parsed = _tryParseHexColor(value);
                          if (parsed != null) {
                            setInner(() => preview = parsed);
                          }
                        },
                      ),
                      const SizedBox(height: 8),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Estos colores solo aplican a tu menu digital.',
                          style: GoogleFonts.poppins(
                            color: _setupTextLow,
                            fontSize: 11,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Colores del logo',
                          style: GoogleFonts.poppins(
                            color: _setupTextLow,
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: _logoDetectedColors.map((color) {
                          return InkWell(
                            onTap: () {
                              controller.text = _colorToHex(color);
                              setInner(() => preview = color);
                            },
                            borderRadius: BorderRadius.circular(999),
                            child: Container(
                              padding: const EdgeInsets.all(4),
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: Colors.white.withValues(alpha: 0.24),
                                ),
                              ),
                              child: _PaletteDot(color: color),
                            ),
                          );
                        }).toList(),
                      ),
                    ],
                  ),
                ),
              ),
              actions: [
                TextButton(
                  style: TextButton.styleFrom(foregroundColor: _setupTextHigh),
                  onPressed: () => Navigator.of(context).pop(),
                  child: const Text('Cancelar'),
                ),
                FilledButton(
                  onPressed: () {
                    final resolved =
                        _tryParseHexColor(controller.text) ?? preview;
                    Navigator.of(context).pop(resolved);
                  },
                  child: const Text('Aplicar'),
                ),
              ],
            );
          },
        );
      },
    );

    if (picked == null || !mounted) {
      return;
    }

    setState(() {
      _paletteSuggestion = _PaletteOption(
        id: 'custom',
        name: 'Paleta personalizada',
        primary: role == 'primary' ? picked : _paletteSuggestion.primary,
        accent: role == 'accent' ? picked : _paletteSuggestion.accent,
        surface: role == 'surface' ? picked : _paletteSuggestion.surface,
        text: role == 'text' ? picked : _paletteSuggestion.text,
      );
      _selectedPaletteId = 'custom';
      _paletteManuallyEdited = true;
      _lastPaletteLogoPath = _selectedLogo != null
          ? _logoIdentity(_selectedLogo!)
          : 'manual-palette';
    });
    await _saveDraft();
    await _persistPaletteChanges();
  }

  TextStyle _headingFontStyle({
    required double fontSize,
    required FontWeight fontWeight,
    required Color color,
  }) {
    try {
      return GoogleFonts.getFont(
        _selectedHeadingFont,
        textStyle: TextStyle(
          fontSize: fontSize,
          fontWeight: fontWeight,
          color: color,
        ),
      );
    } catch (_) {
      return GoogleFonts.poppins(
        fontSize: fontSize,
        fontWeight: fontWeight,
        color: color,
      );
    }
  }

  bool get _hasLogoSelected =>
      _selectedLogo != null || _selectedLogoUrl.trim().isNotEmpty;

  bool _canContinueIdentity() {
    final name = _nameController.text.trim();
    final slug = _normalizeSlug(_slugController.text);
    return name.length >= 3 &&
        slug.length >= 3 &&
        _isSlugAvailable &&
        _hasLogoSelected;
  }

  String? _identityContinueBlocker() {
    final name = _nameController.text.trim();
    final slug = _normalizeSlug(_slugController.text);
    if (name.length < 3) {
      return 'Escribe el nombre de tu negocio (mínimo 3 caracteres).';
    }
    if (slug.length < 3 || !_isSlugAvailable) {
      return 'Elige una URL disponible para tu menú.';
    }
    if (!_hasLogoSelected) {
      return 'Sube el logo de tu negocio para continuar.';
    }
    return null;
  }

  double? _toDoubleOrNull(dynamic value) {
    if (value is num) {
      return value.toDouble();
    }
    return double.tryParse((value ?? '').toString().trim());
  }

  int? _toIntOrNull(dynamic value) {
    if (value is int) {
      return value;
    }
    if (value is num) {
      return value.toInt();
    }
    return int.tryParse((value ?? '').toString().trim());
  }

  intl_phone_countries.Country _countryByIso(String isoCode) {
    return intl_phone_countries.countries.firstWhere(
      (country) => country.code == isoCode,
      orElse: () => intl_phone_countries.countries.firstWhere(
        (country) => country.code == 'VE',
        orElse: () => intl_phone_countries.countries.first,
      ),
    );
  }

  _ParsedPhoneNumber _parsePhoneValue(String value, {String? fallbackIso}) {
    final normalized = value.trim();
    final normalizedDigits = normalized.replaceAll(RegExp(r'\D'), '');
    final normalizedFallback = (fallbackIso ?? '').trim().toUpperCase();
    final hasFallbackCountry = intl_phone_countries.countries.any(
      (country) => country.code == normalizedFallback,
    );
    final fallbackCountry = hasFallbackCountry
        ? normalizedFallback
        : _selectedPhoneCountryIso;

    if (normalizedDigits.isEmpty) {
      return _ParsedPhoneNumber(
        countryIso: fallbackCountry,
        nationalNumber: '',
      );
    }

    final candidates =
        <intl_phone_countries.Country>[...intl_phone_countries.countries]..sort(
          (a, b) =>
              b.fullCountryCode.length.compareTo(a.fullCountryCode.length),
        );

    // Only peel a dial code when the merchant typed an international form.
    // National numbers like CO mobiles (300…) must NOT match Greece (30), etc.
    final hasExplicitIntlPrefix =
        normalized.startsWith('+') || normalized.startsWith('00');
    if (hasExplicitIntlPrefix) {
      var digitsToMatch = normalizedDigits;
      if (normalized.startsWith('+')) {
        digitsToMatch = normalized.substring(1).replaceAll(RegExp(r'\D'), '');
      } else if (normalized.startsWith('00')) {
        digitsToMatch = normalizedDigits.startsWith('00')
            ? normalizedDigits.substring(2)
            : normalizedDigits;
      }

      for (final country in candidates) {
        final dialDigits = country.fullCountryCode;
        if (dialDigits.isEmpty) {
          continue;
        }
        if (digitsToMatch.startsWith(dialDigits) &&
            digitsToMatch.length > dialDigits.length) {
          final national = normalizeNationalPhoneDigits(
            digitsToMatch.substring(dialDigits.length),
            iso: country.code,
          );
          return _ParsedPhoneNumber(
            countryIso: country.code,
            nationalNumber: national,
          );
        }
      }
    }

    return _ParsedPhoneNumber(
      countryIso: fallbackCountry,
      nationalNumber: normalizeNationalPhoneDigits(
        normalizedDigits,
        iso: fallbackCountry,
      ),
    );
  }

  String get _whatsappE164 {
    final local = normalizeNationalPhoneDigits(
      _whatsappController.text,
      iso: _selectedPhoneCountryIso,
    );
    if (local.isEmpty) {
      return '';
    }
    final country = _countryByIso(_selectedPhoneCountryIso);
    return '+${country.fullCountryCode}$local';
  }

  void _syncWhatsappControllerNational(String iso, String nationalRaw) {
    final normalized = normalizeNationalPhoneDigits(nationalRaw, iso: iso);
    if (normalized == _whatsappController.text) return;
    _whatsappController.value = TextEditingValue(
      text: normalized,
      selection: TextSelection.collapsed(offset: normalized.length),
    );
  }

  /// Without WhatsApp, catalog must stay on so clients can still browse totals.
  bool get _effectiveCatalogModeEnabled =>
      _whatsappE164.isEmpty ? true : _catalogModeEnabled;

  String get _publicCatalogMenuUrl {
    final slug = _normalizeSlug(_slugController.text);
    final id = (_editingComercioId ?? '').trim();
    final identifier = slug.isNotEmpty
        ? slug
        : (id.isNotEmpty
              ? id
              : (SupabaseConfig.currentComercioSlug ??
                    SupabaseConfig.currentComercioId));
    if (identifier.trim().isEmpty) {
      return '${AppLinks.productionUrl}/v/tu-slug?catalogo=1';
    }
    return AppLinks.publicMenuCatalogByComercio(identifier.trim());
  }

  Future<void> _copyPublicCatalogMenuUrl() async {
    final url = _publicCatalogMenuUrl;
    await Clipboard.setData(ClipboardData(text: url));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Enlace de catálogo copiado.')),
    );
  }

  String? _operationValidationMessage() {
    final whatsapp = _whatsappController.text.trim().replaceAll(
      RegExp(r'\D'),
      '',
    );

    if (_receiveOrdersOnWhatsapp) {
      if (whatsapp.isEmpty) {
        return 'Agrega un numero de telefono valido para WhatsApp.';
      }
      final country = _countryByIso(_selectedPhoneCountryIso);
      final phone = intl_phone_number.PhoneNumber(
        countryISOCode: _selectedPhoneCountryIso,
        countryCode: '+${country.fullCountryCode}',
        number: whatsapp,
      );
      try {
        phone.isValidNumber();
      } catch (_) {
        return 'Agrega un numero de telefono valido para WhatsApp.';
      }
    }

    if (!_isVirtualBusiness &&
        _allowDelivery &&
        (_businessLatitude == null || _businessLongitude == null)) {
      return 'Selecciona la ubicacion exacta del negocio en el mapa.';
    }

    if (_isVirtualBusiness && _operatingStateSlugs.isEmpty) {
      return 'Selecciona al menos un estado donde opera tu negocio.';
    }

    return null;
  }

  List<String> _persistedOperatingStates() {
    if (!_isVirtualBusiness) {
      // Physical shops use direccion + coords; never leave stale virtual states.
      return const <String>[];
    }
    return sanitizeVenezuelaStateSlugs(_operatingStateSlugs);
  }

  void _toggleOperatingState(String slug) {
    setState(() {
      if (_operatingStateSlugs.contains(slug)) {
        _operatingStateSlugs.remove(slug);
      } else {
        _operatingStateSlugs.add(slug);
      }
    });
    unawaited(_saveDraft());
  }

  Future<String?> _reverseGeocodeFromLatLng(LatLng position) async {
    try {
      return await GooglePlacesLookup.reverseGeocode(
        latitude: position.latitude,
        longitude: position.longitude,
      );
    } on GooglePlacesLookupException catch (error) {
      debugPrint(
        'Reverse geocode error: ${error.status ?? 'unknown'}: ${error.message}',
      );
      return null;
    } catch (error) {
      debugPrint('Reverse geocode error: $error');
      return null;
    }
  }

  Future<List<PlaceSuggestion>> _searchPlaceSuggestions(
    String query, {
    LatLng? near,
  }) async {
    return GooglePlacesLookup.autocomplete(
      query: query,
      nearLatitude: near?.latitude,
      nearLongitude: near?.longitude,
    );
  }

  Future<Map<String, dynamic>?> _fetchPlaceDetails(String placeId) async {
    try {
      return await GooglePlacesLookup.details(placeId);
    } on GooglePlacesLookupException catch (error) {
      debugPrint(
        'Place details error: ${error.status ?? 'unknown'}: ${error.message}',
      );
      return null;
    } catch (error) {
      debugPrint('Place details error: $error');
      return null;
    }
  }

  Future<LatLng> _resolveInitialMapCenter() async {
    if (_businessLatitude != null && _businessLongitude != null) {
      return LatLng(_businessLatitude!, _businessLongitude!);
    }

    final servicesEnabled = await Geolocator.isLocationServiceEnabled();
    if (!servicesEnabled) {
      return const LatLng(10.4806, -66.9036);
    }

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.denied ||
        permission == LocationPermission.deniedForever) {
      return const LatLng(10.4806, -66.9036);
    }

    try {
      final position = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
        ),
      ).timeout(const Duration(seconds: 4));
      return LatLng(position.latitude, position.longitude);
    } catch (_) {
      return const LatLng(10.4806, -66.9036);
    }
  }

  Future<void> _openAddressPlacePicker() async {
    final initial = await _resolveInitialMapCenter();
    if (!mounted) {
      return;
    }
    LatLng selected = initial;
    String previewAddress = _addressController.text.trim();
    final searchController = TextEditingController(text: previewAddress);
    bool resolvingAddress = false;
    bool searchingPlaces = false;
    int geocodeRequestId = 0;
    Timer? geocodeDebounce;
    Timer? searchDebounce;
    LatLng? lastGeocodedPoint;
    List<PlaceSuggestion> placeSuggestions = <PlaceSuggestion>[];
    final mapController = Completer<GoogleMapController>();

    final picked = await showModalBottomSheet<_PickedBusinessLocation>(
      context: context,
      isScrollControlled: true,
      enableDrag: false,
      useSafeArea: true,
      backgroundColor: const Color(0xFF0E0A1E),
      builder: (sheetContext) {
        return StatefulBuilder(
          builder: (context, setSheetState) {
            bool movedEnough(LatLng from, LatLng to) {
              final meters = Geolocator.distanceBetween(
                from.latitude,
                from.longitude,
                to.latitude,
                to.longitude,
              );
              return meters >= 18;
            }

            Future<void> syncAddress() async {
              final requestId = ++geocodeRequestId;
              setSheetState(() => resolvingAddress = true);
              final resolved = await _reverseGeocodeFromLatLng(selected);
              if (!context.mounted) {
                return;
              }
              if (requestId != geocodeRequestId) {
                return;
              }
              setSheetState(() {
                resolvingAddress = false;
                if (resolved != null && resolved.isNotEmpty) {
                  previewAddress = resolved;
                  searchController.text = resolved;
                }
                lastGeocodedPoint = selected;
              });
            }

            Future<void> searchPlaces(String value) async {
              final query = value.trim();
              if (query.length < 3) {
                if (!context.mounted) {
                  return;
                }
                setSheetState(() {
                  searchingPlaces = false;
                  placeSuggestions = <PlaceSuggestion>[];
                });
                return;
              }

              setSheetState(() => searchingPlaces = true);
              try {
                final suggestions = await _searchPlaceSuggestions(
                  query,
                  near: selected,
                );
                if (!context.mounted) {
                  return;
                }
                setSheetState(() {
                  searchingPlaces = false;
                  placeSuggestions = suggestions;
                });
              } on GooglePlacesLookupException catch (error) {
                debugPrint(
                  'Place search error: ${error.status ?? 'unknown'}: ${error.message}',
                );
                if (!context.mounted) {
                  return;
                }
                setSheetState(() {
                  searchingPlaces = false;
                  placeSuggestions = <PlaceSuggestion>[];
                });
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text(
                      'No se pudieron cargar sugerencias. Intenta de nuevo.',
                    ),
                  ),
                );
              } catch (error) {
                debugPrint('Place search error: $error');
                if (!context.mounted) {
                  return;
                }
                setSheetState(() {
                  searchingPlaces = false;
                  placeSuggestions = <PlaceSuggestion>[];
                });
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text(
                      'No se pudieron cargar sugerencias. Intenta de nuevo.',
                    ),
                  ),
                );
              }
            }

            Future<void> selectSuggestion(PlaceSuggestion suggestion) async {
              final details = await _fetchPlaceDetails(suggestion.placeId);
              if (details == null || !context.mounted) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'No se pudo abrir esa ubicacion. Prueba otra sugerencia.',
                      ),
                    ),
                  );
                }
                return;
              }

              final geometry = details['geometry'] is Map
                  ? Map<String, dynamic>.from(details['geometry'] as Map)
                  : <String, dynamic>{};
              final location = geometry['location'] is Map
                  ? Map<String, dynamic>.from(geometry['location'] as Map)
                  : <String, dynamic>{};
              final lat = _toDoubleOrNull(location['lat']);
              final lng = _toDoubleOrNull(location['lng']);
              if (lat == null || lng == null) {
                return;
              }

              final controller = await mapController.future;
              selected = LatLng(lat, lng);
              await controller.animateCamera(
                CameraUpdate.newCameraPosition(
                  CameraPosition(target: selected, zoom: 18),
                ),
              );

              final specific =
                  formatSpecificAddress(details) ?? suggestion.description;
              if (!context.mounted) {
                return;
              }
              setSheetState(() {
                previewAddress = specific;
                searchController.text = specific;
                placeSuggestions = <PlaceSuggestion>[];
              });
              unawaited(syncAddress());
            }

            Future<void> moveToCurrentLocation() async {
              final servicesEnabled =
                  await Geolocator.isLocationServiceEnabled();
              if (!servicesEnabled) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'Activa el GPS para usar tu ubicacion actual.',
                      ),
                    ),
                  );
                }
                return;
              }

              var permission = await Geolocator.checkPermission();
              if (permission == LocationPermission.denied) {
                permission = await Geolocator.requestPermission();
              }

              if (permission == LocationPermission.denied ||
                  permission == LocationPermission.deniedForever) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'Permiso de ubicacion denegado. Habilitalo para centrar el mapa.',
                      ),
                    ),
                  );
                }
                return;
              }

              try {
                final position = await Geolocator.getCurrentPosition(
                  locationSettings: const LocationSettings(
                    accuracy: LocationAccuracy.high,
                  ),
                );

                final controller = await mapController.future;
                final target = LatLng(position.latitude, position.longitude);
                selected = target;
                await controller.animateCamera(
                  CameraUpdate.newCameraPosition(
                    CameraPosition(target: target, zoom: 18),
                  ),
                );
                await syncAddress();
              } catch (_) {
                if (context.mounted) {
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text(
                        'No se pudo obtener tu ubicacion actual en este momento.',
                      ),
                    ),
                  );
                }
              }
            }

            return SizedBox(
              height: MediaQuery.of(context).size.height * 0.86,
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 10),
                    child: Row(
                      children: [
                        IconButton(
                          onPressed: () => Navigator.of(context).pop(),
                          icon: const Icon(
                            Icons.close_rounded,
                            color: _setupTextHigh,
                          ),
                        ),
                        const Expanded(
                          child: Text(
                            'Ubica tu negocio en el mapa',
                            style: TextStyle(
                              color: _setupTextHigh,
                              fontSize: 16,
                              fontWeight: FontWeight.w700,
                            ),
                            textAlign: TextAlign.center,
                          ),
                        ),
                        const SizedBox(width: 48),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                    child: TextField(
                      controller: searchController,
                      style: const TextStyle(color: _setupTextHigh),
                      decoration: InputDecoration(
                        hintText: 'Buscar direccion o lugar',
                        hintStyle: const TextStyle(color: _setupTextLow),
                        prefixIcon: const Icon(
                          Icons.search_rounded,
                          color: _setupTextLow,
                        ),
                        suffixIcon: searchingPlaces
                            ? const Padding(
                                padding: EdgeInsets.all(12),
                                child: SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                ),
                              )
                            : (searchController.text.trim().isEmpty
                                  ? null
                                  : IconButton(
                                      onPressed: () {
                                        searchController.clear();
                                        setSheetState(() {
                                          placeSuggestions =
                                              <PlaceSuggestion>[];
                                        });
                                      },
                                      icon: const Icon(
                                        Icons.clear_rounded,
                                        color: _setupTextLow,
                                      ),
                                    )),
                        filled: true,
                        fillColor: const Color(0xFF17122E),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        focusedBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: BorderSide(color: _palette.primary),
                        ),
                      ),
                      onChanged: (value) {
                        searchDebounce?.cancel();
                        searchDebounce = Timer(
                          const Duration(milliseconds: 300),
                          () => unawaited(searchPlaces(value)),
                        );
                      },
                    ),
                  ),
                  if (placeSuggestions.isNotEmpty)
                    Container(
                      margin: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                      constraints: const BoxConstraints(maxHeight: 180),
                      decoration: BoxDecoration(
                        color: const Color(0xFF17122E),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF3B2F63)),
                      ),
                      child: ListView.separated(
                        shrinkWrap: true,
                        itemCount: placeSuggestions.length,
                        separatorBuilder: (_, _) =>
                            const Divider(height: 1, color: Color(0xFF2A2145)),
                        itemBuilder: (context, index) {
                          final item = placeSuggestions[index];
                          return ListTile(
                            dense: true,
                            leading: const Icon(
                              Icons.place_rounded,
                              size: 18,
                              color: _setupTextLow,
                            ),
                            title: Text(
                              item.description,
                              style: const TextStyle(
                                color: _setupTextHigh,
                                fontSize: 12,
                              ),
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                            ),
                            onTap: () {
                              unawaited(selectSuggestion(item));
                            },
                          );
                        },
                      ),
                    ),
                  Expanded(
                    child: Stack(
                      alignment: Alignment.center,
                      children: [
                        GoogleMapsSdkGate(
                          loading: const SizedBox.expand(
                            child: ColoredBox(color: Color(0xFFE9EEF5)),
                          ),
                          child: GoogleMap(
                            initialCameraPosition: CameraPosition(
                              target: initial,
                              zoom: _businessLatitude == null ? 14 : 17,
                            ),
                            onMapCreated: (controller) {
                              if (!mapController.isCompleted) {
                                mapController.complete(controller);
                              }
                              unawaited(syncAddress());
                            },
                            myLocationButtonEnabled: false,
                            myLocationEnabled: false,
                            zoomControlsEnabled: false,
                            onCameraMove: (position) {
                              selected = position.target;
                            },
                            onCameraIdle: () {
                              if (lastGeocodedPoint != null &&
                                  !movedEnough(lastGeocodedPoint!, selected)) {
                                return;
                              }
                              geocodeDebounce?.cancel();
                              geocodeDebounce = Timer(
                                const Duration(milliseconds: 350),
                                () => unawaited(syncAddress()),
                              );
                            },
                          ),
                        ),
                        const IgnorePointer(
                          child: Icon(
                            Icons.location_on_rounded,
                            size: 48,
                            color: Color(0xFFEF4444),
                          ),
                        ),
                        Positioned(
                          top: 12,
                          right: 12,
                          child: Material(
                            color: const Color(0xFF17122E),
                            borderRadius: BorderRadius.circular(12),
                            child: IconButton(
                              tooltip: 'Usar mi ubicacion',
                              onPressed: () {
                                unawaited(moveToCurrentLocation());
                              },
                              icon: const Icon(
                                Icons.my_location_rounded,
                                color: _setupTextHigh,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  SafeArea(
                    top: false,
                    child: Container(
                      width: double.infinity,
                      padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                      decoration: const BoxDecoration(
                        color: Color(0xFF17122E),
                        border: Border(
                          top: BorderSide(color: Color(0xFF3B2F63)),
                        ),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            resolvingAddress
                                ? 'Buscando direccion...'
                                : (previewAddress.isEmpty
                                      ? 'Mueve el mapa para elegir el punto exacto'
                                      : previewAddress),
                            style: const TextStyle(
                              color: _setupTextHigh,
                              fontSize: 12,
                            ),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Coordenadas: ${selected.latitude.toStringAsFixed(6)}, ${selected.longitude.toStringAsFixed(6)}',
                            style: const TextStyle(
                              color: _setupTextLow,
                              fontSize: 11,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              const Icon(
                                Icons.info_outline_rounded,
                                size: 14,
                                color: _setupTextLow,
                              ),
                              const SizedBox(width: 6),
                              const Expanded(
                                child: Text(
                                  'Ajusta el pin al centro antes de confirmar.',
                                  style: TextStyle(
                                    color: _setupTextLow,
                                    fontSize: 11,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          SizedBox(
                            width: double.infinity,
                            child: FilledButton.icon(
                              onPressed: () async {
                                FocusScope.of(context).unfocus();
                                var resolvedAddress = previewAddress.trim();
                                if (resolvedAddress.isEmpty) {
                                  final onDemandAddress =
                                      await _reverseGeocodeFromLatLng(selected);
                                  if (onDemandAddress != null &&
                                      onDemandAddress.trim().isNotEmpty) {
                                    resolvedAddress = onDemandAddress.trim();
                                  }
                                }
                                if (!context.mounted) {
                                  return;
                                }
                                final previousAddress = _addressController.text
                                    .trim();
                                Navigator.of(context).pop(
                                  _PickedBusinessLocation(
                                    latitude: selected.latitude,
                                    longitude: selected.longitude,
                                    address: resolvedAddress.isNotEmpty
                                        ? resolvedAddress
                                        : (previousAddress.isNotEmpty
                                              ? previousAddress
                                              : 'Punto seleccionado en el mapa'),
                                  ),
                                );
                              },
                              icon: const Icon(Icons.check_circle_rounded),
                              label: const Text('Confirmar ubicacion'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );

    geocodeDebounce?.cancel();
    searchDebounce?.cancel();

    if (picked == null || !mounted) {
      return;
    }

    setState(() {
      _businessLatitude = picked.latitude;
      _businessLongitude = picked.longitude;
      _addressController.text = picked.address;
    });
    await _saveDraft();
  }

  Future<void> _openMenuScan() async {
    await _openMenuAiSetup(MagicOnboardingInputMode.camera);
  }

  Future<void> _openMenuFileImport() async {
    await _openMenuAiSetup(MagicOnboardingInputMode.fileImport);
  }

  Future<void> _openMenuPromptSetup() async {
    await _openMenuAiSetup(MagicOnboardingInputMode.textPrompt);
  }

  Future<void> _openMenuAiSetup(MagicOnboardingInputMode inputMode) async {
    final comercioId = await _ensureComercioIdForGemini();
    if (!mounted) {
      return;
    }
    if (comercioId.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Completa y guarda los datos base antes de crear el menu con IA.',
          ),
        ),
      );
      return;
    }

    SupabaseConfig.setCurrentComercioId(
      comercioId,
      slug: _normalizeSlug(_slugController.text),
    );

    final result = await Navigator.of(context).push<MagicOnboardingResult>(
      MaterialPageRoute(
        builder: (_) => MagicOnboardingScreen(inputMode: inputMode),
      ),
    );

    if (!mounted || result == null) {
      return;
    }

    setState(() {
      _menuScanCompleted = true;
      _menuAiSetupMode = switch (inputMode) {
        MagicOnboardingInputMode.fileImport => _menuAiModeFileImport,
        MagicOnboardingInputMode.textPrompt => _menuAiModeTextPrompt,
        MagicOnboardingInputMode.camera => _menuAiModeScan,
      };
      _manualMenuSetupSelected = false;
      _scanCreatedCategories = result.createdCategories;
      _scanCreatedProducts = result.createdProducts;
      _scanCatalogName = result.catalog.nombre;
      _aiImageGenerationMessage = result.requestAiProductImages
          ? 'Preparando cola de imagenes IA para productos nuevos...'
          : 'Generacion de imagenes IA omitida en onboarding.';
      _aiImageGenerationMessageIsError = false;
      if (_menuCatalogCount <= 0) {
        _menuCatalogCount = 1;
      }
    });
    await _refreshMenuCatalogCount(comercioId);
    await _saveDraft();

    if (result.requestAiProductImages) {
      unawaited(_startOnboardingAiImageGeneration(comercioId, result));
    }
  }

  Future<void> _startOnboardingAiImageGeneration(
    String comercioId,
    MagicOnboardingResult result,
  ) async {
    final catalogId = result.catalog.id.trim();
    if (catalogId.isEmpty) {
      return;
    }

    try {
      final queued = await _aiImageService.enqueueOnboardingImages(
        comercioId: comercioId,
        catalogId: catalogId,
      );
      final enqueuedJobs = (queued['enqueued_jobs'] as num?)?.toInt() ?? 0;
      final backendMessage = queued['message']?.toString().trim() ?? '';
      final statusMessage = enqueuedJobs > 0
          ? 'Imagenes IA en cola para $enqueuedJobs productos. Se procesaran en segundo plano.'
          : (backendMessage.isNotEmpty
                ? formatAiImageUserMessage(backendMessage)
                : 'No habia productos pendientes para generar imagen IA.');

      if (!mounted) {
        return;
      }

      setState(() {
        _aiImageGenerationMessage = statusMessage;
        _aiImageGenerationMessageIsError = false;
      });

      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(statusMessage)));
    } catch (error) {
      if (!mounted) {
        return;
      }

      final message = formatAiImageUserMessage(
        error.toString().replaceFirst('Bad state: ', ''),
      );
      final isLimit = isAiImageOnboardingLimitMessage(message);
      setState(() {
        _aiImageGenerationMessage = message;
        _aiImageGenerationMessageIsError = !isLimit;
      });

      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(message)));
    }
  }

  Future<void> _refreshMenuCatalogCount(String comercioId) async {
    final trimmedId = comercioId.trim();
    if (trimmedId.isEmpty) {
      return;
    }

    try {
      final rows = await Supabase.instance.client
          .from('catalogos')
          .select('id')
          .eq('comercio_id', trimmedId);

      final menuCount = (rows as List<dynamic>).length;
      if (!mounted) {
        return;
      }

      setState(() {
        _menuCatalogCount = menuCount;
        if (!_menuScanCompleted) {
          _manualMenuSetupSelected = menuCount > 0;
        }
      });
    } catch (_) {
      // Ignore counting errors to avoid blocking setup flow.
    }
  }

  Future<void> _openManualMenuSetup() async {
    final comercioId = await _ensureComercioIdForGemini();
    if (!mounted) {
      return;
    }
    if (comercioId.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Completa y guarda los datos base antes de crear manualmente.',
          ),
        ),
      );
      return;
    }

    SupabaseConfig.setCurrentComercioId(
      comercioId,
      slug: _normalizeSlug(_slugController.text),
    );

    await Navigator.of(
      context,
    ).push(MaterialPageRoute(builder: (_) => const CategoryListScreen()));

    await _refreshMenuCatalogCount(comercioId);

    if (!mounted) {
      return;
    }
    setState(() {
      if (!_menuScanCompleted && _menuCatalogCount > 0) {
        _manualMenuSetupSelected = true;
      }
      if (!_menuScanCompleted &&
          _scanCatalogName.isEmpty &&
          _menuCatalogCount > 0) {
        _scanCatalogName = _menuCatalogCount == 1
            ? '1 menu manual'
            : '$_menuCatalogCount menus manuales';
      }
    });

    if (_menuCatalogCount == 0 && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Aun no hay menus creados. Crea al menos 1 para completar este paso.',
          ),
        ),
      );
    }

    await _saveDraft();
  }

  Future<void> _openMenuPreview() async {
    final comercioId = (_editingComercioId ?? '').trim();
    if (comercioId.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Completa el paso Menu para crear el negocio antes de previsualizar.',
          ),
        ),
      );
      return;
    }

    final accessToken =
        Supabase.instance.client.auth.currentSession?.accessToken.trim() ?? '';
    if (accessToken.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Tu sesion expiro. Vuelve a iniciar sesion para ver la vista previa.',
          ),
        ),
      );
      return;
    }

    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (_) => const Center(
        child: SizedBox(
          width: 42,
          height: 42,
          child: CircularProgressIndicator(strokeWidth: 2.6),
        ),
      ),
    );

    try {
      await _persistDraftForMenuPreview();
      if (!mounted) {
        return;
      }
      Navigator.of(context, rootNavigator: true).pop();

      final previewUri = AppLinks.ownerMenuPreviewUri(
        comercioId: comercioId,
        accessToken: accessToken,
      );
      await Navigator.of(context).push<void>(
        MaterialPageRoute<void>(
          builder: (_) => NextMenuPreviewScreen(previewUrl: previewUri),
        ),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      Navigator.of(context, rootNavigator: true).pop();
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'No se pudo abrir la vista previa: ${error.toString().replaceFirst('Exception: ', '')}',
          ),
        ),
      );
    }
  }

  /// Persists current onboarding branding/ops without publishing (en_linea untouched).
  Future<void> _persistDraftForMenuPreview() async {
    final user = Supabase.instance.client.auth.currentUser;
    if (user == null) {
      throw StateError('Debes iniciar sesion para previsualizar el menu.');
    }

    final logoUrl = _selectedLogoUrl.trim().isEmpty
        ? null
        : _selectedLogoUrl.trim();
    await _upsertComercio(user: user, logoUrl: logoUrl);
    await _persistPaletteChanges();
  }

  Future<void> _nextStep() async {
    _ensureCurrentStepInFlow();

    if (_isStandaloneSettings) {
      await _saveSettingsSection();
      return;
    }

    if (_step == _SetupStep.checkout) {
      _syncActiveCurrencyDataFromController();
    }

    if (_step == _SetupStep.identity && !_canContinueIdentity()) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _identityContinueBlocker() ??
                'Completa nombre, URL disponible y logo.',
          ),
        ),
      );
      return;
    }

    if (_step == _SetupStep.checkout && _selectedCurrencies.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Selecciona al menos 1 moneda de cobro.')),
      );
      return;
    }

    if (_step == _SetupStep.checkout && !_hasPrimaryCurrencySelected) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Selecciona la moneda principal.')),
      );
      return;
    }

    if (_step == _SetupStep.checkout && !_isExchangeRateConfigured()) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Configura una tasa de cambio antes de continuar.'),
        ),
      );
      return;
    }

    if (_step == _SetupStep.checkout) {
      final paymentIssue = _paymentDetailsIssueMessage();
      if (paymentIssue != null) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(paymentIssue)));
        return;
      }
    }

    if (_step == _SetupStep.operation) {
      final operationMessage = _operationValidationMessage();
      if (operationMessage != null) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(operationMessage)));
        return;
      }
    }

    if (!widget.businessConfigOnly &&
        _step == _SetupStep.scan &&
        !_hasMenuSetupCompleted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Completa el escaneo o elige creacion manual antes de continuar.',
          ),
        ),
      );
      return;
    }

    if (_step == _SetupStep.style &&
        (_editingComercioId ?? '').trim().isNotEmpty) {
      await _persistPaletteChanges();
    }

    if (_isLastStepInFlow) {
      await _saveBusiness();
      return;
    }

    final nextStep = _activeSteps[_currentStepFlowIndex + 1];
    setState(() {
      _step = nextStep;
    });
    await _saveDraft();

    if (nextStep == _SetupStep.checkout) {
      unawaited(_loadMarketRates(applyToCurrentAutoRate: true));
      unawaited(_suggestExchangeRate());
    }
  }

  Future<void> _saveSettingsSection() async {
    if (_saving) return;
    if (!MerchantSession.canManageSettings) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            MerchantSession.deniedMessage('editar la configuración'),
          ),
        ),
      );
      return;
    }

    final comercioId = (_editingComercioId ?? '').trim();
    if (comercioId.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('No se encontró el negocio que quieres editar.'),
        ),
      );
      return;
    }

    setState(() => _saving = true);
    try {
      switch (widget.settingsSection!) {
        case MerchantBusinessSettingsSection.profile:
          final name = _nameController.text.trim();
          final slug = _normalizeSlug(_slugController.text);
          if (name.length < 3 || slug.length < 3 || !_isSlugFormatValid(slug)) {
            throw const FormatException(
              'Revisa el nombre y el enlace público.',
            );
          }
          await _checkSlugAvailability(slug);
          if (!mounted) return;
          if (!_isSlugAvailable) {
            throw const FormatException(
              'Ese enlace ya está en uso. Prueba otro.',
            );
          }
          final user = Supabase.instance.client.auth.currentUser;
          if (user == null) {
            throw const FormatException(
              'Tu sesión expiró. Inicia sesión de nuevo.',
            );
          }
          final logoUrl = await _uploadLogoIfNeeded(user);
          await _writeComercioFields(
            <String, dynamic>{
              'nombre': name,
              'slug': slug,
              'categoria': _selectedCategory,
              'logo_url': logoUrl,
              'branding_ia': _buildBrandingIaPayload(),
            },
            removable: <String>{'categoria', 'logo_url', 'branding_ia'},
          );
          break;
        case MerchantBusinessSettingsSection.appearance:
          await _writeComercioFields(
            <String, dynamic>{
              ..._paletteFieldsPayload(),
              'menu_layout': _selectedLayoutId,
              'menu_footer': _selectedFooter,
            },
            removable: <String>{
              'menu_palette',
              'menu_palette_primary',
              'menu_palette_accent',
              'menu_palette_surface',
              'menu_palette_text',
              'menu_theme_mode',
              'color_principal',
              'branding_ia',
              'menu_font',
              'menu_layout',
              'menu_footer',
            },
          );
          break;
        case MerchantBusinessSettingsSection.payments:
          _syncActiveCurrencyDataFromController();
          if (_selectedCurrencies.isEmpty || !_hasPrimaryCurrencySelected) {
            throw const FormatException(
              'Selecciona una moneda de cobro principal.',
            );
          }
          if (!_isExchangeRateConfigured()) {
            throw const FormatException(
              'Configura una tasa de cambio antes de guardar.',
            );
          }
          final paymentIssue = _paymentDetailsIssueMessage();
          if (paymentIssue != null) {
            throw FormatException(paymentIssue);
          }
          final methods = _selectedCurrencies
              .expand(_selectedPaymentsForCurrency)
              .toSet();
          final defaultMethod = methods.isNotEmpty ? methods.first : 'Efectivo';
          var quotedRate = 1.0;
          for (final currency in _selectedCurrencies) {
            if (currency == _baseCurrency) continue;
            final rate = _effectiveExchangeRateForCurrency(currency);
            if (rate > quotedRate) quotedRate = rate;
          }
          await _writeComercioFields(
            <String, dynamic>{
              'moneda': _baseCurrency,
              'tasa_cambio_pesos': _baseCurrency == 'COP' && quotedRate > 0
                  ? quotedRate
                  : null,
              'metodo_pago_predeterminado': defaultMethod,
              'metodos_pago': methods.toList(),
            },
            removable: <String>{
              'moneda',
              'tasa_cambio_pesos',
              'metodo_pago_predeterminado',
              'metodos_pago',
            },
          );
          await _syncPaymentMethods(comercioId);
          await _persistCheckoutBranding(comercioId);
          break;
        case MerchantBusinessSettingsSection.operations:
          final message = _operationValidationMessage();
          if (message != null) throw FormatException(message);
          if (_orderManagementMode == 'whatsapp_manual' &&
              !_receiveOrdersOnWhatsapp) {
            throw const FormatException(
              'Activa la recepción por WhatsApp y configura un número válido para usar gestión manual.',
            );
          }
          await _writeComercioFields(
            <String, dynamic>{
              'whatsapp': _whatsappE164.isEmpty ? null : _whatsappE164,
              'recibe_pedidos_whatsapp': _receiveOrdersOnWhatsapp,
              'direccion': _composeAddressWithNote().isEmpty
                  ? null
                  : _composeAddressWithNote(),
              'latitud': _isVirtualBusiness ? null : _businessLatitude,
              'longitud': _isVirtualBusiness ? null : _businessLongitude,
              'negocio_virtual': _isVirtualBusiness,
              'estados_operacion': _persistedOperatingStates(),
              'permite_delivery': _allowDelivery,
              if (_publicDirectoryUiEnabled)
                'mostrar_en_directorio_publico': _showOnPublicDirectory,
              'branding_ia': _buildBrandingIaPayload(),
            },
            removable: <String>{
              'whatsapp',
              'recibe_pedidos_whatsapp',
              'direccion',
              'latitud',
              'longitud',
              'negocio_virtual',
              'estados_operacion',
              'permite_delivery',
              'mostrar_en_directorio_publico',
              'branding_ia',
            },
          );
          await _saveWhatsappOrderFormat(comercioId);
          break;
      }

      if (mounted) await _openCompletionActions();
    } on FormatException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } on PostgrestException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('No se pudo guardar: ${error.message}')),
        );
      }
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'No se pudo guardar esta sección. Inténtalo de nuevo.',
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Color _colorFromPaletteInt(int value) {
    if (value > 0x7FFFFFFF) {
      return Color(value);
    }
    return ColorArgbCodec.toColor(value);
  }

  String _colorToHex(Color color) {
    final argb = color.toARGB32();
    final red = ((argb >> 16) & 0xFF)
        .toRadixString(16)
        .padLeft(2, '0')
        .toUpperCase();
    final green = ((argb >> 8) & 0xFF)
        .toRadixString(16)
        .padLeft(2, '0')
        .toUpperCase();
    final blue = (argb & 0xFF).toRadixString(16).padLeft(2, '0').toUpperCase();
    return '#$red$green$blue';
  }

  Color? _tryParseHexColor(String raw) {
    final normalized = raw.trim().replaceAll('#', '');
    if (!RegExp(r'^[0-9A-Fa-f]{6}$').hasMatch(normalized)) {
      return null;
    }
    return Color(int.parse('FF$normalized', radix: 16));
  }

  Map<String, dynamic> _toStringDynamicMap(dynamic value) {
    if (value is Map<String, dynamic>) {
      return value;
    }
    if (value is Map) {
      return value.map((key, item) => MapEntry('$key', item));
    }
    return <String, dynamic>{};
  }

  DateTime? _parseUtcTimestampToLocal(dynamic value) {
    final raw = value?.toString().trim() ?? '';
    if (raw.isEmpty) {
      return null;
    }
    return DateTime.tryParse(raw)?.toLocal();
  }

  Future<String> _ensureComercioIdForGemini() async {
    final current = (_editingComercioId ?? '').trim();
    if (current.isNotEmpty) {
      return current;
    }

    final user = Supabase.instance.client.auth.currentUser;
    if (user == null || !_canContinueIdentity()) {
      return '';
    }

    try {
      final comercio = await _upsertComercio(user: user, logoUrl: null);
      final createdId = comercio.id.trim();
      if (createdId.isEmpty) {
        return '';
      }
      _editingComercioId = createdId;
      return createdId;
    } catch (_) {
      return '';
    }
  }

  double _parseExchangeRate(dynamic value) {
    if (value is num) {
      return value.toDouble();
    }

    final raw = value?.toString().trim() ?? '';
    if (raw.isEmpty) {
      return 0;
    }

    final cleaned = raw.replaceAll(RegExp(r'[^0-9,.-]'), '');
    if (cleaned.isEmpty) {
      return 0;
    }

    final lastComma = cleaned.lastIndexOf(',');
    final lastDot = cleaned.lastIndexOf('.');
    final decimalIndex = lastComma > lastDot ? lastComma : lastDot;

    if (decimalIndex >= 0) {
      final integerPart = cleaned
          .substring(0, decimalIndex)
          .replaceAll(RegExp(r'[,.]'), '');
      final fractionalPart = cleaned
          .substring(decimalIndex + 1)
          .replaceAll(RegExp(r'[,.]'), '');
      final normalized =
          '${integerPart.isEmpty ? '0' : integerPart}.${fractionalPart.isEmpty ? '0' : fractionalPart}';
      return double.tryParse(normalized) ?? 0;
    }

    return double.tryParse(cleaned.replaceAll(RegExp(r'[,.]'), '')) ?? 0;
  }

  // Rates are always shown rounded to 2 decimals, for every currency.
  int _exchangeRateFractionDigits(double value) => 2;

  String _formatExchangeRate(double value) {
    if (value <= 0) {
      return '';
    }
    return value.toStringAsFixed(2);
  }

  /// Persists quote-per-base into `_exchangeRateByCurrency`.
  ///
  /// Tiny rates (e.g. USD-per-COP ≈ 0.00025) must keep full precision —
  /// `_formatExchangeRate` would turn them into `"0.00"` and the inverse
  /// COP→USD field would load empty.
  String _persistExchangeRateValue(double rate) {
    if (rate <= 0 || !rate.isFinite) {
      return '';
    }
    // Quote-per-COP (USD/VES) is often < 1; 2 dp would distort 1/2.8 → 0.36.
    if (rate < 1) {
      return _storeCanonicalExchangeRate(rate);
    }
    return _formatExchangeRate(rate);
  }

  String _formatExchangeRateMasked(double value) {
    if (value <= 0) {
      return '';
    }
    final fixed = value.toStringAsFixed(2);
    final parts = fixed.split('.');
    final integerPart = parts[0].replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (_) => ',',
    );
    return '$integerPart.${parts[1]}';
  }

  /// COP→USD / COP→VES are stored as quote-per-1-COP (often < 1), but
  /// merchants think in "3200 COP = 1 USD" / "2,8 COP = 1 VES". This flag
  /// only flips the manual field / summary presentation; canonical storage
  /// stays quote-per-base.
  bool _usesInverseManualRateUi(String baseCurrency, String quoteCurrency) {
    return baseCurrency == 'COP' &&
        (quoteCurrency == 'USD' || quoteCurrency == 'VES');
  }

  /// True when [rate] must not replace the merchant's established manual
  /// value in `_exchangeRateByCurrency` (Auto uses live sources for display).
  bool _shouldPreserveManualExchangeRate(String currency) {
    if (!_requiresExchangeRateForCurrency(currency)) {
      return false;
    }
    final existing = _parseExchangeRate(_exchangeRateByCurrency[currency]);
    if (existing <= 0) {
      return false;
    }
    // Always preserve once a positive rate exists — Auto must not clobber it.
    return true;
  }

  String _storeCanonicalExchangeRate(double rate) {
    if (rate <= 0 || !rate.isFinite) {
      return '';
    }
    // Keep full precision for tiny USD-per-COP values (2 dp would become 0.00).
    var text = rate.toStringAsFixed(12);
    if (text.contains('.')) {
      text = text.replaceFirst(RegExp(r'0+$'), '');
      text = text.replaceFirst(RegExp(r'\.$'), '');
    }
    return text;
  }

  /// Map/controller bridge: display text → canonical quote-per-base string.
  String _canonicalRateTextFromInput(
    String input, {
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    final entered = _parseExchangeRate(input);
    if (entered <= 0) {
      return input.trim();
    }
    if (_usesInverseManualRateUi(baseCurrency, quoteCurrency)) {
      final canonical = 1 / entered;
      return _storeCanonicalExchangeRate(canonical);
    }
    return input.trim();
  }

  /// Canonical quote-per-base string → what the merchant types in the field.
  String _inputTextFromCanonicalRate(
    String stored, {
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    final rate = _parseExchangeRate(stored);
    if (rate <= 0) {
      return '';
    }
    if (_usesInverseManualRateUi(baseCurrency, quoteCurrency)) {
      final inverse = 1 / rate;
      if (!inverse.isFinite || inverse <= 0) {
        return '';
      }
      return _formatExchangeRateMasked(inverse);
    }
    return stored;
  }

  /// Writes a canonical quote-per-base rate into the map and, when active,
  /// into the text field using the friendly display form.
  ///
  /// When [preserveManualIfSet] is true (default for Auto-driven updates),
  /// an existing positive manual rate is left untouched so switching
  /// Manual→Auto→Manual (or refreshing market rates) cannot silently
  /// replace e.g. 2,8 COP/VES with the live 0,33 source.
  void _setCanonicalExchangeRateForCurrency(
    String currency,
    double rate, {
    bool preserveManualIfSet = false,
  }) {
    if (rate <= 0 || !rate.isFinite) {
      return;
    }
    if (preserveManualIfSet && _shouldPreserveManualExchangeRate(currency)) {
      // Keep map; only refresh the visible field when this currency is active
      // and we are in Manual (Auto hides the field / uses live summary).
      if (currency == _currentCurrency &&
          _exchangeRateMode == _exchangeModeManual) {
        final stored = _exchangeRateByCurrency[currency] ?? '';
        final display = _inputTextFromCanonicalRate(
          stored,
          baseCurrency: _baseCurrency,
          quoteCurrency: currency,
        );
        _exchangeRateController.value = TextEditingValue(
          text: display,
          selection: TextSelection.collapsed(offset: display.length),
        );
      }
      return;
    }
    final stored = _usesInverseManualRateUi(_baseCurrency, currency)
        ? _storeCanonicalExchangeRate(rate)
        : (rate < 0.01
              ? _storeCanonicalExchangeRate(rate)
              : _formatExchangeRateMasked(rate));
    _exchangeRateByCurrency[currency] = stored;
    if (_parseExchangeRate(stored) > 0) {
      _stashedManualExchangeRateByCurrency.putIfAbsent(currency, () => stored);
    }
    if (currency == _currentCurrency) {
      final display = _inputTextFromCanonicalRate(
        stored,
        baseCurrency: _baseCurrency,
        quoteCurrency: currency,
      );
      _exchangeRateController.value = TextEditingValue(
        text: display,
        selection: TextSelection.collapsed(offset: display.length),
      );
    }
  }

  int _exchangeRateInputDecimalDigits(String quoteCurrency) {
    final configured = _parseExchangeRate(
      _exchangeRateByCurrency[quoteCurrency],
    );
    if (configured > 0) {
      return _exchangeRateFractionDigits(configured);
    }

    final auto = _rateForSource(
      _exchangeRateSource,
      quoteCurrency: quoteCurrency,
    );
    if (auto > 0) {
      return _exchangeRateFractionDigits(auto);
    }

    final fallback = _defaultExchangeRateFor(quoteCurrency);
    return _exchangeRateFractionDigits(fallback);
  }

  String _currencyLabel(String code) {
    return switch (code) {
      'USD' => 'Dolares',
      'VES' => 'Bs',
      'COP' => 'Pesos Colombianos',
      'EUR' => 'Euros',
      _ => code,
    };
  }

  IconData _paymentMethodIcon(String method) {
    return switch (method) {
      'Efectivo' => Icons.payments_rounded,
      'Transferencia' => Icons.account_balance_wallet_rounded,
      'Cashea' => Icons.credit_score_rounded,
      _ => Icons.payments_outlined,
    };
  }

  String _paymentMethodLabel(String method) {
    return switch (method) {
      'Transferencia' => 'Pagos digitales',
      'Cashea' => 'Cashea',
      _ => method,
    };
  }

  double _usdToCurrencyRate(String currency) {
    return switch (currency) {
      'USD' => 1,
      'VES' => 477.1488,
      'COP' => 4000,
      'EUR' => 0.92,
      _ => 1,
    };
  }

  double _defaultExchangeRateForPair({
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    if (baseCurrency == quoteCurrency) {
      return 1;
    }
    final usdToBase = _usdToCurrencyRate(baseCurrency);
    final usdToQuote = _usdToCurrencyRate(quoteCurrency);
    if (usdToBase <= 0 || usdToQuote <= 0) {
      return 1;
    }
    return usdToQuote / usdToBase;
  }

  double _defaultExchangeRateFor(String quoteCurrency, {String? baseCurrency}) {
    return _defaultExchangeRateForPair(
      baseCurrency: baseCurrency ?? _baseCurrency,
      quoteCurrency: quoteCurrency,
    );
  }

  double _adjustP2pRateForBuyer(double rate) {
    if (rate <= 0) {
      return 0;
    }
    return rate * (1 + _p2pBuyerMarkupRate);
  }

  double _usdToCurrencyRateForSource(String source, String currency) {
    return switch (currency) {
      'USD' => 1,
      'VES' => () {
        final liveRate = _marketRates[source] ?? 0;
        if (liveRate > 0) {
          if (source == _exchangeSourceP2pBinance) {
            return _adjustP2pRateForBuyer(liveRate);
          }
          // BCV EUR is VES per 1 EUR; when pivoting through USD for
          // USD/VES (or COP/VES) we apply that official number as the
          // commercial VES rate — do NOT multiply by USD/EUR (that made
          // BCV EUR collapse to nearly the same value as BCV USD).
          return liveRate;
        }
        return _usdToCurrencyRate('VES');
      }(),
      'COP' => _googleAnchorRates['USD/COP'] ?? _usdToCurrencyRate('COP'),
      'EUR' => _googleAnchorRates['USD/EUR'] ?? _usdToCurrencyRate('EUR'),
      _ => 0,
    };
  }

  /// Official BCV EUR (VES per 1 EUR) applied to a tracked VES pair.
  ///
  /// For EUR/VES this is the literal official rate. For USD/VES (and COP via
  /// USD) merchants who pick "BCV EUR" use that same official number as their
  /// commercial VES rate, distinct from BCV USD.
  double _bcvEurRateForPair({
    required String baseCurrency,
    required String quoteCurrency,
    double? eurVesRate,
    double? usdCopRate,
  }) {
    final eurVes = eurVesRate ?? (_marketRates[_exchangeSourceBcvEur] ?? 0);
    if (eurVes <= 0) {
      return 0;
    }
    final base = baseCurrency.toUpperCase();
    final quote = quoteCurrency.toUpperCase();
    if (base == quote) {
      return 1;
    }

    if (base == 'EUR' && quote == 'VES') {
      return eurVes;
    }
    if (base == 'VES' && quote == 'EUR') {
      return 1 / eurVes;
    }
    if (base == 'USD' && quote == 'VES') {
      return eurVes;
    }
    if (base == 'VES' && quote == 'USD') {
      return 1 / eurVes;
    }

    final usdCop =
        usdCopRate ??
        (_googleAnchorRates['USD/COP'] ?? _usdToCurrencyRate('COP'));
    if (usdCop <= 0) {
      return 0;
    }
    if (base == 'COP' && quote == 'VES') {
      return eurVes / usdCop;
    }
    if (base == 'VES' && quote == 'COP') {
      return usdCop / eurVes;
    }
    return 0;
  }

  String _pairKey(String baseCurrency, String quoteCurrency) {
    return '$baseCurrency/$quoteCurrency';
  }

  Map<String, double> _googleRatesFromPayload(dynamic payload) {
    final rates = <String, double>{};
    final rawMap = payload is Map ? payload['google_rates'] : null;
    if (rawMap is! Map) {
      return rates;
    }

    for (final entry in rawMap.entries) {
      final key = entry.key.toString().trim().toUpperCase();
      final value = _parseExchangeRate(entry.value);
      if (key.isNotEmpty && value > 0) {
        rates[key] = value;
      }
    }
    return rates;
  }

  double _googleRateForPairFromAnchors(
    String baseCurrency,
    String quoteCurrency,
    Map<String, double> anchors,
  ) {
    if (baseCurrency == quoteCurrency) {
      return 1;
    }

    final direct = anchors[_pairKey(baseCurrency, quoteCurrency)] ?? 0;
    if (direct > 0) {
      return direct;
    }

    final usdCop = anchors['USD/COP'] ?? 0;
    final usdEur = anchors['USD/EUR'] ?? 0;
    final vesUsd = anchors['VES/USD'] ?? 0;

    if (baseCurrency == 'COP' && quoteCurrency == 'USD' && usdCop > 0) {
      return 1 / usdCop;
    }
    if (baseCurrency == 'EUR' && quoteCurrency == 'USD' && usdEur > 0) {
      return 1 / usdEur;
    }
    if (baseCurrency == 'VES' &&
        quoteCurrency == 'COP' &&
        vesUsd > 0 &&
        usdCop > 0) {
      return vesUsd * usdCop;
    }
    if (baseCurrency == 'VES' &&
        quoteCurrency == 'EUR' &&
        vesUsd > 0 &&
        usdEur > 0) {
      return vesUsd * usdEur;
    }
    if (baseCurrency == 'COP' &&
        quoteCurrency == 'VES' &&
        vesUsd > 0 &&
        usdCop > 0) {
      final vesCop = vesUsd * usdCop;
      return vesCop > 0 ? 1 / vesCop : 0;
    }
    if (baseCurrency == 'EUR' &&
        quoteCurrency == 'VES' &&
        vesUsd > 0 &&
        usdEur > 0) {
      final vesEur = vesUsd * usdEur;
      return vesEur > 0 ? 1 / vesEur : 0;
    }
    if (baseCurrency == 'COP' &&
        quoteCurrency == 'EUR' &&
        usdCop > 0 &&
        usdEur > 0) {
      return usdEur / usdCop;
    }
    if (baseCurrency == 'EUR' &&
        quoteCurrency == 'COP' &&
        usdCop > 0 &&
        usdEur > 0) {
      return usdCop / usdEur;
    }

    return 0;
  }

  double _googleRateForPair(String baseCurrency, String quoteCurrency) {
    return _googleRateForPairFromAnchors(
      baseCurrency,
      quoteCurrency,
      _googleAnchorRates,
    );
  }

  double? _calculateHistoricalRateForRow(
    Map<String, dynamic> row, {
    required String baseCurrency,
    required String quoteCurrency,
    required String source,
  }) {
    if (baseCurrency == quoteCurrency) {
      return 1;
    }

    if (source == _exchangeSourceGoogle) {
      final googleRates = _googleRatesFromPayload(row['payload']);
      final derived = _googleRateForPairFromAnchors(
        baseCurrency,
        quoteCurrency,
        googleRates,
      );
      return derived > 0 ? derived : null;
    }

    if (_isBcvSource(source) &&
        !_canUseBcvSourceForPair(
          quoteCurrency: quoteCurrency,
          baseCurrency: baseCurrency,
        )) {
      return null;
    }
    if (source == _exchangeSourceP2pBinance &&
        !_canUseP2pSourceForPair(
          quoteCurrency: quoteCurrency,
          baseCurrency: baseCurrency,
        )) {
      return null;
    }

    final payload = row['payload'];
    final bcvRates = payload is Map ? payload['bcv_rates'] : null;
    final googleRates = _googleRatesFromPayload(payload);
    final usdCop =
        (googleRates['USD/COP'] ??
                _googleAnchorRates['USD/COP'] ??
                _usdToCurrencyRate('COP'))
            .toDouble();

    if (_canonicalExchangeSource(source) == _exchangeSourceBcvEur) {
      final eurRate = bcvRates is Map
          ? _parseExchangeRate(bcvRates['EUR'])
          : 0.0;
      if (eurRate <= 0) {
        return null;
      }
      final derived = _bcvEurRateForPair(
        baseCurrency: baseCurrency,
        quoteCurrency: quoteCurrency,
        eurVesRate: eurRate,
        usdCopRate: usdCop,
      );
      return derived > 0 ? derived : null;
    }

    final canonical = _canonicalExchangeSource(source);
    final liveRate = () {
      if (canonical == _exchangeSourceBcvUsd ||
          canonical == _exchangeSourceBcv) {
        final fromPayload = bcvRates is Map
            ? _parseExchangeRate(bcvRates['USD'])
            : 0.0;
        return fromPayload > 0
            ? fromPayload
            : _parseExchangeRate(row['bcv_rate']);
      }
      if (canonical == _exchangeSourceP2pBinance) {
        return _adjustP2pRateForBuyer(
          _parseExchangeRate(row['p2p_binance_rate']),
        );
      }
      return 0.0;
    }();
    if (liveRate <= 0) {
      return null;
    }

    double usdToCurrency(String currency) {
      final usdEur =
          (googleRates['USD/EUR'] ??
                  _googleAnchorRates['USD/EUR'] ??
                  _usdToCurrencyRate('EUR'))
              .toDouble();
      return switch (currency) {
        'USD' => 1.0,
        'VES' => liveRate.toDouble(),
        'COP' => usdCop,
        'EUR' => usdEur,
        _ => 0.0,
      };
    }

    final usdToBase = usdToCurrency(baseCurrency);
    final usdToQuote = usdToCurrency(quoteCurrency);
    if (usdToBase <= 0 || usdToQuote <= 0) {
      return null;
    }

    final derived = usdToQuote / usdToBase;
    return derived > 0 ? derived : null;
  }

  Future<List<Map<String, dynamic>>> _fetchRateHistoryRows() async {
    final response = await Supabase.instance.client
        .from('global_market_rates')
        .select('updated_at, bcv_rate, p2p_binance_rate, payload')
        .order('updated_at', ascending: false)
        .limit(20);

    return response
        .whereType<Map>()
        .map((row) => Map<String, dynamic>.from(row))
        .toList();
  }

  String _googleReferencePairCode(String baseCurrency, String quoteCurrency) {
    final pair = _pairKey(baseCurrency, quoteCurrency);
    return switch (pair) {
      'USD/COP' || 'COP/USD' => 'USD-COP',
      'USD/EUR' || 'EUR/USD' => 'USD-EUR',
      'VES/USD' || 'USD/VES' => 'VES-USD',
      'VES/COP' || 'COP/VES' => 'USD-COP',
      'VES/EUR' || 'EUR/VES' => 'USD-EUR',
      'COP/EUR' || 'EUR/COP' => 'USD-COP',
      _ => '${baseCurrency.toUpperCase()}-${quoteCurrency.toUpperCase()}',
    };
  }

  bool _isGoogleFallbackPayload(dynamic payload) {
    final map = _toStringDynamicMap(payload);
    if (map['is_fallback'] == true) {
      return true;
    }
    final googleProvider = _toStringDynamicMap(map['google_provider']);
    return googleProvider['is_fallback'] == true;
  }

  Future<void> _loadProviderStatuses() async {
    try {
      final response = await Supabase.instance.client
          .from('market_rate_provider_status')
          .select('provider, last_check_at, payload');
      if (!mounted) {
        return;
      }

      final lastCheckedAtByProvider = <String, DateTime?>{};
      final isFallbackByProvider = <String, bool>{};
      for (final row in response.whereType<Map>()) {
        final provider = row['provider']?.toString().trim().toLowerCase() ?? '';
        if (provider.isEmpty) {
          continue;
        }
        final payload = _toStringDynamicMap(row['payload']);
        lastCheckedAtByProvider[provider] =
            _parseUtcTimestampToLocal(row['last_check_at']) ??
            _parseUtcTimestampToLocal(payload['checked_at']);
        isFallbackByProvider[provider] = payload['is_fallback'] == true;
      }

      setState(() {
        _providerLastCheckedAt
          ..clear()
          ..addAll(lastCheckedAtByProvider);
        _providerIsFallback
          ..clear()
          ..addAll(isFallbackByProvider);
      });
    } catch (_) {
      // Preserve the previous status when loading fails.
    }
  }

  DateTime? _providerLastChecked(String source) {
    return _providerLastCheckedAt[source] ?? _latestMarketRatesUpdatedAt;
  }

  bool _providerFallbackUsed(String source) {
    return _providerIsFallback[source] ??
        (source == _exchangeSourceGoogle && _latestGoogleIsFallback);
  }

  ({Color color, String message}) _getProviderHealth(
    DateTime? lastChecked,
    bool isFallback,
  ) {
    if (lastChecked == null) {
      return (color: const Color(0xFFEF4444), message: 'Fuente desincronizada');
    }

    final diff = DateTime.now().difference(lastChecked);
    if (diff.inMinutes >= 60) {
      return (color: const Color(0xFFEF4444), message: 'Fuente desincronizada');
    }
    if (diff.inMinutes >= 20) {
      return (color: const Color(0xFFFBBF24), message: 'Latencia detectada');
    }
    if (isFallback) {
      return (color: const Color(0xFFFBBF24), message: 'Usando respaldo');
    }
    return (color: const Color(0xFF22C55E), message: 'Conexion estable');
  }

  String? _providerFreshnessText(String source) {
    final updatedAt = _providerLastChecked(source);
    if (updatedAt == null) {
      return null;
    }

    final diff = DateTime.now().difference(updatedAt);
    if (diff.inSeconds < 60) {
      return 'Verificado hace unos segundos';
    }
    if (diff.inMinutes < 60) {
      return 'Verificado hace ${diff.inMinutes} min';
    }
    if (diff.inHours < 24) {
      return 'Verificado hace ${diff.inHours} h';
    }
    return 'Verificado hace ${diff.inDays} d';
  }

  Uri _exchangeSourceReferenceUri(
    String source, {
    String? baseCurrency,
    String? quoteCurrency,
  }) {
    final base = baseCurrency ?? _baseCurrency;
    final quote = quoteCurrency ?? _currentCurrency;
    return switch (source) {
      _exchangeSourceBcv => Uri.parse('https://www.bcv.org.ve/'),
      _exchangeSourceP2pBinance => Uri.parse(
        'https://p2p.binance.com/en/trade/buy/USDT?fiat=VES&payment=ALL',
      ),
      _exchangeSourceGoogle => Uri.parse(
        'https://www.google.com/finance/quote/${_googleReferencePairCode(base, quote)}',
      ),
      _ => Uri.parse('https://www.bcv.org.ve/'),
    };
  }

  String _exchangeSourceReferenceLabel(String source) {
    return switch (source) {
      _exchangeSourceBcv => 'BCV • sitio oficial',
      _exchangeSourceP2pBinance => 'Binance P2P • referencia web',
      _exchangeSourceGoogle => 'Google Finance • referencia web',
      _ => _exchangeSourceLabel(source),
    };
  }

  Future<void> _showRateHistorySheet() async {
    final baseCurrency = _baseCurrency;
    final quoteCurrency = _currentCurrency;
    final source = _exchangeRateSource;
    final pairLabel = '$baseCurrency/$quoteCurrency';
    final future = _fetchRateHistoryRows();
    final health = _getProviderHealth(
      _providerLastChecked(source),
      _providerFallbackUsed(source),
    );
    final freshnessText =
        _providerFreshnessText(source) ?? 'Verificacion no disponible';

    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: const Color(0xFF17122E),
      showDragHandle: true,
      builder: (sheetContext) {
        return SafeArea(
          top: false,
          child: Padding(
            padding: EdgeInsets.only(
              left: 16,
              right: 16,
              top: 8,
              bottom: MediaQuery.of(sheetContext).viewPadding.bottom + 20,
            ),
            child: FutureBuilder<List<Map<String, dynamic>>>(
              future: future,
              builder: (context, snapshot) {
                final formatter = DateFormat('dd/MM HH:mm');

                return Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Historial de tasas',
                                style: GoogleFonts.poppins(
                                  color: Colors.white,
                                  fontSize: 20,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                '$pairLabel • ${_exchangeSourceReferenceLabel(source)}',
                                style: const TextStyle(
                                  color: Colors.white54,
                                  fontSize: 13,
                                ),
                              ),
                            ],
                          ),
                        ),
                        IconButton(
                          tooltip: 'Abrir referencia web',
                          onPressed: () async {
                            await launchUrl(
                              _exchangeSourceReferenceUri(
                                source,
                                baseCurrency: baseCurrency,
                                quoteCurrency: quoteCurrency,
                              ),
                              mode: LaunchMode.externalApplication,
                            );
                          },
                          icon: const Icon(
                            Icons.open_in_new_rounded,
                            color: Colors.white70,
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
                        color: const Color(0xFF120E25),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF3B2F63)),
                      ),
                      child: Row(
                        children: [
                          Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              color: health.color,
                              shape: BoxShape.circle,
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              '${health.message} • $freshnessText',
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (snapshot.connectionState == ConnectionState.waiting)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 24),
                        child: Center(child: CircularProgressIndicator()),
                      )
                    else if (snapshot.hasError)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 12),
                        child: Text(
                          'No se pudo cargar el historial de tasas.',
                          style: TextStyle(color: Colors.white70, fontSize: 13),
                        ),
                      )
                    else ...[
                      Builder(
                        builder: (_) {
                          bool sameRate(double left, double right) {
                            return (left - right).abs() < 0.000001;
                          }

                          final rows =
                              snapshot.data ?? const <Map<String, dynamic>>[];
                          final derivedEntries = rows
                              .map((row) {
                                final rate = _calculateHistoricalRateForRow(
                                  row,
                                  baseCurrency: baseCurrency,
                                  quoteCurrency: quoteCurrency,
                                  source: source,
                                );
                                if (rate == null || rate <= 0) {
                                  return null;
                                }
                                final updatedAtRaw = row['updated_at']
                                    ?.toString();
                                final updatedAt = updatedAtRaw == null
                                    ? null
                                    : DateTime.tryParse(
                                        updatedAtRaw,
                                      )?.toLocal();
                                return (rate: rate, updatedAt: updatedAt);
                              })
                              .whereType<({double rate, DateTime? updatedAt})>()
                              .toList();

                          final items =
                              <
                                ({
                                  double rate,
                                  DateTime? updatedAt,
                                  IconData? trendIcon,
                                  Color? trendColor,
                                })
                              >[];

                          for (
                            var index = 0;
                            index < derivedEntries.length;
                            index++
                          ) {
                            final current = derivedEntries[index];
                            final previousRaw = index > 0
                                ? derivedEntries[index - 1]
                                : null;
                            if (previousRaw != null &&
                                sameRate(current.rate, previousRaw.rate)) {
                              continue;
                            }

                            ({double rate, DateTime? updatedAt})? nextDistinct;
                            for (
                              var nextIndex = index + 1;
                              nextIndex < derivedEntries.length;
                              nextIndex++
                            ) {
                              final candidate = derivedEntries[nextIndex];
                              if (!sameRate(candidate.rate, current.rate)) {
                                nextDistinct = candidate;
                                break;
                              }
                            }

                            IconData? trendIcon;
                            Color? trendColor;
                            if (nextDistinct != null) {
                              if (current.rate > nextDistinct.rate) {
                                trendIcon = Icons.trending_up_rounded;
                                trendColor = Colors.greenAccent.shade400;
                              } else if (current.rate < nextDistinct.rate) {
                                trendIcon = Icons.trending_down_rounded;
                                trendColor = const Color(0xFFFF6B6B);
                              } else {
                                trendIcon = Icons.remove_rounded;
                                trendColor = Colors.white38;
                              }
                            } else {
                              trendIcon = Icons.remove_rounded;
                              trendColor = Colors.white38;
                            }

                            items.add((
                              rate: current.rate,
                              updatedAt: current.updatedAt,
                              trendIcon: trendIcon,
                              trendColor: trendColor,
                            ));
                          }

                          if (items.isEmpty) {
                            return const Padding(
                              padding: EdgeInsets.symmetric(vertical: 12),
                              child: Text(
                                'No hay historial disponible para esta fuente y este par.',
                                style: TextStyle(
                                  color: Colors.white70,
                                  fontSize: 13,
                                ),
                              ),
                            );
                          }

                          return Flexible(
                            child: ListView.separated(
                              shrinkWrap: true,
                              itemCount: items.length,
                              separatorBuilder: (_, index) => const Divider(
                                color: Color(0xFF3B2F63),
                                height: 16,
                              ),
                              itemBuilder: (context, index) {
                                final item = items[index];
                                final timestamp = item.updatedAt == null
                                    ? 'Fecha no disponible'
                                    : formatter.format(item.updatedAt!);
                                return ListTile(
                                  contentPadding: EdgeInsets.zero,
                                  title: Text(
                                    timestamp,
                                    style: const TextStyle(
                                      color: Colors.white54,
                                      fontSize: 13,
                                    ),
                                  ),
                                  trailing: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        _formatExchangeRate(item.rate),
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontSize: 15,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      if (item.trendIcon != null) ...[
                                        const SizedBox(width: 8),
                                        Icon(
                                          item.trendIcon,
                                          size: 18,
                                          color: item.trendColor,
                                        ),
                                      ],
                                    ],
                                  ),
                                );
                              },
                            ),
                          );
                        },
                      ),
                    ],
                  ],
                );
              },
            ),
          ),
        );
      },
    );
  }

  bool _canDeriveExchangeRateFromSource(
    String source, {
    required String quoteCurrency,
    String? baseCurrency,
  }) {
    final base = baseCurrency ?? _baseCurrency;
    if (quoteCurrency == base) {
      return false;
    }

    if (_canonicalExchangeSource(source) == _exchangeSourceBcvEur) {
      return _bcvEurRateForPair(
            baseCurrency: base,
            quoteCurrency: quoteCurrency,
          ) >
          0;
    }

    final usdToBase = _usdToCurrencyRateForSource(source, base);
    final usdToQuote = _usdToCurrencyRateForSource(source, quoteCurrency);
    return usdToBase > 0 && usdToQuote > 0;
  }

  String _exchangeSourceLabel(String source) {
    return switch (source) {
      _exchangeSourceBcvEur => 'Tasa Oficial (BCV EUR)',
      _exchangeSourceBcv => 'Tasa Oficial (BCV USD)',
      _exchangeSourceBcvUsd => 'Tasa Oficial (BCV USD)',
      _exchangeSourceGoogle => 'Google',
      _exchangeSourceP2pBinance => 'Tasa Mercado (Paralelo/P2P)',
      _ => source.toUpperCase(),
    };
  }

  String _formatExchangeRateCompact(double value) {
    if (value <= 0 || !value.isFinite) {
      return '';
    }
    if (value >= 0.01) {
      return _formatExchangeRateMasked(value);
    }
    var text = value.toStringAsFixed(6);
    text = text.replaceFirst(RegExp(r'0+$'), '');
    text = text.replaceFirst(RegExp(r'\.$'), '');
    return text;
  }

  String _formatConversionRateText({
    required double rate,
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    if (rate <= 0) {
      return '--';
    }
    return '${_formatExchangeRateCompact(rate)} $quoteCurrency por 1 $baseCurrency';
  }

  String _formatConversionEquivalenceText({
    required double rate,
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    if (rate <= 0) {
      return '--';
    }

    final direct = _formatConversionRateText(
      rate: rate,
      baseCurrency: baseCurrency,
      quoteCurrency: quoteCurrency,
    );
    final inverse =
        '${_formatExchangeRateCompact(1 / rate)} $baseCurrency por 1 $quoteCurrency';
    return '$direct  |  $inverse';
  }

  double _rateForSource(String source, {String? quoteCurrency}) {
    final base = _baseCurrency;
    final currency = quoteCurrency ?? _currentCurrency;
    if (source == _exchangeSourceGoogle) {
      return _googleRateForPair(base, currency);
    }
    if (_isBcvSource(source) &&
        !_canUseBcvSourceForPair(quoteCurrency: currency, baseCurrency: base)) {
      return 0;
    }
    if (source == _exchangeSourceP2pBinance &&
        !_canUseP2pSourceForPair(quoteCurrency: currency, baseCurrency: base)) {
      return 0;
    }

    if (_canonicalExchangeSource(source) == _exchangeSourceBcvEur) {
      final eurDerived = _bcvEurRateForPair(
        baseCurrency: base,
        quoteCurrency: currency,
      );
      if (eurDerived > 0) {
        return eurDerived;
      }
      final fallback = _defaultExchangeRateFor(currency, baseCurrency: base);
      return fallback > 0 ? fallback : 0;
    }

    if (!_canDeriveExchangeRateFromSource(
      source,
      quoteCurrency: currency,
      baseCurrency: base,
    )) {
      return 0;
    }

    final usdToBase = _usdToCurrencyRateForSource(source, base);
    final usdToQuote = _usdToCurrencyRateForSource(source, currency);
    if (usdToBase <= 0 || usdToQuote <= 0) {
      return 0;
    }

    final derived = usdToQuote / usdToBase;
    if (derived > 0) {
      return derived;
    }

    final fallback = _defaultExchangeRateFor(currency, baseCurrency: base);
    return fallback > 0 ? fallback : 0;
  }

  String _rateBadgeText(String source, {String? quoteCurrency}) {
    final currency = quoteCurrency ?? _currentCurrency;
    // Show the official BCV unit for each source so EUR is not labeled as USD.
    if (_canonicalExchangeSource(source) == _exchangeSourceBcvEur) {
      final eurRate = _marketRates[_exchangeSourceBcvEur] ?? 0;
      if (eurRate <= 0) {
        return '--';
      }
      return _formatConversionRateText(
        rate: eurRate,
        baseCurrency: 'EUR',
        quoteCurrency: 'VES',
      );
    }
    if (_canonicalExchangeSource(source) == _exchangeSourceBcvUsd) {
      final usdRate = _bcvVesRate(_exchangeSourceBcvUsd);
      if (usdRate <= 0) {
        return '--';
      }
      return _formatConversionRateText(
        rate: usdRate,
        baseCurrency: 'USD',
        quoteCurrency: 'VES',
      );
    }

    final rate = _rateForSource(source, quoteCurrency: currency);
    if (rate <= 0) {
      return '--';
    }
    return _formatConversionRateText(
      rate: rate,
      baseCurrency: _baseCurrency,
      quoteCurrency: currency,
    );
  }

  Future<void> _loadMarketRates({bool applyToCurrentAutoRate = false}) async {
    try {
      final row = await Supabase.instance.client
          .from('global_market_rates')
          .select('updated_at, bcv_rate, p2p_binance_rate, payload')
          .order('updated_at', ascending: false)
          .limit(1)
          .maybeSingle();
      if (row == null || !mounted) {
        return;
      }

      final bcvRate = _parseExchangeRate(row['bcv_rate']);
      final p2pRate = _parseExchangeRate(row['p2p_binance_rate']);
      final payload = row['payload'];
      final bcvRates = payload is Map ? payload['bcv_rates'] : null;
      final bcvUsdRate = bcvRates is Map
          ? _parseExchangeRate(bcvRates['USD'])
          : bcvRate;
      final bcvEurRate = bcvRates is Map
          ? _parseExchangeRate(bcvRates['EUR'])
          : 0.0;
      final updatedAt = _parseUtcTimestampToLocal(row['updated_at']);
      setState(() {
        if (bcvUsdRate > 0) {
          _marketRates[_exchangeSourceBcv] = bcvUsdRate;
          _marketRates[_exchangeSourceBcvUsd] = bcvUsdRate;
        }
        if (bcvEurRate > 0) {
          _marketRates[_exchangeSourceBcvEur] = bcvEurRate;
        }
        if (p2pRate > 0) {
          _marketRates[_exchangeSourceP2pBinance] = p2pRate;
        }
        final googleRatesMap = _googleRatesFromPayload(payload);
        for (final entry in googleRatesMap.entries) {
          if (entry.value > 0) {
            _googleAnchorRates[entry.key] = entry.value;
          }
        }
        _latestMarketRatesUpdatedAt = updatedAt;
        _latestGoogleIsFallback = _isGoogleFallbackPayload(payload);
        _reanchorDirtyAdjustments();
        _marketRatesLoadedOnce = true;

        final shouldApplyAutoRate =
            applyToCurrentAutoRate &&
            _exchangeRateMode == _exchangeModeAuto &&
            _requiresExchangeRateForCurrency(_currentCurrency) &&
            _hasAutoSourcesForCurrency(_currentCurrency);
        if (shouldApplyAutoRate) {
          _enforceExchangeRulesForCurrency(_currentCurrency);
          final synced = _rateForSource(_exchangeRateSource);
          if (synced > 0) {
            // Never clobber the merchant's established manual rate.
            _setCanonicalExchangeRateForCurrency(
              _currentCurrency,
              synced,
              preserveManualIfSet: true,
            );
            _exchangeRateMessage = null;
            _exchangeRateIsError = false;
            _lastSuggestedRateCurrency = _currentCurrency;
          }
        }
      });

      if (applyToCurrentAutoRate) {
        await _saveDraft();
      }
    } catch (_) {
      // Ignore market rates fetch failures to keep setup usable.
    }
  }

  bool _isValidEmail(String value) {
    return RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(value);
  }

  Iterable<String> _emailAutocompleteOptions(String input) {
    final raw = input.trim();
    if (raw.isEmpty) {
      return const <String>[];
    }

    final atIndex = raw.indexOf('@');
    final localPart = atIndex == -1 ? raw : raw.substring(0, atIndex);
    final domainQuery = atIndex == -1 ? '' : raw.substring(atIndex + 1);
    if (localPart.trim().isEmpty) {
      return const <String>[];
    }

    final normalizedDomainQuery = domainQuery.toLowerCase();
    return _commonEmailDomains
        .where(
          (domain) =>
              normalizedDomainQuery.isEmpty ||
              domain.substring(1).startsWith(normalizedDomainQuery),
        )
        .map((domain) => '${localPart.toLowerCase()}$domain')
        .take(6);
  }

  String? _cashValidationMessage(String notes) {
    if (notes.length > _maxCashTextLength) {
      return 'La nota de Efectivo debe tener maximo $_maxCashTextLength caracteres.';
    }
    return null;
  }

  String? _cashNotesError(String notes) {
    if (notes.length > _maxCashTextLength) {
      return 'Maximo $_maxCashTextLength caracteres.';
    }
    return null;
  }

  String? _transferAccountNameError(String name) {
    if (name.trim().isEmpty) {
      return 'El nombre de la cuenta es obligatorio.';
    }
    if (name.trim().length > _maxTransferAccountNameLength) {
      return 'Maximo $_maxTransferAccountNameLength caracteres.';
    }
    return null;
  }

  String? _transferFieldLabelError(String label) {
    if (label.trim().length > _maxTransferFieldLabelLength) {
      return 'Maximo $_maxTransferFieldLabelLength caracteres.';
    }
    return null;
  }

  String? _transferFieldValueError(_TransferFieldDraft field) {
    final value = field.value.trim();
    if (value.isEmpty) {
      return 'Valor obligatorio.';
    }
    if (value.length > _maxTransferFieldValueLength) {
      return 'Maximo $_maxTransferFieldValueLength caracteres.';
    }
    if (field.type == 'telefono') {
      final parsed = _parsePhoneValue(
        value,
        fallbackIso: _selectedPhoneCountryIso,
      );
      final local = parsed.nationalNumber.replaceAll(RegExp(r'\D'), '');
      if (local.isEmpty) {
        return 'Ingresa un numero de telefono.';
      }
      // Merchants mix VE/CO WhatsApp with USD accounts (Zelle US phones, etc.).
      // Never call intl_phone_field.isValidNumber() here: it throws bare
      // Exception subclasses (no message) → "Instance of 'minified:…'" in
      // release, and this path runs during Cobros build via configured-count.
      final candidateIsos = <String>{
        parsed.countryIso.trim().toUpperCase(),
        _selectedPhoneCountryIso.trim().toUpperCase(),
        'VE',
        'CO',
        // USD checkout / Zelle and similar US numbers
        'US',
        'CA',
      }.where((iso) => iso.isNotEmpty);
      final accepted = candidateIsos.any(
        (iso) => isPlausibleNationalForCountry(local, iso: iso),
      );
      if (!accepted) {
        return 'Numero invalido para ese pais.';
      }
    }
    return null;
  }

  TextInputType _transferFieldKeyboardType(String type) {
    return switch (type) {
      'numero_cuenta' => TextInputType.number,
      'telefono' => TextInputType.phone,
      'correo' => TextInputType.emailAddress,
      'nota' => TextInputType.multiline,
      _ => TextInputType.text,
    };
  }

  List<TextInputFormatter> _transferFieldInputFormatters(String type) {
    return switch (type) {
      'numero_cuenta' => <TextInputFormatter>[
        FilteringTextInputFormatter.digitsOnly,
      ],
      'telefono' => <TextInputFormatter>[
        FilteringTextInputFormatter.digitsOnly,
        const NormalizeNationalPhoneFormatter(iso: 'VE'),
      ],
      'id' => <TextInputFormatter>[
        FilteringTextInputFormatter.allow(RegExp(r'[a-zA-Z0-9-]')),
        _UpperCaseTextFormatter(),
      ],
      'correo' => <TextInputFormatter>[
        FilteringTextInputFormatter.deny(RegExp(r'\s')),
      ],
      _ => const <TextInputFormatter>[],
    };
  }

  String _normalizeIdentityValue(String value) {
    final cleaned = value
        .toUpperCase()
        .replaceAll(RegExp(r'\s+'), '')
        .replaceAll(RegExp(r'[^A-Z0-9-]'), '');
    if (cleaned.isEmpty) {
      return '';
    }

    final dashIndex = cleaned.indexOf('-');
    if (dashIndex <= 0) {
      return cleaned.replaceAll('-', '');
    }

    final prefix = cleaned.substring(0, dashIndex).replaceAll('-', '');
    final document = _normalizeIdentityDocument(
      cleaned.substring(dashIndex + 1),
    );
    if (document.isEmpty) {
      return prefix;
    }
    return '$prefix-$document';
  }

  _ParsedIdentityValue _parseIdentityValue(String value) {
    final normalized = _normalizeIdentityValue(value);
    if (normalized.isEmpty) {
      return const _ParsedIdentityValue(prefix: 'V', document: '');
    }

    final dashIndex = normalized.indexOf('-');
    if (dashIndex <= 0) {
      return _ParsedIdentityValue(
        prefix: normalized.replaceAll('-', ''),
        document: '',
      );
    }

    final prefix = normalized.substring(0, dashIndex).replaceAll('-', '');
    final document = _normalizeIdentityDocument(
      normalized.substring(dashIndex + 1),
    );
    return _ParsedIdentityValue(
      prefix: prefix.isEmpty ? 'V' : prefix,
      document: document,
    );
  }

  String _normalizeIdentityDocument(String value) {
    final cleaned = value
        .toUpperCase()
        .replaceAll(RegExp(r'\s+'), '')
        .replaceAll(RegExp(r'[^A-Z0-9-]'), '');
    if (cleaned.isEmpty) {
      return '';
    }

    final firstDash = cleaned.indexOf('-');
    if (firstDash < 0) {
      return cleaned.replaceAll('-', '');
    }

    final base = cleaned.substring(0, firstDash).replaceAll('-', '');
    if (base.isEmpty) {
      return '';
    }

    final verifier = cleaned.substring(firstDash + 1).replaceAll('-', '');
    if (verifier.isEmpty) {
      return '$base-';
    }
    return '$base-${verifier[0]}';
  }

  String _identityDocumentRaw(String value) {
    return _normalizeIdentityDocument(value);
  }

  String _formatIdentityDocumentForDisplay(String rawValue) {
    final raw = _normalizeIdentityDocument(rawValue);
    if (raw.isEmpty) {
      return '';
    }

    final hasVerifier = raw.contains('-');
    final verifierIndex = raw.indexOf('-');
    final base = hasVerifier ? raw.substring(0, verifierIndex) : raw;
    final verifier = hasVerifier ? raw.substring(verifierIndex + 1) : '';

    final hasLetters = RegExp(r'[A-Z]').hasMatch(base);
    String formattedBase;
    if (!hasLetters) {
      formattedBase = base.replaceAllMapped(
        RegExp(r'\B(?=(\d{3})+(?!\d))'),
        (_) => '.',
      );
    } else {
      final chunks = <String>[];
      for (var i = 0; i < base.length; i += 4) {
        final end = (i + 4 < base.length) ? i + 4 : base.length;
        chunks.add(base.substring(i, end));
      }
      formattedBase = chunks.join(' ');
    }

    if (!hasVerifier) {
      return formattedBase;
    }

    return verifier.isEmpty ? '$formattedBase-' : '$formattedBase-$verifier';
  }

  String? _transferAccountValidationMessage(_TransferAccountDraft account) {
    final nameError = _transferAccountNameError(account.name);
    if (nameError != null) {
      return nameError;
    }
    if (account.fields.isEmpty) {
      return 'Agrega al menos un campo a la cuenta digital.';
    }
    if (account.fields.length > _maxTransferFieldsPerAccount) {
      return 'Cada cuenta permite maximo $_maxTransferFieldsPerAccount campos.';
    }

    for (final field in account.fields) {
      final label = field.label.trim();
      final effectiveLabel = label.isEmpty
          ? _TransferFieldDraft.labelForType(field.type)
          : label;
      final labelError = _transferFieldLabelError(field.label);
      if (labelError != null) {
        return 'Campo "$effectiveLabel": $labelError';
      }
      final valueError = _transferFieldValueError(field);
      if (valueError != null) {
        return 'Campo "$effectiveLabel": $valueError';
      }
    }

    return null;
  }

  double _effectiveExchangeRateForCurrency(String currency) {
    if (!_requiresExchangeRateForCurrency(currency)) {
      return 1;
    }

    final mode = _exchangeRateModeByCurrency[currency] ?? _exchangeRateMode;
    if (mode == _exchangeModeAuto && _hasAutoSourcesForCurrency(currency)) {
      final availableSources = _availableAutoSourcesForCurrency(currency);
      final selectedSource = _exchangeRateSourceByCurrency[currency];
      final source = availableSources.contains(selectedSource)
          ? selectedSource!
          : availableSources.first;
      return _resolveAutoRate(
        currency,
        source,
        _rateForSource(source, quoteCurrency: currency),
      );
    }

    return _parseExchangeRate(_exchangeRateByCurrency[currency]);
  }

  /// Applies the optional commercial adjustment to an automatic source rate.
  /// Single place used by every conversion in this screen.
  double _resolveAutoRate(String currency, String source, double sourceRate) {
    return resolveEffectiveExchangeRate(
      ExchangeRateConfig(
        mode: _exchangeModeAuto,
        adjustment: isAdjustableExchangeSource(source)
            ? _adjustmentByCurrency[currency]
            : null,
      ),
      sourceRate,
    );
  }

  bool _adjustmentAppliesTo(String currency) {
    if (!_requiresExchangeRateForCurrency(currency)) {
      return false;
    }
    final mode = _exchangeRateModeByCurrency[currency] ?? _exchangeRateMode;
    if (mode != _exchangeModeAuto || !_hasAutoSourcesForCurrency(currency)) {
      return false;
    }
    final source =
        _exchangeRateSourceByCurrency[currency] ?? _exchangeRateSource;
    return isAdjustableExchangeSource(source);
  }

  /// An enabled adjustment without a valid factor must not be saved.
  bool _adjustmentBlocksSave(String currency) {
    final adjustment = _adjustmentByCurrency[currency];
    if (adjustment == null || !adjustment.enabled) {
      return false;
    }
    if (!_adjustmentAppliesTo(currency)) {
      return false;
    }
    return _adjustmentIssueByCurrency.containsKey(currency) ||
        !adjustment.isActive;
  }

  bool _adjustmentIsInverted(String currency, double sourceRate) {
    final adjustment = _adjustmentByCurrency[currency];
    if (adjustment?.referenceValue != null) {
      return adjustment!.referenceInverted;
    }
    return sourceRate > 0 && sourceRate < 1;
  }

  void _syncAdjustmentController(String currency) {
    final adjustment = _adjustmentByCurrency[currency];
    final reference = adjustment?.referenceValue;
    final text =
        (adjustment?.enabled == true &&
            reference != null &&
            !_adjustmentIssueByCurrency.containsKey(currency))
        ? formatAdjustmentReferenceInput(reference)
        : '';
    _adjustmentReferenceController.value = TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }

  void _onAdjustmentToggled(bool enabled) {
    final currency = _currentCurrency;
    setState(() {
      final existing = _adjustmentByCurrency[currency];
      if (!enabled) {
        if (existing != null) {
          // Factor and reference are kept, but no longer applied.
          _adjustmentByCurrency[currency] = existing.copyWith(enabled: false);
        }
        _adjustmentIssueByCurrency.remove(currency);
        _adjustmentDirtyCurrencies.remove(currency);
        _syncAdjustmentController(currency);
        return;
      }

      var next = (existing ?? const ExchangeRateAdjustment(enabled: true))
          .copyWith(enabled: true);
      final reference = next.referenceValue;
      if (reference == null) {
        _adjustmentIssueByCurrency[currency] = '';
      } else if (next.factor == null) {
        // No stored factor yet: derive it from the reference at today's source.
        final sourceRate = _rateForSource(
          _exchangeRateSource,
          quoteCurrency: currency,
        );
        final commercial = commercialRateFromReference(
          referenceValue: reference,
          inverted: next.referenceInverted,
        );
        final factor = commercial == null
            ? null
            : computeAdjustmentFactor(
                commercialRate: commercial,
                sourceRate: sourceRate,
              );
        if (factor == null) {
          _adjustmentIssueByCurrency[currency] =
              'La fuente seleccionada no esta disponible ahora.';
        } else {
          next = next.copyWith(factor: factor);
          _adjustmentIssueByCurrency.remove(currency);
        }
      }
      _adjustmentByCurrency[currency] = next;
      _syncAdjustmentController(currency);
    });
    unawaited(_saveDraft());
  }

  void _onAdjustmentReferenceChanged(String text) {
    final currency = _currentCurrency;
    final parsed = parseAdjustmentReference(text);
    setState(() {
      final existing =
          _adjustmentByCurrency[currency] ??
          const ExchangeRateAdjustment(enabled: true);
      if (parsed.status != AdjustmentReferenceStatus.valid) {
        // Empty is neutral while typing; zero/negative shows the error text.
        // Factor and reference of the last valid value are kept untouched.
        _adjustmentByCurrency[currency] = existing.copyWith(enabled: true);
        _adjustmentIssueByCurrency[currency] = parsed.errorMessage ?? '';
        return;
      }

      final sourceRate = _rateForSource(
        _exchangeRateSource,
        quoteCurrency: currency,
      );
      final inverted = _adjustmentIsInverted(currency, sourceRate);
      final commercial = commercialRateFromReference(
        referenceValue: parsed.value!,
        inverted: inverted,
      );
      final factor = commercial == null
          ? null
          : computeAdjustmentFactor(
              commercialRate: commercial,
              sourceRate: sourceRate,
            );
      _adjustmentByCurrency[currency] = existing.copyWith(
        enabled: true,
        factor: factor,
        referenceValue: parsed.value,
        referenceInverted: inverted,
      );
      if (factor == null) {
        _adjustmentIssueByCurrency[currency] =
            'La fuente seleccionada no esta disponible ahora.';
      } else {
        _adjustmentIssueByCurrency.remove(currency);
      }
      if (!_marketRatesLoadedOnce) {
        _adjustmentDirtyCurrencies.add(currency);
      }
    });
    unawaited(_saveDraft());
  }

  /// Re-anchors factors typed before the live market rates arrived.
  void _reanchorDirtyAdjustments() {
    if (_adjustmentDirtyCurrencies.isEmpty) {
      return;
    }
    for (final currency in _adjustmentDirtyCurrencies.toList()) {
      final adjustment = _adjustmentByCurrency[currency];
      final reference = adjustment?.referenceValue;
      if (adjustment == null || reference == null || !adjustment.enabled) {
        continue;
      }
      final source =
          _exchangeRateSourceByCurrency[currency] ?? _exchangeRateSource;
      final sourceRate = _rateForSource(source, quoteCurrency: currency);
      final commercial = commercialRateFromReference(
        referenceValue: reference,
        inverted: adjustment.referenceInverted,
      );
      final factor = commercial == null
          ? null
          : computeAdjustmentFactor(
              commercialRate: commercial,
              sourceRate: sourceRate,
            );
      if (factor != null) {
        _adjustmentByCurrency[currency] = adjustment.copyWith(factor: factor);
        _adjustmentIssueByCurrency.remove(currency);
      }
    }
    _adjustmentDirtyCurrencies.clear();
  }

  /// Asks what to do with the adjustment when the reference source changes.
  /// Returns false when the change must be cancelled.
  Future<bool> _confirmSourceChangeWithAdjustment(
    String currency,
    String oldSource,
    String newSource,
  ) async {
    final adjustment = _adjustmentByCurrency[currency];
    if (adjustment == null || !adjustment.isActive) {
      return true;
    }

    if (!isAdjustableExchangeSource(newSource)) {
      setState(() {
        _adjustmentByCurrency[currency] = adjustment.copyWith(enabled: false);
        _adjustmentIssueByCurrency.remove(currency);
        _syncAdjustmentController(currency);
        _exchangeRateIsError = false;
        _exchangeRateMessage =
            'El ajuste solo aplica a la tasa oficial BCV o a P2P. Se desactivo para esta fuente.';
      });
      return true;
    }

    final oldRate = _rateForSource(oldSource, quoteCurrency: currency);
    final newRate = _rateForSource(newSource, quoteCurrency: currency);
    if (newRate <= 0 || oldRate <= 0) {
      setState(() {
        _exchangeRateIsError = true;
        _exchangeRateMessage =
            'La fuente seleccionada no esta disponible ahora. Se conserva tu ajuste.';
      });
      return false;
    }

    final keep = await showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        return AlertDialog(
          title: const Text('Cambio de fuente'),
          content: const Text(
            'Cambiaste la fuente de referencia. Podemos mantener el mismo cambio comercial usando la nueva fuente.',
          ),
          actions: [
            TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(64, 44)),
              onPressed: () => Navigator.of(dialogContext).pop(null),
              child: const Text('Cancelar'),
            ),
            TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(64, 44)),
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: const Text('Quitar ajuste'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(minimumSize: const Size(64, 44)),
              onPressed: () => Navigator.of(dialogContext).pop(true),
              child: const Text('Mantener mi cambio'),
            ),
          ],
        );
      },
    );
    if (!mounted || keep == null) {
      return false;
    }

    setState(() {
      if (keep) {
        // Same commercial rate on top of the new source:
        // factor = commercialRate / newSourceRate.
        final commercial = oldRate * adjustment.factor!;
        final factor = computeAdjustmentFactor(
          commercialRate: commercial,
          sourceRate: newRate,
        );
        if (factor != null) {
          _adjustmentByCurrency[currency] = adjustment.copyWith(factor: factor);
        }
      } else {
        _adjustmentByCurrency[currency] = adjustment.copyWith(enabled: false);
        _adjustmentIssueByCurrency.remove(currency);
      }
      _adjustmentDirtyCurrencies.remove(currency);
      _syncAdjustmentController(currency);
    });
    return true;
  }

  bool _isCurrencyExchangeRateConfigured(String currency) {
    final rate = _effectiveExchangeRateForCurrency(currency);
    return rate > 0 && !_adjustmentBlocksSave(currency);
  }

  String? _paymentDetailsIssueForCurrency(String currency) {
    final selected = _selectedPaymentsForCurrency(currency);
    if (selected.isEmpty) {
      return 'Selecciona al menos un método de pago en $currency.';
    }

    final drafts = _paymentDraftsForCurrency(currency);
    for (final method in selected) {
      final draft = drafts[method];
      if (draft == null || !draft.hasAnyDetail) {
        return '$currency · $method: completa los datos del método.';
      }

      if (method == 'Efectivo') {
        final message = _cashValidationMessage(draft.extraDetails);
        if (message != null) {
          return '$currency · Efectivo: $message';
        }
      }

      if (method == 'Cashea') {
        if (draft.casheaMinAmount <= 0) {
          return '$currency · Cashea: indica un monto mínimo mayor a 0.';
        }
      }

      if (method == 'Transferencia') {
        if (draft.transferAccounts.isEmpty) {
          return '$currency · Transferencia: agrega al menos una cuenta digital.';
        }
        if (draft.transferAccounts.length > _maxTransferAccountsPerCurrency) {
          return '$currency · Transferencia: máximo '
              '$_maxTransferAccountsPerCurrency cuentas.';
        }

        for (final account in draft.transferAccounts) {
          final accountName = account.name.trim().isEmpty
              ? 'Cuenta sin nombre'
              : account.name.trim();
          final message = _transferAccountValidationMessage(account);
          if (message != null) {
            return '$currency · $accountName: $message';
          }
        }
      }
    }
    return null;
  }

  bool _hasPaymentDetailsForCurrency(String currency) {
    return _paymentDetailsIssueForCurrency(currency) == null;
  }

  bool _isCurrencyCheckoutConfigured(String currency) {
    return _isCurrencyExchangeRateConfigured(currency) &&
        _hasPaymentDetailsForCurrency(currency);
  }

  int _configuredCurrenciesCount() {
    var completed = 0;
    for (final currency in _selectedCurrencies) {
      if (_isCurrencyCheckoutConfigured(currency)) {
        completed += 1;
      }
    }
    return completed;
  }

  bool _isExchangeRateConfigured() {
    if (_selectedCurrencies.isEmpty) {
      return false;
    }

    for (final currency in _selectedCurrencies) {
      if (!_isCurrencyExchangeRateConfigured(currency)) {
        return false;
      }
    }
    return true;
  }

  String? _paymentDetailsIssueMessage() {
    if (_selectedCurrencies.isEmpty) {
      return 'Selecciona al menos una moneda de cobro.';
    }

    for (final currency in _selectedCurrencies) {
      final issue = _paymentDetailsIssueForCurrency(currency);
      if (issue != null) {
        return issue;
      }
    }
    return null;
  }

  bool _hasPaymentDetailsForSelectedMethods() {
    return _paymentDetailsIssueMessage() == null;
  }

  List<String> _paymentSummaryLines(String method, _PaymentMethodDraft draft) {
    if (method == 'Transferencia') {
      if (draft.transferAccounts.isEmpty) {
        return const <String>[];
      }
      return <String>[
        '${draft.transferAccounts.length} cuenta(s) digital(es) configurada(s)',
        ...draft.transferAccounts
            .take(3)
            .map(
              (account) => account.name.trim().isEmpty
                  ? 'Cuenta sin nombre'
                  : account.name.trim(),
            ),
      ];
    }

    if (method == 'Cashea') {
      final min = draft.casheaMinAmount > 0
          ? draft.casheaMinAmount
          : _defaultCasheaMinAmount;
      return <String>[
        'Desde \$${min.toStringAsFixed(min.truncateToDouble() == min ? 0 : 2)}',
        'Cuotas acordadas con el vendedor tras el pedido',
      ];
    }

    final details = <String>[];
    if (draft.description.isNotEmpty) details.add(draft.description);
    if (method == 'Efectivo') {
      details.add(
        draft.extraDetails.trim().isEmpty
            ? _defaultCashNote
            : draft.extraDetails,
      );
    } else if (draft.extraDetails.isNotEmpty) {
      details.add(draft.extraDetails);
    }
    return details;
  }

  Future<void> _openPaymentMethodEditor(
    String method, {
    int? transferIndex,
  }) async {
    if (method == 'Transferencia') {
      await _openTransferAccountEditor(index: transferIndex);
      return;
    }
    if (method == 'Cashea') {
      await _openCasheaEditor();
      return;
    }

    await _openCashEditor();
  }

  Future<void> _openCashEditor() async {
    final currency = _paymentCurrency;
    final drafts = _paymentDraftsForCurrency(currency);
    final current =
        drafts['Efectivo'] ?? _PaymentMethodDraft(method: 'Efectivo');
    var notes = current.extraDetails.trim().isEmpty
        ? _defaultCashNote
        : current.extraDetails;
    var showInlineErrors = false;

    final updated = await showModalBottomSheet<_PaymentMethodDraft>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: const Color(0xFF17122E),
      showDragHandle: true,
      builder: (context) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            final mediaQuery = MediaQuery.of(context);
            final bottomInset = mediaQuery.viewInsets.bottom > 0
                ? mediaQuery.viewInsets.bottom
                : mediaQuery.viewPadding.bottom;
            return Padding(
              padding: EdgeInsets.only(
                left: 16,
                right: 16,
                top: 8,
                bottom: bottomInset + 20,
              ),
              child: SingleChildScrollView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      'Configurar Efectivo',
                      style: GoogleFonts.poppins(
                        color: _setupTextHigh,
                        fontSize: 20,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Agrega una nota corta para orientar el cobro en efectivo.',
                      style: const TextStyle(
                        color: _setupTextMedium,
                        fontSize: 13,
                      ),
                    ),
                    const SizedBox(height: 14),
                    TextFormField(
                      initialValue: notes,
                      onChanged: (text) {
                        notes = text;
                        if (showInlineErrors) {
                          setModalState(() {});
                        }
                      },
                      maxLength: _maxCashTextLength,
                      style: const TextStyle(color: _setupTextHigh),
                      minLines: 2,
                      maxLines: 4,
                      decoration: InputDecoration(
                        labelText: 'Notas',
                        hintText: 'Ej. Por favor, usa billetes en buen estado.',
                        filled: true,
                        fillColor: const Color(0xFF120E25),
                        labelStyle: const TextStyle(color: _setupTextLow),
                        hintStyle: const TextStyle(color: _setupTextLow),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        errorText: showInlineErrors
                            ? _cashNotesError(notes)
                            : null,
                      ),
                    ),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: _setupTextHigh,
                              side: const BorderSide(color: Color(0xFF6B5A9A)),
                            ),
                            onPressed: () => Navigator.of(context).pop(),
                            child: const Text('Cancelar'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            onPressed: () {
                              final message = _cashValidationMessage(notes);
                              if (message != null) {
                                setModalState(() {
                                  showInlineErrors = true;
                                });
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(content: Text(message)),
                                );
                                return;
                              }

                              Navigator.of(context).pop(
                                current.copyWith(
                                  description: '',
                                  extraDetails: notes.trim(),
                                ),
                              );
                            },
                            child: const Text('Guardar datos'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    if (updated == null || !mounted) {
      return;
    }

    setState(() {
      _paymentMethodDraftsByCurrency[currency]!['Efectivo'] = updated;
    });
    await _saveDraft();
  }

  Future<void> _openCasheaEditor() async {
    final currency = _paymentCurrency;
    final drafts = _paymentDraftsForCurrency(currency);
    final current = drafts['Cashea'] ??
        const _PaymentMethodDraft(
          method: 'Cashea',
          casheaMinAmount: _defaultCasheaMinAmount,
        );
    var minText = current.casheaMinAmount > 0
        ? (current.casheaMinAmount.truncateToDouble() == current.casheaMinAmount
              ? current.casheaMinAmount.toStringAsFixed(0)
              : current.casheaMinAmount.toStringAsFixed(2))
        : _defaultCasheaMinAmount.toStringAsFixed(0);
    var showInlineErrors = false;

    final updated = await showModalBottomSheet<_PaymentMethodDraft>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: const Color(0xFF17122E),
      showDragHandle: true,
      builder: (context) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            final mediaQuery = MediaQuery.of(context);
            final bottomInset = mediaQuery.viewInsets.bottom > 0
                ? mediaQuery.viewInsets.bottom
                : mediaQuery.viewPadding.bottom;
            final parsedMin = double.tryParse(minText.replaceAll(',', '.'));
            final invalidMin = parsedMin == null || parsedMin <= 0;
            return Padding(
              padding: EdgeInsets.only(
                left: 16,
                right: 16,
                top: 8,
                bottom: bottomInset + 20,
              ),
              child: SingleChildScrollView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Row(
                      children: [
                        ClipRRect(
                          borderRadius: BorderRadius.circular(10),
                          child: Image.asset(
                            'assets/branding/menu_payments/cashea.png',
                            width: 40,
                            height: 40,
                            fit: BoxFit.cover,
                            errorBuilder: (_, __, ___) => Container(
                              width: 40,
                              height: 40,
                              color: const Color(0xFFFFFD01),
                              alignment: Alignment.center,
                              child: const Text(
                                'C',
                                style: TextStyle(
                                  color: Colors.black,
                                  fontWeight: FontWeight.w900,
                                  fontSize: 22,
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            'Configurar Cashea',
                            style: GoogleFonts.poppins(
                              color: _setupTextHigh,
                              fontSize: 20,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Buy Now, Pay Later. Tras el pedido, le envías al cliente las instrucciones para pagar en cuotas. No se pide comprobante en el checkout.',
                      style: TextStyle(color: _setupTextMedium, fontSize: 13),
                    ),
                    const SizedBox(height: 14),
                    TextFormField(
                      initialValue: minText,
                      keyboardType: const TextInputType.numberWithOptions(
                        decimal: true,
                      ),
                      onChanged: (text) {
                        minText = text;
                        if (showInlineErrors) {
                          setModalState(() {});
                        }
                      },
                      style: const TextStyle(color: _setupTextHigh),
                      decoration: InputDecoration(
                        labelText: 'Monto mínimo ($currency)',
                        hintText: 'Ej. 15',
                        prefixText: '\$ ',
                        filled: true,
                        fillColor: const Color(0xFF120E25),
                        labelStyle: const TextStyle(color: _setupTextLow),
                        hintStyle: const TextStyle(color: _setupTextLow),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        errorText: showInlineErrors && invalidMin
                            ? 'Indica un monto mínimo mayor a 0.'
                            : null,
                      ),
                    ),
                    const SizedBox(height: 10),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: const Color(0xFF221A3A),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF3B2F63)),
                      ),
                      child: const Text(
                        'En el menú solo aparecerá Cashea cuando el total del pedido alcance este mínimo.',
                        style: TextStyle(
                          color: _setupTextMedium,
                          fontSize: 12.5,
                          height: 1.35,
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: _setupTextHigh,
                              side: const BorderSide(color: Color(0xFF6B5A9A)),
                            ),
                            onPressed: () => Navigator.of(context).pop(),
                            child: const Text('Cancelar'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            onPressed: () {
                              final value = double.tryParse(
                                minText.replaceAll(',', '.'),
                              );
                              if (value == null || value <= 0) {
                                setModalState(() {
                                  showInlineErrors = true;
                                });
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                    content: Text(
                                      'Indica un monto mínimo mayor a 0.',
                                    ),
                                  ),
                                );
                                return;
                              }
                              Navigator.of(context).pop(
                                current.copyWith(
                                  description:
                                      'Paga en cuotas. El vendedor te enviará las instrucciones para pagar en cuotas.',
                                  casheaMinAmount: value,
                                ),
                              );
                            },
                            child: const Text('Guardar'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    if (updated == null || !mounted) {
      return;
    }

    setState(() {
      _paymentMethodDraftsByCurrency.putIfAbsent(
        currency,
        () => <String, _PaymentMethodDraft>{},
      );
      _paymentMethodDraftsByCurrency[currency]!['Cashea'] = updated;
      _selectedPaymentsForCurrency(currency).add('Cashea');
    });
    await _saveDraft();
  }

  Future<void> _openTransferAccountEditor({int? index}) async {
    final currency = _paymentCurrency;
    final currencyLabel = _currencyLabel(currency);
    final drafts = _paymentDraftsForCurrency(currency);
    final current =
        drafts['Transferencia'] ?? _PaymentMethodDraft(method: 'Transferencia');

    if (index == null &&
        current.transferAccounts.length >= _maxTransferAccountsPerCurrency) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Maximo $_maxTransferAccountsPerCurrency cuentas digitales por moneda.',
          ),
        ),
      );
      return;
    }

    final editing =
        index != null && index >= 0 && index < current.transferAccounts.length
        ? current.transferAccounts[index]
        : _TransferAccountDraft.empty();

    var accountName = editing.name;
    final fields = editing.fields
        .map(
          (item) => item.copyWith(
            type: item.type == 'telefono' ? 'telefono' : 'texto',
          ),
        )
        .toList();
    final phoneCountryByField = <int, String>{};
    final emailControllerByField = <int, TextEditingController>{};
    final emailFocusByField = <int, FocusNode>{};
    final emailAnchorByField = <int, GlobalKey>{};
    final idPrefixControllerByField = <int, TextEditingController>{};
    final idPrefixFocusByField = <int, FocusNode>{};
    final idDocumentControllerByField = <int, TextEditingController>{};
    final allEmailControllers = <TextEditingController>{};
    final allEmailFocusNodes = <FocusNode>{};
    final allIdPrefixControllers = <TextEditingController>{};
    final allIdPrefixFocusNodes = <FocusNode>{};
    final allIdDocumentControllers = <TextEditingController>{};

    TextEditingController ensureEmailController(int fieldIndex, String value) {
      final existing = emailControllerByField[fieldIndex];
      if (existing != null) {
        return existing;
      }
      final created = TextEditingController(text: value);
      emailControllerByField[fieldIndex] = created;
      allEmailControllers.add(created);
      return created;
    }

    FocusNode ensureEmailFocusNode(int fieldIndex) {
      final existing = emailFocusByField[fieldIndex];
      if (existing != null) {
        return existing;
      }
      final created = FocusNode();
      emailFocusByField[fieldIndex] = created;
      allEmailFocusNodes.add(created);
      return created;
    }

    TextEditingController ensureIdPrefixController(
      int fieldIndex,
      String value,
    ) {
      final existing = idPrefixControllerByField[fieldIndex];
      if (existing != null) {
        return existing;
      }
      final created = TextEditingController(text: value.isEmpty ? 'V' : value);
      idPrefixControllerByField[fieldIndex] = created;
      allIdPrefixControllers.add(created);
      return created;
    }

    FocusNode ensureIdPrefixFocusNode(int fieldIndex) {
      final existing = idPrefixFocusByField[fieldIndex];
      if (existing != null) {
        return existing;
      }
      final created = FocusNode();
      idPrefixFocusByField[fieldIndex] = created;
      allIdPrefixFocusNodes.add(created);
      return created;
    }

    TextEditingController ensureIdDocumentController(
      int fieldIndex,
      String value,
    ) {
      final existing = idDocumentControllerByField[fieldIndex];
      if (existing != null) {
        return existing;
      }
      final created = TextEditingController(text: value);
      idDocumentControllerByField[fieldIndex] = created;
      allIdDocumentControllers.add(created);
      return created;
    }

    void scrollEmailIntoView(int fieldIndex) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        try {
          final anchorContext = emailAnchorByField[fieldIndex]?.currentContext;
          if (anchorContext == null) {
            return;
          }
          Scrollable.ensureVisible(
            anchorContext,
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            alignment: 0.72,
          );
        } catch (_) {
          // Ignore scroll failures in transient modal rebuilds.
        }
      });
    }

    for (var i = 0; i < fields.length; i++) {
      if (fields[i].type == 'telefono') {
        phoneCountryByField[i] = _parsePhoneValue(
          fields[i].value,
          fallbackIso: _selectedPhoneCountryIso,
        ).countryIso;
      }
      if (fields[i].type == 'correo') {
        ensureEmailController(i, fields[i].value);
        ensureEmailFocusNode(i);
        emailAnchorByField[i] = GlobalKey();
      }
      if (fields[i].type == 'id') {
        final parsedIdentity = _parseIdentityValue(fields[i].value);
        ensureIdPrefixController(i, parsedIdentity.prefix);
        ensureIdPrefixFocusNode(i);
        ensureIdDocumentController(i, parsedIdentity.document);
      }
    }
    var showInlineErrors = false;

    final updatedAccount = await showModalBottomSheet<_TransferAccountDraft>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      backgroundColor: const Color(0xFF17122E),
      showDragHandle: true,
      builder: (context) {
        return StatefulBuilder(
          builder: (context, setModalState) {
            final mediaQuery = MediaQuery.of(context);
            final bottomInset = mediaQuery.viewInsets.bottom > 0
                ? mediaQuery.viewInsets.bottom
                : mediaQuery.viewPadding.bottom;
            return Padding(
              padding: EdgeInsets.only(
                left: 16,
                right: 16,
                top: 8,
                bottom: bottomInset + 20,
              ),
              child: SingleChildScrollView(
                keyboardDismissBehavior:
                    ScrollViewKeyboardDismissBehavior.onDrag,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      index == null
                          ? 'Nueva cuenta de pago digital'
                          : 'Editar cuenta de pago digital',
                      style: GoogleFonts.poppins(
                        color: _setupTextHigh,
                        fontSize: 20,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'Agrega solo los campos que necesites: banco, procesador, pago movil, correo, ID u otros.',
                      style: TextStyle(color: _setupTextMedium, fontSize: 13),
                    ),
                    const SizedBox(height: 10),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: const Color(0xFF120E25),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF3B2F63)),
                      ),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(
                            Icons.currency_exchange_rounded,
                            color: Color(0xFFD3E8FF),
                            size: 18,
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'IMPORTANTE: Solo para cobros en $currencyLabel.',
                              style: const TextStyle(
                                color: Color.fromARGB(255, 255, 211, 211),
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 14),
                    TextFormField(
                      initialValue: accountName,
                      onChanged: (text) {
                        accountName = text;
                        if (showInlineErrors) {
                          setModalState(() {});
                        }
                      },
                      maxLength: _maxTransferAccountNameLength,
                      style: const TextStyle(color: _setupTextHigh),
                      decoration: InputDecoration(
                        labelText: 'Nombre de la cuenta',
                        hintText: 'Ej. Banco Principal',
                        filled: true,
                        fillColor: const Color(0xFF120E25),
                        labelStyle: const TextStyle(color: _setupTextLow),
                        hintStyle: const TextStyle(color: _setupTextLow),
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        enabledBorder: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: const BorderSide(
                            color: Color(0xFF3B2F63),
                          ),
                        ),
                        errorText: showInlineErrors
                            ? _transferAccountNameError(accountName)
                            : null,
                      ),
                    ),
                    const SizedBox(height: 12),
                    ...List.generate(fields.length, (fieldIndex) {
                      final field = fields[fieldIndex];
                      final effectiveLabel = field.label.trim().isEmpty
                          ? _TransferFieldDraft.labelForType(field.type)
                          : field.label;
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Container(
                          padding: const EdgeInsets.all(10),
                          decoration: BoxDecoration(
                            color: const Color(0xFF120E25),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: const Color(0xFF3B2F63)),
                          ),
                          child: Column(
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: SwitchListTile.adaptive(
                                      contentPadding: EdgeInsets.zero,
                                      dense: true,
                                      value: field.type == 'telefono',
                                      activeThumbColor: _palette.primary,
                                      title: const Text(
                                        'Número de teléfono',
                                        style: TextStyle(
                                          color: _setupTextHigh,
                                          fontSize: 13,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      subtitle: const Text(
                                        'Activa esto solo si el dato es un teléfono.',
                                        style: TextStyle(
                                          color: _setupTextMedium,
                                          fontSize: 11,
                                        ),
                                      ),
                                      onChanged: (enabled) {
                                        setModalState(() {
                                          final currentField =
                                              fields[fieldIndex];
                                          if (enabled) {
                                            final parsed = _parsePhoneValue(
                                              currentField.value,
                                              fallbackIso:
                                                  _selectedPhoneCountryIso,
                                            );
                                            phoneCountryByField[fieldIndex] =
                                                parsed.countryIso;
                                            final digits = parsed
                                                .nationalNumber
                                                .replaceAll(RegExp(r'\D'), '');
                                            final country = _countryByIso(
                                              parsed.countryIso,
                                            );
                                            final nextValue = digits.isEmpty
                                                ? ''
                                                : '+${country.fullCountryCode}$digits';
                                            emailControllerByField.remove(
                                              fieldIndex,
                                            );
                                            emailFocusByField.remove(
                                              fieldIndex,
                                            );
                                            emailAnchorByField.remove(
                                              fieldIndex,
                                            );
                                            idPrefixControllerByField.remove(
                                              fieldIndex,
                                            );
                                            idPrefixFocusByField.remove(
                                              fieldIndex,
                                            );
                                            idDocumentControllerByField.remove(
                                              fieldIndex,
                                            );
                                            fields[fieldIndex] = currentField
                                                .copyWith(
                                                  type: 'telefono',
                                                  label:
                                                      currentField.label
                                                          .trim()
                                                          .isEmpty
                                                      ? _TransferFieldDraft
                                                            .labelForType(
                                                              'telefono',
                                                            )
                                                      : currentField.label,
                                                  value: nextValue,
                                                );
                                          } else {
                                            phoneCountryByField.remove(
                                              fieldIndex,
                                            );
                                            fields[fieldIndex] = currentField
                                                .copyWith(
                                                  type: 'texto',
                                                  label:
                                                      currentField.label
                                                                  .trim() ==
                                                              _TransferFieldDraft
                                                                  .labelForType(
                                                                    'telefono',
                                                                  )
                                                          ? ''
                                                          : currentField.label,
                                                );
                                          }
                                        });
                                      },
                                    ),
                                  ),
                                  IconButton(
                                    onPressed: () {
                                      if (fields.length <= 1) {
                                        ScaffoldMessenger.of(
                                          context,
                                        ).showSnackBar(
                                          const SnackBar(
                                            content: Text(
                                              'Cada cuenta debe tener al menos un campo.',
                                            ),
                                          ),
                                        );
                                        return;
                                      }
                                      setModalState(() {
                                        emailControllerByField.remove(
                                          fieldIndex,
                                        );
                                        emailFocusByField.remove(fieldIndex);
                                        emailAnchorByField.remove(fieldIndex);
                                        idPrefixControllerByField.remove(
                                          fieldIndex,
                                        );
                                        idPrefixFocusByField.remove(fieldIndex);
                                        idDocumentControllerByField.remove(
                                          fieldIndex,
                                        );
                                        phoneCountryByField.remove(fieldIndex);
                                        fields.removeAt(fieldIndex);

                                        final shiftedControllers =
                                            <int, TextEditingController>{};
                                        for (final entry
                                            in emailControllerByField.entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedControllers[nextIndex] =
                                              entry.value;
                                        }
                                        emailControllerByField
                                          ..clear()
                                          ..addAll(shiftedControllers);

                                        final shiftedFocusNodes =
                                            <int, FocusNode>{};
                                        for (final entry
                                            in emailFocusByField.entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedFocusNodes[nextIndex] =
                                              entry.value;
                                        }
                                        emailFocusByField
                                          ..clear()
                                          ..addAll(shiftedFocusNodes);

                                        final shiftedAnchors =
                                            <int, GlobalKey>{};
                                        for (final entry
                                            in emailAnchorByField.entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedAnchors[nextIndex] =
                                              entry.value;
                                        }
                                        emailAnchorByField
                                          ..clear()
                                          ..addAll(shiftedAnchors);

                                        final shiftedIdPrefixControllers =
                                            <int, TextEditingController>{};
                                        for (final entry
                                            in idPrefixControllerByField
                                                .entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedIdPrefixControllers[nextIndex] =
                                              entry.value;
                                        }
                                        idPrefixControllerByField
                                          ..clear()
                                          ..addAll(shiftedIdPrefixControllers);

                                        final shiftedIdPrefixFocusNodes =
                                            <int, FocusNode>{};
                                        for (final entry
                                            in idPrefixFocusByField.entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedIdPrefixFocusNodes[nextIndex] =
                                              entry.value;
                                        }
                                        idPrefixFocusByField
                                          ..clear()
                                          ..addAll(shiftedIdPrefixFocusNodes);

                                        final shiftedIdDocumentControllers =
                                            <int, TextEditingController>{};
                                        for (final entry
                                            in idDocumentControllerByField
                                                .entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedIdDocumentControllers[nextIndex] =
                                              entry.value;
                                        }
                                        idDocumentControllerByField
                                          ..clear()
                                          ..addAll(
                                            shiftedIdDocumentControllers,
                                          );

                                        final shiftedPhones = <int, String>{};
                                        for (final entry
                                            in phoneCountryByField.entries) {
                                          final nextIndex =
                                              entry.key > fieldIndex
                                              ? entry.key - 1
                                              : entry.key;
                                          shiftedPhones[nextIndex] =
                                              entry.value;
                                        }
                                        phoneCountryByField
                                          ..clear()
                                          ..addAll(shiftedPhones);
                                      });
                                    },
                                    icon: const Icon(
                                      Icons.delete_outline_rounded,
                                      color: Color(0xFFFFD1DC),
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              TextFormField(
                                key: ValueKey(
                                  'transfer-label-$fieldIndex-${field.type}-${field.label}',
                                ),
                                initialValue: effectiveLabel,
                                onChanged: (text) {
                                  fields[fieldIndex] = fields[fieldIndex]
                                      .copyWith(label: text);
                                  if (showInlineErrors) {
                                    setModalState(() {});
                                  }
                                },
                                maxLength: _maxTransferFieldLabelLength,
                                style: const TextStyle(color: _setupTextHigh),
                                decoration: InputDecoration(
                                  labelText: 'Etiqueta visible',
                                  hintText: 'Ej. Banco, Titular, Cédula',
                                  filled: true,
                                  fillColor: const Color(0xFF120E25),
                                  labelStyle: const TextStyle(
                                    color: _setupTextLow,
                                  ),
                                  hintStyle: const TextStyle(
                                    color: _setupTextLow,
                                  ),
                                  border: OutlineInputBorder(
                                    borderRadius: BorderRadius.circular(12),
                                    borderSide: const BorderSide(
                                      color: Color(0xFF3B2F63),
                                    ),
                                  ),
                                  enabledBorder: OutlineInputBorder(
                                    borderRadius: BorderRadius.circular(12),
                                    borderSide: const BorderSide(
                                      color: Color(0xFF3B2F63),
                                    ),
                                  ),
                                  focusedBorder: OutlineInputBorder(
                                    borderRadius: BorderRadius.circular(12),
                                    borderSide: const BorderSide(
                                      color: Color(0xFF6B5A9A),
                                    ),
                                  ),
                                  errorText: showInlineErrors
                                      ? _transferFieldLabelError(
                                          fields[fieldIndex].label,
                                        )
                                      : null,
                                ),
                              ),
                              const SizedBox(height: 8),
                              if (field.type == 'telefono')
                                Builder(
                                  builder: (context) {
                                    final parsedPhone = _parsePhoneValue(
                                      field.value,
                                      fallbackIso:
                                          phoneCountryByField[fieldIndex] ??
                                          _selectedPhoneCountryIso,
                                    );
                                    final currentIso =
                                        phoneCountryByField[fieldIndex] ??
                                        parsedPhone.countryIso;
                                    return IntlPhoneField(
                                      key: ValueKey(
                                        'transfer-phone-$fieldIndex-${field.value}-$currentIso',
                                      ),
                                      initialCountryCode:
                                          currentIso.trim().isEmpty
                                          ? 'VE'
                                          : currentIso,
                                      initialValue: parsedPhone.nationalNumber,
                                      languageCode: 'es',
                                      style: const TextStyle(
                                        color: _setupTextHigh,
                                      ),
                                      dropdownTextStyle: const TextStyle(
                                        color: _setupTextHigh,
                                        fontWeight: FontWeight.w600,
                                      ),
                                      invalidNumberMessage:
                                          'Numero invalido para ese pais.',
                                      disableLengthCheck: true,
                                      autovalidateMode:
                                          AutovalidateMode.onUserInteraction,
                                      inputFormatters: <TextInputFormatter>[
                                        FilteringTextInputFormatter.digitsOnly,
                                        NormalizeNationalPhoneFormatter(
                                          iso: currentIso.trim().isEmpty
                                              ? 'VE'
                                              : currentIso,
                                        ),
                                      ],
                                      decoration: InputDecoration(
                                        labelText: 'Numero de telefono',
                                        hintText: 'Ej. 4140821633',
                                        filled: true,
                                        fillColor: const Color(0xFF120E25),
                                        labelStyle: const TextStyle(
                                          color: _setupTextLow,
                                        ),
                                        hintStyle: const TextStyle(
                                          color: _setupTextLow,
                                        ),
                                        border: OutlineInputBorder(
                                          borderRadius: BorderRadius.circular(
                                            12,
                                          ),
                                          borderSide: const BorderSide(
                                            color: Color(0xFF3B2F63),
                                          ),
                                        ),
                                        enabledBorder: OutlineInputBorder(
                                          borderRadius: BorderRadius.circular(
                                            12,
                                          ),
                                          borderSide: const BorderSide(
                                            color: Color(0xFF3B2F63),
                                          ),
                                        ),
                                        focusedBorder: OutlineInputBorder(
                                          borderRadius: BorderRadius.circular(
                                            12,
                                          ),
                                          borderSide: const BorderSide(
                                            color: Color(0xFF6B5A9A),
                                          ),
                                        ),
                                      ),
                                      onCountryChanged: (country) {
                                        setModalState(() {
                                          phoneCountryByField[fieldIndex] =
                                              country.code;
                                        });
                                      },
                                      onChanged: (phone) {
                                        final localDigits =
                                            normalizeNationalPhoneDigits(
                                              phone.number,
                                              iso: phone.countryISOCode,
                                            );
                                        final country = _countryByIso(
                                          phone.countryISOCode,
                                        );
                                        final e164 = localDigits.isEmpty
                                            ? ''
                                            : '+${country.fullCountryCode}$localDigits';
                                        fields[fieldIndex] = fields[fieldIndex]
                                            .copyWith(value: e164);
                                        phoneCountryByField[fieldIndex] =
                                            phone.countryISOCode;
                                        if (showInlineErrors) {
                                          setModalState(() {});
                                        }
                                      },
                                      validator: (phone) {
                                        if (!showInlineErrors) {
                                          return null;
                                        }
                                        final raw =
                                            phone?.number.replaceAll(
                                              RegExp(r'\D'),
                                              '',
                                            ) ??
                                            '';
                                        final iso =
                                            phone?.countryISOCode ?? currentIso;
                                        final country = _countryByIso(iso);
                                        final value = raw.isEmpty
                                            ? ''
                                            : '+${country.fullCountryCode}$raw';
                                        return _transferFieldValueError(
                                          fields[fieldIndex].copyWith(
                                            type: 'telefono',
                                            value: value,
                                          ),
                                        );
                                      },
                                    );
                                  },
                                )
                              else
                                TextFormField(
                                  key: ValueKey(
                                    'transfer-value-$fieldIndex-texto',
                                  ),
                                  initialValue: field.value,
                                  onChanged: (text) {
                                    fields[fieldIndex] = fields[fieldIndex]
                                        .copyWith(value: text);
                                    if (showInlineErrors) {
                                      setModalState(() {});
                                    }
                                  },
                                  maxLength: _maxTransferFieldValueLength,
                                  style: const TextStyle(color: _setupTextHigh),
                                  minLines: 1,
                                  maxLines: 3,
                                  keyboardType: TextInputType.text,
                                  decoration: InputDecoration(
                                    labelText: 'Valor',
                                    hintText: 'Dato que vera el cliente',
                                    filled: true,
                                    fillColor: const Color(0xFF120E25),
                                    labelStyle: const TextStyle(
                                      color: _setupTextLow,
                                    ),
                                    hintStyle: const TextStyle(
                                      color: _setupTextLow,
                                    ),
                                    border: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(12),
                                      borderSide: const BorderSide(
                                        color: Color(0xFF3B2F63),
                                      ),
                                    ),
                                    enabledBorder: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(12),
                                      borderSide: const BorderSide(
                                        color: Color(0xFF3B2F63),
                                      ),
                                    ),
                                    focusedBorder: OutlineInputBorder(
                                      borderRadius: BorderRadius.circular(12),
                                      borderSide: const BorderSide(
                                        color: Color(0xFF6B5A9A),
                                      ),
                                    ),
                                    errorText: showInlineErrors
                                        ? _transferFieldValueError(
                                            fields[fieldIndex].copyWith(
                                              type: 'texto',
                                            ),
                                          )
                                        : null,
                                  ),
                                ),
                            ],
                          ),
                        ),
                      );
                    }),
                    OutlinedButton.icon(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _setupTextHigh,
                        side: const BorderSide(color: Color(0xFF6B5A9A)),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 12,
                        ),
                      ),
                      onPressed: () {
                        if (fields.length >= _maxTransferFieldsPerAccount) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(
                              content: Text(
                                'Cada cuenta permite maximo $_maxTransferFieldsPerAccount campos.',
                              ),
                            ),
                          );
                          return;
                        }
                        setModalState(() {
                          fields.add(_TransferFieldDraft.defaultField());
                        });
                      },
                      icon: const Icon(Icons.add_rounded),
                      label: const Text('Agregar campo'),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            style: OutlinedButton.styleFrom(
                              foregroundColor: _setupTextHigh,
                              side: const BorderSide(color: Color(0xFF6B5A9A)),
                            ),
                            onPressed: () => Navigator.of(context).pop(),
                            child: const Text('Cancelar'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            onPressed: () {
                              final cleaned = fields
                                  .map(
                                    (field) => field.copyWith(
                                      type: field.type == 'telefono'
                                          ? 'telefono'
                                          : 'texto',
                                      label: field.label.trim(),
                                      value: field.value.trim(),
                                    ),
                                  )
                                  .toList();

                              final candidate = _TransferAccountDraft(
                                name: accountName.trim(),
                                fields: cleaned,
                              );
                              final validationMessage =
                                  _transferAccountValidationMessage(candidate);
                              if (validationMessage != null) {
                                setModalState(() {
                                  showInlineErrors = true;
                                });
                                ScaffoldMessenger.of(context).showSnackBar(
                                  SnackBar(content: Text(validationMessage)),
                                );
                                return;
                              }

                              Navigator.of(context).pop(candidate);
                            },
                            child: const Text('Guardar cuenta'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );

    unawaited(
      Future<void>.delayed(const Duration(milliseconds: 280), () {
        for (final controller in allEmailControllers) {
          controller.dispose();
        }
        for (final focusNode in allEmailFocusNodes) {
          focusNode.dispose();
        }
        for (final controller in allIdPrefixControllers) {
          controller.dispose();
        }
        for (final focusNode in allIdPrefixFocusNodes) {
          focusNode.dispose();
        }
        for (final controller in allIdDocumentControllers) {
          controller.dispose();
        }
      }),
    );

    if (updatedAccount == null || !mounted) {
      return;
    }

    setState(() {
      final list = current.transferAccounts.toList();
      if (index != null && index >= 0 && index < list.length) {
        list[index] = updatedAccount;
      } else {
        list.add(updatedAccount);
      }
      _paymentMethodDraftsByCurrency[currency]!['Transferencia'] = current
          .copyWith(transferAccounts: list);
    });
    await _saveDraft();
  }

  Future<void> _suggestExchangeRate({bool force = false}) async {
    final currency = _currentCurrency;
    if (_isExchangeRateLoading) {
      return;
    }

    if (!_requiresExchangeRateForCurrency(currency)) {
      setState(() {
        _exchangeRateController.text = '1';
        _lastSuggestedRateCurrency = currency;
        _exchangeRateManuallyEdited = false;
        _exchangeRateMessage = null;
        _exchangeRateIsError = false;
        _exchangeRateByCurrency[currency] = '1';
      });
      await _saveDraft();
      return;
    }

    if (!force &&
        _lastSuggestedRateCurrency == currency &&
        _exchangeRateController.text.trim().isNotEmpty) {
      return;
    }

    _enforceExchangeRulesForCurrency(currency);
    final canUseAuto =
        _exchangeRateMode == _exchangeModeAuto &&
        _hasAutoSourcesForCurrency(currency);
    final fallback = canUseAuto
        ? _rateForSource(_exchangeRateSource)
        : _defaultExchangeRateFor(currency);
    setState(() {
      if ((_exchangeRateController.text.trim().isEmpty || force) &&
          fallback > 0) {
        _setCanonicalExchangeRateForCurrency(
          currency,
          fallback,
          // Auto suggestions must not wipe an established manual rate.
          preserveManualIfSet: canUseAuto,
        );
      }
      _isExchangeRateLoading = true;
      _exchangeRateIsError = false;
      _exchangeRateMessage =
          'Aplicando tasa de referencia para ${_currencyLabel(currency)}.';
    });

    if (!mounted) {
      return;
    }

    setState(() {
      if ((!_exchangeRateManuallyEdited ||
              force ||
              _lastSuggestedRateCurrency != currency) &&
          fallback > 0) {
        _setCanonicalExchangeRateForCurrency(
          currency,
          fallback,
          preserveManualIfSet: canUseAuto && !force,
        );
      } else {
        // Keep whatever the merchant typed; persist canonical form.
        _syncActiveCurrencyDataFromController();
      }
      _lastSuggestedRateCurrency = currency;
      _exchangeRateIsError = false;
      _exchangeRateMessage = canUseAuto
          ? null
          : 'Tasa manual configurada para tu negocio.';
      _isExchangeRateLoading = false;
    });
    await _saveDraft();
  }

  Future<void> _persistCheckoutBranding(String comercioId) async {
    final primaryCurrency = _baseCurrency;
    var quotedCurrency = primaryCurrency;
    var primaryExchangeRate = 1.0;
    for (final currency in _selectedCurrencies) {
      if (currency == primaryCurrency) {
        continue;
      }
      final rate = _effectiveExchangeRateForCurrency(currency);
      if (rate > primaryExchangeRate) {
        quotedCurrency = currency;
        primaryExchangeRate = rate;
      }
    }

    final quotedSource =
        _exchangeRateSourceByCurrency[quotedCurrency] ?? _exchangeRateSource;
    final quotedMode =
        _exchangeRateModeByCurrency[quotedCurrency] ?? _exchangeRateMode;

    await Supabase.instance.client
        .from('comercios')
        .update(<String, dynamic>{
          'branding_ia': _buildBrandingIaPayload(),
          'exchange_rate_mode': quotedMode,
          'exchange_rate_source': quotedSource,
          'exchange_rate_quote_currency': quotedCurrency == primaryCurrency
              ? null
              : quotedCurrency,
          'exchange_rate_value': primaryExchangeRate > 0
              ? primaryExchangeRate
              : null,
          'last_rate_update': primaryExchangeRate > 0
              ? DateTime.now().toUtc().toIso8601String()
              : null,
        })
        .eq('id', comercioId);
  }

  Future<void> _syncPaymentMethods(String comercioId) async {
    final rows = <Map<String, dynamic>>[];
    for (final currency in _selectedCurrencies) {
      final selected = _selectedPaymentsForCurrency(currency);
      final drafts = _paymentDraftsForCurrency(currency);
      for (final method in selected) {
        final draft = drafts[method] ?? _PaymentMethodDraft(method: method);
        if (method == 'Transferencia') {
          final accounts = draft.transferAccounts;
          for (var index = 0; index < accounts.length; index += 1) {
            final account = accounts[index];
            rows.add(<String, dynamic>{
              'comercio_id': comercioId,
              'nombre': account.name.trim().isEmpty
                  ? 'Pago digital'
                  : 'Pago digital: ${account.name.trim()}',
              'tipo': 'transferencia__${currency.toLowerCase()}__${index + 1}',
              'descripcion': 'Cuenta de pago digital',
              'detalles': jsonEncode(account.toMap()),
            });
          }
        } else if (method == 'Cashea') {
          final minAmount = draft.casheaMinAmount > 0
              ? draft.casheaMinAmount
              : _defaultCasheaMinAmount;
          rows.add(<String, dynamic>{
            'comercio_id': comercioId,
            'nombre': 'Cashea',
            'tipo': 'cashea__${currency.toLowerCase()}',
            'descripcion': draft.description.trim().isEmpty
                ? 'Paga en cuotas. El vendedor te enviará las instrucciones para pagar en cuotas.'
                : draft.description.trim(),
            'detalles': jsonEncode(<String, dynamic>{
              'provider': 'cashea',
              'kind': 'bnpl',
              'currency': currency,
              'min_amount': minAmount,
              'min_amount_currency': currency,
              'note':
                  'El vendedor te enviará las instrucciones para pagar en cuotas.',
              'requires_proof': false,
              'logo': 'cashea',
            }),
          });
        } else {
          rows.add(<String, dynamic>{
            'comercio_id': comercioId,
            'nombre': method,
            'tipo':
                '${method.toLowerCase().replaceAll(' ', '_')}__${currency.toLowerCase()}',
            if (draft.description.isNotEmpty) 'descripcion': draft.description,
            if (draft.extraDetails.isNotEmpty) 'detalles': draft.extraDetails,
          });
        }
      }
    }

    if (rows.isEmpty) {
      throw const FormatException(
        'No se guardaron cambios: la lista de métodos de pago está vacía.',
      );
    }

    final client = Supabase.instance.client;
    final existingRows = await client
        .from('metodos_pago')
        .select('id,tipo')
        .eq('comercio_id', comercioId);
    final existingByType = <String, List<Map<String, dynamic>>>{};
    for (final raw in existingRows as List<dynamic>) {
      final existing = Map<String, dynamic>.from(raw as Map);
      final type = (existing['tipo'] ?? '').toString().trim().toLowerCase();
      final id = (existing['id'] ?? '').toString().trim();
      if (type.isEmpty || id.isEmpty) continue;
      existingByType
          .putIfAbsent(type, () => <Map<String, dynamic>>[])
          .add(existing);
    }

    final retainedIds = <String>{};
    for (final row in rows) {
      final type = (row['tipo'] ?? '').toString().trim().toLowerCase();
      final candidates = existingByType[type] ?? const <Map<String, dynamic>>[];
      Map<String, dynamic>? existing;
      for (final candidate in candidates) {
        final id = (candidate['id'] ?? '').toString().trim();
        if (!retainedIds.contains(id)) {
          existing = candidate;
          break;
        }
      }

      if (existing != null) {
        final id = existing['id'].toString();
        await client
            .from('metodos_pago')
            .update(row)
            .eq('comercio_id', comercioId)
            .eq('id', id);
        retainedIds.add(id);
      } else {
        final inserted = await client
            .from('metodos_pago')
            .insert(row)
            .select('id')
            .single();
        retainedIds.add(inserted['id'].toString());
      }
    }

    final obsoleteManagedIds = existingByType.entries
        .where(
          (entry) =>
              entry.key.startsWith('efectivo__') ||
              entry.key.startsWith('transferencia__') ||
              entry.key.startsWith('cashea__'),
        )
        .expand((entry) => entry.value)
        .map((row) => (row['id'] ?? '').toString().trim())
        .where((id) => id.isNotEmpty && !retainedIds.contains(id))
        .toSet()
        .toList();

    if (obsoleteManagedIds.isNotEmpty) {
      await client
          .from('metodos_pago')
          .delete()
          .eq('comercio_id', comercioId)
          .inFilter('id', obsoleteManagedIds);
    }
  }

  void _previousStep() {
    _ensureCurrentStepInFlow();
    if (_currentStepFlowIndex == 0) {
      return;
    }

    setState(() {
      _step = _activeSteps[_currentStepFlowIndex - 1];
    });
    unawaited(_saveDraft());
  }

  Map<String, dynamic> _defaultBrandingIaPayload({
    required String primary,
    required String accent,
    required String surface,
    required String text,
  }) {
    final layoutType = switch (_selectedLayoutId) {
      'list' => 'list',
      'compact' => 'compact',
      _ => 'grid',
    };

    return <String, dynamic>{
      'schema_version': 2,
      'color_principal': primary,
      'color_secundario': accent,
      'fuente_titulos': _selectedHeadingFont,
      'fuente_cuerpo': 'Roboto',
      'estilo_botones': 'rounded',
      'mood_tags': <String>['moderno'],
      'descripcion_visual': 'Menu digital personalizado.',
      'layout_type': layoutType,
      'config_visual': <String, dynamic>{
        'items_per_row': 2,
        'menu_sticky': true,
        'show_images': true,
      },
      'config_negocio': <String, dynamic>{
        'metodos_pago': <String>['efectivo'],
        'moneda_default': _baseCurrency,
        'order_management_mode': 'whatsapp_manual',
        'whatsapp_order_format': 'detailed',
      },
      'colores_personalizados': <String, dynamic>{
        'background': surface,
        'card_surface': surface,
        'text_on_primary': text,
      },
    };
  }

  Future<void> _saveWhatsappOrderFormat(String comercioId) async {
    if (!MerchantSession.canManageSettings ||
        comercioId != _editingComercioId) {
      throw const FormatException(
        'No tienes permiso para editar este negocio.',
      );
    }
    final client = Supabase.instance.client;
    final current = await client
        .from('comercios')
        .select('branding_ia')
        .eq('id', comercioId)
        .maybeSingle();
    if (current == null) {
      throw const FormatException(
        'No se pudo cargar la configuración del negocio.',
      );
    }
    final branding = Map<String, dynamic>.from(
      _toStringDynamicMap(current['branding_ia']),
    );
    final config = Map<String, dynamic>.from(
      _toStringDynamicMap(branding['config_negocio']),
    );
    config['order_management_mode'] = _orderManagementMode == 'whatsapp_manual'
        ? 'whatsapp_manual'
        : 'platform';
    config['whatsapp_order_format'] =
        _orderManagementMode == 'whatsapp_manual' ||
            _whatsappOrderFormat == 'detailed'
        ? 'detailed'
        : 'summary';
    final catalogEnabled = _effectiveCatalogModeEnabled;
    _catalogModeEnabled = catalogEnabled;
    final homeConfig = KioskHomeConfig.fromConfigNegocio(config).copyWith(
      catalogo: catalogEnabled,
      verMetodosPago: catalogEnabled ? _showPaymentMethodsOnHome : false,
    );
    branding['config_negocio'] = homeConfig.mergeIntoConfigNegocio(config);
    final saved = await client
        .from('comercios')
        .update({'branding_ia': branding})
        .eq('id', comercioId)
        .select('id')
        .maybeSingle();
    if (saved == null) {
      throw const FormatException('No se pudo guardar el formato de WhatsApp.');
    }
    _seedBrandingIa = branding;
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Operación y WhatsApp guardados.'),
        ),
      );
    }
  }

  Map<String, dynamic> _buildBrandingIaPayload() {
    final primary = _colorToHex(_paletteSuggestion.primary);
    final accent = _colorToHex(_paletteSuggestion.accent);
    final surface = _colorToHex(_paletteSuggestion.surface);
    final text = _colorToHex(_paletteSuggestion.text);

    if (_seedBrandingIa.isEmpty) {
      final payload = _defaultBrandingIaPayload(
        primary: primary,
        accent: accent,
        surface: surface,
        text: text,
      );
      final config = Map<String, dynamic>.from(
        _toStringDynamicMap(payload['config_negocio']),
      );
      config['social_links'] = _socialLinksPayload();
      config['order_management_mode'] =
          _orderManagementMode == 'whatsapp_manual'
          ? 'whatsapp_manual'
          : 'platform';
      config['whatsapp_order_format'] =
          _orderManagementMode == 'whatsapp_manual' ||
              _whatsappOrderFormat == 'detailed'
          ? 'detailed'
          : 'summary';
      final catalogEnabled = _effectiveCatalogModeEnabled;
      _catalogModeEnabled = catalogEnabled;
      payload['config_negocio'] = KioskHomeConfig.fromConfigNegocio(config)
          .copyWith(
            catalogo: catalogEnabled,
            verMetodosPago: catalogEnabled ? _showPaymentMethodsOnHome : false,
          )
          .mergeIntoConfigNegocio(config);
      return payload;
    }

    final merged = Map<String, dynamic>.from(_seedBrandingIa);
    merged['color_principal'] = primary;
    merged['color_secundario'] = accent;
    merged['fuente_titulos'] = _selectedHeadingFont;
    if ((merged['fuente_cuerpo']?.toString().trim() ?? '').isEmpty) {
      merged['fuente_cuerpo'] = 'Roboto';
    }

    final customColors = Map<String, dynamic>.from(
      _toStringDynamicMap(merged['colores_personalizados']),
    );
    customColors['background'] = surface;
    customColors['card_surface'] = surface;
    customColors['text_on_primary'] = text;
    merged['colores_personalizados'] = customColors;

    if (merged['schema_version'] == null) {
      merged['schema_version'] = 2;
    }
    if (!merged.containsKey('layout_type')) {
      merged['layout_type'] = switch (_selectedLayoutId) {
        'list' => 'list',
        'compact' => 'compact',
        _ => 'grid',
      };
    }
    if (!merged.containsKey('config_visual')) {
      merged['config_visual'] = <String, dynamic>{
        'items_per_row': 2,
        'menu_sticky': true,
        'show_images': true,
      };
    }
    if (!merged.containsKey('config_negocio')) {
      merged['config_negocio'] = <String, dynamic>{
        'metodos_pago': <String>['efectivo'],
        'moneda_default': _baseCurrency,
        'order_management_mode': 'whatsapp_manual',
        'whatsapp_order_format': 'detailed',
      };
    }

    final configNegocio = Map<String, dynamic>.from(
      _toStringDynamicMap(merged['config_negocio']),
    );
    configNegocio['social_links'] = _socialLinksPayload();
    configNegocio['moneda_default'] = _baseCurrency;
    configNegocio['checkout_currencies'] = _selectedCurrencies.toList();
    configNegocio['order_management_mode'] =
        _orderManagementMode == 'whatsapp_manual'
        ? 'whatsapp_manual'
        : 'platform';
    configNegocio['whatsapp_order_format'] =
        _orderManagementMode == 'whatsapp_manual' ||
            _whatsappOrderFormat == 'detailed'
        ? 'detailed'
        : 'summary';
    // Promotion is admin-only (admin.elmenuxfa.com). Preserve existing flag.
    // Do not let the restaurant self-promote from this panel.

    final exchangeRates = <String, dynamic>{};
    final exchangeRateModes = <String, dynamic>{};
    final exchangeRateSources = <String, dynamic>{};
    for (final currency in _selectedCurrencies) {
      if (currency == _baseCurrency) {
        continue;
      }
      final mode =
          _exchangeRateModeByCurrency[currency] ?? _exchangeRateMode;
      // Persist the established (manual/map) rate — never the live Auto
      // source — so saving while mode is Auto cannot replace e.g. 2,8 with
      // 0,33 in branding. Live conversion still uses sources when mode=auto.
      final established = _parseExchangeRate(
        _stashedManualExchangeRateByCurrency[currency] ??
            _exchangeRateByCurrency[currency],
      );
      final rate = established > 0
          ? established
          : _effectiveExchangeRateForCurrency(currency);
      if (rate > 0) {
        exchangeRates[currency] = rate;
      }
      exchangeRateModes[currency] = mode;
      exchangeRateSources[currency] =
          _exchangeRateSourceByCurrency[currency] ?? _exchangeRateSource;
    }
    configNegocio['exchange_rates'] = exchangeRates;
    configNegocio['exchange_rate_modes'] = exchangeRateModes;
    configNegocio['exchange_rate_sources'] = exchangeRateSources;
    // Additive and optional: legacy businesses never get this key.
    final exchangeRateAdjustments = <String, dynamic>{};
    for (final currency in _selectedCurrencies) {
      final adjustment = _adjustmentByCurrency[currency];
      if (currency == _baseCurrency || adjustment == null) {
        continue;
      }
      exchangeRateAdjustments[currency] = adjustment.toMap();
    }
    if (exchangeRateAdjustments.isNotEmpty ||
        configNegocio.containsKey('exchange_rate_adjustments')) {
      configNegocio['exchange_rate_adjustments'] = exchangeRateAdjustments;
    }
    final catalogEnabled = _effectiveCatalogModeEnabled;
    _catalogModeEnabled = catalogEnabled;
    merged['config_negocio'] = KioskHomeConfig.fromConfigNegocio(configNegocio)
        .copyWith(
          catalogo: catalogEnabled,
          verMetodosPago: catalogEnabled ? _showPaymentMethodsOnHome : false,
        )
        .mergeIntoConfigNegocio(configNegocio);

    return merged;
  }

  Map<String, dynamic> _socialLinksPayload() {
    final links = <String, dynamic>{};
    final values = <String, String>{
      'instagram': _instagramController.text.trim(),
      'facebook': _facebookController.text.trim(),
      'youtube': _youtubeController.text.trim(),
      'tiktok': _tiktokController.text.trim(),
    };
    for (final entry in values.entries) {
      if (entry.value.isNotEmpty) links[entry.key] = entry.value;
    }
    return links;
  }

  Map<String, dynamic> _paletteFieldsPayload() {
    return <String, dynamic>{
      'menu_palette': _selectedPaletteId,
      'menu_palette_primary': ColorArgbCodec.fromColor(
        _paletteSuggestion.primary,
      ),
      'menu_palette_accent': ColorArgbCodec.fromColor(
        _paletteSuggestion.accent,
      ),
      'menu_palette_surface': ColorArgbCodec.fromColor(
        _paletteSuggestion.surface,
      ),
      'menu_palette_text': ColorArgbCodec.fromColor(_paletteSuggestion.text),
      'menu_theme_mode': _normalizeMenuThemeMode(_menuThemeMode),
      'color_principal': _colorToHex(_paletteSuggestion.primary),
      'menu_font': _selectedHeadingFont,
      'branding_ia': _buildBrandingIaPayload(),
    };
  }

  String _normalizeMenuThemeMode(dynamic value) {
    final raw = value?.toString().trim().toLowerCase() ?? '';
    return raw == 'dark' ? 'dark' : 'light';
  }

  Future<void> _writeComercioFields(
    Map<String, dynamic> payload, {
    required Set<String> removable,
  }) async {
    final comercioId = (_editingComercioId ?? '').trim();
    if (comercioId.isEmpty) {
      return;
    }

    final data = Map<String, dynamic>.from(payload);
    while (true) {
      try {
        await Supabase.instance.client
            .from('comercios')
            .update(data)
            .eq('id', comercioId);
        final branding = data['branding_ia'];
        if (branding is Map) {
          _seedBrandingIa = Map<String, dynamic>.from(branding);
        }
        return;
      } on PostgrestException catch (error) {
        final msg = error.message.toLowerCase();
        String? key;

        for (final candidate in removable) {
          if (data.containsKey(candidate) &&
              msg.contains(candidate.toLowerCase())) {
            key = candidate;
            break;
          }
        }

        if (key == null) {
          rethrow;
        }
        data.remove(key);
      }
    }
  }

  Future<void> _persistPaletteChanges({bool force = false}) async {
    if (_isStandaloneSettings && !force) {
      return;
    }
    if ((_editingComercioId ?? '').trim().isEmpty) {
      return;
    }

    await _writeComercioFields(
      _paletteFieldsPayload(),
      removable: <String>{
        'menu_palette',
        'menu_palette_primary',
        'menu_palette_accent',
        'menu_palette_surface',
        'menu_palette_text',
        'menu_theme_mode',
        'color_principal',
        'branding_ia',
        'menu_font',
      },
    );
  }

  Future<ComercioModel> _upsertComercio({
    required User user,
    required String? logoUrl,
  }) async {
    final primaryCurrency = _baseCurrency;
    var quotedCurrency = primaryCurrency;
    var primaryExchangeRate = 1.0;
    for (final currency in _selectedCurrencies) {
      if (currency == primaryCurrency) {
        continue;
      }
      final rate = _effectiveExchangeRateForCurrency(currency);
      if (rate > primaryExchangeRate) {
        quotedCurrency = currency;
        primaryExchangeRate = rate;
      }
    }
    final allMethods = _selectedCurrencies
        .expand((currency) => _selectedPaymentsForCurrency(currency))
        .toSet();
    final defaultMethod = allMethods.isNotEmpty ? allMethods.first : 'Efectivo';
    final payload = <String, dynamic>{
      'owner_id': user.id,
      'nombre': _nameController.text.trim(),
      'slug': _normalizeSlug(_slugController.text),
      'categoria': _selectedCategory,
      if (_whatsappE164.isNotEmpty) 'whatsapp': _whatsappE164,
      if (_composeAddressWithNote().isNotEmpty)
        'direccion': _composeAddressWithNote(),
      if (_isVirtualBusiness) ...<String, dynamic>{
        'latitud': null,
        'longitud': null,
      } else ...<String, dynamic>{
        if (_businessLatitude != null) 'latitud': _businessLatitude,
        if (_businessLongitude != null) 'longitud': _businessLongitude,
      },
      'permite_delivery': _allowDelivery,
      'recibe_pedidos_whatsapp': _receiveOrdersOnWhatsapp,
      'negocio_virtual': _isVirtualBusiness,
      'estados_operacion': _persistedOperatingStates(),
      if (_publicDirectoryUiEnabled)
        'mostrar_en_directorio_publico': _showOnPublicDirectory,
      'logo_url': (logoUrl != null && logoUrl.trim().isNotEmpty)
          ? logoUrl.trim()
          : null,
      'moneda': primaryCurrency,
      'tasa_cambio_pesos': primaryCurrency == 'COP' && primaryExchangeRate > 0
          ? primaryExchangeRate
          : null,
      'exchange_rate_mode':
          _exchangeRateModeByCurrency[quotedCurrency] ?? _exchangeRateMode,
      'exchange_rate_source':
          _exchangeRateSourceByCurrency[quotedCurrency] ?? _exchangeRateSource,
      'exchange_rate_quote_currency': quotedCurrency == primaryCurrency
          ? null
          : quotedCurrency,
      'exchange_rate_value': primaryExchangeRate > 0
          ? primaryExchangeRate
          : null,
      'last_rate_update': primaryExchangeRate > 0
          ? DateTime.now().toUtc().toIso8601String()
          : null,
      'metodo_pago_predeterminado': defaultMethod,
      'metodos_pago': allMethods.toList(),
      'menu_layout': _selectedLayoutId,
      ..._paletteFieldsPayload(),
      'menu_footer': _selectedFooter,
      if (!widget.businessConfigOnly) 'onboarding_completed': true,
      // New commercios: never self-exempt; stay offline until Zeno payment.
      if (_editingComercioId == null) ...<String, dynamic>{
        'billing_exempt': false,
        'en_linea': false,
      },
    };

    final removable = <String>{
      'categoria',
      'whatsapp',
      'direccion',
      'latitud',
      'longitud',
      'permite_delivery',
      'recibe_pedidos_whatsapp',
      'negocio_virtual',
      'estados_operacion',
      'mostrar_en_directorio_publico',
      'slug',
      'logo_url',
      'moneda',
      'tasa_cambio_pesos',
      'exchange_rate_mode',
      'exchange_rate_source',
      'exchange_rate_quote_currency',
      'exchange_rate_value',
      'last_rate_update',
      'metodo_pago_predeterminado',
      'metodos_pago',
      'menu_layout',
      'menu_palette',
      'menu_palette_primary',
      'menu_palette_accent',
      'menu_palette_surface',
      'menu_palette_text',
      'menu_theme_mode',
      'color_principal',
      'branding_ia',
      'menu_font',
      'menu_footer',
    };

    Future<Map<String, dynamic>> write(Map<String, dynamic> data) async {
      if (_editingComercioId == null) {
        final row = await Supabase.instance.client
            .from('comercios')
            .insert(data)
            .select('id, slug, nombre, logo_url, whatsapp, en_linea')
            .single();
        return Map<String, dynamic>.from(row);
      }

      final row = await Supabase.instance.client
          .from('comercios')
          .update(data)
          .eq('id', _editingComercioId!)
          .select('id, slug, nombre, logo_url, whatsapp, en_linea')
          .single();
      return Map<String, dynamic>.from(row);
    }

    final data = Map<String, dynamic>.from(payload);

    while (true) {
      try {
        final row = await write(data);
        return ComercioModel.fromMap(row);
      } on PostgrestException catch (error) {
        final msg = error.message.toLowerCase();
        String? key;

        for (final candidate in removable) {
          if (data.containsKey(candidate) &&
              msg.contains(candidate.toLowerCase())) {
            key = candidate;
            break;
          }
        }

        if (key == null) {
          rethrow;
        }
        data.remove(key);
      }
    }
  }

  Future<void> _saveBusiness() async {
    if (_saving) {
      return;
    }

    final user = Supabase.instance.client.auth.currentUser;
    if (user == null) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('No hay sesion activa.')));
      return;
    }

    if (!_canContinueIdentity()) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _identityContinueBlocker() ??
                'Completa nombre, URL disponible y logo.',
          ),
        ),
      );
      return;
    }

    _syncActiveCurrencyDataFromController();

    if (_selectedCurrencies.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Selecciona al menos 1 moneda de cobro.')),
      );
      return;
    }

    if (!_hasPrimaryCurrencySelected) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Selecciona la moneda principal.')),
      );
      return;
    }

    if (!_isExchangeRateConfigured()) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Configura una tasa de cambio antes de guardar.'),
        ),
      );
      return;
    }

    final paymentIssue = _paymentDetailsIssueMessage();
    if (paymentIssue != null) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(paymentIssue)));
      return;
    }

    final operationMessage = _operationValidationMessage();
    if (operationMessage != null) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(operationMessage)));
      return;
    }

    if (!widget.businessConfigOnly && !_hasMenuSetupCompleted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Debes completar el escaneo o usar la opcion manual antes de guardar.',
          ),
        ),
      );
      return;
    }

    setState(() => _saving = true);

    try {
      final logoUrl = await _uploadLogoIfNeeded(user);
      final comercio = await _upsertComercio(user: user, logoUrl: logoUrl);
      await _syncPaymentMethods(comercio.id);
      await _persistCheckoutBranding(comercio.id);

      SupabaseConfig.setCurrentComercioId(comercio.id, slug: comercio.slug);
      _draftPersistenceEnabled = false;
      await _clearDraft();

      if (!mounted) {
        return;
      }
      await _openCompletionActions();
    } on StorageException catch (error) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('No se pudo subir el logo: ${error.message}')),
      );
    } on PostgrestException catch (error) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('No se pudo guardar: ${error.message}')),
      );
    } catch (error) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('No se pudo completar: $error')));
    } finally {
      if (mounted) {
        setState(() => _saving = false);
      }
    }
  }

  Future<String?> _uploadLogoToStorage(User user, XFile logo) async {
    final bytes = await logo.readAsBytes();
    final extMatch = RegExp(r'\.([a-zA-Z0-9]+)$').firstMatch(logo.name);
    final ext = extMatch?.group(1)?.toLowerCase() ?? 'jpg';

    final path = _buildLogoPath(user.id, _nameController.text, ext);

    final contentType = switch (ext) {
      'png' => 'image/png',
      'webp' => 'image/webp',
      'gif' => 'image/gif',
      _ => 'image/jpeg',
    };

    await Supabase.instance.client.storage
        .from('logos-comercios')
        .uploadBinary(
          path,
          bytes,
          fileOptions: FileOptions(contentType: contentType, upsert: true),
        );

    return Supabase.instance.client.storage
        .from('logos-comercios')
        .getPublicUrl(path);
  }

  Future<String?> _uploadLogoIfNeeded(User user) async {
    final logo = _selectedLogo;
    if (logo == null) {
      final currentLogoUrl = _selectedLogoUrl.trim();
      return currentLogoUrl.isEmpty ? null : currentLogoUrl;
    }

    return _uploadLogoToStorage(user, logo);
  }

  String _buildLogoPath(String userId, String businessName, String extension) {
    final safeName = businessName
        .trim()
        .toLowerCase()
        .replaceAll(RegExp(r'[^a-z0-9]+'), '-')
        .replaceAll(RegExp(r'-+'), '-')
        .replaceAll(RegExp(r'^-|-$'), '');

    final ext = extension.isEmpty ? 'jpg' : extension;
    final now = DateTime.now().millisecondsSinceEpoch;
    return '$userId/${safeName.isEmpty ? 'logo' : safeName}_$now.$ext';
  }

  Future<void> _openCompletionActions() async {
    if (!mounted) {
      return;
    }

    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('Configuracion guardada correctamente.')),
    );

    if (_isSettingsEditor) {
      Navigator.of(context).pop(true);
      return;
    }

    // Self-serve: after first menu save, go straight to Zeno billing.
    await Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const BillingPlanScreen()),
      (route) => false,
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_loadingExisting) {
      return const BrandedLoadingScreen(withScaffold: true);
    }

    _ensureCurrentStepInFlow();
    final progress = (_currentStepFlowIndex + 1) / _activeSteps.length;
    final localTheme = Theme.of(context).copyWith(
      textTheme: Theme.of(context).textTheme.apply(
        bodyColor: _setupTextHigh,
        displayColor: _setupTextHigh,
      ),
      iconTheme: const IconThemeData(color: _setupTextHigh),
      listTileTheme: const ListTileThemeData(
        textColor: _setupTextHigh,
        iconColor: _setupTextMedium,
      ),
      dividerColor: const Color(0xFF3B2F63),
    );

    return Theme(
      data: localTheme,
      child: Scaffold(
        backgroundColor: const Color(0xFF0F0B1D),
        appBar: AppBar(
          automaticallyImplyLeading: _showBackControls,
          backgroundColor: const Color(0xFF16102A),
          foregroundColor: _setupTextHigh,
          iconTheme: const IconThemeData(color: _setupTextHigh),
          titleTextStyle: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 28,
            fontWeight: FontWeight.w700,
          ),
          title: Text(_settingsSectionTitle),
        ),
        body: SafeArea(
          child: LayoutBuilder(
            builder: (context, constraints) {
              final compact = constraints.maxWidth < 420;
              final useDesktopContentWidth = constraints.maxWidth >= 960;
              final desktopContentWidth = (constraints.maxWidth - 40)
                  .clamp(0.0, 860.0)
                  .toDouble();
              final content = Column(
                children: [
                  if (_isStandaloneSettings)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(18, 12, 18, 4),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          _settingsSectionSubtitle,
                          style: const TextStyle(
                            color: _setupTextMedium,
                            fontSize: 12,
                          ),
                        ),
                      ),
                    )
                  else
                    Padding(
                      padding: const EdgeInsets.fromLTRB(14, 10, 14, 6),
                      child: _StepPills(step: _step, steps: _activeSteps),
                    ),
                  if (_showDraftRecoveredHint)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(14, 0, 14, 6),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 6,
                          ),
                          decoration: BoxDecoration(
                            color: const Color(0xFF1D1638),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: const Color(0xFF3B2F63)),
                          ),
                          child: const Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                Icons.history_rounded,
                                size: 14,
                                color: Color(0xFFD8B4FE),
                              ),
                              SizedBox(width: 6),
                              Text(
                                'Recuperado borrador',
                                style: TextStyle(
                                  color: Color(0xFFEDE9FE),
                                  fontSize: 12,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  Expanded(
                    child: Padding(
                      key: ValueKey<_SetupStep>(_step),
                      padding: const EdgeInsets.fromLTRB(14, 10, 14, 10),
                      child: _buildStepContent(compact),
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(14, 6, 14, 14),
                    child: Row(
                      children: [
                        if (_showStepBackButton)
                          Expanded(
                            child: OutlinedButton(
                              onPressed: _previousStep,
                              style: OutlinedButton.styleFrom(
                                foregroundColor: Colors.white,
                                disabledForegroundColor: const Color(
                                  0xFFB6A9D7,
                                ),
                                side: const BorderSide(
                                  color: Color(0xFF5F4B93),
                                ),
                                minimumSize: const Size.fromHeight(50),
                              ),
                              child: const Text('Atras'),
                            ),
                          ),
                        if (_showStepBackButton) const SizedBox(width: 10),
                        Expanded(
                          flex: _showStepBackButton ? (compact ? 1 : 2) : 1,
                          child: FilledButton(
                            onPressed: _saving ? null : _nextStep,
                            style: FilledButton.styleFrom(
                              backgroundColor: _palette.primary,
                              minimumSize: const Size.fromHeight(50),
                            ),
                            child: Text(
                              _saving
                                  ? 'Guardando...'
                                  : _isLastStepInFlow
                                  ? (_isSettingsEditor
                                        ? 'Guardar cambios'
                                        : (_isEditing
                                              ? 'Guardar y continuar al pago'
                                              : 'Publicar mi menú — USD 10/mes'))
                                  : 'Continuar',
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              );

              return Column(
                children: [
                  if (!_isStandaloneSettings)
                    LinearProgressIndicator(
                      value: progress,
                      minHeight: 4,
                      backgroundColor: const Color(0xFF281D49),
                      valueColor: AlwaysStoppedAnimation<Color>(
                        _palette.primary,
                      ),
                    ),
                  Expanded(
                    child: useDesktopContentWidth
                        ? Center(
                            child: SizedBox(
                              width: desktopContentWidth,
                              child: content,
                            ),
                          )
                        : content,
                  ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }

  Widget _buildStepContent(bool compact) {
    final child = switch (_step) {
      _SetupStep.identity => _buildIdentityStep(compact),
      _SetupStep.style => _buildStyleStep(),
      _SetupStep.checkout => _buildCheckoutStep(),
      _SetupStep.operation => _buildOperationStep(),
      _SetupStep.scan => _buildScanStep(),
      _SetupStep.finish => _buildFinishStep(),
    };

    return SingleChildScrollView(
      padding: EdgeInsets.only(bottom: _step == _SetupStep.finish ? 24 : 12),
      child: child,
    );
  }

  Widget _buildIdentityStep(bool compact) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _MenuPreviewNavbar(
          compact: compact,
          nameController: _nameController,
          category: _selectedCategory,
          onNameChanged: _onNameChanged,
          onPickLogo: _pickLogo,
          selectedLogo: _selectedLogo,
          selectedLogoUrl: _selectedLogoUrl,
          logoRequiredMissing: !_hasLogoSelected,
        ),
        const SizedBox(height: 12),
        _UrlBar(
          slugController: _slugController,
          onChanged: _onSlugChanged,
          checkingSlug: _checkingSlug,
          isSlugAvailable: _isSlugAvailable,
          slugMessage: _slugAvailabilityMessage,
        ),
        const SizedBox(height: 12),
        TextFormField(
          key: ValueKey<String>('sector-$_selectedCategory'),
          readOnly: true,
          onTap: _openSectorPicker,
          initialValue: _selectedCategory,
          decoration: _fieldDecoration(
            'Sector',
            Icons.storefront_rounded,
          ).copyWith(suffixIcon: const Icon(Icons.keyboard_arrow_down_rounded)),
        ),
        const SizedBox(height: 6),
        const Text(
          'Selecciona el sector de tu negocio. Incluye gastronomia y otros rubros.',
          style: TextStyle(color: _setupTextLow, fontSize: 12),
        ),
        const SizedBox(height: 18),
        Text(
          'Redes sociales (opcional)',
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 18,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 4),
        const Text(
          'Agrega solo las redes que quieras mostrar en tu menú público.',
          style: TextStyle(color: _setupTextLow, fontSize: 12),
        ),
        const SizedBox(height: 10),
        _socialField(
          controller: _instagramController,
          label: 'Instagram',
          hint: 'instagram.com/tu-negocio',
          icon: Icons.camera_alt_outlined,
        ),
        const SizedBox(height: 8),
        _socialField(
          controller: _facebookController,
          label: 'Facebook',
          hint: 'facebook.com/tu-negocio',
          icon: Icons.facebook_rounded,
        ),
        const SizedBox(height: 8),
        _socialField(
          controller: _youtubeController,
          label: 'YouTube',
          hint: 'youtube.com/@tu-negocio',
          icon: Icons.play_circle_outline_rounded,
        ),
        const SizedBox(height: 8),
        _socialField(
          controller: _tiktokController,
          label: 'TikTok',
          hint: 'tiktok.com/@tu-negocio',
          icon: Icons.music_note_rounded,
        ),
      ],
    );
  }

  Widget _socialField({
    required TextEditingController controller,
    required String label,
    required String hint,
    required IconData icon,
  }) {
    return TextFormField(
      controller: controller,
      keyboardType: TextInputType.url,
      textInputAction: TextInputAction.next,
      decoration: _fieldDecoration(label, icon).copyWith(hintText: hint),
      onChanged: (_) => unawaited(_saveDraft()),
    );
  }

  Widget _buildStyleStep() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'APARIENCIA DEL MENÚ',
          style: GoogleFonts.poppins(
            color: _setupTextLow,
            fontSize: 12,
            fontWeight: FontWeight.w700,
            letterSpacing: 1.1,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          'Tema del menú',
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 19,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 8),
        _MenuThemeModeSelector(
          value: _menuThemeMode,
          onChanged: (mode) {
            setState(() => _menuThemeMode = _normalizeMenuThemeMode(mode));
            unawaited(() async {
              await _persistPaletteChanges();
              await _saveDraft();
            }());
          },
        ),
        const SizedBox(height: 6),
        Text(
          'Los colores se adaptarán automáticamente a tu logo.',
          style: TextStyle(
            color: _setupTextLow,
            fontSize: 12,
            fontWeight: FontWeight.w500,
          ),
        ),
        const SizedBox(height: 18),
        Text(
          'Paleta',
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 19,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 8),
        _SmartPaletteCard(
          palette: _paletteSuggestion,
          detectedColors: _logoDetectedColors,
          onEditPrimary: () => _editPaletteColor('primary'),
          onEditAccent: () => _editPaletteColor('accent'),
          onEditSurface: () => _editPaletteColor('surface'),
          onEditText: () => _editPaletteColor('text'),
        ),
        const SizedBox(height: 10),
        Align(
          alignment: Alignment.centerLeft,
          child: OutlinedButton.icon(
            onPressed: _isGeminiPaletteLoading
                ? null
                : () => unawaited(_regeneratePaletteFromLogo()),
            icon: const Icon(Icons.auto_awesome_rounded, size: 16),
            label: const Text('Regenerar colores desde el logo'),
            style: OutlinedButton.styleFrom(
              foregroundColor: const Color(0xFFD3E8FF),
              side: const BorderSide(color: Color(0xFF345A93)),
              textStyle: const TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
              ),
              visualDensity: VisualDensity.compact,
            ),
          ),
        ),
        if (_isGeminiPaletteLoading || _paletteStatusMessage != null) ...[
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: _paletteStatusIsError
                  ? const Color(0xFF2A1722)
                  : const Color(0xFF151F33),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: _paletteStatusIsError
                    ? const Color(0xFF7A294E)
                    : const Color(0xFF345A93),
              ),
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Row(
                  children: [
                    Icon(
                      _paletteStatusIsError
                          ? Icons.info_outline_rounded
                          : Icons.hourglass_bottom_rounded,
                      size: 18,
                      color: _paletteStatusIsError
                          ? const Color(0xFFFFB4CF)
                          : const Color(0xFFAED3FF),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _paletteStatusMessage ?? '',
                        style: TextStyle(
                          color: _paletteStatusIsError
                              ? const Color(0xFFFFD7E7)
                              : const Color(0xFFD3E8FF),
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ],
                ),
                if (_isGeminiPaletteLoading) ...[
                  const SizedBox(height: 10),
                  ClipRRect(
                    borderRadius: BorderRadius.circular(999),
                    child: const LinearProgressIndicator(
                      minHeight: 4,
                      backgroundColor: Color(0xFF233A61),
                      valueColor: AlwaysStoppedAnimation<Color>(
                        Color(0xFFAED3FF),
                      ),
                    ),
                  ),
                ],
                if (_paletteStatusIsError && !_isGeminiPaletteLoading) ...[
                  const SizedBox(height: 10),
                  Align(
                    alignment: Alignment.centerLeft,
                    child: OutlinedButton.icon(
                      onPressed: _selectedLogo == null
                          ? null
                          : () {
                              unawaited(
                                _refreshSmartStyleSuggestions(force: true),
                              );
                            },
                      icon: const Icon(Icons.refresh_rounded, size: 16),
                      label: const Text('Reintentar con IA'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: const Color(0xFFFFD7E7),
                        side: const BorderSide(color: Color(0xFFB85C87)),
                        textStyle: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                        ),
                        visualDensity: VisualDensity.compact,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ],
        const SizedBox(height: 14),
        Text(
          'Fuente sugerida',
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 19,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            ...(_showAllFontSuggestions
                    ? _fontSuggestions
                    : _fontSuggestions.take(2).toList())
                .map((fontName) {
                  final selected = _selectedHeadingFont == fontName;
                  return ChoiceChip(
                    label: Text(
                      fontName,
                      style: _headingFontStyle(
                        fontSize: 14,
                        fontWeight: selected
                            ? FontWeight.w700
                            : FontWeight.w500,
                        color: _setupTextHigh,
                      ),
                    ),
                    selected: selected,
                    onSelected: (_) {
                      setState(() {
                        _selectedHeadingFont = fontName;
                        _fontManuallyEdited = true;
                        _lastFontLogoPath = _selectedLogo?.path ?? '';
                      });
                      unawaited(_saveDraft());
                    },
                    selectedColor: const Color(0xFF2D2152),
                    backgroundColor: const Color(0xFF1A1432),
                    side: BorderSide(
                      color: selected
                          ? _palette.primary
                          : const Color(0xFF3B2F63),
                    ),
                    showCheckmark: false,
                  );
                }),
            if (_fontSuggestions.length > 1)
              ActionChip(
                label: Text(_showAllFontSuggestions ? 'Ver menos' : 'Ver mas'),
                onPressed: () {
                  setState(
                    () => _showAllFontSuggestions = !_showAllFontSuggestions,
                  );
                },
                backgroundColor: const Color(0xFF1A1432),
                side: const BorderSide(color: Color(0xFF3B2F63)),
                labelStyle: const TextStyle(
                  color: _setupTextMedium,
                  fontSize: 14,
                ),
              ),
          ],
        ),
        const SizedBox(height: 14),
        Text(
          'Vista rapida de marca',
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 19,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 8),
        _BrandMiniPreview(
          palette: _paletteSuggestion,
          selectedLogo: _selectedLogo,
          logoUrl: _selectedLogoUrl,
          businessName: _nameController.text.trim().isEmpty
              ? 'Tu menu'
              : _nameController.text.trim(),
          layoutName: _layouts
              .firstWhere(
                (item) => item.id == _selectedLayoutId,
                orElse: () => _layouts.first,
              )
              .name,
          headingStyleBuilder: _headingFontStyle,
        ),
      ],
    );
  }

  Widget _buildExchangeAdjustmentSection({
    required String baseCurrency,
    required String quoteCurrency,
  }) {
    final adjustment = _adjustmentByCurrency[quoteCurrency];
    final sourceRate = _rateForSource(
      _exchangeRateSource,
      quoteCurrency: quoteCurrency,
    );
    final inverted = _adjustmentIsInverted(quoteCurrency, sourceRate);
    final applied =
        adjustment != null &&
        adjustment.isActive &&
        !_adjustmentIssueByCurrency.containsKey(quoteCurrency);
    return ExchangeAdjustmentPanel(
      baseCurrency: baseCurrency,
      quoteCurrency: quoteCurrency,
      enabled: adjustment?.enabled == true,
      referenceController: _adjustmentReferenceController,
      referenceFromCode: inverted ? quoteCurrency : baseCurrency,
      referenceToCode: inverted ? baseCurrency : quoteCurrency,
      issue: _adjustmentIssueByCurrency[quoteCurrency] ?? '',
      sourceRate: sourceRate,
      effectiveRate: _resolveAutoRate(
        quoteCurrency,
        _exchangeRateSource,
        sourceRate,
      ),
      sourceLabel: switch (_exchangeRateSource) {
        _exchangeSourceBcvEur => 'BCV EUR',
        _exchangeSourceP2pBinance => 'P2P',
        _ => 'BCV USD',
      },
      factor: applied ? adjustment.factor : null,
      referenceValue: adjustment?.referenceValue,
      accent: _palette.primary,
      onToggled: _onAdjustmentToggled,
      onReferenceChanged: _onAdjustmentReferenceChanged,
    );
  }

  Widget _buildCheckoutStep() {
    try {
      return _buildCheckoutStepBody();
    } catch (error, stack) {
      final message = Error.safeToString(error);
      debugPrint('Checkout step build error: $message\n$stack');
      final showTechnical = message.isNotEmpty &&
          !message.startsWith("Instance of ") &&
          !message.contains('minified:');
      return Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'No se pudo mostrar cobros y tasa de cambio.',
              style: TextStyle(
                color: _setupTextHigh,
                fontSize: 16,
                fontWeight: FontWeight.w700,
              ),
            ),
            if (showTechnical) ...[
              const SizedBox(height: 8),
              Text(
                message,
                style: const TextStyle(color: Color(0xFFFFD1DC), fontSize: 12),
              ),
            ],
            const SizedBox(height: 12),
            const Text(
              'Vuelve al inicio e intenta de nuevo. Si sigue fallando, recarga la pagina.',
              style: TextStyle(color: _setupTextMedium, fontSize: 12),
            ),
          ],
        ),
      );
    }
  }

  String _checkoutCurrencyTitle(String code) {
    return switch (code) {
      'USD' => 'Dólares (USD)',
      'VES' => 'Bolívares (VES)',
      'COP' => 'Pesos colombianos (COP)',
      'EUR' => 'Euros (EUR)',
      _ => code,
    };
  }

  String _checkoutCurrencyFlag(String code) {
    return switch (code) {
      'USD' => '🇺🇸',
      'VES' => '🇻🇪',
      'COP' => '🇨🇴',
      'EUR' => '🇪🇺',
      _ => '💱',
    };
  }

  Widget _checkoutStepCard({
    required int number,
    required String title,
    String? subtitle,
    Widget? trailing,
    Widget? child,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 16),
      decoration: BoxDecoration(
        color: const Color(0xFF17122E),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFF3B2F63)),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final stackTrailing = trailing != null && constraints.maxWidth < 520;
          final heading = Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 28,
                height: 28,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: _palette.primary.withValues(alpha: 0.18),
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: _palette.primary.withValues(alpha: 0.55),
                  ),
                ),
                child: Text(
                  '$number',
                  style: TextStyle(
                    color: _palette.primary,
                    fontSize: 13,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: GoogleFonts.poppins(
                        color: _setupTextHigh,
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    if (subtitle != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        subtitle,
                        style: const TextStyle(
                          color: _setupTextMedium,
                          fontSize: 12.5,
                          height: 1.35,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              if (trailing != null && !stackTrailing) ...[
                const SizedBox(width: 12),
                trailing,
              ],
            ],
          );
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              heading,
              if (trailing != null && stackTrailing) ...[
                const SizedBox(height: 12),
                SizedBox(width: double.infinity, child: trailing),
              ],
              if (child != null) ...[
                const SizedBox(height: 14),
                child,
              ],
            ],
          );
        },
      ),
    );
  }

  void _switchCheckoutEditingCurrency(String currency) {
    if (_activeCheckoutCurrency == currency) {
      return;
    }
    setState(() {
      _syncActiveCurrencyDataFromController();
      _activeCheckoutCurrency = currency;
      _ensureCurrencyConfig(currency);
      _exchangeRateManuallyEdited = false;
      _exchangeRateMessage = null;
      _exchangeRateIsError = false;
      _loadActiveCurrencyIntoController();
    });
    unawaited(_saveDraft());
  }

  void _switchPaymentEditingCurrency(String currency) {
    if (_activePaymentCurrency == currency) {
      return;
    }
    setState(() {
      _activePaymentCurrency = currency;
      _ensureCurrencyConfig(currency);
    });
    unawaited(_saveDraft());
  }

  Widget _checkoutEditingCurrencyTabs({
    required List<String> currencies,
    required String activeCurrency,
    required ValueChanged<String> onSelected,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xFF120E25),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFF3B2F63)),
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            for (var index = 0; index < currencies.length; index++) ...[
              if (index > 0) const SizedBox(width: 4),
              Builder(
                builder: (context) {
                  final currency = currencies[index];
                  final selected = currency == activeCurrency;
                  return Material(
                    color: Colors.transparent,
                    child: InkWell(
                      onTap: () => onSelected(currency),
                      borderRadius: BorderRadius.circular(10),
                      child: Ink(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: BoxDecoration(
                          color: selected
                              ? _palette.primary
                              : Colors.transparent,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              _checkoutCurrencyFlag(currency),
                              style: const TextStyle(fontSize: 14),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              currency,
                              style: TextStyle(
                                color: selected
                                    ? Colors.white
                                    : _setupTextMedium,
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _checkoutSelectableCurrencyCard({
    required String currency,
    required bool selected,
    required bool isActive,
    required VoidCallback onTap,
    double? width,
  }) {
    final borderColor = selected
        ? (isActive ? _palette.primary : _palette.primary.withValues(alpha: 0.55))
        : const Color(0xFF3B2F63);
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Ink(
          width: width ?? 188,
          padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
          decoration: BoxDecoration(
            color: selected
                ? const Color(0xFF221A3F)
                : const Color(0xFF14102A),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: borderColor, width: selected ? 1.6 : 1),
          ),
          child: Row(
            children: [
              Text(
                _checkoutCurrencyFlag(currency),
                style: const TextStyle(fontSize: 18),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  _checkoutCurrencyTitle(currency),
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: _setupTextHigh,
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    height: 1.2,
                  ),
                ),
              ),
              Icon(
                selected
                    ? Icons.check_circle_rounded
                    : Icons.circle_outlined,
                size: 18,
                color: selected
                    ? const Color(0xFF7DD3FC)
                    : _setupTextLow,
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _checkoutModeSegment({
    required bool canUseAuto,
    required bool isAuto,
    required ValueChanged<bool> onChanged,
  }) {
    Widget segment({
      required String label,
      required IconData icon,
      required bool selected,
      required VoidCallback? onTap,
    }) {
      return Expanded(
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(10),
            child: Ink(
              padding: const EdgeInsets.symmetric(vertical: 10),
              decoration: BoxDecoration(
                color: selected
                    ? _palette.primary
                    : const Color(0xFF120E25),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    icon,
                    size: 16,
                    color: selected ? Colors.white : _setupTextMedium,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    label,
                    style: TextStyle(
                      color: selected ? Colors.white : _setupTextMedium,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xFF120E25),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFF3B2F63)),
      ),
      child: Row(
        children: [
          segment(
            label: 'Automática',
            icon: Icons.trending_up_rounded,
            selected: isAuto,
            onTap: !canUseAuto
                ? null
                : () {
                    if (!isAuto) onChanged(true);
                  },
          ),
          const SizedBox(width: 4),
          segment(
            label: 'Manual',
            icon: Icons.edit_rounded,
            selected: !isAuto,
            onTap: () {
              if (isAuto || !canUseAuto) onChanged(false);
            },
          ),
        ],
      ),
    );
  }

  Widget _checkoutSourceCard({
    required String label,
    required String value,
    required bool selected,
    required VoidCallback onTap,
    Widget? trailing,
  }) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Ink(
          width: 132,
          padding: const EdgeInsets.fromLTRB(10, 10, 10, 10),
          decoration: BoxDecoration(
            color: selected
                ? const Color(0xFF221A3F)
                : const Color(0xFF120E25),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? _palette.primary : const Color(0xFF3B2F63),
              width: selected ? 1.6 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      label,
                      style: TextStyle(
                        color: selected ? _setupTextHigh : _setupTextMedium,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  ?trailing,
                ],
              ),
              const SizedBox(height: 6),
              Text(
                value,
                style: const TextStyle(
                  color: _setupTextLow,
                  fontSize: 11,
                  height: 1.25,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _checkoutRateSummaryCard({
    required double rate,
    required String baseCurrency,
    required String quoteCurrency,
    required String? freshnessText,
    required Color healthColor,
    required VoidCallback onHistory,
  }) {
    final quoteLabel = quoteCurrency == 'VES' ? 'VES' : quoteCurrency;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
      decoration: BoxDecoration(
        color: const Color(0xFF1A2740),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0xFF334155)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Spacer(),
              if (freshnessText != null)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 8,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: const Color(0xFF12261C),
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(color: const Color(0xFF245C3A)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: healthColor,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        freshnessText,
                        style: const TextStyle(
                          color: Color(0xFFA7F3D0),
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            rate > 0
                ? '${_formatExchangeRateMasked(rate)} $quoteLabel'
                : '-- $quoteLabel',
            style: GoogleFonts.poppins(
              color: _setupTextHigh,
              fontSize: 28,
              fontWeight: FontWeight.w700,
              height: 1.1,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'por 1 $baseCurrency',
            style: const TextStyle(
              color: _setupTextMedium,
              fontSize: 13,
              fontWeight: FontWeight.w500,
            ),
          ),
          if (rate > 0) ...[
            const SizedBox(height: 8),
            Text(
              _formatConversionEquivalenceText(
                rate: rate,
                baseCurrency: baseCurrency,
                quoteCurrency: quoteCurrency,
              ),
              style: const TextStyle(
                color: Color(0xFFD3E8FF),
                fontSize: 11,
                fontWeight: FontWeight.w500,
              ),
            ),
          ],
          const SizedBox(height: 16),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton.icon(
              onPressed: onHistory,
              icon: const Icon(Icons.bar_chart_rounded, size: 18),
              label: const Text('Ver historial →'),
              style: TextButton.styleFrom(
                foregroundColor: const Color(0xFF7DD3FC),
                textStyle: const TextStyle(
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCheckoutStepBody() {
    if (_selectedCurrencies.isEmpty) {
      _selectedCurrencies.add('USD');
    }
    final hasPrimary = _hasPrimaryCurrencySelected;
    if (hasPrimary && !_selectedCurrencies.contains(_primaryCheckoutCurrency)) {
      _selectedCurrencies.add(_primaryCheckoutCurrency);
    }

    final baseCurrency = _baseCurrency;
    // Secondary currencies only (need FX). Payment methods use ALL selected
    // currencies including the primary (COP) — merchants also receive in base.
    final editingCurrencies = _selectedCurrencies
        .where((currency) => currency != baseCurrency)
        .toList(growable: false);
    final paymentCurrencies = _selectedCurrencies.toList(growable: false);
    final hasSecondary = editingCurrencies.isNotEmpty;
    // FX tab: prefer a secondary currency (primary has no rate to edit).
    if (!_selectedCurrencies.contains(_activeCheckoutCurrency) ||
        (_activeCheckoutCurrency == baseCurrency &&
            editingCurrencies.isNotEmpty)) {
      _activeCheckoutCurrency = editingCurrencies.isNotEmpty
          ? editingCurrencies.first
          : (paymentCurrencies.isNotEmpty
                ? paymentCurrencies.first
                : baseCurrency);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) {
          return;
        }
        _loadActiveCurrencyIntoController();
      });
    }
    // Payment tab: independent; may be the primary (COP).
    if (!_selectedCurrencies.contains(_activePaymentCurrency)) {
      _activePaymentCurrency = paymentCurrencies.contains(baseCurrency)
          ? baseCurrency
          : (paymentCurrencies.isNotEmpty
                ? paymentCurrencies.first
                : baseCurrency);
    }
    final currentCurrency = _currentCurrency;
    final paymentCurrency = _paymentCurrency;
    _ensureCurrencyConfig(currentCurrency);
    _ensureCurrencyConfig(paymentCurrency);
    _loadExchangeConfigForCurrency(currentCurrency);
    _enforceExchangeRulesForCurrency(currentCurrency);
    final requiresRate = _requiresExchangeRateForCurrency(currentCurrency);
    final canUseAuto =
        requiresRate && _hasAutoSourcesForCurrency(currentCurrency);
    final selectedProviderLastChecked = _providerLastChecked(
      _exchangeRateSource,
    );
    final selectedProviderFallback = _providerFallbackUsed(_exchangeRateSource);
    final providerHealth = _getProviderHealth(
      selectedProviderLastChecked,
      selectedProviderFallback,
    );
    final marketRatesFreshnessText = _providerFreshnessText(
      _exchangeRateSource,
    );
    final currentDisplayedRate = requiresRate
        ? (_exchangeRateMode == _exchangeModeAuto
              ? _resolveAutoRate(
                  currentCurrency,
                  _exchangeRateSource,
                  _rateForSource(
                    _exchangeRateSource,
                    quoteCurrency: currentCurrency,
                  ),
                )
              : _parseExchangeRate(_exchangeRateByCurrency[currentCurrency]))
        : 1.0;
    final allowBcv = _isBcvPairAvailable(currentCurrency);
    final allowP2p = _isP2pPairAvailable(currentCurrency);
    final allowGoogle = _isGooglePairAvailable(currentCurrency);
    final availableRadioSources = <String>[
      if (allowBcv) ...[_exchangeSourceBcvEur, _exchangeSourceBcvUsd],
      if (allowP2p) _exchangeSourceP2pBinance,
      if (allowGoogle) _exchangeSourceGoogle,
    ];
    final safeExchangeSource =
        availableRadioSources.contains(_exchangeRateSource)
        ? _exchangeRateSource
        : (availableRadioSources.isNotEmpty
              ? availableRadioSources.first
              : _exchangeRateSource);
    if (safeExchangeSource != _exchangeRateSource) {
      _exchangeRateSource = safeExchangeSource;
    }
    final currentPayments = _selectedPaymentsForCurrency(paymentCurrency);
    final currentDrafts = _paymentDraftsForCurrency(paymentCurrency);
    final isExchangeRateEditable =
        requiresRate && _exchangeRateMode == _exchangeModeManual;
    final isAutoMode =
        canUseAuto && _exchangeRateMode == _exchangeModeAuto;
    final secondaryCurrencies = _currencies
        .where((currency) => currency != baseCurrency)
        .toList();

    Future<void> setExchangeMode(bool enabled) async {
      setState(() {
        if (enabled) {
          // Leaving Manual: remember the established rate. Do NOT write the
          // live Auto rate into `_exchangeRateByCurrency` — the summary already
          // reads live sources while mode is Auto, and overwriting here was
          // silently replacing e.g. 2,8 with 0,33 on Manual→Auto→Manual.
          final fromController = _canonicalRateTextFromInput(
            _exchangeRateController.text.trim(),
            baseCurrency: baseCurrency,
            quoteCurrency: currentCurrency,
          );
          final fromMap =
              _exchangeRateByCurrency[currentCurrency]?.trim() ?? '';
          final established = _parseExchangeRate(fromController) > 0
              ? fromController
              : fromMap;
          if (_parseExchangeRate(established) > 0) {
            _exchangeRateByCurrency[currentCurrency] = established;
            _stashedManualExchangeRateByCurrency[currentCurrency] =
                established;
          }
          _exchangeRateMode = _exchangeModeAuto;
          _syncExchangeConfigForCurrency(currentCurrency);
          _exchangeRateManuallyEdited = false;
        } else {
          // Returning to Manual: prefer stash, else whatever is still in map.
          _exchangeRateMode = _exchangeModeManual;
          _syncExchangeConfigForCurrency(currentCurrency);
          final stashed =
              _stashedManualExchangeRateByCurrency[currentCurrency];
          if (stashed != null && _parseExchangeRate(stashed) > 0) {
            _exchangeRateByCurrency[currentCurrency] = stashed;
          }
          final stored = _exchangeRateByCurrency[currentCurrency] ?? '';
          final display = _inputTextFromCanonicalRate(
            stored,
            baseCurrency: baseCurrency,
            quoteCurrency: currentCurrency,
          );
          _exchangeRateController.value = TextEditingValue(
            text: display,
            selection: TextSelection.collapsed(offset: display.length),
          );
        }
      });
      await _saveDraft();
    }

    Future<void> selectExchangeSource(String value) async {
      if (value != _exchangeRateSource) {
        final proceed = await _confirmSourceChangeWithAdjustment(
          currentCurrency,
          _exchangeRateSource,
          value,
        );
        if (!proceed || !mounted) {
          return;
        }
      }
      setState(() {
        _exchangeRateSource = value;
        _syncExchangeConfigForCurrency(currentCurrency);
        final synced = _rateForSource(value);
        if (synced > 0) {
          // Only seed the map when empty; never replace an established rate.
          _setCanonicalExchangeRateForCurrency(
            currentCurrency,
            synced,
            preserveManualIfSet: true,
          );
        }
      });
      await _saveDraft();
    }

    final rateControls = <Widget>[
      _checkoutModeSegment(
        canUseAuto: canUseAuto,
        isAuto: isAutoMode,
        onChanged: (enabled) {
          unawaited(setExchangeMode(enabled));
        },
      ),
      if (!canUseAuto) ...[
        const SizedBox(height: 8),
        const Text(
          'Este par no tiene fuente automática disponible. Configúralo manualmente.',
          style: TextStyle(color: Color(0xFFFBBF24), fontSize: 11),
        ),
      ],
      if (isAutoMode && availableRadioSources.isNotEmpty) ...[
        const SizedBox(height: 14),
        const Text(
          'Fuente de la tasa',
          style: TextStyle(
            color: _setupTextMedium,
            fontSize: 12,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            if (allowBcv)
              _checkoutSourceCard(
                label: 'BCV USD',
                value: _rateBadgeText(
                  _exchangeSourceBcvUsd,
                  quoteCurrency: currentCurrency,
                ),
                selected: safeExchangeSource == _exchangeSourceBcvUsd,
                onTap: () {
                  unawaited(selectExchangeSource(_exchangeSourceBcvUsd));
                },
              ),
            if (allowBcv)
              _checkoutSourceCard(
                label: 'BCV EUR',
                value: _rateBadgeText(
                  _exchangeSourceBcvEur,
                  quoteCurrency: currentCurrency,
                ),
                selected: safeExchangeSource == _exchangeSourceBcvEur,
                onTap: () {
                  unawaited(selectExchangeSource(_exchangeSourceBcvEur));
                },
              ),
            if (allowP2p)
              _checkoutSourceCard(
                label: 'P2P Binance',
                value: _rateBadgeText(
                  _exchangeSourceP2pBinance,
                  quoteCurrency: currentCurrency,
                ),
                selected: safeExchangeSource == _exchangeSourceP2pBinance,
                onTap: () {
                  unawaited(selectExchangeSource(_exchangeSourceP2pBinance));
                },
              ),
            if (allowGoogle)
              _checkoutSourceCard(
                label: 'Google',
                value: _rateBadgeText(
                  _exchangeSourceGoogle,
                  quoteCurrency: currentCurrency,
                ),
                selected: safeExchangeSource == _exchangeSourceGoogle,
                trailing: _latestGoogleIsFallback
                    ? const Icon(
                        Icons.warning_amber_rounded,
                        size: 14,
                        color: Color(0xFFFBBF24),
                      )
                    : null,
                onTap: () {
                  unawaited(selectExchangeSource(_exchangeSourceGoogle));
                },
              ),
          ],
        ),
        if (isAdjustableExchangeSource(_exchangeRateSource)) ...[
          const SizedBox(height: 8),
          _buildExchangeAdjustmentSection(
            baseCurrency: baseCurrency,
            quoteCurrency: currentCurrency,
          ),
        ],
        if (_exchangeRateSource == _exchangeSourceGoogle &&
            selectedProviderFallback) ...[
          const SizedBox(height: 8),
          Row(
            children: [
              const Icon(
                Icons.warning_amber_rounded,
                size: 16,
                color: Color(0xFFFBBF24),
              ),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  providerHealth.message == 'Usando respaldo'
                      ? 'Google está usando un valor recuperado por fallo de conexión o parseo.'
                      : providerHealth.message,
                  style: const TextStyle(
                    color: Color(0xFFFBBF24),
                    fontSize: 11,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
        ],
      ],
      if (isExchangeRateEditable) ...[
        const SizedBox(height: 14),
        Builder(
          builder: (context) {
            final inverseUi = _usesInverseManualRateUi(
              baseCurrency,
              currentCurrency,
            );
            final defaultCanonical = _defaultExchangeRateFor(currentCurrency);
            final hint = inverseUi && defaultCanonical > 0
                ? _formatExchangeRateMasked(1 / defaultCanonical)
                : _formatExchangeRateMasked(defaultCanonical);
            return TextField(
              controller: _exchangeRateController,
              enabled: true,
              enableInteractiveSelection: false,
              onTap: _forceExchangeRateCursorAtEnd,
              textAlign: TextAlign.right,
              keyboardType: const TextInputType.numberWithOptions(
                decimal: true,
              ),
              inputFormatters: <TextInputFormatter>[
                _MoneyAmountInputFormatter(
                  decimalDigits: _exchangeRateInputDecimalDigits(
                    currentCurrency,
                  ),
                  maxIntegerDigits: 7,
                ),
              ],
              style: const TextStyle(color: _setupTextHigh),
              decoration: InputDecoration(
                labelText: 'Tasa manual',
                prefixText: inverseUi ? null : '1 $baseCurrency = ',
                suffixText: inverseUi
                    ? ' $baseCurrency = 1 $currentCurrency'
                    : ' $currentCurrency',
                hintText: hint,
                filled: true,
                fillColor: const Color(0xFF120E25),
                labelStyle: const TextStyle(color: _setupTextLow),
                hintStyle: const TextStyle(color: _setupTextLow),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: Color(0xFF3B2F63)),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: const BorderSide(color: Color(0xFF3B2F63)),
                ),
              ),
              onChanged: (_) {
                _exchangeRateManuallyEdited = true;
                final canonical = _canonicalRateTextFromInput(
                  _exchangeRateController.text.trim(),
                  baseCurrency: baseCurrency,
                  quoteCurrency: currentCurrency,
                );
                _exchangeRateByCurrency[currentCurrency] = canonical;
                if (_parseExchangeRate(canonical) > 0) {
                  _stashedManualExchangeRateByCurrency[currentCurrency] =
                      canonical;
                }
                unawaited(_saveDraft());
              },
            );
          },
        ),
      ],
      if (_exchangeRateMessage != null) ...[
        const SizedBox(height: 10),
        Text(
          _exchangeRateMessage!,
          style: TextStyle(
            color: _exchangeRateIsError
                ? const Color(0xFFFFC7D8)
                : const Color(0xFFD3E8FF),
            fontSize: 12,
            fontWeight: FontWeight.w500,
          ),
        ),
      ],
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        _checkoutStepCard(
          number: 1,
          title: 'Moneda principal',
          subtitle: 'Selecciona la moneda en la que tienes tus precios.',
          trailing: Container(
            constraints: const BoxConstraints(minWidth: 180, maxWidth: 420),
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: BoxDecoration(
              color: const Color(0xFF120E25),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFF3B2F63)),
            ),
            child: DropdownButtonHideUnderline(
              child: DropdownButton<String>(
                value: hasPrimary ? _primaryCheckoutCurrency : null,
                hint: const Text(
                  'Elegir moneda',
                  style: TextStyle(color: _setupTextMedium, fontSize: 13),
                ),
                isExpanded: true,
                dropdownColor: const Color(0xFF1A1432),
                iconEnabledColor: _setupTextHigh,
                style: const TextStyle(color: _setupTextHigh, fontSize: 13),
                items: _currencies
                    .map(
                      (currency) => DropdownMenuItem<String>(
                        value: currency,
                        child: Text(
                          '${_checkoutCurrencyFlag(currency)}  ${_checkoutCurrencyTitle(currency)}',
                        ),
                      ),
                    )
                    .toList(),
                onChanged: (currency) {
                  if (currency == null) return;
                  setState(() {
                    _syncActiveCurrencyDataFromController();
                    _primaryCheckoutCurrency = currency;
                    _selectedCurrencies.add(currency);
                    final remainingSecondaries = _selectedCurrencies
                        .where((code) => code != currency)
                        .toList();
                    _activeCheckoutCurrency = remainingSecondaries.isNotEmpty
                        ? (remainingSecondaries.contains(
                                _activeCheckoutCurrency,
                              )
                              ? _activeCheckoutCurrency
                              : remainingSecondaries.first)
                        : currency;
                    _ensureCurrencyConfig(_activeCheckoutCurrency);
                    _exchangeRateManuallyEdited = false;
                    _exchangeRateMessage = null;
                    _exchangeRateIsError = false;
                    _loadActiveCurrencyIntoController();
                  });
                  unawaited(_saveDraft());
                },
              ),
            ),
          ),
          child: !hasPrimary
              ? const Text(
                  'Selecciona la moneda principal para continuar con la configuración de cobros.',
                  style: TextStyle(color: _setupTextMedium, fontSize: 12),
                )
              : null,
        ),
        if (hasPrimary) ...[
          const SizedBox(height: 14),
          _checkoutStepCard(
            number: 2,
            title: 'Monedas que también aceptas',
            subtitle:
                'Selecciona las monedas en las que recibirás pagos. ${_configuredCurrenciesCount()}/${_selectedCurrencies.length} monedas configuradas.',
            child: LayoutBuilder(
              builder: (context, constraints) {
                final maxW = constraints.maxWidth;
                final cardWidth = maxW < 360
                    ? maxW
                    : maxW < 720
                    ? (maxW - 10) / 2
                    : 200.0;
                return Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: secondaryCurrencies.map((currency) {
                    final selected = _selectedCurrencies.contains(currency);
                    final isActive = _activeCheckoutCurrency == currency;
                    return _checkoutSelectableCurrencyCard(
                      currency: currency,
                      selected: selected,
                      isActive: isActive,
                      width: cardWidth,
                      onTap: () {
                        setState(() {
                          _syncActiveCurrencyDataFromController();
                          if (!selected) {
                            _selectedCurrencies.add(currency);
                            _activeCheckoutCurrency = currency;
                            _ensureCurrencyConfig(currency);
                          } else if (!isActive) {
                            _activeCheckoutCurrency = currency;
                          } else {
                            _selectedCurrencies.remove(currency);
                            _selectedPaymentsByCurrency.remove(currency);
                            _paymentMethodDraftsByCurrency.remove(currency);
                            _exchangeRateByCurrency.remove(currency);
                            _adjustmentByCurrency.remove(currency);
                            _adjustmentIssueByCurrency.remove(currency);
                            _adjustmentDirtyCurrencies.remove(currency);
                            final remaining = _selectedCurrencies
                                .where((code) => code != baseCurrency)
                                .toList();
                            _activeCheckoutCurrency = remaining.isNotEmpty
                                ? remaining.first
                                : baseCurrency;
                          }
                          _exchangeRateManuallyEdited = false;
                          _exchangeRateMessage = null;
                          _exchangeRateIsError = false;
                          _loadActiveCurrencyIntoController();
                        });
                        unawaited(_saveDraft());
                      },
                    );
                  }).toList(),
                );
              },
            ),
          ),
          const SizedBox(height: 14),
          if (!hasSecondary)
            _checkoutStepCard(
              number: 3,
              title: 'Configurar tasa de cambio',
              subtitle:
                  'Marca otra moneda arriba para crear el par con $baseCurrency y editar su tasa.',
              child: Container(
                width: double.infinity,
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: const Color(0xFF120E25),
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: const Color(0xFF334155)),
                ),
                child: const Text(
                  'Ejemplo: si tus precios están en USD y cobras en bolívares, marca Bolívares (VES). Entonces verás la tasa aquí.',
                  style: TextStyle(
                    color: Color(0xFFCBD5E1),
                    fontSize: 12.5,
                    height: 1.4,
                  ),
                ),
              ),
            )
          else
            _checkoutStepCard(
              number: 3,
              title: 'Configurar tasa de cambio',
              subtitle: _usesInverseManualRateUi(baseCurrency, currentCurrency)
                  ? 'Editando ${_checkoutCurrencyTitle(currentCurrency)}. Indica cuántos $baseCurrency equivalen a 1 $currentCurrency.'
                  : 'Editando ${_checkoutCurrencyTitle(currentCurrency)}. Define cuánto vale 1 $baseCurrency en $currentCurrency.',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _checkoutEditingCurrencyTabs(
                    currencies: editingCurrencies,
                    activeCurrency: currentCurrency,
                    onSelected: _switchCheckoutEditingCurrency,
                  ),
                  const SizedBox(height: 14),
                  if (!requiresRate)
                    const Text(
                      'Selecciona una moneda aceptada en las pestañas para configurar su tasa.',
                      style: TextStyle(
                        color: _setupTextMedium,
                        fontSize: 12.5,
                      ),
                    )
                  else
                    LayoutBuilder(
                      builder: (context, constraints) {
                        final wide = constraints.maxWidth >= 760;
                        final controls = Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: rateControls,
                        );
                        final inverseUi = _usesInverseManualRateUi(
                          baseCurrency,
                          currentCurrency,
                        );
                        final summaryRate = inverseUi && currentDisplayedRate > 0
                            ? 1 / currentDisplayedRate
                            : currentDisplayedRate;
                        final summary = _checkoutRateSummaryCard(
                          rate: summaryRate,
                          baseCurrency: inverseUi
                              ? currentCurrency
                              : baseCurrency,
                          quoteCurrency: inverseUi
                              ? baseCurrency
                              : currentCurrency,
                          freshnessText:
                              isAutoMode ? marketRatesFreshnessText : null,
                          healthColor: providerHealth.color,
                          onHistory: _showRateHistorySheet,
                        );
                        if (!wide) {
                          return Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              controls,
                              const SizedBox(height: 14),
                              summary,
                            ],
                          );
                        }
                        return Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Expanded(flex: 7, child: controls),
                            const SizedBox(width: 16),
                            Expanded(flex: 5, child: summary),
                          ],
                        );
                      },
                    ),
                ],
              ),
            ),
          const SizedBox(height: 14),
          _checkoutStepCard(
            number: 4,
            title: 'Métodos de pago en $paymentCurrency',
            subtitle:
                'Configura cómo recibes pagos en ${_currencyLabel(paymentCurrency)}.',
            child: Column(
              children: [
                if (paymentCurrencies.length > 1) ...[
                  _checkoutEditingCurrencyTabs(
                    currencies: paymentCurrencies,
                    activeCurrency: paymentCurrency,
                    onSelected: _switchPaymentEditingCurrency,
                  ),
                  const SizedBox(height: 12),
                ],
                ..._paymentMethods.map((method) {
                final selected = currentPayments.contains(method);
                final draft =
                    currentDrafts[method] ??
                    _PaymentMethodDraft(method: method);
                final details = selected
                    ? _paymentSummaryLines(method, draft)
                    : const <String>[];
                final configured = selected && draft.hasAnyDetail;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.fromLTRB(12, 12, 12, 12),
                    decoration: BoxDecoration(
                      color: const Color(0xFF120E25),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(
                        color: selected
                            ? (configured
                                  ? _palette.primary.withValues(alpha: 0.45)
                                  : const Color(0xFF5A3351))
                            : const Color(0xFF3B2F63),
                      ),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Container(
                                  width: 36,
                                  height: 36,
                                  alignment: Alignment.center,
                                  decoration: BoxDecoration(
                                    color: method == 'Efectivo'
                                        ? const Color(0xFF153222)
                                        : method == 'Cashea'
                                            ? const Color(0xFF2A2808)
                                            : const Color(0xFF1A2740),
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: method == 'Cashea'
                                      ? ClipRRect(
                                          borderRadius: BorderRadius.circular(8),
                                          child: Image.asset(
                                            'assets/branding/menu_payments/cashea.png',
                                            width: 28,
                                            height: 28,
                                            fit: BoxFit.cover,
                                            errorBuilder: (_, __, ___) => Icon(
                                              _paymentMethodIcon(method),
                                              color: const Color(0xFFFFFD01),
                                              size: 20,
                                            ),
                                          ),
                                        )
                                      : Icon(
                                          _paymentMethodIcon(method),
                                          color: method == 'Efectivo'
                                              ? const Color(0xFFA7F3D0)
                                              : const Color(0xFF7DD3FC),
                                          size: 20,
                                        ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    _paymentMethodLabel(method),
                                    maxLines: 1,
                                    softWrap: false,
                                    overflow: TextOverflow.ellipsis,
                                    style: GoogleFonts.poppins(
                                      color: _setupTextHigh,
                                      fontSize: 15,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ),
                                if (selected && currentPayments.length > 1)
                                  IconButton(
                                    onPressed: () {
                                      setState(() {
                                        currentPayments.remove(method);
                                      });
                                      unawaited(_saveDraft());
                                    },
                                    icon: const Icon(
                                      Icons.close_rounded,
                                      size: 18,
                                    ),
                                    color: _setupTextMedium,
                                    tooltip:
                                        'Quitar ${_paymentMethodLabel(method)}',
                                    visualDensity: VisualDensity.compact,
                                    padding: EdgeInsets.zero,
                                    constraints: const BoxConstraints(
                                      minWidth: 32,
                                      minHeight: 32,
                                    ),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 10),
                            Wrap(
                              spacing: 8,
                              runSpacing: 8,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                if (selected)
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 8,
                                      vertical: 4,
                                    ),
                                    decoration: BoxDecoration(
                                      color: configured
                                          ? const Color(0xFF153222)
                                          : const Color(0xFF3A2A12),
                                      borderRadius: BorderRadius.circular(999),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(
                                          configured
                                              ? Icons.check_circle_rounded
                                              : Icons.schedule_rounded,
                                          size: 13,
                                          color: configured
                                              ? const Color(0xFFA7F3D0)
                                              : const Color(0xFFFBBF24),
                                        ),
                                        const SizedBox(width: 4),
                                        Text(
                                          configured
                                              ? 'Configurado'
                                              : 'Pendiente',
                                          style: TextStyle(
                                            color: configured
                                                ? const Color(0xFFA7F3D0)
                                                : const Color(0xFFFBBF24),
                                            fontSize: 11,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                OutlinedButton.icon(
                                  style: OutlinedButton.styleFrom(
                                    foregroundColor: _setupTextHigh,
                                    side: const BorderSide(
                                      color: Color(0xFF6B5A9A),
                                    ),
                                    visualDensity: VisualDensity.compact,
                                  ),
                                  onPressed: () async {
                                    if (!selected) {
                                      setState(() {
                                        currentPayments.add(method);
                                        currentDrafts.putIfAbsent(
                                          method,
                                          () => method == 'Efectivo'
                                              ? const _PaymentMethodDraft(
                                                  method: 'Efectivo',
                                                  extraDetails:
                                                      _defaultCashNote,
                                                )
                                              : method == 'Cashea'
                                                  ? const _PaymentMethodDraft(
                                                      method: 'Cashea',
                                                      casheaMinAmount:
                                                          _defaultCasheaMinAmount,
                                                      description:
                                                          'Paga en cuotas. El vendedor te enviará las instrucciones para pagar en cuotas.',
                                                    )
                                                  : _PaymentMethodDraft(
                                                      method: method,
                                                    ),
                                        );
                                      });
                                      unawaited(_saveDraft());
                                    }
                                    if (method == 'Transferencia' &&
                                        (currentDrafts['Transferencia']
                                                    ?.transferAccounts
                                                    .length ??
                                                0) >=
                                            _maxTransferAccountsPerCurrency) {
                                      if (!mounted) return;
                                      ScaffoldMessenger.of(
                                        context,
                                      ).showSnackBar(
                                        SnackBar(
                                          content: Text(
                                            'Maximo $_maxTransferAccountsPerCurrency cuentas por moneda.',
                                          ),
                                        ),
                                      );
                                      return;
                                    }
                                    await _openPaymentMethodEditor(method);
                                  },
                                  icon: const Icon(
                                    Icons.settings_rounded,
                                    size: 16,
                                  ),
                                  label: const Text('Configurar'),
                                ),
                              ],
                            ),
                          ],
                        ),
                        if (selected) ...[
                          if (details.isEmpty) ...[
                            const SizedBox(height: 10),
                            const Text(
                              'Aún no has agregado datos para este método.',
                              style: TextStyle(
                                color: _setupTextMedium,
                                fontSize: 12,
                              ),
                            ),
                          ] else ...[
                            const SizedBox(height: 10),
                            ...details.take(4).map(
                              (line) => Padding(
                                padding: const EdgeInsets.only(bottom: 4),
                                child: Text(
                                  line,
                                  style: const TextStyle(
                                    color: _setupTextMedium,
                                    fontSize: 12,
                                  ),
                                ),
                              ),
                            ),
                          ],
                          if (method == 'Transferencia' &&
                              draft.transferAccounts.isEmpty) ...[
                            const SizedBox(height: 12),
                            Container(
                              width: double.infinity,
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: const Color(0xFF17122E),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: const Color(0xFF3B2F63),
                                ),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  const Text(
                                    'Aún no tienes cuentas de pago digital.',
                                    style: TextStyle(
                                      color: _setupTextHigh,
                                      fontSize: 13,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  const SizedBox(height: 4),
                                  const Text(
                                    'Crea la primera cuenta y agrega solo los campos que necesites.',
                                    style: TextStyle(
                                      color: _setupTextMedium,
                                      fontSize: 12,
                                    ),
                                  ),
                                  const SizedBox(height: 10),
                                  FilledButton.icon(
                                    onPressed: () {
                                      if (draft.transferAccounts.length >=
                                          _maxTransferAccountsPerCurrency) {
                                        ScaffoldMessenger.of(
                                          context,
                                        ).showSnackBar(
                                          SnackBar(
                                            content: Text(
                                              'Maximo $_maxTransferAccountsPerCurrency cuentas por moneda.',
                                            ),
                                          ),
                                        );
                                        return;
                                      }
                                      unawaited(
                                        _openPaymentMethodEditor(
                                          'Transferencia',
                                        ),
                                      );
                                    },
                                    icon: const Icon(
                                      Icons.add_rounded,
                                      size: 16,
                                    ),
                                    label: const Text('Crear primera cuenta'),
                                  ),
                                ],
                              ),
                            ),
                          ],
                          if (method == 'Transferencia' &&
                              draft.transferAccounts.isNotEmpty) ...[
                            const SizedBox(height: 12),
                            ...List.generate(draft.transferAccounts.length, (
                              index,
                            ) {
                              final account = draft.transferAccounts[index];
                              return Padding(
                                padding: const EdgeInsets.only(bottom: 8),
                                child: Container(
                                  width: double.infinity,
                                  padding: const EdgeInsets.all(10),
                                  decoration: BoxDecoration(
                                    color: const Color(0xFF17122E),
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(
                                      color: const Color(0xFF3B2F63),
                                    ),
                                  ),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Row(
                                        children: [
                                          Expanded(
                                            child: Text(
                                              account.name.trim().isEmpty
                                                  ? 'Cuenta ${index + 1}'
                                                  : account.name.trim(),
                                              style: const TextStyle(
                                                color: _setupTextHigh,
                                                fontSize: 13,
                                                fontWeight: FontWeight.w700,
                                              ),
                                            ),
                                          ),
                                          IconButton(
                                            onPressed: () {
                                              setState(() {
                                                final updated = draft
                                                    .transferAccounts
                                                    .toList();
                                                updated.removeAt(index);
                                                _paymentMethodDraftsByCurrency[currentCurrency]!['Transferencia'] =
                                                    draft.copyWith(
                                                      transferAccounts:
                                                          updated,
                                                    );
                                              });
                                              unawaited(_saveDraft());
                                            },
                                            icon: const Icon(
                                              Icons.delete_outline_rounded,
                                              size: 18,
                                              color: Color(0xFFFFD1DC),
                                            ),
                                          ),
                                        ],
                                      ),
                                      if (account.fields.isEmpty)
                                        const Text(
                                          'Sin campos configurados',
                                          style: TextStyle(
                                            color: _setupTextMedium,
                                            fontSize: 12,
                                          ),
                                        )
                                      else
                                        ...account.fields
                                            .take(3)
                                            .map(
                                              (field) => Padding(
                                                padding: const EdgeInsets.only(
                                                  bottom: 2,
                                                ),
                                                child: Text(
                                                  '${field.label.trim().isEmpty ? _TransferFieldDraft.labelForType(field.type) : field.label}: ${field.value}',
                                                  style: const TextStyle(
                                                    color: _setupTextMedium,
                                                    fontSize: 12,
                                                  ),
                                                ),
                                              ),
                                            ),
                                      const SizedBox(height: 6),
                                      OutlinedButton.icon(
                                        style: OutlinedButton.styleFrom(
                                          foregroundColor: _setupTextHigh,
                                          side: const BorderSide(
                                            color: Color(0xFF6B5A9A),
                                          ),
                                        ),
                                        onPressed: () {
                                          unawaited(
                                            _openPaymentMethodEditor(
                                              'Transferencia',
                                              transferIndex: index,
                                            ),
                                          );
                                        },
                                        icon: const Icon(
                                          Icons.edit_rounded,
                                          size: 15,
                                        ),
                                        label: const Text('Editar cuenta'),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            }),
                            if (draft.transferAccounts.length <
                                _maxTransferAccountsPerCurrency) ...[
                              const SizedBox(height: 4),
                              SizedBox(
                                width: double.infinity,
                                child: OutlinedButton.icon(
                                  style: OutlinedButton.styleFrom(
                                    foregroundColor: _setupTextHigh,
                                    side: const BorderSide(
                                      color: Color(0xFFC4B5FD),
                                    ),
                                    padding: const EdgeInsets.symmetric(
                                      vertical: 12,
                                    ),
                                  ),
                                  onPressed: () {
                                    unawaited(
                                      _openPaymentMethodEditor(
                                        'Transferencia',
                                      ),
                                    );
                                  },
                                  icon: const Icon(
                                    Icons.add_rounded,
                                    size: 18,
                                  ),
                                  label: Text(
                                    draft.transferAccounts.length == 1
                                        ? 'Añadir otro método digital'
                                        : 'Añadir otra cuenta digital',
                                  ),
                                ),
                              ),
                            ],
                          ],
                        ],
                      ],
                    ),
                  ),
                );
              }),
              ],
            ),
          ),
        ],
      ],
    );
  }

  Widget _buildOperationStep() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Operacion del negocio',
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 19,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 6),
        const Text(
          'Configura como recibir pedidos y como contactarte.',
          style: TextStyle(color: _setupTextMedium, fontSize: 12),
        ),
        const SizedBox(height: 12),
        IntlPhoneField(
          controller: _whatsappController,
          initialCountryCode: _selectedPhoneCountryIso.trim().isEmpty
              ? 'VE'
              : _selectedPhoneCountryIso,
          languageCode: 'es',
          style: const TextStyle(color: _setupTextHigh),
          dropdownTextStyle: const TextStyle(
            color: _setupTextHigh,
            fontWeight: FontWeight.w600,
          ),
          pickerDialogStyle: PickerDialogStyle(
            backgroundColor: const Color(0xFF120E25),
            countryNameStyle: const TextStyle(
              color: _setupTextHigh,
              fontWeight: FontWeight.w700,
            ),
            countryCodeStyle: const TextStyle(
              color: _setupTextMedium,
              fontWeight: FontWeight.w600,
            ),
            searchFieldCursorColor: _setupTextHigh,
            searchFieldInputDecoration: InputDecoration(
              labelText: 'Buscar pais',
              labelStyle: const TextStyle(color: _setupTextLow),
              hintText: 'Ej. Venezuela, Colombia',
              hintStyle: const TextStyle(color: _setupTextLow),
              suffixIcon: const Icon(Icons.search, color: _setupTextMedium),
              filled: true,
              fillColor: const Color(0xFF1A1433),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Color(0xFF3B2F63)),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: const BorderSide(color: Color(0xFF3B2F63)),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(12),
                borderSide: BorderSide(color: _palette.primary, width: 1.2),
              ),
            ),
            listTileDivider: const Divider(
              height: 1,
              thickness: 1,
              color: Color(0xFF2A2145),
            ),
          ),
          invalidNumberMessage: 'Numero invalido para ese pais.',
          disableLengthCheck: true,
          autovalidateMode: AutovalidateMode.onUserInteraction,
          inputFormatters: <TextInputFormatter>[
            FilteringTextInputFormatter.digitsOnly,
            NormalizeNationalPhoneFormatter(
              iso: _selectedPhoneCountryIso.trim().isEmpty
                  ? 'VE'
                  : _selectedPhoneCountryIso,
            ),
          ],
          decoration: InputDecoration(
            labelText: 'Numero de telefono / WhatsApp',
            hintText: 'Ej. 4141234567',
            filled: true,
            fillColor: const Color(0xFF120E25),
            labelStyle: const TextStyle(color: _setupTextLow),
            hintStyle: const TextStyle(color: _setupTextLow),
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: Color(0xFF3B2F63)),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: const BorderSide(color: Color(0xFF3B2F63)),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(12),
              borderSide: BorderSide(color: _palette.primary, width: 1.4),
            ),
          ),
          onCountryChanged: (country) {
            setState(() => _selectedPhoneCountryIso = country.code);
            _syncWhatsappControllerNational(
              country.code,
              _whatsappController.text,
            );
            unawaited(_saveDraft());
          },
          onChanged: (phone) {
            _syncWhatsappControllerNational(
              phone.countryISOCode,
              phone.number,
            );
            setState(() {
              _selectedPhoneCountryIso = phone.countryISOCode;
              if (_whatsappE164.isEmpty) {
                _receiveOrdersOnWhatsapp = false;
                _catalogModeEnabled = true;
              }
            });
            unawaited(_saveDraft());
          },
          validator: (phone) {
            final number = normalizeNationalPhoneDigits(
              phone?.number ?? '',
              iso: phone?.countryISOCode ?? _selectedPhoneCountryIso,
            );
            if (_receiveOrdersOnWhatsapp && number.isEmpty) {
              return 'Ingresa un numero de WhatsApp.';
            }
            final iso = (phone?.countryISOCode ?? _selectedPhoneCountryIso)
                .toUpperCase();
            if (number.isNotEmpty &&
                iso == 'VE' &&
                !isPlausibleVeNational(number)) {
              return 'Numero invalido para ese pais.';
            }
            return null;
          },
        ),
        if (widget.settingsSection ==
            MerchantBusinessSettingsSection.operations) ...[
          const SizedBox(height: 20),
          WhatsappOrderFormatSelector(
            value: _whatsappOrderFormat,
            showManagementMode: true,
            managementMode: _orderManagementMode,
            onManagementModeChanged:
                _saving || !MerchantSession.canManageSettings
                ? null
                : (value) => setState(() {
                    _orderManagementMode = value;
                    if (value == 'whatsapp_manual') {
                      _whatsappOrderFormat = 'detailed';
                      _receiveOrdersOnWhatsapp = true;
                    }
                  }),
            titleColor: _setupTextHigh,
            descriptionColor: _setupTextMedium,
            activeColor: _palette.primary,
            onChanged: _saving || !MerchantSession.canManageSettings
                ? null
                : (value) => setState(() => _whatsappOrderFormat = value),
          ),
        ],
        const SizedBox(height: 8),
        SwitchListTile.adaptive(
          value: _isVirtualBusiness,
          onChanged: (value) {
            setState(() {
              _isVirtualBusiness = value;
              if (value) {
                _addressController.clear();
                _locationNoteController.clear();
                _businessLatitude = null;
                _businessLongitude = null;
              }
            });
            unawaited(_saveDraft());
          },
          activeThumbColor: _palette.primary,
          activeTrackColor: _palette.primary.withValues(alpha: 0.45),
          inactiveThumbColor: const Color(0xFFE7E0F9),
          inactiveTrackColor: const Color(0xFF3A305A),
          contentPadding: const EdgeInsets.symmetric(horizontal: 4),
          title: const Text('No tengo una dirección'),
          subtitle: const Text(
            'No se muestra ubicación física pública. Puedes vender y ofrecer delivery igual.',
            style: TextStyle(color: _setupTextMedium, fontSize: 12),
          ),
        ),
        if (_isVirtualBusiness) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFF120E25),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFF3B2F63)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  '¿En qué estado(s) operas?',
                  style: TextStyle(
                    color: _setupTextHigh,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 4),
                const Text(
                  'Se usa en elmenuxfa.com para mostrarte en la región correcta y para saber dónde puedes hacer delivery.',
                  style: TextStyle(color: _setupTextMedium, fontSize: 12),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    TextButton(
                      onPressed: () {
                        setState(() {
                          _operatingStateSlugs
                            ..clear()
                            ..addAll(
                              venezuelaStates.map((state) => state.slug),
                            );
                        });
                        unawaited(_saveDraft());
                      },
                      child: const Text('Todos'),
                    ),
                    TextButton(
                      onPressed: _operatingStateSlugs.isEmpty
                          ? null
                          : () {
                              setState(_operatingStateSlugs.clear);
                              unawaited(_saveDraft());
                            },
                      child: const Text('Ninguno'),
                    ),
                    const Spacer(),
                    Text(
                      '${_operatingStateSlugs.length}/${venezuelaStates.length}',
                      style: const TextStyle(
                        color: _setupTextLow,
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    for (final state in venezuelaStates)
                      FilterChip(
                        label: Text(state.name),
                        selected: _operatingStateSlugs.contains(state.slug),
                        onSelected: (_) => _toggleOperatingState(state.slug),
                        selectedColor: _palette.primary.withValues(alpha: 0.35),
                        checkmarkColor: _setupTextHigh,
                        labelStyle: TextStyle(
                          color: _operatingStateSlugs.contains(state.slug)
                              ? _setupTextHigh
                              : _setupTextMedium,
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                        ),
                        side: BorderSide(
                          color: _operatingStateSlugs.contains(state.slug)
                              ? _palette.primary
                              : const Color(0xFF3B2F63),
                        ),
                        backgroundColor: const Color(0xFF1A1430),
                        showCheckmark: true,
                      ),
                  ],
                ),
                if (_operatingStateSlugs.isEmpty) ...[
                  const SizedBox(height: 8),
                  const Text(
                    'Elige al menos un estado para continuar.',
                    style: TextStyle(color: Color(0xFFFFB4A8), fontSize: 12),
                  ),
                ],
              ],
            ),
          ),
        ],
        if (!_isVirtualBusiness) ...[
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFF120E25),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFF3B2F63)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Ubicacion del negocio',
                  style: TextStyle(
                    color: _setupTextHigh,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                const Text(
                  'Direccion',
                  style: TextStyle(
                    color: _setupTextLow,
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  _addressController.text.trim().isEmpty
                      ? 'Sin direccion seleccionada. Abre el mapa y arrastra hasta el punto exacto del negocio.'
                      : _addressController.text.trim(),
                  style: const TextStyle(color: _setupTextMedium, fontSize: 12),
                ),
                if (_businessLatitude != null &&
                    _businessLongitude != null) ...[
                  const SizedBox(height: 4),
                  Text(
                    'Coordenadas: ${_businessLatitude!.toStringAsFixed(6)}, ${_businessLongitude!.toStringAsFixed(6)}',
                    style: const TextStyle(color: _setupTextLow, fontSize: 11),
                  ),
                ],
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: _openAddressPlacePicker,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _setupTextHigh,
                      side: const BorderSide(color: Color(0xFF6B5A9A)),
                    ),
                    icon: const Icon(Icons.place_rounded, size: 18),
                    label: Text(
                      _addressController.text.trim().isEmpty
                          ? 'Elegir punto en el mapa'
                          : 'Cambiar punto en el mapa',
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _locationNoteController,
                  onChanged: (_) => unawaited(_saveDraft()),
                  style: const TextStyle(color: _setupTextHigh),
                  maxLines: 2,
                  decoration: InputDecoration(
                    labelText: 'Referencia (opcional)',
                    hintText: 'Ej. Frente a la plaza, local esquina, piso 2',
                    labelStyle: const TextStyle(color: _setupTextLow),
                    hintStyle: const TextStyle(color: _setupTextLow),
                    filled: true,
                    fillColor: const Color(0xFF120E25),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                      borderSide: const BorderSide(color: Color(0xFF3B2F63)),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                      borderSide: const BorderSide(color: Color(0xFF3B2F63)),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                      borderSide: BorderSide(
                        color: _palette.primary,
                        width: 1.2,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
        const SizedBox(height: 8),
        SwitchListTile.adaptive(
          value: _allowDelivery,
          onChanged: (value) {
            setState(() => _allowDelivery = value);
            unawaited(_saveDraft());
          },
          activeThumbColor: _palette.primary,
          activeTrackColor: _palette.primary.withValues(alpha: 0.45),
          inactiveThumbColor: const Color(0xFFE7E0F9),
          inactiveTrackColor: const Color(0xFF3A305A),
          contentPadding: const EdgeInsets.symmetric(horizontal: 4),
          title: const Text(
            'Permitir delivery',
            style: TextStyle(
              color: _setupTextHigh,
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
          subtitle: const Text(
            'Activa entregas a domicilio para tus clientes.',
            style: TextStyle(color: _setupTextMedium, fontSize: 12),
          ),
        ),
        const SizedBox(height: 8),
        SwitchListTile.adaptive(
          value: _receiveOrdersOnWhatsapp,
          onChanged: _whatsappE164.isEmpty
              ? null
              : (value) {
                  setState(() => _receiveOrdersOnWhatsapp = value);
                  unawaited(_saveDraft());
                },
          activeThumbColor: _palette.primary,
          activeTrackColor: _palette.primary.withValues(alpha: 0.45),
          inactiveThumbColor: const Color(0xFFE7E0F9),
          inactiveTrackColor: const Color(0xFF3A305A),
          contentPadding: const EdgeInsets.symmetric(horizontal: 4),
          title: Text(
            'Mostrar boton de contacto por WhatsApp',
            style: TextStyle(
              color: _whatsappE164.isEmpty ? _setupTextMedium : _setupTextHigh,
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
          subtitle: Text(
            _whatsappE164.isEmpty
                ? 'Agrega un numero para habilitar esta opcion.'
                : 'Muestra un boton para que el cliente te contacte por WhatsApp.',
            style: const TextStyle(color: _setupTextMedium, fontSize: 12),
          ),
        ),
        const SizedBox(height: 8),
        SwitchListTile.adaptive(
          value: _effectiveCatalogModeEnabled,
          onChanged: _whatsappE164.isEmpty
              ? null
              : (value) {
                  setState(() {
                    _catalogModeEnabled = value;
                    if (value) {
                      _showPaymentMethodsOnHome = true;
                    }
                  });
                  unawaited(_saveDraft());
                },
          activeThumbColor: _palette.primary,
          activeTrackColor: _palette.primary.withValues(alpha: 0.45),
          inactiveThumbColor: const Color(0xFFE7E0F9),
          inactiveTrackColor: const Color(0xFF3A305A),
          contentPadding: const EdgeInsets.symmetric(horizontal: 4),
          title: Text(
            'Solo catalogo',
            style: TextStyle(
              color: _setupTextHigh,
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
          subtitle: Text(
            _whatsappE164.isEmpty
                ? 'Activo porque no hay WhatsApp: el cliente ve productos, suma el total y metodos de pago, sin enviar pedido.'
                : 'El cliente ve los productos, los suma y mira el total y los metodos de pago, sin enviar el mensaje de WhatsApp.',
            style: const TextStyle(color: _setupTextMedium, fontSize: 12),
          ),
        ),
        if (_effectiveCatalogModeEnabled) ...[
          SwitchListTile.adaptive(
            value: _showPaymentMethodsOnHome,
            onChanged: (value) {
              setState(() => _showPaymentMethodsOnHome = value);
              unawaited(_saveDraft());
            },
            activeThumbColor: _palette.primary,
            activeTrackColor: _palette.primary.withValues(alpha: 0.45),
            inactiveThumbColor: const Color(0xFFE7E0F9),
            inactiveTrackColor: const Color(0xFF3A305A),
            contentPadding: const EdgeInsets.symmetric(horizontal: 4),
            title: const Text(
              'Ver metodos de pago',
              style: TextStyle(
                color: _setupTextHigh,
                fontSize: 14,
                fontWeight: FontWeight.w600,
              ),
            ),
            subtitle: const Text(
              'Se muestran en la pantalla de inicio del catalogo. Por defecto queda activado.',
              style: TextStyle(color: _setupTextMedium, fontSize: 12),
            ),
          ),
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: const Color(0xFF120E25),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFF3B2F63)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'QR / enlace solo catalogo',
                  style: TextStyle(
                    color: _setupTextHigh,
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 6),
                const Text(
                  'Usa este enlace en el QR de mesa. Debe incluir ?catalogo=1: ahi solo funciona el catalogo. Sin el parametro, el menu normal no muestra "Ver catalogo" y sigue permitiendo pedir por WhatsApp.',
                  style: TextStyle(color: _setupTextMedium, fontSize: 12, height: 1.35),
                ),
                const SizedBox(height: 10),
                SelectableText(
                  _publicCatalogMenuUrl,
                  style: const TextStyle(
                    color: _setupTextHigh,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton.icon(
                    onPressed: _copyPublicCatalogMenuUrl,
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _setupTextHigh,
                      side: const BorderSide(color: Color(0xFF6B5A9A)),
                    ),
                    icon: const Icon(Icons.copy_rounded, size: 18),
                    label: const Text('Copiar enlace con parametro'),
                  ),
                ),
              ],
            ),
          ),
        ],
        if (_publicDirectoryUiEnabled) ...[
          const SizedBox(height: 8),
          SwitchListTile.adaptive(
            value: _showOnPublicDirectory,
            onChanged: (value) {
              setState(() {
                _showOnPublicDirectory = value;
              });
              unawaited(_saveDraft());
            },
            activeThumbColor: _palette.primary,
            activeTrackColor: _palette.primary.withValues(alpha: 0.45),
            inactiveThumbColor: const Color(0xFFE7E0F9),
            inactiveTrackColor: const Color(0xFF3A305A),
            contentPadding: const EdgeInsets.symmetric(horizontal: 4),
            title: const Text('Mostrar en elmenuxfa.com/clientes'),
            subtitle: const Text(
              'Aparece en el directorio donde los clientes descubren negocios cerca. Tu menu propio sigue en tu enlace.',
              style: TextStyle(color: _setupTextMedium, fontSize: 12),
            ),
          ),
          if (_directoryPromoted)
            const Padding(
              padding: EdgeInsets.fromLTRB(4, 4, 4, 0),
              child: Text(
                'Tu negocio esta marcado como sitio promocionado por el equipo ElMenuxFA.',
                style: TextStyle(color: _setupTextMedium, fontSize: 12),
              ),
            )
          else
            const Padding(
              padding: EdgeInsets.fromLTRB(4, 4, 4, 0),
              child: Text(
                'La promocion en el directorio se gestiona con el equipo ElMenuxFA (no se activa desde aqui).',
                style: TextStyle(color: _setupTextMedium, fontSize: 12),
              ),
            ),
        ],
      ],
    );
  }

  Widget _buildScanStep() {
    return SafeArea(
      top: false,
      bottom: true,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Menu',
            style: GoogleFonts.poppins(
              color: _setupTextHigh,
              fontSize: 19,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 6),
          const Text(
            'Escanea con camara, importa un archivo, describe tu menu con texto o crealo manualmente. Debes completar una opcion para continuar.',
            style: TextStyle(color: _setupTextMedium, fontSize: 12),
          ),
          const SizedBox(height: 14),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: const Color(0xFF17122E),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: _hasMenuSetupCompleted
                    ? const Color(0xFF2C6E49)
                    : const Color(0xFF3B2F63),
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      _hasMenuSetupCompleted
                          ? Icons.check_circle_rounded
                          : Icons.document_scanner_rounded,
                      color: _hasMenuSetupCompleted
                          ? const Color(0xFFA7F3D0)
                          : _setupTextMedium,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _menuScanCompleted
                            ? _menuAiSetupMode == _menuAiModeFileImport
                                  ? 'Menu importado con IA'
                                  : _menuAiSetupMode == _menuAiModeTextPrompt
                                  ? 'Menu creado desde texto con IA'
                                  : 'Menu creado con IA'
                            : _menuCatalogCount > 0
                            ? 'Creacion manual completada'
                            : 'Menu pendiente',
                        style: const TextStyle(
                          color: _setupTextHigh,
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  _menuScanCompleted
                      ? 'Catalogo: ${_scanCatalogName.isEmpty ? 'Menú principal' : _scanCatalogName} · $_scanCreatedCategories categorias · $_scanCreatedProducts productos.'
                      : _menuCatalogCount > 0
                      ? _menuCatalogCount == 1
                            ? 'Creacion manual lista: 1 menu detectado.'
                            : 'Creacion manual lista: $_menuCatalogCount menus detectados.'
                      : 'Usa IA o crealo manualmente para completar este paso.',
                  style: const TextStyle(color: _setupTextMedium, fontSize: 12),
                ),
                if ((_aiImageGenerationMessage ?? '').trim().isNotEmpty) ...[
                  const SizedBox(height: 6),
                  Text(
                    _aiImageGenerationMessage!,
                    style: TextStyle(
                      color: _aiImageGenerationMessageIsError
                          ? const Color(0xFFFCA5A5)
                          : const Color(0xFFA7F3D0),
                      fontSize: 12,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
                const SizedBox(height: 12),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    FilledButton.icon(
                      onPressed: _openMenuScan,
                      icon: const Icon(Icons.auto_awesome_rounded),
                      label: Text(
                        _menuScanCompleted &&
                                _menuAiSetupMode == _menuAiModeScan
                            ? 'Reescanear con IA'
                            : 'Escanear con camara',
                      ),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: _openMenuFileImport,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _setupTextHigh,
                        side: const BorderSide(color: Color(0xFF6B5A9A)),
                      ),
                      icon: const Icon(Icons.upload_file_rounded),
                      label: Text(
                        _menuScanCompleted &&
                                _menuAiSetupMode == _menuAiModeFileImport
                            ? 'Reimportar archivo con IA'
                            : 'Importar archivo con IA',
                      ),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: _showComingSoonPrompt,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _setupTextHigh,
                        side: const BorderSide(color: Color(0xFF6B5A9A)),
                      ),
                      icon: const Icon(Icons.chat_rounded),
                      label: Text(
                        _menuScanCompleted &&
                                _menuAiSetupMode == _menuAiModeTextPrompt
                            ? 'Regenerar desde prompt de texto'
                            : 'Crear desde prompt de texto',
                      ),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: _openManualMenuSetup,
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _setupTextHigh,
                        side: const BorderSide(color: Color(0xFF6B5A9A)),
                      ),
                      icon: const Icon(Icons.edit_note_rounded),
                      label: const Text('Crear manualmente'),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFinishStep() {
    final base = AppLinks.productionUrl;
    final slug = _normalizeSlug(_slugController.text);
    final futureUrl = slug.isEmpty ? '$base/v/tu-slug' : '$base/v/$slug';

    return SafeArea(
      top: false,
      bottom: true,
      child: Container(
        decoration: BoxDecoration(
          color: const Color(0xFF17122E),
          borderRadius: BorderRadius.circular(18),
          border: Border.all(color: const Color(0xFF3B2F63)),
        ),
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Revision final',
              style: GoogleFonts.poppins(
                color: _setupTextHigh,
                fontSize: 20,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 6),
            const Text(
              'Confirma la configuracion antes de guardar. Puedes previsualizar el menu con los datos actuales sin publicarlo.',
              style: TextStyle(color: _setupTextMedium, fontSize: 12),
            ),
            const SizedBox(height: 12),
            Text(
              _nameController.text.trim().isEmpty
                  ? 'Tu menu'
                  : _nameController.text.trim(),
              style: _headingFontStyle(
                color: _setupTextHigh,
                fontSize: 24,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              futureUrl,
              style: GoogleFonts.poppins(color: _setupTextLow, fontSize: 13),
            ),
            const SizedBox(height: 4),
            Text(
              'URL publica disponible despues de guardar y publicar el menu.',
              style: GoogleFonts.poppins(
                color: _setupTextLow.withValues(alpha: 0.85),
                fontSize: 11,
              ),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _SummaryTag(label: _selectedCategory),
                _SummaryTag(label: 'Tarjetas'),
                _SummaryTag(label: _selectedCurrencies.join(' + ')),
                _SummaryTag(
                  label: _allowDelivery ? 'Delivery activo' : 'Sin delivery',
                ),
                _SummaryTag(
                  label: _receiveOrdersOnWhatsapp
                      ? 'Pedidos por WhatsApp'
                      : 'Sin pedidos por WhatsApp',
                ),
              ],
            ),
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: const Color(0xFF120E25),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: const Color(0xFF3B2F63)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Contacto operativo',
                    style: GoogleFonts.poppins(
                      color: _setupTextHigh,
                      fontSize: 13,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'WhatsApp: ${_whatsappE164.isEmpty ? 'No configurado' : _whatsappE164}',
                    style: const TextStyle(
                      color: _setupTextMedium,
                      fontSize: 12,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    'Direccion: ${_addressController.text.trim().isEmpty ? 'No configurada' : _addressController.text.trim()}',
                    style: const TextStyle(
                      color: _setupTextMedium,
                      fontSize: 12,
                    ),
                  ),
                  if (_locationNoteController.text.trim().isNotEmpty)
                    Text(
                      'Referencia: ${_locationNoteController.text.trim()}',
                      style: const TextStyle(
                        color: _setupTextMedium,
                        fontSize: 12,
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: _openMenuPreview,
                icon: const Icon(Icons.visibility_rounded),
                label: const Text('Vista previa del menu'),
                style: FilledButton.styleFrom(
                  foregroundColor: const Color(0xFFF8F5FF),
                  backgroundColor: const Color(0xFF6D28D9),
                  padding: const EdgeInsets.symmetric(vertical: 14),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  InputDecoration _fieldDecoration(String label, IconData icon) {
    return InputDecoration(
      labelText: label,
      labelStyle: const TextStyle(color: _setupTextLow, fontSize: 14),
      floatingLabelStyle: const TextStyle(
        color: _setupTextMedium,
        fontSize: 14,
      ),
      prefixIcon: Icon(icon, color: const Color(0xFFD8B4FE)),
      filled: true,
      fillColor: const Color(0xFF1A1432),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: Color(0xFF3B2F63)),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: Color(0xFF3B2F63)),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: BorderSide(color: _palette.primary),
      ),
    );
  }
}

class _MoneyAmountInputFormatter extends TextInputFormatter {
  _MoneyAmountInputFormatter({
    this.decimalDigits = 2,
    this.maxIntegerDigits = 7,
  });

  final int decimalDigits;
  final int maxIntegerDigits;

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final rawDigits = newValue.text.replaceAll(RegExp(r'\D'), '');
    if (rawDigits.isEmpty) {
      return const TextEditingValue(text: '');
    }

    final digits = BigInt.parse(rawDigits);
    final divisor = BigInt.from(10).pow(decimalDigits);
    final integerPart = digits ~/ divisor;
    if (integerPart.toString().length > maxIntegerDigits) {
      return oldValue;
    }
    final decimalPart = (digits % divisor).toString().padLeft(
      decimalDigits,
      '0',
    );

    final integerWithSeparators = integerPart.toString().replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (_) => ',',
    );

    final text = decimalDigits > 0
        ? '$integerWithSeparators.$decimalPart'
        : integerWithSeparators;

    return TextEditingValue(
      text: text,
      selection: TextSelection.collapsed(offset: text.length),
    );
  }
}

class _UpperCaseTextFormatter extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final upper = newValue.text.toUpperCase();
    return TextEditingValue(
      text: upper,
      selection: TextSelection.collapsed(offset: upper.length),
      composing: TextRange.empty,
    );
  }
}

class _IdentityDocumentFormatter extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue oldValue,
    TextEditingValue newValue,
  ) {
    final cleaned = newValue.text.toUpperCase().replaceAll(
      RegExp(r'[^A-Z0-9-]'),
      '',
    );
    if (cleaned.isEmpty) {
      return const TextEditingValue(text: '');
    }

    final firstDash = cleaned.indexOf('-');
    final base = (firstDash < 0 ? cleaned : cleaned.substring(0, firstDash))
        .replaceAll('-', '');
    if (base.isEmpty) {
      return const TextEditingValue(text: '');
    }

    final hasVerifierSeparator = firstDash >= 0;
    final verifier = hasVerifierSeparator
        ? cleaned.substring(firstDash + 1).replaceAll('-', '')
        : '';
    final verifierChar = verifier.isEmpty ? '' : verifier[0];

    final hasLetters = RegExp(r'[A-Z]').hasMatch(base);
    final formattedBase = hasLetters
        ? _formatAlphaNumeric(base)
        : _formatNumericWithDots(base);
    final formatted = hasVerifierSeparator
        ? verifierChar.isEmpty
              ? '$formattedBase-'
              : '$formattedBase-$verifierChar'
        : formattedBase;

    return TextEditingValue(
      text: formatted,
      selection: TextSelection.collapsed(offset: formatted.length),
      composing: TextRange.empty,
    );
  }

  static String _formatNumericWithDots(String digits) {
    return digits.replaceAllMapped(RegExp(r'\B(?=(\d{3})+(?!\d))'), (_) => '.');
  }

  static String _formatAlphaNumeric(String raw) {
    final chunks = <String>[];
    for (var i = 0; i < raw.length; i += 4) {
      final end = (i + 4 < raw.length) ? i + 4 : raw.length;
      chunks.add(raw.substring(i, end));
    }
    return chunks.join(' ');
  }
}

class _UrlBar extends StatelessWidget {
  const _UrlBar({
    required this.slugController,
    required this.onChanged,
    required this.checkingSlug,
    required this.isSlugAvailable,
    required this.slugMessage,
  });

  final TextEditingController slugController;
  final ValueChanged<String> onChanged;
  final bool checkingSlug;
  final bool isSlugAvailable;
  final String? slugMessage;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
      decoration: BoxDecoration(
        color: const Color(0xFF17122E),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFF3B2F63)),
      ),
      child: Column(
        children: [
          Row(
            children: [
              const Icon(
                Icons.lock_outline_rounded,
                size: 16,
                color: Color(0xFF8B7AB8),
              ),
              const SizedBox(width: 6),
              const Text(
                'elmenuxfa.com/v/',
                style: TextStyle(color: _setupTextLow, fontSize: 14),
              ),
              Expanded(
                child: TextField(
                  controller: slugController,
                  onChanged: onChanged,
                  cursorColor: const Color(0xFFE9D5FF),
                  style: const TextStyle(
                    color: _setupTextHigh,
                    fontWeight: FontWeight.w700,
                    fontSize: 16,
                  ),
                  decoration: InputDecoration(
                    isDense: true,
                    filled: true,
                    fillColor: const Color(0xFF110D22),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 8,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(10),
                      borderSide: BorderSide.none,
                    ),
                    hintText: 'tu-slug',
                    hintStyle: const TextStyle(
                      color: _setupTextLow,
                      fontSize: 15,
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 6),
              if (checkingSlug)
                const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              else if (slugController.text.trim().isNotEmpty)
                Icon(
                  isSlugAvailable ? Icons.check_circle : Icons.cancel,
                  color: isSlugAvailable
                      ? const Color(0xFF22C55E)
                      : const Color(0xFFEF4444),
                  size: 18,
                ),
            ],
          ),
          if (slugMessage != null)
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(
                  slugMessage!,
                  style: TextStyle(
                    color: isSlugAvailable
                        ? const Color(0xFF22C55E)
                        : const Color(0xFFEF4444),
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class _MenuPreviewNavbar extends StatelessWidget {
  const _MenuPreviewNavbar({
    required this.compact,
    required this.nameController,
    required this.category,
    required this.onNameChanged,
    required this.onPickLogo,
    this.logoRequiredMissing = false,
    required this.selectedLogo,
    required this.selectedLogoUrl,
  });

  final bool compact;
  final TextEditingController nameController;
  final String category;
  final ValueChanged<String> onNameChanged;
  final VoidCallback onPickLogo;
  final bool logoRequiredMissing;
  final XFile? selectedLogo;
  final String selectedLogoUrl;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF17122E),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: logoRequiredMissing
              ? const Color(0xFFF87171)
              : const Color(0xFF3B2F63),
        ),
      ),
      child: Column(
        children: [
          Row(
            children: [
              InkWell(
                onTap: onPickLogo,
                borderRadius: BorderRadius.circular(999),
                child: _LogoPreview(
                  file: selectedLogo,
                  logoUrl: selectedLogoUrl,
                  emphasizeEmpty: logoRequiredMissing,
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: TextField(
                  controller: nameController,
                  onChanged: onNameChanged,
                  textCapitalization: TextCapitalization.words,
                  cursorColor: const Color(0xFFE9D5FF),
                  style: const TextStyle(
                    color: _setupTextHigh,
                    fontWeight: FontWeight.w700,
                    fontSize: 16,
                  ),
                  decoration: InputDecoration(
                    filled: true,
                    fillColor: const Color(0xFF110D22),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(12),
                      borderSide: BorderSide.none,
                    ),
                    hintText: 'Nombre del negocio',
                    hintStyle: const TextStyle(
                      color: _setupTextLow,
                      fontSize: 15,
                    ),
                  ),
                ),
              ),
              IconButton(
                onPressed: onPickLogo,
                icon: Icon(
                  logoRequiredMissing
                      ? Icons.add_a_photo_rounded
                      : Icons.photo_camera_back_rounded,
                  color: logoRequiredMissing
                      ? const Color(0xFFFCA5A5)
                      : const Color(0xFFD8B4FE),
                ),
                tooltip: logoRequiredMissing ? 'Subir logo (obligatorio)' : 'Cambiar logo',
              ),
            ],
          ),
          const SizedBox(height: 8),
          Align(
            alignment: Alignment.centerLeft,
            child: Text(
              logoRequiredMissing
                  ? 'Logo obligatorio · toca el círculo para subir tu marca'
                  : category,
              style: TextStyle(
                color: logoRequiredMissing
                    ? const Color(0xFFFCA5A5)
                    : _setupTextLow,
                fontSize: 14,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          if (compact) const SizedBox(height: 2),
        ],
      ),
    );
  }
}

class _StepPills extends StatelessWidget {
  const _StepPills({required this.step, required this.steps});

  final _SetupStep step;
  final List<_SetupStep> steps;

  static const List<String> _labels = <String>[
    'Marca',
    'Estilo',
    'Pagos',
    'Operacion',
    'Menu',
    'Final',
  ];

  static const List<IconData> _icons = <IconData>[
    Icons.storefront_rounded,
    Icons.palette_rounded,
    Icons.payments_rounded,
    Icons.settings_phone_rounded,
    Icons.document_scanner_rounded,
    Icons.visibility_rounded,
  ];

  @override
  Widget build(BuildContext context) {
    final activeIndex = steps.contains(step) ? steps.indexOf(step) : 0;
    final labels = steps.map((value) => _labels[value.index]).toList();
    final icons = steps.map((value) => _icons[value.index]).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: List.generate(labels.length * 2 - 1, (slotIndex) {
            if (slotIndex.isOdd) {
              final connectorIndex = (slotIndex - 1) ~/ 2;
              final done = connectorIndex < activeIndex;
              return Expanded(
                child: Container(
                  height: 2,
                  color: done
                      ? const Color(0xFF8B5CF6)
                      : const Color(0xFF3B2F63),
                ),
              );
            }

            final index = slotIndex ~/ 2;
            final active = index == activeIndex;
            final done = index < activeIndex;

            return Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: active
                    ? const Color(0xFF6D28D9)
                    : done
                    ? const Color(0xFF2D2152)
                    : const Color(0xFF17122E),
                border: Border.all(
                  color: active
                      ? const Color(0xFFD8B4FE)
                      : const Color(0xFF3B2F63),
                ),
              ),
              child: Icon(
                done ? Icons.check_rounded : icons[index],
                size: 18,
                color: _setupTextHigh,
              ),
            );
          }),
        ),
        const SizedBox(height: 8),
        Text(
          labels[activeIndex],
          style: GoogleFonts.poppins(
            color: _setupTextHigh,
            fontSize: 14,
            fontWeight: FontWeight.w700,
          ),
        ),
      ],
    );
  }
}

class _LogoPreview extends StatelessWidget {
  const _LogoPreview({
    required this.file,
    required this.logoUrl,
    this.emphasizeEmpty = false,
  });

  final XFile? file;
  final String logoUrl;
  final bool emphasizeEmpty;

  @override
  Widget build(BuildContext context) {
    final trimmedLogoUrl = logoUrl.trim();

    if (file == null) {
      if (trimmedLogoUrl.isNotEmpty) {
        return Container(
          width: 56,
          height: 56,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(color: const Color(0xFFD8B4FE), width: 1.5),
          ),
          child: ClipOval(
            child: CachedNetworkImage(
              imageUrl: trimmedLogoUrl,
              width: 56,
              height: 56,
              fit: BoxFit.cover,
              errorWidget: (_, _, _) => _fallbackAvatar(),
            ),
          ),
        );
      }

      return _fallbackAvatar();
    }

    return FutureBuilder<Uint8List>(
      future: file!.readAsBytes(),
      builder: (context, snapshot) {
        if (!snapshot.hasData) {
          return Container(
            width: 56,
            height: 56,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: const Color(0xFF241B42),
              border: Border.all(color: const Color(0xFFD8B4FE), width: 1.5),
            ),
            child: const Center(
              child: SizedBox(
                width: 16,
                height: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            ),
          );
        }

        return Container(
          width: 56,
          height: 56,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            border: Border.all(color: const Color(0xFFD8B4FE), width: 1.5),
          ),
          child: ClipOval(
            child: Image.memory(
              snapshot.data!,
              width: 56,
              height: 56,
              fit: BoxFit.cover,
            ),
          ),
        );
      },
    );
  }

  Widget _fallbackAvatar() {
    return Container(
      width: 56,
      height: 56,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: const Color(0xFF241B42),
        border: Border.all(
          color: emphasizeEmpty
              ? const Color(0xFFF87171)
              : const Color(0xFFD8B4FE),
          width: 1.5,
        ),
      ),
      child: ClipOval(
        child: Icon(
          Icons.add_a_photo_rounded,
          color: emphasizeEmpty
              ? const Color(0xFFFCA5A5)
              : const Color(0xFFD8B4FE),
          size: 22,
        ),
      ),
    );
  }

}

class _MenuThemeModeSelector extends StatelessWidget {
  const _MenuThemeModeSelector({required this.value, required this.onChanged});

  final String value;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final selected = value.trim().toLowerCase() == 'dark' ? 'dark' : 'light';

    Widget option({
      required String mode,
      required String label,
      required IconData icon,
    }) {
      final isSelected = selected == mode;
      return Expanded(
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: () => onChanged(mode),
            borderRadius: BorderRadius.circular(12),
            child: AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
              decoration: BoxDecoration(
                color: isSelected
                    ? const Color(0xFF243B63)
                    : const Color(0xFF120E25),
                borderRadius: BorderRadius.circular(12),
                border: Border.all(
                  color: isSelected
                      ? const Color(0xFF7EB6FF)
                      : const Color(0xFF3B2F63),
                  width: isSelected ? 1.6 : 1,
                ),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    icon,
                    size: 18,
                    color: isSelected
                        ? const Color(0xFFD3E8FF)
                        : const Color(0xFFB7A9E8),
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      label,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: isSelected
                            ? const Color(0xFFF4F7FF)
                            : _setupTextLow,
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      );
    }

    return Semantics(
      label: 'Tema del menú',
      child: Row(
        children: [
          option(mode: 'light', label: 'Claro', icon: Icons.wb_sunny_rounded),
          const SizedBox(width: 10),
          option(mode: 'dark', label: 'Oscuro', icon: Icons.dark_mode_rounded),
        ],
      ),
    );
  }
}

class _SmartPaletteCard extends StatelessWidget {
  const _SmartPaletteCard({
    required this.palette,
    required this.detectedColors,
    required this.onEditPrimary,
    required this.onEditAccent,
    required this.onEditSurface,
    required this.onEditText,
  });

  final _PaletteOption palette;
  final List<Color> detectedColors;
  final VoidCallback onEditPrimary;
  final VoidCallback onEditAccent;
  final VoidCallback onEditSurface;
  final VoidCallback onEditText;

  @override
  Widget build(BuildContext context) {
    Widget colorItem({
      required String label,
      required Color color,
      required VoidCallback onTap,
    }) {
      return SizedBox(
        width: 118,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(12),
          child: Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: const Color(0xFF120E25),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xFF3B2F63)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  label,
                  style: const TextStyle(
                    color: _setupTextLow,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    _PaletteDot(color: color),
                    const SizedBox(width: 8),
                    const Icon(
                      Icons.edit_rounded,
                      size: 16,
                      color: Color(0xFFD8B4FE),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      );
    }

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF17122E),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: palette.primary.withValues(alpha: 0.85)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                palette.name,
                style: const TextStyle(
                  color: _setupTextHigh,
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (detectedColors.isNotEmpty) ...[
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: detectedColors
                  .map((color) => _PaletteDot(color: color))
                  .toList(),
            ),
            const SizedBox(height: 10),
          ],
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              colorItem(
                label: 'Principal',
                color: palette.primary,
                onTap: onEditPrimary,
              ),
              colorItem(
                label: 'Secundario',
                color: palette.accent,
                onTap: onEditAccent,
              ),
              colorItem(
                label: 'Fondo',
                color: palette.surface,
                onTap: onEditSurface,
              ),
              colorItem(label: 'Texto', color: palette.text, onTap: onEditText),
            ],
          ),
        ],
      ),
    );
  }
}

class _BrandMiniPreview extends StatelessWidget {
  const _BrandMiniPreview({
    required this.palette,
    required this.selectedLogo,
    required this.logoUrl,
    required this.businessName,
    required this.layoutName,
    required this.headingStyleBuilder,
  });

  final _PaletteOption palette;
  final XFile? selectedLogo;
  final String logoUrl;
  final String businessName;
  final String layoutName;
  final TextStyle Function({
    required double fontSize,
    required FontWeight fontWeight,
    required Color color,
  })
  headingStyleBuilder;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xFFE7E1F3)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            height: 6,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(999),
              gradient: LinearGradient(
                colors: [palette.primary, palette.accent],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Text(
            businessName,
            style: headingStyleBuilder(
              fontSize: 20,
              fontWeight: FontWeight.w800,
              color: const Color(0xFF1D1733),
            ),
          ),
          const SizedBox(height: 10),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: palette.surface,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: palette.accent.withValues(alpha: 0.5)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    _BrandPreviewLogo(
                      selectedLogo: selectedLogo,
                      logoUrl: logoUrl,
                      palette: palette,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Producto destacado',
                        style: TextStyle(
                          color: palette.text,
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    Text(
                      '\$24.90',
                      style: TextStyle(
                        color: palette.accent,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    _PreviewPill(
                      label: layoutName,
                      color: palette.primary,
                      textColor: palette.text,
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: null,
              style: FilledButton.styleFrom(
                disabledBackgroundColor: palette.primary,
                disabledForegroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              child: Text('Boton primario • ${layoutName.toLowerCase()}'),
            ),
          ),
        ],
      ),
    );
  }
}

class _PreviewPill extends StatelessWidget {
  const _PreviewPill({
    required this.label,
    required this.color,
    required this.textColor,
  });

  final String label;
  final Color color;
  final Color textColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.45)),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: textColor,
          fontSize: 12,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _BrandPreviewLogo extends StatelessWidget {
  const _BrandPreviewLogo({
    required this.selectedLogo,
    required this.logoUrl,
    required this.palette,
  });

  final XFile? selectedLogo;
  final String logoUrl;
  final _PaletteOption palette;

  @override
  Widget build(BuildContext context) {
    if (selectedLogo != null) {
      return FutureBuilder<Uint8List>(
        future: selectedLogo!.readAsBytes(),
        builder: (context, snapshot) {
          if (!snapshot.hasData) {
            return _logoPlaceholder();
          }

          return ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Image.memory(
              snapshot.data!,
              width: 36,
              height: 36,
              fit: BoxFit.cover,
              errorBuilder: (context, error, stackTrace) => _logoFallback(),
            ),
          );
        },
      );
    }

    final trimmedLogoUrl = logoUrl.trim();
    if (trimmedLogoUrl.isNotEmpty) {
      return ClipRRect(
        borderRadius: BorderRadius.circular(10),
        child: Image.network(
          trimmedLogoUrl,
          width: 36,
          height: 36,
          fit: BoxFit.cover,
          errorBuilder: (context, error, stackTrace) => _logoFallback(),
        ),
      );
    }

    return _logoFallback();
  }

  Widget _logoPlaceholder() {
    return Container(
      width: 36,
      height: 36,
      decoration: BoxDecoration(
        color: palette.surface.withValues(alpha: 0.35),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: palette.accent.withValues(alpha: 0.35)),
      ),
      child: const Center(
        child: SizedBox(
          width: 14,
          height: 14,
          child: CircularProgressIndicator(strokeWidth: 2),
        ),
      ),
    );
  }

  Widget _logoFallback() {
    return Container(
      width: 36,
      height: 36,
      decoration: BoxDecoration(
        gradient: LinearGradient(
          colors: [
            palette.primary.withValues(alpha: 0.95),
            palette.accent.withValues(alpha: 0.95),
          ],
        ),
        borderRadius: BorderRadius.circular(10),
      ),
      child: const Icon(
        Icons.restaurant_menu_rounded,
        color: Colors.white,
        size: 20,
      ),
    );
  }
}

class _PaletteDot extends StatelessWidget {
  const _PaletteDot({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 18,
      height: 18,
      decoration: BoxDecoration(
        color: color,
        shape: BoxShape.circle,
        border: Border.all(color: Colors.white.withValues(alpha: 0.2)),
      ),
    );
  }
}

class _SummaryTag extends StatelessWidget {
  const _SummaryTag({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xFF241B42),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: const TextStyle(
          color: _setupTextHigh,
          fontSize: 13,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _PaymentMethodDraft {
  const _PaymentMethodDraft({
    required this.method,
    this.description = '',
    this.extraDetails = '',
    this.casheaMinAmount = 0,
    this.transferAccounts = const <_TransferAccountDraft>[],
  });

  final String method;
  final String description;
  final String extraDetails;
  final double casheaMinAmount;
  final List<_TransferAccountDraft> transferAccounts;

  bool get hasAnyDetail {
    if (method == 'Efectivo') {
      return true;
    }
    if (method == 'Cashea') {
      return casheaMinAmount > 0;
    }
    final hasTransfer = transferAccounts.any((item) => item.hasAnyDetail);
    return hasTransfer ||
        description.trim().isNotEmpty ||
        extraDetails.trim().isNotEmpty;
  }

  String valueFor(String key) {
    return switch (key) {
      'description' => description,
      'extraDetails' => extraDetails,
      _ => '',
    };
  }

  _PaymentMethodDraft copyWith({
    String? description,
    String? extraDetails,
    double? casheaMinAmount,
    List<_TransferAccountDraft>? transferAccounts,
  }) {
    return _PaymentMethodDraft(
      method: method,
      description: description ?? this.description,
      extraDetails: extraDetails ?? this.extraDetails,
      casheaMinAmount: casheaMinAmount ?? this.casheaMinAmount,
      transferAccounts: transferAccounts ?? this.transferAccounts,
    );
  }

  Map<String, dynamic> toMap() {
    return {
      'description': description,
      'extraDetails': extraDetails,
      'casheaMinAmount': casheaMinAmount,
      'transferAccounts': transferAccounts.map((item) => item.toMap()).toList(),
    };
  }

  factory _PaymentMethodDraft.fromMap(String method, Map<String, dynamic> map) {
    final accounts = (map['transferAccounts'] as List<dynamic>? ?? <dynamic>[])
        .whereType<Map>()
        .map(
          (item) => _TransferAccountDraft.fromMap(
            item.map((key, value) => MapEntry('$key', value)),
          ),
        )
        .toList();
    final rawMin = map['casheaMinAmount'];
    final parsedMin = rawMin is num
        ? rawMin.toDouble()
        : double.tryParse('${rawMin ?? ''}') ?? 0;

    return _PaymentMethodDraft(
      method: method,
      description: map['description']?.toString() ?? '',
      extraDetails: map['extraDetails']?.toString() ?? '',
      casheaMinAmount: parsedMin,
      transferAccounts: accounts,
    );
  }
}

class _TransferAccountDraft {
  const _TransferAccountDraft({required this.name, required this.fields});

  final String name;
  final List<_TransferFieldDraft> fields;

  bool get hasAnyDetail {
    return name.trim().isNotEmpty ||
        fields.any((item) => item.value.trim().isNotEmpty);
  }

  factory _TransferAccountDraft.empty() {
    return _TransferAccountDraft(
      name: '',
      fields: <_TransferFieldDraft>[_TransferFieldDraft.defaultField()],
    );
  }

  factory _TransferAccountDraft.fromMap(Map<String, dynamic> map) {
    final parsedFields = (map['fields'] as List<dynamic>? ?? <dynamic>[])
        .whereType<Map>()
        .map(
          (item) => _TransferFieldDraft.fromMap(
            item.map((key, value) => MapEntry('$key', value)),
          ),
        )
        .toList();

    return _TransferAccountDraft(
      name: map['name']?.toString() ?? '',
      fields: parsedFields,
    );
  }

  factory _TransferAccountDraft.fromLegacyColumns({
    required String name,
    required String bank,
    required String owner,
    required String documentId,
    required String number,
    required String alias,
    required String description,
    required String notes,
  }) {
    final fields = <_TransferFieldDraft>[];
    if (bank.trim().isNotEmpty) {
      fields.add(
        _TransferFieldDraft(type: 'texto', label: 'Banco', value: bank),
      );
    }
    if (owner.trim().isNotEmpty) {
      fields.add(
        _TransferFieldDraft(type: 'texto', label: 'Titular', value: owner),
      );
    }
    if (documentId.trim().isNotEmpty) {
      fields.add(
        _TransferFieldDraft(type: 'id', label: 'ID', value: documentId),
      );
    }
    if (number.trim().isNotEmpty) {
      fields.add(
        _TransferFieldDraft(
          type: 'numero_cuenta',
          label: 'Numero de cuenta',
          value: number,
        ),
      );
    }
    if (alias.trim().isNotEmpty) {
      fields.add(
        _TransferFieldDraft(type: 'texto', label: 'Alias', value: alias),
      );
    }
    if (description.trim().isNotEmpty) {
      fields.add(
        _TransferFieldDraft(
          type: 'nota',
          label: 'Descripcion',
          value: description,
        ),
      );
    }

    final legacyName = name
        .replaceFirst(RegExp(r'^Transferencia:?\s*'), '')
        .trim();
    return _TransferAccountDraft(
      name: legacyName,
      fields: fields.isEmpty && notes.trim().isNotEmpty
          ? <_TransferFieldDraft>[
              _TransferFieldDraft(type: 'nota', label: 'Nota', value: notes),
            ]
          : fields,
    );
  }

  Map<String, dynamic> toMap() {
    return {
      'name': name,
      'fields': fields.map((item) => item.toMap()).toList(),
    };
  }
}

class _TransferFieldDraft {
  const _TransferFieldDraft({
    required this.type,
    required this.label,
    required this.value,
  });

  static const List<String> typeOptions = <String>[
    'texto',
    'numero_cuenta',
    'telefono',
    'id',
    'correo',
    'nota',
  ];

  final String type;
  final String label;
  final String value;

  static _TransferFieldDraft defaultField() {
    return const _TransferFieldDraft(
      type: 'texto',
      label: '',
      value: '',
    );
  }

  static String labelForType(String type) {
    return switch (type) {
      'numero_cuenta' => 'Numero de cuenta',
      'telefono' => 'Numero de telefono',
      'id' => 'DNI / Cedula',
      'correo' => 'Correo',
      'nota' => 'Nota',
      _ => 'Campo de texto',
    };
  }

  _TransferFieldDraft copyWith({String? type, String? label, String? value}) {
    return _TransferFieldDraft(
      type: type ?? this.type,
      label: label ?? this.label,
      value: value ?? this.value,
    );
  }

  Map<String, dynamic> toMap() {
    return {'type': type, 'label': label, 'value': value};
  }

  factory _TransferFieldDraft.fromMap(Map<String, dynamic> map) {
    final parsedType = map['type']?.toString() ?? 'texto';
    final normalizedType = typeOptions.contains(parsedType)
        ? parsedType
        : 'texto';
    return _TransferFieldDraft(
      type: normalizedType,
      label: map['label']?.toString().trim().isNotEmpty == true
          ? map['label']!.toString()
          : labelForType(normalizedType),
      value: map['value']?.toString() ?? '',
    );
  }
}

class _PickedBusinessLocation {
  const _PickedBusinessLocation({
    required this.latitude,
    required this.longitude,
    required this.address,
  });

  final double latitude;
  final double longitude;
  final String address;
}

class _ParsedPhoneNumber {
  const _ParsedPhoneNumber({
    required this.countryIso,
    required this.nationalNumber,
  });

  final String countryIso;
  final String nationalNumber;
}

class _ParsedIdentityValue {
  const _ParsedIdentityValue({required this.prefix, required this.document});

  final String prefix;
  final String document;
}

class _LayoutOption {
  const _LayoutOption({
    required this.id,
    required this.name,
    required this.icon,
  });

  final String id;
  final String name;
  final IconData icon;
}

class _PaletteOption {
  const _PaletteOption({
    required this.id,
    required this.name,
    required this.primary,
    required this.accent,
    required this.surface,
    required this.text,
  });

  final String id;
  final String name;
  final Color primary;
  final Color accent;
  final Color surface;
  final Color text;
}

class _LogoPaletteAnalysis {
  const _LogoPaletteAnalysis({
    required this.palette,
    required this.colors,
    this.suggestedHeadingFont,
  });

  final _PaletteOption palette;
  final List<Color> colors;
  final String? suggestedHeadingFont;
}
