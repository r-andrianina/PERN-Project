// Historique des déterminations d'un spécimen (audit 2026-12-09), de la plus
// récente à la plus ancienne, avec ajout d'une nouvelle détermination :
// nouveau taxon (ou le même, confirmé autrement) + provenance.
import { useEffect, useState } from 'react';
import { Microscope, Plus } from 'lucide-react';
import api from '../../api/axios';
import { Card, Button } from '../ui';
import { SidebarSection, EditSelect } from '../SpecimenDetailParts';
import ChampsProvenance from './ChampsProvenance';
import { PROVENANCE_VIDE } from './methodesIdentification';
import { useEspecesTaxonomie } from '../../hooks/useEspecesTaxonomie';
import { toast } from '../../lib/toast';
import { useT } from '../../lib/i18n';

const jour = (d, locale) => (d ? new Date(d).toLocaleDateString(locale, { timeZone: 'UTC' }) : null);

export default function HistoriqueDeterminations({ endpoint, type, taxonomieId, peutModifier, onSaved }) {
  const t = useT();
  const [lignes, setLignes] = useState(null);
  const [erreur, setErreur] = useState(false);
  const [ouvert, setOuvert] = useState(false);
  const [taxon, setTaxon] = useState('');
  const [provenance, setProvenance] = useState(PROVENANCE_VIDE);
  const [enCours, setEnCours] = useState(false);
  const [version, setVersion] = useState(0);
  const { chercherEspeces, optionTaxonomie } = useEspecesTaxonomie(type, taxon);

  useEffect(() => {
    let actif = true;
    api.get(`${endpoint}/determinations`)
      .then((r) => { if (actif) { setLignes(r.data.determinations || []); setErreur(false); } })
      .catch(() => { if (actif) setErreur(true); });
    return () => { actif = false; };
  }, [endpoint, taxonomieId, version]);

  const ouvrir = () => {
    setTaxon(taxonomieId ? String(taxonomieId) : '');
    setProvenance(PROVENANCE_VIDE);
    setOuvert(true);
  };

  const enregistrer = async () => {
    if (!taxon) return;
    setEnCours(true);
    try {
      const r = await api.put(endpoint, { taxonomieId: parseInt(taxon), ...provenance });
      toast.success(t('provenance.enregistree'));
      setOuvert(false);
      setVersion((v) => v + 1);
      onSaved?.(r.data);
    } catch (err) {
      toast.error(err.response?.data?.error || t('provenance.erreurEnregistrement'));
    } finally {
      setEnCours(false);
    }
  };

  const locale = t('common.locale');

  return (
    <Card padding="sm" level="secondary">
      <SidebarSection icon={Microscope} iconClass="text-fg-muted" label={t('provenance.titre')}>
        {erreur && <p className="text-xs text-danger">{t('provenance.erreurChargement')}</p>}
        {!erreur && lignes === null && <p className="text-xs text-fg-subtle">…</p>}
        {!erreur && lignes?.length === 0 && <p className="text-xs text-fg-subtle">{t('provenance.aucune')}</p>}
        {!erreur && lignes?.length > 0 && (
          <ul className="space-y-2.5">
            {lignes.map((d) => (
              <li key={d.id} className="text-xs">
                <p className="font-semibold text-fg italic">{d.taxonLibelle || '—'}</p>
                <p className="text-fg-muted">
                  {t(`provenance.methodes.${d.methode}`)}
                  {d.identifiePar && ` · ${d.identifiePar.nom}`}
                  {d.dateIdentification && ` · ${jour(d.dateIdentification, locale)}`}
                </p>
                {d.origine && d.origine !== 'saisie' && (
                  <p className="text-fg-subtle">{t(`provenance.origines.${d.origine}`)}</p>
                )}
                <p className="text-fg-subtle">
                  {t('provenance.saisiLe')} {new Date(d.createdAt).toLocaleDateString(locale)}
                  {d.saisiPar && ` · ${d.saisiPar.prenom} ${d.saisiPar.nom}`}
                </p>
              </li>
            ))}
          </ul>
        )}

        {peutModifier && !ouvert && (
          <Button size="sm" variant="secondary" icon={Plus} className="mt-3" onClick={ouvrir}>
            {t('provenance.nouvelle')}
          </Button>
        )}
        {peutModifier && ouvert && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            <EditSelect
              label={t('provenance.taxon')} value={taxon}
              onChange={(e) => setTaxon(e.target.value ? String(e.target.value) : '')}
              loadOptions={chercherEspeces} selectedOption={optionTaxonomie}
            />
            <ChampsProvenance compact valeurs={provenance} onChange={setProvenance} />
            <div className="flex gap-2 justify-end">
              <Button size="sm" variant="ghost" onClick={() => setOuvert(false)} disabled={enCours}>
                {t('common.cancel')}
              </Button>
              <Button size="sm" onClick={enregistrer} disabled={enCours || !taxon}>
                {t('common.save')}
              </Button>
            </div>
          </div>
        )}
      </SidebarSection>
    </Card>
  );
}
