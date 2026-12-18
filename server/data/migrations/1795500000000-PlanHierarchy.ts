import type { MigrationInterface, QueryRunner } from 'typeorm'

/**
 * A plan draft as setups of features (`part_plan_drafts.plan`, `@toolpath/plan`'s `DraftPlan`):
 * null for a draft saved before them, read through `upgradeDraft` until its next save writes
 * `plan`, stamped with the row's `version` (`stampedPlan`): a save by the previous release moves
 * `version` and not `plan`, so the draft is read from `setups` again. The processes a machine runs (`machine_profiles.processes`: 3 axis and 3+2), every
 * machine taking both, so no plan saved before stops running on its machine; and how far it tilts
 * for 3+2 (`machine_profiles.maxTiltDeg`, null for a machine that does not run it), every machine
 * 90°. And an assembly's defaults for the setups made in its parts' plans: its machine (`ON DELETE SET NULL`, as a part's), its
 * tool crib and its workholding, the machine and crib backfilled from its first part (by place,
 * then age).
 *
 * Rolling deploy: expand only. The previous release reads and writes `setups` and
 * `additionalDirections` as before, and none of the new columns; dropping those two is a later
 * contract migration.
 */
export class PlanHierarchy1795500000000 implements MigrationInterface {
  name = 'PlanHierarchy1795500000000'

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "part_plan_drafts" ADD COLUMN "plan" jsonb`)
    await queryRunner.query(
      `ALTER TABLE "machine_profiles" ADD COLUMN "processes" jsonb NOT NULL DEFAULT '["3axis","3+2"]'`,
    )
    // Every machine runs 3+2 by the default above, so every one tilts.
    await queryRunner.query(`ALTER TABLE "machine_profiles" ADD COLUMN "maxTiltDeg" double precision`)
    await queryRunner.query(`UPDATE "machine_profiles" SET "maxTiltDeg" = 90`)
    await queryRunner.query(`
      ALTER TABLE "assemblies"
        ADD COLUMN "machineProfileId" uuid,
        ADD COLUMN "toolCrib" jsonb NOT NULL DEFAULT '[]',
        ADD COLUMN "workholding" varchar,
        ADD CONSTRAINT "FK_assemblies_machine_profile" FOREIGN KEY ("machineProfileId")
          REFERENCES "machine_profiles" ("id") ON DELETE SET NULL
    `)
    await queryRunner.query(`
      UPDATE "assemblies" a SET
        "machineProfileId" = p."machineProfileId",
        "toolCrib" = p."toolCrib"
      FROM (
        SELECT DISTINCT ON ("assemblyId") "assemblyId", "machineProfileId", "toolCrib"
        FROM "parts"
        ORDER BY "assemblyId", "position", "createdAt"
      ) p
      WHERE p."assemblyId" = a."id"
    `)
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "assemblies"
        DROP CONSTRAINT "FK_assemblies_machine_profile",
        DROP COLUMN "workholding",
        DROP COLUMN "toolCrib",
        DROP COLUMN "machineProfileId"
    `)
    await queryRunner.query(
      `ALTER TABLE "machine_profiles" DROP COLUMN "maxTiltDeg", DROP COLUMN "processes"`,
    )
    await queryRunner.query(`ALTER TABLE "part_plan_drafts" DROP COLUMN "plan"`)
  }
}
