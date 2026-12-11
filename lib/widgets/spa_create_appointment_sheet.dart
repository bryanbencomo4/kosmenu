import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:intl_phone_field/intl_phone_field.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/models/business_schedule.dart';
import 'package:kosmenu_app/services/spa_appointments_service.dart';
import 'package:kosmenu_app/utils/phone_national_normalize.dart';
import 'package:kosmenu_app/utils/whatsapp_href.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// Google-Calendar-like quick create for Spa citas (merchant shell).
/// [initialLocalStart] is Caracas wall time (naive local), e.g. from a grid slot.
Future<bool> showSpaCreateAppointmentSheet(
  BuildContext context, {
  DateTime? initialLocalStart,
  int? initialDurationMinutes,
}) async {
  final created = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _SpaCreateAppointmentSheet(
      initialLocalStart: initialLocalStart,
      initialDurationMinutes: initialDurationMinutes,
    ),
  );
  return created == true;
}

class _SpaCreateAppointmentSheet extends StatefulWidget {
  const _SpaCreateAppointmentSheet({
    this.initialLocalStart,
    this.initialDurationMinutes,
  });

  final DateTime? initialLocalStart;
  final int? initialDurationMinutes;

  @override
  State<_SpaCreateAppointmentSheet> createState() =>
      _SpaCreateAppointmentSheetState();
}

class _SpaCreateAppointmentSheetState extends State<_SpaCreateAppointmentSheet> {
  static const _ink = Color(0xFF11183C);
  static const _muted = Color(0xFF6B6F92);
  static const _purple = Color(0xFF6D28D9);
  static const _line = Color(0xFFE5E7EB);
  static const _presets = <(int, String)>[
    (15, '15 min'),
    (30, '30 min'),
    (60, '1 h'),
    (120, '2 h'),
    (1440, '1 día'),
  ];

  final _serviceCtrl = TextEditingController();
  final _serviceFocus = FocusNode();
  final _customerCtrl = TextEditingController();
  final _phoneCtrl = TextEditingController();
  final _emailCtrl = TextEditingController();
  final _notesCtrl = TextEditingController();

  late DateTime _localStart;
  late int _durationMin;
  /// Immediate WA: auto (Wasender), manual (open WA), none.
  String _customerNotifyMode = 'auto';
  bool _notifyCustomerReminders = true;
  bool _notifyOwner = true;
  String _phoneCountryIso = 'VE';
  String _phoneDialDigits = '58';
  /// Default: a single gentle reminder 30 minutes before (admin can add more).
  final Set<int> _customerOffsets = {30};
  final Set<int> _ownerOffsets = {30};
  bool _saving = false;
  bool _loadingSchedule = true;
  bool _loadingServices = true;
  bool _showServiceSuggestions = false;
  String? _error;
  BusinessSchedule _schedule = BusinessSchedule.empty();
  List<_SpaServiceOption> _services = const [];
  String? _selectedServiceProductId;

  static String _fold(String value) {
    return value
        .toLowerCase()
        .replaceAll('á', 'a')
        .replaceAll('é', 'e')
        .replaceAll('í', 'i')
        .replaceAll('ó', 'o')
        .replaceAll('ú', 'u')
        .replaceAll('ü', 'u')
        .replaceAll('ñ', 'n')
        .trim();
  }

  List<_SpaServiceOption> _filteredServices(String query) {
    final q = _fold(query);
    if (q.isEmpty) return _services.take(40).toList(growable: false);
    return _services
        .where((s) => _fold(s.name).contains(q))
        .take(40)
        .toList(growable: false);
  }

  int? _durationFromOpciones(Map<String, dynamic>? opciones) {
    if (opciones == null) return null;
    final candidates = <dynamic>[
      opciones['duration_minutes'],
      opciones['durationMinutes'],
      opciones['duracion_minutos'],
      opciones['duracion'],
      if (opciones['cita'] is Map)
        (opciones['cita'] as Map)['duration_minutes'],
      if (opciones['appointment'] is Map)
        (opciones['appointment'] as Map)['duration_minutes'],
    ];
    for (final c in candidates) {
      final n = c is num ? c.toInt() : int.tryParse('$c');
      if (n != null && n >= 15 && n <= 480) return n;
    }
    return null;
  }

  void _applyService(_SpaServiceOption service) {
    _serviceCtrl.value = TextEditingValue(
      text: service.name,
      selection: TextSelection.collapsed(offset: service.name.length),
    );
    final duration = service.durationMinutes;
    setState(() {
      _selectedServiceProductId = service.id;
      _showServiceSuggestions = false;
      if (duration != null) {
        _durationMin = duration;
        if (!_fitsOpenHours(_localStart)) {
          _localStart = _nextValidStart(_localStart) ?? _localStart;
        }
      }
    });
    _serviceFocus.unfocus();
  }

  void _openServiceSuggestions() {
    setState(() => _showServiceSuggestions = true);
    if (!_serviceFocus.hasFocus) {
      _serviceFocus.requestFocus();
    }
  }

  String get _customerPhoneE164 {
    final national = normalizeNationalPhoneDigits(
      _phoneCtrl.text,
      iso: _phoneCountryIso,
    );
    if (national.isEmpty) return '';
    return nationalToE164(
      nationalDigits: national,
      dialCodeDigits: _phoneDialDigits,
      iso: _phoneCountryIso,
    );
  }

  @override
  void initState() {
    super.initState();
    final seed = widget.initialLocalStart;
    _localStart = seed == null
        ? BusinessSchedule.caracasNow()
        : DateTime(
            seed.year,
            seed.month,
            seed.day,
            seed.hour,
            seed.minute,
          );
    _durationMin = widget.initialDurationMinutes ?? 60;
    _loadSchedule();
    _loadServices();
    _serviceCtrl.addListener(_onServiceTextChanged);
    _serviceFocus.addListener(_onServiceFocusChanged);
  }

  void _onServiceFocusChanged() {
    if (_serviceFocus.hasFocus) {
      setState(() => _showServiceSuggestions = true);
    }
  }

  void _onServiceTextChanged() {
    final typed = _serviceCtrl.text.trim();
    var clearSelected = false;
    if (_selectedServiceProductId != null) {
      _SpaServiceOption? selected;
      for (final s in _services) {
        if (s.id == _selectedServiceProductId) {
          selected = s;
          break;
        }
      }
      if (selected == null || selected.name != typed) {
        clearSelected = true;
      }
    }
    setState(() {
      if (clearSelected) _selectedServiceProductId = null;
      if (_serviceFocus.hasFocus) {
        _showServiceSuggestions = true;
      }
    });
  }

  @override
  void dispose() {
    _serviceCtrl.removeListener(_onServiceTextChanged);
    _serviceFocus.removeListener(_onServiceFocusChanged);
    _serviceCtrl.dispose();
    _serviceFocus.dispose();
    _customerCtrl.dispose();
    _phoneCtrl.dispose();
    _emailCtrl.dispose();
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadServices() async {
    try {
      final id = SupabaseConfig.currentComercioId.trim();
      if (id.isEmpty) {
        setState(() => _loadingServices = false);
        return;
      }
      final rows = await Supabase.instance.client
          .from('productos')
          .select('id,nombre,disponible,opciones_menu,orden')
          .eq('comercio_id', id)
          .eq('disponible', true)
          .order('orden', ascending: true)
          .order('nombre', ascending: true)
          .limit(200);
      if (!mounted) return;
      final list = <_SpaServiceOption>[];
      for (final raw in rows as List) {
        if (raw is! Map) continue;
        final map = Map<String, dynamic>.from(raw);
        final name = (map['nombre'] ?? '').toString().trim();
        final pid = (map['id'] ?? '').toString().trim();
        if (name.isEmpty || pid.isEmpty) continue;
        final opciones = map['opciones_menu'] is Map
            ? Map<String, dynamic>.from(map['opciones_menu'] as Map)
            : null;
        list.add(
          _SpaServiceOption(
            id: pid,
            name: name,
            durationMinutes: _durationFromOpciones(opciones) ??
                _durationFromServiceName(name),
          ),
        );
      }
      setState(() {
        _services = list;
        _loadingServices = false;
        if (_serviceFocus.hasFocus || _showServiceSuggestions) {
          _showServiceSuggestions = true;
        }
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loadingServices = false);
    }
  }

  int? _durationFromServiceName(String name) {
    final m = RegExp(
      r'(\d{1,3})\s*(?:min|mins|minuto|minutos)\b',
      caseSensitive: false,
    ).firstMatch(name);
    if (m == null) return null;
    final n = int.tryParse(m.group(1)!);
    if (n == null || n < 15 || n > 480) return null;
    return n;
  }

  Future<void> _loadSchedule() async {
    try {
      final id = SupabaseConfig.currentComercioId.trim();
      if (id.isEmpty) {
        setState(() => _loadingSchedule = false);
        return;
      }
      final row = await Supabase.instance.client
          .from('comercios')
          .select('horarios')
          .eq('id', id)
          .maybeSingle();
      if (!mounted) return;
      final schedule = BusinessSchedule.fromJson(row?['horarios']);
      setState(() {
        _schedule = schedule;
        _loadingSchedule = false;
        // Keep grid-tapped slot when valid; otherwise snap to next open slot.
        if (!_fitsOpenHours(_localStart)) {
          final preferred = widget.initialLocalStart ?? _localStart;
          _localStart = _nextValidStart(preferred) ??
              _nextValidStart(BusinessSchedule.caracasNow()) ??
              _localStart;
          if (widget.initialLocalStart != null &&
              !_fitsOpenHours(widget.initialLocalStart!)) {
            _error =
                'Ese hueco está fuera del horario de atención; ajustamos al próximo disponible.';
          }
        }
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => _loadingSchedule = false);
    }
  }

  BusinessDaySchedule _dayOf(DateTime day) {
    return _schedule.days[BusinessSchedule.weekdayKey(day)] ??
        const BusinessDaySchedule(open: false);
  }

  bool _isOpenDay(DateTime day) {
    if (!_schedule.isConfigured) return true;
    final d = _dayOf(day);
    return d.open && d.ranges.isNotEmpty;
  }

  /// Start times inside open ranges that fit [_durationMin].
  List<DateTime> _slotsForDay(DateTime day) {
    if (!_schedule.isConfigured) {
      return [
        for (var h = 8; h <= 19; h++)
          for (final m in [0, 30])
            DateTime(day.year, day.month, day.day, h, m),
      ];
    }
    final d = _dayOf(day);
    if (!d.open) return const [];
    final out = <DateTime>[];
    for (final range in d.ranges) {
      for (var mins = range.startMinutes;
          mins + _durationMin <= range.endMinutes;
          mins += 15) {
        out.add(
          DateTime(day.year, day.month, day.day, mins ~/ 60, mins % 60),
        );
      }
    }
    return out;
  }

  DateTime? _nextValidStart(DateTime from) {
    var probe = DateTime(from.year, from.month, from.day);
    for (var i = 0; i < 21; i++) {
      final day = probe.add(Duration(days: i));
      final slots = _slotsForDay(day);
      for (final slot in slots) {
        if (!slot.isBefore(from)) return slot;
      }
    }
    return null;
  }

  bool _fitsOpenHours(DateTime start) {
    if (!_schedule.isConfigured) return true;
    final d = _dayOf(start);
    if (!d.open) return false;
    final startM = start.hour * 60 + start.minute;
    final endM = startM + _durationMin;
    for (final range in d.ranges) {
      if (startM >= range.startMinutes && endM <= range.endMinutes) {
        return true;
      }
    }
    return false;
  }

  String _caracasLocalToUtcIso(DateTime local) {
    final utc = DateTime.utc(
      local.year,
      local.month,
      local.day,
      local.hour + 4,
      local.minute,
    );
    return utc.toIso8601String();
  }

  String _fmtRange() {
    const months = [
      'ene', 'feb', 'mar', 'abr', 'may', 'jun',
      'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
    ];
    const weekdays = [
      'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo',
    ];
    final end = _localStart.add(Duration(minutes: _durationMin));
    final startLabel =
        '${_localStart.hour.toString().padLeft(2, '0')}:${_localStart.minute.toString().padLeft(2, '0')}';
    final endLabel =
        '${end.hour.toString().padLeft(2, '0')}:${end.minute.toString().padLeft(2, '0')}';
    return '${weekdays[_localStart.weekday - 1]}, ${_localStart.day} ${months[_localStart.month - 1]} · $startLabel – $endLabel';
  }

  Future<void> _pickDate() async {
    final now = BusinessSchedule.caracasNow();
    var initial = _localStart;
    if (!_isOpenDay(initial)) {
      initial = _nextValidStart(now) ?? initial;
    }
    final picked = await showDatePicker(
      context: context,
      initialDate: initial,
      firstDate: DateTime(now.year, now.month, now.day),
      lastDate: DateTime(now.year + 2),
      helpText: 'Fecha (Venezuela)',
      selectableDayPredicate: (day) => _isOpenDay(day),
      builder: (context, child) {
        return Theme(
          data: Theme.of(context).copyWith(
            colorScheme: Theme.of(context).colorScheme.copyWith(
                  primary: _purple,
                  onPrimary: Colors.white,
                  surface: const Color(0xFFF8F7FC),
                ),
          ),
          child: child ?? const SizedBox.shrink(),
        );
      },
    );
    if (picked == null || !mounted) return;
    final slots = _slotsForDay(picked);
    DateTime? keep;
    for (final s in slots) {
      if (s.hour == _localStart.hour && s.minute == _localStart.minute) {
        keep = s;
        break;
      }
    }
    setState(() {
      _localStart = keep ??
          (slots.isNotEmpty
              ? slots.first
              : DateTime(picked.year, picked.month, picked.day, 9));
      _error = slots.isEmpty
          ? 'Ese día no tiene horario de atención configurado.'
          : null;
    });
  }

  Future<void> _pickTimeSlot() async {
    final slots = _slotsForDay(_localStart);
    if (slots.isEmpty) {
      setState(
        () => _error =
            'No hay horarios disponibles ese día. Elige otro día de atención.',
      );
      return;
    }
    final selected = await showModalBottomSheet<DateTime>(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(18)),
      ),
      builder: (ctx) {
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
                child: Text(
                  'Hora dentro del horario de atención',
                  style: GoogleFonts.poppins(
                    fontWeight: FontWeight.w700,
                    fontSize: 15,
                    color: _ink,
                  ),
                ),
              ),
              SizedBox(
                height: (slots.length * 56.0).clamp(120.0, 360.0),
                child: ListView.builder(
                  itemCount: slots.length,
                  itemBuilder: (context, i) {
                    final slot = slots[i];
                    final label =
                        '${slot.hour.toString().padLeft(2, '0')}:${slot.minute.toString().padLeft(2, '0')}';
                    final selectedSlot = slot.hour == _localStart.hour &&
                        slot.minute == _localStart.minute;
                    return ListTile(
                      title: Text(
                        label,
                        style: GoogleFonts.poppins(
                          fontWeight: FontWeight.w600,
                          color: selectedSlot ? _purple : _ink,
                        ),
                      ),
                      trailing: selectedSlot
                          ? const Icon(Icons.check_rounded, color: _purple)
                          : null,
                      onTap: () => Navigator.pop(ctx, slot),
                    );
                  },
                ),
              ),
            ],
          ),
        );
      },
    );
    if (selected == null || !mounted) return;
    setState(() {
      _localStart = selected;
      _error = null;
    });
  }

  Future<void> _save() async {
    final service = _serviceCtrl.text.trim();
    final customer = _customerCtrl.text.trim();
    final phoneE164 = _customerPhoneE164;
    final email = _emailCtrl.text.trim();
    final wantsImmediate =
        _customerNotifyMode == 'auto' || _customerNotifyMode == 'manual';
    if (service.isEmpty || customer.isEmpty) {
      setState(() => _error = 'Indica el servicio y el nombre del cliente.');
      return;
    }
    if (wantsImmediate && phoneE164.isEmpty) {
      setState(
        () => _error =
            'Para notificar al cliente indica un teléfono WhatsApp válido.',
      );
      return;
    }
    if (phoneE164.isNotEmpty) {
      final msg = phoneValidationMessage(
        nationalDigits: _phoneCtrl.text,
        iso: _phoneCountryIso,
      );
      if (msg != null) {
        setState(() => _error = msg);
        return;
      }
    }
    if (_notifyCustomerReminders && phoneE164.isEmpty && email.isEmpty) {
      setState(
        () => _error =
            'Para recordatorios agrega WhatsApp o correo del cliente.',
      );
      return;
    }
    if (_notifyCustomerReminders && _customerOffsets.isEmpty) {
      setState(() => _error = 'Elige al menos un recordatorio para el cliente.');
      return;
    }
    if (_notifyOwner && _ownerOffsets.isEmpty) {
      setState(() => _error = 'Elige al menos un recordatorio para el spa.');
      return;
    }
    if (!_fitsOpenHours(_localStart)) {
      setState(
        () => _error =
            'La cita debe caer dentro del horario de atención del negocio.',
      );
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final comercioId = SupabaseConfig.currentComercioId.trim();
      final result = await SpaAppointmentsService.create(
        comercioId: comercioId,
        serviceName: service,
        preferredStartAt: _caracasLocalToUtcIso(_localStart),
        durationMinutes: _durationMin,
        serviceProductId: _selectedServiceProductId,
        customerName: customer,
        customerPhone: phoneE164.isEmpty ? null : phoneE164,
        customerEmail: email.isEmpty ? null : email,
        customerNotes: _notesCtrl.text.trim().isEmpty
            ? null
            : _notesCtrl.text.trim(),
        customerNotifyMode: _customerNotifyMode,
        notifyCustomer: _notifyCustomerReminders,
        notifyOwner: _notifyOwner,
        customerOffsetsMinutes: _customerOffsets.toList()
          ..sort((a, b) => b.compareTo(a)),
        ownerOffsetsMinutes: _ownerOffsets.toList()
          ..sort((a, b) => b.compareTo(a)),
      );
      if (!mounted) return;

      final notify = result.customerNotify;
      if (notify != null &&
          notify.openWhatsApp &&
          notify.customerPhoneDigits.isNotEmpty) {
        await openWhatsAppChat(
          notify.customerPhoneDigits,
          text: notify.whatsappText,
        );
      }

      if (!mounted) return;
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      final raw = e.toString().replaceFirst('Bad state: ', '');
      setState(() {
        _saving = false;
        _error = switch (raw) {
          'slot_unavailable' => 'Ese horario choca con otra cita confirmada.',
          'customer_contact_required' =>
            'Agrega WhatsApp o correo del cliente.',
          'customer_phone_required' =>
            'Indica el WhatsApp del cliente para notificarlo.',
          'customer_reminder_required' =>
            'Elige cuándo recordar al cliente.',
          'owner_reminder_required' => 'Elige cuándo recordarte a ti.',
          'preferred_in_past' => 'Elige un horario futuro.',
          'missing_fields' => 'Completa servicio, cliente y horario.',
          _ => raw.contains('No se pudo contactar la API de citas')
              ? raw
              : raw.contains('Failed to fetch') || raw.contains('ClientException')
                  ? 'No se pudo contactar la API de citas (CORS/red). Reintenta en unos segundos.'
                  : raw,
        };
      });
    }
  }

  Widget _iconRow({
    required IconData icon,
    required Widget child,
  }) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 40,
            child: Icon(icon, color: _muted, size: 22),
          ),
          Expanded(child: child),
        ],
      ),
    );
  }

  Widget _offsetChips({
    required Set<int> selected,
    required ValueChanged<int> onToggle,
  }) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        for (final (mins, label) in _presets)
          FilterChip(
            selected: selected.contains(mins),
            label: Text(
              label,
              style: GoogleFonts.poppins(
                fontWeight: FontWeight.w600,
                fontSize: 12.5,
              ),
            ),
            selectedColor: const Color(0xFFEDE9FE),
            checkmarkColor: _purple,
            labelStyle: TextStyle(
              color: selected.contains(mins) ? _purple : _ink,
            ),
            side: BorderSide(
              color: selected.contains(mins) ? _purple : _line,
            ),
            onSelected: (_) => onToggle(mins),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: bottom),
      child: DraggableScrollableSheet(
        initialChildSize: 0.92,
        minChildSize: 0.55,
        maxChildSize: 0.98,
        expand: false,
        builder: (ctx, scroll) {
          return Material(
            color: Colors.white,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
            child: Column(
              children: [
                const SizedBox(height: 10),
                Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: _line,
                    borderRadius: BorderRadius.circular(999),
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(8, 4, 8, 0),
                  child: Row(
                    children: [
                      IconButton(
                        onPressed: () => Navigator.of(context).pop(false),
                        icon: const Icon(Icons.close_rounded),
                        color: _muted,
                      ),
                      Expanded(
                        child: Text(
                          'Nueva cita',
                          textAlign: TextAlign.center,
                          style: GoogleFonts.poppins(
                            fontWeight: FontWeight.w700,
                            fontSize: 16,
                            color: _ink,
                          ),
                        ),
                      ),
                      TextButton(
                        onPressed: _saving ? null : _save,
                        style: TextButton.styleFrom(
                          backgroundColor: const Color(0xFFC2E7FF),
                          foregroundColor: const Color(0xFF041E49),
                          padding: const EdgeInsets.symmetric(
                            horizontal: 18,
                            vertical: 10,
                          ),
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(999),
                          ),
                        ),
                        child: _saving
                            ? const SizedBox(
                                width: 18,
                                height: 18,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : Text(
                                'Guardar',
                                style: GoogleFonts.poppins(
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1, color: _line),
                Expanded(
                  child: ListView(
                    controller: scroll,
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 28),
                    children: [
                      TextField(
                        controller: _serviceCtrl,
                        focusNode: _serviceFocus,
                        style: GoogleFonts.poppins(
                          fontSize: 22,
                          fontWeight: FontWeight.w500,
                          color: _ink,
                        ),
                        textCapitalization: TextCapitalization.sentences,
                        onTap: _openServiceSuggestions,
                        decoration: InputDecoration(
                          hintText: _loadingServices
                              ? 'Cargando servicios…'
                              : _services.isEmpty
                                  ? 'Escribe el servicio'
                                  : 'Buscar o escribir servicio',
                          hintStyle: GoogleFonts.poppins(
                            fontSize: 20,
                            color: _muted,
                          ),
                          border: InputBorder.none,
                          suffixIcon: (_loadingServices || _services.isEmpty)
                              ? (_loadingServices
                                  ? const Padding(
                                      padding: EdgeInsets.all(12),
                                      child: SizedBox(
                                        width: 18,
                                        height: 18,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                        ),
                                      ),
                                    )
                                  : null)
                              : Tooltip(
                                  message: _showServiceSuggestions
                                      ? 'Ocultar servicios'
                                      : 'Ver servicios',
                                  child: GestureDetector(
                                    behavior: HitTestBehavior.opaque,
                                    onTap: () {
                                      if (_showServiceSuggestions) {
                                        setState(
                                          () =>
                                              _showServiceSuggestions = false,
                                        );
                                        _serviceFocus.unfocus();
                                      } else {
                                        _openServiceSuggestions();
                                      }
                                    },
                                    child: Padding(
                                      padding: const EdgeInsets.all(8),
                                      child: CircleAvatar(
                                        radius: 14,
                                        backgroundColor:
                                            const Color(0xFFF1F0F5),
                                        child: Icon(
                                          _showServiceSuggestions
                                              ? Icons.arrow_drop_up_rounded
                                              : Icons.arrow_drop_down_rounded,
                                          color: _muted,
                                        ),
                                      ),
                                    ),
                                  ),
                                ),
                        ),
                      ),
                      if (_showServiceSuggestions) ...[
                        const SizedBox(height: 4),
                        Container(
                          constraints: const BoxConstraints(maxHeight: 220),
                          decoration: BoxDecoration(
                            color: const Color(0xFFF8F7FC),
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: _line),
                          ),
                          clipBehavior: Clip.antiAlias,
                          child: Builder(
                            builder: (context) {
                              if (_loadingServices) {
                                return Padding(
                                  padding: const EdgeInsets.all(14),
                                  child: Text(
                                    'Cargando servicios…',
                                    style: GoogleFonts.poppins(
                                      fontSize: 13,
                                      color: _muted,
                                    ),
                                  ),
                                );
                              }
                              if (_services.isEmpty) {
                                return Padding(
                                  padding: const EdgeInsets.all(14),
                                  child: Text(
                                    'No hay servicios en el catálogo. Puedes escribir uno nuevo.',
                                    style: GoogleFonts.poppins(
                                      fontSize: 13,
                                      color: _muted,
                                    ),
                                  ),
                                );
                              }
                              final list =
                                  _filteredServices(_serviceCtrl.text);
                              if (list.isEmpty) {
                                return Padding(
                                  padding: const EdgeInsets.all(14),
                                  child: Text(
                                    'Sin coincidencias. Puedes dejar el nombre escrito.',
                                    style: GoogleFonts.poppins(
                                      fontSize: 13,
                                      color: _muted,
                                    ),
                                  ),
                                );
                              }
                              return ListView.separated(
                                padding: const EdgeInsets.symmetric(
                                  vertical: 4,
                                ),
                                shrinkWrap: true,
                                physics: const ClampingScrollPhysics(),
                                itemCount: list.length,
                                separatorBuilder: (context, index) =>
                                    const Divider(height: 1, color: _line),
                                itemBuilder: (context, index) {
                                  final option = list[index];
                                  final dur = option.durationMinutes;
                                  final selected =
                                      option.id == _selectedServiceProductId;
                                  return ListTile(
                                    dense: true,
                                    selected: selected,
                                    selectedTileColor: const Color(0xFFEDE9FE),
                                    title: Text(
                                      option.name,
                                      style: GoogleFonts.poppins(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 14,
                                        color: _ink,
                                      ),
                                    ),
                                    subtitle: dur == null
                                        ? null
                                        : Text(
                                            '$dur min',
                                            style: GoogleFonts.poppins(
                                              fontSize: 12,
                                              color: _muted,
                                            ),
                                          ),
                                    trailing: selected
                                        ? const Icon(
                                            Icons.check_rounded,
                                            color: _purple,
                                            size: 20,
                                          )
                                        : null,
                                    onTap: () => _applyService(option),
                                  );
                                },
                              );
                            },
                          ),
                        ),
                      ],
                      if (!_loadingServices && _services.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 4, bottom: 4),
                          child: Text(
                            'Elige un servicio del catálogo o escribe uno nuevo',
                            style: GoogleFonts.poppins(
                              fontSize: 11.5,
                              color: _muted,
                            ),
                          ),
                        )
                      else
                        const SizedBox(height: 4),
                      _iconRow(
                        icon: Icons.schedule_rounded,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (_loadingSchedule)
                              Text(
                                'Cargando horario de atención…',
                                style: GoogleFonts.poppins(
                                  fontSize: 13,
                                  color: _muted,
                                ),
                              )
                            else ...[
                              InkWell(
                                onTap: () async {
                                  await _pickDate();
                                  if (mounted) await _pickTimeSlot();
                                },
                                child: Text(
                                  _fmtRange(),
                                  style: GoogleFonts.poppins(
                                    fontWeight: FontWeight.w600,
                                    fontSize: 14.5,
                                    color: _ink,
                                  ),
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                _schedule.isConfigured
                                    ? 'Solo días y horas del horario de atención · Venezuela'
                                    : 'Zona horaria: Venezuela (sin horario configurado)',
                                style: GoogleFonts.poppins(
                                  fontSize: 12,
                                  color: _muted,
                                ),
                              ),
                              const SizedBox(height: 8),
                              Wrap(
                                spacing: 8,
                                children: [
                                  TextButton.icon(
                                    onPressed: _pickDate,
                                    icon: const Icon(Icons.calendar_today_rounded, size: 16),
                                    label: Text(
                                      'Fecha',
                                      style: GoogleFonts.poppins(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12.5,
                                      ),
                                    ),
                                  ),
                                  TextButton.icon(
                                    onPressed: _pickTimeSlot,
                                    icon: const Icon(Icons.schedule_rounded, size: 16),
                                    label: Text(
                                      'Hora',
                                      style: GoogleFonts.poppins(
                                        fontWeight: FontWeight.w600,
                                        fontSize: 12.5,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                            const SizedBox(height: 8),
                            Wrap(
                              spacing: 8,
                              children: [
                                for (final d in [30, 45, 60, 90])
                                  ChoiceChip(
                                    label: Text('$d min'),
                                    selected: _durationMin == d,
                                    onSelected: (_) => setState(() {
                                      _durationMin = d;
                                      if (!_fitsOpenHours(_localStart)) {
                                        _localStart =
                                            _nextValidStart(_localStart) ??
                                                _localStart;
                                      }
                                    }),
                                    selectedColor: const Color(0xFFEDE9FE),
                                    labelStyle: GoogleFonts.poppins(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 12,
                                      color: _durationMin == d
                                          ? _purple
                                          : _ink,
                                    ),
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      _iconRow(
                        icon: Icons.person_outline_rounded,
                        child: TextField(
                          controller: _customerCtrl,
                          decoration: InputDecoration(
                            hintText: 'Nombre del cliente',
                            hintStyle: GoogleFonts.poppins(color: _muted),
                            border: InputBorder.none,
                            isDense: true,
                          ),
                          style: GoogleFonts.poppins(
                            fontWeight: FontWeight.w600,
                            color: _ink,
                          ),
                        ),
                      ),
                      _iconRow(
                        icon: Icons.chat_outlined,
                        child: IntlPhoneField(
                          controller: _phoneCtrl,
                          initialCountryCode: _phoneCountryIso,
                          languageCode: 'es',
                          disableLengthCheck: true,
                          invalidNumberMessage:
                              'Número inválido para ese país.',
                          autovalidateMode: AutovalidateMode.onUserInteraction,
                          inputFormatters: <TextInputFormatter>[
                            FilteringTextInputFormatter.digitsOnly,
                            NormalizeNationalPhoneFormatter(
                              iso: _phoneCountryIso,
                            ),
                          ],
                          style: GoogleFonts.poppins(
                            fontWeight: FontWeight.w600,
                            color: _ink,
                          ),
                          dropdownTextStyle: GoogleFonts.poppins(
                            fontWeight: FontWeight.w600,
                            color: _ink,
                          ),
                          decoration: InputDecoration(
                            labelText: 'WhatsApp del cliente',
                            hintText: '4140821633',
                            hintStyle: GoogleFonts.poppins(color: _muted),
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
                              borderSide: const BorderSide(color: _purple),
                            ),
                            isDense: true,
                            contentPadding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 12,
                            ),
                          ),
                          onCountryChanged: (country) {
                            setState(() {
                              _phoneCountryIso = country.code;
                              _phoneDialDigits = country.dialCode;
                              final normalized = normalizeNationalPhoneDigits(
                                _phoneCtrl.text,
                                iso: _phoneCountryIso,
                              );
                              if (normalized != _phoneCtrl.text) {
                                _phoneCtrl.value = TextEditingValue(
                                  text: normalized,
                                  selection: TextSelection.collapsed(
                                    offset: normalized.length,
                                  ),
                                );
                              }
                            });
                          },
                        ),
                      ),
                      _iconRow(
                        icon: Icons.mail_outline_rounded,
                        child: TextField(
                          controller: _emailCtrl,
                          keyboardType: TextInputType.emailAddress,
                          decoration: InputDecoration(
                            hintText: 'Correo del cliente (opcional)',
                            hintStyle: GoogleFonts.poppins(color: _muted),
                            border: InputBorder.none,
                            isDense: true,
                          ),
                          style: GoogleFonts.poppins(color: _ink),
                        ),
                      ),
                      _iconRow(
                        icon: Icons.notes_rounded,
                        child: TextField(
                          controller: _notesCtrl,
                          maxLines: 2,
                          decoration: InputDecoration(
                            hintText: 'Agregar descripción o nota',
                            hintStyle: GoogleFonts.poppins(color: _muted),
                            border: InputBorder.none,
                            isDense: true,
                          ),
                          style: GoogleFonts.poppins(color: _ink),
                        ),
                      ),
                      _iconRow(
                        icon: Icons.campaign_outlined,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Aviso al crear la cita',
                              style: GoogleFonts.poppins(
                                fontWeight: FontWeight.w700,
                                fontSize: 14,
                                color: _ink,
                              ),
                            ),
                            const SizedBox(height: 4),
                            RadioListTile<String>(
                              contentPadding: EdgeInsets.zero,
                              dense: true,
                              value: 'auto',
                              groupValue: _customerNotifyMode,
                              activeColor: _purple,
                              title: Text(
                                'Notificar al cliente automáticamente',
                                style: GoogleFonts.poppins(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 13.5,
                                  color: _ink,
                                ),
                              ),
                              subtitle: Text(
                                'WhatsApp automático; si no se puede, abre el chat listo para enviar',
                                style: GoogleFonts.poppins(
                                  fontSize: 11.5,
                                  color: _muted,
                                ),
                              ),
                              onChanged: (v) => setState(
                                () => _customerNotifyMode = v ?? 'auto',
                              ),
                            ),
                            RadioListTile<String>(
                              contentPadding: EdgeInsets.zero,
                              dense: true,
                              value: 'manual',
                              groupValue: _customerNotifyMode,
                              activeColor: _purple,
                              title: Text(
                                'Notificar al cliente manualmente',
                                style: GoogleFonts.poppins(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 13.5,
                                  color: _ink,
                                ),
                              ),
                              subtitle: Text(
                                'Abre WhatsApp / WhatsApp Business con el mensaje y el enlace de la cita',
                                style: GoogleFonts.poppins(
                                  fontSize: 11.5,
                                  color: _muted,
                                ),
                              ),
                              onChanged: (v) => setState(
                                () => _customerNotifyMode = v ?? 'manual',
                              ),
                            ),
                            RadioListTile<String>(
                              contentPadding: EdgeInsets.zero,
                              dense: true,
                              value: 'none',
                              groupValue: _customerNotifyMode,
                              activeColor: _purple,
                              title: Text(
                                'No enviar notificación',
                                style: GoogleFonts.poppins(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 13.5,
                                  color: _ink,
                                ),
                              ),
                              onChanged: (v) => setState(
                                () => _customerNotifyMode = v ?? 'none',
                              ),
                            ),
                          ],
                        ),
                      ),
                      _iconRow(
                        icon: Icons.notifications_outlined,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              dense: true,
                              title: Text(
                                'Recordar al cliente',
                                style: GoogleFonts.poppins(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 14,
                                  color: _ink,
                                ),
                              ),
                              value: _notifyCustomerReminders,
                              activeThumbColor: _purple,
                              onChanged: (v) =>
                                  setState(() => _notifyCustomerReminders = v),
                            ),
                            if (_notifyCustomerReminders) ...[
                              Text(
                                'Avisar antes',
                                style: GoogleFonts.poppins(
                                  fontSize: 12,
                                  color: _muted,
                                ),
                              ),
                              const SizedBox(height: 6),
                              _offsetChips(
                                selected: _customerOffsets,
                                onToggle: (m) => setState(() {
                                  if (_customerOffsets.contains(m)) {
                                    _customerOffsets.remove(m);
                                  } else {
                                    _customerOffsets.add(m);
                                  }
                                }),
                              ),
                            ],
                            const SizedBox(height: 8),
                            SwitchListTile.adaptive(
                              contentPadding: EdgeInsets.zero,
                              dense: true,
                              title: Text(
                                'Recordarme a mí (spa)',
                                style: GoogleFonts.poppins(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 14,
                                  color: _ink,
                                ),
                              ),
                              value: _notifyOwner,
                              activeThumbColor: _purple,
                              onChanged: (v) =>
                                  setState(() => _notifyOwner = v),
                            ),
                            if (_notifyOwner) ...[
                              Text(
                                'Avisar antes',
                                style: GoogleFonts.poppins(
                                  fontSize: 12,
                                  color: _muted,
                                ),
                              ),
                              const SizedBox(height: 6),
                              _offsetChips(
                                selected: _ownerOffsets,
                                onToggle: (m) => setState(() {
                                  if (_ownerOffsets.contains(m)) {
                                    _ownerOffsets.remove(m);
                                  } else {
                                    _ownerOffsets.add(m);
                                  }
                                }),
                              ),
                            ],
                            const SizedBox(height: 8),
                            Text(
                              'El mensaje incluye un enlace para que cliente y negocio vean la cita. WhatsApp y WhatsApp Business abren igual en iPhone y Android.',
                              style: GoogleFonts.poppins(
                                fontSize: 11.5,
                                height: 1.35,
                                color: _muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (_error != null) ...[
                        const SizedBox(height: 12),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: const Color(0xFFFEF2F2),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: const Color(0xFFFECACA)),
                          ),
                          child: Text(
                            _error!,
                            style: GoogleFonts.poppins(
                              color: const Color(0xFF991B1B),
                              fontSize: 13,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          );
        },
      ),
    );
  }
}

class _SpaServiceOption {
  const _SpaServiceOption({
    required this.id,
    required this.name,
    this.durationMinutes,
  });

  final String id;
  final String name;
  final int? durationMinutes;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is _SpaServiceOption &&
          id == other.id &&
          name == other.name;

  @override
  int get hashCode => Object.hash(id, name);
}
