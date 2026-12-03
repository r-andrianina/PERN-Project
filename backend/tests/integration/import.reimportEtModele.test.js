// Ré-import d'un fichier déjà passé, et listes de choix du modèle Excel.
//
// Ajouté le 2026-12-01 :
//  - l'aperçu expose l'import antérieur (date, auteur) pour que l'écran
//    l'annonce avant le clic, et dit si l'utilisateur peut forcer ;
//  - forcer (`?force=true`) est réservé aux superviseurs et administrateurs ;
//    jusque-là, tout technicien pouvait créer des doublons à la main ;
//  - le modèle téléchargeable porte des listes déroulantes.

const bcrypt  = require('bcryptjs');
const ExcelJS = require('exceljs');
const {
  MDP_TEST, resetBase, seedReferentiel, connecter, fabriquerXlsx, importer,
  tubesDeLaMission, prisma, app, request,
} = require('./helpers');

let token;

beforeEach(async () => {
  await resetBase();
  await seedReferentiel();
  token = await connecter();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const analyser = (jeton, buffer) => request(app)
  .post('/api/v1/import/moustiques/validate')
  .set('Authorization', `Bearer ${jeton}`)
  .attach('file', buffer, 'terrain.xlsx');

const forcer = (jeton, buffer) => request(app)
  .post('/api/v1/import/moustiques?force=true')
  .set('Authorization', `Bearer ${jeton}`)
  .attach('file', buffer, 'terrain.xlsx');

async function connecterTechnicien() {
  await prisma.user.create({
    data: {
      nom: 'Test', prenom: 'Tech', email: 'tech@test.local',
      passwordHash: await bcrypt.hash(MDP_TEST, 10),
      role: 'technicien', actif: true, specimensAutorises: ['moustique'],
    },
  });
  return connecter('tech@test.local');
}

describe('fichier déjà importé', () => {
  it('l\'aperçu donne la date, l\'auteur et le droit de forcer', async () => {
    const fichier = await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-R' }]);
    expect((await importer(token, fichier)).body.imported).toBe(1);

    const r = await analyser(token, fichier);
    expect(r.status).toBe(200);
    expect(r.body.dejaImporte).toEqual(expect.objectContaining({
      par: 'Admin Test', importes: 1, ordreMission: 'OM-R',
    }));
    expect(r.body.peutForcer).toBe(true);
  });

  it('un fichier jamais importé n\'est pas signalé', async () => {
    const r = await analyser(token, await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-R' }]));
    expect(r.body.dejaImporte).toBeNull();
  });

  it('un administrateur peut forcer, et le forçage est tracé', async () => {
    const fichier = await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-R' }]);
    await importer(token, fichier);
    expect((await importer(token, fichier)).status).toBe(409);

    // La ligne est refusée comme doublon d'identifiant, mais le fichier passe.
    const r = await forcer(token, fichier);
    expect(r.status).toBe(200);
    const audit = await prisma.auditLog.findMany({ where: { entity: 'ImportMoustiques' } });
    expect(audit.some((a) => a.newValues.force === true)).toBe(true);
  });

  // 2026-12-03 : l'import est réservé aux gestionnaires de données. Un
  // opérateur de saisie (technicien) n'a plus ni l'aperçu ni le forçage — et
  // tous ceux qui importent peuvent forcer.
  it('un opérateur de saisie n’a accès ni à l’aperçu ni au forçage', async () => {
    const fichier = await fabriquerXlsx([{ series: 'ZZZ_1', mission: 'OM-R' }]);
    await importer(token, fichier);
    const tech = await connecterTechnicien();

    expect((await analyser(tech, fichier)).status).toBe(403);
    const r = await forcer(tech, fichier);
    expect(r.status).toBe(403);
    expect(await tubesDeLaMission('OM-R')).toEqual(['ZZZ_1']);
  });
});

describe('modèle Excel', () => {
  it('porte des listes de choix qui renvoient à la feuille masquée', async () => {
    const r = await request(app)
      .get('/api/v1/import/template/moustiques')
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const m = [];
        res.on('data', (c) => m.push(c));
        res.on('end', () => cb(null, Buffer.concat(m)));
      });
    expect(r.status).toBe(200);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(r.body);
    const [donnees, listes] = wb.worksheets;
    expect(listes.name).toBe('Listes');
    expect(listes.state).toBe('hidden');

    // Colonne SEX du modèle → liste FEMALE / MALE / UNKNOWN.
    let colSexe;
    donnees.getRow(1).eachCell((c, i) => { if (c.value === 'SEX') colSexe = i; });
    const validation = donnees.getCell(10, colSexe).dataValidation;
    expect(validation.type).toBe('list');
    expect(validation.errorStyle).toBe('warning');

    const [, plage] = validation.formulae[0].match(/^Listes!(.+)$/);
    const [debut, fin] = plage.replace(/\$/g, '').split(':');
    const valeurs = [];
    for (let rr = Number(debut.slice(1)); rr <= Number(fin.slice(1)); rr++) {
      valeurs.push(listes.getCell(`${debut[0]}${rr}`).value);
    }
    expect(valeurs).toEqual(['FEMALE', 'MALE', 'UNKNOWN']);
  });

  it('se réimporte tel quel : la feuille Listes ne gêne pas l\'import', async () => {
    const r = await request(app)
      .get('/api/v1/import/template/moustiques')
      .set('Authorization', `Bearer ${token}`)
      .buffer(true)
      .parse((res, cb) => {
        const m = [];
        res.on('data', (c) => m.push(c));
        res.on('end', () => cb(null, Buffer.concat(m)));
      });
    const a = await analyser(token, r.body);
    expect(a.status).toBe(200);
    expect(a.body.total).toBe(3); // les 3 lignes d'exemple, rien de plus
  });
});
