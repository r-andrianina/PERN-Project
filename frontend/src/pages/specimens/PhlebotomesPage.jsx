// Liste des phlébotomes — coque commune dans SpecimenListPage, comme les
// moustiques, tiques et puces (table propre depuis le 2026-12-04).
import { useCallback } from 'react';
import { Badge } from '../../components/ui';
import SpecimenListPage from '../../components/SpecimenListPage';
import { colonnesSpecimen } from '../../components/colonnesSpecimen';
import { libelleEtatAbdominal } from '../../utils/phlebotome';

export default function PhlebotomesPage() {
  const colonnes = useCallback((tr) => {
    const c = colonnesSpecimen(tr);
    return [
      c.idTerrain, c.id, c.espece, c.nombre, c.sexe, c.stade,
      {
        key: 'etatAbdominal',
        label: tr('phlebotome.etatAbdominal'),
        skeletonWidth: '55%',
        hidden: 'hidden sm:table-cell',
        render: (r) => (r.etatAbdominal
          ? <Badge tone={r.etatAbdominal === 'a_jeun' ? 'default' : 'danger'}>{libelleEtatAbdominal(tr, r.etatAbdominal)}</Badge>
          : <span className="text-fg-subtle">—</span>),
      },
      c.localite, c.dateCollecte,
    ];
  }, []);

  return (
    <SpecimenListPage
      type="phlebotome"
      pluriel="phlebotomes"
      titreCle="dashboard.phlebotomes"
      videCle="phlebotome.noneYet"
      colonnes={colonnes}
      largeurMin="880px"
      suppressionGroupee
    />
  );
}
