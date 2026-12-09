// Provenance d'une identification (audit 2026-12-09) : méthode, personne qui
// a identifié (fiche Personnel), date. Partagé par les formulaires de
// création et la carte « Déterminations » des fiches. Valeurs vides = non
// renseigné ; le serveur enregistre alors la méthode « non précisée ».
import FormField from '../FormField';
import ChefMissionSelect from '../personnel/ChefMissionSelect';
import usePersonnel from '../personnel/usePersonnel';
import { useT } from '../../lib/i18n';
import { METHODES_IDENTIFICATION } from './methodesIdentification';


// compact : colonne étroite (carte d'une fiche) — champs empilés, sans l'aide.
export default function ChampsProvenance({ valeurs, onChange, compact = false }) {
  const t = useT();
  const annuaire = usePersonnel();
  const options = METHODES_IDENTIFICATION.map((m) => ({ value: m, label: t(`provenance.methodes.${m}`) }));
  const maj = (patch) => onChange({ ...valeurs, ...patch });

  return (
    <div className="space-y-3">
      {!compact && <p className="text-xs text-fg-subtle">{t('provenance.aide')}</p>}
      <div className={compact ? 'space-y-3' : 'grid grid-cols-1 md:grid-cols-3 gap-4 items-end'}>
        <FormField
          label={t('provenance.methode')} name="methodeIdentification" type="select"
          value={valeurs.methodeIdentification} options={options}
          onChange={(e) => maj({ methodeIdentification: e.target.value })}
        />
        <ChefMissionSelect
          label={t('provenance.identifiePar')} annuaire={annuaire}
          value={valeurs.identifieParId} onChange={(id) => maj({ identifieParId: id })}
        />
        <FormField
          label={t('provenance.date')} name="dateIdentification" type="date"
          value={valeurs.dateIdentification}
          onChange={(e) => maj({ dateIdentification: e.target.value })}
        />
      </div>
    </div>
  );
}
