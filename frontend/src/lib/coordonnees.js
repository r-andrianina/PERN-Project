// Saisie manuelle de coordonnées GPS (décimales).

/**
 * Nettoie une coordonnée tapée à la main. La virgule décimale française
 * (« -18,91 ») devient un point : le backend la convertirait sinon en NaN et
 * refuserait le formulaire. Les espaces sont retirés (copier-coller depuis un
 * GPS ou un tableur).
 */
export const normaliserCoord = (texte) =>
  String(texte ?? '').replace(/\s+/g, '').replace(',', '.');

/**
 * Vraie si la valeur est remplie mais n'est pas un nombre dans [-borne, borne]
 * (90 pour une latitude, 180 pour une longitude). Une valeur vide n'est pas
 * une erreur : la position est facultative.
 */
export const erreurCoord = (texte, borne) => {
  if (texte === '' || texte == null) return false;
  if (!/^-?\d+(\.\d+)?$/.test(String(texte))) return true;
  return Math.abs(Number(texte)) > borne;
};
