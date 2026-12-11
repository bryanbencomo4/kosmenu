import 'dart:async';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:image_picker/image_picker.dart';
import 'package:kosmenu_app/core/commerce_fx.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/models/category.dart';
import 'package:kosmenu_app/models/product.dart';
import 'package:kosmenu_app/models/product_option_group.dart';
import 'package:kosmenu_app/models/upsell_config.dart';
import 'package:kosmenu_app/services/ai_image_service.dart';
import 'package:kosmenu_app/services/media_crop.dart';
import 'package:kosmenu_app/services/media_image_crop_service.dart';
import 'package:kosmenu_app/services/product_description_ai_service.dart';
import 'package:kosmenu_app/services/product_image_optimizer.dart';
import 'package:kosmenu_app/services/product_image_prompt_ui.dart';
import 'package:kosmenu_app/services/product_image_variants_client.dart';
import 'package:kosmenu_app/services/merchant_session.dart';
import 'package:kosmenu_app/services/web_camera_handoff_service.dart';
import 'package:kosmenu_app/widgets/media_crop_editor.dart';
import 'package:kosmenu_app/widgets/product_options_editor.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class ProductFormScreen extends StatefulWidget {
  const ProductFormScreen({
    super.key,
    required this.categories,
    this.product,
    this.initialCategoryId,
  });

  final List<CategoryModel> categories;
  final ProductModel? product;
  final String? initialCategoryId;

  bool get isEditing => product != null;

  @override
  State<ProductFormScreen> createState() => _ProductFormScreenState();
}

class _ProductFormScreenState extends State<ProductFormScreen> {
  static const _bucketName = 'product-images';
  static const _defaultBrandLogoUrl = AppLinks.brandIsotipoUrl;

  final _formKey = GlobalKey<FormState>();
  final _nameController = TextEditingController();
  final _descriptionController = TextEditingController();
  final _priceController = TextEditingController();
  final _compareAtPriceController = TextEditingController();
  final _optionsEditorKey = GlobalKey<ProductOptionsEditorState>();
  final _picker = ImagePicker();
  final WebCameraHandoffService _webCameraHandoffService =
      const WebCameraHandoffService();

  String? _selectedCategoryId;
  String? _upsellBadge;
  bool _upsellEnabled = true;
  bool _ventaPorPeso = false;
  final TextEditingController _weightPasoController = TextEditingController(
    text: '0.05',
  );
  final TextEditingController _weightMinimoController = TextEditingController(
    text: '0.1',
  );
  final TextEditingController _weightMaximoController = TextEditingController(
    text: '25',
  );
  bool _deliveryExclude = false;
  bool _deliverySurchargeEnabled = false;
  bool _porEncargo = false;
  /// false = monto fijo; true = monto según opción del menú (como precios dependientes).
  bool _deliverySurchargeByOption = false;
  String? _deliverySurchargeGroupId;
  final Map<String, TextEditingController> _deliveryOptionSurchargeControllers =
      <String, TextEditingController>{};
  final TextEditingController _deliverySurchargeController =
      TextEditingController();
  final TextEditingController _deliverySurchargeLabelController =
      TextEditingController(text: 'Empaque');
  String? _remoteImageUrl;
  String? _businessLogoUrl;
  String? _businessCategory;
  String? _businessName;
  XFile? _pickedImage;
  Uint8List? _pickedImageBytes;
  /// Uncropped source so re-crop can restore pixels outside the last 3:4 frame.
  Uint8List? _cropMasterBytes;
  bool _isLoadingPricingConfig = false;
  String _baseCurrency = 'USD';
  String _selectedPriceCurrency = 'USD';
  double _usdCopRate = 0;
  Set<String> _availablePriceCurrencies = <String>{'USD'};
  bool _isSaving = false;
  bool _isUploadingImage = false;
  bool _isLoadingAiCredits = false;
  bool _isGeneratingDescription = false;
  bool _isGeneratingAiImage = false;
  String _aiImageStatus = 'none';
  Timer? _aiImagePollTimer;
  double _aiCreditsBalance = 0;
  final AiImageService _aiImageService = const AiImageService();
  final ProductDescriptionAiService _productDescriptionAiService =
      const ProductDescriptionAiService();

  @override
  void initState() {
    super.initState();
    final product = widget.product;

    _nameController.text = product?.nombre ?? '';
    _descriptionController.text = product?.descripcion ?? '';
    _priceController.text = product != null
        ? product.precio.toStringAsFixed(2)
        : '';
    _compareAtPriceController.text = product?.precioComparacion != null
        ? product!.precioComparacion!.toStringAsFixed(2)
        : '';
    _upsellBadge = UpsellBadge.normalize(product?.upsellBadge);
    _upsellEnabled = product?.upsellEnabled ?? true;
    final rawWeight = product?.opcionesMenu?['venta_por_peso'];
    _ventaPorPeso = rawWeight is Map && rawWeight['activado'] != false;
    if (rawWeight is Map) {
      final paso = _readWeightNumber(rawWeight['paso'] ?? rawWeight['step']);
      final minimo = _readWeightNumber(rawWeight['minimo'] ?? rawWeight['min']);
      final maximo = _readWeightNumber(rawWeight['maximo'] ?? rawWeight['max']);
      if (paso != null) {
        _weightPasoController.text = _formatWeightConfig(paso);
      }
      if (minimo != null) {
        _weightMinimoController.text = _formatWeightConfig(minimo);
      }
      if (maximo != null) {
        _weightMaximoController.text = _formatWeightConfig(maximo);
      }
    }
    final rawEncargo = product?.opcionesMenu?['encargo'];
    _porEncargo = rawEncargo is Map &&
        (rawEncargo['activo'] == true || rawEncargo['enabled'] == true);
    final rawDelivery = product?.opcionesMenu?['delivery'];
    if (rawDelivery is Map) {
      _deliveryExclude =
          rawDelivery['exclude'] == true ||
          rawDelivery['excluido'] == true ||
          rawDelivery['excluded'] == true;
      final label =
          (rawDelivery['surcharge_label'] ??
                  rawDelivery['surchargeLabel'] ??
                  rawDelivery['motivo'] ??
                  rawDelivery['reason'] ??
                  '')
              .toString()
              .trim();
      if (label.isNotEmpty) {
        _deliverySurchargeLabelController.text = label;
      }
      final rawMap =
          rawDelivery['surcharge_por_opcion'] ??
          rawDelivery['surchargePorOpcion'] ??
          rawDelivery['recargo_por_opcion'];
      if (rawMap is Map && rawMap.isNotEmpty) {
        _deliverySurchargeEnabled = true;
        _deliverySurchargeByOption = true;
        final groupId =
            (rawDelivery['surcharge_grupo'] ?? rawDelivery['surchargeGrupo'] ?? '')
                .toString()
                .trim();
        _deliverySurchargeGroupId = groupId.isEmpty ? null : groupId;
        for (final entry in rawMap.entries) {
          final optionId = entry.key.toString().trim();
          if (optionId.isEmpty) continue;
          final amount = _readWeightNumber(entry.value);
          if (amount == null || amount <= 0) continue;
          _deliveryOptionSurchargeControllers[optionId] = TextEditingController(
            text: amount == amount.roundToDouble()
                ? amount.toStringAsFixed(0)
                : amount.toStringAsFixed(2),
          );
        }
      } else {
        final surcharge = _readWeightNumber(
          rawDelivery['surcharge'] ??
              rawDelivery['recargo'] ??
              rawDelivery['extra'],
        );
        _deliverySurchargeEnabled = surcharge != null && surcharge > 0;
        if (_deliverySurchargeEnabled) {
          _deliverySurchargeController.text = surcharge!.toStringAsFixed(
            surcharge == surcharge.roundToDouble() ? 0 : 2,
          );
        }
      }
    }
    _selectedCategoryId =
        product?.categoriaId ??
        widget.initialCategoryId ??
        (widget.categories.isNotEmpty ? widget.categories.first.id : null);
    _remoteImageUrl = product?.imagenUrl;
    _aiImageStatus = product?.aiImageStatus ?? 'none';
    _isGeneratingAiImage = product?.hasAiImageInProgress ?? false;
    _loadAiCredits();
    _loadBusinessLogo();
    _loadPricingConfig();
    if (product != null && product.hasAiImageInProgress) {
      _startAiImagePolling(product.id);
    }
  }

  static double? _readWeightNumber(dynamic value) {
    if (value is num) return value.toDouble();
    return double.tryParse('$value');
  }

  static String _formatWeightConfig(double value) {
    if (value == value.roundToDouble()) {
      return value.toStringAsFixed(0);
    }
    return value
        .toStringAsFixed(3)
        .replaceFirst(RegExp(r'0+$'), '')
        .replaceFirst(RegExp(r'\.$'), '');
  }

  double _parseWeightConfigField(
    TextEditingController controller, {
    required double fallback,
    required double min,
    required double max,
  }) {
    final parsed = double.tryParse(controller.text.trim().replaceAll(',', '.'));
    if (parsed == null || !parsed.isFinite) return fallback;
    return parsed.clamp(min, max).toDouble();
  }

  @override
  void dispose() {
    _aiImagePollTimer?.cancel();
    _nameController.dispose();
    _descriptionController.dispose();
    _priceController.dispose();
    _compareAtPriceController.dispose();
    _weightPasoController.dispose();
    _weightMinimoController.dispose();
    _weightMaximoController.dispose();
    _deliverySurchargeController.dispose();
    _deliverySurchargeLabelController.dispose();
    for (final controller in _deliveryOptionSurchargeControllers.values) {
      controller.dispose();
    }
    super.dispose();
  }

  List<ProductOptionGroup> _deliveryOptionGroups() {
    final live = _optionsEditorKey.currentState?.groups;
    if (live != null && live.isNotEmpty) return live;
    final raw = widget.product?.opcionesMenu;
    if (raw == null) return const <ProductOptionGroup>[];
    return ProductOptionGroup.listFromMenuOptions(
      Map<String, dynamic>.from(raw),
    );
  }

  void _ensureDeliveryOptionControllers(ProductOptionGroup group) {
    for (final option in group.opciones.where((item) => item.activo)) {
      _deliveryOptionSurchargeControllers.putIfAbsent(
        option.id,
        TextEditingController.new,
      );
    }
  }

  bool get _hasRemoteImage =>
      _remoteImageUrl != null && _remoteImageUrl!.trim().isNotEmpty;

  bool get _hasLocalImage => _pickedImage != null;

  String get _fallbackImageUrl {
    final businessLogo = _businessLogoUrl?.trim();
    if (businessLogo != null && businessLogo.isNotEmpty) {
      return businessLogo;
    }
    return _defaultBrandLogoUrl;
  }

  String get _selectedCategoryName {
    for (final category in widget.categories) {
      if (category.id == _selectedCategoryId) {
        return category.nombre.trim();
      }
    }
    return '';
  }

  Map<String, dynamic> _responseMap(dynamic value) {
    if (value is Map<String, dynamic>) {
      return value;
    }
    if (value is Map) {
      return value.map((key, item) => MapEntry('$key', item));
    }
    return <String, dynamic>{};
  }

  bool get _canGenerateAiImage => widget.product != null;

  Future<void> _loadAiCredits() async {
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;

    if (mounted) {
      setState(() => _isLoadingAiCredits = true);
    }

    try {
      final response = await Supabase.instance.client.functions.invoke(
        'get-ai-credits',
        method: HttpMethod.get,
        queryParameters: <String, String>{'commerce_id': comercioId},
      );
      final payload = _responseMap(response.data);
      if (!mounted) return;
      setState(() {
        _aiCreditsBalance =
            (payload['credits_balance'] as num?)?.toDouble() ??
            double.tryParse('${payload['credits_balance'] ?? 0}') ??
            0;
      });
    } catch (_) {
      // Keep the screen functional even if credits can't be fetched here.
    } finally {
      if (mounted) {
        setState(() => _isLoadingAiCredits = false);
      }
    }
  }

  Future<void> _loadBusinessLogo() async {
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;

    try {
      final row = await Supabase.instance.client
          .from('comercios')
          .select('logo_url, nombre, categoria')
          .eq('id', comercioId)
          .maybeSingle();

      if (!mounted || row == null) return;
      setState(() {
        _businessLogoUrl = row['logo_url']?.toString().trim();
        _businessName = row['nombre']?.toString().trim();
        _businessCategory = row['categoria']?.toString().trim();
      });
    } catch (_) {
      // Keep default fallback image when logo lookup fails.
    }
  }

  Future<void> _loadPricingConfig() async {
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;

    setState(() => _isLoadingPricingConfig = true);
    try {
      final fxFuture = loadCommerceFx(Supabase.instance.client, comercioId);
      final methodsFuture = Supabase.instance.client
          .from('metodos_pago')
          .select('tipo')
          .eq('comercio_id', comercioId);

      final fx = await fxFuture;
      final methods = await methodsFuture;

      final currencies = <String>{fx.baseCurrency};

      for (final row in methods as List<dynamic>) {
        final tipo = (row['tipo']?.toString().trim().toLowerCase() ?? '');
        final parts = tipo.split('__');
        if (parts.length > 1) {
          final currency = parts.last.toUpperCase();
          if (currency.length == 3) {
            currencies.add(currency);
          }
        }
      }

      if (currencies.isEmpty) {
        currencies.add('USD');
      }

      if (!mounted) return;
      setState(() {
        _baseCurrency = fx.baseCurrency;
        _usdCopRate = fx.usdCopRate;
        _availablePriceCurrencies = currencies;
        // Stored product prices are always in the commerce base currency.
        // Keep the editor on that currency so opening a COP price with USD
        // selected does not multiply the value by the FX rate on save.
        _selectedPriceCurrency = _baseCurrency;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _baseCurrency = 'USD';
        _availablePriceCurrencies = <String>{'USD'};
        _selectedPriceCurrency = 'USD';
      });
    } finally {
      if (mounted) {
        setState(() => _isLoadingPricingConfig = false);
      }
    }
  }

  double _convertToBaseCurrency({
    required double value,
    required String fromCurrency,
  }) {
    if (fromCurrency == _baseCurrency) {
      return value;
    }

    if (fromCurrency == 'COP' && _baseCurrency == 'USD' && _usdCopRate > 0) {
      return value / _usdCopRate;
    }
    if (fromCurrency == 'USD' && _baseCurrency == 'COP' && _usdCopRate > 0) {
      return value * _usdCopRate;
    }

    return value;
  }

  double _convertFromBaseCurrency({
    required double value,
    required String toCurrency,
  }) {
    if (toCurrency == _baseCurrency) {
      return value;
    }

    if (toCurrency == 'USD' && _baseCurrency == 'COP' && _usdCopRate > 0) {
      return value / _usdCopRate;
    }
    if (toCurrency == 'COP' && _baseCurrency == 'USD' && _usdCopRate > 0) {
      return value * _usdCopRate;
    }

    return value;
  }

  void _onPriceCurrencyChanged(String? value) {
    if (value == null || value == _selectedPriceCurrency) return;

    void rewrite(TextEditingController controller) {
      final raw = controller.text.trim().replaceAll(',', '.');
      if (raw.isEmpty) return;
      final parsed = double.tryParse(raw);
      if (parsed == null) return;
      final inBase = _convertToBaseCurrency(
        value: parsed,
        fromCurrency: _selectedPriceCurrency,
      );
      final inNew = _convertFromBaseCurrency(
        value: inBase,
        toCurrency: value,
      );
      controller.text = inNew.toStringAsFixed(2);
    }

    rewrite(_priceController);
    rewrite(_compareAtPriceController);
    if (_deliverySurchargeEnabled) {
      if (_deliverySurchargeByOption) {
        for (final controller in _deliveryOptionSurchargeControllers.values) {
          rewrite(controller);
        }
      } else {
        rewrite(_deliverySurchargeController);
      }
    }
    setState(() => _selectedPriceCurrency = value);
  }

  double? _previewBasePrice() {
    final parsed = double.tryParse(
      _priceController.text.trim().replaceAll(',', '.'),
    );
    if (parsed == null) {
      return null;
    }
    return _convertToBaseCurrency(
      value: parsed,
      fromCurrency: _selectedPriceCurrency,
    );
  }

  Future<void> _pickImage(ImageSource source) async {
    XFile? file;
    if (source == ImageSource.camera) {
      if (!mounted) return;
      file = await _webCameraHandoffService.pickCameraImage(
        context,
        feature: 'product',
        waitingTitle: 'Toma la foto del producto desde tu celular',
        waitingSubtitle:
            'Escanea el codigo con tu telefono y la cargaremos aqui automaticamente.',
        imageQuality: 82,
        maxWidth: 1600,
      );
    } else {
      file = await _picker.pickImage(
        source: source,
        imageQuality: 82,
        maxWidth: 1600,
      );
    }
    if (file == null || !mounted) return;

    final masterBytes = await file.readAsBytes();
    if (!mounted) return;

    final cropped = await const MediaImageCropService().cropFromBytes(
      context,
      sourceBytes: masterBytes,
      kind: MediaCropKind.product,
    );
    if (cropped == null || !mounted) return;

    setState(() {
      _cropMasterBytes = masterBytes;
      _pickedImageBytes = cropped.bytes;
      _pickedImage = XFile.fromData(
        cropped.bytes,
        name: cropped.fileName,
        mimeType: cropped.mimeType,
      );
    });
  }

  void _removeCurrentImageSelection() {
    if (!_hasLocalImage && !_hasRemoteImage) return;
    setState(() {
      _pickedImage = null;
      _pickedImageBytes = null;
      _cropMasterBytes = null;
      _remoteImageUrl = null;
    });
  }

  Future<void> _recropCurrentImage() async {
    if (_isSaving || _isUploadingImage) return;

    Uint8List? sourceBytes = _cropMasterBytes;
    if (sourceBytes == null || sourceBytes.isEmpty) {
      final remote = _remoteImageUrl?.trim() ?? '';
      final masterSibling = mediaMasterSiblingUrl(remote);
      if (masterSibling != null &&
          masterSibling.isNotEmpty &&
          masterSibling != remote) {
        try {
          final response = await http
              .get(Uri.parse(masterSibling))
              .timeout(const Duration(seconds: 30));
          if (response.statusCode >= 200 &&
              response.statusCode < 300 &&
              response.bodyBytes.isNotEmpty) {
            sourceBytes = response.bodyBytes;
          }
        } catch (_) {
          sourceBytes = null;
        }
      }
    }
    if (sourceBytes == null || sourceBytes.isEmpty) {
      sourceBytes = _pickedImageBytes;
      if (sourceBytes == null && _pickedImage != null) {
        sourceBytes = await _pickedImage!.readAsBytes();
      }
    }
    if (sourceBytes == null || sourceBytes.isEmpty) {
      final url = _remoteImageUrl?.trim() ?? '';
      if (url.isEmpty) return;
      try {
        final response = await http
            .get(Uri.parse(url))
            .timeout(const Duration(seconds: 30));
        if (response.statusCode < 200 || response.statusCode >= 300) {
          throw StateError('HTTP ${response.statusCode}');
        }
        sourceBytes = response.bodyBytes;
      } catch (error) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('No se pudo cargar la imagen para recortar: $error'),
          ),
        );
        return;
      }
    }
    if (sourceBytes.isEmpty || !mounted) return;

    final cropped = await const MediaImageCropService().cropFromBytes(
      context,
      sourceBytes: sourceBytes,
      kind: MediaCropKind.product,
    );
    if (cropped == null || !mounted) return;

    setState(() {
      _cropMasterBytes = sourceBytes;
      _pickedImageBytes = cropped.bytes;
      _pickedImage = XFile.fromData(
        cropped.bytes,
        name: cropped.fileName,
        mimeType: cropped.mimeType,
      );
    });
  }

  Future<void> _showImageOptions() async {
    if (_isSaving || _isUploadingImage) return;

    final hasImage = _hasLocalImage || _hasRemoteImage;
    final canRequestAiImage = widget.product != null;
    final colorScheme = Theme.of(context).colorScheme;
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      backgroundColor: colorScheme.surfaceContainerHigh,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (context) {
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: Icon(
                  Icons.photo_camera_rounded,
                  color: colorScheme.onSurface,
                ),
                title: Text(
                  'Tomar nueva foto',
                  style: TextStyle(color: colorScheme.onSurface),
                ),
                onTap: () => Navigator.of(context).pop('camera'),
              ),
              ListTile(
                leading: Icon(
                  Icons.photo_library_rounded,
                  color: colorScheme.onSurface,
                ),
                title: Text(
                  'Cargar desde galería',
                  style: TextStyle(color: colorScheme.onSurface),
                ),
                onTap: () => Navigator.of(context).pop('gallery'),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
                child: Material(
                  color: canRequestAiImage
                      ? colorScheme.primary.withValues(alpha: 0.1)
                      : colorScheme.surfaceContainerHighest,
                  borderRadius: BorderRadius.circular(18),
                  child: ListTile(
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 8,
                    ),
                    leading: Icon(
                      Icons.auto_awesome,
                      color: canRequestAiImage
                          ? colorScheme.primary
                          : colorScheme.outline,
                    ),
                    title: Text(
                      '✨ Generar imagen con IA',
                      style: TextStyle(
                        color: canRequestAiImage
                            ? colorScheme.onSurface
                            : colorScheme.outline,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    subtitle: Text(
                      'Imagen profesional en segundos (1 crédito)',
                      style: TextStyle(
                        color: canRequestAiImage
                            ? colorScheme.onSurfaceVariant
                            : colorScheme.outline,
                      ),
                    ),
                    enabled: canRequestAiImage,
                    onTap: canRequestAiImage
                        ? () => Navigator.of(context).pop('ai')
                        : null,
                  ),
                ),
              ),
              if (hasImage)
                ListTile(
                  leading: Icon(
                    Icons.crop_rounded,
                    color: colorScheme.onSurface,
                  ),
                  title: Text(
                    'Ajustar encuadre',
                    style: TextStyle(color: colorScheme.onSurface),
                  ),
                  subtitle: Text(
                    'Recorta la foto actual a 3:4',
                    style: TextStyle(color: colorScheme.onSurfaceVariant),
                  ),
                  onTap: () => Navigator.of(context).pop('recrop'),
                ),
              if (hasImage)
                ListTile(
                  leading: Icon(
                    Icons.delete_outline_rounded,
                    color: colorScheme.error,
                  ),
                  title: Text(
                    'Eliminar imagen',
                    style: TextStyle(color: colorScheme.error),
                  ),
                  onTap: () => Navigator.of(context).pop('remove'),
                ),
            ],
          ),
        );
      },
    );

    switch (action) {
      case 'camera':
        await _pickImage(ImageSource.camera);
        break;
      case 'gallery':
        await _pickImage(ImageSource.gallery);
        break;
      case 'ai':
        await _generateAiImageForExistingProduct();
        break;
      case 'recrop':
        await _recropCurrentImage();
        break;
      case 'remove':
        _removeCurrentImageSelection();
        break;
      default:
        break;
    }
  }

  void _showMessage(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _showBuyCreditsSheet() async {
    if (!mounted) return;
    final colorScheme = Theme.of(context).colorScheme;
    await showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      backgroundColor: colorScheme.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (context) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Te quedaste sin créditos IA',
                  style: GoogleFonts.manrope(
                    color: colorScheme.onSurface,
                    fontWeight: FontWeight.w800,
                    fontSize: 20,
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Recarga para seguir generando imágenes y descripciones que convierten mejor.',
                  style: GoogleFonts.manrope(
                    color: colorScheme.onSurfaceVariant,
                    fontWeight: FontWeight.w500,
                    fontSize: 13,
                  ),
                ),
                const SizedBox(height: 18),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: () {
                      Navigator.of(context).pop();
                      _showMessage(
                        'La recarga de créditos IA se gestiona desde el dashboard.',
                      );
                    },
                    icon: const Icon(Icons.auto_awesome_rounded),
                    label: const Text('Ver opciones de recarga'),
                    style: FilledButton.styleFrom(
                      minimumSize: const Size.fromHeight(48),
                      backgroundColor: colorScheme.primary,
                      foregroundColor: colorScheme.onPrimary,
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  String _normalizeProductHaystack(String value) {
    return value
        .toLowerCase()
        .replaceAll('á', 'a')
        .replaceAll('é', 'e')
        .replaceAll('í', 'i')
        .replaceAll('ó', 'o')
        .replaceAll('ú', 'u')
        .replaceAll('ü', 'u');
  }

  bool _isRedundantProductDescription({
    required String productName,
    required String description,
  }) {
    final name = _normalizeProductHaystack(productName.trim());
    final text = _normalizeProductHaystack(description.trim());
    if (text.isEmpty) {
      return true;
    }
    if (text == name) {
      return true;
    }
    if (text.startsWith('$name:') || text.startsWith('$name -')) {
      return true;
    }
    return false;
  }

  String? _descriptionContextForAi(String productName) {
    final raw = _descriptionController.text.trim();
    if (_isRedundantProductDescription(
      productName: productName,
      description: raw,
    )) {
      return null;
    }
    return raw;
  }

  String _buildAiDescriptionSuggestion() {
    final rawName = _nameController.text.trim();
    final productName = rawName.isEmpty ? 'Este producto' : rawName;
    final categoryName = _selectedCategoryName;
    final isFoodContext = _isLikelyFoodProductContext(
      productName: productName,
      categoryName: categoryName,
    );
    final haystack = _normalizeProductHaystack('$productName $categoryName');

    final categoryFragment = categoryName.isNotEmpty
        ? 'de la categoría $categoryName'
        : 'de tu catálogo';

    if (isFoodContext) {
      return '$productName $categoryFragment, preparado para abrir el apetito con una presentación irresistible y un sabor que invita a pedirlo una y otra vez.';
    }

    if (haystack.contains('spotify')) {
      return 'Suscripción Premium Individual de Spotify con música sin anuncios, audio de alta calidad y descarga offline. Activación digital rápida tras confirmar tu pedido.';
    }
    if (haystack.contains('netflix') || haystack.contains('streaming')) {
      return 'Acceso digital a contenido en streaming con activación rápida y reproducción en alta calidad. Ideal para disfrutar series y películas sin complicaciones.';
    }
    if (haystack.contains('gaming') ||
        haystack.contains('free fire') ||
        haystack.contains('diamante')) {
      return 'Recarga o membresía digital con entrega inmediata para mejorar tu experiencia de juego. Compra segura y activación rápida desde tu pedido.';
    }
    if (haystack.contains('musica') || haystack.contains('premium')) {
      return 'Servicio digital con activación rápida, beneficios del plan contratado y entrega inmediata tras tu compra. Ideal para disfrutarlo desde el primer minuto.';
    }

    return 'Producto digital con entrega rápida, beneficios claros del plan y compra segura desde el catálogo del negocio.';
  }

  bool _isLikelyFoodProductContext({
    required String productName,
    required String categoryName,
  }) {
    final haystack = _normalizeProductHaystack('$productName $categoryName');
    const digitalKeywords = <String>[
      'spotify',
      'netflix',
      'streaming',
      'premium',
      'gaming',
      'free fire',
      'digital',
      'software',
      'recarga',
      'suscripcion',
      'musica',
      'membresia',
      'licencia',
      'vpn',
      'cine',
      'juego',
      'videojuego',
    ];
    const foodKeywords = <String>[
      'comida',
      'pollo',
      'pizza',
      'hamburgues',
      'postre',
      'bebida',
      'restaurant',
      'café',
      'cafe',
      'pastel',
      'tacos',
      'sushi',
      'marisco',
      'asado',
      'panader',
    ];

    if (digitalKeywords.any(haystack.contains)) {
      return false;
    }
    if (foodKeywords.any(haystack.contains)) {
      return true;
    }
    return false;
  }

  Future<bool?> _confirmAiDescriptionGeneration() {
    return showDialog<bool>(
      context: context,
      builder: (dialogContext) {
        final colorScheme = Theme.of(dialogContext).colorScheme;
        return AlertDialog(
          backgroundColor: colorScheme.surfaceContainerHigh,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
          ),
          title: Text(
            'Generar descripción con IA',
            style: GoogleFonts.manrope(
              color: colorScheme.onSurface,
              fontWeight: FontWeight.w800,
            ),
          ),
          content: Text(
            'Se descontará 1 crédito para generar una descripción optimizada para este producto. ¿Deseas continuar?',
            style: TextStyle(color: colorScheme.onSurfaceVariant),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(false),
              child: Text(
                'Cancelar',
                style: TextStyle(color: colorScheme.onSurfaceVariant),
              ),
            ),
            FilledButton.icon(
              onPressed: () => Navigator.of(dialogContext).pop(true),
              icon: const Icon(Icons.auto_awesome_rounded, size: 18),
              style: FilledButton.styleFrom(
                backgroundColor: colorScheme.primary,
                foregroundColor: colorScheme.onPrimary,
              ),
              label: const Text('Generar'),
            ),
          ],
        );
      },
    );
  }

  Future<void> _onGenerateDescription() async {
    if (_isGeneratingDescription || _isSaving) return;

    if (_nameController.text.trim().isEmpty) {
      _showMessage(
        'Escribe el nombre del producto para generar la descripción.',
      );
      return;
    }

    if (_isLoadingAiCredits) {
      return;
    }

    if (_aiCreditsBalance <= 0) {
      await _showBuyCreditsSheet();
      return;
    }

    final confirmed = await _confirmAiDescriptionGeneration();
    if (confirmed != true) {
      return;
    }

    setState(() => _isGeneratingDescription = true);

    try {
      final comercioId = SupabaseConfig.currentComercioId.trim();
      var resultText = '';
      var creditsUsed = 0.0;

      final productName = _nameController.text.trim();

      if (comercioId.isNotEmpty) {
        try {
          final generated = await _productDescriptionAiService
              .generateDescription(
                comercioId: comercioId,
                productName: productName,
                categoryName: _selectedCategoryName,
                description: _descriptionContextForAi(productName),
                businessName: _businessName,
                businessCategory: _businessCategory,
              );
          resultText = generated.description;
          creditsUsed = generated.creditsCharged;
        } catch (error) {
          creditsUsed = 0;
          resultText = _buildAiDescriptionSuggestion();
          if (mounted) {
            _showMessage(
              error is StateError
                  ? error.message
                  : 'No se pudo conectar con IA. Se usó una sugerencia local.',
            );
          }
        }
      } else {
        resultText = _buildAiDescriptionSuggestion();
      }

      if (!mounted) return;
      setState(() {
        _descriptionController
          ..text = resultText
          ..selection = TextSelection.collapsed(offset: resultText.length);
        _aiCreditsBalance = (_aiCreditsBalance - creditsUsed).clamp(
          0,
          double.infinity,
        );
      });
      if (comercioId.isNotEmpty) {
        _showMessage('Descripción generada con IA');
      }
    } finally {
      if (mounted) {
        setState(() => _isGeneratingDescription = false);
      }
    }
  }

  Future<void> _generateAiImageForExistingProduct() async {
    final product = widget.product;
    if (product == null) {
      _showMessage('Guarda el producto primero para generar su imagen con IA.');
      return;
    }
    if (_isGeneratingAiImage) {
      return;
    }

    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) {
      _showMessage('No hay comercio activo para generar la imagen IA.');
      return;
    }

    if (_isLoadingAiCredits) {
      _showMessage('Consultando tus créditos IA...');
      return;
    }
    if (_aiCreditsBalance < 1) {
      await _showBuyCreditsSheet();
      return;
    }
    final categoryName = widget.categories
        .where((category) => category.id == _selectedCategoryId)
        .map((category) => category.nombre)
        .cast<String?>()
        .firstWhere(
          (name) => name != null,
          orElse: () => widget.product?.categoriaId,
        )
        ?.toString();
    final customPrompt = await showAiImagePromptDialog(
      context,
      productName: _nameController.text.trim().isEmpty
          ? product.nombre
          : _nameController.text.trim(),
      description: _descriptionController.text.trim().isEmpty
          ? product.descripcion
          : _descriptionController.text.trim(),
      categoryName: categoryName,
      currentImageUrl: _remoteImageUrl,
      availableCredits: _aiCreditsBalance,
      onRecharge: () => unawaited(_showBuyCreditsSheet()),
    );
    if (!mounted || customPrompt == null) {
      return;
    }

    setState(() {
      _isGeneratingAiImage = true;
      _aiImageStatus = 'pending';
    });
    _startAiImagePolling(product.id);

    try {
      final response = await _aiImageService.enqueueProductImage(
        comercioId: comercioId,
        productId: product.id,
        productName: _nameController.text.trim().isEmpty
            ? product.nombre
            : _nameController.text.trim(),
        description: _descriptionController.text.trim().isEmpty
            ? product.descripcion
            : _descriptionController.text.trim(),
        categoryName: categoryName,
        customPrompt: customPrompt,
      );

      if (!mounted) return;
      final imageUrl = response['image_url']?.toString().trim() ?? '';
      final status = response['ai_image_status']?.toString().trim() ?? '';
      if (imageUrl.isNotEmpty && isAiImageGenerationSettled(status)) {
        _applyAiImageSnapshot(imageUrl: imageUrl, status: status);
      } else if (!isAiImageGenerationSettled(status)) {
        await _pollAiImageOnce(product.id);
      }

      if (!mounted) return;
      final message = response['message']?.toString().trim();
      _showMessage(
        message?.isNotEmpty == true
            ? formatAiImageUserMessage(message)
            : 'Imagen IA en cola para ${product.nombre}.',
      );
      unawaited(_loadAiCredits());
    } catch (error) {
      if (!mounted) return;
      await _pollAiImageOnce(product.id);
      if (!mounted) return;
      if (_aiImageStatus == 'failed') {
        _showMessage(
          formatAiImageUserMessage(
            error.toString().replaceFirst('Bad state: ', ''),
          ),
        );
        return;
      }
      _showMessage(
        'La imagen se está generando. Quédate en esta pantalla, la foto aparecerá al terminar.',
      );
    }
  }

  void _applyAiImageSnapshot({
    required String imageUrl,
    required String status,
  }) {
    _aiImagePollTimer?.cancel();
    _aiImagePollTimer = null;
    setState(() {
      _remoteImageUrl = imageUrl;
      _pickedImage = null;
      _pickedImageBytes = null;
      _cropMasterBytes = null;
      _aiImageStatus = status;
      _isGeneratingAiImage = !isAiImageGenerationSettled(status);
    });
  }

  void _startAiImagePolling(String productId) {
    _aiImagePollTimer?.cancel();
    _aiImagePollTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      unawaited(_pollAiImageOnce(productId));
    });
  }

  Future<void> _pollAiImageOnce(String productId) async {
    if (!mounted || productId.trim().isEmpty) return;
    try {
      final row = await Supabase.instance.client
          .from('productos')
          .select(
            'imagen_url, ai_image_status, ai_image_error_message, imagen_source_type',
          )
          .eq('id', productId)
          .maybeSingle();
      if (!mounted || row == null) return;
      final status = row['ai_image_status']?.toString() ?? 'none';
      final imageUrl = row['imagen_url']?.toString().trim() ?? '';
      if (isAiImageGenerationSettled(status)) {
        _aiImagePollTimer?.cancel();
        _aiImagePollTimer = null;
        setState(() {
          if (imageUrl.isNotEmpty) {
            _remoteImageUrl = imageUrl;
            _pickedImage = null;
            _pickedImageBytes = null;
            _cropMasterBytes = null;
          }
          _aiImageStatus = status;
          _isGeneratingAiImage = false;
        });
        if (status == 'failed') {
          final errorMessage = row['ai_image_error_message']?.toString().trim();
          if (errorMessage != null && errorMessage.isNotEmpty) {
            _showMessage(formatAiImageUserMessage(errorMessage));
          }
        }
        return;
      }
      if (!_isGeneratingAiImage) {
        setState(() => _isGeneratingAiImage = true);
      }
    } catch (_) {
      // Keep the overlay while the worker finishes.
    }
  }

  String? _validateCategory(String? value) {
    if (value == null || value.isEmpty) {
      return 'Selecciona una categoría';
    }
    return null;
  }

  String? _validateName(String? value) {
    if (value == null || value.trim().isEmpty) {
      return 'Ingresa un nombre';
    }
    if (value.trim().length < 2) {
      return 'El nombre es muy corto';
    }
    return null;
  }

  String? _validatePrice(String? value) {
    final parsed = double.tryParse((value ?? '').trim().replaceAll(',', '.'));
    if (parsed == null || parsed < 0) {
      return 'Precio inválido';
    }
    return null;
  }

  static double? _parseWeightInput(String? value) {
    final raw = (value ?? '').trim().replaceAll(',', '.');
    if (raw.isEmpty) return null;
    if (!RegExp(r'^\d+(\.\d{1,3})?$').hasMatch(raw)) return null;
    final parsed = double.tryParse(raw);
    if (parsed == null || !parsed.isFinite) return null;
    return parsed;
  }

  String? _validateWeightPaso(String? value) {
    if (!_ventaPorPeso) return null;
    final parsed = _parseWeightInput(value);
    if (parsed == null) return 'Usa un número (ej. 0.05)';
    if (parsed < 0.01) return 'Mínimo 0.01 kg';
    if (parsed > 1) return 'Máximo 1 kg';
    return null;
  }

  String? _validateWeightMinimo(String? value) {
    if (!_ventaPorPeso) return null;
    final parsed = _parseWeightInput(value);
    if (parsed == null) return 'Usa un número (ej. 0.1)';
    if (parsed <= 0) return 'Debe ser mayor a 0';
    if (parsed > 5) return 'Máximo 5 kg';
    final paso = _parseWeightInput(_weightPasoController.text);
    if (paso != null && parsed + 1e-9 < paso) {
      return 'Debe ser ≥ al paso';
    }
    return null;
  }

  String? _validateWeightMaximo(String? value) {
    if (!_ventaPorPeso) return null;
    final parsed = _parseWeightInput(value);
    if (parsed == null) return 'Usa un número (ej. 25)';
    if (parsed <= 0) return 'Debe ser mayor a 0';
    if (parsed > 100) return 'Máximo 100 kg';
    final minimo = _parseWeightInput(_weightMinimoController.text);
    if (minimo != null && parsed + 1e-9 < minimo) {
      return 'Debe ser ≥ al mínimo';
    }
    return null;
  }

  void _revalidateWeightFields() {
    if (!_ventaPorPeso) return;
    _formKey.currentState?.validate();
  }

  double _parsePrice() {
    return double.parse(_priceController.text.trim().replaceAll(',', '.'));
  }

  Future<String> _uploadImage(XFile sourceImage) async {
    setState(() => _isUploadingImage = true);

    try {
      final sourceBytes = await sourceImage.readAsBytes();
      final uploadBytes =
          await ProductImageOptimizer.compressToJpegAsync(sourceBytes);

      final stamp =
          '${DateTime.now().millisecondsSinceEpoch}_${Random().nextInt(999999)}';
      final fileName =
          '${SupabaseConfig.currentComercioId}/product_$stamp.jpg';
      final storage = Supabase.instance.client.storage.from(_bucketName);

      await storage
          .uploadBinary(
            fileName,
            uploadBytes,
            fileOptions: FileOptions(upsert: true, contentType: 'image/jpeg'),
          )
          .timeout(
            const Duration(seconds: 45),
            onTimeout: () => throw TimeoutException(
              'La subida de la imagen tardó demasiado. Reintenta.',
            ),
          );

      final master = _cropMasterBytes;
      if (master != null && master.isNotEmpty) {
        final masterJpeg =
            await ProductImageOptimizer.compressToJpegAsync(master);
        await storage
            .uploadBinary(
              mediaMasterObjectPath(fileName),
              masterJpeg,
              fileOptions:
                  FileOptions(upsert: true, contentType: 'image/jpeg'),
            )
            .timeout(
              const Duration(seconds: 45),
              onTimeout: () => throw TimeoutException(
                'La subida de la imagen tardó demasiado. Reintenta.',
              ),
            );
      }

      final publicUrl = storage.getPublicUrl(fileName);
      const ProductImageVariantsClient().ensureInBackground(publicUrl);
      return publicUrl;
    } finally {
      if (mounted) {
        setState(() => _isUploadingImage = false);
      }
    }
  }

  Future<void> _save() async {
    if (_isSaving) return;
    if (!MerchantSession.canManageCatalog) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(MerchantSession.deniedMessage('modificar productos')),
        ),
      );
      return;
    }
    if (!_formKey.currentState!.validate()) return;
    final personalizationError =
        _optionsEditorKey.currentState?.personalizationError;
    if (personalizationError != null) {
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(personalizationError)));
      return;
    }

    setState(() => _isSaving = true);

    try {
      var finalImageUrl = _remoteImageUrl;
      if (_pickedImage != null) {
        finalImageUrl = await _uploadImage(_pickedImage!);
      }

      final compareRaw = _compareAtPriceController.text.trim().replaceAll(
        ',',
        '.',
      );
      final compareParsed = compareRaw.isEmpty
          ? null
          : double.tryParse(compareRaw);
      final compareAtBase = compareParsed == null
          ? null
          : _convertToBaseCurrency(
              value: compareParsed,
              fromCurrency: _selectedPriceCurrency,
            );

      final payload = <String, dynamic>{
        'comercio_id': SupabaseConfig.currentComercioId,
        'categoria_id': _selectedCategoryId,
        'nombre': _nameController.text.trim(),
        'descripcion': _descriptionController.text.trim(),
        'precio': _convertToBaseCurrency(
          value: _parsePrice(),
          fromCurrency: _selectedPriceCurrency,
        ),
        'imagen_url': finalImageUrl,
        'upsell_badge': UpsellBadge.normalize(_upsellBadge),
        'precio_comparacion': compareAtBase,
        'upsell_enabled': _upsellEnabled,
      };

      final optionsEditor = _optionsEditorKey.currentState;
      final current = widget.product?.opcionesMenu;
      final hadGroups =
          (current?.containsKey('grupos') ?? false) ||
          (current?.containsKey('activadas') ?? false);
      final hadWeight = current?.containsKey('venta_por_peso') ?? false;
      final hadDelivery = current?.containsKey('delivery') ?? false;
      final hadEncargo = current?.containsKey('encargo') ?? false;
      final optionsTouched =
          optionsEditor != null &&
          (optionsEditor.active ||
              hadGroups ||
              optionsEditor.personalizationChanged);
      final weightTouched = _ventaPorPeso || hadWeight;
      final deliveryTouched =
          _deliveryExclude || _deliverySurchargeEnabled || hadDelivery;
      final encargoTouched = _porEncargo || hadEncargo;

      // Leave opciones_menu alone for simple products that never used options
      // or weight sale — avoids rewriting JSON for every restaurant save.
      if (optionsTouched || weightTouched || deliveryTouched || encargoTouched) {
        Map<String, dynamic>? menuOptions =
            current == null ? null : Map<String, dynamic>.from(current);
        if (optionsTouched) {
          final merged = ProductOptionGroup.mergeIntoMenuOptions(
            current,
            optionsEditor!.groups,
            enabled: optionsEditor.active,
          );
          menuOptions = optionsEditor.personalizationChanged
              ? <String, dynamic>{
                  ...?merged,
                  'personalizacion': optionsEditor.personalization,
                }
              : merged;
        }

        menuOptions = <String, dynamic>{...?menuOptions};
        if (_ventaPorPeso) {
          final paso = _parseWeightInput(_weightPasoController.text);
          final minimo = _parseWeightInput(_weightMinimoController.text);
          final maximo = _parseWeightInput(_weightMaximoController.text);
          if (paso == null ||
              minimo == null ||
              maximo == null ||
              paso < 0.01 ||
              paso > 1 ||
              minimo <= 0 ||
              minimo > 5 ||
              maximo <= 0 ||
              maximo > 100 ||
              minimo + 1e-9 < paso ||
              maximo + 1e-9 < minimo) {
            if (!mounted) return;
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(
                content: Text(
                  'Revisa mínimo, paso y máximo de la venta por kilogramo.',
                ),
              ),
            );
            return;
          }
          menuOptions['venta_por_peso'] = <String, dynamic>{
            'unidad': 'kg',
            'paso': paso,
            'minimo': minimo,
            'maximo': maximo,
          };
        } else {
          menuOptions.remove('venta_por_peso');
        }

        if (_deliveryExclude || _deliverySurchargeEnabled) {
          if (_deliveryExclude) {
            menuOptions['delivery'] = <String, dynamic>{'exclude': true};
          } else {
            final label = _deliverySurchargeLabelController.text
                .trim()
                .replaceAll(RegExp(r'\s+'), ' ');
            if (label.isEmpty) {
              if (!mounted) return;
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Text(
                    'Indica el motivo del recargo (ej. Empaque, Envase).',
                  ),
                ),
              );
              return;
            }
            final labelValue = label.length > 80 ? label.substring(0, 80) : label;
            if (_deliverySurchargeByOption) {
              final groups = _deliveryOptionGroups();
              final groupId = _deliverySurchargeGroupId;
              ProductOptionGroup? group;
              for (final item in groups) {
                if (item.id == groupId) {
                  group = item;
                  break;
                }
              }
              if (group == null) {
                if (!mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text(
                      'Elige el grupo de opciones que define el empaque (ej. tamaño/peso).',
                    ),
                  ),
                );
                return;
              }
              final map = <String, dynamic>{};
              for (final option in group.opciones.where((item) => item.activo)) {
                final controller =
                    _deliveryOptionSurchargeControllers[option.id];
                final parsed = double.tryParse(
                  (controller?.text ?? '').trim().replaceAll(',', '.'),
                );
                if (parsed == null || parsed <= 0) continue;
                map[option.id] = _convertToBaseCurrency(
                  value: parsed,
                  fromCurrency: _selectedPriceCurrency,
                );
              }
              if (map.isEmpty) {
                if (!mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text(
                      'Indica al menos un recargo por opción mayor a 0.',
                    ),
                  ),
                );
                return;
              }
              menuOptions['delivery'] = <String, dynamic>{
                'exclude': false,
                'surcharge_label': labelValue,
                'surcharge_grupo': group.id,
                'surcharge_por_opcion': map,
              };
            } else {
              final surchargeInput = double.tryParse(
                _deliverySurchargeController.text.trim().replaceAll(',', '.'),
              );
              if (surchargeInput == null || surchargeInput <= 0) {
                if (!mounted) return;
                ScaffoldMessenger.of(context).showSnackBar(
                  const SnackBar(
                    content: Text(
                      'Indica un recargo de delivery mayor a 0, o apaga la opción.',
                    ),
                  ),
                );
                return;
              }
              // Same currency rules as product price: store in commerce base.
              final surcharge = _convertToBaseCurrency(
                value: surchargeInput,
                fromCurrency: _selectedPriceCurrency,
              );
              menuOptions['delivery'] = <String, dynamic>{
                'exclude': false,
                'surcharge': surcharge,
                'surcharge_label': labelValue,
              };
            }
          }
        } else {
          menuOptions.remove('delivery');
        }

        if (_porEncargo) {
          menuOptions['encargo'] = <String, dynamic>{'activo': true};
        } else {
          menuOptions.remove('encargo');
        }
        payload['opciones_menu'] = menuOptions.isEmpty ? null : menuOptions;
      }

      if (widget.isEditing) {
        await Supabase.instance.client
            .from('productos')
            .update(payload)
            .eq('id', widget.product!.id);
      } else {
        final maxOrderRows = await Supabase.instance.client
            .from('productos')
            .select('orden')
            .eq('comercio_id', SupabaseConfig.currentComercioId)
            .eq('categoria_id', _selectedCategoryId!);

        var nextOrder = 0;
        for (final row in maxOrderRows as List<dynamic>) {
          final value = row['orden'];
          final parsed = value is int ? value : int.tryParse('$value') ?? 0;
          if (parsed >= nextOrder) nextOrder = parsed + 1;
        }

        payload['orden'] = nextOrder;
        payload['disponible'] = true;

        await Supabase.instance.client.from('productos').insert(payload);
      }

      if (!mounted) return;
      Navigator.of(context).pop(true);
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('No se pudo guardar el producto: $error')),
      );
    } finally {
      if (mounted) {
        setState(() => _isSaving = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final bottomSafePadding = max(media.padding.bottom, 16.0);
    final colorScheme = Theme.of(context).colorScheme;

    return Scaffold(
      backgroundColor: colorScheme.surface,
      appBar: AppBar(
        backgroundColor: colorScheme.surfaceContainerHighest,
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        foregroundColor: colorScheme.onSurface,
        titleSpacing: 14,
        title: Row(
          children: [
            Container(
              width: 34,
              height: 34,
              decoration: BoxDecoration(
                color: colorScheme.primary.withValues(alpha: 0.16),
                borderRadius: BorderRadius.circular(10),
              ),
              child: const Icon(Icons.inventory_2_outlined, size: 18),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                widget.isEditing ? 'Editar Producto' : 'Nuevo Producto',
                style: GoogleFonts.manrope(
                  fontWeight: FontWeight.w800,
                  color: colorScheme.onSurface,
                  fontSize: 22,
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
        bottom: PreferredSize(
          preferredSize: Size.fromHeight(24),
          child: Padding(
            padding: EdgeInsets.fromLTRB(14, 0, 14, 8),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                'Ajusta imagen, categoría, contenido y precio',
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurfaceVariant,
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ),
        ),
      ),
      body: SafeArea(
        top: false,
        child: Stack(
          children: [
            Positioned.fill(
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      colorScheme.surfaceContainerHighest.withValues(
                        alpha: 0.38,
                      ),
                      colorScheme.surface,
                    ],
                  ),
                ),
                child: IgnorePointer(
                  child: Stack(
                    children: [
                      Positioned(
                        top: -90,
                        right: -60,
                        child: Container(
                          width: 220,
                          height: 220,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: colorScheme.primary.withValues(alpha: 0.14),
                          ),
                        ),
                      ),
                      Positioned(
                        bottom: -120,
                        left: -90,
                        child: Container(
                          width: 260,
                          height: 260,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: colorScheme.tertiary.withValues(alpha: 0.12),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
            LayoutBuilder(
              builder: (context, constraints) {
                final isWide = constraints.maxWidth >= 880;
                final horizontalPadding = isWide ? 28.0 : 14.0;
                final maxWidth = isWide ? 980.0 : 660.0;

                final imagePanel = _ImagePanel(
                  localImageFile: _pickedImage,
                  localImageBytes: _pickedImageBytes,
                  remoteImageUrl: _remoteImageUrl,
                  fallbackImageUrl: _fallbackImageUrl,
                  heroTag: widget.product != null
                      ? 'hero-product-image-${widget.product!.id}'
                      : null,
                  canGenerateAiImage: _canGenerateAiImage,
                  isSaving: _isSaving,
                  isUploadingImage: _isUploadingImage,
                  isGeneratingAiImage: _isGeneratingAiImage,
                  isGeneratingDescription: _isGeneratingDescription,
                  isLoadingAiCredits: _isLoadingAiCredits,
                  onTapImageAction: _showImageOptions,
                  onGenerateAiImageAction: _generateAiImageForExistingProduct,
                  onGenerateDescriptionAction: _onGenerateDescription,
                );

                final formPanel = _FormPanel(
                  formKey: _formKey,
                  categories: widget.categories,
                  selectedCategoryId: _selectedCategoryId,
                  isSaving: _isSaving,
                  isLoadingPricingConfig: _isLoadingPricingConfig,
                  availablePriceCurrencies: _availablePriceCurrencies,
                  selectedPriceCurrency: _selectedPriceCurrency,
                  priceHelperText: () {
                    final converted = _previewBasePrice();
                    final base = converted == null
                        ? 'El precio se guardara en $_baseCurrency.'
                        : 'Se guardara como ${converted.toStringAsFixed(2)} $_baseCurrency.';
                    if (_ventaPorPeso) {
                      return '$base Este valor es el precio por 1 kg.';
                    }
                    return base;
                  }(),
                  nameController: _nameController,
                  descriptionController: _descriptionController,
                  priceController: _priceController,
                  compareAtPriceController: _compareAtPriceController,
                  upsellBadge: _upsellBadge,
                  onUpsellBadgeChanged: (value) =>
                      setState(() => _upsellBadge = value),
                  upsellEnabled: _upsellEnabled,
                  onUpsellEnabledChanged: (value) =>
                      setState(() => _upsellEnabled = value),
                  ventaPorPeso: _ventaPorPeso,
                  onVentaPorPesoChanged: (value) =>
                      setState(() => _ventaPorPeso = value),
                  weightPasoController: _weightPasoController,
                  weightMinimoController: _weightMinimoController,
                  weightMaximoController: _weightMaximoController,
                  porEncargo: _porEncargo,
                  onPorEncargoChanged: (value) =>
                      setState(() => _porEncargo = value),
                  deliveryExclude: _deliveryExclude,
                  onDeliveryExcludeChanged: (value) => setState(() {
                    _deliveryExclude = value;
                    if (value) _deliverySurchargeEnabled = false;
                  }),
                  deliverySurchargeEnabled: _deliverySurchargeEnabled,
                  onDeliverySurchargeEnabledChanged: (value) => setState(() {
                    _deliverySurchargeEnabled = value;
                    if (value) _deliveryExclude = false;
                  }),
                  deliverySurchargeByOption: _deliverySurchargeByOption,
                  onDeliverySurchargeByOptionChanged: (value) => setState(() {
                    _deliverySurchargeByOption = value;
                    if (value) {
                      final groups = _deliveryOptionGroups();
                      if (_deliverySurchargeGroupId == null &&
                          groups.isNotEmpty) {
                        _deliverySurchargeGroupId = groups.first.id;
                      }
                      final selected = groups
                          .where((g) => g.id == _deliverySurchargeGroupId)
                          .toList();
                      if (selected.isNotEmpty) {
                        _ensureDeliveryOptionControllers(selected.first);
                      }
                    }
                  }),
                  deliverySurchargeGroupId: _deliverySurchargeGroupId,
                  onDeliverySurchargeGroupChanged: (value) => setState(() {
                    _deliverySurchargeGroupId = value;
                    final groups = _deliveryOptionGroups();
                    final selected = groups.where((g) => g.id == value).toList();
                    if (selected.isNotEmpty) {
                      _ensureDeliveryOptionControllers(selected.first);
                    }
                  }),
                  deliveryOptionGroups: () {
                    final groups = _deliveryOptionGroups();
                    if (_deliverySurchargeByOption) {
                      final groupId = _deliverySurchargeGroupId ??
                          (groups.isNotEmpty ? groups.first.id : null);
                      for (final group in groups) {
                        if (group.id == groupId) {
                          _ensureDeliveryOptionControllers(group);
                          break;
                        }
                      }
                    }
                    return groups;
                  }(),
                  deliveryOptionSurchargeControllers:
                      _deliveryOptionSurchargeControllers,
                  deliverySurchargeController: _deliverySurchargeController,
                  deliverySurchargeLabelController:
                      _deliverySurchargeLabelController,
                  onDeliverySurchargeChanged: () => setState(() {}),
                  deliverySurchargeHelperText: () {
                    if (!_deliverySurchargeEnabled ||
                        _deliveryExclude ||
                        _deliverySurchargeByOption) {
                      return null;
                    }
                    final parsed = double.tryParse(
                      _deliverySurchargeController.text
                          .trim()
                          .replaceAll(',', '.'),
                    );
                    if (parsed == null || parsed <= 0) {
                      return 'Usa la misma moneda del precio ($_selectedPriceCurrency).';
                    }
                    final inBase = _convertToBaseCurrency(
                      value: parsed,
                      fromCurrency: _selectedPriceCurrency,
                    );
                    if (_selectedPriceCurrency == _baseCurrency) {
                      return 'Se guardará como ${inBase.toStringAsFixed(2)} $_baseCurrency.';
                    }
                    return 'Se guardará como ${inBase.toStringAsFixed(2)} $_baseCurrency (ingresado en $_selectedPriceCurrency).';
                  }(),
                  isEditing: widget.isEditing,
                  validateCategory: _validateCategory,
                  validateName: _validateName,
                  validatePrice: _validatePrice,
                  validateWeightPaso: _validateWeightPaso,
                  validateWeightMinimo: _validateWeightMinimo,
                  validateWeightMaximo: _validateWeightMaximo,
                  onWeightConfigChanged: _revalidateWeightFields,
                  onCategoryChanged: (value) =>
                      setState(() => _selectedCategoryId = value),
                  onPriceCurrencyChanged: _onPriceCurrencyChanged,
                  isGeneratingDescription: _isGeneratingDescription,
                  onGenerateDescription: _onGenerateDescription,
                  onSave: _save,
                  optionsSection: ProductOptionsEditor(
                    key: _optionsEditorKey,
                    initialMenuOptions: widget.product?.opcionesMenu,
                    productId: widget.product?.id,
                    comercioId: SupabaseConfig.currentComercioId,
                    descriptionController: _descriptionController,
                    initialGroups: widget.product?.optionGroups ?? const [],
                    initiallyActive: widget.product?.hasOptionsEnabled ?? false,
                    currencyCode: _baseCurrency,
                    enabled: !_isSaving,
                  ),
                );

                return Center(
                  child: ConstrainedBox(
                    constraints: BoxConstraints(maxWidth: maxWidth),
                    child: SingleChildScrollView(
                      padding: EdgeInsets.fromLTRB(
                        horizontalPadding,
                        14,
                        horizontalPadding,
                        26 + bottomSafePadding,
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const _HeaderIntro(),
                          const SizedBox(height: 14),
                          isWide
                              ? Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Expanded(flex: 10, child: imagePanel),
                                    const SizedBox(width: 14),
                                    Expanded(flex: 14, child: formPanel),
                                  ],
                                )
                              : Column(
                                  children: [
                                    imagePanel,
                                    const SizedBox(height: 14),
                                    formPanel,
                                  ],
                                ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
            if (_isSaving)
              Container(
                color: Colors.black.withValues(alpha: 0.28),
                alignment: Alignment.center,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    const CircularProgressIndicator(
                      valueColor: AlwaysStoppedAnimation<Color>(Colors.white),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      _isUploadingImage
                          ? 'Subiendo y optimizando imagen...'
                          : 'Guardando producto...',
                      style: TextStyle(color: colorScheme.onSurface),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _ImagePanel extends StatelessWidget {
  const _ImagePanel({
    required this.localImageFile,
    required this.localImageBytes,
    required this.remoteImageUrl,
    required this.fallbackImageUrl,
    required this.heroTag,
    required this.canGenerateAiImage,
    required this.isSaving,
    required this.isUploadingImage,
    required this.isGeneratingAiImage,
    required this.isGeneratingDescription,
    required this.isLoadingAiCredits,
    required this.onTapImageAction,
    required this.onGenerateAiImageAction,
    required this.onGenerateDescriptionAction,
  });

  final XFile? localImageFile;
  final Uint8List? localImageBytes;
  final String? remoteImageUrl;
  final String fallbackImageUrl;
  final String? heroTag;
  final bool canGenerateAiImage;
  final bool isSaving;
  final bool isUploadingImage;
  final bool isGeneratingAiImage;
  final bool isGeneratingDescription;
  final bool isLoadingAiCredits;
  final VoidCallback onTapImageAction;
  final VoidCallback onGenerateAiImageAction;
  final VoidCallback onGenerateDescriptionAction;

  Widget _wrapHero(Widget child) {
    if (heroTag == null || heroTag!.isEmpty) return child;
    return Hero(tag: heroTag!, child: child);
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final hasLocalImage = localImageFile != null;
    final hasRemoteImage =
        remoteImageUrl != null && remoteImageUrl!.trim().isNotEmpty;
    final hasFallbackImage = fallbackImageUrl.trim().isNotEmpty;

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: colorScheme.outlineVariant),
        boxShadow: const [
          BoxShadow(
            color: Color(0x22000000),
            blurRadius: 24,
            offset: Offset(0, 10),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Haz que tu producto se vea irresistible 🍔',
            style: GoogleFonts.manrope(
              color: colorScheme.onSurface,
              fontWeight: FontWeight.w700,
              fontSize: 16,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            'Toca la imagen para tomar, cargar o eliminar.',
            style: GoogleFonts.manrope(
              color: colorScheme.onSurfaceVariant,
              fontSize: 12,
              fontWeight: FontWeight.w500,
            ),
          ),
          const SizedBox(height: 10),
          GestureDetector(
            onTap: isSaving ? null : onTapImageAction,
            child: Stack(
              children: [
                if (hasLocalImage)
                  _wrapHero(
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: localImageBytes != null
                          ? ColoredBox(
                              color: colorScheme.surfaceContainerHighest,
                              child: Image.memory(
                                localImageBytes!,
                                fit: BoxFit.contain,
                                height: 230,
                                width: double.infinity,
                                gaplessPlayback: true,
                              ),
                            )
                          : FutureBuilder<Uint8List>(
                              future: localImageFile!.readAsBytes(),
                              builder: (context, snapshot) {
                                if (snapshot.hasData) {
                                  return ColoredBox(
                                    color:
                                        colorScheme.surfaceContainerHighest,
                                    child: Image.memory(
                                      snapshot.data!,
                                      fit: BoxFit.contain,
                                      height: 230,
                                      width: double.infinity,
                                      gaplessPlayback: true,
                                    ),
                                  );
                                }

                                return Container(
                                  height: 230,
                                  width: double.infinity,
                                  color:
                                      colorScheme.surfaceContainerHighest,
                                  alignment: Alignment.center,
                                  child:
                                      const CircularProgressIndicator(),
                                );
                              },
                            ),
                    ),
                  )
                else if (hasRemoteImage)
                  _wrapHero(
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: ColoredBox(
                        color: colorScheme.surfaceContainerHighest,
                        child: Image.network(
                          remoteImageUrl!,
                          fit: BoxFit.contain,
                          height: 230,
                          width: double.infinity,
                        ),
                      ),
                    ),
                  )
                else if (hasFallbackImage)
                  _wrapHero(
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: ColoredBox(
                        color: colorScheme.surfaceContainerHighest,
                        child: Image.network(
                          fallbackImageUrl,
                          fit: BoxFit.contain,
                          height: 200,
                          width: double.infinity,
                          errorBuilder: (_, _, _) => Container(
                            height: 200,
                            width: double.infinity,
                            color: colorScheme.surfaceContainerHighest,
                          ),
                        ),
                      ),
                    ),
                  )
                else
                  Container(
                    height: 200,
                    width: double.infinity,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      color: colorScheme.surfaceContainerHighest,
                    ),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          Icons.photo_camera_back_outlined,
                          color: colorScheme.onSurfaceVariant,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Sin foto seleccionada',
                          style: TextStyle(color: colorScheme.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                Positioned(
                  right: 10,
                  bottom: 10,
                  child: DecoratedBox(
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.48),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Padding(
                      padding: EdgeInsets.all(8),
                      child: Icon(
                        Icons.photo_camera_outlined,
                        color: colorScheme.onPrimary,
                        size: 20,
                      ),
                    ),
                  ),
                ),
                if (isGeneratingAiImage)
                  const Positioned.fill(
                    child: ClipRRect(
                      borderRadius: BorderRadius.all(Radius.circular(12)),
                      child: AiImageGeneratingScrim(),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: colorScheme.primary.withValues(alpha: 0.08),
              borderRadius: BorderRadius.circular(16),
              border: Border.all(
                color: colorScheme.primary.withValues(alpha: 0.18),
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '✨ Mejora tu producto con IA',
                  style: GoogleFonts.manrope(
                    color: colorScheme.onSurface,
                    fontWeight: FontWeight.w800,
                    fontSize: 15,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  canGenerateAiImage
                      ? 'Genera imagen y descripción optimizada para vender más'
                      : 'Guarda primero el producto para habilitar la imagen con IA',
                  style: GoogleFonts.manrope(
                    color: colorScheme.onSurfaceVariant,
                    fontWeight: FontWeight.w500,
                    fontSize: 12,
                  ),
                ),
                const SizedBox(height: 12),
                LayoutBuilder(
                  builder: (context, constraints) {
                    final stackButtons = constraints.maxWidth < 360;
                    if (stackButtons) {
                      return Column(
                        children: [
                          SizedBox(
                            width: double.infinity,
                            child: FilledButton.icon(
                              onPressed:
                                  (!canGenerateAiImage ||
                                      isSaving ||
                                      isGeneratingAiImage)
                                  ? null
                                  : onGenerateAiImageAction,
                              icon: isGeneratingAiImage
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : const Icon(Icons.auto_awesome),
                              label: Text(
                                isGeneratingAiImage
                                    ? 'Generando imagen...'
                                    : canGenerateAiImage
                                    ? 'Mejorar imagen'
                                    : 'Guarda para imagen IA',
                              ),
                              style: FilledButton.styleFrom(
                                minimumSize: const Size.fromHeight(48),
                              ),
                            ),
                          ),
                          const SizedBox(height: 8),
                          SizedBox(
                            width: double.infinity,
                            child: FilledButton.icon(
                              onPressed:
                                  (isSaving ||
                                      isGeneratingDescription ||
                                      isLoadingAiCredits)
                                  ? null
                                  : onGenerateDescriptionAction,
                              icon: isGeneratingDescription
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                        strokeWidth: 2,
                                      ),
                                    )
                                  : const Icon(Icons.text_fields),
                              label: Text(
                                isGeneratingDescription
                                    ? 'Generando...'
                                    : 'Generar descripción',
                              ),
                              style: FilledButton.styleFrom(
                                minimumSize: const Size.fromHeight(48),
                              ),
                            ),
                          ),
                        ],
                      );
                    }

                    return Row(
                      children: [
                        Expanded(
                          child: FilledButton.icon(
                            onPressed:
                                (!canGenerateAiImage ||
                                    isSaving ||
                                    isGeneratingAiImage)
                                ? null
                                : onGenerateAiImageAction,
                            icon: isGeneratingAiImage
                                ? const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : const Icon(Icons.auto_awesome),
                            label: Text(
                              isGeneratingAiImage
                                  ? 'Generando imagen...'
                                  : canGenerateAiImage
                                  ? 'Mejorar imagen'
                                  : 'Guarda para imagen IA',
                            ),
                            style: FilledButton.styleFrom(
                              minimumSize: const Size.fromHeight(48),
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: FilledButton.icon(
                            onPressed:
                                (isSaving ||
                                    isGeneratingDescription ||
                                    isLoadingAiCredits)
                                ? null
                                : onGenerateDescriptionAction,
                            icon: isGeneratingDescription
                                ? const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  )
                                : const Icon(Icons.text_fields),
                            label: Text(
                              isGeneratingDescription
                                  ? 'Generando...'
                                  : 'Generar descripción',
                            ),
                            style: FilledButton.styleFrom(
                              minimumSize: const Size.fromHeight(48),
                            ),
                          ),
                        ),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: isSaving ? null : onTapImageAction,
            icon: const Icon(Icons.photo_camera_rounded),
            label: const Text('Abrir opciones de imagen'),
            style: OutlinedButton.styleFrom(
              minimumSize: const Size.fromHeight(48),
              foregroundColor: colorScheme.onSurface,
              side: BorderSide(color: colorScheme.outlineVariant),
              textStyle: GoogleFonts.manrope(
                fontWeight: FontWeight.w800,
                fontSize: 15,
              ),
            ),
          ),
          if (isUploadingImage) ...[
            const SizedBox(height: 10),
            LinearProgressIndicator(
              valueColor: AlwaysStoppedAnimation<Color>(colorScheme.primary),
              backgroundColor: colorScheme.surfaceContainerHighest,
            ),
          ],
        ],
      ),
    );
  }
}

class _FormPanel extends StatelessWidget {
  const _FormPanel({
    required this.formKey,
    required this.categories,
    required this.selectedCategoryId,
    required this.isSaving,
    required this.isLoadingPricingConfig,
    required this.availablePriceCurrencies,
    required this.selectedPriceCurrency,
    required this.priceHelperText,
    required this.nameController,
    required this.descriptionController,
    required this.priceController,
    required this.compareAtPriceController,
    required this.upsellBadge,
    required this.onUpsellBadgeChanged,
    required this.upsellEnabled,
    required this.onUpsellEnabledChanged,
    required this.ventaPorPeso,
    required this.onVentaPorPesoChanged,
    required this.weightPasoController,
    required this.weightMinimoController,
    required this.weightMaximoController,
    required this.porEncargo,
    required this.onPorEncargoChanged,
    required this.deliveryExclude,
    required this.onDeliveryExcludeChanged,
    required this.deliverySurchargeEnabled,
    required this.onDeliverySurchargeEnabledChanged,
    required this.deliverySurchargeByOption,
    required this.onDeliverySurchargeByOptionChanged,
    required this.deliverySurchargeGroupId,
    required this.onDeliverySurchargeGroupChanged,
    required this.deliveryOptionGroups,
    required this.deliveryOptionSurchargeControllers,
    required this.deliverySurchargeController,
    required this.deliverySurchargeLabelController,
    required this.onDeliverySurchargeChanged,
    this.deliverySurchargeHelperText,
    required this.isEditing,
    required this.validateCategory,
    required this.validateName,
    required this.validatePrice,
    required this.validateWeightPaso,
    required this.validateWeightMinimo,
    required this.validateWeightMaximo,
    required this.onWeightConfigChanged,
    required this.onCategoryChanged,
    required this.onPriceCurrencyChanged,
    required this.isGeneratingDescription,
    required this.onGenerateDescription,
    required this.onSave,
    required this.optionsSection,
  });

  final Widget optionsSection;
  final GlobalKey<FormState> formKey;
  final List<CategoryModel> categories;
  final String? selectedCategoryId;
  final bool isSaving;
  final bool isLoadingPricingConfig;
  final Set<String> availablePriceCurrencies;
  final String selectedPriceCurrency;
  final String priceHelperText;
  final TextEditingController nameController;
  final TextEditingController descriptionController;
  final TextEditingController priceController;
  final TextEditingController compareAtPriceController;
  final String? upsellBadge;
  final ValueChanged<String?> onUpsellBadgeChanged;
  final bool upsellEnabled;
  final ValueChanged<bool> onUpsellEnabledChanged;
  final bool ventaPorPeso;
  final ValueChanged<bool> onVentaPorPesoChanged;
  final TextEditingController weightPasoController;
  final TextEditingController weightMinimoController;
  final TextEditingController weightMaximoController;
  final bool porEncargo;
  final ValueChanged<bool> onPorEncargoChanged;
  final bool deliveryExclude;
  final ValueChanged<bool> onDeliveryExcludeChanged;
  final bool deliverySurchargeEnabled;
  final ValueChanged<bool> onDeliverySurchargeEnabledChanged;
  final bool deliverySurchargeByOption;
  final ValueChanged<bool> onDeliverySurchargeByOptionChanged;
  final String? deliverySurchargeGroupId;
  final ValueChanged<String?> onDeliverySurchargeGroupChanged;
  final List<ProductOptionGroup> deliveryOptionGroups;
  final Map<String, TextEditingController> deliveryOptionSurchargeControllers;
  final TextEditingController deliverySurchargeController;
  final TextEditingController deliverySurchargeLabelController;
  final VoidCallback onDeliverySurchargeChanged;
  final String? deliverySurchargeHelperText;
  final bool isEditing;
  final bool isGeneratingDescription;
  final FormFieldValidator<String> validateCategory;
  final FormFieldValidator<String> validateName;
  final FormFieldValidator<String> validatePrice;
  final FormFieldValidator<String> validateWeightPaso;
  final FormFieldValidator<String> validateWeightMinimo;
  final FormFieldValidator<String> validateWeightMaximo;
  final VoidCallback onWeightConfigChanged;
  final ValueChanged<String?> onCategoryChanged;
  final ValueChanged<String?> onPriceCurrencyChanged;
  final VoidCallback onGenerateDescription;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    final categoryIds = categories.map((category) => category.id).toSet();
    final effectiveCategoryId = categoryIds.contains(selectedCategoryId)
        ? selectedCategoryId
        : null;

    Widget fieldLabel(String text) {
      return Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(
          text,
          style: GoogleFonts.manrope(
            color: colorScheme.onSurface,
            fontSize: 13,
            fontWeight: FontWeight.w700,
          ),
        ),
      );
    }

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: colorScheme.outlineVariant),
        boxShadow: const [
          BoxShadow(
            color: Color(0x18000000),
            blurRadius: 18,
            offset: Offset(0, 8),
          ),
        ],
      ),
      child: Theme(
        data: Theme.of(context).copyWith(
          inputDecorationTheme: InputDecorationTheme(
            filled: true,
            fillColor: colorScheme.surfaceContainerLowest,
            labelStyle: GoogleFonts.manrope(
              color: colorScheme.onSurfaceVariant,
              fontWeight: FontWeight.w600,
            ),
            floatingLabelStyle: TextStyle(
              color: colorScheme.primary,
              fontWeight: FontWeight.w700,
            ),
            border: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: BorderSide(
                color: colorScheme.outlineVariant,
                width: 1,
              ),
            ),
            enabledBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: BorderSide(
                color: colorScheme.outlineVariant,
                width: 1,
              ),
            ),
            focusedBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: BorderSide(color: colorScheme.primary, width: 1.4),
            ),
            errorBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: BorderSide(color: colorScheme.error, width: 1.2),
            ),
            focusedErrorBorder: OutlineInputBorder(
              borderRadius: BorderRadius.circular(14),
              borderSide: BorderSide(color: colorScheme.error, width: 1.4),
            ),
            contentPadding: const EdgeInsets.symmetric(
              horizontal: 14,
              vertical: 13,
            ),
          ),
        ),
        child: Form(
          key: formKey,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Datos del producto',
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w800,
                  fontSize: 18,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Completa la información que verá el cliente en el menú.',
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurfaceVariant,
                  fontSize: 12,
                  fontWeight: FontWeight.w500,
                ),
              ),
              const SizedBox(height: 20),
              fieldLabel('Categoría'),
              DropdownButtonFormField<String>(
                initialValue: effectiveCategoryId,
                isExpanded: true,
                icon: const Icon(Icons.keyboard_arrow_down_rounded),
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w700,
                ),
                dropdownColor: colorScheme.surfaceContainerHigh,
                items: categories
                    .map(
                      (category) => DropdownMenuItem<String>(
                        value: category.id,
                        child: Text(
                          category.nombre,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: GoogleFonts.manrope(
                            fontWeight: FontWeight.w700,
                            color: colorScheme.onSurface,
                          ),
                        ),
                      ),
                    )
                    .toList(),
                onChanged: isSaving ? null : onCategoryChanged,
                decoration: const InputDecoration(hintText: 'Seleccionar'),
                validator: validateCategory,
              ),
              const SizedBox(height: 16),
              fieldLabel('Nombre'),
              TextFormField(
                controller: nameController,
                enabled: !isSaving,
                textInputAction: TextInputAction.next,
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w700,
                ),
                decoration: const InputDecoration(
                  hintText: 'Ej. Mushroom Swiss Dream',
                ),
                validator: validateName,
              ),
              const SizedBox(height: 16),
              fieldLabel('Descripción'),
              TextFormField(
                controller: descriptionController,
                enabled: !isSaving,
                textInputAction: TextInputAction.newline,
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w600,
                ),
                decoration: const InputDecoration(
                  hintText:
                      'Describe tu producto… o deja que la IA lo haga por ti 🍔',
                ),
                minLines: 2,
                maxLines: 4,
              ),
              const SizedBox(height: 6),
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  onPressed: (isSaving || isGeneratingDescription)
                      ? null
                      : onGenerateDescription,
                  icon: isGeneratingDescription
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.auto_awesome, size: 16),
                  label: Text(
                    isGeneratingDescription
                        ? 'Generando...'
                        : 'Generar con IA (1 crédito)',
                  ),
                  style: TextButton.styleFrom(
                    foregroundColor: colorScheme.primary,
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                ),
              ),
              const SizedBox(height: 16),
              fieldLabel(ventaPorPeso ? 'Precio por kg' : 'Precio'),
              if (isLoadingPricingConfig)
                const Padding(
                  padding: EdgeInsets.only(bottom: 10),
                  child: LinearProgressIndicator(minHeight: 2),
                ),
              DropdownButtonFormField<String>(
                // Rebuild when pricing config finishes so we don't keep the
                // temporary default (USD) after the base currency loads.
                key: ValueKey('price-currency-$selectedPriceCurrency'),
                initialValue: selectedPriceCurrency,
                isExpanded: true,
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w700,
                ),
                dropdownColor: colorScheme.surfaceContainerHigh,
                items:
                    (availablePriceCurrencies.toList()
                          ..sort((a, b) => a.compareTo(b)))
                        .map(
                          (currency) => DropdownMenuItem<String>(
                            value: currency,
                            child: Text(
                              currency,
                              style: GoogleFonts.manrope(
                                fontWeight: FontWeight.w700,
                                color: colorScheme.onSurface,
                              ),
                            ),
                          ),
                        )
                        .toList(),
                onChanged: isSaving ? null : onPriceCurrencyChanged,
                decoration: const InputDecoration(
                  labelText: 'Moneda del precio',
                  hintText: 'Seleccionar',
                ),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: priceController,
                enabled: !isSaving,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                textInputAction: TextInputAction.done,
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w700,
                ),
                decoration: InputDecoration(
                  hintText: '0.00',
                  prefixText: '\$ ',
                  labelText: ventaPorPeso ? 'Precio por 1 kg' : null,
                ),
                validator: validatePrice,
              ),
              const SizedBox(height: 8),
              Builder(
                builder: (context) {
                  return Text(
                    priceHelperText,
                    style: GoogleFonts.manrope(
                      color: colorScheme.onSurfaceVariant,
                      fontSize: 11.5,
                      fontWeight: FontWeight.w500,
                    ),
                  );
                },
              ),
              const SizedBox(height: 18),
              fieldLabel('Pedido por encargo'),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: porEncargo,
                onChanged: isSaving ? null : onPorEncargoChanged,
                title: Text(
                  'Por encargo (fecha y hora)',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 13.5,
                  ),
                ),
                subtitle: Text(
                  'El cliente elige fecha y hora. Actívalo también en Configuración → Pedidos por encargo (antelación, cobro).',
                  style: GoogleFonts.manrope(
                    fontSize: 11.5,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              fieldLabel('Delivery'),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: deliveryExclude,
                onChanged: isSaving ? null : onDeliveryExcludeChanged,
                title: Text(
                  'No ofrecer en delivery',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 13.5,
                  ),
                ),
                subtitle: Text(
                  'Sigue disponible para retiro o comer aquí, pero no se puede pedir a domicilio.',
                  style: GoogleFonts.manrope(
                    fontSize: 11.5,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: deliverySurchargeEnabled,
                onChanged: isSaving || deliveryExclude
                    ? null
                    : onDeliverySurchargeEnabledChanged,
                title: Text(
                  'Recargo si es delivery',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 13.5,
                  ),
                ),
                subtitle: Text(
                  'Costo extra solo en pedidos a domicilio (ej. empaque). Indica el motivo.',
                  style: GoogleFonts.manrope(
                    fontSize: 11.5,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
              if (deliverySurchargeEnabled && !deliveryExclude) ...[
                const SizedBox(height: 8),
                TextFormField(
                  controller: deliverySurchargeLabelController,
                  enabled: !isSaving,
                  maxLength: 80,
                  style: GoogleFonts.manrope(
                    color: colorScheme.onSurface,
                    fontWeight: FontWeight.w700,
                  ),
                  decoration: const InputDecoration(
                    labelText: 'Motivo (lo ve el cliente)',
                    hintText: 'Empaque, Envase térmico…',
                    counterText: '',
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  'Tipo de recargo',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 12.5,
                  ),
                ),
                const SizedBox(height: 4),
                RadioListTile<bool>(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  value: false,
                  groupValue: deliverySurchargeByOption,
                  onChanged: isSaving
                      ? null
                      : (value) =>
                          onDeliverySurchargeByOptionChanged(value ?? false),
                  title: Text(
                    'Monto fijo',
                    style: GoogleFonts.manrope(
                      fontWeight: FontWeight.w700,
                      fontSize: 13,
                    ),
                  ),
                ),
                RadioListTile<bool>(
                  contentPadding: EdgeInsets.zero,
                  dense: true,
                  value: true,
                  groupValue: deliverySurchargeByOption,
                  onChanged: isSaving
                      ? null
                      : (value) =>
                          onDeliverySurchargeByOptionChanged(value ?? false),
                  title: Text(
                    'Según opción (ej. 500gr / 1kg)',
                    style: GoogleFonts.manrope(
                      fontWeight: FontWeight.w700,
                      fontSize: 13,
                    ),
                  ),
                  subtitle: Text(
                    'Igual que los precios dependientes: el empaque cambia con la opción elegida.',
                    style: GoogleFonts.manrope(
                      fontSize: 11.5,
                      color: colorScheme.onSurfaceVariant,
                    ),
                  ),
                ),
                if (!deliverySurchargeByOption) ...[
                  const SizedBox(height: 8),
                  TextFormField(
                    controller: deliverySurchargeController,
                    enabled: !isSaving,
                    keyboardType: const TextInputType.numberWithOptions(
                      decimal: true,
                    ),
                    inputFormatters: <TextInputFormatter>[
                      FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]')),
                    ],
                    onChanged: (_) => onDeliverySurchargeChanged(),
                    style: GoogleFonts.manrope(
                      color: colorScheme.onSurface,
                      fontWeight: FontWeight.w700,
                    ),
                    decoration: InputDecoration(
                      labelText: 'Monto del recargo ($selectedPriceCurrency)',
                      hintText: selectedPriceCurrency == 'COP'
                          ? 'Ej. 2000'
                          : selectedPriceCurrency == 'VES'
                              ? 'Ej. 50'
                              : 'Ej. 1.50',
                      suffixText: selectedPriceCurrency,
                      helperText: deliverySurchargeHelperText,
                      helperMaxLines: 2,
                    ),
                  ),
                ] else ...[
                  const SizedBox(height: 8),
                  if (deliveryOptionGroups.isEmpty)
                    Text(
                      'Primero configura las opciones del producto más abajo (tamaños, pesos, etc.). Luego vuelve aquí y elige el grupo.',
                      style: GoogleFonts.manrope(
                        fontSize: 12,
                        color: colorScheme.onSurfaceVariant,
                      ),
                    )
                  else ...[
                    DropdownButtonFormField<String>(
                      key: ValueKey('delivery-group-$deliverySurchargeGroupId'),
                      initialValue:
                          deliveryOptionGroups.any(
                                (g) => g.id == deliverySurchargeGroupId,
                              )
                              ? deliverySurchargeGroupId
                              : deliveryOptionGroups.first.id,
                      isExpanded: true,
                      decoration: const InputDecoration(
                        labelText: 'Grupo que define el empaque',
                      ),
                      items: [
                        for (final group in deliveryOptionGroups)
                          DropdownMenuItem<String>(
                            value: group.id,
                            child: Text(group.nombre),
                          ),
                      ],
                      onChanged: isSaving
                          ? null
                          : onDeliverySurchargeGroupChanged,
                    ),
                    const SizedBox(height: 10),
                    for (final option in () {
                      final groupId =
                          deliveryOptionGroups.any(
                                (g) => g.id == deliverySurchargeGroupId,
                              )
                              ? deliverySurchargeGroupId
                              : deliveryOptionGroups.first.id;
                      for (final item in deliveryOptionGroups) {
                        if (item.id == groupId) {
                          return item.opciones
                              .where((choice) => choice.activo)
                              .toList();
                        }
                      }
                      return const <ProductOptionChoice>[];
                    }()) ...[
                      if (deliveryOptionSurchargeControllers[option.id]
                          case final controller?) ...[
                        TextFormField(
                          controller: controller,
                          enabled: !isSaving,
                          keyboardType: const TextInputType.numberWithOptions(
                            decimal: true,
                          ),
                          inputFormatters: <TextInputFormatter>[
                            FilteringTextInputFormatter.allow(
                              RegExp(r'[0-9.,]'),
                            ),
                          ],
                          onChanged: (_) => onDeliverySurchargeChanged(),
                          style: GoogleFonts.manrope(
                            color: colorScheme.onSurface,
                            fontWeight: FontWeight.w700,
                          ),
                          decoration: InputDecoration(
                            labelText:
                                'Empaque · ${option.nombre} ($selectedPriceCurrency)',
                            hintText: selectedPriceCurrency == 'COP'
                                ? 'Ej. 1000'
                                : 'Ej. 1.50',
                            suffixText: selectedPriceCurrency,
                          ),
                        ),
                        const SizedBox(height: 10),
                      ],
                    ],
                  ],
                ],
              ],
              const SizedBox(height: 18),
              optionsSection,
              const SizedBox(height: 8),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: ventaPorPeso,
                onChanged: isSaving ? null : onVentaPorPesoChanged,
                title: Text(
                  'Vender por kilogramo',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 13.5,
                  ),
                ),
                subtitle: Text(
                  'Para verduras, frutas u otros productos a granel. El cliente elige el peso y el total se calcula solo.',
                  style: GoogleFonts.manrope(
                    fontSize: 11.5,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
              if (ventaPorPeso) ...[
                const SizedBox(height: 8),
                Text(
                  'Ajustes del selector (en kg)',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 12.5,
                    color: colorScheme.onSurface,
                  ),
                ),
                const SizedBox(height: 10),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: TextFormField(
                        controller: weightMinimoController,
                        enabled: !isSaving,
                        autovalidateMode: AutovalidateMode.onUserInteraction,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        inputFormatters: <TextInputFormatter>[
                          FilteringTextInputFormatter.allow(
                            RegExp(r'[0-9.,]'),
                          ),
                        ],
                        style: GoogleFonts.manrope(
                          color: colorScheme.onSurface,
                          fontWeight: FontWeight.w700,
                        ),
                        decoration: const InputDecoration(
                          labelText: 'Mínimo',
                          hintText: '0.1',
                          suffixText: 'kg',
                          errorMaxLines: 2,
                        ),
                        validator: validateWeightMinimo,
                        onChanged: (_) => onWeightConfigChanged(),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextFormField(
                        controller: weightPasoController,
                        enabled: !isSaving,
                        autovalidateMode: AutovalidateMode.onUserInteraction,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        inputFormatters: <TextInputFormatter>[
                          FilteringTextInputFormatter.allow(
                            RegExp(r'[0-9.,]'),
                          ),
                        ],
                        style: GoogleFonts.manrope(
                          color: colorScheme.onSurface,
                          fontWeight: FontWeight.w700,
                        ),
                        decoration: const InputDecoration(
                          labelText: 'Paso (+/−)',
                          hintText: '0.05',
                          suffixText: 'kg',
                          errorMaxLines: 2,
                        ),
                        validator: validateWeightPaso,
                        onChanged: (_) => onWeightConfigChanged(),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextFormField(
                        controller: weightMaximoController,
                        enabled: !isSaving,
                        autovalidateMode: AutovalidateMode.onUserInteraction,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        inputFormatters: <TextInputFormatter>[
                          FilteringTextInputFormatter.allow(
                            RegExp(r'[0-9.,]'),
                          ),
                        ],
                        style: GoogleFonts.manrope(
                          color: colorScheme.onSurface,
                          fontWeight: FontWeight.w700,
                        ),
                        decoration: const InputDecoration(
                          labelText: 'Máximo',
                          hintText: '25',
                          suffixText: 'kg',
                          errorMaxLines: 2,
                        ),
                        validator: validateWeightMaximo,
                        onChanged: (_) => onWeightConfigChanged(),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Text(
                  'Solo números. Mínimo ≥ paso, máximo ≥ mínimo. Ej.: 0,1 / 0,05 / 25.',
                  style: GoogleFonts.manrope(
                    fontSize: 11.5,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ],
              const SizedBox(height: 18),
              fieldLabel('Upselling'),
              DropdownButtonFormField<String?>(
                key: ValueKey<String?>('upsell-badge-$upsellBadge'),
                initialValue: upsellBadge,
                isExpanded: true,
                items: <DropdownMenuItem<String?>>[
                  const DropdownMenuItem<String?>(
                    value: null,
                    child: Text('Sin badge'),
                  ),
                  ...UpsellBadge.values.map(
                    (value) => DropdownMenuItem<String?>(
                      value: value,
                      child: Text(UpsellBadge.label(value)),
                    ),
                  ),
                ],
                onChanged: isSaving ? null : onUpsellBadgeChanged,
                decoration: const InputDecoration(
                  labelText: 'Badge en combos',
                  hintText: 'Opcional',
                ),
              ),
              const SizedBox(height: 10),
              TextFormField(
                controller: compareAtPriceController,
                enabled: !isSaving,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                style: GoogleFonts.manrope(
                  color: colorScheme.onSurface,
                  fontWeight: FontWeight.w700,
                ),
                decoration: const InputDecoration(
                  labelText: 'Precio anterior (tachado)',
                  hintText: 'Opcional',
                  prefixText: '\$ ',
                ),
              ),
              const SizedBox(height: 10),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: upsellEnabled,
                onChanged: isSaving ? null : onUpsellEnabledChanged,
                title: Text(
                  'Incluir en sugerencias de venta adicional',
                  style: GoogleFonts.manrope(
                    fontWeight: FontWeight.w700,
                    fontSize: 13.5,
                  ),
                ),
                subtitle: Text(
                  'Si lo apagas, este producto nunca aparece como sugerencia aunque una regla lo incluya.',
                  style: GoogleFonts.manrope(
                    fontSize: 11.5,
                    color: colorScheme.onSurfaceVariant,
                  ),
                ),
              ),
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: isSaving ? null : onSave,
                  icon: const Icon(Icons.save_outlined),
                  label: Text(isEditing ? 'Guardar Cambios' : 'Crear Producto'),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size.fromHeight(52),
                    backgroundColor: colorScheme.primary,
                    foregroundColor: colorScheme.onPrimary,
                    textStyle: GoogleFonts.manrope(
                      fontWeight: FontWeight.w800,
                      fontSize: 15,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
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

class _HeaderIntro extends StatelessWidget {
  const _HeaderIntro();

  @override
  Widget build(BuildContext context) {
    final colorScheme = Theme.of(context).colorScheme;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: colorScheme.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: colorScheme.outlineVariant),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Configura tu producto',
            style: GoogleFonts.manrope(
              color: colorScheme.onSurface,
              fontSize: 16,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            'Define imagen, categoría, descripción y precio.',
            style: GoogleFonts.manrope(
              color: colorScheme.onSurfaceVariant,
              fontSize: 12,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }
}
