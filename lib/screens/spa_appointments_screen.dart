import 'dart:async';

import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/models/business_schedule.dart';
import 'package:kosmenu_app/services/spa_appointments_service.dart';
import 'package:kosmenu_app/widgets/spa_create_appointment_sheet.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

enum _CalendarMode { day, week, month }

class SpaAppointmentsScreen extends StatefulWidget {
  const SpaAppointmentsScreen({super.key});

  @override
  State<SpaAppointmentsScreen> createState() => _SpaAppointmentsScreenState();
}

class _SpaAppointmentsScreenState extends State<SpaAppointmentsScreen> {
  // Mockup palette (matches merchant shell purple + semantic status colors).
  static const _bg = Color(0xFFF8F7FC);
  static const _card = Color(0xFFFFFFFF);
  static const _ink = Color(0xFF11183C);
  static const _muted = Color(0xFF6B6F92);
  static const _purple = Color(0xFF6D28D9);
  static const _green = Color(0xFF16A34A);
  static const _orange = Color(0xFFF97316);
  static const _line = Color(0xFFE5E7EB);
  static const _closedCell = Color(0xFFEEF0F4);
  static const _closedCellBorder = Color(0xFFE2E5EB);
  static const _hourHDesktop = 72.0;
  static const _hourHMobile = 56.0;
  static const _timeGutterDesktop = 64.0;
  static const _timeGutterMobile = 46.0;
  static const _hours = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  static const _detailWideBreakpoint = 980.0;
  static const _mobileBreakpoint = 720.0;

  bool _loading = true;
  String? _error;
  String? _status;
  List<SpaAppointmentRequest> _appointments = const [];
  List<SpaAppointmentNotification> _notifications = const [];
  BusinessSchedule _schedule = BusinessSchedule.empty();
  _CalendarMode _mode = _CalendarMode.week;
  DateTime _anchor = () {
    final caracas = DateTime.now().toUtc().subtract(const Duration(hours: 4));
    return DateTime(caracas.year, caracas.month, caracas.day);
  }();
  String _statusFilter = 'all';
  String? _selectedId;
  String? _historyOpenId;
  String? _proposeForId;
  DateTime? _proposeLocal;
  final _noteController = TextEditingController();
  final _gridVScroll = ScrollController();
  final _timeVScroll = ScrollController();
  final _gridHScroll = ScrollController();
  final _headerHScroll = ScrollController();
  Timer? _nowTimer;
  Timer? _statusClearTimer;
  VoidCallback? _modalBump;
  bool _syncingV = false;
  bool _syncingH = false;
  String? _appliedWeekHScrollKey;
  DateTime _nowCaracas = () {
    final now = DateTime.now().toUtc().subtract(const Duration(hours: 4));
    return DateTime(now.year, now.month, now.day, now.hour, now.minute);
  }();

  @override
  void initState() {
    super.initState();
    _gridVScroll.addListener(_onBodyVScroll);
    _timeVScroll.addListener(_onTimeVScroll);
    _gridHScroll.addListener(_onBodyHScroll);
    _headerHScroll.addListener(_onHeaderHScroll);
    _load();
    _nowTimer = Timer.periodic(const Duration(minutes: 1), (_) {
      if (!mounted) return;
      final now = DateTime.now().toUtc().subtract(const Duration(hours: 4));
      setState(() {
        _nowCaracas =
            DateTime(now.year, now.month, now.day, now.hour, now.minute);
      });
    });
  }

  @override
  void dispose() {
    _nowTimer?.cancel();
    _statusClearTimer?.cancel();
    _gridVScroll.removeListener(_onBodyVScroll);
    _timeVScroll.removeListener(_onTimeVScroll);
    _gridHScroll.removeListener(_onBodyHScroll);
    _headerHScroll.removeListener(_onHeaderHScroll);
    _noteController.dispose();
    _gridVScroll.dispose();
    _timeVScroll.dispose();
    _gridHScroll.dispose();
    _headerHScroll.dispose();
    super.dispose();
  }

  void _flashStatus(String message) {
    _statusClearTimer?.cancel();
    setState(() {
      _status = message;
      _error = null;
    });
    _statusClearTimer = Timer(const Duration(seconds: 4), () {
      if (!mounted) return;
      setState(() => _status = null);
    });
  }

  void _dismissStatus() {
    _statusClearTimer?.cancel();
    if (_status == null) return;
    setState(() => _status = null);
  }

  String _successMessageForAction(String action) {
    return switch (action) {
      'confirm' => 'Cita confirmada. Avisamos al cliente por WhatsApp.',
      'reject' => 'Solicitud rechazada. Avisamos al cliente por WhatsApp.',
      'cancel' => 'Cita cancelada. Avisamos al cliente por WhatsApp.',
      'propose_reschedule' =>
        'Propusiste otro horario. Avisamos al cliente por WhatsApp.',
      _ => 'Cambio guardado.',
    };
  }

  void _mirrorScroll({
    required ScrollController from,
    required ScrollController to,
    required bool syncing,
    required void Function(bool) setSyncing,
  }) {
    if (syncing) return;
    if (!from.hasClients || !to.hasClients) return;
    final max = to.position.maxScrollExtent;
    if (!max.isFinite) return;
    final target = from.offset.clamp(0.0, max);
    if ((to.offset - target).abs() < 0.5) return;
    setSyncing(true);
    try {
      to.jumpTo(target);
    } catch (_) {
      /* ignore detached controllers during rebuild */
    } finally {
      setSyncing(false);
    }
  }

  void _onBodyVScroll() => _mirrorScroll(
        from: _gridVScroll,
        to: _timeVScroll,
        syncing: _syncingV,
        setSyncing: (v) => _syncingV = v,
      );

  void _onTimeVScroll() => _mirrorScroll(
        from: _timeVScroll,
        to: _gridVScroll,
        syncing: _syncingV,
        setSyncing: (v) => _syncingV = v,
      );

  void _onBodyHScroll() => _mirrorScroll(
        from: _gridHScroll,
        to: _headerHScroll,
        syncing: _syncingH,
        setSyncing: (v) => _syncingH = v,
      );

  void _onHeaderHScroll() => _mirrorScroll(
        from: _headerHScroll,
        to: _gridHScroll,
        syncing: _syncingH,
        setSyncing: (v) => _syncingH = v,
      );

  void _invalidateWeekHScrollPin() {
    _appliedWeekHScrollKey = null;
  }

  void _scheduleWeekHScrollToFocus({
    required List<DateTime> days,
    required double colW,
    required bool enabled,
  }) {
    if (!enabled || days.isEmpty || colW <= 0) return;
    final focus = _caracasNow;
    final key =
        '${days.first.year}-${days.first.month}-${days.first.day}|${days.length}|${focus.year}-${focus.month}-${focus.day}|${colW.toStringAsFixed(1)}';
    if (_appliedWeekHScrollKey == key) return;
    _appliedWeekHScrollKey = key;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      _jumpWeekHToFocus(days, colW, attempt: 0);
    });
  }

  void _jumpWeekHToFocus(List<DateTime> days, double colW, {required int attempt}) {
    if (!_gridHScroll.hasClients) {
      if (attempt >= 3) return;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _jumpWeekHToFocus(days, colW, attempt: attempt + 1);
      });
      return;
    }
    final today = _caracasNow;
    var idx = days.indexWhere((d) => _sameDay(d, today));
    if (idx < 0) {
      idx = days.indexWhere((d) => !_isUnavailableDay(d));
      if (idx < 0) idx = 0;
    }
    final max = _gridHScroll.position.maxScrollExtent;
    if (!max.isFinite) return;
    final target = (idx * colW).clamp(0.0, max < 0 ? 0.0 : max);
    _syncingH = true;
    try {
      _gridHScroll.jumpTo(target);
      if (_headerHScroll.hasClients) {
        final hMax = _headerHScroll.position.maxScrollExtent;
        if (hMax.isFinite) {
          _headerHScroll.jumpTo(target.clamp(0.0, hMax < 0 ? 0.0 : hMax));
        }
      }
    } catch (_) {
      /* layout race */
    } finally {
      _syncingH = false;
    }
  }

  DateTime? _utcIsoToCaracasLocal(String iso) {
    final parsed = DateTime.tryParse(iso)?.toUtc();
    if (parsed == null) return null;
    final local = parsed.subtract(const Duration(hours: 4));
    return DateTime(
      local.year,
      local.month,
      local.day,
      local.hour,
      local.minute,
    );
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

  bool _isSameCaracasMinute(DateTime? a, DateTime? b) {
    if (a == null || b == null) return false;
    return a.year == b.year &&
        a.month == b.month &&
        a.day == b.day &&
        a.hour == b.hour &&
        a.minute == b.minute;
  }

  String _fmtLocal(DateTime local) {
    final d =
        '${local.day.toString().padLeft(2, '0')}/${local.month.toString().padLeft(2, '0')}';
    final t =
        '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
    return '$d $t';
  }

  String _wallTime(DateTime local) {
    return '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
  }

  String _fmtDateEs(DateTime local) {
    const months = [
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sep',
      'oct',
      'nov',
      'dic',
    ];
    const weekdays = [
      'lunes',
      'martes',
      'miércoles',
      'jueves',
      'viernes',
      'sábado',
      'domingo',
    ];
    return '${weekdays[local.weekday - 1]} ${local.day} ${months[local.month - 1]} ${local.year}';
  }

  bool _isOpenDay(DateTime day) {
    if (!_schedule.isConfigured) return true;
    final d = _schedule.days[BusinessSchedule.weekdayKey(day)];
    return d != null && d.open && d.ranges.isNotEmpty;
  }

  bool _isPastDay(DateTime day) {
    final now = _caracasNow;
    final today = DateTime(now.year, now.month, now.day);
    final d = DateTime(day.year, day.month, day.day);
    return d.isBefore(today);
  }

  /// Closed for business hours, or already in the past (cannot create).
  bool _isUnavailableDay(DateTime day) {
    return _isPastDay(day) || !_isOpenDay(day);
  }

  String? _unavailableDayLabel(DateTime day) {
    if (_isPastDay(day)) return 'Pasado';
    if (!_isOpenDay(day)) return 'Cerrado';
    return null;
  }

  /// True when this hour can host a new cita (open hours + not in the past).
  bool _isBookableHour(DateTime day, int hour) {
    final now = _caracasNow;
    final dayDate = DateTime(day.year, day.month, day.day);
    final today = DateTime(now.year, now.month, now.day);
    if (dayDate.isBefore(today)) return false;

    final sameDay = dayDate.year == today.year &&
        dayDate.month == today.month &&
        dayDate.day == today.day;
    final nowMinutes = now.hour * 60 + now.minute;

    if (!_schedule.isConfigured) {
      for (var m = 0; m < 60; m += 15) {
        final startM = hour * 60 + m;
        if (!sameDay || startM >= nowMinutes) return true;
      }
      return false;
    }
    if (!_isOpenDay(day)) return false;
    final d = _schedule.days[BusinessSchedule.weekdayKey(day)]!;
    const durationMin = 60;
    for (var m = 0; m < 60; m += 15) {
      final startM = hour * 60 + m;
      if (sameDay && startM < nowMinutes) continue;
      final endM = startM + durationMin;
      for (final range in d.ranges) {
        if (startM >= range.startMinutes && endM <= range.endMinutes) {
          return true;
        }
      }
    }
    return false;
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
    });
    try {
      final inboxFuture = SpaAppointmentsService.list(comercioId);
      final shopFuture = Supabase.instance.client
          .from('comercios')
          .select('horarios')
          .eq('id', comercioId)
          .maybeSingle();
      final inbox = await inboxFuture;
      final shop = await shopFuture;
      if (!mounted) return;
      setState(() {
        _appointments = inbox.appointments;
        _notifications = inbox.notifications;
        _schedule = BusinessSchedule.fromJson(shop?['horarios']);
        _loading = false;
      });
      _modalBump?.call();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Bad state: ', '');
      });
    }
  }

  Future<void> _decide(
    String appointmentId,
    String action, {
    String? preferredStartAt,
  }) async {
    final comercioId = SupabaseConfig.currentComercioId.trim();
    setState(() {
      _status = null;
      _error = null;
    });

    String? proposedIso;
    if (action == 'propose_reschedule') {
      final local = _proposeLocal;
      if (local == null) {
        setState(() => _error = 'Indica el nuevo horario de la propuesta.');
        return;
      }
      final originalLocal = preferredStartAt != null
          ? _utcIsoToCaracasLocal(preferredStartAt)
          : null;
      if (_isSameCaracasMinute(local, originalLocal)) {
        setState(() => _error = 'Elige un horario distinto al original.');
        return;
      }
      proposedIso = _caracasLocalToUtcIso(local);
    }

    try {
      await SpaAppointmentsService.decide(
        comercioId: comercioId,
        appointmentId: appointmentId,
        action: action,
        proposedStartAt: proposedIso,
        merchantNote: _noteController.text.trim().isEmpty
            ? null
            : _noteController.text.trim(),
      );
      if (!mounted) return;
      setState(() {
        _proposeForId = null;
        _proposeLocal = null;
        _noteController.clear();
      });
      _flashStatus(_successMessageForAction(action));
      await _load();
    } catch (e) {
      if (!mounted) return;
      final raw = e.toString().replaceFirst('Bad state: ', '');
      setState(() {
        _error = raw == 'slot_unavailable'
            ? 'Ese horario choca con otra cita ya confirmada.'
            : raw == 'same_slot'
                ? 'Elige un horario distinto al original.'
                : raw == 'proposed_start_required'
                    ? 'Indica el nuevo horario de la propuesta.'
                    : raw == 'invalid_transition'
                        ? 'Esa acción no aplica al estado actual.'
                        : raw;
      });
    }
  }

  Future<void> _pickProposeDate(SpaAppointmentRequest a) async {
    final current = _proposeLocal ??
        _utcIsoToCaracasLocal(a.preferredStartAt) ??
        DateTime.now().toUtc().subtract(const Duration(hours: 4));
    final picked = await showDatePicker(
      context: context,
      initialDate: current,
      firstDate: DateTime(current.year - 1),
      lastDate: DateTime(current.year + 2),
      helpText: 'Fecha (Venezuela)',
    );
    if (picked == null || !mounted) return;
    setState(() {
      _proposeLocal = DateTime(
        picked.year,
        picked.month,
        picked.day,
        current.hour,
        current.minute,
      );
    });
  }

  Future<void> _pickProposeTime(SpaAppointmentRequest a) async {
    final current = _proposeLocal ??
        _utcIsoToCaracasLocal(a.preferredStartAt) ??
        DateTime.now().toUtc().subtract(const Duration(hours: 4));
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: current.hour, minute: current.minute),
      helpText: 'Hora (Venezuela)',
    );
    if (picked == null || !mounted) return;
    setState(() {
      _proposeLocal = DateTime(
        current.year,
        current.month,
        current.day,
        picked.hour,
        picked.minute,
      );
    });
  }

  DateTime get _dayStart => DateTime(_anchor.year, _anchor.month, _anchor.day);

  DateTime get _rangeStart {
    if (_mode == _CalendarMode.day) return _dayStart;
    if (_mode == _CalendarMode.month) {
      return DateTime(_anchor.year, _anchor.month, 1);
    }
    return _dayStart.subtract(Duration(days: _dayStart.weekday - 1));
  }

  DateTime get _rangeEndExclusive {
    if (_mode == _CalendarMode.day) {
      return _dayStart.add(const Duration(days: 1));
    }
    if (_mode == _CalendarMode.month) {
      return DateTime(_anchor.year, _anchor.month + 1, 1);
    }
    return _rangeStart.add(const Duration(days: 7));
  }

  DateTime get _caracasNow => _nowCaracas;

  SpaAppointmentRequest? get _selectedAppointment {
    final id = _selectedId;
    if (id == null) return null;
    for (final a in _appointments) {
      if (a.id == id) return a;
    }
    return null;
  }

  double? _nowLineTopFor(double hourH) {
    final now = _caracasNow;
    final days = _mode == _CalendarMode.day
        ? <DateTime>[_dayStart]
        : _mode == _CalendarMode.week
            ? List.generate(7, (i) => _rangeStart.add(Duration(days: i)))
            : const <DateTime>[];
    if (days.isEmpty) return null;
    if (!days.any((d) => _sameDay(d, now))) return null;
    final startH = _hours.first;
    final endH = _hours.last;
    final minutes = now.hour * 60 + now.minute;
    final rangeStart = startH * 60;
    final rangeEnd = (endH + 1) * 60;
    if (minutes < rangeStart || minutes >= rangeEnd) return null;
    return ((minutes - rangeStart) / 60.0) * hourH;
  }

  bool _isActiveStatus(String status) =>
      status == 'pending' ||
      status == 'confirmed' ||
      status == 'reschedule_proposed';

  bool _sameDay(DateTime a, DateTime b) =>
      a.year == b.year && a.month == b.month && a.day == b.day;

  List<SpaAppointmentRequest> get _calendarEvents {
    // "Todas" = agenda viva (pendiente / confirmada / reprogramación).
    // Canceladas y rechazadas solo en su filtro, para no tapar huecos libres.
    return _appointments.where((a) {
      final start = a.startLocal;
      if (start == null) return false;
      if (start.isBefore(_rangeStart) || !start.isBefore(_rangeEndExclusive)) {
        return false;
      }
      if (_statusFilter == 'all') return _isActiveStatus(a.status);
      return a.status == _statusFilter;
    }).toList();
  }

  int _countForFilter(String filter) {
    return _appointments.where((a) {
      final start = a.startLocal;
      if (start == null) return false;
      if (start.isBefore(_rangeStart) || !start.isBefore(_rangeEndExclusive)) {
        return false;
      }
      if (filter == 'all') return _isActiveStatus(a.status);
      return a.status == filter;
    }).length;
  }

  String _statusLabel(String status) {
    switch (status) {
      case 'pending':
        return 'Pendiente';
      case 'confirmed':
        return 'Confirmada';
      case 'rejected':
        return 'Rechazada';
      case 'reschedule_proposed':
        return 'Reprogramación';
      case 'cancelled':
        return 'Cancelada';
      default:
        return status.isEmpty ? '—' : status;
    }
  }

  String _actionLabel(String action) {
    switch (action) {
      case 'confirm':
        return 'Confirmó';
      case 'reject':
        return 'Rechazó';
      case 'cancel':
        return 'Canceló';
      case 'propose_reschedule':
        return 'Propuso reprogramar';
      case 'created':
        return 'Solicitud creada';
      default:
        return action.isEmpty ? 'Actualización' : action;
    }
  }

  ({Color fg, Color bg, Color border, IconData icon}) _statusStyle(
    String status,
  ) {
    switch (status) {
      case 'confirmed':
        return (
          fg: const Color(0xFF166534),
          bg: const Color(0xFFECFDF5),
          border: const Color(0xFFBBF7D0),
          icon: Icons.check_circle_rounded,
        );
      case 'pending':
        return (
          fg: const Color(0xFFC2410C),
          bg: const Color(0xFFFFF7ED),
          border: const Color(0xFFFED7AA),
          icon: Icons.schedule_rounded,
        );
      case 'reschedule_proposed':
        return (
          fg: _purple,
          bg: const Color(0xFFF5F3FF),
          border: const Color(0xFFDDD6FE),
          icon: Icons.autorenew_rounded,
        );
      case 'rejected':
      case 'cancelled':
        return (
          fg: const Color(0xFF6B7280),
          bg: const Color(0xFFF3F4F6),
          border: const Color(0xFFE5E7EB),
          icon: Icons.cancel_rounded,
        );
      default:
        return (
          fg: _muted,
          bg: const Color(0xFFF9FAFB),
          border: _line,
          icon: Icons.circle,
        );
    }
  }

  String get _rangeLabel {
    const months = [
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sep',
      'oct',
      'nov',
      'dic',
    ];
    if (_mode == _CalendarMode.day) {
      return '${_dayStart.day} ${months[_dayStart.month - 1]} ${_dayStart.year}';
    }
    if (_mode == _CalendarMode.month) {
      return '${months[_anchor.month - 1]} ${_anchor.year}';
    }
    final end = _rangeEndExclusive.subtract(const Duration(days: 1));
    if (_rangeStart.month == end.month) {
      return '${_rangeStart.day}–${end.day} ${months[end.month - 1]} ${end.year}';
    }
    return '${_rangeStart.day} ${months[_rangeStart.month - 1]} – ${end.day} ${months[end.month - 1]} ${end.year}';
  }

  void _shift(int delta) {
    setState(() {
      if (_mode == _CalendarMode.day) {
        _anchor = _anchor.add(Duration(days: delta));
      } else if (_mode == _CalendarMode.month) {
        _anchor = DateTime(_anchor.year, _anchor.month + delta, 1);
      } else {
        _anchor = _anchor.add(Duration(days: 7 * delta));
      }
      _invalidateWeekHScrollPin();
    });
  }

  void _selectAppointment(SpaAppointmentRequest a) {
    final wide =
        MediaQuery.sizeOf(context).width >= _detailWideBreakpoint;
    setState(() {
      _selectedId = a.id;
      _historyOpenId = null;
      _proposeForId = null;
      _proposeLocal = null;
      _noteController.clear();
    });
    if (!wide) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        _openDetailSheet(a.id);
      });
    }
  }

  void _closeDetail() {
    setState(() {
      _selectedId = null;
      _historyOpenId = null;
      _proposeForId = null;
      _proposeLocal = null;
    });
  }

  Future<void> _openCreateSheet({DateTime? initialLocalStart}) async {
    final ok = await showSpaCreateAppointmentSheet(
      context,
      initialLocalStart: initialLocalStart,
    );
    if (ok && mounted) {
      _flashStatus('Cita creada y confirmada.');
      await _load();
    }
  }

  Future<void> _openDetailSheet(String appointmentId) async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        return DraggableScrollableSheet(
          initialChildSize: 0.72,
          minChildSize: 0.45,
          maxChildSize: 0.95,
          expand: false,
          builder: (ctx, scrollController) {
            return StatefulBuilder(
              builder: (ctx, setModalState) {
                _modalBump = () => setModalState(() {});
                SpaAppointmentRequest? a;
                for (final x in _appointments) {
                  if (x.id == appointmentId) {
                    a = x;
                    break;
                  }
                }
                if (a == null) {
                  return const SizedBox.shrink();
                }
                return Container(
                  decoration: const BoxDecoration(
                    color: _card,
                    borderRadius:
                        BorderRadius.vertical(top: Radius.circular(22)),
                  ),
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
                      Expanded(
                        child: SingleChildScrollView(
                          controller: scrollController,
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
                          child: _detailBody(
                            a,
                            onLocalUpdate: () {
                              setModalState(() {});
                              setState(() {});
                            },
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
      },
    );
    _modalBump = null;
    if (mounted && _selectedId == appointmentId) {
      setState(() => _selectedId = null);
    }
  }

  int? _durationMin(SpaAppointmentRequest a) {
    if (a.durationMinutes != null && a.durationMinutes! > 0) {
      return a.durationMinutes;
    }
    if (a.startLocal != null && a.endLocal != null) {
      return a.endLocal!.difference(a.startLocal!).inMinutes;
    }
    return null;
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const ColoredBox(
        color: _bg,
        child: Center(child: CircularProgressIndicator(color: _purple)),
      );
    }

    final screenW = MediaQuery.sizeOf(context).width;
    final wide = screenW >= _detailWideBreakpoint;
    final narrow = screenW < 720;
    final selected = wide ? _selectedAppointment : null;
    final edge = narrow ? 12.0 : 20.0;

    return ColoredBox(
      color: _bg,
      child: LayoutBuilder(
        builder: (context, constraints) {
          return Stack(
            children: [
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: EdgeInsets.fromLTRB(edge, narrow ? 8 : 12, edge, 0),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _toolbar(),
                        const SizedBox(height: 10),
                        _statusFilters(),
                        if (_error != null) ...[
                          const SizedBox(height: 10),
                          _banner(_error!, isError: true),
                        ],
                        if (_status != null) ...[
                          const SizedBox(height: 10),
                          _banner(_status!, isError: false),
                        ],
                        const SizedBox(height: 10),
                      ],
                    ),
                  ),
                  Expanded(
                    child: Padding(
                      padding: EdgeInsets.fromLTRB(
                        edge,
                        0,
                        selected != null ? 388 : edge,
                        narrow ? 8 : 12,
                      ),
                      child: Column(
                        children: [
                          Expanded(
                            child: _mode == _CalendarMode.month
                                ? SingleChildScrollView(child: _monthGrid())
                                : _timelineCard(),
                          ),
                          const SizedBox(height: 8),
                          _legend(),
                          if (_notifications.isNotEmpty && !narrow) ...[
                            const SizedBox(height: 8),
                            Theme(
                              data: Theme.of(context).copyWith(
                                dividerColor: Colors.transparent,
                              ),
                              child: ExpansionTile(
                                tilePadding: EdgeInsets.zero,
                                childrenPadding:
                                    const EdgeInsets.only(bottom: 8),
                                title: Text(
                                  'Actividad reciente',
                                  style: GoogleFonts.poppins(
                                    fontWeight: FontWeight.w700,
                                    fontSize: 13.5,
                                    color: _ink,
                                  ),
                                ),
                                children: [
                                  for (final n in _notifications.take(8))
                                    Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: _notificationCard(n),
                                    ),
                                ],
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                  ),
                ],
              ),
              if (selected != null)
                Positioned(
                  top: 0,
                  right: 0,
                  bottom: 0,
                  width: 372,
                  child: Material(
                    elevation: 10,
                    color: _card,
                    shadowColor: _ink.withValues(alpha: 0.18),
                    child: SafeArea(
                      child: Column(
                        children: [
                          Padding(
                            padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Text(
                                    'Detalle de cita',
                                    style: GoogleFonts.poppins(
                                      fontWeight: FontWeight.w700,
                                      fontSize: 16,
                                      color: _ink,
                                    ),
                                  ),
                                ),
                                IconButton(
                                  tooltip: 'Cerrar',
                                  onPressed: _closeDetail,
                                  icon: const Icon(Icons.close_rounded),
                                  color: _muted,
                                ),
                              ],
                            ),
                          ),
                          const Divider(height: 1, color: _line),
                          Expanded(
                            child: SingleChildScrollView(
                              padding:
                                  const EdgeInsets.fromLTRB(16, 12, 16, 24),
                              child: _detailBody(selected),
                            ),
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
    );
  }

  Widget _toolbar() {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: _line),
        boxShadow: [
          BoxShadow(
            color: _ink.withValues(alpha: 0.04),
            blurRadius: 18,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: LayoutBuilder(
        builder: (context, c) {
          final narrow = c.maxWidth < 640;
          final modes = Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              _modeChip('Día', _CalendarMode.day),
              _modeChip('Semana', _CalendarMode.week),
              _modeChip('Mes', _CalendarMode.month),
            ],
          );
          Widget rangeNav({required bool compactNav}) {
            return Row(
              children: [
                _roundIconBtn(
                  Icons.chevron_left,
                  () => _shift(-1),
                  size: compactNav ? 32 : 36,
                ),
                Expanded(
                  child: Text(
                    _rangeLabel,
                    textAlign: TextAlign.center,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.poppins(
                      fontWeight: FontWeight.w600,
                      fontSize: compactNav ? 12.5 : 13.5,
                      color: _ink,
                    ),
                  ),
                ),
                _roundIconBtn(
                  Icons.chevron_right,
                  () => _shift(1),
                  size: compactNav ? 32 : 36,
                ),
                const SizedBox(width: 4),
                TextButton(
                  onPressed: () => setState(() {
                    final now = _caracasNow;
                    _anchor = DateTime(now.year, now.month, now.day);
                    _invalidateWeekHScrollPin();
                  }),
                  style: TextButton.styleFrom(
                    foregroundColor: _ink,
                    minimumSize: Size(compactNav ? 40 : 48, 36),
                    padding: EdgeInsets.symmetric(
                      horizontal: compactNav ? 8 : 12,
                      vertical: 8,
                    ),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  child: Text(
                    'Hoy',
                    style: GoogleFonts.poppins(
                      fontWeight: FontWeight.w700,
                      fontSize: compactNav ? 12.5 : 13.5,
                    ),
                  ),
                ),
              ],
            );
          }
          final createBtn = FilledButton.icon(
            onPressed: _openCreateSheet,
            icon: const Icon(Icons.add_rounded, size: 18),
            label: Text(
              'Nueva cita',
              style: GoogleFonts.poppins(
                fontWeight: FontWeight.w700,
                fontSize: 13,
              ),
            ),
            style: FilledButton.styleFrom(
              backgroundColor: _purple,
              foregroundColor: Colors.white,
              visualDensity: VisualDensity.compact,
              padding:
                  const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(999),
              ),
            ),
          );
          if (narrow) {
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    Expanded(child: modes),
                    const SizedBox(width: 8),
                    Tooltip(
                      message: 'Nueva cita',
                      child: FilledButton(
                        onPressed: _openCreateSheet,
                        style: FilledButton.styleFrom(
                          backgroundColor: _purple,
                          foregroundColor: Colors.white,
                          minimumSize: const Size(40, 40),
                          padding: const EdgeInsets.all(8),
                          shape: const CircleBorder(),
                        ),
                        child: const Icon(Icons.add_rounded, size: 22),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                rangeNav(compactNav: true),
              ],
            );
          }
          return Row(
            children: [
              modes,
              const SizedBox(width: 12),
              Expanded(child: rangeNav(compactNav: false)),
              const SizedBox(width: 10),
              createBtn,
            ],
          );
        },
      ),
    );
  }

  Widget _modeChip(String label, _CalendarMode mode) {
    final selected = _mode == mode;
    return Padding(
      padding: const EdgeInsets.only(right: 4),
      child: GestureDetector(
        onTap: () => setState(() {
          _mode = mode;
          _invalidateWeekHScrollPin();
        }),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 160),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 9),
          decoration: BoxDecoration(
            color: selected ? _green : Colors.transparent,
            borderRadius: BorderRadius.circular(999),
          ),
          child: Text(
            label,
            style: GoogleFonts.poppins(
              fontWeight: FontWeight.w600,
              fontSize: 13,
              color: selected ? Colors.white : _muted,
            ),
          ),
        ),
      ),
    );
  }

  Widget _roundIconBtn(
    IconData icon,
    VoidCallback onPressed, {
    double size = 36,
  }) {
    return Material(
      color: const Color(0xFFF3F4F6),
      shape: const CircleBorder(),
      child: InkWell(
        customBorder: const CircleBorder(),
        onTap: onPressed,
        child: SizedBox(
          width: size,
          height: size,
          child: Icon(icon, size: size <= 32 ? 18 : 20, color: _ink),
        ),
      ),
    );
  }

  Widget _statusFilters() {
    const filters = <(String, String, Color)>[
      ('all', 'Todas', Color(0xFF166534)),
      ('pending', 'Pendientes', _orange),
      ('confirmed', 'Confirmadas', _green),
      ('reschedule_proposed', 'Reprogramación', _purple),
      ('rejected', 'Rechazadas', Color(0xFF9CA3AF)),
      ('cancelled', 'Canceladas', Color(0xFFD1D5DB)),
    ];
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      child: Row(
        children: [
          for (final (id, label, color) in filters) ...[
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: InkWell(
                borderRadius: BorderRadius.circular(999),
                onTap: () => setState(() => _statusFilter = id),
                child: AnimatedContainer(
                  duration: const Duration(milliseconds: 150),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
                  decoration: BoxDecoration(
                    color: _statusFilter == id ? color : Colors.white,
                    borderRadius: BorderRadius.circular(999),
                    border: Border.all(
                      color: _statusFilter == id
                          ? color
                          : color.withValues(alpha: 0.35),
                    ),
                  ),
                  child: Text(
                    '$label ${_countForFilter(id)}',
                    style: GoogleFonts.poppins(
                      fontWeight: FontWeight.w600,
                      fontSize: 12.5,
                      color: _statusFilter == id ? Colors.white : color,
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _timelineCard() {
    final days = _mode == _CalendarMode.day
        ? <DateTime>[_dayStart]
        : List.generate(7, (i) => _rangeStart.add(Duration(days: i)));

    return Container(
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: _line),
        boxShadow: [
          BoxShadow(
            color: _ink.withValues(alpha: 0.04),
            blurRadius: 20,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      clipBehavior: Clip.hardEdge,
      child: LayoutBuilder(
        builder: (context, constraints) {
          final narrow = constraints.maxWidth < _mobileBreakpoint;
          final hourH = narrow ? _hourHMobile : _hourHDesktop;
          final gutter = narrow ? _timeGutterMobile : _timeGutterDesktop;
          // Tall enough for LUN + day + "Pasado"/"Cerrado" without clipping.
          final headerH = narrow ? 66.0 : 76.0;
          final minCol = _mode == _CalendarMode.day
              ? (narrow ? 200.0 : 220.0)
              : (narrow ? 118.0 : 148.0);
          final available =
              (constraints.maxWidth - gutter).clamp(0.0, 5000.0);
          final needHScroll = days.length > 1 &&
              available / days.length < minCol;
          // When scrolling: fixed min column width. When not: fill 100% of
          // the Expanded area (measured live — never leave a blank strip).
          final scrollColW = minCol;
          final daysWidth = scrollColW * days.length;
          final nowTop = _nowLineTopFor(hourH);

          if (needHScroll) {
            _scheduleWeekHScrollToFocus(
              days: days,
              colW: scrollColW,
              enabled: _mode == _CalendarMode.week,
            );
          }

          Widget dayHeaders(double width) {
            final colW = width / days.length;
            return SizedBox(
              width: width,
              height: headerH,
              child: _dayHeaderRow(
                days,
                colW,
                compactMobile: narrow,
              ),
            );
          }

          Widget hoursGrid(double width) {
            final colW = width / days.length;
            return SizedBox(
              width: width,
              height: _hours.length * hourH,
              child: Stack(
                clipBehavior: Clip.none,
                children: [
                  Column(
                    children: [
                      for (final hour in _hours)
                        _hourCellsRow(
                          hour,
                          days,
                          colW,
                          hourH: hourH,
                        ),
                    ],
                  ),
                  if (nowTop != null)
                    Positioned(
                      top: nowTop - 1,
                      left: 0,
                      right: 0,
                      child: IgnorePointer(
                        child: Container(height: 2, color: _purple),
                      ),
                    ),
                  if (nowTop != null)
                    Positioned(
                      top: nowTop - 5,
                      left: -5,
                      child: IgnorePointer(
                        child: Container(
                          width: 10,
                          height: 10,
                          decoration: BoxDecoration(
                            color: _purple,
                            shape: BoxShape.circle,
                            border: Border.all(color: Colors.white, width: 1.5),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            );
          }

          Widget stickyTimes() {
            return SizedBox(
              width: gutter,
              child: Stack(
                children: [
                  SingleChildScrollView(
                    controller: _timeVScroll,
                    physics: const ClampingScrollPhysics(),
                    child: SizedBox(
                      height: _hours.length * hourH,
                      child: Column(
                        children: [
                          for (final hour in _hours)
                            SizedBox(
                              height: hourH,
                              child: Padding(
                                padding: EdgeInsets.only(
                                  top: narrow ? 4 : 6,
                                  left: narrow ? 4 : 8,
                                  right: 2,
                                ),
                                child: Text(
                                  '${hour.toString().padLeft(2, '0')}:00',
                                  style: GoogleFonts.poppins(
                                    fontSize: narrow ? 10 : 11,
                                    fontWeight: FontWeight.w600,
                                    color: _muted,
                                  ),
                                ),
                              ),
                            ),
                        ],
                      ),
                    ),
                  ),
                  if (nowTop != null)
                    Positioned(
                      top: (nowTop - 11).clamp(0.0, (_hours.length * hourH) - 22),
                      left: 2,
                      right: 2,
                      child: IgnorePointer(
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 4,
                            vertical: 2,
                          ),
                          decoration: BoxDecoration(
                            color: _purple,
                            borderRadius: BorderRadius.circular(7),
                          ),
                          child: Text(
                            '${_caracasNow.hour.toString().padLeft(2, '0')}:${_caracasNow.minute.toString().padLeft(2, '0')}',
                            textAlign: TextAlign.center,
                            style: GoogleFonts.poppins(
                              fontSize: narrow ? 9.5 : 10.5,
                              fontWeight: FontWeight.w700,
                              height: 1.1,
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            );
          }

          final grid = Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Sticky corner + horizontally scrollable day headers
              SizedBox(
                height: headerH,
                child: Row(
                  children: [
                    Container(
                      width: gutter,
                      decoration: const BoxDecoration(
                        color: _card,
                        border: Border(
                          bottom: BorderSide(color: _line),
                          right: BorderSide(color: _line),
                        ),
                      ),
                    ),
                    Expanded(
                      child: needHScroll
                          ? SingleChildScrollView(
                              controller: _headerHScroll,
                              scrollDirection: Axis.horizontal,
                              physics: const ClampingScrollPhysics(),
                              child: dayHeaders(daysWidth),
                            )
                          : LayoutBuilder(
                              builder: (context, c) {
                                final w = c.maxWidth.isFinite && c.maxWidth > 0
                                    ? c.maxWidth
                                    : available;
                                return dayHeaders(w);
                              },
                            ),
                    ),
                  ],
                ),
              ),
              // Sticky hours + scrollable day columns
              Expanded(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Container(
                      width: gutter,
                      decoration: const BoxDecoration(
                        color: _card,
                        border: Border(
                          right: BorderSide(color: _line),
                        ),
                      ),
                      child: stickyTimes(),
                    ),
                    Expanded(
                      child: needHScroll
                          ? SingleChildScrollView(
                              controller: _gridHScroll,
                              scrollDirection: Axis.horizontal,
                              physics: const ClampingScrollPhysics(),
                              child: SizedBox(
                                width: daysWidth,
                                child: RefreshIndicator(
                                  color: _purple,
                                  onRefresh: _load,
                                  child: SingleChildScrollView(
                                    controller: _gridVScroll,
                                    physics:
                                        const AlwaysScrollableScrollPhysics(),
                                    child: hoursGrid(daysWidth),
                                  ),
                                ),
                              ),
                            )
                          : LayoutBuilder(
                              builder: (context, c) {
                                final w = c.maxWidth.isFinite && c.maxWidth > 0
                                    ? c.maxWidth
                                    : available;
                                return RefreshIndicator(
                                  color: _purple,
                                  onRefresh: _load,
                                  child: SingleChildScrollView(
                                    controller: _gridVScroll,
                                    physics:
                                        const AlwaysScrollableScrollPhysics(),
                                    child: hoursGrid(w),
                                  ),
                                );
                              },
                            ),
                    ),
                  ],
                ),
              ),
            ],
          );

          return grid;
        },
      ),
    );
  }

  Widget _dayHeaderRow(
    List<DateTime> days,
    double colW, {
    required bool compactMobile,
  }) {
    const labels = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];
    final today = _caracasNow;
    return Container(
      padding: EdgeInsets.fromLTRB(
        compactMobile ? 2 : 6,
        compactMobile ? 3 : 6,
        compactMobile ? 2 : 6,
        compactMobile ? 3 : 6,
      ),
      decoration: const BoxDecoration(
        color: _card,
        border: Border(bottom: BorderSide(color: _line)),
      ),
      child: Row(
        children: [
          for (final day in days)
            SizedBox(
              width: colW,
              child: Padding(
                padding: EdgeInsets.symmetric(
                  horizontal: compactMobile ? 2 : 4,
                ),
                child: Builder(
                  builder: (context) {
                    final unavailable = _isUnavailableDay(day);
                    final unavailableLabel = _unavailableDayLabel(day);
                    final isToday = _sameDay(day, today);
                    return InkWell(
                      onTap: () => setState(() {
                        _anchor = day;
                        _mode = _CalendarMode.day;
                      }),
                      borderRadius: BorderRadius.circular(12),
                      child: AnimatedContainer(
                        duration: const Duration(milliseconds: 150),
                        alignment: Alignment.center,
                        clipBehavior: Clip.hardEdge,
                        padding: EdgeInsets.symmetric(
                          horizontal: 2,
                          vertical: compactMobile ? 2 : 4,
                        ),
                        decoration: BoxDecoration(
                          color: unavailable
                              ? _closedCell
                              : isToday
                                  ? const Color(0xFFF3E8FF)
                                  : const Color(0xFFF9FAFB),
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: unavailable
                                ? _closedCellBorder
                                : isToday
                                    ? const Color(0xFFDDD6FE)
                                    : _line,
                          ),
                        ),
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          mainAxisSize: MainAxisSize.max,
                          children: [
                            Text(
                              labels[day.weekday - 1],
                              style: GoogleFonts.poppins(
                                fontSize: compactMobile ? 9.5 : 11,
                                fontWeight: FontWeight.w700,
                                letterSpacing: 0.4,
                                height: 1.05,
                                color: unavailable
                                    ? const Color(0xFF9CA3AF)
                                    : isToday
                                        ? _purple
                                        : _muted,
                              ),
                            ),
                            Text(
                              '${day.day}',
                              style: GoogleFonts.poppins(
                                fontSize: compactMobile ? 14 : 17,
                                fontWeight: FontWeight.w700,
                                height: 1.05,
                                color: unavailable
                                    ? const Color(0xFF9CA3AF)
                                    : isToday
                                        ? _purple
                                        : _ink,
                              ),
                            ),
                            if (unavailableLabel != null)
                              Text(
                                unavailableLabel,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: GoogleFonts.poppins(
                                  fontSize: compactMobile ? 8 : 9.5,
                                  fontWeight: FontWeight.w600,
                                  height: 1.05,
                                  color: const Color(0xFF9CA3AF),
                                ),
                              ),
                          ],
                        ),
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

  Widget _hourCellsRow(
    int hour,
    List<DateTime> days,
    double colW, {
    required double hourH,
  }) {
    return SizedBox(
      height: hourH,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final day in days)
            SizedBox(
              width: colW,
              child: Builder(
                builder: (context) {
                  final cellEvents = _calendarEvents.where((a) {
                    final s = a.startLocal;
                    if (s == null) return false;
                    return _sameDay(s, day) && s.hour == hour;
                  }).toList(growable: false);
                  final slot = DateTime(day.year, day.month, day.day, hour);
                  final bookable = _isBookableHour(day, hour);
                  final onlyInactive = cellEvents.isNotEmpty &&
                      cellEvents.every((a) => !_isActiveStatus(a.status));
                  final showCreateHint = bookable &&
                      (cellEvents.isEmpty ||
                          onlyInactive ||
                          _statusFilter == 'cancelled' ||
                          _statusFilter == 'rejected');

                  return Material(
                    color: bookable ? Colors.transparent : _closedCell,
                    child: InkWell(
                      onTap: bookable
                          ? () => _openCreateSheet(initialLocalStart: slot)
                          : null,
                      hoverColor: bookable
                          ? _purple.withValues(alpha: 0.06)
                          : Colors.transparent,
                      splashColor: bookable
                          ? _purple.withValues(alpha: 0.12)
                          : Colors.transparent,
                      child: Container(
                        decoration: BoxDecoration(
                          color: bookable ? null : _closedCell,
                          border: Border(
                            left: BorderSide(
                              color: bookable ? _line : _closedCellBorder,
                            ),
                            top: BorderSide(
                              color: bookable
                                  ? _line.withValues(alpha: 0.7)
                                  : _closedCellBorder,
                            ),
                          ),
                        ),
                        padding: const EdgeInsets.fromLTRB(2, 2, 2, 2),
                        clipBehavior: Clip.hardEdge,
                        child: cellEvents.isEmpty
                            ? const SizedBox.expand()
                            : Align(
                                alignment: Alignment.topCenter,
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    for (var i = 0;
                                        i < cellEvents.length;
                                        i++) ...[
                                      if (i > 0) const SizedBox(height: 2),
                                      _gridEventChip(
                                        cellEvents[i],
                                        // Calendar cells: always content-sized
                                        // compact chip (no stretch / no inner scroll).
                                        dense: true,
                                      ),
                                    ],
                                    if (showCreateHint &&
                                        cellEvents.isNotEmpty) ...[
                                      const SizedBox(height: 2),
                                      Text(
                                        '+ Nueva',
                                        textAlign: TextAlign.center,
                                        style: GoogleFonts.poppins(
                                          fontSize: 9,
                                          fontWeight: FontWeight.w700,
                                          color: _purple,
                                        ),
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                      ),
                    ),
                  );
                },
              ),
            ),
        ],
      ),
    );
  }

  /// Compact event block sized to its content (never stretches the hour cell).
  Widget _gridEventChip(
    SpaAppointmentRequest a, {
    bool dense = true,
  }) {
    final style = _statusStyle(a.status);
    final start = a.startLocal!;
    final selected = _selectedId == a.id;
    final inactive = !_isActiveStatus(a.status);
    final statusShort = _statusLabel(a.status).split(' ').first;
    return Opacity(
      opacity: inactive ? 0.72 : 1,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: () => _selectAppointment(a),
          borderRadius: BorderRadius.circular(8),
          child: Container(
            width: double.infinity,
            padding: const EdgeInsets.fromLTRB(6, 4, 6, 4),
            decoration: BoxDecoration(
              color: style.bg,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: selected ? _purple : style.border,
                width: selected ? 1.5 : 1,
              ),
            ),
            clipBehavior: Clip.hardEdge,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  dense
                      ? '${_wallTime(start)} · $statusShort'
                      : '${_wallTime(start)} · ${_statusLabel(a.status)}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.poppins(
                    fontSize: 10,
                    fontWeight: FontWeight.w700,
                    height: 1.15,
                    color: style.fg,
                  ),
                ),
                Text(
                  a.serviceName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.poppins(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    height: 1.2,
                    color: inactive ? _muted : _ink,
                  ),
                ),
                Text(
                  a.customerName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: GoogleFonts.poppins(
                    fontSize: 10,
                    height: 1.15,
                    color: _muted,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _monthGrid() {
    final first = DateTime(_anchor.year, _anchor.month, 1);
    final daysInMonth = DateTime(_anchor.year, _anchor.month + 1, 0).day;
    final lead = first.weekday - 1;
    final cells = <DateTime?>[
      ...List.filled(lead, null),
      ...List.generate(
        daysInMonth,
        (i) => DateTime(_anchor.year, _anchor.month, i + 1),
      ),
    ];
    while (cells.length % 7 != 0) {
      cells.add(null);
    }
    final today = _caracasNow;

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: _line),
      ),
      child: Column(
        children: [
          Row(
            children: [
              for (final l in ['L', 'M', 'X', 'J', 'V', 'S', 'D'])
                Expanded(
                  child: Center(
                    child: Text(
                      l,
                      style: GoogleFonts.poppins(
                        fontWeight: FontWeight.w700,
                        fontSize: 12,
                        color: _muted,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 8),
          for (var r = 0; r < cells.length / 7; r++)
            Row(
              children: [
                for (var c = 0; c < 7; c++)
                  Expanded(
                    child: _monthCell(cells[r * 7 + c], today),
                  ),
              ],
            ),
        ],
      ),
    );
  }

  Widget _monthCell(DateTime? day, DateTime today) {
    if (day == null) {
      return const SizedBox(height: 58);
    }
    final count = _appointments.where((a) {
      final s = a.startLocal;
      if (s == null || !_sameDay(s, day)) return false;
      if (_statusFilter == 'all') return _isActiveStatus(a.status);
      return a.status == _statusFilter;
    }).length;
    final isToday = _sameDay(day, today);
    final unavailable = _isUnavailableDay(day);
    // Month cells are too narrow for "Pasado"/"Cerrado" — gray + muted day only.
    return Padding(
      padding: const EdgeInsets.all(2),
      child: InkWell(
        onTap: () => setState(() {
          _anchor = day;
          _mode = _CalendarMode.day;
        }),
        borderRadius: BorderRadius.circular(12),
        child: Container(
          height: 58,
          decoration: BoxDecoration(
            color: unavailable
                ? _closedCell
                : isToday
                    ? _purple
                    : const Color(0xFFF9FAFB),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: unavailable
                  ? _closedCellBorder
                  : isToday
                      ? _purple
                      : _line,
            ),
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                '${day.day}',
                style: GoogleFonts.poppins(
                  fontWeight: FontWeight.w700,
                  fontSize: 15,
                  color: unavailable
                      ? const Color(0xFF9CA3AF)
                      : isToday
                          ? Colors.white
                          : _ink,
                ),
              ),
              if (!unavailable && count > 0)
                Text(
                  '$count',
                  style: GoogleFonts.poppins(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: isToday
                        ? Colors.white.withValues(alpha: 0.85)
                        : _purple,
                  ),
                )
              else if (unavailable)
                Container(
                  width: 14,
                  height: 3,
                  margin: const EdgeInsets.only(top: 3),
                  decoration: BoxDecoration(
                    color: const Color(0xFFC4C9D4),
                    borderRadius: BorderRadius.circular(99),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _legend() {
    return Align(
      alignment: Alignment.centerRight,
      child: Wrap(
        spacing: 14,
        children: [
          _legendDot(_green, 'Confirmada'),
          _legendDot(_orange, 'Pendiente'),
          _legendDot(_purple, 'Reprogramación'),
        ],
      ),
    );
  }

  Widget _legendDot(Color color, String label) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(color: color, shape: BoxShape.circle),
        ),
        const SizedBox(width: 6),
        Text(
          label,
          style: GoogleFonts.poppins(
            fontSize: 12,
            fontWeight: FontWeight.w500,
            color: _muted,
          ),
        ),
      ],
    );
  }

  Widget _detailBody(
    SpaAppointmentRequest a, {
    VoidCallback? onLocalUpdate,
  }) {
    void bump() {
      onLocalUpdate?.call();
      setState(() {});
    }

    final style = _statusStyle(a.status);
    final duration = _durationMin(a);
    final start = a.startLocal;
    return Column(
      key: ValueKey('detail-${a.id}'),
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: Text(
                a.serviceName,
                style: GoogleFonts.poppins(
                  fontWeight: FontWeight.w700,
                  fontSize: 17,
                  color: _ink,
                ),
              ),
            ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: style.bg,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: style.border),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(style.icon, size: 13, color: style.fg),
                  const SizedBox(width: 4),
                  Text(
                    _statusLabel(a.status),
                    style: GoogleFonts.poppins(
                      fontSize: 11,
                      fontWeight: FontWeight.w700,
                      color: style.fg,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        _detailRow('Cliente', a.customerName),
        if (a.customerPhone != null && a.customerPhone!.isNotEmpty)
          _detailRow('Teléfono', a.customerPhone!),
        _detailRow(
          'Fecha',
          start != null ? _fmtDateEs(start) : '—',
        ),
        _detailRow(
          'Hora',
          start != null ? '${_wallTime(start)} (Venezuela)' : '—',
        ),
        _detailRow(
          'Duración',
          duration != null ? '$duration min' : '—',
        ),
        if (a.proposedStartAt != null && a.proposedStartAt!.isNotEmpty)
          _detailRow(
            'Propuesta',
            _fmtLocal(
              _utcIsoToCaracasLocal(a.proposedStartAt!) ??
                  DateTime.fromMillisecondsSinceEpoch(0),
            ),
          ),
        if (a.merchantNote != null && a.merchantNote!.isNotEmpty)
          _detailRow('Nota', a.merchantNote!),
        const SizedBox(height: 16),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            if (a.status == 'pending' ||
                a.status == 'reschedule_proposed') ...[
              _actionBtn('Confirmar', () => _decide(a.id, 'confirm')),
              _actionBtn(
                'Rechazar',
                () => _decide(a.id, 'reject'),
                tone: _ActionTone.danger,
              ),
              _actionBtn(
                'Reprogramar',
                () {
                  _proposeForId = a.id;
                  _proposeLocal = _utcIsoToCaracasLocal(a.preferredStartAt);
                  _noteController.clear();
                  bump();
                },
                tone: _ActionTone.secondary,
              ),
            ],
            if (a.status == 'confirmed' ||
                a.status == 'pending' ||
                a.status == 'reschedule_proposed')
              _actionBtn(
                'Cancelar',
                () => _decide(a.id, 'cancel'),
                tone: _ActionTone.danger,
              ),
            if (a.status == 'cancelled' || a.status == 'rejected')
              _actionBtn(
                'Nueva cita en este horario',
                () {
                  final slot = a.startLocal;
                  _closeDetail();
                  _openCreateSheet(initialLocalStart: slot);
                },
              ),
            _actionBtn(
              _historyOpenId == a.id ? 'Ocultar historial' : 'Historial',
              () {
                _historyOpenId = _historyOpenId == a.id ? null : a.id;
                bump();
              },
              tone: _ActionTone.secondary,
            ),
          ],
        ),
        if (_proposeForId == a.id) ...[
          const SizedBox(height: 12),
          _proposePanel(a),
        ],
        if (_historyOpenId == a.id) ...[
          const SizedBox(height: 12),
          _historyPanel(a),
        ],
      ],
    );
  }

  Widget _detailRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 88,
            child: Text(
              label,
              style: GoogleFonts.poppins(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: _muted,
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: GoogleFonts.poppins(
                fontSize: 13.5,
                fontWeight: FontWeight.w600,
                color: _ink,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _proposePanel(SpaAppointmentRequest a) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      decoration: const BoxDecoration(
        color: Color(0xFFF8F7FC),
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(22)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Nuevo horario (Venezuela)',
            style: GoogleFonts.poppins(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.8,
              color: _muted,
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => _pickProposeDate(a),
                  icon: const Icon(Icons.calendar_today_rounded, size: 16),
                  label: Text(
                    _proposeLocal == null
                        ? 'Fecha'
                        : '${_proposeLocal!.day.toString().padLeft(2, '0')}/${_proposeLocal!.month.toString().padLeft(2, '0')}/${_proposeLocal!.year}',
                    style: GoogleFonts.poppins(
                      fontWeight: FontWeight.w600,
                      fontSize: 12.5,
                    ),
                  ),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: _ink,
                    side: const BorderSide(color: _line),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 12,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () => _pickProposeTime(a),
                  icon: const Icon(Icons.schedule_rounded, size: 16),
                  label: Text(
                    _proposeLocal == null
                        ? 'Hora'
                        : '${_proposeLocal!.hour.toString().padLeft(2, '0')}:${_proposeLocal!.minute.toString().padLeft(2, '0')}',
                    style: GoogleFonts.poppins(
                      fontWeight: FontWeight.w600,
                      fontSize: 12.5,
                    ),
                  ),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: _ink,
                    side: const BorderSide(color: _line),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 12,
                    ),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          if (_proposeLocal != null)
            Text(
              _isSameCaracasMinute(
                _proposeLocal,
                _utcIsoToCaracasLocal(a.preferredStartAt),
              )
                  ? 'Elige una hora distinta a ${_fmtLocal(_utcIsoToCaracasLocal(a.preferredStartAt)!)}.'
                  : 'Se propondrá: ${_fmtLocal(_proposeLocal!)} (Venezuela)',
              style: GoogleFonts.poppins(
                fontSize: 12.5,
                fontWeight: FontWeight.w600,
                color: _isSameCaracasMinute(
                  _proposeLocal,
                  _utcIsoToCaracasLocal(a.preferredStartAt),
                )
                    ? const Color(0xFFB91C1C)
                    : _purple,
              ),
            ),
          const SizedBox(height: 8),
          TextField(
            controller: _noteController,
            decoration: InputDecoration(
              labelText: 'Nota (opcional)',
              filled: true,
              fillColor: Colors.white,
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: _line),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: _line),
              ),
              focusedBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(14),
                borderSide: const BorderSide(color: _purple, width: 1.4),
              ),
              isDense: true,
            ),
          ),
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: FilledButton(
              onPressed: _proposeLocal == null ||
                      _isSameCaracasMinute(
                        _proposeLocal,
                        _utcIsoToCaracasLocal(a.preferredStartAt),
                      )
                  ? null
                  : () => _decide(
                        a.id,
                        'propose_reschedule',
                        preferredStartAt: a.preferredStartAt,
                      ),
              style: FilledButton.styleFrom(
                backgroundColor: _orange,
                disabledBackgroundColor: const Color(0xFFE7D3BC),
                foregroundColor: Colors.white,
                padding: const EdgeInsets.symmetric(vertical: 14),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              child: Text(
                'Enviar propuesta',
                style: GoogleFonts.poppins(fontWeight: FontWeight.w700),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _historyPanel(SpaAppointmentRequest a) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
      decoration: const BoxDecoration(
        color: Color(0xFFF8F7FC),
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(22)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'HISTORIAL',
            style: GoogleFonts.poppins(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              letterSpacing: 1.1,
              color: _muted,
            ),
          ),
          const SizedBox(height: 8),
          if (a.decisionHistory.isEmpty)
            Text(
              'Sin eventos guardados.',
              style: GoogleFonts.poppins(fontSize: 12.5, color: _muted),
            )
          else
            for (final h in a.decisionHistory)
              Container(
                width: double.infinity,
                margin: const EdgeInsets.only(bottom: 6),
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: _line),
                ),
                child: Text(
                  '${_fmtLocal(_utcIsoToCaracasLocal(h.at) ?? DateTime.fromMillisecondsSinceEpoch(0))} · ${_actionLabel(h.action)}\n'
                  '${_statusLabel(h.fromStatus ?? '')} → ${_statusLabel(h.toStatus)}'
                  '${h.note != null && h.note!.isNotEmpty ? ' · ${h.note}' : ''}',
                  style: GoogleFonts.poppins(
                    fontSize: 12,
                    height: 1.35,
                    color: _muted,
                  ),
                ),
              ),
        ],
      ),
    );
  }

  Widget _actionBtn(
    String label,
    VoidCallback onPressed, {
    _ActionTone tone = _ActionTone.primary,
  }) {
    final bg = switch (tone) {
      _ActionTone.primary => _green,
      _ActionTone.danger => const Color(0xFFFEF2F2),
      _ActionTone.secondary => const Color(0xFFF3F4F6),
    };
    final fg = switch (tone) {
      _ActionTone.primary => Colors.white,
      _ActionTone.danger => const Color(0xFFB91C1C),
      _ActionTone.secondary => _ink,
    };
    return TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        backgroundColor: bg,
        foregroundColor: fg,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: tone == _ActionTone.danger
              ? const BorderSide(color: Color(0xFFFECACA))
              : BorderSide.none,
        ),
      ),
      child: Text(
        label,
        style: GoogleFonts.poppins(fontWeight: FontWeight.w600, fontSize: 12.5),
      ),
    );
  }

  Widget _banner(String text, {required bool isError}) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(12, 10, 6, 10),
      decoration: BoxDecoration(
        color: isError ? const Color(0xFFFEF2F2) : const Color(0xFFECFDF5),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: isError ? const Color(0xFFFECACA) : const Color(0xFFBBF7D0),
        ),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(top: 2, left: 2),
              child: Text(
                text,
                style: GoogleFonts.poppins(
                  fontSize: 12.5,
                  height: 1.35,
                  fontWeight: FontWeight.w500,
                  color:
                      isError ? const Color(0xFF991B1B) : const Color(0xFF166534),
                ),
              ),
            ),
          ),
          IconButton(
            onPressed: isError
                ? () => setState(() => _error = null)
                : _dismissStatus,
            icon: Icon(
              Icons.close_rounded,
              size: 18,
              color:
                  isError ? const Color(0xFF991B1B) : const Color(0xFF166534),
            ),
            visualDensity: VisualDensity.compact,
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
            tooltip: 'Cerrar',
          ),
        ],
      ),
    );
  }

  ({String title, IconData icon, Color color, Color soft}) _eventMeta(
    String eventType,
  ) {
    final key = eventType.toLowerCase();
    if (key.contains('confirm')) {
      return (
        title: 'Cita confirmada',
        icon: Icons.check_circle_rounded,
        color: _green,
        soft: const Color(0xFFECFDF5),
      );
    }
    if (key.contains('reject') || key.contains('cancel')) {
      return (
        title: key.contains('cancel') ? 'Cita cancelada' : 'Solicitud rechazada',
        icon: Icons.cancel_rounded,
        color: const Color(0xFFB91C1C),
        soft: const Color(0xFFFEF2F2),
      );
    }
    if (key.contains('reschedule') || key.contains('propose')) {
      return (
        title: 'Reprogramación propuesta',
        icon: Icons.autorenew_rounded,
        color: _purple,
        soft: const Color(0xFFF5F3FF),
      );
    }
    if (key.contains('reminder')) {
      return (
        title: 'Recordatorio',
        icon: Icons.notifications_active_rounded,
        color: _orange,
        soft: const Color(0xFFFFF7ED),
      );
    }
    return (
      title: 'Actualización',
      icon: Icons.notifications_rounded,
      color: _muted,
      soft: const Color(0xFFF3F4F6),
    );
  }

  String _channelLabel(String channel) {
    switch (channel.toLowerCase()) {
      case 'sim':
      case 'simulation':
        return 'Simulación';
      case 'whatsapp':
      case 'wa':
        return 'WhatsApp';
      default:
        return channel.isEmpty ? 'Aviso' : channel;
    }
  }

  String _relativeTime(String iso) {
    final parsed = DateTime.tryParse(iso)?.toUtc();
    if (parsed == null) return '';
    final local = parsed.subtract(const Duration(hours: 4));
    final now = DateTime.now().toUtc().subtract(const Duration(hours: 4));
    final diff = now.difference(local);
    if (diff.inMinutes < 1) return 'Ahora';
    if (diff.inMinutes < 60) return 'Hace ${diff.inMinutes} min';
    if (diff.inHours < 24) return 'Hace ${diff.inHours} h';
    if (diff.inDays < 7) return 'Hace ${diff.inDays} d';
    return _fmtLocal(local);
  }

  String _cleanNotificationBody(String body) {
    var text = body.trim();
    text = text.replaceFirst(
      RegExp(r'^(sim|whatsapp|wa)\s*[·•\-]\s*', caseSensitive: false),
      '',
    );
    text = text.replaceFirst(
      RegExp(r'^status_[a-z0-9_]+\s*:\s*', caseSensitive: false),
      '',
    );
    return text;
  }

  Widget _notificationCard(SpaAppointmentNotification n) {
    final meta = _eventMeta(n.eventType);
    final when = _relativeTime(n.createdAt);
    final body = _cleanNotificationBody(n.body);
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _card,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: _line),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 42,
            height: 42,
            decoration: BoxDecoration(
              color: meta.soft,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(meta.icon, color: meta.color, size: 22),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        meta.title,
                        style: GoogleFonts.poppins(
                          fontWeight: FontWeight.w700,
                          fontSize: 13.5,
                          color: _ink,
                        ),
                      ),
                    ),
                    if (when.isNotEmpty)
                      Text(
                        when,
                        style: GoogleFonts.poppins(
                          fontSize: 11.5,
                          color: _muted,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  body.isEmpty ? meta.title : body,
                  style: GoogleFonts.poppins(
                    fontSize: 13,
                    height: 1.4,
                    color: const Color(0xFF4B5563),
                  ),
                ),
                const SizedBox(height: 8),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                  decoration: BoxDecoration(
                    color: meta.soft,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    _channelLabel(n.channel),
                    style: GoogleFonts.poppins(
                      fontSize: 11,
                      fontWeight: FontWeight.w600,
                      color: meta.color,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

enum _ActionTone { primary, secondary, danger }
