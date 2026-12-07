/**
 * Structured submits from in-chat cards. Each handler validates server-side and returns a
 * confirm proposal (or a read) — cards never write directly.
 */
import type { BusinessShop } from './auth';
import type { BusinessCardAction } from './cards';
import {
  submitDeliveryForm,
  submitKioskForm,
  submitOrderStatus,
  submitProductForm,
  submitPromoAction,
  submitStaffAction,
} from './propose-extended';
import { submitHoursForm, type BusinessToolResult } from './tools';

export async function executeCardAction(input: {
  action: BusinessCardAction;
  userId: string;
  shop: BusinessShop;
}): Promise<BusinessToolResult> {
  const { action, userId, shop } = input;
  switch (action.type) {
    case 'product_form':
      return submitProductForm(userId, shop, action.data);
    case 'hours':
      return submitHoursForm(userId, shop, action.data);
    case 'delivery':
      return submitDeliveryForm(userId, shop, action.data);
    case 'order_status':
      return submitOrderStatus(userId, shop, action.data);
    case 'promo':
      return submitPromoAction(userId, shop, action.data);
    case 'kiosk':
      return submitKioskForm(userId, shop, action.data);
    case 'staff':
      return submitStaffAction(userId, shop, action.data);
    default:
      return { text: 'Esa acción de la tarjeta no está disponible.' };
  }
}
