import { describe, it, expect } from 'vitest';
import { expirationDuJeton, jetonExpire, cheminDeRetour, urlDeConnexion } from './session';

// JWT non signé fabriqué pour le test : seule la charge utile est lue.
const jeton = (charge) => {
  const b64 = btoa(JSON.stringify(charge)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `eyJhbGciOiJIUzI1NiJ9.${b64}.signature`;
};

describe('expirationDuJeton', () => {
  it('lit exp en millisecondes', () => {
    expect(expirationDuJeton(jeton({ id: 1, exp: 1_800_000_000 }))).toBe(1_800_000_000_000);
  });
  it('décode le base64url (caractères accentués du nom)', () => {
    expect(expirationDuJeton(jeton({ nom: 'Rakotoarisoa éè', exp: 100 }))).toBe(100_000);
  });
  it('renvoie null sur un jeton illisible ou sans exp', () => {
    expect(expirationDuJeton('nimportequoi')).toBeNull();
    expect(expirationDuJeton(null)).toBeNull();
    expect(expirationDuJeton(jeton({ id: 1 }))).toBeNull();
  });
});

describe('jetonExpire', () => {
  it('compare à l\'instant donné', () => {
    const j = jeton({ exp: 1000 });
    expect(jetonExpire(j, 999_000)).toBe(false);
    expect(jetonExpire(j, 1_000_000)).toBe(true);
  });
  it('un jeton illisible est expiré', () => {
    expect(jetonExpire('abc')).toBe(true);
  });
});

describe('cheminDeRetour', () => {
  it('garde un chemin interne avec sa requête', () => {
    expect(cheminDeRetour('/missions/12?onglet=localites')).toBe('/missions/12?onglet=localites');
  });
  it('refuse une sortie de l\'application', () => {
    expect(cheminDeRetour('//site-pirate.com')).toBe('/dashboard');
    expect(cheminDeRetour('/\\site-pirate.com')).toBe('/dashboard');
    expect(cheminDeRetour('https://site-pirate.com')).toBe('/dashboard');
  });
  it('ne boucle pas sur la connexion et gère l\'absence', () => {
    expect(cheminDeRetour('/login?retour=/x')).toBe('/dashboard');
    expect(cheminDeRetour(null)).toBe('/dashboard');
    expect(cheminDeRetour('/')).toBe('/dashboard');
  });
});

describe('urlDeConnexion', () => {
  it('encode la page de retour', () => {
    expect(urlDeConnexion('/missions/12?a=1')).toBe('/login?retour=%2Fmissions%2F12%3Fa%3D1');
  });
  it('pas de paramètre quand on reviendrait au tableau de bord', () => {
    expect(urlDeConnexion('/dashboard')).toBe('/login');
    expect(urlDeConnexion('/')).toBe('/login');
  });
});
