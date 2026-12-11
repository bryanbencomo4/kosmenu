import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:kosmenu_app/core/constants.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class SpaCustomerNotifyResult {
  const SpaCustomerNotifyResult({
    required this.mode,
    required this.deliveryStatus,
    required this.openWhatsApp,
    required this.whatsappText,
    required this.customerPhoneDigits,
    required this.appointmentUrl,
    this.channel,
    this.reason,
  });

  final String mode;
  final String deliveryStatus;
  final bool openWhatsApp;
  final String whatsappText;
  final String customerPhoneDigits;
  final String appointmentUrl;
  final String? channel;
  final String? reason;

  factory SpaCustomerNotifyResult.fromJson(Map<String, dynamic> json) {
    return SpaCustomerNotifyResult(
      mode: (json['mode'] ?? 'none').toString(),
      deliveryStatus: (json['deliveryStatus'] ?? 'none').toString(),
      openWhatsApp: json['openWhatsApp'] == true,
      whatsappText: (json['whatsappText'] ?? '').toString(),
      customerPhoneDigits: (json['customerPhoneDigits'] ?? '').toString(),
      appointmentUrl: (json['appointmentUrl'] ?? '').toString(),
      channel: json['channel']?.toString(),
      reason: json['reason']?.toString(),
    );
  }
}

class SpaCreateAppointmentResult {
  const SpaCreateAppointmentResult({
    this.appointmentId,
    this.customerNotify,
  });

  final String? appointmentId;
  final SpaCustomerNotifyResult? customerNotify;
}

class SpaAppointmentDecision {
  const SpaAppointmentDecision({
    required this.at,
    required this.action,
    required this.toStatus,
    this.fromStatus,
    this.note,
    this.proposedStartAt,
  });

  final String at;
  final String action;
  final String toStatus;
  final String? fromStatus;
  final String? note;
  final String? proposedStartAt;

  factory SpaAppointmentDecision.fromJson(Map<String, dynamic> json) {
    return SpaAppointmentDecision(
      at: (json['at'] ?? '').toString(),
      action: (json['action'] ?? '').toString(),
      toStatus: (json['toStatus'] ?? json['to_status'] ?? '').toString(),
      fromStatus: json['fromStatus']?.toString() ?? json['from_status']?.toString(),
      note: json['note']?.toString(),
      proposedStartAt: json['proposedStartAt']?.toString() ??
          json['proposed_start_at']?.toString(),
    );
  }
}

class SpaAppointmentRequest {
  const SpaAppointmentRequest({
    required this.id,
    required this.serviceName,
    required this.preferredStartAt,
    required this.customerName,
    required this.status,
    required this.createdAt,
    this.preferredEndAt,
    this.durationMinutes,
    this.customerPhone,
    this.customerEmail,
    this.proposedStartAt,
    this.merchantNote,
    this.decisionHistory = const [],
  });

  final String id;
  final String serviceName;
  final String preferredStartAt;
  final String? preferredEndAt;
  final int? durationMinutes;
  final String customerName;
  final String? customerPhone;
  final String? customerEmail;
  final String status;
  final String? proposedStartAt;
  final String? merchantNote;
  final String createdAt;
  final List<SpaAppointmentDecision> decisionHistory;

  /// Instant in UTC (storage). UI formats via Caracas (UTC-4).
  DateTime? get startUtc {
    final parsed = DateTime.tryParse(preferredStartAt);
    return parsed?.toUtc();
  }

  DateTime? get endUtc {
    final raw = preferredEndAt;
    if (raw != null && raw.isNotEmpty) {
      return DateTime.tryParse(raw)?.toUtc();
    }
    final start = startUtc;
    if (start == null) return null;
    final minutes = durationMinutes ?? 60;
    return start.add(Duration(minutes: minutes));
  }

  /// Caracas wall clock (UTC-4, no DST) for calendar day filters + labels.
  /// Returned as a naive local DateTime so day bounds do not shift with the
  /// browser timezone (comparing UTC-flagged walls vs local midnights broke
  /// the day filter outside Venezuela).
  DateTime? get startLocal {
    final start = startUtc;
    if (start == null) return null;
    final caracas = start.subtract(const Duration(hours: 4));
    return DateTime(
      caracas.year,
      caracas.month,
      caracas.day,
      caracas.hour,
      caracas.minute,
    );
  }

  DateTime? get endLocal {
    final end = endUtc;
    if (end == null) return null;
    final caracas = end.subtract(const Duration(hours: 4));
    return DateTime(
      caracas.year,
      caracas.month,
      caracas.day,
      caracas.hour,
      caracas.minute,
    );
  }

  factory SpaAppointmentRequest.fromJson(Map<String, dynamic> json) {
    final historyRaw = json['decisionHistory'] ?? json['decision_history'];
    final history = historyRaw is List
        ? historyRaw
            .whereType<Map>()
            .map(
              (row) => SpaAppointmentDecision.fromJson(
                Map<String, dynamic>.from(row),
              ),
            )
            .toList(growable: false)
        : const <SpaAppointmentDecision>[];

    return SpaAppointmentRequest(
      id: (json['id'] ?? '').toString(),
      serviceName: (json['serviceName'] ?? json['service_name'] ?? 'Servicio')
          .toString(),
      preferredStartAt:
          (json['preferredStartAt'] ?? json['preferred_start_at'] ?? '')
              .toString(),
      preferredEndAt:
          json['preferredEndAt']?.toString() ?? json['preferred_end_at']?.toString(),
      durationMinutes: int.tryParse(
        '${json['durationMinutes'] ?? json['duration_minutes'] ?? ''}',
      ),
      customerName:
          (json['customerName'] ?? json['customer_name'] ?? 'Cliente').toString(),
      customerPhone: json['customerPhone']?.toString() ??
          json['customer_phone']?.toString(),
      customerEmail: json['customerEmail']?.toString() ??
          json['customer_email']?.toString(),
      status: (json['status'] ?? 'pending').toString(),
      proposedStartAt: json['proposedStartAt']?.toString() ??
          json['proposed_start_at']?.toString(),
      merchantNote:
          json['merchantNote']?.toString() ?? json['merchant_note']?.toString(),
      createdAt: (json['createdAt'] ?? json['created_at'] ?? '').toString(),
      decisionHistory: history,
    );
  }
}

class SpaAppointmentNotification {
  const SpaAppointmentNotification({
    required this.id,
    required this.appointmentId,
    required this.channel,
    required this.eventType,
    required this.body,
    required this.createdAt,
  });

  final String id;
  final String appointmentId;
  final String channel;
  final String eventType;
  final String body;
  final String createdAt;

  factory SpaAppointmentNotification.fromJson(Map<String, dynamic> json) {
    return SpaAppointmentNotification(
      id: (json['id'] ?? '').toString(),
      appointmentId: (json['appointmentId'] ?? json['appointment_id'] ?? '')
          .toString(),
      channel: (json['channel'] ?? '').toString(),
      eventType: (json['eventType'] ?? json['event_type'] ?? '').toString(),
      body: (json['body'] ?? '').toString(),
      createdAt: (json['createdAt'] ?? json['created_at'] ?? '').toString(),
    );
  }
}

class SpaAppointmentsInbox {
  const SpaAppointmentsInbox({
    required this.appointments,
    required this.notifications,
  });

  final List<SpaAppointmentRequest> appointments;
  final List<SpaAppointmentNotification> notifications;
}

/// Merchant panel API for Spa appointments (JWT → Next `/api/panel/citas`).
class SpaAppointmentsService {
  SpaAppointmentsService._();

  static String? get _accessToken =>
      Supabase.instance.client.auth.currentSession?.accessToken;

  static Uri _uri(String path, [Map<String, String>? query]) {
    final base = AppLinks.apiBaseUrl;
    return Uri.parse('$base$path').replace(queryParameters: query);
  }

  static Never _rethrowNetwork(Object error, StackTrace stack) {
    final raw = error.toString();
    if (raw.contains('Failed to fetch') ||
        raw.contains('ClientException') ||
        raw.contains('SocketException') ||
        raw.contains('XMLHttpRequest')) {
      Error.throwWithStackTrace(
        StateError(
          'No se pudo contactar la API de citas (CORS/red). Reintenta en unos segundos.',
        ),
        stack,
      );
    }
    Error.throwWithStackTrace(error, stack);
  }

  static Future<SpaAppointmentsInbox> list(String comercioId) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    late final http.Response res;
    try {
      res = await http.get(
        _uri('/api/panel/citas', {'comercioId': comercioId}),
        headers: {'Authorization': 'Bearer $token'},
      );
    } catch (error, stack) {
      _rethrowNetwork(error, stack);
    }
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      throw StateError(
        (body is Map ? body['error'] : null)?.toString() ??
            'No se pudieron cargar las citas (${res.statusCode})',
      );
    }
    final appointments = ((body['appointments'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (row) => SpaAppointmentRequest.fromJson(
            Map<String, dynamic>.from(row),
          ),
        )
        .toList(growable: false);
    final notifications = ((body['notifications'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (row) => SpaAppointmentNotification.fromJson(
            Map<String, dynamic>.from(row),
          ),
        )
        .toList(growable: false);
    return SpaAppointmentsInbox(
      appointments: appointments,
      notifications: notifications,
    );
  }

  static Future<SpaCreateAppointmentResult> create({
    required String comercioId,
    required String serviceName,
    required String preferredStartAt,
    required String customerName,
    int durationMinutes = 60,
    String? serviceProductId,
    String? customerPhone,
    String? customerEmail,
    String? customerNotes,
    String? merchantNote,
    /// Immediate notification: auto | manual | none
    String customerNotifyMode = 'auto',
    bool notifyCustomer = true,
    bool notifyOwner = true,
    List<int> customerOffsetsMinutes = const [30],
    List<int> ownerOffsetsMinutes = const [30],
  }) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    late final http.Response res;
    try {
      res = await http.post(
        _uri('/api/panel/citas'),
        headers: {
          'Authorization': 'Bearer $token',
          'Content-Type': 'application/json',
        },
        body: jsonEncode({
          'comercioId': comercioId,
          'serviceName': serviceName,
          'preferredStartAt': preferredStartAt,
          'durationMinutes': durationMinutes,
          'customerName': customerName,
          if (serviceProductId != null && serviceProductId.trim().isNotEmpty)
            'serviceProductId': serviceProductId.trim(),
          if (customerPhone != null && customerPhone.trim().isNotEmpty)
            'customerPhone': customerPhone.trim(),
          if (customerEmail != null && customerEmail.trim().isNotEmpty)
            'customerEmail': customerEmail.trim(),
          if (customerNotes != null && customerNotes.trim().isNotEmpty)
            'customerNotes': customerNotes.trim(),
          if (merchantNote != null && merchantNote.trim().isNotEmpty)
            'merchantNote': merchantNote.trim(),
          'customerNotifyMode': customerNotifyMode,
          'notifyCustomer': notifyCustomer,
          'notifyOwner': notifyOwner,
          'customerOffsetsMinutes': customerOffsetsMinutes,
          'ownerOffsetsMinutes': ownerOffsetsMinutes,
        }),
      );
    } catch (error, stack) {
      _rethrowNetwork(error, stack);
    }
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      final code = (body is Map ? body['error'] : null)?.toString() ?? '';
      if (code == 'slot_unavailable') {
        throw StateError('slot_unavailable');
      }
      if (code == 'customer_contact_required') {
        throw StateError('customer_contact_required');
      }
      if (code == 'customer_phone_required') {
        throw StateError('customer_phone_required');
      }
      if (code == 'customer_reminder_required') {
        throw StateError('customer_reminder_required');
      }
      if (code == 'owner_reminder_required') {
        throw StateError('owner_reminder_required');
      }
      if (code == 'preferred_in_past') {
        throw StateError('preferred_in_past');
      }
      if (code == 'missing_fields') {
        throw StateError('missing_fields');
      }
      throw StateError(
        code.isNotEmpty ? code : 'No se pudo crear la cita (${res.statusCode})',
      );
    }
    final notifyRaw = body['customerNotify'];
    return SpaCreateAppointmentResult(
      appointmentId: (body['appointment'] is Map
              ? (body['appointment'] as Map)['id']
              : null)
          ?.toString(),
      customerNotify: notifyRaw is Map
          ? SpaCustomerNotifyResult.fromJson(
              Map<String, dynamic>.from(notifyRaw),
            )
          : null,
    );
  }

  static Future<void> decide({
    required String comercioId,
    required String appointmentId,
    required String action,
    String? proposedStartAt,
    String? merchantNote,
  }) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.patch(
      _uri('/api/panel/citas'),
      headers: {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      },
      body: jsonEncode({
        'comercioId': comercioId,
        'appointmentId': appointmentId,
        'action': action,
        if (proposedStartAt != null) 'proposedStartAt': proposedStartAt,
        if (merchantNote != null) 'merchantNote': merchantNote,
      }),
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      final code = (body is Map ? body['error'] : null)?.toString() ?? '';
      if (code == 'slot_unavailable') {
        throw StateError('slot_unavailable');
      }
      if (code == 'invalid_transition') {
        throw StateError('invalid_transition');
      }
      throw StateError(
        code.isNotEmpty ? code : 'No se pudo actualizar (${res.statusCode})',
      );
    }
  }
}
