import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * Keeps the release before `part_plan_drafts.plan` from undoing this one's work while pods of both
 * serve the app. That release reads a draft from `setups` alone, so a plan saved here is, to it, an
 * older draft or none: it would take a finished run for one of other inputs, plan the part again
 * from what it reads, and replace its times. Its code can't be changed, so the database answers it:
 *
 * - `parts.pipelineMoves` counts this release's moves of a part's pipeline since the other's last
 *   one (`movePipeline`; 1 on a part it inserts). An update that moves the pipeline and leaves the
 *   count as it was is the other release's.
 * - Such a move is passed over where the part's plan is one only this release reads, or its run is
 *   this release's and of old setups, which the two read differently. The update finds no row, as
 *   where another pod moved the part first, so the other release sends and records nothing. Its own
 *   send under way still says how it went. A run nothing has moved for an hour is let go, so a
 *   rollback leaves none waiting.
 * - A draft it copies to a new revision takes the plan it left behind (its copies start again at
 *   version 0, which no save is).
 * - An assembly it uploads takes its first part's machine and crib, as `PlanHierarchy` gave those
 *   there already.
 *
 * Rolling deploy: expand only, and safe with the release before running. None of it is read by the
 * app; the contract migration that drops `setups` drops all of it.
 */
export class PlanHierarchyRollout1797436000000 implements MigrationInterface {
  name = 'PlanHierarchyRollout1797436000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "parts" ADD COLUMN "pipelineMoves" integer NOT NULL DEFAULT 0`,
    )
    await queryRunner.query(`
      CREATE FUNCTION "plan_rollout_keep_run"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW."pipelineMoves" <> OLD."pipelineMoves" THEN
          RETURN NEW;
        END IF;
        IF NOT (OLD."pipeline" = 'sending' AND OLD."pipelineMoves" = 0)
          AND (OLD."pipelineJobId" IS NULL OR OLD."pipelineChangedAt" > now() - interval '1 hour')
          AND EXISTS (
            SELECT 1 FROM "quote_revisions" r
            WHERE r."id" = OLD."revisionId" AND r."lockedAt" IS NULL
          )
          AND EXISTS (
            SELECT 1 FROM "part_plan_drafts" d
            WHERE d."partId" = OLD."id" AND (
              d."plan"->>'version' = d."version"::text
              OR (OLD."pipelineJobId" IS NOT NULL AND OLD."pipelineMoves" > 0 AND d."setups" <> '[]')
            )
          )
        THEN
          RETURN NULL;
        END IF;
        NEW."pipelineMoves" := 0;
        RETURN NEW;
      END
      $$
    `)
    await queryRunner.query(`
      CREATE TRIGGER "plan_rollout_keep_run" BEFORE UPDATE OF "pipeline", "pipelineJobId" ON "parts"
        FOR EACH ROW EXECUTE FUNCTION "plan_rollout_keep_run"()
    `)
    await queryRunner.query(`
      CREATE FUNCTION "plan_rollout_copy_plan"() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        plans jsonb[];
      BEGIN
        SELECT array_agg(d."plan") INTO plans
        FROM "parts" p
        JOIN "quote_revisions" r ON r."id" = p."revisionId"
        JOIN "quote_revisions" b ON b."quoteId" = r."quoteId" AND b."number" = r."number" - 1
        JOIN "parts" s ON s."revisionId" = b."id" AND s."position" = p."position"
          AND s."name" = p."name" AND s."enginePartId" IS NOT DISTINCT FROM p."enginePartId"
        JOIN "part_plan_drafts" d ON d."partId" = s."id"
          AND d."plan"->>'version' = d."version"::text
        WHERE p."id" = NEW."partId";
        IF cardinality(plans) = 1 THEN
          NEW."plan" := plans[1] || jsonb_build_object('version', NEW."version");
        END IF;
        RETURN NEW;
      END
      $$
    `)
    await queryRunner.query(`
      CREATE TRIGGER "plan_rollout_copy_plan" BEFORE INSERT ON "part_plan_drafts"
        FOR EACH ROW WHEN (NEW."plan" IS NULL AND NEW."version" = 0)
        EXECUTE FUNCTION "plan_rollout_copy_plan"()
    `)
    await queryRunner.query(`
      CREATE FUNCTION "plan_rollout_assembly_defaults"() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE "assemblies" a
        SET "machineProfileId" = NEW."machineProfileId", "toolCrib" = NEW."toolCrib"
        WHERE a."id" = NEW."assemblyId"
          AND a."machineProfileId" IS NULL AND a."toolCrib" = '[]' AND a."workholding" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "parts" p WHERE p."assemblyId" = a."id" AND p."id" <> NEW."id"
          );
        RETURN NULL;
      END
      $$
    `)
    await queryRunner.query(`
      CREATE TRIGGER "plan_rollout_assembly_defaults" AFTER INSERT ON "parts"
        FOR EACH ROW WHEN (NEW."pipelineMoves" = 0)
        EXECUTE FUNCTION "plan_rollout_assembly_defaults"()
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TRIGGER "plan_rollout_assembly_defaults" ON "parts"`)
    await queryRunner.query(`DROP FUNCTION "plan_rollout_assembly_defaults"()`)
    await queryRunner.query(`DROP TRIGGER "plan_rollout_copy_plan" ON "part_plan_drafts"`)
    await queryRunner.query(`DROP FUNCTION "plan_rollout_copy_plan"()`)
    await queryRunner.query(`DROP TRIGGER "plan_rollout_keep_run" ON "parts"`)
    await queryRunner.query(`DROP FUNCTION "plan_rollout_keep_run"()`)
    await queryRunner.query(`ALTER TABLE "parts" DROP COLUMN "pipelineMoves"`)
  }
}
