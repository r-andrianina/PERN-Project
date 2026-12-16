-- Suppressions : la base refuse au lieu d'effacer en cascade (2026-12-10).
--
-- Avant : supprimer une méthode effaçait ses hôtes et ses « autres
-- spécimens » sans qu'aucun contrôle applicatif ne les compte ; supprimer une
-- solution de conservation, un type d'habitat, une boîte ou un hôte vidait le
-- champ des spécimens concernés (SET NULL) ; et toute suppression directe d'un
-- projet, d'une mission ou d'une localité (Prisma Studio, script, futur bug)
-- emportait toute la chaîne de spécimens.
--
-- Après : ON DELETE RESTRICT sur toute la chaîne de rattachement des
-- spécimens et sur leurs références. Les contrôles applicatifs restent la
-- première barrière (messages clairs) ; la base est le filet.
--
-- Inchangés, à dessein : les dépendants purs qui n'ont pas de sens seuls
-- (contacts de localité, agents de mission, membres de projet, boîtes d'une
-- mission — une boîte non vide est protégée par le RESTRICT des spécimens).
-- Les lignes de dérive connues (localite_contacts index, interieur_exterieur,
-- défaut specimens_autorises) sont volontairement absentes.

ALTER TABLE "autres_specimens" DROP CONSTRAINT "autres_specimens_container_id_fkey";
ALTER TABLE "autres_specimens" DROP CONSTRAINT "autres_specimens_localite_id_fkey";
ALTER TABLE "autres_specimens" DROP CONSTRAINT "autres_specimens_methode_id_fkey";
ALTER TABLE "autres_specimens" DROP CONSTRAINT "autres_specimens_solution_id_fkey";
ALTER TABLE "autres_specimens" DROP CONSTRAINT "autres_specimens_taxonomie_id_fkey";
ALTER TABLE "culicoides" DROP CONSTRAINT "culicoides_container_id_fkey";
ALTER TABLE "culicoides" DROP CONSTRAINT "culicoides_localite_id_fkey";
ALTER TABLE "culicoides" DROP CONSTRAINT "culicoides_methode_id_fkey";
ALTER TABLE "culicoides" DROP CONSTRAINT "culicoides_solution_id_fkey";
ALTER TABLE "determinations_specimens" DROP CONSTRAINT "determinations_specimens_identifie_par_id_fkey";
ALTER TABLE "hotes" DROP CONSTRAINT "hotes_methode_id_fkey";
ALTER TABLE "localites" DROP CONSTRAINT "localites_mission_id_fkey";
ALTER TABLE "methodes_collecte" DROP CONSTRAINT "methodes_collecte_localite_id_fkey";
ALTER TABLE "methodes_collecte" DROP CONSTRAINT "methodes_collecte_type_environnement_id_fkey";
ALTER TABLE "methodes_collecte" DROP CONSTRAINT "methodes_collecte_type_habitat_id_fkey";
ALTER TABLE "missions" DROP CONSTRAINT "missions_projet_id_fkey";
ALTER TABLE "moustiques" DROP CONSTRAINT "moustiques_container_id_fkey";
ALTER TABLE "moustiques" DROP CONSTRAINT "moustiques_localite_id_fkey";
ALTER TABLE "moustiques" DROP CONSTRAINT "moustiques_methode_id_fkey";
ALTER TABLE "moustiques" DROP CONSTRAINT "moustiques_solution_id_fkey";
ALTER TABLE "phlebotomes" DROP CONSTRAINT "phlebotomes_container_id_fkey";
ALTER TABLE "phlebotomes" DROP CONSTRAINT "phlebotomes_localite_id_fkey";
ALTER TABLE "phlebotomes" DROP CONSTRAINT "phlebotomes_methode_id_fkey";
ALTER TABLE "phlebotomes" DROP CONSTRAINT "phlebotomes_solution_id_fkey";
ALTER TABLE "puces" DROP CONSTRAINT "puces_container_id_fkey";
ALTER TABLE "puces" DROP CONSTRAINT "puces_hote_id_fkey";
ALTER TABLE "puces" DROP CONSTRAINT "puces_localite_id_fkey";
ALTER TABLE "puces" DROP CONSTRAINT "puces_methode_id_fkey";
ALTER TABLE "puces" DROP CONSTRAINT "puces_solution_id_fkey";
ALTER TABLE "tiques" DROP CONSTRAINT "tiques_container_id_fkey";
ALTER TABLE "tiques" DROP CONSTRAINT "tiques_hote_id_fkey";
ALTER TABLE "tiques" DROP CONSTRAINT "tiques_localite_id_fkey";
ALTER TABLE "tiques" DROP CONSTRAINT "tiques_methode_id_fkey";
ALTER TABLE "tiques" DROP CONSTRAINT "tiques_solution_id_fkey";
ALTER TABLE "missions" ADD CONSTRAINT "missions_projet_id_fkey" FOREIGN KEY ("projet_id") REFERENCES "projets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "localites" ADD CONSTRAINT "localites_mission_id_fkey" FOREIGN KEY ("mission_id") REFERENCES "missions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "methodes_collecte" ADD CONSTRAINT "methodes_collecte_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "methodes_collecte" ADD CONSTRAINT "methodes_collecte_type_habitat_id_fkey" FOREIGN KEY ("type_habitat_id") REFERENCES "types_habitat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "methodes_collecte" ADD CONSTRAINT "methodes_collecte_type_environnement_id_fkey" FOREIGN KEY ("type_environnement_id") REFERENCES "types_environnement"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "hotes" ADD CONSTRAINT "hotes_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "moustiques" ADD CONSTRAINT "moustiques_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "moustiques" ADD CONSTRAINT "moustiques_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "moustiques" ADD CONSTRAINT "moustiques_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "moustiques" ADD CONSTRAINT "moustiques_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tiques" ADD CONSTRAINT "tiques_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tiques" ADD CONSTRAINT "tiques_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tiques" ADD CONSTRAINT "tiques_hote_id_fkey" FOREIGN KEY ("hote_id") REFERENCES "hotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tiques" ADD CONSTRAINT "tiques_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tiques" ADD CONSTRAINT "tiques_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "puces" ADD CONSTRAINT "puces_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "puces" ADD CONSTRAINT "puces_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "puces" ADD CONSTRAINT "puces_hote_id_fkey" FOREIGN KEY ("hote_id") REFERENCES "hotes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "puces" ADD CONSTRAINT "puces_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "puces" ADD CONSTRAINT "puces_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "phlebotomes" ADD CONSTRAINT "phlebotomes_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "culicoides" ADD CONSTRAINT "culicoides_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "autres_specimens" ADD CONSTRAINT "autres_specimens_methode_id_fkey" FOREIGN KEY ("methode_id") REFERENCES "methodes_collecte"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "autres_specimens" ADD CONSTRAINT "autres_specimens_localite_id_fkey" FOREIGN KEY ("localite_id") REFERENCES "localites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "autres_specimens" ADD CONSTRAINT "autres_specimens_taxonomie_id_fkey" FOREIGN KEY ("taxonomie_id") REFERENCES "taxonomie_specimens"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "autres_specimens" ADD CONSTRAINT "autres_specimens_solution_id_fkey" FOREIGN KEY ("solution_id") REFERENCES "solutions_conservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "autres_specimens" ADD CONSTRAINT "autres_specimens_container_id_fkey" FOREIGN KEY ("container_id") REFERENCES "containers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "determinations_specimens" ADD CONSTRAINT "determinations_specimens_identifie_par_id_fkey" FOREIGN KEY ("identifie_par_id") REFERENCES "personnel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
