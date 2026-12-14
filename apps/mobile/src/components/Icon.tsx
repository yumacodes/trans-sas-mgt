import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { colors } from '@/lib/theme';

/** One name per icon, mapped to SF Symbols on iOS and Material Symbols elsewhere. */
const ICONS = {
  search: { ios: 'magnifyingglass', android: 'search', web: 'search' },
  cart: { ios: 'bag', android: 'shopping_bag', web: 'shopping_bag' },
  cartFill: { ios: 'bag.fill', android: 'shopping_bag', web: 'shopping_bag' },
  heart: { ios: 'heart', android: 'favorite_border', web: 'favorite_border' },
  heartFill: { ios: 'heart.fill', android: 'favorite', web: 'favorite' },
  plus: { ios: 'plus', android: 'add', web: 'add' },
  minus: { ios: 'minus', android: 'remove', web: 'remove' },
  trash: { ios: 'trash', android: 'delete', web: 'delete' },
  chevronRight: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
  check: { ios: 'checkmark', android: 'check', web: 'check' },
  checkCircle: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' },
  truck: { ios: 'shippingbox', android: 'local_shipping', web: 'local_shipping' },
  store: { ios: 'building.2', android: 'storefront', web: 'storefront' },
  phone: { ios: 'phone.fill', android: 'call', web: 'call' },
  whatsapp: { ios: 'message.fill', android: 'chat', web: 'chat' },
  mail: { ios: 'envelope', android: 'mail', web: 'mail' },
  doc: { ios: 'doc.text', android: 'description', web: 'description' },
  person: { ios: 'person.crop.circle', android: 'account_circle', web: 'account_circle' },
  shield: { ios: 'checkmark.shield', android: 'verified_user', web: 'verified_user' },
  info: { ios: 'info.circle', android: 'info', web: 'info' },
  logout: { ios: 'rectangle.portrait.and.arrow.right', android: 'logout', web: 'logout' },
  sparkles: { ios: 'sparkles', android: 'auto_awesome', web: 'auto_awesome' },
  wrench: { ios: 'wrench.and.screwdriver', android: 'build', web: 'build' },
  medical: { ios: 'cross.case', android: 'medical_services', web: 'medical_services' },
  box: { ios: 'shippingbox.fill', android: 'inventory_2', web: 'inventory_2' },
  clock: { ios: 'clock', android: 'schedule', web: 'schedule' },
  grid: { ios: 'square.grid.2x2', android: 'grid_view', web: 'grid_view' },
  sort: { ios: 'arrow.up.arrow.down', android: 'swap_vert', web: 'swap_vert' },
  location: { ios: 'mappin.and.ellipse', android: 'location_on', web: 'location_on' },
  card: { ios: 'creditcard', android: 'credit_card', web: 'credit_card' },
  receipt: { ios: 'list.bullet.rectangle', android: 'receipt_long', web: 'receipt_long' },
  pencil: { ios: 'pencil', android: 'edit', web: 'edit' },
  lock: { ios: 'lock', android: 'lock', web: 'lock' },
  share: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
} as const satisfies Record<string, { ios: string; android: string; web: string }>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 20, color = colors.ink, weight }: { name: IconName; size?: number; color?: string; weight?: 'regular' | 'medium' | 'semibold' | 'bold' }) {
  return (
    <SymbolView
      name={ICONS[name] as SymbolViewProps['name']}
      size={size}
      tintColor={color}
      weight={weight ? ({ ios: weight } as SymbolViewProps['weight']) : undefined}
      style={{ width: size, height: size }}
    />
  );
}
