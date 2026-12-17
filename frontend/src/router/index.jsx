// frontend/src/router/index.jsx
//
// Fichier de config du routeur : le seul export est `router` (un objet de
// config, pas un composant), donc react-refresh ne peut de toute façon pas
// faire du hot-reload fin ici quoi qu'on fasse — une édition de ce fichier
// recharge toujours la page entière. Désactivé au niveau du fichier plutôt
// que ligne par ligne sur chacun des ~40 composants lazy() ci-dessous.
/* eslint-disable react-refresh/only-export-components */

import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, useLocation, useSearchParams } from 'react-router-dom';
import { urlDeConnexion, cheminDeRetour } from '../lib/session';
import useAuthStore from '../store/authStore';
import { peut } from '../lib/roles';
import { Spinner } from '../components/ui';
import RouteErrorBoundary from '../components/RouteErrorBoundary';

// Chargement synchrone : pages critiques (premier rendu visible)
import LoginPage    from '../pages/auth/LoginPage';
import RegisterPage from '../pages/auth/RegisterPage';
import MainLayout   from '../components/layout/MainLayout';

// Chargement différé : toutes les autres pages (code splitting)
const ChoisirMotDePassePage = lazy(() => import('../pages/auth/ChoisirMotDePassePage'));
const DashboardPage       = lazy(() => import('../pages/dashboard/DashboardPage'));
const ProjetsPage         = lazy(() => import('../pages/projets/ProjetsPage'));
const ProjetDetail        = lazy(() => import('../pages/projets/ProjetDetail'));
const NouveauProjet       = lazy(() => import('../pages/projets/NouveauProjet'));
const MissionsPage        = lazy(() => import('../pages/missions/MissionsPage'));
const MissionDetail       = lazy(() => import('../pages/missions/MissionDetail'));
const NouvelleMission     = lazy(() => import('../pages/missions/NouvelleMission'));
const MoustiquesPage      = lazy(() => import('../pages/specimens/MoustiquesPage'));
const NouveauMoustique    = lazy(() => import('../pages/specimens/NouveauMoustique'));
const MoustiqueDetail     = lazy(() => import('../pages/specimens/MoustiqueDetail'));
const TiquesPage          = lazy(() => import('../pages/specimens/TiquesPage'));
const NouveauTique        = lazy(() => import('../pages/specimens/NouveauTique'));
const TiqueDetail         = lazy(() => import('../pages/specimens/TiqueDetail'));
const PucesPage           = lazy(() => import('../pages/specimens/PucesPage'));
const NouveauPuce         = lazy(() => import('../pages/specimens/NouveauPuce'));
const PuceDetail          = lazy(() => import('../pages/specimens/PuceDetail'));
const PhlebotomesPage     = lazy(() => import('../pages/specimens/PhlebotomesPage'));
const NouveauPhlebotome   = lazy(() => import('../pages/specimens/NouveauPhlebotome'));
const PhlebotomeDetail    = lazy(() => import('../pages/specimens/PhlebotomeDetail'));
const CulicoidesPage      = lazy(() => import('../pages/specimens/CulicoidesPage'));
const NouveauCulicoide    = lazy(() => import('../pages/specimens/NouveauCulicoide'));
const CulicoideDetail     = lazy(() => import('../pages/specimens/CulicoideDetail'));
const AutreSpecimenDetail = lazy(() => import('../pages/specimens/AutreSpecimenDetail'));
const LaboPage            = lazy(() => import('../pages/labo/LaboPage'));
const NouvelleManipulation = lazy(() => import('../pages/labo/NouvelleManipulation'));
const ManipulationDetail  = lazy(() => import('../pages/labo/ManipulationDetail'));
const HotesPage           = lazy(() => import('../pages/hotes/HotesPage'));
const NouvelHote          = lazy(() => import('../pages/hotes/NouvelHote'));
const HoteDetail          = lazy(() => import('../pages/hotes/HoteDetail'));
const DictionnairePage          = lazy(() => import('../pages/dictionnaire/DictionnairePage'));
const TaxonomieSpecimensPage    = lazy(() => import('../pages/dictionnaire/TaxonomieSpecimensPage'));
const TaxonomieHotesPage        = lazy(() => import('../pages/dictionnaire/TaxonomieHotesPage'));
const TypesMethodePage          = lazy(() => import('../pages/dictionnaire/TypesMethodePage'));
const SolutionsConservationPage = lazy(() => import('../pages/dictionnaire/SolutionsConservationPage'));
const TypesEnvironnementPage    = lazy(() => import('../pages/dictionnaire/TypesEnvironnementPage'));
const TypesHabitatPage          = lazy(() => import('../pages/dictionnaire/TypesHabitatPage'));
const PersonnelPage             = lazy(() => import('../pages/dictionnaire/PersonnelPage'));
const AuditLogsPage             = lazy(() => import('../pages/dictionnaire/AuditLogsPage'));
const TypesAutreSpecimenPage    = lazy(() => import('../pages/dictionnaire/TypesAutreSpecimenPage'));
const PathogenesCiblesPage      = lazy(() => import('../pages/dictionnaire/PathogenesCiblesPage'));
const UtilisateursPage    = lazy(() => import('../pages/utilisateurs/UtilisateursPage'));
const AdminPresencePage   = lazy(() => import('../pages/admin/AdminPresencePage'));
const RecherchePage       = lazy(() => import('../pages/recherche/RecherchePage'));
const ImportPage          = lazy(() => import('../pages/import/ImportPage'));
const CartePage           = lazy(() => import('../pages/carte/CartePage'));
const NotificationsPage   = lazy(() => import('../pages/notifications/NotificationsPage'));

function PageLoader() {
  return <Spinner.Block height="h-64" />;
}

// Vers la connexion en retenant la page demandée (lien partagé, favori,
// onglet rouvert) : on y revient une fois connecté.
const VersConnexion = () => {
  const { pathname, search } = useLocation();
  return <Navigate to={urlDeConnexion(pathname + search)} replace />;
};

// `expiresAt` marque une session ouverte : le jeton lui-même est dans un
// cookie HttpOnly que l'écran ne voit pas (2026-12-10).
const ProtectedRoute = ({ children }) => {
  const connecte = useAuthStore((s) => !!s.expiresAt);
  if (!connecte) return <VersConnexion />;
  return children;
};


const PublicRoute = ({ children }) => {
  const connecte = useAuthStore((s) => !!s.expiresAt);
  const [params] = useSearchParams();
  if (connecte) return <Navigate to={cheminDeRetour(params.get('retour'))} replace />;
  return children;
};

// Garde unique des pages réservées (2026-12-03) : elle demande une
// permission de lib/roles.js, comme le serveur (requirePermission). Le bouton
// caché ne suffit pas : l'adresse tapée à la main doit aussi être refusée.
const PermissionRoute = ({ children, permission }) => {
  const { expiresAt, user } = useAuthStore();
  if (!expiresAt) return <VersConnexion />;
  if (!peut(user?.role, permission)) return <Navigate to="/dashboard" replace />;
  return children;
};

const router = createBrowserRouter([
  { path: '/login',    element: <PublicRoute><LoginPage /></PublicRoute>, errorElement: <RouteErrorBoundary /> },
  { path: '/register', element: <PublicRoute><RegisterPage /></PublicRoute>, errorElement: <RouteErrorBoundary /> },
  // Lien à usage unique (réinitialisation ou activation). Hors PublicRoute :
  // il doit fonctionner même si une autre session est ouverte dans le navigateur.
  { path: '/mot-de-passe', element: <Suspense fallback={<PageLoader />}><ChoisirMotDePassePage /></Suspense>, errorElement: <RouteErrorBoundary /> },
  {
    path: '/',
    element: <ProtectedRoute><MainLayout /></ProtectedRoute>,
    errorElement: <RouteErrorBoundary />,
    children: [
      { index: true,                        element: <Navigate to="/dashboard" replace /> },
      { path: 'dashboard',                  element: <Suspense fallback={<PageLoader />}><DashboardPage /></Suspense> },

      // Projets
      { path: 'projets',                    element: <Suspense fallback={<PageLoader />}><ProjetsPage /></Suspense> },
      { path: 'projets/nouveau',            element: <PermissionRoute permission="terrain.gerer"><Suspense fallback={<PageLoader />}><NouveauProjet /></Suspense></PermissionRoute> },
      { path: 'projets/:id',                element: <Suspense fallback={<PageLoader />}><ProjetDetail /></Suspense> },

      // Missions
      { path: 'missions',                   element: <Suspense fallback={<PageLoader />}><MissionsPage /></Suspense> },
      { path: 'missions/nouvelle',          element: <PermissionRoute permission="terrain.gerer"><Suspense fallback={<PageLoader />}><NouvelleMission /></Suspense></PermissionRoute> },
      { path: 'missions/:id',               element: <Suspense fallback={<PageLoader />}><MissionDetail /></Suspense> },

      // Hôtes
      { path: 'hotes',                      element: <Suspense fallback={<PageLoader />}><HotesPage /></Suspense> },
      { path: 'hotes/nouveau',              element: <PermissionRoute permission="specimens.saisir"><Suspense fallback={<PageLoader />}><NouvelHote /></Suspense></PermissionRoute> },
      { path: 'hotes/:id',                  element: <Suspense fallback={<PageLoader />}><HoteDetail /></Suspense> },

      // Recherche / explorer
      { path: 'recherche',                  element: <PermissionRoute permission="donnees.explorer"><Suspense fallback={<PageLoader />}><RecherchePage /></Suspense></PermissionRoute> },
      { path: 'carte',                      element: <Suspense fallback={<PageLoader />}><CartePage /></Suspense> },
      { path: 'import',                     element: <PermissionRoute permission="donnees.importer"><Suspense fallback={<PageLoader />}><ImportPage /></Suspense></PermissionRoute> },
      { path: 'notifications',              element: <PermissionRoute permission="activite.suivre"><Suspense fallback={<PageLoader />}><NotificationsPage /></Suspense></PermissionRoute> },

      // Spécimens
      { path: 'specimens/moustiques',         element: <Suspense fallback={<PageLoader />}><MoustiquesPage /></Suspense> },
      { path: 'specimens/moustiques/nouveau', element: <PermissionRoute permission="specimens.saisir"><Suspense fallback={<PageLoader />}><NouveauMoustique /></Suspense></PermissionRoute> },
      { path: 'specimens/moustiques/:id',     element: <Suspense fallback={<PageLoader />}><MoustiqueDetail /></Suspense> },
      { path: 'specimens/tiques',             element: <Suspense fallback={<PageLoader />}><TiquesPage /></Suspense> },
      { path: 'specimens/tiques/nouveau',     element: <PermissionRoute permission="specimens.saisir"><Suspense fallback={<PageLoader />}><NouveauTique /></Suspense></PermissionRoute> },
      { path: 'specimens/tiques/:id',         element: <Suspense fallback={<PageLoader />}><TiqueDetail /></Suspense> },
      { path: 'specimens/puces',              element: <Suspense fallback={<PageLoader />}><PucesPage /></Suspense> },
      { path: 'specimens/puces/nouveau',      element: <PermissionRoute permission="specimens.saisir"><Suspense fallback={<PageLoader />}><NouveauPuce /></Suspense></PermissionRoute> },
      { path: 'specimens/puces/:id',          element: <Suspense fallback={<PageLoader />}><PuceDetail /></Suspense> },
      { path: 'specimens/phlebotomes',         element: <Suspense fallback={<PageLoader />}><PhlebotomesPage /></Suspense> },
      { path: 'specimens/phlebotomes/nouveau', element: <PermissionRoute permission="specimens.saisir"><Suspense fallback={<PageLoader />}><NouveauPhlebotome /></Suspense></PermissionRoute> },
      { path: 'specimens/phlebotomes/:id',     element: <Suspense fallback={<PageLoader />}><PhlebotomeDetail /></Suspense> },
      { path: 'specimens/culicoides',          element: <Suspense fallback={<PageLoader />}><CulicoidesPage /></Suspense> },
      { path: 'specimens/culicoides/nouveau',  element: <PermissionRoute permission="specimens.saisir"><Suspense fallback={<PageLoader />}><NouveauCulicoide /></Suspense></PermissionRoute> },
      { path: 'specimens/culicoides/:id',      element: <Suspense fallback={<PageLoader />}><CulicoideDetail /></Suspense> },
      // « Autres spécimens » générique désactivé le 2026-12-04 : chaque groupe a
      // son écran. Liste et création redirigées ; la fiche détail reste joignable.
      { path: 'specimens/autres',             element: <Navigate to="/specimens/phlebotomes" replace /> },
      { path: 'specimens/autres/nouveau',     element: <Navigate to="/specimens/phlebotomes/nouveau" replace /> },
      { path: 'specimens/autres/:id',         element: <Suspense fallback={<PageLoader />}><AutreSpecimenDetail /></Suspense> },

      // Laboratoire
      { path: 'labo',          element: <Suspense fallback={<PageLoader />}><LaboPage /></Suspense> },
      { path: 'labo/nouvelle', element: <PermissionRoute permission="labo.saisir"><Suspense fallback={<PageLoader />}><NouvelleManipulation /></Suspense></PermissionRoute> },
      { path: 'labo/:id',      element: <Suspense fallback={<PageLoader />}><ManipulationDetail /></Suspense> },

      // Administration
      { path: 'utilisateurs',   element: <PermissionRoute permission="administration"><Suspense fallback={<PageLoader />}><UtilisateursPage /></Suspense></PermissionRoute> },
      { path: 'admin/presence', element: <PermissionRoute permission="administration"><Suspense fallback={<PageLoader />}><AdminPresencePage /></Suspense></PermissionRoute> },

      // Dictionnaire de données
      { path: 'dictionnaire',                        element: <Suspense fallback={<PageLoader />}><DictionnairePage /></Suspense> },
      { path: 'dictionnaire/taxonomie-specimens',    element: <Suspense fallback={<PageLoader />}><TaxonomieSpecimensPage /></Suspense> },
      { path: 'dictionnaire/taxonomie-hotes',        element: <Suspense fallback={<PageLoader />}><TaxonomieHotesPage /></Suspense> },
      { path: 'dictionnaire/types-methode',          element: <Suspense fallback={<PageLoader />}><TypesMethodePage /></Suspense> },
      { path: 'dictionnaire/solutions-conservation', element: <Suspense fallback={<PageLoader />}><SolutionsConservationPage /></Suspense> },
      { path: 'dictionnaire/types-environnement',    element: <Suspense fallback={<PageLoader />}><TypesEnvironnementPage /></Suspense> },
      { path: 'dictionnaire/types-habitat',          element: <Suspense fallback={<PageLoader />}><TypesHabitatPage /></Suspense> },
      { path: 'dictionnaire/personnel',              element: <Suspense fallback={<PageLoader />}><PersonnelPage /></Suspense> },
      { path: 'dictionnaire/audit-logs',             element: <PermissionRoute permission="administration"><Suspense fallback={<PageLoader />}><AuditLogsPage /></Suspense></PermissionRoute> },
      { path: 'dictionnaire/types-autre-specimen',   element: <Suspense fallback={<PageLoader />}><TypesAutreSpecimenPage /></Suspense> },
      { path: 'dictionnaire/pathogenes-cibles',      element: <Suspense fallback={<PageLoader />}><PathogenesCiblesPage /></Suspense> },
    ],
  },
  { path: '*', element: <Navigate to="/dashboard" replace /> },
]);

export default router;
