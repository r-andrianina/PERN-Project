// « Qui peut faire quoi » : la matrice des permissions, telle que le serveur
// l'applique (backend/src/config/rbac.js PERMISSIONS, hydratée au démarrage).
// En lecture seule : changer un droit se fait dans la configuration, pas ici.

import { useState } from 'react';
import { ChevronDown, ChevronUp, Check, Minus, ShieldCheck } from 'lucide-react';
import { Card } from './ui';
import { useT } from '../lib/i18n';
import { getPermissions, getRolesAttribuables, roleLabel, roleDescription } from '../lib/roles';

// Ordre d'affichage : du plus courant au plus sensible.
const ORDRE = [
  'specimens.saisir', 'labo.saisir', 'donnees.explorer',
  'terrain.gerer', 'labo.valider', 'projets.membres', 'dictionnaire.gerer',
  'donnees.importer', 'donnees.exporter', 'utilisateurs.lister', 'activite.suivre',
  'donnees.supprimer', 'administration',
];

// Une clé i18n ne peut pas contenir de point : « donnees.exporter » → donnees_exporter.
const cle = (permission) => `permissions.${permission.replace(/\./g, '_')}`;

export default function MatriceDroits({ ouvertParDefaut = false }) {
  const t = useT();
  const [ouvert, setOuvert] = useState(ouvertParDefaut);
  const permissions = getPermissions();
  const roles = getRolesAttribuables();
  const lignes = [...ORDRE.filter((p) => permissions[p]), ...Object.keys(permissions).filter((p) => !ORDRE.includes(p))];

  return (
    <Card padding="none" className="overflow-hidden">
      <button type="button" onClick={() => setOuvert((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-surface-2 transition-colors text-left">
        <span className="flex items-center gap-2">
          <ShieldCheck size={16} className="text-primary" />
          <span className="text-sm font-semibold text-fg">{t('matriceDroits.title')}</span>
          <span className="text-xs text-fg-subtle hidden sm:inline">— {t('matriceDroits.subtitle')}</span>
        </span>
        {ouvert ? <ChevronUp size={16} className="text-fg-subtle" /> : <ChevronDown size={16} className="text-fg-subtle" />}
      </button>

      {ouvert && (
        <div className="border-t border-border">
          <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-4">
            {roles.map((r) => (
              <div key={r} className="rounded-xl border border-border bg-surface-2/40 p-3">
                <p className="text-sm font-semibold text-fg">{roleLabel(r)}</p>
                <p className="text-xs text-fg-muted mt-1 leading-relaxed">{roleDescription(r)}</p>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="bg-surface-2 text-xs text-fg-muted">
                  <th className="text-left font-semibold px-5 py-2.5">{t('matriceDroits.action')}</th>
                  {roles.map((r) => (
                    <th key={r} className="font-semibold px-3 py-2.5 text-center whitespace-nowrap">{roleLabel(r)}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {lignes.map((p) => (
                  <tr key={p}>
                    <td className="px-5 py-2.5 text-fg">{t(cle(p))}</td>
                    {roles.map((r) => (
                      <td key={r} className="px-3 py-2.5 text-center">
                        {permissions[p].includes(r)
                          ? <Check size={15} className="inline text-success" aria-label={t('matriceDroits.oui')} />
                          : <Minus size={15} className="inline text-fg-subtle/50" aria-label={t('matriceDroits.non')} />}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-5 py-3 text-xs text-fg-subtle border-t border-border">{t('matriceDroits.note')}</p>
        </div>
      )}
    </Card>
  );
}
