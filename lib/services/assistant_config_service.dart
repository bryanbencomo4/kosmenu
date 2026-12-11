import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:kosmenu_app/core/constants.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class AssistantComponentMeta {
  const AssistantComponentMeta({
    required this.key,
    required this.label,
    required this.description,
  });

  final String key;
  final String label;
  final String description;

  factory AssistantComponentMeta.fromJson(Map<String, dynamic> json) {
    return AssistantComponentMeta(
      key: (json['key'] ?? '').toString(),
      label: (json['label'] ?? json['key'] ?? '').toString(),
      description: (json['description'] ?? '').toString(),
    );
  }
}

class AssistantTemplateCatalogItem {
  const AssistantTemplateCatalogItem({
    required this.key,
    required this.label,
    required this.available,
    required this.blurb,
  });

  final String key;
  final String label;
  final bool available;
  final String blurb;

  factory AssistantTemplateCatalogItem.fromJson(Map<String, dynamic> json) {
    return AssistantTemplateCatalogItem(
      key: (json['key'] ?? '').toString(),
      label: (json['label'] ?? json['key'] ?? '').toString(),
      available: json['available'] == true,
      blurb: (json['blurb'] ?? '').toString(),
    );
  }
}

class AssistantConfigSnapshot {
  const AssistantConfigSnapshot({
    required this.comercioId,
    required this.canWrite,
    required this.template,
    required this.instructions,
    required this.welcomeMessage,
    required this.components,
    required this.componentMeta,
    required this.templateCatalog,
    required this.instructionsMax,
    required this.welcomeMax,
    required this.channelNote,
    this.comercioNombre,
    this.comercioSlug,
    this.migrationPending = false,
  });

  final String comercioId;
  final String? comercioNombre;
  final String? comercioSlug;
  final bool canWrite;
  final bool migrationPending;
  final String template;
  final String instructions;
  final String welcomeMessage;
  final List<String> components;
  final List<AssistantComponentMeta> componentMeta;
  final List<AssistantTemplateCatalogItem> templateCatalog;
  final int instructionsMax;
  final int welcomeMax;
  final String channelNote;
}

class AssistantWaBinding {
  const AssistantWaBinding({
    required this.wasenderSessionId,
    required this.receptorDigits,
    this.migrationPending = false,
  });

  final String wasenderSessionId;
  final String receptorDigits;
  final bool migrationPending;
}

/// Merchant panel API for assistant builder (JWT → Next `/api/panel/asistente-config`).
class AssistantConfigService {
  AssistantConfigService._();

  static String? get _accessToken =>
      Supabase.instance.client.auth.currentSession?.accessToken;

  static Uri _uri(String path, [Map<String, String>? query]) {
    final base = AppLinks.apiBaseUrl;
    return Uri.parse('$base$path').replace(queryParameters: query);
  }

  static Future<AssistantConfigSnapshot> load(String comercioId) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.get(
      _uri('/api/panel/asistente-config', {'comercioId': comercioId}),
      headers: {'Authorization': 'Bearer $token'},
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      throw StateError(
        (body is Map ? body['error'] : null)?.toString() ??
            'No se pudo cargar el asistente (${res.statusCode})',
      );
    }
    final config = body['config'];
    if (config is! Map) {
      throw StateError('Respuesta incompleta del asistente');
    }
    final meta = body['meta'] is Map
        ? Map<String, dynamic>.from(body['meta'] as Map)
        : <String, dynamic>{};
    final limits = meta['limits'] is Map
        ? Map<String, dynamic>.from(meta['limits'] as Map)
        : <String, dynamic>{};
    final componentsRaw = config['components'];
    final components = componentsRaw is List
        ? componentsRaw.map((e) => e.toString()).toList(growable: false)
        : const <String>[];
    final componentMeta = ((meta['components'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (row) => AssistantComponentMeta.fromJson(
            Map<String, dynamic>.from(row),
          ),
        )
        .toList(growable: false);
    final templateCatalog = ((meta['templateCatalog'] as List?) ?? const [])
        .whereType<Map>()
        .map(
          (row) => AssistantTemplateCatalogItem.fromJson(
            Map<String, dynamic>.from(row),
          ),
        )
        .toList(growable: false);

    return AssistantConfigSnapshot(
      comercioId: (body['comercioId'] ?? comercioId).toString(),
      comercioNombre: body['comercioNombre']?.toString(),
      comercioSlug: body['comercioSlug']?.toString(),
      canWrite: body['canWrite'] == true,
      migrationPending: body['migrationPending'] == true,
      template: (config['template'] ?? 'restaurant').toString(),
      instructions: (config['instructions'] ?? '').toString(),
      welcomeMessage: (config['welcomeMessage'] ?? '').toString(),
      components: components,
      componentMeta: componentMeta,
      templateCatalog: templateCatalog,
      instructionsMax: int.tryParse('${limits['instructionsMax']}') ?? 800,
      welcomeMax: int.tryParse('${limits['welcomeMax']}') ?? 280,
      channelNote: (meta['channelNote'] ??
              'Configura el asistente web del comercio. No envía WhatsApp real.')
          .toString(),
    );
  }

  static Future<AssistantConfigSnapshot> save({
    required String comercioId,
    required String template,
    required String instructions,
    required String welcomeMessage,
    required List<String> components,
  }) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.put(
      _uri('/api/panel/asistente-config'),
      headers: {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      },
      body: jsonEncode({
        'comercioId': comercioId,
        'template': template,
        'instructions': instructions,
        'welcomeMessage': welcomeMessage,
        'components': components,
      }),
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      final code = (body is Map ? body['error'] : null)?.toString() ?? '';
      final message = (body is Map ? body['message'] : null)?.toString();
      if (code == 'forbidden_role') {
        throw StateError('Solo el administrador puede guardar el asistente.');
      }
      if (code == 'migration_pending') {
        throw StateError(
          message?.isNotEmpty == true
              ? message!
              : 'Migración pendiente: aún no se puede guardar.',
        );
      }
      throw StateError(
        message?.isNotEmpty == true
            ? message!
            : (code.isNotEmpty ? code : 'No se pudo guardar (${res.statusCode})'),
      );
    }
    // Reload to keep meta/limits/canWrite coherent with server.
    return load(comercioId);
  }

  static Future<AssistantWaBinding> loadWaBinding(String comercioId) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.get(
      _uri('/api/panel/asistente-wa-session', {'comercioId': comercioId}),
      headers: {'Authorization': 'Bearer $token'},
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode == 503 ||
        (body is Map &&
            (body['migrationPending'] == true ||
                body['error'] == 'migration_pending'))) {
      return const AssistantWaBinding(
        wasenderSessionId: '',
        receptorDigits: '',
        migrationPending: true,
      );
    }
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      return const AssistantWaBinding(
        wasenderSessionId: '',
        receptorDigits: '',
      );
    }
    final binding = body['binding'];
    if (binding is! Map) {
      return AssistantWaBinding(
        wasenderSessionId: '',
        receptorDigits: '',
        migrationPending: body['migrationPending'] == true,
      );
    }
    return AssistantWaBinding(
      wasenderSessionId: (binding['wasenderSessionId'] ?? '').toString(),
      receptorDigits: (binding['receptorDigits'] ?? '').toString(),
      migrationPending: body['migrationPending'] == true,
    );
  }

  static Future<AssistantWaBinding> saveWaBinding({
    required String comercioId,
    required String wasenderSessionId,
    String? receptorDigits,
  }) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.put(
      _uri('/api/panel/asistente-wa-session'),
      headers: {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      },
      body: jsonEncode({
        'comercioId': comercioId,
        'wasenderSessionId': wasenderSessionId.trim(),
        'receptorDigits':
            (receptorDigits ?? '').trim().isEmpty ? null : receptorDigits!.trim(),
      }),
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      final code = (body is Map ? body['error'] : null)?.toString() ?? '';
      if (code == 'binding_conflict') {
        throw StateError(
          'Esa sesión o receptor ya está asociado a otro comercio.',
        );
      }
      if (code == 'migration_pending') {
        throw StateError('Migración de asociación WhatsApp pendiente.');
      }
      throw StateError(
        code.isNotEmpty ? code : 'No se pudo guardar la asociación.',
      );
    }
    final binding = body['binding'];
    if (binding is! Map) {
      return const AssistantWaBinding(
        wasenderSessionId: '',
        receptorDigits: '',
      );
    }
    return AssistantWaBinding(
      wasenderSessionId: (binding['wasenderSessionId'] ?? '').toString(),
      receptorDigits: (binding['receptorDigits'] ?? '').toString(),
    );
  }

  static Future<void> clearWaBinding(String comercioId) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.delete(
      _uri('/api/panel/asistente-wa-session', {'comercioId': comercioId}),
      headers: {'Authorization': 'Bearer $token'},
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      throw StateError('No se pudo quitar la asociación.');
    }
  }
}
