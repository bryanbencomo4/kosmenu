import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/services/encargo_config_service.dart';
import 'package:kosmenu_app/services/merchant_session.dart';

/// Merchant settings: antelación, cobro y capacidad de pedidos por encargo.
class EncargoConfigScreen extends StatefulWidget {
  const EncargoConfigScreen({super.key});

  @override
  State<EncargoConfigScreen> createState() => _EncargoConfigScreenState();
}

class _EncargoConfigScreenState extends State<EncargoConfigScreen> {
  static const _purple = Color(0xFF6D28D9);

  EncargoCommerceConfig? _config;
  bool _loading = true;
  bool _saving = false;
  String? _error;
  final _capacidadController = TextEditingController();

  bool get _canEdit => MerchantSession.canManageSettings;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _capacidadController.dispose();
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
    });
    try {
      final config = await EncargoConfigService.load(comercioId);
      if (!mounted) return;
      _capacidadController.text = config.capacidadDiaria?.toString() ?? '';
      setState(() {
        _config = config;
        _loading = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = error.toString().replaceFirst('Bad state: ', '');
      });
    }
  }

  Future<void> _save() async {
    if (!_canEdit) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            MerchantSession.deniedMessage('cambiar encargos'),
          ),
        ),
      );
      return;
    }
    final current = _config;
    if (current == null) return;
    final comercioId = SupabaseConfig.currentComercioId.trim();
    if (comercioId.isEmpty) return;

    final capacidadRaw = _capacidadController.text.trim();
    final capacidad = capacidadRaw.isEmpty
        ? null
        : int.tryParse(capacidadRaw);
    if (capacidadRaw.isNotEmpty && (capacidad == null || capacidad <= 0)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Capacidad diaria: deja vacío o un número mayor a 0.'),
        ),
      );
      return;
    }

    final next = current.copyWith(
      capacidadDiaria: capacidad,
      clearCapacidad: capacidad == null,
    );

    setState(() => _saving = true);
    try {
      final saved = await EncargoConfigService.save(
        comercioId: comercioId,
        encargo: next,
      );
      if (!mounted) return;
      _capacidadController.text = saved.capacidadDiaria?.toString() ?? '';
      setState(() {
        _config = saved;
        _saving = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Configuración de encargos guardada.')),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() => _saving = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            error.toString().replaceFirst('Bad state: ', ''),
          ),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final config = _config;
    return Scaffold(
      backgroundColor: const Color(0xFFF7F7FB),
      appBar: AppBar(
        title: Text(
          'Pedidos por encargo',
          style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
        ),
        actions: [
          if (!_loading && config != null)
            TextButton(
              onPressed: _saving || !_canEdit ? null : _save,
              child: _saving
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(
                      'Guardar',
                      style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
                    ),
            ),
        ],
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : _error != null && config == null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      _error!,
                      textAlign: TextAlign.center,
                      style: GoogleFonts.manrope(),
                    ),
                    const SizedBox(height: 12),
                    FilledButton(
                      onPressed: _load,
                      child: const Text('Reintentar'),
                    ),
                  ],
                ),
              ),
            )
          : ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
              children: [
                Text(
                  'Activa encargos en el negocio y define antelación, cobro y cupo. Luego marca cada producto como “Por encargo” en su ficha.',
                  style: GoogleFonts.manrope(
                    color: const Color(0xFF5E6282),
                    height: 1.4,
                  ),
                ),
                const SizedBox(height: 16),
                _Card(
                  child: SwitchListTile.adaptive(
                    contentPadding: EdgeInsets.zero,
                    value: config!.activo,
                    activeThumbColor: _purple,
                    onChanged: !_canEdit || _saving
                        ? null
                        : (value) => setState(
                            () => _config = config.copyWith(activo: value),
                          ),
                    title: Text(
                      'Activar encargos en este negocio',
                      style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
                    ),
                    subtitle: Text(
                      'Sin esto, los productos marcados por encargo no piden fecha.',
                      style: GoogleFonts.manrope(
                        fontSize: 12.5,
                        color: const Color(0xFF5E6282),
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                _Card(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Antelación mínima',
                        style: GoogleFonts.manrope(
                          fontWeight: FontWeight.w800,
                          fontSize: 15,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Cuántos días antes puede pedir el cliente (0 = mismo día si hay horario).',
                        style: GoogleFonts.manrope(
                          fontSize: 12.5,
                          color: const Color(0xFF5E6282),
                        ),
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          IconButton.filledTonal(
                            onPressed: !_canEdit ||
                                    _saving ||
                                    config.antelacionDias <= 0
                                ? null
                                : () => setState(
                                    () => _config = config.copyWith(
                                      antelacionDias:
                                          config.antelacionDias - 1,
                                    ),
                                  ),
                            icon: const Icon(Icons.remove),
                          ),
                          Expanded(
                            child: Text(
                              config.antelacionDias == 0
                                  ? 'Mismo día'
                                  : '${config.antelacionDias} día${config.antelacionDias == 1 ? '' : 's'}',
                              textAlign: TextAlign.center,
                              style: GoogleFonts.manrope(
                                fontWeight: FontWeight.w900,
                                fontSize: 18,
                              ),
                            ),
                          ),
                          IconButton.filledTonal(
                            onPressed: !_canEdit ||
                                    _saving ||
                                    config.antelacionDias >= 90
                                ? null
                                : () => setState(
                                    () => _config = config.copyWith(
                                      antelacionDias:
                                          config.antelacionDias + 1,
                                    ),
                                  ),
                            icon: const Icon(Icons.add),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                _Card(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Cómo se cobra',
                        style: GoogleFonts.manrope(
                          fontWeight: FontWeight.w800,
                          fontSize: 15,
                        ),
                      ),
                      const SizedBox(height: 10),
                      for (final option in const [
                        (
                          'total',
                          'Cobrar todo ahora',
                          'El cliente paga el total al pedir',
                        ),
                        (
                          'adelanto',
                          'Adelanto + saldo',
                          'Paga un % ahora y el resto al entregar',
                        ),
                        (
                          'despues',
                          'Cobrar al entregar',
                          'Los encargos se cobran en la entrega',
                        ),
                      ]) ...[
                        Material(
                          color: config.cobro == option.$1
                              ? const Color(0xFFF3E8FF)
                              : const Color(0xFFF3F4F8),
                          borderRadius: BorderRadius.circular(14),
                          child: InkWell(
                            borderRadius: BorderRadius.circular(14),
                            onTap: !_canEdit || _saving
                                ? null
                                : () => setState(
                                    () => _config = config.copyWith(
                                      cobro: option.$1,
                                    ),
                                  ),
                            child: Padding(
                              padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                              child: Row(
                                children: [
                                  Icon(
                                    config.cobro == option.$1
                                        ? Icons.check_circle_rounded
                                        : Icons.circle_outlined,
                                    color: config.cobro == option.$1
                                        ? _purple
                                        : const Color(0xFF94A3B8),
                                    size: 22,
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          option.$2,
                                          style: GoogleFonts.manrope(
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        Text(
                                          option.$3,
                                          style: GoogleFonts.manrope(
                                            fontSize: 12,
                                            color: const Color(0xFF5E6282),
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
                        const SizedBox(height: 8),
                      ],
                      if (config.cobro == 'adelanto') ...[
                        const SizedBox(height: 8),
                        Text(
                          'Porcentaje de adelanto: ${config.adelantoPorcentaje}%',
                          style: GoogleFonts.manrope(
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        Slider(
                          value: config.adelantoPorcentaje.toDouble(),
                          min: 10,
                          max: 90,
                          divisions: 16,
                          label: '${config.adelantoPorcentaje}%',
                          activeColor: _purple,
                          onChanged: !_canEdit || _saving
                              ? null
                              : (value) => setState(
                                  () => _config = config.copyWith(
                                    adelantoPorcentaje: value.round(),
                                  ),
                                ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                _Card(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Capacidad diaria',
                        style: GoogleFonts.manrope(
                          fontWeight: FontWeight.w800,
                          fontSize: 15,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Máximo de líneas por encargo por día. Vacío = sin límite.',
                        style: GoogleFonts.manrope(
                          fontSize: 12.5,
                          color: const Color(0xFF5E6282),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextField(
                        controller: _capacidadController,
                        enabled: _canEdit && !_saving,
                        keyboardType: TextInputType.number,
                        inputFormatters: [
                          FilteringTextInputFormatter.digitsOnly,
                        ],
                        decoration: InputDecoration(
                          hintText: 'Sin límite',
                          filled: true,
                          fillColor: const Color(0xFFF3F4F8),
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(14),
                            borderSide: BorderSide.none,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                _Card(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Intervalo de horas',
                        style: GoogleFonts.manrope(
                          fontWeight: FontWeight.w800,
                          fontSize: 15,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        children: [
                          for (final minutes in const [15, 30, 60])
                            ChoiceChip(
                              label: Text(
                                minutes == 60 ? '1 hora' : '$minutes min',
                              ),
                              selected: config.slotMinutos == minutes,
                              onSelected: !_canEdit || _saving
                                  ? null
                                  : (_) => setState(
                                      () => _config = config.copyWith(
                                        slotMinutos: minutes,
                                      ),
                                    ),
                            ),
                        ],
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: _saving || !_canEdit ? null : _save,
                  style: FilledButton.styleFrom(
                    backgroundColor: _purple,
                    minimumSize: const Size.fromHeight(48),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                  child: Text(
                    'Guardar cambios',
                    style: GoogleFonts.manrope(fontWeight: FontWeight.w800),
                  ),
                ),
              ],
            ),
    );
  }
}

class _Card extends StatelessWidget {
  const _Card({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        boxShadow: const [
          BoxShadow(
            color: Color(0x140F172A),
            blurRadius: 16,
            offset: Offset(0, 8),
          ),
        ],
      ),
      child: child,
    );
  }
}
