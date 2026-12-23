import React from 'react';

const TAMANHO = { sm: 'h-9 w-9', md: 'h-12 w-12', lg: 'h-24 w-24' };

/** Logo oficial, sempre 1:1 e sem distorção (Brand Kit). */
export const BrandMark: React.FC<{ size?: keyof typeof TAMANHO }> = ({ size = 'md' }) => (
  <img src="/logo.png" alt="Barreto Advocacia" className={`${TAMANHO[size]} shrink-0 object-contain`} />
);
