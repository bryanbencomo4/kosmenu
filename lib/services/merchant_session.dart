import 'package:flutter/foundation.dart';
import 'package:kosmenu_app/models/merchant_panel.dart';
import 'package:kosmenu_app/widgets/merchant_dashboard_home.dart';

class MerchantSession {
  MerchantSession._();

  static MerchantStaffRole role = MerchantStaffRole.administrador;
  static bool isOwner = true;
  static String? operationTemplate;
  /// Lets the shell rebuild nav when template changes (e.g. Spa → Citas).
  static final ValueNotifier<String?> operationTemplateListenable =
      ValueNotifier<String?>(null);

  static void set({
    required MerchantStaffRole role,
    required bool isOwner,
    String? operationTemplate,
  }) {
    MerchantSession.role = role;
    MerchantSession.isOwner = isOwner;
    if (operationTemplate != null) {
      setOperationTemplate(operationTemplate);
    }
  }

  static void setOperationTemplate(String? template) {
    operationTemplate = template;
    if (operationTemplateListenable.value != template) {
      operationTemplateListenable.value = template;
    }
  }

  static void clear() {
    role = MerchantStaffRole.administrador;
    isOwner = true;
    operationTemplate = null;
    operationTemplateListenable.value = null;
  }

  static bool get isAdmin =>
      isOwner || role == MerchantStaffRole.administrador;

  static bool get isMesero => role == MerchantStaffRole.mesero;

  static bool get isSpa =>
      (operationTemplate ?? '').trim().toLowerCase() == 'spa';

  static bool get canManageCatalog => isAdmin;
  static bool get canManageStaff => isAdmin;
  static bool get canManageBilling => isAdmin;
  static bool get canManageHours => isAdmin;
  static bool get canManageSettings => isAdmin;
  static bool get canSeeClients =>
      isAdmin || role == MerchantStaffRole.caja;
  static bool get canSeeStats =>
      isAdmin || role == MerchantStaffRole.marketing;
  static bool get canSeeMarketing =>
      !isSpa && (isAdmin || role == MerchantStaffRole.marketing);
  static bool get canSeeSalesKpis =>
      isAdmin ||
      role == MerchantStaffRole.caja ||
      role == MerchantStaffRole.marketing;
  static bool get canSeeAppointments => isSpa && isAdmin;
  static bool get canSeeOrders => !isSpa;
  /// Builder: admin only (API also enforces canWrite).
  static bool get canSeeAssistant => isAdmin;

  /// Assisted / "modo mesero" order entry inside the same mobile/web app.
  static bool get canTakeAssistedOrders =>
      !isSpa && (isAdmin || role == MerchantStaffRole.mesero);

  static bool canOpen(MerchantNavDestination destination) {
    if (destination == MerchantNavDestination.appointments) {
      return canSeeAppointments;
    }
    if (destination == MerchantNavDestination.assistant) {
      return canSeeAssistant;
    }
    if (destination == MerchantNavDestination.marketing && isSpa) {
      return false;
    }
    if (destination == MerchantNavDestination.orders && isSpa) {
      return false;
    }
    if (isAdmin) return true;
    switch (role) {
      case MerchantStaffRole.caja:
        return destination == MerchantNavDestination.home ||
            destination == MerchantNavDestination.orders ||
            destination == MerchantNavDestination.clients;
      case MerchantStaffRole.cocina:
        return destination == MerchantNavDestination.home ||
            destination == MerchantNavDestination.orders;
      case MerchantStaffRole.marketing:
        return destination == MerchantNavDestination.home ||
            destination == MerchantNavDestination.digitalMenu ||
            destination == MerchantNavDestination.stats ||
            destination == MerchantNavDestination.marketing;
      case MerchantStaffRole.mesero:
        // Waiters only land on home and open the in-app assisted menu.
        return destination == MerchantNavDestination.home;
      case MerchantStaffRole.administrador:
        return true;
    }
  }

  static String deniedMessage(String action) {
    return 'Tu rol (${role.label}) no puede $action.';
  }
}
