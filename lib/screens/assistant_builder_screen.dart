import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/services/assistant_config_service.dart';
import 'package:kosmenu_app/services/merchant_session.dart';
import 'package:url_launcher/url_launcher.dart';

/// Native Asistente IA builder inside the Flutter merchant panel.
///
/// Uses JWT → `/api/panel/asistente-config` (+ wa-session). Does not redesign
/// Spa chat wallpaper, categories, or fallback avatar.
class AssistantBuilderScreen extends StatefulWidget {
  const AssistantBuilderScreen({super.key});

  @override
  State<AssistantBuilderScreen> createState() => _AssistantBuilderScreenState();
}

class _AssistantBuilderScreenState extends State<AssistantBuilderScreen> {
  static const _bg = Color(0xFFF5F6FB);
  static const _card = Color(0xFFFFFFFF);
  static const _ink = Color(0xFF1F2937);
  static const _muted = Color(0xFF6B6F92);
  static const _purple = Color(0xFF6D28D9);
  static const _line = Color(0xFFE5E7EB);

  bool _loading = true;
  bool _saving = false;
  bool _waSaving = false;
  String? _error;
  String? _status;
  String? _waStatus;

  bool _canWrite = false;
  bool _migrationPending = false;
  String _template = 'restaurant';
  String _shopName = '';
  String? _shopSlug;
  String _channelNote =
      'Configura el asistente web del comercio. No envía WhatsApp real.';
  int _instructionsMax = 800;
  int _welcomeMax = 280;
  List<AssistantComponentMeta> _componentMeta = const [];
  List<AssistantTemplateCatalogItem> _templateCatalog = const [];
  List<String> _components = const [];

  final _instructionsCtrl = TextEditingController();
  final _welcomeCtrl = TextEditingController();
  final _waSessionCtrl = TextEditingController();
  final _waReceptorCtrl = TextEditingController();
  bool _waMigrationPending = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _instructionsCtrl.dispose();
    _welcomeCtrl.dispose();
    _waSessionCtrl.dispose();
    _waReceptorCtrl.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) {
      setState(() {
        _loading = false;
        _error = 'Negocio no seleccionado.';
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
      _status = null;
    });
    try {
      final snap = await AssistantConfigService.load(comercioId);
      AssistantWaBinding wa;
      try {
        wa = await AssistantConfigService.loadWaBinding(comercioId);
      } catch (_) {
        wa = const AssistantWaBinding(
          wasenderSessionId: '',
          receptorDigits: '',
        );
      }
      if (!mounted) return;
      setState(() {
        _canWrite = snap.canWrite;
        _migrationPending = snap.migrationPending;
        _template = snap.template;
        _shopName = snap.comercioNombre?.trim() ?? '';
        _shopSlug = snap.comercioSlug;
        _channelNote = snap.channelNote;
        _instructionsMax = snap.instructionsMax;
        _welcomeMax = snap.welcomeMax;
        _componentMeta = snap.componentMeta;
        _templateCatalog = snap.templateCatalog;
        _components = List<String>.from(snap.components);
        _instructionsCtrl.text = snap.instructions;
        _welcomeCtrl.text = snap.welcomeMessage;
        _waSessionCtrl.text = wa.wasenderSessionId;
        _waReceptorCtrl.text = wa.receptorDigits;
        _waMigrationPending = wa.migrationPending;
        _loading = false;
      });
      MerchantSession.setOperationTemplate(snap.template);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Bad state: ', '');
      });
    }
  }

  void _toggleComponent(String key) {
    if (!_canWrite || _template == 'restaurant') return;
    setState(() {
      if (_components.contains(key)) {
        if (_components.length <= 1) return;
        _components = _components.where((k) => k != key).toList(growable: false);
      } else {
        _components = [..._components, key];
      }
    });
  }

  String get _previewWelcome {
    if (_template == 'restaurant') {
      final name = _shopName.trim().isEmpty ? 'nuestro restaurante' : _shopName;
      return '¡Hola! Bienvenido a $name.';
    }
    final custom = _welcomeCtrl.text.trim();
    if (custom.isNotEmpty) return custom;
    final name = _shopName.trim().isEmpty ? 'nuestro spa' : _shopName;
    return 'Hola, bienvenido a $name. ¿En qué servicio te puedo ayudar hoy?';
  }

  Future<void> _save() async {
    if (!_canWrite) return;
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;
    setState(() {
      _saving = true;
      _error = null;
      _status = null;
    });
    try {
      final snap = await AssistantConfigService.save(
        comercioId: comercioId,
        template: _template,
        instructions: _instructionsCtrl.text,
        welcomeMessage: _welcomeCtrl.text,
        components: _components,
      );
      if (!mounted) return;
      setState(() {
        _template = snap.template;
        _instructionsCtrl.text = snap.instructions;
        _welcomeCtrl.text = snap.welcomeMessage;
        _components = List<String>.from(snap.components);
        _canWrite = snap.canWrite;
        _migrationPending = snap.migrationPending;
        _status =
            'Bot guardado. El demo web del comercio usará esta configuración (no es WhatsApp real).';
        _saving = false;
      });
      MerchantSession.setOperationTemplate(snap.template);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = e.toString().replaceFirst('Bad state: ', '');
      });
    }
  }

  Future<void> _saveWa() async {
    if (!_canWrite) return;
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;
    setState(() {
      _waSaving = true;
      _waStatus = null;
    });
    try {
      final wa = await AssistantConfigService.saveWaBinding(
        comercioId: comercioId,
        wasenderSessionId: _waSessionCtrl.text,
        receptorDigits: _waReceptorCtrl.text,
      );
      if (!mounted) return;
      setState(() {
        _waSessionCtrl.text = wa.wasenderSessionId;
        _waReceptorCtrl.text = wa.receptorDigits;
        _waMigrationPending = wa.migrationPending;
        _waStatus =
            'Asociación guardada (1:1 sesión Wasender → este comercio). No envía WhatsApp real.';
        _waSaving = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _waSaving = false;
        _waStatus = e.toString().replaceFirst('Bad state: ', '');
      });
    }
  }

  Future<void> _clearWa() async {
    if (!_canWrite) return;
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;
    setState(() {
      _waSaving = true;
      _waStatus = null;
    });
    try {
      await AssistantConfigService.clearWaBinding(comercioId);
      if (!mounted) return;
      setState(() {
        _waSessionCtrl.clear();
        _waReceptorCtrl.clear();
        _waStatus = 'Asociación eliminada.';
        _waSaving = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _waSaving = false;
        _waStatus = e.toString().replaceFirst('Bad state: ', '');
      });
    }
  }

  Future<void> _openWebDemo() async {
    final slug = (_shopSlug ?? '').trim();
    if (slug.isEmpty) return;
    final base = AppLinks.productionUrl.replaceAll(RegExp(r'/$'), '');
    final uri = Uri.parse('$base/v/${Uri.encodeComponent(slug)}/chat');
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }

    final spaMode = _template == 'spa';
    final unavailableTemplates =
        _templateCatalog.where((t) => !t.available).toList(growable: false);

    return ColoredBox(
      color: _bg,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 16, 16, 32),
        children: [
          Text(
            'Asistente IA',
            style: GoogleFonts.poppins(
              fontSize: 22,
              fontWeight: FontWeight.w800,
              color: _ink,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'Configura el bot del comercio sin código. Reutiliza catálogo y herramientas existentes.',
            style: GoogleFonts.poppins(fontSize: 13, color: _muted, height: 1.4),
          ),
          const SizedBox(height: 14),
          _notice(
            color: const Color(0xFF0369A1),
            bg: const Color(0xFFEFF6FF),
            title: 'Demo web ≠ WhatsApp real',
            body: _channelNote,
          ),
          if (spaMode) ...[
            const SizedBox(height: 10),
            _notice(
              color: const Color(0xFFB45309),
              bg: const Color(0xFFFFFBEB),
              title: 'Spa · citas',
              body:
                  'El cliente envía una solicitud desde el chat; el negocio confirma, rechaza o propone otro horario en Citas. El bot no dice “confirmada” hasta que el spa confirme.',
            ),
          ],
          if (_migrationPending) ...[
            const SizedBox(height: 10),
            _notice(
              color: const Color(0xFF6D28D9),
              bg: const Color(0xFFF5F3FF),
              title: 'Migración pendiente',
              body:
                  'Puedes editar la demo; guardar fallará hasta aplicar la migración (no se aplica desde aquí).',
            ),
          ],
          const SizedBox(height: 16),
          _section(
            title: 'Plantilla',
            subtitle:
                'Independiente del sector. Restaurante = flujo actual. Spa = citas y demo de este builder.',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  children: [
                    _templateChip(
                      keyName: 'restaurant',
                      label: 'Restaurante',
                      selected: _template == 'restaurant',
                    ),
                    _templateChip(
                      keyName: 'spa',
                      label: 'Spa',
                      selected: _template == 'spa',
                    ),
                  ],
                ),
                if (unavailableTemplates.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  ...unavailableTemplates.map(
                    (t) => Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text(
                        '${t.label}: ${t.blurb}',
                        style: GoogleFonts.poppins(
                          fontSize: 11,
                          color: _muted,
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
          Opacity(
            opacity: spaMode ? 1 : 0.55,
            child: _section(
              title: 'Bienvenida (demo web)',
              subtitle: 'Primer mensaje en /v/…/chat. Máx. $_welcomeMax.',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  TextField(
                    controller: _welcomeCtrl,
                    enabled: _canWrite && spaMode,
                    maxLength: _welcomeMax,
                    maxLines: 3,
                    onChanged: (_) => setState(() {}),
                    decoration: _inputDecoration(
                      'Hola, bienvenido…',
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
          Opacity(
            opacity: spaMode ? 1 : 0.55,
            child: _section(
              title: 'Instrucciones del negocio',
              subtitle:
                  'Tú defines tono y mensaje. La plataforma solo añade seguridad y herramientas. Máx. $_instructionsMax.',
              child: TextField(
                controller: _instructionsCtrl,
                enabled: _canWrite && spaMode,
                maxLength: _instructionsMax,
                maxLines: 6,
                onChanged: (_) => setState(() {}),
                decoration: _inputDecoration(
                  'Ej.: Somos un spa de masajes. Saluda con calma…',
                ),
              ),
            ),
          ),
          const SizedBox(height: 12),
          Opacity(
            opacity: spaMode ? 1 : 0.55,
            child: _section(
              title: 'Componentes / bloques',
              subtitle:
                  'Solo capacidades reales. Desactivados no se exponen al modelo. Al menos uno.',
              child: Column(
                children: [
                  for (final meta in _componentMeta)
                    CheckboxListTile(
                      value: _components.contains(meta.key),
                      onChanged: (!_canWrite || !spaMode)
                          ? null
                          : (_) => _toggleComponent(meta.key),
                      contentPadding: EdgeInsets.zero,
                      controlAffinity: ListTileControlAffinity.leading,
                      title: Text(
                        meta.label,
                        style: GoogleFonts.poppins(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: _ink,
                        ),
                      ),
                      subtitle: meta.description.isEmpty
                          ? null
                          : Text(
                              meta.description,
                              style: GoogleFonts.poppins(
                                fontSize: 12,
                                color: _muted,
                              ),
                            ),
                    ),
                ],
              ),
            ),
          ),
          if (spaMode) ...[
            const SizedBox(height: 12),
            _section(
              title: 'Asociación WhatsApp (Wasender)',
              subtitle:
                  'Obligatoria si activas «Invitar a web por WhatsApp». Resolución 1:1 por sessionId del receptor, nunca por el número del cliente.',
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (_waMigrationPending)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: Text(
                        'Tabla de asociaciones aún no aplicada. Guardar puede fallar.',
                        style: GoogleFonts.poppins(
                          fontSize: 12,
                          color: _purple,
                        ),
                      ),
                    ),
                  TextField(
                    controller: _waSessionCtrl,
                    enabled: _canWrite,
                    decoration: _inputDecoration('Wasender sessionId'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _waReceptorCtrl,
                    enabled: _canWrite,
                    decoration: _inputDecoration(
                      'Dígitos del receptor (opcional)',
                    ),
                  ),
                  if (_waStatus != null) ...[
                    const SizedBox(height: 8),
                    Text(
                      _waStatus!,
                      style: GoogleFonts.poppins(fontSize: 12, color: _muted),
                    ),
                  ],
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      FilledButton(
                        onPressed: !_canWrite ||
                                _waSaving ||
                                _waSessionCtrl.text.trim().isEmpty
                            ? null
                            : _saveWa,
                        style: FilledButton.styleFrom(
                          backgroundColor: _purple,
                          foregroundColor: Colors.white,
                        ),
                        child: Text(_waSaving ? 'Guardando…' : 'Guardar asociación'),
                      ),
                      OutlinedButton(
                        onPressed: !_canWrite || _waSaving ? null : _clearWa,
                        child: const Text('Quitar'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          _section(
            title: 'Vista previa (demo web)',
            subtitle:
                'Simulación de la burbuja de bienvenida. No es un mensaje de WhatsApp enviado.',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: const Color(0xFF0B141A),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              '${_shopName.isEmpty ? 'Negocio' : _shopName} · demo web',
                              style: GoogleFonts.poppins(
                                fontSize: 11,
                                color: const Color(0xFF94A3B8),
                              ),
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: const Color(0xFF1E293B),
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              'no WhatsApp',
                              style: GoogleFonts.poppins(
                                fontSize: 10,
                                color: const Color(0xFFCBD5E1),
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 12,
                          vertical: 10,
                        ),
                        decoration: const BoxDecoration(
                          color: Color(0xFF202C33),
                          borderRadius: BorderRadius.only(
                            topLeft: Radius.circular(4),
                            topRight: Radius.circular(16),
                            bottomLeft: Radius.circular(16),
                            bottomRight: Radius.circular(16),
                          ),
                        ),
                        child: Text(
                          _previewWelcome,
                          style: GoogleFonts.poppins(
                            fontSize: 13,
                            color: Colors.white,
                            height: 1.35,
                          ),
                        ),
                      ),
                      if (spaMode) ...[
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: [
                            for (final key in _components)
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 8,
                                  vertical: 4,
                                ),
                                decoration: BoxDecoration(
                                  color: const Color(0xFF064E3B),
                                  borderRadius: BorderRadius.circular(999),
                                  border: Border.all(
                                    color: const Color(0xFF047857),
                                  ),
                                ),
                                child: Text(
                                  _componentMeta
                                          .where((m) => m.key == key)
                                          .map((m) => m.label)
                                          .firstOrNull ??
                                      key,
                                  style: GoogleFonts.poppins(
                                    fontSize: 11,
                                    color: const Color(0xFFD1FAE5),
                                  ),
                                ),
                              ),
                          ],
                        ),
                      ] else
                        Padding(
                          padding: const EdgeInsets.only(top: 10),
                          child: Text(
                            'Modo restaurante: sin cambios al flujo actual.',
                            style: GoogleFonts.poppins(
                              fontSize: 12,
                              color: const Color(0xFF94A3B8),
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
                if (spaMode && (_shopSlug ?? '').trim().isNotEmpty) ...[
                  const SizedBox(height: 12),
                  TextButton(
                    onPressed: _openWebDemo,
                    child: Text(
                      'Abrir demo web del bot',
                      style: GoogleFonts.poppins(
                        fontWeight: FontWeight.w600,
                        color: _purple,
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(
              _error!,
              style: GoogleFonts.poppins(
                fontSize: 13,
                color: const Color(0xFFB91C1C),
              ),
            ),
          ],
          if (_status != null) ...[
            const SizedBox(height: 12),
            Text(
              _status!,
              style: GoogleFonts.poppins(
                fontSize: 13,
                color: const Color(0xFF047857),
              ),
            ),
          ],
          const SizedBox(height: 16),
          Row(
            children: [
              FilledButton(
                onPressed: !_canWrite || _saving ? null : _save,
                style: FilledButton.styleFrom(
                  backgroundColor: _purple,
                  foregroundColor: Colors.white,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 20,
                    vertical: 14,
                  ),
                ),
                child: Text(
                  _saving ? 'Guardando…' : 'Guardar bot',
                  style: GoogleFonts.poppins(fontWeight: FontWeight.w700),
                ),
              ),
              if (!_canWrite) ...[
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    'Solo el administrador puede guardar.',
                    style: GoogleFonts.poppins(fontSize: 12, color: _muted),
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }

  Widget _templateChip({
    required String keyName,
    required String label,
    required bool selected,
  }) {
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      onSelected: !_canWrite
          ? null
          : (_) => setState(() => _template = keyName),
      selectedColor: const Color(0xFFEDE9FE),
      labelStyle: GoogleFonts.poppins(
        fontWeight: FontWeight.w600,
        color: selected ? _purple : _ink,
      ),
      side: BorderSide(color: selected ? _purple : _line),
      backgroundColor: Colors.white,
    );
  }

  Widget _section({
    required String title,
    required String subtitle,
    required Widget child,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: _line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: GoogleFonts.poppins(
              fontSize: 16,
              fontWeight: FontWeight.w700,
              color: _ink,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            subtitle,
            style: GoogleFonts.poppins(
              fontSize: 12,
              color: _muted,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 12),
          child,
        ],
      ),
    );
  }

  Widget _notice({
    required Color color,
    required Color bg,
    required String title,
    required String body,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.25)),
      ),
      child: RichText(
        text: TextSpan(
          style: GoogleFonts.poppins(fontSize: 13, color: color, height: 1.4),
          children: [
            TextSpan(
              text: '$title. ',
              style: const TextStyle(fontWeight: FontWeight.w700),
            ),
            TextSpan(text: body),
          ],
        ),
      ),
    );
  }

  InputDecoration _inputDecoration(String hint) {
    return InputDecoration(
      hintText: hint,
      filled: true,
      fillColor: const Color(0xFFF9FAFB),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: _line),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: _line),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: _purple, width: 1.4),
      ),
      contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
    );
  }
}
