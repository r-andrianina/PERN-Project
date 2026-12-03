// Droits de l'utilisateur connecté : `const peut = usePeut(); peut('donnees.exporter')`.
// Lit la matrice de lib/roles.js, hydratée depuis GET /rbac/config.
import useAuthStore from '../store/authStore';
import { peut as peutRole } from '../lib/roles';

export function usePeut() {
  const role = useAuthStore((s) => s.user?.role);
  return (permission) => peutRole(role, permission);
}
