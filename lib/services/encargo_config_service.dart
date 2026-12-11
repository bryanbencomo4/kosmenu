import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:kosmenu_app/core/constants.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class EncargoCommerceConfig {
  const EncargoCommerceConfig({
    required this.activo,
    required this.antelacionDias,
    required this.capacidadDiaria,
    required this.cobro,
    required this.adelantoPorcentaje,
    required this.slotMinutos,
  });

  final bool activo;
  final int antelacionDias;
  /// null = unlimited
  final int? capacidadDiaria;
  final String cobro; // total | adelanto | despues
  final int adelantoPorcentaje;
  final int slotMinutos;

  factory EncargoCommerceConfig.fromJson(Map<String, dynamic> json) {
    final capacidadRaw = json['capacidad_diaria'];
    final capacidad = capacidadRaw is num
        ? capacidadRaw.round()
        : int.tryParse(capacidadRaw?.toString() ?? '');
    final cobro = (json['cobro']?.toString().trim().toLowerCase() ?? 'total');
    final slotRaw = json['slot_minutos'];
    final slot = slotRaw is num
        ? slotRaw.round()
        : int.tryParse(slotRaw?.toString() ?? '') ?? 30;
    return EncargoCommerceConfig(
      activo: json['activo'] == true,
      antelacionDias: () {
        final raw = json['antelacion_dias'];
        final n = raw is num
            ? raw.round()
            : int.tryParse(raw?.toString() ?? '') ?? 2;
        return n.clamp(0, 90);
      }(),
      capacidadDiaria: capacidad == null || capacidad <= 0 ? null : capacidad,
      cobro: cobro == 'adelanto' || cobro == 'despues' || cobro == 'total'
          ? cobro
          : 'total',
      adelantoPorcentaje: () {
        final raw = json['adelanto_porcentaje'];
        final n = raw is num
            ? raw.round()
            : int.tryParse(raw?.toString() ?? '') ?? 50;
        return n.clamp(1, 100);
      }(),
      slotMinutos: const {15, 30, 60}.contains(slot) ? slot : 30,
    );
  }

  Map<String, dynamic> toJson() => {
    'activo': activo,
    'antelacion_dias': antelacionDias,
    'capacidad_diaria': capacidadDiaria,
    'cobro': cobro,
    'adelanto_porcentaje': adelantoPorcentaje,
    'slot_minutos': slotMinutos,
  };

  EncargoCommerceConfig copyWith({
    bool? activo,
    int? antelacionDias,
    int? capacidadDiaria,
    bool clearCapacidad = false,
    String? cobro,
    int? adelantoPorcentaje,
    int? slotMinutos,
  }) {
    return EncargoCommerceConfig(
      activo: activo ?? this.activo,
      antelacionDias: antelacionDias ?? this.antelacionDias,
      capacidadDiaria: clearCapacidad
          ? null
          : (capacidadDiaria ?? this.capacidadDiaria),
      cobro: cobro ?? this.cobro,
      adelantoPorcentaje: adelantoPorcentaje ?? this.adelantoPorcentaje,
      slotMinutos: slotMinutos ?? this.slotMinutos,
    );
  }
}

/// Merchant panel API for pedidos por encargo (JWT → `/api/panel/encargo-config`).
class EncargoConfigService {
  EncargoConfigService._();

  static String? get _accessToken =>
      Supabase.instance.client.auth.currentSession?.accessToken;

  static Uri _uri(String path, [Map<String, String>? query]) {
    final base = AppLinks.apiBaseUrl;
    return Uri.parse('$base$path').replace(queryParameters: query);
  }

  static Future<EncargoCommerceConfig> load(String comercioId) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.get(
      _uri('/api/panel/encargo-config', {'comercioId': comercioId}),
      headers: {'Authorization': 'Bearer $token'},
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      throw StateError(
        (body is Map ? body['error'] : null)?.toString() ??
            'No se pudo cargar la config de encargos (${res.statusCode})',
      );
    }
    final encargo = body['encargo'];
    if (encargo is! Map) {
      throw StateError('Respuesta inválida de encargos');
    }
    return EncargoCommerceConfig.fromJson(Map<String, dynamic>.from(encargo));
  }

  static Future<EncargoCommerceConfig> save({
    required String comercioId,
    required EncargoCommerceConfig encargo,
  }) async {
    final token = _accessToken;
    if (token == null || token.isEmpty) {
      throw StateError('Sesión requerida');
    }
    final res = await http.put(
      _uri('/api/panel/encargo-config'),
      headers: {
        'Authorization': 'Bearer $token',
        'Content-Type': 'application/json',
      },
      body: jsonEncode({
        'comercioId': comercioId,
        'encargo': encargo.toJson(),
      }),
    );
    final body = jsonDecode(res.body.isEmpty ? '{}' : res.body);
    if (res.statusCode != 200 || body is! Map || body['ok'] != true) {
      throw StateError(
        (body is Map ? body['error'] : null)?.toString() ??
            'No se pudo guardar la config de encargos (${res.statusCode})',
      );
    }
    final saved = body['encargo'];
    if (saved is! Map) return encargo;
    return EncargoCommerceConfig.fromJson(Map<String, dynamic>.from(saved));
  }
}
