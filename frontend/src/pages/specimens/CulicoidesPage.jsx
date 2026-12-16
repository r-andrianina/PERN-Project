// Liste des Culicoides — coque commune dans SpecimenListPage, comme les
// autres types (table propre depuis le 2026-12-04).
import { useCallback } from 'react';
import { Badge } from '../../components/ui';
import SpecimenListPage from '../../components/SpecimenListPage';
import { colonnesSpecimen } from '../../components/colonnesSpecimen';
import { libelleStatutAbdominal } from '../../utils/culicoide';

export default function CulicoidesPage() {
  const colonnes = useCallback((tr) => {
    const c = colonnesSpecimen(tr);
    return [
      c.idTerrain, c.id, c.espece, c.nombre, c.sexe, c.stade,
      {
        key: 'statutAbdominal',
        label: tr('culicoide.statutAbdominal'),
        skeletonWidth: '55%',
        hidden: 'hidden sm:table-cell',
        render: (r) => (r.statutAbdominal
          ? <Badge tone={['gorgee', 'gravide'].includes(r.statutAbdominal) ? 'danger' : 'default'}>{libelleStatutAbdominal(tr, r.statutAbdominal)}</Badge>
          : <span className="text-fg-subtle">—</span>),
      },
      c.localite, c.dateCollecte,
    ];
  }, []);

  return (
    <SpecimenListPage
      type="culicoide"
      pluriel="culicoides"
      titreCle="dashboard.culicoides"
      videCle="culicoide.noneYet"
      colonnes={colonnes}
      largeurMin="880px"
      suppressionGroupee
    />
  );
}
