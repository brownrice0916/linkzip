import type { CustomLink } from '../store/useStore';

export const resolveCheckoutProductIndex = (block: CustomLink | null | undefined, productId: string): number => {
  if (!block || block.isVisible === false) return -1;
  return block.salesConfig?.products.findIndex((product) => product.id === productId) ?? -1;
};
