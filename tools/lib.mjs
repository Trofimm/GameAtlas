/** Округление элементов вектора до сотых. */
export const round = (v) => v.map((x) => Math.round(x * 100) / 100);
