export const strip = s => String(s ?? '').replace(/[֑-ׇ]/g, '').trim();
export const normalize = s => strip(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase();
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
