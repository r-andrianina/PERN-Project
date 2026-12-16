import { describe, it, expect } from 'vitest';
import { lireExpiration, sessionExpiree, cheminDeRetour, urlDeConnexion } from './session';

describe('lireExpiration', () => {
  it('lit une échéance en millisecondes', () => {
    expect(lireExpiration('1800000000000')).toBe(1_800_000_000_000);
  });
  it('renvoie null sur une valeur absente ou illisible', () => {
    expect(lireExpiration(null)).toBeNull();
    expect(lireExpiration('')).toBeNull();
    expect(lireExpiration('nimportequoi')).toBeNull();
    expect(lireExpiration('-5')).toBeNull();
  });
});

describe('sessionExpiree', () => {
  it('compare à l\'instant donné', () => {
    expect(sessionExpiree(1_000_000, 999_000)).toBe(false);
    expect(sessionExpiree(1_000_000, 1_000_000)).toBe(true);
  });
  it('une échéance inconnue est expirée', () => {
    expect(sessionExpiree(null)).toBe(true);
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
