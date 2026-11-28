import type { EcommerceEventName, EcommerceProperties, Properties } from './types.js';

const names = new Set<EcommerceEventName>([
  'view_item_list', 'select_item', 'view_item', 'add_to_cart', 'remove_from_cart', 'view_cart',
  'add_to_wishlist', 'begin_checkout', 'add_shipping_info', 'add_payment_info', 'purchase', 'refund',
  'view_promotion', 'select_promotion',
]);
export function validateEcommerce(name: EcommerceEventName, value: EcommerceProperties): Properties {
  if (!names.has(name)) throw new Error('Unsupported ecommerce event');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Ecommerce properties are required');
  const text = (item: unknown) => typeof item === 'string' && item.trim().length > 0 && item.length <= 256;
  for (const key of ['transaction_id', 'coupon', 'payment_type', 'shipping_tier', 'item_list_id', 'item_list_name', 'promotion_id', 'promotion_name'] as const) {
    if (value[key] !== undefined && !text(value[key])) throw new Error(`${key} must be a non-empty string`);
  }
  if (['purchase', 'refund'].includes(name) && !text(value.transaction_id)) throw new Error('transaction_id is required');
  if (value.currency !== undefined && (typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency))) throw new Error('currency must be a three-letter uppercase code');
  for (const key of ['value', 'tax', 'shipping'] as const) {
    if (value[key] !== undefined && (typeof value[key] !== 'number' || !Number.isFinite(value[key]) || value[key]! < 0)) throw new Error(`${key} must be a non-negative finite number`);
  }
  if (value.value !== undefined && !value.currency) throw new Error('currency is required with value');
  if (!['refund', 'view_promotion', 'select_promotion'].includes(name) && (!Array.isArray(value.items) || !value.items.length)) throw new Error('items are required');
  if (value.items !== undefined) {
    if (!Array.isArray(value.items) || !value.items.length || value.items.length > 100) throw new Error('items must contain 1–100 products');
    for (const item of value.items) {
      if (!item || (!text(item.item_id) && !text(item.item_name))) throw new Error('Each item needs item_id or item_name');
      for (const key of ['item_id', 'item_name', 'item_brand', 'item_category', 'item_variant', 'coupon'] as const) {
        if (item[key] !== undefined && !text(item[key])) throw new Error(`Item ${key} must be a non-empty string`);
      }
      for (const key of ['price', 'discount'] as const) {
        if (item[key] !== undefined && (typeof item[key] !== 'number' || !Number.isFinite(item[key]) || item[key]! < 0)) throw new Error(`Item ${key} must be non-negative`);
      }
      if (item.quantity !== undefined && (!Number.isSafeInteger(item.quantity) || item.quantity <= 0)) throw new Error('Item quantity must be a positive integer');
    }
  }
  return value as unknown as Properties;
}
