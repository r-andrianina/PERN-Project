// backend/src/services/specimenFactory.js
//
// Fabrique du socle CRUD partagé par les 4 types de spécimens (moustiques,
// tiques, puces, autres-spécimens) — extrait du code quasi identique qui
// existait dans chacun des 4 contrôleurs (list/get/create/update/delete,
// cloisonnement projet, placement en container, génération d'idTerrain).
//
// Chaque type déclare son propre `specimenConfig` (voir en bas des 4
// contrôleurs) plutôt que de dupliquer cette logique — un correctif ici
// (ex: le cloisonnement projet du 2026-08) profite aux 4 types d'un coup.
//
// Les différences RÉELLES entre types (pas juste des noms de champs) sont
// préservées via la config, pas unifiées :
//   - moustique  : split autorisé sur BOITE et PLAQUE, taxonomie obligatoire + type vérifié
//   - tique/puce : split autorisé sur BOITE seulement, taxonomie obligatoire + type vérifié, ont un hoteId
//   - autre      : split sans restriction de type de container, taxonomie optionnelle
//                  et jamais vérifiée par type, a un typeSpecimenId (référentiel) + attributs (JSON)
//
// Service PUR : pas de req/res, pas de logAudit ici (convention du projet —
// voir CLAUDE.md "Services : logique métier pure, jamais de res/req"). Les
// contrôleurs générés par specimenControllerFactory.js appellent logAudit
// eux-mêmes avec req, à partir de ce que create/update/remove renvoient.

const prisma   = require('../config/prisma');
const AppError = require('../utils/AppError');
const { generateIdTerrain, generateMany, isIdTerrainUnique } = require('../utils/idTerrain');
const { validatePlacement, nextAvailablePositions } = require('../utils/container');
const { countSpecimenRefs, findReferencedSpecimenIds, effacerHistorique } = require('../utils/specimenRefs');
const { getAccessibleProjetIds, canBypass, projetScopeWhere, assertProjetAccessible } = require('../utils/access');
const { libelleTaxonomie, TAXONOMIE_INCLUDE } = require('../utils/taxonomyResolve');
const { jourUTC, datesMethode } = require('../utils/nuitPiege');
const { rechercheSpecimen } = require('../utils/rechercheListe');

// Provenance de l'identification (audit 2026-12-09). Ces champs ne sont pas
// des colonnes du spécimen : ils alimentent l'historique des déterminations.
const CHAMPS_IDENTIFICATION = ['identifieParId', 'methodeIdentification', 'dateIdentification'];
const identificationFournie = (body) =>
  CHAMPS_IDENTIFICATION.some((k) => body[k] !== undefined && body[k] !== null && body[k] !== '');

/**
 * @param {object} config
 * @param {string}   config.model               nom de l'accesseur Prisma (ex: 'moustique')
 * @param {string}   config.entityLabel          nom pour logAudit/messages, capitalisé (ex: 'Moustique')
 * @param {string}   config.labelLower           nom en minuscule pour les messages (ex: 'moustique')
 * @param {string}   config.refsKey              clé attendue par countSpecimenRefs (ex: 'moustique', 'autre')
 * @param {object}   config.includeBase          objet `include` Prisma (propre à chaque type)
 * @param {function} [config.searchClauses]      (search: string) => tableau de clauses OR Prisma.
 *   Absent : recherche commune par mots (utils/rechercheListe.js), qui couvre
 *   toute la lignée du taxon, la localité et la mission.
 * @param {boolean}  config.taxonomieRequired     la taxonomie est-elle obligatoire à la création ?
 * @param {string|null} config.taxoType          si non-null, vérifie que taxonomie.type === taxoType
 * @param {boolean}  config.hasHoteId            le modèle a-t-il un champ hoteId ?
 * @param {boolean}  config.hasTypeSpecimen      le modèle a-t-il un typeSpecimenId (référentiel autres-spécimens) ?
 * @param {string[]|null} config.splitContainerTypes  types de container autorisant le mode split (null = tous)
 * @param {string[]|null} [config.containerTypes]    types de container où ce spécimen peut être rangé (absent = tous)
 * @param {string[]} config.extraFields          champs spécifiques au type, copiés tels quels entre
 *   req.body et les data Prisma (create/update/split) — ex: ['repasSang','organePreleve','parite']
 * @param {function} config.deleteBlockedMessage (refs: {total,...}) => message d'erreur 409 exact
 *   (accord de genre différent selon le type — pas généralisable automatiquement ; le
 *   contrôleur appelant fournit une fonction qui utilise refsReason(refs) lui-même)
 */
function createSpecimenService(config) {
  const {
    model, entityLabel, labelLower, refsKey, includeBase, searchClauses,
    taxonomieRequired, taxoType, hasHoteId, hasTypeSpecimen,
    splitContainerTypes, extraFields, deleteBlockedMessage, containerTypes = null,
  } = config;

  const db = () => prisma[model];

  // Ligne d'historique des déterminations, sans specimenId (posé par l'appelant).
  // Le libellé du taxon est copié : il reste lisible si le dictionnaire change.
  const donneesDetermination = async (taxonomieId, body, user) => {
    if (body.identifieParId) {
      const p = await prisma.personnel.findUnique({ where: { id: parseInt(body.identifieParId) }, select: { id: true } });
      if (!p) throw AppError.badRequest('« Identifié par » : personne introuvable dans le dictionnaire Personnel');
    }
    let taxonLibelle = null;
    if (taxonomieId) {
      const tx = await prisma.taxonomieSpecimen.findUnique({ where: { id: taxonomieId }, ...TAXONOMIE_INCLUDE });
      taxonLibelle = tx ? (libelleTaxonomie(tx) ?? tx.nom) : null;
    }
    return {
      specimenType:       refsKey,
      taxonomieId:        taxonomieId ?? null,
      taxonLibelle,
      methode:            body.methodeIdentification || 'non_precisee',
      identifieParId:     body.identifieParId ? parseInt(body.identifieParId) : null,
      dateIdentification: body.dateIdentification ? new Date(body.dateIdentification) : null,
      saisiParId:         user?.id ?? null,
    };
  };

  const buildWhere = async ({ methodeId, missionId, taxonomieId, typeSpecimenId, hoteId, sexe, search }) => {
    const where = {};
    if (methodeId)                         where.methodeId      = parseInt(methodeId);
    if (taxonomieId)                       where.taxonomieId    = parseInt(taxonomieId);
    if (hasTypeSpecimen && typeSpecimenId) where.typeSpecimenId = parseInt(typeSpecimenId);
    if (sexe)                              where.sexe           = sexe;
    // Fiche d'un hôte : ses tiques / puces (2026-12-02).
    if (hasHoteId && hoteId)               where.hoteId         = parseInt(hoteId);
    if (missionId)                         where.methode        = { localite: { missionId: parseInt(missionId) } };
    if (search) {
      if (searchClauses) where.OR = searchClauses(search);
      else {
        const mots = await rechercheSpecimen(search);
        if (mots) where.AND = [...(where.AND || []), ...mots];
      }
    }
    return where;
  };

  const applyProjectScope = async (where, user) => {
    if (!user || canBypass(user.role)) return where;
    const ids = await getAccessibleProjetIds(user.id, user.role);
    where.AND = [...(where.AND || []), projetScopeWhere(['methode', 'localite', 'mission'], ids)];
    return where;
  };

  const assertMethodeAccessible = async (methodeProjetId, user) => {
    if (!user || canBypass(user.role)) return;
    const ids = await getAccessibleProjetIds(user.id, user.role);
    assertProjetAccessible(methodeProjetId, ids);
  };

  const list = async (query, user) => {
    const { page, limit } = query;
    const pageNum  = Math.max(parseInt(page)  || 1, 1);
    const limitNum = Math.min(parseInt(limit) || 50, 200);
    const where = await applyProjectScope(await buildWhere(query), user);

    const [total, items] = await prisma.$transaction([
      db().count({ where }),
      db().findMany({ where, include: includeBase, orderBy: { createdAt: 'desc' }, skip: (pageNum - 1) * limitNum, take: limitNum }),
    ]);
    return { total, page: pageNum, limit: limitNum, pages: Math.ceil(total / limitNum), items };
  };

  const getById = async (id, user) => {
    const item = await db().findUnique({ where: { id }, include: includeBase });
    if (!item) throw AppError.notFound(`${entityLabel} introuvable`);
    await assertMethodeAccessible(item.methode.localite.mission.projetId, user);
    return item;
  };

  // Champs communs à create/split, construits à partir de req.body.
  // Passthrough tel quel pour extraFields (pas de `?? null`) : certains champs
  // (repasSang, gorge) ont un @default() Prisma ("NC") qui doit s'appliquer si
  // le champ est absent — Prisma ignore les clés `undefined` d'un objet data,
  // donc laisser `body[key]` tel quel (même undefined) préserve ce défaut.
  // Pour les champs sans @default, undefined-omis et null-explicite donnent
  // de toute façon le même résultat en base (NULL) — passthrough est donc
  // correct dans les deux cas, pas seulement pour repasSang/gorge.
  const buildBaseData = (body) => {
    const data = { sexe: body.sexe || 'inconnu', stade: body.stade || null };
    if (hasHoteId) data.hoteId = body.hoteId ? parseInt(body.hoteId) : null;
    for (const key of extraFields) data[key] = body[key];
    return data;
  };

  // Sous-ensemble de champs à journaliser dans l'audit (create/update) —
  // exposé pour que le contrôleur puisse appeler logAudit avec req.
  const pickAuditFields = (item, { includeNotesDate = false } = {}) => {
    const fields = { idTerrain: item.idTerrain, taxonomieId: item.taxonomieId, nombre: item.nombre, sexe: item.sexe, stade: item.stade, methodeId: item.methodeId };
    if (hasHoteId)       fields.hoteId = item.hoteId;
    if (hasTypeSpecimen) fields.typeSpecimenId = item.typeSpecimenId;
    for (const key of extraFields) fields[key] = item[key];
    if (includeNotesDate) { fields.solutionId = item.solutionId; fields.dateCollecte = item.dateCollecte; fields.notes = item.notes; }
    return fields;
  };

  // Un hôte n'est rattachable qu'à un spécimen de SA méthode (2026-12-02).
  // Rien ne le vérifiait : une tique de Menabe pouvait être posée sur un zébu
  // de Vatovavy, voire d'un projet inaccessible à l'utilisateur. La même méthode
  // implique le même projet, le cloisonnement suit donc.
  const assertHoteDeLaMethode = async (hoteId, methodeId) => {
    if (!hasHoteId || !hoteId) return;
    const hote = await prisma.hote.findUnique({ where: { id: parseInt(hoteId) }, select: { methodeId: true } });
    if (!hote) throw AppError.notFound('Hôte introuvable');
    if (hote.methodeId !== parseInt(methodeId)) {
      throw AppError.badRequest('Cet hôte a été capturé lors d\'une autre collecte : choisissez un hôte de la même méthode.');
    }
  };

  // Rangement autorisé (2026-12-02) : les tiques ne vont qu'en boîte de tubes,
  // jamais en plaque de 96 puits.
  const assertTypeContainer = (container) => {
    if (containerTypes && !containerTypes.includes(container.type)) {
      throw AppError.badRequest(
        `Un(e) ${labelLower} se range en ${containerTypes.map((t) => (t === 'BOITE' ? 'boîte de tubes' : 'plaque')).join(' ou ')}, pas en ${container.type === 'PLAQUE' ? 'plaque' : 'boîte'}.`,
      );
    }
  };

  const create = async (body, user) => {
    const { methodeId, taxonomieId, typeSpecimenId, idTerrain, nombre, containerId, position, dateCollecte, notes, insertMode } = body;

    if (!methodeId) throw AppError.badRequest('methodeId obligatoire');
    if (taxonomieRequired && !taxonomieId) throw AppError.badRequest('taxonomieId obligatoire (référentiel)');

    const methode = await prisma.methodeCollecte.findUnique({
      where: { id: parseInt(methodeId) },
      include: {
        localite:    { select: { id: true, mission: { select: { projetId: true } } } },
        typeMethode: { select: { nocturne: true } },
      },
    });
    if (!methode) throw AppError.notFound('Méthode introuvable');
    await assertMethodeAccessible(methode.localite.mission.projetId, user);

    // Une methode = une nuit-piege (2026-09-16) : la date de collecte d'un
    // specimen EST le matin de releve de sa methode, elle ne se saisit plus.
    // Le champ libre du formulaire avait produit 313 specimens dates autrement
    // que leur methode, dont 10 avec un an d'ecart qu'aucun controle n'a vus.
    // Repli sur la valeur transmise uniquement si la methode n'a pas de releve.
    let dateNuit = methode.dateReleve ?? (dateCollecte ? jourUTC(dateCollecte) : null);
    await assertHoteDeLaMethode(body.hoteId, methodeId);

    if (taxonomieId) {
      const taxo = await prisma.taxonomieSpecimen.findUnique({ where: { id: parseInt(taxonomieId) } });
      if (!taxo) throw AppError.notFound('Taxonomie introuvable');
      if (!taxo.actif) throw AppError.badRequest('Cette taxonomie est désactivée');
      if (taxoType && taxo.type && taxo.type !== taxoType) throw AppError.badRequest(`Taxonomie de type non-${labelLower}`);
    } else if (taxonomieRequired) {
      throw AppError.notFound('Taxonomie introuvable');
    }

    if (hasTypeSpecimen) {
      const typeSpec = await prisma.typeAutreSpecimen.findUnique({ where: { id: parseInt(typeSpecimenId) } });
      if (!typeSpec) throw AppError.notFound('Type de spécimen introuvable');
      if (!typeSpec.actif) throw AppError.badRequest('Ce type de spécimen est désactivé');
    }

    const nbInt = Math.max(parseInt(nombre) || 1, 1);
    const cId   = containerId ? parseInt(containerId) : null;
    let container = null;
    if (cId) {
      container = await prisma.container.findUnique({ where: { id: cId } });
      if (!container) throw AppError.notFound('Container introuvable');
      assertTypeContainer(container);
    }

    // Méthode planifiée sans date (générée en lot avant le terrain) : le
    // premier spécimen daté fixe SA date de collecte, et la pose en découle.
    // Sans cela, chaque spécimen gardait sa propre date et une même méthode
    // couvrait plusieurs nuits — le modèle abandonné le 2026-09-16, revenu par
    // ce chemin jusqu'au 2026-12-10. Écrit avant la génération des
    // identifiants, qui lisent le mois de pose. Le filtre dateReleve: null
    // départage deux premiers spécimens simultanés : le second suit le premier.
    if (!methode.dateReleve && dateNuit) {
      await prisma.methodeCollecte.updateMany({
        where: { id: methode.id, dateReleve: null },
        data:  datesMethode(dateNuit, methode.typeMethode.nocturne),
      });
      const fixee = await prisma.methodeCollecte.findUnique({ where: { id: methode.id }, select: { dateReleve: true } });
      dateNuit = fixee.dateReleve;
    }

    const splitAllowed = cId && insertMode === 'split' && nbInt > 1
      && (splitContainerTypes === null || splitContainerTypes.includes(container.type));

    // ── MODE SPLIT — N enregistrements, 1 individu/position ──
    if (splitAllowed) {
      const positions = await nextAvailablePositions(cId, nbInt);
      const ids = await generateMany(parseInt(methodeId), nbInt);
      const baseData = {
        methodeId: parseInt(methodeId),
        // Périmètre d'unicité de idTerrain (cf. @@unique([localiteId, idTerrain]))
        localiteId: methode.localiteId,
        taxonomieId: taxonomieId ? parseInt(taxonomieId) : null,
        ...(hasTypeSpecimen ? { typeSpecimenId: parseInt(typeSpecimenId) } : {}),
        ...buildBaseData(body),
        nombre: 1,
        solutionId: body.solutionId ? parseInt(body.solutionId) : null,
        containerId: cId,
        dateCollecte: dateNuit,
        notes: notes || null,
      };
      const data = positions.map((p, i) => ({ ...baseData, position: p, idTerrain: ids[i] }));
      // Première détermination de chaque individu, dans la même transaction.
      const determination = baseData.taxonomieId
        ? await donneesDetermination(baseData.taxonomieId, body, user) : null;
      const created = await prisma.$transaction(async (tx) => {
        const lignes = await tx[model].createManyAndReturn({ data, select: { id: true } });
        if (determination) {
          await tx.determinationSpecimen.createMany({
            data: lignes.map((l) => ({ ...determination, specimenId: l.id })),
          });
        }
        return { count: lignes.length };
      });
      return {
        split: true,
        count: created.count,
        positions,
        message: `${created.count} ${labelLower}(s) enregistré(s) (1 individu / ${container.type === 'PLAQUE' ? 'puit' : 'tube'})`,
      };
    }

    // ── MODE SINGLE ──
    if (cId && container.type === 'PLAQUE' && nbInt > 1) {
      throw AppError.badRequest('Une plaque ne peut contenir qu\'un seul spécimen par puit (nombre forcé à 1)');
    }
    if (cId) {
      const err = await validatePlacement(cId, position);
      if (err) throw AppError.badRequest(err);
    }

    let finalIdTerrain = idTerrain ? idTerrain.trim() : null;
    if (finalIdTerrain) {
      const ok = await isIdTerrainUnique(finalIdTerrain, methode.localiteId);
      if (!ok) throw AppError.conflict(`L'ID "${finalIdTerrain}" est déjà utilisé dans cette localité`);
    } else {
      finalIdTerrain = await generateIdTerrain(parseInt(methodeId));
    }

    const determination = taxonomieId
      ? await donneesDetermination(parseInt(taxonomieId), body, user) : null;
    const item = await prisma.$transaction(async (tx) => {
     const cree = await tx[model].create({
      data: {
        idTerrain: finalIdTerrain,
        methodeId: parseInt(methodeId),
        localiteId: methode.localiteId,
        taxonomieId: taxonomieId ? parseInt(taxonomieId) : null,
        ...(hasTypeSpecimen ? { typeSpecimenId: parseInt(typeSpecimenId) } : {}),
        ...buildBaseData(body),
        nombre: cId && container.type === 'PLAQUE' ? 1 : nbInt,
        solutionId: body.solutionId ? parseInt(body.solutionId) : null,
        containerId: cId,
        position: position || null,
        dateCollecte: dateNuit,
        notes: notes || null,
      },
      include: includeBase,
     });
     if (determination) await tx.determinationSpecimen.create({ data: { ...determination, specimenId: cree.id } });
     return cree;
    });

    return { split: false, item };
  };

  const update = async (id, body, user) => {
    const { taxonomieId, typeSpecimenId, idTerrain, nombre, containerId, position, dateCollecte, notes } = body;

    const data = {};
    if (idTerrain !== undefined) {
      if (idTerrain) {
        // L'unicité se juge dans la localité du spécimen : il faut donc la
        // connaître avant le contrôle (`before` n'était lu qu'après).
        const courant = await db().findUnique({ where: { id }, select: { localiteId: true } });
        if (!courant) throw AppError.notFound(`${entityLabel} introuvable`);
        const ok = await isIdTerrainUnique(idTerrain.trim(), courant.localiteId, model, id);
        if (!ok) throw AppError.conflict(`L'ID "${idTerrain}" est déjà utilisé dans cette localité`);
        data.idTerrain = idTerrain.trim();
      } else {
        data.idTerrain = null;
      }
    }
    if (taxonomieId !== undefined) data.taxonomieId = taxonomieId ? parseInt(taxonomieId) : null;
    if (hasTypeSpecimen && typeSpecimenId !== undefined) data.typeSpecimenId = parseInt(typeSpecimenId);
    if (nombre !== undefined) data.nombre = parseInt(nombre);
    if (body.sexe !== undefined) data.sexe = body.sexe;
    if (body.stade !== undefined) data.stade = body.stade;
    if (hasHoteId && body.hoteId !== undefined) data.hoteId = body.hoteId ? parseInt(body.hoteId) : null;
    for (const key of extraFields) if (body[key] !== undefined) data[key] = body[key];
    if (body.solutionId !== undefined) data.solutionId = body.solutionId ? parseInt(body.solutionId) : null;
    if (containerId !== undefined) data.containerId = containerId ? parseInt(containerId) : null;
    if (position !== undefined) data.position = position;
    // dateCollecte n'est pas modifiable : elle decoule de la methode, et
    // methodeId est exclu des schemas de mise a jour. Validee plus bas, une
    // fois la methode chargee — refusee explicitement plutot qu'ignoree.
    if (notes !== undefined) data.notes = notes;

    const before = await db().findUnique({ where: { id } });
    if (!before) throw AppError.notFound(`${entityLabel} introuvable`);

    const methode = await prisma.methodeCollecte.findUnique({
      where: { id: before.methodeId },
      select: { dateReleve: true, localite: { select: { mission: { select: { projetId: true } } } } },
    });
    await assertMethodeAccessible(methode.localite.mission.projetId, user);
    if (body.hoteId !== undefined) await assertHoteDeLaMethode(body.hoteId, before.methodeId);
    if (containerId) {
      const container = await prisma.container.findUnique({ where: { id: parseInt(containerId) }, select: { type: true } });
      if (!container) throw AppError.notFound('Container introuvable');
      assertTypeContainer(container);
    }

    if (dateCollecte !== undefined && methode.dateReleve) {
      const demandee = dateCollecte ? new Date(dateCollecte) : null;
      const nuit     = methode.dateReleve;
      if (!demandee || demandee.toISOString().slice(0, 10) !== nuit.toISOString().slice(0, 10)) {
        throw AppError.badRequest(
          'La date de collecte decoule de la nuit-piege de la methode '
          + `(relevee le ${nuit.toISOString().slice(0, 10)}) et ne peut pas etre modifiee ici. `
          + 'Corrigez la date de relevé de la méthode, ou rattachez le spécimen à une autre méthode.',
        );
      }
    }

    // Journal des déplacements (2026-12-09) : écrit dans la même transaction
    // que la mise à jour, pour ne jamais avoir l'un sans l'autre.
    const apresContainer = data.containerId !== undefined ? data.containerId : before.containerId;
    const apresPosition  = data.position    !== undefined ? (data.position || null) : before.position;
    const deplace = (apresContainer ?? null) !== (before.containerId ?? null)
      || (apresPosition ?? null) !== (before.position ?? null);
    // Historique des déterminations : nouveau taxon, ou provenance renseignée
    // (ex. confirmation moléculaire du même taxon).
    const apresTaxon = data.taxonomieId !== undefined ? data.taxonomieId : before.taxonomieId;
    const determine = (apresTaxon ?? null) !== (before.taxonomieId ?? null) || identificationFournie(body);
    const operations = [db().update({ where: { id }, data, include: includeBase })];
    if (determine) {
      operations.push(prisma.determinationSpecimen.create({
        data: { ...(await donneesDetermination(apresTaxon, body, user)), specimenId: id },
      }));
    }
    if (!deplace) {
      const [item] = await prisma.$transaction(operations);
      return { before, item };
    }
    const ids = [before.containerId, apresContainer].filter(Boolean);
    const codes = new Map((await prisma.container.findMany({
      where: { id: { in: ids } }, select: { id: true, code: true },
    })).map((c) => [c.id, c.code]));
    const [item] = await prisma.$transaction([
      ...operations,
      prisma.mouvementSpecimen.create({ data: {
        specimenType: refsKey, specimenId: id,
        ancienContainerId: before.containerId ?? null,
        ancienContainerCode: codes.get(before.containerId) ?? null,
        anciennePosition: before.position ?? null,
        nouveauContainerId: apresContainer ?? null,
        nouveauContainerCode: codes.get(apresContainer) ?? null,
        nouvellePosition: apresPosition ?? null,
        userId: user?.id ?? null,
      } }),
    ]);
    return { before, item };
  };

  const remove = async (id, user) => {
    const before = await db().findUnique({ where: { id } });
    if (!before) throw AppError.notFound(`${entityLabel} introuvable`);

    const methode = await prisma.methodeCollecte.findUnique({
      where: { id: before.methodeId },
      select: { localite: { select: { mission: { select: { projetId: true } } } } },
    });
    await assertMethodeAccessible(methode.localite.mission.projetId, user);

    // B6 — refuse la suppression tant que le spécimen est référencé en labo/pool.
    const refs = await countSpecimenRefs(refsKey, id);
    if (refs.total > 0) throw AppError.conflict(deleteBlockedMessage(refs));

    await prisma.$transaction([
      ...effacerHistorique(prisma, refsKey, [id]),
      db().delete({ where: { id } }),
    ]);
    return { before };
  };

  // Suppression en masse (2026-12-03, tiques ; même contrat que
  // DELETE /moustiques/bulk) : soit des ids, soit les filtres de la LISTE —
  // c'est buildWhere qui les traduit, si bien que « tout ce qui correspond au
  // filtre » désigne exactement les lignes affichées. Le cloisonnement projet
  // s'applique comme pour la liste. Les spécimens référencés en labo / pool sont
  // épargnés plutôt que de bloquer le lot (B6).
  const removeMany = async ({ ids, filters } = {}, user) => {
    let where;
    if (Array.isArray(ids) && ids.length) {
      where = { id: { in: ids.map(Number).filter(Number.isInteger) } };
    } else if (filters && typeof filters === 'object') {
      where = await buildWhere(filters);
      if (Object.keys(where).length === 0) {
        throw AppError.badRequest('Au moins un filtre est requis pour éviter une suppression totale accidentelle');
      }
    } else {
      throw AppError.badRequest('ids ou filters est requis');
    }
    where = await applyProjectScope(where, user);

    const trouves   = await db().findMany({ where, select: { id: true, idTerrain: true } });
    const references = await findReferencedSpecimenIds(refsKey, trouves.map((r) => r.id));
    const supprimables = trouves.filter((r) => !references.has(r.id));
    const idsSupprimes = supprimables.map((r) => r.id);
    const [, , { count }] = await prisma.$transaction([
      ...effacerHistorique(prisma, refsKey, idsSupprimes),
      db().deleteMany({ where: { id: { in: idsSupprimes } } }),
    ]);
    // `supprimes` : ce qui a disparu, pour le journal d'audit.
    return { deleted: count, skipped: references.size, criteria: where, supprimes: supprimables };
  };

  // Historique des déplacements, du plus récent au plus ancien. getById
  // applique le cloisonnement projet.
  const mouvements = async (id, user) => {
    await getById(id, user);
    return prisma.mouvementSpecimen.findMany({
      where: { specimenType: refsKey, specimenId: id },
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, nom: true, prenom: true } } },
    });
  };

  // Historique des déterminations, de la plus récente à la plus ancienne.
  const determinations = async (id, user) => {
    await getById(id, user);
    const lignes = await prisma.determinationSpecimen.findMany({
      where: { specimenType: refsKey, specimenId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: {
        identifiePar: { select: { id: true, nom: true } },
        saisiPar:     { select: { id: true, nom: true, prenom: true } },
        taxonomie:    TAXONOMIE_INCLUDE,
      },
    });
    // Lignes « reprise » (migration 20261210120000) : libellé non figé en
    // base, recalculé depuis le taxon. Le taxon complet n'est pas renvoyé.
    return lignes.map(({ taxonomie, ...d }) => ({
      ...d,
      taxonLibelle: d.taxonLibelle ?? (taxonomie ? (libelleTaxonomie(taxonomie) ?? taxonomie.nom) : null),
    }));
  };

  return { list, getById, create, update, remove, removeMany, pickAuditFields, mouvements, determinations };
}

module.exports = { createSpecimenService };
