// Valeurs partagées par les composants de provenance (fichier à part : un
// module de composants ne doit exporter que des composants — fast refresh).
export const PROVENANCE_VIDE = { methodeIdentification: '', identifieParId: '', dateIdentification: '' };
export const METHODES_IDENTIFICATION = ['morphologique', 'moleculaire', 'non_precisee'];
