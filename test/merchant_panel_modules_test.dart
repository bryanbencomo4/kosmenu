import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kosmenu_app/core/constants.dart';
import 'package:kosmenu_app/models/business_schedule.dart';
import 'package:kosmenu_app/models/comercio.dart';
import 'package:kosmenu_app/models/merchant_panel.dart';
import 'package:kosmenu_app/models/pedido.dart';
import 'package:kosmenu_app/services/merchant_session.dart';
import 'package:kosmenu_app/widgets/merchant_dashboard_home.dart';
import 'package:kosmenu_app/widgets/merchant_dashboard_pages.dart';

void main() {
  testWidgets('stepper settings sections open independently', (
    WidgetTester tester,
  ) async {
    var profileOpens = 0;
    var appearanceOpens = 0;
    var paymentsOpen = 0;
    var operationsOpens = 0;
    var kioskHomeOpens = 0;
    var deliveryOpens = 0;
    var conversationsOpens = 0;
    await tester.binding.setSurfaceSize(const Size(800, 1600));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: MerchantSettingsHub(
            comercio: const ComercioModel(id: 'shop-1', nombre: 'Mi negocio'),
            planName: 'Menú Digital',
            hoursSubtitle: 'Horario configurado',
            accountEmail: 'dueño@elmenuxfa.com',
            onOpenBusiness: () => profileOpens++,
            onOpenAppearance: () => appearanceOpens++,
            onOpenPayments: () => paymentsOpen++,
            onOpenOperations: () => operationsOpens++,
            onOpenHours: () {},
            onOpenPlan: () {},
            onOpenUsers: () {},
            onOpenAccount: () {},
            onOpenKioskHome: () => kioskHomeOpens++,
            onOpenDelivery: () => deliveryOpens++,
            onOpenConversations: () => conversationsOpens++,
          ),
        ),
      ),
    );

    await tester.tap(find.text('Información del negocio'));
    expect(profileOpens, 1);
    expect(appearanceOpens, 0);
    await tester.tap(find.text('Logo y apariencia'));
    expect(appearanceOpens, 1);

    await tester.tap(find.text('Cobros y tasa'));
    expect(paymentsOpen, 1);

    await tester.tap(find.text('Operación y WhatsApp'));
    expect(operationsOpens, 1);

    await tester.tap(find.text('Pantalla de inicio'));
    expect(kioskHomeOpens, 1);
    await tester.tap(find.text('Delivery'));
    expect(deliveryOpens, 1);
    await tester.tap(find.text('Conversaciones del asistente'));
    expect(conversationsOpens, 1);
  });

  test('nav title for sales tools is honest', () {
    expect(MerchantNavDestination.marketing.title, 'Herramientas de venta');
  });

  test('QR public URL includes src=qr', () {
    expect(AppLinks.publicMenuQrByComercio('demo'), contains('?src=qr'));
    expect(AppLinks.publicMenuByComercio('demo'), isNot(contains('src=qr')));
  });

  test('schedule reports closed and next open', () {
    final schedule = BusinessSchedule(
      days: {
        for (final key in BusinessSchedule.keys)
          key: const BusinessDaySchedule(open: false),
        'monday': const BusinessDaySchedule(
          open: true,
          ranges: [
            BusinessHoursRange(start: '08:00', end: '12:00'),
            BusinessHoursRange(start: '18:00', end: '23:00'),
          ],
        ),
      },
    );

    final mondayMorning = DateTime.utc(2026, 9, 14, 13, 30); // 09:30 Caracas
    final statusOpen = schedule.statusAt(mondayMorning);
    expect(statusOpen.isOpen, isTrue);

    final mondayAfternoon = DateTime.utc(2026, 9, 14, 18, 0); // 14:00 Caracas
    final statusClosed = schedule.statusAt(mondayAfternoon);
    expect(statusClosed.isOpen, isFalse);
    expect(statusClosed.caption, contains('Cerrado'));
    expect(statusClosed.nextOpenLabel, contains('hoy'));
  });

  test('unconfigured schedule does not pretend to be closed', () {
    final status = BusinessSchedule.empty().statusAt();
    expect(status.configured, isFalse);
    expect(status.isOpen, isFalse);
  });

  test('clients are grouped with totals instead of last order only', () {
    final orders = [
      PedidoModel(
        id: '1',
        comercioId: 'c1',
        orderId: '#00123',
        nombreCliente: 'Ana',
        clientePhone: '4120000000',
        total: 10,
        createdAt: DateTime(2026, 9, 10),
      ),
      PedidoModel(
        id: '2',
        comercioId: 'c1',
        orderId: '#00118',
        nombreCliente: 'Ana',
        clientePhone: '4120000000',
        total: 20,
        createdAt: DateTime(2026, 9, 12),
      ),
    ];
    final clients = MerchantClient.fromOrders(orders);
    expect(clients, hasLength(1));
    expect(clients.first.orderCount, 2);
    expect(clients.first.totalSpent, 30);
    expect(clients.first.recentOrders.first.orderId, '#00118');
  });

  test('credit history labels real reasons', () {
    final tx = AiCreditTransaction.fromMap({
      'id': 't1',
      'type': 'debit',
      'amount': 1,
      'reason': 'ai_image_generation_queue',
      'metadata': {'product_name': 'hamburguesa'},
      'created_at': '2026-09-17T12:00:00Z',
    });
    expect(tx.title, 'Foto con IA · hamburguesa');
    expect(tx.isCredit, isFalse);

    final description = AiCreditTransaction.fromMap({
      'id': 't2',
      'type': 'debit',
      'amount': 1,
      'reason': 'product_description_generation',
      'metadata': {'product_name': 'arepa'},
      'created_at': '2026-09-17T12:00:00Z',
    });
    expect(description.title, 'Descripción con IA · arepa');
  });

  test('12h labels and split ranges match the public menu contract', () {
    expect(BusinessSchedule.formatHour('12:00'), '12:00 PM');
    expect(BusinessSchedule.formatHour('15:00'), '3:00 PM');
    expect(BusinessSchedule.formatHour('18:00'), '6:00 PM');
    expect(BusinessSchedule.formatHour('22:00'), '10:00 PM');
  });

  test('new restaurant analytics stay empty instead of zeros pretending to be live', () {
    const empty = MenuAnalyticsSummary();
    expect(empty.hasTraffic, isFalse);
    expect(MerchantClient.fromOrders(const []), isEmpty);
    final parsed = MenuAnalyticsSummary.fromMap(null);
    expect(parsed.visits, 0);
    expect(parsed.hasTraffic, isFalse);
  });

  test('active restaurant funnel maps visits to conversion', () {
    final analytics = MenuAnalyticsSummary.fromMap({
      'visits': 1200,
      'product_views': 450,
      'add_to_cart': 120,
      'orders': 50,
      'conversion': 4.1,
      'avg_ticket': 18.5,
      'repeat_customers': 12,
      'top_viewed': [
        {'product_id': 'p1', 'name': 'Hamburguesa clásica', 'views': 90},
      ],
    });
    expect(analytics.hasTraffic, isTrue);
    expect(analytics.productViews, 450);
    expect(analytics.addToCart, 120);
    expect(analytics.conversion, 4.1);
    expect(analytics.topViewed.single.name, 'Hamburguesa clásica');
  });

  test('roles hide the right destinations and mutations', () {
    MerchantSession.set(role: MerchantStaffRole.caja, isOwner: false);
    expect(MerchantSession.canManageCatalog, isFalse);
    expect(MerchantSession.canSeeClients, isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.stats), isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.orders), isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.assistant), isFalse);

    MerchantSession.set(role: MerchantStaffRole.cocina, isOwner: false);
    expect(MerchantSession.canSeeSalesKpis, isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.settings), isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.orders), isTrue);

    MerchantSession.set(role: MerchantStaffRole.marketing, isOwner: false);
    expect(MerchantSession.canSeeStats, isTrue);
    expect(MerchantSession.canSeeMarketing, isTrue);
    expect(MerchantSession.canManageCatalog, isFalse);
    expect(MerchantSession.canManageStaff, isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.digitalMenu), isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.assistant), isFalse);

    MerchantSession.set(role: MerchantStaffRole.mesero, isOwner: false);
    expect(MerchantSession.isMesero, isTrue);
    expect(MerchantSession.canTakeAssistedOrders, isTrue);
    expect(MerchantSession.canManageCatalog, isFalse);
    expect(MerchantSession.canManageStaff, isFalse);
    expect(MerchantSession.canSeeClients, isFalse);
    expect(MerchantSession.canSeeSalesKpis, isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.home), isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.orders), isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.settings), isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.products), isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.assistant), isFalse);

    expect(MerchantStaffRoleUi.fromRaw('mesero'), MerchantStaffRole.mesero);
    expect(MerchantStaffRoleUi.fromRaw('mesero').hint, contains('asistidos'));

    MerchantSession.clear();
    expect(MerchantSession.canManageCatalog, isTrue);
    expect(MerchantSession.canTakeAssistedOrders, isTrue);
    expect(MerchantSession.canSeeAssistant, isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.assistant), isTrue);
    expect(MerchantNavDestination.assistant.title, 'Asistente IA');
  });

  test('spa template gates citas and keeps assistant admin-only', () {
    MerchantSession.clear();
    MerchantSession.set(
      role: MerchantStaffRole.administrador,
      isOwner: true,
      operationTemplate: 'spa',
    );
    expect(MerchantSession.isSpa, isTrue);
    expect(MerchantSession.canSeeAppointments, isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.appointments), isTrue);
    expect(MerchantSession.canSeeAssistant, isTrue);
    expect(MerchantSession.canOpen(MerchantNavDestination.assistant), isTrue);
    expect(MerchantSession.canSeeOrders, isFalse);
    expect(MerchantSession.canSeeMarketing, isFalse);

    MerchantSession.set(
      role: MerchantStaffRole.caja,
      isOwner: false,
      operationTemplate: 'spa',
    );
    expect(MerchantSession.canSeeAppointments, isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.appointments), isFalse);
    expect(MerchantSession.canSeeAssistant, isFalse);
    expect(MerchantSession.canOpen(MerchantNavDestination.assistant), isFalse);

    MerchantSession.clear();
  });
}
