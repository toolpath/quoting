import type { MigrationInterface, QueryRunner } from 'typeorm'

export class FeedOverride1797500000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "estimate_profiles" ADD COLUMN "feedOverride" numeric(6,3) NOT NULL DEFAULT 1',
    )
    await queryRunner.query('ALTER TABLE "part_estimates" ADD COLUMN "feedOverride" numeric(6,3)')
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE "part_estimates" DROP COLUMN "feedOverride"')
    await queryRunner.query('ALTER TABLE "estimate_profiles" DROP COLUMN "feedOverride"')
  }
}
